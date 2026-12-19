/**
 * One-click idempotent migration script: legacy SQLite (`data/studio.db`) -> MySQL
 *
 * Usage:
 *   npm run migrate:mysql
 *   npm run migrate:mysql -- /path/to/studio.db
 */
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  closeDatabase,
  DATA_DIR,
  getPool,
  initDatabase,
} from '../server/db.js';

function tableExists(sqlite: DatabaseSync, tableName: string): boolean {
  const row = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name=?")
    .get(tableName) as { name?: string } | undefined;
  return Boolean(row?.name);
}

async function main(): Promise<void> {
  const sqlitePath = process.argv[2]
    ? path.resolve(process.argv[2])
    : path.join(DATA_DIR, 'studio.db');

  if (!fs.existsSync(sqlitePath)) {
    console.error(`未找到旧版 SQLite 数据库文件：${sqlitePath}`);
    console.error('可通过参数指定路径：npm run migrate:mysql -- /path/to/studio.db');
    process.exit(1);
  }

  console.log(`[Migrate] 读取 SQLite: ${sqlitePath}`);
  const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });

  console.log('[Migrate] 正在连接并初始化目标 MySQL...');
  await initDatabase();
  const pool = getPool();

  try {
    // 1. Workspaces
    if (tableExists(sqlite, 'workspaces')) {
      const rows = sqlite.prepare('SELECT * FROM workspaces').all() as Record<string, unknown>[];
      for (const r of rows) {
        await pool.query(
          `INSERT INTO workspaces (id, name, root_path, config_file, env_file, env_vars_json, created_at, updated_at, last_scanned_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             name = VALUES(name), config_file = VALUES(config_file), env_file = VALUES(env_file),
             env_vars_json = VALUES(env_vars_json), updated_at = VALUES(updated_at), last_scanned_at = VALUES(last_scanned_at)`,
          [
            String(r.id),
            String(r.name),
            String(r.root_path),
            String(r.config_file),
            String(r.env_file || ''),
            String(r.env_vars_json || '[]'),
            String(r.created_at),
            String(r.updated_at),
            r.last_scanned_at ? String(r.last_scanned_at) : null,
          ]
        );
      }
      console.log(`[Migrate] workspaces 已迁移: ${rows.length} 条`);
    }

    // 2. Workspace scans
    if (tableExists(sqlite, 'workspace_scans')) {
      const rows = sqlite.prepare('SELECT * FROM workspace_scans').all() as Record<string, unknown>[];
      for (const r of rows) {
        await pool.query(
          `INSERT INTO workspace_scans (workspace_id, scan_json, scanned_at)
           VALUES (?, ?, ?)
           ON DUPLICATE KEY UPDATE scan_json = VALUES(scan_json), scanned_at = VALUES(scanned_at)`,
          [String(r.workspace_id), String(r.scan_json), String(r.scanned_at)]
        );
      }
      console.log(`[Migrate] workspace_scans 已迁移: ${rows.length} 条`);
    }

    // 3. Presets
    if (tableExists(sqlite, 'test_presets')) {
      const rows = sqlite.prepare('SELECT * FROM test_presets').all() as Record<string, unknown>[];
      for (const r of rows) {
        await pool.query(
          `INSERT INTO test_presets (id, workspace_id, name, description, case_keys_json, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE name = VALUES(name), description = VALUES(description), case_keys_json = VALUES(case_keys_json), updated_at = VALUES(updated_at)`,
          [
            String(r.id),
            String(r.workspace_id),
            String(r.name),
            String(r.description || ''),
            String(r.case_keys_json || '[]'),
            String(r.created_at),
            String(r.updated_at),
          ]
        );
      }
      console.log(`[Migrate] test_presets 已迁移: ${rows.length} 条`);
    }

    // 4. Test Runs
    if (tableExists(sqlite, 'test_runs')) {
      const rows = sqlite.prepare('SELECT * FROM test_runs').all() as Record<string, unknown>[];
      for (const r of rows) {
        await pool.query(
          `INSERT INTO test_runs (
            id, workspace_id, workspace_name, config_file, status,
            started_at, finished_at, duration_ms, total, passed, failed, skipped,
            pass_rate, new_failures, label, run_json
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON DUPLICATE KEY UPDATE
            status = VALUES(status), finished_at = VALUES(finished_at), duration_ms = VALUES(duration_ms),
            total = VALUES(total), passed = VALUES(passed), failed = VALUES(failed), skipped = VALUES(skipped),
            pass_rate = VALUES(pass_rate), new_failures = VALUES(new_failures), label = VALUES(label),
            run_json = VALUES(run_json)`,
          [
            String(r.id),
            String(r.workspace_id),
            String(r.workspace_name),
            String(r.config_file),
            String(r.status),
            String(r.started_at),
            r.finished_at ? String(r.finished_at) : null,
            Number(r.duration_ms || 0),
            Number(r.total || 0),
            Number(r.passed || 0),
            Number(r.failed || 0),
            Number(r.skipped || 0),
            Number(r.pass_rate || 0),
            Number(r.new_failures || 0),
            r.label ? String(r.label) : null,
            String(r.run_json),
          ]
        );
      }
      console.log(`[Migrate] test_runs 已迁移: ${rows.length} 条`);
    }

    // 5. Users (preserve custom passwords if users existed in SQLite)
    if (tableExists(sqlite, 'users')) {
      const rows = sqlite.prepare('SELECT * FROM users').all() as Record<string, unknown>[];
      for (const r of rows) {
        await pool.query(
          `INSERT INTO users (id, username, display_name, role, disabled, password_hash, salt, is_default_password, created_at, updated_at)
           VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE
             display_name = VALUES(display_name), password_hash = VALUES(password_hash),
             salt = VALUES(salt), is_default_password = VALUES(is_default_password), updated_at = VALUES(updated_at)`,
          [
            String(r.id),
            String(r.username),
            String(r.display_name || r.username),
            String(r.role || 'admin'),
            String(r.password_hash),
            String(r.salt),
            Number(r.is_default_password || 0),
            String(r.created_at),
            String(r.updated_at),
          ]
        );
      }
      console.log(`[Migrate] users 已迁移: ${rows.length} 条`);
    }

    console.log('[Migrate] ✅ SQLite -> MySQL 数据迁移完成！');
  } finally {
    sqlite.close();
    await closeDatabase();
  }
}

main().catch((err) => {
  console.error('[Migrate] ❌ 迁移失败:', (err as Error).message);
  process.exit(1);
});
