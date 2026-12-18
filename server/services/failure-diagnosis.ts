import fs from 'node:fs';
import path from 'node:path';
import type {
  CaseFailureDiagnosis,
  CaseFailurePageContext,
  CaseFailureTimelineItem,
  CaseQualityAudit,
  RunCaseResult,
  StepRecord,
} from '../../shared/types.js';
import {
  buildFriendlyError,
  describePlaywrightLocator,
  humanizeRegexLabel,
  stripAnsi,
} from './step-translator.js';
import { isBenignStepError } from '../../shared/step-noise.js';

function cleanStepDisplayTitle(step: StepRecord): string {
  let title = (step.displayTitle || step.rawTitle || '').trim();
  // Clean legacy stored titles that still contain raw regex like 点击「^新增$|新增计划」
  title = title.replace(/「([^」]+)」/g, (_m, inner: string) => {
    if (/[|^$]/.test(inner)) {
      return `「${humanizeRegexLabel(inner)}」`;
    }
    return `「${inner}」`;
  });
  // For passed expect steps whose custom message was written in negative form (e.g. "未渲染出可见主容器")
  if (step.status === 'passed' && title.startsWith('业务断言：')) {
    title = title
      .replace(/保存失败$/, '保存成功')
      .replace(/审核失败$/, '审核成功')
      .replace(/提交失败$/, '提交成功')
      .replace(/删除失败$/, '删除成功')
      .replace(/未渲染出可见主容器/, '正常渲染出可见主容器');
  }
  return title;
}

function isNoiseStep(step: StepRecord, benignIds?: Set<string>): boolean {
  const raw = (step.rawTitle || '').trim();
  const disp = (step.displayTitle || '').trim();
  if (benignIds?.has(step.id)) return true;
  if (step.status === 'failed') return false;
  if (step.category === 'hook') return true;
  if (
    /^(?:Before Hooks|After Hooks|Worker Cleanup|Launch browser|Create context|Create page|Create request context|Close context|Close page|Query count|Evaluate|Wait for load state|Bounding box|Scroll into view)/i.test(
      raw
    )
  ) {
    return true;
  }
  if (
    disp.startsWith('执行页面脚本') ||
    disp === '等待页面元素就绪' ||
    disp === '执行断言校验' ||
    disp === '校验计算/接口结果符合预期'
  ) {
    return true;
  }
  return false;
}

function parseErrorContextAttachment(c: RunCaseResult): CaseFailurePageContext | undefined {
  const ctxAtt = (c.attachments || []).find(
    (a) =>
      a.name === 'error-context' ||
      (a.filePath && a.filePath.toLowerCase().endsWith('error-context.md'))
  );

  let rawMd = '';
  if (ctxAtt?.filePath && fs.existsSync(ctxAtt.filePath)) {
    try {
      rawMd = fs.readFileSync(ctxAtt.filePath, 'utf8');
    } catch {
      rawMd = '';
    }
  }

  const errText = stripAnsi(c.errorMessage || '');
  const urlFromLog =
    errText.match(/navigated to\s+"([^"]+)"/i)?.[1] ||
    rawMd.match(/navigated to\s+"([^"]+)"/i)?.[1] ||
    undefined;

  if (!rawMd && !urlFromLog) return undefined;

  const activeTabMatch = rawMd.match(/- tab "([^"]+)" \[selected\]/);
  const activeTab = activeTabMatch?.[1]?.trim();

  // Extract the `- main:` ARIA subtree to inspect what is actually rendered inside main content
  let mainSection = '';
  const mainIdx = rawMd.indexOf('- main:');
  if (mainIdx !== -1) {
    mainSection = rawMd.slice(mainIdx, mainIdx + 6000);
  }

  const headingMatch =
    mainSection.match(/- heading "([^"]+)"/) || rawMd.match(/- heading "([^"]+)"/);
  const heading = headingMatch?.[1]?.trim();

  const buttonMatches = Array.from(mainSection.matchAll(/- button "([^"]+)"/g))
    .map((m) => m[1].trim())
    .filter((b) => b && b.length <= 20);
  const visibleButtons = Array.from(new Set(buttonMatches)).slice(0, 10);

  const hasTable = /- table:/.test(mainSection);
  const hasDialog = /- dialog\b/.test(rawMd);
  const hasFormInputs = /- (?:textbox|combobox|spinbutton)\b/.test(mainSection);
  const hasAddBtn = visibleButtons.some((b) => /^(?:新增|新建|创建|添加)/.test(b));
  const hasSaveBtn = visibleButtons.some((b) => /^(?:保存|提交|确定|确认)/.test(b));

  let pageKindHint: string | undefined;
  if (hasDialog) {
    pageKindHint = '页面存在弹窗 / 抽屉对话框';
  } else if (hasFormInputs && hasSaveBtn) {
    pageKindHint = '表单编辑页（包含表单输入框与保存按钮）';
  } else if (hasTable && !hasFormInputs) {
    pageKindHint = `列表页（包含数据表格${hasAddBtn ? '与「新增」按钮' : ''}，未出现表单输入区）`;
  } else if (hasTable) {
    pageKindHint = '列表页（包含数据表格）';
  } else if (heading) {
    pageKindHint = `「${heading}」页面`;
  }

  return {
    url: urlFromLog,
    heading,
    activeTab,
    pageKindHint,
    visibleButtons: visibleButtons.length > 0 ? visibleButtons : undefined,
  };
}

function readSourceSnippet(workspaceRoot: string, relFile: string, line: number): string | undefined {
  if (!workspaceRoot || !relFile || line <= 0) return undefined;
  const abs = path.resolve(workspaceRoot, relFile);
  if (!fs.existsSync(abs)) return undefined;
  try {
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    const start = Math.max(0, line - 2);
    const end = Math.min(lines.length, line + 2);
    return lines
      .slice(start, end)
      .map((text, idx) => {
        const ln = start + idx + 1;
        const marker = ln === line ? '▶' : ' ';
        return `${marker} ${String(ln).padStart(3, ' ')} | ${text}`;
      })
      .join('\n');
  } catch {
    return undefined;
  }
}

function shortHashUrl(url?: string): string {
  if (!url) return '';
  const hashIdx = url.indexOf('#');
  if (hashIdx !== -1) {
    const hashPart = url.slice(hashIdx);
    const qIdx = hashPart.indexOf('?');
    return qIdx !== -1 ? hashPart.slice(0, qIdx) : hashPart;
  }
  return url;
}

export function buildFailureDiagnosis(
  workspaceRoot: string,
  c: RunCaseResult,
  audit?: CaseQualityAudit
): CaseFailureDiagnosis | undefined {
  const isFail = c.status === 'failed' || c.status === 'timedOut';
  if (!isFail && !c.errorMessage && !c.friendlyError) return undefined;

  const rawError = stripAnsi(c.errorMessage || '').trim();
  const errorLines = rawError
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  // 1. Build concise timeline leading directly to the failure
  const allSteps = c.steps || [];
  const benignIds = new Set<string>(
    allSteps
      .filter((s) => isBenignStepError(s, allSteps, c.status, c.errorMessage))
      .map((s) => s.id)
  );
  const failedStep =
    [...allSteps]
      .reverse()
      .find((s) => s.status === 'failed' && !benignIds.has(s.id) && s.category !== 'hook') ||
    [...allSteps].reverse().find((s) => s.status === 'failed' && !benignIds.has(s.id));

  const meaningfulSteps = allSteps.filter((s) => !isNoiseStep(s, benignIds));
  const failedIdx = failedStep ? meaningfulSteps.indexOf(failedStep) : -1;
  const recentWindow =
    failedIdx >= 0
      ? meaningfulSteps.slice(Math.max(0, failedIdx - 4), failedIdx + 1)
      : meaningfulSteps.slice(-5);

  const timeline: CaseFailureTimelineItem[] = recentWindow.map((s) => ({
    text: cleanStepDisplayTitle(s),
    status: s.status === 'failed' ? 'failed' : 'passed',
    durationMs: s.durationMs || 0,
    location: s.location?.file ? `${s.location.file}:${s.location.line}` : undefined,
  }));

  // Find the last passed interactive action before failure (e.g. 点击「新增 / 新增计划」)
  const lastPassedAction = [...timeline]
    .reverse()
    .find(
      (item) =>
        item.status === 'passed' &&
        (item.text.startsWith('点击') ||
          item.text.startsWith('输入') ||
          item.text.startsWith('选择') ||
          item.text.startsWith('打开页面') ||
          item.text.startsWith('调用接口'))
    );

  // 2. Parse Playwright error-context.md snapshot for real page state at failure
  const pageContext = parseErrorContextAttachment(c);

  // 3. Parse structured error details
  const locatorLine =
    errorLines.find((l) => l.startsWith('Locator:'))?.replace(/^Locator:\s*/, '') ||
    rawError.match(/waiting for\s+(.+)/i)?.[1] ||
    '';
  const expectedLine =
    errorLines.find((l) => l.startsWith('Expected:'))?.replace(/^Expected:\s*/, '') || '';
  const receivedLine =
    errorLines.find((l) => l.startsWith('Received:'))?.replace(/^Received:\s*/, '') || '';
  const timeoutMatch =
    rawError.match(/Timeout:\s*(\d+)ms/i) || rawError.match(/Timeout\s+(\d+)ms/i);
  const timeoutSec = timeoutMatch ? `${(Number(timeoutMatch[1]) / 1000).toFixed(1)}s` : '';
  const notFound = /element\(s\) not found/i.test(rawError);
  const targetDesc = locatorLine ? describePlaywrightLocator(locatorLine) : '';

  let category = '执行断言失败';
  let headline = '';
  let expected = '';
  let actual = '';
  const suggestions: string[] = [];

  const pageDescParts: string[] = [];
  if (pageContext?.heading || pageContext?.activeTab) {
    pageDescParts.push(`当前页面停留在「${pageContext.heading || pageContext.activeTab}」`);
  }
  if (pageContext?.url) {
    pageDescParts.push(`路由 ${shortHashUrl(pageContext.url)}`);
  }
  if (pageContext?.pageKindHint) {
    pageDescParts.push(pageContext.pageKindHint);
  }
  const pageSummary = pageDescParts.join('，');

  if (/No tests found/i.test(rawError)) {
    category = '未匹配到测试用例';
    headline = 'Playwright 未匹配到可执行的测试用例（Error: No tests found）';
    expected = '定位并启动选中的测试用例';
    actual = 'Playwright 命令行未匹配到任何可运行的测试文件或用例标题。';
    suggestions.push('请点击左侧刷新按钮「重新扫描」更新用例索引，再重新运行。');
  } else if (rawError.includes('灰盒观测断言失败') || rawError.includes('failedResponses')) {
    category = '灰盒监测异常（接口/控制台报错）';
    const firstFailedApi = audit?.failedApis?.[0];
    headline = firstFailedApi
      ? `页面交互期间触发异常接口：${firstFailedApi.method} ${firstFailedApi.path} 返回 HTTP ${firstFailedApi.status}`
      : '灰盒监测捕获到前端控制台报错或异常 HTTP 接口响应';
    expected = '整个业务流程中无 Console 报错且所有后端接口返回 HTTP 2xx/3xx';
    actual = firstFailedApi
      ? `监测到 ${audit?.failedApiCount || 1} 个失败接口（${firstFailedApi.method} ${firstFailedApi.path} -> ${firstFailedApi.status}）${
          audit?.consoleErrorCount ? `，以及 ${audit.consoleErrorCount} 条控制台报错` : ''
        }。`
      : buildFriendlyError(rawError) || '存在运行时报错或异常接口响应。';
    suggestions.push('点击上方「回放全部请求」查看异常接口的完整入参与后端响应报文。');
  } else if (locatorLine && (/toBeVisible/i.test(rawError) || /Timeout\s+\d+ms\s+exceeded/i.test(rawError))) {
    category = notFound
      ? `元素未找到 · 等待超时${timeoutSec ? ` (${timeoutSec})` : ''}`
      : `等待元素超时${timeoutSec ? ` (${timeoutSec})` : ''}`;

    const actionPrefix = lastPassedAction ? `${lastPassedAction.text}后，` : '';
    const isFormLocator = /\.form-field|el-form-item|ant-form-item/.test(locatorLine);

    headline = notFound
      ? `${actionPrefix}等待${targetDesc}出现超时${timeoutSec ? `（${timeoutSec}）` : ''}，页面上始终未找到该元素`
      : `${actionPrefix}等待${targetDesc}变为可见/可操作超时${timeoutSec ? `（${timeoutSec}）` : ''}`;

    expected = isFormLocator
      ? `页面出现${targetDesc}（预期已打开新增/编辑表单）`
      : `页面出现并显示${targetDesc}`;

    actual = [
      notFound
        ? `等待${timeoutSec || ''}始终未在页面 DOM 中找到${targetDesc}`
        : `等待${timeoutSec || ''}目标元素仍不可见或不可交互`,
      pageSummary ? `${pageSummary}` : '',
    ]
      .filter(Boolean)
      .join('；') + '。';

    // Smart root-cause hints based on action + actual DOM state
    const clickedCreate = Boolean(
      lastPassedAction && /点击.*(?:新增|新建|创建|添加)/.test(lastPassedAction.text)
    );
    const stuckOnListPage = Boolean(pageContext?.pageKindHint?.includes('列表页'));

    if (clickedCreate && stuckOnListPage) {
      suggestions.push(
        `刚执行了 ${lastPassedAction!.text}，但页面仍停留在「${
          pageContext?.heading || '原列表页'
        }」且未出现表单输入区 —— 请检查「新增」按钮是否未响应、被权限拦截，或页面重定向回了列表页。`
      );
    } else if (isFormLocator && stuckOnListPage) {
      suggestions.push(
        `用例预期操作表单中的${targetDesc}，但浏览器当前停留在列表页，前置跳转/打开表单动作可能未生效。`
      );
    }

    if (targetDesc && targetDesc !== '目标页面元素') {
      suggestions.push(
        `若目标页面/表单实际已打开，请核对页面上是否仍存在${targetDesc}（是否改名、隐藏或 DOM 结构变更）。`
      );
    }
  } else if (expectedLine && receivedLine) {
    category = '断言结果不符';
    const firstLine = errorLines[0]?.replace(/^Error:\s*/i, '').trim() || '';
    const hasChineseMsg = /[\u4e00-\u9fa5]/.test(firstLine) && !firstLine.startsWith('expect(');
    headline = hasChineseMsg
      ? `业务断言未通过：${firstLine}`
      : targetDesc
      ? `${targetDesc}校验结果与预期不符`
      : `断言结果与预期不符（期望 ${expectedLine}，实际 ${receivedLine}）`;
    expected = expectedLine;
    actual = receivedLine + (pageSummary ? `（${pageSummary}）` : '');
    suggestions.push('对比期望值与实际返回/渲染值，核对业务数据或接口返回是否发生变化。');
  } else {
    category = c.status === 'timedOut' ? '用例执行超时' : '执行异常';
    headline = buildFriendlyError(rawError) || c.friendlyError || '用例执行过程中发生异常';
    expected = failedStep ? `顺利完成「${cleanStepDisplayTitle(failedStep)}」` : '用例按预期完成全部步骤';
    actual = (errorLines[0] || rawError || '执行中断').slice(0, 220);
  }

  // 4. Correlate with grey-box API & console audit
  if (audit && !rawError.includes('灰盒观测断言失败')) {
    if (audit.failedApiCount > 0 && audit.failedApis[0]) {
      const fa = audit.failedApis[0];
      suggestions.push(
        `灰盒监测发现 ${audit.failedApiCount} 个异常接口（如 ${fa.method} ${fa.path} 返回 HTTP ${fa.status}），建议先点击「回放全部请求」排查后端接口。`
      );
    } else if (audit.consoleErrorCount > 0) {
      suggestions.push(
        `页面产生了 ${audit.consoleErrorCount} 条浏览器 Console 报错，可能导致前端交互中断。`
      );
    } else if (audit.apiCount > 0) {
      suggestions.push(
        `本次共发出 ${audit.apiCount} 次后端接口请求且全部返回正常（0 异常），问题更偏向前端交互、路由跳转或测试定位器。`
      );
    }
  }

  // 5. Code location (failed step + caller spec line if failed inside helper)
  let codeLocation: CaseFailureDiagnosis['codeLocation'];
  if (failedStep?.location?.file) {
    const failedFile = failedStep.location.file;
    const failedLine = failedStep.location.line || 0;
    const lastSpecStep = [...(c.steps || [])]
      .reverse()
      .find(
        (s) =>
          s.location?.file &&
          s.location.file !== failedFile &&
          /\.(spec|test)\.(ts|js|mjs|cjs)$/i.test(s.location.file)
      );
    codeLocation = {
      file: failedFile,
      line: failedLine,
      snippet: readSourceSnippet(workspaceRoot, failedFile, failedLine),
      ...(lastSpecStep?.location?.file
        ? {
            callerFile: lastSpecStep.location.file,
            callerLine: lastSpecStep.location.line || 0,
          }
        : {}),
    };
  }

  // 6. Failure-moment screenshot URL (prefer Playwright's dedicated failure attachment screenshot)
  const failureAttachmentShot = (c.screenshots || []).find((s) => s.source === 'attachment');
  const failureScreenshotUrl =
    failureAttachmentShot?.url ||
    c.attachments?.find((a) => a.kind === 'screenshot')?.url ||
    undefined;

  return {
    headline,
    category,
    expected,
    actual,
    timeline,
    pageContext,
    suggestions: Array.from(new Set(suggestions)).slice(0, 3),
    codeLocation,
    failureScreenshotUrl,
  };
}
