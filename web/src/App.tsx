import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  History,
  MonitorPlay,
  Gauge,
  Film,
  Layers,
  AlertCircle,
  ChevronDown,
  SlidersHorizontal,
} from 'lucide-react';
import type {
  RunCaseResult,
  RunListItem,
  ScannedTestCase,
  TestPreset,
  TestRunRecord,
  WorkspaceOverview,
  WorkspaceScanResult,
} from '@shared/types';
import { api, connectStudioWs } from './api';
import { AddWorkspaceModal } from './components/AddWorkspaceModal';
import { WorkspaceEnvModal } from './components/WorkspaceEnvModal';
import { WorkspaceSwitcherPanel } from './components/WorkspaceSwitcherPanel';
import { CaseTreeSidebar } from './components/CaseTreeSidebar';
import { TabExecutionView } from './components/TabExecutionView';
import { TabSummaryView } from './components/TabSummaryView';
import { TabResultsView } from './components/TabResultsView';
import { TabHistoryView } from './components/TabHistoryView';

export default function App() {
  const [workspaces, setWorkspaces] = useState<WorkspaceOverview[]>([]);
  const [activeWsId, setActiveWsId] = useState<string>('');
  const [scan, setScan] = useState<WorkspaceScanResult | null>(null);
  const [presets, setPresets] = useState<TestPreset[]>([]);
  const [scanning, setScanning] = useState(false);

  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [selectedCaseKey, setSelectedCaseKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<1 | 2 | 3 | 4>(1);

  const [runsHistory, setRunsHistory] = useState<RunListItem[]>([]);
  const [activeRun, setActiveRun] = useState<TestRunRecord | null>(null);

  // Quick run options
  const [headed, setHeaded] = useState(false);
  const [slowMo, setSlowMo] = useState<number>(0);
  const [traceMode, setTraceMode] = useState<'on' | 'retain-on-failure'>('on');

  const [addModalOpen, setAddModalOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [envModalWorkspace, setEnvModalWorkspace] = useState<WorkspaceOverview | null>(null);
  const [bannerError, setBannerError] = useState<string>('');
  const [toast, setToast] = useState<string>('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3000);
  }, []);

  const activeWorkspace = useMemo(
    () => workspaces.find((w) => w.id === activeWsId) || null,
    [workspaces, activeWsId]
  );

  // Load workspaces overview on mount
  const loadWorkspaces = useCallback(async (selectId?: string) => {
    try {
      const { workspaces: list } = await api.listWorkspaces();
      setWorkspaces(list);
      if (selectId && list.some((w) => w.id === selectId)) {
        setActiveWsId(selectId);
      } else if (list.length > 0) {
        setActiveWsId((prev) => (prev && list.some((w) => w.id === prev) ? prev : list[0].id));
      } else {
        setActiveWsId('');
      }
    } catch (err) {
      setBannerError((err as Error).message);
    }
  }, []);

  useEffect(() => {
    loadWorkspaces();
  }, [loadWorkspaces]);

  // Load scan, presets & recent runs when workspace changes
  const refreshScan = useCallback(async (wsId: string, forceRescan = false) => {
    if (!wsId) return;
    setBannerError('');
    try {
      if (!forceRescan) {
        const cached = await api.getCachedScan(wsId);
        if (cached.scan) {
          setScan(cached.scan);
          return;
        }
      }
      setScanning(true);
      const { scan: fresh } = await api.scanWorkspace(wsId);
      setScan(fresh);
      loadWorkspaces(wsId);
    } catch (err) {
      setBannerError((err as Error).message);
    } finally {
      setScanning(false);
    }
  }, [loadWorkspaces]);

  const loadPresets = useCallback(async (wsId: string) => {
    if (!wsId) {
      setPresets([]);
      return;
    }
    try {
      const { presets: list } = await api.listPresets(wsId);
      setPresets(list);
    } catch {
      setPresets([]);
    }
  }, []);

  const loadRunsForWorkspace = useCallback(async (wsId: string) => {
    if (!wsId) {
      setRunsHistory([]);
      setActiveRun(null);
      return;
    }
    try {
      const { runs } = await api.listRuns(wsId);
      setRunsHistory(runs);
      if (runs.length > 0) {
        const { run } = await api.getRun(runs[0].id);
        setActiveRun(run);
        // Prefer focusing the first non-setup business case
        const firstBiz =
          run.cases.find((c) => !c.businessDoc?.isSetup && !c.file.includes('.setup.')) ||
          run.cases[0];
        if (firstBiz) {
          setSelectedCaseKey(firstBiz.caseKey);
        }
      } else {
        setActiveRun(null);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    if (!activeWsId) {
      setScan(null);
      setPresets([]);
      setCheckedIds(new Set());
      setActiveRun(null);
      setRunsHistory([]);
      return;
    }
    setCheckedIds(new Set());
    setSelectedCaseKey(null);
    refreshScan(activeWsId, false);
    loadPresets(activeWsId);
    loadRunsForWorkspace(activeWsId);
  }, [activeWsId, refreshScan, loadPresets, loadRunsForWorkspace]);

  // Subscribe to real-time WebSocket updates
  useEffect(() => {
    const disconnect = connectStudioWs((msg) => {
      if (msg.type === 'run:update' || msg.type === 'run:complete') {
        const updated = msg.payload as TestRunRecord;
        if (updated.workspaceId !== activeWsId) return;

        if (msg.type === 'run:complete') {
          // Fetch enriched run with businessDoc & refreshed trace screenshots
          api
            .getRun(updated.id)
            .then(({ run }) => setActiveRun(run))
            .catch(() => setActiveRun(updated));
          api
            .listRuns(updated.workspaceId)
            .then((res) => setRunsHistory(res.runs))
            .catch(() => {});
          loadWorkspaces(updated.workspaceId);
          showToast(
            updated.summary.failed > 0
              ? `执行完成：${updated.summary.passed} 通过 / ${updated.summary.failed} 失败`
              : updated.summary.passed === 0
              ? `执行结束：未实际执行用例（跳过 ${updated.summary.skipped} 条）`
              : updated.summary.skipped > 0
              ? `执行完成：${updated.summary.passed} 通过 / ${updated.summary.skipped} 跳过`
              : `执行完成：全部 ${updated.summary.passed} 条用例通过！`
          );
          return;
        }

        setActiveRun((prev) => {
          if (!prev || prev.id === updated.id || updated.status === 'running') {
            return updated;
          }
          return prev;
        });
        const runningCase = updated.cases.find((c) => c.status === 'running');
        if (runningCase) {
          setSelectedCaseKey((prev) => prev || runningCase.caseKey);
        }
      } else if (msg.type === 'run:log') {
        const payload = msg.payload as { lines?: string[] };
        if (!payload.lines?.length) return;
        setActiveRun((prev) => {
          if (!prev || prev.id !== msg.runId) return prev;
          return {
            ...prev,
            rawLogs: [...prev.rawLogs, ...payload.lines!].slice(-600),
          };
        });
      }
    });
    return disconnect;
  }, [activeWsId, showToast, loadWorkspaces]);

  const runCaseMap = useMemo(() => {
    const map = new Map<string, RunCaseResult>();
    if (activeRun) {
      for (const c of activeRun.cases) {
        map.set(c.caseKey, c);
      }
    }
    return map;
  }, [activeRun]);

  const activeCase = useMemo(() => {
    if (!activeRun) return null;
    if (selectedCaseKey && runCaseMap.has(selectedCaseKey)) {
      return runCaseMap.get(selectedCaseKey)!;
    }
    return (
      activeRun.cases.find((c) => !c.businessDoc?.isSetup && !c.file.includes('.setup.')) ||
      activeRun.cases[0] ||
      null
    );
  }, [activeRun, selectedCaseKey, runCaseMap]);

  const handleToggleChecked = (ids: string[], checked: boolean) => {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (checked) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };

  const handleReplaceChecked = (ids: string[]) => {
    setCheckedIds(new Set(ids));
  };

  const startRunWithCases = async (targetCases: ScannedTestCase[], label?: string) => {
    if (!activeWorkspace || targetCases.length === 0) return;
    const targets = targetCases.map((c) => ({
      id: c.id,
      caseKey: c.caseKey,
      projectName: c.projectName,
      file: c.file,
      ...(c.sourceFile ? { sourceFile: c.sourceFile } : {}),
      line: c.line,
      title: c.title,
      suitePath: c.suitePath,
    }));

    setBannerError('');
    try {
      const { run } = await api.startRun(activeWorkspace.id, {
        headed,
        slowMo,
        traceMode,
        targets,
        label,
      });
      setActiveRun(run);
      if (run.cases.length > 0) {
        setSelectedCaseKey(run.cases[0].caseKey);
      }
      setActiveTab(1);
      showToast(
        label
          ? `已启动套餐「${label}」（${targets.length} 条）...`
          : `已启动 ${targets.length} 条测试用例...`
      );
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleRunSelected = async () => {
    if (!scan) return;
    const selected = scan.cases.filter((c) => checkedIds.has(c.id));
    await startRunWithCases(selected);
  };

  const handleStopRun = async () => {
    if (!activeRun) return;
    try {
      await api.stopRun(activeRun.id);
      showToast('正在停止测试进程...');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleRerunFailed = async () => {
    if (!activeRun) return;
    setBannerError('');
    try {
      const { run } = await api.rerunFailed(activeRun.id);
      setActiveRun(run);
      if (run.cases.length > 0) {
        setSelectedCaseKey(run.cases[0].caseKey);
      }
      setActiveTab(1);
      showToast(`正在重跑 ${run.cases.length} 条失败用例...`);
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleRerunSingleCase = async (target: RunCaseResult) => {
    if (!activeWorkspace || activeRun?.status === 'running') return;
    const matchedScan = scan?.cases.find(
      (sc) =>
        sc.caseKey === target.caseKey ||
        (sc.title === target.title && sc.projectName === target.projectName)
    );
    const runTarget: ScannedTestCase = matchedScan || {
      id: target.id,
      caseKey: target.caseKey,
      projectName: target.projectName,
      file: target.file,
      ...(target.sourceFile ? { sourceFile: target.sourceFile } : {}),
      line: target.line,
      column: 0,
      title: target.title,
      suitePath: target.suitePath,
      tags: [],
    };
    await startRunWithCases([runTarget], `复测：${target.title.slice(0, 32)}`);
  };

  const handleOpenTrace = async (tracePath: string) => {
    if (!activeRun) return;
    try {
      await api.openTrace(activeRun.id, tracePath);
      showToast('已唤起 Playwright 官方 Trace Viewer 窗口');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleSwitchConfig = async (wsId: string, nextConfig: string) => {
    try {
      await api.updateWorkspace(wsId, { configFile: nextConfig });
      await loadWorkspaces(wsId);
      if (wsId === activeWsId) {
        setCheckedIds(new Set());
        await refreshScan(wsId, true);
      }
      showToast(`已切换配置为 ${nextConfig}`);
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleRenameWorkspace = async (wsId: string, name: string) => {
    try {
      await api.updateWorkspace(wsId, { name });
      await loadWorkspaces(activeWsId);
      showToast('已更新项目名称');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleDeleteWorkspace = async (ws: WorkspaceOverview) => {
    if (!window.confirm(`确认从工作台中移除「${ws.name}」？（不会删除本地文件夹）`)) {
      return;
    }
    try {
      await api.deleteWorkspace(ws.id);
      await loadWorkspaces();
      showToast('已移除工作区');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleCreatePreset = async (name: string, description: string, caseKeys: string[]) => {
    if (!activeWsId) return;
    await api.createPreset(activeWsId, { name, description, caseKeys });
    await loadPresets(activeWsId);
    showToast(`已保存测试套餐「${name}」`);
  };

  const handleDeletePreset = async (presetId: string) => {
    if (!activeWsId) return;
    await api.deletePreset(presetId);
    await loadPresets(activeWsId);
    showToast('已删除测试套餐');
  };

  const handleSelectHistoryRun = async (runId: string, targetTab?: 1 | 2 | 3) => {
    if (!runId) return;
    try {
      const { run } = await api.getRun(runId);
      setActiveRun(run);
      const firstBiz =
        run.cases.find((c) => !c.businessDoc?.isSetup && !c.file.includes('.setup.')) ||
        run.cases[0];
      if (firstBiz) {
        setSelectedCaseKey(firstBiz.caseKey);
      }
      if (targetTab) {
        setActiveTab(targetTab);
      }
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleUpdateRunLabel = async (runId: string, label: string) => {
    try {
      await api.updateRunLabel(runId, label);
      setRunsHistory((prev) =>
        prev.map((r) => (r.id === runId ? { ...r, label: label.trim() || undefined } : r))
      );
      if (activeRun?.id === runId) {
        setActiveRun((prev) =>
          prev ? { ...prev, options: { ...prev.options, label: label.trim() || undefined } } : prev
        );
      }
      showToast('已保存历史记录备注');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const handleDeleteRun = async (runId: string) => {
    try {
      await api.deleteRun(runId);
      const nextList = runsHistory.filter((r) => r.id !== runId);
      setRunsHistory(nextList);
      if (activeRun?.id === runId) {
        if (nextList.length > 0) {
          await handleSelectHistoryRun(nextList[0].id);
        } else {
          setActiveRun(null);
          setSelectedCaseKey(null);
        }
      }
      if (activeWsId) loadWorkspaces(activeWsId);
      showToast('已删除该条历史测试记录');
    } catch (err) {
      setBannerError((err as Error).message);
    }
  };

  const isRunning = activeRun?.status === 'running';
  const failedCount = activeRun?.summary.failed || 0;
  const isViewingOlderRun = Boolean(
    activeRun && runsHistory.length > 0 && runsHistory[0].id !== activeRun.id
  );

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Top Bar */}
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-4 py-2">
        <div className="flex flex-wrap items-center gap-2">
          <div className="mr-1 flex items-center gap-2">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-white shadow">
              <Layers className="h-4 w-4" />
            </span>
            <div>
              <div className="text-sm font-bold leading-tight text-slate-100">AI Test Studio</div>
              <div className="text-[10px] leading-tight text-slate-400">多项目自动化测试工作台</div>
            </div>
          </div>

          {/* Rich Project Switcher Trigger */}
          <button
            onClick={() => setSwitcherOpen(true)}
            className="inline-flex max-w-[340px] items-center gap-2 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-left text-xs transition hover:border-blue-500/60"
            title="点击切换本地测试项目文件夹或配置文件"
          >
            <FolderOpen className="h-4 w-4 shrink-0 text-blue-400" />
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold text-slate-100">
                {activeWorkspace ? activeWorkspace.name : '请选择或添加测试项目'}
              </div>
              {activeWorkspace && (
                <div className="truncate text-[10px] text-slate-400">
                  {activeWorkspace.configFile} · {activeWorkspace.businessCases} 条业务用例
                </div>
              )}
            </div>
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          </button>

          <button
            onClick={() => setAddModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            添加文件夹
          </button>

          {activeWorkspace && (
            <button
              onClick={() => setEnvModalWorkspace(activeWorkspace)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                activeWorkspace.envFile || activeWorkspace.activeEnvCount > 0
                  ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                  : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-slate-100'
              }`}
              title="配置当前工作区的 .env 文件与自定义环境变量（扫描与运行时自动注入）"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>环境变量</span>
              {(activeWorkspace.envFile || activeWorkspace.activeEnvCount > 0) && (
                <span className="rounded bg-emerald-500/25 px-1.5 py-0.2 text-[10px] font-semibold text-emerald-200">
                  {activeWorkspace.envFile
                    ? activeWorkspace.activeEnvCount > 0
                      ? `${activeWorkspace.envFile} +${activeWorkspace.activeEnvCount}`
                      : activeWorkspace.envFile
                    : `${activeWorkspace.activeEnvCount} 项`}
                </span>
              )}
            </button>
          )}
        </div>

        {/* Right Controls: Run Options + History */}
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            onClick={() => setHeaded((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition ${
              headed
                ? 'border-blue-500/50 bg-blue-500/20 text-blue-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
            }`}
            title="开启后运行 UI 测试时弹出真实浏览器窗口"
          >
            <MonitorPlay className="h-3.5 w-3.5" />
            {headed ? '显示浏览器' : '无头模式'}
          </button>

          <button
            onClick={() => setSlowMo((v) => (v === 0 ? 800 : 0))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition ${
              slowMo > 0
                ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
            }`}
            title="慢动作 0.8s 方便肉眼观察点击和输入"
          >
            <Gauge className="h-3.5 w-3.5" />
            {slowMo > 0 ? '慢动作 0.8s' : '全速运行'}
          </button>

          <button
            onClick={() => setTraceMode((v) => (v === 'on' ? 'retain-on-failure' : 'on'))}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 font-medium transition ${
              traceMode === 'on'
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-slate-950 text-slate-400 hover:text-slate-200'
            }`}
            title="全程录制 Trace 可自动解锁高清 DOM 回放与时间轴"
          >
            <Film className="h-3.5 w-3.5" />
            {traceMode === 'on' ? '录制 Trace/截图' : '仅失败录 Trace'}
          </button>

          <button
            onClick={() => setActiveTab(4)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 font-medium transition ${
              activeTab === 4
                ? 'border-blue-500/50 bg-blue-500/20 text-blue-200'
                : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-white'
            }`}
            title="打开历史测试记录与趋势分析"
          >
            <History className="h-3.5 w-3.5 text-blue-400" />
            历史记录 ({runsHistory.length})
          </button>
        </div>
      </header>

      {/* Error Banner */}
      {bannerError && (
        <div className="flex items-center justify-between gap-3 border-b border-rose-500/30 bg-rose-950/60 px-4 py-2 text-xs text-rose-200">
          <div className="flex min-w-0 items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
            <span className="break-words">{bannerError}</span>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {activeWorkspace && (
              <button
                onClick={() => setEnvModalWorkspace(activeWorkspace)}
                className="rounded border border-rose-400/40 bg-rose-500/20 px-2 py-0.5 text-[11px] font-medium text-rose-100 hover:bg-rose-500/30"
              >
                配置环境变量
              </button>
            )}
            <button onClick={() => setBannerError('')} className="text-rose-300 hover:text-white">
              关闭
            </button>
          </div>
        </div>
      )}

      {/* Main Split Workspace */}
      <div className="flex flex-1 overflow-hidden">
        <CaseTreeSidebar
          cases={scan?.cases || []}
          presets={presets}
          checkedIds={checkedIds}
          onToggleChecked={handleToggleChecked}
          onReplaceChecked={handleReplaceChecked}
          selectedCaseKey={selectedCaseKey}
          onSelectCase={(key) => {
            setSelectedCaseKey(key);
            setActiveTab(1);
          }}
          runCaseMap={runCaseMap}
          isRunning={Boolean(isRunning)}
          scanning={scanning}
          onRunSelected={handleRunSelected}
          onRunCasesDirect={startRunWithCases}
          onStopRun={handleStopRun}
          onRerunFailed={handleRerunFailed}
          onRescan={() => activeWsId && refreshScan(activeWsId, true)}
          onCreatePreset={handleCreatePreset}
          onDeletePreset={handleDeletePreset}
          failedCount={failedCount}
        />

        {/* Right Main 3-Tab Workbench */}
        <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-slate-950">
          <div className="flex items-center justify-between border-b border-slate-800 bg-slate-900/60 px-4">
            <div className="flex items-center gap-1">
              <button
                onClick={() => setActiveTab(1)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 1
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                1. 执行过程（中文步骤与画面）
              </button>
              <button
                onClick={() => setActiveTab(2)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 2
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                2. 本次测试目录与结论
                {activeRun && (
                  <span className="ml-1.5 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                    {activeRun.summary.passRate}%
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveTab(3)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 3
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                3. 测试结果与报告导出
                {failedCount > 0 && (
                  <span className="ml-1.5 rounded-full bg-rose-500/25 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                    {failedCount} 失败
                  </span>
                )}
              </button>
              <button
                onClick={() => setActiveTab(4)}
                className={`border-b-2 px-4 py-3 text-xs font-semibold transition ${
                  activeTab === 4
                    ? 'border-blue-500 text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                4. 历史测试记录
                <span className="ml-1.5 rounded-full bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                  {runsHistory.length}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              {isViewingOlderRun && activeRun && activeTab !== 4 && (
                <div className="flex items-center gap-2 rounded-full border border-amber-500/40 bg-amber-500/15 px-3 py-1 text-[11px] text-amber-200">
                  <span>
                    正在回看历史：
                    {new Date(activeRun.startedAt).toLocaleString('zh-CN', {
                      month: '2-digit',
                      day: '2-digit',
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    })}
                  </span>
                  <button
                    onClick={() => runsHistory[0] && handleSelectHistoryRun(runsHistory[0].id)}
                    className="rounded bg-amber-500/30 px-1.5 py-0.2 font-semibold text-amber-100 hover:bg-amber-500/45"
                  >
                    回到最新
                  </button>
                </div>
              )}

              {toast && (
                <span className="rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-medium text-emerald-300">
                  {toast}
                </span>
              )}
            </div>
          </div>

          <div className="flex-1 overflow-hidden">
            {activeTab === 1 && (
              <TabExecutionView
                runId={activeRun?.id || null}
                activeCase={activeCase}
                rawLogs={activeRun?.rawLogs || []}
                isRunning={isRunning}
                onOpenTrace={handleOpenTrace}
                onRerunCase={handleRerunSingleCase}
              />
            )}
            {activeTab === 2 && (
              <TabSummaryView
                run={activeRun}
                isRunning={isRunning}
                onJumpToCase={(key) => {
                  setSelectedCaseKey(key);
                  setActiveTab(1);
                }}
                onRerunCase={handleRerunSingleCase}
              />
            )}
            {activeTab === 3 && (
              <TabResultsView
                run={activeRun}
                isRunning={isRunning}
                onJumpToCase={(key) => {
                  setSelectedCaseKey(key);
                  setActiveTab(1);
                }}
                onOpenTrace={handleOpenTrace}
                onRerunCase={handleRerunSingleCase}
              />
            )}
            {activeTab === 4 && (
              <TabHistoryView
                runs={runsHistory}
                activeRunId={activeRun?.id || null}
                onOpenRun={handleSelectHistoryRun}
                onUpdateLabel={handleUpdateRunLabel}
                onDeleteRun={handleDeleteRun}
              />
            )}
          </div>
        </main>
      </div>

      <WorkspaceSwitcherPanel
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        workspaces={workspaces}
        activeWsId={activeWsId}
        onSelectWorkspace={(id) => setActiveWsId(id)}
        onSwitchConfig={handleSwitchConfig}
        onRenameWorkspace={handleRenameWorkspace}
        onDeleteWorkspace={handleDeleteWorkspace}
        onOpenAddModal={() => setAddModalOpen(true)}
        onOpenEnvModal={(ws) => setEnvModalWorkspace(ws)}
      />

      <WorkspaceEnvModal
        open={Boolean(envModalWorkspace)}
        workspace={envModalWorkspace}
        onClose={() => setEnvModalWorkspace(null)}
        onSaved={async (shouldRescan) => {
          const targetId = envModalWorkspace?.id;
          if (shouldRescan && targetId) {
            if (targetId === activeWsId) {
              await loadWorkspaces(activeWsId);
              await refreshScan(targetId, true);
            } else {
              try {
                await api.scanWorkspace(targetId);
              } catch (err) {
                setBannerError((err as Error).message);
              }
              await loadWorkspaces(activeWsId);
            }
            showToast('环境变量已保存并完成重新扫描');
          } else {
            await loadWorkspaces(activeWsId);
            showToast('工作区环境变量已保存');
          }
        }}
      />

      <AddWorkspaceModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={async (ws) => {
          await loadWorkspaces(ws.id);
          await refreshScan(ws.id, true);
          showToast(`已添加工作区「${ws.name}」`);
        }}
      />
    </div>
  );
}
