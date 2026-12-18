import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CaseKind,
  FsEntry,
  ScannedProject,
  ScannedTestCase,
  Workspace,
  WorkspaceScanResult,
} from '../../shared/types.js';
import { buildWorkspaceRuntimeEnv } from './env-loader.js';

const execFileAsync = promisify(execFile);

const CONFIG_REGEX = /^playwright(?:\.[^.]+)?\.config\.(ts|js|mjs|cjs)$/i;

/**
 * Increment when scanner output semantics change (v2: preserve spec entry file separately from helper sourceFile,
 * and normalize Windows backslash file-suite titles).
 */
export const CURRENT_SCAN_VERSION = 2;

export interface PlaywrightCliResolution {
  cliPath: string;
  resolvedFrom: string;
  isHoisted: boolean;
}

export function findPlaywrightConfigs(rootPath: string): string[] {
  if (!fs.existsSync(rootPath)) return [];
  try {
    const entries = fs.readdirSync(rootPath, { withFileTypes: true });
    const configs = entries
      .filter((e) => e.isFile() && CONFIG_REGEX.test(e.name))
      .map((e) => e.name)
      .sort((a, b) => {
        if (a.toLowerCase() === 'playwright.config.ts') return -1;
        if (b.toLowerCase() === 'playwright.config.ts') return 1;
        return a.localeCompare(b);
      });
    return configs;
  } catch {
    return [];
  }
}

/**
 * Walk upward from rootPath to locate Playwright CLI (supports standalone repos and hoisted Monorepos).
 */
export function findPlaywrightCli(rootPath: string): PlaywrightCliResolution | null {
  if (!rootPath) return null;
  const initialDir = path.resolve(rootPath);
  let cur = initialDir;

  for (let depth = 0; depth < 16; depth += 1) {
    const candidates = [
      path.join(cur, 'node_modules', '@playwright', 'test', 'cli.js'),
      path.join(cur, 'node_modules', 'playwright', 'cli.js'),
    ];
    for (const c of candidates) {
      if (fs.existsSync(c)) {
        return {
          cliPath: c,
          resolvedFrom: cur,
          isHoisted: cur.toLowerCase() !== initialDir.toLowerCase(),
        };
      }
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  return null;
}

/**
 * Walk upward from rootPath to locate playwright-core's built-in Trace Viewer bundle.
 */
export function findPlaywrightTraceViewerInHierarchy(rootPath: string): string | null {
  if (!rootPath) return null;
  let cur = path.resolve(rootPath);

  for (let depth = 0; depth < 16; depth += 1) {
    const dir = path.join(cur, 'node_modules', 'playwright-core', 'lib', 'vite', 'traceViewer');
    if (fs.existsSync(path.join(dir, 'sw.bundle.js'))) {
      return dir;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }

  return null;
}

export function resolvePlaywrightCli(rootPath: string): string {
  const found = findPlaywrightCli(rootPath);
  if (found) return found.cliPath;
  throw new Error(
    `在目录 ${rootPath} 及其上级目录（Monorepo 根）下均未找到 node_modules/@playwright/test/cli.js，请先安装 Playwright 依赖（npm install / pnpm install）。`
  );
}

interface PwJsonSpec {
  title: string;
  file?: string;
  line?: number;
  column?: number;
  tags?: string[];
  tests?: Array<{
    projectName?: string;
    projectId?: string;
  }>;
}

interface PwJsonSuite {
  title?: string;
  file?: string;
  specs?: PwJsonSpec[];
  suites?: PwJsonSuite[];
}

interface PwListOutput {
  config?: {
    rootDir?: string;
    projects?: Array<{
      id?: string;
      name?: string;
      testDir?: string;
      dependencies?: string[];
    }>;
  };
  suites?: PwJsonSuite[];
}

function extractJsonFromStdout(stdout: string): PwListOutput {
  const trimmed = stdout.trim();
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('Playwright --list 未返回合法 JSON，请检查目标目录的配置文件是否有语法错误。');
  }
  return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1)) as PwListOutput;
}

function inferCaseKind(projectName: string, relFile: string): CaseKind {
  const p = projectName.toLowerCase();
  const f = relFile.toLowerCase();
  if (p.includes('setup') || f.includes('.setup.')) return 'setup';
  if (p.includes('api') || f.includes('/api/') || f.startsWith('api/')) return 'api';
  if (p.includes('e2e') || f.includes('/e2e/') || f.startsWith('e2e/')) return 'e2e';
  return 'other';
}

function inferDomainGroup(projectName: string): string {
  const clean = projectName
    .replace(/[-_](?:e2e|api|setup|ui|unit|integration)$/i, '')
    .trim();
  if (!clean || clean.toLowerCase() === 'default') return '默认项目';
  if (clean.toLowerCase() === 'demo') return 'Demo 演练';
  return clean.toUpperCase();
}

const fileTitleCache = new Map<string, string>();

function readFileChineseHeadline(rootPath: string, relFile: string): string {
  const abs = path.resolve(rootPath, relFile);
  if (fileTitleCache.has(abs)) return fileTitleCache.get(abs)!;
  let headline = '';
  try {
    if (fs.existsSync(abs)) {
      const content = fs.readFileSync(abs, 'utf8').slice(0, 1800);
      const docMatch = content.match(/\/\*\*([\s\S]*?)\*\//);
      if (docMatch?.[1]) {
        const firstLine = docMatch[1]
          .split(/\r?\n/)
          .map((l) => l.replace(/^\s*\*\s?/, '').trim())
          .find((l) => l.length >= 4 && /[\u4e00-\u9fa5]/.test(l));
        if (firstLine) headline = firstLine.slice(0, 48);
      }
    }
  } catch {
    // ignore
  }
  fileTitleCache.set(abs, headline);
  return headline;
}

export function enrichScannedCases(
  rootPath: string,
  cases: ScannedTestCase[]
): ScannedTestCase[] {
  return cases.map((c) => {
    const kind = c.kind || inferCaseKind(c.projectName, c.file);
    const domainGroup = c.domainGroup || inferDomainGroup(c.projectName);
    let moduleTitle = c.moduleTitle;
    if (!moduleTitle) {
      const chineseSuite = c.suitePath.find((s) => /[\u4e00-\u9fa5]/.test(s));
      const fileHeadline = chineseSuite ? '' : readFileChineseHeadline(rootPath, c.file);
      const shortFile = c.file.split('/').pop()?.replace(/\.spec\.(ts|js|mjs)$/i, '') || c.file;
      moduleTitle = chineseSuite || fileHeadline || c.suitePath[0] || shortFile;
    }
    return {
      ...c,
      kind,
      domainGroup,
      moduleTitle,
    };
  });
}

interface SpecResolutionContext {
  rootPath: string;
  configRootDir?: string;
  projectTestDirById: Map<string, string>;
  projectTestDirByName: Map<string, string>;
  allTestDirs: string[];
}

function resolveSpecRelFile(
  rawFile: string,
  ctx: SpecResolutionContext,
  projectId?: string,
  projectName?: string
): string {
  const trimmed = (rawFile || '').trim();
  if (!trimmed) return '';

  // 1. Absolute path directly
  if (path.isAbsolute(trimmed) && fs.existsSync(trimmed)) {
    return path.relative(ctx.rootPath, trimmed).replace(/\\/g, '/');
  }

  // 2. Match against this test's exact project testDir (accurate multi-testDir support)
  const exactTestDir =
    (projectId && ctx.projectTestDirById.get(projectId)) ||
    (projectName !== undefined ? ctx.projectTestDirByName.get(projectName) : undefined);

  const candidateDirs: string[] = [];
  if (exactTestDir) candidateDirs.push(exactTestDir);
  if (ctx.configRootDir && !candidateDirs.includes(ctx.configRootDir)) {
    candidateDirs.push(ctx.configRootDir);
  }
  if (!candidateDirs.includes(ctx.rootPath)) {
    candidateDirs.push(ctx.rootPath);
  }
  for (const td of ctx.allTestDirs) {
    if (!candidateDirs.includes(td)) candidateDirs.push(td);
  }

  for (const baseDir of candidateDirs) {
    const candidate = path.resolve(baseDir, trimmed);
    if (fs.existsSync(candidate)) {
      return path.relative(ctx.rootPath, candidate).replace(/\\/g, '/');
    }
  }

  return trimmed.replace(/\\/g, '/');
}

function normalizeSlash(p?: string): string {
  return (p || '').trim().replace(/\\/g, '/');
}

function collectSpecs(
  suites: PwJsonSuite[] | undefined,
  parentTitles: string[],
  out: ScannedTestCase[],
  ctx: SpecResolutionContext,
  ownerFile?: string
): void {
  if (!suites) return;
  for (const suite of suites) {
    const isFileSuite = Boolean(
      suite.file && normalizeSlash(suite.title) === normalizeSlash(suite.file)
    );
    const nextOwnerFile = isFileSuite ? suite.file : ownerFile || suite.file;
    const nextTitles =
      suite.title && !isFileSuite ? [...parentTitles, suite.title] : [...parentTitles];

    if (suite.specs) {
      for (const spec of suite.specs) {
        const rawSpecFile = nextOwnerFile || suite.file || spec.file || '';
        const rawSourceFile = spec.file || suite.file || nextOwnerFile || '';
        const line = spec.line || 0;
        const column = spec.column || 0;
        const tests =
          spec.tests && spec.tests.length > 0 ? spec.tests : [{ projectName: '', projectId: '' }];

        for (const t of tests) {
          // Preserve empty string for unnamed default Playwright projects so runner won't pass --project=default
          const projectName = (t.projectName || '').trim();
          const relFile = resolveSpecRelFile(rawSpecFile, ctx, t.projectId, projectName);
          const relSourceFile = resolveSpecRelFile(rawSourceFile, ctx, t.projectId, projectName);
          const sourceFile =
            relSourceFile && relSourceFile !== relFile ? relSourceFile : undefined;
          const caseKey = `${projectName || 'default'}::${relFile}::${spec.title}`;
          const kind = inferCaseKind(projectName, relFile);
          const domainGroup = inferDomainGroup(projectName);
          const chineseSuite = nextTitles.find((s) => /[\u4e00-\u9fa5]/.test(s));
          const fileHeadline = chineseSuite
            ? ''
            : readFileChineseHeadline(ctx.rootPath, relFile) ||
              (sourceFile ? readFileChineseHeadline(ctx.rootPath, sourceFile) : '');
          const shortFile =
            relFile.split('/').pop()?.replace(/\.spec\.(ts|js|mjs|cjs)$/i, '') || relFile;
          out.push({
            id: `${caseKey}::${line}`,
            caseKey,
            projectName,
            file: relFile,
            ...(sourceFile ? { sourceFile } : {}),
            line,
            column,
            title: spec.title,
            suitePath: nextTitles,
            tags: spec.tags || [],
            kind,
            domainGroup,
            moduleTitle: chineseSuite || fileHeadline || nextTitles[0] || shortFile,
          });
        }
      }
    }

    if (suite.suites) {
      collectSpecs(suite.suites, nextTitles, out, ctx, nextOwnerFile);
    }
  }
}

export async function scanWorkspace(workspace: Workspace): Promise<WorkspaceScanResult> {
  const cliPath = resolvePlaywrightCli(workspace.rootPath);
  const configFiles = findPlaywrightConfigs(workspace.rootPath);
  const args = [cliPath, 'test', '--list', '--reporter=json'];
  if (workspace.configFile) {
    args.push('--config', workspace.configFile);
  }

  const { env: workspaceEnv } = buildWorkspaceRuntimeEnv(workspace);

  let stdout = '';
  try {
    const result = await execFileAsync(process.execPath, args, {
      cwd: workspace.rootPath,
      maxBuffer: 50 * 1024 * 1024,
      timeout: 60_000,
      env: {
        ...workspaceEnv,
        FORCE_COLOR: '0',
      },
    });
    stdout = result.stdout;
  } catch (err: unknown) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    if (e.stdout && e.stdout.includes('{')) {
      stdout = e.stdout;
    } else {
      throw new Error(
        `扫描用例失败：${(e.stderr || e.message || String(err)).slice(0, 400)}`
      );
    }
  }

  const parsed = extractJsonFromStdout(stdout);
  const rawProjects = parsed.config?.projects || [];
  const projects: ScannedProject[] = rawProjects.map((p) => ({
    name: (p.name || '').trim(),
    testDir: p.testDir,
    dependencies: p.dependencies || [],
  }));

  const projectTestDirById = new Map<string, string>();
  const projectTestDirByName = new Map<string, string>();
  const allTestDirs: string[] = [];

  for (const p of rawProjects) {
    if (!p.testDir) continue;
    const resolvedDir = path.resolve(workspace.rootPath, p.testDir);
    if (p.id) projectTestDirById.set(p.id, resolvedDir);
    const normalizedName = (p.name || '').trim();
    if (!projectTestDirByName.has(normalizedName)) {
      projectTestDirByName.set(normalizedName, resolvedDir);
    }
    if (!allTestDirs.includes(resolvedDir)) {
      allTestDirs.push(resolvedDir);
    }
  }

  const configRootDir = parsed.config?.rootDir
    ? path.resolve(workspace.rootPath, parsed.config.rootDir)
    : undefined;

  const ctx: SpecResolutionContext = {
    rootPath: workspace.rootPath,
    configRootDir,
    projectTestDirById,
    projectTestDirByName,
    allTestDirs,
  };

  const cases: ScannedTestCase[] = [];
  collectSpecs(parsed.suites, [], cases, ctx);

  return {
    workspaceId: workspace.id,
    scannedAt: new Date().toISOString(),
    scanVersion: CURRENT_SCAN_VERSION,
    configFile: workspace.configFile,
    configFiles,
    projects,
    cases,
  };
}

export function browseDirectory(inputPath?: string): {
  currentPath: string;
  parentPath: string | null;
  entries: FsEntry[];
} {
  let targetPath = inputPath?.trim() || '';
  if (!targetPath) {
    targetPath = path.resolve(process.cwd(), '..');
  }

  if (targetPath === '__DRIVES__' && process.platform === 'win32') {
    const drives: FsEntry[] = [];
    for (let code = 65; code <= 90; code += 1) {
      const drive = `${String.fromCharCode(code)}:\\`;
      if (fs.existsSync(drive)) {
        drives.push({
          name: drive,
          path: drive,
          isDirectory: true,
          hasPlaywrightConfig: findPlaywrightConfigs(drive).length > 0,
        });
      }
    }
    return { currentPath: '__DRIVES__', parentPath: null, entries: drives };
  }

  const resolved = path.resolve(targetPath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
    const fallback = os.homedir();
    return browseDirectory(fallback);
  }

  const parent = path.dirname(resolved);
  const parentPath =
    parent === resolved
      ? process.platform === 'win32'
        ? '__DRIVES__'
        : null
      : parent;

  const entries: FsEntry[] = [];
  try {
    const dirents = fs.readdirSync(resolved, { withFileTypes: true });
    for (const d of dirents) {
      if (!d.isDirectory()) continue;
      if (d.name === 'node_modules' || d.name === '.git' || d.name.startsWith('$')) continue;
      const fullPath = path.join(resolved, d.name);
      entries.push({
        name: d.name,
        path: fullPath,
        isDirectory: true,
        hasPlaywrightConfig: findPlaywrightConfigs(fullPath).length > 0,
      });
    }
    entries.sort((a, b) => {
      if (a.hasPlaywrightConfig && !b.hasPlaywrightConfig) return -1;
      if (!a.hasPlaywrightConfig && b.hasPlaywrightConfig) return 1;
      return a.name.localeCompare(b.name);
    });
  } catch {
    // ignore permission errors on system folders
  }

  return {
    currentPath: resolved,
    parentPath,
    entries,
  };
}

export async function pickFolderNativeWindows(): Promise<string | null> {
  if (process.platform !== 'win32') return null;
  const script = `
    Add-Type -AssemblyName System.Windows.Forms
    $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
    $dialog.Description = '选择包含 Playwright 测试用例的项目文件夹'
    $dialog.ShowNewFolderButton = $false
    if ($dialog.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
      [Console]::OutputEncoding = [System.Text.Encoding]::UTF8
      Write-Output $dialog.SelectedPath
    }
  `;
  try {
    const { stdout } = await execFileAsync(
      'powershell.exe',
      ['-NoProfile', '-STA', '-Command', script],
      { timeout: 120_000 }
    );
    const picked = stdout.trim();
    return picked || null;
  } catch {
    return null;
  }
}
