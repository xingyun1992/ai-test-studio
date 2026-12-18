import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Clock,
  Eye,
  FolderOpen,
  Loader2,
  Play,
  Square,
  X,
  XCircle,
} from 'lucide-react';
import type { TaskQueueItem } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  open: boolean;
  tasks: TaskQueueItem[];
  activeRunId: string | null;
  activeWorkspaceId: string;
  onClose: () => void;
  onOpenTask: (task: TaskQueueItem, focusRunningCase?: boolean) => void;
  onStopTask: (runId: string) => void;
}

type DrawerFilter = 'all' | 'active' | 'finished';

export const TaskQueueDrawer: React.FC<Props> = ({
  open,
  tasks,
  activeRunId,
  activeWorkspaceId,
  onClose,
  onOpenTask,
  onStopTask,
}) => {
  const [filter, setFilter] = useState<DrawerFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());

  const hasRunning = useMemo(() => tasks.some((t) => t.status === 'running'), [tasks]);

  useEffect(() => {
    if (!open || !hasRunning) return;
    setNowMs(Date.now());
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [open, hasRunning]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const counts = useMemo(() => {
    const running = tasks.filter((t) => t.status === 'running').length;
    const queued = tasks.filter((t) => t.status === 'queued').length;
    const finished = tasks.filter((t) => t.status !== 'running' && t.status !== 'queued').length;
    return { running, queued, active: running + queued, finished };
  }, [tasks]);

  const filteredTasks = useMemo(() => {
    if (filter === 'active') {
      return tasks.filter((t) => t.status === 'running' || t.status === 'queued');
    }
    if (filter === 'finished') {
      return tasks.filter((t) => t.status !== 'running' && t.status !== 'queued');
    }
    return tasks;
  }, [tasks, filter]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/55 backdrop-blur-[1px]" onClick={onClose}>
      <div
        className="flex h-full w-full max-w-[460px] flex-col border-l border-slate-800 bg-slate-950 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/90 px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-sky-400" />
            <div>
              <h2 className="text-sm font-bold text-slate-100">测试任务队列与实时进度</h2>
              <p className="text-[11px] text-slate-400">
                同项目自动排队依次执行，不同项目可并行；点击任意任务即可切过去查看进度
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 transition hover:bg-slate-800 hover:text-white"
            title="关闭 (Esc)"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Filter Tabs */}
        <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/50 px-4 py-2 text-xs">
          <div className="flex items-center gap-1">
            {(
              [
                ['all', `全部 (${tasks.length})`],
                ['active', `进行中 & 排队 (${counts.active})`],
                ['finished', `最近完成 (${counts.finished})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setFilter(key)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition ${
                  filter === key
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-[11px]">
            {counts.running > 0 && (
              <span className="inline-flex items-center gap-1 text-sky-300">
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
                {counts.running} 运行中
              </span>
            )}
            {counts.queued > 0 && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <Clock className="h-3 w-3" />
                {counts.queued} 排队
              </span>
            )}
          </div>
        </div>

        {/* Task Cards List */}
        <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
          {filteredTasks.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-xs text-slate-500">
              <Activity className="h-8 w-8 text-slate-700" />
              <p>当前筛选条件下暂无任务</p>
              <p className="text-[11px] text-slate-600">
                在左侧勾选测试用例点击运行或加入队列，任务会实时展示在这里
              </p>
            </div>
          ) : (
            filteredTasks.map((task) => {
              const isRunning = task.status === 'running';
              const isQueued = task.status === 'queued';
              const isPassed = task.status === 'passed';
              const isStopped = task.status === 'stopped';
              const isViewing = task.id === activeRunId;
              const isOtherWorkspace = task.workspaceId !== activeWorkspaceId;

              const total = Math.max(1, task.total || 0);
              const completed = Math.min(total, task.completed || 0);
              const pct = task.total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
              const passedPct = task.total > 0 ? (task.passed / total) * 100 : 0;
              const failedPct = task.total > 0 ? (task.failed / total) * 100 : 0;
              const skippedPct = task.total > 0 ? (task.skipped / total) * 100 : 0;

              const liveDuration = isRunning
                ? Math.max(task.durationMs || 0, nowMs - new Date(task.startedAt).getTime())
                : task.durationMs || 0;

              return (
                <div
                  key={task.id}
                  className={`rounded-xl border p-3 transition ${
                    isRunning
                      ? 'border-sky-500/50 bg-sky-950/20 shadow-[0_0_20px_rgba(56,189,248,0.08)]'
                      : isQueued
                      ? 'border-amber-500/40 bg-amber-950/15'
                      : isViewing
                      ? 'border-blue-500/50 bg-blue-950/20'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  {/* Row 1: Status + Workspace + Time */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isRunning ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-sky-300">
                            <Loader2 className="h-3 w-3 animate-spin" />
                            执行中
                          </span>
                        ) : isQueued ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                            <Clock className="h-3 w-3" />
                            排队中 {task.queuePosition ? `#${task.queuePosition}` : ''}
                          </span>
                        ) : isPassed ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            全部通过
                          </span>
                        ) : isStopped ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-700/60 px-2 py-0.5 text-[10.5px] font-medium text-slate-300">
                            已停止
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-rose-300">
                            <XCircle className="h-3 w-3" />
                            {task.failed > 0 ? `${task.failed} 失败` : '执行异常'}
                          </span>
                        )}

                        <span className="inline-flex items-center gap-1 rounded bg-slate-800/90 px-1.5 py-0.5 text-[10.5px] text-slate-300">
                          <FolderOpen className="h-3 w-3 text-blue-400" />
                          {task.workspaceName}
                        </span>

                        {isViewing && (
                          <span className="rounded bg-blue-500/20 px-1.5 py-0.5 text-[10px] font-medium text-blue-300">
                            当前查看
                          </span>
                        )}
                      </div>

                      <div className="mt-1.5 truncate text-xs font-semibold text-slate-100">
                        {task.label || `测试任务（共 ${task.total} 条用例）`}
                      </div>
                    </div>

                    <div className="shrink-0 text-right font-mono text-[10.5px] text-slate-400">
                      <div>
                        {new Date(task.startedAt).toLocaleTimeString('zh-CN', {
                          hour: '2-digit',
                          minute: '2-digit',
                          second: '2-digit',
                          hour12: false,
                        })}
                      </div>
                      {!isQueued && (
                        <div className="mt-0.5 text-slate-500">{formatDuration(liveDuration)}</div>
                      )}
                    </div>
                  </div>

                  {/* Row 2: Progress Bar & Counts */}
                  <div className="mt-2.5">
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="font-mono text-slate-300">
                        {isQueued
                          ? `等待执行 · 共 ${task.total} 条用例`
                          : `进度 ${completed} / ${task.total} (${pct}%)`}
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[10.5px]">
                        <span className="text-emerald-400">通过 {task.passed}</span>
                        {task.failed > 0 && <span className="text-rose-400">失败 {task.failed}</span>}
                        {task.skipped > 0 && (
                          <span className="text-slate-400">跳过 {task.skipped}</span>
                        )}
                        {isRunning && task.running > 0 && (
                          <span className="text-sky-300">运行中 {task.running}</span>
                        )}
                      </div>
                    </div>

                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      {isQueued ? (
                        <div className="h-full w-full bg-amber-500/25" />
                      ) : (
                        <div className="flex h-full w-full">
                          <div
                            style={{ width: `${passedPct}%` }}
                            className="bg-emerald-500 transition-all duration-300"
                          />
                          <div
                            style={{ width: `${failedPct}%` }}
                            className="bg-rose-500 transition-all duration-300"
                          />
                          <div
                            style={{ width: `${skippedPct}%` }}
                            className="bg-slate-500 transition-all duration-300"
                          />
                          {isRunning && completed < task.total && (
                            <div className="flex-1 animate-pulse bg-sky-500/35" />
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Row 3: Live Currently Executing Case */}
                  {isRunning && task.currentCaseTitle && (
                    <button
                      onClick={() => onOpenTask(task, true)}
                      className="mt-2.5 flex w-full items-start gap-2 rounded-lg border border-sky-500/30 bg-slate-950/80 px-2.5 py-2 text-left transition hover:border-sky-400/60 hover:bg-slate-900"
                      title="点击直接定位到这条正在执行的用例查看实时步骤"
                    >
                      <Play className="mt-0.5 h-3 w-3 shrink-0 fill-sky-400 text-sky-400" />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[11px] font-medium text-sky-200">
                          正在跑：{task.currentCaseTitle}
                        </div>
                        {task.currentStepTitle && (
                          <div className="mt-0.5 truncate text-[10px] text-slate-400">
                            当前步骤：{task.currentStepTitle}
                          </div>
                        )}
                      </div>
                      <span className="shrink-0 text-[10px] font-medium text-sky-400">去看 →</span>
                    </button>
                  )}

                  {/* Row 4: Action Buttons */}
                  <div className="mt-2.5 flex items-center justify-between gap-2 pt-0.5">
                    <span className="text-[10.5px] text-slate-500">
                      {isOtherWorkspace ? '点击将自动切换到该项目' : task.configFile}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        onClick={() => onOpenTask(task, isRunning)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1 text-[11px] font-medium text-slate-100 transition hover:border-blue-500/50 hover:bg-slate-700"
                      >
                        <Eye className="h-3 w-3 text-blue-400" />
                        {isRunning ? '查看实时进度' : isQueued ? '查看任务' : '查看结果'}
                      </button>

                      {(isRunning || isQueued) && (
                        <button
                          onClick={() => onStopTask(task.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 transition hover:bg-rose-500/25"
                        >
                          <Square className="h-2.5 w-2.5 fill-current" />
                          {isQueued ? '取消排队' : '停止'}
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
