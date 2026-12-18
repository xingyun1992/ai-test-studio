import type { WorkspaceEnvVar } from './types.js';

const SECRET_KEY_RE = /(?:PASS(?:WORD)?|SECRET|TOKEN|API_?KEY|PRIVATE|COOKIE|CREDENTIAL|AUTH)/i;

export function isLikelySecretEnvKey(key: string): boolean {
  return SECRET_KEY_RE.test(key.trim());
}

/**
 * Parse .env formatted text into structured WorkspaceEnvVar entries.
 * Supports UTF-8 BOM, CRLF/LF, optional `export ` prefix, single/double quotes,
 * escape sequences in double quotes, hash URLs (no space before #), and inline `# comment`.
 */
export function parseDotEnvText(raw: string): WorkspaceEnvVar[] {
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const result: WorkspaceEnvVar[] = [];
  const indexByKey = new Map<string, number>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;

    const withoutExport = trimmed.replace(/^export\s+/, '');
    const eqIdx = withoutExport.indexOf('=');
    if (eqIdx <= 0) continue;

    const key = withoutExport.slice(0, eqIdx).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_.-]*$/.test(key)) continue;

    let valuePart = withoutExport.slice(eqIdx + 1).trim();
    let value = '';

    if (valuePart.startsWith('"')) {
      // Double-quoted value: find closing unescaped quote
      let i = 1;
      let buf = '';
      while (i < valuePart.length) {
        const ch = valuePart[i];
        if (ch === '\\' && i + 1 < valuePart.length) {
          const next = valuePart[i + 1];
          if (next === 'n') buf += '\n';
          else if (next === 'r') buf += '\r';
          else if (next === 't') buf += '\t';
          else if (next === '"' || next === '\\') buf += next;
          else buf += '\\' + next;
          i += 2;
          continue;
        }
        if (ch === '"') break;
        buf += ch;
        i += 1;
      }
      value = buf;
    } else if (valuePart.startsWith("'")) {
      const closing = valuePart.indexOf("'", 1);
      value = closing >= 1 ? valuePart.slice(1, closing) : valuePart.slice(1);
    } else {
      // Unquoted value: strip trailing inline comment only when preceded by whitespace
      // so hash routes like https://example.com/#/login remain intact
      const commentIdx = valuePart.search(/\s+#/);
      if (commentIdx >= 0) {
        valuePart = valuePart.slice(0, commentIdx);
      }
      value = valuePart.trim();
    }

    const entry: WorkspaceEnvVar = {
      key,
      value,
      enabled: true,
      secret: isLikelySecretEnvKey(key),
    };

    const existingIdx = indexByKey.get(key);
    if (existingIdx !== undefined) {
      result[existingIdx] = entry;
    } else {
      indexByKey.set(key, result.length);
      result.push(entry);
    }
  }

  return result;
}

/**
 * Serialize WorkspaceEnvVar list back to editable .env text.
 * Disabled entries are emitted as `# KEY=VALUE` comments so toggling survives round-trips.
 */
export function formatDotEnvText(vars: WorkspaceEnvVar[]): string {
  return vars
    .filter((v) => v.key.trim().length > 0)
    .map((v) => {
      const key = v.key.trim();
      const val = v.value ?? '';
      const needsQuotes =
        val.length > 0 &&
        (/[\s#"'\\]/.test(val) || val.includes('\n') || val.includes('\r'));
      const encodedVal = needsQuotes
        ? `"${val
            .replace(/\\/g, '\\\\')
            .replace(/"/g, '\\"')
            .replace(/\n/g, '\\n')
            .replace(/\r/g, '\\r')}"`
        : val;
      return `${v.enabled ? '' : '# '}${key}=${encodedVal}`;
    })
    .join('\n');
}

/**
 * Parse editable .env text from the bulk editor, recognizing `# KEY=VALUE` lines as disabled entries
 * while ignoring normal prose comments.
 */
export function parseBulkEditorEnvText(raw: string): WorkspaceEnvVar[] {
  const cleaned = raw.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  const result: WorkspaceEnvVar[] = [];
  const indexByKey = new Map<string, number>();

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    let enabled = true;
    let body = trimmed;
    if (trimmed.startsWith('#')) {
      const uncommented = trimmed.replace(/^#+\s*/, '');
      // Only treat commented line as a disabled env entry if it strictly matches KEY=...
      if (/^(?:export\s+)?[A-Za-z_][A-Za-z0-9_.-]*\s*=/.test(uncommented)) {
        enabled = false;
        body = uncommented;
      } else {
        continue;
      }
    }

    const parsed = parseDotEnvText(body);
    if (parsed.length === 0) continue;
    const item = { ...parsed[0], enabled };
    const existingIdx = indexByKey.get(item.key);
    if (existingIdx !== undefined) {
      result[existingIdx] = item;
    } else {
      indexByKey.set(item.key, result.length);
      result.push(item);
    }
  }

  return result;
}
