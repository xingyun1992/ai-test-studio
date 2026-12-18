import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Search,
  SkipBack,
  SkipForward,
  Terminal,
  X,
  Zap,
} from 'lucide-react';
import type { ApiCallDetail, ApiHeaderPair, RunApiCallsResponse } from '@shared/types';
import { api } from '../api';

interface ApiReplayPanelProps {
  runId: string;
  initialCaseId?: string | null;
  focusCallId?: string | null;
  focusNonce?: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  fullscreen: boolean;
  onToggleFullscreen: () => void;
  totalHint?: number;
  failedHint?: number;
}

type QuickFilter = 'all' | 'write' | 'slow' | 'error';
type InspectorTab = 'split' | 'reqHeaders' | 'resHeaders' | 'timings';
type PlaybackSpeedMs = 600 | 1200 | 2500;

function formatClock(iso?: string): string {
  if (!iso) return '--:--:--';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '--:--:--';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ms = String(d.getMilliseconds()).padStart(3, '0');
  return `${hh}:${mm}:${ss}.${ms}`;
}

function formatOffset(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '+0.00s';
  if (ms < 1000) return `+${Math.round(ms)}ms`;
  return `+${(ms / 1000).toFixed(2)}s`;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function methodBadgeClass(method: string): string {
  switch (method.toUpperCase()) {
    case 'GET':
      return 'bg-emerald-500/20 text-emerald-300 ring-1 ring-emerald-500/30';
    case 'POST':
      return 'bg-blue-500/20 text-blue-300 ring-1 ring-blue-500/30';
    case 'PUT':
      return 'bg-amber-500/20 text-amber-300 ring-1 ring-amber-500/30';
    case 'PATCH':
      return 'bg-violet-500/20 text-violet-300 ring-1 ring-violet-500/30';
    case 'DELETE':
      return 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/30';
    default:
      return 'bg-slate-700 text-slate-300';
  }
}

function splitPathDisplay(p: string): { prefix: string; tail: string } {
  const parts = p.split('/').filter(Boolean);
  if (parts.length <= 2) {
    return { prefix: '', tail: p };
  }
  const tail = '/' + parts.slice(-2).join('/');
  const prefix = '/' + parts.slice(0, -2).join('/');
  return { prefix, tail };
}

function formatMaybeJson(raw: string | null, pretty: boolean): { text: string; isJson: boolean } {
  if (raw === null || raw === '') return { text: '', isJson: false };
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('{') && trimmed.endsWith('}')) ||
    (trimmed.startsWith('[') && trimmed.endsWith(']'))
  ) {
    try {
      const parsed = JSON.parse(trimmed);
      return {
        text: pretty ? JSON.stringify(parsed, null, 2) : JSON.stringify(parsed),
        isJson: true,
      };
    } catch {
      return { text: raw, isJson: false };
    }
  }
  return { text: raw, isJson: false };
}

function buildCurlCommand(call: ApiCallDetail): string {
  const escapeSingle = (s: string) => s.replace(/'/g, `'\\''`);
  const lines: string[] = [`curl -X ${call.method} '${escapeSingle(call.url)}'`];
  const keepHeaders = new Set([
    'content-type',
    'authorization',
    'accept',
    'accept-language',
    'devicetype',
    'source',
    'version',
    'menuid',
    'x-requested-with',
  ]);
  for (const h of call.requestHeaders) {
    if (keepHeaders.has(h.name.toLowerCase())) {
      lines.push(`  -H '${escapeSingle(`${h.name}: ${h.value}`)}'`);
    }
  }
  if (call.requestBody) {
    lines.push(`  --data-raw '${escapeSingle(call.requestBody)}'`);
  }
  return lines.join(' \\\n');
}

const JsonCodeBlock: React.FC<{
  raw: string | null;
  truncated?: boolean;
  emptyLabel: string;
  pretty: boolean;
}> = ({ raw, truncated, emptyLabel, pretty }) => {
  const formatted = useMemo(() => formatMaybeJson(raw, pretty), [raw, pretty]);

  const highlightedNodes = useMemo(() => {
    if (!formatted.text) return null;
    // Skip token regex highlighting for very large payloads to keep UI 60fps
    if (!formatted.isJson || formatted.text.length > 60_000) {
      return formatted.text;
    }
    const tokenRe =
      /("(?:\\u[a-fA-F0-9]{4}|\\[^u]|[^\\"])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d*)?(?:[eE][+-]?\d+)?)/g;
    const parts: React.ReactNode[] = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    let keyIdx = 0;
    while ((match = tokenRe.exec(formatted.text)) !== null) {
      if (match.index > lastIndex) {
        parts.push(formatted.text.slice(lastIndex, match.index));
      }
      const token = match[0];
      let cls = 'text-amber-300'; // number
      if (token.startsWith('"')) {
        if (token.endsWith(':')) {
          cls = 'text-sky-300'; // key
        } else {
          cls = 'text-emerald-300'; // string value
        }
      } else if (token === 'true' || token === 'false') {
        cls = 'text-violet-300';
      } else if (token === 'null') {
        cls = 'text-slate-500';
      }
      parts.push(
        <span key={keyIdx++} className={cls}>
          {token}
        </span>
      );
      lastIndex = tokenRe.lastIndex;
    }
    if (lastIndex < formatted.text.length) {
      parts.push(formatted.text.slice(lastIndex));
    }
    return parts;
  }, [formatted]);

  if (!formatted.text) {
    return (
      <div className="flex h-full min-h-[84px] items-center justify-center rounded-md border border-dashed border-slate-800 bg-slate-950/50 px-3 py-4 text-[11px] text-slate-500">
        {emptyLabel}
      </div>
    );
  }

  return (
    <div className="relative">
      <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-md border border-slate-800/90 bg-slate-950/90 p-2.5 font-mono text-[11px] leading-relaxed text-slate-200">
        {highlightedNodes}
      </pre>
      {truncated && (
        <div className="mt-1 text-[10.5px] text-amber-300">
          内容超过 200KB 已截断展示
        </div>
      )}
    </div>
  );
};

const HeadersTable: React.FC<{ pairs: ApiHeaderPair[]; emptyText: string }> = ({
  pairs,
  emptyText,
}) => {
  if (pairs.length === 0) {
    return <div className="py-6 text-center text-xs text-slate-500">{emptyText}</div>;
  }
  return (
    <div className="overflow-hidden rounded-md border border-slate-800 bg-slate-950/80">
      <table className="w-full table-fixed text-left font-mono text-[11px]">
        <thead className="bg-slate-900/90 text-slate-400">
          <tr>
            <th className="w-44 px-2.5 py-1.5">字段名</th>
            <th className="px-2.5 py-1.5">值</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-800/70">
          {pairs.map((h, idx) => (
            <tr key={`${h.name}-${idx}`} className="hover:bg-slate-900/50">
              <td className="break-all px-2.5 py-1.5 align-top font-semibold text-sky-300">
                {h.name}
              </td>
              <td className="break-all px-2.5 py-1.5 align-top text-slate-300">{h.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const ApiReplayPanel: React.FC<ApiReplayPanelProps> = ({
  runId,
  initialCaseId,
  focusCallId,
  focusNonce = 0,
  expanded,
  onToggleExpanded,
  fullscreen,
  onToggleFullscreen,
  totalHint = 0,
  failedHint = 0,
}) => {
  const [data, setData] = useState<RunApiCallsResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [methodFilter, setMethodFilter] = useState<string>('ALL');
  const [caseFilter, setCaseFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedCallId, setSelectedCallId] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [speedMs, setSpeedMs] = useState<PlaybackSpeedMs>(1200);
  const [prettyJson, setPrettyJson] = useState(true);
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('split');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const listContainerRef = useRef<HTMLDivElement | null>(null);
  const isOpen = expanded || fullscreen;

  // Reset loaded data when runId changes
  useEffect(() => {
    setData(null);
    setError(null);
    setSelectedCallId(null);
    setIsPlaying(false);
    setCaseFilter(initialCaseId || 'ALL');
  }, [runId]);

  // Sync external initialCaseId filter when user clicks a specific case's API button
  useEffect(() => {
    if (focusNonce > 0) {
      setCaseFilter(initialCaseId || 'ALL');
      if (focusCallId) {
        // Clear restrictive filters so the targeted call is guaranteed visible
        setQuickFilter('all');
        setMethodFilter('ALL');
        setSearchQuery('');
      }
    }
  }, [initialCaseId, focusCallId, focusNonce]);

  // Lazy-fetch full API calls once opened
  useEffect(() => {
    if (!isOpen || !runId) return;
    if (data && data.runId === runId) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    api
      .getRunApiCalls(runId)
      .then((res) => {
        if (cancelled) return;
        setData(res);
      })
      .catch((err) => {
        if (cancelled) return;
        setError((err as Error).message || '加载接口回放数据失败');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isOpen, runId, data]);

  // Focus specific call when requested externally
  useEffect(() => {
    if (!data || !focusCallId) return;
    const match = data.calls.find((c) => c.id === focusCallId);
    if (match) {
      setSelectedCallId(match.id);
      setIsPlaying(false);
    }
  }, [data, focusCallId, focusNonce]);

  const availableMethods = useMemo(() => {
    if (!data) return [] as string[];
    const set = new Set<string>();
    for (const c of data.calls) set.add(c.method);
    return Array.from(set).sort();
  }, [data]);

  const filteredCalls = useMemo(() => {
    if (!data) return [] as ApiCallDetail[];
    const q = searchQuery.trim().toLowerCase();
    return data.calls.filter((c) => {
      if (caseFilter !== 'ALL' && c.caseId !== caseFilter) return false;
      if (methodFilter !== 'ALL' && c.method !== methodFilter) return false;
      if (quickFilter === 'write' && c.method === 'GET') return false;
      if (quickFilter === 'slow' && c.timeMs <= 500) return false;
      if (quickFilter === 'error' && c.status < 400 && c.bizSuccess !== false) return false;
      if (q) {
        const hitPath = c.path.toLowerCase().includes(q) || c.url.toLowerCase().includes(q);
        const hitStatus = String(c.status).includes(q);
        const hitSeq = `#${c.seq}` === q || String(c.seq) === q;
        const hitReq = c.requestBody ? c.requestBody.toLowerCase().includes(q) : false;
        const hitRes = c.responseBody ? c.responseBody.toLowerCase().includes(q) : false;
        if (!hitPath && !hitStatus && !hitSeq && !hitReq && !hitRes) return false;
      }
      return true;
    });
  }, [data, caseFilter, methodFilter, quickFilter, searchQuery]);

  // Ensure a valid call is selected whenever filteredCalls changes
  useEffect(() => {
    if (filteredCalls.length === 0) {
      setSelectedCallId(null);
      setIsPlaying(false);
      return;
    }
    if (!selectedCallId || !filteredCalls.some((c) => c.id === selectedCallId)) {
      setSelectedCallId(filteredCalls[0].id);
    }
  }, [filteredCalls, selectedCallId]);

  const selectedIndex = useMemo(() => {
    if (!selectedCallId) return 0;
    const idx = filteredCalls.findIndex((c) => c.id === selectedCallId);
    return idx >= 0 ? idx : 0;
  }, [filteredCalls, selectedCallId]);

  const activeCall = filteredCalls[selectedIndex] || null;

  // Compute timeline span for waterfall bars
  const timelineSpanMs = useMemo(() => {
    if (filteredCalls.length === 0) return 1;
    let maxEnd = 1;
    for (const c of filteredCalls) {
      const end = c.offsetMs + Math.max(c.timeMs, 10);
      if (end > maxEnd) maxEnd = end;
    }
    return maxEnd;
  }, [filteredCalls]);

  // Sequential playback timer
  useEffect(() => {
    if (!isPlaying || filteredCalls.length <= 1) return;
    const timer = window.setInterval(() => {
      setSelectedCallId((prevId) => {
        const idx = filteredCalls.findIndex((c) => c.id === prevId);
        const nextIdx = idx + 1;
        if (nextIdx >= filteredCalls.length) {
          setIsPlaying(false);
          return prevId;
        }
        return filteredCalls[nextIdx].id;
      });
    }, speedMs);
    return () => window.clearInterval(timer);
  }, [isPlaying, speedMs, filteredCalls]);

  // Keep active row scrolled into view
  useEffect(() => {
    if (!activeCall || !listContainerRef.current) return;
    const row = listContainerRef.current.querySelector<HTMLElement>(
      `[data-api-call-id="${CSS.escape(activeCall.id)}"]`
    );
    if (row) {
      row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  }, [activeCall?.id]);

  // Keyboard shortcuts when fullscreen modal is open
  useEffect(() => {
    if (!fullscreen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Escape') {
        onToggleFullscreen();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        e.preventDefault();
        setIsPlaying(false);
        if (selectedIndex < filteredCalls.length - 1) {
          setSelectedCallId(filteredCalls[selectedIndex + 1].id);
        }
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        e.preventDefault();
        setIsPlaying(false);
        if (selectedIndex > 0) {
          setSelectedCallId(filteredCalls[selectedIndex - 1].id);
        }
      } else if (e.key === ' ') {
        e.preventDefault();
        if (filteredCalls.length > 1) {
          setIsPlaying((p) => {
            if (!p && selectedIndex >= filteredCalls.length - 1) {
              setSelectedCallId(filteredCalls[0].id);
            }
            return !p;
          });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreen, onToggleFullscreen, selectedIndex, filteredCalls]);

  const handleCopy = useCallback((key: string, text: string) => {
    navigator.clipboard.writeText(text).then(() => {
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? null : cur)), 1600);
    });
  }, []);

  const stepTo = useCallback(
    (idx: number) => {
      if (filteredCalls.length === 0) return;
      const clamped = Math.max(0, Math.min(filteredCalls.length - 1, idx));
      setIsPlaying(false);
      setSelectedCallId(filteredCalls[clamped].id);
    },
    [filteredCalls]
  );

  const togglePlay = useCallback(() => {
    if (filteredCalls.length <= 1) return;
    setIsPlaying((prev) => {
      if (!prev && selectedIndex >= filteredCalls.length - 1) {
        setSelectedCallId(filteredCalls[0].id);
      }
      return !prev;
    });
  }, [filteredCalls, selectedIndex]);

  const totalCount = data?.total ?? totalHint;
  const totalFailed = data?.failedCount ?? failedHint;
  const totalBizFailed = data?.bizFailedCount ?? 0;

  if (!isOpen) {
    return (
      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-blue-500/30 bg-blue-950/20 px-3.5 py-2.5 transition hover:border-blue-500/50">
        <button
          onClick={onToggleExpanded}
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-blue-600/25 text-blue-300 ring-1 ring-blue-500/40">
            <Play className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-100">
              <span>接口请求顺序回放与报文审计</span>
              <span className="rounded-full bg-slate-800 px-2 py-0.5 font-mono text-[10.5px] font-medium text-blue-300">
                共 {totalCount} 次调用
              </span>
              {totalFailed > 0 && (
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 font-mono text-[10.5px] text-rose-300">
                  {totalFailed} 个异常
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-400">
              按执行时间顺序逐步回放每个接口：查看请求路径、Query/Body 入参、响应报文、Header 与耗时分布
            </div>
          </div>
        </button>

        <div className="flex shrink-0 items-center gap-2">
          <button
            onClick={onToggleExpanded}
            className="inline-flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-blue-500"
          >
            <ChevronDown className="h-3.5 w-3.5" />
            展开回放
          </button>
          <button
            onClick={onToggleFullscreen}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
            title="全屏展开接口回放工作台"
          >
            <Maximize2 className="h-3 w-3" />
            全屏
          </button>
        </div>
      </div>
    );
  }

  const panelBody = (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-slate-700/90 bg-slate-950 shadow-xl ${
        fullscreen ? 'h-full w-full' : 'mt-3 h-[580px]'
      }`}
    >
      {/* Top Replay Control Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/95 px-3.5 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <Activity className="h-4 w-4 text-blue-400" />
          <span className="text-xs font-bold text-slate-100">接口请求顺序回放与报文审计</span>
          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-300">
            {filteredCalls.length} / {totalCount} 次
          </span>
          {totalFailed > 0 && (
            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 font-mono text-[10.5px] text-rose-300">
              HTTP异常 {totalFailed}
            </span>
          )}
          {totalBizFailed > 0 && (
            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10.5px] text-amber-300">
              业务失败 {totalBizFailed}
            </span>
          )}
        </div>

        {/* Sequential Playback Transport Bar */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="inline-flex items-center rounded-lg border border-slate-700/90 bg-slate-950 p-0.5">
            <button
              onClick={() => stepTo(0)}
              disabled={filteredCalls.length === 0 || selectedIndex === 0}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              title="跳到第 1 条请求"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => stepTo(selectedIndex - 1)}
              disabled={filteredCalls.length === 0 || selectedIndex === 0}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              title="上一条请求"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={togglePlay}
              disabled={filteredCalls.length <= 1}
              className={`mx-0.5 inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition disabled:opacity-40 ${
                isPlaying
                  ? 'bg-amber-500/25 text-amber-200 ring-1 ring-amber-500/50 hover:bg-amber-500/35'
                  : 'bg-blue-600 text-white hover:bg-blue-500'
              }`}
              title={isPlaying ? '暂停自动顺序回放' : '按时间顺序逐步回放接口请求'}
            >
              {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {isPlaying ? '暂停' : '顺序回放'}
            </button>
            <button
              onClick={() => stepTo(selectedIndex + 1)}
              disabled={filteredCalls.length === 0 || selectedIndex >= filteredCalls.length - 1}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              title="下一条请求"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={() => stepTo(filteredCalls.length - 1)}
              disabled={filteredCalls.length === 0 || selectedIndex >= filteredCalls.length - 1}
              className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
              title="跳到最后一条请求"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          <select
            value={speedMs}
            onChange={(e) => setSpeedMs(Number(e.target.value) as PlaybackSpeedMs)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-blue-500"
            title="回放节奏"
          >
            <option value={600}>快 0.6s/条</option>
            <option value={1200}>中 1.2s/条</option>
            <option value={2500}>慢 2.5s/条</option>
          </select>

          <span className="min-w-[68px] text-center font-mono text-[11px] text-slate-400">
            {filteredCalls.length > 0 ? `#${selectedIndex + 1} / ${filteredCalls.length}` : '0 / 0'}
          </span>

          <button
            onClick={onToggleFullscreen}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
            title={fullscreen ? '退出全屏' : '全屏展开'}
          >
            {fullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
            {fullscreen ? '退出全屏' : '全屏'}
          </button>

          <button
            onClick={fullscreen ? onToggleFullscreen : onToggleExpanded}
            className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-700"
            title={fullscreen ? '关闭全屏' : '收起回放面板'}
          >
            {fullscreen ? <X className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
            {fullscreen ? '关闭' : '收起'}
          </button>
        </div>
      </div>

      {/* Filter & Search Bar */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-800/80 bg-slate-900/60 px-3.5 py-2 text-[11px]">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜索接口路径、单号、请求参数或响应内容..."
            className="w-full rounded-md border border-slate-700/90 bg-slate-950 py-1 pl-8 pr-7 text-[11px] text-slate-200 placeholder-slate-500 outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              onClick={() => setSearchQuery('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              ['all', '全部'],
              ['write', '非 GET / 写操作'],
              ['slow', '慢接口 (>500ms)'],
              ['error', '异常接口'],
            ] as Array<[QuickFilter, string]>
          ).map(([key, label]) => (
            <button
              key={key}
              onClick={() => setQuickFilter(key)}
              className={`rounded-md px-2 py-1 font-medium transition ${
                quickFilter === key
                  ? 'bg-blue-600/25 text-blue-200 ring-1 ring-blue-500/50'
                  : 'bg-slate-800/90 text-slate-400 hover:text-slate-200'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <select
          value={methodFilter}
          onChange={(e) => setMethodFilter(e.target.value)}
          className="rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-blue-500"
        >
          <option value="ALL">全部方法</option>
          {availableMethods.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>

        {data && data.cases.length > 1 && (
          <select
            value={caseFilter}
            onChange={(e) => setCaseFilter(e.target.value)}
            className="max-w-[220px] rounded-md border border-slate-700 bg-slate-950 px-2 py-1 text-[11px] text-slate-300 outline-none focus:border-blue-500"
          >
            <option value="ALL">全部业务用例 ({data.cases.length})</option>
            {data.cases.map((cs) => (
              <option key={cs.caseId} value={cs.caseId}>
                {cs.caseTitle} ({cs.apiCount})
              </option>
            ))}
          </select>
        )}
      </div>

      {/* Interactive Chronological Sequence Scrubber Strip */}
      {filteredCalls.length > 0 && (
        <div className="flex items-center gap-2 border-b border-slate-800/80 bg-slate-950 px-3.5 py-1.5">
          <span className="shrink-0 text-[10px] font-medium text-slate-500">执行顺序轴</span>
          <div className="flex h-3.5 flex-1 items-center gap-[2px] overflow-hidden rounded bg-slate-900 p-0.5">
            {filteredCalls.map((call, idx) => {
              const isSelected = activeCall?.id === call.id;
              const isErr = call.status >= 400 || call.bizSuccess === false;
              const isSlow = call.timeMs > 500;
              const isVisited = idx <= selectedIndex;
              let barColor = isVisited ? 'bg-blue-500/70' : 'bg-slate-700/70';
              if (isErr) barColor = 'bg-rose-500';
              else if (isSlow) barColor = isVisited ? 'bg-amber-400' : 'bg-amber-500/55';
              if (isSelected) barColor = 'bg-cyan-300 ring-1 ring-white';
              return (
                <button
                  key={call.id}
                  onClick={() => stepTo(idx)}
                  title={`#${call.seq} ${call.method} ${call.path} · ${call.status} · ${call.timeMs}ms (${formatOffset(call.offsetMs)})`}
                  className={`h-full min-w-[3px] flex-1 rounded-[1px] transition-all hover:brightness-125 ${barColor}`}
                />
              );
            })}
          </div>
          {activeCall && (
            <span className="shrink-0 font-mono text-[10px] text-cyan-300">
              {formatOffset(activeCall.offsetMs)}
            </span>
          )}
        </div>
      )}

      {/* Main Content Area */}
      {loading ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
          <span>正在从 Trace 归档解析接口请求与响应报文...</span>
        </div>
      ) : error ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-xs text-rose-300">
          <AlertTriangle className="h-6 w-6 text-rose-400" />
          <span>{error}</span>
        </div>
      ) : filteredCalls.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-6 text-xs text-slate-500">
          <Globe className="h-6 w-6 text-slate-700" />
          <span>
            {data && data.total > 0
              ? '当前筛选条件下没有匹配的接口请求'
              : '本次测试未采集到后端 API Trace 记录（请确认开启了 Trace 录制）'}
          </span>
        </div>
      ) : (
        <div className="grid min-h-0 flex-1 grid-cols-1 divide-y divide-slate-800 lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          {/* Left Pane: Chronological Request Sequence List */}
          <div
            ref={listContainerRef}
            className="min-h-0 overflow-y-auto bg-slate-950/80 lg:col-span-5"
          >
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-800/90 bg-slate-900/95 px-3 py-1.5 text-[10.5px] font-semibold text-slate-400">
              <span>请求执行顺序（点击单条查看详情）</span>
              <span>状态 / 耗时</span>
            </div>
            <div className="divide-y divide-slate-800/60">
              {filteredCalls.map((call, idx) => {
                const isSelected = activeCall?.id === call.id;
                const { prefix, tail } = splitPathDisplay(call.path);
                const isHttpErr = call.status >= 400;
                const isBizErr = call.bizSuccess === false;
                const leftPct = Math.min(96, (call.offsetMs / timelineSpanMs) * 100);
                const widthPct = Math.max(
                  1.5,
                  Math.min(100 - leftPct, (Math.max(call.timeMs, 15) / timelineSpanMs) * 100)
                );

                return (
                  <button
                    key={call.id}
                    data-api-call-id={call.id}
                    onClick={() => stepTo(idx)}
                    className={`group flex w-full flex-col gap-1 px-3 py-2 text-left transition ${
                      isSelected
                        ? 'bg-blue-600/20 ring-1 ring-inset ring-blue-500/60'
                        : isHttpErr
                        ? 'bg-rose-950/20 hover:bg-rose-950/35'
                        : 'hover:bg-slate-900/80'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={`inline-flex min-w-[28px] shrink-0 items-center justify-center rounded px-1 py-0.5 font-mono text-[10px] font-bold ${
                            isSelected
                              ? 'bg-blue-500 text-white'
                              : 'bg-slate-800 text-slate-400 group-hover:text-slate-200'
                          }`}
                        >
                          #{String(call.seq).padStart(2, '0')}
                        </span>
                        <span
                          className={`shrink-0 rounded px-1.5 py-0.5 font-mono text-[9.5px] font-bold ${methodBadgeClass(
                            call.method
                          )}`}
                        >
                          {call.method}
                        </span>
                        <span
                          className="truncate font-mono text-[11px] font-semibold text-slate-100"
                          title={call.url}
                        >
                          {tail}
                        </span>
                        {call.source === 'api' && (
                          <span
                            className="shrink-0 rounded bg-violet-500/20 px-1 py-0.2 text-[9px] font-medium text-violet-300"
                            title="Playwright APIRequestContext 直接调用"
                          >
                            直调
                          </span>
                        )}
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5 font-mono text-[10.5px]">
                        {isBizErr && (
                          <span
                            className="rounded bg-amber-500/20 px-1 text-[9.5px] text-amber-300"
                            title={call.bizMessage || '业务失败'}
                          >
                            业务异常
                          </span>
                        )}
                        <span
                          className={`rounded px-1.5 py-0.2 font-semibold ${
                            isHttpErr
                              ? 'bg-rose-500/25 text-rose-300'
                              : 'bg-emerald-500/15 text-emerald-300'
                          }`}
                        >
                          {call.status || '-'}
                        </span>
                        <span
                          className={`min-w-[44px] text-right ${
                            call.timeMs > 500
                              ? 'font-semibold text-amber-300'
                              : 'text-slate-400'
                          }`}
                        >
                          {call.timeMs}ms
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pl-[34px] text-[10px] text-slate-500">
                      <span className="truncate font-mono" title={call.path}>
                        {prefix || call.path}
                        {call.queryParams.length > 0 && (
                          <span className="ml-1 text-sky-400/80">
                            ?{call.queryParams.length}参数
                          </span>
                        )}
                      </span>
                      <span className="shrink-0 font-mono text-slate-500">
                        {formatOffset(call.offsetMs)}
                      </span>
                    </div>

                    {/* Mini Timeline Waterfall */}
                    <div className="pl-[34px]">
                      <div className="relative h-1 w-full overflow-hidden rounded-full bg-slate-800/80">
                        <div
                          style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                          className={`absolute top-0 bottom-0 rounded-full ${
                            isHttpErr
                              ? 'bg-rose-500'
                              : call.timeMs > 500
                              ? 'bg-amber-400'
                              : isSelected
                              ? 'bg-cyan-400'
                              : 'bg-blue-500/75'
                          }`}
                        />
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Right Pane: Request & Response Inspector */}
          <div className="flex min-h-0 flex-col overflow-hidden bg-slate-950 lg:col-span-7">
            {activeCall && (
              <>
                {/* Selected Request Summary Header */}
                <div className="border-b border-slate-800 bg-slate-900/80 px-4 py-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span className="rounded bg-blue-600/30 px-1.5 py-0.5 font-mono text-[11px] font-bold text-blue-200">
                        #{String(activeCall.seq).padStart(2, '0')}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-bold ${methodBadgeClass(
                          activeCall.method
                        )}`}
                      >
                        {activeCall.method}
                      </span>
                      <span
                        className={`rounded px-1.5 py-0.5 font-mono text-[10.5px] font-semibold ${
                          activeCall.status >= 400
                            ? 'bg-rose-500/20 text-rose-300'
                            : 'bg-emerald-500/15 text-emerald-300'
                        }`}
                      >
                        {activeCall.status} {activeCall.statusText}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-mono text-[10.5px] ${
                          activeCall.timeMs > 500
                            ? 'bg-amber-500/20 font-semibold text-amber-300'
                            : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        <Zap className="h-3 w-3" />
                        {activeCall.timeMs}ms
                      </span>
                      <span className="rounded bg-slate-800/90 px-1.5 py-0.5 text-[10px] text-slate-400">
                        {activeCall.source === 'api' ? '接口直调 (API)' : '页面请求 (Browser)'}
                      </span>
                      {activeCall.bizSuccess === false && (
                        <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10.5px] font-medium text-amber-200">
                          ⚠ {activeCall.bizMessage || '业务返回失败'}
                        </span>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        onClick={() => handleCopy('curl', buildCurlCommand(activeCall))}
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] text-slate-200 hover:bg-slate-700"
                        title="复制为可直接执行的 cURL 命令"
                      >
                        {copiedKey === 'curl' ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Terminal className="h-3 w-3" />
                        )}
                        {copiedKey === 'curl' ? '已复制 cURL' : '复制 cURL'}
                      </button>
                      <button
                        onClick={() =>
                          handleCopy(
                            'pair',
                            JSON.stringify(
                              {
                                seq: activeCall.seq,
                                method: activeCall.method,
                                url: activeCall.url,
                                status: activeCall.status,
                                timeMs: activeCall.timeMs,
                                startedAt: activeCall.startedAt,
                                offsetMs: activeCall.offsetMs,
                                queryParams: activeCall.queryParams,
                                requestBody: formatMaybeJson(activeCall.requestBody, false).isJson
                                  ? JSON.parse(activeCall.requestBody!)
                                  : activeCall.requestBody,
                                responseBody: formatMaybeJson(activeCall.responseBody, false).isJson
                                  ? JSON.parse(activeCall.responseBody!)
                                  : activeCall.responseBody,
                              },
                              null,
                              2
                            )
                          )
                        }
                        className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-1 text-[10.5px] text-slate-200 hover:bg-slate-700"
                        title="复制该次请求的完整入参与响应 JSON"
                      >
                        {copiedKey === 'pair' ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                        {copiedKey === 'pair' ? '已复制' : '复制报文'}
                      </button>
                    </div>
                  </div>

                  {/* Full URL Row */}
                  <div className="mt-1.5 flex items-center gap-1.5 rounded bg-slate-950/85 px-2.5 py-1 font-mono text-[11px] text-slate-200">
                    <span className="min-w-0 flex-1 break-all select-all">{activeCall.url}</span>
                    <button
                      onClick={() => handleCopy('url', activeCall.url)}
                      className="shrink-0 rounded p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
                      title="复制完整 URL"
                    >
                      {copiedKey === 'url' ? (
                        <Check className="h-3 w-3 text-emerald-400" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                    </button>
                  </div>

                  {/* Timing & Case Meta Row */}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] text-slate-400">
                    <span className="inline-flex items-center gap-1 font-mono">
                      <Clock className="h-3 w-3 text-slate-500" />
                      {formatClock(activeCall.startedAt)} ({formatOffset(activeCall.offsetMs)})
                    </span>
                    <span>请求大小：{formatBytes(activeCall.requestSize)}</span>
                    <span>响应大小：{formatBytes(activeCall.responseSize)}</span>
                    {data && data.cases.length > 1 && (
                      <span className="truncate text-blue-300/90" title={activeCall.caseTitle}>
                        用例：{activeCall.caseTitle}
                      </span>
                    )}
                  </div>
                </div>

                {/* Inspector Sub-Tabs */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/40 px-4 py-1.5 text-[11px]">
                  <div className="flex items-center gap-1">
                    {(
                      [
                        ['split', '请求 & 响应报文'],
                        ['reqHeaders', `请求头 (${activeCall.requestHeaders.length})`],
                        ['resHeaders', `响应头 (${activeCall.responseHeaders.length})`],
                        ['timings', '耗时分布'],
                      ] as Array<[InspectorTab, string]>
                    ).map(([tabKey, label]) => (
                      <button
                        key={tabKey}
                        onClick={() => setInspectorTab(tabKey)}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          inspectorTab === tabKey
                            ? 'bg-blue-600/25 text-blue-200 ring-1 ring-blue-500/40'
                            : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {inspectorTab === 'split' && (
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[10.5px] text-slate-400">
                      <input
                        type="checkbox"
                        checked={prettyJson}
                        onChange={(e) => setPrettyJson(e.target.checked)}
                        className="rounded border-slate-600 bg-slate-900 accent-blue-500"
                      />
                      格式化 JSON
                    </label>
                  )}
                </div>

                {/* Inspector Tab Content */}
                <div className="min-h-0 flex-1 overflow-y-auto p-3.5">
                  {inspectorTab === 'split' && (
                    <div className="space-y-3.5">
                      {/* Query Params if present */}
                      {activeCall.queryParams.length > 0 && (
                        <div>
                          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-300">
                            <span>URL Query 参数 ({activeCall.queryParams.length})</span>
                          </div>
                          <HeadersTable pairs={activeCall.queryParams} emptyText="无 Query 参数" />
                        </div>
                      )}

                      {/* Request & Response Payloads */}
                      <div
                        className={`grid grid-cols-1 gap-3 ${
                          fullscreen ? 'xl:grid-cols-2' : '2xl:grid-cols-2'
                        }`}
                      >
                        {/* Request Body */}
                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-blue-300">
                              <span>请求内容 (Request Payload)</span>
                              {activeCall.requestMimeType && (
                                <span className="font-mono text-[10px] font-normal text-slate-500">
                                  {activeCall.requestMimeType}
                                </span>
                              )}
                            </div>
                            {activeCall.requestBody && (
                              <button
                                onClick={() =>
                                  handleCopy(
                                    'reqBody',
                                    formatMaybeJson(activeCall.requestBody, prettyJson).text
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                              >
                                {copiedKey === 'reqBody' ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {copiedKey === 'reqBody' ? '已复制' : '复制'}
                              </button>
                            )}
                          </div>
                          <JsonCodeBlock
                            raw={activeCall.requestBody}
                            truncated={activeCall.requestBodyTruncated}
                            emptyLabel={
                              activeCall.method === 'GET'
                                ? 'GET 请求无 Body（参数见上方 URL Query）'
                                : '本次请求无 Body 内容'
                            }
                            pretty={prettyJson}
                          />
                        </div>

                        {/* Response Body */}
                        <div>
                          <div className="mb-1.5 flex items-center justify-between">
                            <div className="flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">
                              <span>响应内容 (Response Body)</span>
                              {activeCall.responseMimeType && (
                                <span className="font-mono text-[10px] font-normal text-slate-500">
                                  {activeCall.responseMimeType}
                                </span>
                              )}
                            </div>
                            {activeCall.responseBody && (
                              <button
                                onClick={() =>
                                  handleCopy(
                                    'resBody',
                                    formatMaybeJson(activeCall.responseBody, prettyJson).text
                                  )
                                }
                                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                              >
                                {copiedKey === 'resBody' ? (
                                  <Check className="h-3 w-3 text-emerald-400" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                {copiedKey === 'resBody' ? '已复制' : '复制'}
                              </button>
                            )}
                          </div>
                          <JsonCodeBlock
                            raw={activeCall.responseBody}
                            truncated={activeCall.responseBodyTruncated}
                            emptyLabel="本次响应无文本内容"
                            pretty={prettyJson}
                          />
                        </div>
                      </div>
                    </div>
                  )}

                  {inspectorTab === 'reqHeaders' && (
                    <HeadersTable
                      pairs={activeCall.requestHeaders}
                      emptyText="未记录 Request Headers"
                    />
                  )}

                  {inspectorTab === 'resHeaders' && (
                    <HeadersTable
                      pairs={activeCall.responseHeaders}
                      emptyText="未记录 Response Headers"
                    />
                  )}

                  {inspectorTab === 'timings' && (
                    <div className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-900/50 p-3.5 text-xs">
                      <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                        <span className="font-semibold text-slate-200">请求各阶段耗时分解</span>
                        <span className="font-mono font-bold text-blue-300">
                          总耗时 {activeCall.timeMs}ms
                        </span>
                      </div>
                      {activeCall.timings ? (
                        (
                          [
                            ['DNS 解析', activeCall.timings.dns, 'bg-cyan-400'],
                            ['TCP 连接', activeCall.timings.connect, 'bg-indigo-400'],
                            ['TLS 握手', activeCall.timings.ssl, 'bg-violet-400'],
                            ['发送请求 (Send)', activeCall.timings.send, 'bg-blue-400'],
                            ['等待首字节 (TTFB / Wait)', activeCall.timings.wait, 'bg-amber-400'],
                            ['下载响应 (Receive)', activeCall.timings.receive, 'bg-emerald-400'],
                          ] as Array<[string, number | undefined, string]>
                        )
                          .filter(([, val]) => typeof val === 'number')
                          .map(([label, val, color]) => {
                            const denom = Math.max(activeCall.timeMs, 1);
                            const pct = Math.max(1, Math.min(100, ((val || 0) / denom) * 100));
                            return (
                              <div key={label} className="space-y-1">
                                <div className="flex items-center justify-between text-[11px]">
                                  <span className="text-slate-300">{label}</span>
                                  <span className="font-mono text-slate-200">{val}ms</span>
                                </div>
                                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                                  <div
                                    style={{ width: `${pct}%` }}
                                    className={`h-full rounded-full ${color}`}
                                  />
                                </div>
                              </div>
                            );
                          })
                      ) : (
                        <div className="py-4 text-center text-slate-500">
                          Trace 未包含细粒度阶段耗时
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );

  if (fullscreen) {
    return (
      <div
        onClick={onToggleFullscreen}
        className="fixed inset-0 z-50 flex flex-col bg-black/85 p-4 backdrop-blur-xs"
      >
        <div
          onClick={(e) => e.stopPropagation()}
          className="flex h-full w-full flex-col"
        >
          {panelBody}
        </div>
      </div>
    );
  }

  return panelBody;
};
