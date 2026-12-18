import React, { useMemo, useState } from 'react';
import {
  History,
  CheckCircle2,
  XCircle,
  Loader2,
  Clock,
  PlayCircle,
  FileBarChart2,
  Download,
  Trash2,
  Pencil,
  Check,
  X,
  TrendingUp,
  Search,
  Square,
} from 'lucide-react';
import type { RunListItem } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  runs: RunListItem[];
  activeRunId: string | null;
  onOpenRun: (runId: string, targetTab: 1 | 2 | 3) => void;
  onUpdateLabel: (runId: string, label: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
  onStopRun?: (runId: string) => void;
}

export const TabHistoryView: React.FC<Props> = ({
  runs,
  activeRunId,
  onOpenRun,
  onUpdateLabel,
  onDeleteRun,
  onStopRun,
}) => {
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed'>('all');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');

  const stats = useMemo(() => {
    const completed = runs.filter((r) => r.status !== 'running' && r.status !== 'queued');
    const passedRuns = completed.filter((r) => r.status === 'passed').length;
    const failedRuns = completed.filter((r) => r.status === 'failed' || r.status === 'error').length;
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
      totalRuns: runs.length,
      passedRuns,
      failedRuns,
      avgPassRate,
      avgDurationMs,
    };
  }, [runs]);

  // Last 20 runs in chronological order (oldest -> newest) for trend chart
  const trendRuns = useMemo(() => [...runs].slice(0, 20).reverse(), [runs]);

  const filteredRuns = useMemo(() => {
    const kw = search.trim().toLowerCase();
    return runs.filter((r) => {
      if (statusFilter === 'passed' && r.status !== 'passed') return false;
      if (statusFilter === 'failed' && r.status !== 'failed' && r.status !== 'error') return false;
      if (!kw) return true;
      const dateStr = new Date(r.startedAt).toLocaleString('zh-CN', { hour12: false });
      return (
        (r.label || '').toLowerCase().includes(kw) ||
        r.configFile.toLowerCase().includes(kw) ||
        dateStr.includes(kw) ||
        r.id.toLowerCase().includes(kw)
      );
    });
  }, [runs, statusFilter, search]);

  const commitEdit = async (runId: string) => {
    await onUpdateLabel(runId, editingLabel);
    setEditingId(null);
  };

  if (runs.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-slate-400">
        <History className="h-10 w-10 text-slate-700" />
        <p className="font-medium text-slate-300">当前项目还没有历史测试记录</p>
        <p className="text-xs text-slate-500">
          每次在左侧运行测试后，系统都会自动沉淀到本机 SQLite 历史库，可随时对比通过率趋势、回看任意一次录屏和报告。
        </p>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="w-full space-y-4">
        {/* Top Summary & Pass-Rate Trend Chart */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* 4 Compact KPIs */}
          <div className="grid grid-cols-2 gap-2.5 lg:col-span-5">
            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3.5">
              <div className="text-[11px] text-slate-400">累计回归次数</div>
              <div className="mt-1 text-2xl font-bold text-slate-100">{stats.totalRuns}</div>
              <div className="mt-0.5 text-[11px] text-slate-500">
                全通过 {stats.passedRuns} · 有失败 {stats.failedRuns}
              </div>
            </div>

            <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3.5">
              <div className="text-[11px] text-slate-400">历史平均通过率</div>
              <div
                className={`mt-1 text-2xl font-bold ${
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

          {/* Interactive Pass-Rate Trend Bars */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/75 p-3.5 lg:col-span-7">
            <div className="mb-2 flex items-center justify-between text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                <TrendingUp className="h-4 w-4 text-blue-400" />
                最近 {trendRuns.length} 次回归通过率趋势（点击柱条直接回看）
              </span>
              <span className="text-[10.5px] text-slate-500">绿=全通过 · 红=有失败</span>
            </div>

            <div className="flex h-20 items-end gap-1.5 rounded-lg border border-slate-800/80 bg-slate-950/70 px-3 py-2">
              {trendRuns.map((r) => {
                const isSelected = r.id === activeRunId;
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
                    onClick={() => onOpenRun(r.id, 3)}
                    className={`group relative flex h-full flex-1 flex-col items-center justify-end rounded-sm transition ${
                      isSelected ? 'ring-1 ring-blue-400 bg-blue-500/15' : ''
                    }`}
                    title={`${timeShort}${r.label ? ` · ${r.label}` : ''}\n通过率 ${r.passRate}% (${r.passed}/${r.total}) · 耗时 ${formatDuration(r.durationMs)}`}
                  >
                    <div
                      style={{ height: `${heightPct}%` }}
                      className={`w-full max-w-[28px] rounded-t transition ${barColor}`}
                    />
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 px-4 py-2.5 text-xs">
          <div className="flex items-center gap-1.5">
            {(
              [
                ['all', `全部记录 (${runs.length})`],
                ['passed', `全通过 (${stats.passedRuns})`],
                ['failed', `含失败 (${stats.failedRuns})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                onClick={() => setStatusFilter(key)}
                className={`rounded-full px-3 py-1 font-medium transition ${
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
              placeholder="搜索备注、日期或配置文件..."
              className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Full History Table */}
        <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/75">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] text-slate-400">
                <tr>
                  <th className="px-4 py-2.5 font-medium">状态 & 执行时间</th>
                  <th className="px-4 py-2.5 font-medium">备注 / 版本标签</th>
                  <th className="px-4 py-2.5 font-medium">通过率 & 用例数</th>
                  <th className="px-4 py-2.5 font-medium">耗时</th>
                  <th className="px-4 py-2.5 text-right font-medium">操作</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {filteredRuns.map((r, idx) => {
                  const isActive = r.id === activeRunId;
                  const isLatest = runs[0]?.id === r.id;
                  const isEditing = editingId === r.id;

                  return (
                    <tr
                      key={r.id}
                      className={`transition ${
                        isActive ? 'bg-blue-500/10' : 'hover:bg-slate-800/40'
                      }`}
                    >
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {r.status === 'passed' ? (
                            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                          ) : r.status === 'running' ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-sky-400" />
                          ) : r.status === 'queued' ? (
                            <Clock className="h-4 w-4 shrink-0 text-amber-400" />
                          ) : (
                            <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                          )}
                          <div>
                            <div className="flex items-center gap-1.5 font-medium text-slate-100">
                              <span>
                                {new Date(r.startedAt).toLocaleString('zh-CN', { hour12: false })}
                              </span>
                              {r.status === 'running' && (
                                <span className="rounded bg-sky-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-sky-300">
                                  执行中
                                </span>
                              )}
                              {r.status === 'queued' && (
                                <span className="rounded bg-amber-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-amber-300">
                                  排队中
                                </span>
                              )}
                              {isLatest && r.status !== 'running' && r.status !== 'queued' && (
                                <span className="rounded bg-blue-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-blue-300">
                                  最新
                                </span>
                              )}
                              {isActive && (
                                <span className="rounded bg-emerald-500/20 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-300">
                                  当前查看
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                              #{runs.length - idx} · {r.configFile}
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
                              placeholder="如：v2.4发版前冒烟"
                              className="w-44 rounded border border-blue-500 bg-slate-950 px-2 py-1 text-xs text-slate-100 focus:outline-none"
                            />
                            <button
                              onClick={() => commitEdit(r.id)}
                              className="rounded bg-blue-600 p-1 text-white hover:bg-blue-500"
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
                            title="点击添加或修改备注标签"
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
                            onClick={() => onOpenRun(r.id, 1)}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                            title="打开该次测试的中文步骤与高清回放"
                          >
                            <PlayCircle className="h-3 w-3 text-blue-400" /> 回放
                          </button>
                          <button
                            onClick={() => onOpenRun(r.id, 3)}
                            className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2 py-1 text-[11px] text-blue-300 hover:bg-blue-500/25"
                            title="查看该次测试的完整验收报告"
                          >
                            <FileBarChart2 className="h-3 w-3" /> 报告
                          </button>
                          <a
                            href={`/api/runs/${encodeURIComponent(r.id)}/export/html`}
                            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                            title="直接导出该次的高清 HTML 报告"
                          >
                            <Download className="h-3 w-3" /> HTML
                          </a>
                          {(r.status === 'running' || r.status === 'queued') && onStopRun ? (
                            <button
                              onClick={() => onStopRun(r.id)}
                              className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2 py-1 text-[11px] text-rose-200 hover:bg-rose-500/25"
                              title={r.status === 'queued' ? '取消此排队任务' : '停止当前任务'}
                            >
                              <Square className="h-2.5 w-2.5 fill-current" />
                              {r.status === 'queued' ? '取消排队' : '停止'}
                            </button>
                          ) : (
                            <button
                              onClick={() => {
                                if (window.confirm('确认永久删除这条历史测试记录及其缓存截图？')) {
                                  onDeleteRun(r.id);
                                }
                              }}
                              className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                              title="删除此条历史记录"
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
                      没有匹配当前筛选条件的历史记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
