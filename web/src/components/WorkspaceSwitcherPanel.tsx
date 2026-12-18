import React, { useState } from 'react';
import {
  FolderOpen,
  FolderPlus,
  Check,
  Pencil,
  Trash2,
  X,
  FileCog,
  CheckCircle2,
  XCircle,
  Clock,
  SlidersHorizontal,
  AlertTriangle,
} from 'lucide-react';
import type { WorkspaceOverview } from '@shared/types';

interface Props {
  open: boolean;
  onClose: () => void;
  workspaces: WorkspaceOverview[];
  activeWsId: string;
  onSelectWorkspace: (id: string) => void;
  onSwitchConfig: (wsId: string, configFile: string) => void;
  onRenameWorkspace: (wsId: string, name: string) => void;
  onDeleteWorkspace: (ws: WorkspaceOverview) => void;
  onOpenAddModal: () => void;
  onOpenEnvModal: (ws: WorkspaceOverview) => void;
}

export const WorkspaceSwitcherPanel: React.FC<Props> = ({
  open,
  onClose,
  workspaces,
  activeWsId,
  onSelectWorkspace,
  onSwitchConfig,
  onRenameWorkspace,
  onDeleteWorkspace,
  onOpenAddModal,
  onOpenEnvModal,
}) => {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');

  if (!open) return null;

  const commitRename = (wsId: string) => {
    if (editingName.trim()) {
      onRenameWorkspace(wsId, editingName.trim());
    }
    setEditingId(null);
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 pt-14 px-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-100">选择测试项目（多文件夹工作区）</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              可随时切换电脑里不同的 Playwright 项目文件夹，支持同一文件夹切换不同配置文件。
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={() => {
                onClose();
                onOpenAddModal();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              添加本地文件夹
            </button>
            <button
              onClick={onClose}
              className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="max-h-[65vh] space-y-2.5 overflow-y-auto p-4">
          {workspaces.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-700 py-12 text-center text-xs text-slate-400">
              暂未接入任何本地测试文件夹，请点击右上角「添加本地文件夹」。
            </div>
          ) : (
            workspaces.map((ws) => {
              const isActive = ws.id === activeWsId;
              const isEditing = editingId === ws.id;

              return (
                <div
                  key={ws.id}
                  onClick={() => {
                    if (isEditing) return;
                    onSelectWorkspace(ws.id);
                    onClose();
                  }}
                  className={`cursor-pointer rounded-xl border p-3.5 transition ${
                    isActive
                      ? 'border-blue-500 bg-blue-500/10 ring-1 ring-blue-500/40'
                      : 'border-slate-800 bg-slate-950/60 hover:border-slate-700 hover:bg-slate-800/60'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <FolderOpen
                          className={`h-4 w-4 shrink-0 ${
                            isActive ? 'text-blue-400' : 'text-slate-400'
                          }`}
                        />
                        {isEditing ? (
                          <div
                            onClick={(e) => e.stopPropagation()}
                            className="flex items-center gap-1.5"
                          >
                            <input
                              autoFocus
                              value={editingName}
                              onChange={(e) => setEditingName(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') commitRename(ws.id);
                                if (e.key === 'Escape') setEditingId(null);
                              }}
                              className="rounded border border-blue-500 bg-slate-950 px-2 py-0.5 text-xs text-slate-100 focus:outline-none"
                            />
                            <button
                              onClick={() => commitRename(ws.id)}
                              className="rounded bg-blue-600 px-2 py-0.5 text-[11px] text-white"
                            >
                              保存
                            </button>
                          </div>
                        ) : (
                          <span className="truncate text-sm font-semibold text-slate-100">
                            {ws.name}
                          </span>
                        )}
                        {isActive && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-blue-500/20 px-2 py-0.5 text-[10px] font-semibold text-blue-300">
                            <Check className="h-3 w-3" /> 当前项目
                          </span>
                        )}
                      </div>

                      <div className="mt-1 truncate font-mono text-[11px] text-slate-500" title={ws.rootPath}>
                        {ws.rootPath}
                      </div>

                      {/* Stats & Config Row */}
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="mt-2.5 flex flex-wrap items-center gap-2 text-[11px]"
                      >
                        <span className="rounded-md bg-slate-800/90 px-2 py-0.5 text-slate-300">
                          业务用例：<strong>{ws.businessCases}</strong> 条
                        </span>

                        {ws.lastRunStatus ? (
                          <span
                            className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 ${
                              ws.lastRunStatus === 'passed'
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : ws.lastRunStatus === 'failed'
                                ? 'bg-rose-500/15 text-rose-300'
                                : 'bg-slate-800 text-slate-300'
                            }`}
                          >
                            {ws.lastRunStatus === 'passed' ? (
                              <CheckCircle2 className="h-3 w-3" />
                            ) : (
                              <XCircle className="h-3 w-3" />
                            )}
                            上次通过率 {ws.lastRunPassRate ?? 0}%
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-800/70 px-2 py-0.5 text-slate-400">
                            <Clock className="h-3 w-3" /> 尚未运行
                          </span>
                        )}

                        {ws.configFiles.length > 0 && (
                          <div className="inline-flex items-center gap-1 rounded-md border border-slate-700/80 bg-slate-900 px-2 py-0.5 text-slate-300">
                            <FileCog className="h-3 w-3 text-slate-400" />
                            {ws.configFiles.length > 1 ? (
                              <select
                                value={ws.configFile}
                                onChange={(e) => onSwitchConfig(ws.id, e.target.value)}
                                className="bg-transparent text-[11px] text-slate-200 focus:outline-none"
                              >
                                {ws.configFiles.map((cf) => (
                                  <option key={cf} value={cf} className="bg-slate-900">
                                    {cf}
                                  </option>
                                ))}
                              </select>
                            ) : (
                              <span>{ws.configFile}</span>
                            )}
                          </div>
                        )}

                        {ws.isMonorepoHoisted && (
                          <span
                            className="rounded-md bg-teal-500/15 px-2 py-0.5 text-teal-300"
                            title={`Playwright 依赖解析自上级目录：${ws.playwrightResolvedFrom || ''}`}
                          >
                            Monorepo 依赖
                          </span>
                        )}

                        {!ws.hasPlaywrightPkg && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-500/15 px-2 py-0.5 text-amber-300">
                            <AlertTriangle className="h-3 w-3" /> 缺少 PW 依赖
                          </span>
                        )}

                        {(ws.envFile || ws.activeEnvCount > 0) && (
                          <button
                            type="button"
                            onClick={() => {
                              onClose();
                              onOpenEnvModal(ws);
                            }}
                            className="inline-flex items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-emerald-300 hover:bg-emerald-500/20"
                            title="点击编辑该工作区的环境变量"
                          >
                            <SlidersHorizontal className="h-3 w-3" />
                            {ws.envFile ? ws.envFile : '自定义环境'}
                            {ws.activeEnvCount > 0 ? ` · ${ws.activeEnvCount} 项` : ''}
                          </button>
                        )}
                      </div>
                    </div>

                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="flex shrink-0 items-center gap-1"
                    >
                      <button
                        onClick={() => {
                          onClose();
                          onOpenEnvModal(ws);
                        }}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-emerald-300"
                        title="配置工作区环境变量 (.env / KV)"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => {
                          setEditingId(ws.id);
                          setEditingName(ws.name);
                        }}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
                        title="重命名项目"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onDeleteWorkspace(ws)}
                        className="rounded-md p-1.5 text-slate-400 hover:bg-slate-800 hover:text-rose-400"
                        title="从工作台移除（不删本地文件）"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
};
