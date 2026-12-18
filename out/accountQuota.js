"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.formatForbiddenReasonShort = formatForbiddenReasonShort;
exports.fractionToPct = fractionToPct;
exports.modelToPct = modelToPct;
exports.isExplicitGemini4ModelName = isExplicitGemini4ModelName;
exports.isGemini4CapableModelName = isGemini4CapableModelName;
exports.isGemini4UsageModelName = isGemini4UsageModelName;
exports.isInactiveModelPlaceholder = isInactiveModelPlaceholder;
exports.extractGemini4UsageFromModels = extractGemini4UsageFromModels;
exports.extractAvailableModelNames = extractAvailableModelNames;
exports.isGemini38ModelName = isGemini38ModelName;
exports.isClaudeModelName = isClaudeModelName;
exports.isOpusModelName = isOpusModelName;
exports.isOpus55ModelName = isOpus55ModelName;
exports.isImageModelName = isImageModelName;
exports.normalizeQuotaGroups = normalizeQuotaGroups;
exports.extractQuotaFamiliesFromRaw = extractQuotaFamiliesFromRaw;
exports.hasLiveG4Models = hasLiveG4Models;
exports.isQuotaResetExpired = isQuotaResetExpired;
exports.formatCountdownHuman = formatCountdownHuman;
exports.formatResetStatusText = formatResetStatusText;
exports.formatCountdownCompact = formatCountdownCompact;
exports.formatShortLocalResetTime = formatShortLocalResetTime;
exports.computeEffectiveWindow = computeEffectiveWindow;
exports.summarizeAccount = summarizeAccount;
exports.sortGroupRank = sortGroupRank;
exports.sortAccountSummaries = sortAccountSummaries;
exports.computePoolStats = computePoolStats;
exports.runBoundedBatchRefresh = runBoundedBatchRefresh;
exports.getAccountStatusEmoji = getAccountStatusEmoji;
exports.formatAccountQuickPickDisplay = formatAccountQuickPickDisplay;
exports.computeStatusBarViewModel = computeStatusBarViewModel;
exports.parseAgyHubCmdLine = parseAgyHubCmdLine;
exports.normalizeCloudCodeQuotaSummary = normalizeCloudCodeQuotaSummary;
exports.extractModelsFromCascadeConfigs = extractModelsFromCascadeConfigs;
exports.extractUserEmailFromStatusResponse = extractUserEmailFromStatusResponse;
exports.extractSubscriptionTierFromStatusResponse = extractSubscriptionTierFromStatusResponse;
function clamp01(val) {
    if (isNaN(val))
        return 0;
    return Math.max(0, Math.min(1, val));
}
/**
 * 账号受限原因可能是后端完整 403 JSON（含超长 validation_url）。
 * 表格只能展示简短、可换行的状态，绝不能把原始 JSON 放进 nowrap 徽章，
 * 否则“全部 / 免费”视图会被一个单元格撑成无限横长。
 */
function formatForbiddenReasonShort(raw) {
    const text = String(raw ?? '').trim();
    if (!text)
        return '账号受限 (403)';
    let parsed = null;
    if (text.startsWith('{')) {
        try {
            parsed = JSON.parse(text);
        }
        catch { }
    }
    const err = parsed?.error || parsed;
    const code = typeof err?.code === 'number' ? err.code : 403;
    const reasonCode = String((Array.isArray(err?.details) ? err.details.find((d) => d && typeof d.reason === 'string')?.reason : '') || '');
    const message = String(err?.message ||
        (Array.isArray(err?.details)
            ? err.details.find((d) => d?.metadata?.validation_error_message)?.metadata?.validation_error_message
            : '') ||
        '');
    if (/VALIDATION_REQUIRED/i.test(reasonCode) || /verify your account/i.test(message)) {
        return `账号受限 (${code}) · 需验证账号`;
    }
    if (/violation of terms|terms of service|service has been disabled/i.test(text)) {
        return '账号已停用（违反服务条款）';
    }
    if (/PERMISSION_DENIED|UNAUTHENTICATED|forbidden/i.test(`${reasonCode} ${text}`)) {
        return `账号受限 (${code})`;
    }
    const compact = text.replace(/\s+/g, ' ');
    if (compact.startsWith('{'))
        return `账号受限 (${code})`;
    return compact.length > 42 ? `${compact.slice(0, 42)}…` : compact;
}
function fractionToPct(fraction) {
    if (fraction === null || fraction === undefined || isNaN(fraction)) {
        return null;
    }
    return Math.round(clamp01(fraction) * 100);
}
function modelToPct(model) {
    if (!model)
        return null;
    const obs = typeof model.observed_remaining_fraction === 'number'
        ? model.observed_remaining_fraction
        : typeof model.observedRemainingFraction === 'number'
            ? model.observedRemainingFraction
            : undefined;
    if (typeof obs === 'number' && !isNaN(obs)) {
        return Math.round(clamp01(obs) * 100);
    }
    if (typeof model.percentage === 'number' && !isNaN(model.percentage)) {
        return Math.round(Math.max(0, Math.min(100, model.percentage)));
    }
    return null;
}
/**
 * 显式 Gemini 4 Pro 专属模型名识别（Argon / Carbon / Neon / m400..m405）。
 * 排除内部 sonar / tiered 辅助管道以及 *-disabled 占位条目（如 gemini-4-argon-disabled）。
 */
function isExplicitGemini4ModelName(name) {
    if (!name)
        return false;
    const s = String(name).toLowerCase();
    if (s.includes('sonar') || s.includes('tiered') || s.includes('disabled')) {
        return false;
    }
    return /\b(?:argon|carbon|neon)\b|gemini[\s\-_.]*4[\s\-_.]*(?:argon|carbon|neon)|\bm40[0-5]\b/i.test(s);
}
/**
 * 账号是否具备 Gemini 4 (Argon / Carbon / Neon) + Claude 5.5 世代模型能力：
 * Google Antigravity 的 G4 Pro 白名单账号在 fetchAvailableModels 中具有
 * 非 disabled 的 Argon/Carbon/Neon/m400..m405 或 claude-opus-5-5-* / claude-sonnet-5-5-*。
 * 注意：gemini-4-hydrogen-* 对部分普通 Pro / Starter Free 也开放，且 *-disabled 仅作占位，均不计入 G4 Pro 权限指纹。
 */
function isGemini4CapableModelName(name) {
    if (!name)
        return false;
    const s = String(name).toLowerCase();
    if (s.includes('sonar') || s.includes('tiered') || s.includes('disabled')) {
        return false;
    }
    return (/\b(?:argon|carbon|neon)\b|gemini[\s\-_.]*4[\s\-_.]*(?:argon|carbon|neon)|\bm40[0-5]\b|opus[\s\-_.]*5[\s\-_.]*5|sonnet[\s\-_.]*5[\s\-_.]*5/i.test(s));
}
function isGemini4UsageModelName(name) {
    if (!name)
        return false;
    const s = String(name).toLowerCase();
    if (s.includes('sonar') || s.includes('tiered') || s.includes('disabled')) {
        return false;
    }
    return (isExplicitGemini4ModelName(s) ||
        /gemini[\s\-_.]*4\b|\bhydrogen\b/i.test(s));
}
/**
 * 判断一条模型记录是不是“无权限占位”而不是真正可用的模型额度。
 *
 * 实测 Antigravity 对普通 Pro 也会返回 Gemini 4 Neon/Carbon、Opus/Sonnet 5.5
 * 的条目：部分版本在 name 中带 `-disabled`，部分刷新源则给成普通名称 +
 * percentage=0、reset_time=''、无 quota_bucket_id、无 observed_remaining_fraction。
 * 后者看起来像“真实模型已耗尽”，但真正的耗尽模型会有 reset_time（或
 * quota_bucket_id / observed_remaining_fraction），仍应保留 Pro 资格。
 * 所以仅排除 name 显式 disabled，以及 0% 且没有任何配额元数据的占位项。
 */
function isInactiveModelPlaceholder(model) {
    if (!model || typeof model !== 'object')
        return true;
    const name = String(model.name || '').trim();
    if (/disabled/i.test(name))
        return true;
    const percentage = typeof model.percentage === 'number' && Number.isFinite(model.percentage)
        ? model.percentage
        : null;
    const observed = typeof model.observed_remaining_fraction === 'number' &&
        Number.isFinite(model.observed_remaining_fraction)
        ? model.observed_remaining_fraction
        : null;
    const resetTime = String(model.reset_time || '').trim();
    const bucketId = String(model.quota_bucket_id || '').trim();
    const reportedZero = (percentage !== null && percentage <= 0) || (observed !== null && observed <= 0);
    const hasQuotaMetadata = resetTime.length > 0 ||
        bucketId.length > 0 ||
        (observed !== null && observed > 0) ||
        (percentage !== null && percentage > 0);
    // 0% 且无 reset/桶/正观测值：只是无权限占位，不是真正可用模型。
    if (reportedZero && !hasQuotaMetadata)
        return true;
    // 没有显式展示名且属于内部 sonar/tiered 辅助管道，也不代表用户模型能力。
    if (!model.display_name && /(?:^|[-_.])(?:sonar|tiered)(?:$|[-_.])/i.test(name)) {
        return true;
    }
    return false;
}
function extractGemini4UsageFromModels(models) {
    const list = (models || []).filter((m) => isGemini4UsageModelName(m.model));
    return {
        totalTokens: list.reduce((s, m) => s + (m.total_tokens || 0), 0),
        requestCount: list.reduce((s, m) => s + (m.request_count || 0), 0),
        models: list.map((m) => m.model),
    };
}
/**
 * 从云端/本地 models 列表中动态提取当前账号真实可用的模型家族名称：
 * - 自动排除 *-disabled 占位、内部 sonar/tiered/tab_ 辅助管道
 * - 剥离 (Low)/(Medium)/(High)/(XHigh)/(Thinking) 等思考档位后缀并去重
 * - 不写死任何具体模型代号，后端下发什么就动态解析什么
 */
function extractAvailableModelNames(models, groupCatalogText = '') {
    if (!Array.isArray(models) || models.length === 0) {
        return [];
    }
    const seen = new Set();
    const collected = [];
    const catalogLower = String(groupCatalogText || '').toLowerCase();
    const restrictedCapabilities = [
        { label: 'argon', re: /\bargon\b/i },
        { label: 'carbon', re: /\bcarbon\b/i },
        { label: 'neon', re: /\bneon\b/i },
        { label: 'opus 5.5', re: /opus[\s\-_.]*5[\s\-_.]*5/i },
        { label: 'sonnet 5.5', re: /sonnet[\s\-_.]*5[\s\-_.]*5/i },
    ];
    // 某些刷新源（如旧 agy-switch CLI）会在普通 Pro 的 models 中塞入
    // Carbon/Neon/Opus 5.5 占位项，即使官方配额分组描述只允许 Hydrogen。
    // 有权威分组清单时，只展示清单认可的高阶能力模型，避免界面标签误导。
    const isAllowedByGroupCatalog = (identity) => {
        if (!catalogLower)
            return true;
        return restrictedCapabilities.every(({ re }) => !re.test(identity) || re.test(catalogLower));
    };
    for (const m of models) {
        if (isInactiveModelPlaceholder(m))
            continue;
        const rawName = String(m.name || '').trim();
        const rawDisp = String(m.display_name ?? m.displayName ?? '').trim();
        const lowerName = rawName.toLowerCase();
        if (!rawName && !rawDisp)
            continue;
        if (/disabled|sonar|tiered|\btab_/i.test(lowerName))
            continue;
        if (!isAllowedByGroupCatalog(`${rawName} ${rawDisp}`))
            continue;
        let label = rawDisp;
        if (!label) {
            // 无 display_name 时，从 slug 美化出可读名称
            label = rawName
                .replace(/-(?:xhigh|high|medium|low|minimal|thinking)$/i, '')
                .replace(/(?<=\d)-(?=\d)/g, '.')
                .split(/[-_]+/)
                .filter(Boolean)
                .map((w) => (/^gpt$/i.test(w) ? 'GPT' : w.charAt(0).toUpperCase() + w.slice(1)))
                .join(' ');
        }
        else {
            label = label
                .replace(/\s*\((?:Low|Medium|High|XHigh|Minimal|Thinking)\)\s*$/i, '')
                .replace(/\s+(?:Extra\s+High|Low|Medium|High|XHigh|Minimal|Thinking)\s*$/i, '')
                .trim();
        }
        if (!label)
            continue;
        const key = label.toLowerCase();
        if (!seen.has(key)) {
            seen.add(key);
            collected.push(label);
        }
    }
    // 动态按版本与系列排序（高版本 Gemini -> Claude Opus/Sonnet -> GPT -> 其他 -> 生图）
    const modelSortScore = (label) => {
        const l = label.toLowerCase();
        const verMatch = /(\d+(?:\.\d+)?)/.exec(l);
        const ver = verMatch ? parseFloat(verMatch[1]) : 0;
        if (l.includes('image'))
            return 10 + ver;
        if (l.includes('gemini')) {
            const isLite = l.includes('lite') ? -5 : 0;
            return 1000 + ver * 20 + isLite;
        }
        if (l.includes('claude')) {
            const opusBoost = l.includes('opus') ? 5 : 0;
            return 500 + ver * 20 + opusBoost;
        }
        if (l.includes('gpt'))
            return 300 + ver;
        return 100 + ver;
    };
    return collected.sort((a, b) => {
        const diff = modelSortScore(b) - modelSortScore(a);
        return diff !== 0 ? diff : a.localeCompare(b);
    });
}
function isGemini38ModelName(name) {
    if (!name || /disabled|sonar|tiered/i.test(name)) {
        return false;
    }
    return /gemini[\s\-_.]*3[\s\-_.]*8|gemini[\s\-_.]*3[\s\-_.]*1[\s\-_.]*pro/i.test(name);
}
function isClaudeModelName(name) {
    return /claude/i.test(name || '');
}
function isOpusModelName(name) {
    return /opus/i.test(name || '');
}
function isOpus55ModelName(name) {
    return /opus[\s\-_.]*5[\s\-_.]*5/i.test(name || '');
}
function isImageModelName(name) {
    return /image/i.test(name || '');
}
function normalizeRawBucketFields(raw, fallbackId = '', options) {
    if (!raw || typeof raw !== 'object')
        return null;
    const bucketId = String(raw.bucket_id ?? raw.bucketId ?? fallbackId ?? '').trim();
    const explicitFrac = typeof raw.remaining_fraction === 'number'
        ? raw.remaining_fraction
        : typeof raw.remainingFraction === 'number'
            ? raw.remainingFraction
            : typeof raw.percentage === 'number'
                ? raw.percentage / 100
                : null;
    const hasSummaryIdentity = options?.allowZeroFallback &&
        Boolean(bucketId ||
            raw.window ||
            raw.reset_time ||
            raw.resetTime ||
            raw.display_name ||
            raw.displayName ||
            raw.disabled);
    const rawFrac = explicitFrac !== null ? explicitFrac : hasSummaryIdentity ? 0 : null;
    if (rawFrac === null || isNaN(rawFrac)) {
        return null;
    }
    const dispName = String(raw.display_name ?? raw.displayName ?? '').trim();
    let win = String(raw.window || '').toLowerCase();
    if (win !== '5h' && win !== 'weekly') {
        if (/weekly|week|7d|1w/i.test(bucketId) ||
            /weekly|week|7d|1w/i.test(win) ||
            /weekly|week|7d/i.test(dispName)) {
            win = 'weekly';
        }
        else {
            win = '5h';
        }
    }
    const resetTime = typeof raw.reset_time === 'string'
        ? raw.reset_time
        : typeof raw.resetTime === 'string'
            ? raw.resetTime
            : '';
    const bucket = {
        bucket_id: bucketId,
        window: win,
        remaining_fraction: clamp01(rawFrac),
        reset_time: resetTime,
    };
    if (options?.allowZeroFallback || typeof raw.remaining_fraction_known === 'boolean') {
        bucket.remaining_fraction_known =
            typeof raw.remaining_fraction_known === 'boolean' ? raw.remaining_fraction_known : true;
    }
    if (dispName) {
        bucket.display_name = dispName;
    }
    if (typeof raw.description === 'string' && raw.description) {
        bucket.description = raw.description;
    }
    return bucket;
}
/**
 * 兼容数组结构与对象/字典结构的 quota_groups（同时兼容 snake_case 与 camelCase 字段）：
 * 1) 标准数组: [{ display_name: "Gemini Models", buckets: [{ bucket_id: "gemini-5h", window: "5h", remaining_fraction, reset_time }] }]
 * 2) 字典映射: { "gemini-5h": { remaining_fraction: 0.9, reset_time: "..." }, "gemini-weekly": { ... }, "3p-5h": { ... } }
 * 3) 分组字典: { "gemini": { display_name: "...", buckets: [...] } }
 */
function normalizeQuotaGroups(rawGroups, options) {
    if (!rawGroups) {
        return [];
    }
    if (Array.isArray(rawGroups)) {
        const out = [];
        for (const item of rawGroups) {
            if (!item || typeof item !== 'object')
                continue;
            if (Array.isArray(item.buckets)) {
                const displayName = String(item.display_name ?? item.displayName ?? '');
                const description = typeof item.description === 'string'
                    ? item.description
                    : undefined;
                const buckets = [];
                for (const b of item.buckets) {
                    const nb = normalizeRawBucketFields(b, '', options);
                    if (nb)
                        buckets.push(nb);
                }
                out.push({ display_name: displayName, description, buckets });
            }
            else {
                const parsed = normalizeSingleBucket(item.bucket_id ?? item.bucketId ?? '', item, options);
                if (parsed) {
                    appendBucketToGroups(out, parsed.groupName, parsed.bucket);
                }
            }
        }
        return out;
    }
    if (typeof rawGroups === 'object') {
        const out = [];
        for (const [key, val] of Object.entries(rawGroups)) {
            if (!val || typeof val !== 'object')
                continue;
            if (Array.isArray(val.buckets)) {
                const displayName = String(val.display_name ?? val.displayName ?? key);
                const description = typeof val.description === 'string' ? val.description : undefined;
                const buckets = [];
                for (const b of val.buckets) {
                    const nb = normalizeRawBucketFields(b, '', options);
                    if (nb)
                        buckets.push(nb);
                }
                out.push({ display_name: displayName, description, buckets });
            }
            else {
                const parsed = normalizeSingleBucket(val.bucket_id ?? val.bucketId ?? key, val, options);
                if (parsed) {
                    appendBucketToGroups(out, parsed.groupName, parsed.bucket);
                }
            }
        }
        return out;
    }
    return [];
}
function normalizeSingleBucket(rawBucketId, val, options) {
    const bucket = normalizeRawBucketFields(val, rawBucketId, options);
    if (!bucket)
        return null;
    const lower = bucket.bucket_id.toLowerCase();
    let groupName = String(val.display_name ?? val.displayName ?? '');
    if (!groupName || /limit remaining/i.test(groupName)) {
        if (/gemini[\s\-_.]*4|argon|\bg4\b|\bm40[0-5]\b/.test(lower)) {
            groupName = 'Gemini 4 Models';
        }
        else if (/gemini/.test(lower)) {
            groupName = 'Gemini Models';
        }
        else if (/3p|claude|gpt|opus|sonnet/.test(lower)) {
            groupName = 'Claude and GPT models';
        }
        else {
            groupName = bucket.bucket_id || 'Gemini Models';
        }
    }
    return { groupName, bucket };
}
function appendBucketToGroups(groups, groupName, bucket) {
    const existing = groups.find((g) => g.display_name.toLowerCase() === groupName.toLowerCase());
    if (existing) {
        existing.buckets.push(bucket);
    }
    else {
        groups.push({ display_name: groupName, buckets: [bucket] });
    }
}
/**
 * 把 quota_groups（数组或字典）动态归纳为配额族，保留云端返回的每个分组，不丢弃任何新增或重命名组。
 */
function extractQuotaFamiliesFromRaw(rawGroups) {
    const groups = normalizeQuotaGroups(rawGroups);
    if (!groups.length) {
        return [];
    }
    const families = [];
    for (const group of groups) {
        const rawTitle = (group.display_name || '').trim();
        const name = rawTitle.toLowerCase();
        let groupKey = null;
        let groupRole = 'other';
        if (name.includes('gemini') || /\bg4\b|argon/.test(name)) {
            groupKey = /gemini[\s\-_.]*4|\bg4\b|argon/.test(name) ? 'gemini-4' : 'gemini';
            groupRole = 'gemini';
        }
        else if (name.includes('claude') ||
            name.includes('gpt') ||
            name.includes('3p') ||
            name.includes('opus') ||
            name.includes('sonnet')) {
            groupKey = 'claude-gpt';
            groupRole = 'claude';
        }
        else if (rawTitle) {
            groupKey = rawTitle
                .toLowerCase()
                .replace(/[^a-z0-9]+/g, '-')
                .replace(/^-|-$/g, '') || `group-${families.length + 1}`;
            groupRole = 'other';
        }
        for (const bucket of group.buckets || []) {
            const bucketId = (bucket.bucket_id || '').toLowerCase();
            let key = groupKey;
            let role = groupRole;
            if (!key) {
                if (/gemini[\s\-_.]*4|\bg4\b|argon|\bm40[0-5]\b/.test(bucketId)) {
                    key = 'gemini-4';
                    role = 'gemini';
                }
                else if (bucketId.includes('gemini')) {
                    key = 'gemini';
                    role = 'gemini';
                }
                else if (/3p|claude|gpt|opus|sonnet/.test(bucketId)) {
                    key = 'claude-gpt';
                    role = 'claude';
                }
                else {
                    key = bucketId.replace(/-(?:5h|weekly|week|7d)$/i, '') || 'other';
                    role = 'other';
                }
            }
            else if (key === 'gemini' && /gemini[\s\-_.]*4|\bg4\b|argon|\bm40[0-5]\b/.test(bucketId)) {
                key = 'gemini-4';
                role = 'gemini';
            }
            const displayName = rawTitle ||
                (key === 'gemini-4' ? 'Gemini 4' : key === 'gemini' ? 'Gemini' : key === 'claude-gpt' ? 'Claude/GPT' : key);
            let fam = families.find((f) => f.key === key);
            if (!fam) {
                fam = {
                    key,
                    role,
                    displayName,
                    description: group.description,
                    fiveHour: null,
                    weekly: null,
                };
                families.push(fam);
            }
            const win = (bucket.window || '').toLowerCase();
            const isWeekly = win === 'weekly' || (!win && /weekly|week|7d/.test(bucketId));
            const is5h = win === '5h' || (!isWeekly && (/5h|five/.test(bucketId) || win === ''));
            if (is5h && fam.fiveHour === null && typeof bucket.remaining_fraction === 'number') {
                fam.fiveHour = clamp01(bucket.remaining_fraction);
                fam.fiveHourReset = bucket.reset_time || undefined;
            }
            else if (isWeekly &&
                fam.weekly === null &&
                typeof bucket.remaining_fraction === 'number') {
                fam.weekly = clamp01(bucket.remaining_fraction);
                fam.weeklyReset = bucket.reset_time || undefined;
            }
        }
    }
    return families;
}
function safeParseTimeMs(iso) {
    if (!iso || typeof iso !== 'string')
        return null;
    const ms = Date.parse(iso);
    return isNaN(ms) ? null : ms;
}
/**
 * 判断账号 live models 列表中是否仍包含 Gemini 4 / Opus 5.5 能力指纹。
 */
function hasLiveG4Models(models) {
    if (!Array.isArray(models) || models.length === 0) {
        return false;
    }
    return models.some((m) => {
        if (isInactiveModelPlaceholder(m)) {
            return false;
        }
        const name = m.name || '';
        const disp = m.display_name || m.displayName || '';
        return isGemini4CapableModelName(`${name} ${disp}`);
    });
}
/**
 * 判断 ISO 重置时间是否已经过期（<= nowMs）。
 */
function isQuotaResetExpired(resetTimeIso, nowMs = Date.now()) {
    const target = safeParseTimeMs(resetTimeIso);
    return target !== null && target <= nowMs;
}
function formatCountdownHuman(resetTimeIso, nowMs = Date.now()) {
    if (!resetTimeIso) {
        return '未知';
    }
    const target = safeParseTimeMs(resetTimeIso);
    if (target === null) {
        return resetTimeIso;
    }
    const diffMs = target - nowMs;
    if (diffMs <= 0) {
        return '已重置';
    }
    const totalMinutes = Math.floor(diffMs / (1000 * 60));
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours >= 24) {
        const days = Math.floor(hours / 24);
        const remHours = hours % 24;
        return `${days}天${remHours}小时后`;
    }
    if (hours > 0) {
        return `${hours}小时${mins}分后`;
    }
    return `${Math.max(1, mins)}分钟后`;
}
/**
 * 格式化带“重置”后缀的重置时间文案，避免出现“已重置重置”重复词。
 */
function formatResetStatusText(resetTimeIso, nowMs = Date.now()) {
    const human = formatCountdownHuman(resetTimeIso, nowMs);
    if (human === '已重置' || human === '未知') {
        return human;
    }
    return `${human}重置`;
}
/** 紧凑倒计时（用于单行 QuickPick 徽章，如 "3h30m" / "3d5h" / "45m" / "已重置"） */
function formatCountdownCompact(resetTimeIso, nowMs = Date.now()) {
    if (!resetTimeIso) {
        return '--';
    }
    const target = safeParseTimeMs(resetTimeIso);
    if (target === null) {
        return '--';
    }
    const diffMs = target - nowMs;
    if (diffMs <= 0) {
        return '已重置';
    }
    const totalMinutes = Math.floor(diffMs / (1000 * 60));
    const hours = Math.floor(totalMinutes / 60);
    const mins = totalMinutes % 60;
    if (hours >= 24) {
        const days = Math.floor(hours / 24);
        const remHours = hours % 24;
        return `${days}d${remHours}h`;
    }
    if (hours > 0) {
        return `${hours}h${mins}m`;
    }
    return `${Math.max(1, mins)}m`;
}
/** 短格式本地时间（同一天显示 HH:mm，跨天显示 MM-DD HH:mm） */
function formatShortLocalResetTime(isoString, nowMs = Date.now()) {
    const target = safeParseTimeMs(isoString);
    if (target === null) {
        return '';
    }
    const date = new Date(target);
    const now = new Date(nowMs);
    const pad = (n) => n.toString().padStart(2, '0');
    const hm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    const sameDay = date.getFullYear() === now.getFullYear() &&
        date.getMonth() === now.getMonth() &&
        date.getDate() === now.getDate();
    if (sameDay) {
        return hm;
    }
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${hm}`;
}
/**
 * 计算有效可用百分比 min(5h, weekly) 与对应重置时间：
 * - 当两个窗口都 <= 0% 时，必须等最晚重置的那个窗口恢复才可用（取 max reset_time）
 * - 当仅 weekly <= 0%（哪怕 5h=99%）时，有效可用为 0%，重置时间取 weeklyReset！
 * - 当仅 5h <= 0% 时，有效可用为 0%，重置时间取 fiveHourReset！
 * - 当 > 0% 可用时：若 5h < 100%（正在消耗 5h 窗口）优先展示 5h 重置时间；
 *   若 5h == 100% 且 weekly < 100%（5h 未动、周限额有消耗）展示 weekly 重置时间；
 *   否则取 fiveHourReset || weeklyReset。
 */
function computeEffectiveWindow(fiveHourPct, weeklyPct, fiveHourReset, weeklyReset) {
    if (fiveHourPct === null && weeklyPct === null) {
        return { effectivePct: null, effectiveResetTime: undefined, limitReason: null };
    }
    const effectivePct = fiveHourPct !== null && weeklyPct !== null
        ? Math.min(fiveHourPct, weeklyPct)
        : fiveHourPct !== null
            ? fiveHourPct
            : weeklyPct;
    const fiveZero = fiveHourPct !== null && fiveHourPct <= 0;
    const weekZero = weeklyPct !== null && weeklyPct <= 0;
    if (fiveZero && weekZero) {
        const t5 = safeParseTimeMs(fiveHourReset);
        const tw = safeParseTimeMs(weeklyReset);
        let laterReset = weeklyReset || fiveHourReset;
        if (t5 !== null && tw !== null) {
            laterReset = tw >= t5 ? weeklyReset : fiveHourReset;
        }
        return {
            effectivePct: 0,
            effectiveResetTime: laterReset || undefined,
            limitReason: 'both',
        };
    }
    if (weekZero) {
        return {
            effectivePct: 0,
            effectiveResetTime: weeklyReset || fiveHourReset || undefined,
            limitReason: 'weekly',
        };
    }
    if (fiveZero) {
        return {
            effectivePct: 0,
            effectiveResetTime: fiveHourReset || weeklyReset || undefined,
            limitReason: '5h',
        };
    }
    // Usable (> 0%)
    let effectiveResetTime;
    if (fiveHourPct !== null && fiveHourPct < 100 && fiveHourReset) {
        effectiveResetTime = fiveHourReset;
    }
    else if (weeklyPct !== null && weeklyPct < 100 && weeklyReset) {
        effectiveResetTime = weeklyReset;
    }
    else {
        effectiveResetTime = fiveHourReset || weeklyReset || undefined;
    }
    return {
        effectivePct,
        effectiveResetTime,
        limitReason: null,
    };
}
/**
 * 当 quota_groups 缺失时，根据模型的 quota_bucket_id 或 reset_time 推断其属于 5h 还是 weekly 窗口。
 * 5h 窗口距离刷新的时间永远 <= 5 小时；超过 6 小时的重置时间必为 weekly 窗口（如 GCP 7天周期）。
 */
function inferModelWindow(model, refTimeMs) {
    const bucketId = String(model.quota_bucket_id ?? model.quotaBucketId ?? '').toLowerCase();
    if (bucketId.includes('weekly') || bucketId.includes('7d')) {
        return 'weekly';
    }
    if (bucketId.includes('5h')) {
        return '5h';
    }
    const resetIso = model.reset_time ?? model.resetTime;
    const resetMs = safeParseTimeMs(resetIso);
    if (resetMs !== null && resetMs - refTimeMs > 6 * 3600 * 1000) {
        return 'weekly';
    }
    return '5h';
}
function pickPrimaryGeminiModel(models) {
    if (!models.length)
        return null;
    const candidates = models.filter((m) => /gemini/i.test(m.name || '') &&
        !isImageModelName(m.name) &&
        !/disabled|sonar|tiered/i.test(m.name || ''));
    if (!candidates.length) {
        return models.find((m) => /gemini/i.test(m.name || '')) || null;
    }
    return (candidates.find((m) => /gemini[\s\-_.]*4/i.test(m.name)) ||
        candidates.find((m) => /gemini[\s\-_.]*3[\s\-_.]*8/i.test(m.name)) ||
        candidates.find((m) => /gemini[\s\-_.]*3[\s\-_.]*1[\s\-_.]*pro/i.test(m.name)) ||
        candidates.find((m) => /gemini[\s\-_.]*3/i.test(m.name)) ||
        candidates.find((m) => /gemini[\s\-_.]*2[\s\-_.]*5[\s\-_.]*pro/i.test(m.name)) ||
        candidates[0]);
}
function pickPrimaryClaudeModel(models) {
    if (!models.length)
        return null;
    return (models.find((m) => isOpus55ModelName(m.name)) ||
        models.find((m) => isOpusModelName(m.name)) ||
        models.find((m) => isClaudeModelName(m.name)) ||
        null);
}
function resolveTier(account, quota, models, families, hasGemini4, hasGemini38, hasClaude, hasImageOnly) {
    const rawTier = (quota?.subscription_tier || '').trim();
    const lower = rawTier.toLowerCase();
    const has5hBucket = families.some((f) => f.fiveHour !== null) ||
        models.some((m) => String(m.quota_bucket_id ?? m.quotaBucketId ?? '')
            .toLowerCase()
            .includes('5h'));
    const hasWeeklyFamily = families.some((f) => f.weekly !== null);
    // 真实降级为 Starter Free 的账号：非 GCP、无 G4/Opus 5.5 权限、无任何 5h 刷新桶，且仅剩周限额池
    const isConsumerDowngradedToFree = !account.is_gcp_tos && families.length > 0 && hasWeeklyFamily && !has5hBucket && !hasGemini4;
    if (lower.includes('ultra')) {
        return { tierKind: 'ultra', tierDisplay: 'Ultra', isPaidTier: true, isFreeTier: false };
    }
    if (lower.includes('pro')) {
        if (isConsumerDowngradedToFree) {
            const label = hasImageOnly ? 'Free(仅生图)' : 'Free';
            return { tierKind: 'free', tierDisplay: label, isPaidTier: false, isFreeTier: true };
        }
        return { tierKind: 'pro', tierDisplay: 'Pro', isPaidTier: true, isFreeTier: false };
    }
    if (lower.includes('plus')) {
        if (isConsumerDowngradedToFree) {
            const label = hasImageOnly ? 'Free(仅生图)' : 'Free';
            return { tierKind: 'free', tierDisplay: label, isPaidTier: false, isFreeTier: true };
        }
        return { tierKind: 'plus', tierDisplay: 'Plus', isPaidTier: true, isFreeTier: false };
    }
    if (lower.includes('gcp') ||
        lower.includes('cloud') ||
        lower.includes('standard') ||
        lower.includes('enterprise')) {
        return { tierKind: 'gcp', tierDisplay: 'GCP', isPaidTier: true, isFreeTier: false };
    }
    if (lower.includes('starter')) {
        const label = hasImageOnly ? 'Free(仅生图)' : 'Free';
        return { tierKind: 'free', tierDisplay: label, isPaidTier: false, isFreeTier: true };
    }
    // 当 subscription_tier 为 "free-tier" 或空（null/""）时：
    // 旧版 agy-switch 曾把 currentTier.id="free-tier" 写入拥有 3.8/Claude/G4 的付费或 GCP 账号；
    // 真正的 Free Starter 缺乏 G4/Opus 5.5，且非 GCP 账号失去 5h 桶仅剩 weekly 池。
    const hasPaidModelSignal = hasGemini4 || hasGemini38 || hasClaude || has5hBucket;
    if (lower === 'free-tier' || lower === 'free' || lower === '') {
        if (isConsumerDowngradedToFree &&
            (!account.project_id || account.project_id === 'aicode-consumers')) {
            const label = hasImageOnly ? 'Free(仅生图)' : 'Free';
            return { tierKind: 'free', tierDisplay: label, isPaidTier: false, isFreeTier: true };
        }
        if (hasPaidModelSignal) {
            const isGcpAccount = Boolean(account.is_gcp_tos) ||
                (lower === '' &&
                    !has5hBucket &&
                    (!account.project_id || account.project_id !== 'aicode-consumers'));
            if (isGcpAccount) {
                return { tierKind: 'gcp', tierDisplay: 'GCP', isPaidTier: true, isFreeTier: false };
            }
            if (hasGemini4 || has5hBucket) {
                return { tierKind: 'pro', tierDisplay: 'Pro', isPaidTier: true, isFreeTier: false };
            }
            return { tierKind: 'paid', tierDisplay: 'Paid', isPaidTier: true, isFreeTier: false };
        }
        if (lower.includes('free') || models.length > 0) {
            const label = hasImageOnly ? 'Free(仅生图)' : 'Free';
            return { tierKind: 'free', tierDisplay: label, isPaidTier: false, isFreeTier: true };
        }
        return { tierKind: 'unknown', tierDisplay: '未同步', isPaidTier: false, isFreeTier: false };
    }
    return { tierKind: 'paid', tierDisplay: rawTier, isPaidTier: true, isFreeTier: false };
}
/**
 * 将单个账号原始数据解析为结构化的 AccountSummary（含 5h/周有效配额、G4/Claude/生图、重置时间与档位）。
 */
function summarizeAccount(account, nowMs = Date.now()) {
    const quota = account.quota || null;
    const models = Array.isArray(quota?.models) ? quota.models : [];
    // 能力与档位判断只能看真实可用条目；disabled/0% 无配额元数据的占位模型
    // 仍可能出现在普通 Pro（如 Google AI Pro Trial）的 models 列表中。
    const activeModels = models.filter((m) => !isInactiveModelPlaceholder(m));
    const families = extractQuotaFamiliesFromRaw(quota?.quota_groups);
    const groupCatalogDescriptions = families
        .map((f) => String(f.description || '').trim())
        .filter((d) => /models within this group\s*:/i.test(d));
    const hasGroupCatalog = groupCatalogDescriptions.length > 0;
    const groupCatalogText = groupCatalogDescriptions.join(' | ');
    const geminiFam = families.find((f) => f.key === 'gemini') || null;
    const g4Fam = families.find((f) => f.key === 'gemini-4') || null;
    const claudeFam = families.find((f) => f.key === 'claude-gpt') || null;
    // 模型能力检测（同时检查 name 与 display_name）
    const modelIdent = (m) => `${m.name || ''} ${m.display_name || m.displayName || ''}`;
    const hasExplicitG4Model = activeModels.some((m) => isExplicitGemini4ModelName(modelIdent(m)));
    const modelsHaveG4 = hasLiveG4Models(models);
    const rawHasGemini4 = hasExplicitG4Model || modelsHaveG4;
    const rawHasOpus55 = activeModels.some((m) => isOpus55ModelName(modelIdent(m)));
    // quota_groups[].description 是官方分组的权威模型清单（"Models within this
    // group: ..."）。当它存在时，用它判定 G4/Opus 5.5 资格，避免旧 CLI 把
    // 普通 Pro 的占位模型写成高百分比而误分到 Pro 组。
    const groupCatalogHasG4 = hasGroupCatalog && isGemini4CapableModelName(groupCatalogText);
    const groupCatalogHasOpus55 = hasGroupCatalog && /(?:opus|sonnet)[\s\-_.]*5[\s\-_.]*5/i.test(groupCatalogText);
    const hasOpus55 = hasGroupCatalog ? groupCatalogHasOpus55 : rawHasOpus55;
    // 若已同步到 live models 列表且其中不含 G4 / Opus 5.5，说明账号已失去 G4 权限，屏蔽残留 Argon 缓存组
    const effectiveG4Fam = activeModels.length === 0 || modelsHaveG4 ? g4Fam : null;
    const activeFamilies = effectiveG4Fam ? families : families.filter((f) => f.key !== 'gemini-4');
    const hasOpus = hasOpus55 || activeModels.some((m) => isOpusModelName(modelIdent(m)));
    const hasClaude = Boolean(claudeFam) || hasOpus || activeModels.some((m) => isClaudeModelName(modelIdent(m)));
    const hasGemini4 = Boolean(effectiveG4Fam) ||
        (hasGroupCatalog ? groupCatalogHasG4 : rawHasGemini4);
    const hasGemini38 = activeModels.some((m) => isGemini38ModelName(modelIdent(m))) ||
        (Boolean(geminiFam) && activeModels.length === 0 && !quota?.is_forbidden);
    const refTimeMs = typeof quota?.last_updated === 'number' && quota.last_updated > 0
        ? quota.last_updated * 1000
        : nowMs;
    // 1. Gemini 3.8 / 基础 Gemini 5h & 周配额
    let gemini5hPct = geminiFam ? fractionToPct(geminiFam.fiveHour) : null;
    let geminiWeeklyPct = geminiFam ? fractionToPct(geminiFam.weekly) : null;
    let gemini5hResetTime = geminiFam?.fiveHourReset;
    let geminiWeeklyResetTime = geminiFam?.weeklyReset;
    if (gemini5hPct === null && geminiWeeklyPct === null && activeModels.length > 0) {
        const primaryGemini = pickPrimaryGeminiModel(activeModels);
        if (primaryGemini) {
            const pct = modelToPct(primaryGemini);
            const win = inferModelWindow(primaryGemini, refTimeMs);
            const rIso = primaryGemini.reset_time || primaryGemini.resetTime || undefined;
            if (win === 'weekly') {
                geminiWeeklyPct = pct;
                geminiWeeklyResetTime = rIso;
            }
            else {
                gemini5hPct = pct;
                gemini5hResetTime = rIso;
            }
        }
    }
    const geminiEff = computeEffectiveWindow(gemini5hPct, geminiWeeklyPct, gemini5hResetTime, geminiWeeklyResetTime);
    // 2. Claude / 3P 5h & 周配额
    let claude5hPct = claudeFam ? fractionToPct(claudeFam.fiveHour) : null;
    let claudeWeeklyPct = claudeFam ? fractionToPct(claudeFam.weekly) : null;
    let claude5hResetTime = claudeFam?.fiveHourReset;
    let claudeWeeklyResetTime = claudeFam?.weeklyReset;
    if (claude5hPct === null && claudeWeeklyPct === null && activeModels.length > 0) {
        const primaryClaude = pickPrimaryClaudeModel(activeModels);
        if (primaryClaude) {
            const pct = modelToPct(primaryClaude);
            const win = inferModelWindow(primaryClaude, refTimeMs);
            const rIso = primaryClaude.reset_time || primaryClaude.resetTime || undefined;
            if (win === 'weekly') {
                claudeWeeklyPct = pct;
                claudeWeeklyResetTime = rIso;
            }
            else {
                claude5hPct = pct;
                claude5hResetTime = rIso;
            }
        }
    }
    const claudeEff = computeEffectiveWindow(claude5hPct, claudeWeeklyPct, claude5hResetTime, claudeWeeklyResetTime);
    // 3. Gemini 4 配额
    let g4FiveHourPct = null;
    let g4WeeklyPct = null;
    let g4Pct = null;
    let g4ResetTime;
    let g4SharesGeminiPool = false;
    if (effectiveG4Fam) {
        g4FiveHourPct = fractionToPct(effectiveG4Fam.fiveHour);
        g4WeeklyPct = fractionToPct(effectiveG4Fam.weekly);
        const g4Eff = computeEffectiveWindow(g4FiveHourPct, g4WeeklyPct, effectiveG4Fam.fiveHourReset, effectiveG4Fam.weeklyReset);
        g4Pct = g4Eff.effectivePct;
        g4ResetTime = g4Eff.effectiveResetTime;
        // 若缓存的耗尽/扣减 G4 窗口重置时间已到期，清除过时百分比（保留 G4 模型能力标记）等待实测同步
        if (g4Pct !== null && g4Pct < 100 && isQuotaResetExpired(g4ResetTime, nowMs)) {
            g4Pct = null;
            g4FiveHourPct = null;
            g4WeeklyPct = null;
            g4ResetTime = undefined;
        }
    }
    else if (hasGemini4) {
        const g4Model = hasExplicitG4Model
            ? activeModels.find((m) => isExplicitGemini4ModelName(modelIdent(m)))
            : undefined;
        const bucketId = String(g4Model?.quota_bucket_id ?? g4Model?.quotaBucketId ?? '').toLowerCase();
        if (g4Model && bucketId !== '' && !bucketId.startsWith('gemini')) {
            const rawPct = modelToPct(g4Model);
            const win = inferModelWindow(g4Model, refTimeMs);
            if (win === 'weekly') {
                g4WeeklyPct = rawPct;
            }
            else {
                g4FiveHourPct = rawPct;
            }
            g4Pct = rawPct;
            g4ResetTime = g4Model.reset_time || g4Model.resetTime || undefined;
        }
        else {
            // Google 已取消单独的 Argon 配额池：G4 (Argon/Carbon/Neon/Hydrogen) 与 3.8 共享 Gemini Models 5h/周配额池
            g4SharesGeminiPool = true;
            g4FiveHourPct = gemini5hPct;
            g4WeeklyPct = geminiWeeklyPct;
            g4Pct = geminiEff.effectivePct;
            g4ResetTime = geminiEff.effectiveResetTime;
        }
    }
    // 4. 生图模型配额 (gemini-3.1-flash-image 等)
    let imagePct = null;
    let imageResetTime;
    const imgModel = activeModels.find((m) => isImageModelName(modelIdent(m)));
    if (imgModel) {
        const rawImgPct = modelToPct(imgModel);
        const rIso = imgModel.reset_time || imgModel.resetTime || undefined;
        const bucketId = String(imgModel.quota_bucket_id ?? imgModel.quotaBucketId ?? '').toLowerCase();
        const sharesGeminiWeekly = (bucketId === '' || bucketId.startsWith('gemini')) && geminiWeeklyPct !== null;
        if (rawImgPct !== null && sharesGeminiWeekly) {
            imagePct = Math.min(rawImgPct, geminiWeeklyPct);
            imageResetTime =
                geminiWeeklyPct <= 0
                    ? geminiWeeklyResetTime || rIso
                    : rIso || geminiEff.effectiveResetTime;
        }
        else {
            imagePct = rawImgPct;
            imageResetTime = rIso;
        }
    }
    const hasImageOnly = !hasGemini4 && !hasGemini38 && !hasClaude && imgModel !== undefined;
    // 5. 档位与状态标记
    const isForbidden = Boolean(quota?.is_forbidden);
    const isDisabled = Boolean(account.disabled);
    const tierInfo = resolveTier(account, quota, activeModels, activeFamilies, hasGemini4, hasGemini38, hasClaude, hasImageOnly);
    const effectiveGeminiPct = isForbidden ? null : geminiEff.effectivePct;
    const effectiveClaudePct = isForbidden ? null : claudeEff.effectivePct;
    const finalG4Pct = isForbidden ? null : g4Pct;
    const isRateLimited = !isForbidden &&
        ((effectiveGeminiPct !== null && effectiveGeminiPct <= 0) ||
            (effectiveGeminiPct === null && finalG4Pct !== null && finalG4Pct <= 0));
    const isClaudeRateLimited = !isForbidden && effectiveClaudePct !== null && effectiveClaudePct <= 0;
    const capabilityTags = [];
    if (tierInfo.isFreeTier) {
        capabilityTags.push('Starter 体验');
    }
    else {
        if (hasGemini4)
            capabilityTags.push('G4');
        if (hasOpus55) {
            capabilityTags.push('Opus 5.5');
        }
        else if (hasOpus) {
            capabilityTags.push('Opus');
        }
        else if (hasClaude) {
            capabilityTags.push('Claude');
        }
        if (hasGemini38)
            capabilityTags.push('3.8');
    }
    const availableModels = extractAvailableModelNames(models, groupCatalogText);
    return {
        ...account,
        isCurrent: Boolean(account.is_current),
        isDisabled,
        isForbidden,
        isRateLimited,
        isClaudeRateLimited,
        tierKind: tierInfo.tierKind,
        tierDisplay: tierInfo.tierDisplay,
        isPaidTier: tierInfo.isPaidTier,
        isFreeTier: tierInfo.isFreeTier,
        hasGemini4: tierInfo.isFreeTier ? false : hasGemini4,
        hasGemini38: tierInfo.isFreeTier ? false : hasGemini38,
        hasClaude,
        hasOpus: tierInfo.isFreeTier ? false : hasOpus,
        hasOpus55: tierInfo.isFreeTier ? false : hasOpus55,
        capabilityTags,
        availableModels,
        quotaFamilies: activeFamilies,
        gemini5hPct,
        geminiWeeklyPct,
        effectiveGeminiPct,
        gemini5hResetTime,
        geminiWeeklyResetTime,
        geminiResetTime: geminiEff.effectiveResetTime,
        geminiLimitReason: geminiEff.limitReason,
        g4Pct: finalG4Pct,
        g4FiveHourPct,
        g4WeeklyPct,
        g4SharesGeminiPool,
        g4ResetTime,
        claude5hPct,
        claudeWeeklyPct,
        effectiveClaudePct,
        claude5hResetTime,
        claudeWeeklyResetTime,
        claudeResetTime: claudeEff.effectiveResetTime,
        claudeLimitReason: claudeEff.limitReason,
        imagePct: isForbidden ? null : imagePct,
        imageResetTime,
        quotaUpdatedAt: quota?.last_updated,
    };
}
function tierWeight(kind) {
    switch (kind) {
        case 'ultra':
            return 5;
        case 'pro':
            return 4;
        case 'plus':
            return 3;
        case 'gcp':
            return 2;
        case 'paid':
            return 1;
        default:
            return 0;
    }
}
function sortGroupRank(acc) {
    if (acc.isCurrent)
        return 0;
    if (acc.isForbidden || acc.isDisabled)
        return 5;
    if (acc.isFreeTier)
        return 4;
    const usable = (acc.effectiveGeminiPct !== null && acc.effectiveGeminiPct > 0) ||
        (acc.g4Pct !== null && acc.g4Pct > 0);
    if (acc.isPaidTier && usable)
        return 1;
    if (acc.isPaidTier && acc.isRateLimited)
        return 2;
    return 3;
}
function g4UsablePriority(acc) {
    if (!acc.hasGemini4)
        return 0;
    if (acc.g4Pct !== null && acc.g4Pct > 0)
        return 2;
    if (acc.g4Pct === null)
        return 1;
    return 0;
}
/**
 * 智能账号排序：
 * 0. 当前正在使用的账号置顶
 * 1. 可用付费账号（尚有 G4 额度的账号最优先，其次待同步 G4 账号，再按有效 Gemini 3.8 额度 > 档位权重 > Claude 有效额度 降序）
 * 2. 限流冷却中的付费账号（0%，按 G4 能力优先、最早恢复时间升序）
 * 3. 未同步配额账号
 * 4. Free Starter 免费账号（按剩余额度降序、最早恢复时间升序）
 * 5. 封禁 / 禁用账号置底
 */
function sortAccountSummaries(accounts) {
    return [...accounts].sort((a, b) => {
        const rankA = sortGroupRank(a);
        const rankB = sortGroupRank(b);
        if (rankA !== rankB) {
            return rankA - rankB;
        }
        // 组 1：可用付费账号
        if (rankA === 1) {
            const g4PrioA = g4UsablePriority(a);
            const g4PrioB = g4UsablePriority(b);
            if (g4PrioA !== g4PrioB) {
                return g4PrioB - g4PrioA;
            }
            if (g4PrioA === 2) {
                const g4A = a.g4Pct ?? 0;
                const g4B = b.g4Pct ?? 0;
                if (g4A !== g4B) {
                    return g4B - g4A;
                }
            }
            const effA = a.effectiveGeminiPct ?? a.g4Pct ?? 0;
            const effB = b.effectiveGeminiPct ?? b.g4Pct ?? 0;
            if (effA !== effB) {
                return effB - effA;
            }
            const twA = tierWeight(a.tierKind);
            const twB = tierWeight(b.tierKind);
            if (twA !== twB) {
                return twB - twA;
            }
            const clA = a.effectiveClaudePct ?? 0;
            const clB = b.effectiveClaudePct ?? 0;
            if (clA !== clB) {
                return clB - clA;
            }
            return a.email.localeCompare(b.email);
        }
        // 组 2：限流冷却付费账号 -> G4 优先，其次最快恢复优先
        if (rankA === 2) {
            if (a.hasGemini4 !== b.hasGemini4) {
                return a.hasGemini4 ? -1 : 1;
            }
            const resetA = safeParseTimeMs(a.geminiResetTime) ?? Number.MAX_SAFE_INTEGER;
            const resetB = safeParseTimeMs(b.geminiResetTime) ?? Number.MAX_SAFE_INTEGER;
            if (resetA !== resetB) {
                return resetA - resetB;
            }
            return tierWeight(b.tierKind) - tierWeight(a.tierKind);
        }
        // 组 4：Free Starter 账号 -> 有额度的在前，0% 按恢复时间排序
        if (rankA === 4) {
            const effA = a.effectiveGeminiPct ?? -1;
            const effB = b.effectiveGeminiPct ?? -1;
            if (effA !== effB) {
                return effB - effA;
            }
            const resetA = safeParseTimeMs(a.geminiResetTime) ?? Number.MAX_SAFE_INTEGER;
            const resetB = safeParseTimeMs(b.geminiResetTime) ?? Number.MAX_SAFE_INTEGER;
            if (resetA !== resetB) {
                return resetA - resetB;
            }
        }
        return a.email.localeCompare(b.email);
    });
}
function computePoolStats(summaries) {
    let usableGemini = 0;
    let usablePaidGemini = 0;
    let usableG4 = 0;
    let totalG4 = 0;
    let rateLimited = 0;
    let forbidden = 0;
    let freeTotal = 0;
    let usableFree = 0;
    let proTotal = 0;
    let usablePro = 0;
    for (const s of summaries) {
        if (s.isForbidden || s.isDisabled) {
            forbidden++;
            continue;
        }
        if (s.isFreeTier) {
            freeTotal++;
            if ((s.effectiveGeminiPct ?? 0) > 0) {
                usableFree++;
                usableGemini++;
            }
            continue;
        }
        proTotal++;
        const isPaidUsable = (s.effectiveGeminiPct !== null && s.effectiveGeminiPct > 0) ||
            (s.g4Pct !== null && s.g4Pct > 0);
        if (isPaidUsable) {
            usablePro++;
        }
        if (s.hasGemini4) {
            totalG4++;
            const g4Usable = s.g4Pct !== null && s.g4Pct > 0;
            if (g4Usable) {
                usableG4++;
            }
        }
        if ((s.effectiveGeminiPct ?? 0) > 0) {
            usableGemini++;
            if (s.isPaidTier) {
                usablePaidGemini++;
            }
        }
        else if (s.isRateLimited) {
            rateLimited++;
        }
    }
    return {
        total: summaries.length,
        usableGemini,
        usablePaidGemini,
        usableG4,
        totalG4,
        rateLimited,
        forbidden,
        freeTotal,
        usableFree,
        proTotal,
        usablePro,
    };
}
/**
 * 有界并发批量刷新调度器（默认 5 个并发 Worker）：
 * 单个账号异常或超时绝对不会中断整批刷新，且实时回调 (completed, total, email)。
 */
async function runBoundedBatchRefresh(items, refreshFn, options) {
    const total = items.length;
    if (total === 0) {
        return { total: 0, succeeded: 0, failed: 0 };
    }
    const concurrency = Math.min(total, Math.max(1, options?.concurrency ?? 5));
    let nextIndex = 0;
    let completed = 0;
    let succeeded = 0;
    let failed = 0;
    const worker = async () => {
        while (nextIndex < total) {
            const idx = nextIndex++;
            const item = items[idx];
            try {
                const res = await refreshFn(item);
                if (res && res.success) {
                    succeeded++;
                }
                else {
                    failed++;
                }
            }
            catch {
                failed++;
            }
            finally {
                completed++;
                if (options?.onProgress) {
                    try {
                        options.onProgress(completed, total, item.email);
                    }
                    catch { }
                }
            }
        }
    };
    await Promise.all(Array.from({ length: concurrency }, () => worker()));
    return { total, succeeded, failed };
}
function getAccountStatusEmoji(acc) {
    if (acc.isForbidden || acc.isDisabled) {
        return '🔴';
    }
    if (acc.isRateLimited) {
        return '🔴';
    }
    if (acc.isFreeTier || acc.effectiveGeminiPct === null) {
        return '⚪';
    }
    if (acc.hasGemini4 && acc.g4Pct !== null && acc.g4Pct <= 0) {
        return '🟡';
    }
    if (acc.effectiveGeminiPct >= 50) {
        return '🟢';
    }
    return '🟡';
}
function formatAccountQuickPickDisplay(acc, nowMs = Date.now()) {
    const statusEmoji = getAccountStatusEmoji(acc);
    const g4Prefix = acc.hasGemini4 ? '🔥 ' : '';
    const label = `${statusEmoji} ${g4Prefix}${acc.email}${acc.isCurrent ? '  (当前)' : ''}`;
    const tierTag = acc.isFreeTier
        ? `[${acc.tierDisplay}]`
        : acc.hasGemini4
            ? `[🔥G4${acc.hasOpus55 ? '+Opus5.5' : ''} · ${acc.tierDisplay}]`
            : `[${acc.tierDisplay}${acc.hasOpus ? ' · Opus' : ''}]`;
    let description;
    if (acc.isForbidden) {
        description = `🚫 账号受限/无权限 (Forbidden) · [${acc.tierDisplay}]`;
    }
    else if (acc.isDisabled) {
        description = `⏸ 已禁用 · ${tierTag}`;
    }
    else if (acc.isRateLimited) {
        const limitLabel = acc.geminiLimitReason === 'weekly'
            ? '周限流'
            : acc.geminiLimitReason === '5h'
                ? '5h限流'
                : '限流';
        const countdown = acc.geminiResetTime
            ? `${formatCountdownCompact(acc.geminiResetTime, nowMs)}后`
            : '等待';
        const localTime = acc.geminiResetTime
            ? ` ${formatShortLocalResetTime(acc.geminiResetTime, nowMs)}恢复`
            : '恢复';
        const headName = acc.hasGemini4 && acc.g4SharesGeminiPool ? 'Gemini(含G4)' : '3.8';
        const g4PrefixInfo = acc.hasGemini4 && !acc.g4SharesGeminiPool && acc.g4Pct !== null
            ? `G4: ${acc.g4Pct}%(周${acc.g4ResetTime ? ` ⏳${formatCountdownCompact(acc.g4ResetTime, nowMs)}` : ''}) · `
            : '';
        description = `${tierTag} · ${g4PrefixInfo}${headName}: 🔴 0% (${limitLabel} · ⏳${countdown}${localTime})`;
    }
    else if (acc.isFreeTier) {
        const gPart = acc.effectiveGeminiPct !== null ? `Flash: ${acc.effectiveGeminiPct}%(周)` : '未同步';
        const rPart = acc.geminiResetTime
            ? ` · ⏳${formatCountdownCompact(acc.geminiResetTime, nowMs)}后重置`
            : '';
        description = `[${acc.tierDisplay} 免费体验] ${gPart}${rPart}`;
    }
    else {
        const g4Seg = acc.hasGemini4 && !acc.g4SharesGeminiPool && acc.g4Pct !== null
            ? `G4: ${acc.g4Pct}%(周${acc.g4ResetTime ? ` ⏳${formatCountdownCompact(acc.g4ResetTime, nowMs)}` : ''}) · `
            : '';
        const gPrefix = acc.hasGemini4 && acc.g4SharesGeminiPool ? 'Gemini(含G4)' : '3.8';
        let gPart = `${gPrefix}: 未同步`;
        if (acc.gemini5hPct !== null && acc.geminiWeeklyPct !== null) {
            gPart = `${gPrefix}: ${acc.gemini5hPct}%(5h)/${acc.geminiWeeklyPct}%(周)`;
        }
        else if (acc.gemini5hPct !== null) {
            gPart = `${gPrefix}: ${acc.gemini5hPct}%(5h)`;
        }
        else if (acc.geminiWeeklyPct !== null) {
            gPart = `${gPrefix}: ${acc.geminiWeeklyPct}%(周)`;
        }
        const formatCompactReset = (iso) => {
            const c = formatCountdownCompact(iso, nowMs);
            return c === '已重置' || c === '未知' ? c : `${c}后重置`;
        };
        let rPart = '';
        if (acc.gemini5hPct !== null && acc.gemini5hPct < 100 && acc.gemini5hResetTime) {
            rPart = ` · ⏳5h:${formatCompactReset(acc.gemini5hResetTime)}`;
        }
        else if (acc.geminiWeeklyResetTime) {
            rPart = ` · ⏳周:${formatCompactReset(acc.geminiWeeklyResetTime)}`;
        }
        else if (acc.gemini5hResetTime) {
            rPart = ` · ⏳5h:${formatCompactReset(acc.gemini5hResetTime)}`;
        }
        const clLabelShort = acc.hasOpus55 ? 'Opus5.5' : 'Claude';
        const clPart = acc.effectiveClaudePct !== null
            ? ` · ${clLabelShort}: ${acc.effectiveClaudePct}%`
            : '';
        description = `${tierTag} · ${g4Seg}${gPart}${rPart}${clPart}`;
    }
    // Detail: 完整明细（G4 池状态、Gemini 5h & 周 + 重置倒计时、Claude 5h & 周 + 重置倒计时、生图、更新时间）
    const detailSegments = [];
    if (acc.isForbidden) {
        detailSegments.push('该账号已被 Google 限制访问 Antigravity 配额');
    }
    else {
        if (acc.hasGemini4 && !acc.g4SharesGeminiPool) {
            if (acc.g4Pct !== null) {
                const rg4 = acc.g4ResetTime
                    ? ` (⏳${formatCountdownHuman(acc.g4ResetTime, nowMs)} / ${formatShortLocalResetTime(acc.g4ResetTime, nowMs)})`
                    : '';
                detailSegments.push(`🔥G4 Argon(独立周池): ${acc.g4Pct}%${rg4}`);
            }
            else {
                detailSegments.push('🔥G4: 支持 (待同步最新余量)');
            }
        }
        const gTitle = acc.hasGemini4 && acc.g4SharesGeminiPool ? 'Gemini(含G4/3.8)' : 'Gemini 3.8';
        const gBits = [];
        if (acc.gemini5hPct !== null) {
            const r5 = acc.gemini5hResetTime
                ? ` (⏳${formatCountdownHuman(acc.gemini5hResetTime, nowMs)} / ${formatShortLocalResetTime(acc.gemini5hResetTime, nowMs)})`
                : '';
            gBits.push(`5h ${acc.gemini5hPct}%${r5}`);
        }
        if (acc.geminiWeeklyPct !== null) {
            const rw = acc.geminiWeeklyResetTime
                ? ` (⏳${formatCountdownHuman(acc.geminiWeeklyResetTime, nowMs)} / ${formatShortLocalResetTime(acc.geminiWeeklyResetTime, nowMs)})`
                : '';
            gBits.push(`周 ${acc.geminiWeeklyPct}%${rw}`);
        }
        if (gBits.length > 0) {
            detailSegments.push(`${gTitle}: ${gBits.join(' · ')}`);
        }
        if (acc.claude5hPct !== null || acc.claudeWeeklyPct !== null) {
            const clLabel = acc.hasOpus55 ? 'Claude(Opus 5.5)' : acc.hasOpus ? 'Claude(Opus 4.6)' : 'Claude';
            const clVal = acc.claude5hPct !== null && acc.claudeWeeklyPct !== null
                ? `${acc.claude5hPct}%(5h)/${acc.claudeWeeklyPct}%(周)`
                : `${acc.effectiveClaudePct ?? '--'}%`;
            const clReset = acc.isClaudeRateLimited && acc.claudeResetTime
                ? (() => {
                    const h = formatCountdownHuman(acc.claudeResetTime, nowMs);
                    return h === '已重置' ? ' (✅ 已重置)' : ` (🔴 ⏳${h}恢复)`;
                })()
                : acc.claudeResetTime
                    ? ` (⏳${formatResetStatusText(acc.claudeResetTime, nowMs)})`
                    : '';
            detailSegments.push(`${clLabel}: ${clVal}${clReset}`);
        }
        if (acc.imagePct !== null) {
            detailSegments.push(`生图: ${acc.imagePct}%`);
        }
        if (acc.availableModels.length > 0) {
            const preview = acc.availableModels.slice(0, 5).join(' · ');
            const more = acc.availableModels.length > 5 ? ` 等${acc.availableModels.length}个` : '';
            detailSegments.push(`可用模型: ${preview}${more}`);
        }
    }
    if (acc.quotaUpdatedAt) {
        const syncIso = new Date(acc.quotaUpdatedAt * 1000).toISOString();
        detailSegments.push(`更新 ${formatShortLocalResetTime(syncIso, nowMs)}`);
    }
    return {
        statusEmoji,
        label,
        description,
        detail: detailSegments.length > 0 ? `   ${detailSegments.join('  |  ')}` : '',
    };
}
function formatFractionPct(fraction) {
    if (fraction === undefined || fraction === null || isNaN(fraction)) {
        return '--';
    }
    return `${Math.round(fraction * 100)}%`;
}
/**
 * 计算 VS Code 底部状态栏显示文本与告警级别：
 * - 当云端返回 Gemini Models（含 5h 与周池）时优先主显 Gemini，并在 Claude 有消耗或 full 模式追加 Claude 5h/周；
 * - 当云端未下发 Gemini Models 组（如 Opus 5.5 账号仅返回 Claude and GPT models）时，
 *   不再输出无意义的 `周 --`，而是并列展示 Gemini 5h 与 Claude 5h/周（并将 Claude 纳入预警底色）；
 * - 仅有 Claude/3P 组时直接以 Claude 为主显。
 */
function computeStatusBarViewModel(params) {
    const { families, currentSummary, displayFormat, todayTokens } = params;
    const primary = families.find((f) => f.key === 'gemini') ||
        families.find((f) => f.key === 'gemini-4') ||
        null;
    const claudeFam = families.find((f) => f.role === 'claude' || f.key === 'claude-gpt') || null;
    let fiveHourGeminiFraction = primary?.fiveHour ?? null;
    let weeklyGeminiFraction = primary?.weekly ?? null;
    if (currentSummary) {
        if (fiveHourGeminiFraction === null && currentSummary.gemini5hPct !== null) {
            fiveHourGeminiFraction = currentSummary.gemini5hPct / 100;
        }
        if (weeklyGeminiFraction === null && currentSummary.geminiWeeklyPct !== null) {
            weeklyGeminiFraction = currentSummary.geminiWeeklyPct / 100;
        }
    }
    const fiveHourPercentStr = formatFractionPct(fiveHourGeminiFraction);
    const weeklyPercentStr = formatFractionPct(weeklyGeminiFraction);
    const extraNonClaude = families.filter((f) => f.key !== primary?.key && f.role !== 'claude' && f.key !== 'claude-gpt');
    const extraCompact = extraNonClaude
        .map((f) => {
        const tag = f.key === 'gemini-4' ? 'G4' : f.displayName.slice(0, 6);
        const lowMark = (f.weekly !== null ? f.weekly : f.fiveHour ?? 1) <= 0.1 ? '⚠' : '';
        const val = f.fiveHour !== null && f.weekly !== null
            ? `${formatFractionPct(f.fiveHour)}/${formatFractionPct(f.weekly)}`
            : formatFractionPct(f.fiveHour ?? f.weekly);
        return ` | ${tag}${lowMark} ${val}`;
    })
        .join('');
    const extraFull = extraNonClaude
        .map((f) => {
        const tag = f.key === 'gemini-4' ? 'G4' : f.displayName.slice(0, 6);
        return ` | ${tag} 5h ${formatFractionPct(f.fiveHour)} | ${tag} 周 ${formatFractionPct(f.weekly)}`;
    })
        .join('');
    const claudeWarn = claudeFam &&
        (claudeFam.weekly !== null ? claudeFam.weekly : claudeFam.fiveHour ?? 1) <= 0.1
        ? '⚠'
        : '';
    const claudeFiveStr = claudeFam ? formatFractionPct(claudeFam.fiveHour) : '--';
    const claudeWeeklyStr = claudeFam ? formatFractionPct(claudeFam.weekly) : '--';
    const claudeCompactPair = claudeFam
        ? claudeFam.fiveHour !== null && claudeFam.weekly !== null
            ? `${claudeFiveStr}/${claudeWeeklyStr}(周)`
            : claudeFam.weekly !== null
                ? `周 ${claudeWeeklyStr}`
                : claudeFiveStr
        : '';
    const claudeHasQuota = Boolean(claudeFam) && (claudeFam.fiveHour !== null || claudeFam.weekly !== null);
    const claudeConsumed = Boolean(claudeFam) &&
        ((claudeFam.fiveHour !== null && claudeFam.fiveHour < 1) ||
            (claudeFam.weekly !== null && claudeFam.weekly < 1));
    let text;
    if (fiveHourGeminiFraction === null &&
        weeklyGeminiFraction === null &&
        claudeHasQuota) {
        const cLabel = '反重力(Claude)';
        switch (displayFormat) {
            case 'compact':
                text = `$(sparkle) ${cLabel}: ${claudeFiveStr} (5h)${extraCompact}`;
                break;
            case '5h-only':
                text = `$(sparkle) ${cLabel}: ${claudeFiveStr} (5h)${extraCompact} | 今日 ${todayTokens}`;
                break;
            case 'full':
                text = `$(sparkle) ${cLabel}: 5h ${claudeFiveStr} | 周 ${claudeWeeklyStr}${extraFull} | 今日 ${todayTokens}`;
                break;
            case 'standard':
            default:
                text = `$(sparkle) ${cLabel}: ${claudeFiveStr} (5h) | 周 ${claudeWeeklyStr}${extraCompact} | 今日 ${todayTokens}`;
                break;
        }
    }
    else if (fiveHourGeminiFraction !== null && weeklyGeminiFraction === null) {
        const claudeSeg = claudeHasQuota ? ` | Claude${claudeWarn} ${claudeCompactPair}` : '';
        const claudeSegShort = claudeHasQuota
            ? ` | C${claudeWarn} ${claudeCompactPair}`
            : '';
        const claudeFullSeg = claudeHasQuota
            ? ` | Claude 5h ${claudeFiveStr} | Claude 周 ${claudeWeeklyStr}`
            : '';
        const gPrefix = claudeHasQuota ? 'Gemini ' : '';
        switch (displayFormat) {
            case 'compact':
                text = `$(sparkle) 反重力: ${claudeHasQuota ? 'G ' : ''}${fiveHourPercentStr} (5h)${claudeSegShort}${extraCompact}`;
                break;
            case '5h-only':
                text = `$(sparkle) 反重力: ${gPrefix}${fiveHourPercentStr} (5h)${claudeSeg}${extraCompact} | 今日 ${todayTokens}`;
                break;
            case 'full':
                text = `$(sparkle) 反重力: ${gPrefix}5h ${fiveHourPercentStr}${claudeFullSeg}${extraFull} | 今日 ${todayTokens}`;
                break;
            case 'standard':
            default:
                text = `$(sparkle) 反重力: ${gPrefix}${fiveHourPercentStr} (5h)${claudeSeg}${extraCompact} | 今日 ${todayTokens}`;
                break;
        }
    }
    else {
        const label = primary?.key === 'gemini-4' ? '反重力G4' : '反重力';
        const showClaudeInCompact = claudeHasQuota && ((!primary && weeklyGeminiFraction !== null) || claudeConsumed);
        const claudeSeg = showClaudeInCompact
            ? ` | Claude${claudeWarn} ${claudeCompactPair}`
            : '';
        const claudeFullSeg = claudeHasQuota
            ? ` | Claude 5h ${claudeFiveStr} | Claude 周 ${claudeWeeklyStr}`
            : '';
        switch (displayFormat) {
            case 'compact':
                text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h)${extraCompact}${showClaudeInCompact ? ` | C${claudeWarn} ${claudeCompactPair}` : ''}`;
                break;
            case '5h-only':
                text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h)${extraCompact}${claudeSeg} | 今日 ${todayTokens}`;
                break;
            case 'full':
                text = `$(sparkle) ${label}: 5h ${fiveHourPercentStr} | 周 ${weeklyPercentStr}${claudeFullSeg}${extraFull} | 今日 ${todayTokens}`;
                break;
            case 'standard':
            default:
                text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h) | 周 ${weeklyPercentStr}${extraCompact}${claudeSeg} | 今日 ${todayTokens}`;
                break;
        }
    }
    const watched = [];
    if (primary) {
        watched.push(primary);
    }
    else if (fiveHourGeminiFraction !== null || weeklyGeminiFraction !== null) {
        watched.push({
            key: 'gemini',
            role: 'gemini',
            displayName: 'Gemini',
            fiveHour: fiveHourGeminiFraction,
            weekly: weeklyGeminiFraction,
        });
    }
    if (!primary && claudeFam) {
        watched.push(claudeFam);
    }
    const anyLow = watched.some((f) => (f.fiveHour !== null && f.fiveHour <= 0.05) ||
        (f.weekly !== null && f.weekly <= 0.1));
    const anyWarn = watched.some((f) => (f.fiveHour !== null && f.fiveHour <= 0.2) ||
        (f.weekly !== null && f.weekly <= 0.25));
    const alertLevel = anyLow
        ? 'error'
        : anyWarn
            ? 'warn'
            : 'none';
    return {
        text,
        alertLevel,
        fiveHourGeminiFraction,
        weeklyGeminiFraction,
    };
}
/**
 * 解析 agy.exe --hub 进程命令行参数，提取 --hub-port、--app_data_dir 与可选内联 --csrf_token。
 */
function parseAgyHubCmdLine(line) {
    if (!line || typeof line !== 'string')
        return null;
    const mp = /--hub-port=(?:"(\d+)"|(\d+))/.exec(line);
    const port = Number(mp?.[1] ?? mp?.[2] ?? 0);
    if (!Number.isInteger(port) || port <= 0) {
        return null;
    }
    const md = /--app_data_dir=(?:"([^"]+)"|'([^']+)'|([^\s"']+))/.exec(line);
    const appDataDir = (md?.[1] ?? md?.[2] ?? md?.[3] ?? 'antigravity').trim() || 'antigravity';
    const mc = /--csrf_token=(?:"([a-f0-9-]+)"|'([a-f0-9-]+)'|([a-f0-9-]+))/i.exec(line);
    const inlineCsrf = mc?.[1] ?? mc?.[2] ?? mc?.[3];
    return {
        port,
        appDataDir,
        ...(inlineCsrf ? { inlineCsrf } : {}),
    };
}
/**
 * 统一解析 RetrieveUserQuotaSummary (本地 Hub 或云端 v1internal:retrieveUserQuotaSummary) 返回，
 * 同时兼容 response.groups / quotaSummary.groups / groups / buckets 结构并处理 proto3 零值省略。
 */
function normalizeCloudCodeQuotaSummary(raw) {
    if (!raw || typeof raw !== 'object')
        return [];
    const container = raw.response ?? raw.quotaSummary ?? raw.quota_summary ?? raw;
    if (!container || typeof container !== 'object')
        return [];
    const groups = normalizeQuotaGroups(container.groups, { allowZeroFallback: true }).filter((g) => g.buckets.length > 0 || Boolean(g.display_name));
    if (groups.some((g) => g.buckets.length > 0)) {
        return groups;
    }
    if (container.buckets) {
        return normalizeQuotaGroups(container.buckets, { allowZeroFallback: true });
    }
    return [];
}
/**
 * 从 Hub GetUserStatus 或 GetCascadeModelConfigData 响应中提取当前账号可用的非禁用模型列表。
 */
function extractModelsFromCascadeConfigs(parsed) {
    if (!parsed || typeof parsed !== 'object')
        return [];
    const rawConfigs = parsed.clientModelConfigs ??
        parsed.cascadeModelConfigData?.clientModelConfigs ??
        parsed.userStatus?.cascadeModelConfigData?.clientModelConfigs ??
        parsed.response?.clientModelConfigs;
    if (!Array.isArray(rawConfigs))
        return [];
    const list = [];
    for (const cfg of rawConfigs) {
        if (!cfg || typeof cfg !== 'object' || cfg.disabled === true)
            continue;
        const rawName = String(cfg.modelOrAlias?.model ??
            cfg.modelOrAlias?.alias ??
            cfg.modelId ??
            cfg.model ??
            cfg.name ??
            cfg.label ??
            '').trim();
        if (!rawName)
            continue;
        const qInfo = cfg.quotaInfo && typeof cfg.quotaInfo === 'object' ? cfg.quotaInfo : {};
        const resetTime = typeof qInfo.resetTime === 'string' ? qInfo.resetTime : '';
        const rawFrac = typeof qInfo.remainingFraction === 'number' && !isNaN(qInfo.remainingFraction)
            ? clamp01(qInfo.remainingFraction)
            : resetTime !== ''
                ? 0
                : 1;
        const disp = typeof cfg.label === 'string' && cfg.label.trim()
            ? cfg.label.trim()
            : typeof cfg.displayName === 'string' && cfg.displayName.trim()
                ? cfg.displayName.trim()
                : undefined;
        const bucketId = typeof cfg.quotaBucketId === 'string' && cfg.quotaBucketId
            ? cfg.quotaBucketId
            : typeof qInfo.quotaBucketId === 'string' && qInfo.quotaBucketId
                ? qInfo.quotaBucketId
                : undefined;
        list.push({
            name: rawName,
            percentage: Math.round(rawFrac * 100),
            observed_remaining_fraction: rawFrac,
            reset_time: resetTime,
            ...(disp ? { display_name: disp } : {}),
            ...(bucketId ? { quota_bucket_id: bucketId } : {}),
        });
    }
    return list;
}
function extractUserEmailFromStatusResponse(parsed) {
    const raw = parsed?.userStatus?.email ?? parsed?.email;
    if (typeof raw !== 'string')
        return undefined;
    const trimmed = raw.trim();
    return trimmed || undefined;
}
function extractSubscriptionTierFromStatusResponse(parsed) {
    const userTier = parsed?.userStatus?.userTier;
    if (typeof userTier === 'string' && userTier.trim()) {
        return userTier.trim();
    }
    if (userTier && typeof userTier === 'object') {
        const id = typeof userTier.id === 'string' ? userTier.id.trim() : '';
        const name = typeof userTier.name === 'string' ? userTier.name.trim() : '';
        if (id)
            return id;
        if (name)
            return name;
    }
    const planName = parsed?.planInfo?.planName;
    if (typeof planName === 'string' && planName.trim()) {
        return planName.trim();
    }
    return undefined;
}
//# sourceMappingURL=accountQuota.js.map