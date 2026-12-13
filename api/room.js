// Online 2-player room API. State lives in Upstash Redis (REST). All game decisions are made here.
const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOK=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
const Q=require('./_q.json');
const E=require('./_e.json');
const TTL=6*3600, ANSWER_MS=20000;
const TMDB=process.env.TMDB_API_KEY||'';
const FBU=(process.env.FIREBASE_DB_URL||'').replace(/\/+$/,'');
const FBS=process.env.FIREBASE_DB_SECRET||'';
const crypto=require('crypto');
// Push the new room state to both phones through Firebase Realtime Database (they stream it). Best effort: phones still poll slowly as a safety net.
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
  let best=null;
  for(let pass=0;pass<2;pass++){
    for(let k=0;k<45&&k<s.deck.length;k+=3){
      const idx=[0,1,2].map(j=>(s.i+k+j)%s.deck.length);
      const res=await Promise.all(idx.map(i=>leadsFor(Q.find(q=>q.id===s.deck[i]))));
      for(let j=0;j<3;j++){
        const ok=res[j].filter(p=>!s.used.includes(p.name));
        const pp=ok.filter(p=>p.pop>=POP_MIN);
        if(pp.length){const p=pp[Math.random()*pp.length|0];s.i=idx[j];s.used.push(p.name);return{name:p.name,photo:p.photo}}
        for(const p of ok)if(!best||p.pop>best.p.pop){best={p,i:idx[j]}}
      }
    }
    if(best){s.i=best.i;s.used.push(best.p.name);return{name:best.p.name,photo:best.p.photo}}
    s.used=[]; // everyone used: start over
  }
  const q=Q.find(q=>q.id===s.deck[s.i]);return{name:((q&&q.a)||[])[0]||'Unknown',photo:''};
}
// Jumble mode: Telugu films rated above 50% on TMDB (vote_average >= 5/10, at least 10 votes). Cached per instance.
let JD=null;
async function jumbleDeck(){
  if(JD&&Date.now()-JD.at<3600000)return JD.list;
  const seen=new Map();
  if(TMDB){
    try{
      for(let page=1;page<=8;page++){
        const d=await tm('/discover/movie',{with_original_language:'te',sort_by:'popularity.desc','vote_average.gte':'5','vote_count.gte':'10',page:String(page)});
        for(const m of d.results||[]){
          const t=String(m.title||'').trim(),n=norm(t);
          if(n.length<2||seen.has(n))continue;
          seen.set(n,{id:n,title:t,year:(m.release_date||'').slice(0,4)});
        }
        if(page>=(d.total_pages||1))break;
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
function setEnglish(s){const it=E[s.deck[s.i]]||{};s.cur={title:it.title||'',year:it.year||'',en:it.en||'',al:it.al||[]};}
function lev1(a,b){if(Math.abs(a.length-b.length)>1)return false;let i=0;while(i<a.length&&i<b.length&&a[i]===b[i])i++;if(i===a.length&&i===b.length)return true;if(a.length===b.length)return a.slice(i+1)===b.slice(i+1);if(a.length>b.length)return a.slice(i+1)===b.slice(i);return a.slice(i)===b.slice(i+1)}
// Correct if the typed movie is the stored one, or any movie whose TMDB cast has all shown actors.
async function judge(text,q){
  if(q.jumble){const a=norm(text).replace(/ /g,''),b=norm(q.title).replace(/ /g,'');return{ok:!!a&&a===b}}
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
const rid=n=>{const c='abcdefghijklmnopqrstuvwxyz0123456789';let s='';for(let i=0;i<n;i++)s+=c[Math.random()*c.length|0];return s};
const code4=()=>{const c='ABCDEFGHJKLMNPQRSTUVWXYZ';let s='';for(let i=0;i<4;i++)s+=c[Math.random()*c.length|0];return s};
const key=c=>'ttb:room:'+c;
const FACE=m=>m==='blur'||m==='crop';
const actorsIn=(yf,yt)=>{const seen=new Set(),out=[];for(const q of Q){if(+q.year<yf||+q.year>yt)continue;for(const n of (q.a||[]).slice(0,3)){if(!seen.has(n)){seen.add(n);out.push(n)}}}return out};
const qOf=s=>s.mode==='english'?{id:'en'+((s.cur||{}).title||''),title:(s.cur||{}).title||'',year:(s.cur||{}).year||'',english:true,al:(s.cur||{}).al||[]}:FACE(s.mode)?{id:(s.cur||{}).name||'',title:(s.cur||{}).name||'',year:'',face:true}:s.mode==='jumble'?{id:(s.cur||{}).title||'',title:(s.cur||{}).title||'',year:(s.cur||{}).year||'',jumble:true}:Q.find(q=>q.id===s.deck[s.i]);
function view(s,me){
  const q=s.phase==='lobby'?null:qOf(s);
  const left=s.buzzer!==null&&!s.done?Math.max(0,s.buzzAt+ANSWER_MS-Date.now()):0;
  return{v:s.v,mode:s.mode||'movie',code:s.code,phase:s.phase,players:s.players.map(p=>p.name),me,goal:s.goal,yf:s.yf,yt:s.yt,n:s.n,sc:s.sc,
    qid:q?q.id:null,i:s.i,buzzer:s.buzzer,tried:s.tried,done:s.done,over:s.over,ev:s.ev,left,oleft:(!s.done&&s.buzzer===null&&s.openAt)?Math.max(0,s.openAt+ANSWER_MS-Date.now()):0,
    ph:(s.cur&&s.cur.photo)||'',jb:s.mode==='jumble'?((s.cur&&s.cur.jb)||''):'',el:s.run?(s.el||0)+Date.now()-s.run:(s.el||0),
    clue:s.mode==='english'?((s.cur&&s.cur.en)||''):'',reveal:s.done&&q?{title:q.title,year:q.year}:null};
}
function lazy(s){ // answer timeout; also end the round if the other player never buzzes
  if(s.phase==='play'&&!s.done&&s.buzzer===null&&s.openAt&&Date.now()>s.openAt+ANSWER_MS){s.done=true;s.ev={t:'none',who:s.tried[0]?0:1,text:''};return true}
  if(s.phase==='play'&&!s.done&&s.buzzer!==null&&Date.now()>s.buzzAt+ANSWER_MS){wrong(s,s.buzzer,'(no answer)',true);return true}
  return false;
}
function wrong(s,i,text,timeout){
  s.tried[i]=true;s.buzzer=null;s.openAt=Date.now();s.run=Date.now();
  if(s.tried[0]&&s.tried[1]){s.done=true;s.ev={t:'none',who:i,text}}
  else s.ev={t:timeout?'timeout':'wrong',who:i,text};
}
async function withLock(code,fn){
  const lk='ttb:lock:'+code,tok=rid(8);
  for(let n=0;n<40;n++){
    if(await r(['SET',lk,tok,'NX','PX',9000])==='OK'){
      try{return await fn()}finally{await r(['DEL',lk])}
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
      let code;for(let n=0;n<10;n++){code=code4();if(!(await r(['EXISTS',key(code)])))break}
      const pid=rid(16);
      const goal=Math.min(20,Math.max(1,parseInt(b.goal)||5));
      let yf=parseInt(b.yf),yt=parseInt(b.yt);if(!(yf>=1900&&yf<=2100))yf=1900;if(!(yt>=1900&&yt<=2100))yt=2100;if(yf>yt){const t=yf;yf=yt;yt=t}
      const mode=['blur','crop','jumble','english'].includes(b.mode)?b.mode:'movie';
      // English-title mode filters its own deck by year, so check that deck's range, not the movie pool's.
      if(mode==='english'){
        const inE=E.filter(x=>+x.year>=yf&&+x.year<=yt);
        if(!inE.length){
          const ys=E.map(x=>+x.year).filter(Boolean),lo=Math.min.apply(null,ys),hi=Math.max.apply(null,ys);
          return res.status(400).json({error:'No English-title movies between '+yf+' and '+yt+'. The deck covers '+lo+' to '+hi+' - widen the range.'});
        }
      }else if(!Q.some(q=>+q.year>=yf&&+q.year<=yt))return res.status(400).json({error:'No movies in that year range'});
      let n=Q.filter(q=>+q.year>=yf&&+q.year<=yt).length;
      if(mode==='jumble')n=(await jumbleDeck()).length;
      if(mode==='english')n=E.filter(x=>+x.year>=yf&&+x.year<=yt).length;
      const s={v:1,mode,code,phase:'lobby',players:[{id:pid,name:name||'Player 1'}],goal,yf,yt,n,sc:[0,0],deck:[],i:0,buzzer:null,buzzAt:0,tried:[false,false],done:false,over:false,ev:null};
      await r(['SET',key(code),JSON.stringify(s),'EX',TTL]);
      return res.json({pid,state:view(s,0)});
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
      const needs=s.phase==='play'&&!s.done&&((s.buzzer!==null&&Date.now()>s.buzzAt+ANSWER_MS)||(s.buzzer===null&&s.openAt&&Date.now()>s.openAt+ANSWER_MS));
      if(needs){
        s=await withLock(code,async()=>{const s2=JSON.parse(await r(['GET',key(code)]));if(lazy(s2)){s2.v++;await r(['SET',key(code),JSON.stringify(s2),'EX',TTL]);await pub(code,s2)}return s2});
      }
      if(String(b.v)===String(s.v)&&!(s.buzzer!==null&&!s.done))return res.json({same:true});
      return res.json({state:view(s,me)});
    }
    let verdict=null;
    if(a==='answer'){
      const raw0=await r(['GET',key(code)]);
      if(raw0){const s0=JSON.parse(raw0);if(s0.phase==='play'&&s0.deck.length){const q0=qOf(s0);verdict={qid:q0.id,text:String(b.text||'').slice(0,120),res:await judge(String(b.text||'').slice(0,120),q0)}}}
    }
    const out=await withLock(code,async()=>{
      const raw=await r(['GET',key(code)]);
      if(!raw)return{status:404,error:'Room not found or expired'};
      const s=JSON.parse(raw);
      let me=s.players.findIndex(p=>p.id===b.pid);
      let pid=b.pid;
      if(a==='join'){
        if(me>=0)return{state:view(s,me),pid};
        if(s.players.length>=2)return{status:409,error:'Room is full'};
        pid=rid(16);s.players.push({id:pid,name:name||'Player 2'});me=1;
        if(s.players[0].name===s.players[1].name)s.players[1].name+=' 2';
      }else if(me<0)return{status:403,error:'Not in this room'};
      else if(a==='start'||a==='rematch'){
        if(s.players.length<2)return{status:409,error:'Waiting for the other player'};
        if(a==='start'&&me!==0)return{status:403,error:'Only the host can start'};
        if(a==='start'&&s.phase!=='lobby')return{state:view(s,me)};
        if(a==='rematch'&&!s.over)return{state:view(s,me)};
        s.openAt=0;s.phase='play';s.sc=[0,0];if(s.mode==='jumble'){s.deck=shuffle(await jumbleDeck())}else if(s.mode==='english'){s.deck=shuffle(E.map((x,k)=>k).filter(k=>+E[k].year>=(s.yf||1900)&&+E[k].year<=(s.yt||2100)));if(!s.deck.length)s.deck=shuffle(E.map((x,k)=>k))}else{s.deck=shuffle(Q.filter(q=>+q.year>=(s.yf||1900)&&+q.year<=(s.yt||2100)).map(q=>q.id));if(!s.deck.length)s.deck=shuffle(Q.map(q=>q.id))}s.i=0;s.used=[];if(FACE(s.mode))s.cur=await popLead(s);else if(s.mode==='jumble'){setJumble(s);s.n=s.deck.length}else if(s.mode==='english'){setEnglish(s);s.n=s.deck.length}s.el=0;s.run=Date.now();s.buzzer=null;s.tried=[false,false];s.done=false;s.over=false;s.ev=null;
      }else if(s.phase!=='play')return{status:409,error:'Game has not started'};
      else{
        lazy(s);
        if(a==='buzz'){
          if(s.done||s.buzzer!==null||s.tried[me])return{state:view(s,me),pid};
          // A buzz is never dropped because the phone's copy of the round index is a beat behind:
          // the phase/buzzer/tried guards above already decide whether this round is open.
          s.el=(s.el||0)+(s.run?Date.now()-s.run:0);s.run=null;s.buzzer=me;s.buzzAt=Date.now();s.ev={t:'buzz',who:me};
        }else if(a==='answer'){
          if(s.buzzer!==me||s.done)return{state:view(s,me),pid};
          const q=qOf(s),text=String(b.text||'').slice(0,120);
          const ok=norm(text)===norm(q.title)||(verdict&&verdict.qid===q.id&&verdict.text===text&&verdict.res.ok);
          if(ok){
            s.sc[me]++;s.done=true;s.buzzer=null;
            if(s.sc[me]>=s.goal){s.over=true;s.ev={t:'win',who:me,text}}else s.ev={t:'right',who:me,text};
          }else wrong(s,me,text,false);
        }else if(a==='next'){
          // Same reason: a stale round index must not swallow the tap. `done` makes it idempotent,
          // so a double tap advances once and the second one just returns the room.
          if(!s.done||s.over)return{state:view(s,me),pid};
          s.openAt=0;s.i=(s.i+1)%s.deck.length;if(FACE(s.mode))s.cur=await popLead(s);else if(s.mode==='jumble')setJumble(s);else if(s.mode==='english')setEnglish(s);s.el=0;s.run=Date.now();s.buzzer=null;s.tried=[false,false];s.done=false;s.ev=null;
        }else return{status:400,error:'Unknown action'};
      }
      s.v++;
      await r(['SET',key(code),JSON.stringify(s),'EX',TTL]);
      await pub(code,s);
      return{state:view(s,me),pid};
    });
    if(out.error)return res.status(out.status||400).json({error:out.error});
    return res.json(out);
  }catch(e){
    return res.status(e.message==='busy'?503:500).json({error:e.message==='busy'?'Busy, try again':'Server error'});
  }
};
