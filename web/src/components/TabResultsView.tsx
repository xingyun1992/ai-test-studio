import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  FileCode2,
  CheckCircle2,
  XCircle,
  ExternalLink,
  ListChecks,
  AlertCircle,
  ShieldCheck,
  Activity,
  Gauge,
  TerminalSquare,
  Globe,
  Maximize2,
  X,
  ChevronDown,
  ChevronRight,
  Sparkles,
  Play,
  Lightbulb,
  MapPin,
  Camera,
  RotateCcw,
} from 'lucide-react';
import type {
  ApiCallRecord,
  CaseMilestoneSnapshot,
  RunCaseResult,
  TestRunRecord,
} from '@shared/types';
import { formatDuration } from '../api';
import { ApiReplayPanel } from './ApiReplayPanel';

interface Props {
  run: TestRunRecord | null;
  isRunning?: boolean;
  onJumpToCase: (caseKey: string) => void;
  onOpenTrace: (tracePath: string) => void;
  onRerunCase?: (target: RunCaseResult) => void;
}

function buildDirectSnapshotUrl(m: CaseMilestoneSnapshot): string {
  const absTrace = `${window.location.origin}${m.traceZipUrl}`;
  const qs = new URLSearchParams();
  qs.set('trace', absTrace);
  qs.set('name', m.snapshotName);
  return `${window.location.origin}/pw-trace/snapshot/${m.pageId}?${qs.toString()}`;
}

/**
 * 100% 矢量高清 DOM 缩略图卡片（彻底替代模糊的 800x500 录屏 JPEG）
 */
const HdMilestoneCard: React.FC<{
  milestone: CaseMilestoneSnapshot;
  swReady: boolean;
  onOpenFullscreen: (m: CaseMilestoneSnapshot) => void;
}> = ({ milestone, swReady, onOpenFullscreen }) => {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const [boxWidth, setBoxWidth] = useState(280);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (w && w > 0) setBoxWidth(w);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const vpW = milestone.viewport.width || 1440;
  const vpH = milestone.viewport.height || 900;
  const scale = boxWidth / vpW;
  const scaledHeight = Math.round(vpH * scale);
  const snapUrl = useMemo(() => buildDirectSnapshotUrl(milestone), [milestone]);

  return (
    <div
      onClick={() => onOpenFullscreen(milestone)}
      className="group cursor-pointer overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950 transition hover:border-blue-500 hover:shadow-lg hover:shadow-blue-500/10"
    >
      <div
        ref={boxRef}
        style={{ height: Math.max(115, scaledHeight) }}
        className="relative w-full overflow-hidden bg-white"
      >
        {swReady ? (
          <iframe
            src={snapUrl}
            title={milestone.label}
            sandbox="allow-same-origin allow-scripts"
            style={{
              width: vpW,
              height: vpH,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="pointer-events-none border-0 bg-white"
          />
        ) : milestone.fallbackImgUrl ? (
          <img
            src={milestone.fallbackImgUrl}
            alt={milestone.label}
            className="h-full w-full object-cover object-top"
          />
        ) : (
          <div className="flex h-full items-center justify-center bg-slate-900 text-[11px] text-slate-500">
            加载高清画面...
          </div>
        )}
        <div className="absolute inset-0 bg-slate-950/0 transition group-hover:bg-slate-950/15" />
        <span className="absolute right-1.5 top-1.5 inline-flex items-center gap-1 rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-medium text-blue-200 opacity-0 transition group-hover:opacity-100">
          <Maximize2 className="h-2.5 w-2.5" /> 高清放大
        </span>
      </div>
      <div className="flex items-center justify-between gap-2 bg-slate-900/95 px-2.5 py-1.5 text-[11px]">
        <span className="truncate font-medium text-slate-200" title={milestone.routePath}>
          {milestone.label}
        </span>
        <span className="shrink-0 font-mono text-[10px] text-slate-400">
          {(milestone.offsetMs / 1000).toFixed(1)}s
        </span>
      </div>
    </div>
  );
};

/**
 * 全屏 1440×900 高清矢量 DOM 放大预览弹窗
 */
const HdDomLightbox: React.FC<{
  milestone: CaseMilestoneSnapshot;
  onClose: () => void;
}> = ({ milestone, onClose }) => {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 1200, height: 750 });

  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 0 && r.height > 0) setSize({ width: r.width, height: r.height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const vpW = milestone.viewport.width || 1440;
  const vpH = milestone.viewport.height || 900;
  const scale = Math.min(size.width / vpW, size.height / vpH);
  const scaledW = Math.round(vpW * scale);
  const scaledH = Math.round(vpH * scale);
  const snapUrl = useMemo(() => buildDirectSnapshotUrl(milestone), [milestone]);

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex flex-col bg-black/90 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="mb-2 flex items-center justify-between rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs"
      >
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-emerald-400" />
          <strong className="text-slate-100">{milestone.label}</strong>
          <span className="font-mono text-slate-400">{milestone.routePath}</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
            {vpW}×{vpH} 矢量超清
          </span>
        </div>
        <button
          onClick={onClose}
          className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
        >
          <X className="h-3.5 w-3.5" /> 关闭
        </button>
      </div>
      <div
        ref={stageRef}
        onClick={(e) => e.stopPropagation()}
        className="flex min-h-0 flex-1 items-center justify-center overflow-hidden"
      >
        <div
          style={{ width: scaledW, height: scaledH }}
          className="overflow-hidden rounded-lg border border-slate-700 bg-white shadow-2xl"
        >
          <iframe
            src={snapUrl}
            title={milestone.label}
            sandbox="allow-same-origin allow-scripts"
            style={{
              width: vpW,
              height: vpH,
              transform: `scale(${scale})`,
              transformOrigin: 'top left',
            }}
            className="border-0 bg-white"
          />
        </div>
      </div>
    </div>
  );
};

export const TabResultsView: React.FC<Props> = ({
  run,
  isRunning = false,
  onJumpToCase,
  onOpenTrace,
  onRerunCase,
}) => {
  const [filter, setFilter] = useState<'all' | 'failed' | 'newFailed' | 'passed'>('all');
  const [activeMilestone, setActiveMilestone] = useState<CaseMilestoneSnapshot | null>(null);
  const [activeImageLightbox, setActiveImageLightbox] = useState<{ url: string; title: string } | null>(null);
  const [expandedApiCases, setExpandedApiCases] = useState<Set<string>>(new Set());

  // API Request Sequential Replay panel state
  const [apiReplayExpanded, setApiReplayExpanded] = useState(true);
  const [apiReplayFullscreen, setApiReplayFullscreen] = useState(false);
  const [apiReplayCaseId, setApiReplayCaseId] = useState<string | null>(null);
  const [apiReplayFocusId, setApiReplayFocusId] = useState<string | null>(null);
  const [apiReplayFocusNonce, setApiReplayFocusNonce] = useState(0);
  const apiReplayAnchorRef = useRef<HTMLDivElement | null>(null);

  const openApiReplay = (opts?: { caseId?: string | null; callId?: string | null; fullscreen?: boolean }) => {
    setApiReplayCaseId(opts?.caseId ?? null);
    setApiReplayFocusId(opts?.callId ?? null);
    setApiReplayFocusNonce((n) => n + 1);
    setApiReplayExpanded(true);
    if (opts?.fullscreen) {
      setApiReplayFullscreen(true);
    } else {
      window.setTimeout(() => {
        apiReplayAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }, 60);
    }
  };

  // Hidden preloader iframe so Playwright SW loads trace zips once before HD milestone cards render
  const preloaderRef = useRef<HTMLIFrameElement | null>(null);
  const [hostReady, setHostReady] = useState(false);
  const [loadedTraces, setLoadedTraces] = useState<Set<string>>(new Set());

  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'studio-host-ready') {
        setHostReady(true);
      } else if (ev.data?.type === 'studio-trace-loaded' && ev.data.traceUrl) {
        setLoadedTraces((prev) => new Set(prev).add(String(ev.data.traceUrl)));
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  const { businessCases, setupCases, stats, auditOverview } = useMemo(() => {
    if (!run) {
      return {
        businessCases: [] as RunCaseResult[],
        setupCases: [] as RunCaseResult[],
        stats: { total: 0, passed: 0, failed: 0, newFailures: 0, passRate: 0 },
        auditOverview: {
          apiCount: 0,
          failedApiCount: 0,
          consoleErrorCount: 0,
          avgApiTimeMs: 0,
          maxApiTimeMs: 0,
          slowestApis: [] as Array<ApiCallRecord & { caseTitle: string }>,
        },
      };
    }

    const setup = run.cases.filter(
      (c) =>
        c.businessDoc?.isSetup ||
        c.projectName.toLowerCase().endsWith('-setup') ||
        c.file.toLowerCase().includes('.setup.')
    );
    const biz = run.cases.filter((c) => !setup.includes(c));
    const displayBiz = biz.length > 0 ? biz : run.cases;
    const displaySetup = biz.length > 0 ? setup : [];

    const passed = displayBiz.filter((c) => c.status === 'passed').length;
    const failed = displayBiz.filter((c) => c.status === 'failed' || c.status === 'timedOut').length;
    const newFailures = displayBiz.filter((c) => c.isNewFailure).length;
    const executed = passed + failed;
    const passRate = executed > 0 ? Number(((passed / executed) * 100).toFixed(1)) : 0;

    let apiCount = 0;
    let failedApiCount = 0;
    let consoleErrorCount = 0;
    let weightedTimeSum = 0;
    let maxApiTimeMs = 0;
    const allSlow: Array<ApiCallRecord & { caseTitle: string }> = [];

    for (const c of displayBiz) {
      const a = c.businessDoc?.audit;
      if (!a) continue;
      apiCount += a.apiCount;
      failedApiCount += a.failedApiCount;
      consoleErrorCount += a.consoleErrorCount;
      weightedTimeSum += a.avgApiTimeMs * a.apiCount;
      if (a.maxApiTimeMs > maxApiTimeMs) maxApiTimeMs = a.maxApiTimeMs;
      for (const s of a.slowestApis) {
        allSlow.push({ ...s, caseTitle: c.title });
      }
    }

    allSlow.sort((a, b) => b.timeMs - a.timeMs);

    return {
      businessCases: displayBiz,
      setupCases: displaySetup,
      stats: { total: displayBiz.length, passed, failed, newFailures, passRate },
      auditOverview: {
        apiCount,
        failedApiCount,
        consoleErrorCount,
        avgApiTimeMs: apiCount > 0 ? Math.round(weightedTimeSum / apiCount) : 0,
        maxApiTimeMs,
        slowestApis: allSlow.slice(0, 5),
      },
    };
  }, [run]);

  // Preload trace zips for visible business cases so HD DOM milestone cards render crisp immediately
  useEffect(() => {
    if (!hostReady) return;
    const urls = new Set<string>();
    for (const c of businessCases) {
      for (const m of c.businessDoc?.milestones || []) {
        if (m.traceZipUrl) urls.add(`${window.location.origin}${m.traceZipUrl}`);
      }
    }
    for (const url of urls) {
      if (!loadedTraces.has(url)) {
        preloaderRef.current?.contentWindow?.postMessage(
          { type: 'preload-trace', traceUrl: url },
          window.location.origin
        );
      }
    }
  }, [hostReady, businessCases, loadedTraces]);

  const items = useMemo(() => {
    return businessCases.filter((c) => {
      const isFail = c.status === 'failed' || c.status === 'timedOut';
      if (filter === 'failed') return isFail;
      if (filter === 'newFailed') return isFail && Boolean(c.isNewFailure);
      if (filter === 'passed') return c.status === 'passed';
      return true;
    });
  }, [businessCases, filter]);

  const toggleApiExpand = (id: string) => {
    setExpandedApiCases((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!run) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-slate-400">
        <AlertCircle className="h-10 w-10 text-slate-700" />
        <p className="font-medium text-slate-300">暂无测试报告可查看或导出</p>
        <p className="text-xs text-slate-500">
          运行任意测试用例后，可在此查看完整质量门禁报告、接口性能审计、高清关键画面，并导出离线 HTML 报告。
        </p>
      </div>
    );
  }

  const gatePassed =
    stats.failed === 0 &&
    auditOverview.failedApiCount === 0 &&
    auditOverview.consoleErrorCount === 0;

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Hidden SW Trace Preloader */}
      <iframe
        ref={preloaderRef}
        src="/pw-trace/studio-host.html"
        title="SW Preloader"
        className="pointer-events-none fixed h-0 w-0 opacity-0"
      />

      {/* Top Action & Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 bg-slate-900/60 px-5 py-2.5">
        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <button
            onClick={() => setFilter('all')}
            className={`rounded-full px-3 py-1 font-medium transition ${
              filter === 'all'
                ? 'bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            全部业务 ({stats.total})
          </button>
          <button
            onClick={() => setFilter('failed')}
            className={`rounded-full px-3 py-1 font-medium transition ${
              filter === 'failed'
                ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            仅失败 ({stats.failed})
          </button>
          <button
            onClick={() => setFilter('newFailed')}
            className={`rounded-full px-3 py-1 font-medium transition ${
              filter === 'newFailed'
                ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            新增失败 ({stats.newFailures})
          </button>
          <button
            onClick={() => setFilter('passed')}
            className={`rounded-full px-3 py-1 font-medium transition ${
              filter === 'passed'
                ? 'bg-emerald-500/25 text-emerald-200 ring-1 ring-emerald-500/50'
                : 'bg-slate-800 text-slate-400 hover:text-slate-200'
            }`}
          >
            仅通过 ({stats.passed})
          </button>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={`/api/runs/${encodeURIComponent(run.id)}/export/html`}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            title="导出包含 1440×900 高清截图、灰盒接口审计与完整业务流程的离线单文件 HTML 报告"
          >
            <Download className="h-3.5 w-3.5" />
            导出高清中文 HTML 报告
          </a>
          <a
            href={`/api/runs/${encodeURIComponent(run.id)}/export/markdown`}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            <FileCode2 className="h-3.5 w-3.5" />
            导出 Markdown
          </a>
        </div>
      </div>

      {/* Main Professional Report Body */}
      <div className="flex-1 overflow-y-auto p-5">
        <div className="w-full space-y-4">
          {/* 1. Executive Quality Gate & Grey-box Audit Header */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/80 p-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-base font-bold text-slate-100">
                    {run.workspaceName} · 自动化测试验收报告
                  </h2>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${
                      gatePassed
                        ? 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40'
                    }`}
                  >
                    {gatePassed ? '✔ 质量门禁通过' : '✖ 存在阻塞项'}
                  </span>
                </div>
                <div className="mt-1 flex flex-wrap gap-3 text-[11px] text-slate-400">
                  <span>执行时间：{new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false })}</span>
                  <span>配置：{run.configFile}</span>
                  <span>总耗时：{formatDuration(run.summary.durationMs)}</span>
                  <span>运行模式：{run.options.headed ? '有头浏览器' : '无头极速'} · {run.options.slowMo > 0 ? `慢动作 ${run.options.slowMo}ms` : '全速'}</span>
                </div>
              </div>
            </div>

            {/* 4 Quality Gate KPI Cards */}
            <div className="mt-3.5 grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>业务通过率</span>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                </div>
                <div className="mt-1 text-xl font-bold text-emerald-400">{stats.passRate}%</div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  通过 {stats.passed} / 总计 {stats.total} 条
                </div>
              </div>

              <button
                type="button"
                onClick={() => openApiReplay({ caseId: null, callId: null })}
                className="group rounded-lg border border-slate-800 bg-slate-950/70 p-3 text-left transition hover:border-blue-500/60 hover:bg-slate-900/80"
                title="点击查看并按顺序回放全部后端接口请求与响应"
              >
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>灰盒后端接口审计</span>
                  <span className="inline-flex items-center gap-1 rounded bg-blue-500/15 px-1.5 py-0.5 text-[10px] font-medium text-blue-300 transition group-hover:bg-blue-500/25">
                    <Play className="h-2.5 w-2.5" />
                    回放
                  </span>
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-slate-100">{auditOverview.apiCount}</span>
                  <span className="text-xs text-slate-400">次调用</span>
                </div>
                <div className="mt-0.5 text-[11px]">
                  {auditOverview.failedApiCount === 0 ? (
                    <span className="text-emerald-400">✔ 0 个异常接口 (HTTP≥400)</span>
                  ) : (
                    <span className="text-rose-400">✖ 发现 {auditOverview.failedApiCount} 个异常接口</span>
                  )}
                </div>
              </button>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>前端 Console 异常</span>
                  <TerminalSquare className="h-3.5 w-3.5 text-violet-400" />
                </div>
                <div
                  className={`mt-1 text-xl font-bold ${
                    auditOverview.consoleErrorCount === 0 ? 'text-emerald-400' : 'text-rose-400'
                  }`}
                >
                  {auditOverview.consoleErrorCount}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {auditOverview.consoleErrorCount === 0 ? '页面零脚本报错' : '存在控制台错误日志'}
                </div>
              </div>

              <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-3">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>接口响应性能</span>
                  <Gauge className="h-3.5 w-3.5 text-amber-400" />
                </div>
                <div className="mt-1 flex items-baseline gap-2">
                  <span className="text-xl font-bold text-slate-100">
                    {auditOverview.avgApiTimeMs}ms
                  </span>
                  <span className="text-[11px] text-slate-400">平均</span>
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  最慢接口：
                  <span
                    className={
                      auditOverview.maxApiTimeMs > 800 ? 'font-semibold text-amber-300' : 'text-slate-300'
                    }
                  >
                    {auditOverview.maxApiTimeMs}ms
                  </span>
                </div>
              </div>
            </div>

            {/* Slowest APIs Performance Watchlist */}
            {auditOverview.slowestApis.length > 0 && (
              <div className="mt-3 rounded-lg border border-slate-800/80 bg-slate-950/60 px-3.5 py-2.5">
                <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-slate-300">
                  <span>⚡ 本次测试最慢业务接口 Top {auditOverview.slowestApis.length}（性能观测 · 点击定位回放）</span>
                  <div className="flex items-center gap-2">
                    <span className="font-normal text-slate-500">&gt; 500ms 标黄提示</span>
                    <button
                      type="button"
                      onClick={() => openApiReplay({ caseId: null, callId: null })}
                      className="inline-flex items-center gap-1 rounded bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-medium text-blue-300 hover:bg-blue-500/25"
                    >
                      <Activity className="h-3 w-3" />
                      顺序回放全部 ({auditOverview.apiCount})
                    </button>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-1.5 md:grid-cols-2">
                  {auditOverview.slowestApis.map((api, idx) => (
                    <button
                      type="button"
                      key={`${api.id || api.path}-${idx}`}
                      onClick={() => openApiReplay({ caseId: null, callId: api.id ?? null })}
                      className="flex w-full items-center justify-between gap-2 rounded border border-transparent bg-slate-900/90 px-2.5 py-1 text-left text-[11px] transition hover:border-blue-500/50 hover:bg-slate-800/90"
                      title="点击在下方接口回放面板中查看该次请求的完整入参、响应与调用顺序"
                    >
                      <div className="flex min-w-0 items-center gap-1.5">
                        {api.seq && (
                          <span className="shrink-0 rounded bg-slate-800 px-1 py-0.2 font-mono text-[9.5px] text-slate-400">
                            #{String(api.seq).padStart(2, '0')}
                          </span>
                        )}
                        <span className="shrink-0 rounded bg-blue-500/20 px-1.5 py-0.2 font-mono text-[10px] font-semibold text-blue-300">
                          {api.method}
                        </span>
                        <span className="truncate font-mono text-slate-300" title={api.path}>
                          {api.path}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-2 font-mono">
                        <span
                          className={
                            api.status >= 400 ? 'text-rose-400' : 'text-emerald-400'
                          }
                        >
                          {api.status}
                        </span>
                        <span
                          className={`font-semibold ${
                            api.timeMs > 500 ? 'text-amber-300' : 'text-slate-300'
                          }`}
                        >
                          {api.timeMs}ms
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Sequential API Request & Response Replay Workbench */}
            {auditOverview.apiCount > 0 && (
              <div ref={apiReplayAnchorRef}>
                <ApiReplayPanel
                  runId={run.id}
                  initialCaseId={apiReplayCaseId}
                  focusCallId={apiReplayFocusId}
                  focusNonce={apiReplayFocusNonce}
                  expanded={apiReplayExpanded}
                  onToggleExpanded={() => setApiReplayExpanded((v) => !v)}
                  fullscreen={apiReplayFullscreen}
                  onToggleFullscreen={() => setApiReplayFullscreen((v) => !v)}
                  totalHint={auditOverview.apiCount}
                  failedHint={auditOverview.failedApiCount}
                />
              </div>
            )}
          </div>

          {/* Compact Setup Precondition Strip */}
          {setupCases.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-800 bg-slate-900/50 px-3.5 py-2 text-xs">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span className="text-slate-400">前置环境准备：</span>
              {setupCases.map((sc) => (
                <button
                  key={sc.id}
                  onClick={() => onJumpToCase(sc.caseKey)}
                  className="inline-flex items-center gap-1.5 rounded border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-200 hover:border-blue-500/50"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      sc.status === 'passed' ? 'bg-emerald-400' : 'bg-rose-500'
                    }`}
                  />
                  <span>{sc.title}</span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatDuration(sc.durationMs)}
                  </span>
                </button>
              ))}
            </div>
          )}

          {/* 2. Per-Case Detailed Verification Report Cards */}
          {items.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">当前筛选条件下没有用例结果</div>
          ) : (
            items.map((c) => {
              const isFail = c.status === 'failed' || c.status === 'timedOut';
              const doc = c.businessDoc;
              const audit = doc?.audit;
              const milestones = doc?.milestones || [];
              const apiExpanded = expandedApiCases.has(c.id);

              return (
                <div
                  key={c.id}
                  className={`overflow-hidden rounded-xl border ${
                    isFail
                      ? 'border-rose-500/45 bg-rose-950/15'
                      : 'border-slate-800 bg-slate-900/75'
                  }`}
                >
                  {/* Card Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900 px-4 py-3">
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                      {c.status === 'passed' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : isFail ? (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      ) : (
                        <span className="h-3.5 w-3.5 shrink-0 rounded-full bg-slate-600" />
                      )}
                      {doc?.featureName && (
                        <span className="shrink-0 rounded bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-semibold text-blue-300">
                          {doc.featureName}
                        </span>
                      )}
                      <h3 className="text-sm font-semibold text-slate-100">{c.title}</h3>
                      {c.isNewFailure && (
                        <span className="rounded-full bg-rose-500/25 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                          较上次新增失败
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-2 text-xs">
                      {audit && (
                        <button
                          type="button"
                          onClick={() => openApiReplay({ caseId: c.id, callId: null, fullscreen: true })}
                          className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10.5px] text-slate-300 transition hover:bg-blue-500/20 hover:text-blue-200"
                          title="点击全屏回放本用例的全部接口请求与响应"
                        >
                          接口 {audit.apiCount} 次 · 异常 {audit.failedApiCount}
                        </button>
                      )}
                      <span className="font-mono text-slate-400">
                        {formatDuration(c.durationMs)}
                      </span>
                      {onRerunCase && (
                        <button
                          onClick={() => onRerunCase(c)}
                          className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/15 px-2 py-1 text-[11px] font-medium text-emerald-200 hover:bg-emerald-500/25"
                          title={
                            isRunning
                              ? '当前有任务执行中，点击后将把本条用例加入排队队列'
                              : '按当前运行配置复测本条用例'
                          }
                        >
                          <RotateCcw className="h-3 w-3" /> {isRunning ? '排队复测' : '复测'}
                        </button>
                      )}
                      <button
                        onClick={() => onJumpToCase(c.caseKey)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                      >
                        <ListChecks className="h-3 w-3" /> 回放过程
                      </button>
                      {c.tracePath && (
                        <button
                          onClick={() => onOpenTrace(c.tracePath!)}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2 py-1 text-[11px] text-blue-300 hover:bg-blue-500/25"
                        >
                          <ExternalLink className="h-3 w-3" /> 官方 Trace
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Card Body */}
                  <div className="space-y-3.5 p-4 text-xs">
                    {/* Human-readable Failure Diagnosis Panel (Shown FIRST for failed cases) */}
                    {(doc?.failureDiagnosis || c.friendlyError || c.errorMessage) && (() => {
                      const diag = doc?.failureDiagnosis;
                      return (
                        <div className="overflow-hidden rounded-xl border border-rose-500/45 bg-rose-950/35">
                          {/* Diagnosis Headline Bar */}
                          <div className="flex flex-wrap items-start gap-2.5 border-b border-rose-500/25 bg-rose-950/60 px-3.5 py-2.5">
                            <span className="mt-0.5 inline-flex shrink-0 items-center gap-1 rounded-md bg-rose-500/25 px-2 py-0.5 text-[11px] font-semibold text-rose-200">
                              <AlertCircle className="h-3.5 w-3.5 text-rose-300" />
                              {diag?.category || '失败原因'}
                            </span>
                            <div className="min-w-0 flex-1 text-[13px] font-semibold leading-snug text-rose-100">
                              {diag?.headline || c.friendlyError || c.errorMessage}
                            </div>
                          </div>

                          <div
                            className={`grid grid-cols-1 gap-3.5 p-3.5 ${
                              diag?.failureScreenshotUrl ? 'xl:grid-cols-12' : ''
                            }`}
                          >
                            {/* Left: Expected vs Actual + Step Timeline + Suggestions */}
                            <div
                              className={`space-y-3 ${
                                diag?.failureScreenshotUrl ? 'xl:col-span-8' : ''
                              }`}
                            >
                              {diag && (
                                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                  <div className="rounded-lg border border-slate-800/90 bg-slate-950/75 p-2.5">
                                    <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-emerald-300/90">
                                      期望结果
                                    </div>
                                    <div className="leading-relaxed text-slate-200">
                                      {diag.expected}
                                    </div>
                                  </div>
                                  <div className="rounded-lg border border-rose-500/30 bg-slate-950/75 p-2.5">
                                    <div className="mb-1 text-[10.5px] font-semibold uppercase tracking-wide text-rose-300">
                                      实际现场
                                    </div>
                                    <div className="leading-relaxed text-rose-100/95">
                                      {diag.actual}
                                    </div>
                                  </div>
                                </div>
                              )}

                              {/* Step-by-Step Timeline Leading Into Failure */}
                              {diag && diag.timeline.length > 0 && (
                                <div className="rounded-lg border border-slate-800/90 bg-slate-950/70 p-2.5">
                                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-slate-300">
                                    <MapPin className="h-3.5 w-3.5 text-rose-400" />
                                    <span>失败前关键操作回溯（卡在哪一步）</span>
                                  </div>
                                  <ol className="space-y-1.5">
                                    {diag.timeline.map((step, idx) => (
                                      <li
                                        key={idx}
                                        className={`flex items-start justify-between gap-2 rounded-md px-2 py-1 text-[11.5px] ${
                                          step.status === 'failed'
                                            ? 'border border-rose-500/40 bg-rose-500/15 font-semibold text-rose-100'
                                            : 'bg-slate-900/70 text-slate-300'
                                        }`}
                                      >
                                        <div className="flex min-w-0 items-start gap-2">
                                          {step.status === 'failed' ? (
                                            <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                                          ) : (
                                            <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                                          )}
                                          <span className="break-words">{step.text}</span>
                                        </div>
                                        <span className="shrink-0 font-mono text-[10px] text-slate-400">
                                          {formatDuration(step.durationMs)}
                                        </span>
                                      </li>
                                    ))}
                                  </ol>
                                </div>
                              )}

                              {/* Actionable Troubleshooting Suggestions */}
                              {diag && diag.suggestions.length > 0 && (
                                <div className="rounded-lg border border-amber-500/30 bg-amber-950/25 p-2.5">
                                  <div className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-amber-200">
                                    <Lightbulb className="h-3.5 w-3.5 text-amber-400" />
                                    <span>排查建议</span>
                                  </div>
                                  <ul className="space-y-1 text-[11.5px] leading-relaxed text-amber-100/90">
                                    {diag.suggestions.map((tip, idx) => (
                                      <li key={idx} className="flex items-start gap-1.5">
                                        <span className="mt-0.5 text-amber-400">•</span>
                                        <span>{tip}</span>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}

                              {/* Collapsible Technical Details (Code Location + Raw Error Stack) */}
                              {(c.errorMessage || diag?.codeLocation) && (
                                <details className="rounded-lg border border-slate-800/80 bg-slate-950/60 px-3 py-2">
                                  <summary className="cursor-pointer text-[11px] font-medium text-rose-300/90 hover:text-rose-200">
                                    查看技术细节（失败代码位置与原始 Playwright 错误堆栈）
                                  </summary>
                                  <div className="mt-2 space-y-2">
                                    {diag?.codeLocation && (
                                      <div className="rounded border border-slate-800 bg-slate-900/90 p-2 font-mono text-[10.5px] text-slate-300">
                                        <div className="text-blue-300">
                                          报错位置：{diag.codeLocation.file}:{diag.codeLocation.line}
                                          {diag.codeLocation.callerFile && (
                                            <span className="ml-2 text-slate-400">
                                              （调用自 {diag.codeLocation.callerFile}:{diag.codeLocation.callerLine}）
                                            </span>
                                          )}
                                        </div>
                                        {diag.codeLocation.snippet && (
                                          <pre className="mt-1.5 overflow-x-auto whitespace-pre text-[10px] leading-5 text-slate-300">
                                            {diag.codeLocation.snippet}
                                          </pre>
                                        )}
                                      </div>
                                    )}
                                    {c.errorMessage && (
                                      <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded border border-rose-500/20 bg-slate-950 p-2 font-mono text-[10.5px] text-rose-200/90">
                                        {c.errorMessage}
                                      </pre>
                                    )}
                                  </div>
                                </details>
                              )}
                            </div>

                            {/* Right: Dedicated Failure-Moment Screenshot */}
                            {diag?.failureScreenshotUrl && (
                              <div className="flex flex-col xl:col-span-4">
                                <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-rose-200">
                                  <span className="inline-flex items-center gap-1">
                                    <Camera className="h-3.5 w-3.5 text-rose-400" />
                                    失败瞬间页面截图
                                  </span>
                                  <span className="text-[10px] font-normal text-rose-300/80">
                                    点击放大
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setActiveImageLightbox({
                                      url: diag.failureScreenshotUrl!,
                                      title: `${c.title} — 失败瞬间页面截图`,
                                    })
                                  }
                                  className="group relative overflow-hidden rounded-lg border border-rose-500/40 bg-slate-950 text-left transition hover:border-rose-400"
                                >
                                  <img
                                    src={diag.failureScreenshotUrl}
                                    alt="失败瞬间页面截图"
                                    className="w-full object-cover object-top"
                                  />
                                  <div className="flex items-center justify-between gap-2 border-t border-rose-500/25 bg-slate-900/95 px-2.5 py-1.5 text-[10.5px] text-slate-300">
                                    <span className="truncate">
                                      {diag.pageContext?.heading
                                        ? `停留页：${diag.pageContext.heading}`
                                        : '失败瞬间画面'}
                                    </span>
                                    <span className="inline-flex shrink-0 items-center gap-1 text-rose-300">
                                      <Maximize2 className="h-2.5 w-2.5" /> 大图
                                    </span>
                                  </div>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Goal & Objectives & Flow */}
                    <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="mb-1 font-semibold text-slate-200">测试目标与验收标准</div>
                        <p className="text-slate-300">{doc?.goal}</p>
                        {doc && doc.objectives.length > 0 && (
                          <ol className="mt-2 list-decimal space-y-1 pl-4 text-[11px] text-slate-400">
                            {doc.objectives.map((o, idx) => (
                              <li key={idx}>{o}</li>
                            ))}
                          </ol>
                        )}
                      </div>

                      <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
                        <div className="mb-1.5 font-semibold text-slate-200">
                          业务执行流程（{doc?.flowSteps.length || 0} 步）
                        </div>
                        {doc && doc.flowSteps.length > 0 ? (
                          <ol className="space-y-1 text-[11.5px] text-slate-300">
                            {doc.flowSteps.map((st, idx) => (
                              <li key={idx} className="flex items-start gap-2">
                                <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-blue-600/25 font-mono text-[10px] font-bold text-blue-300">
                                  {idx + 1}
                                </span>
                                <span>{st}</span>
                              </li>
                            ))}
                          </ol>
                        ) : (
                          <div className="text-slate-500">见中文步骤详情</div>
                        )}
                      </div>
                    </div>

                    {/* Verified Checkpoints */}
                    {doc && doc.verifiedChecks.length > 0 && (
                      <div>
                        <div className="mb-1.5 text-[11px] font-semibold text-slate-400">
                          已验证业务检查点 ({doc.verifiedChecks.length})
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {doc.verifiedChecks.map((ck, idx) => (
                            <span
                              key={idx}
                              className={`rounded-md border px-2 py-0.5 text-[11px] ${
                                ck.status === 'passed'
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                  : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                              }`}
                            >
                              {ck.status === 'passed' ? '✔' : '✖'} {ck.text}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* Key Business API Calls Table (Collapsible) */}
                    {audit && audit.keyWriteApis.length > 0 && (
                      <div className="rounded-lg border border-slate-800 bg-slate-950/60">
                        <div className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-slate-900/60">
                          <button
                            type="button"
                            onClick={() => toggleApiExpand(c.id)}
                            className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-[11.5px] font-semibold text-slate-300"
                          >
                            <Globe className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                            <span className="truncate">
                              关键业务接口链路记录（{audit.keyWriteApis.length} 个核心接口，共 {audit.apiCount} 次请求）
                            </span>
                            {apiExpanded ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => openApiReplay({ caseId: c.id, callId: null, fullscreen: true })}
                            className="inline-flex shrink-0 items-center gap-1 rounded bg-blue-500/15 px-2 py-0.5 text-[10.5px] font-medium text-blue-300 hover:bg-blue-500/25"
                          >
                            <Play className="h-2.5 w-2.5" />
                            回放全部 {audit.apiCount} 次请求
                          </button>
                        </div>
                        {apiExpanded && (
                          <div className="border-t border-slate-800 overflow-x-auto">
                            <table className="w-full text-left font-mono text-[11px]">
                              <thead className="bg-slate-900/70 text-slate-400">
                                <tr>
                                  <th className="w-14 px-3 py-1.5">顺序</th>
                                  <th className="px-3 py-1.5">方法</th>
                                  <th className="px-3 py-1.5">接口路径</th>
                                  <th className="px-3 py-1.5 text-center">状态码</th>
                                  <th className="px-3 py-1.5 text-right">耗时</th>
                                  <th className="w-20 px-3 py-1.5 text-right">报文</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-slate-800/70">
                                {audit.keyWriteApis.map((api, idx) => (
                                  <tr
                                    key={`${api.id || api.path}-${idx}`}
                                    onClick={() =>
                                      openApiReplay({
                                        caseId: c.id,
                                        callId: api.id ?? null,
                                        fullscreen: true,
                                      })
                                    }
                                    className="cursor-pointer transition hover:bg-blue-500/10"
                                    title="点击查看该请求的入参、响应与完整调用顺序"
                                  >
                                    <td className="px-3 py-1.5 text-slate-400">
                                      {api.seq ? `#${String(api.seq).padStart(2, '0')}` : '-'}
                                    </td>
                                    <td className="px-3 py-1.5 text-blue-300">{api.method}</td>
                                    <td className="px-3 py-1.5 text-slate-200">{api.path}</td>
                                    <td className="px-3 py-1.5 text-center">
                                      <span
                                        className={`rounded px-1.5 py-0.2 ${
                                          api.status >= 400
                                            ? 'bg-rose-500/20 text-rose-300'
                                            : 'bg-emerald-500/15 text-emerald-300'
                                        }`}
                                      >
                                        {api.status}
                                      </span>
                                    </td>
                                    <td
                                      className={`px-3 py-1.5 text-right ${
                                        api.timeMs > 500 ? 'font-semibold text-amber-300' : 'text-slate-300'
                                      }`}
                                    >
                                      {api.timeMs}ms
                                    </td>
                                    <td className="px-3 py-1.5 text-right text-blue-300">
                                      查看详情 →
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {/* HD Vector DOM Milestone Cards (1440×900 Crisp, Zero Blank Frames!) */}
                    {milestones.length > 0 && (
                      <div>
                        <div className="mb-2 flex items-center justify-between">
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-300">
                            <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
                            关键业务节点高清画面（1440×900 矢量渲染，点击任意卡片全屏查看）
                          </span>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                          {milestones.map((m) => {
                            const absTrace = `${window.location.origin}${m.traceZipUrl}`;
                            return (
                              <HdMilestoneCard
                                key={`${m.pageId}-${m.snapshotName}`}
                                milestone={m}
                                swReady={loadedTraces.has(absTrace)}
                                onOpenFullscreen={setActiveMilestone}
                              />
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* Fullscreen 1440×900 HD Vector DOM Lightbox */}
      {activeMilestone && (
        <HdDomLightbox milestone={activeMilestone} onClose={() => setActiveMilestone(null)} />
      )}

      {/* Fullscreen Failure Screenshot Lightbox */}
      {activeImageLightbox && (
        <div
          onClick={() => setActiveImageLightbox(null)}
          className="fixed inset-0 z-50 flex flex-col bg-black/90 p-4 backdrop-blur-xs"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="mb-2 flex items-center justify-between rounded-lg border border-slate-700 bg-slate-900 px-4 py-2 text-xs"
          >
            <div className="flex items-center gap-2 text-slate-100">
              <Camera className="h-4 w-4 text-rose-400" />
              <strong>{activeImageLightbox.title}</strong>
            </div>
            <button
              onClick={() => setActiveImageLightbox(null)}
              className="inline-flex items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-slate-200 hover:bg-slate-700"
            >
              <X className="h-3.5 w-3.5" /> 关闭
            </button>
          </div>
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex min-h-0 flex-1 items-center justify-center overflow-auto"
          >
            <img
              src={activeImageLightbox.url}
              alt={activeImageLightbox.title}
              className="max-h-full max-w-full rounded-lg border border-slate-700 shadow-2xl"
            />
          </div>
        </div>
      )}
    </div>
  );
};
