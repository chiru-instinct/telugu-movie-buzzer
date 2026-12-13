const IMG='https://image.tmdb.org/t/p/w185';
let RTOK=false,FV=-1,FT0=0;
let Q=[],TITLES=[],S=null,QM={},ME=null,POLL=null,LASTV=-1,CD=null;
const $=s=>document.querySelector(s),app=$('#app');
// Fire on touch-down; keyboard activation and browsers without Pointer Events use click.
// A new buzzer may open moments after a wrong answer, so don't debounce across states.
function tap(sel,fn){
  const el=$(sel);if(!el)return;
  const pointer=typeof PointerEvent!=='undefined';
  if(pointer)el.onpointerdown=e=>{if(e.isPrimary&&e.button===0&&!el.disabled)fn()};
  el.onclick=e=>{if((!pointer||e.detail===0)&&!el.disabled)fn()};
}
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const norm=s=>(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const YMIN=1950,YMAX=2026;
const ENGLISH_RECENT='ttb-english-recent-v1';
function recentEnglish(){
  try{const ids=JSON.parse(localStorage.getItem(ENGLISH_RECENT)||'[]');return Array.isArray(ids)?ids.filter(x=>typeof x==='string'&&/^[a-f0-9]{16}$/.test(x)).slice(-24):[]}catch{return[]}
}
function rememberEnglish(id){
  if(typeof id!=='string'||!/^[a-f0-9]{16}$/.test(id))return;
  const ids=recentEnglish();if(ids.at(-1)===id)return;
  try{localStorage.setItem(ENGLISH_RECENT,JSON.stringify([...ids.filter(x=>x!==id),id].slice(-24)))}catch{}
}
const NT=new Map();
const IMGF='https://image.tmdb.org/t/p/h632';
let MODE='movie',ACT={},ACTN=[];
const MODES={movie:{ic:'🎬',name:'Guess the Movie',d:'4 actors, name the film'},blur:{ic:'🌫️',name:'Blurred Face',d:'Photo clears slowly, name the star'},english:{ic:'🔤',name:'English Title',d:'English meaning, name the Telugu film'},song:{ic:'🎵',name:'Guess the Song',d:'30 second clip, name the film'},stopwatch:{ic:'⏱️',name:'Stopwatch Guess',d:'Hidden timer stops at random, guess the time'}};
const isFace=m=>m==='blur'||m==='crop'; // normalized -> display title
async function init(){
  Q=window.QUESTIONS;
  TITLES=window.TITLES||[];
  for(const{t,y}of TITLES){const n=norm(t);if(!NT.has(n))NT.set(n,{t,y})}
  for(const q of Q){QM[q.id]=q;for(const a of q.actors)if(a.photo&&!ACT[a.name]){ACT[a.name]=a.photo;ACTN.push(a.name)}}

  const path=location.pathname.replace(/\/+$/,'').toLowerCase();
  const pm=path.match(/^\/r\/([a-z]{4})$/);
  const h=(pm?pm[1]:(location.hash||'')).replace(/[^A-Za-z]/g,'').toUpperCase();
  const sv=JSON.parse(localStorage.getItem('ttb')||'null');
  const nm_=path.match(/^\/new\/(movie|blur|english|song|stopwatch)$/);
  if(nm_){home('',nm_[1]);return}
  if(path==='/home'||path==='/new'){home('');return}
  if(sv&&(!h||h===sv.code)){ME=sv;start()}else home(h);
}
function suggest(q){
  const n=norm(q);if(!n)return[];
  if(S&&isFace(S.mode)){const pre=[],sub=[];for(const t of ACTN){const m=norm(t);if(m.startsWith(n)||m.split(' ').some(w=>w.startsWith(n)))pre.push({t,y:''});else if(m.includes(n))sub.push({t,y:''});}return[...pre,...sub].slice(0,8)}
  const pre=[],sub=[];
  for(const{t,y}of TITLES){
    const m=norm(t);
    if(m.startsWith(n))pre.push({t,y});
    else if(m.includes(n))sub.push({t,y});
    if(pre.length>=8)break;
  }
  return[...pre,...sub].slice(0,8);
}

const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
async function api(body,ms){
  const c=typeof AbortController!=='undefined'?new AbortController():null;
  const t=c?setTimeout(()=>{try{c.abort()}catch(e){}},ms||7000):null;
  try{
    const o={method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)};
    if(c)o.signal=c.signal;
    const r=await fetch('/api/room',o);
    const j=await r.json().catch(()=>({error:'Bad response'}));
    if(!r.ok)return{error:j.error||'Error',status:r.status};return j;
  }catch(e){return{error:'No connection',net:true}}
  finally{if(t)clearTimeout(t)}
}
function goHome(){stop();S=null;ME=null;localStorage.removeItem('ttb');history.pushState(null,'','/home');home('')}
addEventListener('popstate',()=>{const p=location.pathname.replace(/\/+$/,'').toLowerCase(),m=p.match(/^\/new\/(movie|blur|english|song|stopwatch)$/);if(m||p==='/home'||p==='/new'){stop();S=null;ME=null;localStorage.removeItem('ttb');home('',m?m[1]:null)}});
function home(prefill,mode){
  stop();S=null;ME=null;localStorage.removeItem('ttb');
  if(mode&&!MODES[mode])mode=null;
  if(mode)MODE=mode;
  const top=mode?`<p class="msg"><a href="/home" id="bk" style="color:inherit">&larr; All games</a></p>
  <div class="gg"><button class="gt sel" disabled><span>${MODES[mode].ic}</span><b>${MODES[mode].name}</b><small>${MODES[mode].d}</small></button></div>`
  :`<div class="gg">${Object.keys(MODES).map(k=>`<button class="gt" data-m="${k}"><span>${MODES[k].ic}</span><b>${MODES[k].name}</b><small>${MODES[k].d}</small></button>`).join('')}</div>
  <p class="msg">Pick a game to create a room.</p>`;
  const create=mode?`<label>Your name</label><input id="nm" maxlength="20" placeholder="Your name" value="${esc(localStorage.getItem('ttbname')||'')}">
  <div class="card"><label>First to (points)</label><input id="goal" type="number" value="5" min="1" max="20">
  ${mode==='movie'||mode==='english'?`<label>${mode==='english'?'Title years (from - to)':'Movie years (from - to)'}</label><div style="display:flex;gap:8px"><input id="yf" type="number" value="${YMIN}" min="${YMIN}" max="${YMAX}"><input id="yt" type="number" value="${YMAX}" min="${YMIN}" max="${YMAX}"></div><p class="small" style="margin:6px 0 0">${mode==='english'?'Only films released in your range appear. Play again uses clues that are new to this room.':'Movies from the pool, in the range you pick.'}</p>`:''}
  <button class="big" id="cr">Create room</button></div>`
  :`<label>Your name</label><input id="nm" maxlength="20" placeholder="Your name" value="${esc(localStorage.getItem('ttbname')||'')}">`;
  app.innerHTML=top+`
  <p class="msg">${MODE==='stopwatch'?'Play solo or with up to 6 players, each on their own device. The host starts a hidden timer and the closest guess wins the point.':'Play solo or with up to 6 players, each on their own device. First to buzz types the answer.'}</p>
  `+create+`
  <div class="card"><label>Room code</label><input id="cd" maxlength="4" placeholder="ABCD" value="${esc(prefill||'')}" autocapitalize="characters" style="text-transform:uppercase;letter-spacing:6px;text-align:center">
  <button class="big alt" id="jn">Join room</button></div>
  <p class="msg err" id="err"></p>
  <p class="small">${Q.length} Telugu movies, ${TITLES.length} titles in suggestions. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  const nm=()=>{const v=$('#nm').value.trim();localStorage.setItem('ttbname',v);return v};
  const cr=$('#cr'),jn=$('#jn');let pending=false;
  async function enter(body){
    if(pending)return;pending=true;jn.disabled=true;if(cr)cr.disabled=true;$('#err').textContent='';
    const j=await api(body);
    if(!jn.isConnected)return;
    if(j.error){pending=false;jn.disabled=false;if(cr)cr.disabled=false;$('#err').textContent=j.error;return}
    ME={code:j.state.code,pid:j.pid};save();history.pushState(null,'','/r/'+ME.code);start();
  }
  if(cr)cr.onclick=()=>enter({action:'create',multiplayer:true,buzzWindows:true,mode:MODE,englishRecent:MODE==='english'?recentEnglish():undefined,name:nm()||'Player 1',goal:$('#goal').value,yf:$('#yf')?$('#yf').value:YMIN,yt:$('#yt')?$('#yt').value:YMAX});
  jn.onclick=()=>enter({action:'join',code:$('#cd').value,name:nm()});
  document.querySelectorAll('.gt[data-m]').forEach(b=>b.onclick=()=>{history.pushState(null,'','/new/'+b.dataset.m);home('',b.dataset.m)});
  if($('#bk'))$('#bk').onclick=e=>{e.preventDefault();history.pushState(null,'','/home');home('')};
  if(prefill)$('#nm').focus();
}
const save=()=>localStorage.setItem('ttb',JSON.stringify(ME));
function stop(){POLLGEN++;closeRt();clearTimeout(POLL);POLL=null;clearTimeout(TO);clearInterval(CD);CD=null}
function closeRt(){RTGEN++;RTOK=false;clearTimeout(RTT);if(ES){try{ES.close()}catch(e){}ES=null}}
// Realtime push (Firebase Realtime Database): the server writes every room change, all players stream it.
// Polling is the safety net and it must never stop, so every path through poll() reschedules it.
let ES=null,TO=null,POLLGEN=0,RTL=0,RTT=null,RTGEN=0,POLLSEQ=0;
// Firebase drops any key whose value is null, so a pushed room state arrives without them.
// Restore them before rendering, whichever path the state came down.
function normState(st){
  if(!st)return st;
  for(const k of['buzzer','ev','qid','reveal'])if(st[k]===undefined)st[k]=null;
  if(st.sw)for(const k of['mine','answer','rows','winners'])if(st.sw[k]===undefined)st.sw[k]=null;
  return st;
}
function rt(){
  if(!ME||typeof EventSource==='undefined')return;
  const code=ME.code;
  closeRt();RTOK=false;const gen=RTGEN;
  api({action:'token',code,pid:ME.pid}).then(j=>{
    if(!j||!j.fb||!ME||ME.code!==code||gen!==RTGEN)return;
    const es=new EventSource(j.fb+'/live/'+code+'.json');ES=es;
    const on=e=>{
      RTL=Date.now();
      if(!ME||ME.code!==code||gen!==RTGEN)return;
      let m;try{m=JSON.parse(e.data)}catch(x){return}
      const st=m&&m.path==='/'?m.data:null;
      if(!st||typeof st!=='object')return;
      RTOK=true;
      if(!S||st.v<=LASTV)return;
      for(const k of['buzzer','ev','qid','reveal'])if(st[k]===undefined)st[k]=null;
      if(st.sw)for(const k of['mine','answer','rows','winners'])if(st.sw[k]===undefined)st.sw[k]=null;
      st.me=S.me;LASTV=st.v;S=st;
      try{render()}catch(x){}
    };
    es.addEventListener('put',on);es.addEventListener('patch',on);
    es.addEventListener('keep-alive',()=>{RTL=Date.now()});
    es.onopen=()=>{RTOK=true;RTL=Date.now()};
    es.onerror=()=>{RTOK=false;clearTimeout(RTT);RTT=setTimeout(()=>{if(ME&&ME.code===code)rt()},3000)};
  },()=>{});
}
function start(){stop();LASTV=-1;S=null;poll(true);rt()}
// Read the room right now: used when a phone wakes, a tab regains focus, or the network comes back.
function resync(){if(!ME)return;clearTimeout(POLL);POLL=null;poll()}
async function poll(first){
  if(!ME)return;
  const gen=POLLGEN,seq=++POLLSEQ;
  clearTimeout(POLL);POLL=null;
  let j={};
  try{j=await api({action:'state',code:ME.code,pid:ME.pid,v:LASTV})}catch(e){j={error:'No connection',net:true}}
  if(!ME||gen!==POLLGEN||seq!==POLLSEQ)return;
  if(j.error&&(j.status===404||j.status===403)){app.innerHTML='';history.replaceState(null,'','/home');home();const e=$('#err');if(e)e.textContent=j.error;return}
  try{
    if(j.state&&j.state.v>LASTV){LASTV=j.state.v;S=normState(j.state);render()}
    else if(j.state&&j.state.v===LASTV){S.left=j.state.left;S.oleft=j.state.oleft;tick()}
  }catch(e){}
  if(!ME||gen!==POLLGEN||seq!==POLLSEQ)return;
  // A stream that has gone quiet for longer than Firebase's 30s keep-alive is treated as dead and rebuilt.
  if(RTOK&&RTL&&Date.now()-RTL>45000){RTOK=false;rt()}
  // Stopwatch rounds need a fast poll: the server stops the timer with no write to push, so the
  // stop is only seen on the next read. A live Firebase stream still leaves the stop unpushed.
  const swFast=S&&S.mode==='stopwatch'&&S.sw&&S.sw.phase==='run';
  POLL=setTimeout(poll,swFast?450:(RTOK?4000:(S&&S.phase==='play'?900:1500)));
}
async function act(action,extra){
  if(!ME)return;
  const player=ME,round=S?.round??S?.i;
  const body={action,code:ME.code,pid:ME.pid,i:S&&S.i,...extra};
  if(action==='buzz')body.buzzWindow=S?.buzzWindow;
  let j=await api(body,action==='start'||action==='rematch'||action==='next'?17000:undefined);
  if(j.error&&(j.net||j.status===503)){await new Promise(z=>setTimeout(z,220));if(ME!==player||(S?.round??S?.i)!==round||(action==='buzz'&&S?.buzzWindow!==body.buzzWindow))return;j=await api(body)}
  if(ME!==player)return;
  if(j.state){
    if(j.state.v>LASTV){LASTV=j.state.v;S=normState(j.state);render()}
    else if(j.state.v===LASTV){S.left=j.state.left;S.oleft=j.state.oleft;tick()}
    else resync();
  }else if(j.error){const e=$('#err');if(e)e.textContent=j.error;resync()}
}
const link=()=>location.origin+'/r/'+ME.code;
function evText(){
  const e=S.ev;if(!e)return S.phase==='play'?'Buzz first!':'';
  const w=esc(S.players[e.who]||'A player'),you=e.who===S.me;
  const who=you?'You':w;
  const next=S.tried[S.me]?'Waiting for the other players…':'You can buzz now!';
  switch(e.t){
    case'buzz':return you?`You buzzed! Type the ${isFace(S.mode)?'name':'movie name'}.`:`${w} buzzed first and is answering…`;
    case'wrong':return `❌ ${who}: "${esc(e.text)}" is wrong. ${next}`;
    case'timeout':return `⏱️ ${who} ran out of time. ${next}`;
    case'right':return `✅ ${you?'You are':w+' is'} right: ${esc(S.reveal.title)} ${S.reveal.year?`(${S.reveal.year})`:''}`;
    case'win':return `🏆 ${you?'YOU WIN':w+' WINS'}! It was ${esc(S.reveal.title)} ${S.reveal.year?`(${S.reveal.year})`:''}`;
    case'none':return `Nobody got it. It was ${esc(S.reveal.title)} ${S.reveal.year?`(${S.reveal.year})`:''}`;
  }
  return '';
}
function scoreHtml(){
  return `<ul class="score" aria-label="Player scores">${S.players.map((name,i)=>`<li class="p ${S.buzzer===i?'on':''} ${S.tried[i]&&!S.done?'lock':''}"><span>${esc(name)}${i===S.me?' (you)':''}</span><b>${S.sc[i]||0}/${S.goal}</b></li>`).join('')}</ul>`;
}
function endText(){
  const best=Math.max(...S.sc),leaders=S.players.filter((_,i)=>S.sc[i]===best).map(esc);
  return `No clues left. ${best===0?'No points scored.':leaders.length===1?`${leaders[0]} wins with ${best} ${best===1?'point':'points'}.`:`Tied at ${best}: ${leaders.join(', ')}.`}`;
}
function faceHtml(){
  const ph=S.ph||ACT[S.qid]||'';const el=S.done?'':(S.mode==='blur'?'fb':'fc');
  const fz=S.buzzer!==null&&S.buzzer!==undefined;const e=((S.el||0)+(fz?0:Date.now()-FT0))/1000;
  const d=el?`style="animation-delay:-${e.toFixed(2)}s;${fz?'animation-play-state:paused':''}"`:'';
  return `<div class="face"><img class="${el}" ${d} src="${IMGF}${ph}" alt="">${S.done?`<span>${esc(S.reveal?S.reveal.title:'')}</span>`:''}</div>`;
}
/* Stopwatch mode: the host starts a hidden timer, the server stops it at a random moment,
   everyone guesses how long it ran, and the closest guess takes the point. */
let SWR=-1,SWV=10000,SWA=null,SWPH='';
const sec1=x=>(x/1000).toFixed(1);
function swValue(){if(SWR!==S.round){SWR=S.round;SWV=10000}return SWV}
function renderSW(){
  const w=S.sw||{},ph=w.phase||'idle',me=S.me,rows=w.rows||[],winners=w.winners||[];
  const myGuess=w.mine===undefined?null:w.mine;
  if(SWR!==S.round){SWR=S.round;SWV=10000;SWA=null}
  if(ph!==SWPH){
    if(ph==='run')sfx('go');
    else if(ph==='guess'&&SWPH==='run'){sfx('halt');SWA=Math.random()*360}
    SWPH=ph;
  }
  const hand=ph==='run'?'':`transform:rotate(${(SWA||0).toFixed(0)}deg)`;
  const top=Math.max.apply(null,S.sc),lead=S.players.filter((_,i)=>S.sc[i]===top).map(esc).join(' & ');
  const head=ph==='idle'?(me===0?'Everyone ready? Start it and let it run.':'Waiting for the host to start…')
    :ph==='run'?'Running. No numbers, no hints. Just watch it stop.'
    :ph==='guess'?'Stopped. How long did it run? Closest guess takes the point.'
    :'The hidden timer ran for';
  let body='';
  if(ph==='idle'){
    if(me===0)body='<button class="big go2" id="sws">Start stopwatch</button>';
  }else if(ph==='guess'){
    body=myGuess===null
      ?`<div class="guess"><div class="gval" id="gv">${sec1(swValue())}s</div>
        <div class="grow"><button class="gb" id="g-m1">-1s</button><button class="gb" id="g-m">-0.1</button><button class="gb" id="g-p">+0.1</button><button class="gb" id="g-p1">+1s</button></div>
        <button class="go" id="gok">Lock in ${sec1(swValue())}s</button></div>`
      :`<p class="msg">Locked at <b>${sec1(myGuess)}s</b>. ${w.count}/${w.players} in.</p>`;
  }else if(ph==='done'){
    body=`<div class="swres"><div class="swbig">${sec1(w.answer||0)}s</div><ul class="swlist">${rows.map((r,i)=>`<li class="${winners.indexOf(i)>=0?'win':''}"><span>${esc(r.name)}${i===me?' (you)':''}</span><b>${r.guess===null?'no guess':sec1(r.guess)+'s'}</b><small>${r.diff===null?'':r.diff===0?'exact':(r.guess>w.answer?'+':'-')+sec1(r.diff)+'s'}</small></li>`).join('')}</ul></div>
      ${S.over?`<p class="msg">🏆 ${lead} ${S.players.length>1?'win':'wins'} with ${top} ${top===1?'point':'points'}.</p><button class="big" id="rm">Play again</button>`:'<button class="big" id="nx">Next round</button>'}`;
  }
  app.innerHTML=`${scoreHtml()}
  <div class="dial${ph==='run'?' go':''}${ph==='guess'||ph==='done'?' halt':''}"><i style="${hand}"></i><b></b></div>
  <p class="msg" id="msg" role="status">${head}</p>
  ${body}
  ${ph==='guess'?'<p class="msg small" id="cdn"></p>':''}
  <p class="msg err" id="err"></p><p class="small">Room ${S.code}</p><button class="link" id="hm">Leave game / Home</button>`;
  $('#hm').onclick=goHome;
  if($('#sws'))tap('#sws',()=>{const b=$('#sws');b.disabled=true;b.textContent='Starting…';act('swstart')});
  if($('#gok')){
    const set=()=>{SWV=Math.max(0,Math.min(60000,Math.round(SWV/100)*100));$('#gv').textContent=sec1(SWV)+'s';$('#gok').textContent='Lock in '+sec1(SWV)+'s'};
    $('#g-m1').onclick=()=>{SWV-=1000;set()};
    $('#g-m').onclick=()=>{SWV-=100;set()};
    $('#g-p').onclick=()=>{SWV+=100;set()};
    $('#g-p1').onclick=()=>{SWV+=1000;set()};
    $('#gok').onclick=()=>{const b=$('#gok');b.disabled=true;b.textContent='Locking…';act('swguess',{ms:SWV})};
  }
  if($('#nx'))tap('#nx',()=>act('next'));
  if($('#rm'))tap('#rm',()=>act('rematch'));
  clearInterval(CD);CD=null;
  if(ph==='guess'&&$('#cdn')){
    const at=Date.now(),left=w.guessLeft||0;
    const f=()=>{const e=$('#cdn');if(!e){clearInterval(CD);return}e.textContent=Math.max(0,Math.ceil((left-(Date.now()-at))/1000))+'s to guess'};
    f();CD=setInterval(f,500);
  }
  if(S.over&&winners.indexOf(me)>=0)confetti();
}
function songHtml(){
  // The clip is streamed through our own endpoint, so the phone never sees the track or artist name.
  const u=S.song?'/api/song?c='+encodeURIComponent(S.code)+'&i='+(S.round??0):'';
  return `<div class="song"><audio id="sa" controls preload="metadata" src="${esc(u)}"></audio><p class="small">30 second clip · name the film</p>${S.done&&S.song&&S.song.track?`<p class="msg">Song: ${esc(S.song.track)}</p>`:''}</div>`;
}
function render(){
  if(!S)return;
  const auEl=$('#sa');const AUSTATE=auEl?{t:auEl.currentTime,playing:!auEl.paused}:null;
  const af=document.activeElement;
  const keep=af&&af.id==='ain'?{v:af.value,s:af.selectionStart,e:af.selectionEnd}:null;
  if(FV!==S.v){FV=S.v;FT0=Date.now()}
  if(S.phase==='lobby'){
    const count=S.players.length,cap=S.cap||2;
    app.innerHTML=`<p class="msg">Room code</p><div class="code">${S.code}</div>
    <p class="small">${(MODES[S.mode]||MODES.blur).ic} ${(MODES[S.mode]||MODES.blur).name}${(S.mode==='movie'||S.mode==='english')?` · ${S.mode==='english'?'Titles':'Movies'} from ${S.yf>1900?S.yf:YMIN} to ${S.yt<2100?S.yt:YMAX}`:''}: ${S.mode==='stopwatch'?`hidden stopwatch · first to ${S.goal} points`:`${S.n} ${S.mode==='english'?'titles':isFace(S.mode)?'faces':'movies'}`}</p>
    <p class="msg">${count}/${cap} players joined. ${count<cap?'Share the link or code to invite friends.':'Room is full.'}</p>
    <button class="big" id="sh">Share invite link</button>
    <p class="small" id="lk">${esc(link())}</p>
    ${scoreHtml()}
    ${S.me===0?`<button class="big go2" id="st">${count===1?'Start solo':'Start game'} (first to ${S.goal})</button>`:`<p class="msg">Waiting for the host to start…</p>`}
    <p class="msg err" id="err"></p><button class="link" id="lv">Leave room</button>`;
    $('#sh').onclick=async()=>{const t=`Join my Telugu movie quiz! Room ${S.code}: ${link()}`;if(navigator.share){try{await navigator.share({text:t});return}catch(e){}}try{await navigator.clipboard.writeText(t);$('#sh').textContent='Link copied!'}catch(e){}};
    tap('#st',()=>act('start'));
    $('#lv').onclick=goHome;
    return;
  }
  if(S.mode==='stopwatch'){renderSW();return}
  const q=(isFace(S.mode)||S.mode==='jumble'||S.mode==='english'||S.mode==='song')?null:QM[S.qid];
  if(S.mode==='english')rememberEnglish(S.qid);
  const doneWithEnglish=S.mode==='english'&&S.over&&S.englishRemaining===0;
  const msg=evText();
  const mine=S.buzzer===S.me&&!S.done;
  const fz=S.buzzer!==null;
  const blurSeconds=((S.el||0)+(fz?0:Date.now()-FT0))/1000;
  app.innerHTML=`${scoreHtml()}
  ${S.mode==='jumble'?`<div class="jum">${esc((S.jb||'').split('').join(' '))}</div>`:S.mode==='english'?`<div class="enclue"><small>English meaning of the title</small><b>${esc(S.clue||'')}</b></div>`:S.mode==='song'?songHtml():isFace(S.mode)?faceHtml():'<div class="photos">'}${(q?q.actors:[]).map((a,i)=>`<div style="background-image:url(${IMG}${a.photo})">${i===0&&!S.done?`<i class="bl" style="animation-delay:-${blurSeconds.toFixed(2)}s;${fz?'animation-play-state:paused':''}"></i>`:''}${S.done?`<span>${esc(a.name)}</span>`:''}</div>`).join('')}${(isFace(S.mode)||S.mode==='jumble'||S.mode==='english'||S.mode==='song')?'':'</div>'}
  <div class="msg" id="msg" role="status">${msg}</div>${S.exhausted?`<p class="msg">${endText()}</p>`:''}<div class="msg small" id="cdn"></div>
  ${S.buzzer===null&&!S.done?`<div class="buzz"><button id="bz" ${S.tried[S.me]?'disabled':''}>${S.tried[S.me]?'Locked this round':'BUZZ!'}</button></div>`:''}
  ${mine?`<div class="ans"><input id="ain" placeholder="${isFace(S.mode)?'Type the actor name…':'Type the movie name…'}" autocomplete="off" autocapitalize="words" enterkeyhint="go"><ul class="sugg" id="sug" hidden></ul><button class="go" id="sub">Answer</button></div>`:''}
  ${S.done&&!S.over?`<button class="big" id="nx">Next</button>`:''}
  ${S.over?(doneWithEnglish?`<p class="small">All clues in this range have been shown. Create a new room or choose a wider year range.</p>`:`<button class="big" id="rm">Play again</button>`):''}
  <p class="msg err" id="err"></p><p class="small">Room ${S.code}</p><button class="link" id="hm">Leave game / Home</button>`;
  $('#hm').onclick=goHome;
  tap('#bz',()=>{
    const b=$('#bz');if(!b||b.disabled)return;b.disabled=true;b.textContent='Buzzing…';
    act('buzz').then(()=>{const x=$('#bz');if(x&&x.disabled&&S&&S.buzzer===null&&!S.done){x.disabled=!!S.tried[S.me];x.textContent=S.tried[S.me]?'Locked this round':'BUZZ!'}})
  });
  tap('#nx',()=>act('next'));
  tap('#rm',()=>act('rematch'));
  if(S.ev?.t==='win'&&S.ev.who===S.me)confetti();
  tick();armExpiry();
  const inp=$('#ain');
  if(inp){
    if(keep&&keep.v)inp.value=keep.v;
    inp.focus();
    if(keep&&keep.v)try{inp.setSelectionRange(keep.s,keep.e)}catch(e){}
    const sug=$('#sug');let hi=-1,items=[];
    const paint=()=>{
      items=suggest(inp.value);hi=-1;
      if(!items.length){sug.hidden=true;return}
      sug.hidden=false;
      sug.innerHTML=items.map((x,i)=>`<li data-i="${i}">${esc(x.t)}${x.y?`<small>${x.y}</small>`:''}</li>`).join('');
      sug.querySelectorAll('li').forEach(li=>{li.onpointerdown=e=>{e.preventDefault();submit(items[+li.dataset.i].t)}});
    };
    const submit=text=>{const v=(text!==undefined?text:inp.value).trim();if(v)act('answer',{text:v})};
    inp.addEventListener('input',paint);
    inp.addEventListener('keydown',e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){e.preventDefault();if(!items.length)return;hi=(hi+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;sug.querySelectorAll('li').forEach((li,i)=>li.classList.toggle('hi',i===hi))}
      else if(e.key==='Enter'){e.preventDefault();submit(hi>=0?items[hi].t:undefined)}
      else if(e.key==='Escape'){sug.hidden=true}
    });
    tap('#sub',()=>submit());
    inp.addEventListener('blur',()=>setTimeout(()=>{if(sug)sug.hidden=true},150));
    if(inp.value)paint();
  }
  if(S.mode==='song'&&AUSTATE){const a=$('#sa');if(a){a.currentTime=AUSTATE.t;if(AUSTATE.playing)a.play().catch(()=>{})}}
}
let LEFT0=0,LEFTAT=0;
function armExpiry(){clearTimeout(TO);if(!S||S.phase!=='play'||S.done)return;const ms=S.buzzer!==null?S.left:S.oleft;if(ms>0)TO=setTimeout(()=>poll(),ms+150)}
function tick(){
  clearInterval(CD);const el=$('#cdn');if(!el||!S||S.done||(!S.oleft&&S.buzzer===null)){if(el)el.textContent='';return}
  const answering=S.buzzer!==null;
  LEFT0=answering?S.left:S.oleft;LEFTAT=Date.now();
  const f=()=>{const e=$('#cdn');if(!e){clearInterval(CD);return}e.textContent=`${Math.max(0,Math.ceil((LEFT0-(Date.now()-LEFTAT))/1000))}s to ${answering?'answer':'buzz'}`};
  f();CD=setInterval(f,500);
}
addEventListener('keydown',e=>{
  if(e.target&&/^(INPUT|TEXTAREA)$/.test(e.target.tagName))return;
  if(S&&S.phase==='play'&&(e.key===' '||e.key.toLowerCase()==='b')&&$('#bz'))$('#bz').click();
  if(S&&S.done&&e.key==='Enter'&&$('#nx'))$('#nx').click();
});
function confetti(){const c=$('#c'),x=c.getContext('2d');c.width=innerWidth;c.height=innerHeight;
  const P=Array.from({length:160},()=>({x:Math.random()*c.width,y:-Math.random()*c.height,v:2+Math.random()*4,r:3+Math.random()*5,h:Math.random()*360}));
  let f=0;(function t(){x.clearRect(0,0,c.width,c.height);P.forEach(p=>{p.y+=p.v;x.fillStyle=`hsl(${p.h},90%,60%)`;x.fillRect(p.x,p.y,p.r,p.r*1.6)});if(f++<260)requestAnimationFrame(t);else x.clearRect(0,0,c.width,c.height)})()}
init();

// Phones freeze timers and drop sockets when the screen locks or the app is backgrounded.
// On the way back, rebuild the stream and read the room at once instead of waiting for a timer.
['visibilitychange','pageshow','focus'].forEach(ev=>addEventListener(ev,()=>{
  if(!ME||!S||document.visibilityState==='hidden')return;
  rt();resync();
}));
addEventListener('online',()=>{if(ME&&S){rt();resync()}});

/* Sound effects (WebAudio, no files) */
let AC=null,SFXV=-1,SFXROOM='',LOCALBUZZ=0;
function ac(){try{if(!AC)AC=new(window.AudioContext||window.webkitAudioContext)();if(AC.state==='suspended')AC.resume()}catch(e){}return AC}
function tone(f,t0,d,type,vol,f2){const a=ac();if(!a)return;const o=a.createOscillator(),g=a.createGain(),t=a.currentTime+t0;o.type=type;o.frequency.setValueAtTime(f,t);if(f2)o.frequency.exponentialRampToValueAtTime(f2,t+d);g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+0.015);g.gain.exponentialRampToValueAtTime(0.0001,t+d);o.connect(g);g.connect(a.destination);o.start(t);o.stop(t+d+0.02)}
function sfx(k){
  if(k==='buzz'){tone(880,0,0.18,'square',0.25,440);tone(660,0.05,0.22,'sawtooth',0.15,330)}
  else if(k==='right'){[523,659,784,1047].forEach((f,i)=>tone(f,i*0.1,0.22,'triangle',0.3))}
  else if(k==='wrong'){tone(220,0,0.3,'sawtooth',0.3,110);tone(165,0.28,0.4,'sawtooth',0.3,70)}
  else if(k==='timeout'){tone(300,0,0.25,'square',0.2,150)}
  else if(k==='go'){tone(520,0,0.12,'triangle',0.22);tone(780,0.1,0.16,'triangle',0.2)}
  else if(k==='halt'){tone(240,0,0.22,'square',0.22,110)}
}
document.addEventListener('pointerdown',ac,{once:true});
document.addEventListener('pointerdown',e=>{if(e.target&&e.target.id==='bz'&&!e.target.disabled){LOCALBUZZ=Date.now();sfx('buzz')}},true);
const _render0=render;
render=function(){
  _render0();
  if(!S)return;
  if(S.code!==SFXROOM){SFXROOM=S.code;SFXV=S.v;return}
  if(S.v===SFXV)return;
  SFXV=S.v;
  const e=S.ev;if(!e||S.phase!=='play'&&!S.done)return;
  if(e.t==='buzz'){if(Date.now()-LOCALBUZZ>3000)sfx('buzz')}
  else if(e.t==='right'||e.t==='wrong'||e.t==='timeout')sfx(e.t);
};
