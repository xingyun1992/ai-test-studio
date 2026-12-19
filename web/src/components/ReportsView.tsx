import React, { useMemo, useState } from 'react';
import {
  FileBarChart2,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  PlayCircle,
  Download,
  Trash2,
  Pencil,
  Check,
  X,
  TrendingUp,
  Search,
  FolderOpen,
  FileText,
} from 'lucide-react';
import type { RunListItem, WorkspaceOverview } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  runs: RunListItem[];
  workspaces: WorkspaceOverview[];
  onOpenReport: (runId: string, targetTab: 1 | 2 | 3) => void;
  onUpdateLabel: (runId: string, label: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export const ReportsView: React.FC<Props> = ({
  runs,
  workspaces,
  onOpenReport,
  onUpdateLabel,
  onDeleteRun,
}) => {
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed'>('all');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');

  const scopedRuns = useMemo(() => {
    return runs.filter((r) => {
      if (projectFilter !== 'ALL' && r.workspaceId !== projectFilter) return false;
      return true;
    });
  }, [runs, projectFilter]);

  const stats = useMemo(() => {
    const completed = scopedRuns.filter((r) => r.status !== 'running' && r.status !== 'queued');
    const passedRuns = completed.filter((r) => r.status === 'passed').length;
    const failedRuns = completed.filter(
      (r) => r.status === 'failed' || r.status === 'error'
    ).length;
    const avgPassRate =
      completed.length > 0
        ? Number(
            (completed.reduce((acc, r) => acc + r.passRate, 0) / completed.length).toFixed(1)
          )
        : 0;
    const avgDurationMs =
      completed.length > 0
        ? Math.round(completed.reduce((acc, r) => acc + r.durationMs, 0) / completed.length)
        : 0;
    return {
      totalRuns: scopedRuns.length,
      passedRuns,
      failedRuns,
      avgPassRate,
      avgDurationMs,
    };
  }, [scopedRuns]);

  const trendRuns = useMemo(() => [...scopedRuns].slice(0, 24).reverse(), [scopedRuns]);

  const filteredRuns = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return scopedRuns.filter((r) => {
      if (statusFilter === 'passed' && r.status !== 'passed') return false;
      if (statusFilter === 'failed' && r.status !== 'failed' && r.status !== 'error') return false;
      if (!kw) return true;
      const dateStr = new Date(r.startedAt).toLocaleString('zh-CN', { hour12: false });
      return (
        r.workspaceName.toLowerCase().includes(kw) ||
        (r.label || '').toLowerCase().includes(kw) ||
        r.configFile.toLowerCase().includes(kw) ||
        dateStr.includes(kw)
      );
    });
  }, [scopedRuns, statusFilter, search]);

  const commitEdit = async (runId: string) => {
    await onUpdateLabel(runId, editingLabel);
    setEditingId(null);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">测试报告</h1>
          <p className="text-[11px] text-slate-400">
            集中归档所有项目的历史测试报告、质量趋势与失败审计，支持一键导出中文 HTML / Markdown
          </p>
        </div>

        <select
          value={projectFilter}
          onChange={(e) => setProjectFilter(e.target.value)}
          className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
        >
          <option value="ALL">全部项目 ({runs.length})</option>
          {workspaces.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-5">
          {scopedRuns.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center text-xs text-slate-500">
              <FileBarChart2 className="h-9 w-9 text-slate-700" />
              <div className="text-sm font-medium text-slate-300">暂无测试报告</div>
              <p>完成任意一次测试任务后，系统会自动生成完整测试报告并沉淀到此处</p>
            </div>
          ) : (
            <>
              {/* Top KPI + Trend Chart */}
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
                <div className="grid grid-cols-2 divide-x divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 lg:col-span-5">
                  <div className="p-4">
                    <div className="text-[11px] text-slate-400">累计报告数</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-slate-100">
                      {stats.totalRuns}
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      全通过 {stats.passedRuns} · 含失败 {stats.failedRuns}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-[11px] text-slate-400">平均通过率</div>
                    <div
                      className={`mt-1 font-mono text-2xl font-bold ${
                        stats.avgPassRate >= 95
                          ? 'text-emerald-400'
                          : stats.avgPassRate >= 80
                          ? 'text-amber-300'
                          : 'text-rose-400'
                      }`}
                    >
                      {stats.avgPassRate}%
                    </div>
                    <div className="mt-0.5 text-[11px] text-slate-500">
                      平均耗时 {formatDuration(stats.avgDurationMs)}
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-900/60 p-4 lg:col-span-7">
                  <div className="mb-2 flex items-center justify-between text-xs">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                      <TrendingUp className="h-3.5 w-3.5 text-blue-400" />
                      最近 {trendRuns.length} 次测试通过率趋势（点击柱条查看报告）
                    </span>
                    <span className="text-[10.5px] text-slate-500">绿=通过 · 红=含失败</span>
                  </div>

                  <div className="flex h-16 items-end gap-1.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-3 py-2">
                    {trendRuns.map((r) => {
                      const heightPct = Math.max(14, Math.round(r.passRate));
                      const barColor =
                        r.status === 'running'
                          ? 'bg-sky-400 animate-pulse'
                          : r.status === 'passed'
                          ? 'bg-emerald-500/85 hover:bg-emerald-400'
                          : r.status === 'failed' || r.status === 'error'
                          ? 'bg-rose-500/85 hover:bg-rose-400'
                          : 'bg-slate-500';
                      const timeShort = new Date(r.startedAt).toLocaleString('zh-CN', {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                        hour12: false,
                      });
                      return (
                        <button
                          key={r.id}
                          onClick={() => onOpenReport(r.id, 3)}
                          className="flex h-full flex-1 flex-col items-center justify-end"
                          title={`${r.workspaceName} · ${timeShort}${r.label ? ` · ${r.label}` : ''}\n通过率 ${r.passRate}% (${r.passed}/${r.total})`}
                        >
                          <div
                            style={{ height: `${heightPct}%` }}
                            className={`w-full max-w-[26px] rounded-t transition ${barColor}`}
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>

              {/* Filter & Search Bar */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-2.5 text-xs">
                <div className="flex items-center gap-1.5">
                  {(
                    [
                      ['all', `全部报告 (${scopedRuns.length})`],
                      ['passed', `全通过 (${stats.passedRuns})`],
                      ['failed', `含失败 (${stats.failedRuns})`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => setStatusFilter(key)}
                      className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                        statusFilter === key
                          ? 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/50'
                          : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="relative w-64">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                  <input
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="搜索项目名、版本备注或日期..."
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
              </div>

              {/* Reports Table */}
              <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">项目 & 执行时间</th>
                        <th className="px-4 py-2.5 font-medium">备注 / 版本标签</th>
                        <th className="px-4 py-2.5 font-medium">通过率 & 用例数</th>
                        <th className="px-4 py-2.5 font-medium">耗时</th>
                        <th className="px-4 py-2.5 text-right font-medium">操作与导出</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {filteredRuns.map((r) => {
                        const isEditing = editingId === r.id;
                        const isRunning = r.status === 'running';
                        const isQueued = r.status === 'queued';

                        return (
                          <tr key={r.id} className="transition hover:bg-slate-800/35">
                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2.5">
                                {r.status === 'passed' ? (
                                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                                ) : isRunning ? (
                                  <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                                ) : isQueued ? (
                                  <Clock className="h-4 w-4 shrink-0 text-amber-400" />
                                ) : (
                                  <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                                )}
                                <div>
                                  <div className="flex items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200">
                                      <FolderOpen className="h-3 w-3 text-blue-400" />
                                      {r.workspaceName}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-300">
                                      {new Date(r.startedAt).toLocaleString('zh-CN', {
                                        hour12: false,
                                      })}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                                    {r.configFile} · {r.id}
                                  </div>
                                </div>
                              </div>
                            </td>

                            <td className="px-4 py-3">
                              {isEditing ? (
                                <div className="flex items-center gap-1">
                                  <input
                                    autoFocus
                                    value={editingLabel}
                                    onChange={(e) => setEditingLabel(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Enter') commitEdit(r.id);
                                      if (e.key === 'Escape') setEditingId(null);
                                    }}
                                    placeholder="如：v2.5 验收"
                                    className="w-40 rounded border border-blue-500 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:outline-none"
                                  />
                                  <button
                                    onClick={() => commitEdit(r.id)}
                                    className="rounded bg-blue-600 p-1 text-white"
                                  >
                                    <Check className="h-3 w-3" />
                                  </button>
                                  <button
                                    onClick={() => setEditingId(null)}
                                    className="rounded bg-slate-800 p-1 text-slate-300"
                                  >
                                    <X className="h-3 w-3" />
                                  </button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => {
                                    setEditingId(r.id);
                                    setEditingLabel(r.label || '');
                                  }}
                                  className="group inline-flex items-center gap-1.5 text-left text-xs text-slate-300 hover:text-blue-300"
                                >
                                  {r.label ? (
                                    <span className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-0.5 font-medium text-slate-200">
                                      {r.label}
                                    </span>
                                  ) : (
                                    <span className="text-slate-500 group-hover:text-slate-300">
                                      + 添加备注
                                    </span>
                                  )}
                                  <Pencil className="h-3 w-3 opacity-0 transition group-hover:opacity-100" />
                                </button>
                              )}
                            </td>

                            <td className="px-4 py-3">
                              <div className="flex items-center gap-2">
                                <div className="h-1.5 w-20 overflow-hidden rounded-full bg-slate-800">
                                  <div
                                    style={{ width: `${r.passRate}%` }}
                                    className={`h-full ${
                                      r.failed > 0 ? 'bg-rose-500' : 'bg-emerald-500'
                                    }`}
                                  />
                                </div>
                                <span
                                  className={`font-mono font-semibold ${
                                    r.failed > 0 ? 'text-rose-300' : 'text-emerald-300'
                                  }`}
                                >
                                  {r.passRate}%
                                </span>
                                <span className="text-[11px] text-slate-400">
                                  ({r.passed}/{r.total})
                                </span>
                                {r.newFailures > 0 && (
                                  <span className="rounded-full bg-rose-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-rose-300">
                                    +{r.newFailures} 新增失败
                                  </span>
                                )}
                              </div>
                            </td>

                            <td className="px-4 py-3 font-mono text-slate-300">
                              {formatDuration(r.durationMs)}
                            </td>

                            <td className="px-4 py-3">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  onClick={() => onOpenReport(r.id, 3)}
                                  className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-200 hover:bg-blue-500/25"
                                >
                                  <FileBarChart2 className="h-3 w-3" /> 查看报告
                                </button>

                                <button
                                  onClick={() => onOpenReport(r.id, 1)}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                                >
                                  <PlayCircle className="h-3 w-3 text-blue-400" /> 回放
                                </button>

                                <a
                                  href={`/api/runs/${encodeURIComponent(r.id)}/export/html`}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                                  title="导出单文件中文 HTML 报告"
                                >
                                  <Download className="h-3 w-3" /> HTML
                                </a>

                                <a
                                  href={`/api/runs/${encodeURIComponent(r.id)}/export/markdown`}
                                  className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                                  title="导出 Markdown 报告"
                                >
                                  <FileText className="h-3 w-3" /> MD
                                </a>

                                {!isRunning && !isQueued && (
                                  <button
                                    onClick={() => {
                                      if (
                                        window.confirm('确认永久删除该条测试报告及其截图缓存？')
                                      ) {
                                        onDeleteRun(r.id);
                                      }
                                    }}
                                    className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                                    title="删除报告"
                                  >
                                    <Trash2 className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                      {filteredRuns.length === 0 && (
                        <tr>
                          <td colSpan={5} className="py-10 text-center text-xs text-slate-500">
                            没有匹配当前筛选条件的报告
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
