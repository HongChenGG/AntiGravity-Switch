import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as os from 'os';
import * as path from 'path';
import { parseAgyHubCmdLine } from './accountQuota';

export const DEFAULT_HUB_LS_VERSION = '2.36.0';

export function resolveCloudCodeUserAgent(
  lsVersion?: string,
  platform: string = process.platform,
  arch: string = process.arch
): string {
  const osType =
    platform === 'win32'
      ? 'windows'
      : platform === 'darwin'
      ? 'darwin'
      : platform === 'linux'
      ? 'linux'
      : platform;
  const archLabel =
    arch === 'x64' ? 'amd64' : arch === 'ia32' ? '386' : arch;
  const ver = lsVersion && lsVersion.trim() ? lsVersion.trim() : DEFAULT_HUB_LS_VERSION;
  return `antigravity/hub/${ver} (os_type=${osType}; arch=${archLabel})`;
}

export interface AgyHubEndpoint {
  port: number;
  httpsPort?: number;
  csrf: string;
  lsVersion?: string;
  pid?: number;
}

export function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e: any) {
    return e?.code === 'EPERM';
  }
}

export function readHubDaemonFile(
  filePath: string,
  requireAlivePid = false
): AgyHubEndpoint | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    const data = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
    if (!data || typeof data !== 'object') return null;

    const csrf = String(data.csrfToken ?? data.csrf_token ?? '').trim();
    if (!csrf) return null;

    const pid =
      typeof data.pid === 'number' && Number.isInteger(data.pid) ? data.pid : undefined;
    if (requireAlivePid && pid !== undefined && !isPidAlive(pid)) {
      return null;
    }

    const rawHttpPort = Number(data.httpPort ?? data.http_port ?? 0);
    const rawHttpsPort = Number(data.httpsPort ?? data.https_port ?? 0);
    const port = Number.isInteger(rawHttpPort) && rawHttpPort > 0 ? rawHttpPort : 0;
    const httpsPort =
      Number.isInteger(rawHttpsPort) && rawHttpsPort > 0 ? rawHttpsPort : undefined;
    if (port <= 0 && !httpsPort) return null;

    const rawVer = typeof data.lsVersion === 'string' ? data.lsVersion.trim() : '';

    return {
      port,
      ...(httpsPort ? { httpsPort } : {}),
      csrf,
      ...(rawVer ? { lsVersion: rawVer } : {}),
      ...(pid !== undefined ? { pid } : {}),
    };
  } catch {
    return null;
  }
}

/**
 * 从 agy.exe --hub 命令行解析本地 RPC 端口与 CSRF Token；
 * 新版 agy.exe 不再将 --csrf_token 放在命令行，改为写入 ~/.gemini/<app_data_dir>/daemon/hub_<port>.json。
 */
export function resolveHubEndpointFromCmdLine(
  line: string,
  geminiRootDir = path.join(os.homedir(), '.gemini')
): AgyHubEndpoint | null {
  const parsed = parseAgyHubCmdLine(line);
  if (!parsed) return null;

  if (parsed.inlineCsrf) {
    return {
      port: parsed.port,
      csrf: parsed.inlineCsrf,
    };
  }

  const baseAppDir = path.isAbsolute(parsed.appDataDir)
    ? parsed.appDataDir
    : path.join(geminiRootDir, parsed.appDataDir);
  const daemonFile = path.join(baseAppDir, 'daemon', `hub_${parsed.port}.json`);
  return readHubDaemonFile(daemonFile, false);
}

/**
 * 直接扫描 ~/.gemini/<app_data_dir>/daemon/hub_*.json 并校验 PID 存活状态（按最新修改时间排序）。
 */
export function scanLiveHubDaemonFiles(
  geminiRootDir = path.join(os.homedir(), '.gemini'),
  appDataDirs = ['antigravity']
): AgyHubEndpoint[] {
  const candidates: Array<{ ep: AgyHubEndpoint; mtimeMs: number }> = [];
  const seen = new Set<string>();

  for (const dir of appDataDirs) {
    const baseDir = path.isAbsolute(dir) ? dir : path.join(geminiRootDir, dir);
    const daemonDir = path.join(baseDir, 'daemon');
    let entries: string[];
    try {
      entries = fs.readdirSync(daemonDir);
    } catch {
      continue;
    }

    for (const file of entries) {
      if (!/^hub_\d+\.json$/i.test(file)) continue;
      const fullPath = path.join(daemonDir, file);
      const ep = readHubDaemonFile(fullPath, true);
      if (!ep) continue;
      const key = `${ep.port}:${ep.httpsPort || 0}:${ep.csrf}`;
      if (seen.has(key)) continue;
      seen.add(key);

      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(fullPath).mtimeMs;
      } catch {}
      candidates.push({ ep, mtimeMs });
    }
  }

  candidates.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return candidates.map((c) => c.ep);
}

function sendHubRpcOnce(
  ep: AgyHubEndpoint,
  methodName: string,
  body: string,
  useHttps: boolean,
  port: number,
  timeoutMs: number
): Promise<any | null> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: any | null) => {
      if (!settled) {
        settled = true;
        resolve(val);
      }
    };

    const reqOptions = {
      hostname: '127.0.0.1',
      port,
      path: `/exa.language_server_pb.LanguageServerService/${methodName}`,
      method: 'POST',
      timeout: timeoutMs,
      headers: {
        'Content-Type': 'application/json',
        'Connect-Protocol-Version': '1',
        'x-codeium-csrf-token': ep.csrf,
        'Content-Length': Buffer.byteLength(body),
      },
      ...(useHttps ? { rejectUnauthorized: false } : {}),
    };

    const onResponse = (res: http.IncomingMessage) => {
      let raw = '';
      res.on('data', (chunk) => (raw += chunk));
      res.on('end', () => {
        if (!res.statusCode || res.statusCode < 200 || res.statusCode >= 300) {
          finish(null);
          return;
        }
        try {
          finish(JSON.parse(raw));
        } catch {
          finish(null);
        }
      });
    };

    const req = useHttps
      ? https.request(reqOptions, onResponse)
      : http.request(reqOptions, onResponse);

    req.on('error', () => finish(null));
    req.on('timeout', () => {
      req.destroy();
      finish(null);
    });

    req.write(body);
    req.end();
  });
}

export async function queryAgyHubRpc(
  ep: AgyHubEndpoint,
  methodName: string,
  bodyObj: Record<string, any> = {},
  timeoutMs = 1800
): Promise<any | null> {
  const body = JSON.stringify(bodyObj);
  if (ep.port > 0) {
    const httpRes = await sendHubRpcOnce(ep, methodName, body, false, ep.port, timeoutMs);
    if (httpRes !== null) return httpRes;
  }
  if (ep.httpsPort && ep.httpsPort > 0) {
    return sendHubRpcOnce(ep, methodName, body, true, ep.httpsPort, timeoutMs);
  }
  return null;
}
