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
const membershipDisplay_1 = require("../membershipDisplay");
const raw = (p) => ({ quota: { subscription_tier: p } });
const cases = [
    ['Google AI Pro', 'unknown'], ['Google AI Pro (Jio)', 'jio'], ['Jio会员', 'jio'], ['official-jio-not-confirmed', 'unknown'], ['Non-Jio Pro', 'unknown'], ['SuperJioPro', 'unknown'],
    ['Pro direct subscription', 'direct'], ['Billed by Google', 'unknown'], ['Google AI Pro 官方直购', 'direct'], ['标准 Pro', 'unknown'], ['', 'unknown'], ['Starter', 'unknown'], ['Ultra', 'unknown']
];
for (const [p, expected] of cases)
    assert.strictEqual((0, membershipDisplay_1.membership)(raw(p)).source, expected, p);
for (const note of ['[Jio]', 'JIO', 'jio pro'])
    assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: note }).evidence, '手动标记');
for (const note of ['[直购]', '直购 Pro', '直接订阅'])
    assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: note }).source, 'direct');
for (const note of ['不是 [Jio]', 'Jio?', '[Jio] [直购]'])
    assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), custom_label: note }).source, 'unknown');
const h = (id, name, planName) => (0, membershipDisplay_1.hintFromStatus)({ userStatus: { userTier: { id, name } }, planInfo: { planName } });
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), membershipDisplay: h('pro-tier', 'Google AI Pro', 'Jio Pro') }).label, 'Jio Pro');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), custom_label: '[直购]', membershipDisplay: h('Pro', 'Jio Pro', 'Pro direct subscription') }).source, 'unknown');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), membershipDisplay: h('pro', 'Plus', '') }).plan, '未注明');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), custom_label: '[直购]', membershipDisplay: h('Pro', 'Jio Pro', '') }).source, 'unknown');
const html = (0, membershipDisplay_1.renderMembershipOverview)([raw('Pro'), raw('Pro direct subscription'), raw('Jio Pro'), raw('')]);
for (const [name, n] of [['jio-pro', 1], ['regular-pro', 1], ['pro-unspecified', 1], ['other-plan', 1], ['free', 0], ['ultra', 0]])
    assert.ok(new RegExp('member-' + name + '"><span>[^<]+</span><strong>' + n + '</strong>').test(html));
console.log('Membership source, tier, conflict, manual evidence and exclusive counts: PASS');
for (const [title, key] of [['g1-pro-tier', 'pro-unspecified'], ['ordinary-proxy', 'other-plan'], ['Free', 'free'], ['Antigravity Starter Quota', 'free'], ['GDP_HELIUM', 'ultra'], ['GOOGLE_ONE_HELIUM', 'ultra'], ['jioPro', 'jio-pro'], ['普通Pro', 'regular-pro'], ['Google AI Plus', 'other-plan'], ['Pro / Ultra', 'other-plan']])
    assert.strictEqual((0, membershipDisplay_1.membership)(raw(title)).key, key, title);
assert.strictEqual((0, membershipDisplay_1.membership)({ quota: { subscription_tier: 'Ultra', raw_tier: 'free-tier' } }).key, 'other-plan');
assert.strictEqual((0, membershipDisplay_1.membership)({ quota: { subscription_tier: 'Pro / Ultra', raw_tier: 'ultra' } }).key, 'other-plan');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Pro'), custom_label: '普通 Pro' }).key, 'regular-pro');
assert.strictEqual((0, membershipDisplay_1.explicitG4)([{ name: 'gemini-4-disabled', display_name: 'Gemini 4' }]), false);
assert.strictEqual((0, membershipDisplay_1.explicitG4)([{ name: 'claude-opus-5-5' }]), false);
assert.strictEqual((0, membershipDisplay_1.explicitG4)([{ name: 'gemini-4-hydrogen' }]), true);
assert.strictEqual(Object.values((0, membershipDisplay_1.planCounts)([raw('Pro'), raw('Jio Pro'), raw('Ultra'), raw('Starter')])).reduce((a, b) => a + b, 0), 4);
assert.strictEqual((0, membershipDisplay_1.membership)(raw('free-tier')).key, 'other-plan');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('free-tier'), membershipDisplay: h('free-tier', '', '') }).key, 'free');
assert.strictEqual((0, membershipDisplay_1.membership)({ quota: { subscription_tier: 'free-tier', raw_tier: 'g1-pro-tier' } }).plan, 'Pro');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: '[Jio] 工作' }).key, 'jio-pro');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: '工作 | [直购]' }).key, 'regular-pro');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: '[Jio] 工作 | [直购]' }).key, 'pro-unspecified');
assert.strictEqual((0, membershipDisplay_1.membership)({ custom_label: '[Jio] 工作 Pro' }).key, 'other-plan');
assert.strictEqual((0, membershipDisplay_1.membership)({ ...raw('Google AI Pro'), custom_label: 'Jio?' }).key, 'pro-unspecified');
const screenshotRepro = Array.from({ length: 15 }, (_, i) => raw(i < 7 ? 'Antigravity Starter Quota' : 'g1-pro-tier'));
assert.deepStrictEqual((0, membershipDisplay_1.planCounts)(screenshotRepro), { 'regular-pro': 0, 'jio-pro': 0, free: 7, ultra: 0, 'pro-unspecified': 8, 'other-plan': 0 });
//# sourceMappingURL=membershipDisplay.test.js.map