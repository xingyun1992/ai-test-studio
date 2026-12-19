import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Loader2,
  Clock,
  CheckCircle2,
  XCircle,
  Play,
  Square,
  SlidersHorizontal,
  FolderOpen,
  Link2,
  Check,
  User,
} from 'lucide-react';
import type {
  RunCaseResult,
  RunListItem,
  TestRunRecord,
} from '@shared/types';
import { formatDuration } from '../api';
import { RunCaseSidebar } from './RunCaseSidebar';
import { TabExecutionView } from './TabExecutionView';
import { TabSummaryView } from './TabSummaryView';
import { TabResultsView } from './TabResultsView';
import { TabHistoryView } from './TabHistoryView';

interface Props {
  run: TestRunRecord;
  projectRuns: RunListItem[];
  backLabel: string;
  initialTab?: 1 | 2 | 3 | 4;
  initialFocusRunning?: boolean;
  onBack: () => void;
  onGoProjectCases: (workspaceId: string) => void;
  onGoProjectEnv: (workspaceId: string) => void;
  onStopRun: (runId: string) => void;
  onRerunFailed: (runId: string) => void;
  onResumeRemaining: (runId: string) => void;
  onRerunSingleCase: (run: TestRunRecord, target: RunCaseResult) => void;
  onOpenTrace: (runId: string, tracePath: string) => void;
  onOpenOtherRun: (runId: string, targetTab: 1 | 2 | 3) => void;
  onUpdateRunLabel: (runId: string, label: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export const ExecutionWorkbenchView: React.FC<Props> = ({
  run,
  projectRuns,
  backLabel,
  initialTab = 1,
  initialFocusRunning = true,
  onBack,
  onGoProjectCases,
  onGoProjectEnv,
  onStopRun,
  onRerunFailed,
  onResumeRemaining,
  onRerunSingleCase,
  onOpenTrace,
  onOpenOtherRun,
  onUpdateRunLabel,
  onDeleteRun,
}) => {
  const [activeTab, setActiveTab] = useState<1 | 2 | 3 | 4>(initialTab);
  const [selectedCaseKey, setSelectedCaseKey] = useState<string | null>(null);
  const [followRunning, setFollowRunning] = useState<boolean>(initialFocusRunning);
  const [copiedLink, setCopiedLink] = useState(false);
  const [liveNowMs, setLiveNowMs] = useState(() => Date.now());
  const durationAnchorRef = useRef<{ runId: string; baseMs: number; syncedAt: number }>({
    runId: run.id,
    baseMs: run.durationMs || 0,
    syncedAt: Date.now(),
  });

  const isRunning = run.status === 'running';
  const isQueued = run.status === 'queued';

  useEffect(() => {
    setActiveTab(initialTab);
  }, [run.id, initialTab]);

  // Keep elapsed duration anchor synced whenever server reports updated durationMs (handles stop/resume pauses cleanly)
  useEffect(() => {
    durationAnchorRef.current = {
      runId: run.id,
      baseMs: run.durationMs || 0,
      syncedAt: Date.now(),
    };
  }, [run.id, run.durationMs, isRunning]);

  // Pick initial case when run changes
  useEffect(() => {
    const runningCase = run.cases.find((c) => c.status === 'running');
    const firstBiz =
      run.cases.find((c) => !c.businessDoc?.isSetup && !c.file.includes('.setup.')) ||
      run.cases[0];
    setSelectedCaseKey((runningCase || firstBiz)?.caseKey || null);
    setFollowRunning(run.status === 'running' && initialFocusRunning);
  }, [run.id]);

  // Re-enable auto-follow when a stopped/queued run transitions into running (e.g. in-place resume)
  useEffect(() => {
    if (isRunning) {
      setFollowRunning(true);
    }
  }, [isRunning]);

  // Auto-follow currently executing case while running if enabled
  useEffect(() => {
    if (!isRunning || !followRunning) return;
    const runningCase =
      run.cases.find((c) => c.status === 'running' && !c.file.includes('.setup.')) ||
      run.cases.find((c) => c.status === 'running');
    if (runningCase && runningCase.caseKey !== selectedCaseKey) {
      setSelectedCaseKey(runningCase.caseKey);
    }
  }, [run.cases, isRunning, followRunning, selectedCaseKey]);

  // Live elapsed timer
  useEffect(() => {
    if (!isRunning) return;
    setLiveNowMs(Date.now());
    const timer = window.setInterval(() => setLiveNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [isRunning]);

  const activeCase = useMemo(() => {
    if (selectedCaseKey) {
      const found = run.cases.find((c) => c.caseKey === selectedCaseKey);
      if (found) return found;
    }
    return (
      run.cases.find((c) => c.status === 'running') ||
      run.cases.find((c) => !c.businessDoc?.isSetup && !c.file.includes('.setup.')) ||
      run.cases[0] ||
      null
    );
  }, [run.cases, selectedCaseKey]);

  const progress = useMemo(() => {
    const total = run.summary.total || run.cases.length;
    const completed = run.cases.filter(
      (c) =>
        c.status === 'passed' ||
        c.status === 'failed' ||
        c.status === 'timedOut' ||
        c.status === 'skipped' ||
        c.status === 'interrupted'
    ).length;
    const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
    const runningCase =
      run.cases.find((c) => c.status === 'running' && !c.file.includes('.setup.')) ||
      run.cases.find((c) => c.status === 'running');
    const elapsedMs = isRunning
      ? durationAnchorRef.current.runId === run.id
        ? durationAnchorRef.current.baseMs +
          Math.max(0, liveNowMs - durationAnchorRef.current.syncedAt)
        : run.durationMs || 0
      : run.durationMs || 0;
    return {
      total,
      completed,
      pct,
      passed: run.summary.passed,
      failed: run.summary.failed,
      skipped: run.summary.skipped,
      runningCase,
      elapsedMs,
    };
  }, [run, isRunning, liveNowMs]);

  const handleSelectCaseManually = (caseKey: string) => {
    setSelectedCaseKey(caseKey);
    const clicked = run.cases.find((c) => c.caseKey === caseKey);
    // If user clicks a non-running case, pause auto-follow so they can inspect freely;
    // if user clicks the running case, re-enable live auto-follow!
    if (clicked && clicked.status === 'running') {
      setFollowRunning(true);
    } else if (isRunning) {
      setFollowRunning(false);
    }
    setActiveTab(1);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Top Task Workbench Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/90 px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2.5">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            {backLabel}
          </button>

          <div className="flex min-w-0 items-center gap-2">
            {isRunning ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
                <Loader2 className="h-3 w-3 animate-spin" /> 执行中
              </span>
            ) : isQueued ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
                <Clock className="h-3 w-3" /> 排队中
              </span>
            ) : run.status === 'passed' ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                <CheckCircle2 className="h-3 w-3" /> 全部通过
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                <XCircle className="h-3 w-3" />
                {run.status === 'stopped' ? '已停止' : `${progress.failed} 失败`}
              </span>
            )}

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-100">
                <FolderOpen className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                <span className="truncate">{run.workspaceName}</span>
                {run.envProfileName && (
                  <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-medium text-violet-300">
                    {run.envProfileName}
                  </span>
                )}
                {run.options.label && (
                  <span className="truncate text-slate-400">· {run.options.label}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-500">
                <span>
                  {run.configFile} · 勾选 {progress.total} 条用例 · 耗时{' '}
                  {formatDuration(progress.elapsedMs)}
                </span>
                {run.triggeredBy && (
                  <span className="inline-flex items-center gap-0.5 font-sans text-slate-400">
                    <User className="h-2.5 w-2.5" />
                    {run.triggeredBy}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs">
          <button
            onClick={() => {
              const url = window.location.href;
              navigator.clipboard?.writeText(url).catch(() => {});
              setCopiedLink(true);
              window.setTimeout(() => setCopiedLink(false), 1800);
            }}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-300 transition hover:border-slate-600 hover:text-white"
            title="复制当前任务页面链接发给同事"
          >
            {copiedLink ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                <span className="text-emerald-300">已复制链接</span>
              </>
            ) : (
              <>
                <Link2 className="h-3.5 w-3.5" />
                分享链接
              </>
            )}
          </button>

          <button
            onClick={() => onGoProjectEnv(run.workspaceId)}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-slate-300 transition hover:border-slate-600 hover:text-white"
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            项目环境变量
          </button>

          <button
            onClick={() => onGoProjectCases(run.workspaceId)}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1.5 font-medium text-blue-200 transition hover:bg-blue-500/25"
          >
            <Play className="h-3.5 w-3.5" />
            重新选测
          </button>

          {(isRunning || isQueued) && (
            <button
              onClick={() => onStopRun(run.id)}
              className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-2.5 py-1.5 font-semibold text-white transition hover:bg-rose-500"
            >
              <Square className="h-3 w-3 fill-current" />
              {isQueued ? '取消排队' : '停止'}
            </button>
          )}
        </div>
      </header>

      {/* Main Split Execution Workbench (Left: Scoped Run Cases, Right: Preserved 4-Tab View) */}
      <div className="flex flex-1 overflow-hidden">
        <RunCaseSidebar
          run={run}
          selectedCaseKey={activeCase?.caseKey || null}
          followRunning={followRunning}
          onToggleFollowRunning={() => setFollowRunning((v) => !v)}
          onSelectCase={handleSelectCaseManually}
          onStopRun={() => onStopRun(run.id)}
          onRerunFailed={() => onRerunFailed(run.id)}
          onResumeRemaining={() => onResumeRemaining(run.id)}
          onGoSelectCases={() => onGoProjectCases(run.workspaceId)}
        />

        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
          {/* 4-Tab Bar (Exact preserved layout from screenshot!) */}
          <div className="flex shrink-0 items-center justify-between border-b border-slate-800 bg-slate-900/60 px-4">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setActiveTab(1)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 1
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                1. 执行过程（中文步骤与画面）
              </button>
              <button
                onClick={() => setActiveTab(2)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 2
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                2. 本次测试目录与结论
                <span className="ml-1.5 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {run.summary.passRate}%
                </span>
              </button>
              <button
                onClick={() => setActiveTab(3)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 3
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                3. 测试结果与报告导出
                {progress.failed > 0 && (
                  <span className="ml-1.5 rounded-full bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                    {progress.failed} 失败
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveTab(4)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 4
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                4. 历史测试记录
                <span className="ml-1.5 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {projectRuns.length}
                </span>
              </button>
            </div>
          </div>

          {/* Live Progress Banner while running / queued */}
          {isRunning && (
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-sky-500/25 bg-sky-950/25 px-4 py-2 text-xs">
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-3">
                <span className="inline-flex items-center gap-1.5 font-semibold text-sky-300">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  实时执行中
                </span>

                <div className="flex items-center gap-2">
                  <div className="h-1.5 w-32 overflow-hidden rounded-full bg-slate-800">
                    <div className="flex h-full w-full">
                      <div
                        style={{
                          width: `${progress.total > 0 ? (progress.passed / progress.total) * 100 : 0}%`,
                        }}
                        className="bg-emerald-500 transition-all duration-300"
                      />
                      <div
                        style={{
                          width: `${progress.total > 0 ? (progress.failed / progress.total) * 100 : 0}%`,
                        }}
                        className="bg-rose-500 transition-all duration-300"
                      />
                      <div
                        style={{
                          width: `${progress.total > 0 ? (progress.skipped / progress.total) * 100 : 0}%`,
                        }}
                        className="bg-slate-500 transition-all duration-300"
                      />
                    </div>
                  </div>
                  <span className="font-mono text-[11px] font-semibold text-slate-100">
                    {progress.completed} / {progress.total} ({progress.pct}%)
                  </span>
                  <span className="font-mono text-[11px] text-emerald-400">
                    通过 {progress.passed}
                  </span>
                  {progress.failed > 0 && (
                    <span className="font-mono text-[11px] text-rose-400">
                      失败 {progress.failed}
                    </span>
                  )}
                  <span className="font-mono text-[11px] text-slate-400">
                    已耗时 {formatDuration(progress.elapsedMs)}
                  </span>
                </div>

                {progress.runningCase && (
                  <button
                    onClick={() => handleSelectCaseManually(progress.runningCase!.caseKey)}
                    className="inline-flex min-w-0 max-w-[360px] items-center gap-1.5 rounded-md border border-sky-500/30 bg-slate-900/80 px-2 py-0.5 text-[11px] text-sky-200 hover:border-sky-400/60"
                  >
                    <Play className="h-2.5 w-2.5 shrink-0 fill-sky-400 text-sky-400" />
                    <span className="truncate">正在跑：{progress.runningCase.title}</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {isQueued && (
            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-amber-500/30 bg-amber-950/25 px-4 py-2 text-xs text-amber-200">
              <div className="flex items-center gap-2">
                <Clock className="h-3.5 w-3.5 text-amber-400" />
                <span className="font-semibold">当前任务正在排队等待执行</span>
                <span className="text-amber-300/80">
                  共 {run.cases.length} 条勾选用例，前序任务完成后自动开始
                </span>
              </div>
              <button
                onClick={() => onStopRun(run.id)}
                className="rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-0.5 text-[11px] text-rose-200 hover:bg-rose-500/25"
              >
                取消排队
              </button>
            </div>
          )}

          <div className="flex-1 overflow-hidden">
            {activeTab === 1 && (
              <TabExecutionView
                runId={run.id}
                activeCase={activeCase}
                rawLogs={run.rawLogs || []}
                isRunning={isRunning}
                onOpenTrace={(tracePath) => onOpenTrace(run.id, tracePath)}
                onRerunCase={(target) => onRerunSingleCase(run, target)}
              />
            )}
            {activeTab === 2 && (
              <TabSummaryView
                run={run}
                isRunning={isRunning}
                onJumpToCase={(key) => handleSelectCaseManually(key)}
                onRerunCase={(target) => onRerunSingleCase(run, target)}
              />
            )}
            {activeTab === 3 && (
              <TabResultsView
                run={run}
                isRunning={isRunning}
                onJumpToCase={(key) => handleSelectCaseManually(key)}
                onOpenTrace={(tracePath) => onOpenTrace(run.id, tracePath)}
                onRerunCase={(target) => onRerunSingleCase(run, target)}
              />
            )}
            {activeTab === 4 && (
              <TabHistoryView
                runs={projectRuns}
                activeRunId={run.id}
                onOpenRun={onOpenOtherRun}
                onUpdateLabel={onUpdateRunLabel}
                onDeleteRun={onDeleteRun}
                onStopRun={onStopRun}
              />
            )}
          </div>
        </main>
      </div>
    </div>
  );
};
