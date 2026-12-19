import type {
  ApiTokenItem,
  AuthStatusResponse,
  AuthUser,
  DiskUsageSummary,
  EnvFileContentResponse,
  FlakyAnalyticsResponse,
  FsEntry,
  NotificationWebhook,
  RetentionPolicy,
  RunApiCallsResponse,
  RunDiffResponse,
  RunListItem,
  RunOptions,
  ScheduledJob,
  SystemDbInfo,
  TaskQueueItem,
  TestPreset,
  TestRunRecord,
  TraceFramesResponse,
  Workspace,
  WorkspaceEnvProfile,
  WorkspaceEnvVar,
  WorkspaceOverview,
  WorkspaceScanResult,
  WsServerMessage,
} from '@shared/types';

let unauthorizedHandler: (() => void) | null = null;

export function setUnauthorizedHandler(handler: (() => void) | null): void {
  unauthorizedHandler = handler;
}

async function request<T>(url: string, init?: RequestInit, suppressAuthRedirect = false): Promise<T> {
  const res = await fetch(url, {
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && !suppressAuthRedirect) {
    unauthorizedHandler?.();
  }
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败 (${res.status})`);
  }
  return data as T;
}

export const api = {
  // Authentication
  getAuthStatus: () => request<AuthStatusResponse>('/api/auth/status', undefined, true),
  login: (body: { username: string; password: string; remember?: boolean }) =>
    request<{ user: AuthUser; token: string; expiresAt: string }>(
      '/api/auth/login',
      {
        method: 'POST',
        body: JSON.stringify(body),
      },
      true
    ),
  logout: () =>
    request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }, true),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    request<{ ok: boolean }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  listWorkspaces: () => request<{ workspaces: WorkspaceOverview[] }>('/api/workspaces'),
  createWorkspace: (body: {
    name: string;
    rootPath: string;
    configFile: string;
    envFile?: string;
    envVars?: WorkspaceEnvVar[];
  }) =>
    request<{ workspace: Workspace }>('/api/workspaces', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateWorkspace: (
    id: string,
    body: { name?: string; configFile?: string; envFile?: string; envVars?: WorkspaceEnvVar[] }
  ) =>
    request<{ workspace: Workspace }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  getWorkspaceEnv: (id: string) =>
    request<{
      envFile: string;
      envVars: WorkspaceEnvVar[];
      envFiles: string[];
      envProfiles: WorkspaceEnvProfile[];
    }>(`/api/workspaces/${encodeURIComponent(id)}/env`),
  saveWorkspaceEnv: (id: string, body: { envFile: string; envVars: WorkspaceEnvVar[] }) =>
    request<{ workspace: Workspace; envFiles: string[] }>(
      `/api/workspaces/${encodeURIComponent(id)}/env`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
  listEnvProfiles: (workspaceId: string) =>
    request<{ profiles: WorkspaceEnvProfile[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/env-profiles`
    ),
  createEnvProfile: (
    workspaceId: string,
    body: {
      name: string;
      description?: string;
      envFile?: string;
      envVars?: WorkspaceEnvVar[];
      isDefault?: boolean;
    }
  ) =>
    request<{ profile: WorkspaceEnvProfile }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/env-profiles`,
      { method: 'POST', body: JSON.stringify(body) }
    ),
  updateEnvProfile: (
    workspaceId: string,
    profileId: string,
    body: {
      name?: string;
      description?: string;
      envFile?: string;
      envVars?: WorkspaceEnvVar[];
      isDefault?: boolean;
    }
  ) =>
    request<{ profile: WorkspaceEnvProfile }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/env-profiles/${encodeURIComponent(
        profileId
      )}`,
      { method: 'PUT', body: JSON.stringify(body) }
    ),
  deleteEnvProfile: (workspaceId: string, profileId: string) =>
    request<{ ok: boolean }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/env-profiles/${encodeURIComponent(
        profileId
      )}`,
      { method: 'DELETE' }
    ),
  readWorkspaceEnvFile: (id: string, fileName: string) =>
    request<{ fileName: string; vars: WorkspaceEnvVar[] }>(
      `/api/workspaces/${encodeURIComponent(id)}/env-files/read`,
      {
        method: 'POST',
        body: JSON.stringify({ fileName }),
      }
    ),
  getWorkspaceEnvFileContent: (id: string, fileName: string) =>
    request<EnvFileContentResponse>(
      `/api/workspaces/${encodeURIComponent(id)}/env-files/content?fileName=${encodeURIComponent(
        fileName
      )}`
    ),
  saveWorkspaceEnvFileContent: (id: string, body: { fileName: string; rawContent: string }) =>
    request<{ fileName: string; rawContent: string; vars: WorkspaceEnvVar[]; envFiles: string[] }>(
      `/api/workspaces/${encodeURIComponent(id)}/env-files/content`,
      {
        method: 'PUT',
        body: JSON.stringify(body),
      }
    ),
  deleteWorkspace: (id: string) =>
    request<{ ok: boolean }>(`/api/workspaces/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  listPresets: (workspaceId: string) =>
    request<{ presets: TestPreset[] }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/presets`),
  createPreset: (
    workspaceId: string,
    body: { name: string; description?: string; caseKeys: string[] }
  ) =>
    request<{ preset: TestPreset }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/presets`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  deletePreset: (presetId: string) =>
    request<{ ok: boolean }>(`/api/presets/${encodeURIComponent(presetId)}`, {
      method: 'DELETE',
    }),
  getCachedScan: (id: string) =>
    request<{ scan: WorkspaceScanResult | null; configFiles: string[] }>(
      `/api/workspaces/${encodeURIComponent(id)}/scan`
    ),
  scanWorkspace: (id: string) =>
    request<{ scan: WorkspaceScanResult }>(`/api/workspaces/${encodeURIComponent(id)}/scan`, {
      method: 'POST',
    }),
  browseFs: (dirPath?: string) =>
    request<{ currentPath: string; parentPath: string | null; entries: FsEntry[] }>(
      `/api/fs/browse${dirPath ? `?path=${encodeURIComponent(dirPath)}` : ''}`
    ),
  inspectFolder: (dirPath: string) =>
    request<{
      path: string;
      folderName: string;
      configs: string[];
      hasPlaywrightPkg: boolean;
      playwrightResolvedFrom: string | null;
      isMonorepoHoisted: boolean;
      envFiles: string[];
    }>(`/api/fs/inspect?path=${encodeURIComponent(dirPath)}`),
  pickFolderNative: () =>
    request<{ cancelled: boolean; path: string | null; configs: string[] }>('/api/fs/pick-folder', {
      method: 'POST',
    }),
  listTasks: (limit = 30) =>
    request<{ tasks: TaskQueueItem[] }>(`/api/tasks?limit=${limit}`),
  listRuns: (workspaceId?: string, limit = 100) => {
    const qs = new URLSearchParams();
    if (workspaceId) qs.set('workspaceId', workspaceId);
    qs.set('limit', String(limit));
    return request<{ runs: RunListItem[] }>(`/api/runs?${qs.toString()}`);
  },
  getRun: (runId: string) =>
    request<{ run: TestRunRecord }>(`/api/runs/${encodeURIComponent(runId)}`),
  updateRunLabel: (runId: string, label: string) =>
    request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ label }),
    }),
  deleteRun: (runId: string) =>
    request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}`, {
      method: 'DELETE',
    }),
  startRun: (workspaceId: string, options: RunOptions) =>
    request<{ run: TestRunRecord; queuePosition?: number | null }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/runs`,
      {
        method: 'POST',
        body: JSON.stringify(options),
      }
    ),
  stopRun: (runId: string) =>
    request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/stop`, {
      method: 'POST',
    }),
  rerunFailed: (runId: string, inPlace = true) =>
    request<{ run: TestRunRecord; queuePosition?: number | null; inPlace?: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/rerun-failed`,
      {
        method: 'POST',
        body: JSON.stringify({ inPlace }),
      }
    ),
  retestCaseInPlace: (runId: string, caseKey: string) =>
    request<{ run: TestRunRecord; queuePosition?: number | null; inPlace?: boolean }>(
      `/api/runs/${encodeURIComponent(runId)}/retest-case`,
      {
        method: 'POST',
        body: JSON.stringify({ caseKey }),
      }
    ),
  resumeRun: (runId: string, includeFailed = false) =>
    request<{ run: TestRunRecord; queuePosition?: number | null; resumedCount: number }>(
      `/api/runs/${encodeURIComponent(runId)}/resume`,
      {
        method: 'POST',
        body: JSON.stringify({ includeFailed }),
      }
    ),
  compareRuns: (baseId: string, compareId: string) =>
    request<RunDiffResponse>(
      `/api/runs/compare?base=${encodeURIComponent(baseId)}&compare=${encodeURIComponent(compareId)}`
    ),
  // Users management
  listUsers: () => request<{ users: AuthUser[] }>('/api/users'),
  createUser: (body: {
    username: string;
    displayName: string;
    password: string;
    role: 'admin' | 'member';
  }) =>
    request<{ user: AuthUser }>('/api/users', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateUser: (
    userId: string,
    body: {
      displayName?: string;
      role?: 'admin' | 'member';
      disabled?: boolean;
      resetPassword?: string;
    }
  ) =>
    request<{ user: AuthUser }>(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'PATCH',
      body: JSON.stringify(body),
    }),
  deleteUser: (userId: string) =>
    request<{ ok: boolean }>(`/api/users/${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    }),
  // Webhooks
  listWebhooks: () => request<{ webhooks: NotificationWebhook[] }>('/api/webhooks'),
  createWebhook: (body: {
    name: string;
    provider: NotificationWebhook['provider'];
    url: string;
    secret?: string;
    notifyOn: 'all' | 'failed';
    enabled?: boolean;
  }) =>
    request<{ webhook: NotificationWebhook }>('/api/webhooks', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateWebhook: (id: string, body: Partial<NotificationWebhook>) =>
    request<{ webhook: NotificationWebhook }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteWebhook: (id: string) =>
    request<{ ok: boolean }>(`/api/webhooks/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  testWebhook: (id: string) =>
    request<{ ok: boolean; status?: number }>(`/api/webhooks/${encodeURIComponent(id)}/test`, {
      method: 'POST',
    }),
  // Scheduled Jobs
  listSchedules: () => request<{ jobs: ScheduledJob[] }>('/api/schedules'),
  createSchedule: (body: Partial<ScheduledJob>) =>
    request<{ job: ScheduledJob }>('/api/schedules', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  updateSchedule: (id: string, body: Partial<ScheduledJob>) =>
    request<{ job: ScheduledJob }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  deleteSchedule: (id: string) =>
    request<{ ok: boolean }>(`/api/schedules/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  triggerSchedule: (id: string) =>
    request<{ runId: string }>(`/api/schedules/${encodeURIComponent(id)}/trigger`, {
      method: 'POST',
    }),
  // System Storage & DB Info
  getSystemDb: () => request<{ db: SystemDbInfo }>('/api/system/db'),
  getStorageSummary: () => request<DiskUsageSummary>('/api/system/storage'),
  saveRetentionPolicy: (body: {
    autoCleanEnabled: boolean;
    retentionDays: number;
    keepRecentRuns: number;
  }) =>
    request<{ policy: RetentionPolicy }>('/api/system/retention', {
      method: 'PUT',
      body: JSON.stringify(body),
    }),
  runRetentionCleanup: () =>
    request<{ cleanedRuns: number; freedBytes: number; policy: RetentionPolicy }>(
      '/api/system/retention/clean',
      { method: 'POST' }
    ),
  // Flaky & Failure Analytics
  getFlakyAnalytics: (workspaceId?: string, limit = 40) => {
    const qs = new URLSearchParams();
    if (workspaceId) qs.set('workspaceId', workspaceId);
    qs.set('limit', String(limit));
    return request<FlakyAnalyticsResponse>(`/api/analytics/flaky?${qs.toString()}`);
  },
  // CI/CD API Tokens
  listApiTokens: () => request<{ tokens: ApiTokenItem[] }>('/api/tokens'),
  createApiToken: (name: string) =>
    request<{ item: ApiTokenItem; plainToken: string }>('/api/tokens', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteApiToken: (tokenId: string) =>
    request<{ ok: boolean }>(`/api/tokens/${encodeURIComponent(tokenId)}`, {
      method: 'DELETE',
    }),
  openTrace: (runId: string, tracePath: string) =>
    request<{ ok: boolean }>(`/api/runs/${encodeURIComponent(runId)}/open-trace`, {
      method: 'POST',
      body: JSON.stringify({ tracePath }),
    }),
  getTraceFrames: (runId: string, caseId: string) =>
    request<TraceFramesResponse>(
      `/api/runs/${encodeURIComponent(runId)}/trace-frames/${encodeURIComponent(caseId)}`
    ),
  getRunApiCalls: (runId: string, opts?: { caseId?: string; includeSetup?: boolean }) => {
    const qs = new URLSearchParams();
    if (opts?.caseId) qs.set('caseId', opts.caseId);
    if (opts?.includeSetup) qs.set('includeSetup', '1');
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    return request<RunApiCallsResponse>(
      `/api/runs/${encodeURIComponent(runId)}/api-calls${suffix}`
    );
  },
};

export function connectStudioWs(onMessage: (msg: WsServerMessage) => void): () => void {
  let closed = false;
  let ws: WebSocket | null = null;
  let retryTimer: number | null = null;

  const connect = () => {
    if (closed) return;
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    ws = new WebSocket(url);
    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data) as WsServerMessage;
        onMessage(msg);
      } catch {
        // ignore malformed packets
      }
    };
    ws.onclose = () => {
      if (!closed) {
        retryTimer = window.setTimeout(connect, 1800);
      }
    };
  };

  connect();

  return () => {
    closed = true;
    if (retryTimer) window.clearTimeout(retryTimer);
    ws?.close();
  };
}

export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0.0s';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  const sec = ms / 1000;
  if (sec < 60) return `${sec.toFixed(1)}s`;
  const min = Math.floor(sec / 60);
  const rem = Math.round(sec % 60)
    .toString()
    .padStart(2, '0');
  return `${min}m${rem}s`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let idx = 0;
  let v = bytes;
  while (v >= 1024 && idx < units.length - 1) {
    v /= 1024;
    idx += 1;
  }
  return `${v >= 100 || idx === 0 ? Math.round(v) : v.toFixed(1)} ${units[idx]}`;
}
