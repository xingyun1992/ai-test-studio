import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CaseAttachment,
  CaseScreenshot,
  RunCaseResult,
  RunOptions,
  StepRecord,
  TestRunRecord,
  Workspace,
  WsServerMessage,
} from '../../shared/types.js';
import {
  getPreviousCompletedRun,
  getRunRecord,
  getWorkspaceScan,
  RUNS_DIR,
  saveRunRecord,
  STUDIO_ROOT,
} from '../db.js';
import { buildRunSummary } from './conclusion-builder.js';
import { buildWorkspaceRuntimeEnv } from './env-loader.js';
import { resolvePlaywrightCli } from './playwright-scanner.js';
import { buildFriendlyError, stripAnsi, translateStepTitle } from './step-translator.js';
import { extractRepresentativeScreencastFrames } from './trace-frames.js';
import { extractCaseBusinessDoc } from './case-doc-extractor.js';

type Broadcaster = (msg: WsServerMessage) => void;

interface ActiveRunState {
  run: TestRunRecord;
  workspaceRoot: string;
  child: ChildProcess;
  eventsFile: string;
  artifactsDir: string;
  readOffset: number;
  pollTimer: NodeJS.Timeout;
  previousRun: TestRunRecord | null;
  stoppedByUser: boolean;
  artifactCounter: number;
}

const REPORTER_PATH = path.join(STUDIO_ROOT, 'reporter', 'studio-reporter.cjs');

export class PlaywrightRunnerService {
  private activeRuns = new Map<string, ActiveRunState>(); // runId -> state
  private workspaceLock = new Map<string, string>(); // workspaceId -> runId
  private broadcast: Broadcaster;

  constructor(broadcast: Broadcaster) {
    this.broadcast = broadcast;
  }

  getActiveRunForWorkspace(workspaceId: string): TestRunRecord | null {
    const runId = this.workspaceLock.get(workspaceId);
    if (!runId) return null;
    return this.activeRuns.get(runId)?.run ?? null;
  }

  getLiveRun(runId: string): TestRunRecord | null {
    return this.activeRuns.get(runId)?.run ?? getRunRecord(runId);
  }

  startRun(workspace: Workspace, options: RunOptions): TestRunRecord {
    const existingRunId = this.workspaceLock.get(workspace.id);
    if (existingRunId && this.activeRuns.has(existingRunId)) {
      throw new Error('当前工作区已有测试正在执行，请等待完成或先点击停止。');
    }

    const cliPath = resolvePlaywrightCli(workspace.rootPath);
    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const runDir = path.join(RUNS_DIR, runId);
    const artifactsDir = path.join(runDir, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const eventsFile = path.join(runDir, 'events.ndjson');
    fs.writeFileSync(eventsFile, '', 'utf8');

    const previousRun = getPreviousCompletedRun(workspace.id, runId);
    const startedAt = new Date().toISOString();

    const initialCases: RunCaseResult[] = options.targets.map((t) => ({
      id: t.id,
      caseKey: t.caseKey,
      projectName: t.projectName,
      file: t.file,
      line: t.line,
      title: t.title,
      suitePath: t.suitePath,
      status: 'pending',
      durationMs: 0,
      annotations: [],
      attachments: [],
      screenshots: [],
      steps: [],
      logs: [],
    }));

    const run: TestRunRecord = {
      id: runId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      configFile: workspace.configFile,
      status: 'running',
      startedAt,
      finishedAt: null,
      durationMs: 0,
      options,
      cases: initialCases,
      summary: buildRunSummary(workspace.name, initialCases, 0, previousRun, startedAt),
      rawLogs: [],
    };

    saveRunRecord(run);

    // Build Playwright CLI args
    const args: string[] = [cliPath, 'test'];
    if (workspace.configFile) {
      args.push('--config', workspace.configFile);
    }
    args.push(`--reporter=line,${REPORTER_PATH}`);
    if (options.traceMode) {
      args.push(`--trace=${options.traceMode}`);
    }
    if (options.headed) {
      args.push('--headed');
    }
    if (options.workers && options.workers > 0) {
      args.push(`--workers=${options.workers}`);
    }

    // Add selected projects & file:line filters
    // Omit --project when the Playwright config has no named projects (prevents `--project=default` errors)
    const cachedScan = getWorkspaceScan(workspace.id);
    const knownNamedProjects = new Set(
      (cachedScan?.projects || []).map((p) => (p.name || '').trim()).filter(Boolean)
    );
    const uniqueProjects = Array.from(
      new Set(
        options.targets
          .map((t) => (t.projectName || '').trim())
          .filter((p) => {
            if (!p) return false;
            if (p === 'default' && cachedScan && !knownNamedProjects.has('default')) {
              return false;
            }
            return true;
          })
      )
    );
    for (const p of uniqueProjects) {
      args.push(`--project=${p}`);
    }

    // Pass normalized posix file:line targets so Windows backslashes aren't treated as regex escapes
    const targetSpecs = Array.from(
      new Set(
        options.targets
          .filter((t) => t.file)
          .map((t) => {
            const posixFile = t.file.replace(/\\/g, '/');
            return t.line > 0 ? `${posixFile}:${t.line}` : posixFile;
          })
      )
    );
    args.push(...targetSpecs);

    const { env: workspaceEnv, loadedFileKeys, customKeys } = buildWorkspaceRuntimeEnv(workspace);
    const env: NodeJS.ProcessEnv = {
      ...workspaceEnv,
      FORCE_COLOR: '0',
      HEADLESS: options.headed ? 'false' : 'true',
      SLOW_MO: options.slowMo > 0 ? String(options.slowMo) : (workspaceEnv.SLOW_MO ?? '0'),
      STUDIO_EVENTS_FILE: eventsFile,
      STUDIO_WORKSPACE_ROOT: workspace.rootPath,
    };

    if (loadedFileKeys.length > 0 || customKeys.length > 0) {
      const parts: string[] = [];
      if (workspace.envFile && loadedFileKeys.length > 0) {
        parts.push(`${workspace.envFile} (${loadedFileKeys.length} 项)`);
      }
      if (customKeys.length > 0) {
        parts.push(`自定义变量 (${customKeys.length} 项: ${customKeys.slice(0, 6).join(', ')}${customKeys.length > 6 ? '...' : ''})`);
      }
      run.rawLogs.push(`[Studio] 已注入工作区环境变量：${parts.join(' + ')}`);
    }

    const child = spawn(process.execPath, args, {
      cwd: workspace.rootPath,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    const state: ActiveRunState = {
      run,
      workspaceRoot: workspace.rootPath,
      child,
      eventsFile,
      artifactsDir,
      readOffset: 0,
      pollTimer: setInterval(() => this.flushEvents(state), 180),
      previousRun,
      stoppedByUser: false,
      artifactCounter: 0,
    };

    this.activeRuns.set(runId, state);
    this.workspaceLock.set(workspace.id, runId);

    const appendRawLog = (chunk: Buffer) => {
      const text = stripAnsi(chunk.toString('utf8'));
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length === 0) return;
      state.run.rawLogs.push(...lines);
      if (state.run.rawLogs.length > 600) {
        state.run.rawLogs = state.run.rawLogs.slice(-600);
      }
      this.broadcast({
        type: 'run:log',
        runId,
        workspaceId: workspace.id,
        payload: { lines },
      });
    };

    child.stdout?.on('data', appendRawLog);
    child.stderr?.on('data', appendRawLog);

    child.on('error', (err) => {
      state.run.rawLogs.push(`[Studio Error] ${err.message}`);
      this.finalizeRun(state, 'error');
    });

    child.on('close', (code) => {
      this.flushEvents(state);
      const anyFail = state.run.cases.some(
        (c) => c.status === 'failed' || c.status === 'timedOut'
      );
      const finalStatus = state.stoppedByUser
        ? 'stopped'
        : anyFail || (code !== 0 && code !== null)
        ? 'failed'
        : 'passed';
      this.finalizeRun(state, finalStatus);
    });

    this.broadcast({
      type: 'run:update',
      runId,
      workspaceId: workspace.id,
      payload: run,
    });

    return run;
  }

  stopRun(runId: string): boolean {
    const state = this.activeRuns.get(runId);
    if (!state) return false;
    state.stoppedByUser = true;
    const pid = state.child.pid;
    if (pid) {
      if (process.platform === 'win32') {
        spawn('taskkill', ['/pid', String(pid), '/t', '/f'], { stdio: 'ignore' });
      } else {
        try {
          state.child.kill('SIGTERM');
        } catch {
          // ignore
        }
      }
    }
    return true;
  }

  openTrace(workspaceRoot: string, tracePath: string): void {
    if (!fs.existsSync(tracePath)) {
      throw new Error('未找到对应的 Trace 文件，请勾选「录制 Trace」后重新运行该用例。');
    }
    const cliPath = resolvePlaywrightCli(workspaceRoot);
    const child = spawn(process.execPath, [cliPath, 'show-trace', tracePath], {
      cwd: workspaceRoot,
      detached: true,
      stdio: 'ignore',
    });
    child.unref();
  }

  private findOrCreateCase(
    state: ActiveRunState,
    meta: {
      testId: string;
      caseKey: string;
      projectName: string;
      file: string;
      line: number;
      title: string;
      suitePath: string[];
    }
  ): RunCaseResult {
    const normProject = (p?: string) => {
      const trimmed = (p || '').trim();
      return trimmed === 'default' ? '' : trimmed;
    };
    let found = state.run.cases.find(
      (c) =>
        c.id === meta.testId ||
        c.caseKey === meta.caseKey ||
        (c.file === meta.file &&
          c.title === meta.title &&
          normProject(c.projectName) === normProject(meta.projectName))
    );
    if (!found) {
      found = {
        id: meta.testId,
        caseKey: meta.caseKey,
        projectName: meta.projectName,
        file: meta.file,
        line: meta.line,
        title: meta.title,
        suitePath: meta.suitePath || [],
        status: 'pending',
        durationMs: 0,
        annotations: [],
        attachments: [],
        screenshots: [],
        steps: [],
        logs: [],
      };
      state.run.cases.push(found);
    } else {
      found.id = meta.testId;
      if (meta.suitePath?.length) found.suitePath = meta.suitePath;
    }
    return found;
  }

  private persistAttachmentFile(
    state: ActiveRunState,
    sourcePath: string,
    suggestedName: string
  ): { filePath: string; url: string } | null {
    if (!sourcePath || !fs.existsSync(sourcePath)) return null;
    state.artifactCounter += 1;
    const ext = path.extname(sourcePath) || path.extname(suggestedName) || '.bin';
    const safeBase = suggestedName.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 40) || 'artifact';
    const fileName = `${String(state.artifactCounter).padStart(3, '0')}-${safeBase}${ext}`;
    const dest = path.join(state.artifactsDir, fileName);
    try {
      fs.copyFileSync(sourcePath, dest);
      return {
        filePath: dest,
        url: `/api/runs/${encodeURIComponent(state.run.id)}/artifacts/${encodeURIComponent(fileName)}`,
      };
    } catch {
      return null;
    }
  }

  private extractTraceScreenshots(
    state: ActiveRunState,
    traceZipPath: string,
    maxFrames = 4
  ): CaseScreenshot[] {
    if (!traceZipPath || !fs.existsSync(traceZipPath)) return [];
    const out: CaseScreenshot[] = [];
    try {
      const picked = extractRepresentativeScreencastFrames(traceZipPath, maxFrames);
      picked.forEach((frame, idx) => {
        state.artifactCounter += 1;
        const ext = path.extname(frame.sha1) || '.jpeg';
        const fileName = `${String(state.artifactCounter).padStart(3, '0')}-trace-frame-${idx + 1}${ext}`;
        const dest = path.join(state.artifactsDir, fileName);
        fs.writeFileSync(dest, frame.data);
        out.push({
          label: frame.label,
          filePath: dest,
          url: `/api/runs/${encodeURIComponent(state.run.id)}/artifacts/${encodeURIComponent(fileName)}`,
          source: 'trace',
        });
      });
    } catch {
      // ignore invalid or partial zip
    }
    return out;
  }

  private flushEvents(state: ActiveRunState): void {
    let content = '';
    try {
      const stat = fs.statSync(state.eventsFile);
      if (stat.size <= state.readOffset) return;
      const fd = fs.openSync(state.eventsFile, 'r');
      const length = stat.size - state.readOffset;
      const buf = Buffer.alloc(length);
      fs.readSync(fd, buf, 0, length, state.readOffset);
      fs.closeSync(fd);
      content = buf.toString('utf8');
      const lastNewline = content.lastIndexOf('\n');
      if (lastNewline === -1) return;
      const completeChunk = content.slice(0, lastNewline + 1);
      state.readOffset += Buffer.byteLength(completeChunk, 'utf8');
      content = completeChunk;
    } catch {
      return;
    }

    const lines = content.split('\n').filter((l) => l.trim().length > 0);
    if (lines.length === 0) return;

    let changed = false;
    for (const line of lines) {
      let ev: Record<string, unknown>;
      try {
        ev = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue;
      }

      if (ev.type === 'begin' && Array.isArray(ev.tests)) {
        for (const t of ev.tests as Array<Record<string, unknown>>) {
          this.findOrCreateCase(state, {
            testId: String(t.testId),
            caseKey: String(t.caseKey),
            projectName: String(t.projectName),
            file: String(t.file),
            line: Number(t.line || 0),
            title: String(t.title),
            suitePath: Array.isArray(t.suitePath) ? t.suitePath.map(String) : [],
          });
        }
        changed = true;
      } else if (ev.type === 'testBegin' && ev.test) {
        const t = ev.test as Record<string, unknown>;
        const c = this.findOrCreateCase(state, {
          testId: String(t.testId),
          caseKey: String(t.caseKey),
          projectName: String(t.projectName),
          file: String(t.file),
          line: Number(t.line || 0),
          title: String(t.title),
          suitePath: Array.isArray(t.suitePath) ? t.suitePath.map(String) : [],
        });
        c.status = 'running';
        c.startedAt = Number(ev.ts || Date.now());
        c.steps = [];
        changed = true;
      } else if (ev.type === 'stepBegin' && ev.step) {
        const c = state.run.cases.find(
          (item) => item.id === String(ev.testId) || item.caseKey === String(ev.caseKey)
        );
        if (!c) continue;
        const s = ev.step as Record<string, unknown>;
        const rawTitle = String(s.rawTitle || '');
        const category = String(s.category || '');
        const { displayTitle, isBusinessStep } = translateStepTitle(rawTitle, category);
        const stepRec: StepRecord = {
          id: String(s.id),
          parentId: s.parentId ? String(s.parentId) : null,
          rawTitle,
          displayTitle,
          category,
          status: 'running',
          startTime: Number(s.startTime || Date.now()),
          durationMs: 0,
          location: s.location as StepRecord['location'],
          isBusinessStep,
        };
        c.steps.push(stepRec);
        changed = true;
      } else if (ev.type === 'stepEnd' && ev.step) {
        const c = state.run.cases.find(
          (item) => item.id === String(ev.testId) || item.caseKey === String(ev.caseKey)
        );
        if (!c) continue;
        const s = ev.step as Record<string, unknown>;
        const targetStep = c.steps.find((st) => st.id === String(s.id));
        if (targetStep) {
          targetStep.durationMs = Number(s.durationMs || 0);
          targetStep.error = s.error ? stripAnsi(String(s.error)) : undefined;
          targetStep.status = targetStep.error ? 'failed' : 'passed';
          changed = true;
        }
      } else if (ev.type === 'stdout' || ev.type === 'stderr') {
        const c = state.run.cases.find(
          (item) => item.id === String(ev.testId) || item.caseKey === String(ev.caseKey)
        );
        if (c && ev.text) {
          c.logs.push(stripAnsi(String(ev.text)).trimEnd());
          if (c.logs.length > 200) c.logs = c.logs.slice(-200);
          changed = true;
        }
      } else if (ev.type === 'testEnd' && ev.test) {
        const t = ev.test as Record<string, unknown>;
        const c = this.findOrCreateCase(state, {
          testId: String(t.testId),
          caseKey: String(t.caseKey),
          projectName: String(t.projectName),
          file: String(t.file),
          line: Number(t.line || 0),
          title: String(t.title),
          suitePath: Array.isArray(t.suitePath) ? t.suitePath.map(String) : [],
        });
        c.status = (ev.status as RunCaseResult['status']) || 'failed';
        c.durationMs = Number(ev.durationMs || 0);
        c.finishedAt = Number(ev.ts || Date.now());
        c.errorMessage = ev.errorMessage ? stripAnsi(String(ev.errorMessage)) : undefined;
        c.errorStack = ev.errorStack ? stripAnsi(String(ev.errorStack)) : undefined;
        c.friendlyError = buildFriendlyError(c.errorMessage);
        c.annotations = Array.isArray(ev.annotations)
          ? (ev.annotations as RunCaseResult['annotations'])
          : [];

        // Mark any still-running steps done
        for (const st of c.steps) {
          if (st.status === 'running') {
            st.status = c.status === 'passed' ? 'passed' : 'failed';
          }
        }

        const rawAtts = Array.isArray(ev.attachments)
          ? (ev.attachments as Array<{ name: string; contentType: string; filePath?: string }>)
          : [];

        const savedAtts: CaseAttachment[] = [];
        const screenshots: CaseScreenshot[] = [];
        let tracePath: string | undefined;

        for (const att of rawAtts) {
          const ct = att.contentType || '';
          const name = att.name || 'attachment';
          const isImg = ct.startsWith('image/') || /\.(png|jpe?g|webp)$/i.test(att.filePath || '');
          const isTrace = name === 'trace' || /\.zip$/i.test(att.filePath || '');
          const isVideo = ct.startsWith('video/') || /\.webm$/i.test(att.filePath || '');

          const copied = att.filePath
            ? this.persistAttachmentFile(state, att.filePath, name)
            : null;

          const kind: CaseAttachment['kind'] = isImg
            ? 'screenshot'
            : isTrace
            ? 'trace'
            : isVideo
            ? 'video'
            : 'other';

          savedAtts.push({
            name,
            contentType: ct,
            filePath: copied?.filePath || att.filePath,
            url: copied?.url,
            kind,
          });

          if (isImg && copied) {
            screenshots.push({
              label: name === 'screenshot' ? '失败现场截图' : name,
              url: copied.url,
              filePath: copied.filePath,
              source: 'attachment',
            });
          }
          if (isTrace && copied) {
            tracePath = copied.filePath;
          }
        }

        if (tracePath) {
          const traceFrames = this.extractTraceScreenshots(state, tracePath, 4);
          screenshots.push(...traceFrames);
        }

        c.attachments = savedAtts;
        c.screenshots = screenshots;
        c.tracePath = tracePath;
        changed = true;
      }
    }

    if (changed) {
      state.run.durationMs = Date.now() - new Date(state.run.startedAt).getTime();
      state.run.summary = buildRunSummary(
        state.run.workspaceName,
        state.run.cases,
        state.run.durationMs,
        state.previousRun,
        state.run.startedAt
      );
      saveRunRecord(state.run);
      this.broadcast({
        type: 'run:update',
        runId: state.run.id,
        workspaceId: state.run.workspaceId,
        payload: state.run,
      });
    }
  }

  private finalizeRun(state: ActiveRunState, finalStatus: TestRunRecord['status']): void {
    clearInterval(state.pollTimer);
    if (!this.activeRuns.has(state.run.id)) return;

    // Any cases that stayed pending/running when stopped
    for (const c of state.run.cases) {
      if (c.status === 'running' || c.status === 'pending') {
        c.status = state.stoppedByUser ? 'interrupted' : 'skipped';
      }
    }

    state.run.status = finalStatus;
    state.run.finishedAt = new Date().toISOString();
    state.run.durationMs =
      new Date(state.run.finishedAt).getTime() - new Date(state.run.startedAt).getTime();
    for (const c of state.run.cases) {
      c.businessDoc = extractCaseBusinessDoc(state.workspaceRoot, c);
    }
    state.run.summary = buildRunSummary(
      state.run.workspaceName,
      state.run.cases,
      state.run.durationMs,
      state.previousRun,
      state.run.startedAt
    );

    saveRunRecord(state.run);
    this.activeRuns.delete(state.run.id);
    if (this.workspaceLock.get(state.run.workspaceId) === state.run.id) {
      this.workspaceLock.delete(state.run.workspaceId);
    }

    this.broadcast({
      type: 'run:complete',
      runId: state.run.id,
      workspaceId: state.run.workspaceId,
      payload: state.run,
    });
  }
}
