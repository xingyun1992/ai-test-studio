import crypto from 'node:crypto';
import type { NotificationWebhook, TestRunRecord } from '../../shared/types.js';
import { getWebhook, listWebhooks } from '../db.js';
import { formatDuration } from './conclusion-builder.js';

function signFeishu(timestampSec: string, secret: string): string {
  const stringToSign = `${timestampSec}\n${secret}`;
  return crypto.createHmac('sha256', stringToSign).update('').digest('base64');
}

function appendDingtalkSign(url: string, secret: string): string {
  const timestamp = String(Date.now());
  const stringToSign = `${timestamp}\n${secret}`;
  const sign = encodeURIComponent(
    crypto.createHmac('sha256', secret).update(stringToSign).digest('base64')
  );
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}timestamp=${timestamp}&sign=${sign}`;
}

function buildRunNotificationMarkdown(run: TestRunRecord, baseUrl?: string): {
  title: string;
  markdown: string;
  plainText: string;
} {
  const isPass = run.status === 'passed';
  const statusEmoji = isPass ? '✅ 全部通过' : run.status === 'stopped' ? '⏹ 已停止' : '❌ 存在失败';
  const title = `[AI Test Studio] ${run.workspaceName} ${statusEmoji} (${run.summary.passRate}%)`;

  const failedCases = run.cases
    .filter((c) => c.status === 'failed' || c.status === 'timedOut')
    .slice(0, 6);

  const lines: string[] = [
    `**项目**：${run.workspaceName}`,
    `**任务**：${run.options.label || `测试任务 (${run.summary.total} 条用例)`}`,
    ...(run.envProfileName ? [`**环境**：${run.envProfileName}`] : []),
    ...(run.triggeredBy ? [`**触发人**：${run.triggeredBy}`] : []),
    `**结果**：${statusEmoji}（通过 ${run.summary.passed} / 失败 ${run.summary.failed} / 共 ${run.summary.total}，通过率 ${run.summary.passRate}%）`,
    `**耗时**：${formatDuration(run.durationMs)}`,
  ];

  if (failedCases.length > 0) {
    lines.push('**失败用例摘要**：');
    for (const fc of failedCases) {
      lines.push(`- ${fc.title}`);
    }
    if (run.summary.failed > failedCases.length) {
      lines.push(`- ... 另有 ${run.summary.failed - failedCases.length} 条失败用例`);
    }
  }

  if (baseUrl) {
    const cleanBase = baseUrl.replace(/\/+$/, '');
    lines.push(`**查看报告**：${cleanBase}/tasks/${encodeURIComponent(run.id)}?tab=3`);
  }

  return {
    title,
    markdown: lines.join('\n'),
    plainText: lines.map((l) => l.replace(/\*\*/g, '')).join('\n'),
  };
}

export async function dispatchWebhookMessage(
  webhook: NotificationWebhook,
  payload: { title: string; markdown: string; plainText: string; run?: TestRunRecord }
): Promise<{ ok: boolean; status?: number; error?: string }> {
  let targetUrl = webhook.url.trim();
  if (!targetUrl) return { ok: false, error: 'Webhook URL 为空' };

  let bodyObj: Record<string, unknown>;
  if (webhook.provider === 'feishu') {
    bodyObj = {
      msg_type: 'interactive',
      card: {
        header: {
          title: { tag: 'plain_text', content: payload.title },
          template: payload.run && payload.run.status !== 'passed' ? 'red' : 'green',
        },
        elements: [
          {
            tag: 'markdown',
            content: payload.markdown,
          },
        ],
      },
    };
    if (webhook.secret?.trim()) {
      const ts = String(Math.floor(Date.now() / 1000));
      bodyObj.timestamp = ts;
      bodyObj.sign = signFeishu(ts, webhook.secret.trim());
    }
  } else if (webhook.provider === 'dingtalk') {
    if (webhook.secret?.trim()) {
      targetUrl = appendDingtalkSign(targetUrl, webhook.secret.trim());
    }
    bodyObj = {
      msgtype: 'markdown',
      markdown: {
        title: payload.title,
        text: `### ${payload.title}\n\n${payload.markdown}`,
      },
    };
  } else if (webhook.provider === 'wecom') {
    bodyObj = {
      msgtype: 'markdown',
      markdown: {
        content: `### ${payload.title}\n${payload.markdown}`,
      },
    };
  } else {
    bodyObj = {
      event: 'test_run.completed',
      title: payload.title,
      text: payload.plainText,
      markdown: payload.markdown,
      run: payload.run
        ? {
            id: payload.run.id,
            workspaceId: payload.run.workspaceId,
            workspaceName: payload.run.workspaceName,
            status: payload.run.status,
            label: payload.run.options.label,
            envProfileName: payload.run.envProfileName,
            triggeredBy: payload.run.triggeredBy,
            summary: {
              total: payload.run.summary.total,
              passed: payload.run.summary.passed,
              failed: payload.run.summary.failed,
              skipped: payload.run.summary.skipped,
              passRate: payload.run.summary.passRate,
              durationMs: payload.run.durationMs,
            },
          }
        : undefined,
    };
  }

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const res = await fetch(targetUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      return { ok: false, status: res.status, error: text.slice(0, 200) || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}

export async function sendTestWebhookPing(
  webhook: NotificationWebhook
): Promise<{ ok: boolean; status?: number; error?: string }> {
  return dispatchWebhookMessage(webhook, {
    title: '[AI Test Studio] Webhook 连通性测试',
    markdown: `**渠道**：${webhook.name} (${webhook.provider})\n**状态**：连接成功，后续测试结果将按策略推送到此群。`,
    plainText: `渠道：${webhook.name} (${webhook.provider})\n状态：连接成功`,
  });
}

export async function notifyRunCompleted(
  run: TestRunRecord,
  options?: { explicitWebhookId?: string; baseUrl?: string }
): Promise<void> {
  if (run.status === 'running' || run.status === 'queued') return;
  const targets: NotificationWebhook[] = [];
  const seen = new Set<string>();

  if (options?.explicitWebhookId) {
    const wh = await getWebhook(options.explicitWebhookId);
    if (wh && wh.enabled) {
      seen.add(wh.id);
      targets.push(wh);
    }
  }

  const all = await listWebhooks();
  for (const wh of all) {
    if (!wh.enabled || seen.has(wh.id)) continue;
    if (wh.notifyOn === 'failed' && run.status === 'passed') continue;
    seen.add(wh.id);
    targets.push(wh);
  }

  if (targets.length === 0) return;
  const formatted = buildRunNotificationMarkdown(run, options?.baseUrl);
  await Promise.allSettled(
    targets.map((wh) => dispatchWebhookMessage(wh, { ...formatted, run }))
  );
}
