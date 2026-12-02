(()=>{
'use strict';

/* ============ 图标（内联 SVG，参考 Lucide，ISC 许可） ============ */
const ICONS={
  palette:'<circle cx="13.5" cy="6.5" r=".8" fill="currentColor"/><circle cx="17.5" cy="10.5" r=".8" fill="currentColor"/><circle cx="8.5" cy="7.5" r=".8" fill="currentColor"/><circle cx="6.5" cy="12.5" r=".8" fill="currentColor"/><path d="M12 2C6.5 2 2 6.5 2 12s4.5 10 10 10c.93 0 1.65-.75 1.65-1.69 0-.44-.18-.84-.44-1.12-.29-.29-.44-.65-.44-1.13a1.64 1.64 0 0 1 1.67-1.66h2c3.05 0 5.55-2.5 5.55-5.55C21.96 6.01 17.46 2 12 2z"/>',
  sidebar:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M9 4v16"/>',
  topbar:'<rect x="3" y="4" width="18" height="16" rx="3"/><path d="M3 9h18"/>',
  menu:'<path d="M4 7h16M4 12h16M4 17h16"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  home:'<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
  key:'<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/>',
  pot:'<path d="M2 12h20"/><path d="M20 12v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2v-8"/><path d="m4 8 16-4"/><path d="m8.86 6.78-.45-1.81a2 2 0 0 1 1.45-2.43l1.94-.48a2 2 0 0 1 2.43 1.46l.45 1.8"/>',
  terminal:'<path d="m4 17 6-6-6-6"/><path d="M12 19h8"/>',
  activity:'<path d="M22 12h-4l-3 9L9 3l-3 9H2"/>',
  user:'<circle cx="12" cy="8" r="5"/><path d="M20 21a8 8 0 0 0-16 0"/>',
  users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
  plus:'<path d="M5 12h14"/><path d="M12 5v14"/>',
  x:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check:'<path d="M20 6 9 17l-5-5"/>',
  copy:'<rect width="14" height="14" x="8" y="8" rx="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  shield:'<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"/>',
  lock:'<rect width="18" height="11" x="3" y="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  upload:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m17 8-5-5-5 5"/><path d="M12 3v12"/>',
  chev:'<path d="m6 9 6 6 6-6"/>',
  sliders:'<path d="M4 21v-7"/><path d="M4 10V3"/><path d="M12 21v-9"/><path d="M12 8V3"/><path d="M20 21v-5"/><path d="M20 12V3"/><path d="M2 14h4"/><path d="M10 8h4"/><path d="M18 16h4"/>',
  layers:'<path d="m12 2 9 5-9 5-9-5z"/><path d="m3 12 9 5 9-5"/><path d="m3 17 9 5 9-5"/>',
  ext:'<path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
  alert:'<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  refresh:'<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  arrow:'<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
  trash:'<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/>',
  heart:'<path d="M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z"/>',
  logout:'<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  wifi:'<path d="M12 20h.01"/><path d="M2 8.82a15 15 0 0 1 20 0"/><path d="M5 12.86a10 10 0 0 1 14 0"/><path d="M8.5 16.43a5 5 0 0 1 7 0"/>',
  chart:'<path d="M3 3v18h18"/><path d="M18 17V9"/><path d="M13 17V5"/><path d="M8 17v-3"/>',
  globe:'<circle cx="12" cy="12" r="10"/><path d="M2 12h20"/><path d="M12 2a15.3 15.3 0 0 1 0 20 15.3 15.3 0 0 1 0-20"/>',
  bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  search:'<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  info:'<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  download:'<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  play:'<path d="M6 4l14 8-14 8z"/>',
  spark:'<path d="M12 3l1.9 5.6L19.5 10.5l-5.6 1.9L12 18l-1.9-5.6L4.5 10.5l5.6-1.9z"/><path d="M19 3v4M17 5h4"/>',
  window:'<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 9h20"/><path d="M6 6.5h.01M9 6.5h.01"/>',
  dice:'<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8.5" cy="8.5" r="1.1"/><circle cx="15.5" cy="8.5" r="1.1"/><circle cx="12" cy="12" r="1.1"/><circle cx="8.5" cy="15.5" r="1.1"/><circle cx="15.5" cy="15.5" r="1.1"/>',
  pen:'<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  power:'<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
  help:'<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  cloud:'<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"/>',
};
const DISCORD='<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M20.32 4.37a19.8 19.8 0 0 0-4.89-1.52.07.07 0 0 0-.08.04c-.21.38-.44.87-.6 1.25a18.3 18.3 0 0 0-5.49 0 12.6 12.6 0 0 0-.62-1.25.08.08 0 0 0-.08-.04 19.7 19.7 0 0 0-4.88 1.52.07.07 0 0 0-.03.03C.53 9.05-.32 13.58.1 18.06a.08.08 0 0 0 .03.05 19.9 19.9 0 0 0 5.99 3.03.08.08 0 0 0 .09-.03c.46-.63.87-1.3 1.22-1.99a.08.08 0 0 0-.04-.1 13.1 13.1 0 0 1-1.87-.9.08.08 0 0 1-.01-.12l.37-.3a.07.07 0 0 1 .08-.01c3.93 1.8 8.18 1.8 12.06 0a.07.07 0 0 1 .08 0l.37.3a.08.08 0 0 1 0 .13c-.6.35-1.22.65-1.88.9a.08.08 0 0 0-.04.1c.36.7.77 1.36 1.23 1.99a.08.08 0 0 0 .08.03 19.8 19.8 0 0 0 6-3.03.08.08 0 0 0 .03-.05c.5-5.18-.84-9.68-3.55-13.66a.06.06 0 0 0-.03-.03ZM8.02 15.33c-1.18 0-2.16-1.08-2.16-2.42 0-1.33.96-2.42 2.16-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.96 2.42-2.16 2.42Zm7.97 0c-1.18 0-2.15-1.08-2.15-2.42 0-1.33.95-2.42 2.15-2.42 1.21 0 2.18 1.1 2.16 2.42 0 1.34-.94 2.42-2.16 2.42Z"/></svg>';
const ic=n=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]||''}</svg>`;

/* ============ 工具 ============ */
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const $=(s,r=document)=>r.querySelector(s);
const $$=(s,r=document)=>[...r.querySelectorAll(s)];
const POOL={private:'小锅饭',shared:'已停用',aistudio2:'AI Studio',vertex:'Vertex AI',external:'嫖一点'};
const poolTag=p=>`<span class="pool ${p}">${ic(p==='private'?'lock':p==='aistudio2'?'spark':p==='vertex'?'cloud':p==='external'?'pot':'users')}${POOL[p]||p}</span>`;
const level=q=>q>=40?'':q>=15?'mid':'low';
const pad=n=>String(n).padStart(2,'0');
function hms(ts){const d=new Date(ts);return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;}
function mdhm(ts){const d=new Date(ts);return `${pad(d.getMonth()+1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;}
function ago(ts){if(!ts)return '—';const s=Math.max(0,(Date.now()-ts)/1000);if(s<60)return '刚刚';if(s<3600)return Math.floor(s/60)+' 分钟前';if(s<86400)return Math.floor(s/3600)+' 小时前';return Math.floor(s/86400)+' 天前';}
function until(iso){if(!iso)return '—';const s=(Date.parse(iso)-Date.now())/1000;if(!(s>0))return '0m';const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60);return d?`${d}d ${h}h`:h?`${h}h ${m}m`:`${m}m`;}
function tierName(t){if(!t)return '';const x=t.toLowerCase();if(x.includes('ultra'))return 'Ultra';if(x.includes('pro'))return 'Pro';return 'Free';}
const ULTRA_GEM='<svg class="gem" viewBox="0 0 24 24" aria-hidden="true"><path d="M6.5 3h11l4.5 6-10 12L2 9z" fill="currentColor" opacity=".35"/><path d="M6.5 3h11l4.5 6-10 12L2 9zM2 9h20M9 3l3 6 3-6M12 21 9 9m6 0-3 12" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>';
function tierTag(t,extra=''){if(!t)return '';const k=t.toLowerCase();return `<span class="tier ${esc(k)}">${k==='ultra'?ULTRA_GEM:''}${esc(t)}${extra}</span>`;}
function fmtTok(n){return tk(n);}
const RESULT={ok:['good','成功'],quota:['warn','额度不足'],no_account:['warn','无可用账号'],no_model:['warn','模型不支持'],upstream:['bad','上游错误'],blocked:['bad','已拦截'],rate_limited:['warn','限流'],daily_limit:['warn','次数用完'],input_limit:['warn','输入过限'],client:['warn','请求错误']};
const ROT=[['cache','缓存优先','同一会话尽量留在同一个号上，号短暂不可用时临时借用别的号，恢复后回来'],['balance','平衡轮换','同一会话固定一个号，号不可用就换一个并固定下来'],['performance','性能优先','每次请求都换最久没用的号，不固定']];
const ERR={
  state:'登录已过期，请重试',denied:'已取消授权',not_in_guild:'不在指定的 Discord 服务器',missing_role:'缺少所需的身份组',disabled:'账号已停用',
  discord_not_configured:'登录尚未配置',bad_credentials:'用户名或密码错误',too_many_attempts:'尝试次数过多，请稍后再试',invalid_username:'用户名需 3–32 位字母、数字或 _ . -',weak_password:'密码至少 8 位',username_taken:'用户名已存在',discord_api:'Discord 暂时无法连接',invalid_url:'地址无效，需以 http:// 或 https:// 开头',invalid_key:'填 API Key',token:'Discord 授权失败',user:'无法读取 Discord 账号',code:'Discord 授权失败',
};

/* ============ 状态 ============ */
let cfg={},me=null,page='home';
let D={};               // 页面数据
let ui={admTab:(()=>{try{return localStorage.getItem('agy-admtab')||'ov'}catch(e){return 'ov'}})(),st:{view:'overview',range:'7d',scope:''},logView:'mine',addTab:'oauth',ais2Tab:'json',vtxTab:'sa',vtxLoc:'global',exitKind:'all',exitQ:'',tr:{page:1,size:50,q:'',account:'',user:'',family:'',pool:'',err:false,auto:false}};
let flow=null;          // 添加凭证流程
let lastFocus=null;
/* 管理员切到普通用户视角看界面（只影响自己这个浏览器） */
const viewAsUser=()=>{try{return localStorage.getItem('agy-viewas')==='user';}catch(e){return false;}};
async function toggleViewAs(){
  try{viewAsUser()?localStorage.removeItem('agy-viewas'):localStorage.setItem('agy-viewas','user');}catch(e){}
  me=await api('GET','api/me');page='home';await load('home');
}
const viewAsBtn=()=>me?.realRole==='admin'?`<button class="btn sm ${me.role==='admin'?'ghost':'view-user'}" data-act="viewas" title="切换管理员 / 普通用户界面">${ic(me.role==='admin'?'shield':'user')}${me.role==='admin'?'管理员':'用户视角'}</button>`:'';

async function api(method,path,body,raw){
  const opt={method,headers:{},credentials:'same-origin'};
  if(method!=='GET')opt.headers['X-Portal-CSRF']='1';
  if(viewAsUser())opt.headers['X-View-As']='user';
  if(raw!==undefined){opt.body=raw;opt.headers['Content-Type']='application/octet-stream';}
  else if(body!==undefined){opt.body=JSON.stringify(body);opt.headers['Content-Type']='application/json';}
  const r=await fetch(path,opt);
  let d=null;try{d=await r.json();}catch(e){}
  if(r.status===401&&path!=='api/me'){me=null;render();}
  if(!r.ok){const e=new Error(d?.error||('http_'+r.status));e.code=d?.error;e.detail=d?.message;e.status=r.status;throw e;}
  return d;
}
const fail=e=>toast(errText(e),true);
function errText(e){
  const m={duplicate:'账号已存在',proxy_in_use:'出口已被占用',invalid_proxy:'代理地址无效',invalid_sa:'不是有效的 GCP 服务账号 JSON',invalid_location:'无效的 Vertex 区域',invalid_key:'API Key 格式无效',invalid_budget:'预算上限需为 0（不限）或 0.1~100000 美元',vertex_disabled:'Vertex AI 池未开启',too_many:'数量已达上限',too_soon:'刷新太频繁',too_many_keys:'密钥数量已达上限',cannot_change_self:'不能停用或修改当前登录账号',not_password_user:'该用户未开启账号密码登录',aistudio_disabled:'AI Studio 池未开启',agm_disabled:'小锅饭未开启',
    callback_rejected:'回调地址无效',state_mismatch:'回调地址与授权链接不匹配',invalid_callback:'回调地址无效',too_many_pending:'进行中的授权太多',
    agm_unreachable:'后端暂时不可用',agm_slot_error:'专属实例启动失败',cpa_unreachable:'后端暂时不可用',invalid_zip:'ZIP 无法读取',empty_zip:'ZIP 里没有 JSON',csrf:'请求被拒绝',forbidden:'没有权限',invalid_url:'链接需以 http:// 或 https:// 开头',invalid_channel_id:'频道 ID 应为数字',invalid_public_key:'Public Key 应为 64 位十六进制',invalid_daily_hour:'日报时间无效',bad_token:'Bot Token 无效',endpoint_rejected:'Discord 没有接受这个地址，确认站点地址能从外网打开',no_public_url:'先在「Discord 登录」里填站点地址',bot_post_failed:'发送失败：确认机器人能在这个频道发言',discord_api:'Discord 暂时无法连接'};
  if(e?.detail&&e.detail!==e.code&&!String(e.code||'').startsWith('cpa_')&&!String(e.code||'').startsWith('agm_'))return e.detail;
  return m[e?.code]||m[e?.message]||ERR[e?.code]||ERR[e?.message]||'操作失败';
}

/* ============ 额度片段（动态共享桶圆环版） ============ */
/* 重置时间已过的窗口按已恢复显示 */
const live=b=>b&&b.reset&&Date.parse(b.reset)<=Date.now()?{...b,frac:1,reset:null}:b;
const winP=b=>{b=live(b);return b?{p:Math.round(b.frac*100),r:short(b.reset)}:null;};
const TOKF=new Intl.NumberFormat('en-US',{notation:'compact',maximumFractionDigits:1});
const tokS=n=>Number.isFinite(n)&&n>0?TOKF.format(n):'—';
const QIC={gemini:'icons/gemini.svg',claude:'icons/claude.svg'};
const lvq=p=>p>=40?'good':p>=15?'mid':'low';
function poolIconHtml(icon){
  if(icon==='openai')return `<img class="lt" src="icons/openai.svg" alt=""><img class="dk" src="icons/openai-dark.svg" alt="">`;
  if(QIC[icon])return `<img src="${QIC[icon]}" alt="">`;
  return `<span class="aq-ic-svg" aria-hidden="true">${ic('spark')}</span>`;
}
function arcC(r,p){const t=`<circle class="tr" cx="22" cy="22" r="${r}"/>`;return p>0?t+`<circle class="${lvq(p)}" cx="22" cy="22" r="${r}" pathLength="100" stroke-dasharray="${p} 100"/>`:t;}
function qLine(lab,b){const x=winP(b);return `<div class="aq-ln"><span class="w">${lab}</span><b class="${x?lvq(x.p):'na'}" title="剩余额度">${x?`${x.p}<small>%</small>`:'—'}</b><span class="t" title="${lab} 重置时间">${x?'↻ '+esc(x.r||'—'):''}</span></div>`;}
/** 提取账号的动态共享配额桶列表（优先使用上游动态 pools，旧缓存回退 fams） */
function quotaPools(a){
  const q=a?.quota;if(!q)return [];
  if(Array.isArray(q.pools)&&q.pools.length)return q.pools;
  const F=q.fams||{},out=[];
  if(F.gemini)out.push({key:'gemini',label:'Gemini Models',icon:'gemini',h5:F.gemini.h5,week:F.gemini.week,models:[],desc:null});
  if(F.claude)out.push({key:'claude',label:`Claude ${q.claude55?'5.5':'4.6'} / GPT`,icon:'claude',h5:F.claude.h5,week:F.claude.week,models:[],desc:null});
  if(F.argon)out.push({key:'argon',label:'Gemini 4 Argon',icon:'gemini',h5:F.argon.h5,week:F.argon.week,models:['Gemini 4 Argon'],desc:null});
  return out;
}
/* 一个上游共享桶一格：外圈 5H，内圈 7D；点击数字徽标可查看该桶共享的全部实时模型 */
function gauge(p,used,accId){
  const img=poolIconHtml(p.icon);
  const ws=[p.h5,p.week].map(winP).filter(Boolean);
  const ms=Array.isArray(p.models)?p.models:[];
  const tip=ms.length?`${p.label}（共享 ${ms.length} 个模型：${ms.join('、')}）`:p.label;
  const hasInfo=ms.length>0||!!p.desc;
  const badge=hasInfo&&accId?`<button type="button" class="aq-mbadge" data-act="qpool:${esc(p.key)}" data-acc="${esc(accId)}" title="${esc(tip)}" aria-label="查看 ${esc(p.label)} 共享模型">${ms.length||'?'}</button>`:'';
  return `<div class="aq-q"><div class="aq-ring ${ws.length>1?'':'one'}"><svg aria-hidden="true" viewBox="0 0 44 44">${(ws.length?ws:[{p:0}]).map((x,i)=>arcC(i?13.6:19,x.p)).join('')}</svg>${img}</div>
    <div class="aq-qb"><div class="aq-qn-row"><span class="aq-qn" title="${esc(tip)}">${esc(p.label)}</span>${badge}</div><div class="aq-windows">${qLine('5H',p.h5)}${qLine('7D',p.week)}</div>
    <div class="aq-ln usage"><span class="w">已用</span><span class="amounts" title="依次为 5H 和 7D 已用量">${tokS(used?.h5)} / ${tokS(used?.week)}</span></div></div></div>`;
}
function quotaPoolDialog(p,sub,isDash){
  const ms=Array.isArray(p.models)?p.models:[];
  const statsHtml=isDash
    ?`<div class="qpool-stats">
        <div class="qpool-st"><span>有额度号</span><b>${p.withQuota} / ${p.total}</b></div>
        <div class="qpool-st"><span>5H 均值</span><b class="${p.h5==null?'na':lvq(Math.round(p.h5*100))}">${p.h5==null?'—':Math.round(p.h5*100)+'%'}</b></div>
        <div class="qpool-st"><span>7D 均值</span><b class="${p.week==null?'na':lvq(Math.round(p.week*100))}">${p.week==null?'—':Math.round(p.week*100)+'%'}</b></div>
      </div>`
    :`<div class="qpool-stats">${[['5H 窗口',winP(p.h5)],['7D 窗口',winP(p.week)]].map(([lab,x])=>`<div class="qpool-st"><span>${lab}</span><b class="${x?lvq(x.p):'na'}">${x?`${x.p}%`:'—'}</b>${x?.r?`<small>↻ ${esc(x.r)}</small>`:''}</div>`).join('')}</div>`;
  const tags=ms.length?`<div class="qpool-tags">${ms.map(m=>`<span class="qpool-tag">${esc(m)}</span>`).join('')}</div>`:`<p class="faint mt-s">暂无模型明细，点击「刷新额度」同步上游最新数据</p>`;
  const desc=p.desc?`<div class="qpool-desc"><b>上游分组说明</b><p>${esc(p.desc)}</p></div>`:'';
  openDialog(esc(p.label),esc(sub||'共享配额桶'),`${statsHtml}<div class="qpool-sec"><h3>共享此额度的模型${ms.length?`（${ms.length}）`:''}</h3>${tags}</div>${desc}`,`<button class="btn primary" data-act="close">知道了</button>`);
}
function elapsedSince(ts){
  if(!ts)return '';
  const m=Math.max(0,Math.floor((Date.now()-ts)/6e4));
  if(m<60)return m+'m';
  const h=Math.floor(m/60),rm=m%60;
  if(h<24)return h+'h'+(rm?' '+rm+'m':'');
  const d=Math.floor(h/24),rh=h%24;
  return d+'d'+(rh?' '+rh+'h':'');
}
function appealClock(ts){
  if(!ts)return '';
  const s=Math.max(0,Math.floor((Date.now()-ts)/1e3));
  const d=Math.floor(s/86400),h=Math.floor(s%86400/3600),m=Math.floor(s%3600/60),sec=s%60;
  const pad=n=>String(n).padStart(2,'0');
  const hms=`${pad(h)}:${pad(m)}:${pad(sec)}`;
  return d?`${d}天 ${hms}`:hms;
}
const isAppealReleased=a=>!!(a?.appealReleasedAt&&!a?.active);
const isAppealingGuilty=a=>!!(a?.appealedAt&&!a?.appealReleasedAt&&!a?.active);
function appealDurTxt(fromTs,toTs){
  if(!fromTs||!toTs||toTs<fromTs)return '';
  const mins=Math.max(1,Math.round((toTs-fromTs)/6e4));
  const d=Math.floor(mins/1440),h=Math.floor(mins%1440/60),m=mins%60;
  if(d)return h?`${d}天 ${h}小时`:`${d}天`;
  if(h)return m?`${h}小时 ${m}分钟`:`${h}小时`;
  return `${m}分钟`;
}
function nextProbeShort(ts){
  if(!ts)return '';
  const ms=ts-Date.now();
  if(ms<=60e3)return '即将';
  const mins=Math.ceil(ms/6e4),d=Math.floor(mins/1440),h=Math.floor(mins%1440/60),m=mins%60;
  if(d)return `约 ${d}天${h?`${h}时`:''}后`;
  if(h)return `约 ${h}小时${m?`${m}分`:''}后`;
  return `约 ${m}分钟后`;
}
function appealProbeHint(a){
  const next=a.appealNextProbeAt?nextProbeShort(a.appealNextProbeAt):'';
  if(a.appealCheckErr&&a.appealCheckedAt){
    return `上次探狱失败（${ago(a.appealCheckedAt)}）${next?` · ${next}重试`:''}`;
  }
  if(a.appealCheckedAt){
    return `上次探狱 ${ago(a.appealCheckedAt)}（仍在关禁闭）${next?` · ${next}复探`:''}`;
  }
  if(a.appealNextProbeAt&&a.appealNextProbeAt>Date.now()){
    return `冷静装死中 · ${next}首次自动探狱`;
  }
  return '等待低频自动探狱';
}
const isAppealUrl=u=>/forms\.gle|docs\.google\.com\/forms/i.test(String(u||''));
const apKindLab=ap=>(ap?.kind==='appeal'||isAppealUrl(ap?.url))?'申诉':'验证';
const apBtns=(id,ap,a)=>{
  const lab=apKindLab(ap);
  const guilty=isAppealingGuilty(a),rel=isAppealReleased(a);
  const showMark=!!(a?.forbidden&&!guilty&&!rel);
  const showAuto=!!(ap?.url&&cfg.autologinEnabled&&!guilty&&!rel);
  return `<span class="aob-btns">${guilty?`<button type="button" class="aob-probe" data-act="appealprobe:${esc(id)}">探一下</button>`:''}${showMark?`<button type="button" class="aob-guilty" data-act="appealmark:${esc(id)}" title="我已手动提交申诉，加入认罪蹲审池自动低频探狱并在解封后报喜">已认罪</button>`:''}<button type="button" data-act="reason:${esc(id)}">查看原因</button>${showAuto?`<button type="button" class="aob-auto" data-act="appealauto:${esc(id)}">自动申诉</button>`:''}${ap?.url?`<a href="${esc(ap.url)}" target="_blank" rel="noopener noreferrer">${lab}</a>${cfg.browserEnabled?`<button type="button" class="aob-br" data-act="bropen:${esc(id)}" title="内置浏览器打开${lab}" aria-label="内置浏览器打开${lab}">${ic('window')}</button>`:''}`:''}</span>`;
};
function quotaBlock(a,cls=''){
  const q=a.quota;
  if(isAppealReleased(a)){
    const dur=appealDurTxt(a.appealedAt,a.appealReleasedAt);
    const pools=quotaPools(a);
    const qNote=pools.length?` · 配额已恢复（${pools.length} 组）`:' · 配额已恢复';
    return `<div class="aq-ban released"><div class="aq-ban-l"><span class="aq-ban-ico released" aria-hidden="true">🎉</span><div class="aq-ban-txt"><span class="aq-released-title"><span class="aq-released-word">【已解封放出</span><span class="aq-guilty-emoji" aria-hidden="true">🎉</span><span class="aq-released-word">】</span></span><span class="aq-ban-sub aq-released-sub">${dur?`蹲审 <b>${esc(dur)}</b> 后刑满释放`:'已检测到解封放出'} · 已保持关闭待回池${esc(qNote)}</span></div></div><span class="aob-btns"><button type="button" class="aob-enable" data-act="toggle:${esc(a.id)}">启用回池</button><button type="button" data-act="detail:${esc(a.id)}">查看详情</button></span></div>`;
  }
  if(isAppealingGuilty(a)){
    return `<div class="aq-ban appealing guilty"><div class="aq-ban-l"><span class="aq-ban-ico guilty" aria-hidden="true">😭</span><div class="aq-ban-txt"><span class="aq-guilty-title"><span class="aq-guilty-word">【已认罪</span><span class="aq-guilty-emoji" aria-hidden="true">😭</span><span class="aq-guilty-word">】</span></span><span class="aq-ban-sub aq-guilty-sub">已老实关号蹲审 · 计时 <b class="aq-guilty-clock" data-appeal-at="${a.appealedAt}" data-appeal-fmt="clock">${appealClock(a.appealedAt)}</b></span><span class="aq-ban-sub aq-probe-meta">${esc(appealProbeHint(a))}</span></div></div>${apBtns(a.id,a.action,a)}</div>`;
  }
  if(a.forbidden)return `<div class="aq-ban"><div class="aq-ban-l"><span class="aq-ban-ico"><span class="aq-lock"></span></span><div class="aq-ban-txt"><span>账号访问受限 (HTTP 403)</span><span class="aq-ban-sub">${/TOS_VIOLATION|violation of Terms/i.test(a.forbidden)?'违反服务条款':'上游拒绝访问'}${a.autoOff?' · 已自动停用':''}</span></div></div>${apBtns(a.id,a.action,a)}</div>`;
  const pools=quotaPools(a);
  if(!q||!pools.length)return `<div class="aq-none">${a.quotaErr?'额度读取失败':'暂无模型额度遥测数据'}</div>`;
  const up=a.tokens?.pools||a.tokens?.fam||{};
  const cols=Math.min(Math.max(pools.length,1),4);
  return `<div class="aq-quota ${cls}" data-n="${pools.length}" style="--qcols:${cols}">${pools.map(p=>gauge(p,up[p.key],a.id)).join('')}</div>`;
}
/* 状态标签：不正常的点开看原因 */
function stInfo(a){
  if(isAppealReleased(a))return ['good','已解封🎉 · 待启用'];
  if(isAppealingGuilty(a))return ['warn','已认罪😭 · '+appealClock(a.appealedAt)];
  if(a.problem)return ['bad',a.forbidden?'403 异常':a.problem.label];
  if(a.state==='error')return ['bad',a.forbidden?'403 异常':'报错'];
  if(a.state==='cooldown')return ['warn','冷却中'];
  if(a.state==='off')return ['off',a.asleep?'休眠中':'已停用'];
  if(a.forbidden)return ['bad','403 异常'];
  return ['','正常'];
}
function stTag(a){
  const [c,t]=stInfo(a),released=isAppealReleased(a),appealing=isAppealingGuilty(a),why=released||appealing||c&&c!=='off'||a.autoOff||a.action;
  const n=modelCds(a).length,cd=n&&!c?`<button type="button" class="aq-st warn" data-act="reason:${esc(a.id)}" title="查看原因">${n} 个模型冷却</button>`:'';
  const inner=appealing?`<span data-appeal-at="${a.appealedAt}" data-appeal-fmt="tag">${esc(t)}</span>`:esc(t);
  const tip=released?`已于 ${new Date(a.appealReleasedAt).toLocaleString()} 检测到解封放出，点开启用回池`:appealing?`认罪提交于 ${new Date(a.appealedAt).toLocaleString()}，点击查看详情`:'查看原因';
  const act=released?`detail:${esc(a.id)}`:`reason:${esc(a.id)}`;
  return (why?`<button type="button" class="aq-st ${c}${appealing?' guilty':''}${released?' released':''}" data-act="${act}" title="${esc(tip)}">${inner}</button>`:`<span class="aq-st ${c}">${inner}</span>`)+cd;
}
/* 档位徽章：发光胶囊（Pro / Ultra / Free） */
function gbTag(t,tip=''){const n=tierName(t);if(!n)return '';const k=n.toLowerCase();return `<span class="gb ${esc(k)} sm"${tip?` title="${esc(tip)}"`:''}><span class="gb-aura"></span><span class="gb-pill"><span class="gb-beam"></span><span class="gb-t">${esc(n)}</span></span></span>`;}
function accTierBadge(a){return gbTag(a.tier);}
function accState(a){
  if(isAppealReleased(a))return ['good','已解封🎉 · 待启用','已于 '+new Date(a.appealReleasedAt).toLocaleString()+' 检测到解封放出，已按设置保持关闭'];
  if(isAppealingGuilty(a))return ['warn','已认罪😭 · '+appealClock(a.appealedAt),'认罪提交于 '+new Date(a.appealedAt).toLocaleString()];
  if(a.state==='off')return a.asleep?['sleep','休眠中','闲置超过 1 小时自动关闭，下次请求会自动唤醒']:['','已停用'];
  if(a.state==='cooldown')return ['warn','冷却中',[a.detail||a.reason,a.retryAt?recover(a.retryAt):''].filter(Boolean).join(' · ')];
  if(a.state==='error')return ['bad','报错',a.detail||a.reason||''];
  return ['good','正常'];
}
/* 出错 / 冷却的细节：翻译后的原因、逐模型冷却、Google 给的验证 / 申诉链接 */
function recover(iso){const ms=Date.parse(iso)-Date.now();if(!(ms>0))return '即将恢复';const n=Math.max(1,Math.ceil(ms/6e4)),d=Math.floor(n/1440),h=Math.floor(n%1440/60),m=n%60;
  return (d?`${d} 天 ${h} 小时`:h?`${h} 小时${m?` ${m} 分钟`:''}`:`${m} 分钟`)+'后恢复';}
const ACT={verify:'去验证',appeal:'去申诉'};
const modelCds=a=>(a.cooldowns||[]).filter(c=>c.scope==='model'&&c.model);
function cdList(a){
  const L=modelCds(a);if(!L.length)return '';
  return `<ul class="cdl">${L.map(c=>`<li><b class="mono" title="${esc(c.model)}">${esc(c.model)}</b><span>${esc([c.text,c.status&&!String(c.text).includes(c.status)?c.status:''].filter(Boolean).join(' · '))}</span><i>${esc(recover(c.retryAt))}</i></li>`).join('')}</ul>`;
}
function fixBtns(a){
  if(!a.action?.url)return '';
  const lab='去'+apKindLab(a.action);
  return `<span class="fix">${cfg.autologinEnabled?`<button class="btn sm primary" data-act="appealauto:${esc(a.id)}">${a.appealedAt?'再次自动申诉':'自动申诉'}</button>`:''}<a class="btn sm ${cfg.autologinEnabled?'':'primary'}" href="${esc(a.action.url)}" target="_blank" rel="noopener noreferrer">${ic('ext')}${lab}</a>${cfg.browserEnabled&&D.accounts?.some(x=>x.id===a.id)?`<button class="btn sm" data-act="bropen:${esc(a.id)}">${ic('window')}用内置浏览器打开</button>`:''}<button class="btn sm ghost icon" data-act="copyurl:${esc(a.id)}" aria-label="复制链接" title="复制链接">${ic('copy')}</button></span>`;
}
const fmtK=n=>{n=Number(n)||0;return n>=1e9?(n/1e9).toFixed(n>=1e10?0:1)+'B':n>=1e6?(n/1e6).toFixed(n>=1e7?0:1)+'M':n>=1e3?(n/1e3).toFixed(n>=1e4?0:1)+'K':String(n);};
function short(iso){if(!iso)return '';const ms=Date.parse(iso)-Date.now();if(!(ms>0))return 'now';const n=Math.ceil(ms/6e4),d=Math.floor(n/1440),h=Math.floor(n%1440/60),m=n%60;return d?`${d}d ${h}h`:h?`${h}h ${m}m`:`${m}m`;}
function dur(iso){if(!iso)return '';const ms=Date.parse(iso)-Date.now();if(!(ms>0))return '可刷新';const n=Math.max(1,Math.ceil(ms/6e4)),d=Math.floor(n/1440),h=Math.floor(n%1440/60),m=n%60;
  return (d?`${d} 天 ${h} 小时`:h?`${h} 小时 ${m} 分钟`:`${m} 分钟`)+'后刷新';}
const stateChip=a=>{const [k,t,r]=accState(a);return `<span class="chip ${k}"${r?` title="${esc(r)}"`:''}><span class="dot"></span>${t}</span>`;};

/* ============ 通用片段 ============ */
function head(title,actions=''){return `<div class="head"><div><h1>${title}</h1></div>${actions?`<div class="hstack">${actions}</div>`:''}</div>`;}
function empty(icon,title,action=''){return `<div class="empty"><div class="bubble">${ic(icon)}</div><h2>${title}</h2>${action}</div>`;}
function poolPicker(name,selected){
  const opts=[];
  if(cfg.agm!==false)opts.push(['private','lock','小锅饭']);
  if(cfg.aistudio2)opts.push(['aistudio2','spark','AI Studio']);
  if(cfg.vertex)opts.push(['vertex','cloud','Vertex AI']);
  if(cfg.externalPool)opts.push(['external','pot','嫖一点']);
  const cur=opts.some(o=>o[0]===selected)?selected:(opts[0]?.[0]||'private');
  return `<div class="pools${opts.length===3?' three':''}" role="radiogroup" aria-label="账号池">
    ${opts.map(([v,i,l])=>`<label class="pool-opt"><input type="radio" name="${name}" value="${v}" ${cur===v?'checked':''}><span class="box"><b>${ic(i)} ${l}</b></span></label>`).join('')}
  </div>`;
}
const accName=a=>a.name||a.email||'—';
const baseURL=()=>me?.baseURL&&me.baseURL!=='/v1'?me.baseURL:new URL('v1',location.href).href;

/* ============ 页面 ============ */
const PAGES=[
  ['home','home','仪表盘','仪表盘'],
  ['accounts','key','AGY小锅饭','AGY小锅饭'],
  ['aistudio2','spark','AI Studio','AI Studio'],
  ['vertex','cloud','Vertex AI','Vertex'],
  ['keys','terminal','API 密钥','API 密钥'],
  ['logs','activity','流量日志','日志'],
  ['stats','chart','Token 统计','统计'],
  ['fun','dice','游乐场','游乐场'],
  ['browser','window','浏览器','浏览器'],
  ['profile','user','个人中心','我的'],
  ['users','users','用户管理','用户'],
  ['admin','shield','管理员后台','后台'],
];
const navBtns=(full)=>navPages().map(([id,icon,long,short])=>`<button type="button" data-act="goto:${id}" aria-current="${page===id?'page':'false'}" title="${long}">${ic(icon)}<span>${full?long:short}</span></button>`).join('');
const navPages=()=>PAGES.filter(p=>p[0]==='accounts'?cfg.agm!==false:p[0]==='aistudio2'?!!cfg.aistudio2:p[0]==='vertex'?!!cfg.vertex:p[0]==='browser'?!!cfg.browserEnabled:(p[0]!=='admin'&&p[0]!=='users')||me?.role==='admin');

const LOADERS={
  home:async()=>{D.ov=await api('GET','api/overview');},
  accounts:async()=>{[D.accounts,D.exits]=await Promise.all([api('GET','api/accounts'),api('GET','api/exits').catch(()=>null)]);},
  keys:async()=>{const [keys,c]=await Promise.all([api('GET','api/keys'),api('GET','api/config').catch(()=>null)]);D.keys=keys;if(c)Object.assign(cfg,c);},
  aistudio2:async()=>{[D.ais2,D.ais2All,D.exits]=await Promise.all([api('GET','api/aistudio2'),me?.role==='admin'?api('GET','api/admin/aistudio2').catch(()=>[]):Promise.resolve(null),api('GET','api/exits').catch(()=>null)]);},
  vertex:async()=>{[D.vtx,D.vtxAll,D.exits]=await Promise.all([api('GET','api/vertex'),me?.role==='admin'?api('GET','api/admin/vertex').catch(()=>[]):Promise.resolve(null),api('GET','api/exits').catch(()=>null)]);},
  logs:async()=>{D.traffic=await api('GET','api/traffic?'+trafficQS());},
  stats:async()=>{const st=ui.st;if(!st.scope)st.scope=me.role==='admin'?'all':'mine';
    D.stats=await api('GET','api/stats?'+new URLSearchParams({range:st.range,scope:st.scope,tz:-new Date().getTimezoneOffset()}));},
  browser:async()=>{brSet(await api('GET','api/browser'));},
  profile:async()=>{},
  fun:async()=>{},
  users:async()=>{const users=await api('GET','api/admin/users');D.admin={...(D.admin||{}),users};},
  admin:async()=>{
    const [usage,users,site,extPoolRes]=await Promise.all([api('GET','api/admin/usage'),api('GET','api/admin/users'),api('GET','api/admin/site'),api('GET','api/admin/external-pool').catch(()=>({list:[],enabled:false}))]);
    cfg.externalPool=!!extPoolRes?.enabled;
    D.admin={usage,users,site,extPool:extPoolRes?.list||[],accounts:cfg.agm!==false?await api('GET','api/admin/accounts').catch(()=>[]):[],ais2:cfg.aistudio2?await api('GET','api/admin/aistudio2').catch(()=>[]):[],vertex:cfg.vertex?await api('GET','api/admin/vertex').catch(()=>[]):[],bot:await api('GET','api/admin/bot').catch(()=>null),botchat:await api('GET','api/admin/botchat').catch(()=>null),kb:await api('GET','api/admin/kb').catch(()=>[]),sw:await api('GET','api/admin/switches').catch(()=>null),stock:cfg.discord?await api('GET','api/admin/stock').catch(()=>null):null,br:cfg.browserEnabled?await api('GET','api/admin/browser').catch(()=>null):null,exits:await api('GET','api/admin/exits').catch(()=>({nodes:[],accounts:[]}))};
  },
};

/* ============ 仪表盘（照 agy-me pageDash）：普通用户看自己的凭证，管理员看全部 ============ */
const DST={ok:['good','正常'],cooldown:['warn','冷却'],banned:['bad','报错'],disabled:['','停用']};
/* 额度桶卡片：和凭证页同一套圆环（外圈 5H 平均，内圈 7D 平均），按上游真实桶动态渲染 */
function dashPoolCard(p){
  const tot=p.total||0,pc=v=>v==null?null:Math.round(v*100);
  const h=pc(p.h5),w=pc(p.week),ws=[h,w].filter(x=>x!=null);
  const ring=`<div class="aq-ring fcq-ring ${ws.length>1?'':'one'}"><svg viewBox="0 0 44 44" aria-hidden="true">${(ws.length?ws:[0]).map((x,i)=>arcC(i?13.6:19,x)).join('')}</svg>${poolIconHtml(p.icon)}</div>`;
  const ln=(lab,x)=>`<div class="aq-ln"><span class="w">${lab}</span><b class="${x==null?'na':lvq(x)}">${x==null?'—':x+'<small>%</small>'}</b></div>`;
  const back=tot&&p.withQuota<tot&&p.earliest?`<span class="fc-back" title="${esc(new Date(p.earliest).toLocaleString())}">↻ ${esc(short(p.earliest)||'即将')}</span>`:'';
  const ms=Array.isArray(p.models)?p.models:[];
  const tip=ms.length?`${p.label}（共享 ${ms.length} 个模型：${ms.join('、')}）`:p.label;
  const badge=ms.length||p.desc?`<button type="button" class="aq-mbadge" data-act="dpool:${esc(p.key)}" title="${esc(tip)}" aria-label="查看 ${esc(p.label)} 共享模型">${ms.length||'?'}</button>`:'';
  return `<section class="stat glass fcq ${tot?'':'off'}"><div class="fcq-n"><span class="fcq-t" title="${esc(tip)}">${esc(p.label)}</span>${badge}${back}</div>
    <div class="fcq-b">${ring}${tot?`<div class="fcq-m"><div class="num">${p.withQuota}<small>/ ${tot}</small></div><div class="aq-windows">${ln('5H',h)}${ln('7D',w)}</div></div>`:`<div class="fcq-m"><div class="aq-off">未开通配额</div></div>`}</div></section>`;
}
const hv=p=>p>=80?'':p>=50?'mid':'low';
/* 账号健康 + 风控点阵：一张卡 */
function healthCard(){
  const n=D.ov.dash.counts,usable=n.total-n.disabled,p=usable?Math.round(n.ok/usable*100):null,L=D.ov.dash.dots;
  const dots=L.length?`<div class="dots">${L.map(d=>{const t=esc(d.email+(d.reason?' · '+d.reason:''));return d.mine?`<button class="rdot ${d.status}" data-act="jump:${esc(d.id)}" title="${t}" aria-label="${esc(d.email)} ${DST[d.status][1]}"></button>`:`<i class="rdot ${d.status}" title="${t}"></i>`;}).join('')}</div>`:'<p class="faint">还没有凭证</p>';
  return `<section class="card glass hcard"><div class="hcard-l"><div class="fc-h">${ic('shield')}<span>AGY小锅饭健康</span></div>
    ${p==null?`<div class="num faint">—</div>`:`<div class="num">${n.ok}<small>/ ${usable}</small></div><div class="meter ${hv(p)}"><span style="width:${Math.max(p,1)}%"></span></div>`}
    <div class="legend">${['ok','cooldown','banned','disabled'].map(s=>`<span><i class="sdot ${DST[s][0]}"></i>${DST[s][1]} <b>${n[s]}</b></span>`).join('')}</div></div>
    <div class="hcard-r">${dots}</div></section>`;
}
function dashTop(){
  const X=D.ov.dash;if(!X||!X.counts?.total)return '';
  let pools=Array.isArray(X.pools)&&X.pools.length?X.pools:[];
  if(!pools.length&&X.fam){
    pools=[['gemini','Gemini Models','gemini'],['claude','Claude / GPT','claude'],['argon','Gemini 4 Argon','gemini']]
      .map(([k,label,icon])=>X.fam[k]?.total?{key:k,label,icon,models:[],desc:null,...X.fam[k]}:null).filter(Boolean);
  }
  return `${pools.length?`<div class="grid dash-pools" data-n="${pools.length}">${pools.map(dashPoolCard).join('')}</div>`:''}
  ${healthCard()}`;
}

function dashQuotaCard(Q){
  if(!Q||!Q.tiers||!Q.tiers.length||!Q.models||!Q.models.length)return '';
  const resetStr=Q.resetAt?short(new Date(Q.resetAt).toISOString()):'16:00';
  const cards=Q.models.map(m=>{
    const img=`<img src="icons/gemini.svg" alt="">`;
    if(!m.supported){
      return `<div class="aq-q off"><div class="aq-ring one"><svg aria-hidden="true" viewBox="0 0 44 44">${arcC(19,0)}</svg>${img}</div><div class="aq-qb"><div class="aq-qn" title="${esc(m.model)}">${esc(m.model)}</div><div class="aq-off">当前等级不可用</div></div></div>`;
    }
    if(m.unknown){
      return `<div class="aq-q"><div class="aq-ring one"><svg aria-hidden="true" viewBox="0 0 44 44">${arcC(19,100)}</svg>${img}</div><div class="aq-qb"><div class="aq-qn" title="${esc(m.model)}">${esc(m.model)}</div><div class="aq-windows"><div class="aq-ln"><span class="w">次数</span><b class="na">未知</b><span class="t">已用 ${m.usedReq}</span></div></div></div></div>`;
    }
    const rLim=m.reqLimit||0, rRem=Math.max(0,rLim-m.usedReq), rPct=rLim?Math.max(0,Math.min(100,Math.round(rRem/rLim*100))):0;
    const tLim=m.tokLimit||0, hasT=tLim>0, tRem=hasT?Math.max(0,tLim-m.usedTok):0, tPct=hasT?Math.max(0,Math.min(100,Math.round(tRem/tLim*100))):null;
    const rings=hasT?arcC(19,rPct)+arcC(13.6,tPct):arcC(19,rPct);
    return `<div class="aq-q"><div class="aq-ring ${hasT?'':'one'}"><svg aria-hidden="true" viewBox="0 0 44 44">${rings}</svg>${img}</div>
      <div class="aq-qb"><div class="aq-qn" title="${esc(m.model)}">${esc(m.model)}</div>
      <div class="aq-windows">
        <div class="aq-ln"><span class="w">次数</span><b class="${lvq(rPct)}">${rRem}<small>/${rLim}${m.partialUnknown?'+':''}</small></b><span class="t">已用 ${m.usedReq}</span></div>
        ${hasT?`<div class="aq-ln"><span class="w">Token</span><b class="${lvq(tPct)}">${fmtTok(tRem)}<small>/${fmtTok(tLim)}</small></b><span class="t">已用 ${fmtTok(m.usedTok)}</span></div>`:''}
      </div></div></div>`;
  }).join('');
  return `<section class="card glass"><div class="card-head"><h2>模型剩余额度</h2><small class="faint">↻ ${esc(dur(new Date(Q.resetAt).toISOString()))}（每日 16:00 重置）</small></div><div class="aq-quota dash-quota">${cards}</div></section>`;
}

function pageHome(){
  const o=D.ov,T=o.today||{};
  const R=o.recent||[];
  const TTs=R.filter(r=>!r.failed&&r.ttft).map(r=>r.ttft),topTT=TTs.length?Math.max(...TTs):null,maxTT=Math.max(1000,topTT||0);
  const bars=R.map(r=>{const h=r.failed?100:Math.max(6,Math.round((r.ttft||0)/maxTT*100));
    const tip=[`${mdhm(r.ts)}:${pad(new Date(r.ts).getSeconds())}`,r.account,r.model,r.failed?`${r.status} · ${r.error}`:`首字 ${sec(r.ttft)} · 耗时 ${sec(r.latency)}`].filter(Boolean).join('\n');
    return `<i class="rb ${r.failed?'bad':''}" style="height:${Math.max(3,Math.round(h*.68))}px" title="${esc(tip)}"></i>`;}).join('');
  const okR=R.filter(r=>!r.failed).length;
  const accPct=o.accounts?Math.round(o.valid/o.accounts*100):0;
  const reqPct=T.req?Math.round(T.ok/T.req*100):100;

  const H=o.hours||[];
  const hMax=Math.max(1,...H.map(x=>x.ok+x.err));
  const hBars=H.map((x,i)=>{
    const tot=x.ok+x.err,h=tot?Math.max(8,Math.round(tot/hMax*100)):4;
    return `<div class="dh-col" title="${String(i).padStart(2,'0')}:00 · ${tot} 次（成功 ${x.ok}${x.err?` / 失败 ${x.err}`:''}）"><i class="dh-bar ${x.err&&!x.ok?'bad':tot?'on':''}" style="height:${h}%"></i>${i%6===0?`<span>${String(i).padStart(2,'0')}</span>`:''}</div>`;
  }).join('');

  const M=o.models||[],mMax=Math.max(1,...M.map(x=>x.req));
  const mList=M.length?M.map(m=>`<div class="dm-row"><div class="dm-top"><span class="mono">${esc(m.name)}</span><b>${m.req} 次</b></div><div class="meter"><span style="width:${Math.max(4,Math.round(m.req/mMax*100))}%"></span></div></div>`).join(''):'<p class="faint">今日暂无模型调用</p>';

  const AL=o.accountList||[];
  const accDots=AL.length?`<div class="da-grid">${AL.map(a=>{
    const validOn=a.status==='valid'&&a.enabled!==false;
    const validOff=a.status==='valid'&&a.enabled===false;
    const hasWarn=validOn&&!!a.reason;
    const cls=validOn&&!hasWarn?'ok':validOff?'':'bad';
    const dotCls=validOn&&!hasWarn?'good':validOff?'':(hasWarn||a.reason?.kind==='verify'||a.reason?.kind==='region'?'warn':'bad');
    const w=a.weight??50;
    const sub=validOn&&!hasWarn?(w!==50?`${a.exitName} · 权${w}`:a.exitName)
      :validOff?'已停用'
      :(a.reason?.label||'已失效');
    const tip=validOn&&!hasWarn?`${a.label} · ${a.exitName}${w!==50?` · 权重 ${w}（越小越优先）`:''}`
      :validOff?`${a.label} · 已停用 · ${a.exitName}`
      :`${a.label} · ${a.reason?.label||'已失效'}${a.reason?.summary?'：'+a.reason.summary:''}`;
    const subCls=validOn&&!hasWarn||validOff?'faint':(dotCls==='warn'?'warn-t':'bad-t');
    return `<button type="button" class="da-item ${cls}" data-act="goto:aistudio2" title="${esc(tip)}">
    <div class="hstack"><i class="sdot ${dotCls}"></i><strong class="mono">${esc(a.label)}</strong>${a.tier?`<span class="chip">${esc(a.tier)}</span>`:''}</div>
    <small class="${subCls}">${esc(sub)}</small>
  </button>`;
  }).join('')}</div>`:empty('spark','还没有 AI Studio 账号',`<button class="btn primary sm" data-act="goto:aistudio2">${ic('plus')}去添加</button>`);

  const latest5=R.slice(-5).reverse();
  const rRows=latest5.length?`<div class="dr-list">${latest5.map(r=>`<div class="dr-row">
    <span class="mono faint">${mdhm(r.ts)}</span>
    <span class="mono">${esc(r.model||'—')}</span>
    <span class="mono faint">${esc(r.account||'—')}</span>
    <span class="mono">${r.failed?`<span class="bad-t">${r.status}</span>`:`${sec(r.ttft)} / ${sec(r.latency)}`}</span>
  </div>`).join('')}</div>`:'';

  const hasPot=cfg.agm!==false&&o.potAccounts!=null;
  const potTot=o.potAccounts||0,potEn=o.potEnabled||0,potPct=potTot?Math.round(potEn/potTot*100):0;
  const vtxTot=o.vertexAccounts||0,vtxEn=o.vertexEnabled||0;
  const totReq=T.req||0,totOk=T.ok||0,totReqPct=totReq?Math.round(totOk/totReq*100):100;
  const totTok=T.tok||0;
  const headBtns=`<button class="btn" data-act="goto:keys">${ic('terminal')}API 密钥</button>${cfg.agm!==false?`<button class="btn primary" data-act="goto:accounts">${ic('key')}AGY小锅饭</button>`:''}${cfg.aistudio2?`<button class="btn" data-act="goto:aistudio2">${ic('spark')}AI Studio</button>`:''}${cfg.vertex?`<button class="btn" data-act="goto:vertex">${ic('cloud')}Vertex AI</button>`:''}`;
  const subParts=[];
  if(cfg.aistudio2)subParts.push(`AI Studio ${o.valid||0}/${o.accounts||0}`);
  if(cfg.vertex)subParts.push(`Vertex ${vtxEn}/${vtxTot}`);
  const card1=hasPot
    ?`<div class="stat glass mine"><div class="label">${ic('key')}AGY小锅饭</div><div class="num">${potEn}<small> / ${potTot}</small></div><div class="meter ${potPct>=80?'':potPct>=50?'mid':'low'}"><span style="width:${Math.max(potPct,2)}%"></span></div><small>${subParts.length?subParts.join(' · '):`启用率 ${potPct}%`}</small></div>`
    :`<div class="stat glass mine"><div class="label">${ic('spark')}AI Studio 账号</div><div class="num">${o.valid}<small> / ${o.accounts}</small></div><div class="meter ${accPct>=80?'':accPct>=50?'mid':'low'}"><span style="width:${Math.max(accPct,2)}%"></span></div><small>可用率 ${accPct}%</small></div>`;

  return head('仪表盘',headBtns)+annBanner()+
  `<div class="grid g4">
    ${card1}
    <div class="stat glass mine"><div class="label">${ic('activity')}今日请求</div><div class="num">${totReq}</div><small>成功率 ${totReqPct}% · 均首字 ${sec(T.avgTtft)}</small></div>
    <div class="stat glass"><div class="label">${ic('chart')}今日 Token</div><div class="num">${fmtTok(totTok)}</div><small>入 ${fmtTok(T.inTok||0)} · 出 ${fmtTok(T.outTok||0)}</small></div>
    <div class="stat glass give"><div class="label">${ic('sliders')}密钥与分流</div><div class="num">${o.keys||0}<small> Keys</small></div><small>已分流 ${o.bound||0} / ${(o.accounts||0)+potTot+vtxTot} 个号</small></div>
  </div>
  ${dashTop()}
  <div class="grid g2">
    <section class="card glass"><div class="card-head"><h2>今日 24 小时请求</h2></div><div class="dh-bars">${hBars}</div></section>
    <section class="card glass"><div class="card-head"><h2>今日主力模型</h2><small class="faint">${M.length} 个模型</small></div><div class="dm-list">${mList}</div></section>
  </div>
  ${dashQuotaCard(o.quota)}
  ${cfg.aistudio2?`<section class="card glass"><div class="card-head"><h2>AI Studio 账号与出口</h2><button class="btn sm ghost" data-act="goto:aistudio2">管理</button></div>${accDots}</section>`:''}
  <section class="card glass"><div class="card-head"><h2>最近请求</h2><small class="faint">${R.length?`${okR}/${R.length} 成功${topTT!=null?` · 最高 ${sec(topTT)}`:''}`:''}</small></div>
    ${R.length?`<div class="rbars" role="img" aria-label="最近 ${R.length} 次请求的首字时间">${bars}</div>${rRows}`:'<p class="faint">还没有请求</p>'}</section>`;
}

// official marks
const GEM='<img class="qp-ic" src="icons/gemini.svg" alt="" aria-hidden="true">';
const CLA='<img class="qp-ic" src="icons/claude.svg" alt="" aria-hidden="true">';
const GPT='<span class="qp-ic gpt-ic" aria-hidden="true"><img class="lt" src="icons/openai.svg" alt=""><img class="dk" src="icons/openai-dark.svg" alt=""></span>';
/* 我的凭证：一个号一张卡 / 一行（圆环版） */
const lsGet=(k,d)=>{try{return localStorage.getItem(k)??d;}catch(e){return d;}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v);}catch(e){}};
const cssId=id=>String(id).replace(/[^A-Za-z0-9_-]/g,'_');
/* 旧的「完整 / 紧凑」= 现在的卡片 / 列表 */
const accView=()=>{const v=lsGet('agy-accview','card');return v==='compact'||v==='list'?'list':'card';};
ui.acc={page:1,size:+lsGet('agy-accsize','10')||10,sort:(s=>AF.QUOTA_SORTS.some(k=>s===k||s==='-'+k)?s:'')(lsGet('agy-accsort','')),focus:null};
const A_who=a=>`<div class="aq-who"><div class="aq-mail" title="${esc(a.email)}">${esc(a.email||a.id)}</div><div class="aq-meta">${accTierBadge(a)}${stTag(a)}${a.name?`<span class="aq-sep"></span><span title="备注">${esc(a.name)}</span>`:''}</div></div>`;
const A_acts=a=>`<button class="btn sm ghost icon" data-act="models:${esc(a.id)}" aria-label="模型" title="模型">${ic('layers')}</button><button class="btn sm ghost icon" data-act="refreshq:${esc(a.id)}" aria-label="刷新额度" title="刷新额度">${ic('refresh')}</button><button class="btn sm ghost icon" data-act="detail:${esc(a.id)}" aria-label="详情" title="详情">${ic('sliders')}</button><button class="btn sm ghost icon" data-act="exportone:${esc(a.id)}" aria-label="导出" title="导出">${ic('download')}</button><button class="btn sm ghost icon" data-act="delacc:${esc(a.id)}" aria-label="删除" title="删除">${ic('trash')}</button>`;
const A_last=a=>{
  const date=a.requests?.lastUsed?new Date(a.requests?.lastUsed):null;
  return date&&Number.isFinite(date.getTime())?`<time class="aq-last" datetime="${date.toISOString()}" title="最后使用">${esc(date.toLocaleDateString('zh-CN'))}<small>${esc(date.toLocaleTimeString('zh-CN',{hour:'2-digit',minute:'2-digit',hour12:false}))}</small></time>`:'<span class="aq-last" title="最后使用">从未</span>';
};
const A_tog=a=>`<button type="button" role="switch" class="aq-tog" data-act="toggle:${esc(a.id)}" aria-label="启用 ${esc(accName(a))}" aria-checked="${!!a.active}"><span>${a.active?'启用':'停用'}</span><span class="aq-sw" aria-hidden="true"></span></button>`;
const syncTxt=a=>a.quotaAt?esc(ago(a.quotaAt))+'同步':'未同步';
/* 最近 20 次请求：一排红绿小方块 + 成功/失败次数 */
function reqStrip(r){
  const rec=r?.recent||[],cells=Array.from({length:20},(_,i)=>{const v=rec[rec.length-20+i];return `<i class="${v===1?'ok':v===0?'bad':''}"></i>`;}).join('');
  return `<div class="strip aq-strip" title="最近 20 次请求"><span class="sq" aria-label="最近 20 次请求">${cells}</span><small><b class="good-t">${r?.ok||0}</b> ok · <b class="bad-t">${r?.fail||0}</b> fail</small></div>`;
}
const A_whoS=a=>A_who(a).replace(/<\/div>$/,reqStrip(a.requests)+'</div>');
const accCard=a=>`<article class="aq-card aq-glass ${AF.tierOf(a.tier)==='ULTRA'?'aq-ultra':''} ${a.active?'':'off'}" id="acc-${cssId(a.id)}">
      <div><div class="aq-head">${A_whoS(a)}${A_last(a)}</div>${quotaBlock(a,'card-quota')}</div>
      <div class="aq-foot"><span class="aq-foot-l"><span class="aq-clock"></span><span>${syncTxt(a)}</span>${D.exits?`<span class="aq-exit-wrap">${accExitSelect(a.id,a.nodeId)}</span>`:''}</span><span class="aq-act">${A_acts(a)}${A_tog(a)}</span></div></article>`;
const accRow=a=>`<div class="aq-row ${a.active?'':'off'}" id="acc-${cssId(a.id)}">${A_whoS(a)}${quotaBlock(a)}${A_last(a)}<span class="aq-act">${A_acts(a)}${A_tog(a)}</span></div>`;
/* 分页：当前页的号；跳到某个号时翻到它所在的页 */
const ACC_SIZES=[10,20,50,100];
const accSorted=()=>AF.sort(D.accounts||[],ui.acc.sort);
function pageList(){
  const L=accSorted(),n=ui.acc.size,pages=Math.max(1,Math.ceil(L.length/n));
  if(ui.acc.focus){const i=L.findIndex(a=>a.id===ui.acc.focus);if(i>=0)ui.acc.page=Math.floor(i/n)+1;}
  ui.acc.page=Math.min(Math.max(1,ui.acc.page|0),pages);
  return {L,P:L.slice((ui.acc.page-1)*n,ui.acc.page*n),pages};
}
function accPager(total,pages){
  const n=ui.acc.size,p=ui.acc.page,from=total?(p-1)*n+1:0,to=Math.min(total,p*n);
  return `<div class="pager aq-pager"><small class="faint">${from}–${to} / ${total}</small>
    <select class="select sm" data-accsize aria-label="每页显示">${ACC_SIZES.map(x=>`<option value="${x}" ${x===n?'selected':''}>${x} 个/页</option>`).join('')}</select>
    <button class="btn sm ghost" data-act="apg:${p-1}" ${p<=1?'disabled':''} aria-label="上一页">‹</button><span class="mono faint">${p} / ${pages}</span><button class="btn sm ghost" data-act="apg:${p+1}" ${p>=pages?'disabled':''} aria-label="下一页">›</button>
    <label class="aq-jump"><span>跳至</span><input class="input sm" type="number" min="1" max="${pages}" data-accjump value="${p}" aria-label="跳到第几页"><span>页</span></label></div>`;
}
/* 表头排序：只有「模型配额」一个；剩得多在前 → 剩得少在前 → 默认（导入时间） */
const SORT_LABEL=Object.fromEntries(AF.SORTS);
function sortBtns(keys){
  const cur=ui.acc.sort||'',d=cur.startsWith('-'),k=d?cur.slice(1):cur;
  return keys.map(x=>`<button type="button" class="sorth${x===k?' on':''}" data-act="asort:${x}" aria-label="按${SORT_LABEL[x]}排序"${x===k?` aria-sort="${d?'descending':'ascending'}"`:''}>${SORT_LABEL[x]}<i>${x===k?(d?'↓':'↑'):'⇅'}</i></button>`).join('');
}
let accIds='';
function accBody(){
  const {L:LL,P:L,pages}=pageList();accIds=L.map(a=>a.id).join('\n');
  const pg=accPager(LL.length,pages),QS=AF.QUOTA_SORTS;
  const relN=(D.accounts||[]).filter(isAppealReleased).length;
  const relBan=relN?`<div class="aq-released-banner"><span>🎉 喜报：有 <b>${relN}</b> 个已认罪号检测到解封放出（已按设置保持关闭，点卡片「启用回池」即可恢复使用）</span></div>`:'';
  if(accView()==='card')return `${relBan}<div class="acards-head"><span class="sorts">${sortBtns(QS)}</span></div><div class="aq-cards">${L.map(accCard).join('')}</div>${pg}`;
  return `${relBan}<section class="aq-list aq-glass"><div class="aq-row th"><span class="aq-th-who">账号</span><span class="sorts aq-sorts">${sortBtns(QS)}</span><span class="aq-col">最后使用</span><span class="aq-col">操作</span></div>
    ${L.map(accRow).join('')}</section>${pg}`;
}
function refreshAcc(){const b=$('#acc-body');if(b)b.innerHTML=accBody();else render();}
/* 静默更新：只换内容变了的号；可见的号或顺序变了才整块重画 */
function patchAcc(prev){
  const b=$('#acc-body');if(page!=='accounts'||!b){render();return;}
  const prevRel=(prev||[]).filter(isAppealReleased).length,curRel=(D.accounts||[]).filter(isAppealReleased).length;
  const {P:L}=pageList();
  if(prevRel!==curRel||L.map(a=>a.id).join('\n')!==accIds||!b.querySelector('.aq-card,.aq-row:not(.th)')){refreshAcc();return;}
  const old=new Map((prev||[]).map(a=>[a.id,JSON.stringify(a)])),f=accView()==='card'?accCard:accRow;
  for(const a of L){if(old.get(a.id)===JSON.stringify(a))continue;const el=document.getElementById('acc-'+cssId(a.id));if(el)el.outerHTML=f(a);}
}
setInterval(async()=>{
  if(!me||page!=='accounts'||loadState!=='idle'||dialogOpen()||document.visibilityState!=='visible')return;
  let r;try{r=await api('GET','api/accounts');}catch(e){return;}
  if(page!=='accounts'||dialogOpen()||!Array.isArray(r))return;
  const prev=D.accounts;D.accounts=r;patchAcc(prev);
},60000);
function sleepBar(){
  return `<span class="sleep-pill" title="闲置自动休眠">${ic('moon')}<span>闲置休眠</span><button class="switch" role="switch" aria-checked="${!!me.autoSleep}" aria-label="闲置自动休眠" data-act="autosleep"></button></span>`;
}
// 打开「闲置自动休眠」前的说明，样式同添加凭证前的提示
function sleepTipDialog(){
  document.body.insertAdjacentHTML('beforeend',`<div class="shade tip-shade" id="addtip" data-tipshade><section class="dialog tip-dlg" role="dialog" aria-modal="true" aria-labelledby="tip-t">
    <div class="dialog-head"><div><h2 id="tip-t">开启闲置自动休眠</h2></div><button class="btn icon ghost" data-act="tipclose" aria-label="关闭">${ic('x')}</button></div>
    <div class="atip"><b>${ic('moon')}怎么运作</b><ol><li>小锅饭凭证闲置超过 1 小时后自动休眠，暂停后台查询；</li><li>下次发起请求时自动毫秒级唤醒并无缝响应；</li><li>你自己手动停用的号不会被自动唤醒。</li></ol></div>
    <div class="atip"><b>${ic('shield')}为什么要开</b><p>减少闲置期间与上游的无效交互，降低风控风险并节省资源。</p></div>
    <div class="dialog-foot pair"><button class="btn big" data-act="tipclose">取消</button><button class="btn primary big" data-act="sleepon">开启</button></div></section></div>`);
  $('#addtip [data-act=sleepon]')?.focus();
}
function rotTipDialog(){
  openDialog('账号轮换说明','',ROT.map(([,l,d])=>`<div class="atip"><b>${ic('refresh')}${l}</b><p>${d}</p></div>`).join(''),`<button class="btn primary" data-act="close">知道了</button>`);
}
function inlimTipDialog(){
  openDialog('输入上限说明','',`<div class="atip"><b>${ic('shield')}防上下文爆炸</b><p>单次请求的输入估算超过上限会直接拦截并返回「输入过限」，不消耗额度，所有密钥共用。</p></div><div class="atip"><b>${ic('info')}估算方式</b><p>中文约 1 字 1 Token，英文约 4 字母 1 Token，图片不计入，与实际用量可能存在 10%–20% 误差。</p></div>`,`<button class="btn primary" data-act="close">知道了</button>`);
}
async function setAutoSleep(on){
  await api('PATCH','api/me',{autoSleep:on});me.autoSleep=on;
  if(!on)D.accounts=await api('GET','api/accounts');
  render();toast(on?'已开启闲置自动休眠':'已关闭，休眠中的号已唤醒');
}
function rotationCard(){
  return `<section class="card glass rotcard"><div class="card-head"><h2>账号轮换</h2><div class="hstack"><button type="button" class="btn sm ghost icon" data-act="rottip" aria-label="账号轮换说明" title="说明">${ic('help')}</button><button class="btn sm" data-act="resetsess">清除会话绑定</button></div></div>
    <div class="seg" role="radiogroup" aria-label="账号轮换">${ROT.map(([v,l])=>`<label><input type="radio" name="rotation" value="${v}" ${me.rotation===v?'checked':''}><span>${l}</span></label>`).join('')}</div></section>`;
}
let qAllRun=null;
const qBtn=()=>`<button class="btn ${qAllRun?'busy':''}" id="qbtn" data-act="refreshall" ${qAllRun?'disabled':''}>${ic('refresh')}<span>${qAllRun?`刷新中 ${qAllRun.done}/${qAllRun.total}`:'全部刷新'}</span></button>`;
function syncQBtn(){const b=$('#qbtn');if(b)b.outerHTML=qBtn();}
async function refreshAllAccs(){
  if(qAllRun)return;
  const list=(D.accounts||[]).filter(a=>(a.active||a.forbidden||a.autoOff||a.action)&&(!a.quotaAt||Date.now()-a.quotaAt>=20000));
  if(!list.length){toast('没有需要刷新的账号（刚刷新过的请稍候）');return;}
  qAllRun={done:0,total:list.length};syncQBtn();
  let ok=0,err=0;
  try{
    for(const a of list){
      if(!me)break;
      try{const v=await api('POST','api/accounts/'+encodeURIComponent(a.id)+'/quota');if(D.accounts)patchAcc(keepAcc(v));v.quotaErr?err++:ok++;}
      catch(e){err++;}
      qAllRun.done++;syncQBtn();
    }
    if(me)toast(err?`刷新完成：${ok} 成功，${err} 失败`:`已刷新 ${ok} 个账号额度`,!!err&&!ok);
  }finally{qAllRun=null;syncQBtn();}
}
function pageAccounts(){
  const acc=D.accounts,v=accView();
  const seg=acc.length?`<div class="seg" role="radiogroup" aria-label="显示方式"><label><input type="radio" name="accview" value="card" ${v==='card'?'checked':''}><span>卡片</span></label><label><input type="radio" name="accview" value="list" ${v==='list'?'checked':''}><span>列表</span></label></div>`:'';
  return head('AGY小锅饭',`${acc.length?sleepBar():''}${seg}${acc.length?qBtn()+`<button class="btn" data-act="export">${ic('download')}导出</button>`:''}<button class="btn primary" data-act="add">${ic('plus')}添加凭证</button>`)+
    (acc.length?rotationCard()+`<div id="acc-body">${accBody()}</div>`
      :`<section class="card glass">${empty('key','还没有凭证',`<button class="btn primary" data-act="add">${ic('plus')}添加凭证</button>`)}</section>`);
}
let mdlFor=null,mdl=null; // mdl: {id,label,list,res:{model:{run}|{ok,ms,reply,error}}}
function mtestLine(r){
  if(!r)return '';
  if(r.run)return `<span class="mres"><span class="spin"></span>测试中…</span>`;
  return r.ok?`<span class="mres ok">${ic('check')}可用 · ${(r.ms/1000).toFixed(1)} 秒${r.reply?` · <span class="mono">${esc(r.reply)}</span>`:''}</span>`
    :`<span class="mres err">${ic('alert')}${esc(r.error||'失败')}</span>`;
}
function modelsDialog(id,label,list){
  if(list!=null&&list!==false)mdl={id,label,list,res:mdl?.id===id?mdl.res:{}};
  const R=mdl?.id===id?mdl.res:{};
  const scroll=$('.mlist')?.scrollTop;
  const metaHtml=m=>{
    const parts=[];
    if(m.remainingPct!=null&&Number.isFinite(Number(m.remainingPct))){
      const pct=Math.max(0,Math.min(100,Math.round(Number(m.remainingPct))));
      const rstr=m.resetTime?`↻ ${short(m.resetTime)}`:'';
      parts.push(`<span class="mpct ${lvq(pct)}"${rstr?` title="重置 ${esc(rstr)}"`:''}>${pct}%${rstr?` <small>${esc(rstr)}</small>`:''}</span>`);
    }
    if(m.poolLabel)parts.push(`<span class="mpool">${esc(m.poolLabel)}</span>`);
    if(!parts.length&&m.name&&m.name!==m.id)parts.push(`<span class="faint">${esc(m.name)}</span>`);
    return parts.length?`<div class="mmeta">${parts.join('')}</div>`:`<span class="faint">${esc(m.name||m.id)}</span>`;
  };
  openDialog('支持的模型',esc(label),list==null?`<div class="mt">${loadingBox('加载中…')}</div>`:list===false?resultBox('err','加载失败',''):
    list.length?`<div class="mlist">${list.map(m=>`<div class="mrow"><b class="mono">${esc(m.id)}</b>${metaHtml(m)}<button class="btn sm mtest" data-act="mtest:${esc(m.id)}" ${R[m.id]?.run?'disabled':''}>${ic('play')}测试</button>${mtestLine(R[m.id])}</div>`).join('')}</div>`:empty('layers','这个号没有可用的模型'),
    `<button class="btn primary" data-act="close">完成</button>`,true);
  if(scroll&&$('.mlist'))$('.mlist').scrollTop=scroll;
  mdlFor=list==null?id:null;
}

function pageKeys(){
  const list=D.keys.length?D.keys.map(k=>`<div class="key">
      <div style="min-width:0"><div class="hstack"><strong style="font-size:15px">${esc(k.name)}</strong>${k.pool==='private'||k.pool==='aistudio2'||k.pool==='vertex'||k.pool==='external'?poolTag(k.pool):`<span class="chip">已停用旧池</span>`}<button class="btn sm ghost icon" data-act="rename:${k.id}" aria-label="重命名 ${esc(k.name)}">${ic('pen')}</button></div><small class="mono">sk-agy-••••••••${esc(k.tail)}</small></div>
      <div class="hstack key-acts"><button class="btn sm ghost" data-act="copykey:${k.id}" ${k.key?'':'disabled'}>${ic('copy')}复制</button><button class="btn sm" data-act="connect:${k.id}">接入</button><button class="btn sm ghost danger" data-act="revoke:${k.id}" aria-label="撤销 ${esc(k.name)}">${ic('trash')}</button></div>
    </div>`).join(''):empty('terminal','还没有密钥',`<button class="btn primary" data-act="newkey">${ic('plus')}创建密钥</button>`);
  return head('API 密钥',`<button class="btn primary" data-act="newkey">${ic('plus')}创建密钥</button>`)+
  `<section class="card glass"><div class="card-head"><h2>接入地址</h2></div>
    <div class="code"><span>${esc(baseURL())}</span><button class="btn sm ghost" data-act="copy:base">${ic('copy')}复制</button></div></section>
  <section class="card glass"><div class="card-head"><h2>我的密钥</h2></div>${list}</section>`;
}

/* AI Studio */
const AIS_SCRIPT='aistudio-cookie-grabber.user.js';
const AIS2_VERIFY_URL='https://aistudio.google.com/verify-account';
const AIS2_STRATS=[
  ['round_robin','轮询','按权重（0～100，数字越小越优先）先选出最优先的一组可用账号；同权重的多个号之间交替轮流使用，整组限流或不可用时自动降级到下一权重组。'],
  ['drain','单号优先','按权重从小到大（同权按添加先后）集中先用完排在最前的可用账号；遇到 429 额度用尽、冷却或异常时自动无缝切到下一个号。'],
];
let ais2Auto={raw:'',cookieDraft:'',nodeId:'',preview:null,parseErr:'',job:null,conflictJob:null,pollTimer:null,parseTimer:null,humanDismissedKey:'',manualVncKey:'',popUrl:'',popMode:''};
function aisState(a){
  if(a.status==='valid'){
    if(a.enabled===false)return dotChip('','已停用');
    if(a.reason){
      const tip=a.error||a.reason.summary||'';
      return `<span class="chip warn"${tip?` title="${esc(tip)}"`:''}><span class="dot"></span>${esc(a.reason.label)}</span>`;
    }
    return dotChip('good','有效');
  }
  const r=a.reason;
  const cls=r?.kind==='verify'||r?.kind==='region'?'warn':'bad';
  const lbl=r?.label||'失效';
  const tip=a.error||r?.summary||'';
  return `<span class="chip ${cls}"${tip?` title="${esc(tip)}"`:''}><span class="dot"></span>${esc(lbl)}</span>`;
}
function aisWho(a,allowVerifyDlg=false){
  const r=a.reason;
  const errCls=r?.kind==='verify'||r?.kind==='region'?'warn':'';
  let linkHtml='';
  if(r?.actionUrl){
    if(allowVerifyDlg&&cfg.autologinEnabled&&r.kind==='verify'){
      linkHtml=`<button type="button" class="link ais-err-link" data-act="ais2verify:${esc(a.id)}">${ic('shield')}内置验证</button>`;
    }else{
      linkHtml=`<a class="ais-err-link" href="${esc(r.actionUrl)}" target="_blank" rel="noopener">${esc(r.actionLabel||'去处理')}${ic('ext')}</a>`;
    }
  }
  const sub=r
    ?`<div class="ais-err ${errCls}" title="${esc(a.error||r.summary)}"><span>${esc(r.summary)}</span>${linkHtml}</div>`
    :(a.checkedAt?`<small class="faint">检测于 ${esc(ago(a.checkedAt))}</small>`:'');
  return `<div class="ais-who"><div class="hstack" style="gap:6px;min-width:0"><b class="mono" title="${esc(a.email||a.id)}">${esc(a.label||a.id)}</b>${a.tier?`<span class="chip">${esc(a.tier)}</span>`:''}</div>${sub}</div>`;
}
function ais2StratTipDialog(){
  openDialog('AI Studio 调度与权重说明','',
    AIS2_STRATS.map(([,l,d])=>`<div class="atip"><b>${ic('refresh')}${l}</b><p>${d}</p></div>`).join('')+
    `<div class="atip"><b>${ic('sliders')}单号开关与权重（0～100）</b><p>权重支持填写 0～100 的整数，<b>数字越小越优先使用</b>（新号默认 50，设 0/1 可置顶优先，设 80/100 可垫底备用）。关闭开关会立刻移出调度并暂停自动巡检，不删 Cookie，随时可重开。</p></div>`,
    `<button class="btn primary" data-act="close">知道了</button>`);
}
function aisUsers(L){
  if(!L)return '';
  const by=new Map();
  for(const a of L){const k=a.ownerId;if(!by.has(k))by.set(k,{name:a.owner||'—',valid:0,dead:0});const u=by.get(k);
    if(a.status==='valid')u.valid++;else u.dead++;}
  const R=[...by.values()].sort((x,y)=>y.valid-x.valid||x.name.localeCompare(y.name));
  const T=R.reduce((t,u)=>({valid:t.valid+u.valid,dead:t.dead+u.dead}),{valid:0,dead:0});
  return `<section class="card glass"><div class="card-head"><h2>所有人</h2>${cnt(R.length)}</div>${R.length?`<div class="tbl ais-users"><div class="tr th"><span>用户</span><span class="num-r">有效</span><span class="num-r">失效</span></div>
    ${R.map(u=>`<div class="tr"><span>${esc(u.name)}</span><span class="num-r">${u.valid}</span><span class="num-r faint">${u.dead}</span></div>`).join('')}
    <div class="tr th"><span>合计</span><span class="num-r">${T.valid}</span><span class="num-r">${T.dead}</span></div></div>`:empty('users','还没有人上传')}</section>`;
}
function exitSelectHtml(attr,accId,curNode){
  const E=D.exits;if(!E)return '';
  const cur=curNode!==undefined?(curNode||''):((E.accounts||[]).find(x=>x.id===accId)?.nodeId||'');
  const pub=E.publicNodes||[],usr=E.userNodes||[];
  const known=!cur||pub.some(n=>n.id===cur)||usr.some(n=>n.nodeId===cur);
  const regPub=pub.filter(n=>!n.vip), vipPub=pub.filter(n=>n.vip), vq=E.vipQuota||0;
  const fmtOpt=n=>`<option value="${esc(n.id)}" ${cur===n.id?'selected':''}${n.vip&&vq<=0&&cur!==n.id?' disabled':''}>${esc(n.name)}${n.delay>0?' · '+n.delay+'ms':n.delay===-1?' · 超时':''}</option>`;
  const pOpts=regPub.map(fmtOpt).join(''), vOpts=vipPub.map(fmtOpt).join('');
  const uOpts=usr.map(n=>{const pt=n.purity?` · ${n.purity.country||n.purity.countryCode||''}${n.purity.aisOk?' '+n.purity.label:' 受限'}`:'';return `<option value="${esc(n.nodeId)}" ${cur===n.nodeId?'selected':''}>${esc(n.name)}${esc(pt)}</option>`;}).join('');
  return `<select class="select inline" ${attr}="${esc(accId)}" aria-label="出口节点" style="width:100%;max-width:100%;min-width:0">
    <option value="" ${!cur?'selected':''}>本机直连</option>
    ${known?'':`<option value="${esc(cur)}" selected disabled>旧节点 (${esc(cur)})</option>`}
    ${regPub.length?`<optgroup label="公共节点">${pOpts}</optgroup>`:''}
    ${vipPub.length?`<optgroup label="VIP 真家宽专线（剩余 ${vq} 次 · 游乐场 20🦴/次）">${vOpts}</optgroup>`:''}
    ${usr.length?`<optgroup label="我的节点">${uOpts}</optgroup>`:''}
  </select>`;
}
function aisExitSelect(accId){
  const cur=(D.exits?.accounts||[]).find(x=>(x.kind==='ais2'||!x.kind)&&x.id===accId)?.nodeId||'';
  return exitSelectHtml('data-ais2exit',accId,cur);
}
function vtxExitSelect(accId){
  const cur=(D.exits?.accounts||[]).find(x=>x.kind==='vertex'&&x.id===accId)?.nodeId||'';
  return exitSelectHtml('data-vtxexit',accId,cur);
}
function accExitSelect(accId,fallbackNode){
  const found=(D.exits?.accounts||[]).find(x=>x.kind==='agm'&&x.id===accId);
  const cur=found?found.nodeId:(fallbackNode||'');
  return exitSelectHtml('data-agmexit',accId,cur);
}
function purityChip(p){
  if(!p)return '<span class="chip">未检测</span>';
  const cls=p.level==='good'?'good':p.level==='warn'?'warn':'bad';
  const loc=p.country||p.countryCode||'';
  const ms=p.latencyMs?` ${p.latencyMs}ms`:'';
  const tip=[p.ip,p.isp,p.aisStatus?'AI Studio HTTP '+p.aisStatus:p.err].filter(Boolean).join(' · ');
  return `<span class="chip ${cls}" title="${esc(tip)}">${esc([p.label,loc].filter(Boolean).join(' · '))}${esc(ms)}</span>`;
}
function publicExitNodesCard(){
  const E=D.exits||{},P=E.publicNodes||[];
  if(!P.length)return '';
  const vq=E.vipQuota||0,rate=E.vipRate||20,bones=E.bones||0,inf=me?.role==='admin'&&!!E.inf,owed=(E.owed||0)>0;
  const dChip=d=>d==null?'<span class="chip">未测</span>':d>0?`<span class="chip ${d<=250?'good':d<=800?'warn':'bad'}">${d}ms</span>`:'<span class="chip bad">超时</span>';
  const vipPill=`<div class="fw-g4 vip-pill-head"><div class="fw-g4-n"><span class="fw-ar">VIP</span><b>${vq}</b><small>次</small></div><div class="fw-g4-a">${[1,5,10].map(n=>`<button class="btn sm" data-act="ais2vip:${n}" ${owed||(!inf&&bones<n*rate)?'disabled':''}>换 ${n} 次 · ${n*rate}🦴</button>`).join('')}</div><span class="vip-bones">余 <b>${inf?'∞':bones}</b>🦴</span></div>`;
  return `<section class="card glass"><div class="card-head vip-head"><div class="hstack" style="flex-wrap:wrap;gap:10px"><h2>公共节点状态</h2>${vipPill}</div><div class="hstack">${cnt(P.length)}<button class="btn sm ghost" data-act="ais2delay">${ic('activity')}测延迟</button></div></div>
    <div class="exit-pub-grid">${P.map(n=>`<div class="exit-pub-item"><div class="hstack" style="min-width:0;flex:1">${n.vip?'<span class="chip accent">VIP</span>':''}<span class="mono exit-pub-name" title="${esc(n.name)}">${esc(n.name)}</span></div>${dChip(n.delay)}</div>`).join('')}</div></section>`;
}
function userExitNodesCard(){
  const E=D.exits||{userNodes:[],maxUserNodes:3};
  const U=E.userNodes||[],lim=E.maxUserNodes||3;
  const rows=U.length?`<div class="tbl exit-user">${U.map(n=>`<div class="tr">
      <span class="mono" title="${esc(n.name)}">${esc(n.name)}</span>
      <span class="mono faint" title="${esc(n.server||'')}">${esc(n.server||'—')}</span>
      <span>${purityChip(n.purity)}</span>
      <span class="num-r hstack" style="justify-content:flex-end;gap:4px"><button class="btn sm ghost" data-act="chkusrnode:${n.id}" title="检测纯净度与 AI Studio 连通性">${ic('activity')}检测</button><button class="btn sm icon ghost danger" data-act="delusrnode:${n.id}" aria-label="删除">${ic('trash')}</button></span>
    </div>`).join('')}</div>`:empty('wifi','暂无私有分流节点');
  return `<section class="card glass"><div class="card-head"><h2>我的分流节点</h2><div class="hstack">${cnt(U.length+' / '+lim)}<button class="btn sm" data-act="subdlg" ${U.length>=lim?'disabled':''}>${ic('upload')}导入订阅</button><button class="btn sm" data-act="proxydlg" ${U.length>=lim?'disabled':''}>${ic('plus')}添加代理</button></div></div>${rows}</section>`;
}
function ais2PreviewHtml(){
  if(ais2Auto.parseErr)return `<p class="dim mt" style="color:var(--bad)">${esc(ais2Auto.parseErr)}</p>`;
  const items=ais2Auto.preview?.accounts||[];
  if(!items.length)return '';
  const hasLogin=items.some(x=>x.ready&&x.mode==='login');
  const validN=items.filter(x=>x.ready).length;
  const rows=items.map(x=>{
    const tags=[];
    if(x.hasCookies)tags.push('<span class="chip good">自带 Cookie</span>');
    if(x.hasPassword)tags.push('<span class="chip">密码 ✓</span>');
    if(x.hasTotp)tags.push(`<span class="chip ${x.totpValid?'good':'bad'}">2FA ${x.totpValid?'✓':'格式错误'}</span>`);
    if(x.hasRecovery)tags.push(`<span class="chip" title="${esc(x.recoveryHint||'')}">辅助邮箱 ✓</span>`);
    if(x.issue)tags.push(`<span class="chip bad">${esc(x.issue)}</span>`);
    return `<div class="ais-prev-row"><span class="mono">${esc(x.email)}</span><span class="ais-prev-tags">${tags.join('')}</span></div>`;
  }).join('');
  const warnOff=hasLogin&&!cfg.autologinEnabled?'<p class="dim mt-s" style="color:var(--warn)">自动登录浏览器引擎尚未配置或开启，目前仅支持含有效 Cookie 的 JSON 直接导入。</p>':'';
  return `<div class="ais-prev">${rows}</div>${warnOff}<div class="ais-bar">
    ${exitSelectHtml('data-ais2autonode','',ais2Auto.nodeId)}
    <button type="button" class="btn primary" data-act="ais2autostart" ${!validN||ais2Auto.job?.state==='running'?'disabled':''}>${ic('play')}开始导入 (${validN})</button>
    <button type="button" class="btn ghost sm" data-act="ais2autoclr">清空</button>
  </div>`;
}
function activeAlJob(){
  if(ais2Verify.job?.state==='running')return ais2Verify.job;
  if(appealAuto.job?.state==='running')return appealAuto.job;
  return ais2Auto.job;
}
function findAlJob(jid){
  if(ais2Verify.job?.id===jid)return ais2Verify.job;
  if(appealAuto.job?.id===jid)return appealAuto.job;
  if(ais2Auto.job?.id===jid)return ais2Auto.job;
  return null;
}
function ais2JobHtml(){
  const J=ais2Auto.job;
  if(!J||J.state!=='running'){
    if(ais2Auto.conflictJob){
      const cj=ais2Auto.conflictJob;
      const em=cj.items?.[0]?.email||'后台进行中任务';
      return `<div class="ais-job"><div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(em)}</span><span class="ais-job-st">${dotChip('warn','占坑中')}</span></div><div class="ais-job-msg">检测到上一个自动任务尚未结束，点击下方按钮即可直接关掉并释放槽位。</div><div class="ais-job-acts"><button type="button" class="btn sm danger" data-act="autocancelall">${ic('power')}强制关闭旧任务</button></div></div></div>`;
    }
    if(!J)return '';
  }
  const running=J.state==='running';
  const rows=(J.items||[]).map(it=>{
    const st=it.state==='done'?dotChip('good',it.tier?`成功 · ${it.tier}`:'成功')
      :it.state==='failed'?dotChip('bad','失败')
      :it.state==='need_human'?dotChip('accent','需人工操作')
      :dotChip('warn','进行中');
    const needVerify=it.state==='failed'&&/verify-account|先验证该账户|verify your account/i.test(it.detail||'');
    const act=it.state==='need_human'&&(it.humanUrl||it.viewUrl)
      ?`<button type="button" class="btn sm primary" data-act="ais2human">${ic('window')}打开验证窗口</button>`
      :running&&it.viewUrl&&it.state!=='done'&&it.state!=='failed'
        ?`<button type="button" class="btn sm" data-act="ais2vnc:${esc(J.id)}:${it.index}">${ic('window')}打开 VNC</button>`
      :needVerify
        ?`<a class="btn sm primary" href="${AIS2_VERIFY_URL}" target="_blank" rel="noopener">${ic('ext')}去官网验证</a>`
      :it.state==='failed'&&cfg.browserEnabled&&/浏览器/.test(it.detail||'')
        ?`<button type="button" class="btn sm" data-act="goto:browser">${ic('window')}去浏览器</button>`:'';
    return `<div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(it.email)}</span><span class="ais-job-st">${st}</span></div><div class="ais-job-msg">${esc(it.detail||'')}</div>${act?`<div class="ais-job-acts">${act}</div>`:''}</div>`;
  }).join('');
  return `<div class="ais-job"><div class="ais-job-head"><span>${running?'正在自动登录并导入…':'自动登录任务已完成'}</span><span class="hstack"><span class="mono faint">成功 ${J.summary?.done||0} · 失败 ${J.summary?.failed||0} / ${J.summary?.total||0}</span>${running?`<button type="button" class="btn sm danger" data-act="autostop:${esc(J.id)}">${ic('power')}停止任务</button>`:''}</span></div>${rows}</div>`;
}
function ensureAlLayer(){let el=$('#alpop');if(!el){el=document.createElement('div');el.id='alpop';document.body.append(el);}return el;}
function closeAlPop(dismiss){
  if(dismiss){
    const activeJob=activeAlJob();
    if(activeJob){
      const h=(activeJob.items||[]).find(x=>x.state==='need_human'&&(x.humanUrl||x.viewUrl));
      if(h)ais2Auto.humanDismissedKey=activeJob.id+':'+h.index;
    }
    ais2Auto.manualVncKey='';
  }
  ais2Auto.popUrl='';ais2Auto.popMode='';
  const el=$('#alpop');if(el)el.innerHTML='';
}
function drawAlPop(item,manual=false){
  const el=ensureAlLayer();
  const targetUrl=item?.humanUrl||item?.viewUrl||'';
  if(!item||!targetUrl){closeAlPop(false);return;}
  const mode=item.state==='need_human'?'human':'watch';
  const chipHtml=mode==='human'?'<span class="chip accent"><span class="dot"></span>需点击验证</span>':'<span class="chip good"><span class="dot"></span>VNC 实时画面</span>';
  const msgText=item.detail||(mode==='human'?'请在窗口中完成人机或安全验证':'正在实时查看隔离浏览器操作画面');
  const btnsHtml=`${mode==='human'?`<button type="button" class="btn sm primary" data-act="ais2resume">${ic('check')}我已完成</button>`:''}<button type="button" class="btn sm danger" data-act="ais2cancel">${ic('power')}取消</button><button type="button" class="btn icon ghost" data-act="ais2popclose" aria-label="收起窗口" title="收起窗口">${ic('x')}</button>`;
  if(ais2Auto.popUrl===targetUrl&&el.querySelector('.brp-dlg')){
    const msg=$('#alp-msg');if(msg)msg.textContent=msgText;
    if(ais2Auto.popMode!==mode){
      ais2Auto.popMode=mode;
      const bar=$('#alpop .brp-bar');
      if(bar){
        bar.innerHTML=`<div class="brp-l">${chipHtml}<span class="mono brp-mail">${esc(item.email)}</span><span class="dim" id="alp-msg" style="font-size:12.5px">${esc(msgText)}</span></div><div class="hstack">${btnsHtml}</div>`;
      }
    }
    return;
  }
  ais2Auto.popUrl=targetUrl;ais2Auto.popMode=mode;
  el.innerHTML=`<div class="shade brp-shade"><section class="brp-dlg glass" role="dialog" aria-modal="true" aria-label="${mode==='human'?'完成 Google 验证':'VNC 实时画面'}">
    <div class="brp-bar">
      <div class="brp-l">${chipHtml}<span class="mono brp-mail">${esc(item.email)}</span><span class="dim" id="alp-msg" style="font-size:12.5px">${esc(msgText)}</span></div>
      <div class="hstack">${btnsHtml}</div>
    </div>
    <div class="brp-body"><iframe class="brp-frame" src="${esc(targetUrl)}" title="隔离浏览器 VNC 画面" allow="clipboard-read; clipboard-write; fullscreen"></iframe></div>
  </section></div>`;
}
function syncJobVncPop(j){
  const items=j?.items||[];
  const humanItem=items.find(x=>x.state==='need_human'&&(x.humanUrl||x.viewUrl));
  if(humanItem){
    if(ais2Auto.humanDismissedKey!==j.id+':'+humanItem.index)drawAlPop(humanItem,false);
    return;
  }
  if(ais2Auto.manualVncKey){
    const watchItem=items.find(x=>(j.id+':'+x.index)===ais2Auto.manualVncKey&&x.viewUrl);
    if(watchItem){drawAlPop(watchItem,true);return;}
    ais2Auto.manualVncKey='';
  }
  closeAlPop(false);
}
function paintAis2AutoBoxes(){
  const p=$('#ais2-prev-box');if(p)p.innerHTML=ais2PreviewHtml();
  const j=$('#ais2-job-box');if(j)j.innerHTML=ais2JobHtml();
}
async function parseAis2Input(raw){
  const v=String(raw||'').trim();
  ais2Auto.raw=raw;
  if(!v){ais2Auto.preview=null;ais2Auto.parseErr='';paintAis2AutoBoxes();return;}
  try{
    ais2Auto.preview=await api('POST','api/aistudio2/autologin/parse',{raw:v});
    ais2Auto.parseErr='';
  }catch(e){
    ais2Auto.preview=null;
    ais2Auto.parseErr=errText(e);
  }
  paintAis2AutoBoxes();
}
function stopAis2Poll(){if(ais2Auto.pollTimer){clearInterval(ais2Auto.pollTimer);ais2Auto.pollTimer=null;}}
function startAis2Poll(jobId){
  stopAis2Poll();
  ais2Auto.humanDismissedKey='';
  ais2Auto.pollTimer=setInterval(async()=>{
    if(!me||page!=='aistudio2'){stopAis2Poll();closeAlPop(false);return;}
    try{
      const j=await api('GET','api/aistudio2/autologin/'+encodeURIComponent(jobId));
      ais2Auto.job=j;
      paintAis2AutoBoxes();
      syncJobVncPop(j);
      if(j.state!=='running'){
        stopAis2Poll();ais2Auto.manualVncKey='';closeAlPop(false);
        if(j.summary?.done>0){
          await LOADERS.aistudio2();
          render();
        }
        toast(j.summary?.failed&&!j.summary?.done?'自动登录导入未成功，请查看具体原因':`导入完成：成功 ${j.summary?.done||0} 个`,!!j.summary?.failed&&!j.summary?.done);
      }
    }catch{stopAis2Poll();}
  },1200);
}
function pageAistudio2(){
  const L=D.ais2||[];
  const curStrat=me.ais2Strategy==='drain'?'drain':'round_robin';
  const enabledN=L.filter(a=>a.status==='valid'&&a.enabled!==false).length;
  const wTip='优先级权重（0~100，数字越小越优先使用，默认 50）';
  const list=L.length?`<div class="tbl ais"><div class="tr th"><span>账号</span><span>状态</span><span title="${wTip}">权重</span><span>出口节点</span><span>启用</span><span></span></div>${L.map(a=>{
      const isValid=a.status==='valid';
      const isOn=isValid&&a.enabled!==false;
      const w=a.weight??50;
      const actBtn=isValid
        ?`<button class="btn sm" data-act="ais2check:${esc(a.id)}">重新检测</button>`
        :(a.reason?.kind==='verify'&&cfg.autologinEnabled
          ?`<button type="button" class="btn sm primary" data-act="ais2verify:${esc(a.id)}">${ic('shield')}去验证</button>`
          :a.reason?.actionUrl
            ?`<a class="btn sm primary" href="${esc(a.reason.actionUrl)}" target="_blank" rel="noopener">${ic('ext')}${esc(a.reason.actionLabel||'去验证')}</a>`
            :'');
      return `<div class="tr ${isOn?'':'off'}">
      <div class="ais-who-cell">${aisWho(a,true)}</div>
      <span class="ais-st-cell">${aisState(a)}</span>
      <span class="ais-w-cell"><span class="ais-m-lbl">权重</span><input class="input sm mono ais-w" type="number" min="0" max="100" step="1" value="${w}" data-ais2weight="${esc(a.id)}" data-orig="${w}" aria-label="优先级权重 ${esc(a.label||a.id)}" title="${wTip}"></span>
      <span class="ais-exit-cell">${aisExitSelect(a.id)}</span>
      <span class="ais-sw-cell"><span class="ais-m-lbl">启用</span><button type="button" class="switch" role="switch" aria-checked="${isOn}" ${isValid?'':'disabled title="失效账号请先按提示处理后重新导入"'} aria-label="启用 ${esc(a.label||a.id)}" data-act="ais2toggle:${esc(a.id)}"></button></span>
      <span class="num-r hstack ais-act-cell" style="justify-content:flex-end">${actBtn}<button class="btn sm icon ghost danger" data-act="ais2del:${esc(a.id)}" aria-label="删除">${ic('trash')}</button></span>
    </div>`;
    }).join('')}</div>`:empty('spark','还没有号');
  const slimOn=me.ais2Slim!==false;
  const slimBar=`<span class="sleep-pill" title="开启后下拉列表仅展示主力对话、思考档位与绘图模型；关闭则展示全部 80+ 个官方模型（不影响手填任意模型名调用）">${ic('sliders')}<span>精简模型列表</span><button class="switch" role="switch" aria-checked="${slimOn}" aria-label="精简模型列表" data-act="ais2slim"></button></span>`;
  const tab=ui.ais2Tab==='cookie'?'cookie':'json';
  const addBody=tab==='json'
    ?`<label class="drop" id="ais2-drop">${ic('upload')}<span>选择或拖入买号渠道 JSON / TXT 文件</span><input type="file" id="f-ais2file" accept=".json,.txt,application/json,text/plain"></label>
      <textarea class="input mono mt" id="f-ais2json" rows="3" placeholder="或直接粘贴买号 JSON / 邮箱----密码----辅助邮箱----2FA密钥…" autocomplete="off" spellcheck="false" aria-label="买号账号信息">${esc(ais2Auto.raw)}</textarea>
      <div id="ais2-prev-box">${ais2PreviewHtml()}</div>
      <div id="ais2-job-box">${ais2JobHtml()}</div>`
    :`<textarea class="input mono" id="f-ais2" rows="5" placeholder="粘贴 Cookie-Editor 导出的 JSON、浏览器 Cookie 请求头、Netscape 格式或本站油猴脚本复制的内容…" autocomplete="off" spellcheck="false" aria-label="Cookie">${esc(ais2Auto.cookieDraft)}</textarea>
      <div class="mt hstack" style="flex-wrap:wrap"><button class="btn primary" data-act="ais2up">${ic('upload')}提交</button><label class="btn">${ic('upload')}从文件读取<input type="file" id="f-ais2ckfile" accept=".json,.txt,application/json,text/plain" hidden></label></div>`;
  const stratBar=`<div class="hstack ais-strat-ctl" style="gap:6px;flex-wrap:wrap">
    <div class="seg" role="radiogroup" aria-label="AI Studio 调度模式">${AIS2_STRATS.map(([v,l])=>`<label><input type="radio" name="ais2Strategy" value="${v}" ${curStrat===v?'checked':''}><span>${l}</span></label>`).join('')}</div>
    <button type="button" class="btn sm ghost icon" data-act="ais2strattip" aria-label="调度与权重说明" title="调度与权重说明">${ic('help')}</button>
  </div>`;
  return head('AI Studio',`${slimBar}<button class="btn sm" data-act="ais2models">${ic('layers')}选择模型${me.ais2Models?.length?` (${me.ais2Models.length})`:''}</button><button class="btn primary" data-act="newkey:aistudio2">${ic('plus')}创建密钥</button>`)+
  `<section class="card glass"><div class="card-head"><h2>添加账号</h2>
      <div class="hstack ais-add-ctl" style="gap:6px;flex-wrap:wrap">
        <div class="seg" role="radiogroup" aria-label="添加方式">
          <label><input type="radio" name="ais2Tab" value="json" ${tab==='json'?'checked':''}><span>自动登录 (JSON)</span></label>
          <label><input type="radio" name="ais2Tab" value="cookie" ${tab==='cookie'?'checked':''}><span>粘贴 Cookie</span></label>
        </div>
        <button type="button" class="btn sm ghost icon" data-act="ais2help" aria-label="添加说明" title="添加说明">${ic('help')}</button>
      </div>
    </div>${addBody}</section>
  <section class="card glass"><div class="card-head ais-mine-head"><div class="hstack" style="gap:8px;min-width:0"><h2>我的号</h2>${L.length?cnt(`${enabledN} / ${L.length} 启用`):''}</div>${stratBar}</div>${list}</section>
  ${publicExitNodesCard()}
  ${userExitNodesCard()}
  ${aisUsers(D.ais2All)}
  ${fold('ais2how','简易教程与脚本工具','<span class="chip">站内脚本 v2.0</span>',`
    <div class="ais-tools">
      <a class="btn sm primary" href="${AIS_SCRIPT}" target="_blank" rel="noopener">${ic('download')}一键安装本站油猴脚本</a>
      <a class="btn sm" href="https://www.tampermonkey.net/?browser=chrome" target="_blank" rel="noopener">${ic('ext')}Tampermonkey Beta</a>
      <a class="btn sm" href="https://cookie-editor.com/" target="_blank" rel="noopener">${ic('ext')}Cookie-Editor 扩展</a>
      <a class="btn sm" href="https://aistudio.google.com/" target="_blank" rel="noopener">${ic('ext')}打开 Google AI Studio</a>
    </div>
    <ol class="ais-steps">
      <li><b>方式一 · 自动登录 (JSON)</b>：将买号渠道给的 <code>.json</code> 文件拖入上方「自动登录 (JSON)」（或粘贴 <code>邮箱----密码----辅助邮箱----2FA密钥</code>），选好出口节点后点开始；系统会用隔离浏览器自动算 2FA、同意 AI Studio 条款并绑定同出口节点（自带有效 Cookie 的条目会直接秒导）。若 Google 弹出人机验证、手机短信或邮箱收码，网页会自动弹出交互窗口让你直接点过，点完后台自动接力完成入池。</li>
      <li><b>方式二 · 本地无痕浏览器提 Cookie</b>：开<b>无痕/隐私窗口</b>打开 <a href="https://aistudio.google.com/" target="_blank" rel="noopener">aistudio.google.com</a> 登录并进入对话页 → 用 <b>Cookie-Editor</b> 点 <code>Export → Export as JSON</code>，或用<b>本站油猴脚本</b>点右下角「一键复制 Cookie」粘贴提交。<b>导出后直接关闭无痕窗口，千万不要点退出登录！</b></li>
      <li><b>油猴脚本注意</b>：必须安装 <b>Tampermonkey Beta</b> 并在扩展设置开启全部 Cookie 访问权限，普通正式版油猴无法读取 <code>HttpOnly</code> 核心 Cookie；不装 Beta 建议直接用 Cookie-Editor。</li>
      <li><b>支持协议与防互踢</b>：支持 OpenAI Chat（<code>/v1/chat/completions</code>）、Claude Messages（<code>/v1/messages</code>，支持 Claude Code）、Responses（<code>/v1/responses</code>，支持 Codex）、绘图与 Gemini 原生（<code>/v1beta/models/…</code>）。切勿在别处挂机同一套会话保活，避免 <code>__Secure-1PSIDTS</code> 轮换互踢；报错地区不支持时在「我的号」切美国出口节点即可。</li>
    </ol>`,false)}`;
}
function ais2Admin(L){
  if(!cfg.aistudio2)return '';
  return fold('ais2admin','AI Studio 账号',cnt(L.length),`
    ${L.length?`<div class="tbl ais-admin"><div class="tr th"><span>账号</span><span>归属</span><span>状态</span><span title="0~100，数字越小越优先">权重</span><span></span></div>${L.map(a=>`<div class="tr ${a.status==='valid'&&a.enabled!==false?'':'off'}"><div class="ais-who-cell">${aisWho(a)}</div><span>${esc(a.owner||'—')}</span><span>${aisState(a)}</span><span class="mono faint" title="0~100，数字越小越优先">${a.weight??50}</span><span class="num-r"><button class="btn sm ghost danger" data-act="ais2adel:${esc(a.id)}" aria-label="删除">${ic('trash')}</button></span></div>`).join('')}</div>`:''}
    <div class="mt"><button class="btn sm" data-act="ais2all">${ic('refresh')}全部检测</button></div>`,false);
}

/* Vertex AI（赠金 V） */
const vtxState=a=>!a.active?dotChip('','停用'):a.status==='error'?`<span class="chip bad"${a.statusMessage?` title="${esc(a.statusMessage)}"`:''}><span class="dot"></span>异常</span>`:a.status==='cooldown'?dotChip('warn','冷却'):dotChip('good','正常');
function vtxUsers(L){
  if(!L)return '';
  const by=new Map();
  for(const a of L){const k=a.ownerId;if(!by.has(k))by.set(k,{name:a.owner||'—',on:0,off:0});const u=by.get(k);
    if(a.active)u.on++;else u.off++;}
  const R=[...by.values()].sort((x,y)=>y.on-x.on||x.name.localeCompare(y.name));
  const T=R.reduce((t,u)=>({on:t.on+u.on,off:t.off+u.off}),{on:0,off:0});
  return `<section class="card glass"><div class="card-head"><h2>所有人</h2>${cnt(R.length)}</div>${R.length?`<div class="tbl ais-users"><div class="tr th"><span>用户</span><span class="num-r">启用</span><span class="num-r">停用</span></div>
    ${R.map(u=>`<div class="tr"><span>${esc(u.name)}</span><span class="num-r">${u.on}</span><span class="num-r faint">${u.off}</span></div>`).join('')}
    <div class="tr th"><span>合计</span><span class="num-r">${T.on}</span><span class="num-r">${T.off}</span></div></div>`:empty('users','还没有人上传')}</section>`;
}
function fmtUsd(v){const n=Number(v||0);return '$'+(n>=100?n.toFixed(1):n>=1?n.toFixed(2):n.toFixed(3));}
function vtxBudgetCard(b){
  if(!b)return '';
  const dLim=b.dailyUsd,tLim=b.totalUsdLimit;
  const dPct=dLim?Math.min(100,Math.round(b.todayUsd/dLim*100)):0;
  const tPct=tLim?Math.min(100,Math.round(b.totalUsd/tLim*100)):0;
  const barCls=p=>p>=90?'low':p>=70?'mid':'';
  return `<section class="card glass">
    <div class="card-head">
      <h2>消费估算与限额</h2>
      <div class="hstack">
        <a class="btn sm ghost" href="https://console.cloud.google.com/billing" target="_blank" rel="noopener">${ic('ext')}GCP 账单</a>
        <button type="button" class="btn sm ghost icon" data-act="vtxbudgettip" aria-label="估算说明" title="估算说明">${ic('help')}</button>
      </div>
    </div>
    <div class="vtx-budget-grid">
      <div class="vtx-bcard">
        <div class="vtx-btop"><span>今日估算</span><small class="mono">${b.todayReq||0} 次 · ${fmtTok(b.todayTok||0)}</small></div>
        <div class="vtx-bnum mono">${fmtUsd(b.todayUsd)}${dLim?`<small>/ $${dLim}</small>`:''}</div>
        ${dLim?`<div class="meter ${barCls(dPct)}"><span style="width:${Math.max(dPct,2)}%"></span></div>`:''}
      </div>
      <div class="vtx-bcard">
        <div class="vtx-btop"><span>累计估算</span><div class="hstack" style="gap:6px"><small class="mono">${b.totalReq||0} 次 · ${fmtTok(b.totalTok||0)}</small><button type="button" class="btn sm ghost" data-act="vtxbudgetreset">清零</button></div></div>
        <div class="vtx-bnum mono">${fmtUsd(b.totalUsd)}${tLim?`<small>/ $${tLim}</small>`:''}</div>
        ${tLim?`<div class="meter ${barCls(tPct)}"><span style="width:${Math.max(tPct,2)}%"></span></div>`:''}
      </div>
    </div>
    <div class="vtx-bform">
      <label class="vtx-bfield"><span>日上限 ($)</span><input class="input mono" id="f-vtxdaily" type="number" min="0" max="100000" step="0.5" value="${dLim??''}" placeholder="不限"></label>
      <label class="vtx-bfield"><span>总预算 ($)</span><input class="input mono" id="f-vtxtotal" type="number" min="0" max="100000" step="1" value="${tLim??''}" placeholder="如 280"></label>
      <button type="button" class="btn sm primary" data-act="vtxbudgetsave">保存限额</button>
    </div>
  </section>`;
}
function pageVertex(){
  const V=D.vtx||{accounts:[],models:[],locations:['global','us-central1','us-east5','europe-west1'],budget:null};
  const L=V.accounts||[],locs=V.locations||['global','us-central1'],models=V.models||[];
  const tab=ui.vtxTab==='apikey'?'apikey':'sa';
  const locOpts=(cur)=>locs.map(x=>`<option value="${esc(x)}" ${cur===x?'selected':''}>${esc(x)}</option>`).join('');
  const list=L.length?`<div class="tbl vtx"><div class="tr th"><span>凭证</span><span>区域</span><span>状态</span><span>出口节点</span><span>启用</span><span></span></div>${L.map(a=>{
    const sub=a.kind==='sa'?[a.projectId,a.email].filter(Boolean).join(' · '):`Vertex Express Key ···${a.keyTail||''}`;
    const locCell=a.kind==='sa'?`<select class="select inline" data-vtxloc="${esc(a.id)}" aria-label="区域">${locOpts(a.location||'global')}</select>`:`<span class="chip">global</span>`;
    return `<div class="tr ${a.active?'':'off'}">
      <div class="vtx-who"><div class="hstack" style="gap:6px;min-width:0"><span class="chip ${a.kind==='sa'?'accent':''}">${a.kind==='sa'?'SA':'Key'}</span><b class="mono" title="${esc(a.label)}">${esc(a.label)}</b></div><small class="mono" title="${esc(sub)}">${esc(sub)}</small></div>
      <span>${locCell}</span>
      <span>${vtxState(a)}</span>
      <span>${vtxExitSelect(a.id)}</span>
      <span><button class="switch" role="switch" aria-checked="${a.active}" aria-label="启用 ${esc(a.label)}" data-act="vtxtoggle:${esc(a.id)}"></button></span>
      <span class="num-r hstack" style="justify-content:flex-end;gap:4px">
        <button class="btn sm" data-act="vtxtest:${esc(a.id)}" ${a.active?'':'disabled'}>测试</button>
        <button class="btn sm icon ghost" data-act="vtxedit:${esc(a.id)}" aria-label="备注" title="备注">${ic('pen')}</button>
        <button class="btn sm icon ghost danger" data-act="vtxdel:${esc(a.id)}" aria-label="删除" title="删除">${ic('trash')}</button>
      </span>
    </div>`;
  }).join('')}</div>`:empty('cloud','还没有 Vertex 凭证');

  const addBody=tab==='sa'
    ?`<div class="vtx-bar">
        <select class="select inline" id="f-vtxloc" aria-label="区域">${locOpts(ui.vtxLoc||'global')}</select>
        <input class="input" id="f-vtxnote" maxlength="40" placeholder="备注（可选）" autocomplete="off">
      </div>
      <label class="drop mt" id="vtx-drop">${ic('upload')}<span>选择或拖入 GCP 服务账号 JSON / ZIP 文件</span><input type="file" id="f-vtxfiles" accept=".json,.zip,application/json,application/zip" multiple></label>`
    :`<textarea class="input mono mt" id="f-vtxkeys" rows="4" placeholder="每行一个 Vertex AI Express API Key（如 AQ.Ab8RN…，最多 20 个）" autocomplete="off" spellcheck="false" aria-label="Vertex API Key"></textarea>
      <div class="vtx-bar">
        <input class="input" id="f-vtxnote" maxlength="40" placeholder="备注（可选）" autocomplete="off">
        <button class="btn primary" data-act="vtxkeyadd">${ic('upload')}导入 Key</button>
      </div>`;

  return head('Vertex AI',`${models.length?`<button class="btn sm" data-act="vtxmodels">${ic('layers')}可用模型 (${models.length})</button>`:''}<button class="btn primary" data-act="newkey:vertex">${ic('plus')}创建密钥</button>`)+
  vtxBudgetCard(V.budget)+
  `<section class="card glass">
    <div class="card-head">
      <h2>添加赠金 V 凭证</h2>
      <div class="seg" role="radiogroup" aria-label="凭证类型">
        <label><input type="radio" name="vtxTab" value="sa" ${tab==='sa'?'checked':''}><span>服务账号 JSON</span></label>
        <label><input type="radio" name="vtxTab" value="apikey" ${tab==='apikey'?'checked':''}><span>Express API Key</span></label>
      </div>
    </div>
    ${addBody}
  </section>
  <section class="card glass"><div class="card-head"><h2>我的凭证</h2>${cnt(L.length)}</div>${list}</section>
  ${publicExitNodesCard()}
  ${userExitNodesCard()}
  ${vtxUsers(D.vtxAll)}
  ${fold('vtxhow','支持的协议与获取赠金 V 凭证指南','',`<ol class="ais-steps">
    <li><b>严格隔离不串号</b>：每人凭证独立命名空间，只给自己名下的「Vertex AI」池 API Key 调用，绝不会与别人混用。</li>
    <li><b>支持协议与主力模型</b>：OpenAI Chat（<code>/v1/chat/completions</code>）、OpenAI Responses（<code>/v1/responses</code>）、Claude Messages（<code>/v1/messages</code>）、Gemini 原生（<code>/v1beta/models/…</code>）与 Imagen 绘图。推荐调用 <code>gemini-3.8-flash</code>、<code>gemini-3.5-flash</code>、<code>gemini-3.1-flash-lite</code>、<code>gemini-3.1-pro-preview</code>、<code>gemini-4-argon</code> 等现役模型（Gemini 2.5 系列已由 Google 在 Vertex AI 下线）。</li>
    <li><b>方式一（推荐）：GCP 服务账号 JSON</b>：先在控制台打开 <a href="https://console.cloud.google.com/apis/library/aiplatform.googleapis.com" target="_blank" rel="noopener">Vertex AI API 启用页</a> 确认项目已绑赠金结算并点「启用」，再到 <a href="https://console.cloud.google.com/iam-admin/serviceaccounts" target="_blank" rel="noopener">IAM 服务账号页</a> 新建服务账号并授予「Vertex AI 用户 (<code>roles/aiplatform.user</code>)」角色，点进该账号 →「密钥 → 添加密钥 → 创建新密钥 → JSON」，将下载的 <code>.json</code> 直接拖入上方上传（区域推荐默认 <code>global</code>）。</li>
    <li><b>方式二：Vertex AI Express API Key</b>：前往 <a href="https://console.cloud.google.com/vertex-ai/studio/settings/api-keys" target="_blank" rel="noopener">Vertex AI API 密钥页</a> 生成 <code>AQ.…</code> 开头的 API Key，切到「Express API Key」直接粘贴导入。</li>
    <li><b>赠金说明</b>：Google Cloud \$300 免费试用赠金可用于 Google 第一方 Gemini / Imagen 模型；第三方合作模型（如 Model Garden Claude）按 Google 条款需升级正式结算账号。</li>
  </ol>`,false)}`;
}
function vtxAdmin(L){
  if(!cfg.vertex)return '';
  return fold('vtxadmin','Vertex AI 凭证',cnt(L.length),`
    ${L.length?`<div class="tbl ais-admin">${L.map(a=>`<div class="tr"><span class="mono" title="${esc(a.id)}">${esc(a.label||a.id)}</span><span>${esc(a.owner||'—')}</span><span>${vtxState(a)}</span><span class="faint">${esc(a.location||'global')}</span><span class="num-r"><button class="btn sm ghost danger" data-act="vtxadel:${esc(a.id)}" aria-label="删除">${ic('trash')}</button></span></div>`).join('')}</div>`:''}`,false);
}
function vtxModelsDialog(){
  const ms=D.vtx?.models||[];
  openDialog('Vertex AI 可用模型',`共 ${ms.length} 个模型`,
    ms.length?`<div class="mlist">${ms.map(id=>`<div class="mrow"><b class="mono">${esc(id)}</b><button class="btn sm ghost" data-act="copystr:${esc(id)}">${ic('copy')}复制</button></div>`).join('')}</div>`:empty('layers','请先启用至少一个 Vertex 凭证'),
    `<button class="btn primary" data-act="close">关闭</button>`,true);
}

/* 流量日志 */
function trafficQS(){const t=ui.tr,p=new URLSearchParams({page:t.page,size:t.size});
  if(t.q)p.set('q',t.q);if(t.account)p.set('account',t.account);if(t.user)p.set('user',t.user);if(t.family)p.set('family',t.family);if(t.pool)p.set('pool',t.pool);if(t.err)p.set('errorsOnly','1');return p.toString();}
const CHIPS=[['all','全部'],['f:claude','claude'],['f:gemini','gemini'],['f:flash','flash'],['f:pro','pro'],['f:image','绘图'],['err','仅错误']];
function trChips(){const t=ui.tr;
  const pools=[...(cfg.agm!==false?[['p:private','小锅饭']]:[]),...(cfg.aistudio2?[['p:aistudio2','AI Studio']]:[]),...(cfg.vertex?[['p:vertex','Vertex AI']]:[]),...(cfg.externalPool?[['p:external','嫖一点']]:[])];
  return CHIPS.concat(pools).map(([k,l])=>{
  const on=k==='all'?!t.family&&!t.pool&&!t.err:k==='err'?t.err:k.startsWith('f:')?t.family===k.slice(2):t.pool===k.slice(2);
  return `<button type="button" class="fchip ${k.startsWith('p:')?k.slice(2):''}" aria-pressed="${on}" data-act="trchip:${k}">${l}</button>`;}).join('');}
function trTotals(){const T=D.traffic;return `<span>Total <b>${T.total.toLocaleString()}</b></span><span>OK <b class="good-t">${T.ok.toLocaleString()}</b></span><span>Error <b class="bad-t">${T.error.toLocaleString()}</b></span>`;}
const sec=ms=>ms==null?'—':ms<1000?ms+'ms':(ms/1000).toFixed(ms<1e4?2:1)+'s';
const ntok=n=>n==null?'—':fmtK(n);
function stPill(r){const s=r.status,k=s<300?'good':s===499?'':s<500?'warn':'bad';return `<span class="code-pill ${k}">${s}</span>`;}
const famIc=m=>/claude/i.test(m||'')?CLA:/gpt/i.test(m||'')?GPT:GEM;
function trModel(r){const d=r.upstream&&r.upstream!==r.model;
  return `<span class="tm-a">${famIc(r.model)}<span class="mono" title="${esc(d?r.model+' → '+r.upstream:r.model||'')}">${esc(r.model||'—')}</span></span>${d?`<span class="sub mono">→ ${esc(r.upstream)}${r.effort?` (${esc(r.effort)})`:''}</span>`:r.effort?`<span class="sub">effort ${esc(r.effort)}</span>`:''}`;}
const TKI={in:'<path d="M12 4v16"/><path d="m6 14 6 6 6-6"/>',out:'<path d="M12 20V4"/><path d="m6 10 6-6 6 6"/>',
  cache:'<rect x="3" y="4" width="18" height="5" rx="1.5"/><path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9"/><path d="M10 13h4"/>',
  write:'<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>'};
const tki=k=>`<svg class="tki ${k}" viewBox="0 0 24 24" aria-hidden="true">${TKI[k]}</svg>`;
function trTok(r){if(r.in==null&&r.out==null)return '<span class="faint">—</span>';
  const n=v=>`<b>${fmtK(v||0)}</b>`;
  return `<span class="tk"><span class="tk-l">${tki('in')}${n(r.in)}${tki('out')}${n(r.out)}</span>${r.cache||r.cacheWrite?`<span class="tk-l">${r.cache?tki('cache')+`<b class="c">${fmtK(r.cache)}</b>`:''}${r.cacheWrite?tki('write')+`<b class="w">${fmtK(r.cacheWrite)}</b>`:''}</span>`:''}</span><button type="button" class="tk-i" data-act="tokpop:${r.id}" aria-label="Token 明细">${ic('info')}</button>`;}
function tokPopHTML(r){
  const L=(l,v,x='')=>`<div class="tp-r"><span>${l}${x}</span><b>${Number(v||0).toLocaleString()}</b></div>`;
  const tot=r.total||((r.in||0)+(r.out||0)+(r.think||0));
  return `<h4>Token 明细</h4>${L('输入 Token',r.in)}${L('输出 Token',r.out)}${r.think?L('思考 Token',r.think):''}${L('缓存写入',r.cacheWrite)}${L('缓存读取 Token',r.cache)}<div class="tp-r tp-t"><span>总 Token</span><b>${Number(tot).toLocaleString()}</b></div>`;
}
let tokPin=null;
function showTokPop(btn,pin){
  const id=+btn.dataset.act.slice(7),r=D.traffic?.rows.find(x=>x.id===id);if(!r)return;
  let p=$('#tokpop');if(!p){p=document.createElement('div');p.id='tokpop';p.setAttribute('role','tooltip');document.body.append(p);}
  p.innerHTML=tokPopHTML(r);p.hidden=false;
  const b=btn.getBoundingClientRect(),w=p.offsetWidth,h=p.offsetHeight;
  let x=b.left-w-10,y=b.top+b.height/2-h/2;if(x<8)x=b.right+10;
  p.style.left=Math.max(8,Math.min(x,innerWidth-w-8))+'px';p.style.top=Math.max(8,Math.min(y,innerHeight-h-8))+'px';
  tokPin=pin?id:null;
}
function hideTokPop(force){if(tokPin&&!force)return;const p=$('#tokpop');if(p)p.hidden=true;tokPin=null;}
document.addEventListener('mouseover',e=>{const b=e.target.closest?.('.tk-i');if(b&&!tokPin)showTokPop(b,false);});
document.addEventListener('mouseout',e=>{if(e.target.closest?.('.tk-i'))hideTokPop(false);});
addEventListener('scroll',()=>hideTokPop(true),true);
function trRes(r){const ok=r.result==='ok';return `<span class="res-line">${stPill(r)}<span class="sbadge ${r.stream?'':'plain'}">${r.stream?'流式':'非流'}</span>${r.attempts>1?`<span class="sbadge warn" title="上游共尝试 ${r.attempts} 次">retry ×${r.attempts-1}</span>`:''}</span>${ok?'':`<span class="sub res-why" title="${esc(r.reason||'')}">${esc(r.reason||'')}</span>`}`;}
const poolXs=p=>`<span class="pxs ${p}">${POOL[p]||'AI Studio'}</span>`;
function trTable(){
  const T=D.traffic,adm=T.admin;
  if(!T.rows.length)return empty('activity','没有记录');
  const from=(T.page-1)*T.size+1,to=from+T.rows.length-1,pages=Math.max(1,Math.ceil(T.total/T.size));
  return `<div class="tbl traffic"><div class="tr th"><span>Time</span><span>Status</span><span>Model</span><span class="c-user">${adm?'User / Key':'Key'}</span><span class="c-acc">Account</span><span class="num-r">Tokens</span><span class="num-r">Latency</span></div>
  ${T.rows.map(r=>{const d=new Date(r.ts),md=`${pad(d.getMonth()+1)}-${pad(d.getDate())}`,time=`${md} ${hms(r.ts)}`,slow=r.latency>=30000;
    return `<div class="tr ${r.result==='ok'?'':'bad-row'}">
    <span class="mono c-time">${hms(r.ts)}<span class="sub">${md}</span></span>
    <span class="c-res">${trRes(r)}</span>
    <span class="c-model">${trModel(r)}</span>
    <span class="c-user">${adm?`${esc(r.user||'—')}<span class="sub">${esc(r.key||'—')}</span>`:esc(r.key||'—')}</span>
    <span class="c-acc">${poolXs(r.pool)}<span class="sub mono" title="${esc(r.account||'')}">${esc(r.account||'—')}</span></span>
    <span class="num-r mono c-tok">${trTok(r)}</span>
    <span class="num-r mono c-lat"><span class="${slow?'warn-t':''}">${sec(r.latency)}</span><span class="sub">ttft ${sec(r.ttfb)}</span></span>
    <span class="c-meta">${poolXs(r.pool)}<span class="mono">${esc(r.account||'—')}</span><span class="mono">${ntok(r.in)} in · ${ntok(r.out)} out</span><span class="mono">${sec(r.latency)}</span><span class="mono">${time}</span></span>
  </div>`;}).join('')}</div>
  <div class="pager tr-pager"><small class="faint">${from}–${to} / ${T.total.toLocaleString()}</small>
    <select class="select inline" data-trsize aria-label="每页条数">${[50,100].map(n=>`<option value="${n}" ${T.size===n?'selected':''}>${n} / page</option>`).join('')}</select>
    <button class="btn sm ghost" data-act="trpg:${T.page-1}" ${T.page<=1?'disabled':''} aria-label="上一页">‹</button><span class="pg-jump mono faint"><input class="input sm mono" type="number" min="1" max="${pages}" value="${T.page}" data-trpage aria-label="跳到第几页"> / ${pages}</span><button class="btn sm ghost" data-act="trpg:${T.page+1}" ${T.page>=pages?'disabled':''} aria-label="下一页">›</button></div>`;
}
function pageTraffic(){
  const T=D.traffic,t=ui.tr;
  return `<div class="tr-bar">
    <input class="input sm tr-q" data-trq value="${esc(t.q)}" placeholder="搜索模型、状态码、原因" aria-label="搜索模型、状态码或原因">
    <select class="select inline" data-trf="account" aria-label="账号"><option value="">全部账号</option>${T.accounts.map(a=>`<option value="${esc(a.id)}" ${t.account===a.id?'selected':''}>${esc(a.email||a.id)}</option>`).join('')}</select>
    ${T.admin?`<select class="select inline" data-trf="user" aria-label="用户"><option value="">全部用户</option>${T.users.map(u=>`<option value="${u.id}" ${String(t.user)===String(u.id)?'selected':''}>${esc(u.name)}</option>`).join('')}</select>`:''}
    <span class="tr-tot" id="tr-tot">${trTotals()}</span>
    <span class="tr-tools"><button class="btn sm ghost icon" data-act="trrefresh" aria-label="刷新">${ic('refresh')}</button><span class="switch-field sm"><button class="switch" role="switch" aria-checked="${t.auto}" aria-label="自动刷新" data-act="trauto"></button><small>Auto</small></span></span>
  </div>
  <div class="fchips" id="tr-chips">${trChips()}</div>
  <div id="tr-body">${trTable()}</div>`;
}
async function refreshTraffic(){
  D.traffic=await api('GET','api/traffic?'+trafficQS());
  const b=$('#tr-body');if(!b)return;
  b.innerHTML=trTable();$('#tr-tot').innerHTML=trTotals();$('#tr-chips').innerHTML=trChips();
}
function pageLogs(){
  const seg='';
  const body=pageTraffic();
  return head('流量日志',seg)+`<section class="card glass">${body}</section>`;
}

function themePref(){try{return localStorage.getItem('agy-theme')||'auto'}catch(e){return 'auto'}}
/* 输入上限：所有密钥共用，按估算的输入 Token 拦截 */
const INLIM=[[0,'不限'],[100000,'10 万'],[200000,'20 万'],[500000,'50 万']];
function inputLimitCard(){
  const v=me.inputLimit||0,preset=INLIM.some(x=>x[0]===v);
  return `<section class="card glass"><div class="card-head"><h2>输入上限</h2><button type="button" class="btn sm ghost icon" data-act="inlimtip" aria-label="输入上限说明" title="说明">${ic('help')}</button></div>
    <div class="row"><div class="seg" role="radiogroup" aria-label="输入上限">${INLIM.map(([n,l])=>`<label><input type="radio" name="inlim" value="${n}" ${preset&&v===n?'checked':''}><span>${l}</span></label>`).join('')}</div>
    <div class="hstack"><small class="faint">自定义</small><input class="input" type="number" min="0.1" max="1000" step="0.1" data-inlim value="${v&&!preset?+(v/1e4).toFixed(1):''}" placeholder="—" aria-label="自定义输入上限（万 Token）" style="width:90px"><small>万 Token</small></div></div></section>`;
}
function pageProfile(){
  const isPw=String(me.discordId).startsWith('local:')||!!(me.username&&!cfg.discord);
  return head('个人中心')+
  `<section class="card glass"><div class="row"><div class="hstack" style="gap:14px"><span class="avatar lg">${esc((me.name||'?')[0])}</span><div><h2 style="font-size:20px">${esc(me.name)}</h2><small>@${esc(me.username||me.handle)}</small></div></div><span class="chip good">${ic('check')}${isPw?'账号密码登录':'Discord 已登录'}</span></div></section>
  <section class="card glass"><div class="card-head"><h2>我的权限</h2><span class="chip">${me.role==='admin'?'管理员':'普通用户'}</span></div>
    ${isPw?'':`<div class="rule"><h3>Discord 身份组</h3><div class="val"><span class="chip good">已验证</span></div></div>`}
    ${cfg.agm!==false?`<div class="rule"><h3>小锅饭</h3><div class="val"><span class="chip good">已开启</span></div></div>`:''}
    ${cfg.aistudio2?`<div class="rule"><h3>AI Studio 池</h3><div class="val"><span class="chip good">已开启</span></div></div>`:''}
    ${cfg.externalPool?`<div class="rule"><h3>嫖一点</h3><div class="val"><span class="chip good">已开启</span></div></div>`:''}
  </section>
  ${me.oldAccounts?`<section class="card glass"><div class="card-head"><h2>导出我的旧凭证</h2>${cnt(me.oldAccounts)}</div>
    <div class="hstack"><button class="btn sm" data-act="exportold:zip">${ic('download')}导出 ZIP</button><button class="btn sm" data-act="exportold:json">${ic('download')}导出 JSON</button></div></section>`:''}
  ${me.username?`<section class="card glass"><div class="row"><h2>密码</h2><button class="btn" data-act="changepw">${ic('lock')}修改密码</button></div></section>`:''}
  ${rotationCard()}
  ${inputLimitCard()}
  <section class="card glass"><div class="row"><h2>退出</h2><button class="btn" data-act="logout">${ic('logout')}退出登录</button></div></section>`;
}

/* 管理员后台 */
function secretField(label,key,isSet){
  return `<span>${label}</span><div class="hstack">${isSet&&!ui['replace_'+key]?`<span class="chip good">已设置</span><button class="btn sm" data-act="replace:${key}">替换</button>${key==='botToken'?`<button class="btn sm ghost danger" data-act="clearbot">清除</button>`:''}`
    :`<input class="input mono" type="password" autocomplete="off" data-site="${key}" style="flex:1">`}</div>`;
}

const FOLD=(()=>{try{return JSON.parse(localStorage.getItem('agy-fold')||'{}')}catch(e){return {}}})();
function fold(id,title,badge,body,def=true,sub=''){
  return `<details class="card glass fold" data-fold="${id}" ${(FOLD[id]??def)?'open':''}><summary class="card-head"><div><h2>${title}</h2>${sub?`<p>${sub}</p>`:''}</div><span class="fold-b">${badge||''}</span>${ic('chev')}</summary>${body}</details>`;
}
const cnt=n=>`<span class="chip">${n}</span>`;
const dotChip=(k,t)=>`<span class="chip ${k}"><span class="dot"></span>${t}</span>`;
const PG=20;
const LISTS={
  users:{cls:'users',items:()=>D.admin.users,text:x=>[x.name,x.handle,x.username,x.discordId].join(' '),
    cols:[['name','用户'],['active','状态','c-st'],['accounts','AI Studio','num-r'],['keys','Keys','num-r c-n'],['reqToday','今日','num-r c-n'],['reqTotal','总计','num-r c-n'],['lastActive','最近活跃','num-r c-n']],
    row:x=>{const z=v=>`<span class="num-r mono ${v?'':'zero'}">${(v||0).toLocaleString()}</span>`;
      const subText=x.username?(x.handle&&x.handle!==x.username?`@${x.username} · @${x.handle}`:`@${x.username}`):(x.handle?`@${x.handle}`:x.discordId);
      const subTip=x.discordId?`Discord ID: ${x.discordId}`:(x.handle&&x.handle!==x.username?`Discord: @${x.handle}`:subText);
      return `<div class="tr ${x.active?'':'off'}">
      <span class="u-cell"><span class="avatar sm">${esc((x.name||'?')[0])}</span><span class="u-n"><span class="u-t"><strong title="${esc(x.name)}">${esc(x.name)}</strong>${x.role==='admin'?'<span class="tier pro">Admin</span>':''}</span><span class="sub mono" title="${esc(subTip)}">${esc(subText)}</span></span></span>
      <span class="c-st"><span class="u-st ${x.active?'good':'bad'}"><span class="sdot ${x.active?'good':'bad'}"></span>${x.active?'正常':'已停用'}</span></span>
      ${z(x.accounts)}<span class="num-r mono c-n ${x.keys?'':'zero'}">${x.keys}</span>
      <span class="num-r mono c-n ${x.reqToday?'':'zero'}">${(x.reqToday||0).toLocaleString()}</span><span class="num-r mono c-n ${x.reqTotal?'':'zero'}">${(x.reqTotal||0).toLocaleString()}</span>
      <span class="num-r mono faint c-n">${x.lastActive?mdhm(x.lastActive):'—'}</span>
      <span class="u-act">${x.username?`<button class="btn sm ghost icon" data-act="resetpw:${x.id}" aria-label="重置 ${esc(x.name)} 的密码" title="重置密码">${ic('lock')}</button>`:''}${x.id===me.id?'':`<button class="switch" role="switch" aria-checked="${x.active}" aria-label="${x.active?'停用':'启用'} ${esc(x.name)}" title="${x.active?'停用':'启用'}" data-act="user:${x.id}"></button>`}</span></div>`;}},
  fleet:{cls:'fleet',head:`<div class="tr th"><span>账号</span><span>状态</span><span></span></div>`,items:()=>D.admin.accounts||[],text:a=>[a.email,a.id,a.owner].join(' '),row:a=>{const [k,,why]=accState(a);return `<div class="tr ${a.active?'':'off'}">
      <span class="u-cell"><span class="avatar sm" title="${esc(a.owner||'无主')}">${esc((a.owner||'?')[0])}</span><span class="u-n"><strong class="mono" title="${esc(a.email||a.id)}">${esc(a.email||a.id)}</strong><span class="sub">${esc(a.owner||'无主')}</span></span></span>
      <span class="f-st"><span class="u-st ${k==='bad'?'bad':''}"><span class="sdot ${k||'idle'}"></span>${esc(accState(a)[1])}</span>${why?`<span class="sub" title="${esc(why)}">${esc(why)}</span>`:''}${modelCds(a).length?`<span class="sub" title="${esc(modelCds(a).map(c=>`${c.model} · ${c.text} · ${recover(c.retryAt)}`).join('\n'))}">${modelCds(a).length} 个模型冷却中</span>`:''}</span>
      <span class="u-act">${a.action?.url?`<a class="btn sm ghost icon" href="${esc(a.action.url)}" target="_blank" rel="noopener noreferrer" aria-label="${ACT[a.action.kind]||ACT.verify}" title="${ACT[a.action.kind]||ACT.verify}">${ic('ext')}</a><button class="btn sm ghost icon" data-act="copyurl:${esc(a.id)}" aria-label="复制链接" title="复制链接">${ic('copy')}</button>`:''}<button class="btn sm ghost icon" data-act="amodels:${esc(a.id)}" aria-label="模型" title="模型">${ic('layers')}</button><button class="switch" role="switch" aria-checked="${a.active}" aria-label="启用 ${esc(a.email)}" data-act="fleet:${esc(a.id)}"></button></span></div>`;}},
};
function pagedList(k){
  const L=LISTS[k],A=D.admin,q=(ui['q_'+k]||'').trim().toLowerCase();
  let all=L.items().filter(x=>!q||L.text(x).toLowerCase().includes(q));
  const so=ui['s_'+k];
  if(so){const {c,d}=so;all=[...all].sort((a,b)=>{const x=a[c],y=b[c];const r=typeof x==='string'||typeof y==='string'?String(x??'').localeCompare(String(y??''),'zh'):(Number(x)||0)-(Number(y)||0);return d*r;});}
  const head=L.head||`<div class="tr th">${L.cols.map(([c,t,cls=''])=>`<button type="button" class="sort ${cls} ${so?.c===c?'on':''}" data-act="sort:${k}:${c}">${t}${so?.c===c?(so.d>0?' ↑':' ↓'):''}</button>`).join('')}<span></span></div>`;
  const pages=Math.max(1,Math.ceil(all.length/PG)),p=Math.min(Math.max(1,ui['p_'+k]||1),pages);ui['p_'+k]=p;
  const rows=all.slice((p-1)*PG,p*PG).map(L.row).join('')||`<div class="tr"><span class="faint">无结果</span></div>`;
  const pager=pages>1?`<div class="pager"><button class="btn sm ghost" data-act="pg:${k}:${p-1}" ${p<=1?'disabled':''} aria-label="上一页">‹</button><span class="mono faint">${p} / ${pages}</span><button class="btn sm ghost" data-act="pg:${k}:${p+1}" ${p>=pages?'disabled':''} aria-label="下一页">›</button></div>`:'';
  return `<div class="tbl ${L.cls}">${head}${rows}</div>${pager}`;
}
function refreshList(k){const el=document.getElementById('pg-'+k);if(el)el.innerHTML=pagedList(k);}
function pageUsers(){
  const U=D.admin.users,act=U.filter(x=>x.active).length;
  return head('用户管理',`${cfg.discord?`<button class="btn" data-act="syncusers">${ic('refresh')}同步昵称</button>`:''}<button class="btn primary" data-act="newuser">${ic('plus')}添加账号</button>`)+
  `<div class="grid g3">
    <div class="stat glass"><div class="label">${ic('users')}用户</div><div class="num">${U.length}</div><small>${act} 个正常</small></div>
    <div class="stat glass mine"><div class="label">${ic('spark')}AI Studio</div><div class="num">${U.reduce((n,x)=>n+x.accounts,0)}</div></div>
    <div class="stat glass"><div class="label">${ic('activity')}今日请求</div><div class="num">${U.reduce((n,x)=>n+x.reqToday,0).toLocaleString()}</div></div>
  </div>
  <section class="card glass">
    <div class="card-head"><h2>全部用户</h2>${cnt(U.length)}<div class="search-sm">${ic('search')}<input class="input sm" data-search="users" value="${esc(ui.q_users||'')}" placeholder="搜索名字 / 用户名 / ID" aria-label="搜索用户"></div></div>
    <div id="pg-users">${pagedList('users')}</div>
  </section>`;
}

const ADM_TABS=[['ov','总览'],['pool','号池'],['exit','分流'],['site','站点']];
function admTab(v){ui.admTab=v;try{localStorage.setItem('agy-admtab',v);}catch(err){}render();}

function exitTab(){
  const E=D.admin?.exits||{nodes:[],accounts:[]};
  const N=E.nodes||[],ALL=E.accounts||[];
  const kind=ui.exitKind||'all';
  const agmCnt=ALL.filter(x=>x.kind==='agm').length,aisCnt=ALL.filter(x=>x.kind==='ais2').length,vtxCnt=ALL.filter(x=>x.kind==='vertex').length;
  const boundCnt=ALL.filter(x=>x.nodeId).length;
  const directAct=ALL.filter(x=>x.active&&!x.nodeId).length;
  const okNodes=N.filter(n=>n.delay===null||n.delay>0).length;
  const delayBadge=d=>d==null?dotChip('','未测'):(d>0?dotChip('good',d+'ms'):dotChip('bad','超时'));
  const stBadge=a=>!a.active?dotChip('','停用'):(a.state==='ok'||a.state==='active'?dotChip('good','正常'):dotChip('warn',a.state||'异常'));
  const q=(ui.exitQ||'').trim().toLowerCase();
  const filt=ALL.filter(x=>(kind==='all'||x.kind===kind)&&(!q||x.label.toLowerCase().includes(q)||x.id.toLowerCase().includes(q)));
  const opts=cur=>{const known=!cur||N.some(n=>n.id===cur);return `<option value="" ${!cur?'selected':''}>本机直连</option>`+(known?'':`<option value="${esc(cur)}" selected disabled>${cur.startsWith('usr:')?'用户私有节点 ('+esc(cur)+')':'旧节点 ('+esc(cur)+')'}</option>`)+N.map(n=>`<option value="${esc(n.id)}" ${cur===n.id?'selected':''}>${esc(n.name)} (${esc(n.ip)})</option>`).join('');};
  const swBar=`<div class="card glass" style="padding:12px 16px;margin-bottom:12px"><div class="rule sw-rule" style="border:0;padding:0;margin:0"><h3>节点分流总开关</h3><div class="hstack">${E.enabled!==false?dotChip('good','已开启'):dotChip('','已关闭 · 全部直连')}<button class="switch" role="switch" aria-checked="${E.enabled!==false}" aria-label="节点分流总开关" data-act="exittoggle"></button></div></div></div>`;
  return swBar+`<div class="grid g3">
    <div class="stat glass"><div class="label">${ic('wifi')}可用出口</div><div class="num">${okNodes}<small class="faint">/${N.length}</small></div></div>
    <div class="stat glass give"><div class="label">${ic('sliders')}已分流账号</div><div class="num">${boundCnt}<small class="faint">/${ALL.length}</small></div></div>
    <div class="stat glass"><div class="label">${ic('spark')}活跃直连</div><div class="num">${directAct}</div></div>
  </div>
  ${fold('exit-nodes','公共出口节点',cnt(N.length),`
    <div class="fold-tools">
      <button class="btn sm" data-act="exittest">${ic('activity')}测节点延迟</button>
    </div>
    <div class="tbl exit-nodes">
      <div class="tr th"><span>节点</span><span>端口</span><span>出口 IP</span><span>延迟</span><span class="num-r">挂载数</span></div>
      ${N.map(n=>`<div class="tr">
        <span>${n.vip?'<span class="chip accent">VIP</span> ':''}<b>${esc(n.name)}</b></span>
        <span class="mono faint">:${n.port}</span>
        <span class="mono">${esc(n.ip)}</span>
        <span>${delayBadge(n.delay)}</span>
        <span class="num-r mono">${(n.agmCount||0)+(n.ais2Count||0)+(n.vertexCount||0)}</span>
      </div>`).join('')}
    </div>`)}
  ${fold('exit-accs','账号分流明细',cnt(filt.length),`
    <div class="fold-tools">
      <div class="seg" role="radiogroup" aria-label="账号池筛选"><label><input type="radio" name="exitKind" value="all" ${kind==='all'?'checked':''}><span>全部 ${ALL.length}</span></label><label><input type="radio" name="exitKind" value="agm" ${kind==='agm'?'checked':''}><span>小锅饭 ${agmCnt}</span></label><label><input type="radio" name="exitKind" value="ais2" ${kind==='ais2'?'checked':''}><span>AI Studio ${aisCnt}</span></label>${cfg.vertex?`<label><input type="radio" name="exitKind" value="vertex" ${kind==='vertex'?'checked':''}><span>Vertex ${vtxCnt}</span></label>`:''}</div>
      <div class="search-sm">${ic('search')}<input class="input sm" id="exit-q" value="${esc(ui.exitQ||'')}" placeholder="搜索账号" aria-label="搜索账号"></div>
    </div>
    <div class="tbl exit-accs">
      <div class="tr th"><span>账号</span><span>池子</span><span>状态</span><span>出口节点</span></div>
      ${filt.map(a=>`<div class="tr ${a.active?'':'off'}">
        <span class="mono" title="${esc(a.id)}">${esc(a.label)}</span>
        <span><span class="chip">${a.kind==='agm'?'小锅饭':a.kind==='vertex'?'Vertex AI':'AI Studio'}</span></span>
        <span>${stBadge(a)}</span>
        <span><select class="select inline" data-exitkind="${a.kind}" data-exitid="${esc(a.id)}" aria-label="出口节点">${opts(a.nodeId)}</select></span>
      </div>`).join('')}
    </div>`)}`;
}

function extPoolAdmin(L){
  const list=Array.isArray(L)?L:[];
  const onCnt=list.filter(x=>x.enabled).length;
  const badge=onCnt?dotChip('good',`${onCnt}/${list.length} 启用`):dotChip('',list.length?'已全部停用':'未配置');
  const rows=list.length?`<div class="tbl ext-admin"><div class="tr th"><span>外站 API</span><span>开放模型</span><span>状态</span><span></span></div>${list.map(x=>`<div class="tr ${x.enabled?'':'off'}">
    <span class="u-n"><strong>${esc(x.name)}</strong><span class="sub mono" title="${esc(x.baseUrl)}">${esc(x.baseUrl)}${x.keyTail?` · ···${esc(x.keyTail)}`:''}</span></span>
    <span>${x.modelsAllow?.length?`<span class="chip accent" title="${esc(x.modelsAllow.join('\n'))}">限 ${x.modelsAllow.length} 个</span>`:'<span class="chip">全部模型</span>'}</span>
    <span>${x.enabled?dotChip('good','启用'):dotChip('','停用')}</span>
    <span class="u-act">
      <button class="btn sm ghost icon" data-act="extedit:${x.id}" aria-label="编辑 ${esc(x.name)}" title="编辑">${ic('pen')}</button>
      <button class="btn sm ghost danger icon" data-act="extdel:${x.id}" aria-label="删除 ${esc(x.name)}" title="删除">${ic('trash')}</button>
      <button class="switch" role="switch" aria-checked="${x.enabled}" aria-label="${x.enabled?'停用':'启用'} ${esc(x.name)}" data-act="exttog:${x.id}"></button>
    </span>
  </div>`).join('')}</div>`:'<p class="faint mt">暂无外站 API。添加并启用后，全站用户可在「API 密钥」页创建「嫖一点」共享密钥。</p>';
  return fold('extpool','外站 API（嫖一点）',badge,`<div class="fold-tools"><button class="btn sm primary" data-act="extadd">${ic('plus')}添加外站 API</button></div>${rows}`,true);
}
function pageAdmin(){
  const A=D.admin,u=A.usage,s=A.site,siteOK=s.clientId&&s.clientSecretSet;
  const tab=ADM_TABS.some(t=>t[0]===ui.admTab)?ui.admTab:'ov';
  const tabs=`<div class="seg full adm-tabs" role="radiogroup" aria-label="后台分区">${ADM_TABS.map(([v,l])=>`<label><input type="radio" name="admTab" value="${v}" ${tab===v?'checked':''}><span>${l}</span></label>`).join('')}</div>`;
  const fleetCard=cfg.agm!==false?fold('fleet','AGY小锅饭',cnt((A.accounts||[]).length),`
    <div class="fold-tools"><div class="search-sm">${ic('search')}<input class="input sm" data-search="fleet" value="${esc(ui.q_fleet||'')}" placeholder="搜索邮箱 / 号主" aria-label="搜索凭证"></div></div>
    <div id="pg-fleet">${pagedList('fleet')}</div>`,true):'';
  const body={
    ov:()=>`<div class="grid g3">
    <div class="stat glass"><div class="label">${ic('activity')}今日请求</div><div class="num">${u.total.toLocaleString()}</div></div>
    <div class="stat glass"><div class="label">${ic('alert')}无可用账号</div><div class="num">${u.rejected}</div></div>
    <div class="stat glass"><div class="label">${ic('chart')}今日 Token</div><div class="num">${fmtTok(u.tokens)}</div></div>
  </div>
  ${annAdmin()}`,
    exit:()=>exitTab(),
    pool:()=>`${extPoolAdmin(A.extPool||[])}${fleetCard}${ais2Admin(A.ais2||[])}${vtxAdmin(A.vertex||[])}`,
    site:()=>`${fold('site','Discord 登录',siteOK?dotChip('good','已配置'):dotChip('bad','未配置'),`
    <div class="kv">
      <span>站点地址</span><input class="input mono" data-site="publicURL" value="${esc(s.publicURL)}" placeholder="https://pot.example.com">
      <span>Redirect URI</span><div class="code"><span>${esc(s.redirectURI||'—')}</span><button class="btn sm ghost" data-act="copy:redirect" ${s.redirectURI?'':'disabled'}>${ic('copy')}复制</button></div>
      <span>Client ID</span><input class="input mono" data-site="clientId" value="${esc(s.clientId)}">
      ${secretField('Client Secret','clientSecret',s.clientSecretSet)}
      <span>Guild ID</span><input class="input mono" data-site="guildId" value="${esc(s.guildId)}">
      <span>Role IDs</span><input class="input mono" data-site="roleIds" value="${esc(s.roleIds)}">
      ${secretField('Bot Token','botToken',s.botTokenSet)}
      <span>管理员 Discord ID</span><input class="input mono" data-site="adminIds" value="${esc(s.adminIds)}">
    </div>
    <div class="mt-l"><button class="btn primary" data-act="savesite">保存</button></div>`,!siteOK)}
  ${botCard(A.bot,s)}
  ${brAdmin(A.br)}`,
  }[tab];
  return head('管理员后台')+tabs+body();
}
function botExtModelOptions(list,cur){
  if(!Array.isArray(list)||!list.length)return '';
  const hasCur=!!cur&&list.includes(cur);
  const head=hasCur?'':`<option value="" selected>已加载 ${list.length} 个模型，点此选择…</option>`;
  return head+list.map(m=>`<option value="${esc(m)}" ${m===cur?'selected':''}>${esc(m)}</option>`).join('');
}
function botChatForm(C){
  if(!C)return '';
  const srcs=C.sources||[{id:'agm',name:'小锅饭（AGM）',models:C.models||[]}];
  const opts=srcs.map(s=>{const ms=s.id===C.source&&!s.models.includes(C.model)?[C.model,...s.models]:s.models;
    return `<optgroup label="${esc(s.name)}">${ms.map(m=>`<option value="${esc(s.id+'|'+m)}" ${s.id===C.source&&m===C.model?'selected':''}>${esc(m)}</option>`).join('')||'<option disabled>（读不到模型列表）</option>'}</optgroup>`;}).join('');
  const extModels=Array.isArray(ui.botExtModels)?ui.botExtModels:[];
  const extCur=C.external?.model||'';
  return `<div class="bchat mt-l"><h3>@ 机器人问答</h3>
    <div class="rule"><h3>模型</h3><select class="select" id="bc-model" aria-label="问答模型">${opts}<option value="external|" ${C.source==='external'?'selected':''}>独立 API</option></select></div>
    <div id="bc-external" ${C.source==='external'?'':'hidden'}>
      <label>API 地址<input class="input" id="bc-url" value="${esc(C.external?.url||'')}" placeholder="https://example.com/v1"></label>
      <label>API 密钥<input class="input" id="bc-key" type="password" autocomplete="new-password" placeholder="${C.external?.keySet?'已保存，留空保持原密钥':'填写 API Key'}"></label>
      <div class="bc-field"><label for="bc-external-model">模型名</label><div class="bc-model-row"><input class="input" id="bc-external-model" value="${esc(extCur)}" placeholder="填写或加载上游提供的模型名"><button type="button" class="btn sm" id="bc-load-models" data-act="botextmodels">${ic('refresh')}加载模型</button></div></div>
      <select class="select" id="bc-external-pick" aria-label="选择已加载的站外模型" ${extModels.length?'':'hidden'}>${botExtModelOptions(extModels,extCur)}</select>
    </div>
    <div class="bc-p"><div class="row"><h3>预设提示词${C.custom?' <span class="chip accent">自定义</span>':' <span class="chip">默认</span>'}</h3>
      <div class="hstack"><label class="btn sm">${ic('upload')}上传 .txt / .md<input type="file" id="f-botprompt" accept=".txt,.md,text/plain,text/markdown" hidden></label><button class="btn sm ghost" data-act="botpromptreset">恢复默认</button></div></div>
      <textarea class="input mono" id="bc-prompt" rows="12" spellcheck="false" aria-label="预设提示词">${esc(C.prompt)}</textarea></div>
    <div class="mt"><button class="btn sm primary" data-act="botchatsave">保存</button></div>
    <div class="bc-p"><div class="row"><h3>知识库 <span class="chip">${(D.admin.kb||[]).length} 篇</span></h3>
      <label class="btn sm">${ic('upload')}上传 .md / .txt（可多选）<input type="file" id="f-kb" accept=".txt,.md,text/plain,text/markdown" multiple hidden></label></div>
      <div class="hstack"><input class="input sm" id="kb-url" placeholder="或粘贴网页地址导入，例如 https://docs.sillytavern.app/…" style="flex:1"><button class="btn sm" data-act="kburl">导入网页</button></div>
      <div class="kb-list">${(D.admin.kb||[]).map(d=>`<div class="kb-row"><span class="kb-t" title="${esc(d.source||'')}">${esc(d.title)}</span><small class="faint mono">${(d.size/1000).toFixed(1)}k 字${d.source?' · 网页':''}</small><button class="btn sm ghost danger icon" data-act="kbdel:${d.id}" aria-label="删除 ${esc(d.title)}">${ic('trash')}</button></div>`).join('')||'<small class="faint">还没有文档</small>'}</div></div></div>`;
}
function botCard(B,s){
  if(!B)return `<section class="card glass"><div class="card-head"><h2>Discord 机器人</h2></div><p class="faint">读取失败，点右上角刷新再试</p></section>`;
  const step=(n,done,title,body)=>`<div class="bstep ${done?'done':''}"><span class="bnum">${done?ic('check'):n}</span><div class="bbody"><b>${title}</b>${body}</div></div>`;
  const ready=B.inGuild&&B.channelId&&B.connected;
  let s1;
  if(!B.tokenSet)s1=`<small>先在上面「Discord 登录」里填好 Bot Token 并保存</small>`;
  else if(B.error==='bad_token')s1=`<small class="bad-t">Bot Token 无效，请在上面「Discord 登录」里替换</small>`;
  else if(!B.guildSet)s1=`<small>先在上面「Discord 登录」里填好 Guild ID（服务器 ID）</small>`;
  else if(B.inGuild)s1=`<small>「${esc(B.botName||'机器人')}」已经在服务器里</small>`;
  else s1=`<small>点下面的按钮，在弹出的页面里选你的服务器，点「授权」。完成后回来点「刷新」</small><div class="hstack mt"><a class="btn sm primary" href="${esc(B.invite)}" target="_blank" rel="noopener noreferrer">${ic('ext')}邀请机器人进服务器</a><button class="btn sm" data-act="botrefresh">${ic('refresh')}刷新</button></div>`;
  const s2=B.inGuild?`<small>号出问题的提醒和每日日报都发到这里。机器人要能在这个频道发言</small>
    <div class="bpick mt"><select class="select" data-site="botChannelId" aria-label="频道"><option value="">选择频道</option>${B.channels.map(c=>`<option value="${esc(c.id)}" ${B.channelId===c.id?'selected':''}># ${esc(c.name)}</option>`).join('')}</select>
    <select class="select" data-site="dailyHour" aria-label="日报时间"><option value="-1" ${B.dailyHour===-1?'selected':''}>不发日报</option>${Array.from({length:24},(_,h)=>`<option value="${h}" ${B.dailyHour===h?'selected':''}>每天 ${pad(h)}:00 发日报</option>`).join('')}</select>
    <button class="btn sm primary" data-act="savesite">保存</button></div>
    <small class="faint mt">找不到的话（比如已归档的子区），在 Discord 里右键它 →「复制频道 ID」，选好日报时间后在这里粘贴并保存：</small>
    <div class="bpick"><input class="input sm mono" id="bot-ch-id" placeholder="频道或子区 ID" style="max-width:240px"><button class="btn sm" data-act="botchid">用这个 ID</button></div>`:`<small class="faint">完成第 1 步后出现</small>`;
  const s3=B.connected?`<small>已连接，频道里输入 <span class="mono">/我的号</span> 或 <span class="mono">/今日榜</span> 试试</small>`
    :B.tokenSet&&!B.error?`<small>自动把 Interactions Endpoint URL 填到 Discord 开发者后台，并注册命令</small><div class="mt"><button class="btn sm primary" data-act="botconnect">一键连接</button></div>`:`<small class="faint">完成第 1 步后可用</small>`;
  return fold('bot','Discord 机器人',ready?dotChip('good','已启用'):dotChip('','未完成'),`
    ${swRule('@ 人','mentions',D.admin.sw?.mentions!==false)}
    ${D.admin.sw?.mentions!==false?swRule('仅补货通知','stockOnly',!!D.admin.sw?.stockOnly,'sw-sub'):''}
    ${stockBox(D.admin.stock)}
    ${swRule('主动发消息','proactive',!!D.admin.sw?.proactive)}
    <div class="bsteps">${step(1,B.inGuild,'邀请机器人进服务器',s1)}${step(2,B.inGuild&&!!B.channelId,'选择提醒频道',s2)}${step(3,B.connected,'连接斜杠命令',s3)}${step(4,!!B.chat?.connected,'@ 机器人问答',B.chat?.connected?`<small>已上线，在频道里 @ 机器人问报错或排行（模型 <span class="mono">${esc(B.chat.model)}</span>，${B.chat.source==='external'?'独立 API':B.chat.source?.startsWith('up:')?'外部上游':'管理员自己的号'}）</small>`:B.chat?.error?`<small class="bad-t">${esc(B.chat.error)}</small><small class="faint">打开后等几分钟会自动重连</small>`:`<small class="faint">连接中…（需要在 Discord 开发者后台 Bot 页面打开 Message Content Intent）</small>`)}</div>
    ${B.inGuild&&B.channelId?`<div class="mt-l"><button class="btn sm" data-act="bottest">发一条测试消息</button></div>`:''}
    ${botChatForm(D.admin.botchat)}`,!ready);
}
function stockBox(S){
  if(!S)return '';
  const w=new Set(S.watched),seen=new Set(S.items.map(x=>x.id));
  const row=(id,name,tags)=>`<label class="mp-row"><input type="checkbox" data-act="stockck" value="${id}" ${w.has(id)?'checked':''}><span class="stk-name">#${id} ${esc(name)}</span>${tags}</label>`;
  const rows=S.items.map(x=>row(x.id,x.name,`<span class="mp-src ${x.stock>0?'stk-in':''}">${x.stock>0?'有货 '+x.stock:'缺货'}</span><span class="mp-src">¥${x.price}</span>`))
    .concat(S.watched.filter(id=>!seen.has(id)).map(id=>row(id,'','<span class="mp-src">已下架</span>')));
  return `<div class="stk"><div class="stk-head"><h3>补货监控</h3><button class="btn sm" data-act="stockrefresh">${ic('refresh')}刷新</button></div><div class="stk-list">${rows.join('')}</div></div>`;
}
const swRule=(t,k,on,cls='')=>`<div class="rule sw-rule ${cls}"><h3>${t}</h3><button class="switch" role="switch" aria-checked="${on}" aria-label="${t}" data-act="sw:${k}"></button></div>`;

/* ============ 共享浏览器 ============ */
let brTimer=null,brEnd=0,brPop=null,brPopTimer=null,brActiveId=null;
const mmss=s=>`${pad(Math.floor(s/60))}:${pad(s%60)}`;
const brLeftTxt=()=>mmss(Math.max(0,Math.round((brEnd-Date.now())/1000)));
const brLive=()=>['queued','starting','active'].includes(D.br?.state);
const brPopOpen=()=>!!$('#brpop .brp-dlg');
function ensureBrLayer(){let el=$('#brpop');if(!el){el=document.createElement('div');el.id='brpop';document.body.append(el);}return el;}
function closeBrPop(){
  if(brPopTimer){clearInterval(brPopTimer);brPopTimer=null;}
  const el=$('#brpop');if(el)el.innerHTML='';
  if(page==='browser'&&me&&loadState==='idle')render();
}
function brPopBar(b){
  const run=b.state==='active',live=brLive();
  const st=run?`<span class="chip accent br-left" id="brp-left">${brLeftTxt()}</span>`
    :b.state==='starting'?`<span class="chip accent"><span class="spin sm"></span>启动中…</span>`
    :b.state==='queued'?`<span class="chip warn"><span class="dot"></span>排队中</span>`
    :`<span class="chip"><span class="dot"></span>已结束</span>`;
  const who=brPop?.email?`<span class="mono brp-mail" title="${esc(brPop.email)}">${esc(brPop.email)}</span><button type="button" class="btn sm ghost" data-act="copymail">${ic('copy')}复制邮箱</button>`:'<b>内置浏览器</b>';
  return `<div class="brp-l">${st}${who}</div>
    <div class="hstack">${run?`<button type="button" class="btn sm" data-act="brpopreset" title="清空登录态并重新打开页面">${ic('refresh')}重置</button><a class="btn sm" href="browser/" target="_blank" rel="noopener">${ic('ext')}新窗口</a>`:''}${live?`<button type="button" class="btn sm danger" data-act="brpopstop">${ic('power')}${b.state==='queued'?'取消排队':'结束'}</button>`:''}<button type="button" class="btn icon ghost" data-act="brpopclose" aria-label="收起窗口" title="收起窗口">${ic('x')}</button></div>`;
}
function drawBrPop(){
  const el=$('#brpop');if(!el||!brPop)return;
  const b=D.br||{state:'starting'},run=b.state==='active';
  if(run&&el.querySelector('.brp-frame')){const bar=el.querySelector('.brp-bar');if(bar)bar.innerHTML=brPopBar(b);return;}
  const body=run?`<iframe class="brp-frame" src="browser/" title="内置浏览器" allow="clipboard-read; clipboard-write; fullscreen"></iframe>`
    :b.state==='starting'?`<div class="brp-wait"><span class="spin"></span><b>正在启动内置 Chrome…</b></div>`
    :b.state==='queued'?`<div class="brp-wait">${ic('window')}<b>排队中 · 前面 <span id="brp-q">${b.position||1}</span> 人</b></div>`
    :`<div class="brp-wait">${ic('window')}<b>${b.state==='busy'?'当前有人正在使用':'浏览器会话已结束'}</b><button type="button" class="btn primary" data-act="brpopreset">${ic('play')}${b.state==='busy'?'重新排队':'重新打开'}</button></div>`;
  el.innerHTML=`<div class="shade brp-shade"><section class="brp-dlg glass" role="dialog" aria-modal="true" aria-label="内置浏览器">
    <div class="brp-bar">${brPopBar(b)}</div><div class="brp-body">${body}</div></section></div>`;
}
function watchBrPop(){
  if(brPopTimer){clearInterval(brPopTimer);brPopTimer=null;}
  if(!brPopOpen()||D.br?.state!=='starting')return;
  brPopTimer=setInterval(async()=>{
    if(!brPopOpen()){clearInterval(brPopTimer);brPopTimer=null;return;}
    let v;try{v=await api('GET','api/browser');}catch(e){return;}
    brSet(v);
    if(v.state!=='starting'){clearInterval(brPopTimer);brPopTimer=null;drawBrPop();}
  },1200);
}
async function openBrPop(id,reset=false){
  const x=[...(D.accounts||[]),...(D.admin?.accounts||[])].find(y=>y.id===id);
  ensureBrLayer();
  const same=!reset&&D.br?.state==='active'&&brActiveId===id;
  brPop={id,email:x?.email||brPop?.email||''};
  if(!same){D.br={...(D.br||{}),state:D.br?.state==='queued'?'queued':'starting'};drawBrPop();}
  const v=id?await api('POST','api/browser/open',{id,reset}):await api('POST','api/browser/join',reset?{reset:true}:{});
  if(v.email)brPop.email=v.email;
  brSet(v);
  if(v.state==='active')brActiveId=id||null;
  drawBrPop();
  watchBrPop();
}
function brSet(v){
  D.br=v;
  if(v?.state==='active'){brEnd=Date.now()+v.remainingSec*1000;if(brPop?.id)brActiveId=brPop.id;}
  else if(v?.state==='idle'||v?.state==='busy')brActiveId=null;
  // 排队 / 启动 / 使用中每 5 秒查一次（心跳）；在本页看着「有人在用」时也查
  const want=brLive()||(page==='browser'&&v?.state==='busy');
  if(want&&!brTimer)brTimer=setInterval(brPoll,5000);
  if(!want&&brTimer){clearInterval(brTimer);brTimer=null;}
}
async function brPoll(){
  if(!me||!cfg.browserEnabled)return;
  const prev=D.br?.state;let v;
  try{v=await api('GET','api/browser');}catch(e){return;}
  brSet(v);
  if(v.state===prev){$$('#br-q,#brp-q').forEach(q=>q.textContent=v.position);return;}
  if(brPopOpen()){drawBrPop();watchBrPop();return;}
  if(page==='browser'){if(!dialogOpen()&&loadState==='idle')render();}
  else if(v.state==='active')toastAct('浏览器已就绪','打开',brPop?'brpopshow':'goto:browser');
}
setInterval(()=>{const t=brLeftTxt();$$('#br-left,#brp-left').forEach(el=>el.textContent=t);},1000);
function pageBrowser(){
  const b=D.br||{state:'idle'};
  if(b.state==='active')return `<div class="br-bar glass"><span class="chip accent br-left" id="br-left">${mmss(Math.max(0,Math.round((brEnd-Date.now())/1000)))}</span>
    <div class="hstack"><a class="btn sm" href="browser/" target="_blank" rel="noopener">${ic('ext')}新窗口打开</a><button class="btn sm danger" data-act="brleave">${ic('x')}结束</button></div></div>
    <iframe class="br-frame" src="browser/" title="浏览器" allow="clipboard-read; clipboard-write; fullscreen"></iframe>`;
  const bubble=`<div class="bubble">${ic('window')}</div>`;
  const body=b.state==='queued'?`${bubble}<h2>排队中 · 前面 <span id="br-q">${b.position}</span> 人</h2><button class="btn" data-act="brleave">取消</button>`
    :b.state==='starting'?`<span class="spin"></span><h2>正在启动…</h2>`
    :b.state==='busy'?`${bubble}<h2>有人在用</h2><button class="btn primary" data-act="brjoin">排队</button>`
    :`${bubble}<button class="btn primary" data-act="brjoin">${ic('play')}开始使用</button>`;
  return head('浏览器')+`<section class="card glass"><div class="empty">${body}</div></section>`;
}
function brAdmin(B){
  if(!B)return '';
  return fold('browser','浏览器',B.active?dotChip('good','使用中'):B.starting?dotChip('warn','启动中'):dotChip('','空闲'),`
    <div class="rule"><h3>正在使用</h3><div class="hstack"><span class="val">${B.active?`${esc(B.active.name)} · <span class="mono">${mmss(B.active.remainingSec)}</span>`:B.starting?esc(B.starting):'—'}</span><button class="btn sm danger" data-act="brkick" ${B.active?'':'disabled'}>踢出</button></div></div>
    <div class="rule"><h3>排队</h3><div class="val">${B.queue.length?B.queue.map(esc).join('、'):'—'}</div></div>`,false);
}

function pageLoading(){
  return `<div class="head"><div style="width:100%"><div class="sk" style="height:30px;width:220px"></div></div></div>
  <div class="grid g4">${'<div class="stat glass"><div class="sk" style="height:14px;width:60%"></div><div class="sk mt" style="height:30px;width:40%"></div></div>'.repeat(4)}</div>
  <section class="card glass"><div class="hstack"><span class="spin"></span><span class="dim">加载中…</span></div><div class="sk mt" style="height:64px"></div><div class="sk mt-s" style="height:64px"></div></section>`;
}
function pageError(why=''){
  return `<section class="card glass">${empty('wifi','加载失败',`<button class="btn primary" data-act="retry">${ic('refresh')}重试</button>`)}${why?`<pre class="mono faint" style="white-space:pre-wrap;font-size:12px;margin-top:12px">${esc(why)}</pre>`:''}</section>`;
}

/* ============ 公告 ============ */
let ANN={list:[],seen:0,unread:0},annEdit=null;
function md(t){
  const inline=x=>esc(x).replace(/`([^`]+)`/g,'<code>$1</code>').replace(/\*\*([^*]+)\*\*/g,'<b>$1</b>')
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,'<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g,'$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  const out=[];let ul=false;
  for(const line of String(t||'').split('\n')){
    const m=/^\s*[-*•]\s+(.*)$/.exec(line);
    if(m){if(!ul){out.push('<ul>');ul=true;}out.push(`<li>${inline(m[1])}</li>`);continue;}
    if(ul){out.push('</ul>');ul=false;}
    out.push(line.trim()?`<p>${inline(line)}</p>`:'');
  }
  if(ul)out.push('</ul>');
  return out.join('');
}
const annDate=t=>{const d=new Date(t);return `${d.getMonth()+1} 月 ${d.getDate()} 日 ${pad(d.getHours())}:${pad(d.getMinutes())}`;};
function annItem(a,unread){
  return `<article class="ann ${a.level==='important'?'imp':''}"><div class="ann-h">${a.pinned?`<span class="ann-tag pin">置顶</span>`:''}${a.level==='important'?`<span class="ann-tag imp">重要</span>`:''}${unread?'<span class="ann-new">NEW</span>':''}<b>${esc(a.title)}</b><time>${annDate(a.created)}</time></div>${a.body?`<div class="ann-b">${md(a.body)}</div>`:''}</article>`;
}
async function loadAnn(){try{ANN=await api('GET','api/announcements');}catch(e){}}
async function annDialog(){
  const seen=ANN.seen;
  openDialog(`${ic('bell')}公告`,'',ANN.list.length?`<div class="ann-list">${ANN.list.map(a=>annItem(a,a.id>seen)).join('')}</div>`:empty('bell','还没有公告'),`<button class="btn primary" data-act="close">知道了</button>`,true);
  if(ANN.unread){try{await api('POST','api/announcements/seen');}catch(e){}ANN.unread=0;ANN.seen=Math.max(0,...ANN.list.map(a=>a.id));const b=$('.bell');if(b)b.classList.remove('on');}
}
function annBanner(){
  const a=ANN.list.find(x=>x.pinned);if(!a)return '';
  const first=String(a.body||'').split('\n').find(l=>l.trim())||'';
  return `<button type="button" class="ann-banner ${a.level==='important'?'imp':''}" data-act="anns">${ic('bell')}<b>${esc(a.title)}</b><span>${esc(first.replace(/[*`]/g,''))}</span>${ic('arrow')}</button>`;
}
function annAdmin(){
  const e=annEdit||{},bot=D.admin?.bot,botOK=bot?.inGuild&&bot?.channelId;
  const form=`<div class="ann-form">
    <input class="input" id="an-title" maxlength="80" placeholder="标题" value="${esc(e.title||'')}">
    <textarea class="input" id="an-body" rows="5" maxlength="4000" placeholder="正文（支持 **加粗**、\`代码\`、- 列表、链接）">${esc(e.body||'')}</textarea>
    <div class="ann-opts">
      <div class="seg" role="radiogroup" aria-label="级别"><label><input type="radio" name="an-level" value="info" ${e.level!=='important'?'checked':''}><span>普通</span></label><label><input type="radio" name="an-level" value="important" ${e.level==='important'?'checked':''}><span>重要</span></label></div>
      <label class="ann-ck"><input type="checkbox" id="an-pin" ${e.pinned?'checked':''}>置顶到概览</label>
      ${e.id?'':`<label class="ann-ck ${botOK?'':'dis'}" title="${botOK?'':'机器人还没配好'}"><input type="checkbox" id="an-dc" ${botOK?'':'disabled'}>同时发到 Discord</label>`}
      <span class="ann-btns">${e.id?`<button class="btn sm ghost" data-act="ancancel">取消编辑</button>`:''}<button class="btn sm primary" data-act="ansave">${e.id?'保存修改':'发布'}</button></span>
    </div></div>`;
  const list=ANN.list.map(a=>`<div class="ann-row"><span class="ann-rt">${a.pinned?'<span class="ann-tag pin">置顶</span>':''}${a.level==='important'?'<span class="ann-tag imp">重要</span>':''}<b>${esc(a.title)}</b></span><time>${annDate(a.created)}</time><span class="ann-ra"><button class="btn sm ghost icon" data-act="anedit:${a.id}" aria-label="编辑" title="编辑">${ic('pen')}</button><button class="btn sm ghost icon danger" data-act="andel:${a.id}" aria-label="删除" title="删除">${ic('trash')}</button></span></div>`).join('');
  return fold('ann','公告',cnt(ANN.list.length),form+(list?`<div class="ann-rows">${list}</div>`:''),true);
}

/* ============ 外壳 ============ */
let loadState='idle';
/* ============ Token 统计 ============ */
const SCOL=['#0a7cff','#8b5cf6','#14b8a6','#f59e0b','#ec4899','#94a3b8'];
function tk(n){n=Number(n)||0;const f=(v,u)=>(v>=100?v.toFixed(0):v>=10?v.toFixed(1):v.toFixed(2)).replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'')+u;return n>=1e9?f(n/1e9,'B'):n>=1e6?f(n/1e6,'M'):n>=1e3?f(n/1e3,'K'):String(n);}
const pct=(a,b)=>b?Math.round(a/b*1000)/10:0;
const sCol=(S,name)=>SCOL[name==='其他'?5:Math.max(0,S.series.indexOf(name))%5];
const RANGE=[['24h','24 小时'],['7d','7 天'],['30d','30 天'],['90d','90 天']];
function stSeg(name,opts,cur,label){return `<div class="seg" role="radiogroup" aria-label="${label}">${opts.map(([v,l])=>`<label><input type="radio" name="${name}" value="${v}" ${cur===v?'checked':''}><span>${l}</span></label>`).join('')}</div>`;}
function donut(S){
  const tot=S.models.reduce((n,m)=>n+m.tok,0),C=2*Math.PI*46;let off=0;
  const parts=S.series.map(n=>[n,n==='其他'?S.models.slice(5).reduce((a,m)=>a+m.tok,0):(S.models.find(m=>m.name===n)?.tok||0)]);
  const arcs=tot?parts.map(([n,v])=>{const len=v/tot*C,a=`<circle r="46" cx="60" cy="60" fill="none" stroke="${sCol(S,n)}" stroke-width="13" stroke-dasharray="${Math.max(len-1.5,0)} ${C}" stroke-dashoffset="${-off}"><title>${esc(n)} · ${tk(v)}</title></circle>`;off+=len;return a;}).join(''):'';
  return `<div class="st-mix"><svg class="st-donut" viewBox="0 0 120 120" role="img" aria-label="模型占比"><circle r="46" cx="60" cy="60" fill="none" stroke="var(--fill-2)" stroke-width="13"/><g transform="rotate(-90 60 60)">${arcs}</g>
    <text x="60" y="58" text-anchor="middle" class="st-dn">${tk(tot)}</text><text x="60" y="74" text-anchor="middle" class="st-dl">Tokens</text></svg>
    <div class="st-legend">${parts.map(([n,v])=>`<div class="st-li"><i style="background:${sCol(S,n)}"></i><span class="mono" title="${esc(n)}">${esc(n)}</span><b>${tk(v)}</b><small>${pct(v,tot)}%</small></div>`).join('')||'<small class="faint">暂无数据</small>'}</div></div>`;
}
function trendBars(S){
  const max=Math.max(1,...S.trend.map(b=>Object.values(b.by).reduce((a,v)=>a+v,0)));
  const hourly=S.step<864e5,every=Math.ceil(S.trend.length/12);
  const lab=t=>{const d=new Date(t);return hourly?pad(d.getHours())+':00':`${d.getMonth()+1}/${d.getDate()}`;};
  return `<div class="st-trend" role="img" aria-label="用量趋势">${S.trend.map((b,i)=>{const sum=Object.values(b.by).reduce((a,v)=>a+v,0);
    const tip=`${lab(b.t)} · ${tk(sum)} · ${b.req} 次\n`+S.series.filter(n=>b.by[n]).map(n=>`${n}：${tk(b.by[n])}`).join('\n');
    return `<div class="st-col" title="${esc(tip)}"><div class="st-stack" style="height:${sum/max*100}%">${S.series.map(n=>b.by[n]?`<i style="flex:${b.by[n]};background:${sCol(S,n)}"></i>`:'').join('')}</div><small>${i%every===0?lab(b.t):''}</small></div>`;}).join('')}</div>`;
}
function heatMap(S){
  const max=Math.max(1,...S.heat),act=S.heat.filter(Boolean).length;
  const lv=v=>!v?0:v<max*.25?1:v<max*.5?2:v<max*.75?3:4;
  let streak=0;for(let i=S.heat.length-1;i>=0&&S.heat[i];i--)streak++;
  const peak=S.heat.indexOf(Math.max(...S.heat)),day=i=>{const d=new Date(S.heatStart+i*864e5);return `${d.getMonth()+1}/${d.getDate()}`;};
  return `<div class="st-heatwrap"><div class="st-heat" role="img" aria-label="91 天活跃度">${S.heat.map((v,i)=>`<i class="l${lv(v)}" title="${day(i)}\n${(S.heatReq?.[i]||0).toLocaleString()} 次请求\n${tk(v)} Token"></i>`).join('')}</div>
    <div class="st-kv"><div><small>91 天合计</small><b>${tk(S.heat.reduce((a,v)=>a+v,0))}</b></div><div><small>活跃天数</small><b>${act} 天</b></div><div><small>连续活跃</small><b>${streak} 天</b></div>${max>1?`<div><small>峰值日 ${day(peak)}</small><b>${tk(max)}</b></div>`:''}</div></div>`;
}
function rhythm(S){
  const max=Math.max(1,...S.hours),peak=S.hours.indexOf(Math.max(...S.hours));
  return `<div class="st-rhythm" role="img" aria-label="24 小时分布">${S.hours.map((v,h)=>`<div class="st-col" title="${pad(h)}:00–${pad(h)}:59（近 30 天）\n${(S.hoursReq?.[h]||0).toLocaleString()} 次请求\n${tk(v)} Token"><div class="st-stack ${h===peak&&v?'pk':''}" style="height:${v/max*100}%"><i></i></div><small>${h%6===0?pad(h):''}</small></div>`).join('')}</div>
    <p class="faint st-note">${S.hours.some(Boolean)?`近 30 天最忙在 ${pad(peak)}:00`:'近 30 天暂无数据'}</p>${rhythmKv(S)}`;
}
/* 24 小时节奏下面的四个数，和活跃度那边对齐 */
function rhythmKv(S){
  const tot=S.hours.reduce((a,v)=>a+v,0),req=(S.hoursReq||[]).reduce((a,v)=>a+v,0);
  const part=(a,b)=>tot?Math.round(S.hours.slice(a,b).reduce((x,v)=>x+v,0)/tot*100)+'<small>%</small>':'—';
  return `<div class="st-kv"><div><small>30 天请求</small><b>${req.toLocaleString()}</b></div><div><small>30 天 Token</small><b>${tk(tot)}</b></div>
    <div><small>白天 08–20 点</small><b>${part(8,20)}</b></div><div><small>夜间 20–08 点</small><b>${tot?100-Math.round(S.hours.slice(8,20).reduce((x,v)=>x+v,0)/tot*100)+'<small>%</small>':'—'}</b></div></div>`;
}
function perfCard(S){
  const T=S.totals,P=S.perf||{},hit=T.in?Math.min(T.cache/T.in,1):0,ok=T.req?T.ok/T.req:0;
  const fast=P.n?Math.max(0,Math.min(1,(20000-P.ttft)/18000)):0;
  const score=T.req?Math.round(ok*40+hit*30+fast*30):0,col=score>=70?'var(--good)':score>=40?'var(--warn)':'var(--bad)';
  const ms=v=>!v?'—':v<1000?v+' ms':(v/1000).toFixed(1)+' s';
  const tip=`成功率 ${pct(T.ok,T.req)}%（占 40 分）+ 缓存命中 ${Math.round(hit*1000)/10}%（占 30 分）+ 首字速度（≤2 秒满分，≥20 秒 0 分，占 30 分）`;
  return `<div class="st-gauge" title="${esc(tip)}"><svg viewBox="0 0 200 116" role="img" aria-label="效能指数 ${score}"><path d="M18 104 A82 82 0 0 1 182 104" pathLength="100" fill="none" stroke="var(--fill-2)" stroke-width="14" stroke-linecap="round"/>
    ${score?`<path d="M18 104 A82 82 0 0 1 182 104" pathLength="100" fill="none" stroke="${col}" stroke-width="14" stroke-linecap="round" stroke-dasharray="${score} 100"/>`:''}
    <text x="100" y="92" text-anchor="middle" class="st-gn">${T.req?score:'—'}</text><text x="100" y="110" text-anchor="middle" class="st-dl">效能指数</text></svg></div>
  <div class="st-kv st-pkv"><div><small>缓存命中率</small><b>${Math.round(hit*1000)/10}%</b></div><div><small>首字延迟</small><b>${ms(P.ttft)}</b></div>
    <div><small>输出速度</small><b>${P.speed?P.speed+' tok/s':'—'}</b></div><div><small>平均耗时</small><b>${ms(P.latency)}</b></div>
    <div><small>复用 Token</small><b>${tk(T.cache)}</b></div><div><small>未缓存输入</small><b>${tk(Math.max(T.in-T.cache,0))}</b></div>
    <div><small>平均思考 / 次</small><b>${tk(T.req?Math.round(T.think/T.req):0)}</b></div><div><small>成功率</small><b>${pct(T.ok,T.req)}%</b></div></div>`;
}
function rank(list,empty){
  if(!list?.length)return `<p class="faint" style="padding:6px 0">${empty}</p>`;
  const max=Math.max(1,...list.map(x=>x.tok));
  return `<div class="st-rank">${list.map((x,i)=>`<div class="st-ri"><span class="st-no ${i<3?'st-top':''}">${i+1}</span><div class="st-rb"><div class="st-rh"><span class="mono" title="${esc(x.name)}">${esc(x.name)}</span><b>${tk(x.tok)}</b></div><div class="meter"><span style="width:${Math.max(x.tok/max*100,1)}%;background:var(--accent)"></span></div><small>${x.req.toLocaleString()} 次</small></div></div>`).join('')}</div>`;
}
function stModelTable(S){
  const T=S.totals.tok;
  return `<div class="tbl st-tbl"><div class="tr th"><span>模型</span><span class="num-r">请求</span><span class="num-r">输入</span><span class="num-r">输出</span><span class="num-r">思考</span><span class="num-r">缓存命中</span><span class="num-r">合计</span><span class="num-r">占比</span></div>
    ${S.models.map(m=>`<div class="tr"><span class="mono st-mn" title="${esc(m.name)}"><i style="background:${sCol(S,S.series.includes(m.name)?m.name:'其他')}"></i>${esc(m.name)}</span><span class="num-r mono">${m.req.toLocaleString()}</span><span class="num-r mono">${tk(m.in)}</span><span class="num-r mono">${tk(m.out)}</span><span class="num-r mono">${tk(m.think)}</span><span class="num-r mono">${tk(m.cache)}</span><span class="num-r mono"><b>${tk(m.tok)}</b></span><span class="num-r mono">${pct(m.tok,T)}%</span></div>`).join('')||`<p class="faint" style="padding:10px 0">这段时间没有请求</p>`}</div>`;
}
function pageStats(){
  const S=D.stats,st=ui.st,T=S.totals,all_=S.scope==='all';
  const ctl=`${S.admin?stSeg('stScope',[['all','全站'],['mine','我的']],S.scope,'统计范围'):''}${stSeg('stView',[['overview','总览'],['detail','明细']],st.view,'视图')}${stSeg('stRange',RANGE,S.range,'时间段')}`;
  const ioIn=pct(T.in,T.in+T.out+T.think);
  const kpi=`<div class="grid g4">
    <div class="stat glass mine"><div class="label">${ic('chart')}总消耗</div><div class="num">${tk(T.tok)}</div>
      <div class="st-io" title="输入 ${tk(T.in)} · 输出 ${tk(T.out)} · 思考 ${tk(T.think)}"><span style="width:${ioIn}%"></span></div><small>输入 ${tk(T.in)} · 输出 ${tk(T.out+T.think)}</small></div>
    <div class="stat glass mine"><div class="label">${ic('activity')}请求</div><div class="num">${T.req.toLocaleString()}</div><small>成功率 ${pct(T.ok,T.req)}% · 均次 ${tk(T.req?Math.round(T.tok/T.req):0)}</small></div>
    <div class="stat glass"><div class="label st-cache">${ic('layers')}缓存命中</div><div class="num">${tk(T.cache)}</div><small>占输入 ${pct(T.cache,T.in)}%</small></div>
    <div class="stat glass give"><div class="label">${ic('users')}活跃</div><div class="num">${T.accounts}<small>个号</small></div><small>${T.models} 个模型${all_?` · ${T.users} 位用户`:''}</small></div>
  </div>`;
  const body=st.view==='detail'
    ?`<section class="card glass"><div class="card-head"><h2>按模型</h2><small class="faint">${S.models.length} 个模型</small></div>${stModelTable(S)}</section>`
    :`<div class="grid st-g">
      <section class="card glass"><div class="card-head"><h2>模型构成</h2></div>${donut(S)}</section>
      <section class="card glass"><div class="card-head"><h2>用量趋势</h2><small class="faint">${S.step<864e5?'按小时':'按天'}</small></div>${trendBars(S)}</section>
    </div>
    <div class="grid st-g3">
      <section class="card glass st-fill st-heatcard"><div class="card-head"><h2>活跃度</h2><small class="faint">近 91 天</small></div>${heatMap(S)}</section>
      <section class="card glass st-fill st-rhcard"><div class="card-head"><h2>24 小时节奏</h2></div>${rhythm(S)}</section>
      <section class="card glass st-perf"><div class="card-head"><h2>效能指数</h2><small class="faint">成功的请求</small></div>${perfCard(S)}</section>
    </div>`;
  const ranks=`<div class="grid ${all_?'g2':''}">
    <section class="card glass"><div class="card-head"><h2>账号消耗榜</h2><small class="faint">前 ${S.byAccount.length}</small></div>${rank(S.byAccount,'暂无数据')}</section>
    ${all_?`<section class="card glass"><div class="card-head"><h2>用户消耗榜</h2><small class="faint">前 ${S.byUser.length}</small></div>${rank(S.byUser,'暂无数据')}</section>`:''}
  </div>`;
  return head('Token 统计',ctl)+kpi+body+ranks;
}

/* 顶栏选中项：同步 aria-current、公告红点，下划线弹到新位置 */
/* 导航放顶栏还是左边：只记在这个浏览器 */
const navSide=()=>{try{return localStorage.getItem('agy-navpos')==='side';}catch(e){return false;}};
const navPosBtn=()=>`<button class="btn sm ghost icon" data-act="navpos" aria-label="${navSide()?'导航放回顶部':'导航放到左边'}" title="${navSide()?'导航放回顶部':'导航放到左边'}">${ic(navSide()?'topbar':'sidebar')}</button>`;
function setNavPos(side){
  try{side?localStorage.setItem('agy-navpos','side'):localStorage.removeItem('agy-navpos');}catch(e){}
  document.body.classList.toggle('nav-side',side);
  const b=document.querySelector('[data-act=navpos]');if(b)b.outerHTML=navPosBtn();
  moveInd(false);
}
function syncNav(){
  document.querySelectorAll('.tnav button,.mnav button').forEach(b=>b.setAttribute('aria-current',b.dataset.act==='goto:'+page?'page':'false'));
  const bell=document.querySelector('.top .bell');if(bell)bell.classList.toggle('on',!!ANN.unread);
  moveInd(true);
}
function moveInd(anim){
  const n=document.querySelector('.tnav'),i=n?.querySelector('.tnav-ind'),b=n?.querySelector('button[aria-current=page]');
  if(!i)return;
  if(!b||!b.offsetWidth){i.style.opacity='0';return;}
  if(!anim)i.style.transition='none';
  i.style.opacity='1';i.style.left=(b.offsetLeft+b.offsetWidth/2-9)+'px';i.style.top=(b.offsetTop+b.offsetHeight-4)+'px';
  if(!anim){void i.offsetWidth;i.style.transition='';}
}
addEventListener('resize',()=>moveInd(false));
function render(){
  document.body.classList.toggle('nav-side',navSide());
  const root=$('#root');
  if(!me){root.innerHTML=loginView();return;}
  if(!navPages().some(p=>p[0]===page))page='home';
  const views={fun:()=>head('游乐场')+(window.funTab?window.funTab():''),home:pageHome,accounts:pageAccounts,aistudio2:pageAistudio2,vertex:pageVertex,keys:pageKeys,logs:pageLogs,stats:pageStats,browser:pageBrowser,profile:pageProfile,users:pageUsers,admin:pageAdmin};
  let main;
  if(loadState==='loading')main=pageLoading();
  else if(loadState==='error')main=pageError();
  else{try{main=views[page]();}catch(e){console.error(e);main=pageError(me?.realRole==='admin'?String(e&&e.stack||e).split('\n').slice(0,3).join('\n'):'');}}
  // 顶栏不重画：只换主体内容，选中下划线弹过去
  const navKey=[navPages().map(p=>p[0]).join(),me.role,me.realRole||'',isDark()?'d':'l'].join('|');
  const hdr=root.querySelector('.top');
  if(hdr&&hdr.dataset.nav===navKey&&document.getElementById('main')){document.getElementById('main').innerHTML=main;syncNav();}
  else{
  root.innerHTML=`<div class="app">
    <div class="content"><div class="wrap">
      <header class="top glass${navPages().length>7?" many":""}" data-nav="${esc(navKey)}">
        <div class="top-left"><button type="button" class="btn sm ghost icon nav-tog" data-act="navtog" aria-label="菜单">${ic('menu')}</button>${me?.realRole==='admin'?'<div class="brand tb tb-btn" data-act="viewas">':'<div class="brand tb">'}${logoImg()}<span class="tb-name">AGY<i class="me">Party</i></span></div></div>
        <nav class="tnav has-ind" aria-label="主导航">${navBtns()}<span class="tnav-ind" aria-hidden="true"></span></nav>
        <div class="top-right">${navPosBtn()}<button class="btn sm ghost icon bell ${ANN.unread?'on':''}" data-act="anns" aria-label="公告${ANN.unread?`（${ANN.unread} 条未读）`:''}" title="公告">${ic('bell')}</button><button class="btn sm ghost icon" data-act="reload" aria-label="刷新">${ic('refresh')}</button><span class="th-wrap"><button class="btn sm ghost icon" id="themepalbtn" data-act="themepanel" aria-label="主题风格与配色" title="主题风格与配色">${ic('palette')}</button></span>${themeBtn()}</div>
      </header>
      <div class="nav-shade" data-act="navtog"></div><aside class="mnav glass" aria-label="主导航">${navBtns(true)}</aside>
      <main id="main" tabindex="-1">${main}</main>
      <footer class="credit">AGY Party · Multi-Pool Portal &amp; Playground</footer>
    </div></div>
  </div>`;
  moveInd(false);}
  if(page==='accounts'&&ui.acc.focus&&loadState==='idle'){const el=document.getElementById('acc-'+cssId(ui.acc.focus));ui.acc.focus=null;if(el){el.scrollIntoView({block:'center'});el.classList.add('flash');setTimeout(()=>el.classList.remove('flash'),2200);}}
}

const logoImg=(st='')=>cfg.logo?`<img class="logo" src="logo.jpg" alt=""${st?` style="${st}"`:''}>`:`<span class="logo"${st?` style="${st}"`:''}>A</span>`;
function loginView(){
  const sso=cfg.setup&&!cfg.devLogin?`<a class="btn primary lg-btn" href="setup">${ic('shield')}初始化</a>`:cfg.discord?`<button class="btn discord lg-btn" data-act="signin">${DISCORD}使用 Discord 登录</button>`:'';
  return `<div class="login">
    <section class="login-card glass">
      <div class="lg-logo">${cfg.logo?'<img src="logo.jpg" alt="">':'<span class="logo">A</span>'}</div>
      <h1 class="lg-title"><b>AGY</b><i class="me">Party</i></h1>
      ${sso}
      ${sso?'<div class="lg-or"><span>或使用账号密码</span></div>':''}
      <form class="lg-form" id="pwform" autocomplete="on">
        <label class="lg-f"><span>用户名</span><input class="input" id="f-user" name="username" autocomplete="username" autocapitalize="none" spellcheck="false"></label>
        <label class="lg-f"><span>密码</span><input class="input" id="f-pass" name="password" type="password" autocomplete="current-password"></label>
        <button class="btn ${sso?'':'primary'} lg-btn" type="submit">登录</button>
      </form>
      ${cfg.devLogin?`<div class="dev"><input class="input mono" id="f-devid" placeholder="Discord ID" inputmode="numeric"><input class="input" id="f-devname" placeholder="名称"><button class="btn" data-act="devlogin">Dev</button></div>`:''}
    </section>
    <footer class="credit">AGY Party · Multi-Pool Portal &amp; Playground</footer>
  </div>`;
}

async function load(p=page){
  page=p;loadState='loading';render();
  try{await LOADERS[p]();loadState='idle';}catch(e){if(!me)return;loadState='error';}
  render();
}
async function reload(){try{await LOADERS[page]();loadState='idle';}catch(e){loadState='error';}render();}

const isDark=()=>document.documentElement.dataset.theme==='dark';
const themeBtn=()=>curStyle()==='terminal'?'<span id="themebtn" hidden></span>':`<button class="btn sm ghost icon" id="themebtn" data-act="theme" aria-label="${isDark()?'切到浅色':'切到深色'}" title="${isDark()?'切到浅色':'切到深色'}">${ic(isDark()?'sun':'moon')}</button>`;

const STYLES=[
  ['glass','液态玻璃',[['azure','晴空蓝','#0a7cff'],['violet','星云紫','#7c3aed'],['emerald','翡翠绿','#059669'],['amber','琥珀橙','#d97706']]],
  ['ink','报刊极简',[['paper','暖纸黑墨','#c2410c'],['slate','冷灰蓝印','#1d4ed8'],['sage','苔藓绿纸','#15803d'],['crimson','陶土赤红','#be123c']]],
  ['terminal','硬核终端',[['matrix','矩阵荧光绿','#00e676'],['cyber','赛博电光青','#22d3ee'],['tactical','战术警戒红','#fb7185'],['gold','黑金雷达黄','#facc15']]],
];
const curStyle=()=>{try{return localStorage.getItem('agy-style')||'glass'}catch(e){return 'glass'}};
const curPalette=(st)=>{const S=STYLES.find(x=>x[0]===(st||curStyle()))||STYLES[0];let p='';try{p=localStorage.getItem('agy-palette')||''}catch(e){}return S[2].some(x=>x[0]===p)?p:S[2][0][0];};

let mxRaf=0,mxLast=0,mxCols=[],mxResizeBound=false,mxCol='#00e676',mxBg='rgba(3,8,5,0.08)',mxHead='#eafff3';
function refreshMatrixColors(){
  const dk=isDark();
  mxCol=getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()||(dk?'#00e676':'#059669');
  mxBg='rgba(3,8,5,0.09)';
  mxHead='#ffffff';
}
function syncMatrixRain(){
  const on=document.documentElement.dataset.style==='terminal';
  let cv=$('#mx-rain');
  if(!on){
    if(mxRaf){cancelAnimationFrame(mxRaf);mxRaf=0;}
    return;
  }
  if(!cv){
    cv=document.createElement('canvas');cv.id='mx-rain';cv.setAttribute('aria-hidden','true');
    document.body.prepend(cv);
  }
  refreshMatrixColors();
  const fs=15;
  const initSize=()=>{
    cv.width=window.innerWidth;cv.height=window.innerHeight;
    const n=Math.max(1,Math.floor(cv.width/fs));
    const maxY=Math.ceil(cv.height/fs);
    mxCols=Array.from({length:n},()=>({
      y:Math.random()*maxY,
      spd:0.45+Math.random()*0.9,
      step:0
    }));
  };
  if(!mxResizeBound){
    mxResizeBound=true;
    addEventListener('resize',()=>{if(document.documentElement.dataset.style==='terminal')initSize();});
  }
  if(!cv.width||!mxCols.length)initSize();
  if(mxRaf)return;
  const ctx=cv.getContext('2d',{alpha:true});
  const chars='ｱｲｳｴｵｶｷｸｹｺｻｼｽｾｿﾀﾁﾂﾃﾄﾅﾆﾇﾈﾉﾊﾋﾌﾍﾎﾏﾐﾑﾒﾓﾔﾕﾖﾗﾘﾙﾚﾛﾜﾝ0123456789ABCDEFZ:<>+*';
  const tick=(ts)=>{
    if(document.documentElement.dataset.style!=='terminal'){mxRaf=0;return;}
    mxRaf=requestAnimationFrame(tick);
    if(document.hidden||ts-mxLast<33)return;
    mxLast=ts;
    ctx.fillStyle=mxBg;
    ctx.fillRect(0,0,cv.width,cv.height);
    ctx.font=fs+'px monospace';
    ctx.textBaseline='top';
    const maxY=cv.height/fs;
    for(let i=0;i<mxCols.length;i++){
      const c=mxCols[i];
      const prevRow=Math.floor(c.y);
      c.y+=c.spd;
      const row=Math.floor(c.y);
      if(row!==prevRow){
        const x=i*fs;
        if(prevRow>=0){
          ctx.fillStyle=mxCol;
          ctx.fillText(chars[(Math.random()*chars.length)|0],x,prevRow*fs);
        }
        ctx.fillStyle=mxHead;
        ctx.fillText(chars[(Math.random()*chars.length)|0],x,row*fs);
        if(row>maxY&&Math.random()>0.96)c.y=-Math.random()*12;
      }
    }
  };
  mxRaf=requestAnimationFrame(tick);
}
function setAppearance(st,pal){
  const d=document.documentElement.dataset;
  const nextStyle=st||curStyle();
  const nextPal=pal||curPalette(nextStyle);
  try{localStorage.setItem('agy-style',nextStyle);localStorage.setItem('agy-palette',nextPal);}catch(e){}
  d.style=nextStyle;d.palette=nextPal;
  applyTheme();
  syncMatrixRain();
}
function closeThemePop(){$('#th-pop')?.remove();}
document.addEventListener('pointerdown',e=>{if($('#th-pop')&&!e.target?.closest?.('#th-pop,#themepalbtn'))closeThemePop();},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&$('#th-pop'))closeThemePop();});
function renderThemePop(anchor){
  const st=curStyle(),S=STYLES.find(x=>x[0]===st)||STYLES[0],pal=curPalette(st),dk=isDark();
  let pop=$('#th-pop');
  if(!pop){
    pop=document.createElement('div');
    pop.id='th-pop';pop.className='th-pop';
    const wrap=(anchor||$('#themepalbtn'))?.closest('.th-wrap');
    (wrap||document.body).appendChild(pop);
  }
  pop.innerHTML=`<div><div class="th-lbl">主题风格</div><div class="th-grid">${STYLES.map(([k,n])=>`<button type="button" class="th-opt ${st===k?'on':''}" data-act="setstyle:${k}">${n}</button>`).join('')}</div></div>
    <div><div class="th-lbl">专属配色</div><div class="th-pal">${S[2].map(([k,n,c])=>`<button type="button" class="th-opt ${pal===k?'on':''}" data-act="setpal:${k}"><i class="th-dot" style="background:${c}"></i>${n}</button>`).join('')}</div></div>
    ${st==='terminal'?'':`<div class="rule" style="border:0;padding:4px 0 0"><h3 style="font-size:13px">夜间模式</h3><button class="switch" role="switch" aria-checked="${dk}" aria-label="夜间模式" data-act="theme"></button></div>`}`;
}
function toggleThemePop(btn){
  if($('#th-pop')){closeThemePop();return;}
  renderThemePop(btn);
}
function applyTheme(){
  const t=themePref();
  const term=curStyle()==='terminal';
  const dark=term||t==='dark'||(t==='auto'&&matchMedia('(prefers-color-scheme: dark)').matches);
  document.documentElement.dataset.theme=dark?'dark':'light';
  $('#themebtn')?.replaceWith(document.createRange().createContextualFragment(themeBtn()));
}

/* ============ 弹窗 ============ */
function openDialog(title,sub,body,foot,wide=false){
  if(!$('#layer').innerHTML)lastFocus=document.activeElement;
  $('#layer').innerHTML=`<div class="shade" data-shade><section class="dialog ${wide?'wide':''}" role="dialog" aria-modal="true" aria-labelledby="dlg-t">
    <div class="dialog-head"><div><h2 id="dlg-t">${title}</h2>${sub?`<p>${sub}</p>`:''}</div><button class="btn icon ghost" data-act="close" aria-label="关闭">${ic('x')}</button></div>
    ${body}<div class="dialog-foot">${foot}</div></section></div>`;
  const first=$('#layer [autofocus]')||$('#layer .dialog input:not([disabled]),#layer .dialog select')||$('#layer .dialog-foot .btn.primary')||$('#layer [data-act=close]');
  first?.focus();
}
function closeDialog(){$('#addtip')?.remove();$('#layer').innerHTML='';flow=null;mdlFor=null;if(lastFocus&&document.contains(lastFocus))lastFocus.focus();lastFocus=null;}
const dialogOpen=()=>!!$('#layer .dialog')||brPopOpen();

function toast(text,err=false){
  const t=document.createElement('div');t.className='toast'+(err?' err':'');t.innerHTML=ic(err?'alert':'check')+esc(text);
  $('#toasts').append(t);setTimeout(()=>{t.style.transition='opacity .3s';t.style.opacity='0';setTimeout(()=>t.remove(),300);},2600);
}
function toastAct(text,label,action){
  const t=document.createElement('div');t.className='toast act';t.innerHTML=`${ic('check')}${esc(text)}<button class="btn sm primary" data-act="${esc(action)}">${esc(label)}</button>`;
  const bye=()=>{t.style.transition='opacity .3s';t.style.opacity='0';setTimeout(()=>t.remove(),300);};
  t.querySelector('button').addEventListener('click',bye);
  $('#toasts').append(t);setTimeout(bye,10000);
}
function copy(text){(navigator.clipboard?.writeText(text)||Promise.reject()).then(()=>toast('已复制'),()=>toast('当前环境不允许复制',true));}

/* ============ 添加凭证 ============ */
const resultBox=(k,t,p)=>`<div class="result ${k}">${ic(k==='ok'?'check':'alert')}<div><b>${esc(t)}</b>${p?`<p>${esc(p)}</p>`:''}</div></div>`;
const loadingBox=t=>`<div class="result" style="background:var(--fill)"><span class="spin"></span><div><b>${t}</b></div></div>`;
const UPERR={invalid:'不是 Antigravity 凭证',duplicate:'账号已存在',invalid_token:'Refresh Token 无效或已失效',failed:'导入失败'};
// 叠在添加框上面的提示，关掉后回到添加框
function addTipDialog(){
  flow={};addDialog(1);
  document.body.insertAdjacentHTML('beforeend',`<div class="shade tip-shade" id="addtip" data-tipshade><section class="dialog tip-dlg" role="dialog" aria-modal="true" aria-labelledby="tip-t">
    <div class="dialog-head"><div><h2 id="tip-t">添加前先看一下</h2></div><button class="btn icon ghost" data-act="tipclose" aria-label="关闭">${ic('x')}</button></div>
    <div class="atip"><b>${ic('key')}有 Refresh Token 的话，优先用它导入</b><p>不用每次走浏览器登录，能减少 IP 来回变化带来的封号风险。</p></div>
    <div class="atip"><b>${ic('info')}用 OAuth 授权的号，建议先养几天</b><p>新号（尤其是买来的号）别一上来就高强度用：</p>
      <ol><li>导入后先用一两条，然后把它停用；</li><li>之后每隔 24 小时启用一下，再用一两条；</li><li>满 7 天后再放开用。</li></ol></div>
    <div class="dialog-foot"><button class="btn primary big" data-act="tipclose">知道了</button></div></section></div>`);
  $('#addtip [data-act=tipclose]')?.focus();
}
const closeTip=()=>{const t=$('#addtip');if(!t)return false;t.remove();$('#layer [autofocus]')?.focus();return true;};
function addDialog(step=1){
  flow=flow||{};
  const f=flow,tab=ui.addTab;
  if(step===1){
    const T=[['oauth','OAuth 授权'],['rt','Refresh Token'],['upload','文件导入']];
    const tabs=`<div class="seg full addtabs" role="radiogroup" aria-label="添加方式">${T.map(([v,l])=>`<label><input type="radio" name="addTab" value="${v}" ${tab===v?'checked':''}><span>${l}</span></label>`).join('')}</div>`;
    const err=f.err?resultBox('err',f.err,''):'';
    let body='',foot=`<button class="btn wide-btn" data-act="close">取消</button>`;
    if(tab==='oauth'){
      if(f.waiting)body+=`<div class="mt-l">${loadingBox('正在确认授权…')}</div>`;
      else{
        body+=`<button class="btn primary big mt-l" data-act="oauthstart" ${f.linkLoading?'disabled':''}>${f.linkLoading?'<span class="spin"></span>正在生成链接…':(f.url?'重新打开 Google 登录页':'开始 OAuth 授权')}</button>`;
        if(f.url)body+=`<div class="field mt"><span>授权链接</span><button class="alink" data-act="copy:auth" title="复制授权链接">${ic('copy')}<span class="mono">${esc(f.url)}</span><b>复制授权链接</b></button></div>
          <button class="btn big-out" data-act="oauthcheck">${ic('check')}我已授权，继续</button>
          <div class="adiv"></div>
          <div class="acb"><input class="input mono" id="f-cb" placeholder="粘贴回调链接 http://localhost:51121/… 或 Code" autocomplete="off" spellcheck="false"><button class="btn" data-act="submitcb">${ic('arrow')}提交</button></div>`;
        body+=err;
      }
    }else if(tab==='rt'){
      body+=f.uploading?`<div class="mt-l">${loadingBox('正在验证…')}</div>`:`<textarea class="input mono mt-l" id="f-rt" rows="5" placeholder="每行一个 Refresh Token（1//0g…，最多 20 个）" autocomplete="off" spellcheck="false" aria-label="Refresh Token"></textarea>
        <button class="btn primary big" data-act="rtimport">导入</button>`;
    }else{
      body+=f.uploading?`<div class="mt-l">${loadingBox('正在处理…')}</div>`:`<label class="drop mt-l" id="drop">${ic('upload')}<span>选择或拖入 JSON / ZIP 凭证文件（自动内置账号密码与 2FA）</span><input type="file" id="f-files" accept=".json,.zip,application/json,application/zip" multiple></label>`;
      if(D.accounts?.length){
        body+=`<div class="aexp" style="gap:8px;flex-wrap:wrap"><label class="btn sm" style="cursor:pointer">${ic('key')}<span>批量补传账密 (JSON/ZIP/TXT)</span><input type="file" id="f-credfiles" accept=".json,.zip,.txt,.csv,application/json,application/zip,text/plain" multiple hidden></label><button class="btn sm ghost" data-act="export">${ic('download')}导出我的凭证</button></div>`;
      }
    }
    openDialog('添加新账号','',tabs+body,foot);
    return;
  }
  if(step===2){
    if(f.credSummary){
      const cs=f.credSummary;
      const box=cs.saved>0
        ?resultBox('ok',`已安全加密内置 ${cs.saved} 个账号凭据`,`匹配到当前 ${cs.matched} 个现有账号${cs.skipped?`，跳过无密码条目 ${cs.skipped} 个`:''}。之后遇到 403 申诉或 AI Studio 验证可直接开跑，无需再翻文件。`)
        :resultBox('err','未识别到包含登录密码的账号条目','请确认上传的是买号渠道原始 JSON（含 account/password）或「邮箱----密码----2FA」文本文件。');
      openDialog('添加新账号','',box,`<button class="btn" data-act="addback">返回</button><button class="btn primary" data-act="close">完成</button>`);
      return;
    }
    const rs=f.results||[],ok=rs.filter(r=>r.ok),credOnly=rs.filter(r=>!r.ok&&r.credSaved);
    let box;
    if(ok.length===rs.length)box=resultBox('ok','验证通过',ok.map(r=>r.email).join('、'));
    else if(!ok.length&&credOnly.length===rs.length)box=resultBox('ok','已同步内置账密',`${credOnly.map(r=>r.email||r.name).join('、')} 凭证已存在，已顺手加密保存其密码 / 2FA。`);
    else if(!ok.length)box=resultBox('err',rs.length===1?(UPERR[rs[0].error]||'上传失败'):'全部失败',rs.length>1?rs.map(r=>`${r.name}：${r.credSaved?'已补存内置账密':(UPERR[r.error]||'上传失败')}`).join('；'):(rs[0]?.email||''));
    else box=resultBox('part','部分成功',`${rs.length} 个中 ${ok.length} 个通过${credOnly.length?`，另 ${credOnly.length} 个已补存内置账密`:''}`);
    openDialog('添加新账号','',box,
      ok.length?`<button class="btn" data-act="addback">返回</button><button class="btn primary" data-act="addstep3">继续${ic('arrow')}</button>`:`<button class="btn" data-act="addback">返回</button>`);
    return;
  }
  const head3=tab==='oauth'?resultBox('ok',f.reauth?'已重新授权':'授权成功',''):resultBox('ok',`已添加 ${f.added.length} 个账号`,'');
  openDialog('添加新账号','',
    head3+(f.added.length===1?`<label class="field"><span>备注</span><input class="input" id="f-accname" maxlength="40" placeholder="例如：备用账号" autofocus></label>`:''),
    `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="adddone">完成</button>`);
}

async function pollOAuth(){
  const f=flow;if(!f)return;
  const t0=Date.now();
  while(flow===f&&Date.now()-t0<330000){
    await new Promise(r=>setTimeout(r,1500));
    if(flow!==f)return;
    let s;try{s=await api('GET','api/accounts/oauth/'+encodeURIComponent(f.state));}catch(e){continue;}
    if(s.status==='wait')continue;
    f.waiting=false;
    if(s.status==='ok'){f.added=[s.account];f.reauth=s.message==='reauthorized';addDialog(3);}
    else if(s.status==='duplicate'){f.err='这个账号已经在小锅饭里了';addDialog(1);}
    else{f.err='授权失败，请重新开始';f.url=null;addDialog(1);}
    return;
  }
  if(flow===f){f.waiting=false;f.err='授权超时，请重新开始';f.url=null;addDialog(1);}
}

async function importTokens(text){
  const f=flow;if(!f)return;
  const n=text.split(/[\s,;]+/).filter(Boolean).length;
  if(!n){toast('请粘贴 Refresh Token',true);return;}
  if(n>20){toast('一次最多 20 个',true);return;}
  f.uploading=true;addDialog(1);
  let results;
  try{results=(await api('POST','api/accounts/refresh-token',{tokens:text})).results;}
  catch(e){results=[{name:'Refresh Token',ok:false,error:'failed'}];}
  if(flow!==f)return;
  f.uploading=false;f.results=results;f.added=results.filter(r=>r.ok).map(r=>r.account);
  addDialog(2);
}

function exportDialog(id){
  const L=(D.accounts||[]).filter(a=>!id||a.id===id);
  openDialog('导出凭证','导出的文件里有登录凭据，等于账号本身，别发给别人',
    L.length?`<label class="check"><input type="checkbox" data-act="exportall" checked><span><b>全选</b> <small class="faint">${L.length} 个号</small></span></label>
    <div class="explist">${L.map(a=>`<label class="exprow"><input type="checkbox" data-exp="${esc(a.id)}" checked><span><b>${esc(accName(a))}</b><small class="faint mono">${esc(a.email)}</small></span></label>`).join('')}</div>
    <div class="seg full mt" role="radiogroup" aria-label="格式"><label><input type="radio" name="expfmt" value="auto" checked><span>自动（多个打包 ZIP）</span></label><label><input type="radio" name="expfmt" value="zip"><span>ZIP</span></label><label><input type="radio" name="expfmt" value="json"><span>单个 JSON</span></label></div>`
    :empty('key','还没有凭证'),
    `<button class="btn" data-act="close">取消</button>${L.length?`<button class="btn primary" data-act="exportgo">${ic('download')}导出</button>`:''}`);
}

async function uploadFiles(files){
  const f=flow;if(!f||!files.length)return;
  f.uploading=true;f.credSummary=null;addDialog(1);
  const results=[];
  for(const file of files){
    if(file.size>5*1024*1024){results.push({name:file.name,ok:false,error:'invalid'});continue;}
    try{const r=await api('POST','api/accounts/upload?name='+encodeURIComponent(file.name),undefined,await file.arrayBuffer());results.push(...r.results);}
    catch(e){results.push({name:file.name,ok:false,error:e.code==='duplicate'?'duplicate':'invalid'});}
  }
  if(flow!==f)return;
  f.uploading=false;f.results=results;f.added=results.filter(r=>r.ok).map(r=>r.account);
  if(results.some(r=>r.credSaved))reload().catch(()=>{});
  addDialog(2);
}

async function uploadCredFiles(files){
  const f=flow;if(!f||!files.length)return;
  f.uploading=true;f.credSummary=null;addDialog(1);
  const emails=new Set();
  let matchedMax=0,skipped=0;
  for(const file of files){
    if(file.size>5*1024*1024){skipped++;continue;}
    try{
      const r=await api('POST','api/accounts/credentials/import?name='+encodeURIComponent(file.name),undefined,await file.arrayBuffer());
      for(const em of r.emails||[])emails.add(em);
      matchedMax=Math.max(matchedMax,Number(r.matched||0));
      skipped+=Number(r.skipped||0);
    }catch{skipped++;}
  }
  if(flow!==f)return;
  f.uploading=false;
  f.credSummary={saved:emails.size,matched:Math.max(matchedMax,0),skipped};
  if(emails.size)await reload().catch(()=>{});
  addDialog(2);
}

async function uploadVertexFiles(files){
  if(!files.length)return;
  const loc=$('#f-vtxloc')?.value||ui.vtxLoc||'global';
  const note=($('#f-vtxnote')?.value||'').trim();
  let okN=0,dupN=0,badN=0;
  for(const file of files){
    if(file.size>5*1024*1024){badN++;continue;}
    const qs=new URLSearchParams({name:file.name,location:loc});
    if(note)qs.set('note',note);
    try{
      const r=await api('POST','api/vertex/upload?'+qs.toString(),undefined,await file.arrayBuffer());
      for(const item of r.results||[]){
        if(item.ok)okN++;
        else if(item.error==='duplicate')dupN++;
        else badN++;
      }
    }catch(e){badN++;}
  }
  const parts=[];
  if(okN)parts.push(`成功导入 ${okN} 个`);
  if(dupN)parts.push(`重复跳过 ${dupN} 个`);
  if(badN)parts.push(`失败 ${badN} 个`);
  toast(parts.join('，')||'未导入有效服务账号 JSON',!okN);
  if(okN&&$('#f-vtxnote'))$('#f-vtxnote').value='';
  if(page==='vertex')await reload();
}

/* ============ 详情 / 确认 ============ */
/* 查看原因：错误详情弹窗（照 agy-me reasonDialog，字段换成门户的 problem / detail / action / autoOff） */
function errMsg(raw){
  try{const i=raw.indexOf('{');if(i<0)return '';const p=JSON.parse(raw.slice(i));const e=typeof p.error==='string'?JSON.parse(p.error).error:p.error||p;return String(e?.message||'');}catch(e){return '';}
}
let ais2Verify={accId:'',raw:'',nodeId:'',job:null,conflictJob:null,pollTimer:null};
function stopAis2VerifyPoll(){if(ais2Verify.pollTimer){clearInterval(ais2Verify.pollTimer);ais2Verify.pollTimer=null;}}
function ais2VerifyJobHtml(){
  const J=ais2Verify.job;
  if(!J||J.state!=='running'){
    if(ais2Verify.conflictJob){
      const cj=ais2Verify.conflictJob;
      const em=cj.items?.[0]?.email||'后台进行中任务';
      return `<div class="ais-job"><div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(em)}</span><span class="ais-job-st">${dotChip('warn','占坑中')}</span></div><div class="ais-job-msg">上一条自动任务还在运行，可点下方直接关掉后开启新任务。</div><div class="ais-job-acts"><button type="button" class="btn sm danger" data-act="autocancelall">${ic('power')}关闭旧任务</button></div></div></div>`;
    }
    if(!J)return '';
  }
  const it=J.items?.[0];if(!it)return '';
  const running=J.state==='running';
  const st=it.state==='done'?dotChip('good',it.tier?`已恢复 · ${it.tier}`:'已恢复')
    :it.state==='failed'?dotChip('bad','未完成')
    :it.state==='need_human'?dotChip('accent','需点击验证')
    :dotChip('warn','处理中');
  const btns=[];
  if(it.state==='need_human'&&(it.humanUrl||it.viewUrl)){
    btns.push(`<button type="button" class="btn sm primary" data-act="ais2human">${ic('window')}打开验证窗口</button>`);
  }else if(running&&it.viewUrl&&it.state!=='done'&&it.state!=='failed'){
    btns.push(`<button type="button" class="btn sm" data-act="ais2vnc:${esc(J.id)}:${it.index}">${ic('window')}打开 VNC</button>`);
  }
  if(running){
    btns.push(`<button type="button" class="btn sm danger" data-act="autostop:${esc(J.id)}">${ic('power')}关闭任务</button>`);
  }
  return `<div class="ais-job"><div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(it.email)}</span><span class="ais-job-st">${st}</span></div><div class="ais-job-msg">${esc(it.detail||'')}</div>${btns.length?`<div class="ais-job-acts">${btns.join('')}</div>`:''}</div></div>`;
}
function paintAis2VerifyBox(){
  const b=$('#ais2v-job-box');if(b)b.innerHTML=ais2VerifyJobHtml();
  const btn=$('[data-act=ais2verifystart]');
  if(btn)btn.disabled=ais2Verify.job?.state==='running';
}
function startAis2VerifyPoll(jobId){
  stopAis2VerifyPoll();
  ais2Auto.humanDismissedKey='';
  ais2Verify.pollTimer=setInterval(async()=>{
    if(!me){stopAis2VerifyPoll();closeAlPop(false);return;}
    try{
      const j=await api('GET','api/autologin/'+encodeURIComponent(jobId));
      ais2Verify.job=j;
      if(dialogOpen())paintAis2VerifyBox();
      syncJobVncPop(j);
      if(j.state!=='running'){
        stopAis2VerifyPoll();ais2Auto.manualVncKey='';closeAlPop(false);
        const ok=j.summary?.done>0;
        if(ok){
          await LOADERS.aistudio2().catch(()=>{});
          if(dialogOpen())closeDialog();
          render();
          toast(j.items?.[0]?.detail||'验证完成并已重新入池恢复可用');
        }else{
          toast(j.items?.[0]?.detail||'内置验证未完成',true);
        }
      }
    }catch{stopAis2VerifyPoll();}
  },1200);
}
function savedCredNoticeHtml(kind,id,sc){
  if(!sc?.hasPassword)return '';
  const bits=['登录密码'];
  if(sc.hasTotp)bits.push('2FA 密钥');
  if(sc.hasRecovery)bits.push('辅助邮箱');
  return `<div class="result ok" style="margin-bottom:10px">${ic('check')}<div style="flex:1;min-width:0"><div style="display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap"><b>已内置账号凭据（${esc(bits.join(' + '))}）</b><button type="button" class="btn sm ghost" data-act="clrcred:${esc(kind)}:${esc(id)}">清除已存</button></div><p>直接点下方开始即可，无需重新上传文件；若账号已改密，也可重传新 JSON 或输入覆盖。</p></div></div>`;
}

function openAis2VerifyDialog(id){
  const a=(D.ais2||[]).find(x=>x.id===id);if(!a)return;
  const curNode=(D.exits?.accounts||[]).find(x=>(x.kind==='ais2'||!x.kind)&&x.id===id)?.nodeId||'';
  if(ais2Verify.accId!==id){stopAis2VerifyPoll();ais2Verify={accId:id,raw:'',nodeId:curNode,job:null,conflictJob:null,pollTimer:null};}
  else ais2Verify.conflictJob=null;
  const extUrl=a.reason?.actionUrl||AIS2_VERIFY_URL;
  const hasSaved=!!a.savedCred?.hasPassword;
  openDialog('AI Studio 内置验证',esc(a.email||a.id),
    `${savedCredNoticeHtml('ais2',a.id,a.savedCred)}
    <div class="atip" style="margin-bottom:10px"><b>${ic('shield')}自动登录并直达验证页</b><p>${hasSaved?'已自动关联加密凭据，直接点「开始内置验证」即可；':'拖入买号 JSON 或填密码会自动敲账密、算 2FA 并弹出验证画面；留空密码则自动填邮箱弹窗手动登录。'}验证完点「我已完成」即自动重新提 Cookie 入池。</p></div>
    <label class="drop" id="ais2v-drop" style="margin-top:0;padding:16px 14px">${ic('upload')}<span>${hasSaved?'（选填）拖入新买号 JSON / TXT 覆盖内置凭据':'拖入买号渠道 JSON / TXT（自动按邮箱匹配该号）'}</span><input type="file" id="f-ais2vfile" accept=".json,.txt,application/json,text/plain"></label>
    <div class="mt"><label class="field"><span>密码（${hasSaved?'留空直接使用内置密码':'选填：留空则弹窗手动登录'}）</span><input class="input mono" id="f-ais2vpwd" type="password" autocomplete="new-password" placeholder="${hasSaved?'已内置密码，留空即可':'Google 登录密码（可留空）'}"></label>
    <div class="vtx-bar" style="margin-top:8px"><input class="input mono" id="f-ais2v2fa" placeholder="${a.savedCred?.hasTotp?'已内置 2FA 密钥（留空即可）':'2FA 密钥（选填）'}" autocomplete="off"><input class="input mono" id="f-ais2vrec" placeholder="${a.savedCred?.hasRecovery?'已内置辅助邮箱（留空即可）':'辅助邮箱（选填）'}" autocomplete="off"></div></div>
    ${D.exits?`<div class="rule mt"><h3>使用出口节点</h3><div class="val" style="min-width:190px;max-width:280px">${exitSelectHtml('id="f-ais2vnode" data-ais2vnode','',ais2Verify.nodeId)}</div></div>`:''}
    <div id="ais2v-job-box">${ais2VerifyJobHtml()}</div>`,
    `<a class="btn ghost" href="${esc(extUrl)}" target="_blank" rel="noopener">${ic('ext')}外链打开</a><button class="btn" data-act="close">关闭</button><button class="btn primary" data-act="ais2verifystart" ${ais2Verify.job?.state==='running'?'disabled':''}>${ic('play')}开始内置验证</button>`);
  if(ais2Verify.job?.state!=='running'){
    api('GET','api/autologin/active').then(r=>{
      const aj=r?.job;if(!aj||!dialogOpen()||ais2Verify.accId!==id)return;
      const targetMail=String(a.email||'').trim().toLowerCase();
      const ajMail=String(aj.items?.[0]?.email||'').trim().toLowerCase();
      if(targetMail&&ajMail===targetMail){
        ais2Verify.job=aj;ais2Verify.conflictJob=null;paintAis2VerifyBox();startAis2VerifyPoll(aj.id);
      }else{
        ais2Verify.conflictJob=aj;paintAis2VerifyBox();
      }
    }).catch(()=>{});
  }
}

let appealAuto={accId:'',raw:'',nodeId:'',job:null,conflictJob:null,pollTimer:null};
function stopAppealPoll(){if(appealAuto.pollTimer){clearInterval(appealAuto.pollTimer);appealAuto.pollTimer=null;}}
function appealJobHtml(){
  const J=appealAuto.job;
  if(!J||J.state!=='running'){
    if(appealAuto.conflictJob){
      const cj=appealAuto.conflictJob;
      const em=cj.items?.[0]?.email||'后台进行中任务';
      return `<div class="ais-job"><div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(em)}</span><span class="ais-job-st">${dotChip('warn','占坑中')}</span></div><div class="ais-job-msg">上一条自动任务还在运行，可点下方直接关掉后开启新任务。</div><div class="ais-job-acts"><button type="button" class="btn sm danger" data-act="autocancelall">${ic('power')}关闭旧任务</button></div></div></div>`;
    }
    if(!J)return '';
  }
  const it=J.items?.[0];if(!it)return '';
  const running=J.state==='running';
  const st=it.state==='done'?dotChip('good','已认罪 😭')
    :it.state==='failed'?dotChip('bad','已终止')
    :it.state==='need_human'?dotChip('accent','需点击验证')
    :dotChip('warn','处理中');
  const btns=[];
  if(it.state==='need_human'&&(it.humanUrl||it.viewUrl)){
    btns.push(`<button type="button" class="btn sm primary" data-act="ais2human">${ic('window')}打开验证窗口</button>`);
  }else if(running&&it.viewUrl&&it.state!=='done'&&it.state!=='failed'){
    btns.push(`<button type="button" class="btn sm" data-act="ais2vnc:${esc(J.id)}:${it.index}">${ic('window')}打开 VNC</button>`);
  }
  if(running){
    btns.push(`<button type="button" class="btn sm danger" data-act="autostop:${esc(J.id)}">${ic('power')}关闭任务</button>`);
  }
  return `<div class="ais-job"><div class="ais-job-row"><div class="ais-job-top"><span class="mono ais-job-mail">${esc(it.email)}</span><span class="ais-job-st">${st}</span></div><div class="ais-job-msg">${esc(it.detail||'')}</div>${btns.length?`<div class="ais-job-acts">${btns.join('')}</div>`:''}</div></div>`;
}
function paintAppealBox(){
  const b=$('#appeal-job-box');if(b)b.innerHTML=appealJobHtml();
  const btn=$('[data-act=appealstart]');
  if(btn)btn.disabled=appealAuto.job?.state==='running';
}
function startAppealPoll(jobId){
  stopAppealPoll();
  ais2Auto.humanDismissedKey='';
  appealAuto.pollTimer=setInterval(async()=>{
    if(!me){stopAppealPoll();closeAlPop(false);return;}
    try{
      const j=await api('GET','api/autologin/'+encodeURIComponent(jobId));
      appealAuto.job=j;
      if(dialogOpen())paintAppealBox();
      syncJobVncPop(j);
      if(j.state!=='running'){
        stopAppealPoll();ais2Auto.manualVncKey='';closeAlPop(false);
        const ok=j.summary?.done>0;
        if(ok){
          D.accounts=await api('GET','api/accounts').catch(()=>D.accounts);
          if(page==='accounts')refreshAcc();else render();
          toast('已认罪 😭 已自动关闭该号并开始计时');
        }else{
          toast(j.items?.[0]?.detail||'自动申诉未通过',true);
        }
      }
    }catch{stopAppealPoll();}
  },1200);
}
function openAppealDialog(id){
  const a=D.accounts?.find(x=>x.id===id);if(!a)return;
  if(!a.action?.url)return toast('该凭证当前没有待处理的 403 申诉链接',true);
  if(appealAuto.accId!==id){stopAppealPoll();appealAuto={accId:id,raw:'',nodeId:a.nodeId||'',job:null,conflictJob:null,pollTimer:null};}
  else appealAuto.conflictJob=null;
  const isForm=/forms\.gle|docs\.google\.com\/forms/i.test(a.action.url);
  const hasSaved=!!a.savedCred?.hasPassword;
  const warnRepeat=a.appealedAt?`<div class="result err" style="margin-bottom:10px"><b>该号已于 ${esc(new Date(a.appealedAt).toLocaleString())} 提交过申诉（已耗时 ${esc(elapsedSince(a.appealedAt))}）</b><span>Google 条款提示再次违规将永久封禁，非必要不重复提交。</span></div>`:'';
  openDialog('403 自动申诉',esc(a.email||a.id),
    `${warnRepeat}${savedCredNoticeHtml('agm',a.id,a.savedCred)}
    <div class="atip" style="margin-bottom:10px"><b>${ic('shield')}${isForm?'将自动登录并勾选提交 Google 认罪申诉表':'将自动登录并打开 Google 验证页面'}</b><p>提交成功后会自动关闭该账号开关，并开始展示「申诉中」等待计时。</p></div>
    <label class="drop" id="appeal-drop" style="margin-top:0">${ic('upload')}<span>${hasSaved?'（选填）拖入新买号 JSON / TXT 以覆盖内置账密':'拖入买号渠道 JSON / TXT（自动按邮箱匹配该号）'}</span><input type="file" id="f-appfile" accept=".json,.txt,application/json,text/plain"></label>
    <div class="mt"><label class="field"><span>密码（${hasSaved?'留空直接使用已内置密码':'如已上传 JSON 可留空'}）</span><input class="input mono" id="f-apppwd" type="password" autocomplete="new-password" placeholder="${hasSaved?'已内置密码，直接点开始即可':'Google 登录密码'}"></label>
    <div class="vtx-bar" style="margin-top:8px"><input class="input mono" id="f-app2fa" placeholder="${a.savedCred?.hasTotp?'已内置 2FA 密钥（留空即可）':'2FA 密钥（选填）'}" autocomplete="off"><input class="input mono" id="f-apprec" placeholder="${a.savedCred?.hasRecovery?'已内置辅助邮箱（留空即可）':'辅助邮箱（选填）'}" autocomplete="off"></div></div>
    ${D.exits?`<div class="rule mt"><h3>使用出口节点</h3><div class="val" style="min-width:190px;max-width:280px">${exitSelectHtml('id="f-appnode" data-appnode','',appealAuto.nodeId)}</div></div>`:''}
    <div id="appeal-job-box">${appealJobHtml()}</div>`,
    `<button class="btn" data-act="close">关闭</button><button class="btn primary" data-act="appealstart" ${appealAuto.job?.state==='running'?'disabled':''}>${ic('play')}开始自动申诉</button>`);
  if(appealAuto.job?.state!=='running'){
    api('GET','api/autologin/active').then(r=>{
      const aj=r?.job;if(!aj||!dialogOpen()||appealAuto.accId!==id)return;
      const targetMail=String(a.email||'').trim().toLowerCase();
      const ajMail=String(aj.items?.[0]?.email||'').trim().toLowerCase();
      if(targetMail&&ajMail===targetMail){
        appealAuto.job=aj;appealAuto.conflictJob=null;paintAppealBox();startAppealPoll(aj.id);
      }else{
        appealAuto.conflictJob=aj;paintAppealBox();
      }
    }).catch(()=>{});
  }
}

function reasonDialog(id){
  const a=D.accounts?.find(x=>x.id===id);if(!a)return;
  const p=a.problem,fb=a.forbidden||'',raw=fb||a.quotaErr||a.autoOff?.reason||'';
  const parsed=errMsg(raw)||a.detail||(p?p.hint:'')||raw||'上游未提供具体原因',both=!!raw&&raw!==parsed;
  const tags=[];
  if(fb)tags.push(['bad',/TOS_VIOLATION|violation of Terms|terms of service/i.test(fb)?'由于违规被禁用':'上游拒绝访问']);
  if(p)tags.push(['bad',p.label]);
  else if(a.state==='error')tags.push(['bad','账号异常']);
  if(a.action?.kind==='verify'&&p?.kind!=='verify')tags.push(['bad','需要验证账号']);
  if(a.state==='cooldown')tags.push(['warn','冷却中'+(a.retryAt?' · '+recover(a.retryAt):'')]);
  const n=modelCds(a).length;if(n)tags.push(['warn',`${n} 个模型冷却中`]);
  if(isAppealReleased(a))tags.push(['good',`已解封放出🎉 · 蹲审 ${appealDurTxt(a.appealedAt,a.appealReleasedAt)||'已结束'}`]);
  else if(isAppealingGuilty(a))tags.push(['warn',`已认罪😭 · 已蹲审 ${appealClock(a.appealedAt)}`]);
  else if(a.state==='off')tags.push(['',a.asleep?'休眠中':a.autoOff?'已自动停用':'账号已停用']);
  const url=a.action?.url||'',lab=apKindLab(a.action);
  const at=a.appealReleasedAt?['检测到解封时间',a.appealReleasedAt]:a.appealedAt?['申诉提交时间',a.appealedAt]:fb&&a.quotaAt?['额度检测时间',a.quotaAt]:a.autoOff?.at?['自动停用时间',a.autoOff.at]:null;
  const probeLine=isAppealingGuilty(a)?`<section class="rs-meta"><span class="aq-clock"></span>探狱状态：${esc(appealProbeHint(a))}</section>`:'';
  openDialog('错误详情','',`<div class="rs">
    <section><h3>账号</h3><div class="rs-acc">${esc(a.email||a.id)}</div></section>
    <section><h3>错误状态</h3><div class="rs-tags">${tags.length?tags.map(([c,t])=>`<span class="chip ${c}"><span class="dot"></span>${esc(t)}</span>`).join(''):esc(a.detail||'账号异常')}</div></section>
    <section><div class="rs-hd"><h3>原因</h3>${both?'<button type="button" class="link" data-act="rsraw">显示原始报文</button>':''}</div>
      <pre class="rs-body" id="rs-p">${esc(parsed)}</pre>${both?`<pre class="rs-body" id="rs-r" hidden>${esc(raw)}</pre>`:''}
      ${n?`<div class="mt-s">${cdList(a)}</div>`:''}
      <div class="rs-acts">${isAppealingGuilty(a)?`<button type="button" class="btn sm primary" data-act="appealprobe:${esc(a.id)}">${ic('refresh')}探一下（查是否解封）</button>`:''}${a.forbidden&&!isAppealingGuilty(a)&&!isAppealReleased(a)?`<button type="button" class="btn sm" data-act="appealmark:${esc(a.id)}">我已手动认罪</button>`:''}${url?`${cfg.autologinEnabled?`<button type="button" class="btn sm ${isAppealingGuilty(a)?'':'primary'}" data-act="appealauto:${esc(a.id)}">${a.appealedAt?'再次自动申诉':'自动填表申诉'}</button>`:''}<a class="btn sm ${cfg.autologinEnabled||isAppealingGuilty(a)?'':'primary'}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${ic('ext')}前往${lab}</a><button type="button" class="btn sm" data-act="copyurl:${esc(a.id)}">${ic('copy')}复制${lab}链接</button>${cfg.browserEnabled?`<button type="button" class="btn sm" data-act="bropen:${esc(a.id)}">${ic('window')}内置浏览器打开</button>`:''}`:`<button type="button" class="btn sm" disabled title="上游报文未提供可用链接">前往${lab}</button><button type="button" class="btn sm" disabled title="上游报文未提供可用链接">复制${lab}链接</button>`}</div></section>
    <details><summary>账号自助排查指南</summary><p>先核对上方账号和原因。若上游要求验证，请使用该账号完成验证；若返回 TOS_VIOLATION，请通过上游提供的申诉入口提交申诉。认罪后系统会按阶梯低频自动探狱（前 12h 静默 → 6h → 24h → 72h），解封后会主动报喜并保持关闭等待启用。</p></details>
    ${at?`<section class="rs-meta"><span class="aq-clock"></span>${at[0]}：${esc(new Date(at[1]).toLocaleString())}</section>`:''}
    ${probeLine}
  </div>`,`<button class="btn primary" data-act="close">关闭</button>`);
}
function accountDetail(id){
  const a=D.accounts?.find(x=>x.id===id);if(!a)return;
  const [,,why]=accState(a),q=a.quota;
  openDialog(esc(accName(a)),esc(a.email),
    `<div class="hstack mt">${accTierBadge(a)}${q&&q.credits!=null?`<span class="chip">积分 ${Number(q.credits).toLocaleString()}</span>`:''}</div>
    <label class="field"><span>备注</span><input class="input" id="f-note" maxlength="40" value="${esc(a.name)}" data-note="${esc(a.id)}"></label>
    ${quotaBlock(a,'dq')}
    <div class="rule mt-l"><h3>启用</h3><button class="switch" role="switch" aria-checked="${a.active}" aria-label="启用 ${esc(accName(a))}" data-act="toggle:${esc(a.id)}"></button></div>
    <div class="rule"><h3>状态</h3><div class="val hstack" style="justify-content:flex-end">${why?`<small>${esc(why)}</small>`:''}${stateChip(a)}${fixBtns(a)}</div></div>
    ${modelCds(a).length?`<div class="rule cdrule"><h3>模型冷却</h3>${cdList(a)}</div>`:''}
    ${D.exits?`<div class="rule"><h3>出口节点</h3><div class="val" style="min-width:190px;max-width:280px">${accExitSelect(a.id,a.nodeId)}</div></div>`:''}
    <div class="hstack mt"><button class="btn sm" data-act="refreshq:${esc(a.id)}">${ic('refresh')}刷新额度</button><small class="faint">${esc(ago(a.quotaAt))}</small><button class="btn sm" data-act="reauth:${esc(a.id)}">${ic('ext')}重新授权</button><button class="btn sm danger" data-act="delacc:${esc(a.id)}">${ic('trash')}删除</button></div>`,
    `<button class="btn primary" data-act="close">完成</button>`,true);
}


let subPreview=null;

let ais2AllModels=[];
async function ais2ModelsDialog(){
  const r=await api('GET','api/aistudio2/models');
  ais2AllModels=r.models||[];
  const sel=new Set(me.ais2Models||[]);
  const rows=ais2AllModels.map(id=>`<label class="mp-row" data-mid="${esc(id.toLowerCase())}"><input type="checkbox" name="ais2m" value="${esc(id)}" ${sel.has(id)?'checked':''}><span class="mono">${esc(id)}</span></label>`).join('');
  openDialog('手动选择模型',sel.size?`当前已固定展示 ${sel.size} 个模型`:'未勾选时按「精简模型列表」开关自动筛选',
    `<div class="hstack"><input class="input sm" id="f-ais2mq" placeholder="搜索模型名称" style="flex:1"><button class="btn sm" data-act="ais2mall">全选</button><button class="btn sm" data-act="ais2mclr">清空</button></div>
     <div class="mp-list mt" style="max-height:280px;overflow:auto;display:grid;gap:4px">${rows||'<p class="faint">未拉取到模型</p>'}</div>`,
    `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="ais2msave">保存</button>`);
  $('#f-ais2mq')?.addEventListener('input',e=>{
    const q=e.target.value.trim().toLowerCase();
    document.querySelectorAll('.mp-row').forEach(el=>{el.style.display=!q||el.dataset.mid.includes(q)?'':'none';});
  });
}

function subImportDialog(){
  const maxAdd=Math.max(0,(D.exits?.maxUserNodes||3)-(D.exits?.userNodes?.length||0));
  const list=subPreview?(subPreview.nodes.length?`<div class="mt"><small class="faint">共解析 ${subPreview.total} 个节点，筛选出 ${subPreview.usCount} 个可用地区节点（最多再选 ${maxAdd} 个）：</small>
    <div style="max-height:240px;overflow:auto;margin-top:8px;display:grid;gap:6px">${subPreview.nodes.map(n=>`<label class="check"><input type="checkbox" name="subidx" value="${n.idx}"><span class="mono" style="font-size:12.5px">${esc(n.name)} <small class="faint">${esc(n.type)} · ${esc(n.server)}</small></span></label>`).join('')}</div></div>`
    :`<p class="dim mt">该订阅里没有筛选出可用地区节点。</p>`):'';
  openDialog('导入机场订阅','自动筛选可用地区节点，仅保存你选中的节点',
    `<div class="hstack"><input class="input mono" id="f-suburl" value="${esc(subPreview?.url||'')}" placeholder="https://..." autocomplete="off" spellcheck="false" style="flex:1"><button class="btn" data-act="subparse">解析</button></div>${list}`,
    `<button class="btn" data-act="close">取消</button>${subPreview?.nodes?.length?`<button class="btn primary" data-act="subsave">保存选中节点</button>`:''}`);
}
function directProxyDialog(){
  openDialog('添加自定义代理','仅支持 socks5:// 或 http://',
    `<label class="field"><span>名称</span><input class="input" id="f-pxname" maxlength="40" placeholder="例如：我的美国落地"></label>
    <label class="field mt"><span>代理地址</span><input class="input mono" id="f-pxurl" placeholder="socks5://user:pass@ip:port" autocomplete="off" spellcheck="false"></label>`,
    `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="proxysave">保存</button>`);
}

let extModelDraft={loaded:[],selected:new Set()};
function extModelsMarkup(){
  const all=[...new Set([...extModelDraft.loaded,...extModelDraft.selected])].sort((a,b)=>a.localeCompare(b));
  const selCnt=extModelDraft.selected.size;
  const sum=selCnt?`已选 ${selCnt} 个模型（仅放行所选）`:'未勾选则放行全部模型';
  if(!all.length)return {sum,html:''};
  const rows=all.map(id=>`<label class="mp-row" data-emid="${esc(id.toLowerCase())}"><input type="checkbox" name="extm" value="${esc(id)}" ${extModelDraft.selected.has(id)?'checked':''}><span class="mono">${esc(id)}</span></label>`).join('');
  return {
    sum,
    html:`<div class="hstack mt"><input class="input sm" id="f-extmq" placeholder="搜索模型名称" style="flex:1"><button type="button" class="btn sm" data-act="extmall">全选</button><button type="button" class="btn sm" data-act="extmclr">清空</button></div>
      <div class="mp-list mt" style="max-height:210px;overflow:auto;display:grid;gap:4px">${rows}</div>`,
  };
}
function bindExtModelBox(){
  $('#f-extmq')?.addEventListener('input',e=>{
    const q=e.target.value.trim().toLowerCase();
    document.querySelectorAll('#ext-mbox .mp-row').forEach(el=>{el.style.display=!q||el.dataset.emid.includes(q)?'':'none';});
  });
}
function syncExtModelSummary(){
  const sumEl=$('#ext-msum');
  if(!sumEl)return;
  const n=extModelDraft.selected.size;
  sumEl.textContent=n?`已选 ${n} 个模型（仅放行所选）`:'未勾选则放行全部模型';
}
function extUpstreamDialog(item){
  const isEdit=!!item;
  extModelDraft={loaded:[...(item?.modelsAllow||[])],selected:new Set(item?.modelsAllow||[])};
  const m=extModelsMarkup();
  openDialog(isEdit?'编辑外站 API':'添加外站 API','供全站用户创建「嫖一点」共享密钥使用',
    `<label class="field"><span>名称</span><input class="input" id="f-extname" maxlength="40" value="${esc(item?.name||'')}" placeholder="例如：公益中转" autofocus></label>
    <label class="field"><span>API 地址</span><input class="input mono" id="f-exturl" value="${esc(item?.baseUrl||'')}" placeholder="https://example.com/v1" autocomplete="off" spellcheck="false"></label>
    <label class="field"><span>API 密钥</span><input class="input mono" id="f-extkey" type="password" autocomplete="new-password" placeholder="${isEdit?`已保存（···${esc(item.keyTail||'')}），留空保持原密钥`:'填写上游 API Key'}"></label>
    <div class="field"><span>开放模型（可选）</span>
      <div class="hstack"><button type="button" class="btn sm" id="ext-load-models" data-act="extmodels:${item?.id||0}">${ic('refresh')}加载模型</button><small class="faint" id="ext-msum">${esc(m.sum)}</small></div>
      <div id="ext-mbox">${m.html}</div>
    </div>
    <label class="check"><input type="checkbox" id="f-exton" ${!isEdit||item.enabled?'checked':''}><span>启用此上游（开启后允许用户创建和使用「嫖一点」密钥）</span></label>`,
    `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="extsave:${item?.id||0}">保存</button>`);
  bindExtModelBox();
}

function newKeyDialog(pool){
  const avail=[];
  if(cfg.agm!==false)avail.push('private');
  if(cfg.aistudio2)avail.push('aistudio2');
  if(cfg.vertex)avail.push('vertex');
  if(cfg.externalPool)avail.push('external');
  const def=avail.includes(pool)?pool:(avail.includes(me?.defaultPool)?me.defaultPool:(avail[0]||'private'));
  openDialog('创建 API 密钥','',
    `${avail.length>1?`<div class="field"><span>账号池</span>${poolPicker('keypool',def)}</div>`:`<input type="hidden" name="keypool" value="${def}">`}
    <label class="field"><span>名称</span><input class="input" id="f-keyname" maxlength="40" placeholder="${def==='external'?'留空默认：嫖一点':'例如：我的酒馆'}" autofocus></label>`,
    `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="createkey">创建</button>`);
}
let createdKey=null;
function keyCreated(k){
  createdKey=k.key;
  openDialog('密钥已创建',`${esc(k.name)} · ${POOL[k.pool]}`,
    `<div class="code mt"><span>${esc(k.key)}</span><button class="btn sm ghost" data-act="copy:key">${ic('copy')}复制</button></div>`,
    `<button class="btn" data-act="connect:${k.id}">接入方式</button><button class="btn primary" data-act="close">完成</button>`);
}
function connectDialog(id){
  const k=D.keys?.find(x=>x.id===+id);if(!k)return;
  const rootBase=baseURL().replace(/\/v1\/?$/,'');
  openDialog('客户端接入',`${esc(k.name)} · ${POOL[k.pool]}`,
    `<label class="field"><span>OpenAI / Responses Base URL</span><div class="code"><span>${esc(baseURL())}</span><button class="btn sm ghost" data-act="copy:base">${ic('copy')}复制</button></div></label><small class="faint">Claude Code (ANTHROPIC_BASE_URL) 与 Gemini 原生 SDK 填：<code>${esc(rootBase)}</code></small>
    <label class="field"><span>API Key</span><div class="code"><span>sk-agy-••••••••${esc(k.tail)}</span><button class="btn sm ghost" data-act="copykey:${k.id}" ${k.key?'':'disabled'}>${ic('copy')}复制</button></div></label>
    <div class="field"><span>示例</span><pre class="code">curl ${esc(baseURL())}/chat/completions \\
  -H "Authorization: Bearer sk-agy-…" \\
  -H "Content-Type: application/json" \\
  -d '{"model":"gemini-3-flash","messages":[{"role":"user","content":"hi"}]}'</pre></div>`,
    `<button class="btn primary" data-act="close">完成</button>`,true);
}

/* ============ 事件 ============ */
function go(p){closeDialog();load(p);$('#main')?.focus({preventScroll:true});window.scrollTo({top:0});}
// PATCH / quota responses carry no request strip; keep the one we already have
function keepAcc(v){const prev=D.accounts;D.accounts=D.accounts.map(x=>x.id===v.id?{...v,requests:x.requests,tokens:x.tokens}:x);return prev;}
const act=fn=>async(...a)=>{try{await fn(...a);}catch(e){fail(e);}};

document.addEventListener('click',act(async e=>{
  if(e.target.matches('[data-tipshade]')){closeTip();return;}
  if(e.target.matches('[data-shade]')){closeDialog();return;}
  if(tokPin&&!e.target.closest('#tokpop,.tk-i'))hideTokPop(true);
  const el=e.target.closest('[data-act]');if(!el||el.disabled)return;
  const i=el.dataset.act.indexOf(':');
  const a=i<0?el.dataset.act:el.dataset.act.slice(0,i),arg=i<0?'':el.dataset.act.slice(i+1);
  switch(a){
    case 'goto':document.body.classList.remove('nav-open');go(arg);break;
    case 'navpos':setNavPos(!navSide());break;
    case 'navtog':document.body.classList.toggle('nav-open');break;
    case 'admtab':admTab(arg);scrollTo({top:0,behavior:'smooth'});break;
    case 'brjoin':brSet(await api('POST','api/browser/join'));render();break;
    case 'bropen':closeDialog();await openBrPop(arg,false);break;
    case 'brpopshow':if(brPop){ensureBrLayer();drawBrPop();watchBrPop();}else go('browser');break;
    case 'brpopclose':closeBrPop();break;
    case 'brpopreset':if(brPop)await openBrPop(brPop.id,true);break;
    case 'brpopstop':brSet(await api('POST','api/browser/leave'));brPop=null;brActiveId=null;closeBrPop();if(page==='browser')render();break;
    case 'brleave':brSet(await api('POST','api/browser/leave'));brPop=null;brActiveId=null;closeBrPop();render();break;
    case 'copymail':if(brPop?.email)copy(brPop.email);break;
    case 'refreshall':await refreshAllAccs();break;
    case 'brkick':await api('POST','api/admin/browser/kick');D.admin.br=await api('GET','api/admin/browser');toast('已踢出');render();break;
    case 'close':closeDialog();break;
    case 'reload':reload();break;
    case 'viewas':if(ui.st)ui.st.scope=null;await toggleViewAs();break;
    case 'retry':load(page);break;
    case 'signin':location.href='auth/discord/login';break;
    case 'devlogin':
      await api('POST','api/dev-login',{discordId:$('#f-devid').value.trim(),name:$('#f-devname').value.trim()});
      await boot();break;
    case 'logout':await api('POST','api/logout');me=null;D={};brPop=null;brActiveId=null;closeBrPop();closeDialog();render();break;
    case 'add':addTipDialog();break;
    case 'tipclose':closeTip();break;
    case 'rottip':rotTipDialog();break;
    case 'inlimtip':inlimTipDialog();break;
    case 'autosleep':if(me.autoSleep)await setAutoSleep(false);else sleepTipDialog();break;
    case 'sleepon':closeTip();await setAutoSleep(true);break;
    case 'theme':try{localStorage.setItem('agy-theme',isDark()?'light':'dark');}catch(err){}applyTheme();if($('#th-pop'))renderThemePop();break;
    case 'themepanel':toggleThemePop(el);break;
    case 'setstyle':setAppearance(arg,null);renderThemePop();break;
    case 'setpal':setAppearance(null,arg);renderThemePop();break;
    case 'reauth':flow={};ui.addTab='oauth';addDialog(1);break;
    case 'export':exportDialog();break;
    case 'exportold':{el.disabled=true;try{const r=await fetch('api/me/export-accounts',{method:'POST',credentials:'same-origin',headers:{'X-Portal-CSRF':'1','Content-Type':'application/json'},body:JSON.stringify({format:arg||'zip'})});if(!r.ok){let j=null;try{j=await r.json();}catch{}throw Object.assign(new Error(j?.message||'导出失败'),{detail:j?.message,code:j?.error});}const blob=await r.blob();const cd=r.headers.get('content-disposition')||'';const m=/filename="([^"]+)"/.exec(cd);const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=m?m[1]:('xgf-credentials.'+(arg||'zip'));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);toast('已开始下载');}finally{el.disabled=false;}break;}
    case 'exportone':if(arg)exportDialog(arg);break;
    case 'rtimport':await importTokens($('#f-rt')?.value||'');break;
    case 'exportall':$$('#layer input[data-exp]').forEach(x=>x.checked=el.checked);break;
    case 'exportgo':{
      const ids=$$('#layer input[data-exp]:checked').map(x=>x.dataset.exp);
      if(!ids.length){toast('先选要导出的号',true);break;}
      const fmt=$('#layer input[name=expfmt]:checked')?.value||'auto';
      el.disabled=true;
      try{
        const r=await fetch('api/accounts/export',{method:'POST',credentials:'same-origin',headers:{'X-Portal-CSRF':'1','Content-Type':'application/json'},body:JSON.stringify({ids,format:fmt})});
        if(!r.ok){let d=null;try{d=await r.json();}catch(e){}const e=new Error(d?.error||'http_'+r.status);e.code=d?.error;throw e;}
        const name=/filename="([^"]+)"/.exec(r.headers.get('content-disposition')||'')?.[1]||'credentials.json';
        const url=URL.createObjectURL(await r.blob());const a=document.createElement('a');a.href=url;a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),5000);
        closeDialog();toast(`已导出 ${ids.length} 个凭证`);
      }finally{el.disabled=false;}
      break;}
    case 'addback':{const f=flow;flow={...f,results:null,err:null,waiting:false,uploading:false};addDialog(1);break;}
    case 'oauthstart':{
      // open the window inside the click so popup blockers allow it, then point it at Google
      const w=window.open('about:blank','_blank');
      if(!flow.url){flow.linkLoading=true;flow.err=null;addDialog(1);
        try{const r=await api('POST','api/accounts/oauth');if(!flow){w?.close();return;}Object.assign(flow,{url:r.url,state:r.state});}
        catch(e){w?.close();throw e;}
        finally{if(flow){flow.linkLoading=false;addDialog(1);}}}
      if(w){try{w.opener=null;}catch(e){}w.location.href=flow.url;}else toast('浏览器拦截了新窗口，请复制授权链接自己打开',true);
      break;}
    case 'oauthcheck':{
      if(!flow?.state)break;
      const s_=await api('GET','api/accounts/oauth/'+encodeURIComponent(flow.state));
      if(s_.status==='ok'){flow.added=[s_.account];flow.reauth=s_.message==='reauthorized';addDialog(3);}
      else if(s_.status==='wait'){flow.err='还没收到授权结果：登录后把浏览器地址栏里的链接粘贴到下面';addDialog(1);$('#f-cb')?.focus();}
      else{flow.err=s_.status==='duplicate'?'这个账号已经在小锅饭里了':'授权失败，请重新开始';if(s_.status!=='duplicate')flow.url=null;addDialog(1);}
      break;}
    case 'submitcb':{
      let v=$('#f-cb')?.value.trim()||'';
      if(v&&!/[?&]code=/.test(v)&&/^[\w\/.-]{10,}$/.test(v))v=`http://localhost:51121/oauth-callback?state=${encodeURIComponent(flow.state)}&code=${encodeURIComponent(v)}`; // bare authorization code
      if(!/[?&]code=/.test(v)){toast('回调链接无效',true);$('#f-cb')?.focus();break;}
      flow.err=null;
      await api('POST','api/accounts/oauth/callback',{state:flow.state,url:v});
      flow.waiting=true;addDialog(1);pollOAuth();break;}
    case 'addstep3':addDialog(3);break;
    case 'adddone':{
      const name=$('#f-accname')?.value.trim();const ids=flow.added||[];
      for(const id of ids){if(name)await api('PATCH','api/accounts/'+encodeURIComponent(id),{name});}
      closeDialog();toast('账号已添加');go('accounts');break;}
    case 'detail':accountDetail(arg);break;
    case 'reason':reasonDialog(arg);break;
    case 'qpool':{
      const acc=D.accounts?.find(x=>x.id===el.dataset.acc);
      const p=acc?quotaPools(acc).find(x=>x.key===arg):null;
      if(p)quotaPoolDialog(p,acc.email||acc.name||acc.id,false);
      break;}
    case 'dpool':{
      const p=D.ov?.dash?.pools?.find(x=>x.key===arg);
      if(p)quotaPoolDialog(p,D.ov?.dash?.scope==='all'?'全站聚合共享桶':'我的账号共享桶',true);
      break;}
    case 'rsraw':{const p=$('#rs-p'),r=$('#rs-r');if(!p||!r)break;const show=r.hidden;r.hidden=!show;p.hidden=show;el.textContent=show?'显示解析结果':'显示原始报文';break;}
    case 'asort':ui.acc.sort=AF.nextSort(ui.acc.sort,arg);lsSet('agy-accsort',ui.acc.sort);ui.acc.page=1;refreshAcc();break;
    case 'apg':ui.acc.page=+arg||1;refreshAcc();$('#acc-body')?.scrollIntoView({block:'start',behavior:'smooth'});break;
    case 'jump':ui.acc.focus=arg;go('accounts');break;
    case 'refreshq':{
      el.disabled=true;const inDlg=!!$('#layer .dialog');
      const before=D.accounts?.find(y=>y.id===arg);const wasGuilty=isAppealingGuilty(before);
      try{const v=await api('POST','api/accounts/'+encodeURIComponent(arg)+'/quota');patchAcc(keepAcc(v));if(inDlg)accountDetail(arg);
        if(wasGuilty&&isAppealReleased(v))toast('🎉 好消息！该号已解封放出，已保持关闭待回池');
        else if(wasGuilty&&isAppealingGuilty(v))toast(v.appealCheckErr?'本次探狱异常：'+v.appealCheckErr:'😭 仍在关禁闭（403），已更新探狱时间',!!v.appealCheckErr);
        else toast(v.quotaErr?'额度读取失败':'额度已刷新',!!v.quotaErr);
      }
      finally{el.disabled=false;}break;}
    case 'toggle':{const inDlg=!!$('#layer .dialog');const x=D.accounts.find(y=>y.id===arg);const wasRel=isAppealReleased(x);const v=await api('PATCH','api/accounts/'+encodeURIComponent(arg),{active:!x.active});
      patchAcc(keepAcc(v));if(inDlg)accountDetail(arg);toast(v.active?(wasRel?'🎉 已启用回池，欢迎出狱归队！':'账号已启用'):'账号已停用');break;}
    case 'models':case 'amodels':{
      const x=a==='models'?D.accounts?.find(y=>y.id===arg):D.admin?.accounts?.find(y=>y.id===arg);const label=x?.email||arg;
      modelsDialog(arg,label,null);
      let list;try{list=await api('GET','api/accounts/'+encodeURIComponent(arg)+'/models');}catch(err){list=false;}
      if(mdlFor===arg)modelsDialog(arg,label,list);break;}
    case 'mtest':{
      const M=mdl;if(!M||!dialogOpen())break;
      if(Object.values(M.res).some(r=>r.run)){toast('上一个测试还没结束',true);break;}
      M.res[arg]={run:true};modelsDialog(M.id,M.label,M.list);
      let r;try{r=await api('POST','api/accounts/'+encodeURIComponent(M.id)+'/models/test',{model:arg});}catch(e){r={ok:false,error:errText(e)};}
      M.res[arg]=r;if(mdl===M&&dialogOpen())modelsDialog(M.id,M.label,M.list);break;}
    case 'tokpop':{const id=+arg;if(tokPin===id)hideTokPop(true);else showTokPop(el,true);break;}
    case 'anns':annDialog();break;
    case 'ansave':{
      const b={title:$('#an-title').value.trim(),body:$('#an-body').value,level:$('input[name=an-level]:checked')?.value||'info',pinned:$('#an-pin').checked};
      if(!b.title){toast('先写标题',true);$('#an-title').focus();break;}
      if(annEdit?.id){await api('PATCH','api/admin/announcements/'+annEdit.id,b);toast('公告已更新');}
      else{b.discord=!!$('#an-dc')?.checked;const r=await api('POST','api/admin/announcements',b);toast(r.discord===false?'已发布，但发到 Discord 失败':r.discord?'已发布，并发到了 Discord':'公告已发布',r.discord===false);}
      annEdit=null;await loadAnn();ANN.unread=0;try{await api('POST','api/announcements/seen');}catch(e){}render();break;}
    case 'anedit':annEdit=ANN.list.find(x=>x.id===+arg)||null;render();$('#an-title')?.focus();break;
    case 'ancancel':annEdit=null;render();break;
    case 'andel':{const a=ANN.list.find(x=>x.id===+arg);if(!a)break;
      openDialog('删除公告',esc(a.title),'<p class="dim mt">所有人都看不到了，不可恢复。</p>',`<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="doandel:${a.id}">删除</button>`);break;}
    case 'doandel':await api('DELETE','api/admin/announcements/'+arg);if(annEdit?.id===+arg)annEdit=null;closeDialog();await loadAnn();render();toast('公告已删除');break;
    case 'trrefresh':await refreshTraffic();break;
    case 'trauto':ui.tr.auto=!ui.tr.auto;el.setAttribute('aria-checked',ui.tr.auto);break;
    case 'trpg':ui.tr.page=Math.max(1,+arg);await refreshTraffic();break;
    case 'trchip':{const t=ui.tr;
      if(arg==='all'){t.family='';t.pool='';t.err=false;}
      else if(arg==='err')t.err=!t.err;
      else if(arg.startsWith('f:')){const f=arg.slice(2);t.family=t.family===f?'':f;}
      else{const p=arg.slice(2);t.pool=t.pool===p?'':p;}
      t.page=1;await refreshTraffic();break;}
    case 'delacc':{const x=D.accounts.find(y=>y.id===arg);
      openDialog('删除凭证',esc(accName(x)),'<p class="dim mt">不可恢复。</p>',`<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="dodelacc:${esc(arg)}">删除</button>`);break;}
    case 'dodelacc':await api('DELETE','api/accounts/'+encodeURIComponent(arg));closeDialog();toast('凭证已删除');reload();break;
    case 'ais2up':{const input=$('#f-ais2'),v=input.value.trim();
      if(!v){toast('请先粘贴 Cookie',true);input.focus();break;}
      if(v.length>131072){toast('Cookie 太长，请检查粘贴内容',true);break;}
      const label=el.innerHTML;el.disabled=true;input.disabled=true;el.textContent='正在提交并校验…';
      let status=$('#ais2-upload-status');
      if(!status){status=document.createElement('p');status.id='ais2-upload-status';status.className='dim mt';status.setAttribute('role','status');el.parentElement.after(status);}
      status.textContent='正在识别账号并校验可用性（约 10–60 秒），请勿重复提交…';
      try{
        const res=await api('POST','api/aistudio2',{cookies:v});
        input.value='';ais2Auto.cookieDraft='';
        const msg='已添加'+(res.label?'：'+res.label:'')+(res.migrated?'（已自动从旧 AI Studio 池迁出，避免互踢）':'')+(res.deviceBound?' · 注意：检测到设备绑定 Cookie，可能更快过期':'');
        status.textContent=msg;
        toast('已添加');
        if(page==='aistudio2')await reload();
      }catch(e){status.textContent='提交失败：'+errText(e);toast(errText(e),true);}
      finally{el.disabled=false;input.disabled=false;el.innerHTML=label;}break;}
    case 'ais2help':
      openDialog('AI Studio 添加说明','',`<div style="display:grid;gap:10px;font-size:14px;line-height:1.65">
        <p><b>买号 JSON 自动登录</b>：支持号商给的 JSON 文件或 <code>邮箱----密码----辅助邮箱----2FA</code> 文本；账号密码和 2FA 密钥仅在当次隔离任务内存里使用，绝不入库也不打日志。</p>
        <p><b>手动提 Cookie</b>：建议在浏览器无痕窗口登录后，使用 Cookie-Editor（Export as JSON）或本页底部的站内油猴脚本（需 Tampermonkey Beta 并开启全部 Cookie 权限）复制粘贴；导出后直接关窗，别点退出登录。</p>
      </div>`,`<button class="btn primary" data-act="close">知道了</button>`);break;
    case 'ais2autoclr':
      clearTimeout(ais2Auto.parseTimer);stopAis2Poll();closeAlPop(false);
      ais2Auto.raw='';ais2Auto.preview=null;ais2Auto.parseErr='';ais2Auto.job=null;
      if($('#f-ais2json'))$('#f-ais2json').value='';
      paintAis2AutoBoxes();break;
    case 'ais2human':{
      const activeJob=activeAlJob();
      const h=(activeJob?.items||[]).find(x=>x.state==='need_human'&&(x.humanUrl||x.viewUrl));
      if(h){ais2Auto.humanDismissedKey='';drawAlPop(h,false);}
      break;}
    case 'ais2vnc':{
      const [jid,idx]=String(arg||'').split(':');
      const J=findAlJob(jid);
      const it=J?.items?.find(x=>String(x.index)===idx);
      if(it?.viewUrl){ais2Auto.manualVncKey=jid+':'+it.index;drawAlPop(it,true);}
      break;}
    case 'ais2popclose':closeAlPop(true);break;
    case 'ais2resume':{
      const jid=activeAlJob()?.id;
      if(jid){el.disabled=true;try{await api('POST','api/autologin/'+encodeURIComponent(jid)+'/resume');toast('已通知后台继续处理…');}finally{el.disabled=false;}}break;}
    case 'ais2cancel':
    case 'autostop':{
      const jid=arg||activeAlJob()?.id;
      if(!jid)break;
      el.disabled=true;
      try{
        const r=await api('POST','api/autologin/'+encodeURIComponent(jid)+'/cancel');
        if(ais2Verify.job?.id===jid){stopAis2VerifyPoll();ais2Verify.job=r?.job||null;paintAis2VerifyBox();}
        if(appealAuto.job?.id===jid){stopAppealPoll();appealAuto.job=r?.job||null;paintAppealBox();}
        if(ais2Auto.job?.id===jid){stopAis2Poll();ais2Auto.job=r?.job||null;paintAis2AutoBoxes();}
        ais2Auto.manualVncKey='';closeAlPop(false);
        toast('已关闭该任务');
      }finally{el.disabled=false;}
      break;}
    case 'autocancelall':{
      el.disabled=true;
      try{
        await api('POST','api/autologin/cancel-active');
        stopAis2VerifyPoll();stopAppealPoll();stopAis2Poll();
        ais2Verify.conflictJob=null;appealAuto.conflictJob=null;ais2Auto.conflictJob=null;
        if(ais2Verify.job?.state==='running')ais2Verify.job=null;
        if(appealAuto.job?.state==='running')appealAuto.job=null;
        if(ais2Auto.job?.state==='running')ais2Auto.job=null;
        ais2Auto.manualVncKey='';closeAlPop(false);
        paintAis2VerifyBox();paintAppealBox();paintAis2AutoBoxes();
        const vb=$('[data-act=ais2verifystart]');if(vb)vb.disabled=false;
        const ab=$('[data-act=appealstart]');if(ab)ab.disabled=false;
        const sb=$('[data-act=ais2autostart]');if(sb)sb.disabled=false;
        toast('已关闭未结束的任务，可重新开始');
      }finally{el.disabled=false;}
      break;}
    case 'ais2verify':openAis2VerifyDialog(arg);break;
    case 'ais2verifystart':{
      if(!ais2Verify.accId)break;
      const pwd=$('#f-ais2vpwd')?.value||'',tfa=$('#f-ais2v2fa')?.value.trim()||'',rec=$('#f-ais2vrec')?.value.trim()||'';
      el.disabled=true;
      try{
        const j=await api('POST','api/aistudio2/'+encodeURIComponent(ais2Verify.accId)+'/verify/start',{
          raw:ais2Verify.raw||undefined,password:pwd||undefined,totpSecret:tfa||undefined,recoveryEmail:rec||undefined,nodeId:ais2Verify.nodeId||'',
        });
        ais2Verify.conflictJob=null;
        ais2Verify.job=j;
        paintAis2VerifyBox();
        startAis2VerifyPoll(j.id);
      }catch(e){
        el.disabled=false;
        toast(errText(e),true);
        if(e?.code==='autologin_busy'||e?.status===409){
          api('GET','api/autologin/active').then(r=>{ais2Verify.conflictJob=r?.job||{id:'',items:[{email:'进行中任务'}]};paintAis2VerifyBox();}).catch(()=>{});
        }
      }
      break;}
    case 'appealauto':openAppealDialog(arg);break;
    case 'appealmark':{
      const oldTxt=el.textContent;el.disabled=true;el.textContent='入池中…';
      const inDlg=!!$('#layer .dialog');
      try{
        const r=await api('POST','api/accounts/'+encodeURIComponent(arg)+'/appeal/mark');
        if(r?.account){const prev=keepAcc(r.account);patchAcc(prev);}
        if(inDlg){
          if($('#rs-p'))reasonDialog(arg);
          else accountDetail(arg);
        }
        toast(r?.alreadyMarked?'该号已在认罪蹲审池中':'😭 已加入认罪蹲审池！已自动关号，后续会低频探狱并在解封后报喜');
      }catch(e){
        toast(errText(e),true);
      }finally{
        el.disabled=false;el.textContent=oldTxt;
      }
      break;}
    case 'appealprobe':{
      const oldTxt=el.textContent;el.disabled=true;el.textContent='探狱中…';
      const inDlg=!!$('#layer .dialog');
      try{
        const r=await api('POST','api/accounts/'+encodeURIComponent(arg)+'/appeal/probe');
        if(r?.account){const prev=keepAcc(r.account);patchAcc(prev);}
        if(inDlg){
          if(r?.probe?.status==='released')accountDetail(arg);
          else if($('#rs-p'))reasonDialog(arg);
          else accountDetail(arg);
        }
        toast(r?.probe?.message||'探狱完成',r?.probe?.status==='error');
      }catch(e){
        toast(errText(e),true);
      }finally{
        el.disabled=false;el.textContent=oldTxt;
      }
      break;}
    case 'clrcred':{
      const [kind,id]=arg.split(':');
      if(!kind||!id)break;
      el.disabled=true;
      try{
        if(kind==='ais2'){
          await api('DELETE','api/aistudio2/'+encodeURIComponent(id)+'/credentials');
          const a=(D.ais2||[]).find(x=>x.id===id);if(a)a.savedCred=null;
          openAis2VerifyDialog(id);
        }else{
          await api('DELETE','api/accounts/'+encodeURIComponent(id)+'/credentials');
          const a=(D.accounts||[]).find(x=>x.id===id);if(a)a.savedCred=null;
          openAppealDialog(id);
        }
        toast('已清除该账号内置凭据');
      }finally{el.disabled=false;}
      break;}
    case 'appealstart':{
      if(!appealAuto.accId)break;
      const curAcc=D.accounts?.find(x=>x.id===appealAuto.accId);
      const pwd=$('#f-apppwd')?.value||'',tfa=$('#f-app2fa')?.value.trim()||'',rec=$('#f-apprec')?.value.trim()||'';
      if(!appealAuto.raw&&!pwd&&!curAcc?.savedCred?.hasPassword){toast('请先拖入买号 JSON 或填写登录密码',true);$('#f-apppwd')?.focus();break;}
      el.disabled=true;
      try{
        const j=await api('POST','api/accounts/'+encodeURIComponent(appealAuto.accId)+'/appeal/start',{
          raw:appealAuto.raw||undefined,password:pwd||undefined,totpSecret:tfa||undefined,recoveryEmail:rec||undefined,nodeId:appealAuto.nodeId||'',
        });
        appealAuto.conflictJob=null;
        appealAuto.job=j;
        paintAppealBox();
        startAppealPoll(j.id);
      }catch(e){
        el.disabled=false;
        toast(errText(e),true);
        if(e?.code==='autologin_busy'||e?.status===409){
          api('GET','api/autologin/active').then(r=>{appealAuto.conflictJob=r?.job||{id:'',items:[{email:'进行中任务'}]};paintAppealBox();}).catch(()=>{});
        }
      }
      break;}
    case 'ais2autostart':{
      const v=($('#f-ais2json')?.value||ais2Auto.raw||'').trim();
      if(!v){toast('请先上传或粘贴账号 JSON',true);break;}
      el.disabled=true;
      try{
        const j=await api('POST','api/aistudio2/autologin/start',{raw:v,nodeId:ais2Auto.nodeId||''});
        ais2Auto.conflictJob=null;
        ais2Auto.job=j;
        paintAis2AutoBoxes();
        startAis2Poll(j.id);
      }catch(e){
        el.disabled=false;
        toast(errText(e),true);
        if(e?.code==='autologin_busy'||e?.status===409){
          api('GET','api/autologin/active').then(r=>{ais2Auto.conflictJob=r?.job||{id:'',items:[{email:'进行中任务'}]};paintAis2AutoBoxes();}).catch(()=>{});
        }
      }
      break;}
    case 'ais2slim':{const next=me.ais2Slim===false;el.disabled=true;
      try{await api('PATCH','api/me',{ais2Slim:next});me.ais2Slim=next;render();
        toast(next?'已开启精简模型列表（客户端点连接/刷新即可生效）':'已切换为完整模型列表（客户端点连接/刷新即可生效）');}
      finally{el.disabled=false;}break;}
    case 'ais2strattip':ais2StratTipDialog();break;
    case 'ais2toggle':{
      const x=(D.ais2||[]).find(y=>y.id===arg);if(!x||x.status!=='valid')break;
      const next=x.enabled===false;
      el.disabled=true;
      try{
        const upd=await api('PATCH','api/aistudio2/'+encodeURIComponent(arg),{enabled:next});
        Object.assign(x,upd);
        render();
        toast(next?'账号已启用':'账号已停用');
      }finally{el.disabled=false;}break;}
    case 'ais2check':{el.disabled=true;try{const r=await api('POST','api/aistudio2/'+encodeURIComponent(arg)+'/check');
      const deadMsg=r.account?.reason?`${r.account.reason.label}：${r.account.reason.summary}`:'已失效';
      toast(r.state==='alive'?'有效':r.state==='dead'?deadMsg:'暂时无法检测，请稍后再试',r.state!=='alive');await reload();}finally{el.disabled=false;}break;}
    case 'ais2del':case 'ais2adel':
      openDialog('删除',esc(arg),'',`<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="do${a}:${esc(arg)}">删除</button>`);break;
    case 'doais2del':await api('DELETE','api/aistudio2/'+encodeURIComponent(arg));closeDialog();toast('已删除');reload();break;
    case 'doais2adel':await api('DELETE','api/admin/aistudio2/'+encodeURIComponent(arg));closeDialog();toast('已删除');reload();break;
    case 'ais2models':await ais2ModelsDialog();break;
    case 'ais2mall':document.querySelectorAll('input[name=ais2m]').forEach(x=>{if(x.closest('.mp-row')?.style.display!=='none')x.checked=true;});break;
    case 'ais2mclr':document.querySelectorAll('input[name=ais2m]').forEach(x=>{x.checked=false;});break;
    case 'ais2msave':{const picks=[...document.querySelectorAll('input[name=ais2m]:checked')].map(x=>x.value);await api('PATCH','api/me',{ais2Models:picks.length?picks:null});me.ais2Models=picks.length?picks:null;closeDialog();render();toast(picks.length?`已固定 ${picks.length} 个模型`:'已恢复按精简开关筛选');break;}
    case 'ais2all':{el.disabled=true;try{const r=await api('POST','api/admin/aistudio2/recheck');toast(`检测了 ${r.checked} 个，失效 ${r.dead} 个`);await reload();}finally{el.disabled=false;}break;}
    case 'vtxkeyadd':{
      const input=$('#f-vtxkeys'),v=(input?.value||'').trim();
      if(!v){toast('请先粘贴 Vertex API Key',true);input?.focus();break;}
      const note=($('#f-vtxnote')?.value||'').trim();
      el.disabled=true;
      try{
        const r=await api('POST','api/vertex/apikey',{keys:v,note});
        const rs=r.results||[],okN=rs.filter(x=>x.ok).length,dupN=rs.filter(x=>x.error==='duplicate').length,badN=rs.length-okN-dupN;
        const parts=[];
        if(okN)parts.push(`成功导入 ${okN} 个`);
        if(dupN)parts.push(`重复 ${dupN} 个`);
        if(badN)parts.push(`无效 ${badN} 个`);
        toast(parts.join('，')||'未导入有效 Key',!okN);
        if(okN){input.value='';if($('#f-vtxnote'))$('#f-vtxnote').value='';}
        if(page==='vertex')await reload();
      }finally{el.disabled=false;}break;}
    case 'vtxtoggle':{
      const x=(D.vtx?.accounts||[]).find(y=>y.id===arg);if(!x)break;
      el.disabled=true;
      try{await api('PATCH','api/vertex/'+encodeURIComponent(arg),{active:!x.active});toast(!x.active?'凭证已启用':'凭证已停用');await reload();}
      finally{el.disabled=false;}break;}
    case 'vtxtest':{
      el.disabled=true;const prev=el.textContent;el.textContent='测试中…';
      try{const r=await api('POST','api/vertex/'+encodeURIComponent(arg)+'/test');
        toast(r.ok?`${r.message||'连通正常'}（${r.latencyMs}ms）`:`测试失败：${r.message||r.status}`,!r.ok);
        await reload();}
      finally{el.disabled=false;el.textContent=prev;}break;}
    case 'vtxedit':{
      const x=(D.vtx?.accounts||[]).find(y=>y.id===arg);if(!x)break;
      openDialog('编辑备注',esc(x.projectId||x.label),`<label class="field"><span>备注</span><input class="input" id="f-vtxrename" maxlength="40" value="${esc(x.note||'')}" autofocus></label>`,
        `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="dovtxedit:${esc(arg)}">保存</button>`);break;}
    case 'dovtxedit':{
      const note=($('#f-vtxrename')?.value||'').trim();
      await api('PATCH','api/vertex/'+encodeURIComponent(arg),{note});closeDialog();toast('备注已保存');await reload();break;}
    case 'vtxdel':case 'vtxadel':{
      const x=[...(D.vtx?.accounts||[]),...(D.vtxAll||[]),...(D.admin?.vertex||[])].find(y=>y.id===arg);
      openDialog('删除 Vertex 凭证',esc(x?.label||arg),'',`<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="do${a}:${esc(arg)}">删除</button>`);break;}
    case 'dovtxdel':await api('DELETE','api/vertex/'+encodeURIComponent(arg));closeDialog();toast('已删除');await reload();break;
    case 'dovtxadel':await api('DELETE','api/admin/vertex/'+encodeURIComponent(arg));closeDialog();toast('已删除');await reload();break;
    case 'vtxmodels':vtxModelsDialog();break;
    case 'vtxbudgettip':
      openDialog('消费估算与限额说明','',`<div style="display:grid;gap:10px;font-size:14px;line-height:1.65">
        <p>Google Cloud 未提供直接读取剩余 \$300 赠金的 API，这里按每次经小锅饭转发的真实模型和 Token（输入 / 输出含思考 / 缓存读取）对照 Vertex 官方单价本地实时累加估算。</p>
        <p><b>防刷爆拦截</b>：达到你设置的「日上限」或「总预算」后，网关会直接返回 429 拦截请求，不会继续消耗赠金；填写 0 或留空表示不限。换新赠金号时点「清零」即可重新开始累计。</p>
        <p class="faint">注意：本统计仅计算经过小锅饭的请求，不含你在别处使用同一 GCP 项目产生的费用；真实赠金余额请点右上角「GCP 账单」查看。</p>
      </div>`,`<button class="btn primary" data-act="close">知道了</button>`);break;
    case 'vtxbudgetsave':{
      const dv=$('#f-vtxdaily')?.value.trim()??'',tv=$('#f-vtxtotal')?.value.trim()??'';
      el.disabled=true;
      try{
        const b=await api('PATCH','api/vertex/budget',{dailyUsd:dv===''?null:Number(dv),totalUsd:tv===''?null:Number(tv)});
        if(D.vtx)D.vtx.budget=b;render();toast('预算限额已保存');
      }finally{el.disabled=false;}break;}
    case 'vtxbudgetreset':
      openDialog('清零累计估算','仅将小锅饭内的累计估算起点重置为当前时间（不影响历史日志和今日统计）。','',
        `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="dovtxbudgetreset">确认清零</button>`);break;
    case 'dovtxbudgetreset':{
      const b=await api('PATCH','api/vertex/budget',{resetTotal:true});
      if(D.vtx)D.vtx.budget=b;closeDialog();render();toast('累计估算已清零');break;}
    case 'copystr':copy(arg);break;
    case 'subdlg':subPreview=null;subImportDialog();break;
    case 'subparse':{const u=$('#f-suburl').value.trim();if(!u)return toast('请先粘贴订阅链接',1);el.disabled=true;try{const r=await api('POST','api/exits/sub/preview',{url:u});subPreview={...r,url:u};subImportDialog();}finally{el.disabled=false;}break;}
    case 'subsave':{const ids=[...document.querySelectorAll('input[name=subidx]:checked')].map(x=>+x.value);if(!ids.length)return toast('请先勾选节点',1);el.disabled=true;try{const r=await api('POST','api/exits/sub/save',{parseId:subPreview?.parseId,indices:ids});closeDialog();toast(`已保存 ${r.count} 个节点`);await reload();}finally{el.disabled=false;}break;}
    case 'proxydlg':directProxyDialog();break;
    case 'proxysave':{const name=$('#f-pxname').value.trim(),url=$('#f-pxurl').value.trim();if(!url)return toast('请填写代理地址',1);el.disabled=true;try{await api('POST','api/exits/proxy',{name,url});closeDialog();toast('自定义代理已保存');await reload();}finally{el.disabled=false;}break;}
    case 'chkusrnode':{el.disabled=true;const prev=el.innerHTML;el.textContent='检测中…';try{const res=await api('POST',`api/exits/node/${encodeURIComponent(arg)}/check`);D.exits=await api('GET','api/exits');render();toast(res?.purity?.aisOk?`检测完成：${res.purity.label}`:`节点受限：${res?.purity?.label||'不可用'}`,!res?.purity?.aisOk);}catch(err){toast(errText(err),1);el.disabled=false;el.innerHTML=prev;}break;}
    case 'ais2vip':{el.disabled=true;try{const r=await api('POST','api/fun/vip-redeem',{count:+arg});D.exits=await api('GET','api/exits');render();toast(`兑换成功，当前 VIP 剩余 ${r.vipQuota} 次`);}finally{el.disabled=false;}break;}
    case 'ais2delay':{el.disabled=true;try{const r=await api('POST','api/exits/test');if(r?.fresh){toast('节点延迟已是最新');}else{toast(r?.running?'正在后台测速中，马上更新…':'已开始后台测速，马上更新…');setTimeout(async()=>{try{D.exits=await api('GET','api/exits');if($('.exit-pub-grid'))render();}catch{}},4200);}}finally{el.disabled=false;}break;}
    case 'delusrnode':{el.disabled=true;try{await api('DELETE','api/exits/nodes/'+encodeURIComponent(arg));toast('节点已删除');await reload();}finally{el.disabled=false;}break;}
    case 'newkey':newKeyDialog(arg);break;
    case 'createkey':{
      const pool=$('input[name=keypool]:checked')?.value||$('input[name=keypool]')?.value||(cfg.agm!==false?'private':'aistudio2');
      const rawName=$('#f-keyname').value.trim();
      const k=await api('POST','api/keys',{name:rawName||(pool==='external'?'嫖一点':'新的客户端'),pool});
      page='keys';await reload();keyCreated(k);break;}
    case 'rename':{const k=D.keys.find(x=>x.id===+arg);
      openDialog('重命名',esc(k.name),`<label class="field"><span>名称</span><input class="input" id="f-rename" maxlength="40" value="${esc(k.name)}" autofocus></label>`,
        `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="dorename:${k.id}">保存</button>`);break;}
    case 'dorename':{const n=$('#f-rename').value.trim();if(!n)break;await api('PATCH','api/keys/'+arg,{name:n});closeDialog();reload();break;}
    case 'connect':connectDialog(arg);break;
    case 'revoke':{const k=D.keys.find(x=>x.id===+arg);
      openDialog('撤销密钥',esc(k.name),'<p class="dim mt">不可恢复。</p>',
        `<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="dorevoke:${arg}">撤销</button>`);break;}
    case 'dorevoke':await api('DELETE','api/keys/'+arg);closeDialog();toast('密钥已撤销');reload();break;
    case 'copyurl':{const x=[...(D.accounts||[]),...(D.admin?.accounts||[])].find(y=>y.id===arg);if(x?.action?.url)copy(x.action.url);break;}
    case 'copykey':{const k=D.keys?.find(x=>x.id===+arg);if(k?.key)copy(k.key);break;}
    case 'copy':copy(arg==='base'?baseURL():arg==='auth'?flow?.url||'':arg==='redirect'?D.admin?.site?.redirectURI||'':arg==='interactions'?D.admin?.site?.interactionsURL||'':createdKey||'');break;
    case 'user':{const u=D.admin.users.find(x=>x.id===+arg);
      if(u.active){openDialog('停用用户',esc(u.name),'',`<button class="btn" data-act="close">取消</button><button class="btn primary" style="background:var(--bad)" data-act="douser:${arg}">停用</button>`);break;}
      await api('PATCH','api/admin/users/'+arg,{active:true});toast(`已启用“${u.name}”`);reload();break;}
    case 'syncusers':{
      el.disabled=true;const prev=el.innerHTML;el.textContent='同步中…';
      try{
        const r=await api('POST','api/admin/users/sync-names');
        const msg=r.updated
          ?`已同步 ${r.total} 位 Discord 用户，更新 ${r.updated} 人`+(r.failed?`（失败 ${r.failed}）`:'')
          :`已检查 ${r.total} 位 Discord 用户，昵称均为最新`+(r.failed?`（失败 ${r.failed}）`:'');
        toast(msg,r.failed>0&&!r.updated);
        await reload();
      }finally{el.disabled=false;el.innerHTML=prev;}break;}
    case 'newuser':
      openDialog('添加账号','',
        `<label class="field"><span>用户名</span><input class="input mono" id="f-nu" maxlength="32" autocomplete="off" autocapitalize="none" spellcheck="false" autofocus></label>
        <label class="field"><span>显示名称</span><input class="input" id="f-nn" maxlength="40" autocomplete="off"></label>
        <label class="field"><span>密码</span><input class="input mono" id="f-np" minlength="8" maxlength="128" autocomplete="new-password"></label>
        <label class="check"><input type="checkbox" id="f-na"><span>管理员</span></label>`,
        `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="createuser">创建</button>`);break;
    case 'createuser':
      await api('POST','api/admin/users',{username:$('#f-nu').value.trim(),name:$('#f-nn').value.trim(),password:$('#f-np').value,role:$('#f-na').checked?'admin':'user'});
      closeDialog();toast('账号已创建');reload();break;
    case 'changepw':
      openDialog('修改密码','保存后，其他设备需要重新登录。',
        `<form id="changepwform">
          <input type="hidden" name="username" autocomplete="username" value="${esc(me.username)}">
          <label class="field"><span>当前密码</span><input class="input" name="currentPassword" type="password" autocomplete="current-password" autofocus required maxlength="128"></label>
          <label class="field"><span>新密码（8–128 位）</span><input class="input" name="newPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label>
          <label class="field"><span>确认新密码</span><input class="input" name="confirmPassword" type="password" autocomplete="new-password" required minlength="8" maxlength="128"></label>
        </form>`,
        '<button class="btn" data-act="close">取消</button><button class="btn primary" type="submit" form="changepwform">保存</button>');break;
    case 'resetpw':{const u=D.admin.users.find(x=>x.id===+arg);
      openDialog('重置密码',esc(u.name)+' · @'+esc(u.username),
        `<label class="field"><span>新密码</span><input class="input mono" id="f-rp" minlength="8" maxlength="128" autocomplete="new-password" autofocus></label>`,
        `<button class="btn" data-act="close">取消</button><button class="btn primary" data-act="doresetpw:${arg}">保存</button>`);break;}
    case 'doresetpw':
      await api('PATCH','api/admin/users/'+arg,{password:$('#f-rp').value});closeDialog();toast('密码已重置');break;
    case 'douser':{const u=D.admin.users.find(x=>x.id===+arg);await api('PATCH','api/admin/users/'+arg,{active:false});closeDialog();toast(`已停用“${u.name}”`);reload();break;}
    case 'extadd':extUpstreamDialog(null);break;
    case 'extedit':{const item=(D.admin?.extPool||[]).find(x=>x.id===+arg);if(item)extUpstreamDialog(item);break;}
    case 'extmodels':{
      const id=+arg||0;
      const url=$('#f-exturl')?.value.trim()||'';
      const key=$('#f-extkey')?.value||'';
      el.disabled=true;const orig=el.innerHTML;el.innerHTML=`${ic('refresh')}加载中…`;
      try{
        const r=await api('POST','api/admin/external-pool/models',{...(id?{id}:{}),url,key});
        const list=Array.isArray(r.models)?r.models:[];
        extModelDraft.loaded=list;
        const m=extModelsMarkup();
        const box=$('#ext-mbox');if(box)box.innerHTML=m.html;
        syncExtModelSummary();bindExtModelBox();
        toast(`已加载 ${list.length} 个模型`);
      }finally{el.disabled=false;el.innerHTML=orig;}
      break;
    }
    case 'extmall':{document.querySelectorAll('#ext-mbox input[name=extm]').forEach(x=>{x.checked=true;extModelDraft.selected.add(x.value);});syncExtModelSummary();break;}
    case 'extmclr':{document.querySelectorAll('#ext-mbox input[name=extm]').forEach(x=>{x.checked=false;});extModelDraft.selected.clear();syncExtModelSummary();break;}
    case 'extsave':{
      const id=+arg||0;
      const payload={
        name:$('#f-extname')?.value.trim()||'',
        baseUrl:$('#f-exturl')?.value.trim()||'',
        apiKey:$('#f-extkey')?.value||'',
        enabled:!!$('#f-exton')?.checked,
        modelsAllow:[...extModelDraft.selected],
      };
      el.disabled=true;
      try{
        const r=id
          ?await api('PUT','api/admin/external-pool/'+id,payload)
          :await api('POST','api/admin/external-pool',payload);
        D.admin.extPool=r.list||[];cfg.externalPool=!!r.enabled;
        closeDialog();render();toast(id?'外站 API 已更新':'外站 API 已保存');
      }finally{el.disabled=false;}
      break;
    }
    case 'exttog':{
      const item=(D.admin?.extPool||[]).find(x=>x.id===+arg);if(!item)break;
      const r=await api('PUT','api/admin/external-pool/'+item.id,{enabled:!item.enabled});
      D.admin.extPool=r.list||[];cfg.externalPool=!!r.enabled;
      render();toast(r.item?.enabled?`已启用「${item.name}」`:`已停用「${item.name}」`);
      break;
    }
    case 'extdel':{
      const item=(D.admin?.extPool||[]).find(x=>x.id===+arg);if(!item||!confirm(`删除外站 API「${item.name}」？`))break;
      const r=await api('DELETE','api/admin/external-pool/'+item.id);
      D.admin.extPool=r.list||[];cfg.externalPool=!!r.enabled;
      render();toast('外站 API 已删除');
      break;
    }
    case 'fleet':{const x=D.admin.accounts.find(y=>y.id===arg);await api('PATCH','api/admin/accounts/'+encodeURIComponent(arg),{active:!x.active});toast(!x.active?'账号已启用':'账号已停用');reload();break;}
    case 'resetsess':await api('POST','api/me/sessions/reset');toast('会话绑定已清除，下一次请求会重新选号');break;
    case 'exittoggle':{el.disabled=true;try{const next=D.admin.exits?.enabled===false;const r=await api('POST','api/admin/exits/toggle',{enabled:next});D.admin.exits=await api('GET','api/admin/exits');render();toast(r.enabled?`分流已开启（同步 ${r.synced} 个账号）`:`分流已关闭，${r.synced} 个账号已切回本机直连`);}finally{el.disabled=false;}break;}
    case 'exittest':{el.disabled=true;try{await api('POST','api/admin/exits/test');D.admin.exits=await api('GET','api/admin/exits');render();toast('测活完成');}finally{el.disabled=false;}break;}
    case 'exitdist':{el.disabled=true;try{const r=await api('POST','api/admin/exits/distribute',{scope:'all'});D.admin.exits=await api('GET','api/admin/exits');render();toast(`已均衡分发 ${r.updated} 个活跃账号`);}finally{el.disabled=false;}break;}
    case 'replace':ui['replace_'+arg]=true;render();$(`[data-site=${arg}]`)?.focus();break;
    case 'clearbot':await api('PUT','api/admin/site',{clearBotToken:true});toast('已清除');reload();break;
    case 'sw':{const on=!(D.admin.sw?.[arg]!==false);D.admin.sw=await api('PUT','api/admin/switches',{[arg]:on});render();toast(arg==='mentions'?(on?'机器人会 @ 人':'机器人不再 @ 任何人'):arg==='proactive'?(on?'机器人会主动发提醒、日报和补货通知':'机器人只在被 @ 时说话'):'已更新');break;}
    case 'sort':{const [k,c]=arg.split(':');const o=ui['s_'+k];ui['s_'+k]={c,d:o?.c===c?-o.d:(c==='name'?1:-1)};ui['p_'+k]=1;refreshList(k);break;}
    case 'pg':{const [k,n]=arg.split(':');ui['p_'+k]=+n;refreshList(k);break;}
    case 'botchid':{const v=$('#bot-ch-id')?.value.trim();if(!v)break;D.admin.site=await api('PUT','api/admin/site',{botChannelId:v});D.admin.bot=await api('GET','api/admin/bot');render();toast('已保存');break;}
    case 'botrefresh':D.admin.bot=await api('GET','api/admin/bot');render();break;
    case 'botconnect':D.admin.bot=await api('POST','api/admin/bot/connect');render();toast('已连接');break;
    case 'kburl':{const u=$('#kb-url').value.trim();if(!u)return;toast('导入中…');const r=await api('POST','api/admin/kb',{url:u});D.admin.kb=r.list;render();toast('已导入');break;}
    case 'botextmodels':{
      const url=$('#bc-url')?.value.trim()||'';
      const key=$('#bc-key')?.value||'';
      el.disabled=true;
      const orig=el.innerHTML;
      el.innerHTML=`${ic('refresh')}加载中…`;
      try{
        const r=await api('POST','api/admin/botchat/models',{url,key});
        const list=Array.isArray(r.models)?r.models:[];
        ui.botExtModels=list;
        const inp=$('#bc-external-model'),sel=$('#bc-external-pick');
        if(inp&&!inp.value.trim()&&list.length)inp.value=list[0];
        if(sel){
          sel.innerHTML=botExtModelOptions(list,inp?.value.trim()||'');
          sel.hidden=!list.length;
        }
        toast(`已加载 ${list.length} 个模型`);
      }finally{
        el.disabled=false;
        el.innerHTML=orig;
      }
      break;
    }
    case 'botchatsave':D.admin.botchat={...D.admin.botchat,...await api('PUT','api/admin/botchat',(()=>{const v=$('#bc-model').value,i=v.indexOf('|');const external=v.slice(0,i)==='external';return {source:v.slice(0,i),model:external?$('#bc-external-model').value.trim():v.slice(i+1),...(external?{external:{url:$('#bc-url').value.trim(),key:$('#bc-key').value}}:{}),prompt:$('#bc-prompt').value};})())};D.admin.botchat.prompt=$('#bc-prompt').value.trim()||D.admin.botchat.defaultPrompt;toast('问答设置已保存');render();break;
    case 'botpromptreset':$('#bc-prompt').value=D.admin.botchat.defaultPrompt;toast('已填入默认提示词，点保存生效');break;
    case 'kbdel':if(!confirm('删除这篇文档？'))return;D.admin.kb=await api('DELETE','api/admin/kb/'+arg);render();toast('已删除');break;
    case 'stockrefresh':D.admin.stock=await api('GET','api/admin/stock?refresh=1');render();toast('已刷新');break;
    case 'stockck':{const ids=$$('.stk-list input:checked').map(x=>Number(x.value));D.admin.stock.watched=(await api('PUT','api/admin/stock',{watched:ids})).watched;toast(ids.length?`监控 ${ids.length} 件`:'没有监控的商品');break;}
    case 'bottest':await api('POST','api/admin/bot/test');toast('已发送，去频道看看');break;
    case 'savesite':{
      const b={};$$('[data-site]').forEach(x=>{if(x.type!=='password'||x.value.trim())b[x.dataset.site]=x.value.trim();});
      if(b.redirectOverride===undefined)b.redirectOverride='';
      D.admin.site=await api('PUT','api/admin/site',b);ui.replace_clientSecret=ui.replace_botToken=false;D.admin.bot=await api('GET','api/admin/bot').catch(()=>null);render();toast('已保存');break;}
  }
}));

document.addEventListener('change',act(async e=>{
  const t=e.target;
  if(t.id==='bc-model'){$('#bc-external').hidden=t.value!=='external|';return;}
  if(t.id==='bc-external-pick'){if(t.value&&$('#bc-external-model'))$('#bc-external-model').value=t.value;return;}
  if(t.id==='bc-external-model'){const sel=$('#bc-external-pick');if(sel&&!sel.hidden&&Array.isArray(ui.botExtModels))sel.innerHTML=botExtModelOptions(ui.botExtModels,t.value.trim());return;}
  if(t.name==='extm'){if(t.checked)extModelDraft.selected.add(t.value);else extModelDraft.selected.delete(t.value);syncExtModelSummary();return;}
  if(t.name==='keypool'){const kn=$('#f-keyname');if(kn)kn.placeholder=t.value==='external'?'留空默认：嫖一点':'例如：我的酒馆';return;}
  if(t.id==='f-files'){await uploadFiles([...t.files]);return;}
  if(t.id==='f-credfiles'){const fs=[...t.files];t.value='';await uploadCredFiles(fs);return;}
  if(t.id==='f-vtxfiles'){const fs=[...t.files];t.value='';await uploadVertexFiles(fs);return;}
  if(t.id==='f-ais2file'){const f=t.files[0];t.value='';if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);const txt=await f.text();if($('#f-ais2json'))$('#f-ais2json').value=txt;await parseAis2Input(txt);return;}
  if(t.id==='f-ais2ckfile'){const f=t.files[0];t.value='';if(!f)return;if(f.size>131072)return toast('文件太大，请检查 Cookie 内容',true);const txt=(await f.text()).trim();ais2Auto.cookieDraft=txt;if($('#f-ais2'))$('#f-ais2').value=txt;toast('已读入 Cookie 文件，点提交即可');return;}
  if(t.id==='f-appfile'){const f=t.files[0];t.value='';if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);appealAuto.raw=await f.text();const span=$('#appeal-drop span');if(span)span.textContent='已读入文件：'+f.name;toast('已读入，点「开始自动申诉」即可');return;}
  if(t.id==='f-ais2vfile'){const f=t.files[0];t.value='';if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);ais2Verify.raw=await f.text();const span=$('#ais2v-drop span');if(span)span.textContent='已读入文件：'+f.name;toast('已读入，点「开始内置验证」即可');return;}
  if(t.id==='f-vtxloc'){ui.vtxLoc=t.value;return;}
  if(t.id==='f-kb'){const fs=[...t.files];t.value='';for(const f of fs){if(f.size>600000){toast(`${f.name} 太大，跳过`);continue;}const r=await api('POST','api/admin/kb',{title:f.name.replace(/\.(md|txt)$/i,''),body:await f.text()});D.admin.kb=r.list;}render();toast(`已加入 ${fs.length} 篇`);return;}
  if(t.id==='f-botprompt'){const f=t.files[0];if(!f)return;if(f.size>20000*3){toast('文件太大（最多约 2 万字）');return;}$('#bc-prompt').value=(await f.text()).trim();t.value='';toast('已读入，点保存生效');return;}
  if(t.name==='defaultPool'){await api('PATCH','api/me',{defaultPool:t.value});me.defaultPool=t.value;toast(`新建密钥默认：${POOL[t.value]}`);}
  else if(t.dataset.key){const k=D.keys.find(x=>x.id===+t.dataset.key);await api('PATCH','api/keys/'+k.id,{pool:t.value});k.pool=t.value;render();toast(`“${k.name}”改为${POOL[t.value]}`);}
  else if(t.name==='logView'){ui.logView=t.value;await reload();}
  else if(t.name==='stView'){ui.st.view=t.value;render();}
  else if(t.name==='stRange'||t.name==='stScope'){ui.st[t.name==='stRange'?'range':'scope']=t.value;await reload();}
  else if(t.name==='inlim'||t.dataset.inlim!==undefined){
    const n=t.name==='inlim'?+t.value:Math.round((+t.value||0)*1e4);
    if(n&&(n<1000||n>1e7)){toast('输入上限要在 0.1 万到 1000 万之间');render();return;}
    await api('PATCH','api/me',{inputLimit:n||null});me.inputLimit=n||null;render();toast(n?`输入上限：${+(n/1e4).toFixed(1)} 万 Token`:'输入上限已关闭');}
  else if(t.name==='rotation'){await api('PATCH','api/me',{rotation:t.value});me.rotation=t.value;render();toast('账号轮换：'+(ROT.find(x=>x[0]===t.value)||[,''])[1]);}
  else if(t.dataset.ais2exit!==undefined){try{await api('POST','api/exits/bind',{kind:'ais2',id:t.dataset.ais2exit,nodeId:t.value});D.exits=await api('GET','api/exits');render();toast(t.value?'出口节点已更新':'已切回本机直连');}catch(err){await reload();throw err;}}
  else if(t.dataset.vtxexit!==undefined){try{await api('POST','api/exits/bind',{kind:'vertex',id:t.dataset.vtxexit,nodeId:t.value});D.exits=await api('GET','api/exits');render();toast(t.value?'出口节点已更新':'已切回本机直连');}catch(err){await reload();throw err;}}
  else if(t.dataset.vtxloc!==undefined){try{await api('PATCH','api/vertex/'+encodeURIComponent(t.dataset.vtxloc),{location:t.value});toast('区域已更新为 '+t.value);await reload();}catch(err){await reload();throw err;}}
  else if(t.dataset.agmexit!==undefined){const inDlg=!!$('#layer .dialog');try{await api('POST','api/exits/bind',{kind:'agm',id:t.dataset.agmexit,nodeId:t.value});[D.accounts,D.exits]=await Promise.all([api('GET','api/accounts'),api('GET','api/exits').catch(()=>null)]);if(inDlg)accountDetail(t.dataset.agmexit);else refreshAcc();toast(t.value?'出口节点已更新':'已切回本机直连');}catch(err){await reload();throw err;}}
  else if(t.name==='admTab'){admTab(t.value);}
  else if(t.name==='accview'){lsSet('agy-accview',t.value);ui.acc.page=1;refreshAcc();}
  else if(t.dataset.accsize!==undefined){ui.acc.size=+t.value||10;lsSet('agy-accsize',String(ui.acc.size));ui.acc.page=1;refreshAcc();}
  else if(t.dataset.accjump!==undefined){ui.acc.page=+t.value||1;refreshAcc();$('#acc-body')?.scrollIntoView({block:'start',behavior:'smooth'});}
  else if(t.name==='addTab'){ui.addTab=t.value;addDialog(1);$(`#layer input[name=addTab][value=${t.value}]`)?.focus();}
  else if(t.name==='ais2Tab'){ui.ais2Tab=t.value==='cookie'?'cookie':'json';render();}
  else if(t.name==='ais2Strategy'){
    const prev=me.ais2Strategy||'round_robin';
    try{
      await api('PATCH','api/me',{ais2Strategy:t.value});
      me.ais2Strategy=t.value;
      render();
      toast('AI Studio 调度：'+(AIS2_STRATS.find(x=>x[0]===t.value)?.[1]||t.value));
    }catch(err){me.ais2Strategy=prev;render();throw err;}
  }
  else if(t.dataset.ais2weight!==undefined){
    const id=t.dataset.ais2weight,orig=Number(t.dataset.orig??50);
    const raw=String(t.value??'').trim();
    const v=raw===''?NaN:Number(raw);
    if(!Number.isInteger(v)||v<0||v>100){
      t.value=String(orig);
      toast('权重需为 0 到 100 之间的整数（数字越小越优先）',true);
      return;
    }
    if(v===orig)return;
    t.disabled=true;
    try{
      const upd=await api('PATCH','api/aistudio2/'+encodeURIComponent(id),{weight:v});
      const x=(D.ais2||[]).find(y=>y.id===id);
      if(x)Object.assign(x,upd);
      const nw=upd.weight??v;
      t.dataset.orig=String(nw);
      t.value=String(nw);
      toast(`权重已更新为 ${nw}（数字越小越优先）`);
    }catch(err){
      t.value=String(orig);
      throw err;
    }finally{t.disabled=false;}
  }
  else if(t.dataset.ais2autonode!==undefined){ais2Auto.nodeId=t.value;}
  else if(t.dataset.ais2vnode!==undefined){ais2Verify.nodeId=t.value;}
  else if(t.dataset.appnode!==undefined){appealAuto.nodeId=t.value;}
  else if(t.name==='vtxTab'){ui.vtxTab=t.value==='apikey'?'apikey':'sa';render();}
  else if(t.name==='exitKind'){ui.exitKind=t.value;render();}
  else if(t.dataset.exitid!==undefined){await api('POST','api/admin/exits/bind',{kind:t.dataset.exitkind,id:t.dataset.exitid,nodeId:t.value});D.admin.exits=await api('GET','api/admin/exits');render();toast(t.value?'出口已切换':'已切回本机直连');}
  else if(t.dataset.note!==undefined){const v=await api('PATCH','api/accounts/'+encodeURIComponent(t.dataset.note),{name:t.value.trim()});patchAcc(keepAcc(v));toast('备注已保存');}
  else if(t.matches('[data-trpage]')){const n=Math.round(+t.value)||1;ui.tr.page=Math.max(1,Math.min(+t.max||1,n));await refreshTraffic();}
  else if(t.dataset.trf){ui.tr[t.dataset.trf]=t.value;ui.tr.page=1;await refreshTraffic();}
  else if(t.dataset.trsize!==undefined){ui.tr.size=+t.value;ui.tr.page=1;await refreshTraffic();}
}));

let trTimer=null;
document.addEventListener('input',e=>{
  const t=e.target;
  if(t.id==='f-ais2'){ais2Auto.cookieDraft=t.value;return;}
  if(t.id==='f-ais2json'){ais2Auto.raw=t.value;clearTimeout(ais2Auto.parseTimer);ais2Auto.parseTimer=setTimeout(()=>parseAis2Input(t.value),350);return;}
  if(t.dataset?.trq===undefined)return;clearTimeout(trTimer);const v=t.value.trim();
  trTimer=setTimeout(act(async()=>{ui.tr.q=v;ui.tr.page=1;await refreshTraffic();}),300);});
setInterval(()=>{if(ui.tr.auto&&me&&page==='logs'&&ui.logView==='mine'&&loadState==='idle'&&!dialogOpen()&&document.visibilityState==='visible')refreshTraffic().catch(()=>{});},5000);
let exitQTimer=null;
document.addEventListener('input',e=>{if(e.target.id==='exit-q'){ui.exitQ=e.target.value;if(e.isComposing)return;clearTimeout(exitQTimer);exitQTimer=setTimeout(()=>{const pos=$('#exit-q')?.selectionStart;render();const el=$('#exit-q');if(el){el.focus();if(pos!=null)el.setSelectionRange(pos,pos);}},120);return;}const k=e.target.dataset?.search;if(!k)return;ui['q_'+k]=e.target.value;ui['p_'+k]=1;refreshList(k);});
document.addEventListener('compositionend',e=>{if(e.target.id==='exit-q'){ui.exitQ=e.target.value;render();const el=$('#exit-q');if(el){el.focus();el.setSelectionRange(el.value.length,el.value.length);}}});
document.addEventListener('toggle',e=>{const id=e.target.dataset?.fold;if(!id)return;FOLD[id]=e.target.open;try{localStorage.setItem('agy-fold',JSON.stringify(FOLD));}catch(err){}},true);
document.addEventListener('submit',act(async e=>{
  if(e.target.id==='changepwform'){
    e.preventDefault();
    const form=e.target, submit=$('[form=changepwform]');
    if(submit.disabled)return;
    const {currentPassword,newPassword,confirmPassword}=Object.fromEntries(new FormData(form));
    if(newPassword!==confirmPassword){toast('两次输入的新密码不一致',true);return;}
    submit.disabled=true;
    try{
      await api('POST','api/me/password',{currentPassword,newPassword});
      if(form.isConnected)closeDialog();
      toast('密码已修改');
    }finally{submit.disabled=false;}
    return;
  }
  if(e.target.id!=='pwform')return;e.preventDefault();
  await api('POST','api/login',{username:$('#f-user').value.trim(),password:$('#f-pass').value});
  await boot();
}));
document.addEventListener('dragover',e=>{const d=e.target.closest?.('#drop,#vtx-drop,#ais2-drop,#appeal-drop,#ais2v-drop');if(d){e.preventDefault();d.classList.add('on');}});
document.addEventListener('dragleave',e=>{e.target.closest?.('#drop,#vtx-drop,#ais2-drop,#appeal-drop,#ais2v-drop')?.classList.remove('on');});
document.addEventListener('drop',act(async e=>{const d=e.target.closest?.('#drop,#vtx-drop,#ais2-drop,#appeal-drop,#ais2v-drop');if(!d)return;e.preventDefault();d.classList.remove('on');if(d.id==='vtx-drop')await uploadVertexFiles([...e.dataTransfer.files]);else if(d.id==='ais2-drop'){const f=e.dataTransfer.files?.[0];if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);const txt=await f.text();if($('#f-ais2json'))$('#f-ais2json').value=txt;await parseAis2Input(txt);}else if(d.id==='appeal-drop'){const f=e.dataTransfer.files?.[0];if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);appealAuto.raw=await f.text();const span=$('#appeal-drop span');if(span)span.textContent='已读入文件：'+f.name;toast('已读入，点「开始自动申诉」即可');}else if(d.id==='ais2v-drop'){const f=e.dataTransfer.files?.[0];if(!f)return;if(f.size>512*1024)return toast('文件太大（限制 512KB）',true);ais2Verify.raw=await f.text();const span=$('#ais2v-drop span');if(span)span.textContent='已读入文件：'+f.name;toast('已读入，点「开始内置验证」即可');}else await uploadFiles([...e.dataTransfer.files]);}));
setInterval(()=>{$$('[data-appeal-at]').forEach(el=>{const ts=+el.dataset.appealAt;if(!ts)return;const fmt=el.dataset.appealFmt;el.textContent=fmt==='clock'?appealClock(ts):fmt==='tag'?'已认罪😭 · '+appealClock(ts):elapsedSince(ts);});},1000);

document.addEventListener('keydown',e=>{
  if(brPopOpen()||!!$('#alpop .brp-dlg'))return;
  const dlg=$('#layer .dialog');
  if(e.key==='Escape'){if(closeTip())return;if(dlg)closeDialog();return;}
  if(e.key==='Enter'&&e.target.id==='f-devname'){$('[data-act=devlogin]')?.click();return;}
  if((e.key==='Enter'||e.key===' ')&&e.target.matches?.('.tr.click')){e.preventDefault();e.target.click();return;}
  if(e.key==='Tab'&&dlg){
    const f=$$('button:not(:disabled),input:not(:disabled),select,[tabindex]:not([tabindex="-1"])',dlg).filter(x=>x.offsetParent!==null||x.type==='radio');
    if(!f.length)return;const first=f[0],last=f[f.length-1];
    if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
    else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
  }
});
matchMedia('(prefers-color-scheme: dark)').addEventListener?.('change',()=>{if(themePref()==='auto')applyTheme();});

async function boot(){
  try{cfg=await api('GET','api/config');}catch(e){cfg={};}
  try{me=await api('GET','api/me');}catch(e){me=null;}
  const q=new URLSearchParams(location.search);
  if(q.get('err')){toast(ERR[q.get('err')]||'登录失败',true);history.replaceState(null,'',location.pathname);}
  if(me&&cfg.browserEnabled)brSet(await api('GET','api/browser').catch(()=>null));
  const initPage=navPages().some(p=>p[0]===location.hash.slice(1))?location.hash.slice(1):'home';
  if(me){await loadAnn();await load(initPage);if(ANN.unread)annDialog();}else render();
}
setInterval(async()=>{if(!me||dialogOpen())return;const u=ANN.unread;await loadAnn();if(ANN.unread!==u){const b=$('.bell');if(b)b.classList.toggle('on',!!ANN.unread);}},5*60e3);
window.AGY={ic,esc,$,toast,render,api,isAdmin:()=>me?.role==='admin'};
applyTheme();
syncMatrixRain();
boot();
})();
