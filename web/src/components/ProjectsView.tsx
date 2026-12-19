import React, { useMemo, useState } from 'react';
import {
  FolderPlus,
  FolderOpen,
  Play,
  SlidersHorizontal,
  RefreshCw,
  Trash2,
  Pencil,
  Check,
  X,
  Search,
  AlertTriangle,
  CheckCircle2,
  FileCode2,
} from 'lucide-react';
import type { WorkspaceOverview } from '@shared/types';

interface Props {
  workspaces: WorkspaceOverview[];
  scanningWsId: string | null;
  onOpenAddProject: () => void;
  onOpenProject: (wsId: string, tab: 'cases' | 'env' | 'history') => void;
  onSwitchConfig: (wsId: string, nextConfig: string) => void;
  onRenameWorkspace: (wsId: string, name: string) => void;
  onDeleteWorkspace: (ws: WorkspaceOverview) => void;
  onRescanWorkspace: (wsId: string) => void;
}

export const ProjectsView: React.FC<Props> = ({
  workspaces,
  scanningWsId,
  onOpenAddProject,
  onOpenProject,
  onSwitchConfig,
  onRenameWorkspace,
  onDeleteWorkspace,
  onRescanWorkspace,
}) => {
  const [search, setSearch] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  const filtered = useMemo(() => {
    const kw = search.trim().toLowerCase();
    if (!kw) return workspaces;
    return workspaces.filter(
      (w) =>
        w.name.toLowerCase().includes(kw) ||
        w.rootPath.toLowerCase().includes(kw) ||
        w.configFile.toLowerCase().includes(kw)
    );
  }, [workspaces, search]);

  const commitRename = (wsId: string) => {
    const trimmed = editingName.trim();
    if (trimmed) {
      onRenameWorkspace(wsId, trimmed);
    }
    setEditingId(null);
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      {/* Header */}
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">项目管理</h1>
          <p className="text-[11px] text-slate-400">
            管理本地测试项目文件夹、Playwright 配置与 .env 环境变量，进入项目后可勾选用例发起测试
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <div className="relative w-56">
            <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-slate-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="搜索项目名或路径..."
              className="w-full rounded-lg border border-slate-700/90 bg-slate-950 py-1.5 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>

          <button
            onClick={onOpenAddProject}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500"
          >
            <FolderPlus className="h-3.5 w-3.5" />
            添加项目文件夹
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-4">
          {workspaces.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-20 text-center">
              <FolderOpen className="h-10 w-10 text-slate-600" />
              <div className="space-y-1">
                <div className="text-sm font-semibold text-slate-200">还没有添加任何测试项目</div>
                <p className="max-w-md text-xs text-slate-500">
                  点击右上角「添加项目文件夹」，选择包含 playwright.config.ts / js 的本地目录，系统将自动扫描用例与 .env 环境文件。
                </p>
              </div>
              <button
                onClick={onOpenAddProject}
                className="mt-2 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
              >
                <FolderPlus className="h-4 w-4" />
                添加项目文件夹
              </button>
            </div>
          ) : filtered.length === 0 ? (
            <div className="py-16 text-center text-xs text-slate-500">
              没有匹配「{search}」的项目
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/50">
              {filtered.map((ws) => {
                const isEditing = editingId === ws.id;
                const isScanning = scanningWsId === ws.id;

                return (
                  <div
                    key={ws.id}
                    className="flex flex-col gap-3 px-5 py-4 transition hover:bg-slate-800/30 lg:flex-row lg:items-center lg:justify-between"
                  >
                    {/* Left Info */}
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {isEditing ? (
                          <div className="flex items-center gap-1.5">
                            <input
                              autoFocus
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(ws.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              className="rounded border border-blue-500 bg-slate-950 px-2 py-0.5 text-sm font-semibold text-slate-100 focus:outline-none"
                            />
                            <button
                              onClick={() => commitRename(ws.id)}
                              className="rounded bg-blue-600 p-1 text-white hover:bg-blue-500"
                            >
                              <Check className="h-3.5 w-3.5" />
                            </button>
                            <button
                              onClick={() => setEditingId(null)}
                              className="rounded bg-slate-800 p-1 text-slate-400 hover:text-white"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => onOpenProject(ws.id, 'cases')}
                              className="text-left text-sm font-bold text-slate-100 transition hover:text-blue-300"
                            >
                              {ws.name}
                            </button>
                            <button
                              onClick={() => {
                                setEditingId(ws.id);
                                setEditingName(ws.name);
                              }}
                              className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-300"
                              title="重命名项目"
                            >
                              <Pencil className="h-3 w-3" />
                            </button>
                          </div>
                        )}

                        {ws.hasPlaywrightPkg ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/10 px-2 py-0.5 text-[10.5px] text-emerald-300">
                            <CheckCircle2 className="h-3 w-3" />
                            Playwright 就绪
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[10.5px] text-amber-300">
                            <AlertTriangle className="h-3 w-3" />
                            未检测到 @playwright/test
                          </span>
                        )}

                        <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[10.5px] text-slate-300">
                          {ws.businessCases} 条业务用例
                        </span>

                        {ws.lastRunPassRate !== undefined && (
                          <span
                            className={`rounded px-2 py-0.5 font-mono text-[10.5px] font-medium ${
                              ws.lastRunStatus === 'passed'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : ws.lastRunStatus === 'running'
                                ? 'bg-sky-500/15 text-sky-300'
                                : 'bg-rose-500/15 text-rose-300'
                            }`}
                          >
                            最近通过率 {ws.lastRunPassRate}%
                          </span>
                        )}
                      </div>

                      <div className="truncate font-mono text-[11px] text-slate-500" title={ws.rootPath}>
                        {ws.rootPath}
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-0.5 text-[11px] text-slate-400">
                        {/* Config selector */}
                        <div className="inline-flex items-center gap-1.5">
                          <FileCode2 className="h-3.5 w-3.5 text-slate-500" />
                          {ws.configFiles.length > 1 ? (
                            <select
                              value={ws.configFile}
                              onChange={(e) => onSwitchConfig(ws.id, e.target.value)}
                              className="rounded border border-slate-700 bg-slate-950 px-2 py-0.5 font-mono text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
                            >
                              {ws.configFiles.map((cf) => (
                                <option key={cf} value={cf}>
                                  {cf}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-mono text-slate-300">{ws.configFile}</span>
                          )}
                        </div>

                        {/* Env summary */}
                        <button
                          onClick={() => onOpenProject(ws.id, 'env')}
                          className="inline-flex items-center gap-1 text-slate-400 transition hover:text-emerald-300"
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          <span>
                            {ws.envFiles.length > 0
                              ? `发现 ${ws.envFiles.length} 个 .env 文件`
                              : '暂无 .env 文件'}
                            {ws.envFile ? ` · 自动加载 ${ws.envFile}` : ''}
                            {ws.activeEnvCount > 0 ? ` · 自定义 ${ws.activeEnvCount} 项` : ''}
                          </span>
                        </button>
                      </div>
                    </div>

                    {/* Right Actions */}
                    <div className="flex shrink-0 flex-wrap items-center gap-2">
                      <button
                        onClick={() => onOpenProject(ws.id, 'cases')}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-blue-500"
                      >
                        <Play className="h-3.5 w-3.5 fill-current" />
                        开始测试
                      </button>

                      <button
                        onClick={() => onOpenProject(ws.id, 'env')}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-medium text-emerald-200 transition hover:bg-emerald-500/20"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        环境变量 / .env
                      </button>

                      <button
                        onClick={() => onRescanWorkspace(ws.id)}
                        disabled={isScanning}
                        className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-300 transition hover:border-slate-600 hover:text-white disabled:opacity-50"
                        title="重新扫描文件夹最新用例"
                      >
                        <RefreshCw className={`h-3.5 w-3.5 ${isScanning ? 'animate-spin' : ''}`} />
                        重扫
                      </button>

                      <button
                        onClick={() => onDeleteWorkspace(ws)}
                        className="rounded-lg border border-slate-800 p-2 text-slate-500 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-300"
                        title="从平台移除项目（不删除本地文件夹）"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
