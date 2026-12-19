import React, { useMemo } from 'react';
import {
  FolderPlus,
  Play,
  SlidersHorizontal,
  Activity,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  ArrowRight,
  FolderOpen,
  FileBarChart2,
} from 'lucide-react';
import type { RunListItem, TaskQueueItem, WorkspaceOverview } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  workspaces: WorkspaceOverview[];
  tasks: TaskQueueItem[];
  runs: RunListItem[];
  onOpenAddProject: () => void;
  onOpenProject: (wsId: string, tab?: 'cases' | 'env' | 'history') => void;
  onOpenTaskExecution: (runId: string, focusRunning?: boolean) => void;
  onOpenReport: (runId: string) => void;
  onGoSection: (section: 'projects' | 'tasks' | 'reports') => void;
}

export const HomeView: React.FC<Props> = ({
  workspaces,
  tasks,
  runs,
  onOpenAddProject,
  onOpenProject,
  onOpenTaskExecution,
  onOpenReport,
  onGoSection,
}) => {
  const activeTasks = useMemo(
    () => tasks.filter((t) => t.status === 'running' || t.status === 'queued'),
    [tasks]
  );

  const metrics = useMemo(() => {
    const totalCases = workspaces.reduce((sum, w) => sum + (w.businessCases || 0), 0);
    const completedRuns = runs.filter((r) => r.status !== 'running' && r.status !== 'queued');
    const avgPassRate =
      completedRuns.length > 0
        ? Number(
            (
              completedRuns.reduce((sum, r) => sum + r.passRate, 0) / completedRuns.length
            ).toFixed(1)
          )
        : 0;
    const recentFailedRuns = completedRuns.filter(
      (r) => r.status === 'failed' || r.status === 'error'
    ).length;
    return {
      projectCount: workspaces.length,
      totalCases,
      runningCount: tasks.filter((t) => t.status === 'running').length,
      queuedCount: tasks.filter((t) => t.status === 'queued').length,
      totalRuns: runs.length,
      avgPassRate,
      recentFailedRuns,
    };
  }, [workspaces, tasks, runs]);

  const recentRuns = useMemo(() => runs.slice(0, 8), [runs]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Page Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">平台首页</h1>
          <p className="text-[11px] text-slate-400">
            总览全部项目、运行中的测试任务与近期质量结果
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={onOpenAddProject}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            添加项目文件夹
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-6">
          {/* KPI Strip */}
          <section className="grid grid-cols-2 divide-x divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 lg:grid-cols-4">
            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-400">已接入项目</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-bold text-slate-100">
                  {metrics.projectCount}
                </span>
                <span className="text-[11px] text-slate-500">
                  共 {metrics.totalCases} 条业务用例
                </span>
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-400">运行中 / 排队任务</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className={`font-mono text-2xl font-bold ${
                    metrics.runningCount > 0 ? 'text-sky-400' : 'text-slate-100'
                  }`}
                >
                  {metrics.runningCount}
                </span>
                <span className="text-[11px] text-slate-500">
                  {metrics.queuedCount > 0 ? `${metrics.queuedCount} 个排队中` : '当前空闲'}
                </span>
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-400">累计测试报告</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span className="font-mono text-2xl font-bold text-slate-100">
                  {metrics.totalRuns}
                </span>
                <span className="text-[11px] text-slate-500">
                  {metrics.recentFailedRuns > 0
                    ? `${metrics.recentFailedRuns} 次含失败`
                    : '全部稳定'}
                </span>
              </div>
            </div>

            <div className="p-4">
              <div className="text-[11px] font-medium text-slate-400">综合平均通过率</div>
              <div className="mt-1.5 flex items-baseline gap-2">
                <span
                  className={`font-mono text-2xl font-bold ${
                    metrics.totalRuns === 0
                      ? 'text-slate-400'
                      : metrics.avgPassRate >= 95
                      ? 'text-emerald-400'
                      : metrics.avgPassRate >= 80
                      ? 'text-amber-300'
                      : 'text-rose-400'
                  }`}
                >
                  {metrics.totalRuns > 0 ? `${metrics.avgPassRate}%` : '—'}
                </span>
                <span className="text-[11px] text-slate-500">基于已完成任务</span>
              </div>
            </div>
          </section>

          {/* Active Running / Queued Tasks */}
          {activeTasks.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-sky-300">
                  <Activity className="h-3.5 w-3.5" />
                  正在进行的测试任务 ({activeTasks.length})
                </h2>
                <button
                  onClick={() => onGoSection('tasks')}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-blue-300"
                >
                  全部任务 <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-sky-500/35 bg-sky-950/15">
                {activeTasks.map((t) => {
                  const isRunning = t.status === 'running';
                  const pct =
                    t.total > 0 ? Math.min(100, Math.round((t.completed / t.total) * 100)) : 0;
                  return (
                    <div
                      key={t.id}
                      onClick={() => onOpenTaskExecution(t.id, isRunning)}
                      className="flex cursor-pointer flex-wrap items-center justify-between gap-4 px-4 py-3.5 transition hover:bg-sky-500/10"
                    >
                      <div className="min-w-0 flex-1 space-y-1">
                        <div className="flex items-center gap-2">
                          {isRunning ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-sky-300">
                              <Loader2 className="h-3 w-3 animate-spin" /> 执行中
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                              <Clock className="h-3 w-3" /> 排队中 #{t.queuePosition || 1}
                            </span>
                          )}
                          <span className="text-xs font-semibold text-slate-100">
                            {t.workspaceName}
                          </span>
                          <span className="truncate text-xs text-slate-400">
                            {t.label || `勾选 ${t.total} 条用例`}
                          </span>
                        </div>

                        {isRunning && t.currentCaseTitle && (
                          <div className="truncate text-[11px] text-sky-200/90">
                            正在执行：{t.currentCaseTitle}
                            {t.currentStepTitle ? ` · ${t.currentStepTitle}` : ''}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-4">
                        <div className="w-40 space-y-1">
                          <div className="flex justify-between font-mono text-[10.5px]">
                            <span className="text-slate-300">
                              {t.completed}/{t.total} ({pct}%)
                            </span>
                            <span>
                              <span className="text-emerald-400">{t.passed}✓</span>
                              {t.failed > 0 && (
                                <span className="ml-1.5 text-rose-400">{t.failed}✗</span>
                              )}
                            </span>
                          </div>
                          <div className="h-1.5 overflow-hidden rounded-full bg-slate-800">
                            <div className="flex h-full">
                              <div
                                style={{
                                  width: `${t.total > 0 ? (t.passed / t.total) * 100 : 0}%`,
                                }}
                                className="bg-emerald-500"
                              />
                              <div
                                style={{
                                  width: `${t.total > 0 ? (t.failed / t.total) * 100 : 0}%`,
                                }}
                                className="bg-rose-500"
                              />
                            </div>
                          </div>
                        </div>

                        <span className="inline-flex items-center gap-1 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white">
                          查看实时进度 <ArrowRight className="h-3.5 w-3.5" />
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {/* Main 2-Column Operational Grid */}
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
            {/* Projects Quick Access */}
            <section className="space-y-3 lg:col-span-7">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  项目快捷入口
                </h2>
                <button
                  onClick={() => onGoSection('projects')}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-blue-300"
                >
                  管理全部项目 <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              {workspaces.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center">
                  <FolderOpen className="h-8 w-8 text-slate-600" />
                  <div className="space-y-1">
                    <div className="text-sm font-medium text-slate-300">尚未添加测试项目</div>
                    <p className="text-xs text-slate-500">
                      添加一个本地 Playwright 测试项目文件夹，即可扫描用例、配置 .env 并发起测试任务
                    </p>
                  </div>
                  <button
                    onClick={onOpenAddProject}
                    className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-500"
                  >
                    <FolderPlus className="h-3.5 w-3.5" />
                    添加第一个项目
                  </button>
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
                  {workspaces.map((ws) => (
                    <div
                      key={ws.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 transition hover:bg-slate-800/35"
                    >
                      <div
                        onClick={() => onOpenProject(ws.id, 'cases')}
                        className="min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="flex items-center gap-2">
                          <span className="truncate text-sm font-semibold text-slate-100 hover:text-blue-300">
                            {ws.name}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                            {ws.businessCases} 用例
                          </span>
                          {(ws.envFile || ws.activeEnvCount > 0) && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300">
                              {ws.envFile || 'env'}
                              {ws.activeEnvCount > 0 ? ` +${ws.activeEnvCount}` : ''}
                            </span>
                          )}
                        </div>
                        <div className="mt-1 flex items-center gap-2 truncate font-mono text-[11px] text-slate-500">
                          <span className="truncate" title={ws.rootPath}>
                            {ws.rootPath}
                          </span>
                          {ws.lastRunPassRate !== undefined && (
                            <span
                              className={`shrink-0 ${
                                ws.lastRunStatus === 'passed'
                                  ? 'text-emerald-400'
                                  : ws.lastRunStatus === 'running'
                                  ? 'text-sky-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              · 最近 {ws.lastRunPassRate}%
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => onOpenProject(ws.id, 'env')}
                          className="inline-flex items-center gap-1 rounded-lg border border-slate-700/90 bg-slate-950 px-2.5 py-1.5 text-[11px] font-medium text-slate-300 transition hover:border-slate-600 hover:text-white"
                          title="配置 .env 文件与环境变量"
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          环境配置
                        </button>
                        <button
                          onClick={() => onOpenProject(ws.id, 'cases')}
                          className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-blue-500"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          开始测试
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Recent Runs Feed */}
            <section className="space-y-3 lg:col-span-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                  最近测试动态
                </h2>
                <button
                  onClick={() => onGoSection('reports')}
                  className="inline-flex items-center gap-1 text-xs text-slate-400 hover:text-blue-300"
                >
                  全部报告 <ArrowRight className="h-3 w-3" />
                </button>
              </div>

              {recentRuns.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-12 text-center text-xs text-slate-500">
                  <FileBarChart2 className="h-7 w-7 text-slate-700" />
                  <span>暂无测试运行记录</span>
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
                  {recentRuns.map((r) => {
                    const isRunning = r.status === 'running';
                    const isQueued = r.status === 'queued';
                    return (
                      <div
                        key={r.id}
                        onClick={() =>
                          isRunning || isQueued
                            ? onOpenTaskExecution(r.id, isRunning)
                            : onOpenReport(r.id)
                        }
                        className="flex cursor-pointer items-center justify-between gap-3 px-4 py-3 transition hover:bg-slate-800/40"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          {r.status === 'passed' ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : isRunning ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                          ) : isQueued ? (
                            <Clock className="h-4 w-4 shrink-0 text-amber-400" />
                          ) : (
                            <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                          )}
                          <div className="min-w-0">
                            <div className="truncate text-xs font-medium text-slate-200">
                              {r.workspaceName}
                              {r.label ? ` · ${r.label}` : ''}
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                              {new Date(r.startedAt).toLocaleString('zh-CN', {
                                month: '2-digit',
                                day: '2-digit',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })}{' '}
                              · {formatDuration(r.durationMs)}
                            </div>
                          </div>
                        </div>

                        <div className="shrink-0 text-right">
                          <div
                            className={`font-mono text-xs font-semibold ${
                              isRunning
                                ? 'text-sky-300'
                                : r.failed > 0
                                ? 'text-rose-300'
                                : 'text-emerald-300'
                            }`}
                          >
                            {isRunning ? '执行中' : isQueued ? '排队中' : `${r.passRate}%`}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {r.passed}/{r.total}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
