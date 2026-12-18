// eslint-disable-next-line no-control-regex
const ANSI_RE = /\u001b\[[0-9;]*[a-zA-Z]/g;

export function stripAnsi(input: string): string {
  return input.replace(ANSI_RE, '');
}

export function humanizeRegexLabel(raw: string): string {
  return raw
    .replace(/^\^|\$$/g, '')
    .split('|')
    .map((part) => part.replace(/^\^|\$$/g, '').replace(/\\([.*+?^${}()|[\]\\/])/g, '$1').trim())
    .filter(Boolean)
    .join(' / ');
}

export function describePlaywrightLocator(locatorExpr: string): string {
  const raw = (locatorExpr || '').trim();
  if (!raw) return '目标页面元素';

  const nameMatch = raw.match(/name:\s*['"/]([^'"/]+)['"/]/);
  const textMatch = raw.match(/getBy(?:Text|Label|Placeholder|Title)\(\s*['"/]([^'"/]+)['"/]/);
  const ariaMatch = raw.match(/aria-label\*?=["']([^"']+)["']/);
  const testIdMatch = raw.match(/getByTestId\(['"]([^'"]+)['"]\)/);
  const hasTextMatch = raw.match(/hasText:\s*['"/]([^'"/]+)['"/]/);

  const label = humanizeRegexLabel(
    nameMatch?.[1] || textMatch?.[1] || ariaMatch?.[1] || hasTextMatch?.[1] || testIdMatch?.[1] || ''
  );

  // Detect container/element semantics from locator chain
  const isFormField = /\.form-field|el-form-item|ant-form-item/.test(raw);
  const endsWithButton = /\.locator\(\s*['"][^'"]*button[^'"]*['"]\s*\)|getByRole\(\s*['"]button['"]/.test(raw);
  const endsWithInput = /\.locator\(\s*['"][^'"]*(?:input|textarea)[^'"]*['"]\s*\)|getByRole\(\s*['"](?:textbox|searchbox|spinbutton)['"]/.test(raw);
  const endsWithTab = /getByRole\(\s*['"]tab['"]|\.tab/.test(raw);
  const endsWithDialog = /getByRole\(\s*['"]dialog['"]|\.dialog|\.modal|\.drawer/.test(raw);
  const endsWithOption = /getByRole\(\s*['"]option['"]|\.dropdown|\.option/.test(raw);
  const endsWithTable = /getByRole\(\s*['"](?:table|row|cell)['"]|\btable\b|\btbody\b/.test(raw);

  if (label) {
    if (isFormField && endsWithButton) return `表单项「${label}」中的选择按钮`;
    if (isFormField && endsWithInput) return `表单项「${label}」的输入框`;
    if (isFormField) return `表单项「${label}」`;
    if (endsWithButton) return `「${label}」按钮`;
    if (endsWithInput) return `「${label}」输入框`;
    if (endsWithTab) return `「${label}」页签`;
    if (endsWithDialog) return `「${label}」弹窗`;
    if (endsWithOption) return `下拉选项「${label}」`;
    return `「${label}」元素`;
  }

  if (endsWithDialog) return '弹窗 / 抽屉容器';
  if (endsWithTable) return '数据表格区域';
  if (endsWithButton) return '页面按钮';
  if (endsWithInput) return '页面输入框';
  if (raw.includes('main:visible')) return '页面主内容区';
  return '目标页面元素';
}

function extractReadableTarget(raw: string): string {
  const nameMatch = raw.match(/name:\s*['"/]([^'"/]+)['"/]/);
  if (nameMatch?.[1]) return `「${humanizeRegexLabel(nameMatch[1])}」`;

  const textMatch = raw.match(/getBy(?:Text|Label|Placeholder|Title)\(['"/]([^'"/]+)['"/]/);
  if (textMatch?.[1]) return `「${humanizeRegexLabel(textMatch[1])}」`;

  const ariaMatch = raw.match(/aria-label\*?=["']([^"']+)["']/);
  if (ariaMatch?.[1]) return `「${humanizeRegexLabel(ariaMatch[1])}」`;

  const testIdMatch = raw.match(/getByTestId\(['"]([^'"]+)['"]\)/);
  if (testIdMatch?.[1]) return `[${testIdMatch[1]}]`;

  const hasTextMatch = raw.match(/hasText:\s*['"/]([^'"/]+)['"/]/);
  if (hasTextMatch?.[1]) return `「${humanizeRegexLabel(hasTextMatch[1])}」`;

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

  if (/No tests found/i.test(clean)) {
    return 'Playwright 未匹配到可执行的测试用例（Error: No tests found），请点击左侧「重新扫描」或检查测试文件与项目配置。';
  }

  if (clean.includes('灰盒观测断言失败') || clean.includes('failedResponses')) {
    const httpMatch = clean.match(/status['":\s]+(4\d\d|5\d\d)/);
    const urlMatch = clean.match(/url['":\s]+['"]([^'"]+)['"]/);
    if (httpMatch && urlMatch) {
      return `灰盒监测拦截到异常接口：HTTP ${httpMatch[1]} (${urlMatch[1]})`;
    }
    return `灰盒观测断言失败：页面存在 Console 报错或异常 HTTP 响应`;
  }

  if (/Timeout\s+\d+ms\s+exceeded/i.test(clean)) {
    const timeoutMs = clean.match(/Timeout\s+(\d+)ms/i)?.[1];
    const secLabel = timeoutMs ? `${(Number(timeoutMs) / 1000).toFixed(1)}s` : '';
    const waitTargetMatch = clean.match(/waiting for\s+(.+)/i);
    if (waitTargetMatch?.[1]) {
      const targetDesc = describePlaywrightLocator(waitTargetMatch[1]);
      return `等待${targetDesc}出现或可交互超时${secLabel ? `（${secLabel}）` : ''}，页面上始终未就绪`;
    }
    const first = lines[0] || clean.slice(0, 140);
    return `操作等待超时：${first.replace(/^Error:\s*/i, '')}`;
  }

  if (/expect\(.+\)\./i.test(clean)) {
    const locatorLine = lines.find((l) => l.startsWith('Locator:'))?.replace(/^Locator:\s*/, '') || '';
    const timeoutMatch = clean.match(/Timeout:\s*(\d+)ms/i);
    const secLabel = timeoutMatch ? `${(Number(timeoutMatch[1]) / 1000).toFixed(1)}s` : '';
    const notFound = /element\(s\) not found/i.test(clean);
    const expectedLine = lines.find((l) => l.startsWith('Expected:'))?.replace(/^Expected:\s*/, '') || '';
    const receivedLine = lines.find((l) => l.startsWith('Received:'))?.replace(/^Received:\s*/, '') || '';

    // Custom Chinese expect message (first line before Expected/Received)
    const firstLine = lines[0]?.replace(/^Error:\s*/i, '').trim() || '';
    const hasChineseCustomMsg =
      /[\u4e00-\u9fa5]/.test(firstLine) && !firstLine.startsWith('expect(');
    if (hasChineseCustomMsg) {
      const diff =
        expectedLine && receivedLine ? `（期望：${expectedLine}，实际：${receivedLine}）` : '';
      return `业务断言失败：${firstLine}${diff}`;
    }

    if (locatorLine && /toBeVisible/i.test(clean)) {
      const targetDesc = describePlaywrightLocator(locatorLine);
      if (notFound) {
        return `页面上未找到${targetDesc}${secLabel ? `（等待 ${secLabel} 超时）` : ''}`;
      }
      return `${targetDesc}未处于可见状态${secLabel ? `（等待 ${secLabel} 超时）` : ''}`;
    }

    if (locatorLine && /toBeHidden/i.test(clean)) {
      const targetDesc = describePlaywrightLocator(locatorLine);
      return `${targetDesc}未按预期消失或隐藏${secLabel ? `（等待 ${secLabel} 超时）` : ''}`;
    }

    if (locatorLine && /toHaveText|toContainText/i.test(clean)) {
      const targetDesc = describePlaywrightLocator(locatorLine);
      const diff =
        expectedLine && receivedLine ? `（期望：${expectedLine}，实际：${receivedLine}）` : '';
      return `${targetDesc}文案不符合预期${diff}`;
    }

    if (expectedLine && receivedLine) {
      return `断言结果不符：期望 ${expectedLine}，实际得到 ${receivedLine}`;
    }

    const summary = lines.slice(0, 3).join(' | ');
    return `断言校验未通过：${summary.slice(0, 260)}`;
  }

  return lines.slice(0, 2).join(' | ').slice(0, 260);
}
