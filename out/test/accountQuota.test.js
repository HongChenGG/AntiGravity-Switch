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
const assert = __importStar(require("assert"));
const fs = __importStar(require("fs"));
const http = __importStar(require("http"));
const os = __importStar(require("os"));
const path = __importStar(require("path"));
const accountQuota_1 = require("../accountQuota");
const hubClient_1 = require("../hubClient");
const credentialSync_1 = require("../credentialSync");
const registeredTests = [];
function test(name, fn) {
    registeredTests.push({ name, fn });
}
const BASE_NOW_MS = Date.parse('2026-10-30T10:00:00.000Z');
const isoAfterHours = (hours, extraMinutes = 0) => new Date(BASE_NOW_MS + (hours * 60 + extraMinutes) * 60 * 1000).toISOString();
function makeAccount(overrides) {
    return {
        name: overrides.id,
        is_current: false,
        disabled: false,
        ...overrides,
    };
}
// ============================================================================
// 1. computeEffectiveWindow & summarizeAccount (min(5h, weekly) trap)
// ============================================================================
test('1.1 computeEffectiveWindow & summarizeAccount: 5h=99% (3h) + weekly=0% (20h) triggers weekly 0% trap and picks weekly reset timestamp', () => {
    const reset5h = isoAfterHours(3);
    const resetWeekly = isoAfterHours(20);
    const eff = (0, accountQuota_1.computeEffectiveWindow)(99, 0, reset5h, resetWeekly);
    assert.strictEqual(eff.effectivePct, 0);
    assert.strictEqual(eff.limitReason, 'weekly');
    assert.strictEqual(eff.effectiveResetTime, resetWeekly);
    const acc = makeAccount({
        id: 'weekly-trapped-pro',
        email: 'trapped@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                {
                    name: 'gemini-3.8-flash-high',
                    percentage: 99,
                    observed_remaining_fraction: 0.99,
                    reset_time: reset5h,
                },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        {
                            bucket_id: 'gemini-5h',
                            window: '5h',
                            remaining_fraction: 0.99,
                            reset_time: reset5h,
                        },
                        {
                            bucket_id: 'gemini-weekly',
                            window: 'weekly',
                            remaining_fraction: 0,
                            reset_time: resetWeekly,
                        },
                    ],
                },
            ],
        },
    });
    const summary = (0, accountQuota_1.summarizeAccount)(acc, BASE_NOW_MS);
    assert.strictEqual(summary.gemini5hPct, 99);
    assert.strictEqual(summary.geminiWeeklyPct, 0);
    assert.strictEqual(summary.effectiveGeminiPct, 0);
    assert.strictEqual(summary.isRateLimited, true);
    assert.strictEqual(summary.geminiLimitReason, 'weekly');
    assert.strictEqual(summary.geminiResetTime, resetWeekly);
    assert.notStrictEqual(summary.geminiResetTime, reset5h);
});
test('1.2 computeEffectiveWindow: 5h=0% + weekly>0%, both=0% (picks later reset), and usable windows', () => {
    const r2h = isoAfterHours(2);
    const r40h = isoAfterHours(40);
    // Only 5h exhausted
    const fiveExhausted = (0, accountQuota_1.computeEffectiveWindow)(0, 82, r2h, r40h);
    assert.strictEqual(fiveExhausted.effectivePct, 0);
    assert.strictEqual(fiveExhausted.limitReason, '5h');
    assert.strictEqual(fiveExhausted.effectiveResetTime, r2h);
    // Both exhausted -> must wait for the LATER reset timestamp
    const bothExhausted = (0, accountQuota_1.computeEffectiveWindow)(0, 0, r2h, r40h);
    assert.strictEqual(bothExhausted.effectivePct, 0);
    assert.strictEqual(bothExhausted.limitReason, 'both');
    assert.strictEqual(bothExhausted.effectiveResetTime, r40h);
    // Both exhausted when 5h reset is later than weekly reset
    const r1h = isoAfterHours(1);
    const r4h = isoAfterHours(4);
    const bothFiveLater = (0, accountQuota_1.computeEffectiveWindow)(0, 0, r4h, r1h);
    assert.strictEqual(bothFiveLater.effectivePct, 0);
    assert.strictEqual(bothFiveLater.limitReason, 'both');
    assert.strictEqual(bothFiveLater.effectiveResetTime, r4h);
    // Usable: 5h < 100% prioritizes 5h reset; 5h == 100% & weekly < 100% shows weekly reset
    const usable5hConsumed = (0, accountQuota_1.computeEffectiveWindow)(75, 90, r2h, r40h);
    assert.strictEqual(usable5hConsumed.effectivePct, 75);
    assert.strictEqual(usable5hConsumed.limitReason, null);
    assert.strictEqual(usable5hConsumed.effectiveResetTime, r2h);
    const usableWeeklyConsumed = (0, accountQuota_1.computeEffectiveWindow)(100, 64, r2h, r40h);
    assert.strictEqual(usableWeeklyConsumed.effectivePct, 64);
    assert.strictEqual(usableWeeklyConsumed.limitReason, null);
    assert.strictEqual(usableWeeklyConsumed.effectiveResetTime, r40h);
    // Both null
    const empty = (0, accountQuota_1.computeEffectiveWindow)(null, null);
    assert.strictEqual(empty.effectivePct, null);
    assert.strictEqual(empty.effectiveResetTime, undefined);
    assert.strictEqual(empty.limitReason, null);
});
// ============================================================================
// 2. Independent Gemini 4 Argon Quota Group + claude-opus-5-5 Cohort Detection
// ============================================================================
test('2.1 G4 Argon + Opus 5.5 account: gemini-argon-wtu-weekly (34%) is independent from Gemini 3.8 pool (min(88, 95) = 88%)', () => {
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(96);
    const resetArgon = isoAfterHours(120);
    const groups = [
        {
            display_name: 'Gemini Models',
            buckets: [
                {
                    bucket_id: 'gemini-5h',
                    window: '5h',
                    remaining_fraction: 0.88,
                    reset_time: reset5h,
                },
                {
                    bucket_id: 'gemini-weekly',
                    window: 'weekly',
                    remaining_fraction: 0.95,
                    reset_time: resetWeekly,
                },
            ],
        },
        {
            display_name: 'Claude and GPT models',
            buckets: [
                {
                    bucket_id: '3p-5h',
                    window: '5h',
                    remaining_fraction: 1.0,
                    reset_time: reset5h,
                },
                {
                    bucket_id: '3p-weekly',
                    window: 'weekly',
                    remaining_fraction: 1.0,
                    reset_time: resetWeekly,
                },
            ],
        },
        {
            display_name: 'Gemini 4 Argon',
            buckets: [
                {
                    bucket_id: 'gemini-argon-wtu-weekly',
                    window: 'weekly',
                    remaining_fraction: 0.342,
                    reset_time: resetArgon,
                },
            ],
        },
    ];
    const argonAcc = makeAccount({
        id: 'g4-argon-pro',
        email: 'argon-vip@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                {
                    name: 'claude-opus-5-5-high',
                    display_name: 'Claude Opus 5.5 (High)',
                    percentage: 100,
                    observed_remaining_fraction: 1.0,
                    reset_time: reset5h,
                },
                {
                    name: 'gemini-3.8-flash-high',
                    percentage: 88,
                    observed_remaining_fraction: 0.88,
                    reset_time: reset5h,
                },
            ],
            quota_groups: groups,
        },
    });
    const summary = (0, accountQuota_1.summarizeAccount)(argonAcc, BASE_NOW_MS);
    assert.strictEqual(summary.hasGemini4, true);
    assert.strictEqual(summary.hasOpus55, true);
    assert.strictEqual(summary.hasOpus, true);
    assert.strictEqual(summary.hasClaude, true);
    assert.strictEqual(summary.hasGemini38, true);
    assert.strictEqual(summary.g4Pct, 34);
    assert.strictEqual(summary.g4WeeklyPct, 34);
    assert.strictEqual(summary.g4FiveHourPct, null);
    assert.strictEqual(summary.g4SharesGeminiPool, false);
    assert.strictEqual(summary.g4ResetTime, resetArgon);
    assert.strictEqual(summary.gemini5hPct, 88);
    assert.strictEqual(summary.geminiWeeklyPct, 95);
    assert.strictEqual(summary.effectiveGeminiPct, 88);
    assert.strictEqual(summary.effectiveClaudePct, 100);
    assert.deepStrictEqual(summary.capabilityTags, ['G4', 'Opus 5.5', '3.8']);
    // Prove independence when Gemini 3.8 weekly is 0%: g4Pct stays 34% and does not drop to 0%!
    const argonWith38Exhausted = (0, accountQuota_1.summarizeAccount)(makeAccount({
        ...argonAcc,
        id: 'g4-argon-38-zero',
        email: 'argon-38zero@example.com',
        quota: {
            ...argonAcc.quota,
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.9, window: '5h', reset_time: reset5h },
                'gemini-weekly': { remaining_fraction: 0, window: 'weekly', reset_time: resetWeekly },
                '3p-5h': { remaining_fraction: 1.0, window: '5h', reset_time: reset5h },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.342,
                    window: 'weekly',
                    reset_time: resetArgon,
                },
            },
        },
    }), BASE_NOW_MS);
    assert.strictEqual(argonWith38Exhausted.effectiveGeminiPct, 0);
    assert.strictEqual(argonWith38Exhausted.g4Pct, 34);
});
test('2.2 Standard Pro account (claude-opus-4-6-thinking M26 + gemini-3.8-flash-high): hasGemini4=false, hasOpus=true, hasOpus55=false, hasGemini38=true', () => {
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(72);
    const stdPro = makeAccount({
        id: 'std-pro-m26',
        email: 'std-pro@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                {
                    name: 'claude-opus-4-6-thinking',
                    display_name: 'Claude Opus 4.6 (Thinking) [M26]',
                    percentage: 90,
                    observed_remaining_fraction: 0.9,
                    reset_time: reset5h,
                },
                {
                    name: 'gemini-3.8-flash-high',
                    display_name: 'Gemini 3.8 Flash High',
                    percentage: 85,
                    observed_remaining_fraction: 0.85,
                    reset_time: reset5h,
                },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.85, reset_time: reset5h },
                        {
                            bucket_id: 'gemini-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.92,
                            reset_time: resetWeekly,
                        },
                    ],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 0.9, reset_time: reset5h },
                    ],
                },
            ],
        },
    });
    const summary = (0, accountQuota_1.summarizeAccount)(stdPro, BASE_NOW_MS);
    assert.strictEqual(summary.hasGemini4, false);
    assert.strictEqual(summary.hasOpus, true);
    assert.strictEqual(summary.hasOpus55, false);
    assert.strictEqual(summary.hasGemini38, true);
    assert.strictEqual(summary.g4Pct, null);
    assert.deepStrictEqual(summary.capabilityTags, ['Opus', '3.8']);
});
test('2.3 Standard Pro with internal background model gemini-4-hydrogen-sonar (gemini-5h): hasGemini4=false, g4Pct=null, tags=[Opus, 3.8], never mislabeled as G4 Argon', () => {
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(72);
    const accWithSonar = makeAccount({
        id: 'sonar-case',
        email: 'sonar-case@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                {
                    name: 'gemini-4-hydrogen-sonar',
                    quota_bucket_id: 'gemini-5h',
                    percentage: 82,
                    reset_time: reset5h,
                },
                {
                    name: 'claude-opus-4-6-thinking',
                    display_name: 'Claude Opus 4.6 (Thinking)',
                    percentage: 100,
                    quota_bucket_id: '3p-5h',
                    reset_time: reset5h,
                },
                {
                    name: 'gemini-3.8-flash-high',
                    display_name: 'Gemini 3.8 Flash (High)',
                    percentage: 82,
                    quota_bucket_id: 'gemini-5h',
                    reset_time: reset5h,
                },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.82, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.86, reset_time: resetWeekly },
                    ],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                    ],
                },
            ],
        },
    });
    const summary = (0, accountQuota_1.summarizeAccount)(accWithSonar, BASE_NOW_MS);
    assert.strictEqual(summary.hasGemini4, false);
    assert.strictEqual(summary.hasOpus, true);
    assert.strictEqual(summary.hasOpus55, false);
    assert.strictEqual(summary.hasGemini38, true);
    assert.strictEqual(summary.g4Pct, null);
    assert.strictEqual(summary.g4ResetTime, undefined);
    assert.deepStrictEqual(summary.capabilityTags, ['Opus', '3.8']);
    assert.strictEqual(summary.tierDisplay, 'Pro');
});
// ============================================================================
// 3. True Paid vs Free Starter Tier Resolution (resolveTier via summarizeAccount)
// ============================================================================
test('3.1 Antigravity Starter Quota resolves to Free tier (including image-only Free variant)', () => {
    const starter = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'starter-1',
        email: 'starter@example.com',
        quota: {
            subscription_tier: 'Antigravity Starter Quota',
            models: [
                {
                    name: 'gemini-2.5-flash-lite',
                    percentage: 100,
                    reset_time: isoAfterHours(120),
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(starter.isFreeTier, true);
    assert.strictEqual(starter.isPaidTier, false);
    assert.strictEqual(starter.tierKind, 'free');
    assert.strictEqual(starter.tierDisplay, 'Free');
    const imageOnlyStarter = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'starter-img',
        email: 'starter-img@example.com',
        quota: {
            subscription_tier: 'Antigravity Starter Quota',
            models: [
                {
                    name: 'gemini-3.1-flash-image',
                    percentage: 80,
                    reset_time: isoAfterHours(120),
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(imageOnlyStarter.isFreeTier, true);
    assert.strictEqual(imageOnlyStarter.tierKind, 'free');
    assert.strictEqual(imageOnlyStarter.tierDisplay, 'Free(仅生图)');
});
test('3.2 Legacy "free-tier" or null subscription_tier with 5h bucket / Opus 4.6 / is_gcp_tos resolves to pro or gcp (isPaidTier=true)', () => {
    const reset5h = isoAfterHours(3);
    const resetWeekly = isoAfterHours(100);
    // Legacy "free-tier" with 5h bucket -> Pro
    const legacyPro = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'legacy-pro',
        email: 'legacy-pro@example.com',
        project_id: 'aicode-consumers',
        is_gcp_tos: false,
        quota: {
            subscription_tier: 'free-tier',
            models: [
                { name: 'claude-opus-4-6-thinking', percentage: 100, reset_time: reset5h },
                { name: 'gemini-3.8-flash-high', percentage: 95, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.95, reset_time: reset5h },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(legacyPro.tierKind, 'pro');
    assert.strictEqual(legacyPro.isPaidTier, true);
    assert.strictEqual(legacyPro.isFreeTier, false);
    // Legacy "free-tier" with is_gcp_tos: true and claude-opus-4-6-thinking -> GCP
    const legacyGcpTos = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'legacy-gcp-tos',
        email: 'gcp-tos@example.com',
        is_gcp_tos: true,
        quota: {
            subscription_tier: 'free-tier',
            models: [
                { name: 'claude-opus-4-6-thinking', percentage: 100, reset_time: resetWeekly },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(legacyGcpTos.tierKind, 'gcp');
    assert.strictEqual(legacyGcpTos.isPaidTier, true);
    assert.strictEqual(legacyGcpTos.isFreeTier, false);
    // Null subscription_tier without 5h bucket + custom GCP project_id + paid model -> GCP
    const nullTierGcp = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'null-tier-gcp',
        email: 'null-gcp@example.com',
        project_id: 'my-enterprise-gcp-123',
        quota: {
            subscription_tier: null,
            models: [
                {
                    name: 'claude-opus-4-6-thinking',
                    percentage: 88,
                    quota_bucket_id: '3p-weekly',
                    reset_time: resetWeekly,
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(nullTierGcp.tierKind, 'gcp');
    assert.strictEqual(nullTierGcp.isPaidTier, true);
    assert.strictEqual(nullTierGcp.isFreeTier, false);
    // Null subscription_tier WITH 5h bucket -> Pro
    const nullTierPro = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'null-tier-pro',
        email: 'null-pro@example.com',
        project_id: 'aicode-consumers',
        quota: {
            subscription_tier: null,
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.77, window: '5h', reset_time: reset5h },
            },
        },
    }), BASE_NOW_MS);
    assert.strictEqual(nullTierPro.tierKind, 'pro');
    assert.strictEqual(nullTierPro.isPaidTier, true);
    assert.strictEqual(nullTierPro.isFreeTier, false);
    // True legacy "free-tier" WITHOUT any paid signals -> remains Free
    const trueFreeLegacy = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'true-free-legacy',
        email: 'true-free@example.com',
        quota: {
            subscription_tier: 'free-tier',
            models: [
                {
                    name: 'gemini-2.5-flash-lite',
                    percentage: 50,
                    quota_bucket_id: 'lite-weekly',
                    reset_time: resetWeekly,
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(trueFreeLegacy.tierKind, 'free');
    assert.strictEqual(trueFreeLegacy.isFreeTier, true);
    assert.strictEqual(trueFreeLegacy.isPaidTier, false);
    // Explicit Ultra / Plus / Unknown tiers
    const ultra = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'ultra-1',
        email: 'ultra@example.com',
        quota: { subscription_tier: 'Google AI Ultra' },
    }), BASE_NOW_MS);
    assert.strictEqual(ultra.tierKind, 'ultra');
    assert.strictEqual(ultra.isPaidTier, true);
    const plus = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'plus-1',
        email: 'plus@example.com',
        quota: { subscription_tier: 'Google AI Plus' },
    }), BASE_NOW_MS);
    assert.strictEqual(plus.tierKind, 'plus');
    assert.strictEqual(plus.isPaidTier, true);
    const unsynced = (0, accountQuota_1.summarizeAccount)(makeAccount({ id: 'unsynced-1', email: 'unsynced@example.com', quota: null }), BASE_NOW_MS);
    assert.strictEqual(unsynced.tierKind, 'unknown');
    assert.strictEqual(unsynced.isPaidTier, false);
    assert.strictEqual(unsynced.isFreeTier, false);
});
// ============================================================================
// 4. Reset Countdown Formatting (formatCountdownHuman & formatCountdownCompact)
// ============================================================================
test('4.1 formatCountdownHuman & formatCountdownCompact: days+hours, hours+minutes, minutes, past, and missing/invalid', () => {
    // Days + hours: 3d 18h (+ 20m truncated to hours in day view)
    const target3d18h = isoAfterHours(3 * 24 + 18, 20);
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(target3d18h, BASE_NOW_MS), '3天18小时后');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(target3d18h, BASE_NOW_MS), '3d18h');
    // Hours + minutes: 3h 16m
    const target3h16m = isoAfterHours(3, 16);
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(target3h16m, BASE_NOW_MS), '3小时16分后');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(target3h16m, BASE_NOW_MS), '3h16m');
    // Minutes: 15m
    const target15m = isoAfterHours(0, 15);
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(target15m, BASE_NOW_MS), '15分钟后');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(target15m, BASE_NOW_MS), '15m');
    // Sub-minute positive remaining (< 60s) clamps to 1m
    const target20s = new Date(BASE_NOW_MS + 20 * 1000).toISOString();
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(target20s, BASE_NOW_MS), '1分钟后');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(target20s, BASE_NOW_MS), '1m');
    // Past or exact current timestamp -> 已重置
    const pastIso = new Date(BASE_NOW_MS - 60 * 1000).toISOString();
    const exactNowIso = new Date(BASE_NOW_MS).toISOString();
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(pastIso, BASE_NOW_MS), '已重置');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(pastIso, BASE_NOW_MS), '已重置');
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(exactNowIso, BASE_NOW_MS), '已重置');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(exactNowIso, BASE_NOW_MS), '已重置');
    // Missing / empty / invalid
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(undefined, BASE_NOW_MS), '未知');
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)(null, BASE_NOW_MS), '未知');
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)('', BASE_NOW_MS), '未知');
    assert.strictEqual((0, accountQuota_1.formatCountdownHuman)('invalid-iso-text', BASE_NOW_MS), 'invalid-iso-text');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(undefined, BASE_NOW_MS), '--');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)(null, BASE_NOW_MS), '--');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)('', BASE_NOW_MS), '--');
    assert.strictEqual((0, accountQuota_1.formatCountdownCompact)('invalid-iso-text', BASE_NOW_MS), '--');
});
// ============================================================================
// 5. Smart Account Sorting (sortAccountSummaries) & Pool Stats (computePoolStats)
// ============================================================================
test('5.1 sortAccountSummaries & computePoolStats: full priority ordering and accurate pool metrics', () => {
    const reset1h = isoAfterHours(1);
    const reset3h = isoAfterHours(3);
    const reset12h = isoAfterHours(12);
    const reset72h = isoAfterHours(72);
    // 1) Current active account (even if rate-limited, must always be #1)
    const currentAcc = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'current',
        email: 'z-current@example.com',
        is_current: true,
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0, window: '5h', reset_time: reset3h },
            },
        },
    }), BASE_NOW_MS);
    // 2) Usable G4 + Opus 5.5 Pro accounts (60% and 92% -> 92% before 60%, and both before 99% non-G4!)
    const usableG4High = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-92',
        email: 'g4-high@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: reset3h }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.92, window: '5h', reset_time: reset3h },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.8,
                    window: 'weekly',
                    reset_time: reset72h,
                },
            },
        },
    }), BASE_NOW_MS);
    const usableG4Mid = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-60',
        email: 'g4-mid@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: reset3h }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.6, window: '5h', reset_time: reset3h },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.45,
                    window: 'weekly',
                    reset_time: reset72h,
                },
            },
        },
    }), BASE_NOW_MS);
    // 3) Usable non-G4 3.8 Pro accounts (99% then 70%)
    const usable38High = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'pro38-99',
        email: 'pro38-high@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'gemini-3.8-flash-high', percentage: 99, reset_time: reset3h }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.99, window: '5h', reset_time: reset3h },
            },
        },
    }), BASE_NOW_MS);
    const usable38Low = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'pro38-70',
        email: 'pro38-low@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'gemini-3.8-flash-high', percentage: 70, reset_time: reset3h }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.7, window: '5h', reset_time: reset3h },
            },
        },
    }), BASE_NOW_MS);
    // 4) Rate-limited (0%) Paid accounts:
    //    Note: a G4 account whose BOTH 3.8 and G4 pools are 0% has rank 2 (rate-limited),
    //    and sorts ahead of non-G4 rate-limited accounts; non-G4 rate-limited sort by earliest reset time!
    const limitedG4 = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'lim-g4',
        email: 'lim-g4@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 0, reset_time: reset12h }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0, window: '5h', reset_time: reset12h },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0,
                    window: 'weekly',
                    reset_time: reset72h,
                },
            },
        },
    }), BASE_NOW_MS);
    const limited38Early = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'lim-38-1h',
        email: 'lim-early@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0, window: '5h', reset_time: reset1h },
            },
        },
    }), BASE_NOW_MS);
    const limited38Late = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'lim-38-12h',
        email: 'lim-late@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.95, window: '5h', reset_time: reset3h },
                'gemini-weekly': { remaining_fraction: 0, window: 'weekly', reset_time: reset12h },
            },
        },
    }), BASE_NOW_MS);
    // 5) Free Starter account
    const freeStarter = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'free-1',
        email: 'free@example.com',
        quota: {
            subscription_tier: 'Antigravity Starter Quota',
            models: [{ name: 'gemini-2.5-flash-lite', percentage: 100, reset_time: reset72h }],
        },
    }), BASE_NOW_MS);
    // 6) Forbidden & Disabled accounts (bottom)
    const forbiddenAcc = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'forbidden-1',
        email: 'a-forbidden@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            is_forbidden: true,
            forbidden_reason: '403 Forbidden',
        },
    }), BASE_NOW_MS);
    const disabledAcc = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'disabled-1',
        email: 'b-disabled@example.com',
        disabled: true,
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: {
                'gemini-5h': { remaining_fraction: 1.0, window: '5h', reset_time: reset3h },
            },
        },
    }), BASE_NOW_MS);
    const shuffled = [
        forbiddenAcc,
        freeStarter,
        limited38Late,
        usable38Low,
        disabledAcc,
        usableG4Mid,
        limited38Early,
        usable38High,
        limitedG4,
        currentAcc,
        usableG4High,
    ];
    const originalSnapshot = shuffled.map((a) => a.id);
    const sorted = (0, accountQuota_1.sortAccountSummaries)(shuffled);
    // Verify input immutability
    assert.deepStrictEqual(shuffled.map((a) => a.id), originalSnapshot);
    // Verify exact smart priority order
    assert.deepStrictEqual(sorted.map((a) => a.id), [
        'current',
        'g4-92',
        'g4-60',
        'pro38-99',
        'pro38-70',
        'lim-g4',
        'lim-38-1h',
        'lim-38-12h',
        'free-1',
        'a-forbidden',
        'b-disabled',
    ].map((expectedId) => {
        // Map email-sorted rank 5 IDs accurately
        if (expectedId === 'a-forbidden')
            return 'forbidden-1';
        if (expectedId === 'b-disabled')
            return 'disabled-1';
        return expectedId;
    }));
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(currentAcc), 0);
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(usableG4High), 1);
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(limitedG4), 2);
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(freeStarter), 4);
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(forbiddenAcc), 5);
    assert.strictEqual((0, accountQuota_1.sortGroupRank)(disabledAcc), 5);
    // Verify computePoolStats across the 11 accounts:
    // - total: 11
    // - forbidden/disabled: 2 (forbiddenAcc + disabledAcc)
    // - totalG4 (active): 3 (usableG4High, usableG4Mid, limitedG4)
    // - usableG4: 2 (usableG4High, usableG4Mid)
    // - usableGemini (>0%, including Free): 5 (g4-92, g4-60, pro38-99, pro38-70, free-1)
    // - usablePaidGemini (>0% & paid): 4 (g4-92, g4-60, pro38-99, pro38-70)
    // - rateLimited (active 0%): 4 (currentAcc, limitedG4, limited38Early, limited38Late)
    const stats = (0, accountQuota_1.computePoolStats)(sorted);
    assert.deepStrictEqual(stats, {
        total: 11,
        usableGemini: 5,
        usablePaidGemini: 4,
        usableG4: 2,
        totalG4: 3,
        rateLimited: 4,
        forbidden: 2,
        freeTotal: 1,
        usableFree: 1,
        proTotal: 8,
        usablePro: 4,
    });
});
// ============================================================================
// 6. Bounded Concurrency Batch Refresh (runBoundedBatchRefresh)
// ============================================================================
test('6.1 runBoundedBatchRefresh: enforces default max concurrency <= 5, isolates errors, and reports progress', async () => {
    const items = Array.from({ length: 14 }, (_, i) => ({
        id: `acc-${i + 1}`,
        email: `user${i + 1}@example.com`,
    }));
    let activeWorkers = 0;
    let peakActiveWorkers = 0;
    const progressEvents = [];
    const result = await (0, accountQuota_1.runBoundedBatchRefresh)(items, async (item) => {
        activeWorkers++;
        if (activeWorkers > peakActiveWorkers) {
            peakActiveWorkers = activeWorkers;
        }
        await new Promise((resolve) => setTimeout(resolve, 15));
        activeWorkers--;
        // Mix of success, soft failure ({ success: false }), and hard rejection
        if (item.id === 'acc-3' || item.id === 'acc-11') {
            return { success: false };
        }
        if (item.id === 'acc-7' || item.id === 'acc-13') {
            throw new Error(`Simulated network timeout for ${item.email}`);
        }
        return { success: true };
    }, {
        onProgress: (completed, total, email) => {
            progressEvents.push({ completed, total, email });
            // Also ensure throwing inside onProgress never crashes the batch worker
            if (completed === 5) {
                throw new Error('UI callback glitch');
            }
        },
    });
    assert.ok(peakActiveWorkers <= 5, `Expected peak concurrency <= 5, got ${peakActiveWorkers}`);
    assert.strictEqual(peakActiveWorkers, 5);
    assert.strictEqual(activeWorkers, 0);
    assert.deepStrictEqual(result, {
        total: 14,
        succeeded: 10,
        failed: 4,
    });
    assert.strictEqual(progressEvents.length, 14);
    assert.deepStrictEqual(progressEvents.map((e) => e.completed), Array.from({ length: 14 }, (_, i) => i + 1));
    assert.ok(progressEvents.every((e) => e.total === 14));
});
test('6.2 runBoundedBatchRefresh: handles empty list and custom concurrency bound', async () => {
    const emptyRes = await (0, accountQuota_1.runBoundedBatchRefresh)([], async () => ({ success: true }));
    assert.deepStrictEqual(emptyRes, { total: 0, succeeded: 0, failed: 0 });
    const items = Array.from({ length: 6 }, (_, i) => ({
        id: `c-${i}`,
        email: `c${i}@example.com`,
    }));
    let active = 0;
    let maxActive = 0;
    const customRes = await (0, accountQuota_1.runBoundedBatchRefresh)(items, async () => {
        active++;
        maxActive = Math.max(maxActive, active);
        await new Promise((r) => setTimeout(r, 10));
        active--;
        return { success: true };
    }, { concurrency: 2 });
    assert.strictEqual(maxActive, 2);
    assert.deepStrictEqual(customRes, { total: 6, succeeded: 6, failed: 0 });
});
// ============================================================================
// 7. Helper & Formatting Edge Cases (Public API Completeness)
// ============================================================================
test('7.1 Model & fraction helpers, quota normalization, and QuickPick display formatting', () => {
    assert.strictEqual((0, accountQuota_1.fractionToPct)(null), null);
    assert.strictEqual((0, accountQuota_1.fractionToPct)(undefined), null);
    assert.strictEqual((0, accountQuota_1.fractionToPct)(NaN), null);
    assert.strictEqual((0, accountQuota_1.fractionToPct)(0.342), 34);
    assert.strictEqual((0, accountQuota_1.fractionToPct)(1.5), 100);
    assert.strictEqual((0, accountQuota_1.fractionToPct)(-0.2), 0);
    assert.strictEqual((0, accountQuota_1.modelToPct)(null), null);
    assert.strictEqual((0, accountQuota_1.modelToPct)({
        name: 'gemini-3.8-flash-high',
        percentage: 90,
        observed_remaining_fraction: 0.456,
        reset_time: '',
    }), 46);
    assert.strictEqual((0, accountQuota_1.isExplicitGemini4ModelName)('Gemini 4 Argon (High)'), true);
    assert.strictEqual((0, accountQuota_1.isExplicitGemini4ModelName)('m402'), true);
    assert.strictEqual((0, accountQuota_1.isExplicitGemini4ModelName)('claude-opus-5-5-high'), false);
    assert.strictEqual((0, accountQuota_1.isGemini4CapableModelName)('claude-opus-5-5-high'), true);
    assert.strictEqual((0, accountQuota_1.isGemini4CapableModelName)('claude-opus-4-6-thinking'), false);
    assert.strictEqual((0, accountQuota_1.isGemini38ModelName)('gemini-3.8-flash-high'), true);
    assert.strictEqual((0, accountQuota_1.isGemini38ModelName)('gemini-3-1-pro'), true);
    assert.strictEqual((0, accountQuota_1.isClaudeModelName)('claude-sonnet-4-5'), true);
    assert.strictEqual((0, accountQuota_1.isOpusModelName)('claude-opus-4-6-thinking'), true);
    assert.strictEqual((0, accountQuota_1.isOpus55ModelName)('claude-opus-5-5-high'), true);
    assert.strictEqual((0, accountQuota_1.isOpus55ModelName)('claude-opus-4-6-thinking'), false);
    assert.strictEqual((0, accountQuota_1.isImageModelName)('gemini-3.1-flash-image'), true);
    // Dictionary normalization + family extraction
    const normalized = (0, accountQuota_1.normalizeQuotaGroups)({
        'gemini-5h': { remainingFraction: 0.8, resetTime: isoAfterHours(2) },
        'gemini-argon-wtu-weekly': { remainingFraction: 0.5, resetTime: isoAfterHours(80) },
        '3p-5h': { percentage: 75, resetTime: isoAfterHours(3) },
    });
    assert.strictEqual(normalized.length, 3);
    const fams = (0, accountQuota_1.extractQuotaFamiliesFromRaw)(normalized);
    assert.strictEqual(fams.find((f) => f.key === 'gemini')?.fiveHour, 0.8);
    assert.strictEqual(fams.find((f) => f.key === 'gemini-4')?.weekly, 0.5);
    assert.strictEqual(fams.find((f) => f.key === 'claude-gpt')?.fiveHour, 0.75);
    // QuickPick display + status emoji + short local reset time
    const resetIso = isoAfterHours(2);
    assert.ok((0, accountQuota_1.formatShortLocalResetTime)(resetIso, BASE_NOW_MS).length >= 5);
    assert.strictEqual((0, accountQuota_1.formatShortLocalResetTime)('bad-date', BASE_NOW_MS), '');
    const summary = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'qp-g4',
        email: 'qp@example.com',
        is_current: true,
        quota: {
            subscription_tier: 'Google AI Pro',
            last_updated: Math.floor(BASE_NOW_MS / 1000),
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: resetIso }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.88, window: '5h', reset_time: resetIso },
                'gemini-weekly': {
                    remaining_fraction: 0.95,
                    window: 'weekly',
                    reset_time: isoAfterHours(96),
                },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.34,
                    window: 'weekly',
                    reset_time: isoAfterHours(120),
                },
            },
        },
    }), BASE_NOW_MS);
    assert.strictEqual((0, accountQuota_1.getAccountStatusEmoji)(summary), '🟢');
    const qp = (0, accountQuota_1.formatAccountQuickPickDisplay)(summary, BASE_NOW_MS);
    assert.ok(qp.label.includes('🔥 qp@example.com  (当前)'));
    assert.ok(qp.description.includes('G4: 34%'));
    assert.ok(qp.description.includes('3.8: 88%(5h)/95%(周)'));
    assert.ok(qp.detail.includes('🔥G4 Argon(独立周池): 34%'));
});
test('8.1 Dashboard Account Pool HTML renderer: renders G4 independent pool, reset countdowns, switch actions, and escapes XSS', () => {
    const { classifyAccountPoolFilters, getAccountPoolStyles, renderAccountPoolSection, } = require('../dashboardAccountPool');
    assert.ok(getAccountPoolStyles().includes('.ag-pool-table'));
    assert.ok(renderAccountPoolSection([], BASE_NOW_MS).includes('未检测到本地账号'));
    const g4Current = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'acc-g4-cur',
        email: 'g4-pool-cur@example.com',
        is_current: true,
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: isoAfterHours(4) }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.88, window: '5h', reset_time: isoAfterHours(3) },
                'gemini-weekly': {
                    remaining_fraction: 0.95,
                    window: 'weekly',
                    reset_time: isoAfterHours(144),
                },
                '3p-5h': { remaining_fraction: 1.0, window: '5h', reset_time: isoAfterHours(4) },
                '3p-weekly': {
                    remaining_fraction: 1.0,
                    window: 'weekly',
                    reset_time: isoAfterHours(160),
                },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.148,
                    window: 'weekly',
                    reset_time: isoAfterHours(165),
                },
            },
        },
    }), BASE_NOW_MS);
    const coolingXss = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'id"><script>alert(1)</script>',
        email: 'cool<xss>@gmail.com',
        is_current: false,
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'gemini-3.8-flash-high', percentage: 99, reset_time: isoAfterHours(2) }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.99, window: '5h', reset_time: isoAfterHours(2) },
                'gemini-weekly': {
                    remaining_fraction: 0,
                    window: 'weekly',
                    reset_time: isoAfterHours(14),
                },
            },
        },
    }), BASE_NOW_MS);
    assert.deepStrictEqual(classifyAccountPoolFilters(g4Current), ['all', 'g4']);
    assert.deepStrictEqual(classifyAccountPoolFilters(coolingXss), ['all', 'pro']);
    const freeStarter = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'acc-free',
        email: 'free@example.com',
        quota: {
            subscription_tier: 'Antigravity Starter Quota',
            models: [{ name: 'gemini-2.5-flash', percentage: 100, reset_time: isoAfterHours(1) }],
        },
    }), BASE_NOW_MS);
    assert.deepStrictEqual(classifyAccountPoolFilters(freeStarter), ['all', 'free']);
    const html = renderAccountPoolSection([g4Current, coolingXss], BASE_NOW_MS);
    assert.ok(html.includes('🔥 G4 独立周池'));
    assert.ok(html.includes('15%'));
    assert.ok(html.includes('✓ 当前激活'));
    assert.ok(html.includes('🔴 周限额耗尽'));
    assert.ok(html.includes('data-action="switch-acc"'));
    assert.ok(!html.includes('<script>alert(1)</script>'));
    assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
});
// ============================================================================
// 9. Channel Downgrade, Dropped G4 Cleanup, Exhausted G4 UX & Sorting Fixes
// ============================================================================
test('9.1 Downgraded-to-Free and Dropped-G4 Pro accounts move out of G4 to their true channels despite stale tier/cache', () => {
    const { classifyAccountPoolFilters, renderAccountPoolSection, } = require('../dashboardAccountPool');
    // Case A: Stale "Google AI Pro" + stale g4_argon_quotas group, but live models have NO Opus 5.5/G4
    // and buckets have ONLY weekly limits (no 5h bucket) -> true Free Starter!
    const downgradedFree = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'downgraded-free',
        email: 'downgraded-free@example.com',
        is_gcp_tos: false,
        project_id: 'aicode-consumers',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'claude-opus-4-6-thinking', percentage: 19, reset_time: isoAfterHours(150) },
                { name: 'gemini-3.8-flash-high', percentage: 1, reset_time: isoAfterHours(130) },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        {
                            bucket_id: 'gemini-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.01,
                            reset_time: isoAfterHours(130),
                        },
                    ],
                },
                {
                    display_name: 'Claude / GPT',
                    buckets: [
                        {
                            bucket_id: '3p-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.19,
                            reset_time: isoAfterHours(150),
                        },
                    ],
                },
                {
                    display_name: 'Gemini 4 Argon',
                    buckets: [
                        {
                            bucket_id: 'gemini-argon-wtu-weekly',
                            window: 'weekly',
                            remaining_fraction: 0,
                            reset_time: isoAfterHours(-24),
                        },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(downgradedFree.isFreeTier, true);
    assert.strictEqual(downgradedFree.isPaidTier, false);
    assert.strictEqual(downgradedFree.tierKind, 'free');
    assert.strictEqual(downgradedFree.tierDisplay, 'Free');
    assert.strictEqual(downgradedFree.hasGemini4, false);
    assert.strictEqual(downgradedFree.g4Pct, null);
    assert.deepStrictEqual(classifyAccountPoolFilters(downgradedFree), ['all', 'free']);
    // Case B: Active Pro (has 5h bucket), but live models reverted from Opus 5.5 -> Opus 4.6;
    // stale Argon cache must be ignored so it routes cleanly to ordinary Pro.
    const droppedG4Pro = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'dropped-g4-pro',
        email: 'dropped-g4@example.com',
        is_gcp_tos: false,
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'claude-opus-4-6-thinking', percentage: 100, reset_time: isoAfterHours(4) },
                { name: 'gemini-3.8-flash-high', percentage: 90, reset_time: isoAfterHours(4) },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        {
                            bucket_id: 'gemini-5h',
                            window: '5h',
                            remaining_fraction: 0.9,
                            reset_time: isoAfterHours(4),
                        },
                        {
                            bucket_id: 'gemini-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.85,
                            reset_time: isoAfterHours(100),
                        },
                    ],
                },
                {
                    display_name: 'Claude / GPT',
                    buckets: [
                        {
                            bucket_id: '3p-5h',
                            window: '5h',
                            remaining_fraction: 1.0,
                            reset_time: isoAfterHours(4),
                        },
                    ],
                },
                {
                    display_name: 'Gemini 4 Argon',
                    buckets: [
                        {
                            bucket_id: 'gemini-argon-wtu-weekly',
                            window: 'weekly',
                            remaining_fraction: 0.42,
                            reset_time: isoAfterHours(120),
                        },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(droppedG4Pro.isPaidTier, true);
    assert.strictEqual(droppedG4Pro.isFreeTier, false);
    assert.strictEqual(droppedG4Pro.tierKind, 'pro');
    assert.strictEqual(droppedG4Pro.hasGemini4, false);
    assert.strictEqual(droppedG4Pro.g4Pct, null);
    assert.strictEqual(droppedG4Pro.hasOpus55, false);
    assert.strictEqual(droppedG4Pro.hasOpus, true);
    assert.deepStrictEqual(classifyAccountPoolFilters(droppedG4Pro), ['all', 'pro']);
    const html = renderAccountPoolSection([droppedG4Pro, downgradedFree], BASE_NOW_MS);
    assert.ok(html.includes('Gemini 3.8 Flash'));
    assert.ok(html.includes('Claude Opus 4.6'));
    assert.ok(!html.includes('G4 Argon + Opus 5.5'));
    assert.ok(html.includes('🆓 Starter 基础体验'));
    assert.ok(html.includes('data-action="toggle-disable"'));
    assert.ok(html.includes('🔥 Pro 可用: 0 / 0'));
    assert.ok(html.includes('🆓 免费 Free: 1 / 1'));
});
test('9.2 Exhausted G4 (0%), expired G4 cache, usableG4 counts, status emoji, sorting, and reset suffix text', () => {
    const { renderAccountPoolSection } = require('../dashboardAccountPool');
    const g4Usable = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-usable',
        email: 'g4-usable@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: isoAfterHours(3) }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.72, window: '5h', reset_time: isoAfterHours(3) },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0.07,
                    window: 'weekly',
                    reset_time: isoAfterHours(90),
                },
            },
        },
    }), BASE_NOW_MS);
    const g4ExhaustedPartial = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-exhausted',
        email: 'g4-exhausted-partial@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: isoAfterHours(3) }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 1.0, window: '5h', reset_time: isoAfterHours(4) },
                'gemini-weekly': {
                    remaining_fraction: 0.6,
                    window: 'weekly',
                    reset_time: isoAfterHours(72),
                },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0,
                    window: 'weekly',
                    reset_time: isoAfterHours(96),
                },
            },
        },
    }), BASE_NOW_MS);
    const stdProHigh = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'std-pro-95',
        email: 'std95@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'claude-opus-4-6-thinking', percentage: 100, reset_time: isoAfterHours(4) },
                { name: 'gemini-3.8-flash-high', percentage: 95, reset_time: isoAfterHours(4) },
            ],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.95, window: '5h', reset_time: isoAfterHours(4) },
                'gemini-weekly': {
                    remaining_fraction: 0.95,
                    window: 'weekly',
                    reset_time: isoAfterHours(100),
                },
            },
        },
    }), BASE_NOW_MS);
    // G4=0% + 3.8=60% shows yellow caution emoji, NOT green
    assert.strictEqual((0, accountQuota_1.getAccountStatusEmoji)(g4ExhaustedPartial), '🟡');
    assert.strictEqual((0, accountQuota_1.getAccountStatusEmoji)(g4Usable), '🟢');
    // Exhausted G4 with 3.8=60% sorts BELOW higher-3.8 Pro (95%) and BELOW usable G4 (7%)
    const sortedIds = (0, accountQuota_1.sortAccountSummaries)([g4ExhaustedPartial, stdProHigh, g4Usable]).map((s) => s.id);
    assert.deepStrictEqual(sortedIds, ['g4-usable', 'std-pro-95', 'g4-exhausted']);
    const stats = (0, accountQuota_1.computePoolStats)([g4Usable, g4ExhaustedPartial, stdProHigh]);
    assert.strictEqual(stats.totalG4, 2);
    assert.strictEqual(stats.usableG4, 1);
    assert.strictEqual(stats.usablePro, 3);
    // Expired G4 cached 0% clears stale 0% (retains G4 capability for sync)
    const expiredG4 = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-expired',
        email: 'g4-expired@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [{ name: 'claude-opus-5-5-high', percentage: 100, reset_time: isoAfterHours(4) }],
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.8, window: '5h', reset_time: isoAfterHours(4) },
                'gemini-argon-wtu-weekly': {
                    remaining_fraction: 0,
                    window: 'weekly',
                    reset_time: isoAfterHours(-3),
                },
            },
        },
    }), BASE_NOW_MS);
    assert.strictEqual(expiredG4.hasGemini4, true);
    assert.strictEqual(expiredG4.g4Pct, null);
    // formatResetStatusText & rendered HTML never emit "已重置重置"
    assert.strictEqual((0, accountQuota_1.formatResetStatusText)(isoAfterHours(-2), BASE_NOW_MS), '已重置');
    assert.strictEqual((0, accountQuota_1.formatResetStatusText)(isoAfterHours(2), BASE_NOW_MS), '2小时0分后重置');
    const html = renderAccountPoolSection([g4Usable, g4ExhaustedPartial, stdProHigh], BASE_NOW_MS);
    assert.ok(html.includes('🔴 G4已耗尽'));
    assert.ok(html.includes('🔥 Pro 可用: 1 / 2'));
    assert.ok(!html.includes('已重置重置'));
    // QuickPick also never duplicates 已重置
    const expiredQp = (0, accountQuota_1.formatAccountQuickPickDisplay)((0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'qp-expired',
        email: 'qp-exp@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: {
                'gemini-5h': { remaining_fraction: 0.5, window: '5h', reset_time: isoAfterHours(-1) },
                '3p-5h': { remaining_fraction: 0.8, window: '5h', reset_time: isoAfterHours(-1) },
            },
        },
    }), BASE_NOW_MS), BASE_NOW_MS);
    assert.ok(!expiredQp.description.includes('已重置后重置'));
    assert.ok(!expiredQp.detail.includes('已重置重置'));
});
// ============================================================================
// 10. Unified Gemini Pool (No Separate Argon Pool) & *-disabled Exclusion
// ============================================================================
test('10.1 Unified Gemini Pool: Argon/Carbon/Neon + Opus 5.5 share Gemini 5h/weekly pool cleanly without separate Argon group', () => {
    const { renderAccountPoolSection } = require('../dashboardAccountPool');
    const { isGemini4UsageModelName, extractGemini4UsageFromModels, } = require('../accountQuota');
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(140);
    const g4Shared = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-shared-pro',
        email: 'g4-shared@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-4-argon-high', display_name: 'Gemini 4 Argon (High)', percentage: 97, reset_time: reset5h },
                { name: 'gemini-4-carbon-high', display_name: 'Gemini 4 Carbon (High)', percentage: 97, reset_time: reset5h },
                {
                    name: 'gemini-4-neon-high',
                    display_name: 'Gemini 4 Neon (High)',
                    quota_bucket_id: 'gemini-weekly',
                    percentage: 92,
                    reset_time: resetWeekly,
                },
                {
                    name: 'gemini-4-hydrogen-high',
                    display_name: 'Gemini 4 Hydrogen (High)',
                    quota_bucket_id: 'gemini-weekly',
                    percentage: 92,
                    reset_time: resetWeekly,
                },
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.9698, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.9168, reset_time: resetWeekly },
                    ],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(g4Shared.hasGemini4, true);
    assert.strictEqual(g4Shared.g4SharesGeminiPool, true);
    assert.strictEqual(g4Shared.g4FiveHourPct, 97);
    assert.strictEqual(g4Shared.g4WeeklyPct, 92);
    assert.strictEqual(g4Shared.g4Pct, 92);
    assert.strictEqual(g4Shared.g4ResetTime, reset5h);
    assert.strictEqual((0, accountQuota_1.getAccountStatusEmoji)(g4Shared), '🟢');
    const g4SharedExhausted = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'g4-shared-exhausted',
        email: 'g4-exhausted@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-4-argon-high', percentage: 0, reset_time: resetWeekly },
                { name: 'claude-opus-5-5-high', percentage: 0, reset_time: resetWeekly },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(g4SharedExhausted.hasGemini4, true);
    assert.strictEqual(g4SharedExhausted.g4SharesGeminiPool, true);
    assert.strictEqual(g4SharedExhausted.g4Pct, 0);
    assert.strictEqual(g4SharedExhausted.isRateLimited, true);
    assert.strictEqual((0, accountQuota_1.getAccountStatusEmoji)(g4SharedExhausted), '🔴');
    const pool = (0, accountQuota_1.computePoolStats)([g4Shared, g4SharedExhausted]);
    assert.strictEqual(pool.totalG4, 2);
    assert.strictEqual(pool.usableG4, 1);
    const qp = (0, accountQuota_1.formatAccountQuickPickDisplay)(g4Shared, BASE_NOW_MS);
    assert.ok(!qp.description.includes('独立池'));
    assert.ok(qp.description.includes('Gemini(含G4): 97%(5h)/92%(周)'));
    assert.ok(!qp.detail.includes('共享Gemini池'));
    assert.ok(qp.detail.includes('Gemini(含G4/3.8): 5h 97%'));
    const html = renderAccountPoolSection([g4Shared, g4SharedExhausted], BASE_NOW_MS);
    assert.ok(!html.includes('G4 共享池'));
    assert.ok(!html.includes('高阶能力 / 独立池'));
    assert.ok(html.includes('Gemini 4 Argon'));
    assert.ok(html.includes('🔥 Pro 可用: 1 / 2'));
    assert.ok(!html.includes('切入 IDE 后直读余量'));
    // Token usage helper covers Hydrogen / Neon / Carbon / Argon while excluding disabled & sonar
    assert.strictEqual(isGemini4UsageModelName('Gemini 4 Hydrogen (High)'), true);
    assert.strictEqual(isGemini4UsageModelName('Orchestrator (Neon)'), true);
    assert.strictEqual(isGemini4UsageModelName('gemini-4-argon-disabled'), false);
    assert.strictEqual(isGemini4UsageModelName('gemini-4-hydrogen-sonar'), false);
    const usage = extractGemini4UsageFromModels([
        { model: 'Gemini 4 Hydrogen (High)', input_tokens: 100, output_tokens: 50, cached_tokens: 0, total_tokens: 150, request_count: 2 },
        { model: 'Gemini 3.8 Flash (High)', input_tokens: 200, output_tokens: 50, cached_tokens: 0, total_tokens: 250, request_count: 1 },
    ]);
    assert.strictEqual(usage.totalTokens, 150);
    assert.strictEqual(usage.requestCount, 2);
});
test('10.2 *-disabled placeholder models and Hydrogen-only models never falsely trigger G4 Pro capability', () => {
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(140);
    const ordinaryProWithDisabledG4 = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'ordinary-pro-disabled-g4',
        email: 'pro-disabled-g4@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-4-argon-disabled', display_name: 'Gemini 4 Argon', percentage: 0, reset_time: '' },
                { name: 'gemini-4-carbon-disabled', display_name: 'Gemini 4 Carbon', percentage: 0, reset_time: '' },
                { name: 'gemini-4-neon-disabled', display_name: 'Gemini 4 Neon', percentage: 0, reset_time: '' },
                { name: 'gemini-4-hydrogen-high', display_name: 'Gemini 4 Hydrogen (High)', quota_bucket_id: 'gemini-5h', percentage: 100, reset_time: reset5h },
                { name: 'gemini-3.8-flash-high', display_name: 'Gemini 3.8 Flash (High)', quota_bucket_id: 'gemini-5h', percentage: 100, reset_time: reset5h },
                { name: 'claude-opus-4-6-thinking', display_name: 'Claude Opus 4.6 (Thinking)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(ordinaryProWithDisabledG4.hasGemini4, false);
    assert.strictEqual(ordinaryProWithDisabledG4.g4Pct, null);
    assert.strictEqual(ordinaryProWithDisabledG4.tierKind, 'pro');
    assert.deepStrictEqual(ordinaryProWithDisabledG4.capabilityTags, ['Opus', '3.8']);
    // Free account with legacy "free-tier" and *-disabled + hydrogen must remain Free!
    const freeWithDisabledG4 = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'free-disabled-g4',
        email: 'starter-disabled@example.com',
        project_id: 'aicode-consumers',
        is_gcp_tos: false,
        quota: {
            subscription_tier: 'free-tier',
            models: [
                { name: 'gemini-4-argon-disabled', display_name: 'Gemini 4 Argon', percentage: 0, reset_time: '' },
                { name: 'gemini-4-hydrogen-high', display_name: 'Gemini 4 Hydrogen (High)', quota_bucket_id: 'gemini-weekly', percentage: 100, reset_time: resetWeekly },
                { name: 'claude-opus-4-6-thinking', display_name: 'Claude Opus 4.6 (Thinking)', quota_bucket_id: '3p-weekly', percentage: 100, reset_time: resetWeekly },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(freeWithDisabledG4.isFreeTier, true);
    assert.strictEqual(freeWithDisabledG4.hasGemini4, false);
});
test('10.2.1 zero-percent placeholder entries without disabled suffix or quota metadata stay Jio Pro; exhausted real Pro remains Pro', () => {
    const resetWeekly = isoAfterHours(140);
    const reset5h = isoAfterHours(4);
    const { classifyAccountPoolFilters, renderAccountPoolSection } = require('../dashboardAccountPool');
    // 普通 Pro（Google AI Pro Trial）的部分刷新源会返回 Neon/Carbon/Opus 5.5
    // 的普通名称占位项：0%、无 reset_time、无 quota_bucket_id、无 observed 值。
    const jioPro = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'jio-pro-zero-placeholders',
        email: 'jio-pro@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            last_updated: Math.floor(BASE_NOW_MS / 1000),
            models: [
                { name: 'gemini-4-neon-high', display_name: 'Gemini 4 Neon (High)', percentage: 0, reset_time: '' },
                { name: 'gemini-4-carbon-high', display_name: 'Gemini 4 Carbon (High)', percentage: 0, reset_time: '' },
                { name: 'claude-opus-5-5-medium', display_name: 'Claude Opus 5.5 (Medium)', percentage: 0, reset_time: '' },
                { name: 'claude-sonnet-5-5-medium', display_name: 'Claude Sonnet 5.5 (Medium)', percentage: 0, reset_time: '' },
                { name: 'gemini-4-hydrogen-high', display_name: 'Gemini 4 Hydrogen (High)', percentage: 84, observed_remaining_fraction: 0.84, reset_time: resetWeekly, quota_bucket_id: 'gemini-weekly' },
                { name: 'gemini-3.8-flash-high', display_name: 'Gemini 3.8 Flash (High)', percentage: 84, observed_remaining_fraction: 0.84, reset_time: resetWeekly, quota_bucket_id: 'gemini-weekly' },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.84, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(jioPro.hasGemini4, false);
    assert.strictEqual(jioPro.hasOpus55, false);
    assert.strictEqual(jioPro.g4Pct, null);
    assert.strictEqual(jioPro.tierKind, 'pro');
    assert.deepStrictEqual(classifyAccountPoolFilters(jioPro), ['all', 'pro']);
    assert.ok(!jioPro.capabilityTags.includes('G4'));
    assert.ok(!jioPro.capabilityTags.includes('Opus 5.5'));
    assert.ok(jioPro.availableModels.includes('Gemini 4 Hydrogen'));
    assert.ok(!jioPro.availableModels.includes('Gemini 4 Neon'));
    assert.ok(!jioPro.availableModels.includes('Claude Opus 5.5'));
    const jioHtml = renderAccountPoolSection([jioPro], BASE_NOW_MS);
    assert.ok(jioHtml.includes('⚡ Jio Pro 可用: 1 / 1'));
    assert.ok(jioHtml.includes('🔥 Pro 可用: 0 / 0'));
    assert.ok(jioHtml.includes('⚡ Jio Pro (1)'));
    assert.ok(jioHtml.includes('🔥 Pro (0)'));
    assert.ok(!jioHtml.includes('G4 Pro') && !jioHtml.includes('普通 Pro'));
    // 真正有 G4 资格但额度耗尽到 0% 的号带 reset_time，仍必须分类为 Pro。
    const exhaustedPro = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'exhausted-real-pro',
        email: 'exhausted-pro@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            last_updated: Math.floor(BASE_NOW_MS / 1000),
            models: [
                { name: 'gemini-4-neon-high', display_name: 'Gemini 4 Neon (High)', percentage: 0, observed_remaining_fraction: 0, reset_time: resetWeekly, quota_bucket_id: 'gemini-weekly' },
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', percentage: 0, observed_remaining_fraction: 0, reset_time: resetWeekly, quota_bucket_id: '3p-weekly' },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0, reset_time: resetWeekly },
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1, reset_time: reset5h },
                    ],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0, reset_time: resetWeekly },
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1, reset_time: reset5h },
                    ],
                },
            ],
        },
    }), BASE_NOW_MS);
    assert.strictEqual(exhaustedPro.hasGemini4, true);
    assert.strictEqual(exhaustedPro.hasOpus55, true);
    assert.deepStrictEqual(classifyAccountPoolFilters(exhaustedPro), ['all', 'g4']);
});
test('10.2.2 huge 403 JSON is summarized and fixed table layout keeps switch actions reachable in All/Free views', () => {
    const hugeJson = JSON.stringify({
        error: {
            code: 403,
            message: 'Verify your account to continue.',
            status: 'PERMISSION_DENIED',
            details: [
                {
                    reason: 'VALIDATION_REQUIRED',
                    metadata: {
                        validation_url: 'https://accounts.google.com/v3/signin/continue?' + 'A'.repeat(1200),
                    },
                },
            ],
        },
    });
    assert.strictEqual((0, accountQuota_1.formatForbiddenReasonShort)(hugeJson), '账号受限 (403) · 需验证账号');
    assert.strictEqual((0, accountQuota_1.formatForbiddenReasonShort)('This service has been disabled in this account for violation of Terms of Service.'), '账号已停用（违反服务条款）');
    assert.strictEqual((0, accountQuota_1.formatForbiddenReasonShort)(''), '账号受限 (403)');
    const blocked = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'blocked-with-huge-reason',
        email: 'blocked@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            is_forbidden: true,
            forbidden_reason: hugeJson,
            models: [],
            quota_groups: [],
        },
    }), BASE_NOW_MS);
    const { getAccountPoolStyles, renderAccountPoolSection } = require('../dashboardAccountPool');
    const html = renderAccountPoolSection([blocked], BASE_NOW_MS);
    assert.ok(html.includes('需验证账号'));
    assert.ok(!html.includes('accounts.google.com'));
    assert.ok(!html.includes('A'.repeat(200)));
    // 受限行也保留紧凑的操作按钮，不再被一个超长 nowrap 单元格挤出屏幕。
    assert.ok(html.includes('data-action="switch-acc"'));
    const css = getAccountPoolStyles();
    assert.ok(css.includes('table-layout: fixed;'));
    assert.ok(css.includes('.ag-pool-table td:last-child'));
    assert.ok(css.includes('width: 158px;'));
    assert.ok(css.includes('.ag-limit-badge-block'));
    assert.ok(css.includes('white-space: normal;'));
    assert.ok(css.includes('overflow-wrap: anywhere;'));
});
test('10.3 Dynamic models & quota groups: future unknown models/groups are parsed without hardcoding', () => {
    const { extractAvailableModelNames } = require('../accountQuota');
    const futureNames = extractAvailableModelNames([
        { name: 'gemini-5-pro-high', display_name: 'Gemini 5 Pro (High)', percentage: 90, reset_time: '' },
        { name: 'gemini-5-pro-low', display_name: 'Gemini 5 Pro (Low)', percentage: 90, reset_time: '' },
        { name: 'claude-opus-6-thinking', display_name: 'Claude Opus 6 (Thinking)', percentage: 100, reset_time: '' },
        { name: 'gemini-4-argon-disabled', display_name: 'Gemini 4 Argon', percentage: 0, reset_time: '' },
        { name: 'gemini-4-hydrogen-sonar', percentage: 90, reset_time: '' },
        { name: 'tab_jump_flash_lite_preview', percentage: 100, reset_time: '' },
    ]);
    assert.deepStrictEqual(futureNames, ['Gemini 5 Pro', 'Claude Opus 6']);
    const futureFams = (0, accountQuota_1.extractQuotaFamiliesFromRaw)([
        {
            display_name: 'Gemini Models',
            description: 'Models within this group: Gemini 5 Pro, Gemini 4 Hydrogen',
            buckets: [{ bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.95, reset_time: isoAfterHours(3) }],
        },
        {
            display_name: 'Veo Video Models',
            buckets: [{ bucket_id: 'veo-weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: isoAfterHours(96) }],
        },
    ]);
    assert.strictEqual(futureFams.length, 2);
    assert.strictEqual(futureFams[0].displayName, 'Gemini Models');
    assert.strictEqual(futureFams[1].displayName, 'Veo Video Models');
    assert.strictEqual(futureFams[1].role, 'other');
    assert.strictEqual(futureFams[1].weekly, 0.8);
    const { renderAccountPoolSection } = require('../dashboardAccountPool');
    const futureAcc = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'future-acc',
        email: 'future@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-5-pro-high', display_name: 'Gemini 5 Pro (High)', percentage: 95, reset_time: isoAfterHours(3) },
                { name: 'claude-opus-6-thinking', display_name: 'Claude Opus 6 (Thinking)', percentage: 100, reset_time: isoAfterHours(3) },
            ],
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [{ bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 0.95, reset_time: isoAfterHours(3) }],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [{ bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: isoAfterHours(3) }],
                },
                {
                    display_name: 'Veo Video Models',
                    buckets: [{ bucket_id: 'veo-weekly', window: 'weekly', remaining_fraction: 0.8, reset_time: isoAfterHours(96) }],
                },
            ],
        },
    }), BASE_NOW_MS);
    const futureHtml = renderAccountPoolSection([futureAcc], BASE_NOW_MS);
    assert.ok(futureHtml.includes('Gemini 5 Pro'));
    assert.ok(futureHtml.includes('Opus 6'));
    assert.ok(futureHtml.includes('Veo Video Models'));
    assert.ok(futureHtml.includes('80%'));
});
// ============================================================================
// 11. Status Bar & Pool Weekly Quota Fallback when Gemini Group Omitted
// ============================================================================
test('11.1 Opus 5.5 account without Gemini Models in quota_groups: StatusBar displays Claude weekly instead of "周 --", excludes tiered 3.8 tag, and renders Claude limit badge', () => {
    const { renderAccountPoolSection } = require('../dashboardAccountPool');
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(47);
    const opus55NoGeminiGroup = makeAccount({
        id: 'opus55-claude-group-only',
        email: 'sijuly.he@gmail.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-3.8-flash-tiered', percentage: 89, reset_time: reset5h },
                { name: 'gemini-3-flash', display_name: 'Gemini 3 Flash', percentage: 89, reset_time: reset5h },
                { name: 'gemini-3.5-flash-lite', display_name: 'Gemini 3.5 Flash Lite', percentage: 89, reset_time: reset5h },
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Claude and GPT models',
                    description: 'Models within this group: Claude Opus 5.5, Claude Sonnet 5.5',
                    buckets: [
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0.1787, reset_time: resetWeekly },
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: '' },
                    ],
                },
            ],
        },
    });
    const summary = (0, accountQuota_1.summarizeAccount)(opus55NoGeminiGroup, BASE_NOW_MS);
    const families = (0, accountQuota_1.extractQuotaFamiliesFromRaw)(opus55NoGeminiGroup.quota?.quota_groups);
    // gemini-3.8-flash-tiered is internal alias and should not add fake '3.8' capability tag
    assert.strictEqual((0, accountQuota_1.isGemini38ModelName)('gemini-3.8-flash-tiered'), false);
    assert.strictEqual(summary.hasGemini38, false);
    assert.deepStrictEqual(summary.capabilityTags, ['G4', 'Opus 5.5']);
    assert.strictEqual(summary.gemini5hPct, 89);
    assert.strictEqual(summary.geminiWeeklyPct, null);
    assert.strictEqual(summary.claude5hPct, 100);
    assert.strictEqual(summary.claudeWeeklyPct, 18);
    const vmStd = (0, accountQuota_1.computeStatusBarViewModel)({
        families,
        currentSummary: summary,
        displayFormat: 'standard',
        todayTokens: '1.2M',
    });
    assert.ok(!vmStd.text.includes('周 --'));
    assert.strictEqual(vmStd.text, '$(sparkle) 反重力: Gemini 89% (5h) | Claude 100%/18%(周) | 今日 1.2M');
    assert.strictEqual(vmStd.alertLevel, 'warn');
    const vmFull = (0, accountQuota_1.computeStatusBarViewModel)({
        families,
        currentSummary: summary,
        displayFormat: 'full',
        todayTokens: '1.2M',
    });
    assert.strictEqual(vmFull.text, '$(sparkle) 反重力: Gemini 5h 89% | Claude 5h 100% | Claude 周 18% | 今日 1.2M');
    const vmCompact = (0, accountQuota_1.computeStatusBarViewModel)({
        families,
        currentSummary: summary,
        displayFormat: 'compact',
        todayTokens: '1.2M',
    });
    assert.strictEqual(vmCompact.text, '$(sparkle) 反重力: G 89% (5h) | C 100%/18%(周)');
    // Exhausted Claude weekly (0%) triggers error alert & pool badge
    const opus55ClaudeExhausted = makeAccount({
        id: 'opus55-claude-zero',
        email: 'wei18778887879@gmail.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-3-flash', display_name: 'Gemini 3 Flash', percentage: 100, reset_time: reset5h },
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0, reset_time: resetWeekly },
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: '' },
                    ],
                },
            ],
        },
    });
    const exhaustedSummary = (0, accountQuota_1.summarizeAccount)(opus55ClaudeExhausted, BASE_NOW_MS);
    const vmErr = (0, accountQuota_1.computeStatusBarViewModel)({
        families: (0, accountQuota_1.extractQuotaFamiliesFromRaw)(opus55ClaudeExhausted.quota?.quota_groups),
        currentSummary: exhaustedSummary,
        displayFormat: 'standard',
        todayTokens: '0',
    });
    assert.strictEqual(vmErr.alertLevel, 'error');
    assert.ok(vmErr.text.includes('Claude⚠ 100%/0%(周)'));
    const poolHtml = renderAccountPoolSection([summary, exhaustedSummary], BASE_NOW_MS);
    assert.ok(poolHtml.includes('仅5h池'));
    assert.ok(poolHtml.includes('🔴 周限额耗尽'));
});
test('11.2 StatusBar handles dual groups, Gemini-exhausted models fallback, and Claude-only accounts cleanly', () => {
    const reset5h = isoAfterHours(4);
    const resetWeekly = isoAfterHours(120);
    // Dual group with Claude untouched (100/100) vs consumed (100/40)
    const dualAcc = makeAccount({
        id: 'dual-pro',
        email: 'dual@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: [
                {
                    display_name: 'Gemini Models',
                    buckets: [
                        { bucket_id: 'gemini-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: 'gemini-weekly', window: 'weekly', remaining_fraction: 0.95, reset_time: resetWeekly },
                    ],
                },
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: reset5h },
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: resetWeekly },
                    ],
                },
            ],
        },
    });
    const dualStd = (0, accountQuota_1.computeStatusBarViewModel)({
        families: (0, accountQuota_1.extractQuotaFamiliesFromRaw)(dualAcc.quota?.quota_groups),
        currentSummary: (0, accountQuota_1.summarizeAccount)(dualAcc, BASE_NOW_MS),
        displayFormat: 'standard',
        todayTokens: '50K',
    });
    assert.strictEqual(dualStd.text, '$(sparkle) 反重力: 100% (5h) | 周 95% | 今日 50K');
    const dualFull = (0, accountQuota_1.computeStatusBarViewModel)({
        families: (0, accountQuota_1.extractQuotaFamiliesFromRaw)(dualAcc.quota?.quota_groups),
        currentSummary: (0, accountQuota_1.summarizeAccount)(dualAcc, BASE_NOW_MS),
        displayFormat: 'full',
        todayTokens: '50K',
    });
    assert.strictEqual(dualFull.text, '$(sparkle) 反重力: 5h 100% | 周 95% | Claude 5h 100% | Claude 周 100% | 今日 50K');
    // Gemini hit 0% weekly from models fallback while Claude 100/100 in quota_groups
    const geminiZeroFallback = makeAccount({
        id: 'gemini-zero-models',
        email: 'wei18177884445@gmail.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'gemini-3-flash', display_name: 'Gemini 3 Flash', percentage: 0, reset_time: resetWeekly },
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 1.0, reset_time: '' },
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: '' },
                    ],
                },
            ],
        },
    });
    const vmZero = (0, accountQuota_1.computeStatusBarViewModel)({
        families: (0, accountQuota_1.extractQuotaFamiliesFromRaw)(geminiZeroFallback.quota?.quota_groups),
        currentSummary: (0, accountQuota_1.summarizeAccount)(geminiZeroFallback, BASE_NOW_MS),
        displayFormat: 'standard',
        todayTokens: '10K',
    });
    assert.strictEqual(vmZero.text, '$(sparkle) 反重力: -- (5h) | 周 0% | Claude 100%/100%(周) | 今日 10K');
    assert.strictEqual(vmZero.alertLevel, 'error');
    // Claude-only (no Gemini quota at all)
    const claudeOnly = makeAccount({
        id: 'claude-only',
        email: 'claude-only@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            models: [
                { name: 'claude-opus-5-5-high', display_name: 'Claude Opus 5.5 (High)', quota_bucket_id: '3p-5h', percentage: 100, reset_time: reset5h },
            ],
            quota_groups: [
                {
                    display_name: 'Claude and GPT models',
                    buckets: [
                        { bucket_id: '3p-weekly', window: 'weekly', remaining_fraction: 0.42, reset_time: resetWeekly },
                        { bucket_id: '3p-5h', window: '5h', remaining_fraction: 1.0, reset_time: '' },
                    ],
                },
            ],
        },
    });
    const vmClaudeOnly = (0, accountQuota_1.computeStatusBarViewModel)({
        families: (0, accountQuota_1.extractQuotaFamiliesFromRaw)(claudeOnly.quota?.quota_groups),
        currentSummary: (0, accountQuota_1.summarizeAccount)(claudeOnly, BASE_NOW_MS),
        displayFormat: 'standard',
        todayTokens: '5K',
    });
    assert.strictEqual(vmClaudeOnly.text, '$(sparkle) 反重力(Claude): 100% (5h) | 周 42% | 今日 5K');
    assert.strictEqual(vmClaudeOnly.alertLevel, 'none');
});
test('12.1 Hub discovery parses CLI without --csrf_token and reads daemon/hub_<port>.json', () => {
    const modernLine = 'C:\\Users\\test\\.gemini\\bin\\agy.exe --hub --hub-port=41094 --app_data_dir=antigravity --add-dir=d:\\Sy\\gc2026';
    const parsedModern = (0, accountQuota_1.parseAgyHubCmdLine)(modernLine);
    assert.deepStrictEqual(parsedModern, {
        port: 41094,
        appDataDir: 'antigravity',
    });
    const legacyLine = '/usr/local/bin/agy --hub --hub-port=42001 --app_data_dir=agy-work --csrf_token=abc-123-def';
    const parsedLegacy = (0, accountQuota_1.parseAgyHubCmdLine)(legacyLine);
    assert.deepStrictEqual(parsedLegacy, {
        port: 42001,
        appDataDir: 'agy-work',
        inlineCsrf: 'abc-123-def',
    });
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-hub-test-'));
    try {
        const daemonDir = path.join(tmpRoot, 'antigravity', 'daemon');
        fs.mkdirSync(daemonDir, { recursive: true });
        fs.writeFileSync(path.join(daemonDir, 'hub_41094.json'), JSON.stringify({
            pid: process.pid,
            httpPort: 41095,
            httpsPort: 41096,
            lsVersion: '2.36.0',
            csrfToken: 'csrf-token-from-daemon-file',
        }), 'utf-8');
        // Dead PID file should be skipped by scanLiveHubDaemonFiles
        fs.writeFileSync(path.join(daemonDir, 'hub_59999.json'), JSON.stringify({
            pid: 9999999,
            httpPort: 59999,
            lsVersion: '2.35.0',
            csrfToken: 'stale-csrf',
        }), 'utf-8');
        const ep = (0, hubClient_1.resolveHubEndpointFromCmdLine)(modernLine, tmpRoot);
        assert.ok(ep);
        assert.strictEqual(ep.port, 41095);
        assert.strictEqual(ep.httpsPort, 41096);
        assert.strictEqual(ep.csrf, 'csrf-token-from-daemon-file');
        assert.strictEqual(ep.lsVersion, '2.36.0');
        const scanned = (0, hubClient_1.scanLiveHubDaemonFiles)(tmpRoot, ['antigravity']);
        assert.strictEqual(scanned.length, 1);
        assert.strictEqual(scanned[0].port, 41095);
        assert.strictEqual(scanned[0].csrf, 'csrf-token-from-daemon-file');
        const legacyEp = (0, hubClient_1.resolveHubEndpointFromCmdLine)(legacyLine, tmpRoot);
        assert.deepStrictEqual(legacyEp, { port: 42001, csrf: 'abc-123-def' });
    }
    finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});
test('12.2 Cloud Code & Hub RetrieveUserQuotaSummary parsing restores Gemini Weekly + 5h pools', () => {
    const reset5h = isoAfterHours(4, 39);
    const resetWeekly = isoAfterHours(167);
    const resetClaudeWeekly = isoAfterHours(47);
    // Shape 1: Hub RetrieveUserQuotaSummary response wrapper + proto3 omitted 0 remainingFraction
    const hubSummary = (0, accountQuota_1.normalizeCloudCodeQuotaSummary)({
        response: {
            groups: [
                {
                    displayName: 'Gemini Models',
                    buckets: [
                        {
                            bucketId: 'gemini-weekly',
                            displayName: 'Weekly limit',
                            window: 'weekly',
                            remainingFraction: 0.94,
                            resetTime: resetWeekly,
                        },
                        {
                            bucketId: 'gemini-5h',
                            displayName: '5h limit',
                            window: '5h',
                            remainingFraction: 0.77,
                            resetTime: reset5h,
                        },
                    ],
                },
                {
                    displayName: 'Claude and GPT models',
                    buckets: [
                        {
                            bucketId: '3p-weekly',
                            displayName: 'Weekly limit',
                            window: 'weekly',
                            remainingFraction: 0.18,
                            resetTime: resetClaudeWeekly,
                        },
                        {
                            bucketId: '3p-5h',
                            displayName: '5h limit',
                            window: '5h',
                            remainingFraction: 1,
                            resetTime: '',
                        },
                    ],
                },
            ],
        },
    });
    const acc = (0, accountQuota_1.summarizeAccount)(makeAccount({
        id: 'sijuly-test',
        email: 'sijuly@example.com',
        quota: {
            subscription_tier: 'Google AI Pro',
            quota_groups: hubSummary,
        },
    }), BASE_NOW_MS);
    assert.strictEqual(acc.gemini5hPct, 77);
    assert.strictEqual(acc.geminiWeeklyPct, 94);
    assert.strictEqual(acc.claude5hPct, 100);
    assert.strictEqual(acc.claudeWeeklyPct, 18);
    const vm = (0, accountQuota_1.computeStatusBarViewModel)({
        families: acc.quotaFamilies,
        currentSummary: acc,
        displayFormat: 'standard',
        todayTokens: '12K',
    });
    assert.strictEqual(vm.text, '$(sparkle) 反重力: 77% (5h) | 周 94% | Claude 100%/18%(周) | 今日 12K');
    // Shape 2: quotaSummary + proto3 omitted 0 remainingFraction when resetTime exists
    const zeroGroups = (0, accountQuota_1.normalizeCloudCodeQuotaSummary)({
        quotaSummary: {
            buckets: [
                { bucketId: 'gemini-weekly', window: 'QUOTA_WINDOW_WEEKLY', resetTime: resetWeekly },
                { bucketId: 'gemini-5h', window: 'QUOTA_WINDOW_5H', remainingFraction: 0.6, resetTime: reset5h },
            ],
        },
    });
    assert.strictEqual(zeroGroups.length, 1);
    assert.strictEqual(zeroGroups[0].buckets[0].window, 'weekly');
    assert.strictEqual(zeroGroups[0].buckets[0].remaining_fraction, 0);
    assert.strictEqual(zeroGroups[0].buckets[1].remaining_fraction, 0.6);
});
test('12.3 Hub GetUserStatus / CascadeModelConfigs parses G4 Neon/Carbon/Hydrogen + strips suffix cleanly', () => {
    const statusPayload = {
        userStatus: {
            email: 'sijuly.he@gmail.com',
            userTier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
            cascadeModelConfigData: {
                clientModelConfigs: [
                    {
                        label: 'Gemini 4 Neon Medium',
                        modelOrAlias: { model: 'gemini-4-neon-medium' },
                        quotaInfo: { remainingFraction: 0.77, resetTime: isoAfterHours(4) },
                    },
                    {
                        label: 'Gemini 4 Carbon Medium',
                        modelOrAlias: { model: 'gemini-4-carbon-medium' },
                        quotaInfo: { remainingFraction: 0.77, resetTime: isoAfterHours(4) },
                    },
                    {
                        label: 'Gemini 4 Hydrogen Extra High',
                        modelOrAlias: { model: 'gemini-4-hydrogen-xhigh' },
                        quotaInfo: { remainingFraction: 0.77, resetTime: isoAfterHours(4) },
                    },
                    {
                        label: 'Claude Opus 5.5 Medium',
                        modelOrAlias: { model: 'claude-opus-5-5-medium' },
                        quotaInfo: { remainingFraction: 1, resetTime: '' },
                    },
                    {
                        label: 'Disabled Model',
                        modelOrAlias: { model: 'gemini-4-argon-disabled' },
                        disabled: true,
                        quotaInfo: { remainingFraction: 0 },
                    },
                ],
            },
        },
    };
    assert.strictEqual((0, accountQuota_1.extractUserEmailFromStatusResponse)(statusPayload), 'sijuly.he@gmail.com');
    assert.strictEqual((0, accountQuota_1.extractSubscriptionTierFromStatusResponse)(statusPayload), 'g1-pro-tier');
    const models = (0, accountQuota_1.extractModelsFromCascadeConfigs)(statusPayload);
    assert.strictEqual(models.length, 4);
    const avail = (0, accountQuota_1.extractAvailableModelNames)(models);
    assert.deepStrictEqual(avail, [
        'Gemini 4 Carbon',
        'Gemini 4 Hydrogen',
        'Gemini 4 Neon',
        'Claude Opus 5.5',
    ]);
});
test('12.4 queryAgyHubRpc & resolveCloudCodeUserAgent send expected headers & modern Hub User-Agent', async () => {
    assert.strictEqual((0, hubClient_1.resolveCloudCodeUserAgent)('2.36.0', 'win32', 'x64'), 'antigravity/hub/2.36.0 (os_type=windows; arch=amd64)');
    assert.strictEqual((0, hubClient_1.resolveCloudCodeUserAgent)(undefined, 'darwin', 'arm64'), 'antigravity/hub/2.36.0 (os_type=darwin; arch=arm64)');
    let seenCsrf = '';
    let seenProto = '';
    let seenPath = '';
    const server = http.createServer((req, res) => {
        seenCsrf = String(req.headers['x-codeium-csrf-token'] || '');
        seenProto = String(req.headers['connect-protocol-version'] || '');
        seenPath = req.url || '';
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({
            response: {
                groups: [
                    {
                        displayName: 'Gemini Models',
                        buckets: [
                            {
                                bucketId: 'gemini-weekly',
                                window: 'weekly',
                                remainingFraction: 0.94,
                                resetTime: isoAfterHours(160),
                            },
                        ],
                    },
                ],
            },
        }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    try {
        const addr = server.address();
        const res = await (0, hubClient_1.queryAgyHubRpc)({ port: addr.port, csrf: 'mock-csrf-42' }, 'RetrieveUserQuotaSummary', {});
        assert.strictEqual(seenCsrf, 'mock-csrf-42');
        assert.strictEqual(seenProto, '1');
        assert.strictEqual(seenPath, '/exa.language_server_pb.LanguageServerService/RetrieveUserQuotaSummary');
        const groups = (0, accountQuota_1.normalizeCloudCodeQuotaSummary)(res);
        assert.strictEqual(groups.length, 1);
        assert.strictEqual(groups[0].buckets[0].remaining_fraction, 0.94);
    }
    finally {
        await new Promise((resolve) => server.close(() => resolve()));
    }
});
// ============================================================================
// 13. credentialSync (Antigravity 2.39+ / agy.exe 1.5.27 unified slot sync)
// ============================================================================
test('13.1 buildUnifiedStoredTokenPayload & buildLegacyStoredTokenPayload respect unified flag and Win32 blob limit', () => {
    const legacyPayload = (0, credentialSync_1.buildUnifiedStoredTokenPayload)('user1@gmail.com', {
        access_token: 'ya29.test',
        refresh_token: '1//refresh-test',
        expiry_timestamp: Math.floor(BASE_NOW_MS / 1000) + 3600,
        oauth_client_key: 'antigravity_enterprise',
        id_token: 'x'.repeat(2800),
    }, { nowMs: BASE_NOW_MS, writerId: 'writer-123' });
    assert.strictEqual(legacyPayload.unified, false);
    assert.strictEqual(legacyPayload.auth_method, 'consumer');
    assert.strictEqual(legacyPayload.id_token_email, 'user1@gmail.com');
    assert.strictEqual(legacyPayload.writer_id, 'writer-123');
    assert.strictEqual(legacyPayload.id_token, undefined);
    assert.strictEqual(legacyPayload.token.refresh_token, '1//refresh-test');
    const unifiedPayload = (0, credentialSync_1.buildUnifiedStoredTokenPayload)('user2@gmail.com', {
        access_token: 'ya29.uni',
        refresh_token: '1//uni-refresh',
        oauth_client_key: 'unified',
    }, { nowMs: BASE_NOW_MS });
    assert.strictEqual(unifiedPayload.unified, true);
    assert.strictEqual(unifiedPayload.id_token_email, 'user2@gmail.com');
    const oversizedLegacy = (0, credentialSync_1.buildLegacyStoredTokenPayload)('user1@gmail.com', {
        access_token: 'ya29.test',
        refresh_token: '1//refresh-test',
        id_token: 'x'.repeat(2600),
    }, { nowMs: BASE_NOW_MS });
    assert.strictEqual(oversizedLegacy.id_token, undefined);
    assert.strictEqual(oversizedLegacy.id_token_email, 'user1@gmail.com');
    assert.ok(Buffer.byteLength(JSON.stringify(oversizedLegacy), 'utf8') <= credentialSync_1.MAX_WIN32_CREDENTIAL_BLOB_BYTES);
});
test('13.2 syncRuntimeCredentials removes unified flag for legacy token and updates both slots, files, and app_storage.json', async () => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'agy-cred-sync-'));
    try {
        const geminiDir = path.join(tmpRoot, '.gemini');
        const cliDir = path.join(geminiDir, 'antigravity-cli');
        fs.mkdirSync(cliDir, { recursive: true });
        const flagPath = path.join(geminiDir, 'antigravity-unified-session');
        fs.writeFileSync(flagPath, '', 'utf-8');
        const appStorageDir = path.join(tmpRoot, 'AppData', 'Antigravity');
        fs.mkdirSync(appStorageDir, { recursive: true });
        const appStoragePath = path.join(appStorageDir, 'app_storage.json');
        fs.writeFileSync(appStoragePath, JSON.stringify({
            'agy.onboarding.lastLoginUsername': 'old@gmail.com',
            'agy.onboarding.lastLoginIsGcpTos': false,
            keepComputerAwake: true,
        }), 'utf-8');
        const writtenEntries = [];
        const res = await (0, credentialSync_1.syncRuntimeCredentials)('target@gmail.com', {
            access_token: 'ya29.target',
            refresh_token: '1//target-refresh',
            expiry_timestamp: Math.floor(BASE_NOW_MS / 1000) + 3600,
            oauth_client_key: 'antigravity_enterprise',
            is_gcp_tos: true,
        }, {
            homeDir: tmpRoot,
            platform: 'win32',
            unifiedFlagPath: flagPath,
            appStoragePath,
            nowMs: BASE_NOW_MS,
            writerId: 'test-writer',
            credentialWriter: async (entries) => {
                writtenEntries.push(...entries);
            },
        });
        assert.strictEqual(res.unified, false);
        assert.strictEqual(res.unifiedFlagUpdated, true);
        assert.strictEqual(res.systemCredentialsUpdated, true);
        assert.strictEqual(fs.existsSync(flagPath), false);
        const unifiedEntry = writtenEntries.find((e) => e.targetName === credentialSync_1.UNIFIED_CREDENTIAL_TARGET);
        const legacyEntry = writtenEntries.find((e) => e.targetName === credentialSync_1.LEGACY_CREDENTIAL_TARGET);
        assert.ok(unifiedEntry);
        assert.ok(legacyEntry);
        const parsedUnified = JSON.parse(unifiedEntry.secret);
        assert.strictEqual(parsedUnified.unified, false);
        assert.strictEqual(parsedUnified.id_token_email, 'target@gmail.com');
        assert.strictEqual(parsedUnified.token.refresh_token, '1//target-refresh');
        const jetskiFile = JSON.parse(fs.readFileSync(path.join(geminiDir, 'jetski-standalone-oauth-token'), 'utf-8'));
        assert.strictEqual(jetskiFile.id_token_email, 'target@gmail.com');
        const cliFile = JSON.parse(fs.readFileSync(path.join(cliDir, 'antigravity-oauth-token'), 'utf-8'));
        assert.strictEqual(cliFile.token.refresh_token, '1//target-refresh');
        const appStorage = JSON.parse(fs.readFileSync(appStoragePath, 'utf-8'));
        assert.strictEqual(appStorage['agy.onboarding.lastLoginUsername'], 'target@gmail.com');
        assert.strictEqual(appStorage['agy.onboarding.lastLoginIsGcpTos'], true);
        assert.strictEqual(appStorage.keepComputerAwake, true);
        // Unified token re-creates the unified flag file and sets unified=true
        const res2 = await (0, credentialSync_1.syncRuntimeCredentials)('unified@gmail.com', {
            access_token: 'ya29.uni',
            refresh_token: '1//uni-refresh',
            oauth_client_key: 'unified',
        }, {
            homeDir: tmpRoot,
            platform: 'win32',
            unifiedFlagPath: flagPath,
            appStoragePath,
            nowMs: BASE_NOW_MS,
            credentialWriter: async () => {
                throw new Error('simulated failure');
            },
        });
        assert.strictEqual(res2.unified, true);
        assert.strictEqual(res2.unifiedFlagUpdated, true);
        assert.strictEqual(res2.systemCredentialsUpdated, false);
        assert.ok(res2.systemCredentialError?.includes('simulated failure'));
        assert.strictEqual(fs.existsSync(flagPath), true);
    }
    finally {
        fs.rmSync(tmpRoot, { recursive: true, force: true });
    }
});
async function runAll() {
    let passed = 0;
    for (const t of registeredTests) {
        try {
            await t.fn();
            passed++;
        }
        catch (err) {
            console.error(`FAIL: ${t.name}`);
            console.error(err);
            process.exit(1);
        }
    }
    console.log(`ALL TESTS PASSED (${passed} tests)`);
}
void runAll();
//# sourceMappingURL=accountQuota.test.js.map