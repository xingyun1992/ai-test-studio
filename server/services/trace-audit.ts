import fs from 'node:fs';
import AdmZip from 'adm-zip';
import type {
  ApiCallRecord,
  CaseMilestoneSnapshot,
  CaseQualityAudit,
} from '../../shared/types.js';
import { getTraceFrames } from './trace-frames.js';

const STATIC_EXT_RE = /\.(?:js|mjs|cjs|ts|tsx|jsx|css|scss|less|png|jpe?g|gif|svg|webp|ico|woff2?|ttf|eot|map|html)(?:\?|$)/i;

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

export function extractCaseAuditFromTrace(tracePath?: string): CaseQualityAudit | undefined {
  if (!tracePath || !fs.existsSync(tracePath)) return undefined;
  try {
    const zip = new AdmZip(tracePath);
    const entries = zip.getEntries();

    const apiCalls: ApiCallRecord[] = [];
    const failedApis: ApiCallRecord[] = [];
    const consoleErrors: string[] = [];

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
                time?: number;
                request?: { method?: string; url?: string };
                response?: { status?: number; content?: { mimeType?: string } };
              };
            };
            if (o.type !== 'resource-snapshot' || !o.snapshot) continue;
            const req = o.snapshot.request || {};
            const res = o.snapshot.response || {};
            const url = req.url || '';
            const ct = res.content?.mimeType || '';
            const status = Number(res.status || 0);
            if (!isRealBackendApi(url, ct)) continue;

            const pathOnly = url.replace(/^https?:\/\/[^/]+/, '').split('?')[0];
            const rec: ApiCallRecord = {
              method: (req.method || 'GET').toUpperCase(),
              path: pathOnly,
              status,
              timeMs: Math.max(0, Math.round(o.snapshot.time || 0)),
            };
            apiCalls.push(rec);
            if (status >= 400) failedApis.push(rec);
          } catch {
            // ignore malformed line
          }
        }
      } else if (entry.entryName.endsWith('.trace')) {
        const lines = entry.getData().toString('utf8').split('\n');
        for (const line of lines) {
          if (!line || !line.includes('"type":"console"')) continue;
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
