const IMG='https://image.tmdb.org/t/p/w185';
let Q=[],TITLES=[],S={};
const $=s=>document.querySelector(s),app=$('#app');
const shuffle=a=>{a=[...a];for(let i=a.length-1;i>0;i--){const j=Math.random()*(i+1)|0;[a[i],a[j]]=[a[j],a[i]]}return a};
const norm=s=>(s||'').normalize('NFD').replace(/\p{M}/gu,'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
const NT=new Map(); // normalized -> display title
async function init(){
  Q=window.QUESTIONS;
  TITLES=window.TITLES||[];
  for(const{t,y}of TITLES){const n=norm(t);if(!NT.has(n))NT.set(n,{t,y})}
  home();
}
function suggest(q){
  const n=norm(q);if(!n)return[];
  const pre=[],sub=[];
  for(const{t,y}of TITLES){
    const m=norm(t);
    if(m.startsWith(n))pre.push({t,y});
    else if(m.includes(n))sub.push({t,y});
    if(pre.length>=8)break;
  }
  return[...pre,...sub].slice(0,8);
}
function home(){
  app.innerHTML=`<p class="msg">Two players. 4 actors appear. First to buzz types the one movie they all acted in.</p>
  <label>Player 1 (key A)</label><input id="n1" value="Player 1">
  <label>Player 2 (key L)</label><input id="n2" value="Player 2">
  <label>First to (points)</label><input id="goal" type="number" value="5" min="1" max="20">
  <button class="big" id="go">Start</button>
  <p class="small">${Q.length} Telugu movies, ${TITLES.length} titles in suggestions. This product uses the TMDB API but is not endorsed or certified by TMDB.</p>`;
  $('#go').onclick=()=>{S={n:[$('#n1').value||'P1',$('#n2').value||'P2'],sc:[0,0],goal:+$('#goal').value||5,deck:shuffle(Q),i:-1};next()};
}
function next(){
  S.i++;S.buzzer=null;S.tried=[false,false];S.done=false;
  S.q=S.deck[S.i];
  render('Buzz first! (P1: A, P2: L)');
}
function render(msg,reveal){
  const q=S.q;
  app.innerHTML=`<div class="score">${[0,1].map(i=>`<div class="p ${S.buzzer===i?'on':''} ${S.tried[i]?'lock':''}">${S.n[i]}<b>${S.sc[i]}/${S.goal}</b></div>`).join('')}</div>
  <div class="photos">${q.actors.map(a=>`<div style="background-image:url(${IMG}${a.photo})">${reveal?`<span>${a.name}</span>`:''}</div>`).join('')}</div>
  <div class="msg">${msg}</div>
  ${S.buzzer===null&&!S.done?`<div class="buzz"><button id="b0" ${S.tried[0]?'disabled':''}>${S.n[0]}</button><button id="b1" ${S.tried[1]?'disabled':''}>${S.n[1]}</button></div>`:''}
  ${S.buzzer!==null&&!S.done?`<div class="ans"><input id="ain" placeholder="Type the movie name…" autocomplete="off" autocapitalize="words" enterkeyhint="go"><ul class="sugg" id="sug" hidden></ul><button class="go" id="sub">Answer</button></div>`:''}
  ${S.done?`<div class="ans"><input disabled value="${q.title.replace(/"/g,'&quot;')} (${q.year})"></div><button class="big" id="nx">${S.over?'Play again':'Next'}</button>`:''}`;
  if($('#b0')){$('#b0').onclick=()=>buzz(0);$('#b1').onclick=()=>buzz(1)}
  if($('#nx'))$('#nx').onclick=S.over?home:next;
  const inp=$('#ain');
  if(inp){
    inp.focus();
    const sug=$('#sug');let hi=-1,items=[];
    const paint=()=>{
      items=suggest(inp.value);hi=-1;
      if(!items.length){sug.hidden=true;return}
      sug.hidden=false;
      sug.innerHTML=items.map((x,i)=>`<li data-i="${i}">${x.t}${x.y?`<small>${x.y}</small>`:''}</li>`).join('');
      sug.querySelectorAll('li').forEach(li=>{
        li.onpointerdown=e=>{e.preventDefault();submit(items[+li.dataset.i].t)};
      });
    };
    const sub=$('#sub');
    const submit=text=>{const v=(text!==undefined?text:inp.value).trim();if(v)answer(v)};
    inp.addEventListener('input',paint);
    inp.addEventListener('keydown',e=>{
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();if(!items.length)return;
        hi=(hi+(e.key==='ArrowDown'?1:-1)+items.length)%items.length;
        sug.querySelectorAll('li').forEach((li,i)=>li.classList.toggle('hi',i===hi));
      }else if(e.key==='Enter'){
        e.preventDefault();submit(hi>=0?items[hi].t:undefined);
      }else if(e.key==='Escape'){sug.hidden=true}
    });
    sub.onclick=()=>submit();
    inp.addEventListener('blur',()=>setTimeout(()=>sug.hidden=true,150));
  }
}
function buzz(i){if(S.buzzer!==null||S.done||S.tried[i])return;S.buzzer=i;render(`${S.n[i]} buzzed! Type the movie name.`)}
function answer(o){
  const i=S.buzzer;if(i===null||S.done)return;
  const right=norm(o)===norm(S.q.title);
  if(right){S.sc[i]++;S.done=true;
    if(S.sc[i]>=S.goal){S.over=true;render(`🏆 ${S.n[i]} WINS! It was ${S.q.title} (${S.q.year})`,true);confetti();return}
    render(`✅ ${S.n[i]} is right: ${S.q.title} (${S.q.year})`,true);
  }else{
    S.tried[i]=true;S.buzzer=null;
    if(S.tried[0]&&S.tried[1]){S.done=true;render(`Nobody got it. It was ${S.q.title} (${S.q.year})`,true)}
    else render(`❌ "${o}" is wrong. ${S.n[1-i]}, buzz!`);
  }
}
addEventListener('keydown',e=>{
  if(e.target&&/^(INPUT|TEXTAREA)$/.test(e.target.tagName))return;
  if(!S.q||S.over&&S.done)return;const k=e.key.toLowerCase();if(k==='a')buzz(0);if(k==='l')buzz(1);
  if(S.done&&(e.key==='Enter'||e.key===' ')&&$('#nx'))$('#nx').click()});
function confetti(){const c=$('#c'),x=c.getContext('2d');c.width=innerWidth;c.height=innerHeight;
  const P=Array.from({length:160},()=>({x:Math.random()*c.width,y:-Math.random()*c.height,v:2+Math.random()*4,r:3+Math.random()*5,h:Math.random()*360}));
  let f=0;(function t(){x.clearRect(0,0,c.width,c.height);P.forEach(p=>{p.y+=p.v;x.fillStyle=`hsl(${p.h},90%,60%)`;x.fillRect(p.x,p.y,p.r,p.r*1.6)});if(f++<260)requestAnimationFrame(t);else x.clearRect(0,0,c.width,c.height)})()}
init();
