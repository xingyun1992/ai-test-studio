import type {
  ModuleBreakdown,
  RunCaseResult,
  RunSummary,
  TestRunRecord,
} from '../../shared/types.js';

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = (sec % 60).toFixed(0).padStart(2, '0');
  return `${min}m${rem}s`;
}

export function buildRunSummary(
  workspaceName: string,
  cases: RunCaseResult[],
  durationMs: number,
  previousRun: TestRunRecord | null,
  startedAtIso: string
): RunSummary {
  const prevFailedKeys = new Set<string>();
  const prevKnownKeys = new Set<string>();
  if (previousRun) {
    for (const c of previousRun.cases) {
      prevKnownKeys.add(c.caseKey);
      if (c.status === 'failed' || c.status === 'timedOut') {
        prevFailedKeys.add(c.caseKey);
      }
    }
  }

  let passed = 0;
  let failed = 0;
  let skipped = 0;
  let running = 0;
  let newFailures = 0;

  const moduleMap = new Map<string, ModuleBreakdown>();

  for (const c of cases) {
    const isFail = c.status === 'failed' || c.status === 'timedOut';
    if (c.status === 'passed') passed += 1;
    else if (isFail) {
      failed += 1;
      const isNew = Boolean(previousRun && !prevFailedKeys.has(c.caseKey));
      c.isNewFailure = isNew;
      if (isNew) newFailures += 1;
    } else if (c.status === 'skipped') {
      skipped += 1;
    } else {
      running += 1;
    }

    const modName = c.suitePath[0] || c.file || '未分组模块';
    const key = `${c.file}::${modName}`;
    if (!moduleMap.has(key)) {
      moduleMap.set(key, {
        moduleName: modName,
        file: c.file,
        total: 0,
        passed: 0,
        failed: 0,
        skipped: 0,
        running: 0,
      });
    }
    const mb = moduleMap.get(key)!;
    mb.total += 1;
    if (c.status === 'passed') mb.passed += 1;
    else if (isFail) mb.failed += 1;
    else if (c.status === 'skipped') mb.skipped += 1;
    else mb.running += 1;
  }

  const total = cases.length;
  const remaining = Math.max(0, total - passed - failed - skipped);
  const executed = passed + failed;
  const passRate = executed > 0 ? Number(((passed / executed) * 100).toFixed(1)) : 0;
  const moduleBreakdown = Array.from(moduleMap.values());

  const dateLabel = new Date(startedAtIso).toLocaleString('zh-CN', {
    hour12: false,
  });

  const failedCases = cases.filter((c) => c.status === 'failed' || c.status === 'timedOut');
  const passedModules = moduleBreakdown.filter((m) => m.failed === 0 && m.passed > 0);

  const lines: string[] = [];
  if (total === 0) {
    lines.push('本次尚未执行到具体测试用例，请检查筛选条件或配置文件。');
  } else if (running > 0) {
    lines.push(
      `测试正在执行中：共 ${total} 条用例，已完成 ${passed + failed + skipped} 条（通过 ${passed} / 失败 ${failed}），当前耗时 ${formatDuration(durationMs)}。`
    );
  } else if (failed === 0 && passed === 0) {
    lines.push(
      `本次共选取 ${moduleBreakdown.length} 个模块、${total} 条用例，均未实际执行（跳过 ${skipped} 条），总耗时 ${formatDuration(durationMs)}，请检查运行日志或筛选条件。`
    );
  } else if (failed === 0) {
    lines.push(
      `本次共回归 ${moduleBreakdown.length} 个模块、${total} 条用例，通过 ${passed} 条${skipped > 0 ? `、跳过 ${skipped} 条` : '，全部通过'}（通过率 ${passRate}%），总耗时 ${formatDuration(durationMs)}，未发现前端报错或异常接口。`
    );
  } else {
    lines.push(
      `本次共回归 ${moduleBreakdown.length} 个模块、${total} 条用例，通过 ${passed} 条（通过率 ${passRate}%），失败 ${failed} 条${newFailures > 0 ? `（其中较上次新增失败 ${newFailures} 条）` : ''}，总耗时 ${formatDuration(durationMs)}。`
    );
    if (passedModules.length > 0) {
      lines.push(
        `• 已通过模块：${passedModules
          .slice(0, 4)
          .map((m) => `${m.moduleName}(${m.passed}/${m.total})`)
          .join('、')}${passedModules.length > 4 ? ' 等' : ''}。`
      );
    }
    const topFailed = failedCases.slice(0, 3);
    for (const fc of topFailed) {
      const reason = fc.friendlyError || fc.errorMessage || '执行异常';
      lines.push(
        `• 失败项${fc.isNewFailure ? '【新增】' : ''}：「${fc.title}」—— ${reason.slice(0, 120)}`
      );
    }
  }

  const conclusionText = lines.join('\n');

  const copyLines = [
    `【自动化测试结论】${workspaceName}`,
    `时间：${dateLabel} | 总计：${total} 条 | 通过：${passed} | 失败：${failed} | 通过率：${passRate}% | 耗时：${formatDuration(durationMs)}`,
    '---',
    conclusionText,
  ];
  if (moduleBreakdown.length > 0) {
    copyLines.push('---', '覆盖目录明细：');
    for (const m of moduleBreakdown) {
      const tag = m.failed > 0 ? '❌ 有失败' : m.passed === m.total ? '✅ 全通过' : '⏳ 进行中';
      copyLines.push(`- ${m.moduleName} (${m.file})：${m.passed}/${m.total} ${tag}`);
    }
  }

  return {
    total,
    passed,
    failed,
    skipped,
    running,
    remaining,
    passRate,
    durationMs,
    newFailures,
    conclusionText,
    copyableReportText: copyLines.join('\n'),
    moduleBreakdown,
  };
}
