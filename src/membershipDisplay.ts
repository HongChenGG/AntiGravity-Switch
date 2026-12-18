// Billing source is display metadata. Never derive it from account IDs, models or quota.
export type Source = 'jio' | 'direct' | 'unknown';
type Plan = 'Pro' | 'Ultra' | 'Plus' | 'Free' | 'GCP' | '未注明';
export interface DisplayHint { source: Source; conflict: boolean; planConflict: boolean; plan: Plan }
export interface DisplayRecord { custom_label?: string | null; membershipDisplay?: DisplayHint; quota?: { subscription_tier?: string | null; raw_tier?: string | null } | null }
const names: Record<Source,string> = { jio:'Jio 联名', direct:'直接订阅', unknown:'来源待确认' };
const clean = (x: unknown) => typeof x === 'string' ? x.normalize('NFKC').toLowerCase().trim() : '';
function planOf(x: string): Plan {
  const k = x.replace(/[_-]+/g, ' ').replace(/[()（）]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(?:gdp helium|google one helium|(?:google ai |g1 |ai )?ultra(?: tier)?)$/.test(k)) return 'Ultra';
  if (/^(?:antigravity starter quota|(?:google ai |ai )?(?:free|starter)(?: tier| quota)?)$/.test(k)) return 'Free';
  if (/^(?:gcp(?: standard)?|enterprise|gcp enterprise)$/.test(k)) return 'GCP';
  if (/^(?:google ai |g1 |ai )?plus(?: tier)?$/.test(k)) return 'Plus';
  if (/^(?:(?:google ai |g1 |ai )?pro(?: tier)?|premium|advanced|普通 ?pro|jio ?pro|直购 ?pro)$/.test(k)) return 'Pro';
  if ((signals(k).jio || signals(k).direct) && /(?:^| )(?:pro|plus|ultra)(?:$| )/.test(k)) {
    if (/(?:^| )ultra(?:$| )/.test(k)) return 'Ultra';
    if (/(?:^| )plus(?:$| )/.test(k)) return 'Plus';
    return 'Pro';
  }
  return '未注明';
}
function signals(x: string) {
  // Match explicit plan titles; do not parse arbitrary notes as evidence.
  const key = x.replace(/^jiopro$/,'jio pro').replace(/[^a-z0-9\u3400-\u9fff]+/g, ' ').trim();
  const jio = /^(?:(?:google ai |ai )?(?:pro |plus |ultra )?(?:reliance )?jio(?: (?:offer|member|membership|bundle|tier|partner|pro|联名|会员))?|(?:reliance )?jio (?:google ai |ai )?(?:pro|plus|ultra)(?: tier)?|jio(?:联名|会员))$/.test(key);
  const direct = /^(?:普通 ?pro|直购 ?pro|(?:google ai |ai )?(?:pro |plus |ultra )?(?:direct (?:purchase|subscription)|直接订阅|官方直购)|(?:direct (?:purchase|subscription)|直接订阅|官方直购) (?:google ai |ai )?(?:pro|plus|ultra))$/.test(key);
  return { jio, direct };
}
function hint(values: unknown[]): DisplayHint {
  const all = values.map(clean);
  const j = all.some(s => signals(s).jio), d = all.some(s => signals(s).direct);
  const ambiguous = all.some(s => new Set(s.match(/\b(?:pro|free|starter|ultra|plus|enterprise)\b/g)).size > 1);
  const plans = [...new Set(all.map(planOf).filter(x => x !== '未注明'))];
  return { source: j === d ? 'unknown' : j ? 'jio' : 'direct', conflict:j && d, planConflict: ambiguous || plans.length > 1, plan: plans.length === 1 ? plans[0] : '未注明' };
}
export function hintFromStatus(status: any): DisplayHint {
  const t = status?.userStatus?.userTier;
  return hint([typeof t === 'string' ? t : t?.id, t?.name, status?.planInfo?.planName]);
}
export function membership(a?: DisplayRecord | null) {
  // Older clients used free-tier as a placeholder in the cached display name.
  const cached = a?.quota?.subscription_tier;
  const base = hint([clean(cached) === 'free-tier' ? null : cached, a?.quota?.raw_tier]);
  const live = a?.membershipDisplay;
  const conflicted = base.conflict || !!live?.conflict || (!!live && live.source !== 'unknown' && base.source !== 'unknown' && live.source !== base.source);
  const reported = conflicted ? 'unknown' : live && live.source !== 'unknown' ? live.source : base.source;
  const note = clean(a?.custom_label);
  const j = /(?:^|\|[ \t]*)\[jio\](?=$|\s)/.test(note) || /^(?:jio(?: ?pro| 联名| 会员)?|jio联名|jio会员)$/.test(note);
  const d = /(?:^|\|[ \t]*)\[(?:direct|直购)\](?=$|\s)/.test(note) || /^(?:直购|直购 ?pro|普通 ?pro|官方直购|直接订阅|direct pro)$/.test(note);
  const labelled: Source = j === d ? 'unknown' : j ? 'jio' : 'direct';
  const repeatedTags = /^(?:(?:\[(?:jio|direct|直购)\])\s*){2,}/.test(note);
  const noteConflict = repeatedTags || (j && d) || (reported !== 'unknown' && labelled !== 'unknown' && reported !== labelled);
  const source: Source = conflicted || noteConflict ? 'unknown' : reported !== 'unknown' ? reported : labelled;
  const planConflict = base.planConflict || !!live?.planConflict || (!!live && live.plan !== '未注明' && base.plan !== '未注明' && live.plan !== base.plan);
  const reportedPlan = planConflict ? '未注明' : live && live.plan !== '未注明' ? live.plan : base.plan;
  const plan = reportedPlan === '未注明' && !planConflict && !noteConflict && labelled !== 'unknown' && /^(?:jio ?pro|直购 ?pro|普通 ?pro|direct pro)$/.test(note) ? 'Pro' : reportedPlan;
  const evidence = planConflict || conflicted || noteConflict ? '订阅资料不一致' : reported !== 'unknown' ? '订阅资料' : labelled !== 'unknown' ? '手动标记' : '没有渠道信息';
  const key: PlanFilter = plan === 'Ultra' ? 'ultra' : plan === 'Free' ? 'free' :
    plan === 'Pro' && source === 'jio' ? 'jio-pro' : plan === 'Pro' && source === 'direct' ? 'regular-pro' :
    plan === 'Pro' ? 'pro-unspecified' : 'other-plan';
  const label = key === 'other-plan' ? (plan === '未注明' ? '套餐未注明' : plan + '（其他套餐）') : planNames[key];
  return { key, source, plan, sourceLabel: names[source], evidence, label };
}
export const planNames = { 'regular-pro':'普通 Pro', 'jio-pro':'Jio Pro', free:'Free', ultra:'Ultra', 'pro-unspecified':'Pro（渠道未注明）', 'other-plan':'其他 / 套餐未注明' } as const;
export type PlanFilter = keyof typeof planNames;
export const planKeys = Object.keys(planNames) as PlanFilter[];
export function planCounts(records: DisplayRecord[]): Record<PlanFilter,number> {
  const c = {'regular-pro':0,'jio-pro':0,free:0,ultra:0,'pro-unspecified':0,'other-plan':0};
  for (const r of records) c[membership(r).key]++;
  return c;
}
export function explicitG4(models?: readonly {name?:string; display_name?:string; displayName?:string}[] | null): boolean {
  // A different family (e.g. Claude Opus), a historical quota bucket or billing tier proves no G4 availability.
  return (models || []).some(m => {
    const fields = [m.name, m.display_name, m.displayName].filter((v): v is string => typeof v === 'string');
    return !fields.some(v => /disabled|unavailable|tiered|sonar/i.test(v)) &&
      fields.some(v => /(?:^|[^a-z0-9])(?:gemini[\s._-]*4(?![\d.])|g4)(?:$|[^a-z0-9])/i.test(v));
  });
}
export const membershipCss = `
.member-hero{border:1px solid var(--vscode-panel-border,#384558);border-radius:12px;padding:18px 22px;margin-bottom:16px;background:var(--vscode-editorWidget-background,#17202d);color:var(--vscode-foreground,#e5edf5)}
.member-head{display:flex;align-items:baseline;justify-content:space-between;gap:12px;flex-wrap:wrap}.member-overline{font-size:11px;font-weight:650;letter-spacing:.09em;color:var(--vscode-descriptionForeground,#9ca9b7)}
.member-head h2{font-size:19px;margin:4px 0 10px;letter-spacing:-.025em;font-weight:650}.member-selected,.member-note{font-size:12px;color:var(--vscode-descriptionForeground,#9ca9b7)}
.member-counts{display:grid;grid-template-columns:repeat(auto-fit,minmax(115px,1fr));gap:8px}.member-cell{color:inherit;display:flex;gap:12px;align-items:center;justify-content:space-between;border:1px solid var(--vscode-panel-border,#384558);padding:9px 12px;border-radius:6px}.member-cell strong{font-size:20px;font-variant-numeric:tabular-nums}.member-cell span:before,.member-tag:before{content:"";display:inline-block;width:7px;height:7px;border-radius:50%;background:var(--member-dot,#8996a6);margin-right:7px}.member-ultra{--member-dot:var(--vscode-charts-yellow,#e9bf63)}.member-free{--member-dot:var(--vscode-charts-green,#75ae8c)}.member-jio-pro,.member-jio{--member-dot:var(--vscode-charts-purple,#ae8ce3)}.member-regular-pro,.member-direct{--member-dot:var(--vscode-charts-blue,#64b0ed)}.member-pro-unspecified{--member-dot:var(--vscode-charts-orange,#d49a69)}.member-note{margin:10px 0 0}.member-tag{display:inline-block;padding:2px 7px;border-radius:4px;border:1px solid var(--vscode-panel-border,#384558);font-size:11px;color:var(--vscode-foreground,#e5edf5)}
@media(max-width:580px){.member-counts{grid-template-columns:1fr}.member-cell{padding:5px 10px}.member-hero{padding:12px}.member-head{display:block}}
`;
export function renderMembershipOverview(records: DisplayRecord[], current?: DisplayRecord | null) {
  const counts = planCounts(records);
  const selected = current ? membership(current) : null;
  return '<section class="member-hero" aria-label="会员套餐"><div class="member-head"><div><div class="member-overline">SUBSCRIPTIONS</div><h2>会员套餐</h2></div>' + (selected ? '<div class="member-selected">当前：' + selected.label + '</div>' : '') + '</div><div class="member-counts">' +
    planKeys.filter(k=>(k!=='other-plan' && k!=='pro-unspecified')||counts[k]>0).map(k=>'<div class="member-cell member-'+k+'"><span>'+planNames[k]+'</span><strong>'+counts[k]+'</strong></div>').join('') +
    '</div><p class="member-note">已确认是 Pro、但资料没注明渠道的账号单列，不算其他套餐。普通 Pro 和 Jio Pro 只按明确订阅来源区分，模型和配额不决定套餐。</p></section>';
}
