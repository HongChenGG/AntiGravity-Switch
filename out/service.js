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
exports.AntigravityService = void 0;
const membershipDisplay_1 = require("./membershipDisplay");
const vscode = __importStar(require("vscode"));
const fs = __importStar(require("fs"));
const path = __importStar(require("path"));
const os = __importStar(require("os"));
const child_process_1 = require("child_process");
const util_1 = require("util");
const accountQuota_1 = require("./accountQuota");
const hubClient_1 = require("./hubClient");
const oauth_1 = require("./oauth");
const credentialSync_1 = require("./credentialSync");
const utils_1 = require("./utils");
const execFileAsync = (0, util_1.promisify)(child_process_1.execFile);
const execAsync = (0, util_1.promisify)(child_process_1.exec);
class AntigravityService {
    customAgySwitchPath = '';
    lastKnownAccountId = null;
    accountSwitchCallback = null;
    statusChangedCallbacks = [];
    accountsFileWatcher = null;
    accountsDirWatcher = null;
    conversationsWatcher = null;
    lastOnlineRefreshTime = 0;
    isRefreshingOnline = false;
    isSwitchingInternally = false;
    isSuppressingDirWatchNotify = false;
    cachedProcessStatus = null;
    conversationDebounceTimer = null;
    statsCache = null;
    statsInFlight = null;
    accountSummariesCache = null;
    // Labels from an already-received status; no new requests or disk writes.
    displayHints = new Map();
    memoryQuotaFallback = new Map();
    batchRefreshInFlight = null;
    hubEndpointsCache = null;
    cachedHubLsVersion = undefined;
    lastHubSyncTs = 0;
    constructor() {
        this.updateConfig();
        this.ensureWatchers();
    }
    /**
  
     * 子进程环境：仅当配置了代理或环境变量存在时注入，
  
     * 不再强制硬编码 127.0.0.1:7897（没有本地代理时会导致 CLI 联网全部失败/超时）。
  
     */
    getExecEnv() {
        const proxy = (0, utils_1.getProxyUrl)();
        if (!proxy) {
            return { ...process.env };
        }
        return {
            ...process.env,
            HTTP_PROXY: proxy,
            HTTPS_PROXY: proxy,
            http_proxy: proxy,
            https_proxy: proxy,
        };
    }
    updateConfig() {
        const config = vscode.workspace.getConfiguration('antigravityStatus');
        this.customAgySwitchPath = config.get('agySwitchPath', '');
        this.statsCache = null; // 配置变化后允许立刻重新拉取
        this.accountSummariesCache = null;
    }
    invalidateAccountsCache() {
        this.accountSummariesCache = null;
    }
    isBatchRefreshing() {
        return this.batchRefreshInFlight !== null;
    }
    getAgySwitchExecutable() {
        return (0, utils_1.resolveAgySwitchPath)(this.customAgySwitchPath);
    }
    onAccountSwitched(callback) {
        this.accountSwitchCallback = callback;
    }
    onStatusChanged(callback) {
        this.statusChangedCallbacks.push(callback);
    }
    notifyStatusChanged() {
        for (const cb of this.statusChangedCallbacks) {
            try {
                cb();
            }
            catch (err) {
                console.error('Status changed callback error:', err);
            }
        }
    }
    /**
  
     * 挂载文件监听。会在每次 fetchStatus 时懒调用：
  
     * 若激活时 ~/.antigravity_tools 尚不存在（后导入账号/装 CLI），也能补挂。
  
     */
    ensureWatchers() {
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        const accountsDirPath = path.join(toolsDir, 'accounts');
        const geminiConversationsDir = path.join(os.homedir(), '.gemini', 'antigravity', 'conversations');
        // 1. accounts.json（账号切换检测）
        if (!this.accountsFileWatcher && fs.existsSync(accountsJsonPath)) {
            this.watchAccountsFile(accountsJsonPath);
        }
        // 2. accounts/ 目录（配额文件被 agy-switch / 桌面版回写）
        if (!this.accountsDirWatcher && fs.existsSync(accountsDirPath)) {
            try {
                const w = fs.watch(accountsDirPath, (_eventType, filename) => {
                    if (!filename || filename.toString().endsWith('.json')) {
                        this.invalidateAccountsCache();
                        if (!this.isSuppressingDirWatchNotify) {
                            this.notifyStatusChanged();
                        }
                    }
                });
                w.on('error', () => {
                    try {
                        w.close();
                    }
                    catch { }
                    if (this.accountsDirWatcher === w) {
                        this.accountsDirWatcher = null;
                    }
                });
                this.accountsDirWatcher = w;
            }
            catch (e) {
                console.warn('Failed to watch accounts directory:', e);
            }
        }
        // 3. conversations 目录：反重力每完成一轮生成会写 DB/WAL
        if (!this.conversationsWatcher && fs.existsSync(geminiConversationsDir)) {
            try {
                const w = fs.watch(geminiConversationsDir, (_eventType, filename) => {
                    const name = filename ? filename.toString() : '';
                    if (name.endsWith('.db') || name.endsWith('.db-wal')) {
                        if (this.conversationDebounceTimer) {
                            clearTimeout(this.conversationDebounceTimer);
                        }
                        this.conversationDebounceTimer = setTimeout(() => {
                            this.notifyStatusChanged();
                            const config = vscode.workspace.getConfiguration('antigravityStatus');
                            const autoSync = config.get('autoSyncOnlineOnTurn', true);
                            if (autoSync) {
                                this.refreshCurrentAccountOnline().catch(() => { });
                            }
                        }, 500);
                    }
                });
                w.on('error', () => {
                    try {
                        w.close();
                    }
                    catch { }
                    if (this.conversationsWatcher === w) {
                        this.conversationsWatcher = null;
                    }
                });
                this.conversationsWatcher = w;
            }
            catch (e) {
                console.warn('Failed to watch conversations directory:', e);
            }
        }
    }
    /**
  
     * 监听 accounts.json。Windows 上很多工具是"写临时文件 + rename 替换"的原子写，
  
     * 只听 'change' 会漏事件，且 rename 后旧 inode 失效必须重新挂监听。
  
     */
    watchAccountsFile(accountsJsonPath) {
        try {
            if (this.lastKnownAccountId === null) {
                try {
                    const data = JSON.parse(fs.readFileSync(accountsJsonPath, 'utf-8'));
                    this.lastKnownAccountId = data.current_account_id || null;
                }
                catch { }
            }
            const watcher = fs.watch(accountsJsonPath, (eventType) => {
                setTimeout(() => {
                    this.invalidateAccountsCache();
                    if (fs.existsSync(accountsJsonPath)) {
                        this.checkAccountChange(accountsJsonPath);
                        if (eventType === 'rename') {
                            // 原子替换后重新挂监听，否则后续切换全部漏检
                            this.watchAccountsFile(accountsJsonPath);
                        }
                    }
                    else {
                        if (this.accountsFileWatcher) {
                            try {
                                this.accountsFileWatcher.close();
                            }
                            catch { }
                            this.accountsFileWatcher = null;
                        }
                    }
                }, 200);
            });
            watcher.on('error', () => {
                try {
                    watcher.close();
                }
                catch { }
                if (this.accountsFileWatcher === watcher) {
                    this.accountsFileWatcher = null;
                }
            });
            if (this.accountsFileWatcher) {
                try {
                    this.accountsFileWatcher.close();
                }
                catch { }
            }
            this.accountsFileWatcher = watcher;
        }
        catch (e) {
            console.warn('Failed to watch accounts.json:', e);
            this.accountsFileWatcher = null;
        }
    }
    checkAccountChange(accountsJsonPath) {
        if (this.isSwitchingInternally)
            return;
        try {
            if (!fs.existsSync(accountsJsonPath))
                return;
            const raw = fs.readFileSync(accountsJsonPath, 'utf-8');
            const data = JSON.parse(raw);
            const newId = data.current_account_id;
            if (newId && newId !== this.lastKnownAccountId) {
                this.lastKnownAccountId = newId;
                this.invalidateAccountsCache();
                const matchingAcc = data.accounts?.find((a) => a.id === newId);
                const email = matchingAcc?.email || '未知账号';
                this.notifyStatusChanged();
                if (this.accountSwitchCallback) {
                    this.accountSwitchCallback(newId, email);
                }
            }
        }
        catch {
            // ignore
        }
    }
    async checkAgyProcess() {
        const now = Date.now();
        if (this.cachedProcessStatus && now - this.cachedProcessStatus.timestamp < 8000) {
            return {
                running: this.cachedProcessStatus.running,
                pid: this.cachedProcessStatus.pid,
            };
        }
        try {
            if (process.platform === 'win32') {
                const { stdout } = await execAsync('tasklist /FI "IMAGENAME eq agy.exe" /FO CSV /NH');
                if (stdout.includes('agy.exe')) {
                    const match = stdout.match(/"agy\.exe","(\d+)"/i);
                    const pid = match ? parseInt(match[1], 10) : null;
                    this.cachedProcessStatus = { running: true, pid, timestamp: now };
                    return { running: true, pid };
                }
            }
            else {
                const { stdout } = await execAsync('pgrep -x agy || true');
                const trimmed = stdout.trim();
                if (trimmed) {
                    const pid = parseInt(trimmed.split('\n')[0], 10);
                    const resPid = isNaN(pid) ? null : pid;
                    this.cachedProcessStatus = { running: true, pid, timestamp: now };
                    return { running: true, pid: resPid };
                }
            }
        }
        catch {
            // ignore
        }
        this.cachedProcessStatus = { running: false, pid: null, timestamp: now };
        return { running: false, pid: null };
    }
    /**
  
     * agy-switch stats 的本地缓存轮询：
  
     * 状态栏每 5 秒、仪表盘每 4 秒各刷一次，不再每次都拉起一个子进程。
  
     */
    async fetchStatsCached() {
        const config = vscode.workspace.getConfiguration('antigravityStatus');
        const ttlMs = Math.max(1, config.get('statsCacheSeconds', 5)) * 1000;
        if (this.statsCache && Date.now() - this.statsCache.ts < ttlMs) {
            return this.statsCache.data;
        }
        if (this.statsInFlight) {
            return this.statsInFlight;
        }
        const executable = this.getAgySwitchExecutable();
        if (!executable) {
            return null;
        }
        this.statsInFlight = execFileAsync(executable, ['stats', '--json'], {
            timeout: 8000,
            encoding: 'utf-8',
            maxBuffer: 10 * 1024 * 1024,
        })
            .then(({ stdout }) => JSON.parse(stdout))
            .catch((e) => {
            console.warn('stats fetch failed:', e?.message || e);
            return null;
        })
            .finally(() => {
            this.statsInFlight = null;
        });
        const data = await this.statsInFlight;
        this.statsCache = { data, ts: Date.now() };
        return data;
    }
    isLegacyArgonGroup(group) {
        if (!group || typeof group !== 'object') {
            return false;
        }
        const name = String(group.display_name ?? group.displayName ?? '');
        if (/argon/i.test(name)) {
            return true;
        }
        if (Array.isArray(group.buckets)) {
            return group.buckets.some((b) => /argon/i.test(String(b?.bucket_id ?? b?.bucketId ?? '')));
        }
        return false;
    }
    deleteG4ArgonPersistentEntry(accountId) {
        try {
            const toolsDir = (0, utils_1.getAntigravityToolsDir)();
            const p = path.join(toolsDir, 'g4_argon_quotas.json');
            if (!fs.existsSync(p)) {
                return;
            }
            const data = JSON.parse(fs.readFileSync(p, 'utf-8'));
            if (data && typeof data === 'object' && accountId in data) {
                delete data[accountId];
                fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf-8');
            }
        }
        catch { }
    }
    mergeQuotaWithMemoryFallback(accountId, diskQuota) {
        const mem = this.memoryQuotaFallback.get(accountId);
        let result = diskQuota || null;
        if (mem) {
            if (!result) {
                result = mem;
            }
            else {
                const memUpdated = mem.last_updated || 0;
                const diskUpdated = result.last_updated || 0;
                const shouldUseMemModels = Array.isArray(mem.models) &&
                    mem.models.length > 0 &&
                    (!result.models || result.models.length === 0 || memUpdated >= diskUpdated);
                const diskGroupsArr = Array.isArray(result.quota_groups) ? result.quota_groups : [];
                const memGroupsArr = Array.isArray(mem.quota_groups) ? mem.quota_groups : [];
                const shouldUseMemGroups = memGroupsArr.length > 0 &&
                    (diskGroupsArr.length === 0 || memUpdated >= diskUpdated);
                if (shouldUseMemModels || shouldUseMemGroups) {
                    result = {
                        ...result,
                        ...(shouldUseMemGroups ? { quota_groups: mem.quota_groups } : {}),
                        ...(shouldUseMemModels ? { models: mem.models } : {}),
                        last_updated: Math.max(memUpdated, diskUpdated) || result.last_updated,
                    };
                }
            }
        }
        // Google 已取消单独的 Argon 配额池；清理历史上残留的 Argon 缓存组，不再从 g4_argon_quotas.json 注入假独立池
        const diskGroups = result?.quota_groups;
        if (Array.isArray(diskGroups)) {
            const filteredGroups = diskGroups.filter((g) => !this.isLegacyArgonGroup(g));
            if (filteredGroups.length !== diskGroups.length) {
                result = {
                    ...(result || {}),
                    quota_groups: filteredGroups,
                };
            }
        }
        return result;
    }
    /**
  
     * 通过 agy-switch（及可选的内存级 Cloud Code 回退）向云端刷新指定账号配额
  
     */
    async refreshAccountOnlineById(accountId, options) {
        const executable = this.getAgySwitchExecutable();
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const detailPath = path.join(toolsDir, 'accounts', `${accountId}.json`);
        let email;
        let cliSucceeded = false;
        let lastError;
        let preSubscriptionTier = null;
        if (fs.existsSync(detailPath)) {
            try {
                const preDetail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
                email = preDetail?.email;
                if (typeof preDetail?.quota?.subscription_tier === 'string' && preDetail.quota.subscription_tier.trim()) {
                    preSubscriptionTier = preDetail.quota.subscription_tier;
                }
            }
            catch { }
        }
        if (executable) {
            try {
                await execFileAsync(executable, ['refresh', accountId, '--json'], {
                    timeout: 10000,
                    encoding: 'utf-8',
                    env: this.getExecEnv(),
                });
                cliSucceeded = true;
            }
            catch (e) {
                lastError = e?.message || String(e);
            }
        }
        const isCurrentAcc = accountId === this.getCurrentAccountId();
        let hubSynced = false;
        if (isCurrentAcc && !options?.skipHubSync) {
            hubSynced = await this.syncActiveAccountFromAgyHub(accountId, true).catch(() => false);
        }
        if (fs.existsSync(detailPath)) {
            try {
                const postDetail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
                let detailModified = false;
                // 清理旧版残留的独立 Argon 组与 g4_argon_quotas.json 记录
                this.deleteG4ArgonPersistentEntry(accountId);
                if (Array.isArray(postDetail?.quota?.quota_groups)) {
                    const cleaned = postDetail.quota.quota_groups.filter((g) => !this.isLegacyArgonGroup(g));
                    if (cleaned.length !== postDetail.quota.quota_groups.length) {
                        postDetail.quota.quota_groups = cleaned;
                        detailModified = true;
                    }
                }
                // 旧版 agy-switch CLI 刷新时可能把 subscription_tier 覆盖成 null；保留原有有效档位（若已降级 Free，resolveTier 仍会依据无 5h 桶正确判定）
                if (preSubscriptionTier &&
                    postDetail?.quota &&
                    !postDetail.quota.is_forbidden &&
                    (postDetail.quota.subscription_tier === null || postDetail.quota.subscription_tier === undefined || postDetail.quota.subscription_tier === '')) {
                    postDetail.quota.subscription_tier = preSubscriptionTier;
                    detailModified = true;
                }
                if (detailModified) {
                    this.writeAccountDetailSafe(detailPath, postDetail);
                }
            }
            catch { }
        }
        // 补充查询 Cloud Code（使用现代 Hub User-Agent 获取完整 Gemini 周限额与 Gemini 4 等实时模型），
        // 解决旧版 agy-switch CLI 遗漏 Gemini 周限额或回退陈旧模型列表的问题。
        if (fs.existsSync(detailPath)) {
            try {
                const detail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
                email = detail?.email || email;
                const q = detail?.quota || null;
                const diskGroups = Array.isArray(q?.quota_groups) ? q.quota_groups : [];
                const hasHubCompleteData = hubSynced &&
                    diskGroups.length > 0 &&
                    Array.isArray(q?.models) &&
                    q.models.length > 0;
                if (!q?.is_forbidden && !hasHubCompleteData && detail?.token) {
                    const accessToken = await this.resolveAccountAccessToken(detail.token);
                    if (accessToken) {
                        const lsVersion = this.getLatestHubLsVersion();
                        const needOnlineGroups = !hubSynced || diskGroups.length === 0;
                        const [onlineGroups, onlineModels] = await Promise.all([
                            needOnlineGroups
                                ? (0, oauth_1.retrieveUserQuotaSummaryOnline)(accessToken, detail.token.project_id, lsVersion)
                                : Promise.resolve([]),
                            (0, oauth_1.fetchAvailableModelsOnline)(accessToken, detail.token.project_id, lsVersion),
                        ]);
                        if (onlineGroups.length > 0 || onlineModels.length > 0) {
                            const updatedQuota = {
                                ...(q || {}),
                                last_updated: Math.floor(Date.now() / 1000),
                            };
                            if (onlineGroups.length > 0) {
                                updatedQuota.quota_groups = onlineGroups.filter((g) => !this.isLegacyArgonGroup(g));
                            }
                            if (onlineModels.length > 0) {
                                updatedQuota.models = onlineModels;
                            }
                            detail.quota = updatedQuota;
                            if (this.writeAccountDetailSafe(detailPath, detail)) {
                                this.memoryQuotaFallback.delete(accountId);
                            }
                            else {
                                this.memoryQuotaFallback.set(accountId, updatedQuota);
                            }
                            cliSucceeded = true;
                        }
                    }
                }
                else if (hasHubCompleteData) {
                    this.memoryQuotaFallback.delete(accountId);
                    cliSucceeded = true;
                }
            }
            catch { }
        }
        this.invalidateAccountsCache();
        if (!options?.silentNotify) {
            this.notifyStatusChanged();
        }
        return {
            success: cliSucceeded,
            accountId,
            email,
            error: cliSucceeded ? undefined : lastError || '刷新失败',
        };
    }
    /**
  
     * 有界并发（5 Worker）批量向 Google 云端刷新全部账号剩余额度
  
     */
    async refreshAllAccountsOnline(onProgress) {
        if (this.batchRefreshInFlight) {
            return this.batchRefreshInFlight;
        }
        const run = async () => {
            const accounts = await this.fetchAccountsList();
            const targets = accounts.filter((a) => !a.disabled);
            if (targets.length === 0) {
                return { total: 0, succeeded: 0, failed: 0 };
            }
            this.isSuppressingDirWatchNotify = true;
            try {
                const result = await (0, accountQuota_1.runBoundedBatchRefresh)(targets, (acc) => this.refreshAccountOnlineById(acc.id, { silentNotify: true }), {
                    concurrency: 5,
                    onProgress,
                });
                return result;
            }
            finally {
                this.isSuppressingDirWatchNotify = false;
                this.invalidateAccountsCache();
                this.notifyStatusChanged();
            }
        };
        this.batchRefreshInFlight = run().finally(() => {
            this.batchRefreshInFlight = null;
        });
        return this.batchRefreshInFlight;
    }
    writeAccountDetailSafe(detailPath, detail) {
        this.isSuppressingDirWatchNotify = true;
        try {
            fs.writeFileSync(detailPath, JSON.stringify(detail, null, 2), 'utf-8');
            return true;
        }
        catch {
            return false;
        }
        finally {
            this.isSuppressingDirWatchNotify = false;
        }
    }
    getLatestHubLsVersion() {
        if (this.cachedHubLsVersion)
            return this.cachedHubLsVersion;
        const live = (0, hubClient_1.scanLiveHubDaemonFiles)();
        const ver = live.find((ep) => ep.lsVersion)?.lsVersion;
        if (ver)
            this.cachedHubLsVersion = ver;
        return ver;
    }
    async resolveAccountAccessToken(tokenObj) {
        if (!tokenObj || typeof tokenObj !== 'object')
            return '';
        const nowSec = Math.floor(Date.now() / 1000);
        const existingToken = typeof tokenObj.access_token === 'string' ? tokenObj.access_token : '';
        const expiry = typeof tokenObj.expiry_timestamp === 'number' ? tokenObj.expiry_timestamp : 0;
        if (existingToken && expiry > nowSec + 60) {
            return existingToken;
        }
        if (typeof tokenObj.refresh_token === 'string' && tokenObj.refresh_token) {
            try {
                const clientKey = tokenObj.unified === true ? 'unified' : tokenObj.oauth_client_key;
                const refreshed = await (0, oauth_1.exchangeRefreshToken)(tokenObj.refresh_token, clientKey);
                if (refreshed.accessToken) {
                    return refreshed.accessToken;
                }
            }
            catch {
                // antigravity_enterprise 等客户端秘钥不同的账号在 exchangeRefreshToken 可能报错，回退使用既有 token
            }
        }
        return existingToken;
    }
    /**
     * 从本地运行中的 agy.exe --hub RPC 读取最新配额组与实时模型并回写至当前激活账号详情文件。
     */
    async syncActiveAccountFromAgyHub(targetAccountId, force = false) {
        const now = Date.now();
        if (!force && now - this.lastHubSyncTs < 8000) {
            return false;
        }
        const currentId = targetAccountId || this.getCurrentAccountId();
        if (!currentId) {
            return false;
        }
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const detailPath = path.join(toolsDir, 'accounts', `${currentId}.json`);
        if (!fs.existsSync(detailPath)) {
            return false;
        }
        this.lastHubSyncTs = now;
        try {
            let endpoints = await this.discoverAgyHubEndpoints(false);
            const detail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
            const detailEmail = String(detail?.email || '').trim().toLowerCase();
            const existingGroups = Array.isArray(detail?.quota?.quota_groups)
                ? detail.quota.quota_groups
                : [];
            const expectedGeminiWeeklyReset = existingGroups
                .flatMap((g) => (Array.isArray(g?.buckets) ? g.buckets : []))
                .find((b) => String(b?.bucket_id ?? b?.bucketId ?? '') === 'gemini-weekly')
                ?.reset_time;
            const tryEndpoints = async (list) => {
                for (const ep of list) {
                    const [summaryRes, userStatusRes] = await Promise.all([
                        (0, hubClient_1.queryAgyHubRpc)(ep, 'RetrieveUserQuotaSummary', {}),
                        (0, hubClient_1.queryAgyHubRpc)(ep, 'GetUserStatus', {}),
                    ]);
                    const normalizedGroups = (0, accountQuota_1.normalizeCloudCodeQuotaSummary)(summaryRes);
                    if (normalizedGroups.length === 0)
                        continue;
                    const hubEmail = (0, accountQuota_1.extractUserEmailFromStatusResponse)(userStatusRes)?.toLowerCase();
                    if (hubEmail && detailEmail && hubEmail !== detailEmail) {
                        continue;
                    }
                    if (!hubEmail && list.length > 1 && expectedGeminiWeeklyReset) {
                        const hubGeminiWeeklyReset = normalizedGroups
                            .flatMap((g) => g.buckets)
                            .find((b) => b.bucket_id === 'gemini-weekly')
                            ?.reset_time;
                        if (hubGeminiWeeklyReset && hubGeminiWeeklyReset !== expectedGeminiWeeklyReset) {
                            continue;
                        }
                    }
                    let hubModels = (0, accountQuota_1.extractModelsFromCascadeConfigs)(userStatusRes);
                    if (hubModels.length === 0) {
                        const cascadeRes = await (0, hubClient_1.queryAgyHubRpc)(ep, 'GetCascadeModelConfigData', {});
                        hubModels = (0, accountQuota_1.extractModelsFromCascadeConfigs)(cascadeRes);
                    }
                    const hubTier = (0, accountQuota_1.extractSubscriptionTierFromStatusResponse)(userStatusRes);
                    if (hubEmail && detailEmail && hubEmail === detailEmail) {
                        this.displayHints.set(currentId, (0, membershipDisplay_1.hintFromStatus)(userStatusRes));
                    }
                    else {
                        this.displayHints.delete(currentId);
                    }
                    this.deleteG4ArgonPersistentEntry(currentId);
                    if (!detail.quota || typeof detail.quota !== 'object') {
                        detail.quota = {};
                    }
                    detail.quota.quota_groups = normalizedGroups.filter((g) => !this.isLegacyArgonGroup(g));
                    if (hubModels.length > 0) {
                        detail.quota.models = hubModels;
                    }
                    if ((!detail.quota.subscription_tier || String(detail.quota.subscription_tier).trim() === '') &&
                        hubTier) {
                        detail.quota.subscription_tier = hubTier;
                    }
                    detail.quota.last_updated = Math.floor(Date.now() / 1000);
                    if (this.writeAccountDetailSafe(detailPath, detail)) {
                        this.memoryQuotaFallback.delete(currentId);
                    }
                    else {
                        this.memoryQuotaFallback.set(currentId, detail.quota);
                    }
                    this.invalidateAccountsCache();
                    return true;
                }
                return false;
            };
            if (await tryEndpoints(endpoints)) {
                return true;
            }
            const fallbackEndpoints = await this.discoverAgyHubEndpoints(true);
            const triedKeys = new Set(endpoints.map((ep) => `${ep.port}:${ep.httpsPort || 0}:${ep.csrf}`));
            const unseen = fallbackEndpoints.filter((ep) => !triedKeys.has(`${ep.port}:${ep.httpsPort || 0}:${ep.csrf}`));
            if (unseen.length > 0 && (await tryEndpoints(unseen))) {
                return true;
            }
        }
        catch { }
        return false;
    }
    async inspectAgyProcessEndpoints() {
        const items = [];
        try {
            let out = '';
            if (process.platform === 'win32') {
                const res = await execFileAsync('powershell.exe', [
                    '-NoProfile',
                    '-Command',
                    "(Get-CimInstance Win32_Process -Filter \"Name='agy.exe'\" | Sort-Object CreationDate -Descending).CommandLine",
                ], { timeout: 3000, encoding: 'utf-8' });
                out = res.stdout || '';
            }
            else {
                const res = await execAsync('ps -axo pid,command | grep "agy" | grep -- "--hub-port="', {
                    timeout: 2500,
                });
                out = res.stdout || '';
            }
            for (const line of out.split(/\r?\n/)) {
                const ep = (0, hubClient_1.resolveHubEndpointFromCmdLine)(line);
                if (ep) {
                    items.push(ep);
                }
            }
        }
        catch { }
        return items;
    }
    async discoverAgyHubEndpoints(includeProcessScan = false) {
        const now = Date.now();
        if (!includeProcessScan &&
            this.hubEndpointsCache &&
            now - this.hubEndpointsCache.ts < 15000) {
            return this.hubEndpointsCache.items;
        }
        const items = [];
        const seen = new Set();
        const pushUnique = (list) => {
            for (const ep of list) {
                const key = `${ep.port}:${ep.httpsPort || 0}:${ep.csrf}`;
                if (!seen.has(key)) {
                    seen.add(key);
                    items.push(ep);
                }
            }
        };
        pushUnique((0, hubClient_1.scanLiveHubDaemonFiles)());
        if (items.length === 0 || includeProcessScan) {
            pushUnique(await this.inspectAgyProcessEndpoints());
        }
        const ver = items.find((ep) => ep.lsVersion)?.lsVersion;
        if (ver) {
            this.cachedHubLsVersion = ver;
        }
        this.hubEndpointsCache = { items, ts: now };
        return items;
    }
    /**
  
     * 通过 agy-switch 在后台向 Google 云端刷新当前账号配额
  
     */
    async refreshCurrentAccountOnline() {
        const now = Date.now();
        if (this.isRefreshingOnline || now - this.lastOnlineRefreshTime < 3000) {
            return;
        }
        const currentId = this.getCurrentAccountId();
        if (!currentId) {
            return;
        }
        this.isRefreshingOnline = true;
        this.lastOnlineRefreshTime = now;
        try {
            await this.refreshAccountOnlineById(currentId, { silentNotify: true });
        }
        catch (e) {
            console.warn('Online quota refresh warning:', e);
        }
        finally {
            this.isRefreshingOnline = false;
        }
    }
    getCurrentAccountId() {
        if (this.lastKnownAccountId)
            return this.lastKnownAccountId;
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        if (fs.existsSync(accountsJsonPath)) {
            try {
                const raw = fs.readFileSync(accountsJsonPath, 'utf-8');
                const data = JSON.parse(raw);
                this.lastKnownAccountId = data.current_account_id || null;
                return this.lastKnownAccountId;
            }
            catch { }
        }
        return null;
    }
    async fetchStatus() {
        // 懒挂载：目录可能晚于插件激活才创建
        this.ensureWatchers();
        // 尝试从本地运行中的 agy.exe --hub 同步最新配额组（内部带 8s 节流）
        await this.syncActiveAccountFromAgyHub().catch(() => { });
        const processPromise = this.checkAgyProcess();
        const executable = this.getAgySwitchExecutable();
        let account = null;
        let error = null;
        // 1. 直接读 .antigravity_tools（本地磁盘，快且新鲜）
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        if (fs.existsSync(accountsJsonPath)) {
            try {
                const rawAccounts = fs.readFileSync(accountsJsonPath, 'utf-8');
                const parsedAccounts = JSON.parse(rawAccounts);
                const currentId = parsedAccounts.current_account_id;
                this.lastKnownAccountId = currentId;
                if (currentId) {
                    const accountDetailPath = path.join(toolsDir, 'accounts', `${currentId}.json`);
                    if (fs.existsSync(accountDetailPath)) {
                        const rawDetail = fs.readFileSync(accountDetailPath, 'utf-8');
                        const detail = JSON.parse(rawDetail);
                        account = {
                            id: detail.id,
                            email: detail.email,
                            name: detail.name,
                            disabled: Boolean(detail.disabled),
                            is_current: true,
                            last_used: detail.last_used,
                            project_id: detail.token?.project_id ?? null,
                            is_gcp_tos: Boolean(detail.token?.is_gcp_tos),
                            quota: this.mergeQuotaWithMemoryFallback(detail.id, detail.quota),
                        };
                    }
                }
            }
            catch (e) {
                console.warn('Direct accounts.json read warning:', e);
            }
        }
        // 2. 本地读不到配额时回退 CLI
        if (!account?.quota?.quota_groups && !account?.quota?.models?.length && executable) {
            try {
                const { stdout } = await execFileAsync(executable, ['quota', '--json'], {
                    timeout: 4000,
                    encoding: 'utf-8',
                });
                const qData = JSON.parse(stdout);
                if (qData && qData.quota) {
                    account = {
                        id: qData.account_id || account?.id || '',
                        email: qData.email || account?.email || '',
                        name: account?.name || qData.email || '',
                        is_current: true,
                        quota: qData.quota,
                    };
                }
            }
            catch {
                try {
                    const { stdout } = await execFileAsync(executable, ['current', '--json'], {
                        timeout: 4000,
                        encoding: 'utf-8',
                    });
                    const cData = JSON.parse(stdout);
                    if (cData && cData.account) {
                        account = cData.account;
                    }
                }
                catch (err) {
                    error = `获取账号信息失败: ${err.message || String(err)}`;
                }
            }
        }
        // 3. Token 统计（带缓存）
        const statsPromise = this.fetchStatsCached();
        const [{ running: isAgyRunning, pid: agyPid }, stats] = await Promise.all([
            processPromise,
            statsPromise,
        ]);
        return {
            account,
            stats,
            isAgyRunning,
            agyPid,
            lastUpdated: new Date(),
            error,
        };
    }
    /**
  
     * 账号总数：只读 accounts.json 一个文件。
  
     * 仪表盘高频轮询用这个，不要为拿个数把全部账号详情文件读一遍。
  
     */
    countAccounts() {
        if (this.accountSummariesCache) {
            return this.accountSummariesCache.list.length;
        }
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        try {
            const data = JSON.parse(fs.readFileSync(accountsJsonPath, 'utf-8'));
            return Array.isArray(data.accounts) ? data.accounts.length : 0;
        }
        catch {
            return 0;
        }
    }
    async fetchAccountsList() {
        await this.syncActiveAccountFromAgyHub().catch(() => { });
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        if (fs.existsSync(accountsJsonPath)) {
            try {
                const raw = fs.readFileSync(accountsJsonPath, 'utf-8');
                const data = JSON.parse(raw);
                const currentId = data.current_account_id;
                const list = [];
                for (const a of data.accounts || []) {
                    const detailPath = path.join(toolsDir, 'accounts', `${a.id}.json`);
                    let quota = null;
                    let disabled = Boolean(a.disabled);
                    let projectId = null;
                    let isGcpTos = false;
                    if (fs.existsSync(detailPath)) {
                        try {
                            const detail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
                            quota = detail.quota || null;
                            disabled = disabled || Boolean(detail.disabled);
                            projectId = detail.token?.project_id ?? null;
                            isGcpTos = Boolean(detail.token?.is_gcp_tos);
                        }
                        catch { }
                    }
                    list.push({
                        id: a.id,
                        email: a.email,
                        name: a.name,
                        custom_label: a.custom_label ?? null,
                        membershipDisplay: this.displayHints.get(a.id),
                        disabled,
                        is_current: a.id === currentId,
                        last_used: a.last_used,
                        project_id: projectId,
                        is_gcp_tos: isGcpTos,
                        quota: this.mergeQuotaWithMemoryFallback(a.id, quota),
                    });
                }
                return list;
            }
            catch { }
        }
        // Fallback to CLI
        const executable = this.getAgySwitchExecutable();
        if (!executable) {
            throw new Error('未找到 agy-switch.exe 或 .antigravity_tools 目录。');
        }
        const { stdout } = await execFileAsync(executable, ['accounts', 'list', '--json'], {
            timeout: 5000,
            encoding: 'utf-8',
        });
        const parsed = JSON.parse(stdout);
        return Array.isArray(parsed?.accounts) ? parsed.accounts : [];
    }
    /**
  
     * 获取全部账号结构化剩余额度摘要（已按智能优先级排序）。
  
     * 默认带 10 秒内存缓存，并在 accounts/ 或 accounts.json 文件变动时立即失效，
  
     * 保证状态栏 5s 轮询与仪表盘 4s 轮询零额外磁盘压力。
  
     */
    async fetchAccountSummaries(forceFresh = false) {
        const now = Date.now();
        if (!forceFresh && this.accountSummariesCache && now - this.accountSummariesCache.ts < 10_000) {
            return this.accountSummariesCache.list;
        }
        try {
            const rawList = await this.fetchAccountsList();
            const summarized = rawList.map((acc) => (0, accountQuota_1.summarizeAccount)(acc, now));
            const sorted = (0, accountQuota_1.sortAccountSummaries)(summarized);
            this.accountSummariesCache = { list: sorted, ts: now };
            return sorted;
        }
        catch {
            return this.accountSummariesCache ? this.accountSummariesCache.list : [];
        }
    }
    resolveAccountDetail(accountIdOrEmail) {
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        if (!fs.existsSync(accountsJsonPath)) {
            throw new Error(`账号索引文件不存在: ${accountsJsonPath}`);
        }
        const raw = fs.readFileSync(accountsJsonPath, 'utf-8');
        const indexData = JSON.parse(raw);
        const accounts = Array.isArray(indexData.accounts) ? indexData.accounts : [];
        const target = accounts.find((a) => a.id === accountIdOrEmail || a.email.toLowerCase() === accountIdOrEmail.toLowerCase());
        if (!target) {
            throw new Error(`未找到匹配的账号: ${accountIdOrEmail}`);
        }
        const detailPath = path.join(toolsDir, 'accounts', `${target.id}.json`);
        if (!fs.existsSync(detailPath)) {
            throw new Error(`账号详情文件不存在: ${detailPath}`);
        }
        const detailRaw = fs.readFileSync(detailPath, 'utf-8');
        const detail = JSON.parse(detailRaw);
        const token = detail.token;
        if (!token || !token.refresh_token) {
            throw new Error(`账号 ${target.email} 凭据不完整（缺少 refresh_token）`);
        }
        return { toolsDir, accountsJsonPath, indexData, accounts, target, detailPath, detail };
    }
    async ensureFreshTokenForSwitch(detailPath, detail, forceRefresh = false) {
        const token = detail?.token;
        if (!token || typeof token.refresh_token !== 'string' || !token.refresh_token.trim()) {
            return false;
        }
        const nowSec = Math.floor(Date.now() / 1000);
        const hasAccess = typeof token.access_token === 'string' && token.access_token.trim().length > 0;
        const expiry = typeof token.expiry_timestamp === 'number' ? token.expiry_timestamp : 0;
        if (!forceRefresh && hasAccess && expiry > nowSec + 60) {
            return false;
        }
        try {
            const clientKey = token.unified === true ? 'unified' : token.oauth_client_key;
            const refreshed = await Promise.race([
                (0, oauth_1.exchangeRefreshToken)(token.refresh_token, clientKey),
                new Promise((resolve) => setTimeout(() => resolve(null), 8000)),
            ]);
            if (refreshed && refreshed.accessToken) {
                token.access_token = refreshed.accessToken;
                token.expiry_timestamp = nowSec + (refreshed.expiresIn ?? 3599);
                token.expires_in = refreshed.expiresIn ?? token.expires_in ?? 3599;
                if (refreshed.idToken) {
                    token.id_token = refreshed.idToken;
                }
                if (refreshed.oauthClientKey && !token.oauth_client_key) {
                    token.oauth_client_key = refreshed.oauthClientKey;
                }
                this.writeAccountDetailSafe(detailPath, detail);
                return true;
            }
        }
        catch {
            // 调用方会通过 tokeninfo 的失败原因继续判断
        }
        return false;
    }
    /**
     * 将指定账号的 OAuth 凭据同步到新版 Antigravity / agy.exe 实际读取的凭据槽位
     *（gemini:antigravity-unified、gemini:antigravity、antigravity-unified-session、jetski/cli token 与 app_storage.json）。
     */
    async syncRuntimeCredentialsForAccount(accountIdOrEmail) {
        try {
            const { target, detailPath, detail } = this.resolveAccountDetail(accountIdOrEmail);
            await this.ensureFreshTokenForSwitch(detailPath, detail);
            return await (0, credentialSync_1.syncRuntimeCredentials)(target.email || detail.email, detail.token);
        }
        catch {
            return null;
        }
    }
    /**
     * 纯原生无依赖账号切换：
     * 即使系统未安装 agy-switch.exe 或 CLI 报错，插件也能独立完成全流程切换。
     * 1. 检索目标账号（按 id 或 email）
     * 2. 更新 ~/.antigravity_tools/accounts.json 中的 current_account_id 与 last_used
     * 3. 更新 ~/.antigravity_tools/accounts/<id>.json 中的 last_used
     * 4. 同步写入系统凭据库（gemini:antigravity-unified 与 gemini:antigravity）、会话标志及独立凭据文件
     */
    async switchAccountNatively(accountIdOrEmail) {
        const { accountsJsonPath, indexData, accounts, target, detailPath, detail } = this.resolveAccountDetail(accountIdOrEmail);
        const nowSec = Math.floor(Date.now() / 1000);
        // 1. 更新 accounts.json（保持 last_used 为整数时间戳，防止 agy-switch 反序列化失败）
        indexData.current_account_id = target.id;
        for (const a of accounts) {
            if (a.id === target.id) {
                a.last_used = nowSec;
            }
        }
        fs.writeFileSync(accountsJsonPath, JSON.stringify(indexData, null, 2), 'utf-8');
        this.lastKnownAccountId = target.id;
        // 2. 更新 detail 文件中的 last_used，并在必要时刷新即将过期的 access_token
        detail.last_used = nowSec;
        this.writeAccountDetailSafe(detailPath, detail);
        await this.ensureFreshTokenForSwitch(detailPath, detail);
        // 3. 同步写入统一槽位 / 传统槽位系统凭据与会话文件
        const syncResult = await (0, credentialSync_1.syncRuntimeCredentials)(target.email || detail.email, detail.token);
        if (!syncResult.systemCredentialsUpdated && syncResult.systemCredentialError) {
            throw new Error(`写入系统凭据库失败: ${syncResult.systemCredentialError}`);
        }
        return { success: true, accountId: target.id, email: target.email, syncResult };
    }
    async switchAccount(accountIdOrEmail) {
        const executable = this.getAgySwitchExecutable();
        let cliSwitched = false;
        try {
            this.isSwitchingInternally = true;
            // 1. 如果检测到 agy-switch CLI 可执行文件，优先尝试通过 CLI 切换
            if (executable) {
                try {
                    await execFileAsync(executable, ['switch', accountIdOrEmail, '--target', 'app', '--json'], { timeout: 15000, encoding: 'utf-8', env: this.getExecEnv() });
                    try {
                        await execFileAsync(executable, ['switch', accountIdOrEmail, '--target', 'ide', '--json'], { timeout: 8000, encoding: 'utf-8', env: this.getExecEnv() });
                    }
                    catch { }
                    cliSwitched = true;
                }
                catch (cliErr) {
                    console.warn('agy-switch CLI 执行切换失败，自动降级为插件原生独立切换:', cliErr);
                }
            }
            // 2. 若未安装 agy-switch 或 CLI 执行失败，直接使用插件原生独立切换；
            //    若 CLI 成功，也补齐新版 antigravity-unified 凭据与会话状态，避免新版本 agy.exe 仍读旧账号。
            if (!cliSwitched) {
                await this.switchAccountNatively(accountIdOrEmail);
            }
            else {
                const syncRes = await this.syncRuntimeCredentialsForAccount(accountIdOrEmail);
                if (syncRes && !syncRes.systemCredentialsUpdated && syncRes.systemCredentialError) {
                    throw new Error(`同步系统凭据库失败: ${syncRes.systemCredentialError}`);
                }
            }
            const toolsDir = (0, utils_1.getAntigravityToolsDir)();
            const accountsJsonPath = path.join(toolsDir, 'accounts.json');
            if (fs.existsSync(accountsJsonPath)) {
                try {
                    const raw = fs.readFileSync(accountsJsonPath, 'utf-8');
                    const data = JSON.parse(raw);
                    this.lastKnownAccountId = data.current_account_id;
                }
                catch { }
            }
            const newId = this.getCurrentAccountId();
            // 先进行有界（<= 2.5s）云端配额刷新并跳过旧 hub 探测，再杀 agy.exe，避免后端空窗期间阻塞过久触发扩展宿主卡死
            if (newId) {
                await Promise.race([
                    this.refreshAccountOnlineById(newId, { silentNotify: true, skipHubSync: true }).catch(() => { }),
                    new Promise((resolve) => setTimeout(resolve, 2500)),
                ]);
            }
            await this.restartAgyBackend();
            this.invalidateAccountsCache();
            this.notifyStatusChanged();
            return {
                success: true,
                message: '账号切换成功，核心后台进程已重启并载入新凭据！',
            };
        }
        catch (err) {
            return { success: false, message: err.message || String(err) };
        }
        finally {
            setTimeout(() => {
                this.isSwitchingInternally = false;
            }, 1500);
        }
    }
    /**
     * 手动切换账号的禁用（屏蔽）状态，同时更新 accounts.json 与 accounts/<id>.json；
     * 适用于配额 接口返回 200 但对话实际上被 ToS 403 拦截的账号。
     */
    async setAccountDisabled(accountId, disabled) {
        if (!accountId) {
            return { success: false, disabled, message: '缺少账号 ID' };
        }
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        const detailPath = path.join(toolsDir, 'accounts', `${accountId}.json`);
        let email;
        let updatedAny = false;
        this.isSuppressingDirWatchNotify = true;
        try {
            if (fs.existsSync(accountsJsonPath)) {
                try {
                    const data = JSON.parse(fs.readFileSync(accountsJsonPath, 'utf-8'));
                    if (Array.isArray(data?.accounts)) {
                        const entry = data.accounts.find((a) => a && a.id === accountId);
                        if (entry) {
                            entry.disabled = disabled;
                            email = entry.email || email;
                            fs.writeFileSync(accountsJsonPath, JSON.stringify(data, null, 2), 'utf-8');
                            updatedAny = true;
                        }
                    }
                }
                catch { }
            }
            if (fs.existsSync(detailPath)) {
                try {
                    const detail = JSON.parse(fs.readFileSync(detailPath, 'utf-8'));
                    detail.disabled = disabled;
                    email = detail.email || email;
                    fs.writeFileSync(detailPath, JSON.stringify(detail, null, 2), 'utf-8');
                    updatedAny = true;
                }
                catch { }
            }
        }
        finally {
            this.isSuppressingDirWatchNotify = false;
        }
        if (!updatedAny) {
            return { success: false, disabled, message: `未找到账号记录: ${accountId}` };
        }
        this.invalidateAccountsCache();
        this.notifyStatusChanged();
        return {
            success: true,
            disabled,
            email,
            message: `${email || accountId} 已${disabled ? '禁用（屏蔽）' : '恢复启用'}`,
        };
    }
    async restartAgyBackend() {
        this.cachedProcessStatus = null; // 立即失效缓存，避免显示过期进程状态
        try {
            if (process.platform === 'win32') {
                await execAsync('taskkill /F /IM agy.exe');
            }
            else {
                await execAsync('pkill -9 -x agy');
            }
            return {
                success: true,
                message: '已终止 agy.exe 后台进程，VS Code 反重力插件将自动以新账号重新拉起。',
            };
        }
        catch (err) {
            const msg = err?.message || String(err) || '';
            const code = typeof err?.code === 'number' ? err.code : null;
            // 用退出码判断而非消息文本：taskkill 输出是 GBK 中文，经 Node 捕获后是乱码无法匹配。
            // taskkill 128 = 没有找到进程；pkill 1 = 无匹配进程 —— 都表示"未在运行"
            if (code === 128 ||
                (process.platform !== 'win32' && code === 1) ||
                /not found|找不到|没有/i.test(msg)) {
                return { success: true, message: 'agy.exe 未在运行，无需终止。' };
            }
            return {
                success: false,
                message: `终止进程失败: ${msg}`,
            };
        }
    }
    async importAccount(email, refreshToken, accessToken, idToken, name, oauthClientKey = 'antigravity_enterprise') {
        const toolsDir = (0, utils_1.getAntigravityToolsDir)();
        const accountsJsonPath = path.join(toolsDir, 'accounts.json');
        const accountsDir = path.join(toolsDir, 'accounts');
        if (!fs.existsSync(toolsDir)) {
            fs.mkdirSync(toolsDir, { recursive: true });
        }
        if (!fs.existsSync(accountsDir)) {
            fs.mkdirSync(accountsDir, { recursive: true });
        }
        const crypto = await Promise.resolve().then(() => __importStar(require('crypto')));
        const id = crypto.randomUUID();
        const now = Math.floor(Date.now() / 1000);
        const finalName = name || email.trim().split('@')[0];
        const resolvedClientKey = oauthClientKey || 'antigravity_enterprise';
        const accountDetail = {
            id,
            email: email.trim(),
            name: finalName,
            token: {
                access_token: accessToken || '',
                refresh_token: refreshToken.trim(),
                expires_in: 3599,
                expiry_timestamp: now + 3599,
                token_type: 'Bearer',
                email: email.trim(),
                project_id: 'aicode-consumers',
                oauth_client_key: resolvedClientKey,
                ...(resolvedClientKey === 'unified' ? { unified: true } : {}),
                is_gcp_tos: false,
                id_token: idToken || '',
            },
            quota: null,
        };
        // 1. 写账号详情文件
        const detailPath = path.join(accountsDir, `${id}.json`);
        fs.writeFileSync(detailPath, JSON.stringify(accountDetail, null, 2), 'utf-8');
        // 2. 更新 accounts.json
        let accountsData = { version: '2.0', accounts: [] };
        if (fs.existsSync(accountsJsonPath)) {
            try {
                accountsData = JSON.parse(fs.readFileSync(accountsJsonPath, 'utf-8'));
            }
            catch { }
        }
        if (!Array.isArray(accountsData.accounts)) {
            accountsData.accounts = [];
        }
        const existingIndex = accountsData.accounts.findIndex((a) => a.email === email.trim());
        if (existingIndex >= 0) {
            const oldId = accountsData.accounts[existingIndex].id;
            // 同邮箱替换：清理旧详情文件，避免残留失效凭据
            if (oldId && oldId !== id) {
                try {
                    fs.unlinkSync(path.join(accountsDir, `${oldId}.json`));
                }
                catch { }
            }
            // 重新授权同一邮箱会生成新的 UUID；如果它原本是当前账号，索引也必须
            // 跟着换 ID，否则 current_account_id 会继续指向已删除的旧详情文件。
            if (oldId && accountsData.current_account_id === oldId) {
                accountsData.current_account_id = id;
            }
            accountsData.accounts[existingIndex].id = id;
            accountsData.accounts[existingIndex].name = finalName;
            accountsData.accounts[existingIndex].last_used = now;
        }
        else {
            accountsData.accounts.push({
                id,
                email: email.trim(),
                name: finalName,
                disabled: false,
                created_at: now,
                last_used: now,
            });
        }
        fs.writeFileSync(accountsJsonPath, JSON.stringify(accountsData, null, 2), 'utf-8');
        // 3. 后台触发配额刷新
        try {
            await this.refreshAccountOnlineById(id, { silentNotify: true });
        }
        catch (e) {
            console.warn('Initial quota refresh for imported account:', e);
        }
        this.invalidateAccountsCache();
        this.notifyStatusChanged();
        return {
            success: true,
            message: `账号 ${email} 导入成功！已建立凭据并同步至账号池。`,
            accountId: id,
        };
    }
    dispose() {
        if (this.conversationDebounceTimer) {
            clearTimeout(this.conversationDebounceTimer);
            this.conversationDebounceTimer = null;
        }
        for (const w of [this.accountsFileWatcher, this.accountsDirWatcher, this.conversationsWatcher]) {
            if (w) {
                try {
                    w.close();
                }
                catch { }
            }
        }
        this.accountsFileWatcher = null;
        this.accountsDirWatcher = null;
        this.conversationsWatcher = null;
    }
}
exports.AntigravityService = AntigravityService;
//# sourceMappingURL=service.js.map