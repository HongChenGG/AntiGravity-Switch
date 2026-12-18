"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MAX_WIN32_CREDENTIAL_BLOB_BYTES = exports.UNIFIED_SESSION_FLAG_FILENAME = exports.LEGACY_CREDENTIAL_USERNAME = exports.LEGACY_CREDENTIAL_TARGET = exports.UNIFIED_CREDENTIAL_USERNAME = exports.UNIFIED_CREDENTIAL_TARGET = exports.CREDENTIAL_SERVICE = void 0;
exports.isUnifiedToken = isUnifiedToken;
exports.resolveTokenExpiryIso = resolveTokenExpiryIso;
exports.createWriterId = createWriterId;
exports.buildUnifiedStoredTokenPayload = buildUnifiedStoredTokenPayload;
exports.buildLegacyStoredTokenPayload = buildLegacyStoredTokenPayload;
exports.resolveAntigravityAppStoragePath = resolveAntigravityAppStoragePath;
exports.writeSystemCredentialsDefault = writeSystemCredentialsDefault;
exports.updateUnifiedSessionFlagFile = updateUnifiedSessionFlagFile;
exports.updateAppStorageOnboarding = updateAppStorageOnboarding;
exports.syncRuntimeCredentials = syncRuntimeCredentials;
const crypto = __importStar(require("crypto"));
const fs = __importStar(require("fs"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const child_process_1 = require("child_process");
exports.CREDENTIAL_SERVICE = 'gemini';
exports.UNIFIED_CREDENTIAL_TARGET = 'gemini:antigravity-unified';
exports.UNIFIED_CREDENTIAL_USERNAME = 'antigravity-unified';
exports.LEGACY_CREDENTIAL_TARGET = 'gemini:antigravity';
exports.LEGACY_CREDENTIAL_USERNAME = 'antigravity';
exports.UNIFIED_SESSION_FLAG_FILENAME = 'antigravity-unified-session';
exports.MAX_WIN32_CREDENTIAL_BLOB_BYTES = 2500;
function isUnifiedToken(token) {
    return token.unified === true || token.oauth_client_key === 'unified';
}
function resolveTokenExpiryIso(token, nowMs = Date.now()) {
    if (typeof token.expiry === 'string' && token.expiry.trim()) {
        const parsed = Date.parse(token.expiry.trim());
        if (!Number.isNaN(parsed)) {
            return token.expiry.trim();
        }
    }
    if (typeof token.expiry_timestamp === 'number' &&
        Number.isFinite(token.expiry_timestamp) &&
        token.expiry_timestamp > 0) {
        return new Date(token.expiry_timestamp * 1000).toISOString();
    }
    if (typeof token.expires_in === 'number' &&
        Number.isFinite(token.expires_in) &&
        token.expires_in > 0) {
        return new Date(nowMs + token.expires_in * 1000).toISOString();
    }
    return new Date(nowMs + 3600 * 1000).toISOString();
}
function createWriterId() {
    return crypto
        .randomBytes(32)
        .toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=+$/, '');
}
function buildUnifiedStoredTokenPayload(email, token, options) {
    const nowMs = options?.nowMs ?? Date.now();
    const cleanEmail = String(email || token.email || '').trim();
    const expiryIso = resolveTokenExpiryIso(token, nowMs);
    const aicodeSignOutMarker = Number.isFinite(token.aicode_scope_sign_out_attempted_at) &&
        Number(token.aicode_scope_sign_out_attempted_at) > 0
        ? Math.floor(Number(token.aicode_scope_sign_out_attempted_at))
        : Math.floor(nowMs / 1000);
    const payload = {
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
function buildLegacyStoredTokenPayload(email, token, options) {
    const nowMs = options?.nowMs ?? Date.now();
    const maxBytes = options?.maxBytes ?? exports.MAX_WIN32_CREDENTIAL_BLOB_BYTES;
    const cleanEmail = String(email || token.email || '').trim();
    const expiryIso = resolveTokenExpiryIso(token, nowMs);
    const aicodeSignOutMarker = Number.isFinite(token.aicode_scope_sign_out_attempted_at) &&
        Number(token.aicode_scope_sign_out_attempted_at) > 0
        ? Math.floor(Number(token.aicode_scope_sign_out_attempted_at))
        : Math.floor(nowMs / 1000);
    const payload = {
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
function resolveAntigravityAppStoragePath(options) {
    const platform = options?.platform ?? process.platform;
    const homeDir = options?.homeDir ?? os.homedir();
    if (platform === 'win32') {
        const appData = options?.appDataDir || process.env.APPDATA || path.join(homeDir, 'AppData', 'Roaming');
        return path.join(appData, 'Antigravity', 'app_storage.json');
    }
    if (platform === 'darwin') {
        return path.join(homeDir, 'Library', 'Application Support', 'Antigravity', 'app_storage.json');
    }
    const xdgConfig = process.env.XDG_CONFIG_HOME || path.join(homeDir, '.config');
    return path.join(xdgConfig, 'Antigravity', 'app_storage.json');
}
function runSpawnWithStdin(command, args, stdinText, timeoutMs = 10000) {
    return new Promise((resolve, reject) => {
        const child = (0, child_process_1.spawn)(command, args, {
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
                }
                catch { }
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
async function writeSystemCredentialsWin32(entries) {
    const encodedCommand = Buffer.from(WIN32_CRED_WRITE_SCRIPT, 'utf16le').toString('base64');
    const payload = JSON.stringify(entries.map((e) => ({
        targetName: e.targetName,
        userName: e.userName,
        secret: e.secret,
    })));
    const res = await runSpawnWithStdin('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodedCommand], payload, 12000);
    if (res.code !== 0) {
        throw new Error(res.stderr.trim() || res.stdout.trim() || `PowerShell exited with ${res.code}`);
    }
}
async function writeSystemCredentialsDarwin(entries) {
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
async function writeSystemCredentialsLinux(entries) {
    for (const e of entries) {
        const res = await runSpawnWithStdin('secret-tool', ['store', `--label=${e.targetName}`, 'service', e.service, 'account', e.userName], e.secret, 10000);
        if (res.code !== 0) {
            throw new Error(res.stderr.trim() || `secret-tool exited with ${res.code}`);
        }
    }
}
async function writeSystemCredentialsDefault(entries, platform = process.platform) {
    if (entries.length === 0)
        return;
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
function writeFileAtomicSync(filePath, content) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
    try {
        fs.writeFileSync(tmpPath, content, 'utf-8');
        fs.renameSync(tmpPath, filePath);
    }
    catch (err) {
        try {
            fs.unlinkSync(tmpPath);
        }
        catch { }
        if (err?.code === 'EPERM' || err?.code === 'EACCES' || err?.code === 'EBUSY') {
            fs.writeFileSync(filePath, content, 'utf-8');
            return;
        }
        throw err;
    }
}
function updateUnifiedSessionFlagFile(flagPath, unified) {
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
function updateAppStorageOnboarding(appStoragePath, email, isGcpTos) {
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
    }
    catch {
        return false;
    }
}
async function syncRuntimeCredentials(email, token, options) {
    if (!token || !token.refresh_token || !token.refresh_token.trim()) {
        throw new Error(`账号 ${email || '未知账号'} 缺少 refresh_token，无法同步系统凭据`);
    }
    const platform = options?.platform ?? process.platform;
    const homeDir = options?.homeDir ?? os.homedir();
    const nowMs = options?.nowMs ?? Date.now();
    const unified = isUnifiedToken(token);
    const geminiDir = path.join(homeDir, '.gemini');
    const unifiedFlagPath = options?.unifiedFlagPath ?? path.join(geminiDir, exports.UNIFIED_SESSION_FLAG_FILENAME);
    const appStoragePath = options?.appStoragePath ??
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
        maxBytes: platform === 'win32' ? exports.MAX_WIN32_CREDENTIAL_BLOB_BYTES : Number.MAX_SAFE_INTEGER,
    });
    const entries = [
        {
            service: exports.CREDENTIAL_SERVICE,
            targetName: exports.UNIFIED_CREDENTIAL_TARGET,
            userName: exports.UNIFIED_CREDENTIAL_USERNAME,
            secret: JSON.stringify(unifiedPayload),
        },
        {
            service: exports.CREDENTIAL_SERVICE,
            targetName: exports.LEGACY_CREDENTIAL_TARGET,
            userName: exports.LEGACY_CREDENTIAL_USERNAME,
            secret: JSON.stringify(legacyPayload),
        },
    ];
    let systemCredentialsUpdated = false;
    let systemCredentialError;
    if (!options?.skipSystemCredentialStore) {
        try {
            const writer = options?.credentialWriter ??
                ((items) => writeSystemCredentialsDefault(items, platform));
            await writer(entries);
            systemCredentialsUpdated = true;
        }
        catch (err) {
            systemCredentialError = err?.message || String(err);
        }
    }
    const unifiedFlagUpdated = updateUnifiedSessionFlagFile(unifiedFlagPath, unified);
    const updatedFiles = [];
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
//# sourceMappingURL=credentialSync.js.map