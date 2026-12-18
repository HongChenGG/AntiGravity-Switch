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
exports.ANTIGRAVITY_OAUTH_SCOPES = exports.AICODE_OAUTH_SCOPE = exports.resolveCloudCodeUserAgent = exports.DEFAULT_HUB_LS_VERSION = void 0;
exports.normalizeGrantedScopes = normalizeGrantedScopes;
exports.hasAICodeScope = hasAICodeScope;
exports.fetchAccessTokenScopeInfo = fetchAccessTokenScopeInfo;
exports.resolveOAuthClientCandidates = resolveOAuthClientCandidates;
exports.requestGoogleApi = requestGoogleApi;
exports.fetchAvailableModelsOnline = fetchAvailableModelsOnline;
exports.retrieveUserQuotaSummaryOnline = retrieveUserQuotaSummaryOnline;
exports.exchangeRefreshToken = exchangeRefreshToken;
exports.resolveTokenInfo = resolveTokenInfo;
exports.loginWithGoogleBrowser = loginWithGoogleBrowser;
const fs = __importStar(require("fs"));
const http = __importStar(require("http"));
const https = __importStar(require("https"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const url_1 = require("url");
const vscode = __importStar(require("vscode"));
const accountQuota_1 = require("./accountQuota");
const hubClient_1 = require("./hubClient");
Object.defineProperty(exports, "DEFAULT_HUB_LS_VERSION", { enumerable: true, get: function () { return hubClient_1.DEFAULT_HUB_LS_VERSION; } });
Object.defineProperty(exports, "resolveCloudCodeUserAgent", { enumerable: true, get: function () { return hubClient_1.resolveCloudCodeUserAgent; } });
const utils_1 = require("./utils");
const CLIENT_ID_REGEX = /[0-9]{10,15}-[a-z0-9]{20,45}\.apps\.googleusercontent\.com/g;
// Google client secrets in Antigravity binaries are "GOCSPX-" + 28 chars.
// Do not use a greedy upper bound here: Go string tables concatenate adjacent
// strings, so {24,40} consumes bytes from the next string and caches a corrupt
// client secret, which makes every refresh fail with invalid_client.
const CLIENT_SECRET_REGEX = /GOCSPX-[A-Za-z0-9_-]{28}/g;
exports.AICODE_OAUTH_SCOPE = 'https://www.googleapis.com/auth/aicode';
exports.ANTIGRAVITY_OAUTH_SCOPES = Object.freeze([
    'openid',
    'https://www.googleapis.com/auth/userinfo.email',
    'https://www.googleapis.com/auth/userinfo.profile',
    'https://www.googleapis.com/auth/cloud-platform',
    'https://www.googleapis.com/auth/cclog',
    'https://www.googleapis.com/auth/experimentsandconfigs',
    exports.AICODE_OAUTH_SCOPE,
]);
function normalizeGrantedScopes(raw) {
    if (Array.isArray(raw)) {
        return [...new Set(raw.map((v) => String(v || '').trim()).filter(Boolean))];
    }
    return [...new Set(String(raw || '').split(/\s+/).map((v) => v.trim()).filter(Boolean))];
}
function hasAICodeScope(raw) {
    return normalizeGrantedScopes(raw).includes(exports.AICODE_OAUTH_SCOPE);
}
/**
 * Ask Google which scopes this access token actually carries. A refresh grant
 * can only keep/reduce scopes that were present at original consent time; it
 * cannot add aicode later. So this is the authoritative way to tell whether a
 * token is usable by Antigravity 2.41.3+ before overwriting live credentials.
 */
async function fetchAccessTokenScopeInfo(accessToken) {
    const token = String(accessToken || '').trim();
    if (!token) {
        return { ok: false, scopes: [], hasAICodeScope: false, error: '缺少 access_token' };
    }
    try {
        const res = await requestGoogleApi(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(token)}`);
        if (res.status === 200 && res.data && typeof res.data === 'object') {
            const scopes = normalizeGrantedScopes(res.data.scope);
            return {
                ok: true,
                scopes,
                hasAICodeScope: scopes.includes(exports.AICODE_OAUTH_SCOPE),
                status: res.status,
            };
        }
        return {
            ok: false,
            scopes: [],
            hasAICodeScope: false,
            status: res.status,
            error: String(res.data?.error_description || res.data?.error || '') ||
                `Google tokeninfo HTTP ${res.status}`,
        };
    }
    catch (err) {
        return {
            ok: false,
            scopes: [],
            hasAICodeScope: false,
            error: err?.message || String(err),
        };
    }
}
let memoryOAuthCache = null;
function getOAuthCacheFilePath() {
    return path.join((0, utils_1.getAntigravityToolsDir)(), 'oauth_clients.json');
}
function readDiskOAuthCache() {
    if (memoryOAuthCache) {
        return memoryOAuthCache;
    }
    const cachePath = getOAuthCacheFilePath();
    try {
        if (fs.existsSync(cachePath)) {
            const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf-8'));
            if (parsed && typeof parsed === 'object') {
                memoryOAuthCache = parsed;
                return parsed;
            }
        }
    }
    catch { }
    return {};
}
function saveDiskOAuthCache(cache) {
    memoryOAuthCache = cache;
    const cachePath = getOAuthCacheFilePath();
    try {
        fs.mkdirSync(path.dirname(cachePath), { recursive: true });
        fs.writeFileSync(cachePath, JSON.stringify(cache, null, 2), { encoding: 'utf-8', mode: 0o600 });
    }
    catch { }
}
function getLocalBinaryCandidates() {
    const home = os.homedir();
    const list = [];
    const switchExe = (0, utils_1.resolveAgySwitchPath)();
    if (switchExe) {
        list.push(switchExe);
    }
    if (process.platform === 'win32') {
        list.push(path.join(home, '.gemini', 'bin', 'agy.exe'));
        const localApp = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
        list.push(path.join(localApp, 'Programs', 'antigravity', 'resources', 'bin', 'language_server.exe'));
    }
    else if (process.platform === 'darwin') {
        list.push(path.join(home, '.gemini', 'bin', 'agy'));
        list.push('/Applications/Antigravity.app/Contents/Resources/bin/language_server');
        list.push(path.join(home, 'Applications', 'Antigravity.app', 'Contents/Resources/bin/language_server'));
    }
    else {
        list.push(path.join(home, '.gemini', 'bin', 'agy'));
        list.push('/usr/share/antigravity/resources/bin/language_server');
        list.push(path.join(home, '.local', 'share', 'antigravity', 'resources', 'bin', 'language_server'));
    }
    return list.filter((p) => {
        try {
            return Boolean(p) && fs.existsSync(p);
        }
        catch {
            return false;
        }
    });
}
function scanBinaryOAuthStrings(filePath) {
    try {
        const text = fs.readFileSync(filePath).toString('latin1');
        const ids = [...new Set(text.match(CLIENT_ID_REGEX) || [])];
        const secrets = [...new Set(text.match(CLIENT_SECRET_REGEX) || [])];
        return { ids, secrets };
    }
    catch {
        return { ids: [], secrets: [] };
    }
}
function ensureLocalOAuthDiscovery() {
    const existing = readDiskOAuthCache();
    const binaries = getLocalBinaryCandidates();
    const fingerprint = binaries
        .map((p) => {
        try {
            const st = fs.statSync(p);
            return `${p}:${Math.floor(st.mtimeMs)}:${st.size}`;
        }
        catch {
            return p;
        }
    })
        .join('|');
    if (existing.binaryFingerprint === fingerprint &&
        Array.isArray(existing.candidateIds) &&
        existing.candidateIds.length > 0 &&
        Array.isArray(existing.candidateSecrets) &&
        existing.candidateSecrets.length > 0) {
        return existing;
    }
    const verifiedPairs = { ...(existing.verifiedPairs || {}) };
    const allIds = [];
    const allSecrets = [];
    const switchExe = (0, utils_1.resolveAgySwitchPath)();
    for (const binPath of binaries) {
        const { ids, secrets } = scanBinaryOAuthStrings(binPath);
        if (switchExe && binPath === switchExe && ids.length === 1 && secrets.length === 1) {
            verifiedPairs.antigravity_enterprise = {
                clientId: ids[0],
                clientSecret: secrets[0],
            };
        }
        for (const id of ids) {
            if (!allIds.includes(id))
                allIds.push(id);
        }
        for (const sec of secrets) {
            if (!allSecrets.includes(sec))
                allSecrets.push(sec);
        }
    }
    // A cached "verified" pair can still become stale after an Antigravity
    // update rotates a client secret (or after an older greedy regex cached
    // trailing garbage). Only keep verified pairs whose secret was rediscovered
    // verbatim from the current binaries.
    const discoveredSecrets = new Set(allSecrets);
    for (const key of ['antigravity_enterprise', 'unified']) {
        const pair = verifiedPairs[key];
        if (pair && !discoveredSecrets.has(pair.clientSecret)) {
            delete verifiedPairs[key];
        }
    }
    const nextCache = {
        binaryFingerprint: fingerprint,
        verifiedPairs,
        candidateIds: allIds,
        candidateSecrets: allSecrets,
    };
    if (allIds.length > 0 && allSecrets.length > 0) {
        saveDiskOAuthCache(nextCache);
    }
    return nextCache;
}
function recordVerifiedOAuthPair(key, clientId, clientSecret) {
    const cache = readDiskOAuthCache();
    const prev = cache.verifiedPairs?.[key];
    if (prev && prev.clientId === clientId && prev.clientSecret === clientSecret) {
        return;
    }
    saveDiskOAuthCache({
        ...cache,
        verifiedPairs: {
            ...(cache.verifiedPairs || {}),
            [key]: { clientId, clientSecret },
        },
    });
}
function resolveOAuthClientCandidates(preferredKey) {
    const wantUnifiedFirst = preferredKey === 'unified';
    const result = [];
    const seen = new Set();
    const pushPair = (key, clientId, clientSecret) => {
        const id = (clientId || '').trim();
        const sec = (clientSecret || '').trim();
        if (!id || !sec)
            return;
        const dedup = `${id}::${sec}`;
        if (seen.has(dedup))
            return;
        seen.add(dedup);
        result.push({ key, clientId: id, clientSecret: sec });
    };
    const envLegacyId = process.env.ANTIGRAVITY_OAUTH_CLIENT_ID;
    const envLegacySecret = process.env.ANTIGRAVITY_OAUTH_CLIENT_SECRET;
    const envUnifiedId = process.env.ANTIGRAVITY_UNIFIED_CLIENT_ID;
    const envUnifiedSecret = process.env.ANTIGRAVITY_UNIFIED_CLIENT_SECRET;
    const cache = ensureLocalOAuthDiscovery();
    const legacyVerified = cache.verifiedPairs?.antigravity_enterprise;
    const unifiedVerified = cache.verifiedPairs?.unified;
    if (wantUnifiedFirst) {
        pushPair('unified', envUnifiedId, envUnifiedSecret);
        pushPair('unified', unifiedVerified?.clientId, unifiedVerified?.clientSecret);
    }
    else {
        pushPair('antigravity_enterprise', envLegacyId, envLegacySecret);
        pushPair('antigravity_enterprise', legacyVerified?.clientId, legacyVerified?.clientSecret);
        pushPair('unified', envUnifiedId, envUnifiedSecret);
        pushPair('unified', unifiedVerified?.clientId, unifiedVerified?.clientSecret);
    }
    const ids = cache.candidateIds || [];
    const secrets = cache.candidateSecrets || [];
    const knownLegacyId = envLegacyId || legacyVerified?.clientId;
    const inferKey = (id) => {
        if (knownLegacyId) {
            return id === knownLegacyId ? 'antigravity_enterprise' : 'unified';
        }
        return wantUnifiedFirst ? 'unified' : 'antigravity_enterprise';
    };
    // 同下标优先配对，再补充交叉候选，确保首次即可自动命中并写入本地缓存
    const maxLen = Math.max(ids.length, secrets.length);
    for (let i = 0; i < maxLen; i++) {
        if (ids[i] && secrets[i]) {
            if (wantUnifiedFirst && knownLegacyId && ids[i] === knownLegacyId)
                continue;
            pushPair(inferKey(ids[i]), ids[i], secrets[i]);
        }
    }
    if (wantUnifiedFirst) {
        pushPair('antigravity_enterprise', envLegacyId, envLegacySecret);
        pushPair('antigravity_enterprise', legacyVerified?.clientId, legacyVerified?.clientSecret);
    }
    for (const id of ids) {
        for (const sec of secrets) {
            pushPair(inferKey(id), id, sec);
        }
    }
    return result;
}
function requestGoogleApi(urlStr, postData, extraHeaders) {
    return new Promise((resolve, reject) => {
        const url = new url_1.URL(urlStr);
        let settled = false;
        const settle = (fn) => {
            if (!settled) {
                settled = true;
                fn();
            }
        };
        const ok = (status, body) => settle(() => {
            let data = body;
            try {
                data = JSON.parse(body);
            }
            catch { }
            resolve({ status: status || 200, data });
        });
        const fail = (err) => settle(() => reject(err));
        const buildHeaders = (withHost) => {
            const headers = {};
            if (withHost) {
                headers.Host = withHost;
            }
            if (postData !== undefined) {
                headers['Content-Type'] = 'application/x-www-form-urlencoded';
                headers['Content-Length'] = Buffer.byteLength(postData);
            }
            if (extraHeaders) {
                for (const [k, v] of Object.entries(extraHeaders)) {
                    headers[k] = v;
                }
            }
            return headers;
        };
        let directTried = false;
        const doDirect = () => {
            // timeout 与 error 可能先后触发，直连重试只允许一次
            if (directTried) {
                return;
            }
            directTried = true;
            const req = https.request(urlStr, {
                method: postData !== undefined ? 'POST' : 'GET',
                headers: buildHeaders(),
                timeout: 15000,
            }, (res) => {
                let body = '';
                res.on('data', (d) => (body += d));
                res.on('end', () => ok(res.statusCode, body));
            });
            req.on('error', fail);
            req.on('timeout', () => req.destroy(new Error('请求 Google 超时 (直连)')));
            if (postData !== undefined)
                req.write(postData);
            req.end();
        };
        // 代理地址来自用户配置或环境变量；不再硬编码 127.0.0.1:7897，
        // 否则未开代理的用户每个请求都要先等一次 CONNECT 失败。
        const proxyUrl = (0, utils_1.getProxyUrl)();
        if (!proxyUrl) {
            doDirect();
            return;
        }
        let proxyHostname = '127.0.0.1';
        let proxyPort = 8080;
        try {
            const pUrl = new url_1.URL(proxyUrl.startsWith('http') ? proxyUrl : `http://${proxyUrl}`);
            proxyHostname = pUrl.hostname;
            proxyPort = parseInt(pUrl.port, 10) || 8080;
        }
        catch {
            doDirect();
            return;
        }
        const proxyReq = http.request({
            host: proxyHostname,
            port: proxyPort,
            method: 'CONNECT',
            path: `${url.host}:443`,
            timeout: 5000,
        });
        proxyReq.on('connect', (res, socket) => {
            if (res.statusCode !== 200) {
                proxyReq.destroy();
                doDirect();
                return;
            }
            const tlsReq = https.request({
                host: url.hostname,
                port: 443,
                path: url.pathname + url.search,
                method: postData !== undefined ? 'POST' : 'GET',
                headers: buildHeaders(url.hostname),
                socket: socket,
                agent: false,
                timeout: 15000,
            }, (tlsRes) => {
                let body = '';
                tlsRes.on('data', (d) => (body += d));
                tlsRes.on('end', () => ok(tlsRes.statusCode, body));
            });
            tlsReq.on('error', () => {
                try {
                    socket.destroy();
                }
                catch { }
                doDirect();
            });
            tlsReq.on('timeout', () => tlsReq.destroy(new Error('请求 Google 超时 (代理)')));
            if (postData !== undefined)
                tlsReq.write(postData);
            tlsReq.end();
        });
        proxyReq.on('error', () => {
            doDirect();
        });
        proxyReq.on('timeout', () => {
            proxyReq.destroy();
            doDirect();
        });
        proxyReq.end();
    });
}
const CLOUD_CODE_HOSTS = [
    'https://daily-cloudcode-pa.googleapis.com',
    'https://daily-cloudcode-pa.sandbox.googleapis.com',
    'https://cloudcode-pa.googleapis.com',
];
async function postCloudCodeRpc(method, accessToken, projectId, lsVersion, parse) {
    const trimmedProj = typeof projectId === 'string' ? projectId.trim() : '';
    const payload = trimmedProj ? JSON.stringify({ project: trimmedProj }) : '{}';
    const headers = {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        'User-Agent': (0, hubClient_1.resolveCloudCodeUserAgent)(lsVersion),
    };
    for (const host of CLOUD_CODE_HOSTS) {
        const endpoint = `${host}/v1internal:${method}`;
        try {
            let res = await requestGoogleApi(endpoint, payload, headers);
            if (res.status === 400 && trimmedProj) {
                res = await requestGoogleApi(endpoint, '{}', headers);
            }
            if (res.status === 200 && res.data) {
                const parsed = parse(res.data);
                if (parsed !== null) {
                    return parsed;
                }
            }
        }
        catch {
            // try next endpoint
        }
    }
    return null;
}
/**
 * 内存级或持久化回退查询：使用现代 Hub User-Agent 请求 Cloud Code fetchAvailableModels，
 * 获取实时模型列表（如 Gemini 4 Neon/Carbon/Hydrogen、Opus 5.5）与各模型剩余比例。
 */
async function fetchAvailableModelsOnline(accessToken, projectId, lsVersion) {
    const result = await postCloudCodeRpc('fetchAvailableModels', accessToken, projectId, lsVersion, (data) => {
        if (!data || typeof data.models !== 'object' || !data.models) {
            return null;
        }
        const list = [];
        for (const [modelName, info] of Object.entries(data.models)) {
            if (!info || typeof info !== 'object' || info.disabled === true)
                continue;
            const qInfo = info.quotaInfo && typeof info.quotaInfo === 'object' ? info.quotaInfo : {};
            const resetTime = typeof qInfo.resetTime === 'string' ? qInfo.resetTime : '';
            const rawFrac = typeof qInfo.remainingFraction === 'number' && !isNaN(qInfo.remainingFraction)
                ? Math.max(0, Math.min(1, qInfo.remainingFraction))
                : resetTime !== ''
                    ? 0
                    : 1;
            const bucketId = typeof info.quotaBucketId === 'string' && info.quotaBucketId
                ? info.quotaBucketId
                : typeof qInfo.quotaBucketId === 'string' && qInfo.quotaBucketId
                    ? qInfo.quotaBucketId
                    : undefined;
            list.push({
                name: modelName,
                percentage: Math.round(rawFrac * 100),
                observed_remaining_fraction: rawFrac,
                reset_time: resetTime,
                display_name: typeof info.displayName === 'string' ? info.displayName : undefined,
                ...(bucketId ? { quota_bucket_id: bucketId } : {}),
            });
        }
        return list.length > 0 ? list : null;
    });
    return result ?? [];
}
/**
 * 使用现代 Hub User-Agent 直接请求 Cloud Code retrieveUserQuotaSummary，
 * 补齐旧版 agy-switch CLI 可能遗漏的 Gemini Models 周限额 / 5h 限额分组。
 */
async function retrieveUserQuotaSummaryOnline(accessToken, projectId, lsVersion) {
    const result = await postCloudCodeRpc('retrieveUserQuotaSummary', accessToken, projectId, lsVersion, (data) => {
        const groups = (0, accountQuota_1.normalizeCloudCodeQuotaSummary)(data);
        return groups.length > 0 ? groups : null;
    });
    return result ?? [];
}
async function requestTokenRefreshWithClient(refreshToken, clientId, clientSecret) {
    const params = new url_1.URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken.trim(),
        grant_type: 'refresh_token',
    }).toString();
    return requestGoogleApi('https://oauth2.googleapis.com/token', params);
}
async function exchangeRefreshToken(refreshToken, oauthClientKey) {
    const candidates = resolveOAuthClientCandidates(oauthClientKey);
    if (candidates.length === 0) {
        throw new Error('未在本地检测到 Antigravity / agy.exe 客户端配置，无法刷新 OAuth 凭据。');
    }
    let tokenRes = null;
    let matchedKey = oauthClientKey === 'unified' ? 'unified' : 'antigravity_enterprise';
    for (const candidate of candidates) {
        const res = await requestTokenRefreshWithClient(refreshToken, candidate.clientId, candidate.clientSecret);
        tokenRes = res;
        if (res.status === 200 && res.data?.access_token) {
            matchedKey = candidate.key;
            recordVerifiedOAuthPair(candidate.key, candidate.clientId, candidate.clientSecret);
            break;
        }
        const errCode = res.data?.error;
        if (errCode !== 'unauthorized_client' && errCode !== 'invalid_client') {
            break;
        }
    }
    if (!tokenRes || tokenRes.status !== 200 || !tokenRes.data?.access_token) {
        throw new Error(`Google 校验 Refresh Token 失败: ${tokenRes?.data?.error_description || JSON.stringify(tokenRes?.data)}`);
    }
    const accToken = tokenRes.data.access_token;
    const idToken = tokenRes.data.id_token || '';
    const expiresIn = typeof tokenRes.data.expires_in === 'number' && Number.isFinite(tokenRes.data.expires_in)
        ? tokenRes.data.expires_in
        : undefined;
    let email = '';
    let name = '';
    if (idToken) {
        try {
            const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString('utf8'));
            email = payload.email || '';
            name = payload.name || '';
        }
        catch { }
    }
    if (!email && accToken) {
        try {
            const infoRes = await requestGoogleApi(`https://oauth2.googleapis.com/tokeninfo?access_token=${accToken}`);
            email = infoRes.data.email || '';
        }
        catch { }
    }
    return {
        email: email || '',
        accessToken: accToken,
        idToken,
        name,
        expiresIn,
        oauthClientKey: matchedKey,
    };
}
/**
 * Parses user input which can be:
 * 1. A JSON object with token/refresh_token
 * 2. A raw refresh_token string (1//...)
 * 3. An access_token string (ya29...)
 */
async function resolveTokenInfo(rawInput) {
    const trimmed = rawInput.trim();
    // 1. JSON object format
    if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        let parsed = null;
        try {
            parsed = JSON.parse(trimmed);
        }
        catch {
            // 不是合法 JSON，按裸 Token 字符串继续处理
        }
        if (parsed && typeof parsed === 'object') {
            const tokenObj = parsed.token || parsed;
            const refreshToken = tokenObj.refresh_token || parsed.refresh_token || '';
            let accessToken = tokenObj.access_token || parsed.access_token || '';
            let idToken = tokenObj.id_token || parsed.id_token || '';
            let email = parsed.email || tokenObj.email || '';
            let name = parsed.name || tokenObj.name || '';
            if (!email && idToken) {
                try {
                    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString('utf8'));
                    email = payload.email || '';
                    name = payload.name || name;
                }
                catch { }
            }
            const rawClientKey = parsed.unified === true || tokenObj.unified === true
                ? 'unified'
                : tokenObj.oauth_client_key || parsed.oauth_client_key || undefined;
            if (refreshToken) {
                let resolvedClientKey = rawClientKey;
                if (!email) {
                    try {
                        const resolved = await exchangeRefreshToken(refreshToken, rawClientKey);
                        email = resolved.email || email;
                        name = resolved.name || name;
                        resolvedClientKey = resolved.oauthClientKey || resolvedClientKey;
                        if (!accessToken && resolved.accessToken)
                            accessToken = resolved.accessToken;
                        if (!idToken && resolved.idToken)
                            idToken = resolved.idToken;
                    }
                    catch { }
                }
                let scopeInfo = null;
                if (accessToken) {
                    scopeInfo = await fetchAccessTokenScopeInfo(accessToken).catch(() => null);
                }
                return {
                    email: email || '',
                    refreshToken,
                    accessToken,
                    idToken,
                    name: name || (email ? email.split('@')[0] : 'User'),
                    ...(resolvedClientKey ? { oauthClientKey: resolvedClientKey } : {}),
                    ...(scopeInfo?.ok
                        ? { grantedScopes: scopeInfo.scopes, hasAICodeScope: scopeInfo.hasAICodeScope }
                        : {}),
                };
            }
            // 合法 JSON 但缺 refresh_token：直接报错，
            // 不能把整段 JSON 当成裸 Token 拿去 Google 换取并写入账号池
            throw new Error(accessToken
                ? 'JSON 凭据中只有 access_token（1 小时就过期），缺少 refresh_token，无法导入。'
                : 'JSON 凭据中未找到 refresh_token 字段。');
        }
    }
    // 2. Direct Refresh Token (starts with 1// or 40+ chars)
    if (trimmed.startsWith('1//') || trimmed.length >= 40) {
        try {
            const resolved = await exchangeRefreshToken(trimmed);
            const scopeInfo = resolved.accessToken
                ? await fetchAccessTokenScopeInfo(resolved.accessToken).catch(() => null)
                : null;
            return {
                email: resolved.email,
                refreshToken: trimmed,
                accessToken: resolved.accessToken,
                idToken: resolved.idToken,
                name: resolved.name || (resolved.email ? resolved.email.split('@')[0] : 'User'),
                ...(resolved.oauthClientKey ? { oauthClientKey: resolved.oauthClientKey } : {}),
                ...(scopeInfo?.ok
                    ? { grantedScopes: scopeInfo.scopes, hasAICodeScope: scopeInfo.hasAICodeScope }
                    : {}),
            };
        }
        catch (e) {
            console.warn('Google online resolution warning:', e);
            return {
                email: '',
                refreshToken: trimmed,
            };
        }
    }
    throw new Error('无法识别的 Token 格式。请提供有效的 Refresh Token (以 1// 开头) 或包含凭据的 JSON。');
}
/**
 * Launch system browser and authenticate with Google OAuth loopback flow
 */
function respondPage(res, status, icon, title, message) {
    try {
        res.writeHead(status, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(`<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <title>AntiGravity 授权</title>
  <style>
    body { background: #0b1120; color: #f8fafc; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
    .card { background: #121929; border: 1px solid #1d283f; padding: 48px; border-radius: 16px; text-align: center; box-shadow: 0 12px 40px rgba(0,0,0,0.5); max-width: 450px; }
    h1 { color: #10b981; font-size: 24px; margin-bottom: 12px; }
    p { color: #94a3b8; font-size: 15px; line-height: 1.6; word-break: break-all; }
  </style>
</head>
<body>
  <div class="card">
    <div style="font-size: 48px; margin-bottom: 16px;">${icon}</div>
    <h1>${title}</h1>
    <p>${message}</p>
  </div>
</body>
</html>`);
    }
    catch { }
}
function loginWithGoogleBrowser() {
    return new Promise((resolve, reject) => {
        const candidates = resolveOAuthClientCandidates('antigravity_enterprise');
        if (candidates.length === 0) {
            reject(new Error('未在本地检测到 Antigravity / agy.exe 客户端配置，无法发起浏览器 OAuth 登录。'));
            return;
        }
        const authClientId = candidates[0].clientId;
        const matchingSecrets = candidates
            .filter((c) => c.clientId === authClientId)
            .map((c) => c.clientSecret);
        let resolved = false;
        let server;
        server = http.createServer(async (req, res) => {
            try {
                const address = server.address();
                const currentPort = address ? address.port : 0;
                const reqUrl = new url_1.URL(req.url || '/', `http://127.0.0.1:${currentPort}`);
                if (reqUrl.pathname === '/oauth-callback') {
                    const code = reqUrl.searchParams.get('code');
                    const error = reqUrl.searchParams.get('error');
                    if (error) {
                        respondPage(res, 400, '❌', '授权失败', error);
                        if (!resolved) {
                            resolved = true;
                            server.close();
                            reject(new Error(`Google 授权拒绝: ${error}`));
                        }
                        return;
                    }
                    if (code && !resolved) {
                        resolved = true;
                        try {
                            server.close();
                        }
                        catch { }
                        // 先完成 Token 交换，再回复浏览器——避免交换失败时页面却显示"授权成功"
                        try {
                            const redirectUri = `http://127.0.0.1:${currentPort}/oauth-callback`;
                            let tokenRes = null;
                            for (const clientSecret of matchingSecrets) {
                                const params = new url_1.URLSearchParams({
                                    client_id: authClientId,
                                    client_secret: clientSecret,
                                    code,
                                    grant_type: 'authorization_code',
                                    redirect_uri: redirectUri,
                                }).toString();
                                const attempt = await requestGoogleApi('https://oauth2.googleapis.com/token', params);
                                tokenRes = attempt;
                                if (attempt.status === 200 && attempt.data?.refresh_token) {
                                    recordVerifiedOAuthPair('antigravity_enterprise', authClientId, clientSecret);
                                    break;
                                }
                                if (attempt.data?.error !== 'unauthorized_client' &&
                                    attempt.data?.error !== 'invalid_client') {
                                    break;
                                }
                            }
                            if (!tokenRes || tokenRes.status !== 200 || !tokenRes.data?.refresh_token) {
                                const errMsg = `换取 Token 失败: ${JSON.stringify(tokenRes?.data).slice(0, 300)}`;
                                respondPage(res, 200, '❌', '授权失败', errMsg);
                                reject(new Error(errMsg));
                                return;
                            }
                            const rfToken = tokenRes.data.refresh_token;
                            const accToken = tokenRes.data.access_token || '';
                            const idToken = tokenRes.data.id_token || '';
                            // Authorization-code response normally includes scope. If it
                            // does not, ask tokeninfo so an old/misconfigured OAuth client
                            // can never silently import a token that Antigravity 2.41.3+
                            // will immediately sign out again.
                            let grantedScopes = normalizeGrantedScopes(tokenRes.data.scope);
                            if (!grantedScopes.includes(exports.AICODE_OAUTH_SCOPE) && accToken) {
                                const scopeInfo = await fetchAccessTokenScopeInfo(accToken);
                                if (scopeInfo.ok)
                                    grantedScopes = scopeInfo.scopes;
                            }
                            if (!grantedScopes.includes(exports.AICODE_OAUTH_SCOPE)) {
                                const msg = 'Google 授权结果缺少 aicode 权限（https://www.googleapis.com/auth/aicode）。' +
                                    '请确认正在使用更新后的插件重新授权；该凭据不能供 Antigravity 2.41.3+ 使用。';
                                respondPage(res, 400, '❌', '授权权限不完整', msg);
                                reject(new Error(msg));
                                return;
                            }
                            let email = '';
                            let name = '';
                            if (idToken) {
                                try {
                                    const payload = JSON.parse(Buffer.from(idToken.split('.')[1], 'base64').toString('utf8'));
                                    email = payload.email || '';
                                    name = payload.name || '';
                                }
                                catch { }
                            }
                            if (!email && accToken) {
                                try {
                                    const infoRes = await requestGoogleApi(`https://oauth2.googleapis.com/tokeninfo?access_token=${accToken}`);
                                    email = infoRes.data.email || '';
                                }
                                catch { }
                            }
                            respondPage(res, 200, '🚀', 'Google 账号授权成功！', '凭据已成功同步至 AntiGravity 账号池。<br>您可以关闭此浏览器窗口并返回 VS Code 开始编码。');
                            resolve({
                                email: email || 'google-user@gmail.com',
                                refreshToken: rfToken,
                                accessToken: accToken,
                                idToken,
                                name: name || (email ? email.split('@')[0] : 'User'),
                                grantedScopes,
                                hasAICodeScope: true,
                            });
                        }
                        catch (e) {
                            respondPage(res, 500, '❌', '授权失败', e?.message || String(e));
                            reject(e);
                        }
                        return;
                    }
                }
                // 其他路径（如 /favicon.ico）直接 404，避免连接悬挂
                res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
                res.end('Not Found');
            }
            catch (err) {
                if (!resolved) {
                    resolved = true;
                    try {
                        server.close();
                    }
                    catch { }
                    reject(err);
                }
            }
        });
        server.listen(0, '127.0.0.1', () => {
            const address = server.address();
            const port = address.port;
            const redirectUri = `http://127.0.0.1:${port}/oauth-callback`;
            const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?` +
                new url_1.URLSearchParams({
                    client_id: authClientId,
                    response_type: 'code',
                    access_type: 'offline',
                    prompt: 'consent',
                    redirect_uri: redirectUri,
                    scope: exports.ANTIGRAVITY_OAUTH_SCOPES.join(' '),
                }).toString();
            vscode.env.openExternal(vscode.Uri.parse(authUrl));
        });
        // 2 minutes timeout
        setTimeout(() => {
            if (!resolved) {
                resolved = true;
                try {
                    server.close();
                }
                catch { }
                reject(new Error('等待浏览器 Google 登录授权超时 (2分钟)'));
            }
        }, 120000);
    });
}
//# sourceMappingURL=oauth.js.map