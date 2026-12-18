'use strict';
// The installable extension reads only its own user-level configuration.
const {membership, membershipCss, renderMembershipOverview} = require('./membershipDisplay.js');
function esc(x){return String(x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));}
function entries(x) {
  if(!Array.isArray(x)) return [];
  return x.slice(0,500).filter(v=>v && typeof v === 'object').map((v,i)=>({
    label:typeof v.label==='string' && v.label.trim()?v.label.trim().slice(0,80):'记录 '+(i+1),
    custom_label:v.channel==='Jio'?'[Jio]':v.channel==='直购'?'[直购]':'',
    quota:{subscription_tier:typeof v.plan==='string'?v.plan.slice(0,150):''}
  }));
}
function page(config){
  const rows=entries(config);
  const table=rows.length?'<div class="list">'+rows.map(row=>{const m=membership(row);return '<article><div class="who">'+esc(row.label)+'</div><div>'+esc(m.plan)+'</div><div><span class="member-tag member-'+m.source+'">'+m.sourceLabel+'</span><span class="evidence">'+m.evidence+'</span></div></article>';}).join('')+'</div>':'<div class="empty"><strong>还没有本地记录</strong><p>在命令面板运行「会员来源：编辑本地显示资料」，填写别名、套餐文本及已知渠道。不需要登录，也不要填写凭据。</p></div>';
  return '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src &apos;none&apos;; style-src &apos;unsafe-inline&apos;"><title>会员来源</title><style>'+membershipCss+'*{box-sizing:border-box}body{font:14px/1.5 var(--vscode-font-family,system-ui),sans-serif;color:var(--vscode-foreground,#e3eaf2);background:var(--vscode-editor-background,#101721);margin:0}main{max-width:1000px;margin:0 auto;padding:clamp(16px,4vw,50px)}header p{font-size:12px;color:var(--vscode-descriptionForeground,#9ca9b7);margin:0}h1{font-size:28px;letter-spacing:-.04em;margin:3px 0 20px}h2{font-size:17px}.list,.empty{border:1px solid var(--vscode-panel-border,#394557);border-radius:8px}.empty{padding:20px}.empty p{margin:5px 0}article{display:grid;grid-template-columns:1.3fr .6fr 1.3fr;gap:8px;padding:13px 15px;align-items:center}article+article{border-top:1px solid var(--vscode-panel-border,#394557)}.who{font-weight:600;overflow-wrap:anywhere}.evidence{font-size:11px;color:var(--vscode-descriptionForeground,#9ca9b7);margin-left:8px}@media(max-width:520px){article{grid-template-columns:1fr auto}article>div:last-child{grid-column:1/-1}}@media(forced-colors:active){.member-cell,.member-tag{border-color:CanvasText}}</style></head><body><main><header><p>ANTIGRAVITY / 只读工作台</p><h1>订阅档案</h1></header>'+renderMembershipOverview(rows)+'<h2>本地记录</h2>'+table+'</main></body></html>';
}
function activate(ctx){
  const vscode=require('vscode');let panel;
  const refresh=()=>{if(panel)panel.webview.html=page(vscode.workspace.getConfiguration('membershipLens').inspect('records')?.globalValue);};
  ctx.subscriptions.push(vscode.commands.registerCommand('membershipLens.show',()=>{
    if(panel){panel.reveal();return;}
    panel=vscode.window.createWebviewPanel('membershipLens.viewer','会员来源',vscode.ViewColumn.Active,{enableScripts:false,localResourceRoots:[]});
    panel.onDidDispose(()=>panel=undefined);refresh();
  }),vscode.workspace.onDidChangeConfiguration(e=>{if(e.affectsConfiguration('membershipLens.records'))refresh();}),vscode.commands.registerCommand('membershipLens.configure',()=>vscode.commands.executeCommand('workbench.action.openSettings','@id:membershipLens.records')));
}
module.exports={activate,page};
