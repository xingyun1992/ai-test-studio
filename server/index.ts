import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import cors from 'cors';
import express from 'express';
import { WebSocketServer, type WebSocket } from 'ws';
import type { RunOptions, WorkspaceOverview, WsServerMessage } from '../shared/types.js';
import {
  authenticateUser,
  createPreset,
  createSession,
  createWorkspace,
  deletePreset,
  deleteRunRecord,
  deleteSession,
  deleteWorkspace,
  getRunRecord,
  getSessionUser,
  getWorkspace,
  getWorkspaceScan,
  isUsingDefaultAdminAccount,
  listPresets,
  listRuns,
  listWorkspaces,
  markStaleRunningRunsAsStopped,
  RUNS_DIR,
  saveWorkspaceScan,
  STUDIO_ROOT,
  updateRunLabel,
  updateUserPassword,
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

const PORT = Number(process.env.STUDIO_PORT || 9527);
const HOST = process.env.STUDIO_HOST || '127.0.0.1';

markStaleRunningRunsAsStopped();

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

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const wsClients = new Set<WebSocket>();

wss.on('connection', (socket, req) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  const user = getSessionUser(token);
  if (!user) {
    socket.close(4401, 'Unauthorized');
    return;
  }
  wsClients.add(socket);
  socket.on('close', () => wsClients.delete(socket));
  try {
    const initMsg: WsServerMessage = {
      type: 'tasks:update',
      runId: '',
      workspaceId: '',
      payload: { tasks: runner.listTasks() },
    };
    socket.send(JSON.stringify(initMsg));
  } catch {
    // ignore
  }
});

function broadcast(msg: WsServerMessage): void {
  const data = JSON.stringify(msg);
  for (const client of wsClients) {
    if (client.readyState === 1) {
      client.send(data);
    }
  }
}

const runner = new PlaywrightRunnerService(broadcast);

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true, host: HOST, port: PORT, studioRoot: STUDIO_ROOT });
});

// Authentication endpoints
app.get('/api/auth/status', (req, res) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  const user = getSessionUser(token);
  const defaults = isUsingDefaultAdminAccount();
  res.json({
    authenticated: Boolean(user),
    user,
    usingDefaultAdmin: defaults.usingDefaultAdmin,
    defaultUsername: defaults.defaultUsername,
  });
});

app.get('/api/auth/me', (req, res) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  const user = getSessionUser(token);
  if (!user) {
    res.status(401).json({ error: '登录已失效，请重新登录' });
    return;
  }
  res.json({ user });
});

app.post('/api/auth/login', (req, res) => {
  const { username, password, remember } = req.body as {
    username?: string;
    password?: string;
    remember?: boolean;
  };
  if (!username?.trim() || !password) {
    res.status(400).json({ error: '请输入账号和密码' });
    return;
  }
  const user = authenticateUser(username, password);
  if (!user) {
    res.status(401).json({ error: '账号或密码错误' });
    return;
  }
  const ttlDays = remember === false ? 1 : 14;
  const session = createSession(user.id, ttlDays);
  setSessionCookie(res, session.token, ttlDays);
  res.json({ user, token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/auth/logout', (req, res) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  deleteSession(token);
  clearSessionCookie(res);
  res.json({ ok: true });
});

// Protect all other /api/* routes with session auth
app.use('/api', (req, res, next) => {
  const token = extractSessionTokenFromHeaders(req.headers);
  const user = getSessionUser(token);
  if (!user) {
    res.status(401).json({ error: '未登录或登录已过期，请重新登录' });
    return;
  }
  (req as express.Request & { authUser?: typeof user }).authUser = user;
  next();
});

app.post('/api/auth/change-password', (req, res) => {
  const authUser = (req as express.Request & { authUser?: { id: string } }).authUser;
  if (!authUser) {
    res.status(401).json({ error: '未登录' });
    return;
  }
  const { currentPassword, newPassword } = req.body as {
    currentPassword?: string;
    newPassword?: string;
  };
  const result = updateUserPassword(authUser.id, currentPassword || '', newPassword || '');
  if (!result.ok) {
    res.status(400).json({ error: result.error || '密码修改失败' });
    return;
  }
  res.json({ ok: true });
});

// Filesystem browsing & Windows native folder picker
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

// Workspaces CRUD (with rich overview metadata)
app.get('/api/workspaces', (_req, res) => {
  const list = listWorkspaces();
  const overviews: WorkspaceOverview[] = list.map((ws) => {
    const configFiles = findPlaywrightConfigs(ws.rootPath);
    const envFiles = findWorkspaceEnvFiles(ws.rootPath);
    const cliInfo = findPlaywrightCli(ws.rootPath);
    const scan = getWorkspaceScan(ws.id);
    const enrichedCases = scan ? enrichScannedCases(ws.rootPath, scan.cases) : [];
    const businessCases = enrichedCases.filter((c) => c.kind !== 'setup').length;
    const recent = listRuns(ws.id, 1)[0];
    const activeEnvCount = (ws.envVars || []).filter((v) => v.enabled && v.key.trim()).length;
    return {
      ...ws,
      configFiles,
      envFiles,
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
  });
  res.json({ workspaces: overviews });
});

app.post('/api/workspaces', (req, res) => {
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
  const ws = createWorkspace({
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
});

app.patch('/api/workspaces/:id', (req, res) => {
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

  const updated = updateWorkspace(req.params.id, patch);
  if (!updated) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  res.json({ workspace: updated });
});

// Workspace environment variables (.env file + custom KV overrides)
app.get('/api/workspaces/:id/env', (req, res) => {
  const ws = getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const envFiles = findWorkspaceEnvFiles(ws.rootPath);
  res.json({
    envFile: ws.envFile || '',
    envVars: ws.envVars || [],
    envFiles,
  });
});

app.put('/api/workspaces/:id/env', (req, res) => {
  const ws = getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const { envFile, envVars } = req.body as { envFile?: string; envVars?: unknown };
  const updated = updateWorkspace(ws.id, {
    envFile: typeof envFile === 'string' ? envFile.trim() : '',
    envVars: sanitizeEnvVars(envVars),
  });
  res.json({
    workspace: updated,
    envFiles: findWorkspaceEnvFiles(ws.rootPath),
  });
});

app.post('/api/workspaces/:id/env-files/read', (req, res) => {
  const ws = getWorkspace(req.params.id);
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

app.get('/api/workspaces/:id/env-files/content', (req, res) => {
  const ws = getWorkspace(req.params.id);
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

app.put('/api/workspaces/:id/env-files/content', (req, res) => {
  const ws = getWorkspace(req.params.id);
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

app.delete('/api/workspaces/:id', (req, res) => {
  const deleted = deleteWorkspace(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  res.json({ ok: true });
});

// Scan workspace tests
app.get('/api/workspaces/:id/scan', (req, res) => {
  const ws = getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  const cached = getWorkspaceScan(ws.id);
  const configs = findPlaywrightConfigs(ws.rootPath);
  // Invalidate pre-v2 scan caches that recorded helper files instead of spec entry files
  const isFreshSchema = cached && (cached.scanVersion ?? 1) >= CURRENT_SCAN_VERSION;
  const enrichedScan = isFreshSchema
    ? {
        ...cached,
        cases: enrichScannedCases(ws.rootPath, cached.cases),
      }
    : null;
  res.json({ scan: enrichedScan, configFiles: configs });
});

// Test Presets (测试套餐) CRUD
app.get('/api/workspaces/:id/presets', (req, res) => {
  res.json({ presets: listPresets(req.params.id) });
});

app.post('/api/workspaces/:id/presets', (req, res) => {
  const ws = getWorkspace(req.params.id);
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
  const preset = createPreset({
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

app.delete('/api/presets/:presetId', (req, res) => {
  const ok = deletePreset(req.params.presetId);
  res.json({ ok });
});

app.post('/api/workspaces/:id/scan', async (req, res) => {
  const ws = getWorkspace(req.params.id);
  if (!ws) {
    res.status(404).json({ error: '工作区不存在' });
    return;
  }
  try {
    const scan = await scanWorkspace(ws);
    saveWorkspaceScan(scan);
    res.json({ scan });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// Runs management
app.get('/api/tasks', (req, res) => {
  const limit = req.query.limit ? Number(req.query.limit) : 12;
  res.json({ tasks: runner.listTasks(limit) });
});

app.get('/api/runs', (req, res) => {
  const workspaceId = typeof req.query.workspaceId === 'string' ? req.query.workspaceId : undefined;
  const limit = req.query.limit ? Number(req.query.limit) : 30;
  res.json({ runs: listRuns(workspaceId, limit) });
});

app.get('/api/runs/:runId', (req, res) => {
  const run = runner.getLiveRun(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = getWorkspace(run.workspaceId);
  res.json({ run: ws ? enrichRunWithBusinessDocs(run, ws.rootPath) : run });
});

app.patch('/api/runs/:runId', (req, res) => {
  const { label } = req.body as { label?: string };
  const ok = updateRunLabel(req.params.runId, String(label ?? ''));
  if (!ok) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  res.json({ ok: true });
});

app.delete('/api/runs/:runId', (req, res) => {
  const live = runner.getLiveRun(req.params.runId);
  if (live && (live.status === 'running' || live.status === 'queued')) {
    res.status(409).json({
      error: live.status === 'queued' ? '该任务正在排队中，请先取消排队后再删除。' : '该记录正在执行中，请先停止后再删除。',
    });
    return;
  }
  const ok = deleteRunRecord(req.params.runId);
  if (!ok) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  res.json({ ok: true });
});

app.post('/api/workspaces/:id/runs', (req, res) => {
  const ws = getWorkspace(req.params.id);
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
    const run = runner.startRun(ws, options);
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({ run, queuePosition });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/stop', (req, res) => {
  const stopped = runner.stopRun(req.params.runId);
  res.json({ ok: stopped });
});

app.post('/api/runs/:runId/rerun-failed', (req, res) => {
  const oldRun = runner.getLiveRun(req.params.runId);
  if (!oldRun) {
    res.status(404).json({ error: '原运行记录不存在' });
    return;
  }
  const ws = getWorkspace(oldRun.workspaceId);
  if (!ws) {
    res.status(404).json({ error: '所属工作区不存在' });
    return;
  }
  const failedTargets = oldRun.cases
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
  try {
    const run = runner.startRun(ws, {
      ...oldRun.options,
      targets: failedTargets,
      label: `重跑失败 (${failedTargets.length} 条)`,
    });
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({ run, queuePosition });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/resume', (req, res) => {
  const oldRun = runner.getLiveRun(req.params.runId);
  if (!oldRun) {
    res.status(404).json({ error: '原运行记录不存在' });
    return;
  }
  if (oldRun.status === 'running' || oldRun.status === 'queued') {
    res.status(409).json({ error: '该任务当前仍在执行或排队中，无需续跑。' });
    return;
  }
  const ws = getWorkspace(oldRun.workspaceId);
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

  // Prefer business cases when any exist (Playwright automatically runs setup project dependencies)
  const bizUnfinished = unfinished.filter((c) => !isSetupCase(c));
  const selected = bizUnfinished.length > 0 ? bizUnfinished : unfinished;

  const remainingTargets = selected.map((c) => ({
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

  try {
    const run = runner.startRun(ws, {
      ...oldRun.options,
      targets: remainingTargets,
      label: includeFailed
        ? `续跑剩余+失败 (${remainingTargets.length} 条)`
        : `续跑剩余 (${remainingTargets.length} 条)`,
    });
    const queuePosition = runner.getQueuePosition(ws.id, run.id);
    res.status(201).json({ run, queuePosition, resumedCount: remainingTargets.length });
  } catch (err) {
    res.status(409).json({ error: (err as Error).message });
  }
});

app.post('/api/runs/:runId/open-trace', (req, res) => {
  const run = runner.getLiveRun(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = getWorkspace(run.workspaceId);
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

// Serve run artifacts (screenshots, etc.)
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

// Locate Playwright's built-in Trace Viewer bundle from any registered workspace (including Monorepo roots)
function findPlaywrightTraceViewerDir(preferredWorkspaceRoot?: string): string | null {
  if (preferredWorkspaceRoot) {
    const found = findPlaywrightTraceViewerInHierarchy(preferredWorkspaceRoot);
    if (found) return found;
  }
  for (const ws of listWorkspaces()) {
    const found = findPlaywrightTraceViewerInHierarchy(ws.rootPath);
    if (found) return found;
  }
  return null;
}

// Serve virtual double-buffered zero-flash DOM snapshot host inside /pw-trace/ SW scope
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

app.get('/pw-trace/{*filePath}', (req, res) => {
  const viewerDir = findPlaywrightTraceViewerDir();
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

// On-demand full chronological API request/response replay data from trace.zip
app.get('/api/runs/:runId/api-calls', (req, res) => {
  const run = runner.getLiveRun(req.params.runId) || getRunRecord(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const caseId = typeof req.query.caseId === 'string' && req.query.caseId.trim()
    ? req.query.caseId.trim()
    : undefined;
  const includeSetup = req.query.includeSetup === '1' || req.query.includeSetup === 'true';
  try {
    res.json(extractRunApiCalls(run, { caseId, includeSetup }));
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

// On-demand screencast timeline frames + DOM snapshots from trace.zip
app.get('/api/runs/:runId/trace-frames/:caseId', (req, res) => {
  const run = runner.getLiveRun(req.params.runId) || getRunRecord(req.params.runId);
  if (!run) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = getWorkspace(run.workspaceId);
  const hasDomViewer = Boolean(findPlaywrightTraceViewerDir(ws?.rootPath));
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

app.get('/api/runs/:runId/trace-zip/:caseId', (req, res) => {
  const run = runner.getLiveRun(req.params.runId) || getRunRecord(req.params.runId);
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

app.get('/api/runs/:runId/trace-frame/:caseId/:sha1', (req, res) => {
  const run = runner.getLiveRun(req.params.runId) || getRunRecord(req.params.runId);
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

// Export single-file Chinese HTML / Markdown reports
app.get('/api/runs/:runId/export/html', async (req, res) => {
  const rawRun = getRunRecord(req.params.runId) || runner.getLiveRun(req.params.runId);
  if (!rawRun) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = getWorkspace(rawRun.workspaceId);
  const run = ws ? enrichRunWithBusinessDocs(rawRun, ws.rootPath) : rawRun;
  const localBaseUrl = `http://127.0.0.1:${PORT}`;
  const html = await exportRunAsHtml(run, {
    workspaceRoot: ws?.rootPath,
    localBaseUrl,
  });
  const fileName = `test-report-${run.id}.html`;
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(html);
});

app.get('/api/runs/:runId/export/markdown', (req, res) => {
  const rawRun = getRunRecord(req.params.runId) || runner.getLiveRun(req.params.runId);
  if (!rawRun) {
    res.status(404).json({ error: '运行记录不存在' });
    return;
  }
  const ws = getWorkspace(rawRun.workspaceId);
  const run = ws ? enrichRunWithBusinessDocs(rawRun, ws.rootPath) : rawRun;
  const md = exportRunAsMarkdown(run);
  const fileName = `test-report-${run.id}.md`;
  res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
  res.send(md);
});

// Serve built frontend static assets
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

server.listen(PORT, HOST, () => {
  console.log('==================================================');
  console.log(`  AI Test Studio 已启动`);
  console.log(`  本机访问: http://127.0.0.1:${PORT}`);
  if (HOST === '0.0.0.0') {
    for (const ip of getLanIps()) {
      console.log(`  局域网访问: http://${ip}:${PORT}`);
    }
  }
  console.log('==================================================');
});
