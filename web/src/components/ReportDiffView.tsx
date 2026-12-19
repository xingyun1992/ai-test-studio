import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  GitCompareArrows,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Clock,
  Loader2,
  TrendingDown,
  TrendingUp,
  Search,
} from 'lucide-react';
import type { CaseStatus, RunDiffCaseItem, RunDiffResponse } from '@shared/types';
import { api, formatDuration } from '../api';

interface Props {
  baseRunId: string;
  compareRunId: string;
  onBack: () => void;
  onOpenRun: (runId: string) => void;
}

type DiffFilter = 'all' | 'regressed' | 'fixed' | 'still_failed' | 'slower';

function StatusBadge({ status }: { status?: CaseStatus }) {
  if (!status) return <span className="text-slate-600">—</span>;
  if (status === 'passed') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10.5px] font-medium text-emerald-300">
        <CheckCircle2 className="h-3 w-3" /> 通过
      </span>
    );
  }
  if (status === 'failed' || status === 'timedOut') {
    return (
      <span className="inline-flex items-center gap-1 rounded bg-rose-500/20 px-1.5 py-0.5 text-[10.5px] font-medium text-rose-300">
        <XCircle className="h-3 w-3" /> 失败
      </span>
    );
  }
  return (
    <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10.5px] text-slate-400">
      {status}
    </span>
  );
}

export const ReportDiffView: React.FC<Props> = ({
  baseRunId,
  compareRunId,
  onBack,
  onOpenRun,
}) => {
  const [data, setData] = useState<RunDiffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<DiffFilter>('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    setLoading(true);
    setError('');
    api
      .compareRuns(baseRunId, compareRunId)
      .then((res) => setData(res))
      .catch((err) => setError((err as Error).message))
      .finally(() => setLoading(false));
  }, [baseRunId, compareRunId]);

  const filteredCases = useMemo<RunDiffCaseItem[]>(() => {
    if (!data) return [];
    const kw = search.trim().toLowerCase();
    return data.cases.filter((item) => {
      if (filter === 'regressed' && item.changeKind !== 'regressed') return false;
      if (filter === 'fixed' && item.changeKind !== 'fixed') return false;
      if (filter === 'still_failed' && item.changeKind !== 'still_failed') return false;
      if (
        filter === 'slower' &&
        !(
          item.baseDurationMs > 0 &&
          item.deltaDurationMs > 500 &&
          item.deltaDurationMs / item.baseDurationMs >= 0.3
        )
      ) {
        return false;
      }
      if (!kw) return true;
      return (
        item.title.toLowerCase().includes(kw) || item.file.toLowerCase().includes(kw)
      );
    });
  }, [data, filter, search]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/60 px-6">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回测试报告
          </button>
          <div>
            <h1 className="flex items-center gap-1.5 text-sm font-bold text-slate-100">
              <GitCompareArrows className="h-4 w-4 text-blue-400" />
              测试报告横向对比
            </h1>
            <p className="text-[11px] text-slate-400">
              自动识别回归失败、已修复用例及耗时显著波动
            </p>
          </div>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-24 text-xs text-slate-400">
            <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
            正在比对两次测试运行记录...
          </div>
        ) : error || !data ? (
          <div className="py-20 text-center text-xs text-rose-300">{error || '加载对比数据失败'}</div>
        ) : (
          <div className="mx-auto max-w-6xl space-y-5">
            {/* Run A vs Run B Header */}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div
                onClick={() => onOpenRun(data.baseRun.id)}
                className="cursor-pointer rounded-xl border border-slate-800 bg-slate-900/60 p-4 transition hover:border-slate-700"
              >
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
                  基线版本 (Base)
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold text-slate-100">
                    {data.baseRun.workspaceName}
                    {data.baseRun.label ? ` · ${data.baseRun.label}` : ''}
                  </span>
                  <span className="font-mono text-sm font-bold text-slate-200">
                    {data.baseRun.passRate}%
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-500">
                  {new Date(data.baseRun.startedAt).toLocaleString('zh-CN', { hour12: false })} · 通过{' '}
                  {data.baseRun.passed}/{data.baseRun.total} · 耗时{' '}
                  {formatDuration(data.baseRun.durationMs)}
                </div>
              </div>

              <div
                onClick={() => onOpenRun(data.compareRun.id)}
                className="cursor-pointer rounded-xl border border-blue-500/35 bg-blue-950/15 p-4 transition hover:border-blue-500/60"
              >
                <div className="text-[10.5px] font-semibold uppercase tracking-wider text-blue-300">
                  当前对比版本 (Compare)
                </div>
                <div className="mt-1 flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-bold text-slate-100">
                    {data.compareRun.workspaceName}
                    {data.compareRun.label ? ` · ${data.compareRun.label}` : ''}
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-sm font-bold text-slate-100">
                    {data.compareRun.passRate}%
                    {data.summary.passRateDelta !== 0 && (
                      <span
                        className={`inline-flex items-center text-xs ${
                          data.summary.passRateDelta > 0 ? 'text-emerald-400' : 'text-rose-400'
                        }`}
                      >
                        {data.summary.passRateDelta > 0 ? (
                          <TrendingUp className="mr-0.5 h-3.5 w-3.5" />
                        ) : (
                          <TrendingDown className="mr-0.5 h-3.5 w-3.5" />
                        )}
                        {data.summary.passRateDelta > 0 ? '+' : ''}
                        {data.summary.passRateDelta}%
                      </span>
                    )}
                  </span>
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-400">
                  {new Date(data.compareRun.startedAt).toLocaleString('zh-CN', { hour12: false })} ·
                  通过 {data.compareRun.passed}/{data.compareRun.total} · 耗时{' '}
                  {formatDuration(data.compareRun.durationMs)}
                </div>
              </div>
            </div>

            {/* Diff Summary KPIs */}
            <div className="grid grid-cols-2 divide-x divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 lg:grid-cols-5">
              <div className="p-3.5">
                <div className="text-[11px] text-slate-400">新增失败（回归）</div>
                <div className="mt-1 font-mono text-2xl font-bold text-rose-400">
                  {data.summary.regressed}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-400">已修复通过</div>
                <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
                  {data.summary.fixed}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-400">持续失败</div>
                <div className="mt-1 font-mono text-2xl font-bold text-amber-300">
                  {data.summary.stillFailed}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-400">显著变慢（≥30%）</div>
                <div className="mt-1 font-mono text-2xl font-bold text-sky-300">
                  {data.summary.slowerCount}
                </div>
              </div>
              <div className="p-3.5">
                <div className="text-[11px] text-slate-400">用例增减</div>
                <div className="mt-1 font-mono text-lg font-bold text-slate-200">
                  +{data.summary.added} / -{data.summary.removed}
                </div>
              </div>
            </div>

            {/* Filter & Search */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/50 px-4 py-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    ['all', `全部 (${data.cases.length})`],
                    ['regressed', `新增失败 (${data.summary.regressed})`],
                    ['fixed', `已修复 (${data.summary.fixed})`],
                    ['still_failed', `持续失败 (${data.summary.stillFailed})`],
                    ['slower', `显著变慢 (${data.summary.slowerCount})`],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    onClick={() => setFilter(k)}
                    className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                      filter === k
                        ? k === 'regressed'
                          ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50'
                          : k === 'fixed'
                          ? 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/50'
                          : 'bg-blue-600/25 text-blue-200 ring-1 ring-blue-500/50'
                        : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="relative w-60">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索用例名称或文件..."
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                />
              </div>
            </div>

            {/* Diff Table */}
            <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-800 bg-slate-950/70 text-[11px] text-slate-400">
                  <tr>
                    <th className="px-4 py-2.5 font-medium">变化</th>
                    <th className="px-4 py-2.5 font-medium">测试用例</th>
                    <th className="px-4 py-2.5 font-medium">基线状态</th>
                    <th className="px-4 py-2.5 font-medium">当前状态</th>
                    <th className="px-4 py-2.5 text-right font-medium">耗时变化</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/80">
                  {filteredCases.map((c) => {
                    const isSlower =
                      c.baseDurationMs > 0 &&
                      c.deltaDurationMs > 500 &&
                      c.deltaDurationMs / c.baseDurationMs >= 0.3;
                    return (
                      <tr key={c.caseKey} className="hover:bg-slate-800/35">
                        <td className="px-4 py-3 whitespace-nowrap">
                          {c.changeKind === 'regressed' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-rose-300">
                              <AlertTriangle className="h-3 w-3" /> 新增失败
                            </span>
                          ) : c.changeKind === 'fixed' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-emerald-300">
                              <CheckCircle2 className="h-3 w-3" /> 已修复
                            </span>
                          ) : c.changeKind === 'still_failed' ? (
                            <span className="rounded-full bg-amber-500/20 px-2 py-0.5 text-[10.5px] font-semibold text-amber-300">
                              持续失败
                            </span>
                          ) : c.changeKind === 'added' ? (
                            <span className="rounded-full bg-blue-500/20 px-2 py-0.5 text-[10.5px] text-blue-300">
                              新增用例
                            </span>
                          ) : c.changeKind === 'removed' ? (
                            <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10.5px] text-slate-400">
                              已移除
                            </span>
                          ) : (
                            <span className="text-[11px] text-slate-500">持平</span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-slate-200">{c.title}</div>
                          <div className="mt-0.5 font-mono text-[10px] text-slate-500">{c.file}</div>
                          {c.compareError && (
                            <div className="mt-1 line-clamp-2 rounded bg-rose-950/50 px-2 py-1 text-[10.5px] text-rose-300">
                              {c.compareError}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={c.baseStatus} />
                        </td>
                        <td className="px-4 py-3">
                          <StatusBadge status={c.compareStatus} />
                        </td>
                        <td className="px-4 py-3 text-right font-mono">
                          <div className="text-slate-300">
                            {formatDuration(c.baseDurationMs)} → {formatDuration(c.compareDurationMs)}
                          </div>
                          {c.deltaDurationMs !== 0 && (
                            <div
                              className={`mt-0.5 inline-flex items-center gap-0.5 text-[10.5px] ${
                                isSlower
                                  ? 'font-semibold text-amber-300'
                                  : c.deltaDurationMs < -300
                                  ? 'text-emerald-400'
                                  : 'text-slate-500'
                              }`}
                            >
                              {isSlower && <Clock className="h-3 w-3" />}
                              {c.deltaDurationMs > 0 ? '+' : ''}
                              {formatDuration(Math.abs(c.deltaDurationMs))}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {filteredCases.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-10 text-center text-xs text-slate-500">
                        当前筛选条件下无差异用例
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
