import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2 } from 'lucide-react';
import type {
  AuthUser,
  RunCaseResult,
  RunListItem,
  ScannedTestCase,
  TaskQueueItem,
  TestPreset,
  TestRunRecord,
  WorkspaceOverview,
  WorkspaceScanResult,
} from '@shared/types';
import { api, connectStudioWs, setUnauthorizedHandler } from './api';
import { LoginPage } from './components/LoginPage';
import { AppSidebar, type NavSection } from './components/AppSidebar';
import { ChangePasswordModal } from './components/ChangePasswordModal';
import { AddWorkspaceModal } from './components/AddWorkspaceModal';
import { HomeView } from './components/HomeView';
import { ProjectsView } from './components/ProjectsView';
import { ProjectDetailView, type ProjectDetailTab } from './components/ProjectDetailView';
import { TasksView } from './components/TasksView';
import { ReportsView } from './components/ReportsView';
import { ExecutionWorkbenchView } from './components/ExecutionWorkbenchView';

type AppRoute =
  | { kind: 'home' }
  | { kind: 'projects' }
  | { kind: 'project-detail'; workspaceId: string; tab: ProjectDetailTab }
  | { kind: 'tasks' }
  | { kind: 'reports' }
  | {
      kind: 'execution';
      runId: string;
      from: 'home' | 'projects' | 'tasks' | 'reports';
      fromWorkspaceId?: string;
      initialTab: 1 | 2 | 3 | 4;
      focusRunning: boolean;
    };

export default function App() {
  // Authentication state
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [usingDefaultAdmin, setUsingDefaultAdmin] = useState(false);
  const [defaultUsername, setDefaultUsername] = useState('admin');
  const [changePwdOpen, setChangePwdOpen] = useState(false);

  // Navigation & layout state
  const [route, setRoute] = useState<AppRoute>({ kind: 'home' });
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  // Core data state
  const [workspaces, setWorkspaces] = useState<WorkspaceOverview[]>([]);
  const [tasks, setTasks] = useState<TaskQueueItem[]>([]);
  const [allRuns, setAllRuns] = useState<RunListItem[]>([]);

  // Active project scan / presets cache
  const [scanByWs, setScanByWs] = useState<Record<string, WorkspaceScanResult | null>>({});
  const [presetsByWs, setPresetsByWs] = useState<Record<string, TestPreset[]>>({});
  const [scanningWsId, setScanningWsId] = useState<string | null>(null);

  // Active execution run detail
  const [activeRun, setActiveRun] = useState<TestRunRecord | null>(null);
  const [loadingRun, setLoadingRun] = useState(false);

  // Global quick run options
  const [headed, setHeaded] = useState(false);
  const [slowMo, setSlowMo] = useState<number>(0);
  const [traceMode, setTraceMode] = useState<'on' | 'retain-on-failure'>('on');

  // Feedback banners
  const [bannerError, setBannerError] = useState('');
  const [toast, setToast] = useState('');

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? '' : prev));
    }, 3200);
  }, []);

  // Check authentication status on mount
  useEffect(() => {
    setUnauthorizedHandler(() => {
      setUser(null);
      setActiveRun(null);
    });
    api
      .getAuthStatus()
      .then((res) => {
        setUsingDefaultAdmin(Boolean(res.usingDefaultAdmin));
        setDefaultUsername(res.defaultUsername || 'admin');
        setUser(res.authenticated ? res.user : null);
      })
      .catch(() => {
        setUser(null);
      })
      .finally(() => setAuthChecking(false));

    return () => setUnauthorizedHandler(null);
  }, []);

  const loadWorkspaces = useCallback(async () => {
    try {
      const { workspaces: list } = await api.listWorkspaces();
      setWorkspaces(list);
    } catch (err) {
      setBannerError((err as Error).message);
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const { tasks: list } = await api.listTasks(50);
      setTasks(list);
    } catch {
      // ignore
    }
  }, []);

  const loadAllRuns = useCallback(async () => {
    try {
      const { runs } = await api.listRuns(undefined, 150);
      setAllRuns(runs);
    } catch {
      // ignore
    }
  }, []);

  // Load initial data once authenticated
  useEffect(() => {
    if (!user) return;
    loadWorkspaces();
    loadTasks();
    loadAllRuns();
  }, [user, loadWorkspaces, loadTasks, loadAllRuns]);

  // Real-time WebSocket subscription (only when logged in)
  useEffect(() => {
    if (!user) return;
    const disconnect = connectStudioWs((msg) => {
      if (msg.type === 'tasks:update') {
        const payload = msg.payload as { tasks?: TaskQueueItem[] };
        if (Array.isArray(payload.tasks)) {
          setTasks(payload.tasks);
        }
        return;
      }

      if (msg.type === 'run:update' || msg.type === 'run:complete') {
        const updated = msg.payload as TestRunRecord;

        // Keep global runs list synchronized
        setAllRuns((prev) => {
          const exists = prev.some((r) => r.id === updated.id);
          const summaryItem: RunListItem = {
            id: updated.id,
            workspaceId: updated.workspaceId,
            workspaceName: updated.workspaceName,
            configFile: updated.configFile,
            status: updated.status,
            startedAt: updated.startedAt,
            finishedAt: updated.finishedAt,
            durationMs: updated.durationMs,
            total: updated.summary.total,
            passed: updated.summary.passed,
            failed: updated.summary.failed,
            skipped: updated.summary.skipped,
            passRate: updated.summary.passRate,
            newFailures: updated.summary.newFailures,
            label: updated.options.label,
          };
          if (exists) {
            return prev.map((r) => (r.id === updated.id ? summaryItem : r));
          }
          return [summaryItem, ...prev];
        });

        if (msg.type === 'run:complete') {
          setActiveRun((prev) => {
            if (prev && prev.id === updated.id) {
              api
                .getRun(updated.id)
                .then(({ run }) => setActiveRun((cur) => (cur?.id === updated.id ? run : cur)))
                .catch(() => {});
              return updated;
            }
            return prev;
          });
          loadAllRuns();
          loadWorkspaces();
          showToast(
            updated.status === 'stopped'
              ? `任务已停止（${updated.workspaceName}）`
              : updated.summary.failed > 0
              ? `执行完成（${updated.workspaceName}）：${updated.summary.passed} 通过 / ${updated.summary.failed} 失败`
              : `执行完成（${updated.workspaceName}）：全部 ${updated.summary.passed} 条通过！`
          );
          return;
        }

        // Real-time update for currently viewed execution run
        setActiveRun((prev) => (prev && prev.id === updated.id ? updated : prev));
      } else if (msg.type === 'run:log') {
        const payload = msg.payload as { lines?: string[] };
        if (!payload.lines?.length) return;
        setActiveRun((prev) => {
          if (!prev || prev.id !== msg.runId) return prev;
          return {
            ...prev,
            rawLogs: [...prev.rawLogs, ...payload.lines!].slice(-800),
          };
        });
      }
    });

    return disconnect;
  }, [user, loadAllRuns, loadWorkspaces, showToast]);

  // Project scan & presets loaders
  const refreshScan = useCallback(
    async (wsId: string, forceRescan = false) => {
      if (!wsId) return;
      setBannerError('');
      try {
        if (!forceRescan) {
          const cached = await api.getCachedScan(wsId);
          if (cached.scan) {
            setScanByWs((prev) => ({ ...prev, [wsId]: cached.scan }));
            return;
          }
        }
        setScanningWsId(wsId);
        const { scan } = await api.scanWorkspace(wsId);
        setScanByWs((prev) => ({ ...prev, [wsId]: scan }));
        await loadWorkspaces();
      } catch (err) {
        setBannerError((err as Error).message);
      } finally {
        setScanningWsId((cur) => (cur === wsId ? null : cur));
      }
    },
    [loadWorkspaces]
  );

  const loadPresets = useCallback(async (wsId: string) => {
    if (!wsId) return;
    try {
      const { presets } = await api.listPresets(wsId);
      setPresetsByWs((prev) => ({ ...prev, [wsId]: presets }));
    } catch {
      setPresetsByWs((prev) => ({ ...prev, [wsId]: [] }));
    }
  }, []);

  // Automatically load scan & presets when entering project detail
  useEffect(() => {
    if (!user || route.kind !== 'project-detail') return;
    const wsId = route.workspaceId;
    if (!(wsId in scanByWs)) {
      refreshScan(wsId, false);
    }
    loadPresets(wsId);
  }, [user, route, scanByWs, refreshScan, loadPresets]);

  // Open an execution run workbench
  const openExecutionRun = useCallback(
    async (
      runId: string,
      opts: {
        from: 'home' | 'projects' | 'tasks' | 'reports';
        fromWorkspaceId?: string;
        initialTab?: 1 | 2 | 3 | 4;
        focusRunning?: boolean;
      }
    ) => {
      setBannerError('');
      setRoute({
        kind: 'execution',
        runId,
        from: opts.from,
        fromWorkspaceId: opts.fromWorkspaceId,
        initialTab: opts.initialTab ?? 1,
        focusRunning: opts.focusRunning ?? true,
      });
      setLoadingRun(true);
      try {
        const { run } = await api.getRun(runId);
        setActiveRun(run);
      } catch (err) {
        setBannerError((err as Error).message);
      } finally {
        setLoadingRun(false);
      }
    },
    []
  );

  // Start a test run from checked cases and immediately enter the execution workbench
  const startRunForWorkspace = useCallback(
    async (workspaceId: string, targetCases: ScannedTestCase[], label?: string) => {
      if (targetCases.length === 0) return;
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
        const { run, queuePosition } = await api.startRun(workspaceId, {
          headed,
          slowMo,
          traceMode,
          targets,
          label,
        });
        setActiveRun(run);
        setRoute({
          kind: 'execution',
          runId: run.id,
          from: 'tasks',
          fromWorkspaceId: workspaceId,
          initialTab: 1,
          focusRunning: true,
        });
        loadTasks();
        loadAllRuns();
        showToast(
          run.status === 'queued'
            ? `已加入排队队列（第 #${queuePosition ?? 1} 位，共 ${targets.length} 条）`
            : `已启动测试任务（共 ${targets.length} 条勾选用例）`
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [headed, slowMo, traceMode, loadTasks, loadAllRuns, showToast]
  );

  const handleStopRun = useCallback(
    async (runId: string) => {
      try {
        await api.stopRun(runId);
        loadTasks();
        showToast('已发送停止/取消指令');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadTasks, showToast]
  );

  const handleRerunFailed = useCallback(
    async (runId: string) => {
      setBannerError('');
      try {
        const { run, queuePosition } = await api.rerunFailed(runId);
        setActiveRun(run);
        setRoute({
          kind: 'execution',
          runId: run.id,
          from: 'tasks',
          fromWorkspaceId: run.workspaceId,
          initialTab: 1,
          focusRunning: true,
        });
        loadTasks();
        loadAllRuns();
        showToast(
          run.status === 'queued'
            ? `失败用例已加入排队队列（第 #${queuePosition ?? 1} 位）`
            : `正在重跑 ${run.cases.length} 条失败用例...`
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadTasks, loadAllRuns, showToast]
  );

  const handleResumeRemaining = useCallback(
    async (runId: string) => {
      setBannerError('');
      try {
        const { run, queuePosition, resumedCount } = await api.resumeRun(runId, false);
        setActiveRun(run);
        setRoute({
          kind: 'execution',
          runId: run.id,
          from: 'tasks',
          fromWorkspaceId: run.workspaceId,
          initialTab: 1,
          focusRunning: true,
        });
        loadTasks();
        loadAllRuns();
        showToast(
          run.status === 'queued'
            ? `剩余 ${resumedCount} 条用例已加入排队队列（#${queuePosition ?? 1}）`
            : `已开始续跑剩余 ${resumedCount} 条用例...`
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadTasks, loadAllRuns, showToast]
  );

  const handleRerunSingleCase = useCallback(
    async (run: TestRunRecord, target: RunCaseResult) => {
      const scan = scanByWs[run.workspaceId];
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
      await startRunForWorkspace(run.workspaceId, [runTarget], `复测：${target.title.slice(0, 32)}`);
    },
    [scanByWs, startRunForWorkspace]
  );

  const handleOpenTrace = useCallback(
    async (runId: string, tracePath: string) => {
      try {
        await api.openTrace(runId, tracePath);
        showToast('已唤起 Playwright 官方 Trace Viewer 窗口');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [showToast]
  );

  const handleUpdateRunLabel = useCallback(
    async (runId: string, label: string) => {
      try {
        await api.updateRunLabel(runId, label);
        setAllRuns((prev) =>
          prev.map((r) => (r.id === runId ? { ...r, label: label.trim() || undefined } : r))
        );
        setActiveRun((prev) =>
          prev && prev.id === runId
            ? { ...prev, options: { ...prev.options, label: label.trim() || undefined } }
            : prev
        );
        showToast('已更新备注标签');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [showToast]
  );

  const handleDeleteRun = useCallback(
    async (runId: string) => {
      try {
        await api.deleteRun(runId);
        setAllRuns((prev) => prev.filter((r) => r.id !== runId));
        setTasks((prev) => prev.filter((t) => t.id !== runId));
        if (activeRun?.id === runId) {
          setActiveRun(null);
          if (route.kind === 'execution') {
            setRoute({ kind: route.from });
          }
        }
        loadWorkspaces();
        showToast('已删除测试记录');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [activeRun, route, loadWorkspaces, showToast]
  );

  const handleSwitchConfig = useCallback(
    async (wsId: string, nextConfig: string) => {
      try {
        await api.updateWorkspace(wsId, { configFile: nextConfig });
        await loadWorkspaces();
        await refreshScan(wsId, true);
        showToast(`已切换配置文件为 ${nextConfig}`);
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadWorkspaces, refreshScan, showToast]
  );

  const handleRenameWorkspace = useCallback(
    async (wsId: string, name: string) => {
      try {
        await api.updateWorkspace(wsId, { name });
        await loadWorkspaces();
        showToast('已更新项目名称');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadWorkspaces, showToast]
  );

  const handleDeleteWorkspace = useCallback(
    async (ws: WorkspaceOverview) => {
      if (!window.confirm(`确认从平台移除项目「${ws.name}」？（不会删除本地文件夹）`)) return;
      try {
        await api.deleteWorkspace(ws.id);
        await loadWorkspaces();
        await loadAllRuns();
        if (route.kind === 'project-detail' && route.workspaceId === ws.id) {
          setRoute({ kind: 'projects' });
        }
        showToast('已移除项目');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadWorkspaces, loadAllRuns, route, showToast]
  );

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setActiveRun(null);
    setRoute({ kind: 'home' });
  }, []);

  // Derived sidebar counts & active section
  const runningTasks = useMemo(() => tasks.filter((t) => t.status === 'running'), [tasks]);
  const queuedTasks = useMemo(() => tasks.filter((t) => t.status === 'queued'), [tasks]);

  const activeNavSection: NavSection = useMemo(() => {
    if (route.kind === 'home') return 'home';
    if (route.kind === 'projects' || route.kind === 'project-detail') return 'projects';
    if (route.kind === 'tasks') return 'tasks';
    if (route.kind === 'reports') return 'reports';
    return route.from;
  }, [route]);

  const activeProject = useMemo(() => {
    if (route.kind !== 'project-detail') return null;
    return workspaces.find((w) => w.id === route.workspaceId) || null;
  }, [route, workspaces]);

  // 1. Auth loading splash
  if (authChecking) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-xs text-slate-400">
        <div className="flex items-center gap-2.5">
          <Loader2 className="h-4 w-4 animate-spin text-blue-500" />
          <span>正在检查登录状态...</span>
        </div>
      </div>
    );
  }

  // 2. Login Page
  if (!user) {
    return (
      <LoginPage
        usingDefaultAdmin={usingDefaultAdmin}
        defaultUsername={defaultUsername}
        onSuccess={(loggedInUser) => {
          setUser(loggedInUser);
          setRoute({ kind: 'home' });
        }}
      />
    );
  }

  // 3. Authenticated Platform Shell (Left Menu + Right Functional Workspace)
  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      <AppSidebar
        activeSection={activeNavSection}
        onNavigate={(section) => {
          setBannerError('');
          setRoute({ kind: section });
        }}
        user={user}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        projectCount={workspaces.length}
        runningCount={runningTasks.length}
        queuedCount={queuedTasks.length}
        reportCount={allRuns.length}
        primaryRunningTask={runningTasks[0] || null}
        onJumpToRunningTask={(task) =>
          openExecutionRun(task.id, {
            from: 'tasks',
            fromWorkspaceId: task.workspaceId,
            initialTab: 1,
            focusRunning: true,
          })
        }
        onOpenChangePassword={() => setChangePwdOpen(true)}
        onLogout={handleLogout}
      />

      {/* Right Main Area */}
      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {/* Global Error Banner */}
        {bannerError && (
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-rose-500/35 bg-rose-950/70 px-5 py-2 text-xs text-rose-200">
            <div className="flex min-w-0 items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
              <span className="break-words">{bannerError}</span>
            </div>
            <button
              onClick={() => setBannerError('')}
              className="shrink-0 text-rose-300 hover:text-white"
            >
              关闭
            </button>
          </div>
        )}

        {/* Active Page View */}
        <div className="flex-1 overflow-hidden">
          {route.kind === 'home' && (
            <HomeView
              workspaces={workspaces}
              tasks={tasks}
              runs={allRuns}
              onOpenAddProject={() => setAddModalOpen(true)}
              onOpenProject={(wsId, tab = 'cases') =>
                setRoute({ kind: 'project-detail', workspaceId: wsId, tab })
              }
              onOpenTaskExecution={(runId, focusRunning = true) =>
                openExecutionRun(runId, {
                  from: 'home',
                  initialTab: 1,
                  focusRunning,
                })
              }
              onOpenReport={(runId) =>
                openExecutionRun(runId, {
                  from: 'home',
                  initialTab: 3,
                  focusRunning: false,
                })
              }
              onGoSection={(section) => setRoute({ kind: section })}
            />
          )}

          {route.kind === 'projects' && (
            <ProjectsView
              workspaces={workspaces}
              scanningWsId={scanningWsId}
              onOpenAddProject={() => setAddModalOpen(true)}
              onOpenProject={(wsId, tab) =>
                setRoute({ kind: 'project-detail', workspaceId: wsId, tab })
              }
              onSwitchConfig={handleSwitchConfig}
              onRenameWorkspace={handleRenameWorkspace}
              onDeleteWorkspace={handleDeleteWorkspace}
              onRescanWorkspace={(wsId) => refreshScan(wsId, true)}
            />
          )}

          {route.kind === 'project-detail' && activeProject && (
            <ProjectDetailView
              workspace={activeProject}
              initialTab={route.tab}
              scan={scanByWs[activeProject.id] || null}
              scanning={scanningWsId === activeProject.id}
              presets={presetsByWs[activeProject.id] || []}
              runs={allRuns.filter((r) => r.workspaceId === activeProject.id)}
              wsHasRunning={runningTasks.some((t) => t.workspaceId === activeProject.id)}
              wsQueuedCount={queuedTasks.filter((t) => t.workspaceId === activeProject.id).length}
              headed={headed}
              slowMo={slowMo}
              traceMode={traceMode}
              onToggleHeaded={() => setHeaded((v) => !v)}
              onToggleSlowMo={() => setSlowMo((v) => (v === 0 ? 800 : 0))}
              onToggleTraceMode={() =>
                setTraceMode((v) => (v === 'on' ? 'retain-on-failure' : 'on'))
              }
              onBack={() => setRoute({ kind: 'projects' })}
              onSwitchConfig={(nextConfig) => handleSwitchConfig(activeProject.id, nextConfig)}
              onRescan={() => refreshScan(activeProject.id, true)}
              onEnvSaved={async (shouldRescan) => {
                await loadWorkspaces();
                if (shouldRescan) {
                  await refreshScan(activeProject.id, true);
                }
              }}
              onStartTest={(targetCases, label) =>
                startRunForWorkspace(activeProject.id, targetCases, label)
              }
              onCreatePreset={async (name, description, caseKeys) => {
                await api.createPreset(activeProject.id, { name, description, caseKeys });
                await loadPresets(activeProject.id);
                showToast(`已保存测试套餐「${name}」`);
              }}
              onDeletePreset={async (presetId) => {
                await api.deletePreset(presetId);
                await loadPresets(activeProject.id);
                showToast('已删除测试套餐');
              }}
              onOpenRun={(runId, targetTab) =>
                openExecutionRun(runId, {
                  from: 'projects',
                  fromWorkspaceId: activeProject.id,
                  initialTab: targetTab,
                  focusRunning: false,
                })
              }
              onUpdateRunLabel={handleUpdateRunLabel}
              onDeleteRun={handleDeleteRun}
              onStopRun={handleStopRun}
            />
          )}

          {route.kind === 'tasks' && (
            <TasksView
              tasks={tasks}
              runs={allRuns}
              workspaces={workspaces}
              onOpenTask={(runId, focusRunning, targetTab = 1) =>
                openExecutionRun(runId, {
                  from: 'tasks',
                  initialTab: targetTab,
                  focusRunning,
                })
              }
              onStopTask={handleStopRun}
              onRerunFailed={handleRerunFailed}
              onResumeRun={handleResumeRemaining}
              onDeleteRun={handleDeleteRun}
              onGoProjects={() => setRoute({ kind: 'projects' })}
            />
          )}

          {route.kind === 'reports' && (
            <ReportsView
              runs={allRuns}
              workspaces={workspaces}
              onOpenReport={(runId, targetTab) =>
                openExecutionRun(runId, {
                  from: 'reports',
                  initialTab: targetTab,
                  focusRunning: false,
                })
              }
              onUpdateLabel={handleUpdateRunLabel}
              onDeleteRun={handleDeleteRun}
            />
          )}

          {route.kind === 'execution' && (
            loadingRun && (!activeRun || activeRun.id !== route.runId) ? (
              <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
                <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
                <span>正在加载测试任务详情...</span>
              </div>
            ) : activeRun && activeRun.id === route.runId ? (
              <ExecutionWorkbenchView
                run={activeRun}
                projectRuns={allRuns.filter((r) => r.workspaceId === activeRun.workspaceId)}
                backLabel={
                  route.from === 'reports'
                    ? '返回测试报告'
                    : route.from === 'projects'
                    ? '返回项目'
                    : route.from === 'home'
                    ? '返回首页'
                    : '返回测试任务'
                }
                initialTab={route.initialTab}
                initialFocusRunning={route.focusRunning}
                onBack={() => {
                  if (route.from === 'projects' && route.fromWorkspaceId) {
                    setRoute({
                      kind: 'project-detail',
                      workspaceId: route.fromWorkspaceId,
                      tab: 'cases',
                    });
                  } else {
                    setRoute({ kind: route.from });
                  }
                }}
                onGoProjectCases={(workspaceId) =>
                  setRoute({ kind: 'project-detail', workspaceId, tab: 'cases' })
                }
                onGoProjectEnv={(workspaceId) =>
                  setRoute({ kind: 'project-detail', workspaceId, tab: 'env' })
                }
                onStopRun={handleStopRun}
                onRerunFailed={handleRerunFailed}
                onResumeRemaining={handleResumeRemaining}
                onRerunSingleCase={handleRerunSingleCase}
                onOpenTrace={handleOpenTrace}
                onOpenOtherRun={(runId, targetTab) =>
                  openExecutionRun(runId, {
                    from: route.from,
                    fromWorkspaceId: route.fromWorkspaceId,
                    initialTab: targetTab,
                    focusRunning: false,
                  })
                }
                onUpdateRunLabel={handleUpdateRunLabel}
                onDeleteRun={handleDeleteRun}
              />
            ) : (
              <div className="flex h-full flex-col items-center justify-center gap-3 text-xs text-slate-400">
                <span>未找到该测试任务记录</span>
                <button
                  onClick={() => setRoute({ kind: 'tasks' })}
                  className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                >
                  返回测试任务列表
                </button>
              </div>
            )
          )}
        </div>

        {/* Floating Toast */}
        {toast && (
          <div className="pointer-events-none fixed bottom-5 right-5 z-50 rounded-lg border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-emerald-300 shadow-2xl">
            {toast}
          </div>
        )}
      </div>

      {/* Global Modals */}
      <AddWorkspaceModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={async (ws) => {
          await loadWorkspaces();
          setRoute({ kind: 'project-detail', workspaceId: ws.id, tab: 'cases' });
          await refreshScan(ws.id, true);
          showToast(`已添加项目「${ws.name}」`);
        }}
      />

      <ChangePasswordModal
        open={changePwdOpen}
        onClose={() => setChangePwdOpen(false)}
        onChanged={() => {
          setUsingDefaultAdmin(false);
          showToast('登录密码已更新');
        }}
      />
    </div>
  );
}
