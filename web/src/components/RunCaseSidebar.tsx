import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  Search,
  X,
  Square,
  RotateCcw,
  Play,
  Crosshair,
  SlidersHorizontal,
  AlertCircle,
  ChevronUp,
  ChevronDown,
} from 'lucide-react';
import type { CaseStatus, RunCaseResult, TestRunRecord } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  run: TestRunRecord;
  selectedCaseKey: string | null;
  followRunning: boolean;
  onToggleFollowRunning: () => void;
  onSelectCase: (caseKey: string) => void;
  onStopRun: () => void;
  onRerunFailed: () => void;
  onResumeRemaining: () => void;
  onGoSelectCases: () => void;
}

type StatusFilter = 'all' | 'running' | 'passed' | 'failed' | 'pending';

function isSetupCase(c: RunCaseResult): boolean {
  return (
    Boolean(c.businessDoc?.isSetup) ||
    c.projectName.toLowerCase().endsWith('-setup') ||
    c.file.toLowerCase().includes('.setup.')
  );
}

function getStatusBucket(status: CaseStatus): 'running' | 'passed' | 'failed' | 'pending' {
  if (status === 'running') return 'running';
  if (status === 'passed') return 'passed';
  if (status === 'failed' || status === 'timedOut') return 'failed';
  return 'pending';
}

export const RunCaseSidebar: React.FC<Props> = ({
  run,
  selectedCaseKey,
  followRunning,
  onToggleFollowRunning,
  onSelectCase,
  onStopRun,
  onRerunFailed,
  onResumeRemaining,
  onGoSelectCases,
}) => {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [showSetup, setShowSetup] = useState(false);

  const isRunning = run.status === 'running';
  const isQueued = run.status === 'queued';

  const setupCases = useMemo(() => run.cases.filter(isSetupCase), [run.cases]);
  const hasActiveSetup = useMemo(
    () => setupCases.some((c) => c.status === 'running' || c.status === 'failed' || c.status === 'timedOut'),
    [setupCases]
  );

  // Scoped strictly to this run's cases (never the entire repo!)
  const visibleScopeCases = useMemo(() => {
    return run.cases.filter((c) => {
      if (!isSetupCase(c)) return true;
      return showSetup || c.status === 'running' || c.status === 'failed' || c.status === 'timedOut';
    });
  }, [run.cases, showSetup]);

  const counts = useMemo(() => {
    let running = 0;
    let passed = 0;
    let failed = 0;
    let pending = 0;
    for (const c of visibleScopeCases) {
      const b = getStatusBucket(c.status);
      if (b === 'running') running += 1;
      else if (b === 'passed') passed += 1;
      else if (b === 'failed') failed += 1;
      else pending += 1;
    }
    return {
      all: visibleScopeCases.length,
      running,
      passed,
      failed,
      pending,
    };
  }, [visibleScopeCases]);

  const filteredCases = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return visibleScopeCases.filter((c) => {
      if (statusFilter !== 'all' && getStatusBucket(c.status) !== statusFilter) {
        return false;
      }
      if (!kw) return true;
      return (
        c.title.toLowerCase().includes(kw) ||
        c.file.toLowerCase().includes(kw) ||
        c.suitePath.some((s) => s.toLowerCase().includes(kw))
      );
    });
  }, [visibleScopeCases, statusFilter, search]);

  const runningCase = useMemo(
    () =>
      run.cases.find((c) => c.status === 'running' && !isSetupCase(c)) ||
      run.cases.find((c) => c.status === 'running') ||
      null,
    [run.cases]
  );

  const failedCases = useMemo(
    () => visibleScopeCases.filter((c) => c.status === 'failed' || c.status === 'timedOut'),
    [visibleScopeCases]
  );

  const jumpRelativeFailure = (delta: -1 | 1) => {
    if (failedCases.length === 0) return;
    const curIdx = failedCases.findIndex((c) => c.caseKey === selectedCaseKey);
    const nextIdx =
      curIdx === -1
        ? delta > 0
          ? 0
          : failedCases.length - 1
        : (curIdx + delta + failedCases.length) % failedCases.length;
    onSelectCase(failedCases[nextIdx].caseKey);
  };

  const remainingCount = useMemo(() => {
    if (isRunning || isQueued) return 0;
    const isStoppedOrError = run.status === 'stopped' || run.status === 'error';
    return run.cases.filter((c) => {
      if (isSetupCase(c)) return false;
      if (c.status === 'pending' || c.status === 'running' || c.status === 'interrupted') return true;
      if (isStoppedOrError && c.status === 'skipped') return true;
      return false;
    }).length;
  }, [run, isRunning, isQueued]);

  return (
    <aside className="flex h-full w-80 shrink-0 flex-col border-r border-slate-800 bg-slate-900/90">
      {/* Scope Header */}
      <div className="space-y-2.5 border-b border-slate-800 p-3">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-slate-100">本次勾选用例</span>
              <span className="rounded bg-blue-600/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-blue-300">
                {counts.all} 条
              </span>
            </div>
            <div className="mt-0.5 truncate text-[10.5px] text-slate-400" title={run.options.label}>
              {run.options.label || `${run.workspaceName} · 任务范围视图`}
            </div>
          </div>

          {isRunning && (
            <button
              onClick={() => {
                onToggleFollowRunning();
                if (!followRunning && runningCase) {
                  onSelectCase(runningCase.caseKey);
                }
              }}
              className={`inline-flex shrink-0 items-center gap-1 rounded-md border px-2 py-1 text-[10.5px] font-medium transition ${
                followRunning
                  ? 'border-sky-500/50 bg-sky-500/20 text-sky-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
              }`}
              title="自动跟随当前正在执行的用例"
            >
              <Crosshair className="h-3 w-3" />
              {followRunning ? '自动跟随' : '跟随执行'}
            </button>
          )}
        </div>

        {/* Status Summary & Filter Pills */}
        <div className="grid grid-cols-4 gap-1 text-center text-[10.5px]">
          <button
            onClick={() => setStatusFilter('running')}
            className={`rounded-lg border px-1.5 py-1.5 transition ${
              statusFilter === 'running'
                ? 'border-sky-500/60 bg-sky-500/20 text-sky-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700'
            }`}
          >
            <div className="font-mono text-sm font-bold text-sky-400">{counts.running}</div>
            <div className="mt-0.5 text-[10px]">进行中</div>
          </button>

          <button
            onClick={() => setStatusFilter('passed')}
            className={`rounded-lg border px-1.5 py-1.5 transition ${
              statusFilter === 'passed'
                ? 'border-emerald-500/60 bg-emerald-500/20 text-emerald-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700'
            }`}
          >
            <div className="font-mono text-sm font-bold text-emerald-400">{counts.passed}</div>
            <div className="mt-0.5 text-[10px]">成功</div>
          </button>

          <button
            onClick={() => setStatusFilter('failed')}
            className={`rounded-lg border px-1.5 py-1.5 transition ${
              statusFilter === 'failed'
                ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700'
            }`}
          >
            <div className="font-mono text-sm font-bold text-rose-400">{counts.failed}</div>
            <div className="mt-0.5 text-[10px]">失败</div>
          </button>

          <button
            onClick={() => setStatusFilter('pending')}
            className={`rounded-lg border px-1.5 py-1.5 transition ${
              statusFilter === 'pending'
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                : 'border-slate-800 bg-slate-950/70 text-slate-400 hover:border-slate-700'
            }`}
          >
            <div className="font-mono text-sm font-bold text-slate-300">{counts.pending}</div>
            <div className="mt-0.5 text-[10px]">等待/其他</div>
          </button>
        </div>

        {/* All Reset + Search */}
        <div className="flex items-center gap-1.5">
          {statusFilter !== 'all' && (
            <button
              onClick={() => setStatusFilter('all')}
              className="shrink-0 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2 py-1.5 text-[11px] font-medium text-blue-200 hover:bg-blue-500/25"
            >
              全部 ({counts.all})
            </button>
          )}
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="筛选本次勾选的用例..."
              className="w-full rounded-lg border border-slate-700/80 bg-slate-950 py-1.5 pl-8 pr-6 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
            {search && (
              <button
                onClick={() => setSearch('')}
                className="absolute right-2 top-2 text-slate-500 hover:text-slate-300"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Quick Jump to Next/Prev Failed Case */}
        {failedCases.length > 0 && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/30 bg-rose-950/20 px-2.5 py-1.5 text-[11px]">
            <span className="font-medium text-rose-300">
              失败定位 ({failedCases.length} 条)
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => jumpRelativeFailure(-1)}
                className="inline-flex items-center rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-rose-200 hover:bg-rose-500/25"
                title="跳转到上一条失败用例"
              >
                <ChevronUp className="h-3 w-3" /> 上一个
              </button>
              <button
                type="button"
                onClick={() => jumpRelativeFailure(1)}
                className="inline-flex items-center rounded border border-rose-500/35 bg-rose-500/10 px-1.5 py-0.5 text-rose-200 hover:bg-rose-500/25"
                title="跳转到下一条失败用例"
              >
                下一个 <ChevronDown className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}

        {/* Quick Jump to Currently Running Case */}
        {runningCase && selectedCaseKey !== runningCase.caseKey && (
          <button
            onClick={() => onSelectCase(runningCase.caseKey)}
            className="flex w-full items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-2 text-left text-[11px] text-sky-200 transition hover:bg-sky-500/25"
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            <div className="min-w-0 flex-1">
              <div className="text-[10px] font-semibold text-sky-300">点击实时查看进行中用例</div>
              <div className="truncate text-slate-100">{runningCase.title}</div>
            </div>
          </button>
        )}
      </div>

      {/* Scoped Case List */}
      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {filteredCases.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-500">
            {statusFilter === 'running'
              ? '当前没有正在执行的用例'
              : statusFilter === 'failed'
              ? '太棒了，当前没有失败用例'
              : '没有匹配当前筛选条件的用例'}
          </div>
        ) : (
          filteredCases.map((c, idx) => {
            const isSelected = selectedCaseKey === c.caseKey;
            const isCaseRunning = c.status === 'running';
            const isPassed = c.status === 'passed';
            const isFailed = c.status === 'failed' || c.status === 'timedOut';
            const isSkipped = c.status === 'skipped' || c.status === 'interrupted';
            const fileShort = c.file.split('/').pop() || c.file;
            const latestStep = isCaseRunning
              ? [...c.steps].reverse().find((s) => s.category !== 'hook' && s.displayTitle)
              : undefined;

            return (
              <button
                key={c.caseKey || c.id || idx}
                type="button"
                onClick={() => onSelectCase(c.caseKey)}
                className={`group flex w-full flex-col gap-1 rounded-lg border px-2.5 py-2 text-left transition ${
                  isSelected
                    ? isCaseRunning
                      ? 'border-sky-400/70 bg-sky-500/20 ring-1 ring-sky-400/40'
                      : 'border-blue-500/60 bg-blue-600/20 ring-1 ring-blue-500/40'
                    : isCaseRunning
                    ? 'border-sky-500/45 bg-sky-950/30 hover:bg-sky-950/50'
                    : isFailed
                    ? 'border-rose-500/30 bg-rose-950/15 hover:border-rose-500/50 hover:bg-rose-950/25'
                    : 'border-slate-800/90 bg-slate-950/45 hover:border-slate-700 hover:bg-slate-800/50'
                }`}
              >
                <div className="flex items-start gap-2">
                  <span className="mt-0.5 shrink-0">
                    {isCaseRunning ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-sky-400" />
                    ) : isPassed ? (
                      <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    ) : isFailed ? (
                      <XCircle className="h-3.5 w-3.5 text-rose-400" />
                    ) : isSkipped ? (
                      <AlertCircle className="h-3.5 w-3.5 text-amber-400" />
                    ) : (
                      <Clock className="h-3.5 w-3.5 text-slate-500" />
                    )}
                  </span>

                  <div className="min-w-0 flex-1">
                    <div
                      className={`line-clamp-2 text-xs leading-snug ${
                        isCaseRunning
                          ? 'font-semibold text-sky-100'
                          : isFailed
                          ? 'font-medium text-rose-100'
                          : isSelected
                          ? 'font-semibold text-slate-100'
                          : 'text-slate-200'
                      }`}
                      title={c.title}
                    >
                      {c.title}
                    </div>

                    <div className="mt-1 flex items-center justify-between gap-2 text-[10px]">
                      <span className="truncate font-mono text-slate-500">{fileShort}</span>
                      <span className="shrink-0 font-mono">
                        {isCaseRunning ? (
                          <span className="font-sans font-semibold text-sky-300">进行中 · 实时</span>
                        ) : isPassed ? (
                          <span className="text-emerald-400">{formatDuration(c.durationMs)}</span>
                        ) : isFailed ? (
                          <span className="text-rose-400">
                            失败 · {formatDuration(c.durationMs)}
                          </span>
                        ) : c.status === 'skipped' ? (
                          <span className="text-amber-400">跳过</span>
                        ) : c.status === 'interrupted' ? (
                          <span className="text-amber-400">已中断</span>
                        ) : (
                          <span className="text-slate-500">等待执行</span>
                        )}
                      </span>
                    </div>

                    {isCaseRunning && latestStep && (
                      <div className="mt-1 truncate rounded bg-sky-500/10 px-1.5 py-0.5 text-[10px] text-sky-200/90">
                        步骤：{latestStep.displayTitle}
                      </div>
                    )}
                  </div>
                </div>
              </button>
            );
          })
        )}

        {setupCases.length > 0 && !hasActiveSetup && (
          <div className="flex justify-center pt-2">
            <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] text-slate-500 hover:text-slate-300">
              <input
                type="checkbox"
                checked={showSetup}
                onChange={(e) => setShowSetup(e.target.checked)}
                className="accent-blue-500"
              />
              显示前置鉴权脚本 ({setupCases.length})
            </label>
          </div>
        )}
      </div>

      {/* Bottom Sticky Actions */}
      <div className="space-y-2 border-t border-slate-800 bg-slate-900 p-3">
        <div className="flex items-center gap-1.5">
          {isRunning || isQueued ? (
            <button
              onClick={onStopRun}
              className="flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white transition hover:bg-rose-500"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
              {isQueued ? '取消排队任务' : '停止当前任务'}
            </button>
          ) : (
            <>
              {counts.failed > 0 && (
                <button
                  onClick={onRerunFailed}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-semibold text-rose-200 transition hover:bg-rose-500/25"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  重跑失败 ({counts.failed})
                </button>
              )}
              {remainingCount > 0 && (
                <button
                  onClick={onResumeRemaining}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                >
                  <Play className="h-3.5 w-3.5 fill-current" />
                  续跑剩余 ({remainingCount})
                </button>
              )}
            </>
          )}
        </div>

        <button
          onClick={onGoSelectCases}
          className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-slate-700/90 bg-slate-950 px-3 py-1.5 text-xs font-medium text-slate-300 transition hover:border-blue-500/50 hover:text-blue-200"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          返回项目重新勾选用例
        </button>
      </div>
    </aside>
  );
};
