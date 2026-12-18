import React, { useMemo, useState } from 'react';
import {
  Copy,
  Check,
  FileText,
  FolderTree,
  PlayCircle,
  Target,
  GitBranch,
  CheckCircle2,
  XCircle,
  ShieldCheck,
  RotateCcw,
} from 'lucide-react';
import type { RunCaseResult, TestRunRecord } from '@shared/types';
import { formatDuration } from '../api';

interface Props {
  run: TestRunRecord | null;
  isRunning?: boolean;
  onJumpToCase: (caseKey: string) => void;
  onRerunCase?: (target: RunCaseResult) => void;
}

function buildRichCopyText(
  run: TestRunRecord,
  businessCases: RunCaseResult[],
  setupCases: RunCaseResult[]
): string {
  const passed = businessCases.filter((c) => c.status === 'passed').length;
  const failed = businessCases.filter((c) => c.status === 'failed' || c.status === 'timedOut').length;
  const total = businessCases.length;
  const rate = total > 0 ? ((passed / total) * 100).toFixed(1) : '0';
  const started = new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false });

  const lines: string[] = [
    `【自动化测试报告】${run.workspaceName}`,
    `时间：${started} | 业务用例：${total} 条（通过 ${passed} / 失败 ${failed}，通过率 ${rate}%）| 总耗时：${formatDuration(run.summary.durationMs)}`,
  ];

  if (setupCases.length > 0) {
    const setupOk = setupCases.every((s) => s.status === 'passed');
    lines.push(`前置环境准备：${setupOk ? '✅ 通过' : '❌ 失败'} (${setupCases.map((s) => s.title).join('、')})`);
  }

  lines.push('---');
  for (const c of businessCases) {
    const icon = c.status === 'passed' ? '✅' : c.status === 'failed' || c.status === 'timedOut' ? '❌' : '⚪';
    const doc = c.businessDoc;
    lines.push(`${icon} 【${doc?.featureName || c.suitePath[0] || '业务用例'}】${c.title} (${formatDuration(c.durationMs)})`);
    if (doc?.goal) lines.push(`   • 测试目标：${doc.goal}`);
    if (doc?.flowSteps?.length) {
      lines.push(`   • 测试流程：${doc.flowSteps.map((s, i) => `${i + 1}.${s}`).join(' → ')}`);
    }
    if (doc?.verifiedChecks?.length) {
      lines.push(
        `   • 核心验证：${doc.verifiedChecks
          .slice(0, 5)
          .map((ck) => `${ck.status === 'passed' ? '✔' : '✖'}${ck.text}`)
          .join('；')}`
      );
    }
    if (c.friendlyError) {
      lines.push(`   • 失败原因：${c.friendlyError}`);
    }
  }
  return lines.join('\n');
}

export const TabSummaryView: React.FC<Props> = ({
  run,
  isRunning = false,
  onJumpToCase,
  onRerunCase,
}) => {
  const [copied, setCopied] = useState(false);

  const { businessCases, setupCases, bizStats, richConclusion, copyText } = useMemo(() => {
    if (!run) {
      return {
        businessCases: [] as RunCaseResult[],
        setupCases: [] as RunCaseResult[],
        bizStats: { total: 0, passed: 0, failed: 0, skipped: 0, newFailures: 0, passRate: 0, modules: 0 },
        richConclusion: '',
        copyText: '',
      };
    }

    const setup = run.cases.filter(
      (c) =>
        c.businessDoc?.isSetup ||
        c.projectName.toLowerCase().endsWith('-setup') ||
        c.file.toLowerCase().includes('.setup.')
    );
    const biz = run.cases.filter((c) => !setup.includes(c));
    const displayBiz = biz.length > 0 ? biz : run.cases;
    const displaySetup = biz.length > 0 ? setup : [];

    const passed = displayBiz.filter((c) => c.status === 'passed').length;
    const failed = displayBiz.filter((c) => c.status === 'failed' || c.status === 'timedOut').length;
    const skipped = displayBiz.filter((c) => c.status === 'skipped').length;
    const newFailures = displayBiz.filter((c) => c.isNewFailure).length;
    const executed = passed + failed;
    const passRate = executed > 0 ? Number(((passed / executed) * 100).toFixed(1)) : 0;
    const modules = new Set(displayBiz.map((c) => c.businessDoc?.featureName || c.suitePath[0] || c.file)).size;

    const featureNames = Array.from(
      new Set(displayBiz.map((c) => c.businessDoc?.featureName || c.suitePath[0] || c.title))
    );

    const conclusionLines: string[] = [];
    if (displayBiz.length === 0) {
      conclusionLines.push('本次暂无业务用例执行记录。');
    } else {
      const outcomeLabel =
        failed > 0
          ? `，失败 ${failed} 条${skipped > 0 ? `，跳过 ${skipped} 条` : ''}`
          : passed === 0
          ? `，均未实际执行（跳过 ${skipped} 条）`
          : skipped > 0
          ? `，跳过 ${skipped} 条`
          : '，全部通过';
      conclusionLines.push(
        `本次重点验证了「${featureNames.slice(0, 3).join('」「')}${featureNames.length > 3 ? '」等' : '」'}共 ${displayBiz.length} 条业务用例，通过 ${passed} 条（通过率 ${passRate}%）${outcomeLabel}，总耗时 ${formatDuration(run.summary.durationMs)}。`
      );
      if (displayBiz.length === 1 && displayBiz[0].businessDoc) {
        const d = displayBiz[0].businessDoc;
        if (d.goal) conclusionLines.push(`• 测试目标：${d.goal}`);
        if (d.flowSteps.length > 0) {
          conclusionLines.push(
            `• 执行流程：${d.flowSteps.map((st, idx) => `${idx + 1}. ${st}`).join(' → ')}`
          );
        }
        if (d.verifiedChecks.length > 0) {
          conclusionLines.push(
            `• 关键验证：已完成 ${d.verifiedChecks.length} 项核心业务断言（含页面交互、数据落库与灰盒无报错监控）。`
          );
        }
        if (displayBiz[0].friendlyError || displayBiz[0].errorMessage) {
          conclusionLines.push(
            `• 失败原因：${displayBiz[0].friendlyError || displayBiz[0].errorMessage}`
          );
        }
      } else if (failed > 0) {
        const failedItems = displayBiz
          .filter((c) => c.status === 'failed' || c.status === 'timedOut')
          .slice(0, 3);
        for (const fc of failedItems) {
          conclusionLines.push(
            `• 失败项${fc.isNewFailure ? '【新增】' : ''}：「${fc.title}」—— ${fc.friendlyError || fc.errorMessage || '执行异常'}`
          );
        }
      }
    }

    return {
      businessCases: displayBiz,
      setupCases: displaySetup,
      bizStats: {
        total: displayBiz.length,
        passed,
        failed,
        skipped,
        newFailures,
        passRate,
        modules,
      },
      richConclusion: conclusionLines.join('\n'),
      copyText: buildRichCopyText(run, displayBiz, displaySetup),
    };
  }, [run]);

  if (!run) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 p-8 text-sm text-slate-400">
        <FolderTree className="h-10 w-10 text-slate-700" />
        <p className="font-medium text-slate-300">尚未有运行记录</p>
        <p className="text-xs text-slate-500">
          勾选左侧用例并运行后，这里会清楚展示本次测了什么功能、测试目标、完整流程和中文结论。
        </p>
      </div>
    );
  }

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(copyText);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore
    }
  };

  return (
    <div className="h-full overflow-y-auto p-5">
      <div className="w-full space-y-4">
        {/* KPI Row (Focused on Business Cases) */}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-xs text-slate-400">业务用例总数</div>
            <div className="mt-1 text-2xl font-bold text-slate-100">{bizStats.total}</div>
            <div className="mt-0.5 text-[11px] text-slate-500">覆盖 {bizStats.modules} 个业务模块</div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-xs text-slate-400">业务通过率</div>
            <div
              className={`mt-1 text-2xl font-bold ${
                bizStats.failed === 0 && bizStats.passed > 0
                  ? 'text-emerald-400'
                  : bizStats.passRate >= 80
                  ? 'text-amber-300'
                  : 'text-rose-400'
              }`}
            >
              {bizStats.passRate}%
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              通过 {bizStats.passed} · 跳过 {bizStats.skipped}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-xs text-slate-400">失败 / 较上次新增</div>
            <div className="mt-1 flex items-baseline gap-2">
              <span
                className={`text-2xl font-bold ${
                  bizStats.failed > 0 ? 'text-rose-400' : 'text-emerald-400'
                }`}
              >
                {bizStats.failed}
              </span>
              {bizStats.newFailures > 0 && (
                <span className="rounded-full bg-rose-500/20 px-2 py-0.5 text-[11px] font-semibold text-rose-300">
                  +{bizStats.newFailures} 新增
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {bizStats.failed > 0
                ? '可切到 Tab 3 查看报错详情'
                : bizStats.passed === 0 && bizStats.skipped > 0
                ? '用例未实际执行，请查看原始日志'
                : '本次回归无阻塞缺陷'}
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3.5">
            <div className="text-xs text-slate-400">总耗时</div>
            <div className="mt-1 text-2xl font-bold text-slate-100">
              {formatDuration(run.summary.durationMs)}
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500">
              {new Date(run.startedAt).toLocaleString('zh-CN', { hour12: false })}
            </div>
          </div>
        </div>

        {/* Precondition Setup Strip (Separated from Business Cases) */}
        {setupCases.length > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900/50 px-3.5 py-2 text-xs">
            <div className="flex flex-wrap items-center gap-2 text-slate-300">
              <ShieldCheck className="h-4 w-4 text-emerald-400" />
              <span className="font-medium text-slate-400">前置环境准备：</span>
              {setupCases.map((sc) => (
                <button
                  key={sc.id}
                  onClick={() => onJumpToCase(sc.caseKey)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-[11px] text-slate-200 hover:border-blue-500/50"
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      sc.status === 'passed' ? 'bg-emerald-400' : 'bg-rose-500'
                    }`}
                  />
                  <span>{sc.title}</span>
                  <span className="font-mono text-[10px] text-slate-500">
                    {formatDuration(sc.durationMs)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Executive Chinese Conclusion Card */}
        <div className="rounded-xl border border-slate-800 border-l-4 border-l-blue-500 bg-slate-900/80 p-4">
          <div className="mb-2.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <FileText className="h-4 w-4 text-blue-400" />
              <span>本次测试自动中文结论</span>
            </div>
            <button
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-400" /> 已复制，可直接发群
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" /> 一键复制结论发群
                </>
              )}
            </button>
          </div>
          <div className="whitespace-pre-line rounded-lg bg-slate-950/70 p-3.5 text-xs leading-6 text-slate-200">
            {richConclusion}
          </div>
        </div>

        {/* Detailed Business Case Cards: Feature + Goal + Flow + Verified Checks */}
        <div className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h3 className="text-sm font-semibold text-slate-100">
              本次业务测试说明（功能 · 目标 · 完整流程 · 验收结果）
            </h3>
            <span className="text-xs text-slate-500">共 {businessCases.length} 项业务场景</span>
          </div>

          {businessCases.map((c) => {
            const doc = c.businessDoc;
            const isFail = c.status === 'failed' || c.status === 'timedOut';
            return (
              <div
                key={c.id}
                className={`overflow-hidden rounded-xl border bg-slate-900/75 ${
                  isFail ? 'border-rose-500/45' : 'border-slate-800'
                }`}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-900 px-4 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      {c.status === 'passed' ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                      ) : isFail ? (
                        <XCircle className="h-4 w-4 shrink-0 text-rose-400" />
                      ) : (
                        <span className="h-3 w-3 shrink-0 rounded-full bg-slate-500" />
                      )}
                      <span className="rounded bg-blue-500/15 px-2 py-0.5 text-[11px] font-semibold text-blue-300">
                        {doc?.featureName || c.suitePath[0] || c.projectName || '默认项目'}
                      </span>
                      <h4 className="text-sm font-semibold text-slate-100">{c.title}</h4>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    <span className="font-mono text-xs text-slate-400">
                      {formatDuration(c.durationMs)}
                    </span>
                    {onRerunCase && (
                      <button
                        onClick={() => onRerunCase(c)}
                        className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                        title={
                          isRunning
                            ? '当前有任务执行中，点击后将把本条用例加入排队队列'
                            : '按当前运行配置复测本条用例'
                        }
                      >
                        <RotateCcw className="h-3.5 w-3.5" /> {isRunning ? '排队复测' : '复测'}
                      </button>
                    )}
                    <button
                      onClick={() => onJumpToCase(c.caseKey)}
                      className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-500/25"
                    >
                      <PlayCircle className="h-3.5 w-3.5" /> 回放画面与步骤
                    </button>
                  </div>
                </div>

                {/* Card Body: 3 Clear Sections */}
                <div className="space-y-3.5 p-4 text-xs">
                  {/* 1. Feature & Goal */}
                  <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-3">
                    <div className="mb-1.5 flex items-center gap-1.5 font-semibold text-slate-200">
                      <Target className="h-3.5 w-3.5 text-amber-400" />
                      <span>测试功能与目标</span>
                    </div>
                    <p className="leading-relaxed text-slate-300">
                      {doc?.goal || `验证「${c.title}」核心功能链路正常。`}
                    </p>
                    {doc && doc.objectives.length > 0 && (
                      <ul className="mt-2 space-y-1 border-t border-slate-800/80 pt-2 text-[11.5px] text-slate-300">
                        {doc.objectives.map((obj, idx) => (
                          <li key={idx} className="flex items-start gap-2">
                            <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-slate-800 font-mono text-[10px] font-semibold text-amber-300">
                              {idx + 1}
                            </span>
                            <span>{obj}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {/* 2. Business Flow Steps */}
                  {doc && doc.flowSteps.length > 0 && (
                    <div className="rounded-lg border border-slate-800/90 bg-slate-950/60 p-3">
                      <div className="mb-2 flex items-center gap-1.5 font-semibold text-slate-200">
                        <GitBranch className="h-3.5 w-3.5 text-blue-400" />
                        <span>测试执行流程（共 {doc.flowSteps.length} 步）</span>
                      </div>
                      <div className="flex flex-wrap items-center gap-y-2">
                        {doc.flowSteps.map((stepText, idx) => (
                          <React.Fragment key={idx}>
                            <div className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700/80 bg-slate-900 px-2.5 py-1.5 text-[11.5px] text-slate-200">
                              <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-blue-600/30 font-mono text-[10px] font-bold text-blue-300">
                                {idx + 1}
                              </span>
                              <span>{stepText}</span>
                            </div>
                            {idx < doc.flowSteps.length - 1 && (
                              <span className="mx-1.5 text-slate-600">→</span>
                            )}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* 3. Verified Business Checks */}
                  {doc && doc.verifiedChecks.length > 0 && (
                    <div>
                      <div className="mb-1.5 text-[11.5px] font-semibold text-slate-400">
                        实际验证检查点（{doc.verifiedChecks.length} 项）
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        {doc.verifiedChecks.map((ck, idx) => (
                          <span
                            key={idx}
                            className={`rounded-md border px-2 py-0.5 text-[11px] ${
                              ck.status === 'passed'
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                            }`}
                          >
                            {ck.status === 'passed' ? '✔' : '✖'} {ck.text}
                          </span>
                        ))}
                      </div>
                    </div>
                  )}

                  {(doc?.failureDiagnosis || c.friendlyError) && (
                    <div className="space-y-1.5 rounded-lg border border-rose-500/40 bg-rose-950/45 px-3 py-2.5 text-xs text-rose-100">
                      <div className="flex flex-wrap items-center gap-2 font-semibold">
                        {doc?.failureDiagnosis?.category && (
                          <span className="rounded bg-rose-500/25 px-1.5 py-0.5 text-[10.5px] text-rose-200">
                            {doc.failureDiagnosis.category}
                          </span>
                        )}
                        <span>{doc?.failureDiagnosis?.headline || c.friendlyError}</span>
                      </div>
                      {doc?.failureDiagnosis?.actual && (
                        <div className="text-[11.5px] text-rose-200/90">
                          <span className="text-rose-300">实际现场：</span>
                          {doc.failureDiagnosis.actual}
                        </div>
                      )}
                      {doc?.failureDiagnosis?.suggestions?.[0] && (
                        <div className="text-[11.5px] text-amber-200/95">
                          <span className="text-amber-300">排查建议：</span>
                          {doc.failureDiagnosis.suggestions[0]}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
