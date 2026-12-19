import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import type {
  AuthUser,
  NotificationWebhook,
  RunCaseTarget,
  RunOptions,
  ScheduledJob,
  WorkspaceOverview,
  WsServerMessage,
} from '../shared/types.js';
import {
  authenticateApiToken,
  authenticateUser,
  closeDatabase,
  createApiToken,
  createEnvProfile,
  createPreset,
  createScheduledJob,
  createSession,
  createUser,
  createWebhook,
  createWorkspace,
  deleteApiToken,
  deleteEnvProfile,
  deletePreset,
  deleteRunRecord,
  deleteScheduledJob,
  deleteSession,
  deleteUser,
  deleteWebhook,
  deleteWorkspace,
  getDbInfo,
  getEnvProfile,
  getPreset,
  getRunRecord,
  getScheduledJob,
  getSessionUser,
  getWebhook,
  getWorkspace,
  getWorkspaceScan,
  initDatabase,
  isUsingDefaultAdminAccount,
  listApiTokens,
  listEnvProfiles,
  listPresets,
  listRecentCompletedRunRecords,
  listRuns,
  listScheduledJobs,
  listUsers,
  listWebhooks,
  listWorkspaces,
  RUNS_DIR,
  saveRetentionPolicy,
  saveWorkspaceScan,
  STUDIO_ROOT,
  updateEnvProfile,
  updateRunLabel,
  updateScheduledJob,
  updateUser,
  updateUserPassword,
  updateWebhook,
  updateWorkspace,
} from './db.js';
import { PlaywrightRunnerService } from './services/playwright-runner.js';
import {
  browseDirectory,
  CURRENT_SCAN_VERSION,
  enrichScannedCases,
  findPlaywrightCli,
  findPlaywrightConfigs,
  findPlaywrightTraceViewerInHierarchy,
  pickFolderNativeWindows,
  scanWorkspace,
} from './services/playwright-scanner.js';
import {
  findWorkspaceEnvFiles,
  readWorkspaceEnvFile,
  readWorkspaceEnvFileDetailed,
  sanitizeEnvVars,
  writeWorkspaceEnvFile,
} from './services/env-loader.js';
import { exportRunAsHtml, exportRunAsMarkdown } from './services/report-exporter.js';
import { getTraceFrameBuffer, getTraceFrames } from './services/trace-frames.js';
import { extractRunApiCalls } from './services/trace-audit.js';
import { enrichRunWithBusinessDocs } from './services/case-doc-extractor.js';
import { computeRunDiff } from './services/run-diff.js';
import { sendTestWebhookPing } from './services/notifier.js';
import {
  computeNextRunAt,
  CronSchedulerService,
  validateCronExpr,
} from './services/scheduler.js';
import {
  getDiskUsageSummary,
  runRetentionCleanup,
  startAutoRetentionScheduler,
} from './services/retention.js';
import { computeFlakyAnalytics } from './services/analytics.js';

const PORT = Number(process.env.STUDIO_PORT || 9527);
const HOST = process.env.STUDIO_HOST || '127.0.0.1';

type AuthedRequest = express.Request & { authUser?: AuthUser };

const app = express();
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '5mb' }));

const SESSION_COOKIE_NAME = 'studio_session';

function extractSessionTokenFromHeaders(headers: http.IncomingHttpHeaders): string | null {
  const authHeader = typeof headers.authorization === 'string' ? headers.authorization : '';
  if (authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }
  const cookieHeader = typeof headers.cookie === 'string' ? headers.cookie : '';
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    if (k === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

function setSessionCookie(res: express.Response, token: string, ttlDays: number): void {
  const maxAge = Math.max(1, ttlDays) * 24 * 60 * 60;
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}`
  );
}

function clearSessionCookie(res: express.Response): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}

function getRequestBaseUrl(req: express.Request): string {
  const host = req.get('host');
  if (host) {
    const proto = req.protocol || 'http';
    return `${proto}://${host}`;
  }
  return `http://127.0.0.1:${PORT}`;
}

function paramStr(v: string | string[] | undefined): string {
  return Array.isArray(v) ? String(v[0] || '') : String(v || '');
}

function requireAdmin(req: AuthedRequest, res: express.Response): AuthUser | null {
  const user = req.authUser;
  if (!user) {
    res.status(401).json({ error: '未登录' });
    return null;
  }
  if (user.role !== 'admin') {
    res.status(403).json({ error: '需要管理员权限才能执行此操作' });
    return null;
  }
  return user;
}

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const wsClients = new Set<WebSocket>();

function broadcast(msg: WsServerMessage): void {
  const data = JSON.stringify(msg);
  for (const client of wsClients) {
    if (client.readyState === 1) {
      client.send(data);
    }
  }
}

const runner = new PlaywrightRunnerService(broadcast);
const scheduler = new CronSchedulerService(runner);

wss.on('connection', async (socket, req) => {
  try {
    const token = extractSessionTokenFromHeaders(req.headers);
    const user = await getSessionUser(token);
    if (!user) {
      socket.close(4401, 'Unauthorized');
      return;
    }
    wsClients.add(socket);
    socket.on('close', () => wsClients.delete(socket));
    const tasks = await runner.listTasks();
    const initMsg: WsServerMessage = {
      type: 'tasks:update',
      runId: '',
      workspaceId: '',
      payload: { tasks },
    };
    if (socket.readyState === 1) {
      socket.send(JSON.stringify(initMsg));
    }
  } catch {
    try {
      socket.close(1011, 'Internal error');
    } catch {
      // ignore
    }
  }
});

// ============================================================
// Public Health & Authentication Endpoints
// ============================================================

app.get('/api/health', async (_req, res) => {
  const dbInfo = await getDbInfo();
  res.json({ ok: true, host: HOST, port: PORT, studioRoot: STUDIO_ROOT, db: dbInfo });
});

app.get('/api/auth/status', async (req, res) => {
  try {
    const token = extractSessionTokenFromHeaders(req.headers);
    const [user, defaults] = await Promise.all([
      getSessionUser(token),
      isUsingDefaultAdminAccount(),
    ]);
    res.json({
      authenticated: Boolean(user),
      user,
      usingDefaultAdmin: defaults.usingDefaultAdmin,
      defaultUsername: defaults.defaultUsername,
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/auth/me', async (req, res) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  const user = await getSessionUser(token);
  if (!user) {
    res.status(401).json({ error: '登录已失效，请重新登录' });
    return;
  }
  res.json({ user });
});

// Sliding-window login rate limiter (10 failed attempts per 5 minutes per IP + username)
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_MAX_FAILS = 10;
const loginFailures = new Map<string, number[]>();

function isLoginRateLimited(key: string): boolean {
  const now = Date.now();
  const list = (loginFailures.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  if (list.length === 0) loginFailures.delete(key);
  else loginFailures.set(key, list);
  return list.length >= LOGIN_MAX_FAILS;
}

function recordLoginFailure(key: string): void {
  const now = Date.now();
  const list = (loginFailures.get(key) || []).filter((ts) => now - ts < LOGIN_WINDOW_MS);
  list.push(now);
  loginFailures.set(key, list);
}

app.post('/api/auth/login', async (req, res) => {
  try {
    const { username, password, remember } = req.body as {
      username?: string;
      password?: string;
      remember?: boolean;
    };
    if (!username?.trim() || !password) {
      res.status(400).json({ error: '请输入账号和密码' });
      return;
    }
    const rateKey = `${req.ip || 'local'}::${username.trim().toLowerCase()}`;
    if (isLoginRateLimited(rateKey)) {
      res.status(429).json({ error: '密码错误次数过多，请 5 分钟后再试' });
      return;
    }
    const user = await authenticateUser(username, password);
    if (!user) {
      recordLoginFailure(rateKey);
      res.status(401).json({ error: '账号或密码错误，或账号已被禁用' });
      return;
    }
    loginFailures.delete(rateKey);
    const ttlDays = remember === false ? 1 : 14;
    const session = await createSession(user.id, ttlDays);
    setSessionCookie(res, session.token, ttlDays);
    res.json({ user, token: session.token, expiresAt: session.expiresAt });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/auth/logout', async (req, res) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  await deleteSession(token).catch(() => {});
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Protect all other /api/* routes with session cookie OR CI/CD Bearer API token (`ats_...`)
app.use('/api', async (req: AuthedRequest, res, next) => {
  try {
    const token = extractSessionTokenFromHeaders(req.headers);
    const user =
      token && token.startsWith('ats_')
        ? await authenticateApiToken(token)
        : await getSessionUser(token);
    if (!user) {
      res.status(401).json({ error: '未登录或令牌无效，请重新登录' });
      return;
    }
    req.authUser = user;
    next();
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/auth/change-password', async (req: AuthedRequest, res) => {
  const authUser = req.authUser;
  if (!authUser) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  const result = await updateUserPassword(authUser.id, currentPassword || '', newPassword || '');
  if (!result.ok) {
    res.status(400).json({ error: result.error || '密码修改失败' });
    return;
  }
  res.json({ ok: true });
});

// ============================================================
// Filesystem Browsing & Native Picker
// ============================================================

app.get('/api/fs/browse', (req, res) => {
  const queryPath = typeof req.query.path === 'string' ? req.query.path : undefined;
  res.json(browseDirectory(queryPath));
});

app.post('/api/fs/pick-folder', async (_req, res) => {
  try {
    const selectedPath = await pickFolderNativeWindows();
    if (!selectedPath) {
      res.json({ cancelled: true, path: null, configs: [] });
      return;
    }
    const configs = findPlaywrightConfigs(selectedPath);
    res.json({ cancelled: false, path: selectedPath, configs });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/fs/inspect', (req, res) => {
  const targetPath = typeof req.query.path === 'string' ? req.query.path.trim() : '';
  if (!targetPath || !fs.existsSync(targetPath)) {
    res.status(400).json({ error: '目录不存在，请检查路径是否正确。' });
    return;
  }
  const resolved = path.resolve(targetPath);
  const configs = findPlaywrightConfigs(resolved);
  const cliInfo = findPlaywrightCli(resolved);
  const envFiles = findWorkspaceEnvFiles(resolved);
  res.json({
    path: resolved,
    folderName: path.basename(resolved),
    configs,
    hasPlaywrightPkg: Boolean(cliInfo),
    playwrightResolvedFrom: cliInfo?.resolvedFrom ?? null,
    isMonorepoHoisted: cliInfo?.isHoisted ?? false,
    envFiles,
  });
});

// ============================================================
// Workspaces CRUD & Env / Multi-Env Profiles
// ============================================================

app.get('/api/workspaces', async (_req, res) => {
  try {
    const list = await listWorkspaces();
    const overviews: WorkspaceOverview[] = await Promise.all(
      list.map(async (ws) => {
        const configFiles = findPlaywrightConfigs(ws.rootPath);
        const envFiles = findWorkspaceEnvFiles(ws.rootPath);
        const cliInfo = findPlaywrightCli(ws.rootPath);
        const [scan, recentList, envProfiles] = await Promise.all([
          getWorkspaceScan(ws.id),
          listRuns(ws.id, 1),
          listEnvProfiles(ws.id),
        ]);
        const enrichedCases = scan ? enrichScannedCases(ws.rootPath, scan.cases) : [];
        const businessCases = enrichedCases.filter((c) => c.kind !== 'setup').length;
        const recent = recentList[0];
        const activeEnvCount = (ws.envVars || []).filter((v) => v.enabled && v.key.trim()).length;
        return {
          ...ws,
          configFiles,
          envFiles,
          envProfiles,
          activeEnvCount,
          hasPlaywrightPkg: Boolean(cliInfo),
          playwrightResolvedFrom: cliInfo?.resolvedFrom ?? null,
          isMonorepoHoisted: cliInfo?.isHoisted ?? false,
          totalCases: enrichedCases.length,
          businessCases,
          lastRunStatus: recent?.status,
          lastRunPassRate: recent?.passRate,
          lastRunAt: recent?.startedAt ?? null,
        };
      })
    );
    res.json({ workspaces: overviews });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.post('/api/workspaces', async (req, res) => {
  try {
    const { name, rootPath, configFile, envFile, envVars } = req.body as {
      name?: string;
      rootPath?: string;
      configFile?: string;
      envFile?: string;
      envVars?: unknown;
    };
    if (!rootPath || !fs.existsSync(rootPath)) {
      res.status(400).json({ error: '请选择有效的本地测试文件夹路径。' });
      return;
    }
    const resolvedRoot = path.resolve(rootPath);
    const configs = findPlaywrightConfigs(resolvedRoot);
    const chosenConfig = configFile || configs[0] || '';
    if (!chosenConfig) {
      res.status(400).json({
        error: '该文件夹下未检测到 playwright*.config.{ts,js,mjs,cjs} 配置文件，请确认是否为 Playwright 项目。',
      });
      return;
    }
    const now = new Date().toISOString();
    const ws = await createWorkspace({
      id: `ws-${crypto.randomBytes(4).toString('hex')}`,
      name: (name || path.basename(resolvedRoot)).trim(),
      rootPath: resolvedRoot,
      configFile: chosenConfig,
      envFile: typeof envFile === 'string' ? envFile.trim() : '',
      envVars: sanitizeEnvVars(envVars),
      createdAt: now,
      updatedAt: now,
      lastScannedAt: null,
    });
    res.status(201).json({ workspace: ws });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.patch('/api/workspaces/:id', async (req, res) => {
  const { name, configFile, envFile, envVars } = req.body as {
    name?: string;
    configFile?: string;
    envFile?: string;
    envVars?: unknown;
  };
  const patch: Parameters<typeof updateWorkspace>[1] = {};
  if (name !== undefined) patch.name = name;
  if (configFile !== undefined) patch.configFile = configFile;
  if (envFile !== undefined) patch.envFile = envFile.trim();
  if (envVars !== undefined) patch.envVars = sanitizeEnvVars(envVars);

  const updated = await updateWorkspace(req.params.id, patch);
  if (!updated) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  res.json({ workspace: updated });
});

app.get('/api/workspaces/:id/env', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const envFiles = findWorkspaceEnvFiles(ws.rootPath);
  const envProfiles = await listEnvProfiles(ws.id);
  res.json({
    envFile: ws.envFile || '',
    envVars: ws.envVars || [],
    envFiles,
    envProfiles,
  });
});

app.put('/api/workspaces/:id/env', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { envFile, envVars } = req.body as { envFile?: string; envVars?: unknown };
  const updated = await updateWorkspace(ws.id, {
    envFile: typeof envFile === 'string' ? envFile.trim() : '',
    envVars: sanitizeEnvVars(envVars),
  });
  res.json({
    workspace: updated,
    envFiles: findWorkspaceEnvFiles(ws.rootPath),
  });
});

// Multi-Environment Profiles CRUD
app.get('/api/workspaces/:id/env-profiles', async (req, res) => {
  const profiles = await listEnvProfiles(req.params.id);
  res.json({ profiles });
});

app.post('/api/workspaces/:id/env-profiles', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { name, description, envFile, envVars, isDefault } = req.body as {
    name?: string;
    description?: string;
    envFile?: string;
    envVars?: unknown;
    isDefault?: boolean;
  };
  if (!name?.trim()) {
    res.status(400).json({ error: '请输入环境方案名称（如：测试环境 / 预发环境）' });
    return;
  }
  const now = new Date().toISOString();
  const profile = await createEnvProfile({
    id: `envp-${crypto.randomBytes(4).toString('hex')}`,
    workspaceId: ws.id,
    name: name.trim(),
    description: (description || '').trim(),
    envFile: typeof envFile === 'string' ? envFile.trim() : '',
    envVars: sanitizeEnvVars(envVars),
    isDefault: Boolean(isDefault),
    createdAt: now,
    updatedAt: now,
  });
  res.status(201).json({ profile });
});

app.put('/api/workspaces/:id/env-profiles/:profileId', async (req, res) => {
  const existing = await getEnvProfile(req.params.profileId);
  if (!existing || existing.workspaceId !== req.params.id) {
    res.status(404).json({ error: '环境方案不存在' });
    return;
  }
  const { name, description, envFile, envVars, isDefault } = req.body as {
    name?: string;
    description?: string;
    envFile?: string;
    envVars?: unknown;
    isDefault?: boolean;
  };
  const updated = await updateEnvProfile(existing.id, {
    ...(name !== undefined ? { name: name.trim() } : {}),
    ...(description !== undefined ? { description: description.trim() } : {}),
    ...(envFile !== undefined ? { envFile: envFile.trim() } : {}),
    ...(envVars !== undefined ? { envVars: sanitizeEnvVars(envVars) } : {}),
    ...(isDefault !== undefined ? { isDefault: Boolean(isDefault) } : {}),
  });
  res.json({ profile: updated });
});

app.delete('/api/workspaces/:id/env-profiles/:profileId', async (req, res) => {
  const existing = await getEnvProfile(req.params.profileId);
  if (!existing || existing.workspaceId !== req.params.id) {
    res.status(404).json({ error: '环境方案不存在' });
    return;
  }
  const ok = await deleteEnvProfile(existing.id);
  res.json({ ok });
});

app.post('/api/workspaces/:id/env-files/read', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { fileName } = req.body as { fileName?: string };
  if (!fileName?.trim()) {
    res.status(400).json({ error: '请指定要读取的 .env 文件名' });
    return;
  }
  try {
    const vars = readWorkspaceEnvFile(ws.rootPath, fileName.trim());
    res.json({ fileName: fileName.trim(), vars });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get('/api/workspaces/:id/env-files/content', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const fileName = typeof req.query.fileName === 'string' ? req.query.fileName.trim() : '';
  if (!fileName) {
    res.status(400).json({ error: '请指定要读取的 .env 文件名' });
    return;
  }
  try {
    const detail = readWorkspaceEnvFileDetailed(ws.rootPath, fileName);
    res.json(detail);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put('/api/workspaces/:id/env-files/content', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { fileName, rawContent } = req.body as { fileName?: string; rawContent?: string };
  if (!fileName?.trim()) {
    res.status(400).json({ error: '请指定要保存的 .env 文件名' });
    return;
  }
  try {
    const saved = writeWorkspaceEnvFile(ws.rootPath, fileName.trim(), String(rawContent ?? ''));
    const envFiles = findWorkspaceEnvFiles(ws.rootPath);
    res.json({ ...saved, envFiles });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete('/api/workspaces/:id', async (req, res) => {
  const deleted = await deleteWorkspace(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  res.json({ ok: true });
});

// ============================================================
// Scan & Presets
// ============================================================

app.get('/api/workspaces/:id/scan', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const cached = await getWorkspaceScan(ws.id);
  const configs = findPlaywrightConfigs(ws.rootPath);
  const isFreshSchema = cached && (cached.scanVersion ?? 1) >= CURRENT_SCAN_VERSION;
  const enrichedScan = isFreshSchema
    ? {
        ...cached,
        cases: enrichScannedCases(ws.rootPath, cached.cases),
      }
    : null;
  res.json({ scan: enrichedScan, configFiles: configs });
});

app.post('/api/workspaces/:id/scan', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  try {
    const scan = await scanWorkspace(ws);
    await saveWorkspaceScan(scan);
    res.json({ scan });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/workspaces/:id/presets', async (req, res) => {
  res.json({ presets: await listPresets(req.params.id) });
});

app.post('/api/workspaces/:id/presets', async (req, res) => {
  const ws = await getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { name, description, caseKeys } = req.body as {
    name?: string;
    description?: string;
    caseKeys?: string[];
  };
  if (!name?.trim()) {
    res.status(400).json({ error: '请输入测试套餐名称' });
    return;
  }
  if (!Array.isArray(caseKeys) || caseKeys.length === 0) {
    res.status(400).json({ error: '请至少选择 1 条测试用例再保存套餐' });
    return;
  }
  const now = new Date().toISOString();
  const preset = await createPreset({
    id: `preset-${crypto.randomBytes(4).toString('hex')}`,
    workspaceId: ws.id,
    name: name.trim(),
    description: (description || '').trim(),
    caseKeys: Array.from(new Set(caseKeys)),
    createdAt: now,
    updatedAt: now,
  });
  res.status(201).json({ preset });
});

app.delete('/api/presets/:presetId', async (req, res) => {
  const ok = await deletePreset(req.params.presetId);
  res.json({ ok });
});

// ============================================================
// Tasks, Runs, Report Diff, In-Place Resume / Rerun / Retest
// ============================================================

app.get('/api/tasks', async (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  res.json({ tasks: await runner.listTasks(limit) });
});

app.get('/api/runs', async (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 100;
  res.json({ runs: await listRuns(workspaceId, limit) });
});

// Must come BEFORE /api/runs/:runId
app.get('/api/runs/compare', async (req, res) => {
  const baseId = typeof req.query.base === 'string' ? req.query.base.trim() : '';
  const compareId = typeof req.query.compare === 'string' ? req.query.compare.trim() : '';
  if (!baseId || !compareId) {
    res.status(400).json({ error: '请提供要对比的两次运行 ID（base 与 compare）' });
    return;
  }
  const [baseRun, compareRun] = await Promise.all([
    runner.getLiveRun(baseId),
    runner.getLiveRun(compareId),
  ]);
  if (!baseRun || !compareRun) {
    res.status(404).json({ error: '未找到要对比的测试运行记录' });
    return;
  }
  res.json(computeRunDiff(baseRun, compareRun));
});

app.get('/api/runs/:runId', async (req, res) => {
  const run = await runner.getLiveRun(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(run.workspaceId);
  res.json({ run: ws ? enrichRunWithBusinessDocs(run, ws.rootPath) : run });
});

app.patch('/api/runs/:runId', async (req, res) => {
  const { label } = req.body as { label?: string };
  const ok = await updateRunLabel(req.params.runId, String(label ?? ''));
  if (!ok) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/runs/:runId', async (req, res) => {
  const live = await runner.getLiveRun(req.params.runId);
  if (live && (live.status === 'running' || live.status === 'queued')) {
    res.status(409).json({
      error:
        live.status === 'queued'
          ? '该任务正在排队中，请先取消排队后再删除。'
          : '该记录正在执行中，请先停止后再删除。',
    });
    return;
  }
  const ok = await deleteRunRecord(req.params.runId);
  if (!ok) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/workspaces/:id/runs', async (req: AuthedRequest, res) => {
  const ws = await getWorkspace(paramStr(req.params.id));
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const options = req.body as RunOptions;
  if (!options || !Array.isArray(options.targets) || options.targets.length === 0) {
    res.status(400).json({ error: '请至少勾选 1 条测试用例再运行。' });
    return;
  }
  try {
    const envProfile = options.envProfileId
      ? await getEnvProfile(options.envProfileId)
      : null;
    const triggeredBy = req.authUser?.displayName || req.authUser?.username || 'admin';
    const run = await runner.startRun(ws, options, {
      triggeredBy,
      triggerSource: 'manual',
      envProfile: envProfile || undefined,
      baseUrl: getRequestBaseUrl(req),
    });
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({ run, queuePosition });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/stop', async (req, res) => {
  const stopped = await runner.stopRun(req.params.runId);
  res.json({ ok: stopped });
});

app.post('/api/runs/:runId/rerun-failed', async (req: AuthedRequest, res) => {
  const oldRun = await runner.getLiveRun(paramStr(req.params.runId));
  if (!oldRun) {
    res.status(404).json({ error: '原运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(oldRun.workspaceId);
  if (!ws) {
    res.status(404).json({ error: '所属工作区不存在' });
    return;
  }
  const inPlace = (req.body as { inPlace?: boolean } | undefined)?.inPlace !== false;
  const failedTargets: RunCaseTarget[] = oldRun.cases
    .filter((c) => c.status === 'failed' || c.status === 'timedOut')
    .map((c) => ({
      id: c.id,
      caseKey: c.caseKey,
      projectName: c.projectName,
      file: c.file,
      ...(c.sourceFile ? { sourceFile: c.sourceFile } : {}),
      line: c.line,
      title: c.title,
      suitePath: c.suitePath,
    }));
  if (failedTargets.length === 0) {
    res.status(400).json({ error: '本次运行没有失败用例需要重跑。' });
    return;
  }
  const triggeredBy = req.authUser?.displayName || req.authUser?.username || 'admin';
  try {
    if (inPlace) {
      const run = await runner.resumeRun(ws, oldRun, failedTargets, {
        includeFailed: true,
        actionLabel: `原地重跑失败用例 (${failedTargets.length} 条)`,
        triggeredBy,
        triggerSource: 'rerun',
        baseUrl: getRequestBaseUrl(req),
      });
      const queuePosition = runner.getQueuePosition(ws.id, run.id);
      res.status(200).json({ run, queuePosition, inPlace: true, rerunCount: failedTargets.length });
      return;
    }

    const run = await runner.startRun(
      ws,
      {
        ...oldRun.options,
        targets: failedTargets,
        label: `重跑失败 (${failedTargets.length} 条)`,
      },
      {
        triggeredBy,
        triggerSource: 'rerun',
        baseUrl: getRequestBaseUrl(req),
      }
    );
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({ run, queuePosition, inPlace: false, rerunCount: failedTargets.length });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

// In-place single-case retest inside the existing run record
app.post('/api/runs/:runId/retest-case', async (req: AuthedRequest, res) => {
  const oldRun = await runner.getLiveRun(paramStr(req.params.runId));
  if (!oldRun) {
    res.status(404).json({ error: '原运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(oldRun.workspaceId);
  if (!ws) {
    res.status(404).json({ error: '所属工作区不存在' });
    return;
  }
  const { caseKey } = req.body as { caseKey?: string };
  if (!caseKey?.trim()) {
    res.status(400).json({ error: '请指定要复测的用例标识' });
    return;
  }
  const target = oldRun.cases.find((c) => c.caseKey === caseKey || c.id === caseKey);
  if (!target) {
    res.status(404).json({ error: '未在当前任务中找到该用例' });
    return;
  }
  const triggeredBy = req.authUser?.displayName || req.authUser?.username || 'admin';
  try {
    const run = await runner.resumeRun(
      ws,
      oldRun,
      [
        {
          id: target.id,
          caseKey: target.caseKey,
          projectName: target.projectName,
          file: target.file,
          ...(target.sourceFile ? { sourceFile: target.sourceFile } : {}),
          line: target.line,
          title: target.title,
          suitePath: target.suitePath,
        },
      ],
      {
        actionLabel: `原地复测单条用例：${target.title.slice(0, 40)}`,
        triggeredBy,
        triggerSource: 'rerun',
        baseUrl: getRequestBaseUrl(req),
      }
    );
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(200).json({ run, queuePosition, inPlace: true });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/resume', async (req: AuthedRequest, res) => {
  const oldRun = await runner.getLiveRun(paramStr(req.params.runId));
  if (!oldRun) {
    res.status(404).json({ error: '原运行记录不存在' });
    return;
  }
  if (oldRun.status === 'running' || oldRun.status === 'queued') {
    res.status(409).json({ error: '该任务当前仍在执行或排队中，无需续跑。' });
    return;
  }
  const ws = await getWorkspace(oldRun.workspaceId);
  if (!ws) {
    res.status(404).json({ error: '所属工作区不存在' });
    return;
  }
  const includeFailed = Boolean((req.body as { includeFailed?: boolean } | undefined)?.includeFailed);
  const isStoppedOrError = oldRun.status === 'stopped' || oldRun.status === 'error';

  const isSetupCase = (c: (typeof oldRun.cases)[number]) =>
    c.projectName.toLowerCase().endsWith('-setup') || c.file.toLowerCase().includes('.setup.');

  const unfinished = oldRun.cases.filter((c) => {
    if (c.status === 'pending' || c.status === 'running' || c.status === 'interrupted') {
      return true;
    }
    if (isStoppedOrError && c.status === 'skipped') {
      return true;
    }
    if (includeFailed && (c.status === 'failed' || c.status === 'timedOut')) {
      return true;
    }
    return false;
  });

  const bizUnfinished = unfinished.filter((c) => !isSetupCase(c));
  const selected = bizUnfinished.length > 0 ? bizUnfinished : unfinished;

  const remainingTargets: RunCaseTarget[] = selected.map((c) => ({
    id: c.id,
    caseKey: c.caseKey,
    projectName: c.projectName,
    file: c.file,
    ...(c.sourceFile ? { sourceFile: c.sourceFile } : {}),
    line: c.line,
    title: c.title,
    suitePath: c.suitePath,
  }));

  if (remainingTargets.length === 0) {
    res.status(400).json({ error: '该次运行已无未执行的剩余用例。' });
    return;
  }

  const triggeredBy = req.authUser?.displayName || req.authUser?.username || 'admin';
  try {
    const run = await runner.resumeRun(ws, oldRun, remainingTargets, {
      includeFailed,
      triggeredBy,
      triggerSource: 'resume',
      baseUrl: getRequestBaseUrl(req),
    });
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(200).json({ run, queuePosition, resumedCount: remainingTargets.length });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/open-trace', async (req, res) => {
  const run = await runner.getLiveRun(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(run.workspaceId);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { tracePath } = req.body as { tracePath?: string };
  if (!tracePath) {
    res.status(400).json({ error: '缺少 Trace 路径' });
    return;
  }
  try {
    runner.openTrace(ws.rootPath, tracePath);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ============================================================
// Users Management (Admin Only)
// ============================================================

app.get('/api/users', async (req: AuthedRequest, res) => {
  if (!requireAdmin(req, res)) return;
  res.json({ users: await listUsers() });
});

app.post('/api/users', async (req: AuthedRequest, res) => {
  if (!requireAdmin(req, res)) return;
  const { username, displayName, password, role } = req.body as {
    username?: string;
    displayName?: string;
    password?: string;
    role?: 'admin' | 'member';
  };
  try {
    const user = await createUser({
      username: username || '',
      displayName: displayName || username || '',
      password: password || '',
      role: role === 'admin' ? 'admin' : 'member',
    });
    res.status(201).json({ user });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.patch('/api/users/:id', async (req: AuthedRequest, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const { displayName, role, disabled, resetPassword } = req.body as {
    displayName?: string;
    role?: 'admin' | 'member';
    disabled?: boolean;
    resetPassword?: string;
  };
  const targetUserId = paramStr(req.params.id);
  if (targetUserId === admin.id && disabled) {
    res.status(400).json({ error: '不能禁用当前正在使用的管理员账号' });
    return;
  }
  try {
    const user = await updateUser(targetUserId, { displayName, role, disabled, resetPassword });
    if (!user) {
      res.status(404).json({ error: '用户不存在' });
      return;
    }
    res.json({ user });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete('/api/users/:id', async (req: AuthedRequest, res) => {
  const admin = requireAdmin(req, res);
  if (!admin) return;
  const targetUserId = paramStr(req.params.id);
  if (targetUserId === admin.id) {
    res.status(400).json({ error: '不能删除当前正在登录的账号' });
    return;
  }
  const ok = await deleteUser(targetUserId);
  res.json({ ok });
});

// ============================================================
// Notification Webhooks CRUD & Test Ping
// ============================================================

app.get('/api/webhooks', async (_req, res) => {
  res.json({ webhooks: await listWebhooks() });
});

app.post('/api/webhooks', async (req, res) => {
  const { name, provider, url, secret, notifyOn, enabled } = req.body as Partial<NotificationWebhook>;
  if (!name?.trim() || !url?.trim()) {
    res.status(400).json({ error: '请填写通知渠道名称和 Webhook URL' });
    return;
  }
  const now = new Date().toISOString();
  const wh = await createWebhook({
    id: `wh-${crypto.randomBytes(4).toString('hex')}`,
    name: name.trim(),
    provider: provider || 'feishu',
    url: url.trim(),
    secret: (secret || '').trim(),
    notifyOn: notifyOn === 'all' ? 'all' : 'failed',
    enabled: enabled !== false,
    createdAt: now,
    updatedAt: now,
  });
  res.status(201).json({ webhook: wh });
});

app.put('/api/webhooks/:id', async (req, res) => {
  const { name, provider, url, secret, notifyOn, enabled } = req.body as Partial<NotificationWebhook>;
  const updated = await updateWebhook(req.params.id, {
    ...(name !== undefined ? { name: name.trim() } : {}),
    ...(provider !== undefined ? { provider } : {}),
    ...(url !== undefined ? { url: url.trim() } : {}),
    ...(secret !== undefined ? { secret: secret.trim() } : {}),
    ...(notifyOn !== undefined ? { notifyOn } : {}),
    ...(enabled !== undefined ? { enabled: Boolean(enabled) } : {}),
  });
  if (!updated) {
    res.status(404).json({ error: '通知渠道不存在' });
    return;
  }
  res.json({ webhook: updated });
});

app.delete('/api/webhooks/:id', async (req, res) => {
  const ok = await deleteWebhook(req.params.id);
  res.json({ ok });
});

app.post('/api/webhooks/:id/test', async (req, res) => {
  const wh = await getWebhook(req.params.id);
  if (!wh) {
    res.status(404).json({ error: '通知渠道不存在' });
    return;
  }
  const result = await sendTestWebhookPing(wh);
  if (!result.ok) {
    res.status(400).json({ error: result.error || '发送失败', ...result });
    return;
  }
  res.json(result);
});

// ============================================================
// Scheduled Cron Jobs CRUD & Trigger Now
// ============================================================

app.get('/api/schedules', async (_req, res) => {
  res.json({ jobs: await listScheduledJobs() });
});

app.post('/api/schedules', async (req, res) => {
  const body = req.body as Partial<ScheduledJob>;
  if (!body.workspaceId || !body.name?.trim() || !body.presetId || !body.cronExpr?.trim()) {
    res.status(400).json({ error: '请填写任务名称、所属项目、测试套餐与 Cron 表达式' });
    return;
  }
  const cronExpr = body.cronExpr.trim();
  if (!validateCronExpr(cronExpr)) {
    res.status(400).json({ error: 'Cron 表达式格式不正确（标准 5 段：分 时 日 月 周，如 30 8 * * 1-5）' });
    return;
  }
  const now = new Date();
  const job = await createScheduledJob({
    id: `job-${crypto.randomBytes(4).toString('hex')}`,
    workspaceId: body.workspaceId,
    name: body.name.trim(),
    cronExpr,
    presetId: body.presetId,
    envProfileId: body.envProfileId || undefined,
    headed: Boolean(body.headed),
    workers: body.workers && body.workers > 0 ? Number(body.workers) : undefined,
    retries: body.retries !== undefined && body.retries >= 0 ? Number(body.retries) : undefined,
    traceMode: body.traceMode || 'retain-on-failure',
    enabled: body.enabled !== false,
    webhookId: body.webhookId || undefined,
    lastRunAt: null,
    lastRunId: null,
    lastStatus: null,
    nextRunAt: computeNextRunAt(cronExpr, now),
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  res.status(201).json({ job });
});

app.put('/api/schedules/:id', async (req, res) => {
  const body = req.body as Partial<ScheduledJob>;
  if (body.cronExpr !== undefined && !validateCronExpr(body.cronExpr.trim())) {
    res.status(400).json({ error: 'Cron 表达式格式不正确（标准 5 段：分 时 日 月 周）' });
    return;
  }
  const nextRunAt =
    body.cronExpr !== undefined ? computeNextRunAt(body.cronExpr.trim(), new Date()) : undefined;
  const updated = await updateScheduledJob(req.params.id, {
    ...(body.name !== undefined ? { name: body.name.trim() } : {}),
    ...(body.cronExpr !== undefined ? { cronExpr: body.cronExpr.trim(), nextRunAt } : {}),
    ...(body.presetId !== undefined ? { presetId: body.presetId } : {}),
    ...(body.envProfileId !== undefined ? { envProfileId: body.envProfileId || undefined } : {}),
    ...(body.headed !== undefined ? { headed: Boolean(body.headed) } : {}),
    ...(body.workers !== undefined ? { workers: body.workers ? Number(body.workers) : undefined } : {}),
    ...(body.retries !== undefined ? { retries: body.retries >= 0 ? Number(body.retries) : undefined } : {}),
    ...(body.traceMode !== undefined ? { traceMode: body.traceMode } : {}),
    ...(body.enabled !== undefined ? { enabled: Boolean(body.enabled) } : {}),
    ...(body.webhookId !== undefined ? { webhookId: body.webhookId || undefined } : {}),
  });
  if (!updated) {
    res.status(404).json({ error: '定时任务不存在' });
    return;
  }
  res.json({ job: updated });
});

app.delete('/api/schedules/:id', async (req, res) => {
  const ok = await deleteScheduledJob(req.params.id);
  res.json({ ok });
});

app.post('/api/schedules/:id/trigger', async (req: AuthedRequest, res) => {
  const job = await getScheduledJob(paramStr(req.params.id));
  if (!job) {
    res.status(404).json({ error: '定时任务不存在' });
    return;
  }
  const triggeredBy = `${req.authUser?.displayName || req.authUser?.username || 'admin'} (手动触发定时)`;
  try {
    const result = await scheduler.triggerJobNow(job, triggeredBy);
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

// ============================================================
// Flaky Case Analytics, API Tokens & CI/CD Trigger
// ============================================================

app.get('/api/analytics/flaky', async (req, res) => {
  try {
    const workspaceId =
      typeof req.query.workspaceId === 'string' && req.query.workspaceId.trim()
        ? req.query.workspaceId.trim()
        : undefined;
    const limit = req.query.limit ? Number(req.query.limit) : 40;
    const recentRuns = await listRecentCompletedRunRecords(workspaceId, limit);
    res.json(computeFlakyAnalytics(recentRuns));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/tokens', async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const items = await listApiTokens(user.role === 'admin' ? undefined : user.id);
  res.json({ tokens: items });
});

app.post('/api/tokens', async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const { name } = req.body as { name?: string };
  try {
    const created = await createApiToken(user.id, name || '');
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete('/api/tokens/:id', async (req: AuthedRequest, res) => {
  const user = req.authUser!;
  const tokenId = paramStr(req.params.id);
  const ok = await deleteApiToken(tokenId, user.role === 'admin' ? undefined : user.id);
  res.json({ ok });
});

app.post('/api/ci/trigger', async (req: AuthedRequest, res) => {
  try {
    const {
      workspaceId,
      presetId,
      caseKeys,
      envProfileId,
      label,
      workers,
      retries,
      traceMode,
      headed,
    } = req.body as {
      workspaceId?: string;
      presetId?: string;
      caseKeys?: string[];
      envProfileId?: string;
      label?: string;
      workers?: number;
      retries?: number;
      traceMode?: 'on' | 'retain-on-failure' | 'off';
      headed?: boolean;
    };

    if (!workspaceId) {
      res.status(400).json({ error: '缺少必填字段 workspaceId' });
      return;
    }
    const ws = await getWorkspace(workspaceId);
    if (!ws) {
      res.status(404).json({ error: '所属项目不存在' });
      return;
    }
    const scan = await getWorkspaceScan(ws.id);
    if (!scan || scan.cases.length === 0) {
      res.status(400).json({ error: '该项目尚未扫描用例，请先在平台中扫描一次' });
      return;
    }

    let filterKeys: Set<string> | null = null;
    let resolvedLabel = label?.trim();

    if (presetId) {
      const preset = await getPreset(presetId);
      if (!preset || preset.workspaceId !== ws.id) {
        res.status(404).json({ error: '指定的测试套餐不存在' });
        return;
      }
      filterKeys = new Set(preset.caseKeys);
      if (!resolvedLabel) resolvedLabel = `[CI] ${preset.name}`;
    } else if (Array.isArray(caseKeys) && caseKeys.length > 0) {
      filterKeys = new Set(caseKeys);
      if (!resolvedLabel) resolvedLabel = `[CI] 指定回归 (${caseKeys.length} 条)`;
    } else {
      if (!resolvedLabel) resolvedLabel = '[CI] 全量回归';
    }

    const targets: RunCaseTarget[] = scan.cases
      .filter((c) => {
        if (c.kind === 'setup' || c.file.toLowerCase().includes('.setup.')) return false;
        return filterKeys ? filterKeys.has(c.caseKey) : true;
      })
      .map((c) => ({
        id: c.id,
        caseKey: c.caseKey,
        projectName: c.projectName,
        file: c.file,
        ...(c.sourceFile ? { sourceFile: c.sourceFile } : {}),
        line: c.line,
        title: c.title,
        suitePath: c.suitePath,
      }));

    if (targets.length === 0) {
      res.status(400).json({ error: '未匹配到任何可执行用例' });
      return;
    }

    const envProfile = envProfileId ? await getEnvProfile(envProfileId) : null;
    const baseUrl = getRequestBaseUrl(req);
    const triggeredBy = `${req.authUser?.displayName || req.authUser?.username || 'CI'} (API)`;
    const run = await runner.startRun(
      ws,
      {
        headed: Boolean(headed),
        slowMo: 0,
        traceMode: traceMode || 'retain-on-failure',
        workers: workers && workers > 0 ? Number(workers) : undefined,
        retries: retries !== undefined && retries >= 0 ? Number(retries) : undefined,
        envProfileId: envProfile?.id,
        envProfileName: envProfile?.name,
        targets,
        label: resolvedLabel,
      },
      {
        triggeredBy,
        triggerSource: 'manual',
        envProfile: envProfile || undefined,
        baseUrl,
      }
    );

    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({
      runId: run.id,
      status: run.status,
      totalCases: targets.length,
      queuePosition,
      statusUrl: `${baseUrl}/api/runs/${encodeURIComponent(run.id)}`,
      reportUrl: `${baseUrl}/tasks/${encodeURIComponent(run.id)}?tab=3`,
    });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

// ============================================================
// System Storage Retention & Database Info
// ============================================================

app.get('/api/system/db', async (_req, res) => {
  res.json({ db: await getDbInfo() });
});

app.get('/api/system/storage', async (_req, res) => {
  res.json(await getDiskUsageSummary());
});

app.put('/api/system/retention', async (req: AuthedRequest, res) => {
  if (!requireAdmin(req, res)) return;
  const { autoCleanEnabled, retentionDays, keepRecentRuns } = req.body as {
    autoCleanEnabled?: boolean;
    retentionDays?: number;
    keepRecentRuns?: number;
  };
  const saved = await saveRetentionPolicy({
    autoCleanEnabled: Boolean(autoCleanEnabled),
    retentionDays: Number(retentionDays || 14),
    keepRecentRuns: Number(keepRecentRuns || 20),
  });
  res.json({ policy: saved });
});

app.post('/api/system/retention/clean', async (req: AuthedRequest, res) => {
  if (!requireAdmin(req, res)) return;
  const result = await runRetentionCleanup();
  res.json(result);
});

// ============================================================
// Artifacts, Trace Viewer, API Audit & Report Exports
// ============================================================

app.get('/api/runs/:runId/artifacts/:fileName', (req, res) => {
  const safeRunId = path.basename(req.params.runId);
  const safeFile = path.basename(req.params.fileName);
  const absPath = path.join(RUNS_DIR, safeRunId, 'artifacts', safeFile);
  if (!fs.existsSync(absPath)) {
    res.status(404).end();
    return;
  }
  res.sendFile(absPath, { dotfiles: 'allow' });
});

async function findPlaywrightTraceViewerDir(preferredWorkspaceRoot?: string): Promise<string | null> {
  if (preferredWorkspaceRoot) {
    const found = findPlaywrightTraceViewerInHierarchy(preferredWorkspaceRoot);
    if (found) return found;
  }
  for (const ws of await listWorkspaces()) {
    const found = findPlaywrightTraceViewerInHierarchy(ws.rootPath);
    if (found) return found;
  }
  return null;
}

const STUDIO_SNAPSHOT_HOST_HTML = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #ffffff; }
  iframe.buf {
    position: absolute; inset: 0; width: 100%; height: 100%; border: none; background: #ffffff;
    pointer-events: none; z-index: 1; opacity: 0;
  }
  iframe.buf.active {
    pointer-events: auto; z-index: 2; opacity: 1;
  }
  #loading {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", sans-serif;
    font-size: 13px; color: #94a3b8; background: #0f172a; z-index: 10; transition: opacity .15s;
  }
  #loading.hidden { opacity: 0; pointer-events: none; }
</style>
</head>
<body>
  <div id="loading">正在初始化高清 DOM 快照渲染引擎...</div>
  <iframe id="frameA" class="buf active" src="about:blank" sandbox="allow-same-origin allow-scripts"></iframe>
  <iframe id="frameB" class="buf" src="about:blank" sandbox="allow-same-origin allow-scripts"></iframe>
  <script>
    (async () => {
      const loadingEl = document.getElementById('loading');
      const frames = [document.getElementById('frameA'), document.getElementById('frameB')];
      let activeIndex = 0;
      let currentTrace = '';
      let currentKey = '';
      let swapSeq = 0;

      try {
        if (!navigator.serviceWorker) {
          throw new Error('浏览器未启用 ServiceWorker（请通过 127.0.0.1 或 localhost 访问）');
        }
        const reg = await navigator.serviceWorker.register('./sw.bundle.js', { scope: './' });
        if (!navigator.serviceWorker.controller) {
          if (reg.installing || reg.waiting) {
            await new Promise((resolve) => {
              navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
              setTimeout(resolve, 2500);
            });
          }
        }
        if (!navigator.serviceWorker.controller && !sessionStorage.getItem('pw_sw_reloaded')) {
          sessionStorage.setItem('pw_sw_reloaded', '1');
          location.reload();
          return;
        }
        sessionStorage.removeItem('pw_sw_reloaded');

        async function loadTrace(url) {
          if (!url || url === currentTrace) return;
          loadingEl.textContent = '正在加载高清页面快照...';
          loadingEl.classList.remove('hidden');
          const qs = new URLSearchParams();
          qs.set('trace', url);
          await fetch('./contexts?' + qs.toString());
          currentTrace = url;
          currentKey = '';
        }

        function showSnapshotDoubleBuffered(url, renderKey) {
          if (!url) return;
          if (renderKey && renderKey === currentKey) {
            loadingEl.classList.add('hidden');
            return;
          }
          const mySeq = ++swapSeq;
          const backIndex = 1 - activeIndex;
          const backFrame = frames[backIndex];
          const frontFrame = frames[activeIndex];

          const commitSwap = () => {
            if (mySeq !== swapSeq) return;
            requestAnimationFrame(() => {
              requestAnimationFrame(() => {
                if (mySeq !== swapSeq) return;
                backFrame.classList.add('active');
                frontFrame.classList.remove('active');
                activeIndex = backIndex;
                currentKey = renderKey || url;
                loadingEl.classList.add('hidden');
              });
            });
          };

          backFrame.onload = commitSwap;
          backFrame.src = url;
        }

        window.addEventListener('message', async (ev) => {
          const data = ev.data || {};
          if (data.type === 'preload-trace' && data.traceUrl) {
            await loadTrace(data.traceUrl);
            loadingEl.classList.add('hidden');
            window.parent.postMessage({ type: 'studio-trace-loaded', traceUrl: data.traceUrl }, '*');
          } else if (data.type === 'show-snapshot') {
            if (data.traceUrl && data.traceUrl !== currentTrace) {
              await loadTrace(data.traceUrl);
            }
            showSnapshotDoubleBuffered(data.snapshotUrl, data.renderKey);
          }
        });

        window.parent.postMessage({ type: 'studio-host-ready' }, '*');
      } catch (err) {
        loadingEl.textContent = '高清渲染初始化失败：' + (err && err.message ? err.message : String(err));
        window.parent.postMessage({ type: 'studio-host-error', message: String(err) }, '*');
      }
    })();
  </script>
</body>
</html>`;

app.get('/pw-trace/studio-host.html', (_req, res) => {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.send(STUDIO_SNAPSHOT_HOST_HTML);
});

app.get('/pw-trace/{*filePath}', async (req, res) => {
  const viewerDir = await findPlaywrightTraceViewerDir();
  if (!viewerDir) {
    res.status(404).send('Playwright Trace Viewer assets not found');
    return;
  }
  const rawParam = (req.params as Record<string, string | string[]>).filePath;
  const relPath = Array.isArray(rawParam) ? rawParam.join('/') : String(rawParam || 'index.html');
  const absPath = path.resolve(viewerDir, relPath);
  if (!absPath.startsWith(path.resolve(viewerDir)) || !fs.existsSync(absPath)) {
    res.status(404).end();
    return;
  }
  if (relPath.endsWith('sw.bundle.js')) {
    res.setHeader('Service-Worker-Allowed', '/pw-trace/');
  }
  res.sendFile(absPath, { dotfiles: 'allow' });
});

app.get('/api/runs/:runId/api-calls', async (req, res) => {
  const run = (await runner.getLiveRun(req.params.runId)) || (await getRunRecord(req.params.runId));
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const caseId =
    typeof req.query.caseId === 'string' && req.query.caseId.trim()
      ? req.query.caseId.trim()
      : undefined;
  const includeSetup = req.query.includeSetup === '1' || req.query.includeSetup === 'true';
  try {
    res.json(extractRunApiCalls(run, { caseId, includeSetup }));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/runs/:runId/trace-frames/:caseId', async (req, res) => {
  const run = (await runner.getLiveRun(req.params.runId)) || (await getRunRecord(req.params.runId));
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(run.workspaceId);
  const hasDomViewer = Boolean(await findPlaywrightTraceViewerDir(ws?.rootPath));
  const targetCase = run.cases.find(
    (c) => c.id === req.params.caseId || c.caseKey === req.params.caseId
  );
  if (!targetCase || !targetCase.tracePath) {
    res.json({
      runId: run.id,
      caseId: req.params.caseId,
      startWallTime: 0,
      endWallTime: 0,
      durationMs: 0,
      hasDomViewer,
      frames: [],
      snapshots: [],
    });
    return;
  }
  try {
    res.json(getTraceFrames(run.id, targetCase.id, targetCase.tracePath, hasDomViewer));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get('/api/runs/:runId/trace-zip/:caseId', async (req, res) => {
  const run = (await runner.getLiveRun(req.params.runId)) || (await getRunRecord(req.params.runId));
  if (!run) {
    res.status(404).end();
    return;
  }
  const targetCase = run.cases.find(
    (c) => c.id === req.params.caseId || c.caseKey === req.params.caseId
  );
  if (!targetCase || !targetCase.tracePath || !fs.existsSync(targetCase.tracePath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.sendFile(targetCase.tracePath, { dotfiles: 'allow' });
});

app.get('/api/runs/:runId/trace-frame/:caseId/:sha1', async (req, res) => {
  const run = (await runner.getLiveRun(req.params.runId)) || (await getRunRecord(req.params.runId));
  if (!run) {
    res.status(404).end();
    return;
  }
  const targetCase = run.cases.find(
    (c) => c.id === req.params.caseId || c.caseKey === req.params.caseId
  );
  if (!targetCase || !targetCase.tracePath) {
    res.status(404).end();
    return;
  }
  const safeSha1 = path.basename(req.params.sha1);
  try {
    const buf = getTraceFrameBuffer(targetCase.tracePath, safeSha1);
    if (!buf) {
      res.status(404).end();
      return;
    }
    const ext = path.extname(safeSha1).toLowerCase();
    res.setHeader('Content-Type', ext === '.png' ? 'image/png' : 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.send(buf);
  } catch {
    res.status(500).end();
  }
});

app.get('/api/runs/:runId/export/html', async (req, res) => {
  const rawRun = (await getRunRecord(req.params.runId)) || (await runner.getLiveRun(req.params.runId));
  if (!rawRun) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(rawRun.workspaceId);
  const run = ws ? enrichRunWithBusinessDocs(rawRun, ws.rootPath) : rawRun;
  const localBaseUrl = getRequestBaseUrl(req);
  const html = await exportRunAsHtml(run, {
    workspaceRoot: ws?.rootPath,
    localBaseUrl,
  });
  const fileName = `test-report-${run.id}.html`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(html);
});

app.get('/api/runs/:runId/export/markdown', async (req, res) => {
  const rawRun = (await getRunRecord(req.params.runId)) || (await runner.getLiveRun(req.params.runId));
  if (!rawRun) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = await getWorkspace(rawRun.workspaceId);
  const run = ws ? enrichRunWithBusinessDocs(rawRun, ws.rootPath) : rawRun;
  const md = exportRunAsMarkdown(run);
  const fileName = `test-report-${run.id}.md`;
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(md);
});

// Serve built frontend static assets (SPA fallback for History API routing!)
const webDistDir = path.join(STUDIO_ROOT, 'web', 'dist');
if (fs.existsSync(webDistDir)) {
  app.use(express.static(webDistDir));
  app.get('/{*splat}', (_req, res) => {
    res.sendFile(path.join(webDistDir, 'index.html'));
  });
}

function getLanIps(): string[] {
  const ips: string[] = [];
  const ifaces = os.networkInterfaces();
  for (const list of Object.values(ifaces)) {
    for (const info of list || []) {
      if (info.family === 'IPv4' && !info.internal) {
        ips.push(info.address);
      }
    }
  }
  return ips;
}

async function bootstrap(): Promise<void> {
  try {
    await initDatabase();
  } catch (err) {
    console.error('==================================================');
    console.error('  ❌ MySQL 数据库连接失败，AI Test Studio 无法启动');
    console.error(`  错误详情: ${(err as Error).message}`);
    console.error('  请在项目根目录创建 .env（可参考 .env.example），配置：');
    console.error('    MYSQL_HOST=127.0.0.1');
    console.error('    MYSQL_PORT=3306');
    console.error('    MYSQL_USER=root');
    console.error('    MYSQL_PASSWORD=你的密码');
    console.error('    MYSQL_DATABASE=ai_test_studio');
    console.error('==================================================');
    process.exit(1);
  }

  scheduler.start();
  const retentionTimer = startAutoRetentionScheduler();

  const shutdown = (signal: string) => {
    console.log(`\n[Studio] 收到 ${signal} 信号，正在优雅关闭服务与 MySQL 连接池...`);
    scheduler.stop();
    clearInterval(retentionTimer);
    server.close(() => {
      void closeDatabase()
        .catch(() => {})
        .finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));

  const dbInfo = await getDbInfo();
  server.listen(PORT, HOST, () => {
    console.log('==================================================');
    console.log('  AI Test Studio 已启动');
    console.log(`  数据库: MySQL (${dbInfo.host}:${dbInfo.port}/${dbInfo.database})`);
    console.log(`  本机访问: http://127.0.0.1:${PORT}`);
    if (HOST === '0.0.0.0') {
      for (const ip of getLanIps()) {
        console.log(`  局域网访问: http://${ip}:${PORT}`);
      }
    }
    console.log('==================================================');
  });
}

void bootstrap();
