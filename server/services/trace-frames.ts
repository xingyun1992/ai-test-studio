import crypto from 'node:crypto';
import fs from 'node:fs';
import AdmZip from 'adm-zip';
import type {
  TraceFrameItem,
  TraceFramesResponse,
  TraceSnapshotItem,
} from '../../shared/types.js';

interface ParsedRawFrame {
  sha1: string;
  wallTime: number;
  width: number;
  height: number;
}

interface ParsedRawSnapshot {
  snapshotName: string;
  pageId: string;
  wallTime: number;
  frameUrl: string;
  renderKey: string;
  viewport: { width: number; height: number };
  point?: { x: number; y: number };
}

interface CachedTraceZip {
  mtimeMs: number;
  zip: AdmZip;
  frames: ParsedRawFrame[];
  snapshots: ParsedRawSnapshot[];
  startWallTime: number;
  endWallTime: number;
}

const zipCache = new Map<string, CachedTraceZip>();
const MAX_CACHE_ENTRIES = 12;

function extractWallTimeFromSha1(sha1: string): number {
  const m = sha1.match(/-(\d{12,14})\.(?:jpe?g|png)$/i);
  return m ? Number(m[1]) : 0;
}

function loadTraceZip(tracePath: string): CachedTraceZip {
  const stat = fs.statSync(tracePath);
  const existing = zipCache.get(tracePath);
  if (existing && existing.mtimeMs === stat.mtimeMs) {
    return existing;
  }

  const zip = new AdmZip(tracePath);
  const traceEntries = zip
    .getEntries()
    .filter((e) => !e.isDirectory && e.entryName.endsWith('.trace'));

  const rawFrames: ParsedRawFrame[] = [];
  const rawSnapshots: ParsedRawSnapshot[] = [];
  const seenSha1 = new Set<string>();
  const seenSnapKeys = new Set<string>();

  for (const te of traceEntries) {
    const text = te.getData().toString('utf8');
    const lines = text.split('\n');

    let ctxWallTime = 0;
    let ctxMonoTime = 0;
    const inputPoints = new Map<string, { x: number; y: number }>();

    // First pass in this trace file: collect context-options and click points
    const parsedLines: Array<Record<string, unknown>> = [];
    for (const line of lines) {
      if (!line) continue;
      if (
        !line.includes('screencast-frame') &&
        !line.includes('frame-snapshot') &&
        !line.includes('context-options') &&
        !line.includes('"type":"input"')
      ) {
        continue;
      }
      try {
        const obj = JSON.parse(line) as Record<string, unknown>;
        parsedLines.push(obj);
        if (obj.type === 'context-options' && typeof obj.wallTime === 'number' && !ctxWallTime) {
          ctxWallTime = obj.wallTime;
          ctxMonoTime = typeof obj.monotonicTime === 'number' ? obj.monotonicTime : 0;
        } else if (
          obj.type === 'input' &&
          typeof obj.inputSnapshot === 'string' &&
          obj.point &&
          typeof obj.point === 'object'
        ) {
          const pt = obj.point as { x?: number; y?: number };
          if (typeof pt.x === 'number' && typeof pt.y === 'number') {
            inputPoints.set(obj.inputSnapshot, { x: pt.x, y: pt.y });
          }
        }
      } catch {
        // ignore malformed lines
      }
    }

    // Track per-page snapshot DOM signatures so Playwright's incremental [[delta, nodeId]]
    // back-references resolve to the exact same signature when DOM did not change!
    const pageDomSigs = new Map<string, string[]>();

    // Second pass: collect screencast frames and main-frame DOM snapshots
    for (const obj of parsedLines) {
      if (obj.type === 'screencast-frame' && typeof obj.sha1 === 'string') {
        const sha1 = obj.sha1;
        if (seenSha1.has(sha1)) continue;
        if (!zip.getEntry(`resources/${sha1}`)) continue;
        seenSha1.add(sha1);

        let wallTime =
          typeof obj.frameSwapWallTime === 'number' && obj.frameSwapWallTime > 0
            ? obj.frameSwapWallTime
            : extractWallTimeFromSha1(sha1);
        if (!wallTime && ctxWallTime && typeof obj.timestamp === 'number') {
          wallTime = ctxWallTime + (obj.timestamp - ctxMonoTime);
        }

        rawFrames.push({
          sha1,
          wallTime: wallTime || rawFrames.length * 100,
          width: typeof obj.width === 'number' ? obj.width : 1280,
          height: typeof obj.height === 'number' ? obj.height : 720,
        });
      } else if (obj.type === 'frame-snapshot' && obj.snapshot && typeof obj.snapshot === 'object') {
        const snap = obj.snapshot as {
          snapshotName?: string;
          pageId?: string;
          isMainFrame?: boolean;
          timestamp?: number;
          frameUrl?: string;
          html?: unknown;
          resourceOverrides?: unknown;
          viewport?: { width?: number; height?: number };
        };
        if (!snap.snapshotName || !snap.pageId) continue;

        // Track ALL snapshots per pageId in order to accurately resolve [delta, nodeId] refs
        const sigHistory = pageDomSigs.get(snap.pageId) || [];
        let domSig = '';
        const html = snap.html;
        if (
          Array.isArray(html) &&
          html.length === 1 &&
          Array.isArray(html[0]) &&
          typeof html[0][0] === 'number'
        ) {
          const delta = html[0][0];
          const refIdx = sigHistory.length - delta;
          if (refIdx >= 0 && refIdx < sigHistory.length) {
            domSig = sigHistory[refIdx];
          }
        }
        if (!domSig) {
          domSig = crypto
            .createHash('md5')
            .update(
              `${snap.frameUrl || ''}|${JSON.stringify(html ?? '')}|${JSON.stringify(
                snap.resourceOverrides ?? ''
              )}`
            )
            .digest('hex')
            .slice(0, 12);
        }
        sigHistory.push(domSig);
        pageDomSigs.set(snap.pageId, sigHistory);

        if (snap.isMainFrame === false) continue;
        const key = `${snap.pageId}::${snap.snapshotName}`;
        if (seenSnapKeys.has(key)) continue;
        seenSnapKeys.add(key);

        const wallTime =
          ctxWallTime && typeof snap.timestamp === 'number'
            ? ctxWallTime + (snap.timestamp - ctxMonoTime)
            : typeof snap.timestamp === 'number'
            ? snap.timestamp
            : 0;

        const point = inputPoints.get(snap.snapshotName);
        const renderKey = `${snap.pageId}|${domSig}|${
          point ? `${Math.round(point.x)},${Math.round(point.y)}` : ''
        }`;

        rawSnapshots.push({
          snapshotName: snap.snapshotName,
          pageId: snap.pageId,
          wallTime,
          frameUrl: snap.frameUrl || '',
          renderKey,
          viewport: {
            width: snap.viewport?.width || 1440,
            height: snap.viewport?.height || 900,
          },
          point,
        });
      }
    }
  }

  rawFrames.sort((a, b) => a.wallTime - b.wallTime);
  rawSnapshots.sort((a, b) => a.wallTime - b.wallTime);

  // Filter leading about:blank snapshots if real URL snapshots exist
  const hasRealUrl = rawSnapshots.some((s) => s.frameUrl && s.frameUrl !== 'about:blank');
  const snapshots = hasRealUrl
    ? rawSnapshots.filter((s) => s.frameUrl && s.frameUrl !== 'about:blank')
    : rawSnapshots;

  // Thin dense screencast burst frames for filmstrip/fast mode
  let frames = rawFrames;
  const MAX_FRAMES = 180;
  if (rawFrames.length > MAX_FRAMES) {
    const picked: ParsedRawFrame[] = [];
    for (let i = 0; i < MAX_FRAMES; i += 1) {
      const idx = Math.round((i * (rawFrames.length - 1)) / (MAX_FRAMES - 1));
      picked.push(rawFrames[idx]);
    }
    frames = picked;
  }

  const allTimes = [
    ...frames.map((f) => f.wallTime),
    ...snapshots.map((s) => s.wallTime),
  ].filter((t) => t > 0);
  const startWallTime = allTimes.length > 0 ? Math.min(...allTimes) : 0;
  const endWallTime = allTimes.length > 0 ? Math.max(...allTimes) : startWallTime;

  const cached: CachedTraceZip = {
    mtimeMs: stat.mtimeMs,
    zip,
    frames,
    snapshots,
    startWallTime,
    endWallTime,
  };

  if (zipCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = zipCache.keys().next().value;
    if (oldestKey) zipCache.delete(oldestKey);
  }
  zipCache.set(tracePath, cached);
  return cached;
}

export function getTraceFrames(
  runId: string,
  caseId: string,
  tracePath: string,
  hasDomViewer: boolean
): TraceFramesResponse {
  if (!tracePath || !fs.existsSync(tracePath)) {
    return {
      runId,
      caseId,
      startWallTime: 0,
      endWallTime: 0,
      durationMs: 0,
      hasDomViewer,
      frames: [],
      snapshots: [],
    };
  }

  const cached = loadTraceZip(tracePath);
  const frames: TraceFrameItem[] = cached.frames.map((f, index) => ({
    index,
    sha1: f.sha1,
    wallTime: f.wallTime,
    offsetMs: Math.max(0, Math.round(f.wallTime - cached.startWallTime)),
    width: f.width,
    height: f.height,
    url: `/api/runs/${encodeURIComponent(runId)}/trace-frame/${encodeURIComponent(
      caseId
    )}/${encodeURIComponent(f.sha1)}`,
  }));

  const snapshots: TraceSnapshotItem[] = cached.snapshots.map((s, index) => ({
    index,
    snapshotName: s.snapshotName,
    pageId: s.pageId,
    wallTime: s.wallTime,
    offsetMs: Math.max(0, Math.round(s.wallTime - cached.startWallTime)),
    frameUrl: s.frameUrl,
    renderKey: s.renderKey,
    viewport: s.viewport,
    point: s.point,
  }));

  return {
    runId,
    caseId,
    startWallTime: cached.startWallTime,
    endWallTime: cached.endWallTime,
    durationMs: Math.max(0, Math.round(cached.endWallTime - cached.startWallTime)),
    traceZipUrl: `/api/runs/${encodeURIComponent(runId)}/trace-zip/${encodeURIComponent(caseId)}`,
    hasDomViewer,
    frames,
    snapshots,
  };
}

export function getTraceFrameBuffer(tracePath: string, sha1: string): Buffer | null {
  if (!tracePath || !fs.existsSync(tracePath)) return null;
  const cached = loadTraceZip(tracePath);
  const entry = cached.zip.getEntry(`resources/${sha1}`);
  if (!entry) return null;
  return entry.getData();
}

export function extractRepresentativeScreencastFrames(
  tracePath: string,
  maxFrames = 4
): Array<{ sha1: string; label: string; data: Buffer }> {
  if (!tracePath || !fs.existsSync(tracePath)) return [];
  const cached = loadTraceZip(tracePath);
  if (cached.frames.length === 0) return [];

  const pickedIndices = new Set<number>();
  if (cached.frames.length <= maxFrames) {
    cached.frames.forEach((_, idx) => pickedIndices.add(idx));
  } else {
    for (let i = 0; i < maxFrames; i += 1) {
      const idx = Math.round((i * (cached.frames.length - 1)) / (maxFrames - 1));
      pickedIndices.add(idx);
    }
  }

  const sorted = Array.from(pickedIndices).sort((a, b) => a - b);
  const out: Array<{ sha1: string; label: string; data: Buffer }> = [];

  sorted.forEach((frameIdx, idx) => {
    const f = cached.frames[frameIdx];
    const entry = cached.zip.getEntry(`resources/${f.sha1}`);
    if (!entry) return;
    const label =
      idx === 0
        ? '初始画面'
        : idx === sorted.length - 1
        ? '结束画面'
        : `过程画面 #${idx + 1}`;
    out.push({
      sha1: f.sha1,
      label,
      data: entry.getData(),
    });
  });

  return out;
}
