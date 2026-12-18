import fs from 'node:fs';
import AdmZip from 'adm-zip';
import type {
  ApiCallDetail,
  ApiCallRecord,
  ApiCallTimings,
  ApiHeaderPair,
  CaseMilestoneSnapshot,
  CaseQualityAudit,
  RunApiCallsResponse,
  RunCaseResult,
  TestRunRecord,
} from '../../shared/types.js';
import { getTraceFrames } from './trace-frames.js';

const STATIC_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|scss|less|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map|html)(?:\?|$)/i;
const BINARY_MIME_RE = /^(?:image|audio|video|font)\/|application\/(?:octet-stream|pdf|zip|gzip|x-tar|vnd\.ms-|vnd\.openxmlformats)/i;
const MAX_BODY_CHARS = 200_000;
const MAX_AUDIT_CACHE_ENTRIES = 16;

interface RawExtractedApiCall {
  caseSeq: number;
  method: string;
  path: string;
  url: string;
  status: number;
  statusText: string;
  timeMs: number;
  startedAt: string;
  startedTimestampMs: number;
  monotonicTime: number;
  offsetMs: number;
  source: 'browser' | 'api';
  requestMimeType?: string;
  responseMimeType?: string;
  requestSize?: number;
  responseSize?: number;
  queryParams: ApiHeaderPair[];
  requestHeaders: ApiHeaderPair[];
  responseHeaders: ApiHeaderPair[];
  requestBody: string | null;
  requestBodyTruncated?: boolean;
  responseBody: string | null;
  responseBodyTruncated?: boolean;
  timings?: ApiCallTimings;
  bizSuccess?: boolean;
  bizMessage?: string;
}

interface CachedTraceApiData {
  mtimeMs: number;
  calls: RawExtractedApiCall[];
  consoleErrors: string[];
}

const traceApiCache = new Map<string, CachedTraceApiData>();

const ROUTE_LABELS: Array<[RegExp, string]> = [
  [/\/login|\/signin|\/auth/i, '登录页'],
  [/\/register|\/signup/i, '注册页'],
  [/\/dashboard|\/home|\/overview/i, '控制台首页'],
  [/\/order.*\/create|\/order.*\/new/i, '订单 · 新增页'],
  [/\/orders?/i, '订单管理'],
  [/\/products?|\/items?|\/catalog/i, '商品列表'],
  [/\/cart|\/checkout/i, '购物车与结算'],
  [/\/users?|\/members?|\/accounts?/i, '用户管理'],
  [/\/settings?|\/profile|\/config/i, '系统设置'],
  [/\/create|\/new/i, '新增表单页'],
  [/\/edit/i, '编辑页'],
  [/\/detail/i, '详情页'],
];

function labelFromFrameUrl(frameUrl: string, fallbackIdx: number): { label: string; routePath: string } {
  const hashIdx = frameUrl.indexOf('#');
  const rawRoute = hashIdx >= 0 ? frameUrl.slice(hashIdx + 1) : frameUrl.replace(/^https?:\/\/[^/]+/, '');
  const routePath = rawRoute.split('?')[0] || '/';
  for (const [re, cn] of ROUTE_LABELS) {
    if (re.test(routePath)) {
      return { label: cn, routePath };
    }
  }
  const cleanSeg = routePath.replace(/^\/main\//, '').replace(/^\//, '');
  return {
    label: cleanSeg ? `页面 ${cleanSeg.slice(0, 24)}` : `关键节点 #${fallbackIdx + 1}`,
    routePath,
  };
}

function isRealBackendApi(url: string, contentType: string): boolean {
  if (!url) return false;
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('chrome')) return false;
  const pathname = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
  if (pathname.startsWith('/src/') || pathname.startsWith('/@') || pathname.startsWith('/node_modules/')) {
    return false;
  }
  if (STATIC_EXT_RE.test(pathname)) return false;
  const ct = contentType.toLowerCase();
  if (ct.includes('json')) return true;
  if (pathname.startsWith('/api/') || pathname.startsWith('/v1/') || pathname.startsWith('/graphql')) return true;
  return false;
}

function sanitizeHeaders(raw?: Array<{ name?: string; value?: string }>): ApiHeaderPair[] {
  if (!Array.isArray(raw)) return [];
  const out: ApiHeaderPair[] = [];
  for (const h of raw) {
    if (!h || typeof h.name !== 'string') continue;
    out.push({ name: h.name, value: typeof h.value === 'string' ? h.value : String(h.value ?? '') });
  }
  return out;
}

function extractQueryParams(
  url: string,
  rawQuery?: Array<{ name?: string; value?: string }>
): ApiHeaderPair[] {
  if (Array.isArray(rawQuery) && rawQuery.length > 0) {
    return sanitizeHeaders(rawQuery);
  }
  try {
    const parsed = new URL(url);
    const out: ApiHeaderPair[] = [];
    parsed.searchParams.forEach((value, name) => {
      out.push({ name, value });
    });
    return out;
  } catch {
    return [];
  }
}

function readZipTextResource(
  zip: AdmZip,
  sha1?: string,
  mimeType = ''
): { text: string | null; truncated?: boolean } {
  if (!sha1) return { text: null };
  const entry = zip.getEntry(`resources/${sha1}`);
  if (!entry) return { text: null };
  const buf = entry.getData();
  if (BINARY_MIME_RE.test(mimeType)) {
    return { text: `[二进制内容: ${mimeType || 'binary'}, ${buf.length} bytes]` };
  }
  const str = buf.toString('utf8');
  if (str.length > MAX_BODY_CHARS) {
    return { text: str.slice(0, MAX_BODY_CHARS), truncated: true };
  }
  return { text: str };
}

function extractRequestBody(
  zip: AdmZip,
  postData?: {
    mimeType?: string;
    text?: string;
    params?: Array<{ name?: string; value?: string }>;
    _sha1?: string;
  }
): { body: string | null; truncated?: boolean } {
  if (!postData) return { body: null };
  if (postData._sha1) {
    const res = readZipTextResource(zip, postData._sha1, postData.mimeType || '');
    if (res.text !== null) return { body: res.text, truncated: res.truncated };
  }
  if (typeof postData.text === 'string' && postData.text.length > 0) {
    if (postData.text.length > MAX_BODY_CHARS) {
      return { body: postData.text.slice(0, MAX_BODY_CHARS), truncated: true };
    }
    return { body: postData.text };
  }
  if (Array.isArray(postData.params) && postData.params.length > 0) {
    const obj: Record<string, string> = {};
    for (const p of postData.params) {
      if (p?.name) obj[p.name] = p.value ?? '';
    }
    return { body: JSON.stringify(obj, null, 2) };
  }
  return { body: null };
}

function extractResponseBody(
  zip: AdmZip,
  content?: {
    mimeType?: string;
    text?: string;
    encoding?: string;
    _sha1?: string;
  }
): { body: string | null; truncated?: boolean } {
  if (!content) return { body: null };
  const mime = content.mimeType || '';
  if (content._sha1) {
    const res = readZipTextResource(zip, content._sha1, mime);
    if (res.text !== null) return { body: res.text, truncated: res.truncated };
  }
  if (typeof content.text === 'string' && content.text.length > 0) {
    let raw = content.text;
    if (content.encoding === 'base64') {
      if (BINARY_MIME_RE.test(mime)) {
        return { body: `[二进制内容: ${mime || 'binary'}]` };
      }
      try {
        raw = Buffer.from(raw, 'base64').toString('utf8');
      } catch {
        // keep raw
      }
    }
    if (raw.length > MAX_BODY_CHARS) {
      return { body: raw.slice(0, MAX_BODY_CHARS), truncated: true };
    }
    return { body: raw };
  }
  return { body: null };
}

function detectBizStatus(responseBody: string | null): { bizSuccess?: boolean; bizMessage?: string } {
  if (!responseBody || responseBody.length > 500_000) return {};
  const trimmed = responseBody.trim();
  if (!trimmed.startsWith('{')) return {};
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    if (typeof parsed.success === 'boolean') {
      if (!parsed.success) {
        const msg =
          (typeof parsed.errorMessage === 'string' && parsed.errorMessage !== 'NO-MESSAGE' && parsed.errorMessage) ||
          (typeof parsed.message === 'string' && parsed.message) ||
          (typeof parsed.msg === 'string' && parsed.msg) ||
          (typeof parsed.errorCode === 'string' && parsed.errorCode !== 'NO-ERROR' && parsed.errorCode) ||
          '业务返回 success=false';
        return { bizSuccess: false, bizMessage: String(msg).slice(0, 180) };
      }
      return { bizSuccess: true };
    }
    if (typeof parsed.ok === 'boolean') {
      if (!parsed.ok) {
        const msg =
          (typeof parsed.error === 'string' && parsed.error) ||
          (typeof parsed.message === 'string' && parsed.message) ||
          '业务返回 ok=false';
        return { bizSuccess: false, bizMessage: String(msg).slice(0, 180) };
      }
      return { bizSuccess: true };
    }
  } catch {
    // non-JSON response
  }
  return {};
}

function normalizeTimings(raw?: Record<string, unknown>): ApiCallTimings | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const pick = (k: string): number | undefined => {
    const v = raw[k];
    if (typeof v === 'number' && Number.isFinite(v) && v >= 0) {
      return Number(v.toFixed(1));
    }
    return undefined;
  };
  const timings: ApiCallTimings = {
    dns: pick('dns'),
    connect: pick('connect'),
    ssl: pick('ssl'),
    send: pick('send'),
    wait: pick('wait'),
    receive: pick('receive'),
  };
  if (Object.values(timings).every((v) => v === undefined)) return undefined;
  return timings;
}

function parseTraceApiData(tracePath: string): CachedTraceApiData {
  const stat = fs.statSync(tracePath);
  const cached = traceApiCache.get(tracePath);
  if (cached && cached.mtimeMs === stat.mtimeMs) {
    return cached;
  }

  const zip = new AdmZip(tracePath);
  const entries = zip.getEntries();

  const rawCalls: Array<Omit<RawExtractedApiCall, 'caseSeq' | 'offsetMs'> & { parseOrder: number }> = [];
  const consoleErrors: string[] = [];
  let traceStartWallTime = Number.POSITIVE_INFINITY;

  for (const entry of entries) {
    if (entry.isDirectory) continue;

    if (entry.entryName.endsWith('.network')) {
      const lines = entry.getData().toString('utf8').split('\n');
      for (const line of lines) {
        if (!line || !line.includes('resource-snapshot')) continue;
        try {
          const o = JSON.parse(line) as {
            type?: string;
            snapshot?: {
              startedDateTime?: string;
              time?: number;
              _monotonicTime?: number;
              _apiRequest?: boolean;
              pageref?: string;
              timings?: Record<string, unknown>;
              request?: {
                method?: string;
                url?: string;
                bodySize?: number;
                headers?: Array<{ name?: string; value?: string }>;
                queryString?: Array<{ name?: string; value?: string }>;
                postData?: {
                  mimeType?: string;
                  text?: string;
                  params?: Array<{ name?: string; value?: string }>;
                  _sha1?: string;
                };
              };
              response?: {
                status?: number;
                statusText?: string;
                bodySize?: number;
                headers?: Array<{ name?: string; value?: string }>;
                content?: {
                  size?: number;
                  mimeType?: string;
                  text?: string;
                  encoding?: string;
                  _sha1?: string;
                };
              };
            };
          };
          if (o.type !== 'resource-snapshot' || !o.snapshot) continue;
          const snap = o.snapshot;
          const req = snap.request || {};
          const res = snap.response || {};
          const url = req.url || '';
          const ct = res.content?.mimeType || '';
          const status = Number(res.status || 0);
          if (!isRealBackendApi(url, ct)) continue;

          const pathOnly = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
          const startedAt = snap.startedDateTime || '';
          const parsedTs = startedAt ? Date.parse(startedAt) : Number.NaN;
          const startedTimestampMs = Number.isFinite(parsedTs) ? parsedTs : 0;
          const monotonicTime = typeof snap._monotonicTime === 'number' ? snap._monotonicTime : 0;
          const source: 'browser' | 'api' = snap._apiRequest || !snap.pageref ? 'api' : 'browser';

          const reqBody = extractRequestBody(zip, req.postData);
          const resBody = extractResponseBody(zip, res.content);
          const biz = detectBizStatus(resBody.body);

          rawCalls.push({
            parseOrder: rawCalls.length,
            method: (req.method || 'GET').toUpperCase(),
            path: pathOnly,
            url,
            status,
            statusText: res.statusText || '',
            timeMs: Math.max(0, Math.round(snap.time || 0)),
            startedAt,
            startedTimestampMs,
            monotonicTime,
            source,
            requestMimeType: req.postData?.mimeType,
            responseMimeType: ct || undefined,
            requestSize:
              typeof req.bodySize === 'number' && req.bodySize >= 0
                ? req.bodySize
                : reqBody.body
                ? Buffer.byteLength(reqBody.body, 'utf8')
                : 0,
            responseSize:
              typeof res.content?.size === 'number' && res.content.size >= 0
                ? res.content.size
                : typeof res.bodySize === 'number' && res.bodySize >= 0
                ? res.bodySize
                : resBody.body
                ? Buffer.byteLength(resBody.body, 'utf8')
                : 0,
            queryParams: extractQueryParams(url, req.queryString),
            requestHeaders: sanitizeHeaders(req.headers),
            responseHeaders: sanitizeHeaders(res.headers),
            requestBody: reqBody.body,
            requestBodyTruncated: reqBody.truncated,
            responseBody: resBody.body,
            responseBodyTruncated: resBody.truncated,
            timings: normalizeTimings(snap.timings),
            bizSuccess: biz.bizSuccess,
            bizMessage: biz.bizMessage,
          });
        } catch {
          // ignore malformed line
        }
      }
    } else if (entry.entryName.endsWith('.trace')) {
      const lines = entry.getData().toString('utf8').split('\n');
      for (const line of lines) {
        if (!line) continue;
        if (line.includes('"type":"context-options"') && line.includes('"wallTime"')) {
          try {
            const o = JSON.parse(line) as { type?: string; wallTime?: number };
            if (o.type === 'context-options' && typeof o.wallTime === 'number' && o.wallTime > 0) {
              if (o.wallTime < traceStartWallTime) {
                traceStartWallTime = o.wallTime;
              }
            }
          } catch {
            // ignore
          }
        } else if (line.includes('"type":"console"')) {
          try {
            const o = JSON.parse(line) as {
              type?: string;
              messageType?: string;
              text?: string;
            };
            if (o.type === 'console' && o.messageType === 'error' && o.text) {
              if (consoleErrors.length < 10) {
                consoleErrors.push(o.text.slice(0, 260));
              }
            }
          } catch {
            // ignore
          }
        }
      }
    }
  }

  // Sort strictly in chronological execution order across all .network files in the trace
  rawCalls.sort((a, b) => {
    if (a.startedTimestampMs && b.startedTimestampMs && a.startedTimestampMs !== b.startedTimestampMs) {
      return a.startedTimestampMs - b.startedTimestampMs;
    }
    if (a.monotonicTime && b.monotonicTime && a.monotonicTime !== b.monotonicTime) {
      return a.monotonicTime - b.monotonicTime;
    }
    return a.parseOrder - b.parseOrder;
  });

  const firstCallTs = rawCalls.find((c) => c.startedTimestampMs > 0)?.startedTimestampMs || 0;
  const baseWallTime =
    Number.isFinite(traceStartWallTime) && firstCallTs > 0 && traceStartWallTime <= firstCallTs
      ? traceStartWallTime
      : firstCallTs;

  const calls: RawExtractedApiCall[] = rawCalls.map((c, idx) => ({
    ...c,
    caseSeq: idx + 1,
    offsetMs:
      baseWallTime > 0 && c.startedTimestampMs >= baseWallTime
        ? Math.max(0, Math.round(c.startedTimestampMs - baseWallTime))
        : 0,
  }));

  const data: CachedTraceApiData = {
    mtimeMs: stat.mtimeMs,
    calls,
    consoleErrors,
  };

  traceApiCache.set(tracePath, data);
  if (traceApiCache.size > MAX_AUDIT_CACHE_ENTRIES) {
    const oldestKey = traceApiCache.keys().next().value;
    if (oldestKey) traceApiCache.delete(oldestKey);
  }
  return data;
}

function toSummaryRecord(
  c: RawExtractedApiCall,
  caseId?: string,
  caseTitle?: string
): ApiCallRecord {
  return {
    id: caseId ? `${caseId}::${c.caseSeq}` : `call::${c.caseSeq}`,
    seq: c.caseSeq,
    caseId,
    caseTitle,
    method: c.method,
    path: c.path,
    url: c.url,
    status: c.status,
    timeMs: c.timeMs,
    startedAt: c.startedAt,
    offsetMs: c.offsetMs,
    source: c.source,
  };
}

export function extractCaseAuditFromTrace(
  tracePath?: string,
  caseId?: string,
  caseTitle?: string
): CaseQualityAudit | undefined {
  if (!tracePath || !fs.existsSync(tracePath)) return undefined;
  try {
    const { calls, consoleErrors } = parseTraceApiData(tracePath);
    const apiCalls = calls.map((c) => toSummaryRecord(c, caseId, caseTitle));
    const failedApis = apiCalls.filter((c) => c.status >= 400);

    const totalMs = apiCalls.reduce((acc, a) => acc + a.timeMs, 0);
    const avgApiTimeMs = apiCalls.length > 0 ? Math.round(totalMs / apiCalls.length) : 0;
    const sortedByTime = [...apiCalls].sort((a, b) => b.timeMs - a.timeMs);
    const maxApiTimeMs = sortedByTime[0]?.timeMs || 0;

    // Key write/action APIs (add, save, update, check, delete, export, audit, or non-GET)
    const writeRe = /(?:add|save|create|update|edit|check|audit|delete|remove|submit|export|transfer|order|checkout|login)/i;
    const keyWriteApis: ApiCallRecord[] = [];
    const seenWrite = new Set<string>();
    for (const call of apiCalls) {
      if (call.method === 'GET' && !writeRe.test(call.path)) continue;
      const sig = `${call.method}::${call.path}::${call.status}`;
      if (seenWrite.has(sig)) continue;
      seenWrite.add(sig);
      keyWriteApis.push(call);
      if (keyWriteApis.length >= 12) break;
    }

    return {
      apiCount: apiCalls.length,
      failedApiCount: failedApis.length,
      consoleErrorCount: consoleErrors.length,
      avgApiTimeMs,
      maxApiTimeMs,
      slowestApis: sortedByTime.slice(0, 5),
      keyWriteApis,
      failedApis: failedApis.slice(0, 10),
      consoleErrors,
    };
  } catch {
    return undefined;
  }
}

function isSetupCase(c: RunCaseResult): boolean {
  const proj = (c.projectName || '').toLowerCase();
  const file = (c.file || '').toLowerCase();
  return Boolean(c.businessDoc?.isSetup) || proj.endsWith('-setup') || proj === 'setup' || file.includes('.setup.');
}

export function extractRunApiCalls(
  run: TestRunRecord,
  options?: { caseId?: string; includeSetup?: boolean }
): RunApiCallsResponse {
  let targetCases: RunCaseResult[];
  if (options?.caseId) {
    targetCases = run.cases.filter(
      (c) => c.id === options.caseId || c.caseKey === options.caseId
    );
  } else if (options?.includeSetup) {
    targetCases = run.cases;
  } else {
    const biz = run.cases.filter((c) => !isSetupCase(c));
    targetCases = biz.length > 0 ? biz : run.cases;
  }

  const allCalls: Array<ApiCallDetail & { caseOrder: number; caseSeq: number }> = [];
  const caseSummaries: RunApiCallsResponse['cases'] = [];

  targetCases.forEach((c, caseOrder) => {
    if (!c.tracePath || !fs.existsSync(c.tracePath)) {
      return;
    }
    try {
      const { calls } = parseTraceApiData(c.tracePath);
      if (calls.length === 0) return;
      let failedCount = 0;
      for (const raw of calls) {
        if (raw.status >= 400) failedCount += 1;
        allCalls.push({
          id: `${c.id}::${raw.caseSeq}`,
          seq: raw.caseSeq,
          caseId: c.id,
          caseTitle: c.title,
          method: raw.method,
          path: raw.path,
          url: raw.url,
          status: raw.status,
          statusText: raw.statusText,
          timeMs: raw.timeMs,
          startedAt: raw.startedAt,
          startedTimestampMs: raw.startedTimestampMs,
          offsetMs: raw.offsetMs,
          source: raw.source,
          requestMimeType: raw.requestMimeType,
          responseMimeType: raw.responseMimeType,
          requestSize: raw.requestSize,
          responseSize: raw.responseSize,
          queryParams: raw.queryParams,
          requestHeaders: raw.requestHeaders,
          responseHeaders: raw.responseHeaders,
          requestBody: raw.requestBody,
          requestBodyTruncated: raw.requestBodyTruncated,
          responseBody: raw.responseBody,
          responseBodyTruncated: raw.responseBodyTruncated,
          timings: raw.timings,
          bizSuccess: raw.bizSuccess,
          bizMessage: raw.bizMessage,
          caseOrder,
          caseSeq: raw.caseSeq,
        });
      }
      caseSummaries.push({
        caseId: c.id,
        caseTitle: c.title,
        apiCount: calls.length,
        failedCount,
      });
    } catch {
      // ignore corrupted trace
    }
  });

  // Sort globally in exact chronological order
  allCalls.sort((a, b) => {
    if (a.startedTimestampMs && b.startedTimestampMs && a.startedTimestampMs !== b.startedTimestampMs) {
      return a.startedTimestampMs - b.startedTimestampMs;
    }
    if (a.caseOrder !== b.caseOrder) return a.caseOrder - b.caseOrder;
    return a.caseSeq - b.caseSeq;
  });

  const firstTs = allCalls.find((c) => c.startedTimestampMs > 0)?.startedTimestampMs || 0;
  const multiCase = caseSummaries.length > 1;

  let failedCount = 0;
  let bizFailedCount = 0;
  let totalMs = 0;
  let maxTimeMs = 0;

  const finalCalls: ApiCallDetail[] = allCalls.map((item, idx) => {
    if (item.status >= 400) failedCount += 1;
    if (item.bizSuccess === false) bizFailedCount += 1;
    totalMs += item.timeMs;
    if (item.timeMs > maxTimeMs) maxTimeMs = item.timeMs;

    const { caseOrder: _co, caseSeq: _cs, ...detail } = item;
    return {
      ...detail,
      seq: idx + 1,
      offsetMs:
        multiCase && firstTs > 0 && detail.startedTimestampMs >= firstTs
          ? Math.max(0, Math.round(detail.startedTimestampMs - firstTs))
          : detail.offsetMs,
    };
  });

  return {
    runId: run.id,
    total: finalCalls.length,
    failedCount,
    bizFailedCount,
    avgTimeMs: finalCalls.length > 0 ? Math.round(totalMs / finalCalls.length) : 0,
    maxTimeMs,
    cases: caseSummaries,
    calls: finalCalls,
  };
}

export function extractSmartMilestones(
  runId: string,
  caseId: string,
  tracePath?: string,
  hasDomViewer = true
): CaseMilestoneSnapshot[] {
  if (!tracePath || !fs.existsSync(tracePath)) return [];
  try {
    const tf = getTraceFrames(runId, caseId, tracePath, hasDomViewer);
    if (!tf.snapshots.length || !tf.traceZipUrl) return [];

    // Filter out very early blank/initializing snapshots (keep those after 800ms if enough exist)
    const populated =
      tf.snapshots.filter((s) => s.offsetMs >= 800).length >= 4
        ? tf.snapshots.filter((s) => s.offsetMs >= 800)
        : tf.snapshots;

    // Group by routePath preserving chronological order of first appearance,
    // picking the richest (near-end) snapshot on each distinct business page route!
    const routeOrder: string[] = [];
    const routeSnaps = new Map<string, typeof populated>();
    for (const s of populated) {
      const { routePath } = labelFromFrameUrl(s.frameUrl, 0);
      if (!routeSnaps.has(routePath)) {
        routeOrder.push(routePath);
        routeSnaps.set(routePath, []);
      }
      routeSnaps.get(routePath)!.push(s);
    }

    const chosen: typeof populated = [];
    if (routeOrder.length >= 2) {
      // Pick up to 4 distinct routes (always include first and last route)
      const pickedRoutes =
        routeOrder.length <= 4
          ? routeOrder
          : [
              routeOrder[0],
              routeOrder[Math.floor(routeOrder.length / 3)],
              routeOrder[Math.floor((routeOrder.length * 2) / 3)],
              routeOrder[routeOrder.length - 1],
            ];
      for (const r of pickedRoutes) {
        const list = routeSnaps.get(r) || [];
        if (list.length === 0) continue;
        // Pick ~75% through that page's snapshots so form/table is fully rendered and filled!
        const pickIdx = Math.min(list.length - 1, Math.floor(list.length * 0.75));
        chosen.push(list[pickIdx]);
      }
    } else {
      // Single-page workflow: sample 4 distinct renderKeys across the populated timeline
      const distinct: typeof populated = [];
      let lastKey = '';
      for (const s of populated) {
        if (s.renderKey !== lastKey) {
          distinct.push(s);
          lastKey = s.renderKey;
        }
      }
      const src = distinct.length >= 4 ? distinct : populated;
      const count = Math.min(4, src.length);
      for (let i = 0; i < count; i += 1) {
        const idx = count === 1 ? 0 : Math.round((i * (src.length - 1)) / (count - 1));
        chosen.push(src[idx]);
      }
    }

    const findFallbackFrameUrl = (wallTime: number): string | undefined => {
      if (!tf.frames.length) return undefined;
      let best = tf.frames[0];
      let bestDiff = Math.abs(best.wallTime - wallTime);
      for (const f of tf.frames) {
        const d = Math.abs(f.wallTime - wallTime);
        if (d < bestDiff) {
          best = f;
          bestDiff = d;
        }
      }
      return best.url;
    };

    return chosen.map((s, idx) => {
      const { label, routePath } = labelFromFrameUrl(s.frameUrl, idx);
      return {
        label: `${idx + 1}. ${label}`,
        routePath,
        offsetMs: s.offsetMs,
        snapshotName: s.snapshotName,
        pageId: s.pageId,
        traceZipUrl: tf.traceZipUrl!,
        viewport: s.viewport,
        fallbackImgUrl: findFallbackFrameUrl(s.wallTime),
      };
    });
  } catch {
    return [];
  }
}
