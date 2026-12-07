// Online 2-player room API. State lives in Upstash Redis (REST). All game decisions are made here.
const URL_=process.env.KV_REST_API_URL||process.env.UPSTASH_REDIS_REST_URL;
const TOK=process.env.KV_REST_API_TOKEN||process.env.UPSTASH_REDIS_REST_TOKEN;
const Q=require('./_q.json');
const TTL=6*3600, ANSWER_MS=20000;
const TMDB=process.env.TMDB_API_KEY||'';
const ABLY=process.env.ABLY_API_KEY||'';
const crypto=require('crypto');
// Push the new room state to both phones (Ably). Best effort: phones still poll slowly as a fallback.
let SRV=null;
// Server-side token (publish only, identified client "srv"): Ably needs an identified client on this account type.
async function srvTok(){
  if(SRV&&SRV.exp>Date.now()+120000)return SRV.tok;
  const keyName=ABLY.split(':')[0],secret=ABLY.slice(keyName.length+1);
  const capability=JSON.stringify({'ttb-*':['publish']});
  const ttl=3600000,timestamp=Date.now(),nonce=rid(16),clientId='srv';
  const mac=crypto.createHmac('sha256',secret).update([keyName,ttl,capability,clientId,timestamp,nonce].join('\n')+'\n').digest('base64');
  const x=await fetch('https://rest.ably.io/keys/'+keyName+'/requestToken',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({keyName,ttl,capability,clientId,timestamp,nonce,mac})});
  const d=await x.json();if(!d.token)throw new Error('ably token');
  SRV={tok:d.token,exp:d.expires||Date.now()+ttl};return SRV.tok;
}
async function pub(code,s){
  if(!ABLY)return;
  const c=new AbortController(),t=setTimeout(()=>c.abort(),3000);
  try{
    const tok=await srvTok();
    const x=await fetch('https://rest.ably.io/channels/ttb-'+code+'/messages',{method:'POST',signal:c.signal,
      headers:{Authorization:'Bearer '+Buffer.from(tok).toString('base64'),'Content-Type':'application/json'},
      body:JSON.stringify({name:'s',data:JSON.stringify(view(s,-1))})});
    if(x.status===401)SRV=null;
  }catch(e){SRV=null}finally{clearTimeout(t)}
}
// Signed token request: lets a player's browser subscribe (only) to their own room channel. The key never leaves the server.
function tokenRequest(code,clientId){
  const keyName=ABLY.split(':')[0],secret=ABLY.slice(keyName.length+1);
  const capability=JSON.stringify({['ttb-'+code]:['subscribe']});
  const ttl=3600000,timestamp=Date.now(),nonce=rid(16);
  const mac=crypto.createHmac('sha256',secret).update([keyName,ttl,capability,clientId,timestamp,nonce].join('\n')+'\n').digest('base64');
  return{keyName,ttl,capability,clientId,timestamp,nonce,mac};
}
async function tm(path,params){
  const u=new URL('https://api.themoviedb.org/3'+path);
  for(const k in params||{})u.searchParams.set(k,params[k]);
  const h={};
  if(TMDB.length>40)h.Authorization='Bearer '+TMDB;else u.searchParams.set('api_key',TMDB);
  const c=new AbortController(),t=setTimeout(()=>c.abort(),4000);
  try{const x=await fetch(u,{headers:h,signal:c.signal});if(!x.ok)throw new Error('tmdb '+x.status);return await x.json()}finally{clearTimeout(t)}
}
// Correct if the typed movie is the stored one, or any movie whose TMDB cast has all shown actors.
async function judge(text,q){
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
const qOf=s=>Q.find(q=>q.id===s.deck[s.i]);
function view(s,me){
  const q=s.phase==='lobby'?null:qOf(s);
  const left=s.buzzer!==null&&!s.done?Math.max(0,s.buzzAt+ANSWER_MS-Date.now()):0;
  return{v:s.v,code:s.code,phase:s.phase,players:s.players.map(p=>p.name),me,goal:s.goal,yf:s.yf,yt:s.yt,n:s.n,sc:s.sc,
    qid:q?q.id:null,i:s.i,buzzer:s.buzzer,tried:s.tried,done:s.done,over:s.over,ev:s.ev,left,
    reveal:s.done&&q?{title:q.title,year:q.year}:null};
}
function lazy(s){ // answer timeout; also end the round if the other player never buzzes
  if(s.phase==='play'&&!s.done&&s.buzzer===null&&s.openAt&&Date.now()>s.openAt+ANSWER_MS){s.done=true;s.ev={t:'none',who:s.tried[0]?0:1,text:''};return true}
  if(s.phase==='play'&&!s.done&&s.buzzer!==null&&Date.now()>s.buzzAt+ANSWER_MS){wrong(s,s.buzzer,'(no answer)',true);return true}
  return false;
}
function wrong(s,i,text,timeout){
  s.tried[i]=true;s.buzzer=null;s.openAt=Date.now();
  if(s.tried[0]&&s.tried[1]){s.done=true;s.ev={t:'none',who:i,text}}
  else s.ev={t:timeout?'timeout':'wrong',who:i,text};
}
async function withLock(code,fn){
  const lk='ttb:lock:'+code,tok=rid(8);
  for(let n=0;n<25;n++){
    if(await r(['SET',lk,tok,'NX','PX',3000])==='OK'){
      try{return await fn()}finally{await r(['DEL',lk])}
    }
    await new Promise(z=>setTimeout(z,60));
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
      if(!Q.some(q=>+q.year>=yf&&+q.year<=yt))return res.status(400).json({error:'No movies in that year range'});
      const n=Q.filter(q=>+q.year>=yf&&+q.year<=yt).length;
      const s={v:1,code,phase:'lobby',players:[{id:pid,name:name||'Player 1'}],goal,yf,yt,n,sc:[0,0],deck:[],i:0,buzzer:null,buzzAt:0,tried:[false,false],done:false,over:false,ev:null};
      await r(['SET',key(code),JSON.stringify(s),'EX',TTL]);
      return res.json({pid,state:view(s,0)});
    }
    const code=String(b.code||'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,4);
    if(code.length!==4)return res.status(400).json({error:'Enter the 4-letter room code'});
    if(a==='token'){
      if(!ABLY)return res.status(503).json({error:'Realtime not configured'});
      const raw=await r(['GET',key(code)]);
      if(!raw)return res.status(404).json({error:'Room not found or expired'});
      const s=JSON.parse(raw);
      if(s.players.findIndex(p=>p.id===b.pid)<0)return res.status(403).json({error:'Not in this room'});
      return res.json({token:tokenRequest(code,String(b.pid))});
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
        s.openAt=0;s.phase='play';s.sc=[0,0];s.deck=shuffle(Q.filter(q=>+q.year>=(s.yf||1900)&&+q.year<=(s.yt||2100)).map(q=>q.id));if(!s.deck.length)s.deck=shuffle(Q.map(q=>q.id));s.i=0;s.buzzer=null;s.tried=[false,false];s.done=false;s.over=false;s.ev=null;
      }else if(s.phase!=='play')return{status:409,error:'Game has not started'};
      else{
        lazy(s);
        if(a==='buzz'){
          if(s.done||s.buzzer!==null||s.tried[me])return{state:view(s,me),pid};
          if(b.i!==undefined&&b.i!==s.i)return{state:view(s,me),pid};
          s.buzzer=me;s.buzzAt=Date.now();s.ev={t:'buzz',who:me};
        }else if(a==='answer'){
          if(s.buzzer!==me||s.done)return{state:view(s,me),pid};
          const q=qOf(s),text=String(b.text||'').slice(0,120);
          const ok=norm(text)===norm(q.title)||(verdict&&verdict.qid===q.id&&verdict.text===text&&verdict.res.ok);
          if(ok){
            s.sc[me]++;s.done=true;s.buzzer=null;
            if(s.sc[me]>=s.goal){s.over=true;s.ev={t:'win',who:me,text}}else s.ev={t:'right',who:me,text};
          }else wrong(s,me,text,false);
        }else if(a==='next'){
          if(!s.done||s.over||b.i!==s.i)return{state:view(s,me),pid};
          s.openAt=0;s.i=(s.i+1)%s.deck.length;s.buzzer=null;s.tried=[false,false];s.done=false;s.ev=null;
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
