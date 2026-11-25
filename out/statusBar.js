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
exports.StatusBarController = void 0;
const vscode = __importStar(require("vscode"));
const accountQuota_1 = require("./accountQuota");
const utils_1 = require("./utils");
class StatusBarController {
    statusBarItem;
    constructor() {
        this.statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
        this.statusBarItem.command = 'antigravity-status.statusBarClicked';
        this.statusBarItem.text = '$(sync~spin) 反重力: 初始化...';
        this.statusBarItem.tooltip = '正在读取 Google Antigravity 状态...';
        this.statusBarItem.show();
    }
    update(status, poolSummaries) {
        const config = vscode.workspace.getConfiguration('antigravityStatus');
        const displayFormat = config.get('displayFormat', 'standard');
        if (status.error && !status.account) {
            this.statusBarItem.text = '$(alert) 反重力: 未连接';
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
            this.statusBarItem.tooltip = new vscode.MarkdownString(`### ⚠️ 反重力状态读取异常\n\n${status.error}\n\n*点击查看操作菜单*`);
            return;
        }
        // 按配额族归纳（Gemini / Gemini 4 / Claude-GPT），多组不再互相覆盖
        const families = (0, utils_1.extractQuotaFamilies)(status.account?.quota?.quota_groups);
        const primary = (0, utils_1.pickPrimaryGeminiFamily)(families);
        const gemini4 = (0, utils_1.pickGemini4Family)(families);
        const currentSummary = status.account ? (0, accountQuota_1.summarizeAccount)(status.account) : null;
        // 仅当云端仍返回独立 Gemini 4 配额组时追加 G4 独立段；
        // 合并至统一 Gemini Models 池后，G4 与 3.8 共用主显的 5h/周 进度，不再重复追加
        let fiveHourGeminiFraction = primary?.fiveHour ?? null;
        let weeklyGeminiFraction = primary?.weekly ?? null;
        // 无 quota_groups 时（例如 GCP Standard 账号），利用 summarizeAccount 优先提取 3.8 模型配额
        if (fiveHourGeminiFraction === null &&
            weeklyGeminiFraction === null &&
            currentSummary) {
            if (currentSummary.gemini5hPct !== null) {
                fiveHourGeminiFraction = currentSummary.gemini5hPct / 100;
            }
            if (currentSummary.geminiWeeklyPct !== null) {
                weeklyGeminiFraction = currentSummary.geminiWeeklyPct / 100;
            }
        }
        const todayTokens = (0, utils_1.formatTokens)(status.stats?.today?.total_tokens ?? 0);
        const fiveHourPercentStr = fiveHourGeminiFraction !== null ? (0, utils_1.formatPercent)(fiveHourGeminiFraction) : '--';
        const weeklyPercentStr = weeklyGeminiFraction !== null ? (0, utils_1.formatPercent)(weeklyGeminiFraction) : '--';
        // 动态附加其他非主 Gemini、非 Claude 的独立配额组（例如未来 Google 新增或拆分的新池）
        const extraNonClaude = families.filter((f) => f.key !== primary?.key && f.role !== 'claude');
        const extraCompact = extraNonClaude
            .map((f) => {
            const tag = f.key === 'gemini-4' ? 'G4' : f.displayName.slice(0, 6);
            const lowMark = (f.weekly !== null ? f.weekly : f.fiveHour ?? 1) <= 0.1 ? '⚠' : '';
            const val = f.fiveHour !== null && f.weekly !== null
                ? `${(0, utils_1.formatPercent)(f.fiveHour)}/${(0, utils_1.formatPercent)(f.weekly)}`
                : (0, utils_1.formatPercent)(f.fiveHour ?? f.weekly);
            return ` | ${tag}${lowMark} ${val}`;
        })
            .join('');
        const extraFull = extraNonClaude
            .map((f) => {
            const tag = f.key === 'gemini-4' ? 'G4' : f.displayName.slice(0, 6);
            return ` | ${tag} 5h ${(0, utils_1.formatPercent)(f.fiveHour)} | ${tag} 周 ${(0, utils_1.formatPercent)(f.weekly)}`;
        })
            .join('');
        // 若只有 Gemini 4 配额组（无基础组），直接以 G4 为主显数据
        const label = primary?.key === 'gemini-4' ? '反重力G4' : '反重力';
        switch (displayFormat) {
            case 'compact':
                this.statusBarItem.text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h)${extraCompact}`;
                break;
            case '5h-only':
                this.statusBarItem.text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h)${extraCompact} | 今日 ${todayTokens}`;
                break;
            case 'full':
                this.statusBarItem.text = `$(sparkle) ${label}: 5h ${fiveHourPercentStr} | 周 ${weeklyPercentStr}${extraFull} | 今日 ${todayTokens}`;
                break;
            case 'standard':
            default:
                this.statusBarItem.text = `$(sparkle) ${label}: ${fiveHourPercentStr} (5h) | 周 ${weeklyPercentStr}${extraCompact} | 今日 ${todayTokens}`;
                break;
        }
        // 预警配色：基础 Gemini 触线告警（同时覆盖 models-only 账号）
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
        // 仅主显 Gemini 组参与底色告警（额外独立配额组仅在文字后加 ⚠ 提示）
        const anyLow = watched.some((f) => (f.fiveHour !== null && f.fiveHour <= 0.05) ||
            (f.weekly !== null && f.weekly <= 0.1));
        const anyWarn = watched.some((f) => (f.fiveHour !== null && f.fiveHour <= 0.2) ||
            (f.weekly !== null && f.weekly <= 0.25));
        if (anyLow) {
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
        }
        else if (anyWarn) {
            this.statusBarItem.backgroundColor = new vscode.ThemeColor('statusBarItem.warningBackground');
        }
        else {
            this.statusBarItem.backgroundColor = undefined;
        }
        this.statusBarItem.tooltip = this.buildTooltip(status, families, currentSummary, poolSummaries);
    }
    buildTooltip(status, families, currentSummary, poolSummaries) {
        const md = new vscode.MarkdownString('', true);
        md.isTrusted = true;
        md.supportHtml = true;
        md.appendMarkdown('### 🚀 Google Antigravity (反重力) 状态监控\n\n');
        const email = status.account?.email || '未登录/未识别';
        const rawTier = status.account?.quota?.subscription_tier;
        const capSuffix = currentSummary?.capabilityTags.length
            ? ` (${currentSummary.capabilityTags.join(' · ')})`
            : '';
        const tierLabel = currentSummary?.isFreeTier
            ? `${currentSummary.tierDisplay}${capSuffix}`
            : rawTier
                ? `${rawTier}${capSuffix}`
                : currentSummary
                    ? `${currentSummary.tierDisplay}${capSuffix}`
                    : 'Google AI';
        const processStatus = status.isAgyRunning
            ? `🟢 运行中 (PID: ${status.agyPid ?? '自动托管'})`
            : '🔴 未检测到后台进程';
        md.appendMarkdown(`- **当前账号**: \`${email}\`\n`);
        md.appendMarkdown(`- **订阅等级**: \`${tierLabel}\`\n`);
        if (currentSummary?.availableModels?.length) {
            const modelsPreview = currentSummary.availableModels.slice(0, 8).join(' · ');
            const moreCount = currentSummary.availableModels.length > 8
                ? ` 等 ${currentSummary.availableModels.length} 个`
                : '';
            md.appendMarkdown(`- **可用模型**: ${modelsPreview}${moreCount}\n`);
        }
        md.appendMarkdown(`- **核心引擎**: \`agy.exe\` ${processStatus}\n`);
        // 账号池整体剩余可用概览
        if (poolSummaries && poolSummaries.length > 0) {
            const pool = (0, accountQuota_1.computePoolStats)(poolSummaries);
            const coolingBit = pool.rateLimited > 0 ? ` · 限流冷却 \`${pool.rateLimited}\`` : '';
            const g4Bit = pool.totalG4 > 0 ? ` · **高阶 G4 可用** \`${pool.usableG4}/${pool.totalG4}\`` : '';
            md.appendMarkdown(`- **账号池余量**: 总计 \`${pool.total}\` · **Gemini 可用** \`${pool.usableGemini}\`${g4Bit}${coolingBit}\n`);
        }
        md.appendMarkdown('\n');
        // 动态配额族摘要（展示云端返回的全部组与重置倒计时）
        for (const f of families) {
            const r5 = f.fiveHourReset ? ` (${(0, accountQuota_1.formatResetStatusText)(f.fiveHourReset)})` : '';
            const rw = f.weeklyReset ? ` (${(0, accountQuota_1.formatResetStatusText)(f.weeklyReset)})` : '';
            md.appendMarkdown(`- **${f.displayName}**: 5h \`${(0, utils_1.formatPercent)(f.fiveHour)}\`${r5} · 周 \`${(0, utils_1.formatPercent)(f.weekly)}\`${rw}\n`);
        }
        if (families.length > 0) {
            md.appendMarkdown('\n');
        }
        else if (currentSummary && currentSummary.effectiveGeminiPct !== null) {
            const rStr = currentSummary.geminiResetTime
                ? ` (${(0, accountQuota_1.formatResetStatusText)(currentSummary.geminiResetTime)})`
                : '';
            md.appendMarkdown(`- **Gemini**: 可用 \`${currentSummary.effectiveGeminiPct}%\`${rStr}\n\n`);
        }
        // Quota details
        md.appendMarkdown('---\n');
        md.appendMarkdown('#### ⏳ 周期限额与配额 (Quotas)\n\n');
        const quotaGroups = (0, accountQuota_1.normalizeQuotaGroups)(status.account?.quota?.quota_groups);
        if (quotaGroups.length > 0) {
            md.appendMarkdown('| 模型组 | 周期 | 剩余配额 | 多久重置 |\n');
            md.appendMarkdown('| :--- | :--- | :--- | :--- |\n');
            for (const group of quotaGroups) {
                for (const bucket of group.buckets) {
                    const windowLabel = bucket.window === 'weekly'
                        ? '周限额 (Weekly)'
                        : bucket.window === '5h'
                            ? '5小时限额 (5-Hour)'
                            : `${bucket.window} 限额`;
                    const remaining = `**${(0, utils_1.formatPercent)(bucket.remaining_fraction)}**`;
                    const resetHuman = (0, utils_1.formatTimeRemaining)(bucket.reset_time);
                    const resetLocal = (0, utils_1.formatDateLocal)(bucket.reset_time);
                    md.appendMarkdown(`| ${group.display_name} | ${windowLabel} | ${remaining} | ${resetHuman} (${resetLocal}) |\n`);
                }
            }
            md.appendMarkdown('\n');
        }
        else if (status.account?.quota?.models?.length) {
            md.appendMarkdown('| 模型 | 剩余百分比 | 多久重置 |\n');
            md.appendMarkdown('| :--- | :--- | :--- |\n');
            for (const m of status.account.quota.models.slice(0, 6)) {
                const resetLocal = (0, utils_1.formatDateLocal)(m.reset_time);
                md.appendMarkdown(`| ${m.name} | **${m.percentage}%** | ${(0, utils_1.formatTimeRemaining)(m.reset_time)}${resetLocal ? ` (${resetLocal})` : ''} |\n`);
            }
            md.appendMarkdown('\n');
        }
        // Token statistics
        md.appendMarkdown('---\n');
        md.appendMarkdown('#### 📊 Token 消耗统计 (Token Usage)\n\n');
        if (status.stats?.today) {
            const today = status.stats.today;
            const todayTotal = (0, utils_1.formatTokens)(today.total_tokens);
            const input = (0, utils_1.formatTokens)(today.input_tokens);
            const output = (0, utils_1.formatTokens)(today.output_tokens);
            const cached = (0, utils_1.formatTokens)(today.cached_tokens);
            const reqCount = today.request_count.toLocaleString();
            md.appendMarkdown(`- **今日总消耗**: \`${todayTotal} tokens\` (共 \`${reqCount}\` 次请求)\n`);
            md.appendMarkdown(`  - 📤 输入 (Input): \`${input}\`\n`);
            md.appendMarkdown(`  - 📥 输出 (Output): \`${output}\`\n`);
            md.appendMarkdown(`  - ⚡ 缓存节省 (Cached): \`${cached}\`\n`);
        }
        if (status.stats?.last_7_days) {
            const l7 = status.stats.last_7_days;
            const l7Total = (0, utils_1.formatTokens)(l7.total_tokens);
            const l7Req = l7.request_count.toLocaleString();
            md.appendMarkdown(`- **近 7 天总计**: \`${l7Total} tokens\` (共 \`${l7Req}\` 次请求)\n`);
        }
        if (status.stats?.recent_performance) {
            const perf = status.stats.recent_performance;
            const tps = perf.body_tokens_per_second
                ? perf.body_tokens_per_second.toFixed(1)
                : '--';
            const ttft = perf.first_text_seconds ? perf.first_text_seconds.toFixed(2) : '--';
            md.appendMarkdown(`- **生成性能**: \`${tps} tokens/s\` | 首字延迟: \`${ttft}s\`\n`);
        }
        md.appendMarkdown('\n---\n');
        const updateTimeStr = (0, utils_1.formatDateLocal)(status.lastUpdated.toISOString());
        md.appendMarkdown(`*更新时间: ${updateTimeStr}*\n\n`);
        md.appendMarkdown(`👉 [📊 高级仪表盘](command:antigravity-status.showDashboard) &nbsp;|&nbsp; ` +
            `[$(arrow-swap) 切换账号](command:antigravity.switchAccount) &nbsp;|&nbsp; ` +
            `[$(sync) 刷新全池额度](command:antigravity.refreshAllQuotas) &nbsp;|&nbsp; ` +
            `[⚡ 热重载](command:antigravity-status.reloadExtensionHost) &nbsp;|&nbsp; ` +
            `[➕ 导入](command:antigravity-status.importAccount) &nbsp;|&nbsp; ` +
            `[⚙️ 菜单](command:antigravity-status.showMenu)`);
        return md;
    }
    dispose() {
        this.statusBarItem.dispose();
    }
}
exports.StatusBarController = StatusBarController;
//# sourceMappingURL=statusBar.js.map