import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type {
  ApiCallRecord,
  CaseMilestoneSnapshot,
  RunCaseResult,
  TestRunRecord,
} from '../../shared/types.js';
import { isBenignStepError } from '../../shared/step-noise.js';
import { RUNS_DIR } from '../db.js';
import { formatDuration } from './conclusion-builder.js';
import { getTraceFrameBuffer } from './trace-frames.js';

const require = createRequire(import.meta.url);

function escHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function statusLabel(status: RunCaseResult['status']): string {
  switch (status) {
    case 'passed':
      return '通过';
    case 'failed':
      return '失败';
    case 'timedOut':
      return '超时';
    case 'skipped':
      return '跳过';
    case 'interrupted':
      return '已中止';
    case 'running':
      return '执行中';
    default:
      return '等待中';
  }
}

function imageToDataUri(filePath: string): string | null {
  try {
    if (filePath.startsWith('trace::')) {
      const rest = filePath.slice('trace::'.length);
      const sepIdx = rest.lastIndexOf('::');
      if (sepIdx === -1) return null;
      const tracePath = rest.slice(0, sepIdx);
      const sha1 = rest.slice(sepIdx + 2);
      const buf = getTraceFrameBuffer(tracePath, sha1);
      if (!buf) return null;
      const ext = path.extname(sha1).toLowerCase();
      const mime = ext === '.png' ? 'image/png' : 'image/jpeg';
      return `data:${mime};base64,${buf.toString('base64')}`;
    }
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const mime =
      ext === '.png'
        ? 'image/png'
        : ext === '.webp'
        ? 'image/webp'
        : 'image/jpeg';
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

/**
 * Renders 1440×900 HD milestone screenshots via local headless Chromium (cached on disk per run),
 * so exported offline HTML reports have crystal-clear vector-rendered screenshots instead of blurry 800×500 JPEGs!
 */
async function ensureHdMilestoneImages(
  run: TestRunRecord,
  workspaceRoot?: string,
  localBaseUrl?: string
): Promise<Map<string, string>> {
  const resultMap = new Map<string, string>(); // key: `${caseId}::${snapshotName}` -> dataUri
  if (!workspaceRoot || !localBaseUrl) return resultMap;

  const businessCases = run.cases.filter((c) => !c.businessDoc?.isSetup);
  const targetCases = businessCases.length > 0 ? businessCases : run.cases;
  const tasks: Array<{ caseId: string; m: CaseMilestoneSnapshot; cacheFile: string; key: string }> = [];

  const cacheDir = path.join(RUNS_DIR, run.id, 'hd-snapshots');
  fs.mkdirSync(cacheDir, { recursive: true });

  for (const c of targetCases.slice(0, 12)) {
    const milestones = c.businessDoc?.milestones || [];
    for (const m of milestones.slice(0, 4)) {
      const safeName = `${c.id.slice(0, 14)}-${m.snapshotName}`.replace(/[^a-zA-Z0-9_-]/g, '_');
      const cacheFile = path.join(cacheDir, `${safeName}.jpg`);
      const key = `${c.id}::${m.snapshotName}`;
      if (fs.existsSync(cacheFile)) {
        const uri = imageToDataUri(cacheFile);
        if (uri) {
          resultMap.set(key, uri);
          continue;
        }
      }
      tasks.push({ caseId: c.id, m, cacheFile, key });
    }
  }

  if (tasks.length === 0) return resultMap;

  const pwCorePath = path.join(workspaceRoot, 'node_modules', 'playwright-core');
  if (!fs.existsSync(pwCorePath)) return resultMap;

  interface MinimalPage {
    goto: (url: string, opts?: { waitUntil?: string; timeout?: number }) => Promise<void>;
    evaluate: <T>(fn: (arg: unknown) => T, arg?: unknown) => Promise<T>;
    waitForTimeout: (ms: number) => Promise<void>;
    screenshot: (opts: { path: string; type: 'jpeg'; quality: number }) => Promise<Buffer>;
  }
  interface MinimalBrowser {
    close: () => Promise<void>;
    newPage: (opts: { viewport: { width: number; height: number } }) => Promise<MinimalPage>;
  }

  let browser: MinimalBrowser | null = null;
  try {
    const pwCore = require(pwCorePath) as {
      chromium: {
        launch: (opts: { headless: boolean }) => Promise<MinimalBrowser>;
      };
    };

    browser = await pwCore.chromium.launch({ headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });

    // Initialize SW once via studio-host.html
    await page.goto(`${localBaseUrl}/pw-trace/studio-host.html`, {
      waitUntil: 'networkidle',
      timeout: 15_000,
    });
    await page.waitForTimeout(400);

    const loadedTraces = new Set<string>();
    for (const task of tasks) {
      const absTrace = `${localBaseUrl}${task.m.traceZipUrl}`;
      if (!loadedTraces.has(absTrace)) {
        await page.evaluate(async (traceUrl) => {
          const qs = new URLSearchParams();
          qs.set('trace', String(traceUrl));
          await fetch('/pw-trace/contexts?' + qs.toString());
        }, absTrace);
        loadedTraces.add(absTrace);
      }

      const qs = new URLSearchParams();
      qs.set('trace', absTrace);
      qs.set('name', task.m.snapshotName);
      const snapUrl = `${localBaseUrl}/pw-trace/snapshot/${task.m.pageId}?${qs.toString()}`;
      await page.goto(snapUrl, { waitUntil: 'load', timeout: 10_000 }).catch(() => {});
      await page.waitForTimeout(180);

      const buf = await page.screenshot({
        path: task.cacheFile,
        type: 'jpeg',
        quality: 90,
      });
      resultMap.set(task.key, `data:image/jpeg;base64,${buf.toString('base64')}`);
    }
  } catch {
    // gracefully fall back to screencast frames if headless capture fails
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
  }

  return resultMap;
}

export function exportRunAsMarkdown(run: TestRunRecord): string {
  const s = run.summary;
  const started = new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false });
  const businessCases = run.cases.filter((c) => !c.businessDoc?.isSetup);
  const displayBiz = businessCases.length > 0 ? businessCases : run.cases;

  let apiCount = 0;
  let failedApiCount = 0;
  let consoleErrs = 0;
  const allSlow: ApiCallRecord[] = [];
  for (const c of displayBiz) {
    const a = c.businessDoc?.audit;
    if (!a) continue;
    apiCount += a.apiCount;
    failedApiCount += a.failedApiCount;
    consoleErrs += a.consoleErrorCount;
    allSlow.push(...a.slowestApis);
  }
  allSlow.sort((a, b) => b.timeMs - a.timeMs);

  const lines: string[] = [
    `# ${run.workspaceName} — 自动化测试验收报告`,
    '',
    `- **执行时间**：${started}`,
    `- **配置文件**：\`${run.configFile}\``,
    `- **业务用例结果**：总计 **${displayBiz.length}** 条 | 通过 **${displayBiz.filter((c) => c.status === 'passed').length}** | 失败 **${displayBiz.filter((c) => c.status === 'failed' || c.status === 'timedOut').length}** | 总耗时 **${formatDuration(s.durationMs)}**`,
    `- **灰盒质量审计**：捕获后端接口 **${apiCount}** 次 | 异常接口 **${failedApiCount}** 个 | 前端 Console 报错 **${consoleErrs}** 个`,
    s.newFailures > 0 ? `- **回归预警**：较上次新增失败 **${s.newFailures}** 条` : '',
    '',
    '## 一、自动测试结论',
    '',
    ...s.conclusionText.split('\n').map((l) => `> ${l}`),
    '',
  ].filter((x) => x !== undefined);

  if (allSlow.length > 0) {
    lines.push('## 二、接口性能观测（最慢 Top 5）', '');
    lines.push('| 方法 | 接口路径 | 状态码 | 耗时 |', '| :---: | :--- | :---: | :---: |');
    for (const a of allSlow.slice(0, 5)) {
      lines.push(`| ${a.method} | \`${a.path}\` | ${a.status} | ${a.timeMs}ms |`);
    }
    lines.push('');
  }

  lines.push('## 三、逐条业务用例报告', '');

  for (const c of displayBiz) {
    const icon = c.status === 'passed' ? '✅' : c.status === 'failed' || c.status === 'timedOut' ? '❌' : '⚪';
    const newTag = c.isNewFailure ? ' `【新增失败】`' : '';
    const doc = c.businessDoc;
    lines.push(`### ${icon} ${c.title}${newTag}`);
    lines.push(
      `- **状态**：${statusLabel(c.status)} | **耗时**：${formatDuration(c.durationMs)} | **模块**：${doc?.featureName || c.projectName || '默认项目'} | **文件**：\`${c.file}:${c.line}\``
    );

    if (doc?.goal) lines.push(`- **测试目标**：${doc.goal}`);
    if (doc?.objectives?.length) {
      lines.push(`- **验收标准**：${doc.objectives.map((o, i) => `${i + 1}. ${o}`).join('；')}`);
    }
    if (doc?.flowSteps?.length) {
      lines.push(`- **完整业务流程**：${doc.flowSteps.map((st, i) => `${i + 1}.${st}`).join(' → ')}`);
    }
    if (doc?.verifiedChecks?.length) {
      lines.push(
        `- **核心检查点**：${doc.verifiedChecks
          .map((ck) => `${ck.status === 'passed' ? '✔' : '✖'}${ck.text}`)
          .join('；')}`
      );
    }
    if (doc?.audit?.keyWriteApis?.length) {
      lines.push('', '**关键业务接口链路**：');
      for (const api of doc.audit.keyWriteApis) {
        lines.push(`- \`${api.method} ${api.path}\` → HTTP ${api.status} (${api.timeMs}ms)`);
      }
    }
    if (c.friendlyError || c.errorMessage) {
      lines.push('', '**失败原因**：', '```text', c.friendlyError || c.errorMessage || '', '```');
    }
    lines.push('');
  }

  return lines.join('\n');
}

export async function exportRunAsHtml(
  run: TestRunRecord,
  opts?: { workspaceRoot?: string; localBaseUrl?: string }
): Promise<string> {
  const s = run.summary;
  const started = new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false });

  const setupCases = run.cases.filter((c) => c.businessDoc?.isSetup);
  const bizRaw = run.cases.filter((c) => !c.businessDoc?.isSetup);
  const businessCases = bizRaw.length > 0 ? bizRaw : run.cases;
  const passed = businessCases.filter((c) => c.status === 'passed').length;
  const failed = businessCases.filter((c) => c.status === 'failed' || c.status === 'timedOut').length;
  const passRate = passed + failed > 0 ? Number(((passed / (passed + failed)) * 100).toFixed(1)) : 0;

  let apiCount = 0;
  let failedApiCount = 0;
  let consoleErrorCount = 0;
  let weightedTimeSum = 0;
  let maxApiTimeMs = 0;
  const allSlow: ApiCallRecord[] = [];

  for (const c of businessCases) {
    const a = c.businessDoc?.audit;
    if (!a) continue;
    apiCount += a.apiCount;
    failedApiCount += a.failedApiCount;
    consoleErrorCount += a.consoleErrorCount;
    weightedTimeSum += a.avgApiTimeMs * a.apiCount;
    if (a.maxApiTimeMs > maxApiTimeMs) maxApiTimeMs = a.maxApiTimeMs;
    allSlow.push(...a.slowestApis);
  }
  const avgApiTimeMs = apiCount > 0 ? Math.round(weightedTimeSum / apiCount) : 0;
  allSlow.sort((a, b) => b.timeMs - a.timeMs);

  // Render crisp 1440×900 HD milestone screenshots via local Chromium (cached on disk)
  const hdImageMap = await ensureHdMilestoneImages(run, opts?.workspaceRoot, opts?.localBaseUrl);

  const gatePassed = failed === 0 && failedApiCount === 0 && consoleErrorCount === 0;

  const slowApiRows = allSlow
    .slice(0, 5)
    .map(
      (a) => `<tr>
      <td><span class="method">${escHtml(a.method)}</span></td>
      <td><code>${escHtml(a.path)}</code></td>
      <td class="${a.status >= 400 ? 'num-fail' : 'num-pass'}">${a.status}</td>
      <td class="${a.timeMs > 500 ? 'num-warn' : ''}">${a.timeMs}ms</td>
    </tr>`
    )
    .join('\n');

  const caseCards = businessCases
    .map((c) => {
      const isFail = c.status === 'failed' || c.status === 'timedOut';
      const badgeClass = c.status === 'passed' ? 'pass' : isFail ? 'fail' : 'muted';
      const doc = c.businessDoc;
      const audit = doc?.audit;
      const milestones = doc?.milestones || [];

      const topSteps = c.steps.filter(
        (st) =>
          !st.parentId &&
          st.category !== 'hook' &&
          !isBenignStepError(st, c.steps, c.status, c.errorMessage)
      );
      const stepListHtml =
        topSteps.length > 0
          ? `<ol class="steps">${topSteps
              .map(
                (st) =>
                  `<li class="step-${st.status}"><span>${escHtml(st.displayTitle)}</span><em>${formatDuration(st.durationMs)}</em></li>`
              )
              .join('')}</ol>`
          : '<div class="empty-note">无详细步骤记录</div>';

      // Prefer 1440×900 HD milestone images, then native PNG attachments, then fallback frames
      const hdShotsHtml = milestones
        .map((m) => {
          const uri = hdImageMap.get(`${c.id}::${m.snapshotName}`);
          if (!uri) return '';
          return `<figure class="shot">
            <img src="${uri}" alt="${escHtml(m.label)}" />
            <figcaption><strong>${escHtml(m.label)}</strong><span>${(m.offsetMs / 1000).toFixed(1)}s · 1440×900 高清</span></figcaption>
          </figure>`;
        })
        .filter(Boolean)
        .join('');

      const fallbackShotsHtml =
        !hdShotsHtml
          ? c.screenshots
              .slice(0, 4)
              .map((sc) => {
                const uri = imageToDataUri(sc.filePath);
                if (!uri) return '';
                return `<figure class="shot"><img src="${uri}" alt="${escHtml(sc.label)}" /><figcaption><strong>${escHtml(sc.label)}</strong></figcaption></figure>`;
              })
              .filter(Boolean)
              .join('')
          : '';

      const shotsHtml = hdShotsHtml || fallbackShotsHtml;

      const writeApiTableHtml =
        audit && audit.keyWriteApis.length > 0
          ? `<div class="section-sub">关键业务接口链路（共 ${audit.apiCount} 次接口请求，异常 ${audit.failedApiCount} 个）</div>
            <table>
              <thead><tr><th>方法</th><th>接口路径</th><th>状态码</th><th>耗时</th></tr></thead>
              <tbody>${audit.keyWriteApis
                .map(
                  (a) =>
                    `<tr><td><span class="method">${escHtml(a.method)}</span></td><td><code>${escHtml(a.path)}</code></td><td class="${a.status >= 400 ? 'num-fail' : 'num-pass'}">${a.status}</td><td class="${a.timeMs > 500 ? 'num-warn' : ''}">${a.timeMs}ms</td></tr>`
                )
                .join('')}</tbody>
            </table>`
          : '';

      return `<section class="case-card ${isFail ? 'case-fail' : ''}">
        <div class="case-head">
          <div class="case-title-wrap">
            <span class="badge ${badgeClass}">${statusLabel(c.status)}</span>
            ${doc?.featureName ? `<span class="badge info">${escHtml(doc.featureName)}</span>` : ''}
            ${c.isNewFailure ? '<span class="badge fail">较上次新增失败</span>' : ''}
            <h3>${escHtml(c.title)}</h3>
          </div>
          <span class="case-meta">${escHtml(c.file)}:${c.line} · 耗时 ${formatDuration(c.durationMs)}</span>
        </div>
        <div class="case-body">
          <div class="two-col">
            <div class="sub-box">
              <div class="sub-box-title">测试目标与验收标准</div>
              <p>${escHtml(doc?.goal || '')}</p>
              ${
                doc?.objectives?.length
                  ? `<ol class="obj-list">${doc.objectives.map((o) => `<li>${escHtml(o)}</li>`).join('')}</ol>`
                  : ''
              }
            </div>
            <div class="sub-box">
              <div class="sub-box-title">业务执行流程（${doc?.flowSteps?.length || 0} 步）</div>
              ${
                doc?.flowSteps?.length
                  ? `<ol class="flow-list">${doc.flowSteps.map((st) => `<li>${escHtml(st)}</li>`).join('')}</ol>`
                  : '<p class="empty-note">见下方步骤明细</p>'
              }
            </div>
          </div>

          ${
            doc?.verifiedChecks?.length
              ? `<div class="section-sub">实际验证业务检查点（${doc.verifiedChecks.length} 项）</div>
                 <div class="checks">${doc.verifiedChecks
                   .map(
                     (ck) =>
                       `<span class="check-chip ${ck.status === 'failed' ? 'check-fail' : ''}">${ck.status === 'passed' ? '✔' : '✖'} ${escHtml(ck.text)}</span>`
                   )
                   .join('')}</div>`
              : ''
          }

          ${
            c.friendlyError || c.errorMessage
              ? `<div class="error-box"><strong>失败摘要：</strong>${escHtml(c.friendlyError || '')}<pre>${escHtml((c.errorMessage || '').slice(0, 1200))}</pre></div>`
              : ''
          }

          ${writeApiTableHtml}

          ${shotsHtml ? `<div class="section-sub">关键业务节点高清画面（1440×900）</div><div class="shots-grid">${shotsHtml}</div>` : ''}

          <details class="steps-collapse">
            <summary>展开完整中文执行步骤明细（${topSteps.length} 步）</summary>
            ${stepListHtml}
          </details>
        </div>
      </section>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${escHtml(run.workspaceName)} - 自动化测试验收报告</title>
<style>
  * { box-sizing: border-box; }
  body {
    margin: 0; padding: 28px;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
    background: #0b1120; color: #e2e8f0; line-height: 1.6;
  }
  .container { max-width: 1200px; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; border-bottom: 1px solid #334155; padding-bottom: 16px; margin-bottom: 20px; flex-wrap: wrap; }
  .header h1 { margin: 0; font-size: 22px; color: #f8fafc; }
  .header .sub { font-size: 12.5px; color: #94a3b8; margin-top: 6px; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 12px; margin-bottom: 18px; }
  .kpi { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 14px 16px; }
  .kpi-label { font-size: 12px; color: #94a3b8; }
  .kpi-val { font-size: 24px; font-weight: 700; margin-top: 4px; color: #f8fafc; }
  .kpi-sub { font-size: 12px; color: #94a3b8; margin-top: 2px; }
  .num-pass { color: #34d399; font-weight: 600; }
  .num-fail { color: #f87171; font-weight: 600; }
  .num-warn { color: #fbbf24; font-weight: 600; }
  .panel { background: #1e293b; border: 1px solid #334155; border-radius: 10px; padding: 18px; margin-bottom: 18px; }
  .panel h2 { margin: 0 0 12px; font-size: 15px; color: #f8fafc; }
  .conclusion { white-space: pre-line; background: #0f172a; border-left: 4px solid #3b82f6; padding: 12px 14px; border-radius: 6px; font-size: 13.5px; }
  .setup-strip { background: #1e293b; border: 1px solid #334155; border-radius: 8px; padding: 10px 14px; margin-bottom: 18px; font-size: 12.5px; color: #cbd5e1; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { padding: 8px 10px; border-bottom: 1px solid #334155; text-align: left; }
  th { color: #94a3b8; background: #0f172a; }
  code { background: #0f172a; padding: 2px 6px; border-radius: 4px; font-size: 11.5px; color: #cbd5e1; word-break: break-all; }
  .method { display: inline-block; padding: 1px 6px; border-radius: 4px; background: rgba(59,130,246,.2); color: #93c5fd; font-weight: 600; font-size: 11px; }
  .badge { display: inline-block; padding: 2px 9px; border-radius: 99px; font-size: 11px; font-weight: 600; }
  .badge.pass { background: rgba(52, 211, 153, .16); color: #34d399; }
  .badge.fail { background: rgba(248, 113, 113, .18); color: #f87171; }
  .badge.info { background: rgba(59, 130, 246, .18); color: #93c5fd; }
  .badge.muted { background: rgba(148, 163, 184, .18); color: #94a3b8; }
  .case-card { background: #1e293b; border: 1px solid #334155; border-radius: 12px; margin-bottom: 18px; overflow: hidden; }
  .case-card.case-fail { border-color: rgba(248, 113, 113, .6); }
  .case-head { padding: 14px 18px; background: #162033; border-bottom: 1px solid #334155; display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
  .case-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .case-title-wrap h3 { margin: 0; font-size: 15px; color: #f8fafc; }
  .case-meta { font-size: 12px; color: #94a3b8; font-family: monospace; }
  .case-body { padding: 16px 18px; }
  .two-col { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 12px; margin-bottom: 14px; }
  .sub-box { background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 12px 14px; font-size: 13px; }
  .sub-box-title { font-weight: 700; color: #f8fafc; margin-bottom: 6px; font-size: 13px; }
  .sub-box p { margin: 0; color: #cbd5e1; }
  .obj-list, .flow-list { margin: 8px 0 0; padding-left: 18px; color: #cbd5e1; font-size: 12.5px; }
  .obj-list li, .flow-list li { margin-bottom: 4px; }
  .checks { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  .check-chip { font-size: 12px; background: rgba(52, 211, 153, .12); color: #6ee7b7; border: 1px solid rgba(52, 211, 153, .3); border-radius: 6px; padding: 3px 8px; }
  .check-chip.check-fail { background: rgba(248, 113, 113, .15); color: #fca5a5; border-color: rgba(248, 113, 113, .4); }
  .error-box { margin: 12px 0; background: rgba(248, 113, 113, .1); border: 1px solid rgba(248, 113, 113, .35); border-radius: 8px; padding: 10px 12px; color: #fca5a5; font-size: 13px; }
  .error-box pre { margin: 8px 0 0; white-space: pre-wrap; word-break: break-word; font-size: 12px; color: #fecaca; }
  .section-sub { font-size: 12.5px; font-weight: 700; color: #cbd5e1; margin: 16px 0 8px; }
  .shots-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(460px, 1fr)); gap: 14px; margin-bottom: 12px; }
  .shot { margin: 0; background: #0f172a; border: 1px solid #334155; border-radius: 8px; overflow: hidden; }
  .shot img { width: 100%; display: block; background: #ffffff; }
  .shot figcaption { padding: 8px 12px; font-size: 12px; color: #cbd5e1; display: flex; justify-content: space-between; align-items: center; }
  .shot figcaption span { color: #94a3b8; font-family: monospace; font-size: 11px; }
  .steps-collapse { margin-top: 12px; background: #0f172a; border: 1px solid #334155; border-radius: 8px; padding: 10px 14px; }
  .steps-collapse summary { cursor: pointer; font-size: 12.5px; font-weight: 600; color: #93c5fd; }
  .steps { margin: 10px 0 0; padding-left: 20px; font-size: 12.5px; }
  .steps li { padding: 4px 0; display: flex; justify-content: space-between; gap: 12px; border-bottom: 1px dashed rgba(148,163,184,.15); }
  .steps li em { color: #94a3b8; font-style: normal; font-size: 11.5px; white-space: nowrap; }
  .steps li.step-failed span { color: #fca5a5; font-weight: 600; }
  .empty-note { color: #64748b; font-size: 12px; }
  @media print {
    body { background: #ffffff; color: #0f172a; padding: 12px; }
    .kpi, .panel, .case-card, .sub-box, .setup-strip { background: #ffffff; border-color: #cbd5e1; color: #0f172a; }
    .header h1, .panel h2, .case-title-wrap h3, .sub-box-title { color: #0f172a; }
  }
</style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div>
        <h1>${escHtml(run.workspaceName)} · 自动化测试验收报告</h1>
        <div class="sub">执行时间：${escHtml(started)} · 配置文件：${escHtml(run.configFile)} · 总耗时：${formatDuration(s.durationMs)} · 生成工具：AI Test Studio</div>
      </div>
      <span class="badge ${gatePassed ? 'pass' : 'fail'}" style="font-size:13px;padding:6px 14px;">
        ${gatePassed ? '✔ 质量门禁通过' : '✖ 存在阻塞项'}
      </span>
    </div>

    <div class="kpis">
      <div class="kpi"><div class="kpi-label">业务用例通过率</div><div class="kpi-val num-pass">${passRate}%</div><div class="kpi-sub">通过 ${passed} / 失败 ${failed} / 共 ${businessCases.length} 条</div></div>
      <div class="kpi"><div class="kpi-label">灰盒后端接口审计</div><div class="kpi-val">${apiCount}</div><div class="kpi-sub">${failedApiCount === 0 ? '<span class="num-pass">✔ 0 个异常接口 (HTTP≥400)</span>' : `<span class="num-fail">✖ ${failedApiCount} 个异常接口</span>`}</div></div>
      <div class="kpi"><div class="kpi-label">前端 Console 报错</div><div class="kpi-val ${consoleErrorCount === 0 ? 'num-pass' : 'num-fail'}">${consoleErrorCount}</div><div class="kpi-sub">${consoleErrorCount === 0 ? '页面零运行时异常' : '存在前端报错'}</div></div>
      <div class="kpi"><div class="kpi-label">接口响应性能</div><div class="kpi-val">${avgApiTimeMs}ms</div><div class="kpi-sub">平均耗时 · 最慢 ${maxApiTimeMs}ms</div></div>
    </div>

    ${
      setupCases.length > 0
        ? `<div class="setup-strip"><strong>前置环境准备：</strong>${setupCases
            .map((sc) => `${sc.status === 'passed' ? '✅' : '❌'} ${escHtml(sc.title)} (${formatDuration(sc.durationMs)})`)
            .join(' · ')}</div>`
        : ''
    }

    <div class="panel">
      <h2>一、本次测试自动中文结论</h2>
      <div class="conclusion">${escHtml(s.conclusionText)}</div>
    </div>

    ${
      slowApiRows
        ? `<div class="panel">
            <h2>二、后端接口性能观测（最慢 Top 5）</h2>
            <table>
              <thead><tr><th>方法</th><th>接口路径</th><th>状态码</th><th>响应耗时</th></tr></thead>
              <tbody>${slowApiRows}</tbody>
            </table>
          </div>`
        : ''
    }

    <h2 style="font-size:16px;margin:20px 0 12px;color:#f8fafc;">三、逐条业务用例详细验证报告</h2>
    ${caseCards || '<div class="empty-note">暂无用例结果</div>'}
  </div>
</body>
</html>`;
}
