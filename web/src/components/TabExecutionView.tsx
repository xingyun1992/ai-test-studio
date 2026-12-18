import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  XCircle,
  Loader2,
  ChevronRight,
  ChevronDown,
  ExternalLink,
  Terminal,
  ListChecks,
  Image as ImageIcon,
  AlertTriangle,
  Maximize2,
  X,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  ChevronLeft,
  Sparkles,
  Globe,
  RotateCcw,
} from 'lucide-react';
import type {
  RunCaseResult,
  StepRecord,
  TraceFrameItem,
  TraceSnapshotItem,
} from '@shared/types';
import { getBenignStepReason, isBenignStepError } from '@shared/step-noise';
import { api, formatDuration } from '../api';

interface Props {
  runId: string | null;
  activeCase: RunCaseResult | null;
  rawLogs: string[];
  isRunning?: boolean;
  onOpenTrace: (tracePath: string) => void;
  onRerunCase?: (target: RunCaseResult) => void;
}

type StepPhase = 'before' | 'action' | 'after';
type RenderMode = 'dom' | 'video';

function formatSeconds(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(2)}s`;
}

function findClosestByWallTime(
  items: ReadonlyArray<{ wallTime: number }>,
  targetWallTime: number
): number {
  if (items.length === 0) return 0;
  let lo = 0;
  let hi = items.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (items[mid].wallTime < targetWallTime) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0) {
    const prevDiff = Math.abs(items[lo - 1].wallTime - targetWallTime);
    const currDiff = Math.abs(items[lo].wallTime - targetWallTime);
    if (prevDiff < currDiff) return lo - 1;
  }
  return lo;
}

function buildSnapshotUrl(traceAbsUrl: string, snap: TraceSnapshotItem): string {
  const qs = new URLSearchParams();
  qs.set('trace', traceAbsUrl);
  qs.set('name', snap.snapshotName);
  if (snap.point) {
    qs.set('pointX', String(Math.round(snap.point.x)));
    qs.set('pointY', String(Math.round(snap.point.y)));
  }
  return `${window.location.origin}/pw-trace/snapshot/${snap.pageId}?${qs.toString()}`;
}

function StepRow({
  step,
  childrenMap,
  benignStepIds,
  selectedStepId,
  onSelectStep,
  depth = 0,
}: {
  step: StepRecord;
  childrenMap: Map<string, StepRecord[]>;
  benignStepIds: Set<string>;
  selectedStepId: string | null;
  onSelectStep: (step: StepRecord) => void;
  depth?: number;
}) {
  const children = childrenMap.get(step.id) || [];
  const isBenign = benignStepIds.has(step.id);
  const isRealFailed = step.status === 'failed' && !isBenign;
  const [expanded, setExpanded] = useState(isRealFailed);
  const [showRaw, setShowRaw] = useState(false);
  const isSelected = selectedStepId === step.id;

  const icon =
    step.status === 'running' ? (
      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
    ) : isRealFailed ? (
      <XCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
    ) : isBenign ? (
      <span
        className="mt-0.5 inline-block h-3 w-3 shrink-0 rounded-full border border-slate-600 bg-slate-800/80"
        title="已被脚本捕获或测试结束时中止的非致命探测步骤"
      />
    ) : (
      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
    );

  const cleanTitle = useMemo(() => {
    if (!step.displayTitle.startsWith('业务断言：')) return step.displayTitle;
    return step.displayTitle
      .replace(/\s+(?:locator|getByRole|getByText|getByLabel|getByTestId|page)\([\s\S]*$/, '')
      .trim();
  }, [step.displayTitle]);

  return (
    <div style={{ marginLeft: depth > 0 ? 10 : 0 }} data-step-id={step.id}>
      <div
        onClick={() => onSelectStep(step)}
        className={`mb-1 cursor-pointer rounded-md border px-2.5 py-1.5 text-xs transition ${
          isSelected
            ? 'border-blue-500 bg-blue-500/20 ring-1 ring-blue-500/40'
            : isRealFailed
            ? 'border-rose-500/45 bg-rose-500/10 hover:bg-rose-500/15'
            : isBenign
            ? 'border-slate-800/60 bg-slate-900/35 hover:bg-slate-800/50'
            : step.isBusinessStep
            ? 'border-blue-500/25 bg-blue-500/5 hover:bg-slate-800/80'
            : 'border-slate-800/90 bg-slate-900/60 hover:bg-slate-800/70'
        }`}
      >
        <div className="flex items-start justify-between gap-1.5">
          <div className="flex min-w-0 items-start gap-1.5">
            {children.length > 0 ? (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setExpanded((v) => !v);
                }}
                className="mt-0.5 text-slate-400 hover:text-slate-200"
              >
                {expanded ? (
                  <ChevronDown className="h-3 w-3" />
                ) : (
                  <ChevronRight className="h-3 w-3" />
                )}
              </button>
            ) : (
              <span className="mt-0.5">{icon}</span>
            )}
            <div className="min-w-0">
              <div className="flex items-start gap-1">
                {children.length > 0 && <span className="mt-0.5 shrink-0">{icon}</span>}
                <span
                  className={`break-words leading-snug ${
                    isRealFailed
                      ? 'font-semibold text-rose-200'
                      : isBenign
                      ? 'text-slate-400'
                      : step.isBusinessStep
                      ? 'font-semibold text-slate-100'
                      : 'text-slate-200'
                  }`}
                >
                  {cleanTitle}
                  {isBenign && (
                    <span className="ml-1.5 inline-block rounded bg-slate-800/90 px-1 py-0.5 align-middle text-[9.5px] font-normal text-slate-400">
                      {getBenignStepReason(step)}
                    </span>
                  )}
                </span>
              </div>
              {step.rawTitle && step.rawTitle !== cleanTitle && (
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowRaw((v) => !v);
                  }}
                  className="mt-0.5 text-[10px] text-slate-500 hover:text-slate-300"
                >
                  {showRaw ? '收起底层动作' : '底层动作'}
                </button>
              )}
              {showRaw && (
                <div
                  onClick={(e) => e.stopPropagation()}
                  className="mt-1 rounded bg-slate-950/90 px-2 py-1 font-mono text-[10px] text-slate-400 break-all"
                >
                  {step.rawTitle}
                  {step.location ? ` (${step.location.file}:${step.location.line})` : ''}
                  {isBenign && step.error ? `\n${step.error.slice(0, 300)}` : ''}
                </div>
              )}
              {step.error && !isBenign && (
                <div className="mt-1 rounded bg-rose-950/70 p-1.5 font-mono text-[10px] text-rose-200 whitespace-pre-wrap break-words">
                  {step.error.slice(0, 400)}
                </div>
              )}
            </div>
          </div>
          <span className="shrink-0 font-mono text-[10px] text-slate-500">
            {formatDuration(step.durationMs)}
          </span>
        </div>
      </div>

      {expanded && children.length > 0 && (
        <div className="border-l border-slate-800 pl-1">
          {children.map((ch) => (
            <StepRow
              key={ch.id}
              step={ch}
              childrenMap={childrenMap}
              benignStepIds={benignStepIds}
              selectedStepId={selectedStepId}
              onSelectStep={onSelectStep}
              depth={depth + 1}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export const TabExecutionView: React.FC<Props> = ({
  runId,
  activeCase,
  rawLogs,
  isRunning = false,
  onOpenTrace,
  onRerunCase,
}) => {
  const [subView, setSubView] = useState<'steps' | 'logs'>('steps');
  const [hideHooks, setHideHooks] = useState(true);
  const [stepColWidth, setStepColWidth] = useState(330);
  const draggingSplitRef = useRef(false);

  // Trace screencast frames (for filmstrip + fast scrub) AND razor-sharp DOM snapshots
  const [frames, setFrames] = useState<TraceFrameItem[]>([]);
  const [snapshots, setSnapshots] = useState<TraceSnapshotItem[]>([]);
  const [traceZipUrl, setTraceZipUrl] = useState<string>('');
  const [hasDomViewer, setHasDomViewer] = useState(false);
  const [renderMode, setRenderMode] = useState<RenderMode>('dom');
  const [framesLoading, setFramesLoading] = useState(false);

  // Current timeline position (index into active list: snapshots in dom mode, frames in video mode)
  const [currentIdx, setCurrentIdx] = useState(0);
  const [hoverRatio, setHoverRatio] = useState<number | null>(null);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const [stepPhase, setStepPhase] = useState<StepPhase>('action');

  // Playback state
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<0.5 | 1 | 2>(1);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  // DOM host iframe & responsive scale calculation
  const hostIframeRef = useRef<HTMLIFrameElement | null>(null);
  const [hostReady, setHostReady] = useState(false);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const stepListRef = useRef<HTMLDivElement | null>(null);
  const skipAutoScrollRef = useRef(false);
  const lastRenderedKeyRef = useRef<string>('');
  const [stageSize, setStageSize] = useState({ width: 1000, height: 640 });

  const timelineRef = useRef<HTMLDivElement | null>(null);

  // Measure right stage container for pixel-perfect DOM viewport scaling
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setStageSize({ width: rect.width, height: rect.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Listen to studio-host.html ready message
  useEffect(() => {
    const onMsg = (ev: MessageEvent) => {
      if (ev.data?.type === 'studio-host-ready') {
        setHostReady(true);
      }
    };
    window.addEventListener('message', onMsg);
    return () => window.removeEventListener('message', onMsg);
  }, []);

  // Fetch frames + snapshots when case changes
  useEffect(() => {
    setPlaying(false);
    setHoverRatio(null);
    setSelectedStepId(null);
    setCurrentIdx(0);
    lastRenderedKeyRef.current = '';

    if (!runId || !activeCase?.tracePath) {
      setFrames([]);
      setSnapshots([]);
      setTraceZipUrl('');
      setHasDomViewer(false);
      return;
    }

    let cancelled = false;
    setFramesLoading(true);
    api
      .getTraceFrames(runId, activeCase.id)
      .then((res) => {
        if (cancelled) return;
        const nextFrames = res.frames || [];
        const nextSnaps = res.snapshots || [];
        const canDom = Boolean(res.hasDomViewer && res.traceZipUrl && nextSnaps.length > 0);
        setFrames(nextFrames);
        setSnapshots(nextSnaps);
        setTraceZipUrl(res.traceZipUrl || '');
        setHasDomViewer(canDom);
        setRenderMode(canDom ? 'dom' : 'video');
        const listLen = canDom ? nextSnaps.length : nextFrames.length;
        if (listLen > 0) {
          setCurrentIdx(listLen - 1);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setFrames([]);
          setSnapshots([]);
          setHasDomViewer(false);
        }
      })
      .finally(() => {
        if (!cancelled) setFramesLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [runId, activeCase?.id, activeCase?.tracePath]);

  const effectiveDomMode = renderMode === 'dom' && hasDomViewer && snapshots.length > 0;
  const activeTimelineItems = effectiveDomMode ? snapshots : frames;
  const totalCount = activeTimelineItems.length;

  const clampedIdx = totalCount > 0 ? Math.max(0, Math.min(totalCount - 1, currentIdx)) : 0;
  const currentSnapshot = effectiveDomMode ? snapshots[clampedIdx] || null : null;
  const currentVideoFrame = !effectiveDomMode ? frames[clampedIdx] || null : null;

  // Compute absolute trace zip URL & current DOM snapshot URL
  const absTraceZipUrl = traceZipUrl ? `${window.location.origin}${traceZipUrl}` : '';
  const currentSnapshotUrl = useMemo(() => {
    if (!effectiveDomMode || !absTraceZipUrl || !currentSnapshot) return '';
    return buildSnapshotUrl(absTraceZipUrl, currentSnapshot);
  }, [effectiveDomMode, absTraceZipUrl, currentSnapshot]);

  // Initial host src (only set once when host mounts or trace changes? Actually keep persistent host and drive via postMessage!)
  const initialHostSrc = useMemo(() => {
    if (!hasDomViewer) return '';
    return '/pw-trace/studio-host.html';
  }, [hasDomViewer]);

  // Push snapshot updates instantaneously via double-buffered postMessage (skip unchanged DOM!)
  useEffect(() => {
    if (!effectiveDomMode || !hostReady || !currentSnapshotUrl || !absTraceZipUrl || !currentSnapshot) {
      return;
    }
    const key = `${absTraceZipUrl}::${currentSnapshot.renderKey || currentSnapshot.snapshotName}`;
    if (key === lastRenderedKeyRef.current) return;
    lastRenderedKeyRef.current = key;
    hostIframeRef.current?.contentWindow?.postMessage(
      {
        type: 'show-snapshot',
        traceUrl: absTraceZipUrl,
        snapshotUrl: currentSnapshotUrl,
        renderKey: key,
      },
      window.location.origin
    );
  }, [effectiveDomMode, hostReady, currentSnapshotUrl, absTraceZipUrl, currentSnapshot]);

  // Auto-scroll left Chinese step list so the active step smoothly stays in view during playback/scrubbing
  useEffect(() => {
    if (!selectedStepId || subView !== 'steps') return;
    if (skipAutoScrollRef.current) {
      skipAutoScrollRef.current = false;
      return;
    }
    const container = stepListRef.current;
    if (!container) return;
    const escaped =
      typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
        ? CSS.escape(selectedStepId)
        : selectedStepId.replace(/"/g, '\\"');
    const rowEl = container.querySelector<HTMLElement>(`[data-step-id="${escaped}"]`);
    if (!rowEl) return;

    const cRect = container.getBoundingClientRect();
    const rRect = rowEl.getBoundingClientRect();
    const padding = 36;
    const isOutAbove = rRect.top < cRect.top + padding;
    const isOutBelow = rRect.bottom > cRect.bottom - padding;
    if (isOutAbove || isOutBelow) {
      const targetScrollTop =
        container.scrollTop + (rRect.top - cRect.top) - cRect.height / 2 + rRect.height / 2;
      container.scrollTo({
        top: Math.max(0, targetScrollTop),
        behavior: 'smooth',
      });
    }
  }, [selectedStepId, subView]);

  // Visible steps hierarchy
  const { visibleSteps, topSteps, childrenMap, benignStepIds } = useMemo(() => {
    const map = new Map<string, StepRecord[]>();
    const roots: StepRecord[] = [];
    const benignIds = new Set<string>();
    if (!activeCase)
      return {
        visibleSteps: [] as StepRecord[],
        topSteps: roots,
        childrenMap: map,
        benignStepIds: benignIds,
      };

    for (const s of activeCase.steps) {
      if (isBenignStepError(s, activeCase.steps, activeCase.status, activeCase.errorMessage)) {
        benignIds.add(s.id);
      }
    }

    const stepById = new Map(activeCase.steps.map((s) => [s.id, s]));
    const isUnderHook = (s: StepRecord): boolean => {
      let cur: StepRecord | undefined = s;
      while (cur) {
        if (cur.category === 'hook' && (cur.status !== 'failed' || benignIds.has(cur.id))) {
          return true;
        }
        cur = cur.parentId ? stepById.get(cur.parentId) : undefined;
      }
      return false;
    };

    const visible = hideHooks
      ? activeCase.steps.filter((s) => !isUnderHook(s) && !benignIds.has(s.id))
      : activeCase.steps;
    const ids = new Set(visible.map((s) => s.id));
    for (const s of visible) {
      if (s.parentId && ids.has(s.parentId)) {
        if (!map.has(s.parentId)) map.set(s.parentId, []);
        map.get(s.parentId)!.push(s);
      } else {
        roots.push(s);
      }
    }
    return { visibleSteps: visible, topSteps: roots, childrenMap: map, benignStepIds: benignIds };
  }, [activeCase, hideHooks]);

  const fallbackShots = useMemo(
    () => (activeCase?.screenshots || []).filter((s) => s.source === 'attachment'),
    [activeCase]
  );

  const selectedStep = useMemo(
    () => visibleSteps.find((s) => s.id === selectedStepId) || null,
    [visibleSteps, selectedStepId]
  );

  const syncStepFromWallTime = useCallback(
    (wallTime: number) => {
      if (visibleSteps.length === 0) return;
      let matched: StepRecord | null = null;
      for (const s of visibleSteps) {
        const sStart = s.startTime || 0;
        const sEnd = sStart + Math.max(s.durationMs || 0, 1);
        if (wallTime >= sStart - 60 && wallTime <= sEnd + 90) {
          matched = s;
        }
      }
      if (!matched) {
        for (const s of visibleSteps) {
          if ((s.startTime || 0) <= wallTime) matched = s;
        }
      }
      if (matched) setSelectedStepId(matched.id);
    },
    [visibleSteps]
  );

  const goToIndex = useCallback(
    (nextIdx: number) => {
      if (totalCount === 0) return;
      const clamped = Math.max(0, Math.min(totalCount - 1, nextIdx));
      setCurrentIdx(clamped);
      const item = activeTimelineItems[clamped];
      if (item) syncStepFromWallTime(item.wallTime);
    },
    [totalCount, activeTimelineItems, syncStepFromWallTime]
  );

  const jumpToStep = useCallback(
    (step: StepRecord, phase: StepPhase) => {
      if (totalCount === 0) return;
      const start = step.startTime || 0;
      const end = start + (step.durationMs || 0);
      let targetTime = start;
      if (phase === 'before') targetTime = Math.max(0, start - 60);
      else if (phase === 'action') targetTime = start + Math.round((step.durationMs || 0) * 0.45);
      else targetTime = end + 50;
      const idx = findClosestByWallTime(activeTimelineItems, targetTime);
      setCurrentIdx(idx);
    },
    [totalCount, activeTimelineItems]
  );

  const handleSelectStep = useCallback(
    (step: StepRecord) => {
      setPlaying(false);
      skipAutoScrollRef.current = true;
      setSelectedStepId(step.id);
      jumpToStep(step, stepPhase);
    },
    [jumpToStep, stepPhase]
  );

  const handleChangePhase = (phase: StepPhase) => {
    setStepPhase(phase);
    if (selectedStep) {
      jumpToStep(selectedStep, phase);
    }
  };

  // Switch between DOM mode and Video mode preserving current timestamp!
  const handleToggleRenderMode = (nextMode: RenderMode) => {
    if (nextMode === renderMode) return;
    setPlaying(false);
    const currentItem = activeTimelineItems[clampedIdx];
    const targetWall = currentItem?.wallTime || 0;
    setRenderMode(nextMode);
    const targetList = nextMode === 'dom' ? snapshots : frames;
    if (targetList.length > 0 && targetWall > 0) {
      setCurrentIdx(findClosestByWallTime(targetList, targetWall));
    } else {
      setCurrentIdx(0);
    }
  };

  // Playback loop
  useEffect(() => {
    if (!playing || totalCount <= 1) return;
    const baseMs = effectiveDomMode ? 260 : 160;
    const intervalMs = Math.max(80, Math.round(baseMs / speed));
    const timer = window.setInterval(() => {
      setCurrentIdx((prev) => {
        if (prev >= totalCount - 1) {
          setPlaying(false);
          return prev;
        }
        const next = prev + 1;
        const item = activeTimelineItems[next];
        if (item) syncStepFromWallTime(item.wallTime);
        return next;
      });
    }, intervalMs);
    return () => window.clearInterval(timer);
  }, [playing, speed, totalCount, effectiveDomMode, activeTimelineItems, syncStepFromWallTime]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (totalCount === 0) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setPlaying(false);
        goToIndex(clampedIdx - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        setPlaying(false);
        goToIndex(clampedIdx + 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        if (clampedIdx >= totalCount - 1) {
          setCurrentIdx(0);
          setPlaying(true);
        } else {
          setPlaying((p) => !p);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [totalCount, clampedIdx, goToIndex]);

  // Draggable resize handle for step column
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingSplitRef.current) return;
      const nextWidth = Math.max(250, Math.min(520, e.clientX - 288));
      setStepColWidth(nextWidth);
    };
    const onUp = () => {
      draggingSplitRef.current = false;
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };
  }, []);

  // Filmstrip thumbnails (from screencast frames)
  const filmstripThumbs = useMemo(() => {
    if (frames.length === 0) return [];
    const count = Math.min(16, frames.length);
    const out: TraceFrameItem[] = [];
    for (let i = 0; i < count; i += 1) {
      const idx = count === 1 ? 0 : Math.round((i * (frames.length - 1)) / (count - 1));
      out.push(frames[idx]);
    }
    return out;
  }, [frames]);

  const pointerToRatio = (clientX: number): number => {
    const el = timelineRef.current;
    if (!el) return 0;
    const rect = el.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
  };

  if (!activeCase) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-sm text-slate-400">
        <ListChecks className="h-10 w-10 text-slate-700" />
        <p className="font-medium text-slate-300">
          勾选左侧用例并点击「运行选中」即可在此实时查看中文执行过程
        </p>
        <p className="text-xs text-slate-500">
          支持官方同款高清矢量 DOM 回放、顶部胶片时间轴、上一帧/下一帧与点击步骤精准联动。
        </p>
      </div>
    );
  }

  const currentItem = activeTimelineItems[clampedIdx] || null;
  const totalDurationMs =
    activeTimelineItems.length > 1
      ? Math.max(1, activeTimelineItems[activeTimelineItems.length - 1].offsetMs)
      : Math.max(1, activeCase.durationMs);

  const lockedPct = totalCount > 1 ? (clampedIdx / (totalCount - 1)) * 100 : 0;

  // Hover floating preview frame (always fast JPEG thumbnail while hovering filmstrip)
  const hoverPreviewFrame =
    hoverRatio !== null && frames.length > 0
      ? frames[Math.round(hoverRatio * (frames.length - 1))]
      : null;

  const stepHighlightStyle = (() => {
    if (!selectedStep || activeTimelineItems.length < 2) return null;
    const t0 = activeTimelineItems[0].wallTime;
    const span = Math.max(1, activeTimelineItems[activeTimelineItems.length - 1].wallTime - t0);
    const leftPct = Math.max(0, Math.min(100, ((selectedStep.startTime - t0) / span) * 100));
    const widthPct = Math.max(
      0.8,
      Math.min(100 - leftPct, ((selectedStep.durationMs || 80) / span) * 100)
    );
    return { left: `${leftPct}%`, width: `${widthPct}%` };
  })();

  // DOM viewport scale math (100% razor-sharp native browser font rendering!)
  const vpW = currentSnapshot?.viewport.width || 1440;
  const vpH = currentSnapshot?.viewport.height || 900;
  const availW = Math.max(200, stageSize.width - 20);
  const availH = Math.max(160, stageSize.height - 20);
  const domScale = Math.min(availW / vpW, availH / vpH);
  const scaledW = Math.round(vpW * domScale);
  const scaledH = Math.round(vpH * domScale);

  const goalAnn = activeCase.annotations.find((a) => a.type === '测试目标');
  const checks = activeCase.annotations.filter((a) => a.type.startsWith('验收项'));

  const statusBadge =
    activeCase.status === 'passed' ? (
      <span className="rounded-full bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
        通过 · {formatDuration(activeCase.durationMs)}
      </span>
    ) : activeCase.status === 'failed' || activeCase.status === 'timedOut' ? (
      <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
        失败 · {formatDuration(activeCase.durationMs)}
      </span>
    ) : activeCase.status === 'running' ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
        <Loader2 className="h-3 w-3 animate-spin" /> 执行中
      </span>
    ) : (
      <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[11px] font-semibold text-slate-400">
        {activeCase.status}
      </span>
    );

  const ticks = Array.from({ length: 7 }, (_, i) =>
    formatSeconds((totalDurationMs * i) / 6)
  );

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Compact Case Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/50 px-4 py-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <h2 className="truncate text-xs font-semibold text-slate-100" title={activeCase.title}>
            {activeCase.title}
          </h2>
          {statusBadge}
          {activeCase.isNewFailure && (
            <span className="shrink-0 rounded-full bg-rose-600/30 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
              新增失败
            </span>
          )}
          <span className="hidden truncate text-[11px] text-slate-500 xl:inline">
            {activeCase.projectName || '默认项目'} · {activeCase.file}:{activeCase.line}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {onRerunCase && (
            <button
              onClick={() => onRerunCase(activeCase)}
              disabled={isRunning}
              className="inline-flex items-center gap-1 rounded-md border border-emerald-500/45 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-45"
              title="按当前运行配置（无头/有头、速度、录制）立即复测本条用例"
            >
              {isRunning ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <RotateCcw className="h-3 w-3" />
              )}
              复测此用例
            </button>
          )}

          <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
            <button
              onClick={() => setSubView('steps')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                subView === 'steps'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <ListChecks className="h-3 w-3" /> 中文步骤 ({topSteps.length})
            </button>
            <button
              onClick={() => setSubView('logs')}
              className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                subView === 'logs'
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Terminal className="h-3 w-3" /> 终端日志
            </button>
          </div>

          {activeCase.tracePath && (
            <button
              onClick={() => onOpenTrace(activeCase.tracePath!)}
              className="inline-flex items-center gap-1 rounded-md border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-[11px] font-medium text-blue-300 hover:bg-blue-500/25"
              title="打开 Playwright 官方 Trace Viewer 查看完整 Network 与 DOM 调试"
            >
              <ExternalLink className="h-3 w-3" />
              官方 Trace
            </button>
          )}
        </div>
      </div>

      {/* Top Full-Width Filmstrip Timeline Scrubber */}
      {(frames.length > 0 || snapshots.length > 0) && (
        <div className="border-b border-slate-800 bg-slate-950 px-3 py-1.5 select-none">
          <div className="mb-1 flex justify-between font-mono text-[10px] text-slate-500">
            {ticks.map((t, i) => (
              <span key={i}>{t}</span>
            ))}
          </div>

          <div
            ref={timelineRef}
            onMouseMove={(e) => {
              const r = pointerToRatio(e.clientX);
              setHoverRatio(r);
              if (e.buttons === 1 && totalCount > 0) {
                setPlaying(false);
                goToIndex(Math.round(r * (totalCount - 1)));
              }
            }}
            onMouseLeave={() => setHoverRatio(null)}
            onMouseDown={(e) => {
              if (totalCount === 0) return;
              setPlaying(false);
              goToIndex(Math.round(pointerToRatio(e.clientX) * (totalCount - 1)));
            }}
            className="relative h-12 w-full cursor-ew-resize overflow-hidden rounded-md border border-slate-800 bg-slate-900"
          >
            <div className="flex h-full w-full">
              {filmstripThumbs.map((f) => (
                <div
                  key={f.sha1}
                  className="h-full flex-1 overflow-hidden border-r border-slate-800/80 last:border-r-0"
                >
                  <img
                    src={f.url}
                    alt=""
                    draggable={false}
                    className="h-full w-full object-cover opacity-80"
                  />
                </div>
              ))}
            </div>

            {stepHighlightStyle && (
              <div
                style={stepHighlightStyle}
                className="pointer-events-none absolute inset-y-0 border-x border-blue-400/80 bg-blue-500/25"
              />
            )}

            {hoverRatio !== null && (
              <div
                style={{ left: `${hoverRatio * 100}%` }}
                className="pointer-events-none absolute inset-y-0 w-0.5 bg-white/85"
              >
                <span className="absolute -top-0.5 left-1 rounded bg-slate-900/90 px-1 font-mono text-[9px] text-white">
                  {formatSeconds(hoverRatio * totalDurationMs)}
                </span>
              </div>
            )}

            <div
              style={{ left: `${lockedPct}%` }}
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-blue-400 shadow-[0_0_8px_rgba(96,165,250,0.9)]"
            >
              <span className="absolute -left-1 top-0 h-2.5 w-2.5 rounded-full border border-white bg-blue-500" />
            </div>
          </div>
        </div>
      )}

      {/* Main Split: Compact Resizable Step Column + Large Crisp DOM Viewport */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left: Compact Chinese Steps or Logs */}
        <div
          style={{ width: stepColWidth }}
          className="flex h-full shrink-0 flex-col border-r border-slate-800 bg-slate-950/70"
        >
          {subView === 'steps' ? (
            <>
              <div className="flex items-center justify-between border-b border-slate-800 px-3 py-1.5 text-[11px]">
                <span className="font-semibold text-slate-300">中文操作步骤</span>
                <label
                  className="inline-flex cursor-pointer items-center gap-1 text-slate-400"
                  title="隐藏前后置钩子，以及已被代码捕获或测试结束时中止的非致命探测等待步骤"
                >
                  <input
                    type="checkbox"
                    checked={hideHooks}
                    onChange={(e) => setHideHooks(e.target.checked)}
                    className="accent-blue-500"
                  />
                  过滤噪声
                </label>
              </div>
              <div ref={stepListRef} className="flex-1 overflow-y-auto p-2">
                {topSteps.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    {activeCase.status === 'running'
                      ? '正在等待首个操作步骤上报...'
                      : '暂无步骤明细记录'}
                  </div>
                ) : (
                  topSteps.map((step) => (
                    <StepRow
                      key={step.id}
                      step={step}
                      childrenMap={childrenMap}
                      benignStepIds={benignStepIds}
                      selectedStepId={selectedStepId}
                      onSelectStep={handleSelectStep}
                    />
                  ))
                )}
              </div>
            </>
          ) : (
            <>
              <div className="border-b border-slate-800 px-3 py-1.5 text-[11px] font-semibold text-slate-300">
                实时终端输出
              </div>
              <pre className="flex-1 overflow-auto p-2.5 font-mono text-[10.5px] leading-relaxed text-slate-300 whitespace-pre-wrap">
                {(activeCase.logs.length > 0 ? activeCase.logs : rawLogs).join('\n') || '暂无日志输出'}
              </pre>
            </>
          )}
        </div>

        {/* Draggable Split Handle */}
        <div
          onMouseDown={() => {
            draggingSplitRef.current = true;
          }}
          className="w-1 shrink-0 cursor-col-resize bg-transparent transition hover:bg-blue-500/60"
          title="左右拖拽调整步骤栏宽度"
        />

        {/* Right: Razor-Sharp DOM Snapshot / Frame Player */}
        <div className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
          {/* Player Controls Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900/70 px-3 py-1.5 text-xs">
            <div className="flex items-center gap-1">
              <button
                onClick={() => {
                  setPlaying(false);
                  goToIndex(0);
                }}
                disabled={totalCount === 0 || clampedIdx <= 0}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                title="跳到第一帧"
              >
                <SkipBack className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  setPlaying(false);
                  goToIndex(clampedIdx - 1);
                }}
                disabled={totalCount === 0 || clampedIdx <= 0}
                className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                title="上一帧 (键盘 ←)"
              >
                <ChevronLeft className="h-3.5 w-3.5" /> 上一帧
              </button>
              <button
                onClick={() => {
                  if (totalCount <= 1) return;
                  if (clampedIdx >= totalCount - 1) {
                    setCurrentIdx(0);
                    setPlaying(true);
                  } else {
                    setPlaying((p) => !p);
                  }
                }}
                disabled={totalCount <= 1}
                className="inline-flex items-center gap-1 rounded bg-blue-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-35"
                title="自动播放 / 暂停 (空格键)"
              >
                {playing ? (
                  <>
                    <Pause className="h-3 w-3" /> 暂停
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3 fill-current" /> 播放
                  </>
                )}
              </button>
              <button
                onClick={() => {
                  setPlaying(false);
                  goToIndex(clampedIdx + 1);
                }}
                disabled={totalCount === 0 || clampedIdx >= totalCount - 1}
                className="inline-flex items-center gap-0.5 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-200 hover:bg-slate-700 disabled:opacity-35"
                title="下一帧 (键盘 →)"
              >
                下一帧 <ChevronRight className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => {
                  setPlaying(false);
                  goToIndex(totalCount - 1);
                }}
                disabled={totalCount === 0 || clampedIdx >= totalCount - 1}
                className="rounded p-1 text-slate-300 hover:bg-slate-800 disabled:opacity-35"
                title="跳到最后一帧"
              >
                <SkipForward className="h-3.5 w-3.5" />
              </button>

              {totalCount > 1 && (
                <button
                  onClick={() => setSpeed((s) => (s === 0.5 ? 1 : s === 1 ? 2 : 0.5))}
                  className="ml-1 rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 font-mono text-[10.5px] text-slate-300 hover:border-slate-500"
                  title="切换播放倍速"
                >
                  {speed}x
                </button>
              )}
            </div>

            <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
              {selectedStep && totalCount > 0 && (
                <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  {(
                    [
                      ['before', '执行前'],
                      ['action', '执行中'],
                      ['after', '执行后'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      onClick={() => handleChangePhase(key)}
                      className={`rounded px-2 py-0.5 font-medium transition ${
                        stepPhase === key
                          ? 'bg-blue-600/30 text-blue-200'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}

              {/* Crisp DOM vs Fast Video Frame Toggle */}
              {hasDomViewer && snapshots.length > 0 && frames.length > 0 && (
                <div className="flex rounded-md border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                  <button
                    onClick={() => handleToggleRenderMode('dom')}
                    className={`inline-flex items-center gap-1 rounded px-2 py-0.5 font-medium ${
                      effectiveDomMode
                        ? 'bg-emerald-600/30 text-emerald-200'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="官方同款矢量 DOM 渲染，100% 清晰无压缩"
                  >
                    <Sparkles className="h-3 w-3" /> 高清 DOM
                  </button>
                  <button
                    onClick={() => handleToggleRenderMode('video')}
                    className={`rounded px-2 py-0.5 font-medium ${
                      !effectiveDomMode
                        ? 'bg-slate-700 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                    title="轻量录屏 JPEG 帧（800×500）"
                  >
                    录屏帧
                  </button>
                </div>
              )}

              {totalCount > 0 && (
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, totalCount - 1)}
                    value={clampedIdx}
                    onChange={(e) => {
                      setPlaying(false);
                      goToIndex(Number(e.target.value));
                    }}
                    className="hidden h-1.5 w-24 cursor-pointer accent-blue-500 xl:block"
                  />
                  <span className="whitespace-nowrap font-mono text-[11px] text-slate-300">
                    {clampedIdx + 1} / {totalCount} ·{' '}
                    <span className="text-blue-300">
                      {formatSeconds(currentItem?.offsetMs || 0)}
                    </span>
                  </span>
                </div>
              )}

              {!effectiveDomMode && currentVideoFrame?.url && (
                <button
                  onClick={() => setLightboxUrl(currentVideoFrame.url)}
                  className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] text-slate-300 hover:bg-slate-700"
                >
                  <Maximize2 className="h-3 w-3" /> 放大
                </button>
              )}
            </div>
          </div>

          {/* Browser URL Bar (shown in Crisp DOM mode) */}
          {effectiveDomMode && currentSnapshot?.frameUrl && (
            <div className="flex items-center gap-2 border-b border-slate-800/80 bg-slate-900/40 px-3 py-1 text-[11px] text-slate-400">
              <Globe className="h-3 w-3 shrink-0 text-slate-500" />
              <span className="truncate font-mono text-slate-300" title={currentSnapshot.frameUrl}>
                {currentSnapshot.frameUrl}
              </span>
              <span className="ml-auto shrink-0 font-mono text-[10px] text-slate-500">
                {vpW}×{vpH} · {Math.round(domScale * 100)}%
              </span>
            </div>
          )}

          {/* Failure Strip */}
          {(activeCase.friendlyError || activeCase.errorMessage) && (
            <div className="border-b border-rose-500/35 bg-rose-950/40 px-3.5 py-2 text-xs text-rose-200">
              <div className="flex items-center gap-1.5 font-semibold text-rose-300">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                <span>{activeCase.friendlyError || activeCase.errorMessage}</span>
              </div>
            </div>
          )}

          {/* Main Full-Bleed Viewport Stage */}
          <div
            ref={stageRef}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[#0b1120] p-2.5"
          >
            {framesLoading ? (
              <div className="flex flex-col items-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-6 w-6 animate-spin text-blue-400" />
                <span>正在加载高清 DOM 快照与时间轴...</span>
              </div>
            ) : effectiveDomMode ? (
              <div
                style={{ width: scaledW, height: scaledH }}
                className="relative overflow-hidden rounded-lg border border-slate-700/80 bg-white shadow-2xl"
              >
                <iframe
                  ref={hostIframeRef}
                  src={initialHostSrc}
                  title="Playwright 高清 DOM 快照"
                  style={{
                    width: vpW,
                    height: vpH,
                    transform: `scale(${domScale})`,
                    transformOrigin: 'top left',
                  }}
                  className="border-0 bg-white"
                />
              </div>
            ) : currentVideoFrame?.url || fallbackShots[0]?.url ? (
              <img
                src={currentVideoFrame?.url || fallbackShots[0]?.url}
                alt="执行过程画面"
                onClick={() => setLightboxUrl(currentVideoFrame?.url || fallbackShots[0]?.url || null)}
                className="h-full w-full cursor-zoom-in rounded-lg border border-slate-800 bg-white/5 object-contain shadow-2xl"
              />
            ) : (
              <div className="flex flex-col items-center justify-center text-center text-xs text-slate-500">
                <ImageIcon className="mb-2 h-8 w-8 text-slate-700" />
                <p>当前用例无页面快照</p>
                <p className="mt-1 text-[11px] text-slate-600">
                  顶部勾选「录制 Trace/截图」运行 UI 用例即可解锁官方同款高清 DOM 快照回放。
                </p>
              </div>
            )}

            {/* Hover Filmstrip Floating Quick-Preview Card */}
            {hoverPreviewFrame && hoverRatio !== null && (
              <div className="pointer-events-none absolute top-3 left-1/2 z-20 -translate-x-1/2 overflow-hidden rounded-lg border border-blue-400/60 bg-slate-950/95 shadow-2xl">
                <img
                  src={hoverPreviewFrame.url}
                  alt="时间轴悬停预览"
                  className="h-44 w-auto object-contain"
                />
                <div className="flex items-center justify-between bg-slate-900 px-2.5 py-1 font-mono text-[10px] text-slate-200">
                  <span>悬停预览（点击锁定高清画面）</span>
                  <span className="text-blue-300">{formatSeconds(hoverPreviewFrame.offsetMs)}</span>
                </div>
              </div>
            )}

            {/* Active Step Subtle Pill */}
            {selectedStep && (
              <div className="pointer-events-none absolute bottom-3 left-3 max-w-[75%] truncate rounded-md border border-slate-700/80 bg-slate-950/85 px-2.5 py-1 text-[11px] text-slate-200 shadow-lg backdrop-blur-xs">
                当前步骤：
                {selectedStep.displayTitle.replace(
                  /\s+(?:locator|getByRole|getByText|getByLabel|getByTestId|page)\([\s\S]*$/,
                  ''
                )}
              </div>
            )}
          </div>

          {/* Optional Compact Footer Bar for describeCase Business Metadata */}
          {(goalAnn || checks.length > 0) && (
            <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 bg-slate-900/60 px-3 py-1.5 text-[11px]">
              {goalAnn?.description && (
                <span className="text-slate-300">
                  <strong className="text-slate-400">目标：</strong>
                  {goalAnn.description}
                </span>
              )}
              {checks.map((c, idx) => (
                <span
                  key={idx}
                  className="rounded border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] text-emerald-300"
                >
                  ✔ {c.type}：{c.description}
                </span>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Lightbox Modal (for video frame mode) */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/90 p-5"
        >
          <button
            onClick={() => setLightboxUrl(null)}
            className="absolute right-5 top-5 rounded-full bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="放大画面"
            className="max-h-full max-w-full rounded-lg border border-slate-700 shadow-2xl"
          />
        </div>
      )}
    </div>
  );
};
