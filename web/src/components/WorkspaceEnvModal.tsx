import React, { useEffect, useMemo, useState } from 'react';
import {
  SlidersHorizontal,
  X,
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
  AlertCircle,
  CheckCircle2,
  Info,
} from 'lucide-react';
import type { WorkspaceEnvVar, WorkspaceOverview } from '@shared/types';
import {
  formatDotEnvText,
  isLikelySecretEnvKey,
  parseBulkEditorEnvText,
} from '@shared/env-utils';
import { api } from '../api';

interface Props {
  open: boolean;
  workspace: WorkspaceOverview | null;
  onClose: () => void;
  onSaved: (rescan: boolean) => void;
}

interface EditableRow extends WorkspaceEnvVar {
  _uid: string;
}

let rowUidSeq = 1;
function toEditableRows(list: WorkspaceEnvVar[]): EditableRow[] {
  return list.map((item) => ({
    ...item,
    _uid: `env-${rowUidSeq++}`,
  }));
}

const QUICK_SUGGESTIONS = [
  { key: 'BASE_URL', placeholder: 'https://test.example.com' },
  { key: 'TEST_USER', placeholder: 'admin' },
  { key: 'TEST_PASSWORD', placeholder: '******' },
  { key: 'SLOW_MO', placeholder: '500' },
];

export const WorkspaceEnvModal: React.FC<Props> = ({
  open,
  workspace,
  onClose,
  onSaved,
}) => {
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [envFiles, setEnvFiles] = useState<string[]>([]);
  const [selectedEnvFile, setSelectedEnvFile] = useState('');
  const [importSourceFile, setImportSourceFile] = useState('');
  const [rows, setRows] = useState<EditableRow[]>([]);
  const [revealedUids, setRevealedUids] = useState<Set<string>>(new Set());

  const [editorMode, setEditorMode] = useState<'form' | 'text'>('form');
  const [rawText, setRawText] = useState('');

  useEffect(() => {
    if (!open || !workspace) return;
    setError('');
    setNotice('');
    setEditorMode('form');
    setRevealedUids(new Set());
    setLoading(true);
    api
      .getWorkspaceEnv(workspace.id)
      .then((res) => {
        setEnvFiles(res.envFiles);
        setSelectedEnvFile(res.envFile || '');
        setImportSourceFile(res.envFiles[0] || '');
        const editable = toEditableRows(res.envVars || []);
        setRows(editable);
        setRawText(formatDotEnvText(res.envVars || []));
      })
      .catch((err) => {
        setError((err as Error).message);
      })
      .finally(() => setLoading(false));
  }, [open, workspace]);

  const effectiveVars = useMemo<WorkspaceEnvVar[]>(() => {
    if (editorMode === 'text') {
      return parseBulkEditorEnvText(rawText);
    }
    return rows
      .filter((r) => r.key.trim().length > 0)
      .map(({ key, value, enabled, secret }) => ({
        key: key.trim(),
        value,
        enabled,
        secret,
      }));
  }, [editorMode, rawText, rows]);

  const enabledCount = useMemo(
    () => effectiveVars.filter((v) => v.enabled).length,
    [effectiveVars]
  );

  if (!open || !workspace) return null;

  const switchMode = (nextMode: 'form' | 'text') => {
    if (nextMode === editorMode) return;
    if (nextMode === 'text') {
      setRawText(formatDotEnvText(rows));
    } else {
      const parsed = parseBulkEditorEnvText(rawText);
      setRows(toEditableRows(parsed));
    }
    setEditorMode(nextMode);
  };

  const addRow = (key = '', value = '') => {
    const newRow: EditableRow = {
      _uid: `env-${rowUidSeq++}`,
      key,
      value,
      enabled: true,
      secret: key ? isLikelySecretEnvKey(key) : false,
    };
    setRows((prev) => [...prev, newRow]);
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
    setRevealedUids((prev) => {
      const next = new Set(prev);
      if (next.has(uid)) next.delete(uid);
      else next.add(uid);
      return next;
    });
  };

  const handleImportFromFile = async () => {
    if (!importSourceFile) return;
    setImporting(true);
    setError('');
    setNotice('');
    try {
      const { vars } = await api.readWorkspaceEnvFile(workspace.id, importSourceFile);
      if (vars.length === 0) {
        setNotice(`文件 ${importSourceFile} 中未解析到有效变量（可能为空或全是注释）。`);
        return;
      }

      const baseVars = editorMode === 'text' ? parseBulkEditorEnvText(rawText) : rows;
      const mergedMap = new Map<string, WorkspaceEnvVar>();
      for (const item of baseVars) {
        if (item.key.trim()) {
          mergedMap.set(item.key.trim(), {
            key: item.key.trim(),
            value: item.value,
            enabled: item.enabled,
            secret: item.secret,
          });
        }
      }
      let added = 0;
      let updated = 0;
      for (const item of vars) {
        if (mergedMap.has(item.key)) {
          const existing = mergedMap.get(item.key)!;
          if (!existing.value && item.value) {
            mergedMap.set(item.key, { ...existing, value: item.value });
            updated += 1;
          }
        } else {
          mergedMap.set(item.key, item);
          added += 1;
        }
      }

      const mergedList = Array.from(mergedMap.values());
      setRows(toEditableRows(mergedList));
      setRawText(formatDotEnvText(mergedList));
      setNotice(
        `已从 ${importSourceFile} 导入：新增 ${added} 项${updated > 0 ? `，补全 ${updated} 项` : ''}（已有值未被覆盖）。`
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const handleSave = async (rescan: boolean) => {
    setSaving(true);
    setError('');
    try {
      await api.saveWorkspaceEnv(workspace.id, {
        envFile: selectedEnvFile,
        envVars: effectiveVars,
      });
      onSaved(rescan);
      onClose();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-xs"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-3.5">
          <div className="min-w-0 flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/15 text-emerald-400">
              <SlidersHorizontal className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              <h2 className="truncate text-sm font-semibold text-slate-100">
                工作区环境变量 · {workspace.name}
              </h2>
              <p className="truncate font-mono text-[11px] text-slate-400" title={workspace.rootPath}>
                {workspace.rootPath}
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-200"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-12 text-xs text-slate-400">
              <RefreshCw className="h-4 w-4 animate-spin text-blue-400" />
              <span>正在加载工作区环境配置...</span>
            </div>
          ) : (
            <>
              {/* Section 1: .env file auto-load & import */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      1. 关联项目 `.env` 文件（运行时自动加载）
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      扫描用例与执行测试前会自动读取选中的 `.env` 文件，方便快速切换测试 / 预发环境。
                    </p>
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      运行时自动加载的文件
                    </label>
                    <select
                      value={selectedEnvFile}
                      onChange={(e) => setSelectedEnvFile(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none"
                    >
                      <option value="">不额外加载（仅用项目默认 + 下方自定义变量）</option>
                      {envFiles.map((f) => (
                        <option key={f} value={f}>
                          {f}
                        </option>
                      ))}
                      {selectedEnvFile && !envFiles.includes(selectedEnvFile) && (
                        <option value={selectedEnvFile}>{selectedEnvFile}（文件已不存在）</option>
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-slate-400">
                      从项目文件一键导入变量到下方表单
                    </label>
                    <div className="flex gap-1.5">
                      <select
                        value={importSourceFile}
                        onChange={(e) => setImportSourceFile(e.target.value)}
                        disabled={envFiles.length === 0}
                        className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-50"
                      >
                        {envFiles.length === 0 ? (
                          <option value="">目录下未发现 .env* 文件</option>
                        ) : (
                          envFiles.map((f) => (
                            <option key={f} value={f}>
                              {f}
                            </option>
                          ))
                        )}
                      </select>
                      <button
                        type="button"
                        disabled={!importSourceFile || importing}
                        onClick={handleImportFromFile}
                        className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/25 disabled:opacity-40"
                      >
                        <FileDown className="h-3.5 w-3.5" />
                        {importing ? '导入中...' : '导入表单'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Section 2: Custom KV overrides + .env text editor */}
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold text-slate-200">
                      2. 自定义环境变量（覆盖优先级最高 · 已启用 {enabledCount} 项）
                    </div>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      仅保存在本机 Studio 数据库中，不会改动你的代码仓库文件；敏感字段自动脱敏显示。
                    </p>
                  </div>

                  {/* Mode Switcher */}
                  <div className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => switchMode('form')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                        editorMode === 'form'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <Table2 className="h-3 w-3" /> 表单模式
                    </button>
                    <button
                      type="button"
                      onClick={() => switchMode('text')}
                      className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition ${
                        editorMode === 'text'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <FileText className="h-3 w-3" /> .env 文本粘贴
                    </button>
                  </div>
                </div>

                {editorMode === 'form' ? (
                  <div className="space-y-2">
                    {rows.length === 0 ? (
                      <div className="rounded-lg border border-dashed border-slate-700/80 bg-slate-900/50 px-4 py-5 text-center space-y-2.5">
                        <div className="text-xs text-slate-400">
                          暂无自定义环境变量。你可以点击下方快捷模板添加，或切换到「.env 文本粘贴」批量导入。
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-1.5">
                          {QUICK_SUGGESTIONS.map((item) => (
                            <button
                              key={item.key}
                              type="button"
                              onClick={() => addRow(item.key, '')}
                              className="rounded-md border border-slate-700 bg-slate-800/80 px-2 py-1 font-mono text-[11px] text-slate-300 hover:border-blue-500/50 hover:text-blue-200"
                            >
                              + {item.key}
                            </button>
                          ))}
                        </div>
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <div className="grid grid-cols-[24px_minmax(140px,1fr)_minmax(180px,1.4fr)_64px] items-center gap-2 px-1 text-[10.5px] font-medium text-slate-500">
                          <span title="是否启用">启用</span>
                          <span>变量名 (KEY)</span>
                          <span>变量值 (VALUE)</span>
                          <span className="text-right">操作</span>
                        </div>
                        {rows.map((row) => {
                          const isMasked = Boolean(row.secret) && !revealedUids.has(row._uid);
                          return (
                            <div
                              key={row._uid}
                              className={`grid grid-cols-[24px_minmax(140px,1fr)_minmax(180px,1.4fr)_64px] items-center gap-2 rounded-lg border px-1.5 py-1.5 transition ${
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
                                title={row.enabled ? '已启用（点击临时禁用）' : '已禁用（点击启用）'}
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
                                  placeholder="输入值"
                                  className="w-full rounded border border-slate-700/80 bg-slate-950 py-1 pl-2 pr-7 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                                />
                                {row.secret && (
                                  <button
                                    type="button"
                                    onClick={() => toggleReveal(row._uid)}
                                    className="absolute right-1.5 text-slate-500 hover:text-slate-200"
                                    title={isMasked ? '显示明文' : '隐藏敏感值'}
                                  >
                                    {isMasked ? (
                                      <Eye className="h-3.5 w-3.5" />
                                    ) : (
                                      <EyeOff className="h-3.5 w-3.5" />
                                    )}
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
                                  title={row.secret ? '敏感脱敏已开启（点击关闭）' : '标记为敏感变量（隐藏显示）'}
                                >
                                  {row.secret ? (
                                    <Lock className="h-3.5 w-3.5" />
                                  ) : (
                                    <Unlock className="h-3.5 w-3.5" />
                                  )}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => removeRow(row._uid)}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                                  title="删除该变量"
                                >
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => addRow()}
                        className="inline-flex items-center gap-1 rounded-lg border border-blue-500/40 bg-blue-500/15 px-2.5 py-1.5 text-xs font-medium text-blue-300 hover:bg-blue-500/25"
                      >
                        <Plus className="h-3.5 w-3.5" /> 添加变量
                      </button>

                      {rows.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setRows([]);
                            setRawText('');
                          }}
                          className="text-[11px] text-slate-500 hover:text-rose-400"
                        >
                          清空全部变量
                        </button>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <textarea
                      rows={9}
                      value={rawText}
                      onChange={(e) => setRawText(e.target.value)}
                      placeholder={
                        '# 直接粘贴 .env 内容，支持引号与 # 注释禁用\nBASE_URL=https://staging.example.com\nTEST_USER=admin\n# TEST_PASSWORD=secret_disabled'
                      }
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 p-3 font-mono text-xs leading-relaxed text-slate-100 placeholder:text-slate-600 focus:border-blue-500 focus:outline-none"
                    />
                    <div className="flex items-center justify-between text-[11px] text-slate-400">
                      <span>
                        已识别 <strong>{effectiveVars.length}</strong> 条变量（其中{' '}
                        <strong className="text-emerald-300">{enabledCount}</strong> 条启用，
                        {effectiveVars.length - enabledCount} 条注释禁用）
                      </span>
                      <span>支持 export 前缀、单双引号及 URL 中的 # 哈希路径</span>
                    </div>
                  </div>
                )}
              </div>

              {/* Priority explanation */}
              <div className="flex items-start gap-2 rounded-lg border border-slate-800 bg-slate-950/50 px-3 py-2 text-[11px] text-slate-400">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-blue-400" />
                <span>
                  <strong className="text-slate-200">生效优先级：</strong>
                  系统环境变量 → 关联的 `.env` 文件{selectedEnvFile ? `（${selectedEnvFile}）` : ''} → 上方启用的自定义变量（扫描用例与执行测试均会自动生效）。
                </span>
              </div>

              {notice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-300">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {error && (
                <div className="flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
            </>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 bg-slate-900/95 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-700"
          >
            取消
          </button>
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => handleSave(false)}
            className="rounded-lg border border-blue-500/40 bg-blue-500/15 px-3.5 py-2 text-xs font-semibold text-blue-200 hover:bg-blue-500/25 disabled:opacity-50"
          >
            {saving ? '保存中...' : '仅保存'}
          </button>
          <button
            type="button"
            disabled={loading || saving}
            onClick={() => handleSave(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${saving ? 'animate-spin' : ''}`} />
            {saving ? '保存中...' : '保存并重新扫描用例'}
          </button>
        </div>
      </div>
    </div>
  );
};
