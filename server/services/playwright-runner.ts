import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  CaseAttachment,
  CaseScreenshot,
  RunCaseResult,
  RunCaseTarget,
  RunOptions,
  StepRecord,
  TaskQueueItem,
  TestRunRecord,
  TriggerSource,
  Workspace,
  WorkspaceEnvProfile,
  WsServerMessage,
} from '../../shared/types.js';
import {
  getEnvProfile,
  getPreviousCompletedRun,
  getRunRecord,
  getWorkspaceScan,
  listRuns,
  RUNS_DIR,
  saveRunRecord,
  STUDIO_ROOT,
  updateScheduledJob,
} from '../db.js';
import { buildRunSummary } from './conclusion-builder.js';
import { buildWorkspaceRuntimeEnv } from './env-loader.js';
import { notifyRunCompleted } from './notifier.js';
import { resolvePlaywrightCli } from './playwright-scanner.js';
import { buildFriendlyError, stripAnsi, translateStepTitle } from './step-translator.js';
import { extractRepresentativeScreencastFrames } from './trace-frames.js';
import { extractCaseBusinessDoc } from './case-doc-extractor.js';

type Broadcaster = (msg: WsServerMessage) => void;

export interface StartRunMeta {
  triggeredBy?: string;
  triggerSource?: TriggerSource;
  envProfile?: WorkspaceEnvProfile;
  explicitWebhookId?: string;
  scheduledJobId?: string;
  baseUrl?: string;
}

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
  baseDurationMs: number;
  segmentStartedAt: number;
  launchTargetKeys: Set<string>;
  explicitWebhookId?: string;
  scheduledJobId?: string;
  baseUrl?: string;
  saveChain: Promise<void>;
  lastDbSavedAt: number;
}

interface QueuedRunItem {
  run: TestRunRecord;
  workspace: Workspace;
  options: RunOptions;
  isResume?: boolean;
  baseDurationMs?: number;
  meta?: StartRunMeta;
}

const REPORTER_PATH = path.join(STUDIO_ROOT, 'reporter', 'studio-reporter.cjs');
const SPEC_FILE_RE = /\.(spec|test|setup)\.(ts|js|mjs|cjs)$/i;

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function normalizePosix(p: string): string {
  return (p || '').trim().replace(/\\/g, '/');
}

function resolveFallbackSpecFile(
  workspaceRoot: string,
  candidateRaw: string,
  testDirs: string[]
): string | null {
  const cleaned = normalizePosix(candidateRaw);
  if (!cleaned) return null;
  const bases = [...testDirs, workspaceRoot];
  for (const base of bases) {
    const abs = path.resolve(base, cleaned);
    if (fs.existsSync(abs)) {
      return path.relative(workspaceRoot, abs).replace(/\\/g, '/');
    }
  }
  return null;
}

function cleanDescribeSuitePath(suitePath: string[]): string[] {
  return (suitePath || []).filter((s) => {
    const trimmed = (s || '').trim();
    return Boolean(trimmed) && !SPEC_FILE_RE.test(trimmed);
  });
}

export class PlaywrightRunnerService {
  private activeRuns = new Map<string, ActiveRunState>(); // runId -> state
  private workspaceLock = new Map<string, string>(); // workspaceId -> runId
  private queuedRuns = new Map<string, QueuedRunItem>(); // runId -> queued item
  private workspaceQueues = new Map<string, string[]>(); // workspaceId -> FIFO runId[]
  private broadcast: Broadcaster;

  constructor(broadcast: Broadcaster) {
    this.broadcast = broadcast;
  }

  getActiveRunForWorkspace(workspaceId: string): TestRunRecord | null {
    const runId = this.workspaceLock.get(workspaceId);
    if (!runId) return null;
    return this.activeRuns.get(runId)?.run ?? null;
  }

  async getLiveRun(runId: string): Promise<TestRunRecord | null> {
    return (
      this.activeRuns.get(runId)?.run ??
      this.queuedRuns.get(runId)?.run ??
      (await getRunRecord(runId))
    );
  }

  getQueuePosition(workspaceId: string, runId: string): number | null {
    const q = this.workspaceQueues.get(workspaceId);
    if (!q) return null;
    const idx = q.indexOf(runId);
    return idx >= 0 ? idx + 1 : null;
  }

  private toTaskItem(run: TestRunRecord, queuePosition: number | null): TaskQueueItem {
    const runningCase =
      run.cases.find((c) => c.status === 'running' && !c.file.includes('.setup.')) ||
      run.cases.find((c) => c.status === 'running');
    const latestStep = runningCase
      ? [...runningCase.steps]
          .reverse()
          .find((st) => st.category !== 'hook' && st.displayTitle)
      : undefined;
    const completed = run.cases.filter(
      (c) =>
        c.status === 'passed' ||
        c.status === 'failed' ||
        c.status === 'timedOut' ||
        c.status === 'skipped'
    ).length;
    const total = run.summary.total || run.cases.length;
    const remaining =
      run.status === 'stopped' || run.status === 'error'
        ? run.cases.filter(
            (c) =>
              c.status === 'pending' ||
              c.status === 'running' ||
              c.status === 'interrupted' ||
              c.status === 'skipped'
          ).length
        : Math.max(0, total - completed);
    const activeState = this.activeRuns.get(run.id);
    const durationMs = activeState
      ? activeState.baseDurationMs + Math.max(0, Date.now() - activeState.segmentStartedAt)
      : run.status === 'running'
      ? Math.max(run.durationMs || 0, Date.now() - new Date(run.startedAt).getTime())
      : run.durationMs || 0;

    return {
      id: run.id,
      workspaceId: run.workspaceId,
      workspaceName: run.workspaceName,
      configFile: run.configFile,
      status: run.status,
      label: run.options.label,
      envProfileName: run.envProfileName ?? run.options.envProfileName,
      triggeredBy: run.triggeredBy,
      triggerSource: run.triggerSource,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      durationMs,
      queuePosition,
      total,
      completed,
      passed: run.summary.passed,
      failed: run.summary.failed,
      skipped: run.summary.skipped,
      running: run.summary.running,
      remaining,
      passRate: run.summary.passRate,
      currentCaseKey: runningCase?.caseKey,
      currentCaseTitle: runningCase?.title,
      currentStepTitle: latestStep?.displayTitle,
    };
  }

  async listTasks(recentFinishedLimit = 12): Promise<TaskQueueItem[]> {
    const items: TaskQueueItem[] = [];
    const seen = new Set<string>();

    // 1. All currently running tasks across workspaces (newest first)
    const activeList = Array.from(this.activeRuns.values()).sort(
      (a, b) => new Date(b.run.startedAt).getTime() - new Date(a.run.startedAt).getTime()
    );
    for (const st of activeList) {
      seen.add(st.run.id);
      items.push(this.toTaskItem(st.run, null));
    }

    // 2. All queued tasks ordered by FIFO queue position per workspace
    for (const [, queueIds] of this.workspaceQueues.entries()) {
      queueIds.forEach((qid, idx) => {
        const qItem = this.queuedRuns.get(qid);
        if (!qItem || seen.has(qid)) return;
        seen.add(qid);
        items.push(this.toTaskItem(qItem.run, idx + 1));
      });
    }

    // 3. Recent completed tasks from MySQL
    if (recentFinishedLimit > 0) {
      const recent = await listRuns(undefined, recentFinishedLimit + seen.size + 4);
      let addedRecent = 0;
      for (const r of recent) {
        if (seen.has(r.id)) continue;
        if (r.status === 'running' || r.status === 'queued') continue;
        seen.add(r.id);
        const executedCount = r.passed + r.failed;
        const completedCount = Math.min(r.total, executedCount + r.skipped);
        const remainingCount =
          r.status === 'stopped' || r.status === 'error'
            ? Math.max(0, r.total - executedCount)
            : Math.max(0, r.total - completedCount);
        items.push({
          id: r.id,
          workspaceId: r.workspaceId,
          workspaceName: r.workspaceName,
          configFile: r.configFile,
          status: r.status,
          label: r.label,
          envProfileName: r.envProfileName,
          triggeredBy: r.triggeredBy,
          triggerSource: r.triggerSource,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
          durationMs: r.durationMs,
          queuePosition: null,
          total: r.total,
          completed: completedCount,
          passed: r.passed,
          failed: r.failed,
          skipped: r.skipped,
          running: 0,
          remaining: remainingCount,
          passRate: r.passRate,
        });
        addedRecent += 1;
        if (addedRecent >= recentFinishedLimit) break;
      }
    }

    return items;
  }

  private async broadcastTasks(triggerRunId: string, workspaceId: string): Promise<void> {
    try {
      const tasks = await this.listTasks();
      this.broadcast({
        type: 'tasks:update',
        runId: triggerRunId,
        workspaceId,
        payload: { tasks },
      });
    } catch {
      // ignore broadcast errors
    }
  }

  private async normalizeTargets(workspace: Workspace, targets: RunCaseTarget[]): Promise<RunCaseTarget[]> {
    const cachedScan = await getWorkspaceScan(workspace.id);
    const scanTestDirs = (cachedScan?.projects || [])
      .map((p) => (p.testDir ? path.resolve(workspace.rootPath, p.testDir) : ''))
      .filter(Boolean);

    return targets.map((t) => {
      let file = normalizePosix(t.file);
      let sourceFile = t.sourceFile ? normalizePosix(t.sourceFile) : undefined;
      let suitePath = t.suitePath || [];

      if (!SPEC_FILE_RE.test(file) && suitePath[0] && SPEC_FILE_RE.test(suitePath[0])) {
        const resolved = resolveFallbackSpecFile(workspace.rootPath, suitePath[0], scanTestDirs);
        if (resolved) {
          sourceFile = sourceFile || file;
          file = resolved;
          suitePath = suitePath.slice(1);
        }
      }

      const normProj = (t.projectName || '').trim();
      const caseKey = `${normProj || 'default'}::${file}::${t.title}`;
      return {
        ...t,
        projectName: normProj,
        file,
        ...(sourceFile && sourceFile !== file ? { sourceFile } : { sourceFile: undefined }),
        suitePath,
        caseKey,
      };
    });
  }

  private getNextArtifactCounter(artifactsDir: string): number {
    try {
      if (!fs.existsSync(artifactsDir)) return 0;
      const files = fs.readdirSync(artifactsDir);
      let maxNum = files.length;
      for (const f of files) {
        const m = /^(\d+)-/.exec(f);
        if (m) {
          const n = Number(m[1]);
          if (Number.isFinite(n) && n > maxNum) maxNum = n;
        }
      }
      return maxNum;
    } catch {
      return 0;
    }
  }

  async startRun(
    workspace: Workspace,
    options: RunOptions,
    meta?: StartRunMeta
  ): Promise<TestRunRecord> {
    const runId = `run-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
    const previousRun = await getPreviousCompletedRun(workspace.id, runId);
    const startedAt = new Date().toISOString();

    const envProfile =
      meta?.envProfile ||
      (options.envProfileId ? await getEnvProfile(options.envProfileId) : null) ||
      undefined;

    const normalizedTargets = await this.normalizeTargets(workspace, options.targets);
    const normalizedOptions: RunOptions = {
      ...options,
      envProfileId: envProfile?.id ?? options.envProfileId,
      envProfileName: envProfile?.name ?? options.envProfileName,
      targets: normalizedTargets,
    };

    const initialCases: RunCaseResult[] = normalizedTargets.map((t) => ({
      id: t.id,
      caseKey: t.caseKey,
      projectName: t.projectName,
      file: t.file,
      ...(t.sourceFile ? { sourceFile: t.sourceFile } : {}),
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

    const existingRunId = this.workspaceLock.get(workspace.id);
    const isBusy = Boolean(existingRunId && this.activeRuns.has(existingRunId));

    const run: TestRunRecord = {
      id: runId,
      workspaceId: workspace.id,
      workspaceName: workspace.name,
      configFile: workspace.configFile,
      status: isBusy ? 'queued' : 'running',
      startedAt,
      finishedAt: null,
      durationMs: 0,
      envProfileId: envProfile?.id ?? options.envProfileId,
      envProfileName: envProfile?.name ?? options.envProfileName,
      triggeredBy: meta?.triggeredBy,
      triggerSource: meta?.triggerSource || 'manual',
      options: normalizedOptions,
      cases: initialCases,
      summary: buildRunSummary(workspace.name, initialCases, 0, previousRun, startedAt),
      rawLogs: isBusy
        ? ['[Studio] 当前工作区已有测试正在执行，本任务已自动加入排队队列，前序任务完成后将自动开始。']
        : [],
    };

    const effectiveMeta: StartRunMeta = { ...meta, envProfile };

    if (isBusy) {
      await saveRunRecord(run);
      this.queuedRuns.set(runId, {
        run,
        workspace,
        options: normalizedOptions,
        isResume: false,
        baseDurationMs: 0,
        meta: effectiveMeta,
      });
      const q = this.workspaceQueues.get(workspace.id) || [];
      q.push(runId);
      this.workspaceQueues.set(workspace.id, q);

      this.broadcast({
        type: 'run:update',
        runId,
        workspaceId: workspace.id,
        payload: run,
      });
      void this.broadcastTasks(runId, workspace.id);
      return run;
    }

    return this.launchRun(workspace, run, normalizedOptions, {
      isResume: false,
      baseDurationMs: 0,
      meta: effectiveMeta,
    });
  }

  /**
   * Resume an interrupted/stopped/errored run OR rerun failed/single cases IN-PLACE on the same TestRunRecord:
   * preserves all previously completed case results (steps, screenshots, trace, status)
   * while resetting and executing only the specified target cases.
   */
  async resumeRun(
    workspace: Workspace,
    oldRun: TestRunRecord,
    remainingTargets: RunCaseTarget[],
    opts?: {
      includeFailed?: boolean;
      actionLabel?: string;
      triggeredBy?: string;
      triggerSource?: TriggerSource;
      baseUrl?: string;
    }
  ): Promise<TestRunRecord> {
    if (this.activeRuns.has(oldRun.id) || this.queuedRuns.has(oldRun.id)) {
      throw new Error('该任务当前仍在执行或排队中，请等待完成或先停止。');
    }

    const normalizedRemaining = await this.normalizeTargets(workspace, remainingTargets);
    if (normalizedRemaining.length === 0) {
      throw new Error('没有需要继续执行的用例。');
    }

    const remainingKeySet = new Set(normalizedRemaining.map((t) => t.caseKey));
    const remainingIdSet = new Set(normalizedRemaining.map((t) => t.id));
    const normProject = (p?: string) => {
      const trimmed = (p || '').trim();
      return trimmed === 'default' ? '' : trimmed;
    };

    const run: TestRunRecord = JSON.parse(JSON.stringify(oldRun)) as TestRunRecord;

    let preservedCompleted = 0;
    for (const c of run.cases) {
      const matchedTarget =
        remainingKeySet.has(c.caseKey) ||
        remainingIdSet.has(c.id) ||
        normalizedRemaining.some(
          (t) =>
            normalizePosix(t.file) === normalizePosix(c.file) &&
            t.title === c.title &&
            normProject(t.projectName) === normProject(c.projectName)
        );

      if (matchedTarget) {
        c.status = 'pending';
        c.durationMs = 0;
        c.startedAt = undefined;
        c.finishedAt = undefined;
        c.errorMessage = undefined;
        c.errorStack = undefined;
        c.friendlyError = undefined;
        c.annotations = [];
        c.attachments = [];
        c.screenshots = [];
        c.tracePath = undefined;
        c.steps = [];
        c.logs = [];
        c.businessDoc = undefined;
      } else if (
        c.status === 'passed' ||
        c.status === 'failed' ||
        c.status === 'timedOut' ||
        c.status === 'skipped'
      ) {
        preservedCompleted += 1;
      }
    }

    for (const t of normalizedRemaining) {
      const exists = run.cases.some(
        (c) =>
          c.caseKey === t.caseKey ||
          c.id === t.id ||
          (normalizePosix(c.file) === normalizePosix(t.file) &&
            c.title === t.title &&
            normProject(c.projectName) === normProject(t.projectName))
      );
      if (!exists) {
        run.cases.push({
          id: t.id,
          caseKey: t.caseKey,
          projectName: t.projectName,
          file: t.file,
          ...(t.sourceFile ? { sourceFile: t.sourceFile } : {}),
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
        });
      }
    }

    const baseDurationMs = Math.max(0, run.durationMs || 0);
    const previousRun = await getPreviousCompletedRun(workspace.id, run.id);
    const envProfile =
      (run.envProfileId ? await getEnvProfile(run.envProfileId) : null) || undefined;

    const launchOptions: RunOptions = {
      ...run.options,
      targets: normalizedRemaining,
    };

    const existingRunId = this.workspaceLock.get(workspace.id);
    const isBusy = Boolean(existingRunId && this.activeRuns.has(existingRunId));

    run.status = isBusy ? 'queued' : 'running';
    run.finishedAt = null;
    if (opts?.triggeredBy) run.triggeredBy = opts.triggeredBy;
    if (opts?.triggerSource) run.triggerSource = opts.triggerSource;
    run.summary = buildRunSummary(workspace.name, run.cases, baseDurationMs, previousRun, run.startedAt);
    const actionText =
      opts?.actionLabel || (opts?.includeFailed ? '续跑剩余与失败用例' : '续跑剩余未完成用例');
    run.rawLogs = [
      ...(run.rawLogs || []).slice(-450),
      `[Studio] ${actionText}：本次将执行 ${normalizedRemaining.length} 条，保留此前已完成的 ${preservedCompleted} 条结果${
        isBusy ? '（当前工作区忙碌，已加入排队队列）' : '...'
      }`,
    ];

    const effectiveMeta: StartRunMeta = {
      triggeredBy: opts?.triggeredBy || run.triggeredBy,
      triggerSource: opts?.triggerSource || 'resume',
      envProfile,
      baseUrl: opts?.baseUrl,
    };

    if (isBusy) {
      await saveRunRecord(run);
      this.queuedRuns.set(run.id, {
        run,
        workspace,
        options: launchOptions,
        isResume: true,
        baseDurationMs,
        meta: effectiveMeta,
      });
      const q = this.workspaceQueues.get(workspace.id) || [];
      q.push(run.id);
      this.workspaceQueues.set(workspace.id, q);

      this.broadcast({
        type: 'run:update',
        runId: run.id,
        workspaceId: workspace.id,
        payload: run,
      });
      void this.broadcastTasks(run.id, workspace.id);
      return run;
    }

    return this.launchRun(workspace, run, launchOptions, {
      isResume: true,
      baseDurationMs,
      meta: effectiveMeta,
    });
  }

  private async launchRun(
    workspace: Workspace,
    run: TestRunRecord,
    options: RunOptions,
    launchMeta?: { isResume?: boolean; baseDurationMs?: number; meta?: StartRunMeta }
  ): Promise<TestRunRecord> {
    const runId = run.id;
    const isResume = Boolean(launchMeta?.isResume);
    const baseDurationMs = Math.max(0, launchMeta?.baseDurationMs ?? 0);
    const meta = launchMeta?.meta;
    const cliPath = resolvePlaywrightCli(workspace.rootPath);
    const runDir = path.join(RUNS_DIR, runId);
    const artifactsDir = path.join(runDir, 'artifacts');
    fs.mkdirSync(artifactsDir, { recursive: true });
    const eventsFile = path.join(
      runDir,
      isResume ? `events-resume-${Date.now()}.ndjson` : 'events.ndjson'
    );
    fs.writeFileSync(eventsFile, '', 'utf8');

    const [previousRun, cachedScan] = await Promise.all([
      getPreviousCompletedRun(workspace.id, runId),
      getWorkspaceScan(workspace.id),
    ]);
    const normalizedTargets = options.targets;
    const launchTargetKeys = new Set(normalizedTargets.map((t) => t.caseKey));

    const segmentStartedAt = Date.now();
    run.status = 'running';
    if (!isResume) {
      run.startedAt = new Date(segmentStartedAt).toISOString();
      run.durationMs = 0;
    } else {
      run.durationMs = baseDurationMs;
    }
    run.finishedAt = null;
    run.summary = buildRunSummary(
      workspace.name,
      run.cases,
      run.durationMs,
      previousRun,
      run.startedAt
    );

    await saveRunRecord(run);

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
    if (options.retries !== undefined && options.retries >= 0) {
      args.push(`--retries=${options.retries}`);
    }

    // Add selected projects & file / grep filters
    // Omit --project when the Playwright config has no named projects (prevents `--project=default` errors)
    const knownNamedProjects = new Set(
      (cachedScan?.projects || []).map((p) => (p.name || '').trim()).filter(Boolean)
    );
    const uniqueProjects = Array.from(
      new Set(
        normalizedTargets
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

    // Count how many scanned cases share the same (project, file, line) to detect loop-generated tests
    const lineCounts = new Map<string, number>();
    const scannedCaseKeysByFile = new Map<string, Set<string>>();
    const uniqueProjectSet = new Set(uniqueProjects);
    for (const sc of cachedScan?.cases || []) {
      const scProj = (sc.projectName || '').trim();
      const scFile = normalizePosix(sc.file);
      const lineKey = `${scProj}::${scFile}::${sc.line}`;
      lineCounts.set(lineKey, (lineCounts.get(lineKey) || 0) + 1);
      if (uniqueProjectSet.size === 0 || uniqueProjectSet.has(scProj)) {
        if (!scannedCaseKeysByFile.has(scFile)) {
          scannedCaseKeysByFile.set(scFile, new Set());
        }
        scannedCaseKeysByFile.get(scFile)!.add(sc.caseKey);
      }
    }

    const isLineAddressable = (t: (typeof normalizedTargets)[number]): boolean => {
      if (!t.file || t.line <= 0) return false;
      // Helper-registered tests have line numbers in sourceFile, not in the .spec entry file
      if (t.sourceFile && t.sourceFile !== t.file) return false;
      // Multiple tests sharing the same file:line (e.g., for-loop inside .spec.ts) cannot be isolated by line
      const lineKey = `${t.projectName}::${t.file}::${t.line}`;
      if ((lineCounts.get(lineKey) || 0) > 1) return false;
      return true;
    };

    const selectedCaseKeysByFile = new Map<string, Set<string>>();
    for (const t of normalizedTargets) {
      if (!t.file) continue;
      if (!selectedCaseKeysByFile.has(t.file)) {
        selectedCaseKeysByFile.set(t.file, new Set());
      }
      selectedCaseKeysByFile.get(t.file)!.add(t.caseKey);
    }

    const isFullFileSelected = (file: string): boolean => {
      const scannedSet = scannedCaseKeysByFile.get(file);
      const selectedSet = selectedCaseKeysByFile.get(file);
      if (!scannedSet || scannedSet.size === 0 || !selectedSet) return false;
      for (const key of scannedSet) {
        if (!selectedSet.has(key)) return false;
      }
      return true;
    };

    const uniqueFiles = Array.from(new Set(normalizedTargets.map((t) => t.file).filter(Boolean)));
    const allLineAddressable = normalizedTargets.every(isLineAddressable);
    const allFilesFullySelected =
      uniqueFiles.length > 0 && uniqueFiles.every((f) => isFullFileSelected(f));

    if (allLineAddressable) {
      // Fast path: every target has a unique line in its own .spec file
      const targetSpecs = Array.from(
        new Set(
          normalizedTargets
            .filter((t) => t.file)
            .map((t) => `${t.file}:${t.line}`)
        )
      );
      args.push(...targetSpecs);
    } else if (allFilesFullySelected) {
      // Every selected file has all of its cases checked: pass clean spec file paths without --grep
      args.push(...uniqueFiles);
    } else {
      // At least one helper/loop-generated target is partially selected:
      // pass the real .spec entry files + --grep covering every selected target
      const grepPatterns: string[] = [];
      const basenameCounts = new Map<string, number>();
      for (const f of uniqueFiles) {
        const base = path.posix.basename(f);
        basenameCounts.set(base, (basenameCounts.get(base) || 0) + 1);
      }

      const fullFilesHandled = new Set<string>();
      for (const f of uniqueFiles) {
        if (isFullFileSelected(f) && (selectedCaseKeysByFile.get(f)?.size || 0) > 5) {
          const base = path.posix.basename(f);
          const patternPart =
            (basenameCounts.get(base) || 0) === 1
              ? escapeRegExp(base)
              : f.split('/').slice(-2).map(escapeRegExp).join('[\\\\/]');
          grepPatterns.push(`(?:^|[\\\\/])${patternPart}\\s`);
          fullFilesHandled.add(f);
        }
      }

      for (const t of normalizedTargets) {
        if (fullFilesHandled.has(t.file)) continue;
        const describes = cleanDescribeSuitePath(t.suitePath);
        const fullTitle = [...describes, t.title].filter(Boolean).join(' ');
        if (fullTitle) {
          grepPatterns.push(`(?:^|\\s)${escapeRegExp(fullTitle)}(?:$| @)`);
        }
      }

      const uniquePatterns = Array.from(new Set(grepPatterns));
      if (uniquePatterns.length > 0) {
        const grepExpr =
          uniquePatterns.length === 1 ? uniquePatterns[0] : `(?:${uniquePatterns.join('|')})`;
        args.push('--grep', grepExpr);
      }
      args.push(...uniqueFiles);
    }

    const { env: workspaceEnv, loadedFileKeys, customKeys, effectiveEnvFile } =
      buildWorkspaceRuntimeEnv(workspace, meta?.envProfile);
    const env: NodeJS.ProcessEnv = {
      ...workspaceEnv,
      FORCE_COLOR: '0',
      HEADLESS: options.headed ? 'false' : 'true',
      SLOW_MO: options.slowMo > 0 ? String(options.slowMo) : (workspaceEnv.SLOW_MO ?? '0'),
      STUDIO_EVENTS_FILE: eventsFile,
      STUDIO_WORKSPACE_ROOT: workspace.rootPath,
    };

    if (meta?.envProfile || loadedFileKeys.length > 0 || customKeys.length > 0) {
      const parts: string[] = [];
      if (meta?.envProfile) {
        parts.push(`环境方案「${meta.envProfile.name}」`);
      }
      if (effectiveEnvFile && loadedFileKeys.length > 0) {
        parts.push(`${effectiveEnvFile} (${loadedFileKeys.length} 项)`);
      }
      if (customKeys.length > 0) {
        parts.push(
          `自定义变量 (${customKeys.length} 项: ${customKeys.slice(0, 6).join(', ')}${
            customKeys.length > 6 ? '...' : ''
          })`
        );
      }
      run.rawLogs.push(`[Studio] 已注入运行环境：${parts.join(' + ')}`);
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
      artifactCounter: this.getNextArtifactCounter(artifactsDir),
      baseDurationMs,
      segmentStartedAt,
      launchTargetKeys,
      explicitWebhookId: meta?.explicitWebhookId,
      scheduledJobId: meta?.scheduledJobId,
      baseUrl: meta?.baseUrl,
      saveChain: Promise.resolve(),
      lastDbSavedAt: Date.now(),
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
      void this.finalizeRun(state, 'error');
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
      void this.finalizeRun(state, finalStatus);
    });

    this.broadcast({
      type: 'run:update',
      runId,
      workspaceId: workspace.id,
      payload: run,
    });
    void this.broadcastTasks(runId, workspace.id);

    return run;
  }

  private async pumpWorkspaceQueue(workspaceId: string): Promise<void> {
    const queue = this.workspaceQueues.get(workspaceId);
    if (!queue || queue.length === 0) return;

    while (queue.length > 0) {
      const nextRunId = queue.shift()!;
      const queued = this.queuedRuns.get(nextRunId);
      if (!queued) continue;
      this.queuedRuns.delete(nextRunId);
      if (queue.length === 0) {
        this.workspaceQueues.delete(workspaceId);
      }

      try {
        queued.run.rawLogs.push('[Studio] 前序任务已完成，开始执行当前排队任务...');
        await this.launchRun(queued.workspace, queued.run, queued.options, {
          isResume: queued.isResume,
          baseDurationMs: queued.baseDurationMs,
          meta: queued.meta,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        queued.run.status = 'error';
        queued.run.finishedAt = new Date().toISOString();
        queued.run.rawLogs.push(`[Studio Error] 排队任务启动失败：${msg}`);
        for (const c of queued.run.cases) {
          if (c.status === 'pending' || c.status === 'running') {
            c.status = 'failed';
            c.errorMessage = msg;
            c.friendlyError = buildFriendlyError(msg);
          }
        }
        await saveRunRecord(queued.run);
        this.broadcast({
          type: 'run:complete',
          runId: queued.run.id,
          workspaceId,
          payload: queued.run,
        });
        void this.broadcastTasks(queued.run.id, workspaceId);
      }
    }
  }

  async stopRun(runId: string): Promise<boolean> {
    const queued = this.queuedRuns.get(runId);
    if (queued) {
      this.queuedRuns.delete(runId);
      const q = this.workspaceQueues.get(queued.workspace.id);
      if (q) {
        const idx = q.indexOf(runId);
        if (idx >= 0) q.splice(idx, 1);
        if (q.length === 0) this.workspaceQueues.delete(queued.workspace.id);
      }
      queued.run.status = 'stopped';
      queued.run.finishedAt = new Date().toISOString();
      queued.run.rawLogs.push('[Studio] 用户已取消该排队任务。');
      for (const c of queued.run.cases) {
        if (c.status === 'pending' || c.status === 'running') {
          c.status = 'interrupted';
        }
      }
      queued.run.summary = buildRunSummary(
        queued.run.workspaceName,
        queued.run.cases,
        queued.run.durationMs || 0,
        null,
        queued.run.startedAt
      );
      await saveRunRecord(queued.run);
      this.broadcast({
        type: 'run:complete',
        runId: queued.run.id,
        workspaceId: queued.workspace.id,
        payload: queued.run,
      });
      void this.broadcastTasks(queued.run.id, queued.workspace.id);
      return true;
    }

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
      sourceFile?: string;
      line: number;
      title: string;
      suitePath: string[];
    }
  ): RunCaseResult {
    const normProject = (p?: string) => {
      const trimmed = (p || '').trim();
      return trimmed === 'default' ? '' : trimmed;
    };
    const metaFile = normalizePosix(meta.file);
    let found = state.run.cases.find(
      (c) =>
        c.id === meta.testId ||
        c.caseKey === meta.caseKey ||
        (normalizePosix(c.file) === metaFile &&
          c.title === meta.title &&
          normProject(c.projectName) === normProject(meta.projectName))
    );
    if (!found) {
      found = {
        id: meta.testId,
        caseKey: meta.caseKey,
        projectName: meta.projectName,
        file: metaFile,
        ...(meta.sourceFile ? { sourceFile: normalizePosix(meta.sourceFile) } : {}),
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
      if (meta.sourceFile) found.sourceFile = normalizePosix(meta.sourceFile);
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
            sourceFile: t.sourceFile ? String(t.sourceFile) : undefined,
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
          sourceFile: t.sourceFile ? String(t.sourceFile) : undefined,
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
          sourceFile: t.sourceFile ? String(t.sourceFile) : undefined,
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
      const now = Date.now();
      state.run.durationMs =
        state.baseDurationMs + Math.max(0, now - state.segmentStartedAt);
      state.run.summary = buildRunSummary(
        state.run.workspaceName,
        state.run.cases,
        state.run.durationMs,
        state.previousRun,
        state.run.startedAt
      );
      // Throttle heavy LONGTEXT MySQL writes during active runs (at most once every 1.5s; finalizeRun always flushes immediately)
      if (now - state.lastDbSavedAt >= 1500) {
        state.lastDbSavedAt = now;
        const snapshot = JSON.parse(JSON.stringify(state.run)) as TestRunRecord;
        state.saveChain = state.saveChain
          .then(() => saveRunRecord(snapshot))
          .catch(() => {});
      }
      this.broadcast({
        type: 'run:update',
        runId: state.run.id,
        workspaceId: state.run.workspaceId,
        payload: state.run,
      });
      void this.broadcastTasks(state.run.id, state.run.workspaceId);
    }
  }

  private async finalizeRun(
    state: ActiveRunState,
    finalStatus: TestRunRecord['status']
  ): Promise<void> {
    clearInterval(state.pollTimer);
    if (!this.activeRuns.has(state.run.id)) return;

    const segmentTargetCases =
      state.launchTargetKeys.size > 0
        ? state.run.cases.filter((c) => state.launchTargetKeys.has(c.caseKey))
        : state.run.cases;
    const noCaseExecuted =
      segmentTargetCases.length > 0 && segmentTargetCases.every((c) => c.status === 'pending');
    const isStartupFailure =
      !state.stoppedByUser &&
      noCaseExecuted &&
      (finalStatus === 'failed' || finalStatus === 'error');

    if (isStartupFailure) {
      const meaningfulLogs = state.run.rawLogs.filter(
        (l) => l.trim() && !l.startsWith('[Studio] 已注入')
      );
      const rawError =
        meaningfulLogs.slice(-8).join('\n') || 'Playwright 进程异常退出，未能启动测试用例。';
      const friendly = buildFriendlyError(rawError);
      for (const c of segmentTargetCases) {
        if (c.status === 'pending') {
          c.status = 'failed';
          c.errorMessage = rawError;
          c.friendlyError = friendly;
        }
      }
    } else {
      for (const c of state.run.cases) {
        if (c.status === 'running' || c.status === 'pending') {
          c.status = state.stoppedByUser ? 'interrupted' : 'skipped';
        }
      }
    }

    state.run.status = finalStatus;
    state.run.finishedAt = new Date().toISOString();
    state.run.durationMs =
      state.baseDurationMs +
      Math.max(0, new Date(state.run.finishedAt).getTime() - state.segmentStartedAt);
    for (const c of state.run.cases) {
      if (!c.businessDoc || state.launchTargetKeys.has(c.caseKey)) {
        c.businessDoc = extractCaseBusinessDoc(state.workspaceRoot, c);
      }
    }
    state.run.summary = buildRunSummary(
      state.run.workspaceName,
      state.run.cases,
      state.run.durationMs,
      state.previousRun,
      state.run.startedAt
    );

    await state.saveChain.catch(() => {});
    await saveRunRecord(state.run);
    this.activeRuns.delete(state.run.id);
    if (this.workspaceLock.get(state.run.workspaceId) === state.run.id) {
      this.workspaceLock.delete(state.run.workspaceId);
    }

    if (state.scheduledJobId) {
      void updateScheduledJob(state.scheduledJobId, {
        lastStatus: finalStatus,
        lastRunId: state.run.id,
      }).catch(() => {});
    }

    this.broadcast({
      type: 'run:complete',
      runId: state.run.id,
      workspaceId: state.run.workspaceId,
      payload: state.run,
    });
    void this.broadcastTasks(state.run.id, state.run.workspaceId);

    // Fire webhook notifications asynchronously
    void notifyRunCompleted(state.run, {
      explicitWebhookId: state.explicitWebhookId,
      baseUrl: state.baseUrl,
    }).catch(() => {});

    // Automatically launch the next queued run for this workspace, if any
    void this.pumpWorkspaceQueue(state.run.workspaceId);
  }
}
