/* 游乐场：赛狗 / 水果机 / 彩票。数据全在服务器（/api/fun），实时推送走 SSE（/api/fun/stream），这里只留界面偏好。 */
(()=>{
const {ic,esc,$,toast,render,api}=window.AGY;
const lsGet=(k,d)=>{try{return localStorage.getItem(k)||d}catch(e){return d}};
const lsSet=(k,v)=>{try{localStorage.setItem(k,v)}catch(e){}};
const oops=e=>toast(e?.detail||e?.message||'操作失败',true);
const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

let D=null, loading=null, off=0, loadedAt=0;   // 服务器数据、本地与服务器的时间差
let tab=lsGet('agy-fun-tab3','race');
let busy=false;                                // 水果机转动 / 赛狗播放中：只更新数据不重画
const now=()=>Date.now()+off;
function load(){
  if(loading)return loading;
  loading=(async()=>{try{const d=await api('GET','api/fun');off=d.now-Date.now();D=d;loadedAt=Date.now();checkDraw();}catch(e){if(e?.status!==401)console.warn(e);}finally{loading=null;}})();
  return loading;
}
const onPage=()=>!!$('.fun-root');
const paint=()=>{if(!busy&&onPage())render();};
async function act(path,body){try{const r=await api('POST','api/fun/'+path,body);await load();return r||{};}catch(e){oops(e);await load();return null;}}
const bone=(n,cls='')=>`<span class="fb ${cls}">${n}<i>🦴</i></span>`;

/* —— 票：热敏小票 / 票根。at = 开始吐票的时刻，sAt = 盖章时刻；用负的 animation-delay 让重画时动画接着走 —— */
const p2=n=>String(n).padStart(2,'0');
const when=ts=>{const d=new Date(ts);return `${p2(d.getMonth()+1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;};
const PRINT=1100;
const rows=a=>`<div class="gtk-rows">${a.map(([k,v,c=''])=>`<span>${k}</span><b class="${c}">${v}</b>`).join('')}</div>`;
function ticket({cls='',head='',no='',sum='',body='',foot='',stamp=null,at=0,sAt=0,sty='',fun=''}){
  const t=Date.now(),live=!reduced(),pe=at?t-at:1e9,se=sAt?t-sAt:(at?pe-PRINT:1e9);
  const pin=live&&pe<PRINT+400,sin=live&&stamp&&se<900;
  const st=[sty,pin?`--t0:${-pe}ms`:'',sin?`--ts:${-se}ms`:''].filter(Boolean).join(';');
  return `<div class="gtk ${cls} ${pin?'in':''} ${sin?'sin':''}" ${st?`style="${st}"`:''} ${fun?`data-fun="${fun}" role="button" tabindex="0"`:''}>
    <div class="gtk-p">
      <div class="gtk-h">${head}<span class="gtk-no">${no}</span></div>
      ${sum?`<div class="gtk-sum">${sum}</div>`:''}
      <div class="gtk-b">${body}</div>
      <div class="gtk-f"><i class="gtk-bar"></i><span>${foot}</span></div>
    </div>
    ${stamp?`<span class="gtk-st ${stamp.c}">${stamp.t}</span>`:''}
  </div>`;
}
function confetti(delay=0){
  if(reduced())return;
  setTimeout(()=>{
    const cf=document.createElement('div');cf.className='gcf';
    const C=['#ff3d6e','#ffcc33','#2f7cf6','#18c27a','#a46bff','#ff8a3d'];
    for(let i=0;i<110;i++){const s=document.createElement('i');
      s.style.cssText=`left:${Math.random()*100}%;background:${C[i%C.length]};--d:${(1.6+Math.random()*1.6).toFixed(2)}s;--w:${(Math.random()*.5).toFixed(2)}s;--x:${Math.round(Math.random()*160-80)}px;--r:${Math.round(Math.random()*720-360)}deg;${i%3?'':'border-radius:50%;'}`;
      cf.append(s);}
    document.body.append(cf);setTimeout(()=>cf.remove(),4200);
  },delay);
}

/* —— 钱包 + 狗哥 —— */
const owedNow=w=>w.owed?w.owed*Math.pow(1+D.cfg.LOAN_RATE,Math.max(0,now()-w.owedAt)/3600e3):0;
function dogBro(w,o){const C=D.cfg;
  if(!o)return ['🐕‍🦺','要借点吗？利息好商量。'];
  if(w.overdue)return ['😡','逾期了！每天的骨头我先拿走抵债。'];
  if(o>=C.LOAN_HEAVY)return ['🐺','利滚利，懂吧？'];
  if(o>=40)return ['🐕‍🦺','记得早点还哦。'];
  return ['🐕‍🦺','小钱，玩得开心。'];}
function wallet(){
  const w=D.wallet,C=D.cfg,o=owedNow(w),[face,talk]=dogBro(w,o),I=w.inf;
  const g4=C.G4A_ON&&w.argon!=null?`<div class="fw-g4">
      <div class="fw-g4-n"><span class="fw-ar">Ar</span><b>${I?'∞':w.argon}</b><small>次</small></div>
      <div class="fw-g4-a">${C.G4A_STEPS.map(n=>`<button class="btn sm" data-fun="g4a:${n}" ${w.g4aToday+n>C.G4A_CAP?'disabled':''}>换 ${n} 次 · ${n*C.G4A_RATE}🦴</button>`).join('')}</div></div>`:'';
  return `<section class="card glass fw">
    <div class="fw-top">
      <div class="fw-bal"><span class="fw-n">${I?'∞':w.bones}</span><span class="fw-i">🦴</span>${w.red?`<span class="fw-red">${w.red}<i>🦴</i></span>`:''}</div>
      ${g4}<div class="fw-g4"><div class="fw-g4-n"><span class="fw-ar">VIP</span><b>${w.vipQuota??0}</b><small>次</small></div><div class="fw-g4-a"><button class="btn sm" data-fun="vip:1" ${o>0||(!I&&w.bones<(C.VIP_RATE||20))?'disabled':''}>换 1 次 · ${C.VIP_RATE||20}🦴</button><button class="btn sm" data-fun="vip:5" ${o>0||(!I&&w.bones<(C.VIP_RATE||20)*5)?'disabled':''}>换 5 次 · ${(C.VIP_RATE||20)*5}🦴</button></div></div>
    </div>
    <div class="fw-bro ${w.overdue?'mad':''}"><span class="fw-face">${face}</span><div class="fw-talk"><b>狗哥</b><span>${talk}</span></div>
      ${o?`<div class="fw-owe"><b id="fun-owed">${o.toFixed(2)}</b><i>🦴</i><small>+${Math.round(C.LOAN_RATE*100)}%/时</small></div>`:''}
      <div class="fw-acts">${C.LOAN_STEP.map(n=>`<button class="btn sm" data-fun="borrow:${n}" ${C.LOAN_MAX&&o+n>C.LOAN_MAX?'disabled':''}>借 ${n}</button>`).join('')}${o?`<button class="btn sm primary" data-fun="repay">还款</button>`:''}</div></div>
    ${D.admin?`<button type="button" class="fw-inf ${I?'on':''}" data-fun="inf" title="管理员无限">∞</button>`:''}
  </section>`;
}
function seg(){
  const T=[['race','🐕 赛狗'],['slots','🎰 水果机'],['lotto','🎟️ 彩票'],['wealth','🐾 狗窝账本']];
  return `<div class="seg full fun-seg" role="radiogroup" aria-label="玩法">${T.map(([v,l])=>`<label><input type="radio" name="funTab" value="${v}" ${tab===v?'checked':''}><span>${l}</span></label>`).join('')}</div>`;
}
let ledgerTab='assets';
function wealthCard(){
  const debt=ledgerTab==='debt', mine=debt?D.wealth.myDebt:D.wealth.mine;
  const leaders=debt?D.wealth.debtors:D.wealth.leaders;
  const fmt=n=>n.toLocaleString('zh-CN',{maximumFractionDigits:2});
  return `<section class="card glass wealth-card"><div class="card-head"><h2>🐾 狗窝账本</h2><div class="seg ledger-tabs" aria-label="榜单">${[['assets','💰 财富榜'],['debt','🦴 负债榜']].map(([v,l])=>`<label><input type="radio" name="ledgerTab" value="${v}" ${v===ledgerTab?'checked':''}><span>${l}</span></label>`).join('')}</div></div>
    <div class="wealth-summary"><div><small>${debt?'我欠狗哥':'我的净资产'}</small><div class="fw-bal"><b class="fw-n">${fmt(mine?(debt?mine.debt:mine.assets):0)}</b><span class="fw-i">🦴</span></div></div><span class="chip accent">${mine?`第 ${mine.rank} 名`:'无欠款'}</span></div>
    <ol class="wealth-list">${leaders.map(r=>`<li class="wealth-row">
      <span class="st-no ${r.rank<=3?'st-top':''}">${r.rank}</span>
      <div class="wealth-user"><b>${esc(r.name)}</b>${r.me?'<span class="chip accent">我</span>':''}</div>
      <div class="wealth-worth"><small>${debt?'欠狗哥':'净资产'}</small><b>${fmt(debt?r.debt:r.assets)}</b></div>
      <div class="wealth-detail"><span>余额 <b>${fmt(r.balance)}</b> <small>（白 ${fmt(r.white)} · 红 ${fmt(r.red)}）</small></span><span class="${!debt&&r.debt?'in-debt':''}">${debt?'净资产':'负债'} <b>${fmt(debt?r.assets:r.debt)}</b></span></div>
    </li>`).join('')}</ol>${debt&&!leaders.length?'<p class="ledger-empty">🐶 狗哥翻了翻账本，大家都还清啦。</p>':''}</section>`;
}
function logCard(){
  if(!D.log.length)return '';
  return `<section class="card glass flog"><div class="card-head"><h2>我的记录</h2></div><div class="flog-l">${D.log.map(x=>`<div class="flog-r"><span>${esc(x.what)}</span><span class="faint mono">${new Date(x.ts).toTimeString().slice(0,5)}</span><b class="${x.n>0?'up':x.n<0?'down':'faint'}">${x.n>0?'+':''}${x.n||'—'}</b></div>`).join('')}</div></section>`;
}
const chips=(vals,cur,key,dis)=>`<div class="gchips">${vals.map((v,i)=>`<button type="button" class="gchip k${i}" data-fun="${key}:${v}" aria-pressed="${cur===v}" ${dis?'disabled':''}>${v}</button>`).join('')}</div>`;

/* —— 赛狗 —— */
const VALID_RS=['classic','item','royale','bomb'];
const initRs=lsGet('agy-fun-ruleset','classic');
const P={ruleset:VALID_RS.includes(initRs)?initRs:'classic',size:+lsGet('agy-fun-size','4')||4,mode:lsGet('agy-fun-mode','full'),fee:+lsGet('agy-fun-fee','5')||5};
let room=null, RV=null, animId=null, replayId=null, liveT=0;
const raceAt=new Map(), podSeen=new Set(), winConfettiSeen=new Set();
const dogE=d=>D.cfg.DOGS[d]?.[0]||'🐶', dogN=d=>D.cfg.DOGS[d]?.[1]||'';
const traits=()=>D?.cfg?.PET_TRAITS||[];
const traitOf=id=>traits().find(t=>t.id===id)||null;
const weathers=()=>D?.cfg?.RACE_WEATHERS||[];
const weatherOf=id=>weathers().find(w=>w.id===id)||null;
const seatE=s=>s?.petEmoji||dogE(s?.dog??0);
const seatN=s=>s?.petName||dogN(s?.dog??0);
const seatAv=s=>s?.petAvatarUrl||'';
const avHtml=(url,em,cls='')=>url?`<img class="fp-av ${cls}" src="${esc(url)}" alt="" loading="lazy">`:`<span class="fp-em ${cls}">${esc(em)}</span>`;
const modeName=m=>m==='full'?'人齐发车':'全员准备';
const RS_MAP={classic:['🐕','经典赛',''],item:['🎁','道具赛','item-mode'],royale:['☠️','大逃杀','royale-mode'],bomb:['💣','炸弹传花','bomb-mode']};
const rulesetBadge=r=>{const m=RS_MAP[r];return m&&r!=='classic'?`<span class="chip ${m[2]}">${m[0]} ${m[1]}</span>`:'';};
const weatherBadge=w=>{const x=weatherOf(w);return x?`<span class="chip weather-chip w-${x.id}">${x.emoji} ${esc(x.name)}</span>`:'';};
const medal=k=>['🥇','🥈','🥉'][k]||`#${k+1}`;
const fee=(n)=>`<span class="frc-fee">🎟️ ${n}🦴</span>`;
const cleanTitle=s=>String(s||'').replace(/[！!]+$/,'');
const isOutEv=e=>!!(e&&(e.out||e.kind==='ko'||e.kind==='sweep'||e.kind==='vanish'));
function prizeChips(n,pot,rs='classic'){
  if(rs==='royale')return `<span class="fprz"><span class="royale-p">☠️ 吃鸡独吞 ${pot!=null?`${pot}🦴`:'100%'}</span></span>`;
  const p=D.cfg.PRIZES[n]||[100];return `<span class="fprz">${p.map((x,k)=>`<span>${medal(k)} ${pot!=null?`${Math.floor(pot*x/100)+(k?0:pot-p.reduce((a,y)=>a+Math.floor(pot*y/100),0))}🦴`:x+'%'}</span>`).join('')}</span>`;
}

/* —— 我的赛宠（每人免费最多 3 只） —— */
function petStrip(){
  const list=D.pets||[], max=D.cfg.PET_MAX||3;
  const slots=[];
  for(let i=0;i<max;i++){
    const p=list[i];
    if(p){
      const tr=traitOf(p.trait);
      slots.push(`<div class="fp-slot" data-fun="petedit:${p.id}" role="button" tabindex="0">
        <span class="fp-ico">${avHtml(p.avatarUrl,p.emoji,'md')}</span>
        <div class="fp-info"><b>${esc(p.name)}</b>${tr?`<span class="fp-tr">${tr.emoji} ${esc(tr.name)}</span>`:''}</div>
        <span class="fp-edit" aria-label="编辑">✎</span>
      </div>`);
    }else{
      slots.push(`<button type="button" class="fp-slot empty" data-fun="petnew">
        <span class="fp-add">＋</span><b>领养赛宠</b>
      </button>`);
    }
  }
  return `<section class="card glass fp-card">
    <div class="card-head">
      <h2>🐾 我的赛宠</h2>
      <span class="chip ${list.length?'accent':''}">${list.length}/${max}</span>
      <button type="button" class="btn sm ghost fp-q" data-fun="petguide" title="性格与特性图鉴" aria-label="性格与特性图鉴">?</button>
    </div>
    <div class="fp-grid">${slots.join('')}</div>
  </section>`;
}

function closePetModal(){$('#fun-pet-modal')?.remove();}
function openPetGuide(){
  closePetModal();
  const list=traits();
  const el=document.createElement('div');
  el.id='fun-pet-modal';
  el.className='fp-mask';
  el.innerHTML=`<div class="fp-dlg glass" role="dialog" aria-modal="true" aria-label="性格与特性图鉴">
    <div class="fp-dh"><h3>🐾 赛宠与性格特性</h3><button type="button" class="btn sm ghost fp-x" aria-label="关闭">✕</button></div>
    <div class="fp-guide-note">每人免费领养最多 <b>${D.cfg.PET_MAX||3} 只</b> 赛宠，可起名并上传自定义头像（或同步 Discord 头像）。所有性格均保持<b>绝对公平随机</b>，无数值属性差距，仅带来不同的赛场节奏与专属搞笑演出。</div>
    <div class="fp-glist">${list.map(t=>`<div class="fp-gi">
      <div class="fp-gih"><span class="fp-gie">${t.emoji}</span><b>${esc(t.name)}</b><span class="chip">${esc(t.ability)}</span></div>
      <p>${esc(t.desc)}</p>
    </div>`).join('')}</div>
    <div class="fp-df"><button type="button" class="btn primary fp-x">知道了</button></div>
  </div>`;
  el.addEventListener('click',ev=>{if(ev.target===el||ev.target.closest('.fp-x'))closePetModal();});
  document.body.append(el);
}

function compressFileToDataUrl(file){
  return new Promise((resolve,reject)=>{
    if(!file||!file.type.startsWith('image/'))return reject(new Error('请选择图片文件'));
    if(file.size>6*1024*1024)return reject(new Error('原图不能超过 6MB'));
    const rd=new FileReader();
    rd.onerror=()=>reject(new Error('读取图片失败'));
    rd.onload=()=>{
      const img=new Image();
      img.onerror=()=>reject(new Error('无法解析该图片'));
      img.onload=()=>{
        const maxSide=384;
        const scale=Math.min(1,maxSide/Math.max(img.width||1,img.height||1));
        const w=Math.max(1,Math.round(img.width*scale)),h=Math.max(1,Math.round(img.height*scale));
        const cv=document.createElement('canvas');cv.width=w;cv.height=h;
        cv.getContext('2d').drawImage(img,0,0,w,h);
        resolve(cv.toDataURL('image/png'));
      };
      img.src=String(rd.result||'');
    };
    rd.readAsDataURL(file);
  });
}

function openPetModal(pet=null){
  closePetModal();
  const list=traits();
  const state={
    id:pet?pet.id:null,
    name:pet?pet.name:'',
    trait:pet?pet.trait:(list[0]?.id||'sprint'),
    sprite:pet?pet.sprite:`dog_${(D.pets||[]).length%10}`,
    avatarUrl:pet?pet.avatarUrl:'',
    avatarData:null,
    useDiscordAvatar:false,
    clearAvatar:false,
    saving:false,
    confirmDel:false,
  };
  const el=document.createElement('div');
  el.id='fun-pet-modal';
  el.className='fp-mask';

  const draw=()=>{
    const tr=traitOf(state.trait)||list[0];
    const spIdx=Number(String(state.sprite||'dog_0').slice(4))||0;
    const spEmoji=dogE(spIdx);
    const preview=state.avatarData
      ? `<img class="fp-av lg" src="${state.avatarData}" alt="">`
      : (!state.clearAvatar&&state.avatarUrl&&!state.useDiscordAvatar)
        ? `<img class="fp-av lg" src="${esc(state.avatarUrl)}" alt="">`
        : state.useDiscordAvatar
          ? `<span class="fp-em lg dc">DC</span>`
          : `<span class="fp-em lg">${spEmoji}</span>`;
    const hasCustom=!!(state.avatarData||(!state.clearAvatar&&state.avatarUrl)||state.useDiscordAvatar);

    el.innerHTML=`<div class="fp-dlg glass" role="dialog" aria-modal="true" aria-label="${state.id?'编辑赛宠':'领养赛宠'}">
      <div class="fp-dh"><h3>${state.id?'编辑赛宠':'领养新赛宠'}</h3><button type="button" class="btn sm ghost fp-x" aria-label="关闭">✕</button></div>
      <div class="fp-av-row">
        <div class="fp-prev">${preview}</div>
        <div class="fp-av-acts">
          <input type="file" id="fp-file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
          <button type="button" class="btn sm" data-pm="upload">上传图片</button>
          <button type="button" class="btn sm ${state.useDiscordAvatar?'primary':''}" data-pm="dcav">用 Discord 头像</button>
          ${hasCustom?`<button type="button" class="btn sm ghost" data-pm="clearav">改用预设</button>`:''}
        </div>
      </div>
      ${!hasCustom?`<div class="fp-sprites">${D.cfg.DOGS.map(([e,n],idx)=>`<button type="button" class="fp-sp ${state.sprite===`dog_${idx}`?'on':''}" data-pm="sp:${idx}" title="${n}">${e}</button>`).join('')}</div>`:''}
      <div class="fp-field">
        <input type="text" id="fp-name" class="input" maxlength="10" value="${esc(state.name)}" placeholder="宠物名字（1~10 字）" autocomplete="off">
      </div>
      <div class="fp-traits">${list.map(t=>`<button type="button" class="fp-t ${state.trait===t.id?'on':''}" data-pm="tr:${t.id}">
        <span class="fp-te">${t.emoji}</span><b>${esc(t.name)}</b><small>${esc(t.ability)}</small>
      </button>`).join('')}</div>
      ${tr?`<div class="fp-tdesc"><span class="chip accent">${tr.emoji} ${esc(tr.ability)}</span><span>${esc(tr.desc)}</span></div>`:''}
      <div class="fp-df">
        ${state.id?`<button type="button" class="btn sm danger fp-del" data-pm="del" ${state.saving?'disabled':''}>${state.confirmDel?'确认放生？':'放生'}</button>`:''}
        <button type="button" class="btn ghost fp-x" ${state.saving?'disabled':''}>取消</button>
        <button type="button" class="btn primary" data-pm="save" ${state.saving?'disabled':''}>${state.saving?'保存中…':'保存'}</button>
      </div>
    </div>`;

    const nameIn=el.querySelector('#fp-name');
    nameIn?.addEventListener('input',()=>{state.name=nameIn.value;});
    const fileIn=el.querySelector('#fp-file');
    fileIn?.addEventListener('change',async()=>{
      const f=fileIn.files?.[0];if(!f)return;
      try{
        state.avatarData=await compressFileToDataUrl(f);
        state.useDiscordAvatar=false;state.clearAvatar=false;
        draw();
      }catch(err){toast(err?.message||'图片处理失败',true);}
    });
  };

  el.addEventListener('click',async ev=>{
    if(ev.target===el||ev.target.closest('.fp-x')){if(!state.saving)closePetModal();return;}
    const btn=ev.target.closest('[data-pm]');if(!btn||state.saving)return;
    const [k,val]=btn.dataset.pm.split(':');
    if(k==='upload'){el.querySelector('#fp-file')?.click();return;}
    if(k==='dcav'){state.useDiscordAvatar=!state.useDiscordAvatar;if(state.useDiscordAvatar){state.avatarData=null;state.clearAvatar=false;}draw();return;}
    if(k==='clearav'){state.avatarData=null;state.useDiscordAvatar=false;state.clearAvatar=true;draw();return;}
    if(k==='sp'){state.sprite=`dog_${val}`;state.clearAvatar=true;state.avatarData=null;state.useDiscordAvatar=false;draw();return;}
    if(k==='tr'){state.trait=val;draw();return;}
    if(k==='del'){
      if(!state.confirmDel){state.confirmDel=true;draw();return;}
      state.saving=true;draw();
      try{
        await api('DELETE',`api/fun/pets/${state.id}`);
        closePetModal();
        toast('已放生赛宠');
        await load();if(room)await pollRoom();else paint();
      }catch(err){oops(err);state.saving=false;state.confirmDel=false;draw();}
      return;
    }
    if(k==='save'){
      const nm=String(state.name||'').trim();
      if(!nm){toast('请先给赛宠起个名字',true);el.querySelector('#fp-name')?.focus();return;}
      state.saving=true;draw();
      try{
        const body={name:nm,trait:state.trait,sprite:state.sprite};
        if(state.avatarData)body.avatarData=state.avatarData;
        else if(state.useDiscordAvatar)body.useDiscordAvatar=true;
        else if(state.clearAvatar&&state.id)body.clearAvatar=true;
        if(state.id)await api('PATCH',`api/fun/pets/${state.id}`,body);
        else await api('POST','api/fun/pets',body);
        closePetModal();
        toast(state.id?'赛宠已更新':'领养成功！');
        await load();if(room)await pollRoom();else paint();
      }catch(err){oops(err);state.saving=false;draw();}
    }
  });

  draw();
  document.body.append(el);
  el.querySelector('#fp-name')?.focus();
}
function createCard(){
  const C=D.cfg,inRace=!!D.myRace;
  const rsOpts=[['classic','🐕 经典赛'],['item','🎁 道具赛'],['royale','☠️ 大逃杀'],['bomb','💣 炸弹传花']];
  return `<section class="card glass frc-new">
    <div class="frc-new-g">
      <div class="seg frc-rs-seg" role="radiogroup" aria-label="玩法">${rsOpts.map(([v,l])=>`<label><input type="radio" name="funRuleset" value="${v}" ${P.ruleset===v?'checked':''}><span>${l}</span></label>`).join('')}</div>
      <div class="seg" role="radiogroup" aria-label="人数">${[2,3,4,5].map(n=>`<label><input type="radio" name="funSize" value="${n}" ${P.size===n?'checked':''}><span>${n} 人</span></label>`).join('')}</div>
      <div class="seg" role="radiogroup" aria-label="发车方式">${[['full','人齐发车'],['ready','全员准备']].map(([v,l])=>`<label><input type="radio" name="funMode" value="${v}" ${P.mode===v?'checked':''}><span>${l}</span></label>`).join('')}</div>
    </div>
    <div class="frc-new-b">${chips(C.FEES,P.fee,'fee')}${prizeChips(P.size,null,P.ruleset)}
      <button class="btn primary frc-go" data-fun="create" ${inRace?'disabled':''}>${ic('plus')}开一场 · ${P.fee}🦴</button></div>
  </section>`;
}
function lobbyRoom(r){
  const inRace=!!D.myRace,full=r.seats.length>=r.size,host=r.seats.find(s=>s.host)||r.seats[0];
  const slots=[...r.seats.map(s=>`<span class="frs ${s.me?'mine':''}"><span class="frs-e">${avHtml(seatAv(s),seatE(s),'xs')}</span><b>${esc(s.name)}</b></span>`),
    ...(r.phase==='wait'?[...Array(Math.max(0,r.size-r.seats.length))].map(()=>`<span class="frs empty"><span class="frs-e">＋</span></span>`):[])].join('');
  const evs=r.events||[];
  const evChip=r.phase==='done'&&evs.length?(r.voided?'<span class="frc-evtag void">🚨 作废</span>':r.ruleset==='royale'?'<span class="frc-evtag sweep">☠️ 吃鸡</span>':r.swept?'<span class="frc-evtag sweep">🔥 清场</span>':r.ruleset==='item'?`<span class="frc-evtag item">🎁 ${evs.length}波神装</span>`:r.ruleset==='bomb'?`<span class="frc-evtag bomb">💣 ${evs.length}波甩锅</span>`:`<span class="frc-evtag">⚡ ${evs.length}波反转</span>`):'';
  const rTag=rulesetBadge(r.ruleset);
  const wTag=r.phase!=='wait'?weatherBadge(r.weather):'';
  let st,btn;
  if(r.phase==='wait'){st=`<span class="frc-n">${r.seats.length}<small>/${r.size}</small></span>`;
    btn=!r.mine&&!full&&!inRace?`<button class="btn sm primary" data-fun="join:${r.id}">加入 · ${r.fee}🦴</button>`:`<button class="btn sm" data-fun="open:${r.id}">${r.mine?'进入':'看看'}</button>`;}
  else{const w=!r.voided&&r.order?.length?r.seats.find(s=>s.dog===r.order[0]):null;
    st=r.phase==='run'?`<span class="frc-live">比赛中</span>`:r.voided?`<span class="frc-void">🚨 比赛作废</span>`:`<span class="frc-win ${r.swept||r.ruleset==='royale'?'swept':''}">🏆 ${w?`${avHtml(seatAv(w),seatE(w),'xs')} ${esc(w.name)}`:''}</span>`;
    btn=`<button class="btn sm" data-fun="open:${r.id}">${r.phase==='run'?'观看':'回放'}</button>`;}
  return `<div class="frc ${r.phase}">
    <div class="frc-h"><span class="avatar sm">${esc((host?.name||r.creator||'?')[0])}</span><b class="frc-host">${esc(r.creator)}</b>${st}</div>
    <div class="frc-tags">${rTag}${wTag}<span class="chip">${modeName(r.mode)}</span>${fee(r.fee)}<span class="frc-pot">奖池 <b>${r.pot}</b>🦴</span>${evChip}</div>
    <div class="frc-seats">${slots}</div>
    <div class="frc-f">${prizeChips(Math.max(2,r.seats.length),null,r.ruleset)}${btn}</div>
  </div>`;
}
function lobbyCard(){
  const L=D.races;
  return createCard()+petStrip()+`<section class="card glass"><div class="card-head"><h2>比赛大厅</h2><span class="chip ${L.some(r=>r.phase==='wait')?'accent':''}">${L.filter(r=>r.phase==='wait').length} 场等人</span></div>
    ${L.length?`<div class="frc-grid">${L.map(lobbyRoom).join('')}</div>`:`<div class="fempty">🏟️</div>`}
  </section>`;
}
function lanes(v){return v.seats.slice().sort((a,b)=>a.dog-b.dog);}
function track(v,replaying=false){
  const L=lanes(v),done=v.phase==='done'&&!replaying&&v.order;
  const evs=v.events||[], voidEv=done&&v.voided?evs.find(e=>e.kind==='void'):null;
  const sweepEv=done&&v.swept?evs.find(e=>e.kind==='sweep'):null;
  const boxes=v.ruleset==='item'&&Array.isArray(v.boxes)?v.boxes:[];
  const traps=Array.isArray(v.traps)?v.traps:[];
  const gates=v.ruleset==='royale'&&Array.isArray(v.gates)?v.gates:[];
  const hasLava=v.ruleset==='royale'&&Array.isArray(v.lava)&&v.lava.length>1;
  const wCls=v.weather?`w-${v.weather}`:'w-sunny';
  const marks=[0.25,0.5,0.75].map(p=>`<i class="ft-mk" style="left:calc(var(--gate) + 20px + (100% - var(--gate) - 56px) * ${p})"><span>${Math.round(p*100)}%</span></i>`).join('');
  const killGates=gates.map((g,gi)=>`<i class="ft-killgate ${done&&g.at>0?'done':''}" id="fun-kg-${gi}" style="left:calc(var(--gate) + 20px + (100% - var(--gate) - 56px) * ${g.p.toFixed(4)})"><span>☠️</span></i>`).join('');
  const lavaEl=hasLava?`<div class="ft-lava" id="fun-lava" style="width:0px"></div>`:'';
  return `<div class="ft ${wCls} ${v.ruleset==='item'?'item-track':''} ${v.ruleset==='royale'?'royale-track':''} ${v.ruleset==='bomb'?'bomb-track':''} ${done&&v.swept?'frenzy-track':''} ${done&&v.voided?'void-track':''}" id="fun-track">
    <div class="ft-rail"></div>
    <div class="ft-marks" aria-hidden="true">${marks}${killGates}</div>
    ${lavaEl}
    ${L.map((s,i)=>{
      const out=done?s.out:null;
      const stopped=!!(out||voidEv);
      const stopAt=voidEv?voidEv.at:out?out.at:0;
      const stopP=stopped&&v.plan?.[s.dog]?lerpPos(v.plan[s.dog],stopAt,v.tracks?.[s.dog]):0;
      const sty=stopped?` style="left:calc(var(--gate) + 4px + (100% - var(--gate) - 56px) * ${stopP.toFixed(4)})"`:'';
      const frenzy=!!(sweepEv&&sweepEv.actor===s.dog);
      const av=seatAv(s);
      const emHtml=out?(out.fx==='drop'&&out.icon?out.icon:'💨'):(av?`<img class="ft-av" src="${esc(av)}" alt="">`:seatE(s));
      const tagTxt=out?`已消失·${out.badge}`:(voidEv?(voidEv.badge||'作废'):'');
      const trDef=traitOf(s.petTrait);
      const laneBoxes=out?'':boxes.filter(b=>b.dog===s.dog).map((b,bi)=>{
        const opened=done&&b.at>0;
        return `<span class="ft-box ${b.golden?'gold':''} ${opened?'hit gone':''}" id="fun-box-${s.dog}-${bi}" style="left:calc(var(--gate) + 18px + (100% - var(--gate) - 56px) * ${b.p.toFixed(4)})">${opened?esc(b.item||'✨'):(b.golden?'💎':'❓')}</span>`;
      }).join('');
      const laneTraps=done?'':traps.filter(tr=>tr.dog===s.dog).map(tr=>`<span class="ft-trap ${tr.kind}" id="fun-trap-${tr.id}" style="left:calc(var(--gate) + 18px + (100% - var(--gate) - 56px) * ${tr.p.toFixed(4)})" hidden>${tr.kind==='icemine'?'❄️':'🍌'}</span>`).join('');
      return `<div class="ft-lane"><div class="ft-gate b${s.dog}"><span class="ft-no">${i+1}</span><div class="ft-gn"><b>${esc(s.name)}</b>${s.petName?`<small>${esc(s.petName)}${trDef?`·${esc(trDef.ability.slice(0,2))}`:''}</small>`:''}</div></div>
      ${laneBoxes}${laneTraps}
      <span class="ft-dog ${s.me?'mine':''} ${done&&!stopped?'fin':''} ${out?'ko vanished':''} ${frenzy?'frenzy':''}" id="fun-dog${s.dog}"${sty}><span class="ft-e ${!out&&av?'custom':''}" id="fun-e${s.dog}">${emHtml}</span><span class="ft-tag ${tagTxt?'show':''} ${out?'ko':voidEv?'void':''}" id="fun-tag${s.dog}">${esc(tagTxt)}</span><span class="ft-pl ${done&&!stopped&&s.place?'on k'+(s.place-1):''}" id="fun-pl${s.dog}">${done&&!stopped&&s.place?s.place:''}</span></span></div>`;
    }).join('')||`<div class="ft-lane"></div>`}
    <div class="ft-fin"></div><div class="ft-rail b"></div>
    <div class="ft-count" id="fun-count"></div>
  </div>`;
}
function eventCls(e){
  if(!e)return '';
  if(e.kind==='trait'||e.trait)return 'trait';
  if(e.kind==='weather')return 'weather';
  if(e.kind==='royale'||e.kind==='bomb')return e.out?'ko':'bomb';
  if(e.kind==='item'){
    if(e.out)return 'ko';
    if(e.fx==='mirror')return 'mirror';
    if(e.fx==='star')return 'star';
    if(e.shielded||e.fx==='shield')return 'shield';
    if(e.fx==='swap'||e.fx==='shuffle'||e.fx==='ufo'||e.fx==='chain')return 'swap';
    if(e.fx==='rewind'||e.fx==='equalize')return 'weather';
    if(e.fx==='reverse')return 'reverse';
    if(e.fx==='boost'||e.fx==='magnet'||e.fx==='vampire'||e.fx==='ghost')return 'boost';
    if(e.fx==='bomb'||e.fx==='hotpotato'||e.fx==='tornado')return 'bomb';
    if(e.fx==='freeze')return 'freeze';
    return 'stumble';
  }
  return e.kind;
}
function eventLog(v){
  const evs=v.events||[];
  if(!evs.length)return '';
  return `<div class="fev-log">${evs.map(e=>`<div class="fev-item ${eventCls(e)}"><span class="fev-t">${(e.at/1000).toFixed(1)}s</span><b class="fev-hd">${esc(e.title)}</b><span class="fev-tx">${esc(e.text)}</span></div>`).join('')}</div>`;
}
function raceHighlights(v){
  const st=v.stats;
  if(!st)return '';
  const chips=[];
  const w=weatherOf(v.weather||st.weather);
  if(w)chips.push(`<span class="fhl">${w.emoji} ${esc(w.name)}</span>`);
  if(st.durationMs>0)chips.push(`<span class="fhl">⏱️ ${(st.durationMs/1000).toFixed(1)}s</span>`);
  if(st.leadChanges>=2)chips.push(`<span class="fhl">🔄 领跑易主 ${st.leadChanges} 次</span>`);
  if(st.traitCount>0)chips.push(`<span class="fhl trait">✨ 特性觉醒 ${st.traitCount} 次</span>`);
  if(st.eventCount>0)chips.push(`<span class="fhl">${v.ruleset==='item'?`🎁 ${st.eventCount} 波神装`:v.ruleset==='bomb'?`💣 ${st.eventCount} 波传花`:`⚡ ${st.eventCount} 波反转`}</span>`);
  if(!v.voided&&st.closeGapMs!=null&&st.closeGapMs<480)chips.push(`<span class="fhl hot">📸 ${(st.closeGapMs/1000).toFixed(2)}s 压线绝杀</span>`);
  else if(!v.voided&&v.ruleset==='royale')chips.push(`<span class="fhl hot">☠️ 大逃杀吃鸡独吞</span>`);
  else if(!v.voided&&!v.swept&&st.comeback)chips.push(`<span class="fhl hot">🔥 绝地大逆转</span>`);
  return chips.length?`<div class="fhl-bar">${chips.join('')}</div>`:'';
}
function podium(v){
  if(v.voided){
    const ve=(v.events||[]).find(e=>e.kind==='void');
    return `${raceHighlights(v)}<div class="fpod-void"><span class="fpod-ve">${ve?.icon||'🚨'}</span><b>${esc(ve?.title||'比赛作废！')}</b><p>${esc(ve?.text||'本场比赛意外中止，所有选手入场费已原路退回。')}</p><span class="chip good">全员退回 ${v.fee}🦴</span></div>`;
  }
  const alive=v.order.map(d=>v.seats.find(s=>s.dog===d)).filter(s=>s&&!s.out);
  const fallen=v.seats.filter(s=>s.out);
  const top=alive.slice(0,3),seq=[1,0,2].filter(k=>top[k]);
  const enter=!podSeen.has(v.id);podSeen.add(v.id);
  const meWon=top[0]?.me&&!winConfettiSeen.has(v.id);
  if(meWon&&enter){winConfettiSeen.add(v.id);confetti(220);}
  const swEv=v.swept?(v.events||[]).find(e=>e.kind==='sweep'||isOutEv(e)):null;
  return `${raceHighlights(v)}${swEv?`<div class="fpod-sw">🔥 ${esc(cleanTitle(swEv.title))} · 独吞全场奖池</div>`:''}<div class="fpod ${enter?'enter':''}">${seq.map(k=>{const s=top[k];return `<div class="fpod-c p${k+1} ${s.me?'mine':''}">
      <span class="fpod-e">${avHtml(seatAv(s),seatE(s),'pod')}</span><b class="fpod-n">${esc(s.name)}</b>${s.petName?`<small class="fpod-pn">${esc(s.petName)}</small>`:''}<span class="fpod-w">${s.win?`+${s.win}🦴`:'—'}</span>
      <div class="fpod-b"><span>${k+1}</span></div></div>`;}).join('')}</div>
    ${alive.length>3||fallen.length?`<div class="fpod-rest">${alive.slice(3).map((s,k)=>`<span class="${s.me?'mine':''}">${k+4} · ${avHtml(seatAv(s),seatE(s),'xs')} ${esc(s.name)}</span>`).join('')}${fallen.map(s=>`<span class="fallen ${s.me?'mine':''}">💨 ${s.out.icon||seatE(s)} ${esc(seatN(s))} · ${esc(s.name)}（${esc(s.out.badge)}）</span>`).join('')}</div>`:''}`;
}
function dogPicker(v){
  const me=v.seats.find(s=>s.me);if(!me)return '';
  const myPets=D.pets||[];
  const owner=d=>v.seats.find(s=>s.dog===d&&!s.petId);
  const petRow=myPets.length?`<div class="fp-picks">${myPets.map(p=>{
    const on=me.petId===p.id;
    const tr=traitOf(p.trait);
    return `<button type="button" class="fp-pick ${on?'on':''}" data-fun="pickpet:${v.id}:${p.id}" aria-pressed="${on}">
      ${avHtml(p.avatarUrl,p.emoji,'sm')}
      <span class="fp-pn"><b>${esc(p.name)}</b>${tr?`<small>${tr.emoji} ${esc(tr.name)}</small>`:''}</span>
    </button>`;
  }).join('')}${myPets.length<(D.cfg.PET_MAX||3)?`<button type="button" class="fp-pick add" data-fun="petnew">＋ 领养</button>`:''}</div>`:`<div class="fp-picks-empty"><button type="button" class="btn sm ghost" data-fun="petnew">🐾 领养我的专属赛宠</button></div>`;
  return `${petRow}<div class="fdogs">${D.cfg.DOGS.map(([e,n],d)=>{const o=owner(d),mine=o&&o.me;
    return `<button type="button" class="fdog b${d} ${mine?'on':''} ${o&&!mine?'taken':''}" data-fun="pick:${v.id}:${d}" ${o&&!mine?'disabled':''} aria-pressed="${!!mine}">
      <span class="fdog-e">${e}</span><b>${n}</b><small>${o?esc(mine?'我':o.name):'空闲'}</small></button>`;}).join('')}</div>`;
}
function roomCard(){
  const v=RV;if(!v)return `<section class="card glass"><div class="fempty">🐕</div></section>`;
  const me=v.seats.find(s=>s.me),inRace=!!D.myRace,full=v.seats.length>=v.size;
  const replaying=v.phase==='done'&&replayId===v.id;
  if(v.phase==='run'&&animId!==v.id&&animId!==-v.id)setTimeout(()=>{if(RV===v&&animId!==v.id&&$('#fun-track'))animate(v);},0);
  if(replaying&&animId!==v.id)setTimeout(()=>{if(RV===v&&replayId===v.id&&animId!==v.id&&$('#fun-track'))animate(v,Date.now()+700);},0);
  const rChip=rulesetBadge(v.ruleset);
  const wChip=v.phase!=='wait'?weatherBadge(v.weather):'';
  const head=`<div class="frm-h">${me&&v.phase==='wait'?'':`<button class="btn sm ghost" data-fun="lobby">${ic('chev')}大厅</button>`}
    <b class="frm-t">${esc(v.creator)} 的比赛</b>
    ${rChip}${wChip}<span class="chip">${modeName(v.mode)}</span>${fee(v.fee)}<span class="frc-pot">奖池 <b>${v.pot}</b>🦴</span></div>`;
  let body='';
  if(v.phase==='wait'){
    const rd=v.mode==='ready';
    body=`${dogPicker(v)}
    <div class="frm-seats">${v.seats.map(s=>{const tr=traitOf(s.petTrait);return `<div class="frm-s ${s.me?'mine':''}"><span class="frm-se">${avHtml(seatAv(s),seatE(s),'sm')}</span><div class="frm-sn"><b>${esc(s.name)}</b>${s.petName?`<small>${esc(s.petName)}${tr?` · ${tr.emoji}${esc(tr.ability)}`:''}</small>`:''}</div>${s.host?'<span class="frm-host">房主</span>':''}${rd?`<span class="frm-rd ${s.ready?'on':''}">${s.ready?'已准备':'未准备'}</span>`:''}</div>`;}).join('')}
      ${[...Array(Math.max(0,v.size-v.seats.length))].map(()=>`<div class="frm-s empty"><span class="frm-se">＋</span></div>`).join('')}</div>`;
    body+=`<div class="frm-f"><span class="frc-n">${v.seats.length}<small>/${v.size}</small></span>${prizeChips(Math.max(2,v.seats.length),v.pot,v.ruleset)}
      ${me&&rd?`<button class="btn ${me.ready?'':'primary'}" data-fun="ready:${v.id}">${me.ready?'取消准备':'准备'}</button>`:''}
      ${me?`<button class="btn ghost" data-fun="leave:${v.id}">退出</button>`:!full&&!inRace?`<button class="btn primary" data-fun="join:${v.id}">加入 · ${v.fee}🦴</button>`:''}</div>`;
  }else if(v.phase==='run'||replaying){
    body=`<div class="ft-hud"><span class="ft-stage" id="fun-stage">🚦 准备发车</span><span class="ft-clock" id="fun-clock">0.0s</span><div class="ft-live" id="fun-live"></div></div>
    <div class="ft-news" id="fun-news" hidden></div><div class="ft-feed" id="fun-feed" hidden></div>
    ${replaying?`<div class="frm-f end"><button class="btn sm ghost" data-fun="stopreplay">跳过重播</button></div>`:''}`;
  }else if(v.phase==='done'){
    const tk=raceTicket(v);
    body=`${eventLog(v)}<div class="grc-end ${tk?'':'solo'}">${tk}<div class="grc-pod">${podium(v)}</div></div><div class="frm-f end">${v.plan?`<button class="btn ghost" data-fun="replay:${v.id}">${ic('play')}重看录像</button>`:''}<button class="btn primary" data-fun="lobby">回大厅</button></div>`;
  }else body=`<div class="frm-f end"><span class="faint">已解散</span><button class="btn" data-fun="lobby">回大厅</button></div>`;
  return `<section class="card glass frm">${head}${track(v,replaying)}${body}</section>`;
}
function raceCard(){if(D.myRace&&!room){room=D.myRace;setTimeout(pollRoom,0);}return room?roomCard():lobbyCard();}
async function openRoom(id){stopAnim();room=id;RV=null;paint();await pollRoom();}
async function pollRoom(){
  if(!room)return;
  const id=room;
  let v;try{v=await api('GET','api/fun/race/'+id);}catch(e){if(room===id){room=null;RV=null;paint();}return;}
  if(room!==id)return;
  RV=v;
  if(v.phase==='run'&&animId===v.id)return;
  if(v.phase==='run'&&animId===-v.id){setTimeout(pollRoom,1000);return;}
  if(v.phase==='done'&&!raceAt.has(v.id))raceAt.set(v.id,Date.now());
  paint();
}
function stopAnim(){if(animId>0)busy=false;animId=null;replayId=null;}
const lerpPos=(cp,t,tr)=>{
  if(tr&&tr.length){
    if(t<=tr[0][0])return tr[0][1];
    const last=tr[tr.length-1];if(t>=last[0])return last[1];
    let k=1;while(k<tr.length&&tr[k][0]<=t)k++;
    const [t0,p0]=tr[k-1],[t1,p1]=tr[k];
    return t1<=t0?p1:p0+((t-t0)/(t1-t0))*(p1-p0);
  }
  const K=cp.length;if(t<=0)return 0;if(t>=cp[K-1])return 1;let k=0;while(cp[k]<=t)k++;const a=k?cp[k-1]:0;return (k+(t-a)/(cp[k]-a))/K;
};
function trackW(){const tr=$('#fun-track'),g=tr?.querySelector('.ft-gate');return tr?tr.clientWidth-(g?.offsetWidth||80)-56:0;}
// 赛事票根：从跑道下沿吐出，前三盖名次章，阵亡/作废盖专属章
function raceTicket(v){
  const me=v.seats.find(s=>s.me);if(!me||!v.order)return '';
  const evs=v.events||[];
  if(v.voided){
    const ve=evs.find(e=>e.kind==='void');
    return `<div class="gout grc-out"><i class="gout-m"></i>${ticket({cls:'race',head:'<b>DOG RACE</b>',no:`No.${String(v.id).padStart(5,'0')}`,
      body:`<div class="gtk-big"><span>${avHtml(seatAv(me),seatE(me),'tk')}</span><em>${esc(seatN(me))}</em></div>${rows([['结果','比赛作废','dim'],['退费',`+${v.fee}🦴`,'up'],['事件',cleanTitle(ve?.title)||'意外中止'],['人数',`${v.seats.length} 人`]])}`,
      foot:when(v.endAt||v.startAt||now()),stamp:{c:'grey sm',t:'比赛<br>作废'},at:raceAt.get(v.id)||0})}</div>`;
  }
  if(me.out){
    return `<div class="gout grc-out"><i class="gout-m"></i>${ticket({cls:'race',head:'<b>DOG RACE</b>',no:`No.${String(v.id).padStart(5,'0')}`,
      body:`<div class="gtk-big"><span>${me.out.icon||'💨'}</span><em>${esc(seatN(me))}</em></div>${rows([['结果',`消失 · ${me.out.badge}`],['奖金','0','dim'],['人数',`${v.seats.length} 人`],['奖池',`${v.pot}🦴`]])}`,
      foot:when(v.endAt||v.startAt||now()),stamp:{c:'red sm',t:'中途<br>消失'},at:raceAt.get(v.id)||0})}</div>`;
  }
  const k=v.order.indexOf(me.dog);if(k<0)return '';
  const swEv=v.swept&&k===0?evs.find(e=>e.kind==='sweep'||isOutEv(e)):null;
  const st=swEv?{c:'k0 sm',t:'清场<br>独吞'}:k<3?{c:'k'+k,t:['冠军','亚军','季军'][k]}:{c:'grey sm',t:'再接<br>再厉'};
  const list=[['名次',`第 ${k+1} 名`],['奖金',me.win>0?`+${me.win}🦴`:'0','up'],...(swEv?[['战绩',cleanTitle(swEv.title)]]:[]),['人数',`${v.seats.length} 人`],['奖池',`${v.pot}🦴`]];
  return `<div class="gout grc-out"><i class="gout-m"></i>${ticket({cls:'race'+(k===0&&me.win>0?' gold':''),head:'<b>DOG RACE</b>',no:`No.${String(v.id).padStart(5,'0')}`,
    body:`<div class="gtk-big"><span>${avHtml(seatAv(me),seatE(me),'tk')}</span><em>${esc(seatN(me))}</em></div>${rows(list)}`,
    foot:when(v.endAt||v.startAt||now()),stamp:st,at:raceAt.get(v.id)||0})}</div>`;
}
function hasShieldNow(active,dog,t){
  let until=0;
  for(const e of active){
    if(e.actor===dog&&e.fx==='shield'){
      if(e.shielded)until=0;
      else until=Math.max(until,e.at+6800);
    }
  }
  return t<until;
}
function hasMirrorNow(active,dog,t){
  let until=0;
  for(const e of active){
    if(e.actor===dog&&e.fx==='mirror'){
      if(e.shielded)until=0;
      else until=Math.max(until,e.at+7200);
    }
  }
  return t<until;
}
function animate(v,customStart=null){
  const isReplay=customStart!=null;
  animId=v.id;busy=true;
  const dogs=Object.keys(v.plan).map(Number);
  const evs=(v.events||[]).slice().sort((a,b)=>a.at-b.at);
  const traps=Array.isArray(v.traps)?v.traps:[];
  const gates=v.ruleset==='royale'&&Array.isArray(v.gates)?v.gates:[];
  const lavaTr=v.ruleset==='royale'&&Array.isArray(v.lava)?v.lava:[];
  const bombLog=Array.isArray(v.bombLog)?v.bombLog:[];
  const boxesByDog=new Map();
  if(v.ruleset==='item'&&Array.isArray(v.boxes)){
    for(const b of v.boxes){
      if(!boxesByDog.has(b.dog))boxesByDog.set(b.dog,[]);
      boxesByDog.get(b.dog).push(b);
    }
  }
  const end=v.endAt&&v.startAt?Math.max(1200,v.endAt-v.startAt):Math.max(...dogs.map(d=>v.plan[d][v.plan[d].length-1]));
  const fin=new Set(), fired=new Set(), hitBoxes=new Set();
  const feedHistory=[];
  let lastLive='', lastStage='';
  const step=()=>{
    const tr=$('#fun-track');if(animId!==v.id)return;if(!tr||room!==v.id){busy=false;animId=null;replayId=null;return;}
    const W=trackW(),t=(isReplay?Date.now():now())-(isReplay?customStart:v.startAt),cnt=$('#fun-count');
    if(cnt){const s=t<0?(isReplay?'准备':String(Math.ceil(-t/1000))):t<550?'跑！':'';if(cnt.textContent!==s){cnt.textContent=s;cnt.classList.remove('pop');void cnt.offsetWidth;if(s)cnt.classList.add('pop');}}
    const clk=$('#fun-clock');
    if(clk){const sec=t<0?'0.0s':`${Math.min(end/1000,t/1000).toFixed(1)}s`;if(clk.textContent!==sec)clk.textContent=sec;}
    // 道具箱碰撞爆裂演出
    if(boxesByDog.size&&t>0){
      for(const [d,list] of boxesByDog){
        list.forEach((b,bi)=>{
          const k=`${d}-${bi}`;
          if(b.at>0&&t>=b.at&&!hitBoxes.has(k)){
            hitBoxes.add(k);
            const boxEl=$(`#fun-box-${d}-${bi}`);
            if(boxEl){boxEl.textContent=b.item||'✨';boxEl.classList.add('hit');}
          }
        });
      }
    }
    // 赛道实体陷阱显隐
    if(traps.length&&t>0){
      for(const tp of traps){
        const el=$(`#fun-trap-${tp.id}`);
        if(!el)continue;
        const vis=t>=tp.at&&(!tp.hitAt||t<tp.hitAt);
        if(el.hidden===vis)el.hidden=!vis;
      }
    }
    // 大逃杀死神红线预警与落刀
    let royaleWarn=false;
    if(gates.length&&t>0){
      gates.forEach((g,gi)=>{
        const el=$(`#fun-kg-${gi}`);
        const doneG=g.at>0&&t>=g.at;
        const warn=!doneG&&g.warnAt>0&&t>=g.warnAt;
        if(warn)royaleWarn=true;
        if(el){el.classList.toggle('warn',warn);el.classList.toggle('done',doneG);}
      });
    }
    // 2 人大逃杀滚烫岩浆激光墙
    if(lavaTr.length>1&&t>0){
      const lavaEl=$('#fun-lava');
      if(lavaEl){
        const lp=lerpPos(null,t,lavaTr);
        lavaEl.style.width=lp>0.01?`${Math.max(0,lp*W).toFixed(1)}px`:'0px';
      }
    }
    // 触发到达时刻的意外/道具/特性快讯、历史战报流与赛道氛围
    for(let i=0;i<evs.length;i++){
      const ev=evs[i];
      if(t>=ev.at&&!fired.has(i)){
        fired.add(i);
        const cls=eventCls(ev);
        const nw=$('#fun-news');
        if(nw){
          nw.hidden=false;
          nw.className='ft-news '+cls;
          nw.innerHTML=`<span class="ft-news-b">${esc(ev.title)}</span><span class="ft-news-t">${esc(ev.text)}</span>`;
          void nw.offsetWidth;nw.classList.add('pop');
        }
        feedHistory.push(ev);
        const fd=$('#fun-feed');
        if(fd&&feedHistory.length>1){
          const prev=feedHistory.slice(0,-1).slice(-3).reverse();
          fd.hidden=false;
          fd.innerHTML=prev.map(p=>`<div class="ft-feed-i ${eventCls(p)}"><span class="fev-t">${(p.at/1000).toFixed(1)}s</span><b>${esc(p.title)}</b><span>${esc(p.text)}</span></div>`).join('');
        }
        if(ev.kind==='sweep'||ev.kind==='ko'||ev.kind==='void'||ev.fx==='bomb'||ev.fx==='shuffle'||ev.fx==='drop'||ev.fx==='rewind'||ev.fx==='ufo'||ev.fx==='tornado'||ev.out){
          tr.classList.remove('shake');void tr.offsetWidth;tr.classList.add('shake');
          if(ev.kind==='sweep')tr.classList.add('frenzy-track');
          if(ev.kind==='void')tr.classList.add('void-track');
        }
      }
    }
    const active=evs.filter(e=>t>=e.at);
    const voidEv=active.find(e=>e.kind==='void');
    const activeBomb=bombLog.find(b=>t>=b.from&&t<b.to)||null;
    const pos=dogs.map(d=>{
      const koEv=active.find(e=>isOutEv(e)&&e.targets.includes(d));
      const effT=voidEv?Math.min(t,voidEv.at):koEv?Math.min(t,koEv.at):t;
      const p=lerpPos(v.plan[d],effT,v.tracks?.[d]);
      const prevP=effT>140?lerpPos(v.plan[d],effT-140,v.tracks?.[d]):0;
      const trArr=v.tracks?.[d];
      const finAt=trArr?.length?trArr[trArr.length-1][0]:v.plan[d][v.plan[d].length-1];
      return {d,p,prevP,T:finAt,koEv,effT};
    });
    const alivePos=pos.filter(x=>!x.koEv).sort((a,b)=>b.p-a.p);
    const leadP=alivePos[0]?.p||0;
    const closeBattle=alivePos.length>=2&&leadP>=0.72&&(alivePos[0].p-alivePos[1].p)<0.08;
    const lastAliveDog=alivePos.length>=2?alivePos[alivePos.length-1].d:-1;
    tr.classList.toggle('sprint-track',!voidEv&&t>0&&leadP>=0.76&&leadP<1);
    const stEl=$('#fun-stage');
    if(stEl){
      const midLbl=v.ruleset==='item'?'🎁 24神装乱斗':v.ruleset==='royale'?'☠️ 死神大逃杀':v.ruleset==='bomb'?'💣 炸弹甩锅':'🔥 中盘群戏';
      const stTxt=voidEv?'🚨 比赛中止':t<0?'🚦 准备发车':royaleWarn?'⚠️ 死神线警报！':leadP<0.28?'🏃 起步抢位':leadP<0.74?midLbl:closeBattle?'📸 贴身肉搏！':'⚡ 终极冲刺！';
      if(stTxt!==lastStage){lastStage=stTxt;stEl.textContent=stTxt;stEl.classList.toggle('hot',(leadP>=0.74||royaleWarn)&&!voidEv);}
    }

    for(const x of pos){
      const el=$('#fun-dog'+x.d);if(!el)continue;
      const eEl=$('#fun-e'+x.d), tagEl=$('#fun-tag'+x.d);
      el.style.transform=`translateX(${(x.p*W).toFixed(1)}px)`;
      const running=t>0&&x.p<1&&!x.koEv&&!voidEv;
      const reversing=running&&x.effT>180&&x.p<x.prevP-0.002;
      const koAge=x.koEv?t-x.koEv.at:0;
      const vanished=!!(x.koEv&&koAge>=680);
      const frenzyEv=active.find(e=>e.kind==='sweep'&&e.actor===x.d);
      const traitEv=[...active].reverse().find(e=>(e.kind==='trait'||e.trait)&&e.actor===x.d&&t-e.at<2400);
      const recent=[...active].reverse().find(e=>t-e.at<2400&&(e.actor===x.d||e.targets.includes(x.d)));
      const starOn=!!active.find(e=>e.fx==='star'&&e.actor===x.d&&t-e.at<2700);
      const ghostOn=!!active.find(e=>e.fx==='ghost'&&e.actor===x.d&&t-e.at<3000);
      const boostOn=!!active.find(e=>(e.kind==='boost'||e.fx==='boost'||e.fx==='magnet'||e.fx==='vampire'||e.fx==='chain')&&e.actor===x.d&&t-e.at<2200);
      const magnetOn=!!active.find(e=>(e.fx==='magnet'||e.fx==='chain')&&e.actor===x.d&&t-e.at<2200);
      const freezeOn=!!active.find(e=>e.fx==='freeze'&&e.targets.includes(x.d)&&t-e.at<2000);
      const bombOn=!!active.find(e=>(e.fx==='bomb'||e.fx==='tornado'||e.fx==='ufo')&&e.targets.includes(x.d)&&t-e.at<1850);
      const shrunkOn=!!active.find(e=>e.fx==='bolt'&&e.targets.includes(x.d)&&t-e.at<2300);
      const swapOn=!!active.find(e=>(e.fx==='swap'||e.fx==='shuffle'||e.fx==='rewind'||e.fx==='equalize')&&(e.actor===x.d||e.targets.includes(x.d))&&t-e.at<1400);
      const mirrorBlock=!!active.find(e=>e.fx==='mirror'&&e.shielded&&e.actor===x.d&&t-e.at<1600);
      const mirrorOn=hasMirrorNow(active,x.d,x.effT);
      const shieldBlock=!!active.find(e=>e.fx==='shield'&&e.shielded&&e.actor===x.d&&t-e.at<1600);
      const shieldOn=hasShieldNow(active,x.d,x.effT);
      const stumbOn=!!active.find(e=>((e.kind==='stumble'&&e.actor===x.d)||((e.kind==='clash'||e.fx==='stumble')&&e.targets.includes(x.d)))&&t-e.at<1750);
      const hasBomb=!!(activeBomb&&activeBomb.holder===x.d&&!x.koEv&&!voidEv);
      const inDanger=royaleWarn&&x.d===lastAliveDog&&!x.koEv&&!voidEv;

      el.classList.toggle('run',running);
      el.classList.toggle('ko',!!x.koEv);
      el.classList.toggle('vanished',vanished);
      el.classList.toggle('ko-fly',!!x.koEv&&x.koEv.fx==='fly');
      el.classList.toggle('ko-drop',!!x.koEv&&x.koEv.fx==='drop');
      el.classList.toggle('ko-flee',!!x.koEv&&x.koEv.fx==='flee');
      el.classList.toggle('ko-eaten',!!x.koEv&&(!x.koEv.fx||x.koEv.fx==='eaten'));
      el.classList.toggle('frenzy',!!frenzyEv&&!x.koEv);
      el.classList.toggle('trait-on',!!traitEv&&!x.koEv&&!voidEv);
      el.classList.toggle('star-on',starOn&&!x.koEv&&!voidEv);
      el.classList.toggle('ghost-on',ghostOn&&!x.koEv&&!voidEv);
      el.classList.toggle('has-bomb',hasBomb);
      el.classList.toggle('royale-danger',inDanger);
      el.classList.toggle('reverse',reversing);
      el.classList.toggle('boost',boostOn&&!frenzyEv&&!starOn&&!x.koEv&&!voidEv);
      el.classList.toggle('magnet',magnetOn&&!x.koEv&&!voidEv);
      el.classList.toggle('frozen',freezeOn&&!x.koEv&&!voidEv);
      el.classList.toggle('bombed',bombOn&&!x.koEv&&!voidEv);
      el.classList.toggle('shrunk',shrunkOn&&!x.koEv&&!voidEv);
      el.classList.toggle('swapped',swapOn&&!x.koEv&&!voidEv);
      el.classList.toggle('mirrored',(mirrorOn||mirrorBlock)&&!x.koEv&&!voidEv);
      el.classList.toggle('shielded',shieldOn&&!mirrorOn&&!x.koEv&&!voidEv);
      el.classList.toggle('shield-hit',(shieldBlock||mirrorBlock)&&!x.koEv&&!voidEv);
      el.classList.toggle('stumble',stumbOn&&!freezeOn&&!bombOn&&!x.koEv&&!voidEv);

      if(eEl){
        const seatObj=v.seats.find(z=>z.dog===x.d);
        const av=seatAv(seatObj);
        const wantMode=vanished?'ko':(av?'img':'em');
        const nextVal=vanished?(x.koEv.fx==='drop'&&x.koEv.icon?x.koEv.icon:'💨'):(av||seatE(seatObj));
        if(eEl.dataset.v!==`${wantMode}:${nextVal}`){
          eEl.dataset.v=`${wantMode}:${nextVal}`;
          eEl.classList.toggle('custom',wantMode==='img');
          if(wantMode==='img')eEl.innerHTML=`<img class="ft-av" src="${esc(av)}" alt="">`;
          else eEl.textContent=nextVal;
        }
      }
      if(tagEl){
        let txt='', cls='ft-tag';
        if(x.koEv){txt=vanished?`已消失·${x.koEv.badge||'淘汰'}`:(x.koEv.badge||'出局');cls+=' show ko';}
        else if(voidEv){txt=voidEv.badge||'作废';cls+=' show void';}
        else if(hasBomb){const rem=Math.max(0.1,(activeBomb.explodeAt-t)/1000).toFixed(1);txt=`💣 ${rem}s!`;cls+=' show hotbomb';}
        else if(inDanger){txt='⚠️ 危险！';cls+=' show ko';}
        else if(traitEv){const td=traitOf(traitEv.trait);txt=`${td?.emoji||'✨'} 特性·${td?.ability||traitEv.badge||'觉醒'}`;cls+=' show trait';}
        else if(frenzyEv){txt=cleanTitle(frenzyEv.title);cls+=' show frenzy';}
        else if(starOn){txt='🌈 无敌星';cls+=' show star';}
        else if(ghostOn){txt='👻 幽灵';cls+=' show swap';}
        else if(mirrorBlock){txt='🪞 弹反！';cls+=' show mirror';}
        else if(shieldBlock){txt='🛡️ 挡下！';cls+=' show shield';}
        else if(freezeOn){txt='🧊 冰冻';cls+=' show freeze';}
        else if(bombOn){txt='💥 挨炸';cls+=' show bomb';}
        else if(reversing){txt='↩️ 倒跑';cls+=' show reverse';}
        else if(swapOn){txt=recent?.fx==='rewind'?'⏱️ 倒流':recent?.fx==='equalize'?'⚖️ 拉齐':recent?.fx==='shuffle'?'🎲 洗牌':'🌀 换位';cls+=' show swap';}
        else if(shrunkOn){txt='⚡ 缩小';cls+=' show stumble';}
        else if(boostOn){txt=(recent?.item||'')+' 加速';cls+=' show boost';}
        else if(stumbOn){txt='💫 打滑';cls+=' show stumble';}
        else if(mirrorOn){txt='🪞 魔镜';cls+=' show mirror';}
        else if(shieldOn){txt='🛡️ 护盾';cls+=' show shield';}
        if(tagEl.textContent!==txt)tagEl.textContent=txt;
        if(tagEl.className!==cls)tagEl.className=cls;
      }
      if(!x.koEv&&!voidEv&&x.p>=1&&!fin.has(x.d)){
        fin.add(x.d);
        const k=v.order.indexOf(x.d),pl=$('#fun-pl'+x.d);
        if(pl&&k>=0){pl.textContent=k+1;pl.className='ft-pl on pin k'+k;}
      }
    }
    if(Date.now()-liveT>140){liveT=Date.now();
      const ord=pos.slice().sort((a,b)=>{
        if(!!a.koEv!==!!b.koEv)return a.koEv?1:-1;
        return (b.p>=1&&a.p>=1)?a.T-b.T:b.p-a.p;
      });
      const key=ord.map(x=>`${x.d}:${x.koEv?1:0}`).join();
      const lv=$('#fun-live');
      if(lv&&key!==lastLive){lastLive=key;lv.innerHTML=ord.map((x,k)=>{
        const s=v.seats.find(z=>z.dog===x.d);
        if(x.koEv)return `<span class="ftl ko ${s?.me?'mine':''}"><i>💨</i>${x.koEv.icon||'💨'} ${esc(s?.name||'')}</span>`;
        return `<span class="ftl ${s?.me?'mine':''} ${k===0?'lead':''}"><i>${k+1}</i>${avHtml(seatAv(s),seatE(s),'xs')} ${esc(s?.name||'')}</span>`;
      }).join('');}
    }
    if(t>end+450){
      busy=false;animId=-v.id;
      if(isReplay){replayId=null;paint();}
      else load().then(()=>pollRoom());
      return;
    }
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/* —— 水果机 —— */
let slBet=+lsGet('agy-fun-slbet','1')||1, reels=[4,4,4], lastHit=null, slFresh=null;
// 小票从流水重建：「水果机 🐾🦴🍖」+ 净输赢 n，倍数按图案算回来，押注 = n/(倍数-1) 或 −n
function slotTks(){
  const S=D.cfg.SYM,out=[];
  for(const x of D.log||[]){
    if(typeof x.what!=='string'||!x.what.startsWith('水果机 '))continue;
    const s=[...x.what.slice(4).trim()].map(e=>S.findIndex(y=>y[0]===e));
    if(s.length!==3||s.some(i=>i<0))continue;
    const [a,b,c]=s,three=a===b&&b===c;
    const m=three?S[a][2]:(a===b||a===c)?S[a][3]:b===c?S[b][3]:0;
    const n=+x.n||0,bet=m>1?Math.round(n/(m-1)):Math.max(0,-n);
    out.push({s,ts:x.ts,m,bet,win:m*bet,three:three&&m>0});
    if(out.length>=3)break;
  }
  return out;
}
function slotTicket(t,k){
  const S=D.cfg.SYM,sy=t.s.map(i=>S[i][0]).join(''),res=t.win>0?`+${t.win}🦴`:'未中';
  return ticket({cls:`slot ${t.three?'gold':''} ${k?'old':''}`,sty:k?`--k:${k}`:'',fun:k?'tk':'',
    head:'<b>DOG SLOTS</b>',no:`No.${String(t.ts).slice(-6)}`,
    sum:`<span class="gtk-sy">${sy}</span><b class="${t.win>0?'up':''}">${res}</b><span>${when(t.ts).slice(6,11)}</span>`,
    body:`<div class="gtk-big sy">${sy}</div>${rows([['押注',`${t.bet}🦴`],['倍数',t.m?`×${t.m}`:'—'],['派彩',res,t.win>0?'up':'dim']])}`,
    foot:when(t.ts),stamp:t.win>0?{c:'red',t:'中'}:null,at:!k&&slFresh&&slFresh.ts===t.ts?slFresh.at:0});
}
let rankTab='wins';
const boostPending=new Set();
function rankSlip(){
  const peach=rankTab==='peach', loss=rankTab==='losses';
  const list=peach?D.slotBoost.leaders:D.slotRanks[rankTab];
  const amount=n=>peach?`${n}<small>次</small>`:`${n>0?'+':''}${n}<small>🦴</small>`;
  return `<section class="peach-slip" data-board="${rankTab}" aria-label="水果机排行榜">
    <header><b>水果机排行</b><span aria-hidden="true">★</span></header>
    <div class="rank-switch" role="group" aria-label="切换排行榜">${[['wins','净赢'],['losses','净输'],['peach','卖屁股']].map(([v,label])=>`<button data-fun="rank:${v}" aria-pressed="${rankTab===v}">${label}</button>`).join('')}</div>
    <ol>${list.map((u,i)=>`<li><i>${p2(i+1)}</i><span>${esc(u.name)}</span><strong>${!peach&&u.net==null?'未上机':amount(peach?u.uses:u.net)}</strong></li>`).join('')}</ol>
    ${list.length?'':`<p>${peach?'还没人上榜':loss?'暂无净输玩家':'暂无净赢玩家'}</p>`}
    <footer>${peach?'我的次数':'我的净输赢'}<strong>${amount(peach?D.slotBoost.uses:D.slotRanks.mine)}</strong></footer></section>`;
}
const boostOdds=b=>`本把胜率约 ${(b.chance*100).toFixed(1)}% · 含未中时 25% 的免费重摇机会`;
function slotsCard(){
  const S=D.cfg.SYM;
  const three=S.map(([s,,m3])=>`<div class="fpay-r"><span>${s}${s}${s}</span><b>×${m3}</b></div>`).reverse().join('');
  const two=S.filter(x=>x[3]).map(([s,,,m2])=>`<div class="fpay-r"><span>${s}${s}</span><b>×${m2}</b></div>`).reverse().join('');
  return `<section class="card glass fsl"><div class="gsl">
    <div class="gsl-m">
      <div class="fcab" id="fun-cab">
        <div class="fcab-top"><span class="fcab-lg" role="status">DOG SLOTS</span></div>
        <div class="fcab-lights">${'<i></i>'.repeat(11)}</div>
        <div class="freels">${reels.map((s,i)=>`<div class="freel ${lastHit&&lastHit.includes(i)?'hit':''}"><div class="fstrip" id="fun-r${i}"><div>${S[s][0]}</div></div></div>`).join('')}<div class="fline"></div></div>
        <div class="fcab-ctl"><div class="stake-line"><span>押注</span>${chips(D.cfg.SLOT_BETS,slBet,'slbet',busy)}</div>
          <div class="lever-line"><button class="peach-key" data-fun="slotboost" ${busy?'disabled':''} data-ready="${D.slotBoost.ready}"><span aria-hidden="true">🍑</span><span class="peach-label">${D.slotBoost.ready?'下把已加运':'卖屁股'}</span><i aria-hidden="true"></i></button>
          <button class="fpull" data-fun="pull" ${busy?'disabled':''}>拉！</button></div>
          <small class="peach-odds" ${D.slotBoost.ready?'':'hidden'}>${boostOdds(D.slotBoost)}</small></div>
      </div>
      <div class="gout gsl-out"><i class="gout-m"></i>${slotTks().map(slotTicket).join('')}</div>
    </div>
    <aside class="slot-side">${rankSlip()}
    <div class="fpay"><div class="fpay-c">${three}</div><div class="fpay-c two">${two}</div></div></aside>
  </div></section>`;
}
async function pull(){
  if(busy)return;busy=true;lastHit=null;
  document.querySelectorAll('.fsl button').forEach(b=>b.disabled=true);
  document.querySelectorAll('.freel.hit').forEach(x=>x.classList.remove('hit'));
  await Promise.all(boostPending);
  let r;try{r=await api('POST','api/fun/slots',{bet:slBet});}catch(e){busy=false;oops(e);load().then(paint);return;}
  const S=D.cfg.SYM,cab=$('#fun-cab');cab?.classList.remove('jack','win');cab?.classList.add('go');
  const H=$('.freel')?.clientHeight||100;
  r.reels.forEach((s,i)=>{
    const el=$('#fun-r'+i);if(!el)return;const n=18+i*7,cells=[reels[i]];for(let k=0;k<n;k++)cells.push(Math.floor(Math.random()*S.length));cells.push(s);
    el.style.transition='none';el.style.transform='translateY(0)';el.innerHTML=cells.map(c=>`<div>${S[c][0]}</div>`).join('');
    void el.offsetHeight;el.style.transition=`transform ${1.1+i*.45}s cubic-bezier(.3,.1,.2,1.04)`;el.style.transform=`translateY(${-(cells.length-1)*H}px)`;
  });
  await new Promise(x=>setTimeout(x,1100+2*450+150));
  reels=r.reels;busy=false;
  const [a,b,c]=r.reels;
  lastHit=r.three?[0,1,2]:r.win?(a===b?[0,1]:a===c?[0,2]:[1,2]):null;
  await load();
  const t=slotTks()[0];if(t)slFresh={ts:t.ts,at:Date.now()};
  render();
  const cab2=$('#fun-cab');
  if(r.three){cab2?.classList.add('jack');confetti(PRINT);}
  else if(r.win)cab2?.classList.add('win');
}

/* —— 彩票 —— */
let pick=[0,0], spPick=0, mult=+lsGet('agy-fun-mult','1')||1, ltFresh=null, drawFresh=null;
const RECENT=10*60e3, ROLL=[900,1600,2300];
let rollAt=0, rollLabel='', rollT=0;
const cdText=()=>{const s=Math.max(0,Math.round((D.lotto.endsAt-now())/1000));return `${p2(Math.floor(s/60))}:${p2(s%60)}`;};
const dial=(k,d,cls='')=>`<div class="fdial ${cls}"><button type="button" data-fun="dial:${k}:1" aria-label="加一">${ic('chev')}</button><span>${d}</span><button type="button" data-fun="dial:${k}:-1" aria-label="减一">${ic('chev')}</button></div>`;
const balls=(nums,sp,hit)=>`<span class="fballs">${nums.map((d,i)=>`<b class="${hit&&hit[i]===d?'hit':''}">${d}</b>`).join('')}<b class="sp">${sp}</b></span>`;
// 最近一期开奖：本人第一次看到它的时间存本地，十分钟内且本期还没买 → 「我的彩票」显示上期盖好章的票
const recent=h=>h&&lsGet('agy-fun-drawn','')===h.label&&Date.now()-(+lsGet('agy-fun-drawnAt','0')||0)<RECENT;
function rollTick(){
  const e=Date.now()-rollAt;
  document.querySelectorAll('.glt-ball[data-v]').forEach((b,i)=>{
    const stop=ROLL[Math.min(i,2)];
    if(e<stop){b.textContent=Math.floor(Math.random()*10);b.classList.add('roll');}
    else if(b.classList.contains('roll')){b.textContent=b.dataset.v;b.classList.remove('roll');b.classList.add('set');}
  });
  const hint=document.getElementById('lotto-reveal');
  if(hint && e>=ROLL[1])hint.textContent=hint.dataset.close==='1'?'前两位全中，等最后一球！':'最后一球，揭特码！';
  if(e>ROLL[2]+80){clearInterval(rollT);rollT=0;paint();}
}
function startRoll(h){
  rollAt=Date.now();rollLabel=h.label;
  if(!rollT)rollT=setInterval(rollTick,70);
  if(h.mine.some(t=>t.hits===2&&(h.rules!==2||t.spHit)&&t.win>0))confetti(ROLL[2]+300);
}
const rolling=h=>!reduced()&&rollLabel===h.label&&Date.now()-rollAt<ROLL[2];
function lotTicket(t,i,label,h){
  const C=D.cfg,res=h?h.res:null,hit=res?t.nums.map((d,k)=>d===res[k]):[];
  const won=!!(res&&t.win>0),gold=won&&t.hits===2&&(h.rules!==2||t.spHit);
  const stamp=res?(won?{c:'red',t:`中<small>+${t.win}🦴</small>`}:{c:'grey',t:t.hits?'中一位 · 无奖':'未中'}):null;
  const sAt=res&&rollLabel===h.label?rollAt+ROLL[2]+250:0;
  return ticket({cls:`lt ${gold?'gold':''} ${res&&!won?'void':''}`,head:'<b>大锅饭</b>',no:esc(label),
    body:`<div class="gtk-num">${t.nums.map((d,k)=>`<b class="${hit[k]?'hit':''}">${d}</b>`).join('')}<i>+</i><b class="sp ${res&&t.spHit?'hit':''}">${t.sp}</b></div>
      <div class="gtk-mx"><span>×${t.mult}</span><span>${C.TICKET*t.mult}🦴</span></div>`,
    foot:res&&h.rules===2?(gold?'🐕 狗哥开金库！':t.hits+Number(t.spHit)===2?'🍖 叼走一块肉':t.spHit?'🐾 狗哥认得你':t.nums[0]===res[1]&&t.nums[1]===res[0]?'🐕 前两个站反了。':'🐕 下期再会！'):`No.${esc(String(label).replace(/\D/g,''))}${p2(i+1)}`,stamp,
    at:!res&&!i&&ltFresh&&ltFresh.n===D.lotto.mineCount?ltFresh.at:0,sAt:sAt||(res?1:0)});
}
function lottoCard(){
  const L=D.lotto,C=D.cfg,left=C.TICKETS-L.mineCount,h=L.hist[0];
  if(h&&drawFresh===h.label){drawFresh=null;if(recent(h)&&!reduced())startRoll(h);}
  // 买票
  const buy=`<div class="glt-buy"><div class="fticket">
    <div class="flt-top"><div class="flt-tt"><b>大锅饭彩票</b><span>第 ${esc(L.label)} 期</span></div><span class="flt-left">${L.mineCount}/${C.TICKETS}</span></div>
    <div class="fdials">${pick.map((d,i)=>dial(i,d)).join('')}<span class="fplus">+</span>${dial('s',spPick,'sp')}</div>
    <div class="flt-mult">${C.LOT_MULTS.map(m=>`<button type="button" class="fmult" data-fun="mult:${m}" aria-pressed="${mult===m}">×${m}</button>`).join('')}</div>
    <div class="flt-act"><button class="btn" data-fun="rand">${ic('refresh')}机选</button><button class="btn primary" data-fun="buy" ${left>0?'':'disabled'}>买一注 · ${C.TICKET*mult}🦴</button></div>
    <div class="fperf"></div>
    <div class="flt-pay"><div><span>三位全中</span><b>分全池</b></div><div><span>任意两位</span><b>${C.SECOND_PRIZE}🦴/倍</b></div><div><span class="spc">只中特码</span><b>${C.SP_BACK}🦴/倍</b></div></div>
  </div></div>`;
  // 等待开奖
  const roll=h&&rolling(h);
  const ball=(d,k,sp)=>`<b class="glt-ball ${sp?'sp':''} ${roll?'roll':''}" ${roll?`data-v="${d}"`:''}>${roll?'?':d}</b>`;
  const draw=`<div class="glt-pn glt-dr">
    <div class="glt-hd"><b>等待开奖</b><span class="glt-iss">${esc(L.label)}</span></div>
    <div class="glt-cd" id="fun-cd">${cdText()}</div>
    <div class="glt-st"><div><span>奖池</span><b>${L.pot}<i>🦴</i></b></div><div><span>本期</span><b>${L.count}<i>注</i></b></div>${L.carry>C.SEED?`<div><span>滚存</span><b>${L.carry}<i>🦴</i></b></div>`:''}</div>
    ${h?`<div class="glt-last"><span class="glt-iss">${esc(h.label)}</span><span class="glt-bs">${h.res.map((d,k)=>ball(d,k)).join('')}<i>+</i>${ball(h.sp,2,1)}</span></div>`:''}
    ${D.admin?`<button class="btn sm ghost glt-adm" data-fun="drawlot">${ic('play')}现在开奖</button>`:''}
  </div>`;
  // 我的彩票：本期的；本期还没买、上期刚开过 → 上期的（盖章）
  const mine=L.tickets.filter(t=>t.me);
  const showLast=!mine.length&&recent(h)&&h.mine.length;
  const list=showLast&&roll?[]:showLast?h.mine.map((t,i)=>lotTicket(t,i,h.label,h)):mine.map((t,i)=>lotTicket(t,i,L.label,null));
  const my=`<div class="glt-pn glt-my">
    <div class="glt-hd"><b>我的彩票</b><span class="chip ${showLast&&h.myWin>0?'good':''}">${showLast&&roll?'开奖中':showLast?(h.myWin>0?`+${h.myWin}🦴`:esc(h.label)):`${L.mineCount}/${C.TICKETS}`}</span></div>
    <div class="glt-tks">${roll&&showLast?`<div id="lotto-reveal" data-close="${h.mine.some(t=>t.hits===2)?1:0}">摇号中…</div>`:list.join('')||`<div class="glt-none">🎟️</div>`}</div>
  </div>`;
  const tks=L.tickets.length?`<div class="glt-pn glt-bets"><div class="glt-hd"><b>本期投注</b><span class="chip">${L.count}</span></div><div class="flt-bets">${L.tickets.map(t=>`<div class="flt-bet ${t.me?'mine':''}"><span class="flt-u">${esc(t.name)}</span>${balls(t.nums,t.sp)}<span class="flt-x">×${t.mult}</span></div>`).join('')}</div></div>`:'';
  const hist=L.hist.length?`<div class="glt-pn glt-hist"><div class="glt-hd"><b>往期</b></div><div class="flt-hist">${L.hist.filter(x=>!roll||x!==h).map(x=>`<div class="flt-h"><span class="glt-iss">${esc(x.label)}</span>${balls(x.res,x.sp)}<span class="faint">${x.pot}🦴</span><span class="faint" title="${esc((x.winners||[]).join('、'))}">${x.nTop?`头奖 ${x.nTop} 注`:'滚存'}</span><b class="${x.myWin?'up':'faint'}">${x.myWin?'+'+x.myWin:x.mine.length?'未中':'—'}</b></div>`).join('')}</div></div>`:'';
  return `<section class="card glass glt"><div class="glt-g">${buy}${draw}${my}${tks}${hist}</div></section>`;
}
// 开奖：记住看过的最新一期和第一次看到的时间；之前看过别的期 → 这期要滚号
function checkDraw(){
  const h=D?.lotto?.hist?.[0];if(!h)return;
  const seen=lsGet('agy-fun-drawn','');
  if(seen===h.label)return;
  lsSet('agy-fun-drawn',h.label);lsSet('agy-fun-drawnAt',String(Date.now()));
  if(seen)drawFresh=h.label;
}

/* —— 入口 —— */
window.funTab=()=>{
  sseOpen();
  if(!D){load().then(paint);return `<div class="fun-root"></div><section class="card glass"><div class="fempty">🦴</div></section>`;}
  try{if(!['race','slots','lotto','wealth'].includes(tab))tab='race';
    return `<div class="fun-root"></div>`+wallet()+seg()+({race:raceCard,slots:slotsCard,lotto:lottoCard,wealth:wealthCard}[tab]())+logCard();}
  catch(e){console.error(e);return `<section class="card glass"><div class="mono faint">${esc(e&&e.stack||e)}</div></section>`;}
};

document.addEventListener('click',async e=>{
  const el=e.target.closest('[data-fun]');if(!el||el.disabled)return;
  const [a,x,y]=el.dataset.fun.split(':');
  if(a==='tk'){el.classList.toggle('open');return;}
  if(a==='borrow'){if(await act('borrow',{n:+x}))toast(`狗哥借你 ${x}🦴`);paint();}
  else if(a==='repay'){const r=await act('repay');if(r)toast(r.left?`还了 ${r.paid}🦴，还欠 ${r.left}🦴`:`债清了 · 还了 ${r.paid}🦴`);paint();}
  else if(a==='g4a'){const r=await act('g4a',{n:+x});if(r)toast(`G4A +${x} 次 · 剩 ${r.argon} 次`);paint();}
  else if(a==='vip'){const r=await act('vip-redeem',{count:+x});if(r)toast(`VIP 节点 +${x} 次 · 剩 ${r.vipQuota} 次`);paint();}
  else if(a==='inf'){await act('inf');paint();}
  else if(a==='lobby'){stopAnim();room=null;RV=null;await load();paint();}
  else if(a==='stopreplay'){stopAnim();paint();}
  else if(busy)return;
  else if(a==='replay'){if(RV&&RV.id===+x){stopAnim();replayId=RV.id;render();}}
  else if(a==='fee'){P.fee=+x;lsSet('agy-fun-fee',x);paint();}
  else if(a==='create'){const r=await act('race',{ruleset:P.ruleset,size:P.size,mode:P.mode,fee:P.fee});if(r)openRoom(r.id);else paint();}
  else if(a==='join'){const r=await act(`race/${x}/join`);if(r)openRoom(+x);else paint();}
  else if(a==='open')openRoom(+x);
  else if(a==='petnew'){openPetModal(null);}
  else if(a==='petedit'){const p=(D.pets||[]).find(z=>z.id===+x);if(p)openPetModal(p);}
  else if(a==='petguide'){openPetGuide();}
  else if(a==='pick'){const id=+x;if(await act(`race/${id}/dog`,{dog:+y}))pollRoom();}
  else if(a==='pickpet'){const id=+x;if(await act(`race/${id}/pet`,{petId:+y}))pollRoom();}
  else if(a==='leave'){if(await act(`race/${x}/leave`)!==null){room=null;RV=null;}paint();}
  else if(a==='ready'){await act(`race/${x}/ready`);pollRoom();}
  else if(a==='slbet'){slBet=+x;lsSet('agy-fun-slbet',x);paint();}
  else if(a==='rank'){rankTab=x;paint();document.querySelector(`.rank-switch [aria-pressed="true"]`)?.focus({preventScroll:true});}
  else if(a==='slotboost'){
    const request=api('POST','api/fun/slots/boost',{}).then(state=>{
      
      const boost=D.slotBoost;
      boost.ready=true;
      boost.uses=Math.max(boost.uses,state.uses);
      const cab=$('#fun-cab');
      if(!cab)return;
      const key=cab.querySelector('.peach-key');
      key.dataset.ready='true';
      key.querySelector('.peach-label').textContent='下把已加运';
      const odds=cab.querySelector('.peach-odds');
      odds.hidden=false;
      odds.textContent=boostOdds(boost);

    }).catch(oops);
    boostPending.add(request);
    request.finally(()=>boostPending.delete(request));
  }
  else if(a==='pull')pull();
  else if(a==='dial'){if(x==='s')spPick=(spPick+(+y)+10)%10;else pick[+x]=(pick[+x]+(+y)+10)%10;paint();}
  else if(a==='rand'){pick=pick.map(()=>Math.floor(Math.random()*10));spPick=Math.floor(Math.random()*10);paint();}
  else if(a==='mult'){mult=+x;lsSet('agy-fun-mult',x);paint();}
  else if(a==='buy'){if(await act('lotto/buy',{nums:pick,sp:spPick,mult}))ltFresh={n:D.lotto.mineCount,at:Date.now()};paint();}
  else if(a==='drawlot'){await act('lotto/draw');paint();}
});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('#fun-pet-modal')){closePetModal();return;}
  const el=e.target.closest?.('[data-fun=tk],[data-fun^="petedit:"]');
  if(el&&(e.key==='Enter'||e.key===' ')){e.preventDefault();el.click();}
});
document.addEventListener('change',e=>{
  const t=e.target;
  if(t.name==='ledgerTab'){ledgerTab=t.value;paint();document.querySelector('input[name=ledgerTab]:checked')?.focus({preventScroll:true});return;}
  if(t.name==='funRuleset'){P.ruleset=VALID_RS.includes(t.value)?t.value:'classic';lsSet('agy-fun-ruleset',P.ruleset);paint();return;}
  if(t.name==='funSize'){P.size=+t.value;lsSet('agy-fun-size',t.value);paint();return;}
  if(t.name==='funMode'){P.mode=t.value;lsSet('agy-fun-mode',t.value);return;}
  if(t.name!=='funTab')return;
  if(busy&&!(animId>0)){t.checked=false;const c=document.querySelector(`input[name=funTab][value=${tab}]`);if(c)c.checked=true;return;}
  stopAnim();
  tab=t.value;lsSet('agy-fun-tab3',tab);paint();
});

/* —— 实时推送：收到就防抖拉一次；断线 EventSource 自己重连，彻底断了这边再开 —— */
let es=null, esAt=0, deb=0;
function sseOpen(){
  if(es||typeof EventSource==='undefined'||Date.now()-esAt<3000)return;
  esAt=Date.now();
  try{es=new EventSource('api/fun/stream');}catch(e){es=null;return;}
  es.onmessage=ev=>{let m;try{m=JSON.parse(ev.data);}catch(e){return;}
    if(m.hello&&Date.now()-loadedAt<1500)return;
    if(m.news&&onPage())for(const n of m.news)if(n.src==='dc'&&D?.myRace!==n.id)dcToast(n);
    if(D&&!m.races&&!m.hello&&m.v===D.v)return;
    kick();};
  es.onerror=()=>{if(es&&es.readyState===2){es.close();es=null;}};
}
// Discord 上有人开了赛狗：右下角提示，点「去看看」打开那个房间
function dcToast(n){const t=document.createElement('div');t.className='toast act';
  t.innerHTML=`${ic('check')}${esc(n.host||'有人')} 在 Discord 开了一场赛狗<button class="btn sm primary">去看看</button>`;
  const bye=()=>{t.style.transition='opacity .3s';t.style.opacity='0';setTimeout(()=>t.remove(),300);};
  t.querySelector('button').addEventListener('click',()=>{bye();if(tab!=='race'){tab='race';lsSet('agy-fun-tab3',tab);}openRoom(n.id);});
  $('#toasts')?.append(t);setTimeout(bye,10000);}
function sseClose(){if(es){es.close();es=null;}}
function kick(){clearTimeout(deb);deb=setTimeout(async()=>{if(!onPage())return;await load();if(room&&tab==='race')await pollRoom();else paint();},180);}
// 每秒：欠款跳动、彩票倒计时、连接看护；60 秒兜底刷新一次
let tick=0;
setInterval(()=>{
  if(!onPage()){sseClose();return;}
  sseOpen();
  if(!D||document.visibilityState!=='visible')return;tick++;
  const ow=$('#fun-owed');if(ow)ow.textContent=owedNow(D.wallet).toFixed(2);
  const cd=$('#fun-cd');if(cd)cd.textContent=cdText();
  if(tick%60===0&&!busy)kick();
},1000);
document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&onPage()&&D)kick();});
})();
