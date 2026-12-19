import React, { useEffect, useMemo, useState } from 'react';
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
  GitCompareArrows,
  User,
  Flame,
  AlertTriangle,
} from 'lucide-react';
import type { FlakyAnalyticsResponse, RunListItem, WorkspaceOverview } from '@shared/types';
import { api, formatDuration } from '../api';

interface Props {
  runs: RunListItem[];
  workspaces: WorkspaceOverview[];
  onOpenReport: (runId: string, targetTab: 1 | 2 | 3) => void;
  onCompareRuns: (baseRunId: string, compareRunId: string) => void;
  onUpdateLabel: (runId: string, label: string) => Promise<void>;
  onDeleteRun: (runId: string) => Promise<void>;
}

export const ReportsView: React.FC<Props> = ({
  runs,
  workspaces,
  onOpenReport,
  onCompareRuns,
  onUpdateLabel,
  onDeleteRun,
}) => {
  const [viewMode, setViewMode] = useState<'list' | 'flaky'>('list');
  const [projectFilter, setProjectFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'all' | 'passed' | 'failed'>('all');
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [flakyData, setFlakyData] = useState<FlakyAnalyticsResponse | null>(null);
  const [loadingFlaky, setLoadingFlaky] = useState(false);

  useEffect(() => {
    if (viewMode !== 'flaky') return;
    let cancelled = false;
    setLoadingFlaky(true);
    api
      .getFlakyAnalytics(projectFilter === 'ALL' ? undefined : projectFilter, 50)
      .then((res) => {
        if (!cancelled) setFlakyData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoadingFlaky(false);
      });
    return () => {
      cancelled = true;
    };
  }, [viewMode, projectFilter]);

  const toggleComparePick = (runId: string) => {
    setCompareIds((prev) => {
      if (prev.includes(runId)) return prev.filter((id) => id !== runId);
      if (prev.length >= 2) return [prev[1], runId];
      return [...prev, runId];
    });
  };

  const handleLaunchSelectedCompare = () => {
    if (compareIds.length !== 2) return;
    const rA = runs.find((r) => r.id === compareIds[0]);
    const rB = runs.find((r) => r.id === compareIds[1]);
    if (!rA || !rB) return;
    // Older run is base, newer run is compare
    const tA = new Date(rA.startedAt).getTime();
    const tB = new Date(rB.startedAt).getTime();
    if (tA <= tB) onCompareRuns(rA.id, rB.id);
    else onCompareRuns(rB.id, rA.id);
  };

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

        <div className="flex items-center gap-2">
          {viewMode === 'list' && compareIds.length > 0 && (
            <button
              disabled={compareIds.length !== 2}
              onClick={handleLaunchSelectedCompare}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-45"
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              {compareIds.length === 2 ? '对比选中的 2 份报告' : `已选 ${compareIds.length}/2 份对比`}
            </button>
          )}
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
        </div>
      </header>

      {/* Sub-navigation: Report History vs Flaky / Top Failing */}
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-800 bg-slate-900/40 px-6">
        <button
          onClick={() => setViewMode('list')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
            viewMode === 'list'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <FileBarChart2 className="h-3.5 w-3.5" />
          历史测试报告 ({scopedRuns.length})
        </button>
        <button
          onClick={() => setViewMode('flaky')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
            viewMode === 'flaky'
              ? 'border-amber-500 text-amber-200'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Flame className="h-3.5 w-3.5 text-amber-400" />
          不稳定用例 / 失败热榜
          {flakyData && flakyData.flakyCount > 0 && (
            <span className="rounded-full bg-amber-500/20 px-1.5 py-0.2 font-mono text-[10px] text-amber-300">
              {flakyData.flakyCount} 抖动
            </span>
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-5">
          {viewMode === 'flaky' ? (
            loadingFlaky ? (
              <div className="flex items-center justify-center gap-2 py-20 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-amber-400" />
                正在分析最近 50 次历史运行的用例稳定性...
              </div>
            ) : !flakyData || flakyData.items.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center text-xs text-slate-500">
                <CheckCircle2 className="h-9 w-9 text-emerald-500/70" />
                <div className="text-sm font-medium text-slate-300">
                  最近 {flakyData?.analyzedRuns || 0} 次运行中没有发现失败或不稳定用例
                </div>
                <p>用例整体表现非常稳定！</p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="grid grid-cols-3 divide-x divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
                  <div className="p-4">
                    <div className="text-[11px] text-slate-400">本次统计样本</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-slate-100">
                      {flakyData.analyzedRuns} 次运行
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-[11px] text-slate-400">状态抖动用例（Flaky）</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-amber-400">
                      {flakyData.flakyCount}
                    </div>
                  </div>
                  <div className="p-4">
                    <div className="text-[11px] text-slate-400">累计出现过失败的用例</div>
                    <div className="mt-1 font-mono text-2xl font-bold text-rose-400">
                      {flakyData.topFailingCount}
                    </div>
                  </div>
                </div>

                <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] text-slate-400">
                      <tr>
                        <th className="px-4 py-2.5 font-medium">用例 & 所属项目</th>
                        <th className="px-4 py-2.5 font-medium">失败率</th>
                        <th className="px-4 py-2.5 font-medium">状态抖动</th>
                        <th className="px-4 py-2.5 font-medium">平均耗时</th>
                        <th className="px-4 py-2.5 text-right font-medium">现场定位</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800/80">
                      {flakyData.items.map((item) => (
                        <tr
                          key={`${item.workspaceId}::${item.caseKey}`}
                          className="hover:bg-slate-800/35"
                        >
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                                {item.workspaceName}
                              </span>
                              <span className="font-semibold text-slate-100">{item.title}</span>
                            </div>
                            <div className="mt-0.5 font-mono text-[10px] text-slate-500">
                              {item.file}
                            </div>
                            {item.lastError && (
                              <div className="mt-1 line-clamp-1 rounded bg-rose-950/50 px-2 py-0.5 text-[10.5px] text-rose-300">
                                {item.lastError}
                              </div>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex items-center gap-2">
                              <div className="h-1.5 w-16 overflow-hidden rounded-full bg-slate-800">
                                <div
                                  style={{ width: `${item.failureRate}%` }}
                                  className="h-full bg-rose-500"
                                />
                              </div>
                              <span className="font-mono font-semibold text-rose-300">
                                {item.failureRate}%
                              </span>
                              <span className="font-mono text-[10.5px] text-slate-500">
                                ({item.failedRuns}/{item.totalRuns})
                              </span>
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            {item.flakyFlips > 0 ? (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 font-mono text-[10.5px] font-semibold text-amber-300">
                                <AlertTriangle className="h-3 w-3" />
                                抖动 {item.flakyFlips} 次
                              </span>
                            ) : (
                              <span className="text-[11px] text-rose-400/90">持续失败</span>
                            )}
                          </td>
                          <td className="px-4 py-3 font-mono text-slate-300">
                            {formatDuration(item.avgDurationMs)}
                          </td>
                          <td className="px-4 py-3 text-right">
                            {item.lastFailedRunId && (
                              <button
                                onClick={() => onOpenReport(item.lastFailedRunId!, 1)}
                                className="inline-flex items-center gap-1 rounded-md border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-[11px] font-medium text-rose-200 hover:bg-rose-500/25"
                              >
                                <PlayCircle className="h-3 w-3" /> 看最近失败
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          ) : scopedRuns.length === 0 ? (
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
                        <th className="w-8 px-3 py-2.5 font-medium" title="勾选 2 份报告进行横向对比">
                          对比
                        </th>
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
                        const isPicked = compareIds.includes(r.id);
                        const prevSameWs = runs.find(
                          (other) =>
                            other.id !== r.id &&
                            other.workspaceId === r.workspaceId &&
                            new Date(other.startedAt).getTime() < new Date(r.startedAt).getTime()
                        );

                        return (
                          <tr
                            key={r.id}
                            className={`transition ${
                              isPicked ? 'bg-blue-500/10' : 'hover:bg-slate-800/35'
                            }`}
                          >
                            <td className="px-3 py-3 text-center">
                              <input
                                type="checkbox"
                                checked={isPicked}
                                onChange={() => toggleComparePick(r.id)}
                                className="h-3.5 w-3.5 accent-blue-500"
                                title="勾选 2 条报告对比变化"
                              />
                            </td>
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
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10.5px] font-medium text-slate-200">
                                      <FolderOpen className="h-3 w-3 text-blue-400" />
                                      {r.workspaceName}
                                    </span>
                                    {r.envProfileName && (
                                      <span className="rounded bg-violet-500/15 px-1.5 py-0.5 text-[10px] text-violet-300">
                                        {r.envProfileName}
                                      </span>
                                    )}
                                    <span className="font-mono text-[11px] text-slate-300">
                                      {new Date(r.startedAt).toLocaleString('zh-CN', {
                                        hour12: false,
                                      })}
                                    </span>
                                  </div>
                                  <div className="mt-0.5 flex items-center gap-2 font-mono text-[10px] text-slate-500">
                                    <span>{r.configFile}</span>
                                    {r.triggeredBy && (
                                      <span className="inline-flex items-center gap-0.5 font-sans text-slate-400">
                                        <User className="h-2.5 w-2.5" />
                                        {r.triggeredBy}
                                      </span>
                                    )}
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

                                {prevSameWs && (
                                  <button
                                    onClick={() => onCompareRuns(prevSameWs.id, r.id)}
                                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:border-blue-500/40 hover:text-blue-200"
                                    title="与同项目上一次测试报告横向对比"
                                  >
                                    <GitCompareArrows className="h-3 w-3" /> 对比上次
                                  </button>
                                )}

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
                          <td colSpan={6} className="py-10 text-center text-xs text-slate-500">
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
