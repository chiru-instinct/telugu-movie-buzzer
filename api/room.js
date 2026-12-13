// Online multiplayer room API. State lives in Upstash Redis (REST). All game decisions are made here.
const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOK=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
const Q=require('./_q.json');
const E=require('./_e.json');
const SONG=require('./_s.json');
const TTL=6*3600, ANSWER_MS=20000, MAX_PLAYERS=6, LOCK_MS=18000;
// Song rounds need longer to buzz: the clip runs 30s and players want to hear a line first.
const WIN_MS=45000;
const buzzWindowMs=s=>s.mode==='song'?WIN_MS:ANSWER_MS;
// Stopwatch mode: the server picks how long the hidden stopwatch runs and never sends that number
// before the reveal, so nobody can read the answer off the page.
const SW_MIN=5000, SW_MAX=20000, SW_STEP=100, SW_GUESS_MS=20000;
// Song mode: films whose iTunes soundtrack was baked into _s.json, each with 30s preview URLs.
let SPOOL=null;
function songPool(){
  if(!SPOOL)SPOOL=Object.keys(SONG).filter(k=>SONG[k]&&SONG[k].songs&&SONG[k].songs.length);
  return SPOOL;
}
function setSong(s){
  const f=SONG[s.deck[s.i]]||{};const songs=f.songs||[];
  s.cur={id:f.id,title:f.title,year:f.year,song:songs.length?songs[Math.floor(Math.random()*songs.length)]:null};
}
const TMDB=process.env.TMDB_API_KEY||'';
const FBU=(process.env.FIREBASE_DB_URL||'').replace(/\/+$/,'');
const FBS=process.env.FIREBASE_DB_SECRET||'';
const crypto=require('crypto');
// Push the new room state to all players through Firebase Realtime Database (they stream it). Best effort: phones still poll slowly as a safety net.
async function pub(code,s){
  if(!FBU||!FBS)return;
  const c=new AbortController(),t=setTimeout(()=>c.abort(),1500);
  try{
    await fetch(FBU+'/live/'+code+'.json?auth='+encodeURIComponent(FBS),{method:'PUT',signal:c.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify(view(s,-1))});
  }catch(e){}finally{clearTimeout(t)}
}
async function tm(path,params){
  const u=new URL('https://api.themoviedb.org/3'+path);
  for(const k in params||{})u.searchParams.set(k,params[k]);
  const h={};
  if(TMDB.length>40)h.Authorization='Bearer '+TMDB;else u.searchParams.set('api_key',TMDB);
  const c=new AbortController(),t=setTimeout(()=>c.abort(),4000);
  try{const x=await fetch(u,{headers:h,signal:c.signal});if(!x.ok)throw new Error('tmdb '+x.status);return await x.json()}finally{clearTimeout(t)}
}
// Lead hero / heroine of a movie, by TMDB cast gender. Only popular, well-known stars whose name is in the movie's top-4 list (so autosuggest covers them).
const LC=new Map(), POP_MIN=7;
async function leadsFor(q){
  const a=(q&&q.a||[]).filter(Boolean);
  if(!TMDB||!q)return [];
  try{
    let c=LC.get(q.id);
    if(!c){const cr=await tm('/movie/'+q.id+'/credits');c=(cr.cast||[]).slice().sort((x,y)=>x.order-y.order).slice(0,6).filter(p=>p.profile_path&&a.includes(p.name)).map(p=>({name:p.name,photo:p.profile_path,g:p.gender,pop:p.popularity||0}));LC.set(q.id,c)}
    return [c.find(p=>p.g===2),c.find(p=>p.g===1)].filter(Boolean);
  }catch(e){return []}
}
// Walk the deck from s.i until a popular lead turns up; sets s.i, returns the lead.
async function popLead(s){
  s.used=s.used||[];
  if(s.deck.length>1){const p0=s.i;let n;do{n=Math.random()*s.deck.length|0}while(n===p0);s.i=n} // random start every round
  let best=null;const deadline=Date.now()+8000;
  for(let k=0;k<45&&k<s.deck.length&&Date.now()<deadline;k+=3){
    const idx=Array.from({length:Math.min(3,s.deck.length-k)},(_,j)=>(s.i+k+j)%s.deck.length);
    const res=await Promise.all(idx.map(i=>leadsFor(Q.find(q=>q.id===s.deck[i]))));
    for(let j=0;j<idx.length;j++){
      const ok=res[j].filter(p=>!s.used.includes(p.name));
      const pp=ok.filter(p=>p.pop>=POP_MIN);
      if(pp.length){const p=pp[Math.random()*pp.length|0];s.i=idx[j];s.used.push(p.name);return{name:p.name,photo:p.photo}}
      for(const p of ok)if(!best||p.pop>best.p.pop){best={p,i:idx[j]}}
    }
  }
  if(best){s.i=best.i;s.used.push(best.p.name);return{name:best.p.name,photo:best.p.photo}}
  // Keep serving familiar leads without recycling a face when credits are slow or unavailable.
  for(let k=0;k<s.deck.length;k++){
    const i=(s.i+k)%s.deck.length,q=Q.find(q=>q.id===s.deck[i]);
    const name=q&&q.a&&q.a[0];
    if(name&&!s.used.includes(name)){s.i=i;s.used.push(name);return{name,photo:''}}
  }
  return null;
}
// Jumble mode: Telugu films rated above 50% on TMDB (vote_average >= 5/10, at least 10 votes). Cached per instance.
let JD=null;
async function jumbleDeck(){
  if(JD&&Date.now()-JD.at<3600000)return JD.list;
  const seen=new Map();
  if(TMDB){
    try{
      const batch=await Promise.all(Array.from({length:8},(_,i)=>tm('/discover/movie',{with_original_language:'te',sort_by:'popularity.desc','vote_average.gte':'5','vote_count.gte':'10',page:String(i+1)}).catch(()=>null)));
      for(const d of batch){
        if(!d)continue;
        for(const m of d.results||[]){
          const t=String(m.title||'').trim(),n=norm(t);
          if(n.length<2||seen.has(n))continue;
          seen.set(n,{id:n,title:t,year:(m.release_date||'').slice(0,4)});
        }
      }
    }catch(e){}
  }
  let list=[...seen.values()];
  if(list.length<20)list=Q.map(q=>({id:norm(q.title),title:q.title,year:q.year}));
  JD={at:Date.now(),list};
  return list;
}
// Scramble the title's letters into one block (words joined), never identical to the original.
function jumbleOf(title){
  const L=String(title||'').toUpperCase().replace(/[^A-Z0-9]/g,'');
  if(L.length<2)return L||String(title||'').toUpperCase();
  let out=L;
  for(let n=0;n<25&&out===L;n++)out=shuffle(L.split('')).join('');
  return out;
}
function setJumble(s){const it=s.deck[s.i]||{};s.cur={title:it.title||'',year:it.year||'',jb:jumbleOf(it.title||'')};}
// English-title mode: the clue is the English meaning of a popular Telugu film's title.
// Keep catalog indices append-only so rooms opened before a deploy can still finish.
const englishKey=x=>norm(String(x||'').replace(/^(?:a|an|the)\s+/i,'')).replace(/ /g,'');
const englishId=it=>crypto.createHash('sha256').update(englishKey(it.en)).digest('hex').slice(0,16);
function englishPool(s){
  const clues=new Set(),titles=new Set(),out=[];
  E.forEach((it,k)=>{
    const title=englishKey(it.title),clue=englishKey(it.en);
    if(+it.year<s.yf||+it.year>s.yt||!title||!clue||clues.has(clue)||titles.has(title))return;
    clues.add(clue);titles.add(title);out.push(k);
  });
  return out;
}
function englishAvailable(s){
  const seen=new Set(s.englishSeen||[]),titles=new Set();
  // Old rooms have not stored their history; recover the current game's prefix.
  if(!s.englishSeen&&s.phase==='play')for(const k of (s.deck||[]).slice(0,s.i+1)){
    if(E[k]){seen.add(englishId(E[k]));titles.add(englishKey(E[k].title))}
  }
  return englishPool(s).filter(k=>!seen.has(englishId(E[k]))&&!titles.has(englishKey(E[k].title)));
}
function englishShuffle(a){
  for(let i=a.length-1;i>0;i--){const j=crypto.randomInt(i+1);[a[i],a[j]]=[a[j],a[i]]}
  return a;
}
function englishDeal(s){
  const deck=englishAvailable(s),recent=new Set(s.englishRecent||[]);
  if(!recent.size)return englishShuffle(deck);
  const fresh=englishShuffle(deck.filter(k=>!recent.has(englishId(E[k]))));
  const seen=deck.filter(k=>recent.has(englishId(E[k])));
  // Favor unseen clues for the first five slots in a fresh room, then shuffle the rest together.
  return fresh.splice(0,5).concat(englishShuffle(fresh.concat(seen)));
}
function saveLegacyEnglishHistory(s){
  if(!s.englishSeen&&s.phase==='play')s.englishSeen=(s.deck||[]).slice(0,s.i+1).filter(k=>E[k]).map(k=>englishId(E[k]));
}
function setEnglish(s){
  const it=E[s.deck[s.i]];
  s.cur={...it};s.englishSeen||(s.englishSeen=[]);s.englishSeen.push(englishId(it));
}
function lev1(a,b){if(Math.abs(a.length-b.length)>1)return false;let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;if(i===a.length&&i===b.length)return true;if(a.length===b.length)return a.slice(i+1)===b.slice(i+1);if(a.length>b.length)return a.slice(i+1)===b.slice(i);return a.slice(i)===b.slice(i+1)}
// Correct if the typed movie is the stored one, or any movie whose TMDB cast has all shown actors.
async function judge(text,q){
  if(q.jumble){const a=norm(text).replace(/ /g,''),b=norm(q.title).replace(/ /g,'');return{ok:!!a&&a===b}}
  if(q.song){const a=norm(text);return{ok:!!a&&a===norm(q.title)}}
  if(q.english){
    const a=norm(text).replace(/ /g,'');if(!a)return{ok:false};
    const c=[norm(q.title).replace(/ /g,''),...(q.al||[]).map(x=>norm(x).replace(/ /g,''))];
    return{ok:c.includes(a)||(a.length>=6&&c.some(x=>lev1(a,x)))}
  }
  if(q.face){
    const a=norm(text),b=norm(q.title);if(!a)return{ok:false};
    if(a===b)return{ok:true};
    const bt=b.split(' '),at=a.split(' ');
    return{ok:a.length>=4&&at.every(t=>bt.includes(t))};
  }
  if(norm(text)===norm(q.title))return{ok:true};
  if(!TMDB||!norm(text))return{ok:false};
  try{
    const found=await tm('/search/movie',{query:text,include_adult:'false'});
    const n=norm(text);
    const cands=(found.results||[]).filter(m=>norm(m.title)===n||norm(m.original_title)===n).slice(0,5);
    const want=(q.a||[]).map(norm);
    const hits=await Promise.all(cands.map(async m=>{
      if(m.id===q.id)return true;
      const cr=await tm('/movie/'+m.id+'/credits');
      const have=new Set((cr.cast||[]).map(c=>norm(c.name)));
      return want.length>0&&want.every(x=>have.has(x));
    }));
    return{ok:hits.some(Boolean),alt:true};
  }catch(e){return{ok:false}}
}
async function r(cmd){
  const res=await fetch(URL_,{method:'POST',headers:{Authorization:'Bearer '+TOK,'Content-Type':'application/json'},body:JSON.stringify(cmd)});
  const j=await res.json();if(j.error)throw new Error(j.error);return j.result;
}
const norm=s=>(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const code4=()=>{const c='ABCDEFGHJKLMNPQRSTUVWXYZ';let s='';for(let i=0;i<4;i++)s+=c[Math.random()*c.length|0];return s};
const key=c=>'ttb:room:'+c;
const cap=s=>s.cap===MAX_PLAYERS?MAX_PLAYERS:2;
function uniqueName(s,name){
  const base=name||'Player '+(s.players.length+1),taken=new Set(s.players.map(p=>p.name.toLowerCase()));
  let candidate=base;
  for(let n=2;taken.has(candidate.toLowerCase());n++){
    const suffix=' '+n;candidate=base.slice(0,20-suffix.length)+suffix;
  }
  return candidate;
}
function openRound(s){
  s.round=(s.round??-1)+1;
  s.openAt=s.run=Date.now();s.el=0;s.buzzer=null;s.tried=s.players.map(()=>false);s.done=false;s.ev=null;
  if(s.mode==='stopwatch'){
    s.swRun=false;s.swStart=0;s.swStop=0;s.swG={};s.swAt=0;s.swAnswer=null;s.swRows=null;s.swWinners=null;
    s.swDur=SW_MIN+Math.floor(Math.random()*((SW_MAX-SW_MIN)/SW_STEP+1))*SW_STEP;
  }
}
// Stopwatch mode: the host starts it, the server stops it. Closest guess to the hidden elapsed time scores.
function resolveStopwatch(s){
  const answer=s.swStop?(s.swStop-s.swStart):0;
  const rows=s.players.map((p,i)=>{const g=s.swG?s.swG[i]:undefined;return{name:p.name,guess:g===undefined?null:g,diff:g===undefined?null:Math.abs(g-answer)}});
  let best=Infinity;for(const r of rows)if(r.diff!==null&&r.diff<best)best=r.diff;
  const winners=best===Infinity?[]:rows.map((r,i)=>i).filter(i=>rows[i].diff===best);
  for(const i of winners)s.sc[i]=(s.sc[i]||0)+1;
  s.done=true;s.swAnswer=answer;s.swRows=rows;s.swWinners=winners;
  s.ev=winners.length?{t:'right',who:winners[0],text:String(answer)}:{t:'none',text:String(answer)};
  if(winners.some(i=>s.sc[i]>=s.goal))s.over=true;
}
function finishRound(s,ev){
  s.done=true;s.buzzer=null;s.ev=ev;
  if(ev.t==='win')s.over=true;
  else if(!FACE(s.mode)&&s.i===s.deck.length-1){s.exhausted=s.over=true}
}
const FACE=m=>m==='blur'||m==='crop';
const actorsIn=(yf,yt)=>{const seen=new Set(),out=[];for(const q of Q){if(+q.year<yf||+q.year>yt)continue;for(const n of (q.a||[]).slice(0,3)){if(!seen.has(n)){seen.add(n);out.push(n)}}}return out};
const qOf=s=>s.mode==='english'?{id:englishId(s.cur||{}),title:(s.cur||{}).title||'',year:(s.cur||{}).year||'',english:true,al:(s.cur||{}).al||[]}:s.mode==='song'?{id:(s.cur||{}).id||'',title:(s.cur||{}).title||'',year:(s.cur||{}).year||'',song:true}:FACE(s.mode)?{id:(s.cur||{}).name||'',title:(s.cur||{}).name||'',year:'',face:true}:s.mode==='jumble'?{id:(s.cur||{}).title||'',title:(s.cur||{}).title||'',year:(s.cur||{}).year||'',jumble:true}:Q.find(q=>q.id===s.deck[s.i]);
function view(s,me){
  const q=s.phase==='lobby'?null:qOf(s);
  const left=s.buzzer!==null&&!s.done?Math.max(0,s.buzzAt+ANSWER_MS-Date.now()):0;
  return{v:s.v,mode:s.mode||'movie',code:s.code,phase:s.phase,players:s.players.map(p=>p.name),cap:cap(s),me,goal:s.goal,yf:s.yf,yt:s.yt,n:s.n,sc:s.players.map((_,i)=>s.sc[i]||0),
    qid:q?q.id:null,i:s.i,round:s.round??s.i,buzzWindow:s.openAt||0,buzzer:s.buzzer,tried:s.players.map((_,i)=>!!s.tried[i]),done:s.done,over:s.over,exhausted:!!s.exhausted,ev:s.ev,left,oleft:(!s.done&&s.buzzer===null&&s.openAt)?Math.max(0,s.openAt+buzzWindowMs(s)-Date.now()):0,
    ph:(s.cur&&s.cur.photo)||'',jb:s.mode==='jumble'?((s.cur&&s.cur.jb)||''):'',el:s.run?(s.el||0)+Date.now()-s.run:(s.el||0),
    englishRemaining:s.mode==='english'&&s.over?englishAvailable(s).length:null,
    sw:s.mode==='stopwatch'?{phase:s.done?'done':(s.swRun?'run':(s.swAt?'guess':'idle')),started:!!s.swStart,run:!!s.swRun,
      mine:(s.swG&&s.swG[me]!==undefined)?s.swG[me]:null,count:s.swG?Object.keys(s.swG).length:0,players:s.players.length,
      guessLeft:(!s.done&&s.swAt)?Math.max(0,s.swAt+SW_GUESS_MS-Date.now()):0,
      answer:s.done?s.swAnswer:null,rows:s.done?(s.swRows||null):null,winners:s.done?(s.swWinners||null):null}:undefined,
    song:(s.mode==='song'&&s.cur&&s.cur.song)?{track:s.done?(s.cur.song.t||''):'',album:s.done?(s.cur.song.a||''):''}:undefined,
    clue:s.mode==='english'?((s.cur&&s.cur.en)||''):'',reveal:s.done&&q?{title:q.title,year:q.year}:null};
}
function lazy(s){ // Answer deadline, or no eligible player buzzed before the clue timer ran out.
  if(s.mode==='stopwatch'){
    if(s.phase!=='play'||s.done)return false;
    const now=Date.now();
    if(s.swRun&&now>=s.swStart+s.swDur){s.swRun=false;s.swStop=s.swStart+s.swDur;s.swAt=now;return true}
    if(!s.swRun&&s.swAt&&now>=s.swAt+SW_GUESS_MS){resolveStopwatch(s);return true}
    return false;
  }
  if(s.phase==='play'&&!s.done&&s.buzzer===null&&s.openAt&&Date.now()>=s.openAt+buzzWindowMs(s)){finishRound(s,{t:'none',text:''});return true}
  if(s.phase==='play'&&!s.done&&s.buzzer!==null&&Date.now()>=s.buzzAt+ANSWER_MS){wrong(s,s.buzzer,'(no answer)',true);return true}
  return false;
}
function wrong(s,i,text,timeout){
  s.tried[i]=true;s.buzzer=null;s.openAt=Date.now();s.run=Date.now();
  if(s.players.every((_,j)=>s.tried[j]))finishRound(s,{t:'none',who:i,text});
  else s.ev={t:timeout?'timeout':'wrong',who:i,text};
}
async function withLock(code,fn){
  const lk='ttb:lock:'+code,tok=crypto.randomUUID();
  const save=async s=>{
    const ok=await r(['EVAL',"if redis.call('GET',KEYS[1]) ~= ARGV[1] then return 0 end redis.call('SET',KEYS[2],ARGV[2],'EX',ARGV[3]); return 1",2,lk,key(code),tok,JSON.stringify(s),TTL]);
    if(ok!==1)throw new Error('busy');
    await pub(code,s);
  };
  for(let n=0;n<40;n++){
    if(await r(['SET',lk,tok,'NX','PX',LOCK_MS])==='OK'){
      try{return await fn(save)}finally{try{await r(['EVAL',"if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end return 0",1,lk,tok])}catch(e){}}
    }
    await new Promise(z=>setTimeout(z,80));
  }
  throw new Error('busy');
}
module.exports=async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  try{
    if(!URL_||!TOK)return res.status(500).json({error:'Backend not configured'});
    const b=req.method==='POST'?(typeof req.body==='string'?JSON.parse(req.body||'{}'):req.body||{}):{};
    const a=b.action;
    const name=String(b.name||'').trim().slice(0,20);
    if(a==='create'){
      const pid=crypto.randomBytes(18).toString('base64url');
      const goal=Math.min(20,Math.max(1,parseInt(b.goal)||5));
      let yf=parseInt(b.yf),yt=parseInt(b.yt);if(!(yf>=1900&&yf<=2100))yf=1900;if(!(yt>=1900&&yt<=2100))yt=2100;if(yf>yt){const t=yf;yf=yt;yt=t}
      const mode=['blur','crop','jumble','english','stopwatch','song'].includes(b.mode)?b.mode:'movie';
      // English-title mode filters its own deck by year, so check that deck's range, not the movie pool's.
      if(mode==='english'){
        const inE=englishPool({yf,yt});
        if(!inE.length){
          const ys=E.map(x=>+x.year).filter(Boolean),lo=Math.min.apply(null,ys),hi=Math.max.apply(null,ys);
          return res.status(400).json({error:'No English-title movies between '+yf+' and '+yt+'. The deck covers '+lo+' to '+hi+' - widen the range.'});
        }
      }else if(mode!=='stopwatch'&&mode!=='song'&&!Q.some(q=>+q.year>=yf&&+q.year<=yt))return res.status(400).json({error:'No movies in that year range'});
      let n=mode==='stopwatch'?0:Q.filter(q=>+q.year>=yf&&+q.year<=yt).length;
      if(mode==='song')n=songPool().length;
      if(mode==='jumble')n=(await jumbleDeck()).length;
      if(mode==='english')n=englishPool({yf,yt}).length;
      const s={v:1,mode,code:'',phase:'lobby',players:[{id:pid,name:name||'Player 1'}],cap:b.multiplayer===true?MAX_PLAYERS:2,buzzWindows:b.buzzWindows===true,goal,yf,yt,n,sc:[0],deck:[],i:0,buzzer:null,buzzAt:0,tried:[false],done:false,over:false,ev:null};
      if(mode==='english'&&Array.isArray(b.englishRecent))s.englishRecent=b.englishRecent.slice(-24).filter(x=>typeof x==='string'&&/^[a-f0-9]{16}$/.test(x));
      for(let j=0;j<10;j++){
        s.code=code4();
        if(await r(['SET',key(s.code),JSON.stringify(s),'NX','EX',TTL])==='OK')return res.json({pid,state:view(s,0)});
      }
      throw new Error('busy');
    }
    const code=String(b.code||'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,4);
    if(code.length!==4)return res.status(400).json({error:'Enter the 4-letter room code'});
    if(a==='token'){
      if(!FBU)return res.status(503).json({error:'Realtime not configured'});
      const raw=await r(['GET',key(code)]);
      if(!raw)return res.status(404).json({error:'Room not found or expired'});
      const s=JSON.parse(raw);
      if(s.players.findIndex(p=>p.id===b.pid)<0)return res.status(403).json({error:'Not in this room'});
      return res.json({fb:FBU});
    }
    if(a==='state'){
      const raw=await r(['GET',key(code)]);
      if(!raw)return res.status(404).json({error:'Room not found or expired'});
      let s=JSON.parse(raw);
      const me=s.players.findIndex(p=>p.id===b.pid);
      if(me<0)return res.status(403).json({error:'Not in this room'});
      const needs=s.phase==='play'&&!s.done&&(s.mode==='stopwatch'
        ?(s.swRun?Date.now()>=s.swStart+s.swDur:!!(s.swAt&&Date.now()>=s.swAt+SW_GUESS_MS))
        :((s.buzzer!==null&&Date.now()>=s.buzzAt+ANSWER_MS)||(s.buzzer===null&&s.openAt&&Date.now()>=s.openAt+buzzWindowMs(s))));
      if(needs){
        s=await withLock(code,async save=>{const s2=JSON.parse(await r(['GET',key(code)]));if(s2&&lazy(s2)){s2.v++;await save(s2)}return s2});
        if(!s)return res.status(404).json({error:'Room not found or expired'});
      }
      if(String(b.v)===String(s.v)&&!(s.buzzer!==null&&!s.done))return res.json({same:true});
      return res.json({state:view(s,me)});
    }
    let verdict=null;
    if(a==='answer'){
      const raw0=await r(['GET',key(code)]);
      if(raw0){const s0=JSON.parse(raw0);if(s0.phase==='play'&&!s0.done&&s0.buzzer!==null&&s0.players[s0.buzzer]?.id===b.pid){const q0=qOf(s0);verdict={qid:q0.id,buzzAt:s0.buzzAt,text:String(b.text||'').slice(0,120),res:await judge(String(b.text||'').slice(0,120),q0)}}}
    }
    const out=await withLock(code,async save=>{
      const raw=await r(['GET',key(code)]);
      if(!raw)return{status:404,error:'Room not found or expired'};
      const s=JSON.parse(raw);
      let me=s.players.findIndex(p=>p.id===b.pid);
      let pid=b.pid;
      if(a==='join'){
        if(me>=0)return{state:view(s,me),pid};
        if(s.phase!=='lobby')return{status:409,error:'The game has already started. Join the next room.'};
        if(s.players.length>=cap(s))return{status:409,error:'Room is full'};
        me=s.players.length;pid=crypto.randomBytes(18).toString('base64url');s.players.push({id:pid,name:uniqueName(s,name)});s.sc[me]=0;s.tried[me]=false;
      }else if(me<0)return{status:403,error:'Not in this room'};
      else if(a==='start'||a==='rematch'){
        if(a==='start'&&me!==0)return{status:403,error:'Only the host can start'};
        if(a==='start'&&s.phase!=='lobby')return{state:view(s,me)};
        if(a==='rematch'&&!s.over)return{state:view(s,me)};
        if(s.mode==='english'){
          saveLegacyEnglishHistory(s);
          const deck=englishDeal(s);
          if(!deck.length)return{status:409,error:'No unused clues left in this room. Create a new room or choose a wider year range.'};
          s.deck=deck;delete s.englishRecent;
        }
        s.phase='play';s.sc=s.players.map(()=>0);
        if(s.mode==='stopwatch'){
          s.deck=[];s.i=0;s.used=[];s.n=0;s.exhausted=s.over=false;openRound(s);
        }else{
        if(s.mode==='song')s.deck=shuffle(songPool());
        else if(s.mode==='jumble')s.deck=shuffle(await jumbleDeck());
        else if(s.mode!=='english')s.deck=shuffle(Q.filter(q=>+q.year>=(s.yf||1900)&&+q.year<=(s.yt||2100)).map(q=>q.id));
        if(!s.deck.length)return{status:409,error:'No movies in that year range'};
        s.i=0;s.used=[];s.exhausted=s.over=false;
        if(FACE(s.mode))s.cur=await popLead(s);
        else if(s.mode==='jumble')setJumble(s);
        else if(s.mode==='english')setEnglish(s);
        else if(s.mode==='song')setSong(s);
        if(FACE(s.mode)&&!s.cur)return{status:409,error:'No faces in that year range'};
        s.n=s.deck.length;openRound(s);
        }
      }else if(s.phase!=='play')return{status:409,error:'Game has not started'};
      else if(s.mode==='stopwatch'){
        if(lazy(s)){s.v++;await save(s)}
        if(a==='swstart'){
          if(me!==0)return{status:403,error:'Only the host starts the stopwatch'};
          if(!s.done&&!s.swStart&&!s.swRun){s.swStart=Date.now();s.swRun=true}
        }else if(a==='swguess'){
          const g=Math.round(Number(b.ms));
          if(!s.done&&s.swStart&&!s.swRun&&s.swG[me]===undefined&&Number.isFinite(g)){
            s.swG[me]=Math.max(0,Math.min(120000,g));
            if(s.players.every((_,i)=>s.swG[i]!==undefined))resolveStopwatch(s);
          }
        }else if(a==='next'){
          if(s.done&&!s.over)openRound(s);
        }else return{status:400,error:'Unknown action'};
      }else{
        if(lazy(s)){s.v++;await save(s)}
        if(a==='buzz'){
          if(s.done||s.buzzer!==null||s.tried[me])return{state:view(s,me),pid};
          // Only a new press can claim a reopened chance. Don't use the round index:
          // the previous reliability fix allows a late press into an untouched round.
          if(s.buzzWindows&&s.tried.some(Boolean)&&b.buzzWindow!==s.openAt)return{state:view(s,me),pid};
          s.el=(s.el||0)+(s.run?Date.now()-s.run:0);s.run=null;s.buzzer=me;s.buzzAt=Date.now();s.ev={t:'buzz',who:me};
        }else if(a==='answer'){
          if(s.buzzer!==me||s.done||!verdict||verdict.buzzAt!==s.buzzAt||qOf(s).id!==verdict.qid)return{state:view(s,me),pid};
          const q=qOf(s),text=String(b.text||'').slice(0,120);
          const ok=norm(text)===norm(q.title)||(verdict&&verdict.qid===q.id&&verdict.text===text&&verdict.res.ok);
          if(ok){
            s.sc[me]++;finishRound(s,{t:s.sc[me]>=s.goal?'win':'right',who:me,text});
          }else wrong(s,me,text,false);
        }else if(a==='next'){
          // Same reason: a stale round index must not swallow the tap. `done` makes it idempotent,
          // so a double tap advances once and the second one just returns the room.
          if(!s.done||s.over)return{state:view(s,me),pid};
          if(FACE(s.mode)){
            const last=s.i,next=await popLead(s);
            if(next){s.cur=next;openRound(s)}else{s.i=last;s.exhausted=s.over=true}
          }else if(s.i+1>=s.deck.length){s.exhausted=s.over=true}
          else{
            if(s.mode==='english'){
              saveLegacyEnglishHistory(s);
              const seen=new Set(s.englishSeen);
              do{s.i++}while(s.i<s.deck.length&&(!E[s.deck[s.i]]||seen.has(englishId(E[s.deck[s.i]]))));
              if(s.i===s.deck.length){s.i--;s.exhausted=s.over=true;s.v++;await save(s);return{state:view(s,me),pid}}
            }else s.i++;
            if(s.mode==='jumble')setJumble(s);
            else if(s.mode==='english')setEnglish(s);
            else if(s.mode==='song')setSong(s);
            openRound(s);
          }
        }else return{status:400,error:'Unknown action'};
      }
      s.v++;
      await save(s);
      return{state:view(s,me),pid};
    });
    if(out.error)return res.status(out.status||400).json({error:out.error});
    return res.json(out);
  }catch(e){
    return res.status(e.message==='busy'?503:500).json({error:e.message==='busy'?'Busy, try again':'Server error'});
  }
};
