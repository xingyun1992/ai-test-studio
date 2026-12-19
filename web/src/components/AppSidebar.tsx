import React from 'react';
import {
  Layers,
  LayoutDashboard,
  FolderKanban,
  Activity,
  FileBarChart2,
  CalendarClock,
  Settings,
  LogOut,
  KeyRound,
  Loader2,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { AuthUser, TaskQueueItem } from '@shared/types';

export type NavSection = 'home' | 'projects' | 'tasks' | 'reports' | 'schedules' | 'settings';

interface Props {
  activeSection: NavSection;
  onNavigate: (section: NavSection) => void;
  user: AuthUser;
  collapsed: boolean;
  onToggleCollapse: () => void;
  projectCount: number;
  runningCount: number;
  queuedCount: number;
  reportCount: number;
  primaryRunningTask: TaskQueueItem | null;
  onJumpToRunningTask: (task: TaskQueueItem) => void;
  onOpenChangePassword: () => void;
  onLogout: () => void;
}

export const AppSidebar: React.FC<Props> = ({
  activeSection,
  onNavigate,
  user,
  collapsed,
  onToggleCollapse,
  projectCount,
  runningCount,
  queuedCount,
  reportCount,
  primaryRunningTask,
  onJumpToRunningTask,
  onOpenChangePassword,
  onLogout,
}) => {
  const navItems: Array<{
    key: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: React.ReactNode;
  }> = [
    {
      key: 'home',
      label: '首页',
      icon: LayoutDashboard,
    },
    {
      key: 'projects',
      label: '项目',
      icon: FolderKanban,
      badge:
        projectCount > 0 ? (
          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            {projectCount}
          </span>
        ) : undefined,
    },
    {
      key: 'tasks',
      label: '测试任务',
      icon: Activity,
      badge:
        runningCount > 0 ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-sky-300">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-sky-400" />
            {runningCount}
          </span>
        ) : queuedCount > 0 ? (
          <span className="rounded-full bg-amber-500/20 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-amber-300">
            {queuedCount}
          </span>
        ) : undefined,
    },
    {
      key: 'reports',
      label: '测试报告',
      icon: FileBarChart2,
      badge:
        reportCount > 0 ? (
          <span className="rounded-md bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
            {reportCount}
          </span>
        ) : undefined,
    },
    {
      key: 'schedules',
      label: '定时巡检',
      icon: CalendarClock,
    },
    {
      key: 'settings',
      label: '系统管理',
      icon: Settings,
    },
  ];

  return (
    <aside
      className={`flex h-full shrink-0 flex-col border-r border-slate-800/90 bg-slate-900/95 transition-all duration-200 ${
        collapsed ? 'w-[62px]' : 'w-[216px]'
      }`}
    >
      {/* Top Brand */}
      <div className="flex h-14 items-center justify-between border-b border-slate-800/80 px-3">
        <button
          onClick={() => onNavigate('home')}
          className="flex min-w-0 items-center gap-2.5 text-left"
          title="AI Test Studio"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white shadow-sm shadow-blue-600/30">
            <Layers className="h-4 w-4" />
          </span>
          {!collapsed && (
            <div className="min-w-0">
              <div className="truncate text-sm font-bold leading-tight text-slate-100">
                AI Test Studio
              </div>
              <div className="truncate text-[10px] text-slate-400">测试管理平台</div>
            </div>
          )}
        </button>

        {!collapsed && (
          <button
            onClick={onToggleCollapse}
            className="rounded-md p-1 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
            title="收起左侧菜单"
          >
            <PanelLeftClose className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Navigation Links */}
      <nav className="flex-1 space-y-1 p-2.5">
        {collapsed && (
          <button
            onClick={onToggleCollapse}
            className="mb-2 flex w-full items-center justify-center rounded-lg p-2 text-slate-500 transition hover:bg-slate-800 hover:text-slate-200"
            title="展开左侧菜单"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeSection === item.key;
          return (
            <button
              key={item.key}
              onClick={() => onNavigate(item.key)}
              title={collapsed ? item.label : undefined}
              className={`group relative flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition ${
                collapsed ? 'justify-center' : 'justify-between'
              } ${
                active
                  ? 'bg-blue-600/15 text-blue-200 ring-1 ring-blue-500/35'
                  : 'text-slate-400 hover:bg-slate-800/70 hover:text-slate-100'
              }`}
            >
              <span className="flex min-w-0 items-center gap-2.5">
                <Icon
                  className={`h-4 w-4 shrink-0 ${
                    active ? 'text-blue-400' : 'text-slate-500 group-hover:text-slate-300'
                  }`}
                />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </span>
              {!collapsed && item.badge}
              {collapsed && item.key === 'tasks' && runningCount > 0 && (
                <span className="absolute right-1.5 top-1.5 h-2 w-2 animate-pulse rounded-full bg-sky-400" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Live Running Task Mini Monitor */}
      {primaryRunningTask && (
        <div className="border-t border-slate-800/80 p-2.5">
          <button
            onClick={() => onJumpToRunningTask(primaryRunningTask)}
            title={`正在执行：${primaryRunningTask.workspaceName} (${primaryRunningTask.completed}/${primaryRunningTask.total})，点击进入实时监控`}
            className={`flex w-full items-center gap-2 rounded-lg border border-sky-500/35 bg-sky-500/10 text-left transition hover:border-sky-400/60 hover:bg-sky-500/15 ${
              collapsed ? 'justify-center p-2' : 'px-2.5 py-2'
            }`}
          >
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-sky-400" />
            {!collapsed && (
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between text-[11px] font-semibold text-sky-200">
                  <span className="truncate">任务执行中</span>
                  <span className="shrink-0 font-mono text-[10px]">
                    {primaryRunningTask.completed}/{primaryRunningTask.total}
                  </span>
                </div>
                <div className="mt-0.5 truncate text-[10px] text-slate-400">
                  {primaryRunningTask.currentCaseTitle || primaryRunningTask.workspaceName}
                </div>
              </div>
            )}
          </button>
        </div>
      )}

      {/* Bottom User Section */}
      <div className="border-t border-slate-800/80 p-2.5">
        {collapsed ? (
          <div className="flex flex-col items-center gap-1.5">
            <button
              onClick={onOpenChangePassword}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
              title="修改密码"
            >
              <KeyRound className="h-4 w-4" />
            </button>
            <button
              onClick={onLogout}
              className="rounded-lg p-2 text-slate-400 hover:bg-slate-800 hover:text-rose-300"
              title="退出登录"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        ) : (
          <div className="space-y-2">
            <div className="flex items-center gap-2.5 px-1">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-blue-300 ring-1 ring-slate-700">
                {(user.displayName || user.username).slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="truncate text-xs font-semibold text-slate-200">
                  {user.displayName}
                </div>
                <div className="truncate font-mono text-[10px] text-slate-500">
                  @{user.username}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              <button
                onClick={onOpenChangePassword}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-[11px] text-slate-400 transition hover:border-slate-700 hover:text-slate-200"
              >
                <KeyRound className="h-3 w-3" />
                改密码
              </button>
              <button
                onClick={onLogout}
                className="inline-flex items-center justify-center gap-1 rounded-md border border-slate-800 bg-slate-950/70 px-2 py-1.5 text-[11px] text-slate-400 transition hover:border-rose-500/40 hover:text-rose-300"
              >
                <LogOut className="h-3 w-3" />
                退出
              </button>
            </div>
          </div>
        )}
      </div>
    </aside>
  );
};
