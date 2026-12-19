import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  Play,
  Square,
  RotateCcw,
  Eye,
  Trash2,
  Search,
  FolderOpen,
  FileBarChart2,
  User,
} from 'lucide-react';
import type { RunListItem, TaskQueueItem, WorkspaceOverview } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  tasks: TaskQueueItem[];
  runs: RunListItem[];
  workspaces: WorkspaceOverview[];
  onOpenTask: (runId: string, focusRunning: boolean, targetTab?: 1 | 2 | 3) => void;
  onStopTask: (runId: string) => void;
  onRerunFailed: (runId: string) => void;
  onResumeRun: (runId: string) => void;
  onDeleteRun: (runId: string) => void;
  onGoProjects: () => void;
}

type TaskFilter = 'all' | 'active' | 'passed' | 'failed' | 'stopped';

interface MergedTaskRow {
  id: string;
  workspaceId: string;
  workspaceName: string;
  configFile: string;
  status: TaskQueueItem['status'];
  label?: string;
  envProfileName?: string;
  triggeredBy?: string;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number;
  queuePosition: number | null;
  total: number;
  completed: number;
  passed: number;
  failed: number;
  skipped: number;
  running: number;
  remaining: number;
  passRate: number;
  currentCaseTitle?: string;
  currentStepTitle?: string;
}

export const TasksView: React.FC<Props> = ({
  tasks,
  runs,
  workspaces,
  onOpenTask,
  onStopTask,
  onRerunFailed,
  onResumeRun,
  onDeleteRun,
  onGoProjects,
}) => {
  const [filter, setFilter] = useState<TaskFilter>('all');
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const tasksSyncedAtRef = useRef<number>(Date.now());

  useEffect(() => {
    tasksSyncedAtRef.current = Date.now();
  }, [tasks]);

  const mergedTasks = useMemo<MergedTaskRow[]>(() => {
    const byId = new Map<string, MergedTaskRow>();

    // First insert real-time tasks (running/queued/recent)
    for (const t of tasks) {
      byId.set(t.id, { ...t });
    }

    // Merge full persisted runs list
    for (const r of runs) {
      if (byId.has(r.id)) continue;
      const executed = r.passed + r.failed;
      const completed = Math.min(r.total, executed + r.skipped);
      const remaining =
        r.status === 'stopped' || r.status === 'error'
          ? Math.max(0, r.total - executed)
          : Math.max(0, r.total - completed);
      byId.set(r.id, {
        id: r.id,
        workspaceId: r.workspaceId,
        workspaceName: r.workspaceName,
        configFile: r.configFile,
        status: r.status,
        label: r.label,
        envProfileName: r.envProfileName,
        triggeredBy: r.triggeredBy,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        durationMs: r.durationMs,
        queuePosition: null,
        total: r.total,
        completed,
        passed: r.passed,
        failed: r.failed,
        skipped: r.skipped,
        running: 0,
        remaining,
        passRate: r.passRate,
      });
    }

    const weight = (s: MergedTaskRow['status']) =>
      s === 'running' ? 0 : s === 'queued' ? 1 : 2;

    return Array.from(byId.values()).sort((a, b) => {
      const wa = weight(a.status);
      const wb = weight(b.status);
      if (wa !== wb) return wa - wb;
      if (wa === 1 && a.queuePosition && b.queuePosition) {
        return a.queuePosition - b.queuePosition;
      }
      return new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime();
    });
  }, [tasks, runs]);

  const hasRunning = useMemo(
    () => mergedTasks.some((t) => t.status === 'running'),
    [mergedTasks]
  );

  useEffect(() => {
    if (!hasRunning) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasRunning]);

  const counts = useMemo(() => {
    let active = 0;
    let passed = 0;
    let failed = 0;
    let stopped = 0;
    for (const t of mergedTasks) {
      if (projectFilter !== 'ALL' && t.workspaceId !== projectFilter) continue;
      if (t.status === 'running' || t.status === 'queued') active += 1;
      else if (t.status === 'passed') passed += 1;
      else if (t.status === 'stopped') stopped += 1;
      else failed += 1;
    }
    return {
      all: active + passed + failed + stopped,
      active,
      passed,
      failed,
      stopped,
    };
  }, [mergedTasks, projectFilter]);

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return mergedTasks.filter((t) => {
      if (projectFilter !== 'ALL' && t.workspaceId !== projectFilter) return false;
      if (filter === 'active' && t.status !== 'running' && t.status !== 'queued') return false;
      if (filter === 'passed' && t.status !== 'passed') return false;
      if (filter === 'failed' && t.status !== 'failed' && t.status !== 'error') return false;
      if (filter === 'stopped' && t.status !== 'stopped') return false;
      if (!kw) return true;
      return (
        t.workspaceName.toLowerCase().includes(kw) ||
        (t.label || '').toLowerCase().includes(kw) ||
        t.configFile.toLowerCase().includes(kw) ||
        (t.currentCaseTitle || '').toLowerCase().includes(kw)
      );
    });
  }, [mergedTasks, projectFilter, filter, search]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Page Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">测试任务</h1>
          <p className="text-[11px] text-slate-400">
            查看进行中、排队中与历史测试任务；点击任意任务即可进入该次勾选范围的实时监控工作台
          </p>
        </div>

        <button
          onClick={onGoProjects}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500"
        >
          <Play className="h-3.5 w-3.5 fill-current" />
          去项目新建测试
        </button>
      </header>

      {/* Filter Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-slate-800/70 bg-slate-900/30 px-6 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', `全部 (${counts.all})`],
              ['active', `进行中 & 排队 (${counts.active})`],
              ['passed', `全部通过 (${counts.passed})`],
              ['failed', `含失败 (${counts.failed})`],
              ['stopped', `已停止 (${counts.stopped})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setFilter(key)}
              className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                filter === key
                  ? key === 'active'
                    ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-500/50'
                    : key === 'failed'
                    ? 'bg-rose-500/20 text-rose-200 ring-1 ring-rose-500/50'
                    : 'bg-blue-600/25 text-blue-200 ring-1 ring-blue-500/50'
                  : 'bg-slate-800/80 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <select
            value={projectFilter}
            onChange={(e) => setProjectFilter(e.target.value)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
          >
            <option value="ALL">全部项目</option>
            {workspaces.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>

          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索任务备注、项目或用例..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>
      </div>

      {/* Task List */}
      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-2.5">
          {filtered.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center text-xs text-slate-500">
              <Activity className="h-9 w-9 text-slate-700" />
              <div className="text-sm font-medium text-slate-300">当前筛选条件下暂无测试任务</div>
              <p>进入「项目」勾选用例点击开始测试后，任务会实时出现在这里</p>
            </div>
          ) : (
            filtered.map((task) => {
              const isRunning = task.status === 'running';
              const isQueued = task.status === 'queued';
              const isPassed = task.status === 'passed';
              const isStopped = task.status === 'stopped';
              const isFailed = task.status === 'failed' || task.status === 'error';

              const total = Math.max(1, task.total || 0);
              const completed = Math.min(total, task.completed || 0);
              const pct = task.total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
              const liveDuration = isRunning
                ? (task.durationMs || 0) + Math.max(0, nowMs - tasksSyncedAtRef.current)
                : task.durationMs || 0;

              return (
                <div
                  key={task.id}
                  onClick={() => onOpenTask(task.id, isRunning, 1)}
                  className={`cursor-pointer rounded-xl border p-4 transition ${
                    isRunning
                      ? 'border-sky-500/50 bg-sky-950/20 hover:border-sky-400/70'
                      : isQueued
                      ? 'border-amber-500/40 bg-amber-950/15 hover:border-amber-400/60'
                      : 'border-slate-800/90 bg-slate-900/55 hover:border-slate-700 hover:bg-slate-900/90'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    {/* Left Task Info */}
                    <div className="min-w-0 flex-1 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-sky-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            进行中
                          </span>
                        ) : isQueued ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-amber-300">
                            <Clock className="h-3 w-3" />
                            排队中 #{task.queuePosition || 1}
                          </span>
                        ) : isPassed ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            全部通过
                          </span>
                        ) : isStopped ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/70 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                            已停止
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-rose-300">
                            <XCircle className="h-3 w-3" />
                            {task.failed > 0 ? `${task.failed} 条失败` : '执行异常'}
                          </span>
                        )}

                        <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200">
                          <FolderOpen className="h-3 w-3 text-blue-400" />
                          {task.workspaceName}
                        </span>

                        {task.envProfileName && (
                          <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10.5px] text-violet-300">
                            {task.envProfileName}
                          </span>
                        )}

                        {task.triggeredBy && (
                          <span className="inline-flex items-center gap-1 rounded bg-slate-800/70 px-1.5 py-0.5 text-[10.5px] text-slate-400">
                            <User className="h-3 w-3" />
                            {task.triggeredBy}
                          </span>
                        )}

                        <span className="truncate text-sm font-semibold text-slate-100">
                          {task.label || `勾选测试任务（${task.total} 条用例）`}
                        </span>
                      </div>

                      {/* Progress Bar + Live Counters */}
                      <div className="flex flex-wrap items-center gap-4 text-[11px]">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-36 overflow-hidden rounded-full bg-slate-800">
                            {isQueued ? (
                              <div className="h-full w-full bg-amber-500/30" />
                            ) : (
                              <div className="flex h-full w-full">
                                <div
                                  style={{
                                    width: `${task.total > 0 ? (task.passed / total) * 100 : 0}%`,
                                  }}
                                  className="bg-emerald-500 transition-all duration-300"
                                />
                                <div
                                  style={{
                                    width: `${task.total > 0 ? (task.failed / total) * 100 : 0}%`,
                                  }}
                                  className="bg-rose-500 transition-all duration-300"
                                />
                                <div
                                  style={{
                                    width: `${task.total > 0 ? (task.skipped / total) * 100 : 0}%`,
                                  }}
                                  className="bg-slate-500 transition-all duration-300"
                                />
                                {isRunning && completed < task.total && (
                                  <div className="flex-1 animate-pulse bg-sky-500/40" />
                                )}
                              </div>
                            )}
                          </div>
                          <span className="font-mono font-semibold text-slate-200">
                            {completed}/{task.total} ({pct}%)
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5 font-mono">
                          <span className="text-emerald-400">成功 {task.passed}</span>
                          <span className={task.failed > 0 ? 'text-rose-400' : 'text-slate-500'}>
                            失败 {task.failed}
                          </span>
                          {isRunning && (
                            <span className="text-sky-300">进行中 {Math.max(1, task.running)}</span>
                          )}
                          {task.remaining > 0 && (
                            <span className="text-amber-300">剩余 {task.remaining}</span>
                          )}
                        </div>

                        <span className="font-mono text-slate-500">
                          {new Date(task.startedAt).toLocaleString('zh-CN', { hour12: false })} · 耗时{' '}
                          {formatDuration(liveDuration)}
                        </span>
                      </div>

                      {/* Current Live Case */}
                      {isRunning && task.currentCaseTitle && (
                        <div className="inline-flex max-w-full items-center gap-2 rounded-lg border border-sky-500/30 bg-slate-950/75 px-2.5 py-1.5 text-[11px] text-sky-200">
                          <Play className="h-3 w-3 shrink-0 fill-sky-400 text-sky-400" />
                          <span className="truncate font-medium">
                            正在执行：{task.currentCaseTitle}
                          </span>
                          {task.currentStepTitle && (
                            <span className="hidden truncate text-slate-400 sm:inline">
                              · {task.currentStepTitle}
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    {/* Right Action Buttons */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex shrink-0 flex-wrap items-center gap-1.5"
                    >
                      <button
                        onClick={() => onOpenTask(task.id, isRunning, 1)}
                        className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                          isRunning
                            ? 'bg-sky-600 text-white hover:bg-sky-500'
                            : 'border border-slate-700 bg-slate-800 text-slate-100 hover:border-blue-500/50 hover:bg-slate-700'
                        }`}
                      >
                        <Eye className="h-3.5 w-3.5" />
                        {isRunning ? '进入实时监控' : '查看任务详情'}
                      </button>

                      {!isRunning && !isQueued && (
                        <button
                          onClick={() => onOpenTask(task.id, false, 3)}
                          className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1.5 text-xs font-medium text-blue-200 hover:bg-blue-500/25"
                        >
                          <FileBarChart2 className="h-3.5 w-3.5" />
                          报告
                        </button>
                      )}

                      {isFailed && task.failed > 0 && (
                        <button
                          onClick={() => onRerunFailed(task.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                          重跑失败
                        </button>
                      )}

                      {!isRunning && !isQueued && task.remaining > 0 && (
                        <button
                          onClick={() => onResumeRun(task.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          续跑剩余
                        </button>
                      )}

                      {isRunning || isQueued ? (
                        <button
                          onClick={() => onStopTask(task.id)}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1.5 text-xs font-medium text-rose-200 hover:bg-rose-500/25"
                        >
                          <Square className="h-3 w-3 fill-current" />
                          {isQueued ? '取消排队' : '停止'}
                        </button>
                      ) : (
                        <button
                          onClick={() => {
                            if (window.confirm('确认永久删除该条任务记录及其截图缓存？')) {
                              onDeleteRun(task.id);
                            }
                          }}
                          className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                          title="删除记录"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
