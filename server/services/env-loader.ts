import fs from 'node:fs';
import path from 'node:path';
import type { Workspace, WorkspaceEnvProfile, WorkspaceEnvVar } from '../../shared/types.js';
import { isLikelySecretEnvKey, parseDotEnvText } from '../../shared/env-utils.js';

const ENV_FILE_RE = /^\.env(?:\.[A-Za-z0-9_.-]+)?$/i;

/**
 * Find `.env*` files in a workspace root directory (sorted with `.env` first, `.env.example`/`.env.sample` last).
 */
export function findWorkspaceEnvFiles(rootPath: string): string[] {
  if (!rootPath || !fs.existsSync(rootPath)) return [];
  try {
    const entries = fs.readdirSync(rootPath, { withFileTypes: true });
    return entries
      .filter((e) => e.isFile() && ENV_FILE_RE.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => {
        const al = a.toLowerCase();
        const bl = b.toLowerCase();
        const aExample = al.includes('example') || al.includes('sample') || al.includes('template');
        const bExample = bl.includes('example') || bl.includes('sample') || bl.includes('template');
        if (aExample !== bExample) return aExample ? 1 : -1;
        if (al === '.env') return -1;
        if (bl === '.env') return 1;
        if (al === '.env.local') return -1;
        if (bl === '.env.local') return 1;
        return a.localeCompare(b);
      });
  } catch {
    return [];
  }
}

/**
 * Resolve a relative `.env*` path safely within the workspace root.
 * Only permits `.env` or `.env.<suffix>` files directly inside the workspace root (or safe relative subpaths whose basename matches `.env*`).
 */
export function resolveSafeEnvFilePath(rootPath: string, relFile: string): string | null {
  const trimmed = (relFile || '').trim();
  if (!trimmed) return null;
  const resolvedRoot = path.resolve(rootPath);
  const abs = path.resolve(resolvedRoot, trimmed);
  const rel = path.relative(resolvedRoot, abs);
  // Prevent directory traversal outside workspace root
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    return null;
  }
  if (!ENV_FILE_RE.test(path.basename(abs))) {
    return null;
  }
  return abs;
}

/**
 * Read raw text and parsed variables from a `.env*` file inside a workspace root.
 */
export function readWorkspaceEnvFileDetailed(
  rootPath: string,
  relFile: string
): { fileName: string; rawContent: string; vars: WorkspaceEnvVar[]; exists: boolean } {
  const trimmed = (relFile || '').trim();
  const abs = resolveSafeEnvFilePath(rootPath, trimmed);
  if (!abs) {
    throw new Error(`非法的环境变量文件名（仅允许项目根目录下的 .env 或 .env.* 文件）：${relFile}`);
  }
  if (!fs.existsSync(abs)) {
    return {
      fileName: trimmed,
      rawContent: '',
      vars: [],
      exists: false,
    };
  }
  const stat = fs.statSync(abs);
  if (!stat.isFile()) {
    throw new Error(`目标路径不是文件：${relFile}`);
  }
  const rawContent = fs.readFileSync(abs, 'utf8');
  return {
    fileName: trimmed,
    rawContent,
    vars: parseDotEnvText(rawContent),
    exists: true,
  };
}

/**
 * Write raw content safely back to a `.env*` file inside a workspace root.
 */
export function writeWorkspaceEnvFile(
  rootPath: string,
  relFile: string,
  rawContent: string
): { fileName: string; rawContent: string; vars: WorkspaceEnvVar[] } {
  const trimmed = (relFile || '').trim();
  const abs = resolveSafeEnvFilePath(rootPath, trimmed);
  if (!abs) {
    throw new Error(`非法的环境变量文件名（仅允许 .env 或 .env.* 文件）：${relFile}`);
  }
  // Ensure parent dir exists inside workspace root
  const parentDir = path.dirname(abs);
  if (!fs.existsSync(parentDir)) {
    throw new Error(`目标目录不存在：${path.relative(rootPath, parentDir)}`);
  }
  const normalizedContent = rawContent.replace(/\r\n/g, '\n');
  fs.writeFileSync(abs, normalizedContent, 'utf8');
  return {
    fileName: trimmed,
    rawContent: normalizedContent,
    vars: parseDotEnvText(normalizedContent),
  };
}

/**
 * Read and parse a `.env*` file inside a workspace root.
 */
export function readWorkspaceEnvFile(rootPath: string, relFile: string): WorkspaceEnvVar[] {
  const detail = readWorkspaceEnvFileDetailed(rootPath, relFile);
  if (!detail.exists) {
    throw new Error(`未找到环境变量文件：${relFile}`);
  }
  return detail.vars;
}

/**
 * Sanitize and normalize user-provided WorkspaceEnvVar entries before storing or executing.
 */
export function sanitizeEnvVars(input: unknown): WorkspaceEnvVar[] {
  if (!Array.isArray(input)) return [];
  const out: WorkspaceEnvVar[] = [];
  for (const item of input) {
    if (!item || typeof item !== 'object') continue;
    const raw = item as Record<string, unknown>;
    const key = typeof raw.key === 'string' ? raw.key.trim() : '';
    if (!key) continue;
    const value = typeof raw.value === 'string' ? raw.value : String(raw.value ?? '');
    const enabled = raw.enabled === undefined ? true : Boolean(raw.enabled);
    const secret =
      typeof raw.secret === 'boolean' ? raw.secret : isLikelySecretEnvKey(key);
    out.push({ key, value, enabled, secret });
  }
  return out;
}

/**
 * Build merged runtime environment for scanning or running a workspace.
 * Precedence (low -> high):
 *   1. Host process.env
 *   2. Workspace's (or active EnvProfile's) selected `.env` file (if configured & exists)
 *   3. Workspace's (or active EnvProfile's) enabled custom KV envVars
 */
export function buildWorkspaceRuntimeEnv(
  workspace: Pick<Workspace, 'rootPath' | 'envFile' | 'envVars'>,
  profile?: Pick<WorkspaceEnvProfile, 'envFile' | 'envVars'> | null
): {
  env: NodeJS.ProcessEnv;
  loadedFileKeys: string[];
  customKeys: string[];
  effectiveEnvFile: string;
} {
  const merged: NodeJS.ProcessEnv = { ...process.env };
  const loadedFileKeys: string[] = [];
  const customKeys: string[] = [];

  const effectiveEnvFile = (profile ? profile.envFile : workspace.envFile) || '';
  const effectiveVars = profile ? profile.envVars : workspace.envVars || [];

  if (effectiveEnvFile.trim()) {
    const abs = resolveSafeEnvFilePath(workspace.rootPath, effectiveEnvFile);
    if (abs && fs.existsSync(abs) && fs.statSync(abs).isFile()) {
      try {
        const parsed = parseDotEnvText(fs.readFileSync(abs, 'utf8'));
        for (const item of parsed) {
          if (item.enabled && item.key) {
            merged[item.key] = item.value;
            loadedFileKeys.push(item.key);
          }
        }
      } catch {
        // Ignore unreadable .env file to avoid crashing runner unexpectedly
      }
    }
  }

  for (const item of effectiveVars) {
    const key = item.key?.trim();
    if (!key || !item.enabled) continue;
    merged[key] = item.value ?? '';
    customKeys.push(key);
  }

  return {
    env: merged,
    loadedFileKeys,
    customKeys,
    effectiveEnvFile,
  };
}
