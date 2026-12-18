import * as crypto from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { spawn } from 'child_process';

export const CREDENTIAL_SERVICE = 'gemini';
export const UNIFIED_CREDENTIAL_TARGET = 'gemini:antigravity-unified';
export const UNIFIED_CREDENTIAL_USERNAME = 'antigravity-unified';
export const LEGACY_CREDENTIAL_TARGET = 'gemini:antigravity';
export const LEGACY_CREDENTIAL_USERNAME = 'antigravity';
export const UNIFIED_SESSION_FLAG_FILENAME = 'antigravity-unified-session';
export const MAX_WIN32_CREDENTIAL_BLOB_BYTES = 2500;

export interface SyncTokenInput {
  access_token?: string;
  refresh_token: string;
  token_type?: string;
  expiry_timestamp?: number;
  expires_in?: number;
  expiry?: string;
  id_token?: string;
  email?: string;
  oauth_client_key?: string;
  unified?: boolean;
  is_gcp_tos?: boolean;
  auth_method?: string;
  /**
   * Antigravity 2.41.3+ / agy 1.6.0:
   * personal consumer tokens issued before the `aicode` scope existed are
   * still usable through the CCPA fallback, BUT only after this one-shot
   * sign-out marker is present in the stored credential. Without it the core
   * runs "Signing out personal consumer user whose token lacks aicode",
   * clears the newly written token (has_token=false), and drops the user on
   * the welcome screen. Persisting a non-zero timestamp here makes the core
   * keep the token and route AICode traffic to CCPA instead.
   */
  aicode_scope_sign_out_attempted_at?: number;
}

export interface CredentialWriteEntry {
  service: string;
  targetName: string;
  userName: string;
  secret: string;
}

export type CredentialWriterFn = (entries: CredentialWriteEntry[]) => Promise<void>;

export interface SyncCredentialsOptions {
  homeDir?: string;
  appDataDir?: string;
  platform?: NodeJS.Platform;
  nowMs?: number;
  writerId?: string;
  unifiedFlagPath?: string;
  appStoragePath?: string;
  credentialWriter?: CredentialWriterFn;
  skipSystemCredentialStore?: boolean;
}

export interface SyncCredentialsResult {
  unified: boolean;
  unifiedFlagUpdated: boolean;
  systemCredentialsUpdated: boolean;
  systemCredentialError?: string;
  updatedFiles: string[];
}

export function isUnifiedToken(token: Pick<SyncTokenInput, 'unified' | 'oauth_client_key'>): boolean {
  return token.unified === true || token.oauth_client_key === 'unified';
}

export function resolveTokenExpiryIso(
  token: Pick<SyncTokenInput, 'expiry' | 'expiry_timestamp' | 'expires_in'>,
  nowMs: number = Date.now()
): string {
  if (typeof token.expiry === 'string' && token.expiry.trim()) {
    const parsed = Date.parse(token.expiry.trim());
    if (!Number.isNaN(parsed)) {
      return token.expiry.trim();
    }
  }
  if (
    typeof token.expiry_timestamp === 'number' &&
    Number.isFinite(token.expiry_timestamp) &&
    token.expiry_timestamp > 0
  ) {
    return new Date(token.expiry_timestamp * 1000).toISOString();
  }
  if (
    typeof token.expires_in === 'number' &&
    Number.isFinite(token.expires_in) &&
    token.expires_in > 0
  ) {
    return new Date(nowMs + token.expires_in * 1000).toISOString();
  }
  return new Date(nowMs + 3600 * 1000).toISOString();
}

export function createWriterId(): string {
  return crypto
    .randomBytes(32)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

export function buildUnifiedStoredTokenPayload(
  email: string,
  token: SyncTokenInput,
  options?: { nowMs?: number; writerId?: string }
): Record<string, any> {
  const nowMs = options?.nowMs ?? Date.now();
  const cleanEmail = String(email || token.email || '').trim();
  const expiryIso = resolveTokenExpiryIso(token, nowMs);
  const aicodeSignOutMarker =
    Number.isFinite(token.aicode_scope_sign_out_attempted_at) &&
    Number(token.aicode_scope_sign_out_attempted_at) > 0
      ? Math.floor(Number(token.aicode_scope_sign_out_attempted_at))
      : Math.floor(nowMs / 1000);
  const payload: Record<string, any> = {
    writer_id: options?.writerId || createWriterId(),
    auth_method: token.auth_method || 'consumer',
    unified: isUnifiedToken(token),
    aicode_scope_sign_out_attempted_at: aicodeSignOutMarker,
    token: {
      access_token: token.access_token || '',
      token_type: token.token_type || 'Bearer',
      refresh_token: token.refresh_token.trim(),
      expiry: expiryIso,
    },
  };
  if (cleanEmail) {
    payload.id_token_email = cleanEmail;
  }
  return payload;
}

export function buildLegacyStoredTokenPayload(
  email: string,
  token: SyncTokenInput,
  options?: { nowMs?: number; maxBytes?: number }
): Record<string, any> {
  const nowMs = options?.nowMs ?? Date.now();
  const maxBytes = options?.maxBytes ?? MAX_WIN32_CREDENTIAL_BLOB_BYTES;
  const cleanEmail = String(email || token.email || '').trim();
  const expiryIso = resolveTokenExpiryIso(token, nowMs);
  const aicodeSignOutMarker =
    Number.isFinite(token.aicode_scope_sign_out_attempted_at) &&
    Number(token.aicode_scope_sign_out_attempted_at) > 0
      ? Math.floor(Number(token.aicode_scope_sign_out_attempted_at))
      : Math.floor(nowMs / 1000);
  const payload: Record<string, any> = {
    // See SyncTokenInput: marks the missing-aicode sign-out as already
    // attempted so 2.41.3+ keeps the token and uses its CCPA fallback.
    aicode_scope_sign_out_attempted_at: aicodeSignOutMarker,
    token: {
      access_token: token.access_token || '',
      token_type: token.token_type || 'Bearer',
      refresh_token: token.refresh_token.trim(),
      expiry: expiryIso,
    },
    auth_method: token.auth_method || 'consumer',
  };
  if (cleanEmail) {
    payload.id_token_email = cleanEmail;
  }
  if (token.id_token) {
    const withIdToken = { ...payload, id_token: token.id_token };
    if (Buffer.byteLength(JSON.stringify(withIdToken), 'utf8') <= maxBytes) {
      return withIdToken;
    }
  }
  return payload;
}

export function resolveAntigravityAppStoragePath(options?: {
  platform?: NodeJS.Platform;
  homeDir?: string;
  appDataDir?: string;
}): string {
  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  if (platform === 'win32') {
    const appData =
      options?.appDataDir || process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
    return path.join(appData, 'Antigravity', 'app_storage.json');
  }
  if (platform === 'darwin') {
    return path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
  }
  const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
  return path.join(xdgConfig, 'Antigravity', 'app_storage.json');
}

function runSpawnWithStdin(
  command: string,
  args: string[],
  stdinText: string,
  timeoutMs = 10000
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill();
        } catch {}
        reject(new Error(`Command timed out after ${timeoutMs}ms: ${command}`));
      }
    }, timeoutMs);

    child.stdout.on('data', (d) => {
      stdout += d.toString('utf8');
    });
    child.stderr.on('data', (d) => {
      stderr += d.toString('utf8');
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ code: code ?? 0, stdout, stderr });
      }
    });

    child.stdin.write(stdinText, 'utf8');
    child.stdin.end();
  });
}

const WIN32_CRED_WRITE_SCRIPT = `
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
if ($ExecutionContext.SessionState.LanguageMode -eq 'ConstrainedLanguage') {
  throw 'PowerShell ConstrainedLanguage mode prevents CredWriteW'
}
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;

public static class AgyCredWriter {
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    public struct CREDENTIAL {
        public uint Flags;
        public uint Type;
        public string TargetName;
        public string Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint CredentialBlobSize;
        public IntPtr CredentialBlob;
        public uint Persist;
        public uint AttributeCount;
        public IntPtr Attributes;
        public string TargetAlias;
        public string UserName;
    }

    [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
    private static extern bool CredWrite(ref CREDENTIAL userCredential, uint flags);

    public static void Write(string targetName, string userName, byte[] secretBytes) {
        if (secretBytes.Length > 2560) {
            throw new InvalidOperationException("Credential blob exceeds 2560 bytes: " + secretBytes.Length);
        }
        IntPtr blobPtr = Marshal.AllocCoTaskMem(Math.Max(1, secretBytes.Length));
        try {
            if (secretBytes.Length > 0) {
                Marshal.Copy(secretBytes, 0, blobPtr, secretBytes.Length);
            }
            CREDENTIAL cred = new CREDENTIAL();
            cred.Flags = 0;
            cred.Type = 1; // CRED_TYPE_GENERIC
            cred.TargetName = targetName;
            cred.CredentialBlobSize = (uint)secretBytes.Length;
            cred.CredentialBlob = blobPtr;
            cred.Persist = 2; // CRED_PERSIST_LOCAL_MACHINE
            cred.UserName = userName;
            if (!CredWrite(ref cred, 0)) {
                throw new System.ComponentModel.Win32Exception(Marshal.GetLastWin32Error(), "CredWriteW failed for " + targetName);
            }
        } finally {
            Marshal.FreeCoTaskMem(blobPtr);
        }
    }
}
"@
$sr = New-Object System.IO.StreamReader([Console]::OpenStandardInput(), [System.Text.Encoding]::UTF8)
$raw = $sr.ReadToEnd()
if ([string]::IsNullOrWhiteSpace($raw)) {
  throw 'Empty credential payload on stdin'
}
$items = $raw | ConvertFrom-Json
if ($items -isnot [System.Array]) {
  $items = @($items)
}
foreach ($item in $items) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes([string]$item.secret)
  [AgyCredWriter]::Write([string]$item.targetName, [string]$item.userName, $bytes)
}
`;

async function writeSystemCredentialsWin32(entries: CredentialWriteEntry[]): Promise<void> {
  const encodedCommand = Buffer.from(WIN32_CRED_WRITE_SCRIPT, 'utf16le').toString('base64');
  const payload = JSON.stringify(
    entries.map((e) => ({
      targetName: e.targetName,
      userName: e.userName,
      secret: e.secret,
    }))
  );
  const res = await runSpawnWithStdin(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand],
    payload,
    12000
  );
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || res.stdout.trim() || `PowerShell exited with ${res.code}`);
  }
}

async function writeSystemCredentialsDarwin(entries: CredentialWriteEntry[]): Promise<void> {
  const lines = entries
    .map((e) => {
      const hex = Buffer.from(e.secret, 'utf8').toString('hex');
      const svc = e.service.replace(/["\\]/g, '\\$&');
      const usr = e.userName.replace(/["\\]/g, '\\$&');
      return `add-generic-password -U -s "${svc}" -a "${usr}" -X ${hex}`;
    })
    .join('\n') + '\n';
  const res = await runSpawnWithStdin('security', ['-i'], lines, 10000);
  if (res.code !== 0) {
    throw new Error(res.stderr.trim() || `macOS security exited with ${res.code}`);
  }
}

async function writeSystemCredentialsLinux(entries: CredentialWriteEntry[]): Promise<void> {
  for (const e of entries) {
    const res = await runSpawnWithStdin(
      'secret-tool',
      ['store', `--label=${e.targetName}`, 'service', e.service, 'account', e.userName],
      e.secret,
      10000
    );
    if (res.code !== 0) {
      throw new Error(res.stderr.trim() || `secret-tool exited with ${res.code}`);
    }
  }
}

export async function writeSystemCredentialsDefault(
  entries: CredentialWriteEntry[],
  platform: NodeJS.Platform = process.platform
): Promise<void> {
  if (entries.length === 0) return;
  if (platform === 'win32') {
    await writeSystemCredentialsWin32(entries);
    return;
  }
  if (platform === 'darwin') {
    await writeSystemCredentialsDarwin(entries);
    return;
  }
  await writeSystemCredentialsLinux(entries);
}

function writeFileAtomicSync(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    fs.writeFileSync(tmpPath, content, 'utf-8');
    fs.renameSync(tmpPath, filePath);
  } catch (err: any) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    if (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY') {
      fs.writeFileSync(filePath, content, 'utf-8');
      return;
    }
    throw err;
  }
}

export function updateUnifiedSessionFlagFile(flagPath: string, unified: boolean): boolean {
  if (unified) {
    fs.mkdirSync(path.dirname(flagPath), { recursive: true });
    if (!fs.existsSync(flagPath)) {
      fs.writeFileSync(flagPath, '', 'utf-8');
      return true;
    }
    return false;
  }
  if (fs.existsSync(flagPath)) {
    fs.unlinkSync(flagPath);
    return true;
  }
  return false;
}

export function updateAppStorageOnboarding(
  appStoragePath: string,
  email: string,
  isGcpTos?: boolean
): boolean {
  if (!email || !fs.existsSync(appStoragePath)) {
    return false;
  }
  try {
    const raw = fs.readFileSync(appStoragePath, 'utf-8').replace(/^\uFEFF/, '');
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return false;
    }
    let changed = false;
    if (parsed['agy.onboarding.lastLoginUsername'] !== email) {
      parsed['agy.onboarding.lastLoginUsername'] = email;
      changed = true;
    }
    if (typeof isGcpTos === 'boolean' && parsed['agy.onboarding.lastLoginIsGcpTos'] !== isGcpTos) {
      parsed['agy.onboarding.lastLoginIsGcpTos'] = isGcpTos;
      changed = true;
    }
    if (changed) {
      writeFileAtomicSync(appStoragePath, JSON.stringify(parsed, null, 2));
    }
    return changed;
  } catch {
    return false;
  }
}

export async function syncRuntimeCredentials(
  email: string,
  token: SyncTokenInput,
  options?: SyncCredentialsOptions
): Promise<SyncCredentialsResult> {
  if (!token || !token.refresh_token || !token.refresh_token.trim()) {
    throw new Error(`账号 ${email || '未知账号'} 缺少 refresh_token，无法同步系统凭据`);
  }

  const platform = options?.platform ?? process.platform;
  const homeDir = options?.homeDir ?? os.homedir();
  const nowMs = options?.nowMs ?? Date.now();
  const unified = isUnifiedToken(token);
  const geminiDir = path.join(homeDir, '.gemini');
  const unifiedFlagPath =
    options?.unifiedFlagPath ?? path.join(geminiDir, UNIFIED_SESSION_FLAG_FILENAME);
  const appStoragePath =
    options?.appStoragePath ??
    resolveAntigravityAppStoragePath({
      platform,
      homeDir,
      appDataDir: options?.appDataDir,
    });

  const unifiedPayload = buildUnifiedStoredTokenPayload(email, token, {
    nowMs,
    writerId: options?.writerId,
  });
  const legacyPayload = buildLegacyStoredTokenPayload(email, token, {
    nowMs,
    maxBytes: platform === 'win32' ? MAX_WIN32_CREDENTIAL_BLOB_BYTES : Number.MAX_SAFE_INTEGER,
  });

  const entries: CredentialWriteEntry[] = [
    {
      service: CREDENTIAL_SERVICE,
      targetName: UNIFIED_CREDENTIAL_TARGET,
      userName: UNIFIED_CREDENTIAL_USERNAME,
      secret: JSON.stringify(unifiedPayload),
    },
    {
      service: CREDENTIAL_SERVICE,
      targetName: LEGACY_CREDENTIAL_TARGET,
      userName: LEGACY_CREDENTIAL_USERNAME,
      secret: JSON.stringify(legacyPayload),
    },
  ];

  let systemCredentialsUpdated = false;
  let systemCredentialError: string | undefined;
  if (!options?.skipSystemCredentialStore) {
    try {
      const writer =
        options?.credentialWriter ??
        ((items: CredentialWriteEntry[]) => writeSystemCredentialsDefault(items, platform));
      await writer(entries);
      systemCredentialsUpdated = true;
    } catch (err: any) {
      systemCredentialError = err?.message || String(err);
    }
  }

  const unifiedFlagUpdated = updateUnifiedSessionFlagFile(unifiedFlagPath, unified);

  const updatedFiles: string[] = [];
  const jetskiTokenPath = path.join(geminiDir, 'jetski-standalone-oauth-token');
  writeFileAtomicSync(jetskiTokenPath, JSON.stringify(legacyPayload, null, 2));
  updatedFiles.push(jetskiTokenPath);

  const cliDir = path.join(geminiDir, 'antigravity-cli');
  const cliTokenPath = path.join(cliDir, 'antigravity-oauth-token');
  if (fs.existsSync(cliDir) || fs.existsSync(cliTokenPath)) {
    writeFileAtomicSync(cliTokenPath, JSON.stringify(legacyPayload, null, 2));
    updatedFiles.push(cliTokenPath);
  }

  if (updateAppStorageOnboarding(appStoragePath, email, token.is_gcp_tos)) {
    updatedFiles.push(appStoragePath);
  }

  return {
    unified,
    unifiedFlagUpdated,
    systemCredentialsUpdated,
    ...(systemCredentialError ? { systemCredentialError } : {}),
    updatedFiles,
  };
}
