import React, { useEffect, useState } from 'react';
import { FolderOpen, FolderSearch, ArrowUp, CheckCircle2, AlertCircle, X } from 'lucide-react';
import type { FsEntry, Workspace } from '@shared/types';
import { api } from '../api';

interface Props {
  open: boolean;
  onClose: () => void;
  onCreated: (ws: Workspace) => void;
}

export const AddWorkspaceModal: React.FC<Props> = ({ open, onClose, onCreated }) => {
  const [rootPath, setRootPath] = useState('');
  const [name, setName] = useState('');
  const [configs, setConfigs] = useState<string[]>([]);
  const [selectedConfig, setSelectedConfig] = useState('');
  const [envFiles, setEnvFiles] = useState<string[]>([]);
  const [selectedEnvFile, setSelectedEnvFile] = useState('');
  const [hasPlaywrightPkg, setHasPlaywrightPkg] = useState(true);
  const [playwrightResolvedFrom, setPlaywrightResolvedFrom] = useState<string | null>(null);
  const [isMonorepoHoisted, setIsMonorepoHoisted] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pickingNative, setPickingNative] = useState(false);

  const [browsePath, setBrowsePath] = useState('');
  const [parentPath, setParentPath] = useState<string | null>(null);
  const [entries, setEntries] = useState<FsEntry[]>([]);

  useEffect(() => {
    if (!open) return;
    setError('');
    loadBrowse();
  }, [open]);

  const loadBrowse = async (target?: string) => {
    try {
      const res = await api.browseFs(target);
      setBrowsePath(res.currentPath);
      setParentPath(res.parentPath);
      setEntries(res.entries);
    } catch {
      // ignore
    }
  };

  const inspectPath = async (target: string) => {
    setRootPath(target);
    setError('');
    try {
      const info = await api.inspectFolder(target);
      setRootPath(info.path);
      setConfigs(info.configs);
      setSelectedConfig(info.configs[0] || '');
      setEnvFiles(info.envFiles || []);
      setSelectedEnvFile('');
      setHasPlaywrightPkg(info.hasPlaywrightPkg);
      setPlaywrightResolvedFrom(info.playwrightResolvedFrom || null);
      setIsMonorepoHoisted(Boolean(info.isMonorepoHoisted));
      if (!name.trim() || name === rootPath.split(/[\\/]/).pop()) {
        setName(info.folderName);
      }
      if (info.configs.length === 0) {
        setError('该目录暂未发现 playwright*.config.{ts,js,mjs,cjs} 配置文件，请进入包含配置文件的子目录。');
      }
    } catch (err) {
      setConfigs([]);
      setSelectedConfig('');
      setEnvFiles([]);
      setSelectedEnvFile('');
      setPlaywrightResolvedFrom(null);
      setIsMonorepoHoisted(false);
      setError((err as Error).message);
    }
  };

  const handleNativePick = async () => {
    setPickingNative(true);
    setError('');
    try {
      const res = await api.pickFolderNative();
      if (!res.cancelled && res.path) {
        await inspectPath(res.path);
        await loadBrowse(res.path);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setPickingNative(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rootPath.trim() || !selectedConfig) {
      setError('请选择包含 Playwright 配置文件的有效文件夹。');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const { workspace } = await api.createWorkspace({
        name: name.trim() || rootPath.split(/[\\/]/).pop() || '未命名测试项目',
        rootPath: rootPath.trim(),
        configFile: selectedConfig,
        envFile: selectedEnvFile || undefined,
      });
      onCreated(workspace);
      onClose();
      setRootPath('');
      setName('');
      setConfigs([]);
      setSelectedConfig('');
      setEnvFiles([]);
      setSelectedEnvFile('');
      setPlaywrightResolvedFrom(null);
      setIsMonorepoHoisted(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs">
      <div className="w-full max-w-2xl rounded-xl border border-slate-700 bg-slate-900 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-blue-400" />
            <h2 className="text-base font-semibold text-slate-100">添加本地测试文件夹（工作区）</h2>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">目标测试项目文件夹路径</label>
              <button
                type="button"
                disabled={pickingNative}
                onClick={handleNativePick}
                className="inline-flex items-center gap-1.5 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1 text-xs font-medium text-blue-300 hover:bg-blue-500/25 disabled:opacity-50"
              >
                <FolderSearch className="h-3.5 w-3.5" />
                {pickingNative ? '正在打开系统弹窗...' : '打开系统文件夹选择框'}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                value={rootPath}
                onChange={(e) => setRootPath(e.target.value)}
                placeholder="例如：D:\projects\my-playwright-tests"
                className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => inspectPath(rootPath)}
                className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                检测目录
              </button>
            </div>
          </div>

          {/* Built-in Folder Browser */}
          <div className="rounded-lg border border-slate-800 bg-slate-950/70">
            <div className="flex items-center justify-between border-b border-slate-800 px-3 py-2 text-xs">
              <span className="truncate font-mono text-slate-400" title={browsePath}>
                当前浏览：{browsePath === '__DRIVES__' ? '此电脑（磁盘列表）' : browsePath}
              </span>
              <div className="flex items-center gap-2">
                {parentPath && (
                  <button
                    type="button"
                    onClick={() => loadBrowse(parentPath)}
                    className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-slate-300 hover:bg-slate-700"
                  >
                    <ArrowUp className="h-3 w-3" /> 上一级
                  </button>
                )}
                {browsePath && browsePath !== '__DRIVES__' && (
                  <button
                    type="button"
                    onClick={() => inspectPath(browsePath)}
                    className="rounded bg-blue-600/20 px-2 py-0.5 text-blue-300 hover:bg-blue-600/30"
                  >
                    选定当前目录
                  </button>
                )}
              </div>
            </div>
            <div className="grid max-h-44 grid-cols-2 gap-1 overflow-y-auto p-2">
              {entries.map((item) => (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => {
                    if (item.hasPlaywrightConfig) {
                      inspectPath(item.path);
                    }
                    loadBrowse(item.path);
                  }}
                  className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs transition ${
                    item.hasPlaywrightConfig
                      ? 'border border-emerald-500/30 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                      : 'text-slate-300 hover:bg-slate-800'
                  }`}
                >
                  <span className="truncate">📁 {item.name}</span>
                  {item.hasPlaywrightConfig && (
                    <span className="ml-1 shrink-0 rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                      PW项目
                    </span>
                  )}
                </button>
              ))}
              {entries.length === 0 && (
                <div className="col-span-2 py-4 text-center text-xs text-slate-500">
                  此目录下无子文件夹
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">工作区显示名称</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="如：Web 自动化测试项目"
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Playwright 配置文件</label>
              <select
                value={selectedConfig}
                onChange={(e) => setSelectedConfig(e.target.value)}
                disabled={configs.length === 0}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-50"
              >
                {configs.length === 0 ? (
                  <option value="">请先选择含配置的文件夹</option>
                ) : (
                  configs.map((cfg) => (
                    <option key={cfg} value={cfg}>
                      {cfg}
                    </option>
                  ))
                )}
              </select>
            </div>
          </div>

          {envFiles.length > 0 && (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                自动加载 `.env` 文件（可选，添加后还可随时配置自定义变量）
              </label>
              <select
                value={selectedEnvFile}
                onChange={(e) => setSelectedEnvFile(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                <option value="">不额外加载（按项目默认处理）</option>
                {envFiles.map((ef) => (
                  <option key={ef} value={ef}>
                    {ef}
                  </option>
                ))}
              </select>
            </div>
          )}

          {configs.length > 0 && hasPlaywrightPkg && (
            <div className="flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div>
                  已检测到 {configs.length} 个 Playwright 配置文件与依赖，可直接扫描并执行用例。
                </div>
                {isMonorepoHoisted && playwrightResolvedFrom && (
                  <div className="font-mono text-[11px] text-emerald-200/80">
                    Monorepo 兼容：已向上解析依赖自 {playwrightResolvedFrom}
                  </div>
                )}
              </div>
            </div>
          )}

          {configs.length > 0 && !hasPlaywrightPkg && (
            <div className="flex items-center gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>
                检测到配置文件，但在当前目录及上级 Monorepo 根目录均未找到 node_modules/@playwright/test，请先安装依赖。
              </span>
            </div>
          )}

          {error && (
            <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              <AlertCircle className="h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex justify-end gap-2 border-t border-slate-800 pt-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
            >
              取消
            </button>
            <button
              type="submit"
              disabled={saving || !selectedConfig}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {saving ? '添加中...' : '确认添加并扫描用例'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
