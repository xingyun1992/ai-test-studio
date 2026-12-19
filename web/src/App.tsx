import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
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
import { TasksView } from './components/TasksView';
import type { ProjectDetailTab } from './components/ProjectDetailView';

// Route-level code splitting for heavy views
const ProjectDetailView = lazy(() =>
  import('./components/ProjectDetailView').then((m) => ({ default: m.ProjectDetailView }))
);
const ExecutionWorkbenchView = lazy(() =>
  import('./components/ExecutionWorkbenchView').then((m) => ({
    default: m.ExecutionWorkbenchView,
  }))
);
const ReportsView = lazy(() =>
  import('./components/ReportsView').then((m) => ({ default: m.ReportsView }))
);
const ReportDiffView = lazy(() =>
  import('./components/ReportDiffView').then((m) => ({ default: m.ReportDiffView }))
);
const SchedulesView = lazy(() =>
  import('./components/SchedulesView').then((m) => ({ default: m.SchedulesView }))
);
const SettingsView = lazy(() =>
  import('./components/SettingsView').then((m) => ({ default: m.SettingsView }))
);

type ExecutionOrigin = 'home' | 'projects' | 'tasks' | 'reports' | 'schedules';

type AppRoute =
  | { kind: 'home' }
  | { kind: 'projects' }
  | { kind: 'project-detail'; workspaceId: string; tab: ProjectDetailTab }
  | { kind: 'tasks' }
  | { kind: 'reports' }
  | { kind: 'report-diff'; baseRunId: string; compareRunId: string }
  | { kind: 'schedules' }
  | { kind: 'settings' }
  | {
      kind: 'execution';
      runId: string;
      from: ExecutionOrigin;
      fromWorkspaceId?: string;
      initialTab: 1 | 2 | 3 | 4;
      focusRunning: boolean;
    };

function parseRouteFromLocation(): AppRoute {
  const pathname = window.location.pathname.replace(/\/+$/, '') || '/';
  const qs = new URLSearchParams(window.location.search);

  if (pathname === '/' || pathname === '/home') return { kind: 'home' };
  if (pathname === '/projects') return { kind: 'projects' };
  if (pathname.startsWith('/projects/')) {
    const workspaceId = decodeURIComponent(pathname.slice('/projects/'.length));
    const rawTab = qs.get('tab');
    const tab: ProjectDetailTab =
      rawTab === 'env' || rawTab === 'history' ? rawTab : 'cases';
    if (workspaceId) return { kind: 'project-detail', workspaceId, tab };
    return { kind: 'projects' };
  }
  if (pathname === '/tasks') return { kind: 'tasks' };
  if (pathname.startsWith('/tasks/')) {
    const runId = decodeURIComponent(pathname.slice('/tasks/'.length));
    const rawTab = Number(qs.get('tab') || 1);
    const initialTab = (rawTab >= 1 && rawTab <= 4 ? rawTab : 1) as 1 | 2 | 3 | 4;
    const rawFrom = qs.get('from');
    const from: ExecutionOrigin =
      rawFrom === 'home' ||
      rawFrom === 'projects' ||
      rawFrom === 'reports' ||
      rawFrom === 'schedules'
        ? rawFrom
        : 'tasks';
    const fromWorkspaceId = qs.get('ws') || undefined;
    if (runId) {
      return {
        kind: 'execution',
        runId,
        from,
        fromWorkspaceId,
        initialTab,
        focusRunning: initialTab === 1,
      };
    }
    return { kind: 'tasks' };
  }
  if (pathname === '/reports/diff') {
    const baseRunId = qs.get('base') || '';
    const compareRunId = qs.get('compare') || '';
    if (baseRunId && compareRunId) {
      return { kind: 'report-diff', baseRunId, compareRunId };
    }
    return { kind: 'reports' };
  }
  if (pathname === '/reports') return { kind: 'reports' };
  if (pathname === '/schedules') return { kind: 'schedules' };
  if (pathname === '/settings') return { kind: 'settings' };
  return { kind: 'home' };
}

function routeToUrl(route: AppRoute): string {
  switch (route.kind) {
    case 'home':
      return '/';
    case 'projects':
      return '/projects';
    case 'project-detail':
      return `/projects/${encodeURIComponent(route.workspaceId)}?tab=${route.tab}`;
    case 'tasks':
      return '/tasks';
    case 'reports':
      return '/reports';
    case 'report-diff':
      return `/reports/diff?base=${encodeURIComponent(route.baseRunId)}&compare=${encodeURIComponent(
        route.compareRunId
      )}`;
    case 'schedules':
      return '/schedules';
    case 'settings':
      return '/settings';
    case 'execution': {
      const qs = new URLSearchParams();
      if (route.initialTab !== 1) qs.set('tab', String(route.initialTab));
      if (route.from !== 'tasks') qs.set('from', route.from);
      if (route.fromWorkspaceId) qs.set('ws', route.fromWorkspaceId);
      const suffix = qs.toString() ? `?${qs.toString()}` : '';
      return `/tasks/${encodeURIComponent(route.runId)}${suffix}`;
    }
  }
}

const LazyFallback = () => (
  <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
    <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
    <span>正在加载视图...</span>
  </div>
);

export default function App() {
  // Authentication state
  const [authChecking, setAuthChecking] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [usingDefaultAdmin, setUsingDefaultAdmin] = useState(false);
  const [defaultUsername, setDefaultUsername] = useState('admin');
  const [changePwdOpen, setChangePwdOpen] = useState(false);

  // URL-synchronized route state
  const [route, setRouteState] = useState<AppRoute>(() => parseRouteFromLocation());
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const navigate = useCallback((next: AppRoute, replace = false) => {
    setRouteState(next);
    const nextUrl = routeToUrl(next);
    const curUrl = `${window.location.pathname}${window.location.search}`;
    if (curUrl !== nextUrl) {
      if (replace) window.history.replaceState(null, '', nextUrl);
      else window.history.pushState(null, '', nextUrl);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRouteState(parseRouteFromLocation());
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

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

  // Global run options
  const [headed, setHeaded] = useState(false);
  const [slowMo, setSlowMo] = useState<number>(0);
  const [traceMode, setTraceMode] = useState<'on' | 'retain-on-failure'>('on');
  const [workers, setWorkers] = useState<number | undefined>(undefined);
  const [retries, setRetries] = useState<number | undefined>(undefined);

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

  useEffect(() => {
    if (!user) return;
    loadWorkspaces();
    loadTasks();
    loadAllRuns();
  }, [user, loadWorkspaces, loadTasks, loadAllRuns]);

  // Auto-load run record if user lands directly on /tasks/:runId or presses F5!
  useEffect(() => {
    if (!user || route.kind !== 'execution') return;
    if (activeRun && activeRun.id === route.runId) return;
    let cancelled = false;
    setLoadingRun(true);
    api
      .getRun(route.runId)
      .then(({ run }) => {
        if (!cancelled) setActiveRun(run);
      })
      .catch((err) => {
        if (!cancelled) setBannerError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoadingRun(false);
      });
    return () => {
      cancelled = true;
    };
  }, [user, route, activeRun]);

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
            envProfileName: updated.envProfileName,
            triggeredBy: updated.triggeredBy,
            triggerSource: updated.triggerSource,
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

  useEffect(() => {
    if (!user || route.kind !== 'project-detail') return;
    const wsId = route.workspaceId;
    if (!(wsId in scanByWs)) {
      refreshScan(wsId, false);
    }
    loadPresets(wsId);
  }, [user, route, scanByWs, refreshScan, loadPresets]);

  const openExecutionRun = useCallback(
    async (
      runId: string,
      opts: {
        from: ExecutionOrigin;
        fromWorkspaceId?: string;
        initialTab?: 1 | 2 | 3 | 4;
        focusRunning?: boolean;
      }
    ) => {
      setBannerError('');
      navigate({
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
    [navigate]
  );

  const startRunForWorkspace = useCallback(
    async (
      workspaceId: string,
      targetCases: ScannedTestCase[],
      opts?: { label?: string; envProfileId?: string; envProfileName?: string }
    ) => {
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
          workers,
          retries,
          envProfileId: opts?.envProfileId,
          envProfileName: opts?.envProfileName,
          targets,
          label: opts?.label,
        });
        setActiveRun(run);
        navigate({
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
    [headed, slowMo, traceMode, workers, retries, navigate, loadTasks, loadAllRuns, showToast]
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

  // In-place rerun failed cases (preserves previously passed cases in the same task!)
  const handleRerunFailed = useCallback(
    async (runId: string) => {
      setBannerError('');
      try {
        const { run, queuePosition } = await api.rerunFailed(runId, true);
        setActiveRun(run);
        navigate({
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
            ? `失败用例原地重跑已加入队列（第 #${queuePosition ?? 1} 位）`
            : '正在原地重跑失败用例（保留已通过结果）...'
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [navigate, loadTasks, loadAllRuns, showToast]
  );

  const handleResumeRemaining = useCallback(
    async (runId: string) => {
      setBannerError('');
      try {
        const { run, queuePosition, resumedCount } = await api.resumeRun(runId, false);
        setActiveRun(run);
        navigate({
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
            : `已开始原地续跑剩余 ${resumedCount} 条用例...`
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [navigate, loadTasks, loadAllRuns, showToast]
  );

  // In-place single-case retest inside the existing task!
  const handleRerunSingleCase = useCallback(
    async (run: TestRunRecord, target: RunCaseResult) => {
      setBannerError('');
      try {
        const { run: updated, queuePosition } = await api.retestCaseInPlace(
          run.id,
          target.caseKey
        );
        setActiveRun(updated);
        loadTasks();
        loadAllRuns();
        showToast(
          updated.status === 'queued'
            ? `单条复测已加入排队队列（第 #${queuePosition ?? 1} 位）`
            : `正在原地复测：${target.title.slice(0, 32)}...`
        );
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadTasks, loadAllRuns, showToast]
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
            navigate({ kind: route.from });
          }
        }
        loadWorkspaces();
        showToast('已删除测试记录');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [activeRun, route, navigate, loadWorkspaces, showToast]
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
          navigate({ kind: 'projects' });
        }
        showToast('已移除项目');
      } catch (err) {
        setBannerError((err as Error).message);
      }
    },
    [loadWorkspaces, loadAllRuns, route, navigate, showToast]
  );

  const handleLogout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // ignore
    }
    setUser(null);
    setActiveRun(null);
    navigate({ kind: 'home' }, true);
  }, [navigate]);

  const runningTasks = useMemo(() => tasks.filter((t) => t.status === 'running'), [tasks]);
  const queuedTasks = useMemo(() => tasks.filter((t) => t.status === 'queued'), [tasks]);

  const activeNavSection: NavSection = useMemo(() => {
    if (route.kind === 'home') return 'home';
    if (route.kind === 'projects' || route.kind === 'project-detail') return 'projects';
    if (route.kind === 'tasks') return 'tasks';
    if (route.kind === 'reports' || route.kind === 'report-diff') return 'reports';
    if (route.kind === 'schedules') return 'schedules';
    if (route.kind === 'settings') return 'settings';
    return route.from;
  }, [route]);

  const activeProject = useMemo(() => {
    if (route.kind !== 'project-detail') return null;
    return workspaces.find((w) => w.id === route.workspaceId) || null;
  }, [route, workspaces]);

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

  if (!user) {
    return (
      <LoginPage
        usingDefaultAdmin={usingDefaultAdmin}
        defaultUsername={defaultUsername}
        onSuccess={(loggedInUser) => {
          setUser(loggedInUser);
        }}
      />
    );
  }

  return (
    <div className="flex h-screen overflow-hidden bg-slate-950 text-slate-100">
      <AppSidebar
        activeSection={activeNavSection}
        onNavigate={(section) => {
          setBannerError('');
          navigate({ kind: section });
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

      <div className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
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

        <div className="flex-1 overflow-hidden">
          <Suspense fallback={<LazyFallback />}>
            {route.kind === 'home' && (
              <HomeView
                workspaces={workspaces}
                tasks={tasks}
                runs={allRuns}
                onOpenAddProject={() => setAddModalOpen(true)}
                onOpenProject={(wsId, tab = 'cases') =>
                  navigate({ kind: 'project-detail', workspaceId: wsId, tab })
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
                onGoSection={(section) => navigate({ kind: section })}
              />
            )}

            {route.kind === 'projects' && (
              <ProjectsView
                workspaces={workspaces}
                scanningWsId={scanningWsId}
                onOpenAddProject={() => setAddModalOpen(true)}
                onOpenProject={(wsId, tab) =>
                  navigate({ kind: 'project-detail', workspaceId: wsId, tab })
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
                workers={workers}
                retries={retries}
                onToggleHeaded={() => setHeaded((v) => !v)}
                onToggleSlowMo={() => setSlowMo((v) => (v === 0 ? 800 : 0))}
                onToggleTraceMode={() =>
                  setTraceMode((v) => (v === 'on' ? 'retain-on-failure' : 'on'))
                }
                onChangeWorkers={setWorkers}
                onChangeRetries={setRetries}
                onBack={() => navigate({ kind: 'projects' })}
                onSwitchConfig={(nextConfig) => handleSwitchConfig(activeProject.id, nextConfig)}
                onRescan={() => refreshScan(activeProject.id, true)}
                onEnvSaved={async (shouldRescan) => {
                  await loadWorkspaces();
                  if (shouldRescan) {
                    await refreshScan(activeProject.id, true);
                  }
                }}
                onStartTest={(targetCases, opts) =>
                  startRunForWorkspace(activeProject.id, targetCases, opts)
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
                onGoProjects={() => navigate({ kind: 'projects' })}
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
                onCompareRuns={(baseRunId, compareRunId) =>
                  navigate({ kind: 'report-diff', baseRunId, compareRunId })
                }
                onUpdateLabel={handleUpdateRunLabel}
                onDeleteRun={handleDeleteRun}
              />
            )}

            {route.kind === 'report-diff' && (
              <ReportDiffView
                baseRunId={route.baseRunId}
                compareRunId={route.compareRunId}
                onBack={() => navigate({ kind: 'reports' })}
                onOpenRun={(runId) =>
                  openExecutionRun(runId, {
                    from: 'reports',
                    initialTab: 3,
                    focusRunning: false,
                  })
                }
              />
            )}

            {route.kind === 'schedules' && (
              <SchedulesView
                workspaces={workspaces}
                onOpenRun={(runId) =>
                  openExecutionRun(runId, {
                    from: 'schedules',
                    initialTab: 1,
                    focusRunning: true,
                  })
                }
                onGoProjectCases={(wsId) =>
                  navigate({ kind: 'project-detail', workspaceId: wsId, tab: 'cases' })
                }
              />
            )}

            {route.kind === 'settings' && <SettingsView currentUser={user} />}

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
                      : route.from === 'schedules'
                      ? '返回定时巡检'
                      : route.from === 'home'
                      ? '返回首页'
                      : '返回测试任务'
                  }
                  initialTab={route.initialTab}
                  initialFocusRunning={route.focusRunning}
                  onBack={() => {
                    if (route.from === 'projects' && route.fromWorkspaceId) {
                      navigate({
                        kind: 'project-detail',
                        workspaceId: route.fromWorkspaceId,
                        tab: 'cases',
                      });
                    } else {
                      navigate({ kind: route.from });
                    }
                  }}
                  onGoProjectCases={(workspaceId) =>
                    navigate({ kind: 'project-detail', workspaceId, tab: 'cases' })
                  }
                  onGoProjectEnv={(workspaceId) =>
                    navigate({ kind: 'project-detail', workspaceId, tab: 'env' })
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
                    onClick={() => navigate({ kind: 'tasks' })}
                    className="rounded-lg bg-blue-600 px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                  >
                    返回测试任务列表
                  </button>
                </div>
              )
            )}
          </Suspense>
        </div>

        {toast && (
          <div className="pointer-events-none fixed bottom-5 right-5 z-50 rounded-lg border border-emerald-500/40 bg-slate-900/95 px-4 py-2.5 text-xs font-medium text-emerald-300 shadow-2xl">
            {toast}
          </div>
        )}
      </div>

      <AddWorkspaceModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onCreated={async (ws) => {
          await loadWorkspaces();
          navigate({ kind: 'project-detail', workspaceId: ws.id, tab: 'cases' });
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
