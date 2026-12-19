import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FileCode2,
  SlidersHorizontal,
  Plus,
  Trash2,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  FileDown,
  FileText,
  Table2,
  RefreshCw,
  Save,
  AlertCircle,
  CheckCircle2,
  Info,
  Check,
  Layers,
  Star,
} from 'lucide-react';
import type { WorkspaceEnvProfile, WorkspaceEnvVar, WorkspaceOverview } from '@shared/types';
import {
  formatDotEnvText,
  isLikelySecretEnvKey,
  parseBulkEditorEnvText,
} from '@shared/env-utils';
import { api } from '../api';

interface Props {
  workspace: WorkspaceOverview;
  onSaved: (rescan: boolean) => Promise<void> | void;
}

interface EditableRow extends WorkspaceEnvVar {
  _uid: string;
}

let uidSeq = 1;
function toRows(list: WorkspaceEnvVar[]): EditableRow[] {
  return list.map((item) => ({ ...item, _uid: `env-row-${uidSeq++}` }));
}

const QUICK_SUGGESTIONS = ['BASE_URL', 'TEST_USER', 'TEST_PASSWORD', 'SLOW_MO'];

export const ProjectEnvPanel: React.FC<Props> = ({ workspace, onSaved }) => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Section 1: Disk .env files
  const [envFiles, setEnvFiles] = useState<string[]>([]);
  const [activeDiskFile, setActiveDiskFile] = useState<string>('');
  const [loadingFile, setLoadingFile] = useState(false);
  const [savingFile, setSavingFile] = useState(false);
  const [fileExists, setFileExists] = useState(false);
  const [fileEditorMode, setFileEditorMode] = useState<'form' | 'raw'>('form');
  const [fileRawText, setFileRawText] = useState('');
  const [fileRows, setFileRows] = useState<EditableRow[]>([]);
  const [fileRevealed, setFileRevealed] = useState<Set<string>>(new Set());
  const [creatingNewFile, setCreatingNewFile] = useState(false);
  const [newFileName, setNewFileName] = useState('.env');

  // Section 2: Bound auto-load .env + Studio custom KV overrides
  const [selectedEnvFile, setSelectedEnvFile] = useState('');
  const [overrideMode, setOverrideMode] = useState<'form' | 'raw'>('form');
  const [overrideRows, setOverrideRows] = useState<EditableRow[]>([]);
  const [overrideRawText, setOverrideRawText] = useState('');
  const [overrideRevealed, setOverrideRevealed] = useState<Set<string>>(new Set());
  const [savingOverrides, setSavingOverrides] = useState(false);

  // Section 3: Multi-Environment Profiles
  const [profiles, setProfiles] = useState<WorkspaceEnvProfile[]>([]);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [profileDesc, setProfileDesc] = useState('');
  const [profileEnvFile, setProfileEnvFile] = useState('');
  const [profileVarsText, setProfileVarsText] = useState('');
  const [profileIsDefault, setProfileIsDefault] = useState(false);
  const [savingProfile, setSavingProfile] = useState(false);
  const [showProfileForm, setShowProfileForm] = useState(false);

  const loadDiskFile = useCallback(
    async (wsId: string, fileName: string) => {
      if (!fileName) {
        setFileRawText('');
        setFileRows([]);
        setFileExists(false);
        return;
      }
      setLoadingFile(true);
      setError('');
      try {
        const res = await api.getWorkspaceEnvFileContent(wsId, fileName);
        setFileExists(res.exists);
        setFileRawText(res.rawContent);
        const parsed = parseBulkEditorEnvText(res.rawContent);
        setFileRows(toRows(parsed.length > 0 ? parsed : res.vars));
        setFileRevealed(new Set());
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setLoadingFile(false);
      }
    },
    []
  );

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError('');
    setNotice('');
    api
      .getWorkspaceEnv(workspace.id)
      .then(async (res) => {
        if (cancelled) return;
        setEnvFiles(res.envFiles);
        setSelectedEnvFile(res.envFile || '');
        setOverrideRows(toRows(res.envVars || []));
        setOverrideRawText(formatDotEnvText(res.envVars || []));
        setOverrideRevealed(new Set());
        setProfiles(res.envProfiles || []);
        setShowProfileForm(false);

        const initialFile =
          (res.envFile && res.envFiles.includes(res.envFile) ? res.envFile : res.envFiles[0]) || '';
        setActiveDiskFile(initialFile);
        if (initialFile) {
          await loadDiskFile(workspace.id, initialFile);
        } else {
          setFileRawText('');
          setFileRows([]);
          setFileExists(false);
        }
      })
      .catch((err) => {
        if (!cancelled) setError((err as Error).message);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [workspace.id, loadDiskFile]);

  const effectiveFileVars = useMemo<WorkspaceEnvVar[]>(() => {
    if (fileEditorMode === 'raw') {
      return parseBulkEditorEnvText(fileRawText);
    }
    return fileRows
      .filter((r) => r.key.trim().length > 0)
      .map(({ key, value, enabled, secret }) => ({
        key: key.trim(),
        value,
        enabled,
        secret,
      }));
  }, [fileEditorMode, fileRawText, fileRows]);

  const effectiveOverrides = useMemo<WorkspaceEnvVar[]>(() => {
    if (overrideMode === 'raw') {
      return parseBulkEditorEnvText(overrideRawText);
    }
    return overrideRows
      .filter((r) => r.key.trim().length > 0)
      .map(({ key, value, enabled, secret }) => ({
        key: key.trim(),
        value,
        enabled,
        secret,
      }));
  }, [overrideMode, overrideRawText, overrideRows]);

  const switchFileEditorMode = (next: 'form' | 'raw') => {
    if (next === fileEditorMode) return;
    if (next === 'raw') {
      setFileRawText(formatDotEnvText(fileRows));
    } else {
      setFileRows(toRows(parseBulkEditorEnvText(fileRawText)));
    }
    setFileEditorMode(next);
  };

  const switchOverrideMode = (next: 'form' | 'raw') => {
    if (next === overrideMode) return;
    if (next === 'raw') {
      setOverrideRawText(formatDotEnvText(overrideRows));
    } else {
      setOverrideRows(toRows(parseBulkEditorEnvText(overrideRawText)));
    }
    setOverrideMode(next);
  };

  const handleSelectDiskFile = async (fileName: string) => {
    setActiveDiskFile(fileName);
    setNotice('');
    await loadDiskFile(workspace.id, fileName);
  };

  const handleCreateNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFileName.trim();
    if (!/^\.env(?:\.[A-Za-z0-9_.-]+)?$/i.test(trimmed)) {
      setError('文件名必须以 .env 开头，例如 .env、.env.local、.env.staging');
      return;
    }
    setCreatingNewFile(false);
    setActiveDiskFile(trimmed);
    setFileExists(false);
    setFileRawText('');
    setFileRows([]);
    setNotice(`正在新建 ${trimmed}，填写变量后点击「保存到文件」即可写入项目目录。`);
  };

  const handleSaveDiskFile = async () => {
    if (!activeDiskFile) return;
    setSavingFile(true);
    setError('');
    setNotice('');
    try {
      const contentToSave =
        fileEditorMode === 'raw' ? fileRawText : formatDotEnvText(fileRows);
      const res = await api.saveWorkspaceEnvFileContent(workspace.id, {
        fileName: activeDiskFile,
        rawContent: contentToSave,
      });
      setEnvFiles(res.envFiles);
      setFileExists(true);
      setFileRawText(res.rawContent);
      setFileRows(toRows(parseBulkEditorEnvText(res.rawContent)));
      setNotice(`已将 ${res.fileName} 写入本地项目目录（共 ${res.vars.length} 条启用变量）。`);
      await onSaved(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingFile(false);
    }
  };

  const handleSetAsRuntimeFile = async (fileName: string) => {
    setSelectedEnvFile(fileName);
    setSavingOverrides(true);
    setError('');
    try {
      await api.saveWorkspaceEnv(workspace.id, {
        envFile: fileName,
        envVars: effectiveOverrides,
      });
      await onSaved(false);
      setNotice(
        fileName
          ? `已将 ${fileName} 设为本项目运行时自动加载的 .env 文件。`
          : '已取消自动加载外部 .env 文件。'
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingOverrides(false);
    }
  };

  const handleImportActiveFileToOverrides = () => {
    const vars = effectiveFileVars;
    if (vars.length === 0) {
      setNotice('当前 .env 文件中暂无可导入的变量。');
      return;
    }
    const base = effectiveOverrides;
    const map = new Map<string, WorkspaceEnvVar>();
    for (const item of base) {
      map.set(item.key, item);
    }
    let added = 0;
    let filled = 0;
    for (const item of vars) {
      const existing = map.get(item.key);
      if (!existing) {
        map.set(item.key, item);
        added += 1;
      } else if (!existing.value && item.value) {
        map.set(item.key, { ...existing, value: item.value });
        filled += 1;
      }
    }
    const merged = Array.from(map.values());
    setOverrideRows(toRows(merged));
    setOverrideRawText(formatDotEnvText(merged));
    setNotice(
      `已从 ${activeDiskFile || '.env'} 导入到下方覆盖变量：新增 ${added} 项${
        filled > 0 ? `，补全 ${filled} 项` : ''
      }，请点击「保存环境变量」生效。`
    );
  };

  const handleSaveOverrides = async (rescan: boolean) => {
    setSavingOverrides(true);
    setError('');
    setNotice('');
    try {
      await api.saveWorkspaceEnv(workspace.id, {
        envFile: selectedEnvFile,
        envVars: effectiveOverrides,
      });
      await onSaved(rescan);
      setNotice(rescan ? '环境变量已保存并完成重新扫描用例。' : '自定义环境变量配置已保存。');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingOverrides(false);
    }
  };

  const openNewProfileForm = () => {
    setEditingProfileId(null);
    setProfileName('');
    setProfileDesc('');
    setProfileEnvFile(envFiles[0] || '');
    setProfileVarsText('');
    setProfileIsDefault(profiles.length === 0);
    setShowProfileForm(true);
  };

  const openEditProfileForm = (p: WorkspaceEnvProfile) => {
    setEditingProfileId(p.id);
    setProfileName(p.name);
    setProfileDesc(p.description || '');
    setProfileEnvFile(p.envFile || '');
    setProfileVarsText(formatDotEnvText(p.envVars || []));
    setProfileIsDefault(p.isDefault);
    setShowProfileForm(true);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profileName.trim()) {
      setError('请输入环境方案名称');
      return;
    }
    setSavingProfile(true);
    setError('');
    try {
      const parsedVars = parseBulkEditorEnvText(profileVarsText);
      if (editingProfileId) {
        await api.updateEnvProfile(workspace.id, editingProfileId, {
          name: profileName.trim(),
          description: profileDesc.trim(),
          envFile: profileEnvFile,
          envVars: parsedVars,
          isDefault: profileIsDefault,
        });
      } else {
        await api.createEnvProfile(workspace.id, {
          name: profileName.trim(),
          description: profileDesc.trim(),
          envFile: profileEnvFile,
          envVars: parsedVars,
          isDefault: profileIsDefault,
        });
      }
      const refreshed = await api.listEnvProfiles(workspace.id);
      setProfiles(refreshed.profiles);
      setShowProfileForm(false);
      await onSaved(false);
      setNotice(`环境方案「${profileName.trim()}」已保存，发起测试时可直接切换。`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleDeleteProfile = async (p: WorkspaceEnvProfile) => {
    if (!window.confirm(`确认删除环境方案「${p.name}」？`)) return;
    try {
      await api.deleteEnvProfile(workspace.id, p.id);
      setProfiles((prev) => prev.filter((item) => item.id !== p.id));
      await onSaved(false);
      setNotice(`已删除环境方案「${p.name}」`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const renderKvTable = (
    rows: EditableRow[],
    setRows: React.Dispatch<React.SetStateAction<EditableRow[]>>,
    revealed: Set<string>,
    setRevealed: React.Dispatch<React.SetStateAction<Set<string>>>,
    emptyText: string
  ) => {
    const addRow = (key = '', value = '') => {
      setRows((prev) => [
        ...prev,
        {
          _uid: `env-row-${uidSeq++}`,
          key,
          value,
          enabled: true,
          secret: key ? isLikelySecretEnvKey(key) : false,
        },
      ]);
    };

    const updateRow = (uid: string, patch: Partial<WorkspaceEnvVar>) => {
      setRows((prev) =>
        prev.map((r) => {
          if (r._uid !== uid) return r;
          const next = { ...r, ...patch };
          if (patch.key !== undefined && r.secret === isLikelySecretEnvKey(r.key)) {
            next.secret = isLikelySecretEnvKey(patch.key);
          }
          return next;
        })
      );
    };

    const removeRow = (uid: string) => {
      setRows((prev) => prev.filter((r) => r._uid !== uid));
    };

    const toggleReveal = (uid: string) => {
      setRevealed((prev) => {
        const next = new Set(prev);
        if (next.has(uid)) next.delete(uid);
        else next.add(uid);
        return next;
      });
    };

    return (
      <div className="space-y-2">
        {rows.length === 0 ? (
          <div className="space-y-2.5 rounded-lg border border-dashed border-slate-800 bg-slate-950/50 px-4 py-6 text-center">
            <div className="text-xs text-slate-400">{emptyText}</div>
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {QUICK_SUGGESTIONS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => addRow(k, '')}
                  className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-blue-500/50 hover:text-blue-200"
                >
                  + {k}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-1.5">
            <div className="grid grid-cols-[26px_minmax(150px,1fr)_minmax(200px,1.5fr)_64px] items-center gap-2 px-1 text-[10.5px] font-medium text-slate-500">
              <span>启用</span>
              <span>变量名 (KEY)</span>
              <span>变量值 (VALUE)</span>
              <span className="text-right">操作</span>
            </div>
            {rows.map((row) => {
              const isMasked = Boolean(row.secret) && !revealed.has(row._uid);
              return (
                <div
                  key={row._uid}
                  className={`grid grid-cols-[26px_minmax(150px,1fr)_minmax(200px,1.5fr)_64px] items-center gap-2 rounded-lg border px-2 py-1.5 transition ${
                    row.enabled
                      ? 'border-slate-800 bg-slate-900/90'
                      : 'border-slate-800/50 bg-slate-950/60 opacity-60'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={row.enabled}
                    onChange={(e) => updateRow(row._uid, { enabled: e.target.checked })}
                    className="mx-auto h-3.5 w-3.5 accent-blue-500"
                  />
                  <input
                    value={row.key}
                    onChange={(e) => updateRow(row._uid, { key: e.target.value })}
                    placeholder="例如 BASE_URL"
                    className="w-full rounded border border-slate-700/80 bg-slate-950 px-2 py-1 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                  />
                  <div className="relative flex items-center">
                    <input
                      type={isMasked ? 'password' : 'text'}
                      value={row.value}
                      onChange={(e) => updateRow(row._uid, { value: e.target.value })}
                      placeholder="输入变量值"
                      className="w-full rounded border border-slate-700/80 bg-slate-950 py-1 pl-2 pr-7 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                    />
                    {row.secret && (
                      <button
                        type="button"
                        onClick={() => toggleReveal(row._uid)}
                        className="absolute right-1.5 text-slate-500 hover:text-slate-200"
                        title={isMasked ? '显示明文' : '隐藏敏感值'}
                      >
                        {isMasked ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
                      </button>
                    )}
                  </div>
                  <div className="flex items-center justify-end gap-1">
                    <button
                      type="button"
                      onClick={() => updateRow(row._uid, { secret: !row.secret })}
                      className={`rounded p-1 transition ${
                        row.secret
                          ? 'text-amber-400 hover:bg-slate-800'
                          : 'text-slate-500 hover:bg-slate-800 hover:text-slate-300'
                      }`}
                      title={row.secret ? '取消脱敏' : '标记敏感'}
                    >
                      {row.secret ? <Lock className="h-3.5 w-3.5" /> : <Unlock className="h-3.5 w-3.5" />}
                    </button>
                    <button
                      type="button"
                      onClick={() => removeRow(row._uid)}
                      className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title="删除"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => addRow()}
            className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25"
          >
            <Plus className="h-3.5 w-3.5" />
            新增变量
          </button>
          {rows.length > 0 && (
            <button
              type="button"
              onClick={() => setRows([])}
              className="text-[11px] text-slate-500 hover:text-rose-400"
            >
              清空列表
            </button>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-xs text-slate-400">
        <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
        <span>正在读取项目 .env 文件与环境变量配置...</span>
      </div>
    );
  }

  return (
    <div className="h-full overflow-y-auto px-6 py-5">
      <div className="mx-auto max-w-5xl space-y-6">
        {notice && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
            <span className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              {notice}
            </span>
            <button onClick={() => setNotice('')} className="text-emerald-400 hover:text-white">
              关闭
            </button>
          </div>
        )}

        {error && (
          <div className="flex items-center justify-between gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
            <span className="flex items-center gap-2">
              <AlertCircle className="h-4 w-4 shrink-0" />
              {error}
            </span>
            <button onClick={() => setError('')} className="text-rose-400 hover:text-white">
              关闭
            </button>
          </div>
        )}

        {/* Section 1: Project .env File Reader & Direct Editor */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
                <FileCode2 className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-xs font-bold text-slate-100">
                  1. 项目 .env 文件读取与在线编辑
                </h2>
                <p className="text-[11px] text-slate-400">
                  直接读取项目目录中的 .env* 文件内容，支持表格/文本编辑并保存写回本地文件
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => switchFileEditorMode('form')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    fileEditorMode === 'form'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Table2 className="h-3 w-3" /> 表格模式
                </button>
                <button
                  type="button"
                  onClick={() => switchFileEditorMode('raw')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    fileEditorMode === 'raw'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileText className="h-3 w-3" /> 文本源码
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-4 p-5">
            {/* Detected .env files bar */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {envFiles.map((f) => {
                  const isActive = activeDiskFile === f;
                  const isRuntime = selectedEnvFile === f;
                  return (
                    <button
                      key={f}
                      type="button"
                      onClick={() => handleSelectDiskFile(f)}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 font-mono text-xs transition ${
                        isActive
                          ? 'border-blue-500/60 bg-blue-600/20 font-semibold text-blue-200'
                          : 'border-slate-700/80 bg-slate-950 text-slate-300 hover:border-slate-600 hover:text-white'
                      }`}
                    >
                      <span>{f}</span>
                      {isRuntime && (
                        <span
                          className="rounded bg-emerald-500/25 px-1 py-0.2 text-[9.5px] font-sans font-semibold text-emerald-300"
                          title="运行时自动加载"
                        >
                          默认加载
                        </span>
                      )}
                    </button>
                  );
                })}

                {activeDiskFile && !envFiles.includes(activeDiskFile) && (
                  <span className="inline-flex items-center gap-1 rounded-lg border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 font-mono text-xs text-amber-200">
                    {activeDiskFile}（未保存）
                  </span>
                )}

                {creatingNewFile ? (
                  <form onSubmit={handleCreateNewFile} className="inline-flex items-center gap-1">
                    <input
                      autoFocus
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder=".env.staging"
                      className="w-32 rounded-lg border border-blue-500 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-blue-600 px-2 py-1 text-xs font-medium text-white hover:bg-blue-500"
                    >
                      确定
                    </button>
                    <button
                      type="button"
                      onClick={() => setCreatingNewFile(false)}
                      className="rounded-lg border border-slate-700 px-2 py-1 text-xs text-slate-400 hover:text-white"
                    >
                      取消
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setNewFileName(envFiles.includes('.env') ? '.env.local' : '.env');
                      setCreatingNewFile(true);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-700 px-2.5 py-1.5 text-xs text-slate-400 hover:border-blue-500/50 hover:text-blue-300"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建 .env 文件
                  </button>
                )}
              </div>

              {activeDiskFile && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleSetAsRuntimeFile(
                        selectedEnvFile === activeDiskFile ? '' : activeDiskFile
                      )
                    }
                    disabled={!fileExists}
                    className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition disabled:opacity-40 ${
                      selectedEnvFile === activeDiskFile
                        ? 'border-emerald-500/50 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-700 bg-slate-950 text-slate-300 hover:border-emerald-500/40 hover:text-emerald-300'
                    }`}
                  >
                    <Check className="h-3.5 w-3.5" />
                    {selectedEnvFile === activeDiskFile ? '已设为默认加载' : '设为运行默认加载'}
                  </button>

                  <button
                    type="button"
                    onClick={handleImportActiveFileToOverrides}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-600 hover:text-white"
                    title="把此文件的变量导入到下方 Studio 自定义覆盖表"
                  >
                    <FileDown className="h-3.5 w-3.5" />
                    导入到覆盖变量
                  </button>

                  <button
                    type="button"
                    disabled={savingFile}
                    onClick={handleSaveDiskFile}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-emerald-500 disabled:opacity-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    {savingFile ? '写入中...' : `保存到 ${activeDiskFile}`}
                  </button>
                </div>
              )}
            </div>

            {!activeDiskFile ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/50 px-4 py-8 text-center text-xs text-slate-500">
                当前项目根目录下未检测到 <code className="text-slate-300">.env*</code> 文件，可点击上方「新建 .env 文件」创建，或直接在下方配置自定义环境变量。
              </div>
            ) : loadingFile ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-slate-400">
                <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
                正在读取 {activeDiskFile}...
              </div>
            ) : fileEditorMode === 'form' ? (
              renderKvTable(
                fileRows,
                setFileRows,
                fileRevealed,
                setFileRevealed,
                `${activeDiskFile} 当前没有变量条目，点击下方模板或「新增变量」添加，再点「保存到 ${activeDiskFile}」即可写回文件。`
              )
            ) : (
              <div className="space-y-1.5">
                <textarea
                  rows={11}
                  value={fileRawText}
                  onChange={(e) => setFileRawText(e.target.value)}
                  placeholder={`# 直接编辑 ${activeDiskFile} 原始内容\nBASE_URL=https://test.example.com\nTEST_USER=admin`}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                />
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span>
                    当前文件：<code className="text-slate-200">{activeDiskFile}</code> · 已识别{' '}
                    <strong>{effectiveFileVars.filter((v) => v.enabled).length}</strong> 条启用变量
                  </span>
                  <span>支持注释行、单双引号与 export 前缀</span>
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Section 2: Studio Custom Runtime Overrides */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-500/15 text-blue-400">
                <SlidersHorizontal className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-xs font-bold text-slate-100">
                  2. 自定义环境变量覆盖（运行时优先级最高 · 已启用{' '}
                  {effectiveOverrides.filter((v) => v.enabled).length} 项）
                </h2>
                <p className="text-[11px] text-slate-400">
                  保存在平台本地数据库中，不污染代码仓库，适合临时切换环境地址或测试账号
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2">
              <select
                value={selectedEnvFile}
                onChange={(e) => setSelectedEnvFile(e.target.value)}
                className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 focus:border-blue-500 focus:outline-none"
                title="运行时自动加载的 .env 文件"
              >
                <option value="">运行时不额外加载 .env</option>
                {envFiles.map((f) => (
                  <option key={f} value={f}>
                    自动加载：{f}
                  </option>
                ))}
              </select>

              <div className="flex rounded-lg border border-slate-700 bg-slate-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => switchOverrideMode('form')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    overrideMode === 'form'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Table2 className="h-3 w-3" /> 表格
                </button>
                <button
                  type="button"
                  onClick={() => switchOverrideMode('raw')}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                    overrideMode === 'raw'
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <FileText className="h-3 w-3" /> 粘贴文本
                </button>
              </div>
            </div>
          </div>

          <div className="space-y-4 p-5">
            {overrideMode === 'form' ? (
              renderKvTable(
                overrideRows,
                setOverrideRows,
                overrideRevealed,
                setOverrideRevealed,
                '暂无自定义覆盖变量。你可以从上方 .env 文件导入，或点击下方模板快速添加。'
              )
            ) : (
              <textarea
                rows={8}
                value={overrideRawText}
                onChange={(e) => setOverrideRawText(e.target.value)}
                placeholder={'# 每行一条 KEY=VALUE，# 开头表示临时禁用\nBASE_URL=https://staging.example.com'}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
              />
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800/80 pt-4">
              <div className="flex items-center gap-2 text-[11px] text-slate-400">
                <Info className="h-3.5 w-3.5 shrink-0 text-blue-400" />
                <span>
                  生效优先级：系统环境 → 选中的 .env 文件
                  {selectedEnvFile ? `（${selectedEnvFile}）` : ''} → 上方启用的自定义覆盖变量
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={savingOverrides}
                  onClick={() => handleSaveOverrides(false)}
                  className="rounded-lg border border-blue-500/40 bg-blue-500/15 px-3.5 py-2 text-xs font-semibold text-blue-200 transition hover:bg-blue-500/25 disabled:opacity-50"
                >
                  {savingOverrides ? '保存中...' : '保存环境变量'}
                </button>
                <button
                  type="button"
                  disabled={savingOverrides}
                  onClick={() => handleSaveOverrides(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${savingOverrides ? 'animate-spin' : ''}`} />
                  保存并重扫用例
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 3: Multi-Environment Profiles */}
        <section className="rounded-xl border border-slate-800 bg-slate-900/60">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-violet-500/15 text-violet-400">
                <Layers className="h-4 w-4" />
              </span>
              <div>
                <h2 className="text-xs font-bold text-slate-100">
                  3. 多环境方案（测试 / 预发 / 多租户一键切换）
                </h2>
                <p className="text-[11px] text-slate-400">
                  配置多套独立环境方案后，发起测试或定时巡检时可直接下拉选择运行环境，并在报告中留痕
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={openNewProfileForm}
              className="inline-flex items-center gap-1 rounded-lg bg-violet-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-violet-500"
            >
              <Plus className="h-3.5 w-3.5" />
              新建环境方案
            </button>
          </div>

          <div className="space-y-4 p-5">
            {showProfileForm && (
              <form
                onSubmit={handleSaveProfile}
                className="space-y-3 rounded-xl border border-violet-500/35 bg-slate-950/80 p-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-violet-200">
                    {editingProfileId ? '编辑环境方案' : '新建环境方案'}
                  </span>
                  <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-slate-300">
                    <input
                      type="checkbox"
                      checked={profileIsDefault}
                      onChange={(e) => setProfileIsDefault(e.target.checked)}
                      className="accent-violet-500"
                    />
                    设为默认运行环境
                  </label>
                </div>

                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">方案名称 *</label>
                    <input
                      required
                      value={profileName}
                      onChange={(e) => setProfileName(e.target.value)}
                      placeholder="如：测试环境 / 预发环境 / 租户A"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">关联 .env 文件</label>
                    <select
                      value={profileEnvFile}
                      onChange={(e) => setProfileEnvFile(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-500 focus:outline-none"
                    >
                      <option value="">不加载外部 .env</option>
                      {envFiles.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">说明（选填）</label>
                    <input
                      value={profileDesc}
                      onChange={(e) => setProfileDesc(e.target.value)}
                      placeholder="例如：指向 staging-erp 域名"
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-violet-500 focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    本方案专属环境变量（KEY=VALUE，每行一条）
                  </label>
                  <textarea
                    rows={5}
                    value={profileVarsText}
                    onChange={(e) => setProfileVarsText(e.target.value)}
                    placeholder={'BASE_URL=https://staging.example.com\nTENANT_CODE=demo_a'}
                    className="w-full rounded-lg border border-slate-700 bg-slate-900 p-2.5 font-mono text-xs text-slate-100 focus:border-violet-500 focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowProfileForm(false)}
                    className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300 hover:bg-slate-800"
                  >
                    取消
                  </button>
                  <button
                    type="submit"
                    disabled={savingProfile}
                    className="rounded-lg bg-violet-600 px-3.5 py-1.5 font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
                  >
                    {savingProfile ? '保存中...' : '保存环境方案'}
                  </button>
                </div>
              </form>
            )}

            {profiles.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-500">
                尚未创建多环境方案（当前所有运行默认使用上方项目基础环境配置）。
              </div>
            ) : (
              <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-950/50">
                {profiles.map((p) => {
                  const activeVarCount = (p.envVars || []).filter((v) => v.enabled && v.key.trim()).length;
                  return (
                    <div
                      key={p.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">{p.name}</span>
                          {p.isDefault && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200">
                              <Star className="h-2.5 w-2.5 fill-current" /> 默认
                            </span>
                          )}
                          {p.envFile && (
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-300">
                              {p.envFile}
                            </span>
                          )}
                          <span className="font-mono text-[10.5px] text-slate-500">
                            {activeVarCount} 项覆盖变量
                          </span>
                        </div>
                        {p.description && (
                          <div className="text-[11px] text-slate-400">{p.description}</div>
                        )}
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditProfileForm(p)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          编辑
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteProfile(p)}
                          className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                          title="删除环境方案"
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
        </section>
      </div>
    </div>
  );
};
