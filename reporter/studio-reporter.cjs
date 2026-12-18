'use strict';

const fs = require('node:fs');
const path = require('node:path');

/**
 * AI Test Studio 零侵入 Playwright 自定义 Reporter
 * 通过环境变量 STUDIO_EVENTS_FILE 将结构化执行事件以 NDJSON 实时写入，
 * 供本地控制台实时推流（中文步骤、截图、标注、报错、Trace 路径）。
 */
class StudioReporter {
  constructor() {
    this.eventsFile = process.env.STUDIO_EVENTS_FILE || '';
    this.workspaceRoot = process.env.STUDIO_WORKSPACE_ROOT || process.cwd();
    this.stepSeq = 0;
    this.stepIdMap = new WeakMap();
  }

  _emit(event) {
    if (!this.eventsFile) return;
    try {
      fs.appendFileSync(this.eventsFile, JSON.stringify({ ...event, ts: Date.now() }) + '\n', 'utf8');
    } catch {
      // ignore IO races
    }
  }

  _relFile(absPath) {
    if (!absPath) return '';
    try {
      return path.relative(this.workspaceRoot, absPath).replace(/\\/g, '/');
    } catch {
      return String(absPath).replace(/\\/g, '/');
    }
  }

  _findSpecFile(test) {
    let cur = test && test.parent;
    while (cur) {
      if (cur.type === 'file' && cur.location && cur.location.file) {
        return cur.location.file;
      }
      cur = cur.parent;
    }
    return (test && test.location && test.location.file) || '';
  }

  _testMeta(test) {
    const titlePath = typeof test.titlePath === 'function' ? test.titlePath() : [];
    // titlePath usually: ['', projectName, filePath, ...describes, testTitle]
    const rawProject =
      (titlePath.length > 1 ? titlePath[1] : '') ||
      (test.parent && test.parent.project && test.parent.project()?.name) ||
      '';
    const projectName = String(rawProject || '').trim();
    const rawSpecFile = this._findSpecFile(test);
    const rawSourceFile = (test.location && test.location.file) || rawSpecFile;
    const relFile = this._relFile(rawSpecFile);
    const relSourceFile = this._relFile(rawSourceFile);
    const sourceFile = relSourceFile && relSourceFile !== relFile ? relSourceFile : undefined;
    const suitePath = titlePath.slice(3, -1).filter(Boolean);
    const line = (test.location && test.location.line) || 0;
    const caseKey = `${projectName || 'default'}::${relFile}::${test.title}`;
    return {
      testId: test.id || `${caseKey}::${line}`,
      caseKey,
      projectName,
      file: relFile,
      ...(sourceFile ? { sourceFile } : {}),
      line,
      title: test.title,
      suitePath,
    };
  }

  _getStepId(step) {
    if (!step) return null;
    if (!this.stepIdMap.has(step)) {
      this.stepSeq += 1;
      this.stepIdMap.set(step, `step-${this.stepSeq}`);
    }
    return this.stepIdMap.get(step);
  }

  onBegin(config, suite) {
    const tests = typeof suite.allTests === 'function' ? suite.allTests() : [];
    this._emit({
      type: 'begin',
      total: tests.length,
      tests: tests.map((t) => this._testMeta(t)),
    });
  }

  onTestBegin(test) {
    this._emit({
      type: 'testBegin',
      test: this._testMeta(test),
    });
  }

  onStepBegin(test, _result, step) {
    if (!step) return;
    const category = step.category || '';
    // Keep test.step, pw:api, expect, hook
    if (category === 'fixture') return;
    const id = this._getStepId(step);
    const parentId = step.parent ? this._getStepId(step.parent) : null;
    this._emit({
      type: 'stepBegin',
      testId: test.id || this._testMeta(test).testId,
      caseKey: this._testMeta(test).caseKey,
      step: {
        id,
        parentId,
        rawTitle: step.title || '',
        category,
        startTime: step.startTime ? new Date(step.startTime).getTime() : Date.now(),
        location: step.location
          ? {
              file: this._relFile(step.location.file),
              line: step.location.line,
              column: step.location.column,
            }
          : undefined,
      },
    });
  }

  onStepEnd(test, _result, step) {
    if (!step) return;
    const category = step.category || '';
    if (category === 'fixture') return;
    const id = this._getStepId(step);
    const parentId = step.parent ? this._getStepId(step.parent) : null;
    this._emit({
      type: 'stepEnd',
      testId: test.id || this._testMeta(test).testId,
      caseKey: this._testMeta(test).caseKey,
      step: {
        id,
        parentId,
        rawTitle: step.title || '',
        category,
        durationMs: typeof step.duration === 'number' ? step.duration : 0,
        error: step.error ? String(step.error.message || step.error.value || '') : undefined,
      },
    });
  }

  onStdOut(chunk, test) {
    if (!test) return;
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (!text.trim()) return;
    this._emit({
      type: 'stdout',
      testId: test.id || this._testMeta(test).testId,
      caseKey: this._testMeta(test).caseKey,
      text: text.slice(0, 2000),
    });
  }

  onStdErr(chunk, test) {
    if (!test) return;
    const text = typeof chunk === 'string' ? chunk : chunk.toString('utf8');
    if (!text.trim()) return;
    this._emit({
      type: 'stderr',
      testId: test.id || this._testMeta(test).testId,
      caseKey: this._testMeta(test).caseKey,
      text: text.slice(0, 2000),
    });
  }

  onTestEnd(test, result) {
    const meta = this._testMeta(test);
    const errors = (result.errors && result.errors.length > 0 ? result.errors : result.error ? [result.error] : []).filter(Boolean);
    const firstErr = errors[0];
    const annotations = (test.annotations || []).map((a) => ({
      type: String(a.type || ''),
      description: a.description !== undefined ? String(a.description) : undefined,
    }));
    const attachments = (result.attachments || []).map((att) => ({
      name: String(att.name || ''),
      contentType: String(att.contentType || ''),
      filePath: att.path ? String(att.path) : undefined,
    }));

    this._emit({
      type: 'testEnd',
      test: meta,
      status: result.status,
      durationMs: result.duration || 0,
      errorMessage: firstErr ? String(firstErr.message || firstErr.value || '') : undefined,
      errorStack: firstErr && firstErr.stack ? String(firstErr.stack) : undefined,
      annotations,
      attachments,
    });
  }

  onEnd(result) {
    this._emit({
      type: 'end',
      status: result.status,
      durationMs: result.duration || 0,
    });
  }
}

module.exports = StudioReporter;
