import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type {
  AuthUser,
  RunListItem,
  TestPreset,
  TestRunRecord,
  Workspace,
  WorkspaceEnvVar,
  WorkspaceScanResult,
} from '../shared/types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
function resolveStudioRoot(): string {
  let cur = __dirname;
  for (let i = 0; i < 4; i += 1) {
    if (
      fs.existsSync(path.join(cur, 'package.json')) &&
      fs.existsSync(path.join(cur, 'reporter'))
    ) {
      return cur;
    }
    cur = path.resolve(cur, '..');
  }
  return process.cwd();
}
export const STUDIO_ROOT = resolveStudioRoot();
export const DATA_DIR = process.env.STUDIO_DATA_DIR
  ? path.resolve(process.env.STUDIO_DATA_DIR)
  : path.join(STUDIO_ROOT, 'data');
export const RUNS_DIR = path.join(DATA_DIR, 'runs');
const DB_PATH = path.join(DATA_DIR, 'studio.db');

fs.mkdirSync(RUNS_DIR, { recursive: true });

export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS workspaces (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    root_path TEXT NOT NULL,
    config_file TEXT NOT NULL,
    env_file TEXT NOT NULL DEFAULT '',
    env_vars_json TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    last_scanned_at TEXT
  );

  CREATE TABLE IF NOT EXISTS workspace_scans (
    workspace_id TEXT PRIMARY KEY,
    scan_json TEXT NOT NULL,
    scanned_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS test_runs (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    workspace_name TEXT NOT NULL,
    config_file TEXT NOT NULL,
    status TEXT NOT NULL,
    started_at TEXT NOT NULL,
    finished_at TEXT,
    duration_ms INTEGER NOT NULL DEFAULT 0,
    total INTEGER NOT NULL DEFAULT 0,
    passed INTEGER NOT NULL DEFAULT 0,
    failed INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    pass_rate REAL NOT NULL DEFAULT 0,
    new_failures INTEGER NOT NULL DEFAULT 0,
    label TEXT,
    run_json TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_runs_workspace_started
    ON test_runs(workspace_id, started_at DESC);

  CREATE TABLE IF NOT EXISTS test_presets (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    case_keys_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (workspace_id) REFERENCES workspaces(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_presets_workspace
    ON test_presets(workspace_id, updated_at DESC);

  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    username TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'admin',
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    is_default_password INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user
    ON sessions(user_id);
`);

// Safe incremental migration for existing studio.db databases
function ensureWorkspaceEnvColumns(): void {
  const cols = db.prepare('PRAGMA table_info(workspaces)').all() as Array<{ name: string }>;
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('env_file')) {
    db.exec("ALTER TABLE workspaces ADD COLUMN env_file TEXT NOT NULL DEFAULT ''");
  }
  if (!names.has('env_vars_json')) {
    db.exec("ALTER TABLE workspaces ADD COLUMN env_vars_json TEXT NOT NULL DEFAULT '[]'");
  }
}

ensureWorkspaceEnvColumns();

function parseStoredEnvVars(raw: unknown): WorkspaceEnvVar[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? (parsed as WorkspaceEnvVar[]) : [];
  } catch {
    return [];
  }
}

function mapWorkspaceRow(row: Record<string, unknown>): Workspace {
  return {
    id: String(row.id),
    name: String(row.name),
    rootPath: String(row.root_path),
    configFile: String(row.config_file),
    envFile: row.env_file ? String(row.env_file) : '',
    envVars: parseStoredEnvVars(row.env_vars_json),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    lastScannedAt: row.last_scanned_at ? String(row.last_scanned_at) : null,
  };
}

export function listWorkspaces(): Workspace[] {
  const rows = db
    .prepare('SELECT * FROM workspaces ORDER BY updated_at DESC, created_at DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapWorkspaceRow);
}

export function getWorkspace(id: string): Workspace | null {
  const row = db
    .prepare('SELECT * FROM workspaces WHERE id = ?')
    .get(id) as Record<string, unknown> | undefined;
  return row ? mapWorkspaceRow(row) : null;
}

export function createWorkspace(ws: Workspace): Workspace {
  const normalized: Workspace = {
    ...ws,
    envFile: ws.envFile ?? '',
    envVars: ws.envVars ?? [],
  };
  db.prepare(`
    INSERT INTO workspaces (
      id, name, root_path, config_file, env_file, env_vars_json,
      created_at, updated_at, last_scanned_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    normalized.id,
    normalized.name,
    normalized.rootPath,
    normalized.configFile,
    normalized.envFile ?? '',
    JSON.stringify(normalized.envVars ?? []),
    normalized.createdAt,
    normalized.updatedAt,
    normalized.lastScannedAt
  );
  return normalized;
}

export function updateWorkspace(
  id: string,
  patch: Partial<Pick<Workspace, 'name' | 'configFile' | 'envFile' | 'envVars' | 'lastScannedAt'>>
): Workspace | null {
  const current = getWorkspace(id);
  if (!current) return null;
  const now = new Date().toISOString();
  const next: Workspace = {
    ...current,
    ...patch,
    envFile: patch.envFile !== undefined ? patch.envFile : (current.envFile ?? ''),
    envVars: patch.envVars !== undefined ? patch.envVars : (current.envVars ?? []),
    updatedAt: now,
  };
  db.prepare(`
    UPDATE workspaces
    SET name = ?, config_file = ?, env_file = ?, env_vars_json = ?, updated_at = ?, last_scanned_at = ?
    WHERE id = ?
  `).run(
    next.name,
    next.configFile,
    next.envFile ?? '',
    JSON.stringify(next.envVars ?? []),
    next.updatedAt,
    next.lastScannedAt,
    id
  );
  return next;
}

export function deleteWorkspace(id: string): boolean {
  const res = db.prepare('DELETE FROM workspaces WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function saveWorkspaceScan(scan: WorkspaceScanResult): void {
  db.prepare(`
    INSERT INTO workspace_scans (workspace_id, scan_json, scanned_at)
    VALUES (?, ?, ?)
    ON CONFLICT(workspace_id) DO UPDATE SET
      scan_json = excluded.scan_json,
      scanned_at = excluded.scanned_at
  `).run(scan.workspaceId, JSON.stringify(scan), scan.scannedAt);
  updateWorkspace(scan.workspaceId, { lastScannedAt: scan.scannedAt });
}

export function getWorkspaceScan(workspaceId: string): WorkspaceScanResult | null {
  const row = db
    .prepare('SELECT scan_json FROM workspace_scans WHERE workspace_id = ?')
    .get(workspaceId) as { scan_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.scan_json) as WorkspaceScanResult;
  } catch {
    return null;
  }
}

export function saveRunRecord(run: TestRunRecord): void {
  db.prepare(`
    INSERT INTO test_runs (
      id, workspace_id, workspace_name, config_file, status,
      started_at, finished_at, duration_ms,
      total, passed, failed, skipped, pass_rate, new_failures, label, run_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      status = excluded.status,
      finished_at = excluded.finished_at,
      duration_ms = excluded.duration_ms,
      total = excluded.total,
      passed = excluded.passed,
      failed = excluded.failed,
      skipped = excluded.skipped,
      pass_rate = excluded.pass_rate,
      new_failures = excluded.new_failures,
      label = excluded.label,
      run_json = excluded.run_json
  `).run(
    run.id,
    run.workspaceId,
    run.workspaceName,
    run.configFile,
    run.status,
    run.startedAt,
    run.finishedAt,
    run.durationMs,
    run.summary.total,
    run.summary.passed,
    run.summary.failed,
    run.summary.skipped,
    run.summary.passRate,
    run.summary.newFailures,
    run.options.label ?? null,
    JSON.stringify(run)
  );
}

export function getRunRecord(runId: string): TestRunRecord | null {
  const row = db
    .prepare('SELECT run_json FROM test_runs WHERE id = ?')
    .get(runId) as { run_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.run_json) as TestRunRecord;
  } catch {
    return null;
  }
}

export function listRuns(workspaceId?: string, limit = 30): RunListItem[] {
  const sql = workspaceId
    ? `SELECT id, workspace_id, workspace_name, config_file, status, started_at, finished_at,
              duration_ms, total, passed, failed, skipped, pass_rate, new_failures, label
       FROM test_runs
       WHERE workspace_id = ?
       ORDER BY started_at DESC
       LIMIT ?`
    : `SELECT id, workspace_id, workspace_name, config_file, status, started_at, finished_at,
              duration_ms, total, passed, failed, skipped, pass_rate, new_failures, label
       FROM test_runs
       ORDER BY started_at DESC
       LIMIT ?`;

  const rows = (
    workspaceId ? db.prepare(sql).all(workspaceId, limit) : db.prepare(sql).all(limit)
  ) as Record<string, unknown>[];

  return rows.map((r) => ({
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    workspaceName: String(r.workspace_name),
    configFile: String(r.config_file),
    status: String(r.status) as RunListItem['status'],
    startedAt: String(r.started_at),
    finishedAt: r.finished_at ? String(r.finished_at) : null,
    durationMs: Number(r.duration_ms || 0),
    total: Number(r.total || 0),
    passed: Number(r.passed || 0),
    failed: Number(r.failed || 0),
    skipped: Number(r.skipped || 0),
    passRate: Number(r.pass_rate || 0),
    newFailures: Number(r.new_failures || 0),
    label: r.label ? String(r.label) : undefined,
  }));
}

export function getPreviousCompletedRun(
  workspaceId: string,
  excludeRunId: string
): TestRunRecord | null {
  const row = db
    .prepare(`
      SELECT run_json FROM test_runs
      WHERE workspace_id = ? AND id != ? AND status NOT IN ('running', 'queued')
      ORDER BY started_at DESC
      LIMIT 1
    `)
    .get(workspaceId, excludeRunId) as { run_json: string } | undefined;
  if (!row) return null;
  try {
    return JSON.parse(row.run_json) as TestRunRecord;
  } catch {
    return null;
  }
}

export function markStaleRunningRunsAsStopped(): void {
  const rows = db
    .prepare("SELECT id, run_json FROM test_runs WHERE status IN ('running', 'queued')")
    .all() as { id: string; run_json: string }[];
  const now = new Date().toISOString();
  for (const row of rows) {
    try {
      const rec = JSON.parse(row.run_json) as TestRunRecord;
      rec.status = 'stopped';
      rec.finishedAt = now;
      for (const c of rec.cases || []) {
        if (c.status === 'running') {
          c.status = 'interrupted';
        }
      }
      saveRunRecord(rec);
    } catch {
      db.prepare("UPDATE test_runs SET status = 'stopped', finished_at = ? WHERE id = ?").run(
        now,
        row.id
      );
    }
  }
}

export function listPresets(workspaceId: string): TestPreset[] {
  const rows = db
    .prepare('SELECT * FROM test_presets WHERE workspace_id = ? ORDER BY updated_at DESC')
    .all(workspaceId) as Record<string, unknown>[];
  return rows.map((r) => {
    let caseKeys: string[] = [];
    try {
      caseKeys = JSON.parse(String(r.case_keys_json || '[]')) as string[];
    } catch {
      caseKeys = [];
    }
    return {
      id: String(r.id),
      workspaceId: String(r.workspace_id),
      name: String(r.name),
      description: String(r.description || ''),
      caseKeys,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  });
}

export function createPreset(preset: TestPreset): TestPreset {
  db.prepare(`
    INSERT INTO test_presets (id, workspace_id, name, description, case_keys_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    preset.id,
    preset.workspaceId,
    preset.name,
    preset.description,
    JSON.stringify(preset.caseKeys),
    preset.createdAt,
    preset.updatedAt
  );
  return preset;
}

export function deletePreset(id: string): boolean {
  const res = db.prepare('DELETE FROM test_presets WHERE id = ?').run(id);
  return Number(res.changes) > 0;
}

export function updateRunLabel(runId: string, label: string): boolean {
  const rec = getRunRecord(runId);
  if (!rec) return false;
  const trimmed = label.trim();
  rec.options = { ...rec.options, label: trimmed || undefined };
  db.prepare('UPDATE test_runs SET label = ?, run_json = ? WHERE id = ?').run(
    trimmed || null,
    JSON.stringify(rec),
    runId
  );
  return true;
}

export function deleteRunRecord(runId: string): boolean {
  const res = db.prepare('DELETE FROM test_runs WHERE id = ?').run(runId);
  if (Number(res.changes) > 0) {
    const safeId = path.basename(runId);
    const runDir = path.join(RUNS_DIR, safeId);
    try {
      if (fs.existsSync(runDir)) {
        fs.rmSync(runDir, { recursive: true, force: true });
      }
    } catch {
      // ignore disk cleanup failures
    }
    return true;
  }
  return false;
}

// ============================================================
// Auth Users & Persistent Sessions
// ============================================================

const DEFAULT_ADMIN_USER = (process.env.STUDIO_ADMIN_USER || 'admin').trim() || 'admin';
const DEFAULT_ADMIN_PASSWORD = process.env.STUDIO_ADMIN_PASSWORD || 'admin123';

function hashPassword(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex');
}

function verifyPasswordHash(password: string, salt: string, expectedHex: string): boolean {
  try {
    const actual = Buffer.from(hashPassword(password, salt), 'hex');
    const expected = Buffer.from(expectedHex, 'hex');
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function mapUserRow(row: Record<string, unknown>): AuthUser {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name || row.username),
    role: row.role === 'member' ? 'member' : 'admin',
    createdAt: String(row.created_at),
  };
}

export function ensureDefaultAdminUser(): void {
  const row = db.prepare('SELECT COUNT(*) as cnt FROM users').get() as { cnt: number };
  if (Number(row?.cnt || 0) > 0) return;
  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(DEFAULT_ADMIN_PASSWORD, salt);
  db.prepare(`
    INSERT INTO users (id, username, display_name, role, password_hash, salt, is_default_password, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    `usr-${crypto.randomBytes(4).toString('hex')}`,
    DEFAULT_ADMIN_USER,
    '管理员',
    'admin',
    passwordHash,
    salt,
    process.env.STUDIO_ADMIN_PASSWORD ? 0 : 1,
    now,
    now
  );
}

ensureDefaultAdminUser();

export function isUsingDefaultAdminAccount(): { usingDefaultAdmin: boolean; defaultUsername: string } {
  const row = db
    .prepare('SELECT username, is_default_password FROM users WHERE username = ?')
    .get(DEFAULT_ADMIN_USER) as { username: string; is_default_password: number } | undefined;
  return {
    usingDefaultAdmin: Boolean(row && Number(row.is_default_password) === 1),
    defaultUsername: DEFAULT_ADMIN_USER,
  };
}

export function authenticateUser(username: string, password: string): AuthUser | null {
  const clean = (username || '').trim();
  if (!clean || !password) return null;
  const row = db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(clean) as Record<string, unknown> | undefined;
  if (!row) return null;
  const ok = verifyPasswordHash(password, String(row.salt), String(row.password_hash));
  return ok ? mapUserRow(row) : null;
}

export function updateUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): { ok: boolean; error?: string } {
  const row = db
    .prepare('SELECT * FROM users WHERE id = ?')
    .get(userId) as Record<string, unknown> | undefined;
  if (!row) return { ok: false, error: '用户不存在' };
  if (!verifyPasswordHash(currentPassword, String(row.salt), String(row.password_hash))) {
    return { ok: false, error: '当前密码不正确' };
  }
  if (!newPassword || newPassword.length < 6) {
    return { ok: false, error: '新密码长度至少需要 6 位' };
  }
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(newPassword, salt);
  const now = new Date().toISOString();
  db.prepare(`
    UPDATE users
    SET password_hash = ?, salt = ?, is_default_password = 0, updated_at = ?
    WHERE id = ?
  `).run(passwordHash, salt, now, userId);
  return { ok: true };
}

export function createSession(userId: string, ttlDays = 7): { token: string; expiresAt: string } {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + Math.max(1, ttlDays) * 24 * 60 * 60 * 1000);
  db.prepare(`
    INSERT INTO sessions (token, user_id, expires_at, created_at)
    VALUES (?, ?, ?, ?)
  `).run(token, userId, expires.toISOString(), now.toISOString());
  // Opportunistic cleanup of expired sessions
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(now.toISOString());
  return { token, expiresAt: expires.toISOString() };
}

export function getSessionUser(token: string | null | undefined): AuthUser | null {
  if (!token) return null;
  const row = db
    .prepare(`
      SELECT u.*, s.expires_at
      FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token = ?
    `)
    .get(token) as Record<string, unknown> | undefined;
  if (!row) return null;
  if (new Date(String(row.expires_at)).getTime() <= Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
    return null;
  }
  return mapUserRow(row);
}

export function deleteSession(token: string | null | undefined): void {
  if (!token) return;
  db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}
