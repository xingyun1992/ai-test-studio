import type { RunCaseResult, StepRecord } from './types.js';

const ABORTED_ON_END_RE =
  /(?:Test ended\.|Target page, context or browser has been closed|Browser has been closed)/i;

const WAIT_OR_PROBE_RAW_RE =
  /^(?:Wait for|Query count|Is visible|Is enabled|Is hidden|Is checked|Is disabled|Bounding box)/i;

const WAIT_OR_PROBE_ERROR_RE =
  /(?:waitFor|waitForFunction|waitForSelector|waitForResponse|waitForEvent|waitForLoadState|waitForURL)/i;

const TIMEOUT_ERROR_RE = /(?:TimeoutError|Timeout\s+\d+ms\s+exceeded)/i;

const TEARDOWN_RAW_RE =
  /^(?:After Hooks|Worker Cleanup|Close context|Close page|Screenshot)/i;

function errorMatchesCaseFailure(stepError: string, caseErrorMessage?: string): boolean {
  if (!stepError || !caseErrorMessage) return false;
  const firstLine = stepError
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find(Boolean);
  if (!firstLine) return false;
  if (!caseErrorMessage.includes(firstLine)) return false;

  const waitingLine = stepError
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.startsWith('- waiting for '));
  if (waitingLine) {
    return caseErrorMessage.includes(waitingLine);
  }
  return true;
}

/**
 * 判断某个标记为 failed 的底层步骤，是否属于非致命的“探测性等待 / 竞态中止”噪声：
 * 1. 用例整体已通过（passed）时，任何步骤报错均已被测试脚本捕获或忽略；
 * 2. Promise.race / 后台 waitFor 在测试结束时被 Playwright 中止（Test ended.）；
 * 3. waitFor 等探测步骤超时后，脚本继续正常执行了后续非钩子步骤（说明超时被 .catch() 捕获）。
 */
export function isBenignStepError(
  step: StepRecord,
  allSteps: ReadonlyArray<StepRecord>,
  caseStatus?: RunCaseResult['status'],
  caseErrorMessage?: string
): boolean {
  if (step.status !== 'failed') return false;

  const err = (step.error || '').trim();
  const raw = (step.rawTitle || '').trim();
  const isWaitOrProbe =
    step.category === 'pw:api' &&
    (WAIT_OR_PROBE_RAW_RE.test(raw) || WAIT_OR_PROBE_ERROR_RE.test(err));

  // 用例本身通过，则所有带 error 的步骤均为脚本内部消化掉的非致命探测/竞态中止
  if (caseStatus === 'passed') {
    return true;
  }

  // 若步骤报错就是当前用例的最终失败原因，绝不视为噪声
  if (
    (caseStatus === 'failed' || caseStatus === 'timedOut') &&
    errorMatchesCaseFailure(err, caseErrorMessage)
  ) {
    return false;
  }

  // 测试结束时被强制取消的悬空 waitFor / waitForFunction（如 Promise.race 未获胜分支）
  if (isWaitOrProbe && ABORTED_ON_END_RE.test(err)) {
    return true;
  }

  // 运行中或失败用例中：早期的 waitFor 超时如果之后仍有新的非钩子步骤开始执行，说明该超时已被 .catch() 捕获
  if (isWaitOrProbe && TIMEOUT_ERROR_RE.test(err)) {
    const stepEndTime = (step.startTime || 0) + Math.max(0, step.durationMs || 0);
    const hasSubsequentStep = allSteps.some((other) => {
      if (other.id === step.id) return false;
      if (other.category === 'hook' || TEARDOWN_RAW_RE.test((other.rawTitle || '').trim())) {
        return false;
      }
      return (other.startTime || 0) >= stepEndTime - 50;
    });
    if (hasSubsequentStep) {
      return true;
    }
  }

  return false;
}

export function getBenignStepReason(step: StepRecord): string {
  const err = (step.error || '').trim();
  if (ABORTED_ON_END_RE.test(err)) return '竞态已中止';
  if (TIMEOUT_ERROR_RE.test(err)) return '探测未触发';
  return '已捕获忽略';
}
