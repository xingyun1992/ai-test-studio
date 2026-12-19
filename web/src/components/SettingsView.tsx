import React, { useCallback, useEffect, useState } from 'react';
import {
  Bell,
  Users,
  HardDrive,
  Database,
  Plus,
  Trash2,
  Send,
  AlertCircle,
  CheckCircle2,
  Loader2,
  Shield,
  UserPlus,
  Power,
  Sparkles,
  KeyRound,
  Copy,
  Check,
  Pencil,
  Terminal,
} from 'lucide-react';
import type {
  ApiTokenItem,
  AuthUser,
  DiskUsageSummary,
  NotificationWebhook,
  SystemDbInfo,
  WebhookProvider,
} from '@shared/types';
import { api, formatBytes } from '../api';

interface Props {
  currentUser: AuthUser;
}

type SettingsTab = 'webhooks' | 'tokens' | 'users' | 'storage';

export const SettingsView: React.FC<Props> = ({ currentUser }) => {
  const isAdmin = currentUser.role === 'admin';
  const [tab, setTab] = useState<SettingsTab>('webhooks');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Webhooks state
  const [webhooks, setWebhooks] = useState<NotificationWebhook[]>([]);
  const [showWhForm, setShowWhForm] = useState(false);
  const [editingWhId, setEditingWhId] = useState<string | null>(null);
  const [whName, setWhName] = useState('');
  const [whProvider, setWhProvider] = useState<WebhookProvider>('feishu');
  const [whUrl, setWhUrl] = useState('');
  const [whSecret, setWhSecret] = useState('');
  const [whNotifyOn, setWhNotifyOn] = useState<'all' | 'failed'>('failed');
  const [testingWhId, setTestingWhId] = useState<string | null>(null);

  // CI/CD API Tokens state
  const [tokens, setTokens] = useState<ApiTokenItem[]>([]);
  const [newTokenName, setNewTokenName] = useState('');
  const [justCreatedToken, setJustCreatedToken] = useState<string | null>(null);
  const [copiedToken, setCopiedToken] = useState(false);
  const [copiedCurl, setCopiedCurl] = useState(false);

  // Users state
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [showUserForm, setShowUserForm] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newDisplayName, setNewDisplayName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRole, setNewRole] = useState<'admin' | 'member'>('member');

  // Storage & DB state
  const [storage, setStorage] = useState<DiskUsageSummary | null>(null);
  const [dbInfo, setDbInfo] = useState<SystemDbInfo | null>(null);
  const [autoCleanEnabled, setAutoCleanEnabled] = useState(false);
  const [retentionDays, setRetentionDays] = useState(14);
  const [keepRecentRuns, setKeepRecentRuns] = useState(20);
  const [cleaning, setCleaning] = useState(false);
  const [savingPolicy, setSavingPolicy] = useState(false);

  const loadWebhooks = useCallback(async () => {
    try {
      const res = await api.listWebhooks();
      setWebhooks(res.webhooks);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) return;
    try {
      const res = await api.listUsers();
      setUsers(res.users);
    } catch (err) {
      setError((err as Error).message);
    }
  }, [isAdmin]);

  const loadStorageAndDb = useCallback(async () => {
    try {
      const [sRes, dRes] = await Promise.all([api.getStorageSummary(), api.getSystemDb()]);
      setStorage(sRes);
      setDbInfo(dRes.db);
      setAutoCleanEnabled(sRes.policy.autoCleanEnabled);
      setRetentionDays(sRes.policy.retentionDays);
      setKeepRecentRuns(sRes.policy.keepRecentRuns);
    } catch (err) {
      setError((err as Error).message);
    }
  }, []);

  const loadTokens = useCallback(async () => {
    try {
      const res = await api.listApiTokens();
      setTokens(res.tokens);
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadWebhooks();
    loadTokens();
    loadUsers();
    loadStorageAndDb();
  }, [loadWebhooks, loadTokens, loadUsers, loadStorageAndDb]);

  // Webhook actions
  const openCreateWebhook = () => {
    setEditingWhId(null);
    setWhName('');
    setWhProvider('feishu');
    setWhUrl('');
    setWhSecret('');
    setWhNotifyOn('failed');
    setShowWhForm(true);
  };

  const openEditWebhook = (wh: NotificationWebhook) => {
    setEditingWhId(wh.id);
    setWhName(wh.name);
    setWhProvider(wh.provider);
    setWhUrl(wh.url);
    setWhSecret(wh.secret || '');
    setWhNotifyOn(wh.notifyOn);
    setShowWhForm(true);
  };

  const handleSaveWebhook = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const body = {
        name: whName.trim(),
        provider: whProvider,
        url: whUrl.trim(),
        secret: whSecret.trim(),
        notifyOn: whNotifyOn,
      };
      if (editingWhId) {
        await api.updateWebhook(editingWhId, body);
        setNotice('通知渠道已更新');
      } else {
        await api.createWebhook({ ...body, enabled: true });
        setNotice('通知渠道已添加');
      }
      setEditingWhId(null);
      setWhName('');
      setWhUrl('');
      setWhSecret('');
      setShowWhForm(false);
      await loadWebhooks();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCreateToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTokenName.trim()) return;
    setError('');
    try {
      const { plainToken } = await api.createApiToken(newTokenName.trim());
      setJustCreatedToken(plainToken);
      setNewTokenName('');
      setNotice('API 令牌已生成，请立即复制保存（此后不再展示明文）');
      await loadTokens();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleTestWebhook = async (wh: NotificationWebhook) => {
    setTestingWhId(wh.id);
    setError('');
    try {
      await api.testWebhook(wh.id);
      setNotice(`已向「${wh.name}」发送测试通知，请检查群消息`);
    } catch (err) {
      setError(`测试发送失败：${(err as Error).message}`);
    } finally {
      setTestingWhId(null);
    }
  };

  // User actions
  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.createUser({
        username: newUsername.trim(),
        displayName: newDisplayName.trim() || newUsername.trim(),
        password: newPassword,
        role: newRole,
      });
      setNewUsername('');
      setNewDisplayName('');
      setNewPassword('');
      setShowUserForm(false);
      setNotice('成员账号创建成功');
      await loadUsers();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleResetUserPassword = async (u: AuthUser) => {
    const pwd = window.prompt(`为账号「${u.username}」设置新密码（至少 6 位）：`);
    if (!pwd) return;
    setError('');
    try {
      await api.updateUser(u.id, { resetPassword: pwd });
      setNotice(`已重置「${u.username}」的登录密码`);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  // Retention actions
  const handleSaveRetention = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPolicy(true);
    setError('');
    try {
      await api.saveRetentionPolicy({ autoCleanEnabled, retentionDays, keepRecentRuns });
      setNotice('磁盘自动清理策略已保存');
      await loadStorageAndDb();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSavingPolicy(false);
    }
  };

  const handleCleanNow = async () => {
    if (
      !window.confirm(
        `确认立即清理超过 ${retentionDays} 天（同时每项目至少保留最近 ${keepRecentRuns} 次）的历史 Trace 与截图大文件？（文字测试报告与统计记录会完整保留）`
      )
    ) {
      return;
    }
    setCleaning(true);
    setError('');
    try {
      const res = await api.runRetentionCleanup();
      setNotice(`清理完成：共清理 ${res.cleanedRuns} 个历史目录，释放 ${formatBytes(res.freedBytes)}`);
      await loadStorageAndDb();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setCleaning(false);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">系统管理</h1>
          <p className="text-[11px] text-slate-400">
            管理群机器人通知渠道、团队成员账号、磁盘大文件治理策略与 MySQL 数据库状态
          </p>
        </div>

        {dbInfo && (
          <div className="inline-flex items-center gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-[11px]">
            <Database className="h-3.5 w-3.5 text-emerald-400" />
            <span className="font-mono text-slate-300">
              MySQL · {dbInfo.host}:{dbInfo.port}/{dbInfo.database}
            </span>
            <span
              className={`h-2 w-2 rounded-full ${
                dbInfo.connected ? 'bg-emerald-400' : 'bg-rose-500'
              }`}
            />
          </div>
        )}
      </header>

      {/* Sub Tabs */}
      <div className="flex shrink-0 items-center gap-1 border-b border-slate-800 bg-slate-900/40 px-6">
        <button
          onClick={() => setTab('webhooks')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
            tab === 'webhooks'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <Bell className="h-3.5 w-3.5" />
          Webhook 通知 ({webhooks.length})
        </button>

        <button
          onClick={() => setTab('tokens')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
            tab === 'tokens'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <KeyRound className="h-3.5 w-3.5" />
          CI/CD API 令牌 ({tokens.length})
        </button>

        {isAdmin && (
          <button
            onClick={() => setTab('users')}
            className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
              tab === 'users'
                ? 'border-blue-500 text-slate-100'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Users className="h-3.5 w-3.5" />
            成员账号 ({users.length})
          </button>
        )}

        <button
          onClick={() => setTab('storage')}
          className={`inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-semibold transition ${
            tab === 'storage'
              ? 'border-blue-500 text-slate-100'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          <HardDrive className="h-3.5 w-3.5" />
          存储与数据库
          {storage && (
            <span className="rounded bg-slate-800 px-1.5 py-0.2 font-mono text-[10px] text-slate-300">
              {formatBytes(storage.totalBytes)}
            </span>
          )}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-5xl space-y-4">
          {notice && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              <span className="flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 shrink-0" />
                {notice}
              </span>
              <button onClick={() => setNotice('')}>关闭</button>
            </div>
          )}

          {error && (
            <div className="flex items-center justify-between rounded-lg border border-rose-500/35 bg-rose-500/10 px-3.5 py-2.5 text-xs text-rose-300">
              <span className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </span>
              <button onClick={() => setError('')}>关闭</button>
            </div>
          )}

          {/* Tab 1: Webhooks */}
          {tab === 'webhooks' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  支持飞书、钉钉、企业微信及自定义 JSON Webhook，测试完成后自动发送结果卡片与报告链接
                </p>
                <button
                  onClick={openCreateWebhook}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  添加通知渠道
                </button>
              </div>

              {showWhForm && (
                <form
                  onSubmit={handleSaveWebhook}
                  className="space-y-3 rounded-xl border border-blue-500/40 bg-slate-900/80 p-4 text-xs"
                >
                  <div className="font-semibold text-slate-200">
                    {editingWhId ? '编辑通知渠道' : '新增通知渠道'}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">渠道名称 *</label>
                      <input
                        required
                        value={whName}
                        onChange={(e) => setWhName(e.target.value)}
                        placeholder="如：研发测试告警群"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">平台类型</label>
                      <select
                        value={whProvider}
                        onChange={(e) => setWhProvider(e.target.value as WebhookProvider)}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="feishu">飞书机器人 (Feishu)</option>
                        <option value="dingtalk">钉钉机器人 (DingTalk)</option>
                        <option value="wecom">企业微信机器人 (WeCom)</option>
                        <option value="custom">自定义 JSON Webhook</option>
                      </select>
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">触发条件</label>
                      <select
                        value={whNotifyOn}
                        onChange={(e) => setWhNotifyOn(e.target.value as 'all' | 'failed')}
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                      >
                        <option value="failed">仅测试失败时推送</option>
                        <option value="all">每次执行结束都推送</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">Webhook URL *</label>
                      <input
                        required
                        type="url"
                        value={whUrl}
                        onChange={(e) => setWhUrl(e.target.value)}
                        placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/..."
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="mb-1 block text-[11px] text-slate-400">
                        加签密钥 Secret（选填，飞书 / 钉钉安全校验）
                      </label>
                      <input
                        value={whSecret}
                        onChange={(e) => setWhSecret(e.target.value)}
                        placeholder="若机器人未开启加签可留空"
                        className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowWhForm(false)}
                      className="rounded-lg border border-slate-700 px-3 py-1.5 text-slate-300"
                    >
                      取消
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-blue-600 px-4 py-1.5 font-semibold text-white hover:bg-blue-500"
                    >
                      保存渠道
                    </button>
                  </div>
                </form>
              )}

              {webhooks.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-14 text-center text-xs text-slate-500">
                  暂无通知渠道，添加后可在测试完成时自动推送群通知
                </div>
              ) : (
                <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/55">
                  {webhooks.map((wh) => (
                    <div
                      key={wh.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5 text-xs"
                    >
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">{wh.name}</span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] uppercase text-blue-300">
                            {wh.provider}
                          </span>
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {wh.notifyOn === 'all' ? '全部结果推送' : '仅失败推送'}
                          </span>
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] ${
                              wh.enabled
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-slate-800 text-slate-500'
                            }`}
                          >
                            {wh.enabled ? '启用中' : '已停用'}
                          </span>
                        </div>
                        <div className="truncate font-mono text-[11px] text-slate-500">
                          {wh.url}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          onClick={() => openEditWebhook(wh)}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          <Pencil className="h-3 w-3" />
                          编辑
                        </button>
                        <button
                          onClick={() => handleTestWebhook(wh)}
                          disabled={testingWhId === wh.id}
                          className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800 disabled:opacity-50"
                        >
                          <Send className="h-3 w-3 text-blue-400" />
                          {testingWhId === wh.id ? '发送中...' : '发测试消息'}
                        </button>
                        <button
                          onClick={async () => {
                            await api.updateWebhook(wh.id, { enabled: !wh.enabled });
                            await loadWebhooks();
                          }}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                        >
                          {wh.enabled ? '停用' : '启用'}
                        </button>
                        <button
                          onClick={async () => {
                            if (!window.confirm(`确认删除通知渠道「${wh.name}」？`)) return;
                            await api.deleteWebhook(wh.id);
                            await loadWebhooks();
                          }}
                          className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* Tab: CI/CD API Tokens */}
          {tab === 'tokens' && (
            <div className="space-y-4">
              <form
                onSubmit={handleCreateToken}
                className="flex flex-wrap items-center gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs"
              >
                <div className="min-w-0 flex-1">
                  <input
                    required
                    value={newTokenName}
                    onChange={(e) => setNewTokenName(e.target.value)}
                    placeholder="输入令牌用途，如：GitLab CI 发版回归 / Jenkins 每日构建"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500"
                >
                  <Plus className="h-3.5 w-3.5" />
                  生成 API 令牌
                </button>
              </form>

              {justCreatedToken && (
                <div className="space-y-2 rounded-xl border border-emerald-500/45 bg-emerald-950/25 p-4 text-xs">
                  <div className="font-semibold text-emerald-300">
                    请立即复制保存新令牌（关闭后将无法再次查看完整明文）
                  </div>
                  <div className="flex items-center gap-2">
                    <code className="flex-1 overflow-x-auto rounded-lg border border-emerald-500/30 bg-slate-950 px-3 py-2 font-mono text-emerald-200">
                      {justCreatedToken}
                    </code>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(justCreatedToken).catch(() => {});
                        setCopiedToken(true);
                        window.setTimeout(() => setCopiedToken(false), 1800);
                      }}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-emerald-600 px-3 py-2 font-semibold text-white hover:bg-emerald-500"
                    >
                      {copiedToken ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedToken ? '已复制' : '复制'}
                    </button>
                  </div>
                </div>
              )}

              {/* Existing Tokens */}
              <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/55">
                {tokens.length === 0 ? (
                  <div className="py-12 text-center text-xs text-slate-500">
                    暂无 API 令牌，创建后可在 Jenkins / GitLab CI / GitHub Actions 中通过 HTTP 一键触发回归测试
                  </div>
                ) : (
                  tokens.map((t) => (
                    <div
                      key={t.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="space-y-0.5">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-slate-100">{t.name}</span>
                          <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10.5px] text-blue-300">
                            {t.tokenPrefix}
                          </code>
                          {t.username && (
                            <span className="font-mono text-[10.5px] text-slate-500">
                              @{t.username}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[10.5px] text-slate-500">
                          创建于 {new Date(t.createdAt).toLocaleString('zh-CN', { hour12: false })}
                          {t.lastUsedAt
                            ? ` · 最近调用 ${new Date(t.lastUsedAt).toLocaleString('zh-CN', {
                                hour12: false,
                              })}`
                            : ' · 尚未使用'}
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          if (!window.confirm(`确认吊销令牌「${t.name}」？吊销后 CI 调用将立即失效。`))
                            return;
                          await api.deleteApiToken(t.id);
                          await loadTokens();
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-rose-500/35 bg-rose-500/10 px-2.5 py-1 text-[11px] text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                        吊销
                      </button>
                    </div>
                  ))
                )}
              </div>

              {/* Ready-to-use CI/CD curl example */}
              <div className="space-y-2 rounded-xl border border-slate-800 bg-slate-900/60 p-4 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-200">
                    <Terminal className="h-3.5 w-3.5 text-blue-400" />
                    CI/CD 外部触发示例（Jenkins / GitLab CI / GitHub Actions）
                  </span>
                  <button
                    onClick={() => {
                      const snippet = `curl -X POST "${window.location.origin}/api/ci/trigger" \\\n  -H "Authorization: Bearer ${justCreatedToken || 'ats_your_token'}" \\\n  -H "Content-Type: application/json" \\\n  -d '{"workspaceId":"ws-xxxx","presetId":"preset-xxxx","workers":2,"retries":1,"label":"CI 自动回归"}'`;
                      navigator.clipboard?.writeText(snippet).catch(() => {});
                      setCopiedCurl(true);
                      window.setTimeout(() => setCopiedCurl(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-950 px-2.5 py-1 text-[11px] text-slate-300 hover:text-white"
                  >
                    {copiedCurl ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                    {copiedCurl ? '已复制命令' : '复制 curl'}
                  </button>
                </div>
                <pre className="overflow-x-auto rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] leading-relaxed text-slate-300">{`curl -X POST "${window.location.origin}/api/ci/trigger" \\
  -H "Authorization: Bearer ${justCreatedToken || 'ats_your_token'}" \\
  -H "Content-Type: application/json" \\
  -d '{"workspaceId":"ws-xxxx","presetId":"preset-xxxx","workers":2,"retries":1,"label":"CI 自动回归"}'`}</pre>
              </div>
            </div>
          )}

          {/* Tab 2: Users Management */}
          {tab === 'users' && isAdmin && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-xs text-slate-400">
                  支持局域网多人协作，每个成员拥有独立账号，每次测试任务和报告均记录触发人
                </p>
                <button
                  onClick={() => setShowUserForm((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  新增成员账号
                </button>
              </div>

              {showUserForm && (
                <form
                  onSubmit={handleCreateUser}
                  className="grid gap-3 rounded-xl border border-blue-500/40 bg-slate-900/80 p-4 text-xs sm:grid-cols-5"
                >
                  <input
                    required
                    value={newUsername}
                    onChange={(e) => setNewUsername(e.target.value)}
                    placeholder="登录账号 (如 qa_zhang)"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    value={newDisplayName}
                    onChange={(e) => setNewDisplayName(e.target.value)}
                    placeholder="显示姓名 (如 张工)"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <input
                    required
                    type="password"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="初始密码 (≥6位)"
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <select
                    value={newRole}
                    onChange={(e) => setNewRole(e.target.value as 'admin' | 'member')}
                    className="rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="member">普通成员</option>
                    <option value="admin">管理员</option>
                  </select>
                  <button
                    type="submit"
                    className="rounded-lg bg-blue-600 px-3 py-2 font-semibold text-white hover:bg-blue-500"
                  >
                    创建账号
                  </button>
                </form>
              )}

              <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/55">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs"
                    >
                      <div className="flex items-center gap-3">
                        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-slate-800 font-bold text-blue-300">
                          {(u.displayName || u.username).slice(0, 1).toUpperCase()}
                        </span>
                        <div>
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-slate-100">{u.displayName}</span>
                            <span className="font-mono text-[11px] text-slate-400">
                              @{u.username}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                u.role === 'admin'
                                  ? 'bg-blue-500/20 text-blue-300'
                                  : 'bg-slate-800 text-slate-300'
                              }`}
                            >
                              {u.role === 'admin' && <Shield className="h-2.5 w-2.5" />}
                              {u.role === 'admin' ? '管理员' : '成员'}
                            </span>
                            {u.disabled && (
                              <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] text-rose-300">
                                已禁用
                              </span>
                            )}
                            {isSelf && (
                              <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                                当前登录
                              </span>
                            )}
                          </div>
                          <div className="mt-0.5 font-mono text-[10.5px] text-slate-500">
                            创建于 {new Date(u.createdAt).toLocaleString('zh-CN', { hour12: false })}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5">
                        <button
                          onClick={() => handleResetUserPassword(u)}
                          className="rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                        >
                          重置密码
                        </button>
                        {!isSelf && (
                          <>
                            <button
                              onClick={async () => {
                                await api.updateUser(u.id, { disabled: !u.disabled });
                                await loadUsers();
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] text-slate-300 hover:bg-slate-800"
                            >
                              <Power className="h-3 w-3" />
                              {u.disabled ? '启用' : '禁用'}
                            </button>
                            <button
                              onClick={async () => {
                                if (!window.confirm(`确认删除账号「${u.username}」？`)) return;
                                await api.deleteUser(u.id);
                                await loadUsers();
                              }}
                              className="rounded-md p-1 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Tab 3: Storage Governance & MySQL Info */}
          {tab === 'storage' && (
            <div className="space-y-5">
              {/* Overview Strip */}
              <div className="grid grid-cols-1 divide-y divide-slate-800 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/60 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                <div className="p-4">
                  <div className="text-[11px] text-slate-400">Trace 与截图磁盘总占用</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-slate-100">
                    {storage ? formatBytes(storage.totalBytes) : '—'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {storage ? `${storage.runCountOnDisk} 个本地任务附件目录` : ''}
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-[11px] text-slate-400">已归档释放附件的报告</div>
                  <div className="mt-1 font-mono text-2xl font-bold text-emerald-400">
                    {storage ? storage.cleanedRunsCount : 0}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">
                    {storage?.policy.lastCleanedAt
                      ? `上次清理：${new Date(storage.policy.lastCleanedAt).toLocaleString('zh-CN', {
                          hour12: false,
                        })}`
                      : '尚未执行过清理'}
                  </div>
                </div>

                <div className="p-4">
                  <div className="text-[11px] text-slate-400">MySQL 数据库连接</div>
                  <div className="mt-1 font-mono text-base font-bold text-slate-100">
                    {dbInfo ? `${dbInfo.host}:${dbInfo.port}` : '—'}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-emerald-400">
                    {dbInfo ? `库名：${dbInfo.database} · ${dbInfo.connected ? '在线' : '断开'}` : ''}
                  </div>
                </div>
              </div>

              {/* Retention Policy Form */}
              <form
                onSubmit={handleSaveRetention}
                className="space-y-4 rounded-xl border border-slate-800 bg-slate-900/60 p-5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-slate-100">附件自动清理策略</h3>
                    <p className="mt-0.5 text-[11px] text-slate-400">
                      自动删除过期任务的 Trace 压缩包和截图大文件，同时完整保留 MySQL 中的测试报告与通过率历史趋势
                    </p>
                  </div>
                  <label className="inline-flex cursor-pointer items-center gap-2 font-medium text-slate-200">
                    <input
                      type="checkbox"
                      disabled={!isAdmin}
                      checked={autoCleanEnabled}
                      onChange={(e) => setAutoCleanEnabled(e.target.checked)}
                      className="h-4 w-4 accent-blue-600"
                    />
                    开启每 6 小时自动巡检清理
                  </label>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      附件保留天数（天）
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={365}
                      disabled={!isAdmin}
                      value={retentionDays}
                      onChange={(e) => setRetentionDays(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-400">
                      每个项目至少保留最近多少次任务的完整附件
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={500}
                      disabled={!isAdmin}
                      value={keepRecentRuns}
                      onChange={(e) => setKeepRecentRuns(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                    />
                  </div>
                </div>

                {isAdmin && (
                  <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                    <button
                      type="button"
                      disabled={cleaning}
                      onClick={handleCleanNow}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3.5 py-2 font-semibold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                    >
                      {cleaning ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" />
                      )}
                      立即清理过期附件
                    </button>
                    <button
                      type="submit"
                      disabled={savingPolicy}
                      className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      {savingPolicy ? '保存中...' : '保存策略'}
                    </button>
                  </div>
                )}
              </form>

              {/* Top Largest Runs on Disk */}
              {storage && storage.topRuns.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-slate-800 bg-slate-900/55">
                  <div className="border-b border-slate-800 px-4 py-2.5 text-xs font-semibold text-slate-200">
                    磁盘占用 Top {storage.topRuns.length} 任务附件
                  </div>
                  <div className="divide-y divide-slate-800/70 text-xs">
                    {storage.topRuns.map((item) => (
                      <div
                        key={item.runId}
                        className="flex items-center justify-between gap-3 px-4 py-2.5"
                      >
                        <div className="min-w-0">
                          <div className="truncate font-medium text-slate-200">
                            {item.workspaceName}
                            {item.label ? ` · ${item.label}` : ''}
                          </div>
                          <div className="font-mono text-[10.5px] text-slate-500">
                            {item.runId}
                            {item.startedAt
                              ? ` · ${new Date(item.startedAt).toLocaleString('zh-CN', {
                                  hour12: false,
                                })}`
                              : ''}
                          </div>
                        </div>
                        <span className="shrink-0 font-mono font-semibold text-amber-300">
                          {formatBytes(item.bytes)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
