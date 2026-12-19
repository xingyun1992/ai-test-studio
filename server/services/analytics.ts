import type {
  CaseStatus,
  FlakyAnalyticsResponse,
  FlakyCaseItem,
  RunCaseResult,
  TestRunRecord,
} from '../../shared/types.js';

function isFailStatus(st: CaseStatus): boolean {
  return st === 'failed' || st === 'timedOut';
}

function isSetupCase(c: RunCaseResult): boolean {
  return (
    Boolean(c.businessDoc?.isSetup) ||
    c.projectName.toLowerCase().endsWith('-setup') ||
    c.file.toLowerCase().includes('.setup.')
  );
}

/**
 * Analyze a list of completed TestRunRecords (ordered newest -> oldest) to identify
 * flaky (status-flipping) and high-failure test cases across runs.
 */
export function computeFlakyAnalytics(runs: TestRunRecord[]): FlakyAnalyticsResponse {
  // Process chronologically oldest -> newest so status flips are tracked accurately
  const chronological = [...runs].sort(
    (a, b) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime()
  );

  interface Acc {
    caseKey: string;
    title: string;
    file: string;
    workspaceId: string;
    workspaceName: string;
    totalRuns: number;
    failedRuns: number;
    passedRuns: number;
    flakyFlips: number;
    totalDurationMs: number;
    prevOutcome: 'pass' | 'fail' | null;
    lastStatus: CaseStatus;
    lastFailedRunId?: string;
    lastFailedAt?: string;
    lastError?: string;
  }

  const map = new Map<string, Acc>();

  for (const run of chronological) {
    for (const c of run.cases || []) {
      if (isSetupCase(c)) continue;
      if (c.status !== 'passed' && !isFailStatus(c.status)) continue;

      const mapKey = `${run.workspaceId}::${c.caseKey}`;
      let acc = map.get(mapKey);
      if (!acc) {
        acc = {
          caseKey: c.caseKey,
          title: c.title,
          file: c.file,
          workspaceId: run.workspaceId,
          workspaceName: run.workspaceName,
          totalRuns: 0,
          failedRuns: 0,
          passedRuns: 0,
          flakyFlips: 0,
          totalDurationMs: 0,
          prevOutcome: null,
          lastStatus: c.status,
        };
        map.set(mapKey, acc);
      }

      const outcome: 'pass' | 'fail' = isFailStatus(c.status) ? 'fail' : 'pass';
      if (acc.prevOutcome !== null && acc.prevOutcome !== outcome) {
        acc.flakyFlips += 1;
      }
      acc.prevOutcome = outcome;
      acc.totalRuns += 1;
      acc.totalDurationMs += Math.max(0, c.durationMs || 0);
      acc.lastStatus = c.status;
      acc.title = c.title;
      acc.file = c.file;

      if (outcome === 'fail') {
        acc.failedRuns += 1;
        acc.lastFailedRunId = run.id;
        acc.lastFailedAt = run.startedAt;
        acc.lastError = c.friendlyError || c.errorMessage || acc.lastError;
      } else {
        acc.passedRuns += 1;
      }
    }
  }

  const items: FlakyCaseItem[] = [];
  for (const acc of map.values()) {
    if (acc.failedRuns === 0) continue;
    items.push({
      caseKey: acc.caseKey,
      title: acc.title,
      file: acc.file,
      workspaceId: acc.workspaceId,
      workspaceName: acc.workspaceName,
      totalRuns: acc.totalRuns,
      failedRuns: acc.failedRuns,
      passedRuns: acc.passedRuns,
      flakyFlips: acc.flakyFlips,
      failureRate: Number(((acc.failedRuns / acc.totalRuns) * 100).toFixed(1)),
      avgDurationMs: Math.round(acc.totalDurationMs / acc.totalRuns),
      lastStatus: acc.lastStatus,
      lastFailedRunId: acc.lastFailedRunId,
      lastFailedAt: acc.lastFailedAt,
      lastError: acc.lastError,
    });
  }

  // Sort by flaky flips & failed count descending
  items.sort((a, b) => {
    const scoreA = a.flakyFlips * 3 + a.failedRuns * 2 + a.failureRate / 25;
    const scoreB = b.flakyFlips * 3 + b.failedRuns * 2 + b.failureRate / 25;
    if (scoreB !== scoreA) return scoreB - scoreA;
    return b.failedRuns - a.failedRuns;
  });

  return {
    analyzedRuns: chronological.length,
    flakyCount: items.filter((i) => i.flakyFlips > 0).length,
    topFailingCount: items.length,
    items: items.slice(0, 60),
  };
}
