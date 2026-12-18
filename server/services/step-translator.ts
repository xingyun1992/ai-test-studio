// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, '');
}

function extractReadableTarget(raw: string): string {
  const nameMatch = raw.match(/name:\s*['"/]([^'"/]+)['"/]/);
  if (nameMatch?.[1]) return `「${nameMatch[1]}」`;

  const textMatch = raw.match(/getBy(?:Text|Label|Placeholder|Title)\(['"]([^'"]+)['"]/);
  if (textMatch?.[1]) return `「${textMatch[1]}」`;

  const ariaMatch = raw.match(/aria-label\*?=["']([^"']+)["']/);
  if (ariaMatch?.[1]) return `「${ariaMatch[1]}」`;

  const testIdMatch = raw.match(/getByTestId\(['"]([^'"]+)['"]\)/);
  if (testIdMatch?.[1]) return `[${testIdMatch[1]}]`;

  const hasTextMatch = raw.match(/hasText:\s*['"/]([^'"/]+)['"/]/);
  if (hasTextMatch?.[1]) return `「${hasTextMatch[1]}」`;

  return '';
}

export function translateStepTitle(
  rawTitle: string,
  category: string
): { displayTitle: string; isBusinessStep: boolean } {
  const clean = stripAnsi(rawTitle || '').trim();
  if (!clean) {
    return { displayTitle: '执行步骤', isBusinessStep: false };
  }

  // Explicit test.step(...) written by user/developer
  if (category === 'test.step') {
    return { displayTitle: clean, isBusinessStep: true };
  }

  if (clean === 'Before Hooks') {
    return { displayTitle: '前置准备（启动浏览器与登录态）', isBusinessStep: false };
  }
  if (clean === 'After Hooks') {
    return { displayTitle: '后置清理与结果归档', isBusinessStep: false };
  }
  if (clean === 'Launch browser') {
    return { displayTitle: '启动浏览器实例', isBusinessStep: false };
  }
  if (clean === 'Create context') {
    return { displayTitle: '加载登录态与浏览器上下文', isBusinessStep: false };
  }
  if (clean === 'Create page') {
    return { displayTitle: '新建浏览器标签页', isBusinessStep: false };
  }
  if (clean === 'Create request context') {
    return { displayTitle: '初始化接口请求客户端', isBusinessStep: false };
  }
  if (clean === 'Close context' || clean === 'Close page') {
    return { displayTitle: '关闭浏览器页面与上下文', isBusinessStep: false };
  }

  // Custom expect with Chinese message directly becomes readable assertion
  // Strip trailing locator(...) / getByRole(...) code suffix from display title (still kept in rawTitle)
  if (category === 'expect' && /[\u4e00-\u9fa5]/.test(clean) && !clean.startsWith('Expect "')) {
    const stripped = clean
      .replace(/\s+(?:locator|getByRole|getByText|getByLabel|getByTestId|page)\([\s\S]*$/, '')
      .trim();
    return { displayTitle: `业务断言：${stripped || clean}`, isBusinessStep: true };
  }

  const target = extractReadableTarget(clean);

  // Navigation
  const gotoMatch = clean.match(/(?:Navigate to|page\.goto)\s*\(?\s*['"]?([^'")\s]+)['"]?/i);
  if (gotoMatch) {
    return { displayTitle: `打开页面：${gotoMatch[1]}`, isBusinessStep: false };
  }

  // Fill / Type
  const fillMatch = clean.match(/^(?:Fill|locator\.fill)\s+["']([^"']*)["']/i);
  if (fillMatch) {
    const val = fillMatch[1];
    return {
      displayTitle: target ? `输入${target} =「${val}」` : `输入文本「${val}」`,
      isBusinessStep: false,
    };
  }

  // Click / Double click
  if (/^(?:Click|locator\.click|Double click)/i.test(clean)) {
    return {
      displayTitle: target ? `点击${target}` : '点击页面元素',
      isBusinessStep: false,
    };
  }

  // Check / Uncheck
  if (/^(?:Check|locator\.check)/i.test(clean)) {
    return {
      displayTitle: target ? `勾选${target}` : '勾选复选框',
      isBusinessStep: false,
    };
  }
  if (/^(?:Uncheck|locator\.uncheck)/i.test(clean)) {
    return {
      displayTitle: target ? `取消勾选${target}` : '取消勾选复选框',
      isBusinessStep: false,
    };
  }

  // Select option
  if (/^(?:Select option|locator\.selectOption)/i.test(clean)) {
    return {
      displayTitle: target ? `选择下拉项${target}` : '选择下拉选项',
      isBusinessStep: false,
    };
  }

  // Wait for
  if (/^Wait for/i.test(clean)) {
    if (/response/i.test(clean)) return { displayTitle: '等待接口响应完成', isBusinessStep: false };
    if (/event.*download/i.test(clean)) return { displayTitle: '等待文件下载事件', isBusinessStep: false };
    return {
      displayTitle: target ? `等待${target}状态就绪` : '等待页面元素就绪',
      isBusinessStep: false,
    };
  }

  // Evaluate
  if (/^(?:Evaluate|locator\.evaluate|page\.evaluate)/i.test(clean)) {
    return { displayTitle: '执行页面脚本（滚动表格 / 读取页面状态）', isBusinessStep: false };
  }

  // API Request
  const apiMatch = clean.match(/^(?:APIRequestContext\.|apiRequestContext\.)?(GET|POST|PUT|DELETE|PATCH)\s+["']?([^"'\s]+)["']?/i);
  if (apiMatch) {
    return {
      displayTitle: `调用接口 ${apiMatch[1].toUpperCase()} ${apiMatch[2]}`,
      isBusinessStep: false,
    };
  }

  // Expect assertions
  if (clean.startsWith('Expect "')) {
    if (clean.includes('toBeVisible')) {
      return { displayTitle: `校验元素可见${target}`, isBusinessStep: false };
    }
    if (clean.includes('toBeEnabled')) {
      return { displayTitle: `校验元素可点击${target}`, isBusinessStep: false };
    }
    if (clean.includes('toBeChecked')) {
      return { displayTitle: `校验复选框已选中${target}`, isBusinessStep: false };
    }
    if (clean.includes('toHaveText') || clean.includes('toContainText')) {
      return { displayTitle: `校验页面文案${target}`, isBusinessStep: false };
    }
    if (clean.includes('toBeCloseTo') || clean.includes('toEqual') || clean.includes('toBe')) {
      return { displayTitle: `校验计算/接口结果符合预期${target}`, isBusinessStep: false };
    }
    if (clean.includes('toHaveURL')) {
      return { displayTitle: '校验页面跳转地址', isBusinessStep: false };
    }
    if (clean.includes('toHaveScreenshot')) {
      return { displayTitle: '视觉基线截图比对', isBusinessStep: false };
    }
    return { displayTitle: `执行断言校验${target}`, isBusinessStep: false };
  }

  // Press key
  const pressMatch = clean.match(/^Press\s+["']([^"']+)["']/i);
  if (pressMatch) {
    return { displayTitle: `按下键盘「${pressMatch[1]}」`, isBusinessStep: false };
  }

  // Reload / Screenshot
  if (/^Reload/i.test(clean)) return { displayTitle: '刷新当前页面', isBusinessStep: false };
  if (/^Screenshot/i.test(clean)) return { displayTitle: '截取当前页面画面', isBusinessStep: false };

  return { displayTitle: clean, isBusinessStep: false };
}

export function buildFriendlyError(rawError?: string): string | undefined {
  if (!rawError) return undefined;
  const clean = stripAnsi(rawError).trim();
  if (!clean) return undefined;

  const lines = clean
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (clean.includes('灰盒观测断言失败') || clean.includes('failedResponses')) {
    const httpMatch = clean.match(/status['":\s]+(4\d\d|5\d\d)/);
    const urlMatch = clean.match(/url['":\s]+['"]([^'"]+)['"]/);
    if (httpMatch && urlMatch) {
      return `灰盒监测拦截到异常接口：HTTP ${httpMatch[1]} (${urlMatch[1]})`;
    }
    return `灰盒观测断言失败：页面存在 Console 报错或异常 HTTP 响应`;
  }

  if (/Timeout\s+\d+ms\s+exceeded/i.test(clean)) {
    const first = lines[0] || clean.slice(0, 140);
    return `操作等待超时：${first.replace(/^Error:\s*/i, '')}`;
  }

  if (/expect\(.+\)\./i.test(clean)) {
    const summary = lines.slice(0, 3).join(' | ');
    return `断言校验未通过：${summary.slice(0, 260)}`;
  }

  return lines.slice(0, 2).join(' | ').slice(0, 260);
}
