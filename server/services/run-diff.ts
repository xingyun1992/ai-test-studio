import type {
  CaseStatus,
  RunCaseResult,
  RunDiffCaseItem,
  RunDiffResponse,
  RunListItem,
  TestRunRecord,
} from '../../shared/types.js';

function isFailStatus(st?: CaseStatus): boolean {
  return st === 'failed' || st === 'timedOut';
}

function isSetupCase(c: RunCaseResult): boolean {
  return (
    Boolean(c.businessDoc?.isSetup) ||
    c.projectName.toLowerCase().endsWith('-setup') ||
    c.file.toLowerCase().includes('.setup.')
  );
}

function toListItem(run: TestRunRecord): RunListItem {
  return {
    id: run.id,
    workspaceId: run.workspaceId,
    workspaceName: run.workspaceName,
    configFile: run.configFile,
    status: run.status,
    startedAt: run.startedAt,
    finishedAt: run.finishedAt,
    durationMs: run.durationMs,
    total: run.summary.total,
    passed: run.summary.passed,
    failed: run.summary.failed,
    skipped: run.summary.skipped,
    passRate: run.summary.passRate,
    newFailures: run.summary.newFailures,
    label: run.options.label,
    envProfileName: run.envProfileName,
    triggeredBy: run.triggeredBy,
    triggerSource: run.triggerSource,
    artifactsCleanedAt: run.artifactsCleanedAt,
  };
}

export function computeRunDiff(baseRun: TestRunRecord, compareRun: TestRunRecord): RunDiffResponse {
  const baseCases = baseRun.cases.filter((c) => !isSetupCase(c));
  const compareCases = compareRun.cases.filter((c) => !isSetupCase(c));

  const baseMap = new Map<string, RunCaseResult>();
  for (const c of baseCases) baseMap.set(c.caseKey, c);

  const compareMap = new Map<string, RunCaseResult>();
  for (const c of compareCases) compareMap.set(c.caseKey, c);

  const allKeys = Array.from(new Set([...baseMap.keys(), ...compareMap.keys()]));
  const items: RunDiffCaseItem[] = [];

  let regressed = 0;
  let fixed = 0;
  let stillFailed = 0;
  let stillPassed = 0;
  let added = 0;
  let removed = 0;
  let slowerCount = 0;

  for (const key of allKeys) {
    const b = baseMap.get(key);
    const c = compareMap.get(key);
    const baseDur = b?.durationMs || 0;
    const compDur = c?.durationMs || 0;
    const deltaMs = b && c ? compDur - baseDur : 0;

    let changeKind: RunDiffCaseItem['changeKind'] = 'other';
    if (!b && c) {
      changeKind = 'added';
      added += 1;
    } else if (b && !c) {
      changeKind = 'removed';
      removed += 1;
    } else if (b && c) {
      const bFail = isFailStatus(b.status);
      const cFail = isFailStatus(c.status);
      if (!bFail && cFail) {
        changeKind = 'regressed';
        regressed += 1;
      } else if (bFail && c.status === 'passed') {
        changeKind = 'fixed';
        fixed += 1;
      } else if (bFail && cFail) {
        changeKind = 'still_failed';
        stillFailed += 1;
      } else if (b.status === 'passed' && c.status === 'passed') {
        changeKind = 'still_passed';
        stillPassed += 1;
      }

      if (baseDur > 0 && deltaMs > 500 && deltaMs / baseDur >= 0.3) {
        slowerCount += 1;
      }
    }

    const ref = c || b!;
    items.push({
      caseKey: key,
      title: ref.title,
      file: ref.file,
      projectName: ref.projectName,
      baseStatus: b?.status,
      compareStatus: c?.status,
      baseDurationMs: baseDur,
      compareDurationMs: compDur,
      deltaDurationMs: deltaMs,
      baseError: b?.friendlyError || b?.errorMessage,
      compareError: c?.friendlyError || c?.errorMessage,
      changeKind,
    });
  }

  const orderWeight: Record<RunDiffCaseItem['changeKind'], number> = {
    regressed: 0,
    still_failed: 1,
    fixed: 2,
    added: 3,
    removed: 4,
    other: 5,
    still_passed: 6,
  };
  items.sort((a, b) => {
    const wa = orderWeight[a.changeKind];
    const wb = orderWeight[b.changeKind];
    if (wa !== wb) return wa - wb;
    return b.deltaDurationMs - a.deltaDurationMs;
  });

  return {
    baseRun: toListItem(baseRun),
    compareRun: toListItem(compareRun),
    summary: {
      regressed,
      fixed,
      stillFailed,
      stillPassed,
      added,
      removed,
      slowerCount,
      passRateDelta: Number((compareRun.summary.passRate - baseRun.summary.passRate).toFixed(1)),
      durationDeltaMs: compareRun.durationMs - baseRun.durationMs,
    },
    cases: items,
  };
}
