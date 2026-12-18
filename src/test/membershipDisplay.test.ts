import * as assert from 'assert';
import {membership, hintFromStatus, renderMembershipOverview} from '../membershipDisplay';
const raw=(p:string)=>({quota:{subscription_tier:p}});
const cases:[string,string][]=[
  ['Google AI Pro','unknown'], ['Google AI Pro (Jio)','jio'],['Jio会员','jio'],['official-jio-not-confirmed','unknown'],['Non-Jio Pro','unknown'],['SuperJioPro','unknown'],
  ['Pro direct subscription','direct'],['Billed by Google','unknown'],['Google AI Pro 官方直购','direct'],['标准 Pro','unknown'],['','unknown'],['Starter','unknown'],['Ultra','unknown']];
for(const [p,expected] of cases) assert.strictEqual(membership(raw(p)).source,expected,p);
for(const note of ['[Jio]','JIO','jio pro']) assert.strictEqual(membership({...raw('Google AI Pro'),custom_label:note}).evidence,'手动标记');
for(const note of ['[直购]','直购 Pro','直接订阅'])assert.strictEqual(membership({...raw('Google AI Pro'),custom_label:note}).source,'direct');
for(const note of ['不是 [Jio]','普通 Pro','Jio?','[Jio] [直购]'])assert.strictEqual(membership({...raw('Pro'),custom_label:note}).source,'unknown');
const h=(id:string,name:string,planName:string)=>hintFromStatus({userStatus:{userTier:{id,name}},planInfo:{planName}});
assert.strictEqual(membership({...raw('Pro'),membershipDisplay:h('pro-tier','Google AI Pro','Jio Pro')}).label,'Pro · Jio 联名');
assert.strictEqual(membership({...raw('Pro'),custom_label:'[直购]',membershipDisplay:h('Pro','Jio Pro','Pro direct subscription')}).source,'unknown');
assert.strictEqual(membership({...raw('Pro'),membershipDisplay:h('pro','Plus','')}).plan,'未注明');
assert.strictEqual(membership({...raw('Pro'),custom_label:'[直购]',membershipDisplay:h('Pro','Jio Pro','')}).source,'jio');
const html=renderMembershipOverview([raw('Pro'),raw('Pro direct subscription'),raw('Jio Pro'),raw('')]);
for(const [name,n] of [['jio',1],['direct',1],['unknown',2]]) assert.ok(new RegExp('member-'+name+'"><span>[^<]+</span><strong>'+n+'</strong>').test(html));
console.log('Membership source, tier, conflict, manual evidence and exclusive counts: PASS');
