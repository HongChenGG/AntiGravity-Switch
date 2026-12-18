import * as assert from 'assert';
import {membership, hintFromStatus, renderMembershipOverview, explicitG4, planCounts} from '../membershipDisplay';
const raw=(p:string)=>({quota:{subscription_tier:p}});
const cases:[string,string][]=[
  ['Google AI Pro','unknown'], ['Google AI Pro (Jio)','jio'],['Jio会员','jio'],['official-jio-not-confirmed','unknown'],['Non-Jio Pro','unknown'],['SuperJioPro','unknown'],
  ['Pro direct subscription','direct'],['Billed by Google','unknown'],['Google AI Pro 官方直购','direct'],['标准 Pro','unknown'],['','unknown'],['Starter','unknown'],['Ultra','unknown']];
for(const [p,expected] of cases) assert.strictEqual(membership(raw(p)).source,expected,p);
for(const note of ['[Jio]','JIO','jio pro']) assert.strictEqual(membership({...raw('Google AI Pro'),custom_label:note}).evidence,'手动标记');
for(const note of ['[直购]','直购 Pro','直接订阅'])assert.strictEqual(membership({...raw('Google AI Pro'),custom_label:note}).source,'direct');
for(const note of ['不是 [Jio]','Jio?','[Jio] [直购]'])assert.strictEqual(membership({...raw('Pro'),custom_label:note}).source,'unknown');
const h=(id:string,name:string,planName:string)=>hintFromStatus({userStatus:{userTier:{id,name}},planInfo:{planName}});
assert.strictEqual(membership({...raw('Pro'),membershipDisplay:h('pro-tier','Google AI Pro','Jio Pro')}).label,'Jio Pro');
assert.strictEqual(membership({...raw('Pro'),custom_label:'[直购]',membershipDisplay:h('Pro','Jio Pro','Pro direct subscription')}).source,'unknown');
assert.strictEqual(membership({...raw('Pro'),membershipDisplay:h('pro','Plus','')}).plan,'未注明');
assert.strictEqual(membership({...raw('Pro'),custom_label:'[直购]',membershipDisplay:h('Pro','Jio Pro','')}).source,'unknown');
const html=renderMembershipOverview([raw('Pro'),raw('Pro direct subscription'),raw('Jio Pro'),raw('')]);
for(const [name,n] of [['jio-pro',1],['regular-pro',1],['unconfirmed',2],['free',0],['ultra',0]]) assert.ok(new RegExp('member-'+name+'"><span>[^<]+</span><strong>'+n+'</strong>').test(html));
console.log('Membership source, tier, conflict, manual evidence and exclusive counts: PASS');

for(const [title,key] of [['g1-pro-tier','unconfirmed'],['ordinary-proxy','unconfirmed'],['Free','free'],['Antigravity Starter Quota','free'],['GDP_HELIUM','ultra'],['GOOGLE_ONE_HELIUM','ultra'],['jioPro','jio-pro'],['普通Pro','regular-pro'],['Google AI Plus','unconfirmed'],['Pro / Ultra','unconfirmed']]) assert.strictEqual(membership(raw(title)).key,key,title);
assert.strictEqual(membership({quota:{subscription_tier:'Ultra',raw_tier:'free-tier'}}).key,'unconfirmed');
assert.strictEqual(membership({quota:{subscription_tier:'Pro / Ultra',raw_tier:'ultra'}}).key,'unconfirmed');
assert.strictEqual(membership({...raw('Pro'), custom_label:'普通 Pro'}).key,'regular-pro');
assert.strictEqual(explicitG4([{name:'gemini-4-disabled', display_name:'Gemini 4'}]),false);
assert.strictEqual(explicitG4([{name:'claude-opus-5-5'}]),false);
assert.strictEqual(explicitG4([{name:'gemini-4-hydrogen'}]),true);
assert.strictEqual(Object.values(planCounts([raw('Pro'),raw('Jio Pro'),raw('Ultra'),raw('Starter')])).reduce((a,b)=>a+b,0),4);

assert.strictEqual(membership(raw('free-tier')).key,'unconfirmed');
assert.strictEqual(membership({...raw('free-tier'), membershipDisplay:h('free-tier','','')}).key,'free');
assert.strictEqual(membership({quota:{subscription_tier:'free-tier',raw_tier:'g1-pro-tier'}}).plan,'Pro');
