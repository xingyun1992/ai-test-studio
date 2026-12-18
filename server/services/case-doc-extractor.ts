import fs from 'node:fs';
import path from 'node:path';
import type {
  CaseBusinessDoc,
  CaseScreenshot,
  RunCaseResult,
  TestRunRecord,
} from '../../shared/types.js';
import { getTraceFrames } from './trace-frames.js';
import { extractCaseAuditFromTrace, extractSmartMilestones } from './trace-audit.js';
import { buildFailureDiagnosis } from './failure-diagnosis.js';

function cleanCommentLine(raw: string): string {
  return raw
    .replace(/^\s*\/\*\*?/, '')
    .replace(/\*\/\s*$/, '')
    .replace(/^\s*\*\s?/, '')
    .replace(/^\s*\/\/\s?/, '')
    .trim();
}

function isSetupCase(c: RunCaseResult): boolean {
  const proj = (c.projectName || '').toLowerCase();
  const file = (c.file || '').toLowerCase();
  return proj.endsWith('-setup') || proj === 'setup' || file.includes('.setup.');
}

function extractLeadingJsDoc(lines: string[], targetLineIdx: number): string[] {
  // Walk upward from targetLineIdx - 1 skipping blank lines & single test.describe line if needed
  let idx = targetLineIdx - 1;
  while (idx >= 0 && lines[idx].trim() === '') idx -= 1;

  // Check if directly preceded by /** ... */ block
  const readBlockAbove = (endIdx: number): string[] => {
    if (endIdx < 0) return [];
    const endLine = lines[endIdx].trim();
    if (endLine.endsWith('*/')) {
      const collected: string[] = [];
      let i = endIdx;
      while (i >= 0) {
        const text = cleanCommentLine(lines[i]);
        if (text) collected.unshift(text);
        if (lines[i].trim().startsWith('/*')) break;
        i -= 1;
      }
      return collected;
    }
    if (endLine.startsWith('//')) {
      const collected: string[] = [];
      let i = endIdx;
      while (i >= 0 && lines[i].trim().startsWith('//')) {
        const text = cleanCommentLine(lines[i]);
        if (text) collected.unshift(text);
        i -= 1;
      }
      return collected;
    }
    return [];
  };

  const direct = readBlockAbove(idx);
  if (direct.length > 0) return direct;

  // Otherwise look for nearest test.describe above and read its JSDoc
  for (let i = idx; i >= Math.max(0, idx - 80); i -= 1) {
    if (/test\.describe\s*\(/.test(lines[i])) {
      let j = i - 1;
      while (j >= 0 && lines[j].trim() === '') j -= 1;
      return readBlockAbove(j);
    }
  }
  return [];
}

function extractTestBodyComments(lines: string[], startLineIdx: number): string[] {
  if (startLineIdx < 0 || startLineIdx >= lines.length) return [];

  // Scan forward until the next top-level test( / test.describe( or max 220 lines
  const endLimit = Math.min(lines.length, startLineIdx + 220);
  const numberedSteps: string[] = [];
  const generalComments: string[] = [];

  for (let i = startLineIdx + 1; i < endLimit; i += 1) {
    const trimmed = lines[i].trim();
    if (
      i > startLineIdx + 2 &&
      /^(?:test(?:\.(?:only|skip|fixme|describe))?\s*\()/.test(trimmed)
    ) {
      break;
    }
    if (!trimmed.startsWith('//')) continue;
    const text = cleanCommentLine(trimmed);
    if (!text) continue;
    // Skip technical / lint / cleanup comments
    if (/^(?:eslint|@ts-|TODO|FIXME|NOTE|debug)/i.test(text)) continue;
    if (!/[\u4e00-\u9fa5]/.test(text)) continue;
    if (text.length < 4 || text.length > 90) continue;

    if (/^(?:[0-9]{1,2}[.、)）]|步骤\s*[0-9一二三四五六七八九十]|Step\s*[0-9])/i.test(text)) {
      numberedSteps.push(text.replace(/^(?:[0-9]{1,2}[.、)）]\s*)/, ''));
    } else if (!text.includes('严格逆序清理') && !text.includes('防止')) {
      generalComments.push(text);
    }
  }

  return numberedSteps.length > 0 ? numberedSteps : generalComments.slice(0, 8);
}

function parseObjectivesFromDoc(docLines: string[]): { goal: string; objectives: string[] } {
  const goalParts: string[] = [];
  const objectives: string[] = [];

  for (const line of docLines) {
    if (/^[0-9]{1,2}[.、)）]/.test(line) || /^[-•*]\s+/.test(line)) {
      objectives.push(line.replace(/^(?:[0-9]{1,2}[.、)）]|[-•*])\s*/, '').trim());
    } else {
      goalParts.push(line);
    }
  }

  return {
    goal: goalParts.join(' ').trim(),
    objectives,
  };
}

export function extractCaseBusinessDoc(
  workspaceRoot: string,
  c: RunCaseResult
): CaseBusinessDoc {
  const setup = isSetupCase(c);

  // 1. Annotations from describeCase / recordCheckResult
  const annGoal = c.annotations.find((a) => a.type === '测试目标')?.description?.trim() || '';
  const annCriteria = c.annotations.find((a) => a.type === '合格标准')?.description?.trim() || '';
  const annChecks = c.annotations
    .filter((a) => a.type.startsWith('验收项'))
    .map((a) => ({
      text: `${a.type.replace(/^验收项[:：]?/, '').trim()}${a.description ? `：${a.description}` : ''}`,
      status: 'passed' as const,
    }));

  // 2. Parse source file comments (JSDoc + numbered step comments inside test body)
  // Prefer sourceFile when test() is dynamically registered inside a shared helper file.
  let jsDocLines: string[] = [];
  let sourceFlowSteps: string[] = [];

  const docTargetFile = c.sourceFile || c.file;
  if (workspaceRoot && docTargetFile) {
    const absFile = path.resolve(workspaceRoot, docTargetFile);
    if (fs.existsSync(absFile)) {
      try {
        const lines = fs.readFileSync(absFile, 'utf8').split(/\r?\n/);
        let lineIdx = c.line > 0 ? c.line - 1 : -1;
        if (lineIdx < 0 || lineIdx >= lines.length || !lines[lineIdx].includes('test')) {
          // Fallback: search by title snippet
          const titlePrefix = c.title.slice(0, 18);
          lineIdx = lines.findIndex((l) => l.includes(titlePrefix));
        }
        if (lineIdx >= 0) {
          jsDocLines = extractLeadingJsDoc(lines, lineIdx);
          sourceFlowSteps = extractTestBodyComments(lines, lineIdx);
        }
      } catch {
        // ignore read failures
      }
    }
  }

  const parsedDoc = parseObjectivesFromDoc(jsDocLines);

  // Feature name: prefer suite name or cleaned title
  const featureName =
    c.suitePath[0] ||
    (jsDocLines[0] && jsDocLines[0].length <= 48 ? jsDocLines[0] : '') ||
    c.title;

  // Goal
  const goal =
    annGoal ||
    parsedDoc.goal ||
    (setup
      ? '在正式执行业务用例前，自动完成登录鉴权并缓存浏览器会话与菜单权限数据。'
      : `自动验证「${c.title}」核心业务功能及前后端链路正常、无运行时异常。`);

  // Objectives / pass criteria
  const objectives =
    annCriteria
      ? annCriteria
          .split(/\s*\|\s*/)
          .map((s) => s.replace(/^\d+\.\s*/, '').trim())
          .filter(Boolean)
      : parsedDoc.objectives.length > 0
      ? parsedDoc.objectives
      : [];

  // Flow steps priority:
  // a) Explicit test.step(...) business steps executed in the test
  // b) Numbered Chinese comments extracted from the test source code
  // c) Arrow chain (`A -> B -> C`) parsed from the test title
  // d) Key summarized executed steps (open page / click / fill)
  const explicitTestSteps = c.steps
    .filter((s) => s.category === 'test.step' && s.displayTitle)
    .map((s) => s.displayTitle);

  let flowSteps: string[] = [];
  if (explicitTestSteps.length > 0) {
    flowSteps = explicitTestSteps;
  } else if (sourceFlowSteps.length > 0) {
    flowSteps = sourceFlowSteps;
  } else if (c.title.includes('->') || c.title.includes('→')) {
    flowSteps = c.title
      .replace(/^[A-Z0-9_-]+\s+/, '')
      .split(/\s*(?:->|→)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
  } else {
    const keyExecuted: string[] = [];
    for (const s of c.steps) {
      if (s.category === 'hook') continue;
      if (
        s.displayTitle.startsWith('打开页面') ||
        s.displayTitle.startsWith('点击') ||
        s.displayTitle.startsWith('勾选') ||
        s.displayTitle.startsWith('调用接口')
      ) {
        if (keyExecuted[keyExecuted.length - 1] !== s.displayTitle) {
          keyExecuted.push(s.displayTitle);
        }
      }
      if (keyExecuted.length >= 6) break;
    }
    flowSteps = keyExecuted;
  }

  // Verified checks: combine recordCheckResult annotations + executed Chinese business assertions
  const assertionChecks: Array<{ text: string; status: 'passed' | 'failed' }> = [];
  const seenChecks = new Set<string>(annChecks.map((x) => x.text));

  for (const s of c.steps) {
    if (!s.displayTitle.startsWith('业务断言：')) continue;
    let clean = s.displayTitle
      .replace(/^业务断言：/, '')
      .replace(/\s+(?:locator|getByRole|getByText|getByLabel|getByTestId|page)\([\s\S]*$/, '')
      .replace(/[:：]\s*\{[\s\S]*$/, '')
      .trim();
    if (s.status !== 'failed') {
      clean = clean
        .replace(/保存失败$/, '保存成功')
        .replace(/审核失败$/, '审核成功')
        .replace(/提交失败$/, '提交成功')
        .replace(/删除失败$/, '删除成功')
        .replace(/未渲染出可见主容器/, '正常渲染出可见主容器')
        .replace(/^页面\s+\/\S+\s+/, '目标页面');
    }
    if (!clean || seenChecks.has(clean)) continue;
    seenChecks.add(clean);
    assertionChecks.push({
      text: clean,
      status: s.status === 'failed' ? 'failed' : 'passed',
    });
  }

  const verifiedChecks = [...annChecks, ...assertionChecks].slice(0, 12);

  return {
    isSetup: setup,
    featureName,
    goal,
    objectives,
    flowSteps,
    verifiedChecks,
  };
}

function refreshRealScreenshots(runId: string, c: RunCaseResult): CaseScreenshot[] {
  const explicitAttachments = (c.screenshots || []).filter((s) => s.source === 'attachment');
  if (!c.tracePath || !fs.existsSync(c.tracePath)) {
    return c.screenshots || [];
  }
  try {
    const tf = getTraceFrames(runId, c.id, c.tracePath, false);
    if (!tf.frames.length) return explicitAttachments;

    // Skip the very first frame if we have >= 6 frames (often blank before first render)
    const pool = tf.frames.length >= 6 ? tf.frames.slice(1) : tf.frames;
    const maxCount = 4;
    const pickedIndices = new Set<number>();
    if (pool.length <= maxCount) {
      pool.forEach((_, idx) => pickedIndices.add(idx));
    } else {
      for (let i = 0; i < maxCount; i += 1) {
        pickedIndices.add(Math.round((i * (pool.length - 1)) / (maxCount - 1)));
      }
    }
    const sorted = Array.from(pickedIndices).sort((a, b) => a - b);
    const traceShots: CaseScreenshot[] = sorted.map((poolIdx, idx) => {
      const f = pool[poolIdx];
      const label =
        idx === 0
          ? `初始画面 (${(f.offsetMs / 1000).toFixed(1)}s)`
          : idx === sorted.length - 1
          ? `结束画面 (${(f.offsetMs / 1000).toFixed(1)}s)`
          : `过程画面 #${idx + 1} (${(f.offsetMs / 1000).toFixed(1)}s)`;
      return {
        label,
        url: f.url,
        filePath: `trace::${c.tracePath}::${f.sha1}`,
        source: 'trace',
      };
    });
    return [...explicitAttachments, ...traceShots];
  } catch {
    return c.screenshots || [];
  }
}

export function enrichRunWithBusinessDocs(
  run: TestRunRecord,
  workspaceRoot: string
): TestRunRecord {
  return {
    ...run,
    cases: run.cases.map((c) => {
      const baseDoc = extractCaseBusinessDoc(workspaceRoot, c);
      const audit = extractCaseAuditFromTrace(c.tracePath, c.id, c.title);
      const milestones = extractSmartMilestones(run.id, c.id, c.tracePath, true);
      const failureDiagnosis = buildFailureDiagnosis(workspaceRoot, c, audit);
      return {
        ...c,
        ...(failureDiagnosis ? { friendlyError: failureDiagnosis.headline } : {}),
        businessDoc: {
          ...baseDoc,
          audit,
          milestones,
          ...(failureDiagnosis ? { failureDiagnosis } : {}),
        },
        screenshots: refreshRealScreenshots(run.id, c),
      };
    }),
  };
}
