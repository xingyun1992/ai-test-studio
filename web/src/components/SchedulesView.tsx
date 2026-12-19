import React, { useCallback, useEffect, useState } from 'react';
import {
  CalendarClock,
  Plus,
  Play,
  Trash2,
  Power,
  CheckCircle2,
  XCircle,
  Clock,
  AlertCircle,
  Loader2,
  Bell,
  FolderOpen,
  Pencil,
} from 'lucide-react';
import type {
  NotificationWebhook,
  ScheduledJob,
  TestPreset,
  WorkspaceOverview,
} from '@shared/types';
import { api } from '../api';

interface Props {
  workspaces: WorkspaceOverview[];
  onOpenRun: (runId: string) => void;
  onGoProjectCases: (wsId: string) => void;
}

const CRON_PRESETS = [
  { label: '工作日 08:30', expr: '30 8 * * 1-5' },
  { label: '每天 02:00', expr: '0 2 * * *' },
  { label: '每 2 小时', expr: '0 */2 * * *' },
  { label: '每 30 分钟', expr: '*/30 * * * *' },
];

export const SchedulesView: React.FC<Props> = ({
  workspaces,
  onOpenRun,
  onGoProjectCases,
}) => {
  const [jobs, setJobs] = useState<ScheduledJob[]>([]);
  const [webhooks, setWebhooks] = useState<NotificationWebhook[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Create / Edit form state
  const [showForm, setShowForm] = useState(false);
  const [editingJobId, setEditingJobId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [workspaceId, setWorkspaceId] = useState('');
  const [presets, setPresets] = useState<TestPreset[]>([]);
  const [presetId, setPresetId] = useState('');
  const [envProfileId, setEnvProfileId] = useState('');
  const [cronExpr, setCronExpr] = useState('30 8 * * 1-5');
  const [workers, setWorkers] = useState<string>('');
  const [retries, setRetries] = useState<string>('1');
  const [traceMode, setTraceMode] = useState<'on' | 'retain-on-failure'>('retain-on-failure');
  const [webhookId, setWebhookId] = useState('');
  const [saving, setSaving] = useState(false);
  const [triggeringId, setTriggeringId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [jRes, wRes] = await Promise.all([api.listSchedules(), api.listWebhooks()]);
      setJobs(jRes.jobs);
      setWebhooks(wRes.webhooks);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!workspaceId) {
      setPresets([]);
      setPresetId('');
      setEnvProfileId('');
      return;
    }
    api
      .listPresets(workspaceId)
      .then((res) => {
        setPresets(res.presets);
        setPresetId((prev) =>
          prev && res.presets.some((p) => p.id === prev) ? prev : res.presets[0]?.id || ''
        );
      })
      .catch(() => {
        setPresets([]);
        setPresetId('');
      });
    if (!editingJobId) {
      const ws = workspaces.find((w) => w.id === workspaceId);
      const def = (ws?.envProfiles || []).find((p) => p.isDefault);
      setEnvProfileId(def?.id || '');
    }
  }, [workspaceId, workspaces, editingJobId]);

  const selectedWs = workspaces.find((w) => w.id === workspaceId) || null;

  const openCreateForm = () => {
    setError('');
    setNotice('');
    setEditingJobId(null);
    const firstWs = workspaces[0]?.id || '';
    setWorkspaceId(firstWs);
    setName('');
    setCronExpr('30 8 * * 1-5');
    setWorkers('');
    setRetries('1');
    setTraceMode('retain-on-failure');
    setWebhookId(webhooks.find((w) => w.enabled)?.id || '');
    setShowForm(true);
  };

  const openEditForm = (job: ScheduledJob) => {
    setError('');
    setNotice('');
    setEditingJobId(job.id);
    setWorkspaceId(job.workspaceId);
    setName(job.name);
    setPresetId(job.presetId);
    setEnvProfileId(job.envProfileId || '');
    setCronExpr(job.cronExpr);
    setWorkers(job.workers ? String(job.workers) : '');
    setRetries(job.retries !== undefined ? String(job.retries) : '');
    setTraceMode(job.traceMode === 'on' ? 'on' : 'retain-on-failure');
    setWebhookId(job.webhookId || '');
    setShowForm(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workspaceId || !presetId || !name.trim() || !cronExpr.trim()) {
      setError('请完整填写任务名称、所属项目、测试套餐与 Cron 表达式');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: name.trim(),
        workspaceId,
        presetId,
        envProfileId: envProfileId || undefined,
        cronExpr: cronExpr.trim(),
        workers: workers ? Number(workers) : undefined,
        retries: retries !== '' ? Number(retries) : undefined,
        traceMode,
        webhookId: webhookId || undefined,
      };
      if (editingJobId) {
        await api.updateSchedule(editingJobId, payload);
        setNotice(`定时任务「${name.trim()}」已更新`);
      } else {
        await api.createSchedule({ ...payload, enabled: true });
        setNotice(`定时任务「${name.trim()}」已创建并启用`);
      }
      setShowForm(false);
      setEditingJobId(null);
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleEnabled = async (job: ScheduledJob) => {
    try {
      await api.updateSchedule(job.id, { enabled: !job.enabled });
      await loadAll();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleTriggerNow = async (job: ScheduledJob) => {
    setTriggeringId(job.id);
    setError('');
    try {
      const { runId } = await api.triggerSchedule(job.id);
      setNotice(`已立即触发定时任务「${job.name}」`);
      await loadAll();
      onOpenRun(runId);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setTriggeringId(null);
    }
  };

  const handleDelete = async (job: ScheduledJob) => {
    if (!window.confirm(`确认删除定时任务「${job.name}」？`)) return;
    try {
      await api.deleteSchedule(job.id);
      setJobs((prev) => prev.filter((j) => j.id !== job.id));
    } catch (err) {
      setError((err as Error).message);
    }
  };

  return (
    <div className="flex h-full flex-col overflow-hidden bg-slate-950">
      <header className="flex h-14 shrink-0 items-center justify-between border-b border-slate-800/80 bg-slate-900/50 px-6">
        <div>
          <h1 className="text-sm font-bold text-slate-100">定时巡检</h1>
          <p className="text-[11px] text-slate-400">
            基于测试套餐配置 Cron 自动定时回归，配合 Webhook 自动推送飞书 / 钉钉 / 企业微信告警
          </p>
        </div>

        <button
          onClick={openCreateForm}
          disabled={workspaces.length === 0}
          className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-blue-500 disabled:opacity-40"
        >
          <Plus className="h-3.5 w-3.5" />
          新建定时任务
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-6 py-5">
        <div className="mx-auto max-w-6xl space-y-4">
          {notice && (
            <div className="flex items-center justify-between rounded-lg border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              <span>{notice}</span>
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

          {/* Create / Edit Schedule Form */}
          {showForm && (
            <form
              onSubmit={handleSave}
              className="space-y-4 rounded-xl border border-blue-500/40 bg-slate-900/80 p-5 text-xs"
            >
              <div className="text-sm font-bold text-slate-100">
                {editingJobId ? '编辑定时巡检任务' : '新建定时巡检任务'}
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">任务名称 *</label>
                  <input
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="如：每日早间核心冒烟"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">所属项目 *</label>
                  <select
                    required
                    disabled={Boolean(editingJobId)}
                    value={workspaceId}
                    onChange={(e) => setWorkspaceId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none disabled:opacity-60"
                  >
                    {workspaces.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    执行测试套餐 *
                    {workspaceId && presets.length === 0 && (
                      <button
                        type="button"
                        onClick={() => onGoProjectCases(workspaceId)}
                        className="ml-2 text-blue-400 hover:underline"
                      >
                        去项目保存套餐 →
                      </button>
                    )}
                  </label>
                  <select
                    required
                    value={presetId}
                    onChange={(e) => setPresetId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    {presets.length === 0 ? (
                      <option value="">该项目暂无测试套餐（请先在项目页存套餐）</option>
                    ) : (
                      presets.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.caseKeys.length} 条用例)
                        </option>
                      ))
                    )}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    Cron 表达式（分 时 日 月 周）*
                  </label>
                  <input
                    required
                    value={cronExpr}
                    onChange={(e) => setCronExpr(e.target.value)}
                    placeholder="30 8 * * 1-5"
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-slate-100 focus:border-blue-500 focus:outline-none"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {CRON_PRESETS.map((cp) => (
                      <button
                        key={cp.expr}
                        type="button"
                        onClick={() => setCronExpr(cp.expr)}
                        className="rounded border border-slate-700 bg-slate-950 px-1.5 py-0.5 text-[10px] text-slate-400 hover:border-blue-500/50 hover:text-blue-300"
                      >
                        {cp.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">运行环境方案</label>
                  <select
                    value={envProfileId}
                    onChange={(e) => setEnvProfileId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">项目默认环境</option>
                    {(selectedWs?.envProfiles || []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">
                    绑定通知渠道（选填）
                  </label>
                  <select
                    value={webhookId}
                    onChange={(e) => setWebhookId(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">跟随系统全局通知策略</option>
                    {webhooks.map((wh) => (
                      <option key={wh.id} value={wh.id}>
                        {wh.name} ({wh.provider})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">并发数 (Workers)</label>
                  <select
                    value={workers}
                    onChange={(e) => setWorkers(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="">默认</option>
                    <option value="1">1 并发</option>
                    <option value="2">2 并发</option>
                    <option value="4">4 并发</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">失败重试</label>
                  <select
                    value={retries}
                    onChange={(e) => setRetries(e.target.value)}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="0">不重试</option>
                    <option value="1">重试 1 次</option>
                    <option value="2">重试 2 次</option>
                  </select>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Trace 录制</label>
                  <select
                    value={traceMode}
                    onChange={(e) => setTraceMode(e.target.value as 'on' | 'retain-on-failure')}
                    className="w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-slate-100 focus:border-blue-500 focus:outline-none"
                  >
                    <option value="retain-on-failure">仅失败保留 Trace（省空间）</option>
                    <option value="on">全程录制 Trace</option>
                  </select>
                </div>
              </div>

              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowForm(false)}
                  className="rounded-lg border border-slate-700 px-3.5 py-2 text-slate-300 hover:bg-slate-800"
                >
                  取消
                </button>
                <button
                  type="submit"
                  disabled={saving || !presetId}
                  className="rounded-lg bg-blue-600 px-4 py-2 font-semibold text-white hover:bg-blue-500 disabled:opacity-40"
                >
                  {saving ? '保存中...' : editingJobId ? '保存修改' : '创建并启用'}
                </button>
              </div>
            </form>
          )}

          {/* Jobs List */}
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-16 text-xs text-slate-400">
              <Loader2 className="h-4 w-4 animate-spin text-blue-400" />
              正在加载定时任务...
            </div>
          ) : jobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2.5 rounded-xl border border-dashed border-slate-800 bg-slate-900/40 py-20 text-center text-xs text-slate-500">
              <CalendarClock className="h-9 w-9 text-slate-700" />
              <div className="text-sm font-medium text-slate-300">尚未配置定时巡检任务</div>
              <p>先在项目页将核心回归用例「存为测试套餐」，即可在此配置定时自动巡检</p>
            </div>
          ) : (
            <div className="divide-y divide-slate-800/80 overflow-hidden rounded-xl border border-slate-800 bg-slate-900/55">
              {jobs.map((job) => (
                <div
                  key={job.id}
                  className="flex flex-wrap items-center justify-between gap-4 px-5 py-4 transition hover:bg-slate-800/30"
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-semibold ${
                          job.enabled
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${
                            job.enabled ? 'bg-emerald-400' : 'bg-slate-500'
                          }`}
                        />
                        {job.enabled ? '已启用' : '已暂停'}
                      </span>

                      <span className="text-sm font-bold text-slate-100">{job.name}</span>

                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-[11px] text-blue-300">
                        {job.cronExpr}
                      </span>

                      <span className="inline-flex items-center gap-1 rounded bg-slate-800/80 px-2 py-0.5 text-[11px] text-slate-300">
                        <FolderOpen className="h-3 w-3 text-blue-400" />
                        {job.workspaceName || job.workspaceId}
                      </span>

                      {job.envProfileName && (
                        <span className="rounded bg-violet-500/15 px-2 py-0.5 text-[10.5px] text-violet-300">
                          {job.envProfileName}
                        </span>
                      )}

                      {job.webhookId && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] text-amber-300">
                          <Bell className="h-3 w-3" /> 已绑通知
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                      <span>套餐：{job.presetName || job.presetId}</span>
                      {job.nextRunAt && job.enabled && (
                        <span className="inline-flex items-center gap-1 font-mono text-slate-300">
                          <Clock className="h-3 w-3 text-slate-500" />
                          下次执行：
                          {new Date(job.nextRunAt).toLocaleString('zh-CN', { hour12: false })}
                        </span>
                      )}
                      {job.lastRunAt && (
                        <span className="inline-flex items-center gap-1 font-mono">
                          上次：
                          {new Date(job.lastRunAt).toLocaleString('zh-CN', { hour12: false })}
                          {job.lastStatus === 'passed' ? (
                            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                          ) : job.lastStatus === 'failed' || job.lastStatus === 'error' ? (
                            <XCircle className="h-3.5 w-3.5 text-rose-400" />
                          ) : null}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    {job.lastRunId && (
                      <button
                        onClick={() => onOpenRun(job.lastRunId!)}
                        className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                      >
                        上次结果
                      </button>
                    )}

                    <button
                      onClick={() => handleTriggerNow(job)}
                      disabled={triggeringId === job.id}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                    >
                      <Play className="h-3 w-3 fill-current" />
                      {triggeringId === job.id ? '触发中...' : '立即执行'}
                    </button>

                    <button
                      onClick={() => openEditForm(job)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-200 hover:bg-slate-800"
                    >
                      <Pencil className="h-3 w-3" />
                      编辑
                    </button>

                    <button
                      onClick={() => handleToggleEnabled(job)}
                      className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs transition ${
                        job.enabled
                          ? 'border-amber-500/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20'
                          : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-200 hover:bg-emerald-500/20'
                      }`}
                    >
                      <Power className="h-3.5 w-3.5" />
                      {job.enabled ? '暂停' : '启用'}
                    </button>

                    <button
                      onClick={() => handleDelete(job)}
                      className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-800 hover:text-rose-400"
                      title="删除定时任务"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
