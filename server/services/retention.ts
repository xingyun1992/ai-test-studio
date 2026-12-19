import fs from 'node:fs';
import path from 'node:path';
import type { DiskUsageSummary, RetentionPolicy } from '../../shared/types.js';
import {
  getRetentionPolicy,
  listRuns,
  markRunArtifactsCleaned,
  RUNS_DIR,
  saveRetentionPolicy,
} from '../db.js';

function getDirSizeBytes(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let total = 0;
  try {
    const entries = fs.readdirSync(dirPath, { withFileTypes: true });
    for (const e of entries) {
      const full = path.join(dirPath, e.name);
      if (e.isDirectory()) {
        total += getDirSizeBytes(full);
      } else if (e.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore race
        }
      }
    }
  } catch {
    // ignore
  }
  return total;
}

export async function getDiskUsageSummary(): Promise<DiskUsageSummary> {
  const [policy, runs] = await Promise.all([getRetentionPolicy(), listRuns(undefined, 500)]);
  const runMap = new Map(runs.map((r) => [r.id, r]));

  let totalBytes = 0;
  let runCountOnDisk = 0;
  const diskEntries: Array<{
    runId: string;
    workspaceName: string;
    startedAt: string;
    bytes: number;
    label?: string;
  }> = [];

  if (fs.existsSync(RUNS_DIR)) {
    const dirs = fs.readdirSync(RUNS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
    for (const d of dirs) {
      const bytes = getDirSizeBytes(path.join(RUNS_DIR, d.name));
      if (bytes <= 0) continue;
      totalBytes += bytes;
      runCountOnDisk += 1;
      const meta = runMap.get(d.name);
      diskEntries.push({
        runId: d.name,
        workspaceName: meta?.workspaceName || '已删除项目',
        startedAt: meta?.startedAt || '',
        bytes,
        label: meta?.label,
      });
    }
  }

  diskEntries.sort((a, b) => b.bytes - a.bytes);
  const cleanedRunsCount = runs.filter((r) => Boolean(r.artifactsCleanedAt)).length;

  return {
    totalBytes,
    runCountOnDisk,
    cleanedRunsCount,
    topRuns: diskEntries.slice(0, 10),
    policy,
  };
}

/**
 * Cleans heavy disk artifacts (trace.zip, screenshots, hd-snapshots, events*.ndjson) for runs
 * exceeding retentionDays while preserving at least `keepRecentRuns` newest runs per workspace
 * and keeping all SQL report/summary rows intact.
 */
export async function runRetentionCleanup(
  overridePolicy?: Partial<RetentionPolicy>
): Promise<{ cleanedRuns: number; freedBytes: number; policy: RetentionPolicy }> {
  const current = await getRetentionPolicy();
  const effective: RetentionPolicy = {
    ...current,
    ...(overridePolicy || {}),
  };

  const runs = await listRuns(undefined, 500);
  const cutoffMs = Date.now() - effective.retentionDays * 24 * 60 * 60 * 1000;

  // Group completed runs per workspace sorted newest -> oldest
  const byWs = new Map<string, typeof runs>();
  for (const r of runs) {
    if (r.status === 'running' || r.status === 'queued') continue;
    const list = byWs.get(r.workspaceId) || [];
    list.push(r);
    byWs.set(r.workspaceId, list);
  }

  let cleanedRuns = 0;
  let freedBytes = 0;
  const nowIso = new Date().toISOString();

  for (const [, wsRuns] of byWs.entries()) {
    wsRuns.sort((a, b) => new Date(b.startedAt).getTime() - new Date(a.startedAt).getTime());
    wsRuns.forEach((r, idx) => {
      if (idx < effective.keepRecentRuns) return;
      const startedMs = new Date(r.startedAt).getTime();
      if (startedMs > cutoffMs) return;

      const runDir = path.join(RUNS_DIR, path.basename(r.id));
      if (!fs.existsSync(runDir)) return;
      const bytes = getDirSizeBytes(runDir);
      try {
        fs.rmSync(runDir, { recursive: true, force: true });
        freedBytes += bytes;
        cleanedRuns += 1;
        void markRunArtifactsCleaned(r.id, nowIso);
      } catch {
        // ignore
      }
    });
  }

  // Also clean orphaned run dirs not present in DB
  if (fs.existsSync(RUNS_DIR)) {
    const knownIds = new Set(runs.map((r) => r.id));
    for (const d of fs.readdirSync(RUNS_DIR, { withFileTypes: true })) {
      if (!d.isDirectory() || knownIds.has(d.name)) continue;
      const full = path.join(RUNS_DIR, d.name);
      const stat = fs.statSync(full);
      if (stat.mtimeMs < cutoffMs) {
        const bytes = getDirSizeBytes(full);
        try {
          fs.rmSync(full, { recursive: true, force: true });
          freedBytes += bytes;
          cleanedRuns += 1;
        } catch {
          // ignore
        }
      }
    }
  }

  const saved = await saveRetentionPolicy({
    ...effective,
    lastCleanedAt: nowIso,
    lastFreedBytes: freedBytes,
  });

  return { cleanedRuns, freedBytes, policy: saved };
}

export function startAutoRetentionScheduler(): NodeJS.Timeout {
  const SIX_HOURS = 6 * 60 * 60 * 1000;
  return setInterval(() => {
    getRetentionPolicy()
      .then((p) => {
        if (p.autoCleanEnabled) {
          return runRetentionCleanup(p);
        }
        return undefined;
      })
      .catch(() => {});
  }, SIX_HOURS);
}
