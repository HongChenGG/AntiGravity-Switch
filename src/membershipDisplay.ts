// Billing source is display metadata. Never derive it from account IDs, models or quota.
export type Source = 'jio' | 'direct' | 'unknown';
type Plan = 'Pro' | 'Ultra' | 'Plus' | 'Free' | 'GCP' | '未注明';
export interface DisplayHint { source: Source; conflict: boolean; planConflict: boolean; plan: Plan }
export interface DisplayRecord { custom_label?: string | null; membershipDisplay?: DisplayHint; quota?: { subscription_tier?: string | null } | null }
const names: Record<Source,string> = { jio:'Jio 联名', direct:'直接订阅', unknown:'来源待确认' };
const clean = (x: unknown) => typeof x === 'string' ? x.normalize('NFKC').toLowerCase().trim() : '';
const words = (x: string) => x.split(/[^a-z0-9]+/).filter(Boolean);
function planOf(x: string): Plan {
  const w = words(x);
  if(w.includes('gcp') || w.includes('enterprise')) return 'GCP';
  if(w.includes('ultra')) return 'Ultra';
  if(w.includes('pro')) return 'Pro';
  if(w.includes('plus')) return 'Plus';
  if(w.includes('free') || w.includes('starter')) return 'Free';
  return '未注明';
}
function signals(x: string) {
  // Match explicit plan titles; do not parse arbitrary notes as evidence.
  const key = x.replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ').trim();
  const jio = /^(?:(?:google ai |ai )?(?:pro |plus |ultra )?(?:reliance )?jio(?: (?:offer|member|membership|bundle|tier|partner|pro|联名|会员))?|(?:reliance )?jio (?:google ai |ai )?(?:pro|plus|ultra)(?: tier)?|jio(?:联名|会员))$/.test(key);
  const direct = /^(?:(?:google ai |ai )?(?:pro |plus |ultra )?(?:direct (?:purchase|subscription)|直接订阅|官方直购)|(?:direct (?:purchase|subscription)|直接订阅|官方直购) (?:google ai |ai )?(?:pro|plus|ultra))$/.test(key);
  return { jio, direct };
}
function hint(values: unknown[]): DisplayHint {
  const all = values.map(clean);
  const j = all.some(s => signals(s).jio), d = all.some(s => signals(s).direct);
  const plans = [...new Set(all.map(planOf).filter(x => x !== '未注明'))];
  return { source: j === d ? 'unknown' : j ? 'jio' : 'direct', conflict:j && d, planConflict: plans.length > 1, plan: plans.length === 1 ? plans[0] : '未注明' };
}
export function hintFromStatus(status: any): DisplayHint {
  const t = status?.userStatus?.userTier;
  return hint([typeof t === 'string' ? t : t?.id, t?.name, status?.planInfo?.planName]);
}
export function membership(a?: DisplayRecord | null) {
  const base = hint([a?.quota?.subscription_tier]);
  const live = a?.membershipDisplay;
  const conflicted = base.conflict || !!live?.conflict || (!!live && live.source !== 'unknown' && base.source !== 'unknown' && live.source !== base.source);
  const reported = conflicted ? 'unknown' : live && live.source !== 'unknown' ? live.source : base.source;
  const note = clean(a?.custom_label);
  const j = /^(?:\[jio\]|jio(?: pro| 联名| 会员)?|jio联名|jio会员)$/.test(note);
  const d = /^(?:\[(?:direct|直购)\]|直购|直购 pro|官方直购|直接订阅|direct pro)$/.test(note);
  const labelled: Source = j === d ? 'unknown' : j ? 'jio' : 'direct';
  const source: Source = reported !== 'unknown' ? reported : conflicted ? 'unknown' : labelled;
  const plan = (live?.planConflict || (live && live.plan !== '未注明' && base.plan !== '未注明' && live.plan !== base.plan)) ? '未注明' : live && live.plan !== '未注明' ? live.plan : base.plan;
  const evidence = conflicted ? '订阅资料不一致' : reported !== 'unknown' ? '订阅资料' : labelled !== 'unknown' ? '手动标记' : '没有渠道信息';
  return { source, plan, sourceLabel: names[source], evidence, label: plan === '未注明' ? names[source] : plan + ' · ' + names[source] };
}
export const membershipCss = `
.member-hero{border:1px solid var(--vscode-panel-border,#384558);border-radius:12px;padding:18px 22px;margin-bottom:16px;background:var(--vscode-editorWidget-background,#17202d);color:var(--vscode-foreground,#e5edf5)}
.member-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}.member-overline{font-size:11px;font-weight:650;letter-spacing:.09em;color:var(--vscode-descriptionForeground,#9ca9b7)}
.member-head h2{font-size:19px;margin:4px 0 10px;letter-spacing:-.025em;font-weight:650}.member-selected,.member-note{font-size:12px;color:var(--vscode-descriptionForeground,#9ca9b7)}
.member-counts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.member-cell{color:inherit;display:flex;gap:12px;align-items:center;justify-content:space-between;border:1px solid var(--vscode-panel-border,#384558);padding:9px 12px;border-radius:6px}.member-cell strong{font-size:20px;font-variant-numeric:tabular-nums}.member-cell span:before,.member-tag:before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--member-dot,#8996a6);margin-right:7px}.member-jio{--member-dot:var(--vscode-charts-purple,#ae8ce3)}.member-direct{--member-dot:var(--vscode-charts-blue,#64b0ed)}.member-note{margin:10px 0 0}.member-tag{display:inline-block;padding:2px 7px;border-radius:4px;border:1px solid var(--vscode-panel-border,#384558);font-size:11px;color:var(--vscode-foreground,#e5edf5)}
@media(max-width:580px){.member-counts{grid-template-columns:1fr}.member-cell{padding:5px 10px}.member-hero{padding:12px}.member-head{display:block}}
`;
export function renderMembershipOverview(records: DisplayRecord[], current?: DisplayRecord | null) {
  const counts = { jio:0, direct:0, unknown:0 };
  for (const a of records) counts[membership(a).source]++;
  const selected = current ? membership(current) : null;
  // All labels are finite enumerations, not untrusted record text.
  return '<section class="member-hero" aria-label="订阅来源"><div class="member-head"><div><div class="member-overline">SUBSCRIPTIONS</div><h2>会员来源</h2></div>' + (selected ? '<div class="member-selected">当前：' + selected.label + '（'+selected.evidence+'）</div>' : '') + '</div><div class="member-counts">' + (Object.keys(counts) as Source[]).map(k=>'<div class="member-cell member-'+k+'"><span>'+names[k]+'</span><strong>'+counts[k]+'</strong></div>').join('')+'</div><p class="member-note">来源与模型权限分开统计。只有 Pro 套餐名时，不默认算作直购。</p></section>';
}
