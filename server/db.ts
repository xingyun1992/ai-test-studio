import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import mysql, { type Pool, type ResultSetHeader, type RowDataPacket } from 'mysql2/promise';
import { parseDotEnvText } from '../shared/env-utils.js';
import type {
  ApiTokenItem,
  AuthUser,
  NotificationWebhook,
  RetentionPolicy,
  RunListItem,
  ScheduledJob,
  SystemDbInfo,
  TestPreset,
  TestRunRecord,
  TriggerSource,
  Workspace,
  WorkspaceEnvProfile,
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

// Auto-load <STUDIO_ROOT>/.env if present (host process.env takes precedence)
function loadStudioDotEnv(): void {
  const candidates = [path.join(STUDIO_ROOT, '.env'), path.join(STUDIO_ROOT, '.env.local')];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const vars = parseDotEnvText(fs.readFileSync(file, 'utf8'));
      for (const item of vars) {
        if (item.enabled && item.key && process.env[item.key] === undefined) {
          process.env[item.key] = item.value;
        }
      }
    } catch {
      // ignore malformed local .env
    }
  }
}

loadStudioDotEnv();

export const DATA_DIR = process.env.STUDIO_DATA_DIR
  ? path.resolve(process.env.STUDIO_DATA_DIR)
  : path.join(STUDIO_ROOT, 'data');
export const RUNS_DIR = path.join(DATA_DIR, 'runs');
fs.mkdirSync(RUNS_DIR, { recursive: true });

interface MysqlConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  connectionLimit: number;
}

function resolveMysqlConfig(): MysqlConfig {
  const urlRaw = (process.env.MYSQL_URL || process.env.DATABASE_URL || '').trim();
  if (urlRaw) {
    const parsed = new URL(urlRaw);
    return {
      host: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port || 3306),
      user: decodeURIComponent(parsed.username || 'root'),
      password: decodeURIComponent(parsed.password || ''),
      database: parsed.pathname.replace(/^\/+/, '') || 'ai_test_studio',
      connectionLimit: Math.max(2, Number(process.env.MYSQL_POOL_LIMIT || 10)),
    };
  }
  return {
    host: (process.env.MYSQL_HOST || '127.0.0.1').trim(),
    port: Number(process.env.MYSQL_PORT || 3306),
    user: (process.env.MYSQL_USER || 'root').trim(),
    password: process.env.MYSQL_PASSWORD ?? '',
    database: (process.env.MYSQL_DATABASE || 'ai_test_studio').trim() || 'ai_test_studio',
    connectionLimit: Math.max(2, Number(process.env.MYSQL_POOL_LIMIT || 10)),
  };
}

let pool: Pool | null = null;
let activeConfig: MysqlConfig = resolveMysqlConfig();

export function getPool(): Pool {
  if (!pool) {
    throw new Error('MySQL 数据库尚未初始化，请先调用 initDatabase()。');
  }
  return pool;
}

export async function getDbInfo(): Promise<SystemDbInfo> {
  let connected = false;
  if (pool) {
    try {
      await pool.query('SELECT 1');
      connected = true;
    } catch {
      connected = false;
    }
  }
  return {
    engine: 'mysql',
    host: activeConfig.host,
    port: activeConfig.port,
    database: activeConfig.database,
    connected,
  };
}

function escapeMysqlIdent(name: string): string {
  return `\`${name.replace(/`/g, '``')}\``;
}

async function ensureColumn(
  p: Pool,
  table: string,
  column: string,
  definitionSql: string
): Promise<void> {
  const [rows] = await p.query<RowDataPacket[]>(
    `SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
    [table, column]
  );
  if (rows.length === 0) {
    await p.query(`ALTER TABLE ${escapeMysqlIdent(table)} ADD COLUMN ${definitionSql}`);
  }
}

export async function initDatabase(): Promise<void> {
  activeConfig = resolveMysqlConfig();

  // 1. Ensure target database exists
  const bootstrapConn = await mysql.createConnection({
    host: activeConfig.host,
    port: activeConfig.port,
    user: activeConfig.user,
    password: activeConfig.password,
    connectTimeout: 10000,
  });
  try {
    await bootstrapConn.query(
      `CREATE DATABASE IF NOT EXISTS ${escapeMysqlIdent(activeConfig.database)}
       CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await bootstrapConn.end();
  }

  // 2. Create connection pool
  pool = mysql.createPool({
    host: activeConfig.host,
    port: activeConfig.port,
    user: activeConfig.user,
    password: activeConfig.password,
    database: activeConfig.database,
    charset: 'utf8mb4',
    waitForConnections: true,
    connectionLimit: activeConfig.connectionLimit,
    queueLimit: 0,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10000,
  });

  // 3. Create tables idempotently
  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspaces (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(255) NOT NULL,
      root_path VARCHAR(1024) NOT NULL,
      config_file VARCHAR(255) NOT NULL,
      env_file VARCHAR(255) NOT NULL DEFAULT '',
      env_vars_json MEDIUMTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      last_scanned_at VARCHAR(40) NULL,
      INDEX idx_workspaces_updated (updated_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspace_env_profiles (
      id VARCHAR(64) PRIMARY KEY,
      workspace_id VARCHAR(64) NOT NULL,
      name VARCHAR(128) NOT NULL,
      description VARCHAR(512) NOT NULL DEFAULT '',
      env_file VARCHAR(255) NOT NULL DEFAULT '',
      env_vars_json MEDIUMTEXT NOT NULL,
      is_default TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_env_profiles_ws (workspace_id, updated_at),
      CONSTRAINT fk_env_profiles_ws FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS workspace_scans (
      workspace_id VARCHAR(64) PRIMARY KEY,
      scan_json LONGTEXT NOT NULL,
      scanned_at VARCHAR(40) NOT NULL,
      CONSTRAINT fk_scans_ws FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS test_runs (
      id VARCHAR(64) PRIMARY KEY,
      workspace_id VARCHAR(64) NOT NULL,
      workspace_name VARCHAR(255) NOT NULL,
      config_file VARCHAR(255) NOT NULL,
      status VARCHAR(32) NOT NULL,
      started_at VARCHAR(40) NOT NULL,
      finished_at VARCHAR(40) NULL,
      duration_ms BIGINT NOT NULL DEFAULT 0,
      total INT NOT NULL DEFAULT 0,
      passed INT NOT NULL DEFAULT 0,
      failed INT NOT NULL DEFAULT 0,
      skipped INT NOT NULL DEFAULT 0,
      pass_rate DOUBLE NOT NULL DEFAULT 0,
      new_failures INT NOT NULL DEFAULT 0,
      label VARCHAR(255) NULL,
      env_profile_id VARCHAR(64) NULL,
      env_profile_name VARCHAR(128) NULL,
      triggered_by VARCHAR(128) NULL,
      trigger_source VARCHAR(32) NULL,
      artifacts_cleaned_at VARCHAR(40) NULL,
      run_json LONGTEXT NOT NULL,
      INDEX idx_runs_ws_started (workspace_id, started_at),
      INDEX idx_runs_status_started (status, started_at),
      INDEX idx_runs_started (started_at),
      CONSTRAINT fk_runs_ws FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS test_presets (
      id VARCHAR(64) PRIMARY KEY,
      workspace_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      description VARCHAR(512) NOT NULL DEFAULT '',
      case_keys_json MEDIUMTEXT NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_presets_ws (workspace_id, updated_at),
      CONSTRAINT fk_presets_ws FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id VARCHAR(64) PRIMARY KEY,
      username VARCHAR(128) NOT NULL UNIQUE,
      display_name VARCHAR(128) NOT NULL,
      role VARCHAR(32) NOT NULL DEFAULT 'admin',
      disabled TINYINT(1) NOT NULL DEFAULT 0,
      password_hash VARCHAR(256) NOT NULL,
      salt VARCHAR(64) NOT NULL,
      is_default_password TINYINT(1) NOT NULL DEFAULT 0,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sessions (
      token VARCHAR(128) PRIMARY KEY,
      user_id VARCHAR(64) NOT NULL,
      expires_at VARCHAR(40) NOT NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_sessions_user (user_id),
      CONSTRAINT fk_sessions_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notification_webhooks (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(128) NOT NULL,
      provider VARCHAR(32) NOT NULL,
      url VARCHAR(1024) NOT NULL,
      secret VARCHAR(255) NOT NULL DEFAULT '',
      notify_on VARCHAR(32) NOT NULL DEFAULT 'failed',
      enabled TINYINT(1) NOT NULL DEFAULT 1,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS scheduled_jobs (
      id VARCHAR(64) PRIMARY KEY,
      workspace_id VARCHAR(64) NOT NULL,
      name VARCHAR(255) NOT NULL,
      cron_expr VARCHAR(64) NOT NULL,
      preset_id VARCHAR(64) NOT NULL,
      env_profile_id VARCHAR(64) NULL,
      headed TINYINT(1) NOT NULL DEFAULT 0,
      workers INT NULL,
      retries INT NULL,
      trace_mode VARCHAR(32) NOT NULL DEFAULT 'retain-on-failure',
      enabled TINYINT(1) NOT NULL DEFAULT 1,
      webhook_id VARCHAR(64) NULL,
      last_run_at VARCHAR(40) NULL,
      last_run_id VARCHAR(64) NULL,
      last_status VARCHAR(32) NULL,
      next_run_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL,
      updated_at VARCHAR(40) NOT NULL,
      INDEX idx_sched_ws (workspace_id),
      CONSTRAINT fk_sched_ws FOREIGN KEY (workspace_id)
        REFERENCES workspaces(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS system_settings (
      key_name VARCHAR(128) PRIMARY KEY,
      value_json MEDIUMTEXT NOT NULL,
      updated_at VARCHAR(40) NOT NULL
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS api_tokens (
      id VARCHAR(64) PRIMARY KEY,
      name VARCHAR(128) NOT NULL,
      token_prefix VARCHAR(24) NOT NULL,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      user_id VARCHAR(64) NOT NULL,
      last_used_at VARCHAR(40) NULL,
      created_at VARCHAR(40) NOT NULL,
      INDEX idx_api_tokens_user (user_id),
      CONSTRAINT fk_api_tokens_user FOREIGN KEY (user_id)
        REFERENCES users(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // Safe incremental columns for older schemas
  await ensureColumn(pool, 'test_runs', 'env_profile_id', 'env_profile_id VARCHAR(64) NULL');
  await ensureColumn(pool, 'test_runs', 'env_profile_name', 'env_profile_name VARCHAR(128) NULL');
  await ensureColumn(pool, 'test_runs', 'triggered_by', 'triggered_by VARCHAR(128) NULL');
  await ensureColumn(pool, 'test_runs', 'trigger_source', 'trigger_source VARCHAR(32) NULL');
  await ensureColumn(pool, 'test_runs', 'artifacts_cleaned_at', 'artifacts_cleaned_at VARCHAR(40) NULL');
  await ensureColumn(pool, 'users', 'disabled', 'disabled TINYINT(1) NOT NULL DEFAULT 0');

  await ensureDefaultAdminUser();
  await markStaleRunningRunsAsStopped();
}

export async function closeDatabase(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
  }
}

function parseStoredEnvVars(raw: unknown): WorkspaceEnvVar[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(String(raw));
    return Array.isArray(parsed) ? (parsed as WorkspaceEnvVar[]) : [];
  } catch {
    return [];
  }
}

function mapWorkspaceRow(row: RowDataPacket): Workspace {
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

// ============================================================
// Workspaces CRUD
// ============================================================

export async function listWorkspaces(): Promise<Workspace[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM workspaces ORDER BY updated_at DESC, created_at DESC'
  );
  return rows.map(mapWorkspaceRow);
}

export async function getWorkspace(id: string): Promise<Workspace | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM workspaces WHERE id = ?',
    [id]
  );
  return rows[0] ? mapWorkspaceRow(rows[0]) : null;
}

export async function createWorkspace(ws: Workspace): Promise<Workspace> {
  const normalized: Workspace = {
    ...ws,
    envFile: ws.envFile ?? '',
    envVars: ws.envVars ?? [],
  };
  await getPool().query(
    `INSERT INTO workspaces (
      id, name, root_path, config_file, env_file, env_vars_json,
      created_at, updated_at, last_scanned_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      normalized.id,
      normalized.name,
      normalized.rootPath,
      normalized.configFile,
      normalized.envFile ?? '',
      JSON.stringify(normalized.envVars ?? []),
      normalized.createdAt,
      normalized.updatedAt,
      normalized.lastScannedAt,
    ]
  );
  return normalized;
}

export async function updateWorkspace(
  id: string,
  patch: Partial<Pick<Workspace, 'name' | 'configFile' | 'envFile' | 'envVars' | 'lastScannedAt'>>
): Promise<Workspace | null> {
  const current = await getWorkspace(id);
  if (!current) return null;
  const now = new Date().toISOString();
  const next: Workspace = {
    ...current,
    ...patch,
    envFile: patch.envFile !== undefined ? patch.envFile : (current.envFile ?? ''),
    envVars: patch.envVars !== undefined ? patch.envVars : (current.envVars ?? []),
    updatedAt: now,
  };
  await getPool().query(
    `UPDATE workspaces
     SET name = ?, config_file = ?, env_file = ?, env_vars_json = ?, updated_at = ?, last_scanned_at = ?
     WHERE id = ?`,
    [
      next.name,
      next.configFile,
      next.envFile ?? '',
      JSON.stringify(next.envVars ?? []),
      next.updatedAt,
      next.lastScannedAt,
      id,
    ]
  );
  return next;
}

export async function deleteWorkspace(id: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>('DELETE FROM workspaces WHERE id = ?', [id]);
  return res.affectedRows > 0;
}

// ============================================================
// Multi-Environment Profiles
// ============================================================

function mapEnvProfileRow(row: RowDataPacket): WorkspaceEnvProfile {
  return {
    id: String(row.id),
    workspaceId: String(row.workspace_id),
    name: String(row.name),
    description: String(row.description || ''),
    envFile: String(row.env_file || ''),
    envVars: parseStoredEnvVars(row.env_vars_json),
    isDefault: Boolean(Number(row.is_default)),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function listEnvProfiles(workspaceId: string): Promise<WorkspaceEnvProfile[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM workspace_env_profiles WHERE workspace_id = ? ORDER BY is_default DESC, updated_at DESC',
    [workspaceId]
  );
  return rows.map(mapEnvProfileRow);
}

export async function getEnvProfile(profileId: string): Promise<WorkspaceEnvProfile | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM workspace_env_profiles WHERE id = ?',
    [profileId]
  );
  return rows[0] ? mapEnvProfileRow(rows[0]) : null;
}

export async function createEnvProfile(profile: WorkspaceEnvProfile): Promise<WorkspaceEnvProfile> {
  if (profile.isDefault) {
    await getPool().query(
      'UPDATE workspace_env_profiles SET is_default = 0 WHERE workspace_id = ?',
      [profile.workspaceId]
    );
  }
  await getPool().query(
    `INSERT INTO workspace_env_profiles (
      id, workspace_id, name, description, env_file, env_vars_json, is_default, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      profile.id,
      profile.workspaceId,
      profile.name,
      profile.description,
      profile.envFile,
      JSON.stringify(profile.envVars || []),
      profile.isDefault ? 1 : 0,
      profile.createdAt,
      profile.updatedAt,
    ]
  );
  return profile;
}

export async function updateEnvProfile(
  profileId: string,
  patch: Partial<Pick<WorkspaceEnvProfile, 'name' | 'description' | 'envFile' | 'envVars' | 'isDefault'>>
): Promise<WorkspaceEnvProfile | null> {
  const current = await getEnvProfile(profileId);
  if (!current) return null;
  const now = new Date().toISOString();
  const next: WorkspaceEnvProfile = {
    ...current,
    ...patch,
    updatedAt: now,
  };
  if (next.isDefault) {
    await getPool().query(
      'UPDATE workspace_env_profiles SET is_default = 0 WHERE workspace_id = ? AND id != ?',
      [current.workspaceId, profileId]
    );
  }
  await getPool().query(
    `UPDATE workspace_env_profiles
     SET name = ?, description = ?, env_file = ?, env_vars_json = ?, is_default = ?, updated_at = ?
     WHERE id = ?`,
    [
      next.name,
      next.description,
      next.envFile,
      JSON.stringify(next.envVars || []),
      next.isDefault ? 1 : 0,
      next.updatedAt,
      profileId,
    ]
  );
  return next;
}

export async function deleteEnvProfile(profileId: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>(
    'DELETE FROM workspace_env_profiles WHERE id = ?',
    [profileId]
  );
  return res.affectedRows > 0;
}

// ============================================================
// Workspace Scans
// ============================================================

export async function saveWorkspaceScan(scan: WorkspaceScanResult): Promise<void> {
  await getPool().query(
    `INSERT INTO workspace_scans (workspace_id, scan_json, scanned_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       scan_json = VALUES(scan_json),
       scanned_at = VALUES(scanned_at)`,
    [scan.workspaceId, JSON.stringify(scan), scan.scannedAt]
  );
  await updateWorkspace(scan.workspaceId, { lastScannedAt: scan.scannedAt });
}

export async function getWorkspaceScan(workspaceId: string): Promise<WorkspaceScanResult | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT scan_json FROM workspace_scans WHERE workspace_id = ?',
    [workspaceId]
  );
  if (!rows[0]) return null;
  try {
    return JSON.parse(String(rows[0].scan_json)) as WorkspaceScanResult;
  } catch {
    return null;
  }
}

// ============================================================
// Test Runs
// ============================================================

export async function saveRunRecord(run: TestRunRecord): Promise<void> {
  await getPool().query(
    `INSERT INTO test_runs (
      id, workspace_id, workspace_name, config_file, status,
      started_at, finished_at, duration_ms,
      total, passed, failed, skipped, pass_rate, new_failures, label,
      env_profile_id, env_profile_name, triggered_by, trigger_source, artifacts_cleaned_at,
      run_json
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON DUPLICATE KEY UPDATE
      status = VALUES(status),
      finished_at = VALUES(finished_at),
      duration_ms = VALUES(duration_ms),
      total = VALUES(total),
      passed = VALUES(passed),
      failed = VALUES(failed),
      skipped = VALUES(skipped),
      pass_rate = VALUES(pass_rate),
      new_failures = VALUES(new_failures),
      label = VALUES(label),
      env_profile_id = VALUES(env_profile_id),
      env_profile_name = VALUES(env_profile_name),
      triggered_by = VALUES(triggered_by),
      trigger_source = VALUES(trigger_source),
      artifacts_cleaned_at = VALUES(artifacts_cleaned_at),
      run_json = VALUES(run_json)`,
    [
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
      run.envProfileId ?? run.options.envProfileId ?? null,
      run.envProfileName ?? run.options.envProfileName ?? null,
      run.triggeredBy ?? null,
      run.triggerSource ?? 'manual',
      run.artifactsCleanedAt ?? null,
      JSON.stringify(run),
    ]
  );
}

export async function getRunRecord(runId: string): Promise<TestRunRecord | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT run_json, artifacts_cleaned_at FROM test_runs WHERE id = ?',
    [runId]
  );
  if (!rows[0]) return null;
  try {
    const parsed = JSON.parse(String(rows[0].run_json)) as TestRunRecord;
    if (rows[0].artifacts_cleaned_at && !parsed.artifactsCleanedAt) {
      parsed.artifactsCleanedAt = String(rows[0].artifacts_cleaned_at);
    }
    return parsed;
  } catch {
    return null;
  }
}

function mapRunListRow(r: RowDataPacket): RunListItem {
  return {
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
    envProfileName: r.env_profile_name ? String(r.env_profile_name) : undefined,
    triggeredBy: r.triggered_by ? String(r.triggered_by) : undefined,
    triggerSource: r.trigger_source ? (String(r.trigger_source) as TriggerSource) : undefined,
    artifactsCleanedAt: r.artifacts_cleaned_at ? String(r.artifacts_cleaned_at) : null,
  };
}

export async function listRuns(workspaceId?: string, limit = 50): Promise<RunListItem[]> {
  const safeLimit = Math.max(1, Math.min(500, Number(limit) || 50));
  const cols = `id, workspace_id, workspace_name, config_file, status, started_at, finished_at,
    duration_ms, total, passed, failed, skipped, pass_rate, new_failures, label,
    env_profile_name, triggered_by, trigger_source, artifacts_cleaned_at`;
  const [rows] = workspaceId
    ? await getPool().query<RowDataPacket[]>(
        `SELECT ${cols} FROM test_runs WHERE workspace_id = ? ORDER BY started_at DESC LIMIT ?`,
        [workspaceId, safeLimit]
      )
    : await getPool().query<RowDataPacket[]>(
        `SELECT ${cols} FROM test_runs ORDER BY started_at DESC LIMIT ?`,
        [safeLimit]
      );
  return rows.map(mapRunListRow);
}

export async function listRecentCompletedRunRecords(
  workspaceId?: string,
  limit = 40
): Promise<TestRunRecord[]> {
  const safeLimit = Math.max(1, Math.min(100, Number(limit) || 40));
  const [rows] = workspaceId
    ? await getPool().query<RowDataPacket[]>(
        `SELECT run_json FROM test_runs
         WHERE workspace_id = ? AND status NOT IN ('running', 'queued')
         ORDER BY started_at DESC
         LIMIT ?`,
        [workspaceId, safeLimit]
      )
    : await getPool().query<RowDataPacket[]>(
        `SELECT run_json FROM test_runs
         WHERE status NOT IN ('running', 'queued')
         ORDER BY started_at DESC
         LIMIT ?`,
        [safeLimit]
      );
  const out: TestRunRecord[] = [];
  for (const r of rows) {
    try {
      out.push(JSON.parse(String(r.run_json)) as TestRunRecord);
    } catch {
      // skip corrupted JSON rows
    }
  }
  return out;
}

export async function getPreviousCompletedRun(
  workspaceId: string,
  excludeRunId: string
): Promise<TestRunRecord | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT run_json FROM test_runs
     WHERE workspace_id = ? AND id != ? AND status NOT IN ('running', 'queued')
     ORDER BY started_at DESC
     LIMIT 1`,
    [workspaceId, excludeRunId]
  );
  if (!rows[0]) return null;
  try {
    return JSON.parse(String(rows[0].run_json)) as TestRunRecord;
  } catch {
    return null;
  }
}

export async function markStaleRunningRunsAsStopped(): Promise<void> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    "SELECT id, run_json FROM test_runs WHERE status IN ('running', 'queued')"
  );
  const now = new Date().toISOString();
  for (const row of rows) {
    try {
      const rec = JSON.parse(String(row.run_json)) as TestRunRecord;
      rec.status = 'stopped';
      rec.finishedAt = now;
      for (const c of rec.cases || []) {
        if (c.status === 'running') {
          c.status = 'interrupted';
        }
      }
      await saveRunRecord(rec);
    } catch {
      await getPool().query(
        "UPDATE test_runs SET status = 'stopped', finished_at = ? WHERE id = ?",
        [now, String(row.id)]
      );
    }
  }
}

export async function updateRunLabel(runId: string, label: string): Promise<boolean> {
  const rec = await getRunRecord(runId);
  if (!rec) return false;
  const trimmed = label.trim();
  rec.options = { ...rec.options, label: trimmed || undefined };
  await getPool().query('UPDATE test_runs SET label = ?, run_json = ? WHERE id = ?', [
    trimmed || null,
    JSON.stringify(rec),
    runId,
  ]);
  return true;
}

export async function markRunArtifactsCleaned(runId: string, cleanedAt: string): Promise<void> {
  await getPool().query('UPDATE test_runs SET artifacts_cleaned_at = ? WHERE id = ?', [
    cleanedAt,
    runId,
  ]);
}

export async function deleteRunRecord(runId: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>('DELETE FROM test_runs WHERE id = ?', [
    runId,
  ]);
  if (res.affectedRows > 0) {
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
// Test Presets
// ============================================================

export async function listPresets(workspaceId: string): Promise<TestPreset[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM test_presets WHERE workspace_id = ? ORDER BY updated_at DESC',
    [workspaceId]
  );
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

export async function getPreset(presetId: string): Promise<TestPreset | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM test_presets WHERE id = ?',
    [presetId]
  );
  const r = rows[0];
  if (!r) return null;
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
}

export async function createPreset(preset: TestPreset): Promise<TestPreset> {
  await getPool().query(
    `INSERT INTO test_presets (id, workspace_id, name, description, case_keys_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      preset.id,
      preset.workspaceId,
      preset.name,
      preset.description,
      JSON.stringify(preset.caseKeys),
      preset.createdAt,
      preset.updatedAt,
    ]
  );
  return preset;
}

export async function deletePreset(id: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>('DELETE FROM test_presets WHERE id = ?', [
    id,
  ]);
  return res.affectedRows > 0;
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

function mapUserRow(row: RowDataPacket): AuthUser {
  return {
    id: String(row.id),
    username: String(row.username),
    displayName: String(row.display_name || row.username),
    role: row.role === 'member' ? 'member' : 'admin',
    disabled: Boolean(Number(row.disabled || 0)),
    createdAt: String(row.created_at),
  };
}

export async function ensureDefaultAdminUser(): Promise<void> {
  const [rows] = await getPool().query<RowDataPacket[]>('SELECT COUNT(*) AS cnt FROM users');
  if (Number(rows[0]?.cnt || 0) > 0) return;
  const now = new Date().toISOString();
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(DEFAULT_ADMIN_PASSWORD, salt);
  await getPool().query(
    `INSERT INTO users (id, username, display_name, role, disabled, password_hash, salt, is_default_password, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`,
    [
      `usr-${crypto.randomBytes(4).toString('hex')}`,
      DEFAULT_ADMIN_USER,
      '管理员',
      'admin',
      passwordHash,
      salt,
      process.env.STUDIO_ADMIN_PASSWORD ? 0 : 1,
      now,
      now,
    ]
  );
}

export async function isUsingDefaultAdminAccount(): Promise<{
  usingDefaultAdmin: boolean;
  defaultUsername: string;
}> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT username, is_default_password FROM users WHERE username = ?',
    [DEFAULT_ADMIN_USER]
  );
  const row = rows[0];
  return {
    usingDefaultAdmin: Boolean(row && Number(row.is_default_password) === 1),
    defaultUsername: DEFAULT_ADMIN_USER,
  };
}

export async function authenticateUser(username: string, password: string): Promise<AuthUser | null> {
  const clean = (username || '').trim();
  if (!clean || !password) return null;
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM users WHERE username = ?',
    [clean]
  );
  const row = rows[0];
  if (!row || Number(row.disabled || 0) === 1) return null;
  const ok = verifyPasswordHash(password, String(row.salt), String(row.password_hash));
  return ok ? mapUserRow(row) : null;
}

export async function listUsers(): Promise<AuthUser[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM users ORDER BY created_at ASC'
  );
  return rows.map(mapUserRow);
}

export async function createUser(input: {
  username: string;
  displayName: string;
  password: string;
  role: 'admin' | 'member';
}): Promise<AuthUser> {
  const cleanUsername = input.username.trim();
  if (!/^[A-Za-z0-9_.-]{3,32}$/.test(cleanUsername)) {
    throw new Error('账号需为 3~32 位字母、数字、下划线或点号');
  }
  if (!input.password || input.password.length < 6) {
    throw new Error('密码长度至少需要 6 位');
  }
  const [existing] = await getPool().query<RowDataPacket[]>(
    'SELECT id FROM users WHERE username = ?',
    [cleanUsername]
  );
  if (existing.length > 0) {
    throw new Error(`账号「${cleanUsername}」已存在`);
  }
  const now = new Date().toISOString();
  const id = `usr-${crypto.randomBytes(4).toString('hex')}`;
  const salt = crypto.randomBytes(16).toString('hex');
  const passwordHash = hashPassword(input.password, salt);
  const displayName = (input.displayName || cleanUsername).trim();
  const role = input.role === 'admin' ? 'admin' : 'member';
  await getPool().query(
    `INSERT INTO users (id, username, display_name, role, disabled, password_hash, salt, is_default_password, created_at, updated_at)
     VALUES (?, ?, ?, ?, 0, ?, ?, 0, ?, ?)`,
    [id, cleanUsername, displayName, role, passwordHash, salt, now, now]
  );
  return { id, username: cleanUsername, displayName, role, disabled: false, createdAt: now };
}

export async function updateUser(
  userId: string,
  patch: {
    displayName?: string;
    role?: 'admin' | 'member';
    disabled?: boolean;
    resetPassword?: string;
  }
): Promise<AuthUser | null> {
  const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM users WHERE id = ?', [
    userId,
  ]);
  const row = rows[0];
  if (!row) return null;
  const now = new Date().toISOString();
  const nextDisplayName =
    patch.displayName !== undefined ? patch.displayName.trim() || String(row.username) : String(row.display_name);
  const nextRole = patch.role !== undefined ? (patch.role === 'admin' ? 'admin' : 'member') : (row.role === 'member' ? 'member' : 'admin');
  const nextDisabled = patch.disabled !== undefined ? (patch.disabled ? 1 : 0) : Number(row.disabled || 0);

  if (patch.resetPassword !== undefined && patch.resetPassword.length > 0) {
    if (patch.resetPassword.length < 6) {
      throw new Error('重置密码长度至少需要 6 位');
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const passwordHash = hashPassword(patch.resetPassword, salt);
    await getPool().query(
      `UPDATE users SET display_name = ?, role = ?, disabled = ?, password_hash = ?, salt = ?, is_default_password = 0, updated_at = ? WHERE id = ?`,
      [nextDisplayName, nextRole, nextDisabled, passwordHash, salt, now, userId]
    );
  } else {
    await getPool().query(
      `UPDATE users SET display_name = ?, role = ?, disabled = ?, updated_at = ? WHERE id = ?`,
      [nextDisplayName, nextRole, nextDisabled, now, userId]
    );
  }

  if (nextDisabled === 1) {
    await getPool().query('DELETE FROM sessions WHERE user_id = ?', [userId]);
  }

  const [updated] = await getPool().query<RowDataPacket[]>('SELECT * FROM users WHERE id = ?', [
    userId,
  ]);
  return updated[0] ? mapUserRow(updated[0]) : null;
}

export async function deleteUser(userId: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>('DELETE FROM users WHERE id = ?', [userId]);
  return res.affectedRows > 0;
}

export async function updateUserPassword(
  userId: string,
  currentPassword: string,
  newPassword: string
): Promise<{ ok: boolean; error?: string }> {
  const [rows] = await getPool().query<RowDataPacket[]>('SELECT * FROM users WHERE id = ?', [
    userId,
  ]);
  const row = rows[0];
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
  await getPool().query(
    `UPDATE users SET password_hash = ?, salt = ?, is_default_password = 0, updated_at = ? WHERE id = ?`,
    [passwordHash, salt, now, userId]
  );
  return { ok: true };
}

export async function createSession(
  userId: string,
  ttlDays = 7
): Promise<{ token: string; expiresAt: string }> {
  const token = crypto.randomBytes(32).toString('hex');
  const now = new Date();
  const expires = new Date(now.getTime() + Math.max(1, ttlDays) * 24 * 60 * 60 * 1000);
  await getPool().query(
    `INSERT INTO sessions (token, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)`,
    [token, userId, expires.toISOString(), now.toISOString()]
  );
  await getPool().query('DELETE FROM sessions WHERE expires_at < ?', [now.toISOString()]);
  return { token, expiresAt: expires.toISOString() };
}

export async function getSessionUser(token: string | null | undefined): Promise<AuthUser | null> {
  if (!token) return null;
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT u.*, s.expires_at
     FROM sessions s
     JOIN users u ON u.id = s.user_id
     WHERE s.token = ?`,
    [token]
  );
  const row = rows[0];
  if (!row) return null;
  if (Number(row.disabled || 0) === 1 || new Date(String(row.expires_at)).getTime() <= Date.now()) {
    await getPool().query('DELETE FROM sessions WHERE token = ?', [token]);
    return null;
  }
  return mapUserRow(row);
}

export async function deleteSession(token: string | null | undefined): Promise<void> {
  if (!token) return;
  await getPool().query('DELETE FROM sessions WHERE token = ?', [token]);
}

// ============================================================
// Notification Webhooks
// ============================================================

function mapWebhookRow(r: RowDataPacket): NotificationWebhook {
  return {
    id: String(r.id),
    name: String(r.name),
    provider: String(r.provider) as NotificationWebhook['provider'],
    url: String(r.url),
    secret: r.secret ? String(r.secret) : '',
    notifyOn: r.notify_on === 'all' ? 'all' : 'failed',
    enabled: Boolean(Number(r.enabled)),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function listWebhooks(): Promise<NotificationWebhook[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM notification_webhooks ORDER BY created_at DESC'
  );
  return rows.map(mapWebhookRow);
}

export async function getWebhook(id: string): Promise<NotificationWebhook | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT * FROM notification_webhooks WHERE id = ?',
    [id]
  );
  return rows[0] ? mapWebhookRow(rows[0]) : null;
}

export async function createWebhook(wh: NotificationWebhook): Promise<NotificationWebhook> {
  await getPool().query(
    `INSERT INTO notification_webhooks (id, name, provider, url, secret, notify_on, enabled, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      wh.id,
      wh.name,
      wh.provider,
      wh.url,
      wh.secret || '',
      wh.notifyOn,
      wh.enabled ? 1 : 0,
      wh.createdAt,
      wh.updatedAt,
    ]
  );
  return wh;
}

export async function updateWebhook(
  id: string,
  patch: Partial<Pick<NotificationWebhook, 'name' | 'provider' | 'url' | 'secret' | 'notifyOn' | 'enabled'>>
): Promise<NotificationWebhook | null> {
  const current = await getWebhook(id);
  if (!current) return null;
  const next: NotificationWebhook = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await getPool().query(
    `UPDATE notification_webhooks
     SET name = ?, provider = ?, url = ?, secret = ?, notify_on = ?, enabled = ?, updated_at = ?
     WHERE id = ?`,
    [
      next.name,
      next.provider,
      next.url,
      next.secret || '',
      next.notifyOn,
      next.enabled ? 1 : 0,
      next.updatedAt,
      id,
    ]
  );
  return next;
}

export async function deleteWebhook(id: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>(
    'DELETE FROM notification_webhooks WHERE id = ?',
    [id]
  );
  return res.affectedRows > 0;
}

// ============================================================
// Scheduled Jobs (Cron)
// ============================================================

function mapScheduledJobRow(r: RowDataPacket): ScheduledJob {
  return {
    id: String(r.id),
    workspaceId: String(r.workspace_id),
    workspaceName: r.workspace_name ? String(r.workspace_name) : undefined,
    name: String(r.name),
    cronExpr: String(r.cron_expr),
    presetId: String(r.preset_id),
    presetName: r.preset_name ? String(r.preset_name) : undefined,
    envProfileId: r.env_profile_id ? String(r.env_profile_id) : undefined,
    envProfileName: r.env_profile_name ? String(r.env_profile_name) : undefined,
    headed: Boolean(Number(r.headed)),
    workers: r.workers !== null && r.workers !== undefined ? Number(r.workers) : undefined,
    retries: r.retries !== null && r.retries !== undefined ? Number(r.retries) : undefined,
    traceMode: (String(r.trace_mode || 'retain-on-failure') as ScheduledJob['traceMode']),
    enabled: Boolean(Number(r.enabled)),
    webhookId: r.webhook_id ? String(r.webhook_id) : undefined,
    lastRunAt: r.last_run_at ? String(r.last_run_at) : null,
    lastRunId: r.last_run_id ? String(r.last_run_id) : null,
    lastStatus: r.last_status ? (String(r.last_status) as ScheduledJob['lastStatus']) : null,
    nextRunAt: r.next_run_at ? String(r.next_run_at) : null,
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export async function listScheduledJobs(): Promise<ScheduledJob[]> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT j.*,
            w.name AS workspace_name,
            p.name AS preset_name,
            ep.name AS env_profile_name
     FROM scheduled_jobs j
     LEFT JOIN workspaces w ON w.id = j.workspace_id
     LEFT JOIN test_presets p ON p.id = j.preset_id
     LEFT JOIN workspace_env_profiles ep ON ep.id = j.env_profile_id
     ORDER BY j.created_at DESC`
  );
  return rows.map(mapScheduledJobRow);
}

export async function getScheduledJob(id: string): Promise<ScheduledJob | null> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT j.*,
            w.name AS workspace_name,
            p.name AS preset_name,
            ep.name AS env_profile_name
     FROM scheduled_jobs j
     LEFT JOIN workspaces w ON w.id = j.workspace_id
     LEFT JOIN test_presets p ON p.id = j.preset_id
     LEFT JOIN workspace_env_profiles ep ON ep.id = j.env_profile_id
     WHERE j.id = ?`,
    [id]
  );
  return rows[0] ? mapScheduledJobRow(rows[0]) : null;
}

export async function createScheduledJob(job: ScheduledJob): Promise<ScheduledJob> {
  await getPool().query(
    `INSERT INTO scheduled_jobs (
      id, workspace_id, name, cron_expr, preset_id, env_profile_id,
      headed, workers, retries, trace_mode, enabled, webhook_id,
      last_run_at, last_run_id, last_status, next_run_at, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      job.id,
      job.workspaceId,
      job.name,
      job.cronExpr,
      job.presetId,
      job.envProfileId || null,
      job.headed ? 1 : 0,
      job.workers ?? null,
      job.retries ?? null,
      job.traceMode,
      job.enabled ? 1 : 0,
      job.webhookId || null,
      job.lastRunAt,
      job.lastRunId,
      job.lastStatus,
      job.nextRunAt,
      job.createdAt,
      job.updatedAt,
    ]
  );
  return (await getScheduledJob(job.id)) || job;
}

export async function updateScheduledJob(
  id: string,
  patch: Partial<
    Pick<
      ScheduledJob,
      | 'name'
      | 'cronExpr'
      | 'presetId'
      | 'envProfileId'
      | 'headed'
      | 'workers'
      | 'retries'
      | 'traceMode'
      | 'enabled'
      | 'webhookId'
      | 'lastRunAt'
      | 'lastRunId'
      | 'lastStatus'
      | 'nextRunAt'
    >
  >
): Promise<ScheduledJob | null> {
  const current = await getScheduledJob(id);
  if (!current) return null;
  const next: ScheduledJob = {
    ...current,
    ...patch,
    updatedAt: new Date().toISOString(),
  };
  await getPool().query(
    `UPDATE scheduled_jobs
     SET name = ?, cron_expr = ?, preset_id = ?, env_profile_id = ?,
         headed = ?, workers = ?, retries = ?, trace_mode = ?, enabled = ?,
         webhook_id = ?, last_run_at = ?, last_run_id = ?, last_status = ?,
         next_run_at = ?, updated_at = ?
     WHERE id = ?`,
    [
      next.name,
      next.cronExpr,
      next.presetId,
      next.envProfileId || null,
      next.headed ? 1 : 0,
      next.workers ?? null,
      next.retries ?? null,
      next.traceMode,
      next.enabled ? 1 : 0,
      next.webhookId || null,
      next.lastRunAt,
      next.lastRunId,
      next.lastStatus,
      next.nextRunAt,
      next.updatedAt,
      id,
    ]
  );
  return getScheduledJob(id);
}

export async function deleteScheduledJob(id: string): Promise<boolean> {
  const [res] = await getPool().query<ResultSetHeader>('DELETE FROM scheduled_jobs WHERE id = ?', [
    id,
  ]);
  return res.affectedRows > 0;
}

// ============================================================
// System Settings (Retention Policy)
// ============================================================

const DEFAULT_RETENTION_POLICY: RetentionPolicy = {
  autoCleanEnabled: false,
  retentionDays: 14,
  keepRecentRuns: 20,
  lastCleanedAt: null,
  lastFreedBytes: 0,
};

export async function getRetentionPolicy(): Promise<RetentionPolicy> {
  const [rows] = await getPool().query<RowDataPacket[]>(
    'SELECT value_json FROM system_settings WHERE key_name = ?',
    ['retention_policy']
  );
  if (!rows[0]) return { ...DEFAULT_RETENTION_POLICY };
  try {
    const parsed = JSON.parse(String(rows[0].value_json)) as Partial<RetentionPolicy>;
    return {
      ...DEFAULT_RETENTION_POLICY,
      ...parsed,
    };
  } catch {
    return { ...DEFAULT_RETENTION_POLICY };
  }
}

export async function saveRetentionPolicy(policy: RetentionPolicy): Promise<RetentionPolicy> {
  const normalized: RetentionPolicy = {
    autoCleanEnabled: Boolean(policy.autoCleanEnabled),
    retentionDays: Math.max(1, Math.min(365, Math.round(Number(policy.retentionDays) || 14))),
    keepRecentRuns: Math.max(1, Math.min(500, Math.round(Number(policy.keepRecentRuns) || 20))),
    lastCleanedAt: policy.lastCleanedAt ?? null,
    lastFreedBytes: Number(policy.lastFreedBytes || 0),
  };
  await getPool().query(
    `INSERT INTO system_settings (key_name, value_json, updated_at)
     VALUES (?, ?, ?)
     ON DUPLICATE KEY UPDATE
       value_json = VALUES(value_json),
       updated_at = VALUES(updated_at)`,
    ['retention_policy', JSON.stringify(normalized), new Date().toISOString()]
  );
  return normalized;
}

// ============================================================
// API Tokens (CI/CD & External Automation)
// ============================================================

function sha256Hex(raw: string): string {
  return crypto.createHash('sha256').update(raw).digest('hex');
}

export async function listApiTokens(userId?: string): Promise<ApiTokenItem[]> {
  const [rows] = userId
    ? await getPool().query<RowDataPacket[]>(
        `SELECT t.*, u.username FROM api_tokens t
         LEFT JOIN users u ON u.id = t.user_id
         WHERE t.user_id = ?
         ORDER BY t.created_at DESC`,
        [userId]
      )
    : await getPool().query<RowDataPacket[]>(
        `SELECT t.*, u.username FROM api_tokens t
         LEFT JOIN users u ON u.id = t.user_id
         ORDER BY t.created_at DESC`
      );
  return rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    tokenPrefix: String(r.token_prefix),
    userId: String(r.user_id),
    username: r.username ? String(r.username) : undefined,
    lastUsedAt: r.last_used_at ? String(r.last_used_at) : null,
    createdAt: String(r.created_at),
  }));
}

export async function createApiToken(
  userId: string,
  name: string
): Promise<{ item: ApiTokenItem; plainToken: string }> {
  const cleanName = name.trim();
  if (!cleanName) throw new Error('请输入令牌名称');
  const rawSecret = `ats_${crypto.randomBytes(24).toString('hex')}`;
  const tokenPrefix = `${rawSecret.slice(0, 12)}...`;
  const tokenHash = sha256Hex(rawSecret);
  const id = `tok-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  await getPool().query(
    `INSERT INTO api_tokens (id, name, token_prefix, token_hash, user_id, last_used_at, created_at)
     VALUES (?, ?, ?, ?, ?, NULL, ?)`,
    [id, cleanName, tokenPrefix, tokenHash, userId, now]
  );
  return {
    plainToken: rawSecret,
    item: {
      id,
      name: cleanName,
      tokenPrefix,
      userId,
      lastUsedAt: null,
      createdAt: now,
    },
  };
}

export async function authenticateApiToken(token: string | null | undefined): Promise<AuthUser | null> {
  if (!token || !token.startsWith('ats_')) return null;
  const hash = sha256Hex(token);
  const [rows] = await getPool().query<RowDataPacket[]>(
    `SELECT u.*, t.id AS token_id
     FROM api_tokens t
     JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = ?`,
    [hash]
  );
  const row = rows[0];
  if (!row || Number(row.disabled || 0) === 1) return null;
  // Opportunistically update last_used_at without blocking auth
  void getPool()
    .query('UPDATE api_tokens SET last_used_at = ? WHERE id = ?', [
      new Date().toISOString(),
      String(row.token_id),
    ])
    .catch(() => {});
  return mapUserRow(row);
}

export async function deleteApiToken(tokenId: string, ownerUserId?: string): Promise<boolean> {
  const [res] = ownerUserId
    ? await getPool().query<ResultSetHeader>(
        'DELETE FROM api_tokens WHERE id = ? AND user_id = ?',
        [tokenId, ownerUserId]
      )
    : await getPool().query<ResultSetHeader>('DELETE FROM api_tokens WHERE id = ?', [tokenId]);
  return res.affectedRows > 0;
}
