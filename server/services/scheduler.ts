import type { RunCaseTarget, ScheduledJob } from '../../shared/types.js';
import {
  getEnvProfile,
  getPreset,
  getWorkspace,
  getWorkspaceScan,
  listScheduledJobs,
  updateScheduledJob,
} from '../db.js';
import type { PlaywrightRunnerService } from './playwright-runner.js';

function parseCronField(field: string, min: number, max: number): Set<number> | null {
  const out = new Set<number>();
  const parts = field.trim().split(',');
  for (const partRaw of parts) {
    const part = partRaw.trim();
    if (!part) return null;
    const [rangePart, stepPart] = part.split('/');
    const step = stepPart !== undefined ? Number(stepPart) : 1;
    if (!Number.isInteger(step) || step <= 0) return null;

    if (rangePart === '*') {
      for (let v = min; v <= max; v += step) out.add(v);
      continue;
    }

    if (rangePart.includes('-')) {
      const [startStr, endStr] = rangePart.split('-');
      const start = Number(startStr);
      const end = Number(endStr);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < min || end > max || start > end) {
        return null;
      }
      for (let v = start; v <= end; v += step) out.add(v);
      continue;
    }

    const single = Number(rangePart);
    if (!Number.isInteger(single) || single < min || single > max) return null;
    if (stepPart !== undefined) {
      for (let v = single; v <= max; v += step) out.add(v);
    } else {
      out.add(single);
    }
  }
  return out.size > 0 ? out : null;
}

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
}

export function parseCronExpr(expr: string): ParsedCron | null {
  const fields = (expr || '').trim().split(/\s+/);
  if (fields.length !== 5) return null;
  const minutes = parseCronField(fields[0], 0, 59);
  const hours = parseCronField(fields[1], 0, 23);
  const daysOfMonth = parseCronField(fields[2], 1, 31);
  const months = parseCronField(fields[3], 1, 12);
  const rawDow = parseCronField(fields[4], 0, 7);
  if (!minutes || !hours || !daysOfMonth || !months || !rawDow) return null;

  const daysOfWeek = new Set<number>();
  for (const d of rawDow) {
    daysOfWeek.add(d === 7 ? 0 : d);
  }
  return { minutes, hours, daysOfMonth, months, daysOfWeek };
}

export function validateCronExpr(expr: string): boolean {
  return parseCronExpr(expr) !== null;
}

export function matchesCronAt(expr: string, date: Date): boolean {
  const parsed = parseCronExpr(expr);
  if (!parsed) return false;
  return (
    parsed.minutes.has(date.getMinutes()) &&
    parsed.hours.has(date.getHours()) &&
    parsed.daysOfMonth.has(date.getDate()) &&
    parsed.months.has(date.getMonth() + 1) &&
    parsed.daysOfWeek.has(date.getDay())
  );
}

export function computeNextRunAt(expr: string, fromDate = new Date()): string | null {
  const parsed = parseCronExpr(expr);
  if (!parsed) return null;

  const cursor = new Date(fromDate.getTime());
  cursor.setSeconds(0, 0);
  cursor.setMinutes(cursor.getMinutes() + 1);

  // Search up to 366 days ahead
  const maxSteps = 366 * 24 * 60;
  for (let i = 0; i < maxSteps; i += 1) {
    if (
      parsed.months.has(cursor.getMonth() + 1) &&
      parsed.daysOfMonth.has(cursor.getDate()) &&
      parsed.daysOfWeek.has(cursor.getDay()) &&
      parsed.hours.has(cursor.getHours()) &&
      parsed.minutes.has(cursor.getMinutes())
    ) {
      return cursor.toISOString();
    }
    cursor.setMinutes(cursor.getMinutes() + 1);
  }
  return null;
}

export class CronSchedulerService {
  private timer: NodeJS.Timeout | null = null;
  private lastTriggeredMinuteByJob = new Map<string, string>();
  private runner: PlaywrightRunnerService;

  constructor(runner: PlaywrightRunnerService) {
    this.runner = runner;
  }

  start(): void {
    if (this.timer) return;
    // Check every 20 seconds so we never miss a minute boundary
    this.timer = setInterval(() => {
      this.tick().catch(() => {});
    }, 20000);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  async triggerJobNow(job: ScheduledJob, triggeredBy = '定时巡检'): Promise<{ runId: string }> {
    const ws = await getWorkspace(job.workspaceId);
    if (!ws) throw new Error('所属项目不存在');
    const preset = await getPreset(job.presetId);
    if (!preset) throw new Error('关联的测试套餐不存在');
    const scan = await getWorkspaceScan(ws.id);
    if (!scan || scan.cases.length === 0) {
      throw new Error('项目尚未扫描用例，请先扫描一次项目用例');
    }

    const keySet = new Set(preset.caseKeys);
    const targets: RunCaseTarget[] = scan.cases
      .filter((c) => keySet.has(c.caseKey))
      .map((c) => ({
        id: c.id,
        caseKey: c.caseKey,
        projectName: c.projectName,
        file: c.file,
        ...(c.sourceFile ? { sourceFile: c.sourceFile } : {}),
        line: c.line,
        title: c.title,
        suitePath: c.suitePath,
      }));

    if (targets.length === 0) {
      throw new Error('关联的测试套餐在当前扫描结果中未匹配到任何用例');
    }

    const envProfile = job.envProfileId ? await getEnvProfile(job.envProfileId) : null;
    const run = await this.runner.startRun(
      ws,
      {
        headed: job.headed,
        slowMo: 0,
        traceMode: job.traceMode,
        workers: job.workers,
        retries: job.retries,
        envProfileId: envProfile?.id,
        envProfileName: envProfile?.name,
        targets,
        label: `[定时] ${job.name}`,
      },
      {
        triggeredBy,
        triggerSource: 'schedule',
        envProfile: envProfile || undefined,
        explicitWebhookId: job.webhookId,
        scheduledJobId: job.id,
      }
    );

    const now = new Date();
    await updateScheduledJob(job.id, {
      lastRunAt: now.toISOString(),
      lastRunId: run.id,
      lastStatus: run.status,
      nextRunAt: computeNextRunAt(job.cronExpr, now),
    });

    return { runId: run.id };
  }

  private async tick(): Promise<void> {
    const now = new Date();
    const minuteKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}-${now.getHours()}-${now.getMinutes()}`;
    const jobs = await listScheduledJobs();

    for (const job of jobs) {
      if (!job.enabled) continue;
      if (this.lastTriggeredMinuteByJob.get(job.id) === minuteKey) continue;
      if (!matchesCronAt(job.cronExpr, now)) continue;

      this.lastTriggeredMinuteByJob.set(job.id, minuteKey);
      try {
        await this.triggerJobNow(job, `定时任务(${job.name})`);
      } catch (err) {
        console.error(`[Scheduler] 定时任务「${job.name}」触发失败:`, (err as Error).message);
      }
    }
  }
}
