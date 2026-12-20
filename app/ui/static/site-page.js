/* LiquidLAMMPS website page script (home view). Copied from the website; the assistant,
   script doctor and crash diagnosis call the local backend through live.js. */
{
const $=s=>document.querySelector(s);
const RM=matchMedia('(prefers-reduced-motion: reduce)').matches;
const FINE=matchMedia('(pointer: fine)').matches && !RM;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt=v=>String(+(+v).toFixed(2));

if(FINE)document.documentElement.classList.add('fine');

/* ---------- Shared colour map ---------- */
const STOPS=[[0,[60,62,70]],[.3,[150,152,160]],[.55,[244,244,245]],[.78,[160,196,255]],[1,[50,145,255]]];
function cmap(t){t=Math.max(0,Math.min(1,t));for(let k=1;k<STOPS.length;k++){if(t<=STOPS[k][0]){const [a,ca]=STOPS[k-1],[b,cb]=STOPS[k],u=(t-a)/(b-a);return ca.map((v,i)=>Math.round(v+(cb[i]-v)*u))}}return STOPS[4][1]}
const pad=(v,n)=>String(v).padStart(n);
const sstep=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t)};

/* ---------- Hero: install command ---------- */
$('#heroCmd')?.addEventListener('click',e=>{const b=e.currentTarget;navigator.clipboard.writeText('git clone https://github.com/saihardhikreddy/Lammps-AI.git && cd Lammps-AI && ./run.sh').then(()=>{b.classList.add('done');b.querySelector('b').textContent='Copied'},()=>{b.querySelector('b').textContent='Select to copy'});setTimeout(()=>{b.classList.remove('done');b.querySelector('b').textContent='Copy'},1800)});

/* ---------- Hero: 3D atom box ---------- */
const box={cv:$('#dBox'),kind:'ar',melt:0,heat:0,t:0,vis:true};
box.ctx=box.cv.getContext('2d');
const rnd=(()=>{let a=7;return()=>{a=(a*16807)%2147483647;return a/2147483647}})();
function lattice(kind){
  const pts=[];
  if(kind==='w'){const n=4;for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let k=0;k<n;k++)pts.push([(i+.5)/n*2-1,(j+.5)/n*2-1,(k+.5)/n*2-1])}
  else{const n=3,b=[[0,0,0],[.5,.5,0],[.5,0,.5],[0,.5,.5]];for(let i=0;i<n;i++)for(let j=0;j<n;j++)for(let k=0;k<n;k++)for(const q of b)pts.push([(i+q[0]+.25)/n*2-1,(j+q[1]+.25)/n*2-1,(k+q[2]+.25)/n*2-1])}
  return pts.map(p=>{const u=[rnd()-.5,rnd()-.5,rnd()-.5],l=Math.hypot(...u);const un=u.map(x=>x/l);let v=[un[1],-un[0],0];const vl=Math.hypot(...v)||1;v=v.map(x=>x/vl);const w=[un[1]*v[2]-un[2]*v[1],un[2]*v[0]-un[0]*v[2],un[0]*v[1]-un[1]*v[0]];
    return{p,ph:[rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3,rnd()*6.3],f:[.7+rnd(),.7+rnd(),.7+rnd()],u:un,w,a0:rnd()*6.3}});
}
const LAT={ar:lattice('ar'),al:lattice('al'),w:lattice('w')};
function ball(rgb){const S=64,c=document.createElement('canvas');c.width=c.height=S;const x=c.getContext('2d'),m=S/2,R=S*.42,[r,g,b]=rgb;
  const gr=x.createRadialGradient(m-R*.35,m-R*.4,R*.08,m,m,R);gr.addColorStop(0,`rgb(${Math.min(255,r+100)},${Math.min(255,g+100)},${Math.min(255,b+100)})`);gr.addColorStop(.55,`rgb(${r},${g},${b})`);gr.addColorStop(1,`rgb(${r*.35|0},${g*.35|0},${b*.35|0})`);
  x.fillStyle=gr;x.beginPath();x.arc(m,m,R,0,7);x.fill();return c}
const BALLS={ar:ball([228,228,231]),H:ball([235,245,247]),O:ball([124,176,255])};
const AL=Array.from({length:12},(_,i)=>{const k=i/11;return ball([190+65*k|0,205-80*k|0,215-130*k|0])});
function fitBox(){const r=box.cv.getBoundingClientRect(),d=Math.min(2,devicePixelRatio||1);box.W=r.width;box.H=r.height;box.d=d;box.cv.width=Math.max(1,r.width*d|0);box.cv.height=Math.max(1,r.height*d|0)}
fitBox();const boxRO=new ResizeObserver(fitBox);boxRO.observe(box.cv);
const boxIO=new IntersectionObserver(e=>{box.vis=e[0].isIntersecting});boxIO.observe(box.cv);
function drawBox(){
  const {ctx,W,H,d,t,melt}=box;if(!W||!H)return;
  ctx.setTransform(d,0,0,d,0,0);ctx.clearRect(0,0,W,H);
  const ang=t*.32,ca=Math.cos(ang),sa=Math.sin(ang),tl=.42,ct=Math.cos(tl),st=Math.sin(tl);
  const sc=Math.min(W,H)*.29,cx=W/2,cy=H/2;
  const proj=(x,y,z)=>{const X=x*ca+z*sa,Z=-x*sa+z*ca;const Y=y*ct-Z*st,Z2=y*st+Z*ct;const pz=3.4/(3.4+Z2);return[cx+X*sc*pz,cy+Y*sc*pz,Z2,pz]};
  // box edges
  ctx.strokeStyle='rgba(200,200,208,.22)';ctx.lineWidth=1;ctx.beginPath();
  const B=1.08,cs=[];for(const x of[-B,B])for(const y of[-B,B])for(const z of[-B,B])cs.push([x,y,z]);
  for(let i=0;i<8;i++)for(let j=i+1;j<8;j++){let df=0;for(let k=0;k<3;k++)if(cs[i][k]!==cs[j][k])df++;if(df===1){const a=proj(...cs[i]),b=proj(...cs[j]);ctx.moveTo(a[0],a[1]);ctx.lineTo(b[0],b[1])}}
  ctx.stroke();
  const L=LAT[box.kind],items=[];
  const amp=.025+melt*.2,dr=melt*.22;
  for(const a of L){
    const o=[0,1,2].map(k=>a.p[k]+amp*Math.sin(t*a.f[k]*2.2+a.ph[k])+dr*Math.sin(t*.35*a.f[k]+a.ph[k+3]));
    for(let k=0;k<3;k++)o[k]=Math.max(-1.02,Math.min(1.02,o[k]));
    if(box.kind==='w'){
      const an=a.a0+t*(.4+melt*1.6)*a.f[0],r=.11;
      for(const s of[-.955,.955]){const c=Math.cos(an+s)*r,sn=Math.sin(an+s)*r;items.push([proj(o[0]+c*a.u[0]+sn*a.w[0],o[1]+c*a.u[1]+sn*a.w[1],o[2]+c*a.u[2]+sn*a.w[2]),BALLS.H,.075])}
      items.push([proj(...o),BALLS.O,.13]);
    }else items.push([proj(...o),box.kind==='al'?AL[Math.min(11,box.heat*11|0)]:BALLS.ar,.135]);
  }
  items.sort((p,q)=>q[0][2]-p[0][2]);
  for(const [[x,y,,pz],img,r] of items){const R=r*sc*pz;ctx.globalAlpha=.55+.45*pz;ctx.drawImage(img,x-R*1.19,y-R*1.19,R*2.38,R*2.38)}
  ctx.globalAlpha=1;
}
(function boxLoop(){requestAnimationFrame(boxLoop);if(!box.vis||document.hidden)return;if(!RM)box.t+=1/60;drawBox()})();

/* ---------- Hero: workflow replay ---------- */
const SCEN=[
  {kind:'ar',q:'Calculate the diffusion coefficient of liquid argon at 85 K',steps:['Intent parsed','85 K → T* 0.71','Validator passed'],
   script:()=>ljScript(0.71,'NVE','msd'),stages:[[0,'Minimize'],[.12,'NVT equilibration, T* 0.71'],[.4,'NVE production · MSD']],
   head:'   Step    Temp  c_cMSD[4]  v_D_fit',
   row:(p,n)=>{const st=n*100,t=st*.005,msd=6*.034*t+.12;return `${pad(st,7)} ${pad((.71+(Math.random()-.5)*.03).toFixed(3),7)} ${pad(msd.toFixed(3),10)} ${pad((.034+(1-p)*.02*(Math.random()-.3)).toFixed(4),8)}`},
   melt:p=>sstep(.05,.35,p),res:['D* = 0.034','σ²/τ ≈ 1.9 × 10⁻⁵ cm²/s, fitted by LAMMPS in-run as v_D_fit']},
  {kind:'w',q:'Generate liquid water at 300 K using NVT',steps:['Intent parsed','SPC/E · PPPM · SHAKE','Validator passed'],
   script:()=>waterScript('300','NVT'),stages:[[0,'Minimize, then SHAKE'],[.15,'NVT equilibration, 300 K'],[.5,'NVT production']],
   head:'   Step    Temp   PotEng  Density',
   row:(p,n)=>`${pad(n*100,7)} ${pad((300+(Math.random()-.5)*9).toFixed(1),7)} ${pad((-2441+(Math.random()-.5)*30+(1-p)*60).toFixed(0),8)} ${pad((1+(Math.random()-.5)*.004).toFixed(3),8)}`,
   melt:p=>.35+.65*sstep(0,.3,p),res:['−11.3 kcal/mol','per molecule, density 1.00 g/cm³: matches published SPC/E']},
  {kind:'al',q:'Simulate molten aluminium at 1200 K',steps:['Intent parsed','Above T_m 933 K','Validator passed'],
   script:()=>metalScript(METALS.aluminum,'1200',1500,'NVT'),stages:[[0,'Superheat to 1500 K, 0 bar'],[.4,'Hold: the crystal melts'],[.62,'Cool to 1200 K · NPT'],[.82,'NVT production']],
   head:'   Step    Temp   PotEng   Volume',
   row:(p,n)=>{const T=p<.4?300+1200*p/.4:p<.62?1500:p<.82?1500-300*(p-.62)/.2:1200,m=sstep(.3,.55,p);return `${pad(n*100,7)} ${pad((T+(Math.random()-.5)*20).toFixed(0),7)} ${pad((-1680+T*.19+m*48).toFixed(0),8)} ${pad((8304*(1+.0000135*(T-300)+m*.145)).toFixed(0),8)}`},
   heat:p=>p<.4?p/.4:p<.62?1:p<.82?1-.35*(p-.62)/.2:.65,
   melt:p=>sstep(.3,.55,p),res:['+16 % volume','the superheated crystal really melts, and MSD keeps growing']}
];
const dT=$('#dTyped'),dS=$('#dSteps'),dC=$('#dCode'),dSt=$('#dStage'),dP=$('#dProg'),dR=$('#dRes');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
async function visibleWait(){while(document.hidden||!box.vis)await sleep(400)}
async function play(sc){
  box.kind=sc.kind;box.melt=0;box.heat=0;dR.classList.remove('on');$('#dResV').textContent='—';$('#dResT').textContent='The result appears here when the run finishes.';
  dS.innerHTML='';dC.textContent='';dP.style.width='0%';dSt.textContent='Waiting for a request';dT.textContent='';
  for(let i=1;i<=sc.q.length;i++){dT.textContent=sc.q.slice(0,i);await sleep(34)}
  await sleep(350);
  for(const s of sc.steps){dS.insertAdjacentHTML('beforeend',`<span class="step">${esc(s)}</span>`);await sleep(280);dS.lastElementChild.classList.add('ok')}
  const lines=hl(sc.script().split('\n').filter(l=>!/^print/.test(l)).join('\n'));
  dSt.textContent='Script ready · validated';
  for(let i=0;i<lines.length;i++){dC.innerHTML=lines.slice(Math.max(0,i-11),i+1).join('\n');await sleep(28)}
  await sleep(400);
  const N=36,log=[];dC.innerHTML=`<span class="h">${esc(sc.head)}</span>`;
  for(let n=0;n<=N;n++){
    const p=n/N;box.melt=sc.melt(p);box.heat=sc.heat?sc.heat(p):0;
    dP.style.width=(p*100)+'%';dSt.textContent=[...sc.stages].reverse().find(s=>p>=s[0])[1];
    log.push(esc(sc.row(p,n)));if(log.length>8)log.shift();
    dC.innerHTML=`<span class="h">${esc(sc.head)}</span>\n`+log.join('\n');
    await sleep(110);
  }
  dSt.textContent='Run complete';
  $('#dResV').textContent=sc.res[0];$('#dResT').textContent=sc.res[1];dR.classList.add('on');
  await sleep(3400);
}
async function startDemo(){
  if(RM){const sc=SCEN[0];box.kind=sc.kind;box.melt=1;dT.textContent=sc.q;dS.innerHTML=sc.steps.map(s=>`<span class="step ok">${esc(s)}</span>`).join('');dC.innerHTML=hl(sc.script()).slice(0,12).join('\n');dP.style.width='100%';dSt.textContent='Run complete';$('#dResV').textContent=sc.res[0];$('#dResT').textContent=sc.res[1];dR.classList.add('on');drawBox();return}
  for(let k=0;;k=(k+1)%SCEN.length){await visibleWait();await play(SCEN[k])}
}

/* ---------- Features terminal (replay) ---------- */
const term=$('#term'),tl0=[];let tStep=0;
setInterval(()=>{
  if(document.hidden||RM&&tl0.length>7)return;
  tStep+=100;const t=tStep*.005;
  tl0.push(`${pad(tStep,9)} ${pad((.71+(Math.random()-.5)*.03).toFixed(4),8)} ${pad((-6.02+(Math.random()-.5)*.02).toFixed(4),9)} ${pad((6*.034*t+.12).toFixed(4),10)} ${pad((.034+(Math.random()-.5)*.004).toFixed(4),9)}`);
  if(tl0.length>8)tl0.shift();
  term.innerHTML=`<span class="h">     Step     Temp    PotEng  c_cMSD[4]   v_D_fit</span>\n`+tl0.map(esc).join('\n');
},450);

/* ---------- Cursor: a water molecule. It trails its hydrogens, spins when idle, and frames controls instead of covering them ---------- */
const fx=$('#fx'),fctx=fx.getContext('2d'),parts=[];
function fitFx(){const d=Math.min(2,devicePixelRatio||1);fx.width=innerWidth*d;fx.height=innerHeight*d;fctx.setTransform(d,0,0,d,0,0)}
fitFx();addEventListener('resize',fitFx);
const M={P:{x:-100,y:-100},O:{x:-100,y:-100,vx:0,vy:0},H:[{x:-100,y:-100,vx:0,vy:0},{x:-100,y:-100,vx:0,vy:0}],ang:-Math.PI/2,kick:0,oa:0,os:1,ha:0,dock:null,hide:false,seen:false,last:0,run:false};
const msp=(o,tx,ty,dt,w,z)=>{o.vx+=(-2*z*w*o.vx-w*w*(o.x-tx))*dt;o.x+=o.vx*dt;o.vy+=(-2*z*w*o.vy-w*w*(o.y-ty))*dt;o.y+=o.vy*dt};
const adiff=(a,b)=>{let d=a-b;while(d>Math.PI)d-=2*Math.PI;while(d<-Math.PI)d+=2*Math.PI;return d};
function cball(x,y,r,c1,c2,a){if(r<.3||a<.02)return;const g=fctx.createRadialGradient(x-r*.35,y-r*.4,0,x,y,r);
  g.addColorStop(0,`rgba(255,255,255,${a})`);g.addColorStop(.35,`rgba(${c1},${a})`);g.addColorStop(1,`rgba(${c2},${a*.9})`);fctx.fillStyle=g;fctx.beginPath();fctx.arc(x,y,r,0,7);fctx.fill()}
function cursorLoop(now){
  const dt=Math.min(1/30,(now-(M.last||now))/1000)||1/60;M.last=now;
  fctx.clearRect(0,0,innerWidth,innerHeight);
  for(let i=parts.length-1;i>=0;i--){const p=parts[i];p.t+=dt;if(p.t>p.life){parts.splice(i,1);continue}
    const k=1-p.t/p.life;
    if(p.ring){const R=p.r+46*(1-k);fctx.strokeStyle=`rgba(220,220,228,${.7*k})`;fctx.lineWidth=1.6*k+.4;fctx.beginPath();fctx.ellipse(p.x,p.y,R,R*.55,0,0,7);fctx.stroke();continue}
    p.vy+=p.g*60*dt;p.x+=p.vx*60*dt;p.y+=p.vy*60*dt;cball(p.x,p.y,p.r,'220,220,228','161,161,170',.85*k)}
  if(FINE&&M.seen){
    for(let k=0;k<2;k++)msp(M.O,M.P.x,M.P.y,dt/2,34,.78);
    const v=Math.hypot(M.O.vx,M.O.vy);
    if(v>60)M.ang+=adiff(Math.atan2(-M.O.vy,-M.O.vx),M.ang)*Math.min(1,dt*9);else M.ang+=dt*.8;
    M.kick*=Math.pow(.03,dt);
    const bl=15+M.kick*14+Math.min(9,v/140)+Math.sin(now*.012)*.8,half=.912;
    const dock=M.dock&&M.dock.isConnected?M.dock.getBoundingClientRect():null;
    const tOA=M.hide||dock?0:1;M.oa+=(tOA-M.oa)*Math.min(1,dt*14);
    const tHA=M.hide?0:1;M.ha+=(tHA-M.ha)*Math.min(1,dt*14);
    for(let i=0;i<2;i++){const a=M.ang+(i?half:-half);let tx=M.O.x+Math.cos(a)*bl,ty=M.O.y+Math.sin(a)*bl;
      if(dock){const ins=Math.min(6,dock.width*.08);tx=i?dock.right-ins:dock.left+ins;ty=dock.top+dock.height/2}
      msp(M.H[i],tx,ty,dt,dock?20:30,.6)}
    if(M.oa>.03){fctx.lineCap='round';
      for(const h of M.H){const g=fctx.createLinearGradient(M.O.x,M.O.y,h.x,h.y);g.addColorStop(0,`rgba(228,228,231,${.85*M.oa})`);g.addColorStop(1,`rgba(244,244,245,${.7*M.oa})`);
        fctx.strokeStyle=g;fctx.lineWidth=2.2;fctx.beginPath();fctx.moveTo(M.O.x,M.O.y);fctx.lineTo(h.x,h.y);fctx.stroke()}}
    if(dock){const pulse=.55+.45*Math.sin(now*.008);fctx.strokeStyle=`rgba(228,228,231,${.55*M.ha})`;fctx.lineWidth=1.6;fctx.lineCap='round';
      const hh=Math.min(dock.height*.32,14);for(const h of M.H){fctx.beginPath();fctx.moveTo(h.x,h.y-hh);fctx.lineTo(h.x,h.y+hh);fctx.stroke()}
      for(const h of M.H){fctx.fillStyle=`rgba(228,228,231,${.18*pulse*M.ha})`;fctx.beginPath();fctx.arc(h.x,h.y,9,0,7);fctx.fill()}}
    for(const h of M.H)cball(h.x,h.y,dock?3.4:4.4,'240,240,242','150,150,160',M.ha);
    cball(M.O.x,M.O.y,8.5*M.oa,'228,228,231','82,82,91',M.oa);
    if(M.oa>.05){fctx.strokeStyle=`rgba(255,255,255,${.35*M.oa})`;fctx.lineWidth=1;fctx.beginPath();fctx.arc(M.O.x,M.O.y,8.5*M.oa+3+M.kick*6,0,7);fctx.stroke()}
  }
  if(parts.length||(FINE&&M.seen&&!document.hidden))requestAnimationFrame(cursorLoop);else{M.run=false;fctx.clearRect(0,0,innerWidth,innerHeight)}
}
function wakeFx(){if(!M.run){M.run=true;M.last=0;requestAnimationFrame(cursorLoop)}}
function emit(p){parts.push(p);wakeFx()}
document.addEventListener('visibilitychange',()=>{if(!document.hidden)wakeFx()});
if(FINE){
  const pt=$('#pt');let acc=0,lx=0,ly=0;
  addEventListener('pointermove',e=>{
    M.P.x=e.clientX;M.P.y=e.clientY;pt.style.transform=`translate(${M.P.x}px,${M.P.y}px)`;
    if(!M.seen){M.seen=true;M.O.x=M.P.x;M.O.y=M.P.y;M.H.forEach(h=>{h.x=M.P.x;h.y=M.P.y});lx=M.P.x;ly=M.P.y;pt.classList.remove('off')}
    acc+=Math.hypot(M.P.x-lx,M.P.y-ly);lx=M.P.x;ly=M.P.y;
    if(acc>70&&!M.hide&&!M.dock){acc=0;emit({x:M.P.x+(Math.random()-.5)*10,y:M.P.y+(Math.random()-.5)*10,vx:(Math.random()-.5)*.4,vy:-.35-Math.random()*.5,g:-.008,r:1.2+Math.random()*2.2,t:0,life:.9})}
    wakeFx()},{passive:true});
  addEventListener('pointerdown',e=>{if(M.hide)return;M.kick=1;emit({ring:1,x:e.clientX,y:e.clientY,r:6,t:0,life:.6});
    for(let i=0;i<9;i++){const an=-Math.PI*(.12+.76*Math.random()),s=2+Math.random()*3.2;emit({x:e.clientX,y:e.clientY,vx:Math.cos(an)*s,vy:Math.sin(an)*s,g:.2,r:1.3+Math.random()*2.4,t:0,life:.75})}});
  document.addEventListener('pointerover',e=>{
    const t=e.target.closest?e.target:null;if(!t)return;
    M.hide=!!t.closest('input,textarea,select,a,button,.chip,[role=tab],[role=slider],.btn,.app-tab,.lgui,#api-key-modal');pt.classList.toggle('off',M.hide);
    const c=t.closest('a,button,.chip,[role=tab],[role=slider]');
    M.dock=null;wakeFx()});
  document.addEventListener('pointerleave',()=>{M.seen=false;pt.classList.add('off')});
}

/* ---------- Glass specular highlight follows pointer ---------- */
document.addEventListener('pointermove',e=>{
  const g=e.target.closest&&e.target.closest('.glass');if(!g)return;
  const r=g.getBoundingClientRect();g.style.setProperty('--mx',(e.clientX-r.left)+'px');g.style.setProperty('--my',(e.clientY-r.top)+'px');
},{passive:true});

/* ---------- Scroll progress + active nav ---------- */
const prog=$('#prog'),navA=[...document.querySelectorAll('.links a:not([data-tab])')];
addEventListener('scroll',()=>{const h=document.documentElement.scrollHeight-innerHeight;prog.style.transform=`scaleX(${h>0?scrollY/h:0})`},{passive:true});
const secIO=new IntersectionObserver(es=>es.forEach(e=>{if(e.isIntersecting)navA.forEach(a=>a.classList.toggle('on',a.getAttribute('href')==='#'+e.target.id))}),{rootMargin:'-45% 0px -50% 0px'});
navA.forEach(a=>{const s=document.querySelector(a.getAttribute('href'));if(s)secIO.observe(s)});

/* ---------- Architecture packet travel distance ---------- */
const stackEl=$('#stack'),pk=$('#packet');
const pkFit=()=>{pk.style.setProperty('--h',(stackEl.clientHeight-40)+'px')};pkFit();
const pkRO=new ResizeObserver(pkFit);pkRO.observe(stackEl);

/* ---------- Assistant: browser port of the templates ---------- */
const METALS={
  aluminum:{el:'Al',name:'Aluminum',lat:'fcc',a:4.05,m:26.9815,pair:'eam/alloy',pot:'Al_zhou.eam.alloy',tm:933.47},
  copper:{el:'Cu',name:'Copper',lat:'fcc',a:3.615,m:63.546,pair:'eam/alloy',pot:'Cu_zhou.eam.alloy',tm:1357.77},
  nickel:{el:'Ni',name:'Nickel',lat:'fcc',a:3.52,m:58.6934,pair:'eam',pot:'Ni_u3.eam',tm:1728},
  iron:{el:'Fe',name:'Iron',lat:'bcc',a:2.8665,m:55.845,pair:'eam/fs',pot:'Fe_mm.eam.fs',tm:1811}
};
const PROMPTS=[
  ['Water','Generate a liquid water simulation at 300 K using NVT ensemble'],
  ['Diffusion','Calculate the diffusion coefficient of liquid argon at 85 K'],
  ['Viscosity','Calculate shear viscosity using Green-Kubo for Lennard-Jones liquid'],
  ['Molten metal','Simulate molten copper at 1450 K'],
  ['Out of scope','Simulate tensile deformation of copper']
];
function parse(q){
  const l=q.toLowerCase(),o={q,notes:[]};
  if(/tensile|stress[- ]strain|deformation|fracture|yield/.test(l)){o.kind='refuse';return o}
  if(/water|h2o|spc/.test(l))o.kind='water';
  else if(/argon|\bar\b/.test(l))o.kind='argon';
  else if(/lennard|\blj\b/.test(l))o.kind='lj';
  else{const m=Object.keys(METALS).find(k=>l.includes(k)||(k==='aluminum'&&/aluminium|\bal\b/.test(l))||new RegExp('\\b'+METALS[k].el.toLowerCase()+'\\b').test(l));if(m){o.kind='metal';o.metal=METALS[m]}}
  const tm=l.match(/(-?\d+(?:\.\d+)?)\s*(°\s*c|celsius|degc|k\b|kelvin)/);
  if(tm){o.T=+tm[1];if(/c|celsius/.test(tm[2])&&!/k/.test(tm[2])){o.notes.push(['info',`Temperature: ${tm[1]} °C read as ${fmt(o.T+273.15)} K.`]);o.T+=273.15}}
  const ts=l.match(/t\*\s*=?\s*(\d+(?:\.\d+)?)/);if(ts)o.Tstar=+ts[1];
  if(/diffus|msd|mean squared/.test(l))o.prop='msd';else if(/viscos|green[- ]?kubo/.test(l))o.prop='visc';
  const en=l.match(/\b(nve|nvt|npt|langevin)\b/);if(en){o.ens=en[1].toUpperCase();o.ensSet=true}
  if(!o.kind)o.kind=o.prop?'lj':'unknown';
  return o;
}
function prodFix(ens,T,damp,units){
  if(ens==='NVE')return'fix             prod all nve';
  if(ens==='NPT')return units==='lj'?`fix             prod all npt temp ${T} ${T} ${damp} iso \${P_eq} \${P_eq} 5.0`:`fix             prod all npt temp ${T} ${T} ${damp} iso 0.0 0.0 1.0`;
  if(ens==='LANGEVIN')return`fix             prod all nve\nfix             prodLgv all langevin ${T} ${T} ${damp} 48279`;
  return`fix             prod all nvt temp ${T} ${T} ${damp}`;
}
function ljScript(T,ens,prop){
  const npt=ens==='NPT';
  let s=`# 3D Lennard-Jones Liquid (864 atoms)
# Units: reduced LJ units (sigma = 1, epsilon = 1, m = 1)
units           lj
atom_style      atomic
boundary        p p p

lattice         fcc 0.8442
region          box block 0 6 0 6 0 6
create_box      1 box
create_atoms    1 box
mass            1 1.0

pair_style      lj/cut 2.5
pair_coeff      1 1 1.0 1.0 2.5

neighbor        0.3 bin
neigh_modify    delay 0 every 1 check yes

timestep        0.005

# Stage 1: Energy minimization
minimize        1.0e-4 1.0e-6 100 1000
reset_timestep  0

# Stage 2: NVT equilibration at T* = ${T} (the fcc start melts at this state point)
velocity        all create ${T} 87287 loop geom mom yes rot yes dist gaussian
fix             eq all nvt temp ${T} ${T} 0.5
thermo_style    custom step temp pe ke etotal press
thermo          100
${npt?'fix             pEq all ave/time 10 100 1000 c_thermo_press\n':''}run             2000
unfix           eq
${npt?'variable        P_eq equal $(f_pEq)\nunfix           pEq\n':''}
# Stage 3: Production (${ens} ensemble)
reset_timestep  0
compute         atomKE all ke/atom
dump            traj all custom 100 dump.lammpstrj id type x y z c_atomKE
dump_modify     traj sort id
${prodFix(ens,T,0.5,'lj')}
`;
  if(prop==='msd')s+=`
# Mean squared displacement and Einstein self-diffusion coefficient
# D = slope(MSD vs t) / 6, fitted by LAMMPS over the whole production run [sigma^2/tau]
compute         cMSD all msd com yes
fix             fMSD all ave/time 10 1 10 c_cMSD[4] file msd.out
fix             fMSDvec all vector 10 c_cMSD[4]
variable        D_fit equal slope(f_fMSDvec)/(6.0*10*dt)

thermo_style    custom step temp pe ke etotal press c_cMSD[4] v_D_fit
thermo          100
run             5000
undump          traj`;
  else if(prop==='visc')s+=`
# Green-Kubo shear viscosity (after LAMMPS examples/VISCOSITY/in.gk)
# eta = V/(kB*T) * integral <P_ab(0) P_ab(t)> dt, averaged over xy, xz, yz [reduced LJ units]
variable        T_gk equal ${T}
variable        pxy equal pxy
variable        pxz equal pxz
variable        pyz equal pyz
fix             fGK all ave/correlate 5 200 1000 v_pxy v_pxz v_pyz type auto file gk_acf.out ave running
variable        scale_gk equal 1.0000000000e+00/(1.0000000000e+00*v_T_gk)*vol*5*dt
variable        eta_xy equal trap(f_fGK[3])*v_scale_gk
variable        eta_xz equal trap(f_fGK[4])*v_scale_gk
variable        eta_yz equal trap(f_fGK[5])*v_scale_gk
variable        eta equal (v_eta_xy+v_eta_xz+v_eta_yz)/3.0

thermo_style    custom step temp pe ke etotal press v_eta
thermo          1000
run             5000
undump          traj`;
  else s+=`
thermo_style    custom step temp pe ke etotal press
thermo          100
run             5000
undump          traj`;
  return s;
}
function waterScript(T,ens){
  const mol=['"SPC/E water molecule (Berendsen et al. 1987)" file spce.mol','"" append','"3 atoms" append','"2 bonds" append','"1 angles" append','"" append','"Coords" append','"" append',
    '"1    0.000000   0.000000   0.000000" append','"2    1.000000   0.000000   0.000000" append','"3   -0.333807   0.942641   0.000000" append','"" append','"Types" append','"" append',
    '"1    1" append','"2    2" append','"3    2" append','"" append','"Charges" append','"" append','"1   -0.8476" append','"2    0.4238" append','"3    0.4238" append','"" append',
    '"Bonds" append','"" append','"1    1    1    2" append','"2    1    1    3" append','"" append','"Angles" append','"" append','"1    1    2    1    3" append']
    .map((p,i)=>`print           ${i?p.replace(' append',' append spce.mol'):p} screen no`).join('\n');
  return`# Rigid SPC/E Liquid Water (216 molecules, 648 atoms)
# Parameters: Berendsen, Grigera & Straatsma, J. Phys. Chem. 1987, 91, 6269-6271
# O: q = -0.8476 e, eps = 0.1553 kcal/mol, sigma = 3.166 A;  H: q = +0.4238 e, no LJ
# Geometry: r(OH) = 1.0 A, angle(HOH) = 109.47 deg, held rigid by SHAKE

units           real
atom_style      full
boundary        p p p

# Write the SPC/E molecule template next to this input (relative path, inside the run folder)
${mol}

# Simple-cubic grid, one randomly oriented molecule per site (density 1.0 g/cm^3)
lattice         sc 3.1034
region          box block 0 6 0 6 0 6
create_box      2 box bond/types 1 angle/types 1 extra/bond/per/atom 2 extra/angle/per/atom 1 extra/special/per/atom 2
molecule        h2o spce.mol
create_atoms    0 box mol h2o 45585

mass            1 15.9994
mass            2 1.008

pair_style      lj/cut/coul/long 9.8
# Long-range electrostatics: PPPM (particle-particle particle-mesh)
pair_coeff      1 1 0.1553 3.166
pair_coeff      1 2 0.0 1.0
pair_coeff      2 2 0.0 1.0
kspace_style    pppm 1.0e-4

bond_style      harmonic
bond_coeff      1 1000.0 1.0
angle_style     harmonic
angle_coeff     1 100.0 109.47

neighbor        2.0 bin
neigh_modify    delay 0 every 1 check yes

# Stage 1: Energy minimization (flexible, before the SHAKE constraints are switched on)
thermo_style    custom step temp pe etotal press density
thermo          100
minimize        1.0e-4 1.0e-6 200 2000
reset_timestep  0

# Rigid geometry via SHAKE (fix ID group-ID shake tol iter N b bond-types a angle-types)
fix             rigidH2O all shake 0.0001 20 0 b 1 a 1

timestep        1.0

# Stage 2: NVT equilibration (Nose-Hoover, Tdamp = 100 fs)
velocity        all create ${T} 4928459 mom yes rot yes dist gaussian
fix             eq all nvt temp ${T} ${T} 100.0
run             5000
unfix           eq

# Stage 3: Production (${ens} ensemble)
reset_timestep  0
compute         atomKE all ke/atom
dump            traj all custom 100 dump.lammpstrj id type x y z c_atomKE
dump_modify     traj sort id
${prodFix(ens,T,'100.0','real')}

thermo_style    custom step temp pe etotal press density
thermo          100
run             5000
undump          traj`;
}
function metalScript(M,T,hot,ens){
  const n=M.lat==='fcc'?500:250;
  const coeff=M.pair==='eam'?`pair_coeff      1 1 ${M.pot}`:`pair_coeff      * * ${M.pot} ${M.el}`;
  return`# Molten ${M.name} (${n} atoms): superheat melt -> liquid equilibration -> production
units           metal
boundary        p p p
atom_style      atomic

lattice         ${M.lat} ${M.a}
region          box block 0 5 0 5 0 5
create_box      1 box
create_atoms    1 box
mass            1 ${M.m}

pair_style      ${M.pair}
${coeff}

neighbor        2.0 bin
neigh_modify    delay 0 every 1 check yes

timestep        0.001
thermo_style    custom step temp pe etotal press vol
thermo          100

velocity        all create 300.0 4928459 rot yes mom yes dist gaussian

# Stage 1a: Heat the crystal at zero pressure to T_hot = ${hot} K (T_m = ${M.tm} K)
fix             melt all npt temp 300.0 ${hot} 0.1 iso 0.0 0.0 1.0
run             2500
unfix           melt

# Stage 1b: Hold at T_hot so the superheated crystal melts completely
fix             melt all npt temp ${hot} ${hot} 0.1 iso 0.0 0.0 1.0
run             5000
unfix           melt

# Stage 2: Cool the liquid to ${T} K and equilibrate at zero pressure
fix             eq all npt temp ${hot} ${T} 0.1 iso 0.0 0.0 1.0
run             2500
unfix           eq
fix             eq all npt temp ${T} ${T} 0.1 iso 0.0 0.0 1.0
run             5000
unfix           eq

# Stage 3: Production (${ens} ensemble)
reset_timestep  0
compute         atomKE all ke/atom
dump            traj all custom 100 dump.lammpstrj id type x y z c_atomKE
dump_modify     traj sort id
${prodFix(ens,T,'0.1','metal')}

thermo_style    custom step temp pe etotal press vol
thermo          100
run             5000
undump          traj`;
}
function answer(o){
  const r={notes:o.notes.slice(),plan:[],steps:['Intent parsed'],script:''};
  const transport=!!o.prop;
  let ens=o.ens||(transport?'NVE':'NVT');
  if(o.kind==='refuse'){
    r.refuse=true;r.steps.push('Scope check');
    r.notes.push(['stop','Solid mechanics (tensile deformation, stress-strain curves) is outside this assistant\'s scope. Supported workflows: Lennard-Jones fluid or liquid argon, rigid SPC/E water, and molten Al, Cu, Ni or Fe, with self-diffusion (MSD), shear viscosity (Green-Kubo) and g(r).']);
    return r;
  }
  if(o.kind==='unknown'){
    r.refuse=true;r.steps.push('No template');
    r.notes.push(['stop','No validated template matches this request. The full assistant would answer from documentation or, if a model is configured, write a script labelled "Unverified script". Try naming water, argon, a Lennard-Jones fluid, or molten Al, Cu, Ni or Fe.']);
    return r;
  }
  if(transport&&o.ensSet&&ens!=='NVE')r.notes.push(['warn',`${ens} production honoured as requested, but a thermostat perturbs the dynamics, so the measured transport property is biased. NVE is the default for transport runs.`]);
  if(transport&&!o.ensSet)r.notes.push(['info','Production runs in NVE after NVT equilibration, because a thermostat would perturb the diffusion or viscosity being measured.']);
  if(o.kind==='lj'||o.kind==='argon'){
    let Ts;
    if(o.kind==='argon'){
      const TK=o.T??85;Ts=+(TK/119.8).toFixed(3);
      if(TK<83.8)r.notes.push(['warn',`${fmt(TK)} K is below argon's triple point (83.8 K), where it is a solid. The script still runs at T* = ${Ts}; check g(r) for crystalline peaks.`]);
      r.notes.push(['info',`Argon ${fmt(TK)} K mapped to reduced units: T* = T / 119.8 K = ${Ts}.`]);
      r.plan.push(['System','Liquid argon (LJ)'],['Temperature',`${fmt(TK)} K → T* ${Ts}`]);
    }else{Ts=o.Tstar??(o.T!=null&&o.T<10?o.T:1.44);r.plan.push(['System','Lennard-Jones fluid'],['Temperature',`T* = ${Ts}`]);if(o.T!=null&&o.T>=10)r.notes.push(['info',`A temperature in kelvin has no meaning for a reduced LJ fluid; T* = ${Ts} is used. Ask for argon to map kelvin to T*.`])}
    r.plan.push(['Units','lj (reduced)'],['Atoms','864'],['Stages','minimize → NVT 2,000 → '+ens+' 5,000'],['Measures',o.prop==='msd'?'MSD, D printed as v_D_fit':o.prop==='visc'?'Green-Kubo η as v_eta':'thermo, trajectory']);
    r.script=ljScript(Ts,ens,o.prop);r.file=o.prop==='msd'?'in.lj_diffusion':o.prop==='visc'?'in.lj_viscosity':'in.lj_liquid';
  }else if(o.kind==='water'){
    const T=o.T??300;
    if(T<273.15)r.notes.push(['warn',`${fmt(T)} K is below 273.15 K: the model water will be supercooled (SPC/E's own melting point is about 215 K).`]);
    if(T>=373.15)r.notes.push(['warn',`${fmt(T)} K is above the normal boiling point; at fixed volume the box stays liquid-dense.`]);
    r.plan.push(['System','Rigid SPC/E water'],['Temperature',`${fmt(T)} K`],['Units','real'],['Atoms','216 molecules, 648 atoms'],['Stages','minimize → SHAKE → NVT 5 ps → '+ens+' 5 ps'],['Electrostatics','PPPM 1e-4']);
    if(o.prop)r.notes.push(['info','The local assistant adds the MSD or Green-Kubo block for water; this browser preview shows the base template.']);
    r.script=waterScript(fmt(T),ens);r.file='in.spce_water';
  }else{
    const M=o.metal;let T=o.T??+(M.tm+100).toFixed(2);
    if(T<M.tm){r.notes.push(['warn',`Phase warning: ${fmt(T)} K is below the experimental melting point of ${M.name} (${M.tm} K), where it is a crystalline solid. The liquid is simulated at ${fmt(M.tm+100)} K instead.`]);T=+(M.tm+100).toFixed(2)}
    const hot=+Math.max(1.5*M.tm,T+300).toFixed(1);
    r.plan.push(['System',`Molten ${M.name} (EAM)`],['Temperature',`${fmt(T)} K`],['Units','metal'],['Atoms',M.lat==='fcc'?'500':'250'],['Stages',`superheat ${hot} K → cool → NPT → ${ens}`],['Potential',M.pot]);
    r.notes.push(['info',`The crystal is superheated at zero pressure to max(1.5 T_m, T + 300 K) = ${hot} K so it really melts, then cooled to ${fmt(T)} K.`]);
    if(o.prop)r.notes.push(['info','The local assistant adds the MSD or Green-Kubo block for metals; this browser preview shows the base template.']);
    r.script=metalScript(M,fmt(T),hot,ens);r.file='in.molten_'+M.el.toLowerCase();
  }
  r.steps.push('Template selected','Validator passed');
  return r;
}
function hl(src){
  return src.split('\n').map(l=>{
    const ci=l.indexOf('#');
    let code=ci>=0?l.slice(0,ci):l,com=ci>=0?l.slice(ci):'';
    let out=esc(code).replace(/^(\s*)(\S+)/,'$1<span class="k">$2</span>').replace(/(&quot;[^&]*?&quot;)/g,'<span class="s">$1</span>').replace(/(^|\s)(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?)(?=\s|$)/gi,'$1<span class="n">$2</span>');
    return out+(com?`<span class="c">${esc(com)}</span>`:'');
  });
}
const chat=$('#chat');let runId=0;
$('#chips').innerHTML=PROMPTS.map(([t,q],i)=>`<button class="chip" data-i="${i}"><small>${esc(t)}</small>${esc(q)}</button>`).join('');
const asIO=new IntersectionObserver(e=>{if(e[0].isIntersecting){asIO.disconnect();if(!runId)ask(PROMPTS[1][1])}},{threshold:.35});asIO.observe($('#chat'));
$('#chips').addEventListener('click',e=>{const b=e.target.closest('.chip');if(b)ask(PROMPTS[b.dataset.i][1])});
$('#askForm')?.addEventListener('submit',e=>{e.preventDefault();const t=$('#askIn').value.trim();if(t)ask(t)});
window.siteAsk=ask;
const wait=ms=>new Promise(r=>setTimeout(r,RM?0:ms));
async function ask(q){
  const id=++runId;
  chat.innerHTML=`<div class="bubble">${esc(q)}</div><div class="steps" id="stp"><span class="step">Asking the local assistant</span></div>`;
  let r;
  try{r=await window.liveAsk(q)}catch(e){if(id!==runId)return;$('#stp').lastElementChild.classList.add('no');
    chat.insertAdjacentHTML('beforeend',`<div class="notes"><div class="note stop">${esc(e.message||e)}</div></div>`);return}
  if(id!==runId)return;
  const stp=$('#stp');stp.lastElementChild.classList.add('ok');
  for(const [s,ok] of r.steps){stp.insertAdjacentHTML('beforeend',`<span class="step">${esc(s)}</span>`);await wait(200);if(id!==runId)return;stp.lastElementChild.classList.add(ok?'ok':'no')}
  if(r.plan.length)chat.insertAdjacentHTML('beforeend',`<div class="plan">${r.plan.map(([k,v])=>`<div class="kv"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('')}</div>`);
  if(r.notes.length)chat.insertAdjacentHTML('beforeend',`<div class="notes">${r.notes.map(([c,t])=>`<div class="note ${c}">${esc(t)}</div>`).join('')}</div>`);
  if(r.html)chat.insertAdjacentHTML('beforeend',`<div class="answer md">${r.html}</div>`);
  if(!r.script)return;
  const all=hl(r.script);
  chat.insertAdjacentHTML('beforeend',`<div class="code peek"><header><span>${esc(r.file)} · ${all.length} lines</span><button class="copy" id="cpS">Copy</button></header><pre id="out"></pre></div>`);
  const out=$('#out');out.innerHTML=all.join('\n');
  $('#cpS').addEventListener('click',ev=>copy(r.script,ev.currentTarget));
  chat.insertAdjacentHTML('beforeend',`<div class="unlock live"><p><b>${r.valid?'Validated and ready.':'The validator found problems.'}</b> ${r.valid?'Run it in LAMMPS on this machine and watch the trajectory as it is computed.':'Open it in the assistant to see the findings.'}</p><span class="row"><button class="btn pri sm" type="button" id="askRun"${r.valid?'':' disabled'}>Run in LAMMPS</button><button class="btn ghost sm" type="button" id="askOpen">Open in the assistant</button></span></div>`);
  $('#askRun').addEventListener('click',()=>window.liveRun(r.script));
  $('#askOpen').addEventListener('click',()=>window.liveOpenChat(q));
}
async function copy(text,btn){
  try{await navigator.clipboard.writeText(text);btn.textContent='Copied';btn.classList.add('done')}
  catch{btn.textContent='Select and copy';}
  setTimeout(()=>{btn.textContent=btn.dataset.l||'Copy';btn.classList.remove('done')},1600);
}

/* ---------- Script doctor ---------- */
const BAD=`# Liquid water, first attempt
units           real
atom_style      full

lattice         sc 3.1034
region          box block 0 6 0 6 0 6
create_box      2 box
create_atoms    1 box

pair_style      lj/cut/coul/long 9.8
pair_coeff      1 1 0.1553 3.166
pair_coeff      * 2 0.0 1.0
kspace_style    pppm 1.0e-4
fix             rigidH2O all shake 0.0001 20 0 b 1 a 1

timestep        4.0
velocity        all create 300 4928459
fix             1 all nvt temp 300 300 100.0

compute         cMSD all msd com yes
fix             fMSD all ave/time 10 1 10 c_cMSD[4] file ../results/msd.out
run             5000
`;
const GOOD=ljScript(0.71,'NVE','msd');
const isEscaping=t=>/^([\\/]|[A-Za-z]:[\\/])/.test(t)||t.split(/[\\/]/).includes('..');
function validate(text){
  const E=[],W=[],A=[];
  const lines=text.split('\n').map(l=>l.split('#')[0].trim()).filter(Boolean);
  const cmds=new Set(lines.map(l=>l.split(/\s+/)[0].toLowerCase()));
  for(const l of lines){if(/^(shell|python|system|quit)\b/i.test(l)){E.push(`Blocked command '${l.split(/\s+/)[0]}': the runner refuses shell, python, system and quit.`)}}
  let units=null,dt=null;
  for(const l of lines){const t=l.split(/\s+/),c=t[0].toLowerCase();
    if(c==='units'){units=(t[1]||'').toLowerCase();A.push(`Units system: '${units}'`)}
    if(c==='boundary')A.push(`Boundary conditions: ${t.slice(1).join(' ')}`);
    if(c==='pair_style')A.push(`Pair potential style: ${t.slice(1).join(' ')}`);
    if(c==='timestep'){const v=parseFloat(t[1]);if(!(v>0))E.push(`Invalid timestep value: '${t[1]||''}'`);else dt=v}
  }
  if(!cmds.has('units'))E.push("Missing 'units' declaration (e.g., 'units metal', 'units real', 'units lj').");
  if(!cmds.has('atom_style'))W.push("No 'atom_style' specified prior to box/data creation.");
  if(!cmds.has('boundary'))W.push("No explicit 'boundary' specified (LAMMPS defaults to 'p p p').");
  const box=['create_box','read_data','read_restart'].some(c=>cmds.has(c));
  if(!box)E.push("No simulation box defined (missing 'create_box', 'read_data', or 'read_restart').");
  else if(!['create_atoms','read_data','read_restart'].some(c=>cmds.has(c)))E.push("Simulation box created but no atoms added (missing 'create_atoms', 'read_data', or 'read_restart').");
  if(cmds.has('pair_style')&&!cmds.has('pair_coeff')&&!cmds.has('read_data'))E.push("Defined 'pair_style' but missing corresponding 'pair_coeff' interactions.");
  if(!cmds.has('pair_style'))W.push("No 'pair_style' defined. System may have zero non-bonded interatomic forces.");
  const integ=lines.some(l=>{const t=l.split(/\s+/);return t[0].toLowerCase()==='fix'&&/^(nve|nvt|npt|nph|nve\/|rigid)/.test((t[3]||'').toLowerCase())});
  if(!integ)W.push("No active time-integrating 'fix' (e.g. 'fix 1 all nve'). Atoms will not move during dynamics.");
  if(!cmds.has('run')&&!cmds.has('minimize'))W.push("Script contains no 'run' or 'minimize' execution directive.");
  if(cmds.has('run')&&!cmds.has('thermo'))W.push("No 'thermo N' set: LAMMPS will print thermo output only at the first and last step of each run.");
  if(cmds.has('run')&&!cmds.has('velocity'))W.push("No explicit 'velocity' command before dynamics. Atoms starting from rest at 0 K are not an equilibrated liquid.");
  if(!cmds.has('timestep'))W.push("No explicit 'timestep' set; relying on the LAMMPS default for these units.");
  if(dt!=null){
    if(units==='metal'&&dt>.003)W.push(`Timestep ${dt} ps is high for metal units (> 0.003 ps / 3 fs). Risk of energy drift or lost atoms.`);
    if(units==='real'&&dt>2.5)W.push(`Timestep ${dt} fs in real units is dangerously high (> 2.5 fs for flexible bonds/water).`);
    if(units==='lj'&&dt>.005)W.push(`Timestep ${dt} tau exceeds the usual LJ stability limit of 0.005 tau.`);
  }
  const topo=['read_data','read_restart','molecule','create_bonds'].some(c=>cmds.has(c));
  const charge=topo||lines.some(l=>/^set\b/i.test(l)&&/\scharge\s/i.test(' '+l+' '));
  if(cmds.has('kspace_style')&&!charge)E.push("kspace_style is set but no atom charges are defined (no read_data, molecule template, or 'set ... charge'); the long-range solver would act on an uncharged system.");
  for(const l of lines){const t=l.split(/\s+/);if(t[0].toLowerCase()==='fix'&&/^(shake|rattle)$/i.test(t[3]||'')&&!topo)E.push(`fix ${t[3].toLowerCase()} constrains bonds/angles, but no bonds exist (no read_data, molecule template, or create_bonds).`)}
  const tr=lines.some(l=>{const t=l.split(/\s+/),c=t[0].toLowerCase(),s=(t[3]||'').toLowerCase();return(c==='compute'&&(s==='msd'||s==='vacf'))||(c==='fix'&&s==='ave/correlate')});
  if(tr){const act={};let atRun={};for(const l of lines){const t=l.split(/\s+/),c=t[0].toLowerCase();if(c==='fix'&&t.length>3)act[t[1]]=t[3].toLowerCase();else if(c==='unfix')delete act[t[1]];else if(c==='run')atRun={...act}}
    const th=[...new Set(Object.values(atRun).filter(s=>/^(nvt|npt|langevin|temp\/|nph)/.test(s)))].sort();
    if(th.length)W.push(`Transport properties (MSD / Green-Kubo) are sampled while a thermostat or barostat is active (${th.join(', ')}); this perturbs the dynamics. Use NVE for the production run.`)}
  for(const l of lines){for(const tok of l.split(/\s+/).slice(1)){const t=tok.replace(/^["']|["']$/g,'');if(isEscaping(t)){E.push(`File path '${t}' points outside the run folder; only plain relative file names are allowed.`);break}}}
  return{E,W,A};
}
const src=$('#src');
let docRun=0;
async function renderDoc(){
  const run=++docRun;let {E,W,A}=validate(src.value);
  try{const v=await window.liveValidate(src.value);if(run!==docRun)return;E=v.errors;W=v.warnings;A=v.assumptions}catch{}
  const ok=!E.length;
  const v=$('#verdict');v.className='pill '+(ok?'ok':'bad');
  v.textContent=ok?(W.length?`Valid · ${W.length} warning${W.length>1?'s':''}`:'Valid · ready to run'):`${E.length} error${E.length>1?'s':''} · run disabled`;
  $('#runBtn').disabled=!ok;
  $('#checks').innerHTML=[...E.map(t=>['e',t]),...W.map(t=>['w',t]),...A.map(t=>['a',t])].map(([c,t])=>`<li class="${c}">${esc(t)}</li>`).join('')||'<li class="a">No findings.</li>';
}
let docT;src.addEventListener('input',()=>{clearTimeout(docT);docT=setTimeout(renderDoc,120)});
src.value=BAD;renderDoc();
$('#loadBad').addEventListener('click',()=>{src.value=BAD;renderDoc()});
$('#runBtn').addEventListener('click',()=>window.liveRun(src.value));

const ERRS=[
  {t:'Lost atoms',log:'ERROR: Lost atoms: original 864 current 851 (src/thermo.cpp:488)',cause:'Atoms moved too far in a single timestep and flew outside the simulation domain or neighbor list boundaries.',why:'High initial interatomic forces, overlapping atomic positions, or too large a timestep causes extreme velocities (atomic explosion).',fix:"1. Minimize before MD: 'minimize 1.0e-4 1.0e-6 1000 10000'.\n2. Reduce the timestep (e.g. from 0.002 ps to 0.0005 ps in metal units).\n3. Rebuild neighbor lists more often: 'neigh_modify delay 0 every 1 check yes'.",patch:'minimize        1.0e-4 1.0e-6 1000 10000\ntimestep        0.001\nneighbor        2.0 bin\nneigh_modify    delay 0 every 1 check yes'},
  {t:'PPPM out of range',log:'ERROR on proc 0: Out of range atoms - cannot compute PPPM (src/KSPACE/pppm.cpp:1924)',cause:'Charged atoms moved outside the processor grid during the long-range PPPM electrostatics calculation.',why:'Non-periodic boundaries in a charged system, unrelaxed charged overlaps, or a charge imbalance.',fix:"1. Use periodic boundaries: 'boundary p p p'.\n2. Check that the system is charge-neutral.\n3. Minimize before dynamics.",patch:'boundary        p p p\nkspace_style    pppm 1.0e-4\nminimize        1.0e-4 1.0e-6 1000 10000'},
  {t:'Missing potential file',log:'ERROR: Cannot open EAM potential file Cu_zhou.eam.alloy (src/potential_file_reader.cpp:59)',cause:'LAMMPS could not find a potential or data file on disk.',why:'The file named in pair_coeff or read_data is not in the working directory.',fix:'Copy the potential file (e.g. Al_zhou.eam.alloy, Cu_zhou.eam.alloy) into the run folder, or point LAMMPS_POTENTIALS at your potentials directory.',patch:'pair_style      eam/alloy\npair_coeff      * * Cu_zhou.eam.alloy Cu'},
  {t:'Package not in binary',log:"ERROR: Unrecognized pair style 'reaxff' is part of the REAXFF package which is not enabled in this LAMMPS binary.",cause:'The style exists in LAMMPS, but this binary was built without the package that provides it.',why:'LAMMPS compiles most force fields, fixes and computes as optional packages; a style from a package left out of the build is unknown to that binary.',fix:"1. Run 'lmp -help' and check 'Installed packages'.\n2. Rebuild with the package on (CMake: -D PKG_<NAME>=on) or install a build that has it.\n3. Or switch to a style from a package you have.",patch:'cmake -D PKG_NAME=on ../cmake\ncmake --build . -j 4'},
  {t:'Bond atoms missing',log:'ERROR: Bond atoms 12 13 missing on proc 0 at step 200 (src/ntopo_bond_all.cpp:59)',cause:'A bonded interaction spans further than the ghost-atom cutoff, so one of its atoms is not on the processor that computes it.',why:'Usually a bond stretched far past its equilibrium length (an overlapping start or too large a timestep), or a molecule larger than the communication cutoff.',fix:"1. Minimize first and check the start geometry for overlaps.\n2. Reduce the timestep.\n3. For genuinely large molecules: 'comm_modify cutoff 12.0'.",patch:'minimize        1.0e-4 1.0e-6 1000 10000\ntimestep        0.5'}
];
$('#errChips').innerHTML=ERRS.map((e,i)=>`<button class="chip" data-i="${i}"><small>${esc(e.t)}</small>${esc(e.log.slice(0,70))}…</button>`).join('');
function showErr(i){const e=ERRS[i];$('#diag').innerHTML=`<h3>${esc(e.t)}</h3><div class="log">${esc(e.log)}</div><dl><div><dt>Cause</dt><dd>${esc(e.cause)}</dd></div><div><dt>Why it happens</dt><dd>${esc(e.why)}</dd></div><div><dt>Fix</dt><dd>${esc(e.fix)}</dd></div></dl><div class="code"><header><span>Patch</span><button class="copy" id="cpP">Copy patch</button></header><pre>${hl(e.patch).join('\n')}</pre></div>`;$('#cpP').addEventListener('click',ev=>copy(e.patch,ev.currentTarget))}
$('#errChips').addEventListener('click',e=>{const b=e.target.closest('.chip');if(b)showErr(+b.dataset.i)});
showErr(0);
$('#diagForm')?.addEventListener('submit',async e=>{e.preventDefault();const t=$('#diagIn').value.trim();if(!t)return;
  $('#diag').innerHTML='<h3>Diagnosing…</h3>';
  try{const d=await window.liveDiagnose(t);$('#diag').innerHTML=`<h3>Your error</h3><div class="log">${esc(t.slice(0,400))}</div><div class="answer md">${d}</div>`}
  catch(err){$('#diag').innerHTML=`<h3>Could not diagnose</h3><p>${esc(err.message||err)}</p>`}});
const tabs=[[$('#tabV'),$('#paneV')],[$('#tabD'),$('#paneD')]];
tabs.forEach(([t])=>t.addEventListener('click',()=>tabs.forEach(([b,p])=>{const on=b===t;b.setAttribute('aria-selected',on);p.hidden=!on})));

/* ---------- Install ---------- */
const OS={
  'Linux / macOS / WSL':{sh:'bash',ps:false,c:[
    ['Clone the repository','git clone https://github.com/saihardhikreddy/Lammps-AI.git && cd Lammps-AI'],
    ['Check for a LAMMPS binary and its packages','./run.sh check'],
    ['Run the test suite','./run.sh test'],
    ['Start the web server','./run.sh']]},
  'Windows':{sh:'PowerShell',ps:true,c:[
    ['Clone the repository','git clone https://github.com/saihardhikreddy/Lammps-AI.git; cd Lammps-AI'],
    ['Check for a LAMMPS binary and its packages','python scripts\\check_lammps.py'],
    ['Run the test suite','python -m unittest discover -s tests -p "test_*.py" -v'],
    ['Start the web server','python run.py']]},
  'Optional extras':{sh:'bash',ps:false,c:[
    ['Gemini answers and .env support','pip install -r requirements.txt'],
    ['OVITO post-run rendering (needs a display or GPU)','pip install -r requirements-visualization.txt'],
    ['Settings: copy the example and edit it (never commit .env)','cp .env.example .env'],
    ['Longer runs: raise the watchdog timeout (seconds)','export LAMMPS_EXECUTION_TIMEOUT=1800']]}
};
const osNames=Object.keys(OS);
$('#osTabs').innerHTML=osNames.map((n,i)=>`<button class="tab" role="tab" aria-selected="${!i}" data-os="${esc(n)}">${esc(n)}</button>`).join('');
function showOS(n){
  const o=OS[n];$('#osName').textContent=o.sh;
  document.querySelectorAll('#osTabs .tab').forEach(b=>b.setAttribute('aria-selected',b.dataset.os===n));
  $('#cmds').innerHTML=o.c.map(([d,c],i)=>`<div class="cmd${o.ps?' ps':''}"><span class="n">${i+1}</span><div><p>${esc(d)}</p><pre>${esc(c)}</pre></div><button class="copy" data-l="Copy" data-c="${esc(c)}">Copy</button></div>`).join('');
}
$('#osTabs').addEventListener('click',e=>{const b=e.target.closest('.tab');if(b)showOS(b.dataset.os)});
$('#cmds').addEventListener('click',e=>{const b=e.target.closest('.copy');if(b)copy(b.dataset.c,b)});
showOS(osNames[0]);

/* ---------- Security ---------- */
const SEC=[
  ['Host and Origin checks','Requests whose Host or Origin is not this server are rejected, which blocks cross-site requests and DNS rebinding.'],
  ['Session token','A random token minted at startup is required on every POST and on the live stream.'],
  ['Script sandbox','shell, python, system and quit are blocked; absolute paths and .. are rejected, so scripts write only inside their run folder.'],
  ['Human confirmation','The script and its validation result are shown before running; Run stays disabled while validation fails.'],
  ['Process-tree timeout','Runs are killed with all child processes after LAMMPS_EXECUTION_TIMEOUT seconds (900 by default).'],
  ['Validated run IDs','IDs must match ^[A-Za-z0-9_-]{1,64}$ and resolve inside simulations/, checked in both server and runner.'],
  ['Cloud is opt-in','Nothing leaves the machine unless a Gemini key is set, and template script generation never goes to it.'],
  ['Secrets stay out','.env is ignored by git, and API keys are never sent to the browser.']
];
$('#secGrid').innerHTML=SEC.map(([h,p])=>`<div class="sec"><h3>${esc(h)}</h3><p>${esc(p)}</p></div>`).join('');

/* ---------- Roadmap ---------- */
const TL=[
  ['done','Done','Research scaffolding and documentation','Repository layout and the MLIP research plan.'],
  ['done','Done','Local simulation research assistant','Script generation, validator, runner with live streaming, trajectory viewer, 315 tests in CI.'],
  ['next','Planned','Parameter templates for in.* scripts','Automated input generation from parameter templates.'],
  ['next','Planned','Dump files to ASE and NetworkX graphs','A pipeline from LAMMPS .dump output to graph datasets.'],
  ['next','Planned','EAM vs MLIP benchmark','FCC copper tensile deformation, comparing a classical potential with a learned one.'],
  ['res','Research','Neural network potentials and active learning','DeepMD-kit, NequIP, Allegro and MACE, with uncertainty-driven DFT sampling and surrogate property models.']
];
startDemo();

/* ---------- Landing: split the headline into words that condense in ---------- */
function splitWords(el,cls,i0=0){
  let i=i0;const out=document.createDocumentFragment();
  for(const n of [...el.childNodes]){
    if(n.nodeType===3){for(const tok of n.textContent.split(/(\s+)/)){if(!tok)continue;if(/^\s+$/.test(tok)){out.append(tok);continue}
      out.append(cls(tok,i++))}}
    else out.append(cls(n,i++));
  }
  el.replaceChildren(out);return i;
}
if(document.documentElement.classList.contains('intro')){
  const h1=$('.hero h1');
  if(h1)splitWords(h1,(t,i)=>{const s=document.createElement('span');s.className='w';s.style.setProperty('--i',i);s.append(t);return s});
  addEventListener('lammps:go',()=>setTimeout(()=>document.documentElement.classList.remove('intro'),3200),{once:true});if(document.documentElement.classList.contains('go'))setTimeout(()=>document.documentElement.classList.remove('intro'),3200);
}

{const ih=$('#ivH');if(ih)splitWords(ih,(t,i)=>{const s=document.createElement('span');s.className='w';s.style.setProperty('--i',i);s.append(t);return s})}
/* ---------- Scroll reveals: IntersectionObserver, so they run in every browser ---------- */
const RVJS=document.documentElement.classList.contains('rvjs')&&'IntersectionObserver' in window;
if(!RVJS)document.documentElement.classList.remove('rvjs');
document.querySelectorAll('main .band h2').forEach(h=>{
  splitWords(h,(t,i)=>{const m=document.createElement('span'),w=document.createElement('span');m.className='wm';w.className='wi';w.style.setProperty('--i',i);w.append(t);m.append(w);return m});
});
const RVSEL='.band .kick,.band .lede,.card,.pcard,.fstep,.ul,.layer,.sec,.tl li,.stat,.app,.editor,.report,.term-win,.req,.wont,.foot-links,#paneD>.glass,.tabs,.unlock';
document.querySelectorAll(RVSEL).forEach(e=>{
  if(e.closest('.hero,.iview'))return;e.classList.add('rv');if(e.matches('.layer'))e.classList.add('rx');
  const sib=[...e.parentElement.children].filter(c=>c.matches(RVSEL));const i=sib.indexOf(e);
  if(i>0)e.style.setProperty('--d',(Math.min(i,6)*.09).toFixed(2)+'s');
});
if(RVJS){
  const io=new IntersectionObserver(es=>{for(const en of es){if(!en.isIntersecting)continue;const t=en.target;
    t.classList.add('in');t.querySelectorAll('.wi').forEach(w=>w.classList.add('in'));io.unobserve(t);
    if(t._count)t._count()}},{rootMargin:'0px 0px -8% 0px',threshold:.12});
  document.querySelectorAll('.rv,.band h2').forEach(e=>io.observe(e));
}else document.querySelectorAll('.wi,.rv').forEach(e=>e.classList.add('in'));

/* ---------- Numbers count up as they arrive ---------- */
document.querySelectorAll('.stat b').forEach(b=>{
  const n=+b.textContent.trim();if(!/^\d+$/.test(b.textContent.trim())||n<2)return;
  const st=b.closest('.stat');st._count=()=>{if(RM)return;const t0=performance.now();
    const f=now=>{const k=Math.min(1,(now-t0)/1400),e=1-(1-k)**4;b.textContent=Math.round(n*e);if(k<1)requestAnimationFrame(f)};b.textContent='0';requestAnimationFrame(f)};
  if(!RVJS)st._count=null;
});

/* ---------- Hero drifts up and away as you scroll into the page ---------- */
if(!RM){
  const heroEl=$('.hero'),L=$('.hero-c'),R=$('.hero .demo');let qd=false;
  const upd=()=>{qd=false;const p=Math.max(0,Math.min(1,scrollY/heroEl.offsetHeight));
    if(document.documentElement.classList.contains('intro')&&p<.01)return;
    L.style.transform=p?`translateY(${(-p*60).toFixed(1)}px)`:'';L.style.opacity=p?Math.max(0,1-p*1.4).toFixed(3):'';
    };
  addEventListener('scroll',()=>{if(!qd){qd=true;requestAnimationFrame(upd)}},{passive:true});
}

/* ---------- Live backgrounds: each section's physics is driven by how far you have scrolled through it ---------- */
/* p: 0 as the section enters the bottom of the screen, 1 as it leaves the top.  v: scroll speed, px/s. */
const BG={
  /* radial distribution function: shells of neighbours ripple out, and g(r) draws itself as you read */
  ripples(c,W,H,t,st,p,v){const ox=W*(.95-.25*p),oy=H*(.1+.2*p),S=Math.max(70,Math.min(W,H)*.1);
    for(let k=1;k<=12;k++){const r=k*S+((t*(22+v*.04))%S),g=Math.exp(-(r/S-1)/3);if(g<.02)continue;
      c.strokeStyle=`rgba(228,228,231,${(.22*g).toFixed(3)})`;c.lineWidth=1.3;c.beginPath();c.arc(ox,oy,r,0,7);c.stroke()}
    const base=H*.97,amp=H*.12,end=W*Math.min(1,p*1.6);c.strokeStyle='rgba(160,196,255,.22)';c.lineWidth=1.6;c.beginPath();
    for(let x=0;x<=end;x+=5){const r=x/W*5.5+.6,g=r<.93?0:1+1.7*Math.exp(-(r-1)/.6)*Math.cos(2*Math.PI*(r-1.1)/1.03);const y=base-(g-.2)*amp*.5;x?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()},
  /* streamlines of a swirling flow; scrolling speeds the flow up */
  flow(c,W,H,t,st,p,v){if(!st.p)st.p=Array.from({length:60},()=>({x:Math.random(),y:Math.random(),tr:[]}));
    const sp=1+Math.min(6,v/300);c.lineWidth=1.3;
    for(const q of st.p){const X=q.x*W,Y=q.y*H;
      const a=Math.sin(Y*.004+t*.3+p*3)*1.1+Math.cos(X*.003-t*.2)*.6;q.x+=Math.cos(a)*.0012*sp;q.y+=Math.sin(a)*.0008*sp;
      q.tr.push([X,Y]);if(q.tr.length>46)q.tr.shift();if(q.x>1.02||q.x<-.02||q.y>1.02||q.y<-.02){q.x=Math.random()*.2-.02;q.y=Math.random();q.tr=[]}
      if(q.tr.length<2)continue;c.beginPath();q.tr.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));
      const g=c.createLinearGradient(q.tr[0][0],q.tr[0][1],X,Y);g.addColorStop(0,'rgba(228,228,231,0)');g.addColorStop(1,'rgba(228,228,231,.32)');c.strokeStyle=g;c.stroke();
      c.fillStyle='rgba(230,230,234,.45)';c.beginPath();c.arc(X,Y,1.4,0,7);c.fill()}},
  /* the validator's scan: the beam position follows your scroll */
  scan(c,W,H,t,st,p){const s=32,bx=(p*1.5-.25)*W+Math.sin(t)*10;
    for(let y=s/2;y<H;y+=s)for(let x=s/2;x<W;x+=s){const d=bx-x,k=d>0?Math.exp(-d/260):Math.max(0,1+d/40);
      c.fillStyle=d>0?`rgba(79,214,160,${(.07+.3*k).toFixed(3)})`:'rgba(200,200,208,.08)';const z=2+k*2;c.fillRect(x-z/2,y-z/2,z,z)}
    const g=c.createLinearGradient(bx-160,0,bx+4,0);g.addColorStop(0,'rgba(79,214,160,0)');g.addColorStop(1,'rgba(79,214,160,.16)');c.fillStyle=g;c.fillRect(bx-160,0,164,H);
    c.fillStyle='rgba(79,214,160,.2)';c.fillRect(bx,0,1,H)},
  /* a crystal that melts as you scroll through the section */
  lattice(c,W,H,t,st,p){const s=28;if(!st.ph)st.ph=Array.from({length:6000},()=>Math.random()*6.3);let i=0;const front=1.15-p*1.5;
    for(let y=s/2;y<H;y+=s*.866){const odd=Math.round(y/(s*.866))%2;for(let x=s/2+(odd?s/2:0);x<W;x+=s){const ph=st.ph[i++%6000];
      const m=sstep(front-.12,front+.12,x/W+.05*Math.sin(y*.012+t*.5)),A=1.2+m*16,X=x+Math.sin(t*1.7+ph)*A,Y=y+Math.cos(t*1.4+ph*1.7)*A;
      c.fillStyle=m>.5?`rgba(124,176,255,${(.16+m*.08).toFixed(3)})`:'rgba(200,200,208,.16)';c.beginPath();c.arc(X,Y,1.8,0,7);c.fill()}}},
  /* data moving through the five layers, faster while you scroll */
  packets(c,W,H,t,st,p,v){const n=8,sp=1+Math.min(5,v/250);st.o=(st.o||0)+sp/30;
    for(let k=0;k<n;k++){const y=H*(k+.5)/n;c.strokeStyle='rgba(200,200,208,.07)';c.lineWidth=1;c.beginPath();c.moveTo(0,y);c.lineTo(W,y);c.stroke();
    for(let j=0;j<3;j++){const x=((st.o*(40+k*9)+j*W/3+k*97)%(W+120))-60;const g=c.createLinearGradient(x-90,0,x,0);g.addColorStop(0,'rgba(228,228,231,0)');g.addColorStop(1,'rgba(228,228,231,.4)');c.fillStyle=g;c.fillRect(x-90,y-1,90,2);
      c.fillStyle='rgba(244,244,245,.6)';c.beginPath();c.arc(x,y,2,0,7);c.fill()}}},
  /* concentric guard rings that tighten as you scroll */
  guard(c,W,H,t,st,p){const cx=W*.85,cy=H*.5;for(let k=0;k<9;k++){const r=(k+1)*(60-p*18)+Math.sin(t+k)*3;
    c.strokeStyle=`rgba(79,214,160,${(.05+.11*(1-k/9)).toFixed(3)})`;c.lineWidth=1.2;c.setLineDash([4+k*2,8]);c.lineDashOffset=-t*(k%2?14:-14);c.beginPath();c.arc(cx,cy,r,0,7);c.stroke()}c.setLineDash([])},
  /* mean squared displacement: the curves are drawn by your scroll; liquids climb, the solid plateaus */
  msd(c,W,H,t,st,p){const base=H*.94,end=W*Math.min(1,p*1.4);const lines=[[.62,'228,228,231'],[.36,'124,176,255'],[.03,'200,200,208']];
    for(const [sl,col] of lines){c.strokeStyle=`rgba(${col},.26)`;c.lineWidth=1.8;c.beginPath();let lx=0,ly=base;
      for(let x=0;x<=end;x+=6){const u=x/W,y=base-(sl*u*H*.8+(1-Math.exp(-u*30))*H*.05)+Math.sin(x*.09+sl*9)*2;x?c.lineTo(x,y):c.moveTo(x,y);lx=x;ly=y}c.stroke();
      c.fillStyle=`rgba(${col},.8)`;c.beginPath();c.arc(lx,ly,3,0,7);c.fill()}},
  /* light through a water surface */
  caustics(c,W,H,t,st,p){c.lineWidth=1.4;for(let k=0;k<10;k++){c.strokeStyle=`rgba(228,228,231,${(.07+.04*(k%3)).toFixed(3)})`;c.beginPath();
    for(let x=0;x<=W;x+=10){const y=H*(k+.5)/10+Math.sin(x*.008+t*.7+k+p*4)*20+Math.sin(x*.021-t*1.1+k*2)*10;x?c.lineTo(x,y):c.moveTo(x,y)}c.stroke()}},
  /* counters: faint vertical histogram bars that rise with scroll */
  bars(c,W,H,t,st,p){const n=Math.ceil(W/26);for(let i=0;i<n;i++){const h=H*(.15+.7*Math.abs(Math.sin(i*.7+t*.6)))*Math.min(1,p*2);
    c.fillStyle='rgba(228,228,231,.07)';c.fillRect(i*26+8,H-h,10,h)}}
};
/* two soft colour fields per section that drift with the scroll, so the whole page feels like one moving liquid */
const BLOBS={results:['161,161,170','124,176,255'],assistant:['228,228,231','79,214,160'],doctor:['79,214,160','161,161,170'],features:['124,176,255','228,228,231'],
  architecture:['228,228,231','160,120,255'],security:['79,214,160','161,161,170'],roadmap:['160,196,255','228,228,231'],foot:['161,161,170','124,176,255'],stats:['228,228,231','124,176,255']};
function blobs(c,W,H,p,cols){const cy=H*(.25+.5*p),ry=Math.max(H*.55,420),rx=Math.max(W*.55,420);for(let x=(W/2)%24;x<W;x+=24)for(let y=cy%24;y<H;y+=24){const a=Math.max(0,1-Math.hypot((x-W/2)/rx,(y-cy)/ry))*.22;if(a<.004)continue;c.fillStyle=`rgba(255,255,255,${a.toFixed(3)})`;c.fillRect(x,y,24,1);c.fillRect(x,y,1,24)}return;
  const pts=[[.15+.25*p,.25+.5*p,cols[0]],[.88-.3*p,.85-.6*p,cols[1]]];
  for(const [x,y,col] of pts){const R=Math.max(W,H)*.55,g=c.createRadialGradient(W*x,H*y,0,W*x,H*y,R);g.addColorStop(0,`rgba(${col},.14)`);g.addColorStop(1,`rgba(${col},0)`);c.fillStyle=g;c.fillRect(0,0,W,H)}
}
const BGMAP=[['.stats','bars','stats'],['#results','ripples','results'],['#assistant','flow','assistant'],['#doctor','scan','doctor'],['#features','lattice','features'],['#architecture','packets','architecture'],['#security','guard','security'],['#roadmap','msd','roadmap'],['.foot','caustics','foot']];
const LIVE=[];
for(const [sel,kind,bk] of BGMAP){const sec=document.querySelector('main '+sel);if(!sec)continue;
  const cv=document.createElement('canvas');cv.className='sbg';cv.setAttribute('aria-hidden','true');sec.prepend(cv);
  const o={sec,cv,ctx:cv.getContext('2d'),f:BG[kind],cols:BLOBS[bk],st:{},vis:false,W:0,H:0};LIVE.push(o);
  new ResizeObserver(()=>{o.W=sec.clientWidth;o.H=sec.clientHeight;cv.width=o.W;cv.height=o.H;paintBg(o,0,.5,0)}).observe(sec);
  new IntersectionObserver(e=>{o.vis=e[0].isIntersecting}).observe(sec);
}
function paintBg(o,T,p,v){const c=o.ctx;c.clearRect(0,0,o.W,o.H);blobs(c,o.W,o.H,p,o.cols);o.f(c,o.W,o.H,T,o.st,p,v)}
let SV=0,lastSY=scrollY,lastST=performance.now();
addEventListener('scroll',()=>{const now=performance.now();SV=Math.max(SV,Math.abs(scrollY-lastSY)/Math.max(8,now-lastST)*1000);lastSY=scrollY;lastST=now},{passive:true});
if(!RM){let last=0,T=0;(function loop(now){requestAnimationFrame(loop);if(document.hidden||now-last<32)return;const dt=Math.min(.05,(now-last)/1000);last=now;T+=dt;SV*=.88;
  for(const o of LIVE){if(!o.vis||!o.W)continue;const r=o.sec.getBoundingClientRect(),p=Math.max(0,Math.min(1,(innerHeight-r.top)/(innerHeight+r.height)));paintBg(o,T,p,SV)}})(0)}

/* ---------- Depth: cards float at different rates as they pass, so the layout itself moves with the scroll ---------- */
if(!RM){
  const FL=[...document.querySelectorAll('main .pcard,main .fstep,main .card,main .layer,main .tl li')];
  FL.forEach((e,i)=>{e._depth=[10,22,16][i%3]});
  let q=false;const upd=()=>{q=false;const vh=innerHeight;for(const e of FL){const r=e.getBoundingClientRect();if(r.bottom<-100||r.top>vh+100)continue;
    const k=((r.top+r.height/2)-vh/2)/vh;e.style.translate=`0 ${(k*e._depth).toFixed(1)}px`}};
  addEventListener('scroll',()=>{if(!q){q=true;requestAnimationFrame(upd)}},{passive:true});upd();
}

/* ---------- Liquid glass, Tier 2: rim refraction map generated at each control's own size ---------- */
const isChromium=!!(navigator.userAgentData&&navigator.userAgentData.brands&&navigator.userAgentData.brands.some(b=>/Chromium|Chrome|Edge/.test(b.brand)));
const NS='http://www.w3.org/2000/svg',defs=$('#lgDefs');let gid=0;
function edgeMap(w,h,rad){
  const c=document.createElement('canvas');c.width=w;c.height=h;const x=c.getContext('2d'),im=x.createImageData(w,h),D=im.data;
  const rim=Math.min(16,h/2,w/2),bx=w/2,by=h/2,r=Math.min(rad,bx,by);
  const sd=(px,py)=>{const qx=Math.abs(px)-bx+r,qy=Math.abs(py)-by+r;return Math.min(Math.max(qx,qy),0)+Math.hypot(Math.max(qx,0),Math.max(qy,0))-r};
  for(let j=0;j<h;j++)for(let i=0;i<w;i++){
    const px=i+.5-bx,py=j+.5-by,d=sd(px,py),e=Math.max(0,Math.min(1,1+d/rim)),k=e**2.6,p=(j*w+i)*4;
    let nx=0,ny=0;if(k>0){nx=sd(px+1,py)-sd(px-1,py);ny=sd(px,py+1)-sd(px,py-1);const l=Math.hypot(nx,ny)||1;nx/=l;ny/=l}
    D[p]=128-nx*k*127;D[p+1]=128-ny*k*127;D[p+2]=128;D[p+3]=255;
  }
  x.putImageData(im,0,0);return c.toDataURL();
}
function refract(el){
  const id='lg'+(gid++),f=document.createElementNS(NS,'filter');
  f.setAttribute('id',id);f.setAttribute('color-interpolation-filters','sRGB');f.setAttribute('filterUnits','userSpaceOnUse');
  const im=document.createElementNS(NS,'feImage'),dm=document.createElementNS(NS,'feDisplacementMap');
  im.setAttribute('result','map');im.setAttribute('x','0');im.setAttribute('y','0');
  dm.setAttribute('in','SourceGraphic');dm.setAttribute('in2','map');dm.setAttribute('scale','26');dm.setAttribute('xChannelSelector','R');dm.setAttribute('yChannelSelector','G');
  f.append(im,dm);defs.append(f);
  let last='';
  const fit=()=>{const w=Math.round(el.offsetWidth),h=Math.round(el.offsetHeight);if(!w||!h||w>1600)return;const key=w+'x'+h;if(key===last)return;last=key;
    const rad=parseFloat(getComputedStyle(el).borderTopLeftRadius)||0;
    f.setAttribute('x','0');f.setAttribute('y','0');f.setAttribute('width',w);f.setAttribute('height',h);
    im.setAttribute('width',w);im.setAttribute('height',h);im.setAttribute('href',edgeMap(w,h,rad));
    const v=`url(#${id}) blur(${el.dataset.blur||4}px) saturate(180%)`;el.style.backdropFilter=v;el.style.webkitBackdropFilter=v};
  fit();let t;const ro=new ResizeObserver(()=>{clearTimeout(t);t=setTimeout(fit,150)});ro.observe(el);
}
if(isChromium&&!RM){
  document.documentElement.classList.add('refract');
  document.querySelectorAll('.nav').forEach(el=>{if(el.classList.contains('nav'))el.dataset.blur=18;refract(el)});
}

/* ---------- Springs: tab lens and button press ---------- */
function spring(s,target,dt,w,z){const a=-2*z*w*s.v-w*w*(s.x-target);s.v+=a*dt;s.x+=s.v*dt}
const springs=new Set();let spRun=false;
function runSprings(){if(spRun)return;spRun=true;let lt=performance.now();
  const f=now=>{const dt=Math.min(1/30,(now-lt)/1000);lt=now;let busy=false;
    for(const o of springs){for(let k=0;k<2;k++)o.step(dt/2);if(o.done())springs.delete(o);else busy=true}
    if(busy)requestAnimationFrame(f);else spRun=false};
  requestAnimationFrame(f)}
function tabLens(group){
  const lens=document.createElement('span');lens.className='lens';lens.setAttribute('aria-hidden','true');group.prepend(lens);
  const X={x:0,v:0},Wd={x:0,v:0};let tx=0,tw=0,init=false;
  const o={step:dt=>{spring(X,tx,dt,14,.65);spring(Wd,tw,dt,17,.42);lens.style.transform=`translateX(${X.x}px)`;lens.style.width=Math.max(0,Wd.x)+'px'},
    done:()=>Math.abs(X.x-tx)<.3&&Math.abs(X.v)<.3&&Math.abs(Wd.x-tw)<.3&&Math.abs(Wd.v)<.3};
  const go=snap=>{const t=group.querySelector('[aria-selected=true]');if(!t)return;tx=t.offsetLeft;tw=t.offsetWidth;
    lens.style.top=(t.offsetTop)+'px';lens.style.bottom='auto';lens.style.height=t.offsetHeight+'px';
    if(snap||!init||RM){X.x=tx;Wd.x=tw;X.v=Wd.v=0;init=true;o.step(0);return}springs.add(o);runSprings()};
  new MutationObserver(()=>go(false)).observe(group,{attributes:true,subtree:true,attributeFilter:['aria-selected']});
  const ro=new ResizeObserver(()=>go(true));ro.observe(group);go(true);
}
document.querySelectorAll('.tabs').forEach(tabLens);
document.addEventListener('pointerdown',e=>{
  const b=e.target.closest('.btn');if(!b||RM)return;
  const S=b._s||(b._s={x:1,v:0,t:1});S.t=.94;
  const o=b._o||(b._o={step:dt=>{spring(S,S.t,dt,16,.6);b.style.setProperty('--s',S.x.toFixed(4))},done:()=>Math.abs(S.x-S.t)<.001&&Math.abs(S.v)<.01});
  springs.add(o);runSprings();
  const up=()=>{S.t=1;springs.add(o);runSprings();removeEventListener('pointerup',up);removeEventListener('pointercancel',up)};
  addEventListener('pointerup',up);addEventListener('pointercancel',up);
});
/* ---------- Separate pages over the site: Install and Docs. They open through the kit's page turn when it can play, directly otherwise ---------- */
{
  const D=document.documentElement;
  const VIEWS={install:$('#installView'),docs:$('#docsView')};
  let open=null,lastFocus=null,typing=0;
  const typeCmds=()=>{
    if(RM)return;const view=VIEWS.install,run=++typing,pres=[...view.querySelectorAll('.cmd pre')],texts=pres.map(p=>p.textContent);
    pres.forEach(p=>{p.textContent='';p.classList.add('typing')});
    (async()=>{await new Promise(r=>setTimeout(r,500));
      for(let i=0;i<pres.length;i++){for(let c=1;c<=texts[i].length;c+=3){
        if(run!==typing||!pres[i].isConnected){pres.forEach((p,j)=>{if(p.isConnected){p.textContent=texts[j];p.classList.remove('typing')}});return}
        pres[i].textContent=texts[i].slice(0,c);await new Promise(r=>setTimeout(r,12))}
        pres[i].textContent=texts[i];pres[i].classList.remove('typing')}})();
  };
  const turn=(from,change)=>{let ran=false;const once=()=>{if(!ran){ran=true;change()}};
    if(!RM&&typeof window.__kitSweep==='function'&&window.__kitSweep(from,once)){setTimeout(once,2500);return}
    once()};
  const show=name=>{
    for(const [n,v] of Object.entries(VIEWS)){if(!v)continue;v.hidden=n!==name;v.classList.remove('play')}
    const v=VIEWS[name];if(!v)return;
    D.classList.add('iv-open');v.scrollTop=0;void v.offsetWidth;v.classList.add('play');open=name;
    setTimeout(()=>{v.querySelector('.iv-back')?.focus({preventScroll:true});if(name==='install')typeCmds()},60);
  };
  window.openView=(name,from)=>{
    if(!VIEWS[name]||open===name)return;
    if(!open)lastFocus=document.activeElement;
    try{history.replaceState(null,'','#'+name)}catch{}
    if(lammps.open)lammps.close();
    turn(from,()=>show(name));
  };
  window.closeView=from=>{
    if(!open)return;typing++;
    turn(from,()=>{for(const v of Object.values(VIEWS))if(v){v.hidden=true;v.classList.remove('play')}
      open=null;D.classList.remove('iv-open');lastFocus?.focus?.({preventScroll:true});
      try{history.replaceState(null,'',location.pathname+location.search)}catch{}
      dispatchEvent(new Event('lammps:install-closed'))});
  };
  window.openInstall=from=>window.openView('install',from);

  /* Know about LAMMPS: a small panel with a live box of atoms */
  const lammps=$('#lammpsInfo');let boxRun=0;
  const atomBox=()=>{
    const cv=$('#lmpBox');if(!cv)return;const run=++boxRun,c=cv.getContext('2d'),dpr=Math.min(2,devicePixelRatio||1);
    const W=cv.clientWidth,H=cv.clientHeight;cv.width=W*dpr;cv.height=H*dpr;c.setTransform(dpr,0,0,dpr,0,0);
    const N=46,s=Math.sqrt(W*H/N),A=[];
    for(let i=0;i<N;i++)A.push({x:(i%Math.ceil(W/s)+.5)*s,y:(Math.floor(i/Math.ceil(W/s))+.5)*s*.95,vx:(Math.random()-.5)*60,vy:(Math.random()-.5)*60});
    let last=0;const d0=s*.78;
    const f=now=>{if(run!==boxRun||!lammps.open)return;requestAnimationFrame(f);const dt=Math.min(.033,(now-(last||now))/1000)||.016;last=now;
      for(let i=0;i<N;i++)for(let j=i+1;j<N;j++){const a=A[i],b=A[j];let dx=b.x-a.x,dy=b.y-a.y;if(dx>W/2)dx-=W;else if(dx<-W/2)dx+=W;if(dy>H/2)dy-=H;else if(dy<-H/2)dy+=H;
        const r=Math.hypot(dx,dy);if(r>=d0||r<.01)continue;const k=(d0-r)*80*dt/r;a.vx-=dx*k;a.vy-=dy*k;b.vx+=dx*k;b.vy+=dy*k}
      c.fillStyle='#08090a';c.fillRect(0,0,W,H);
      c.strokeStyle='rgba(255,255,255,.07)';c.lineWidth=1;c.beginPath();for(let x=0;x<=W;x+=16){c.moveTo(x+.5,0);c.lineTo(x+.5,H)}for(let y=0;y<=H;y+=16){c.moveTo(0,y+.5);c.lineTo(W,y+.5)}c.stroke();
      for(const a of A){if(!RM){a.vx+=(Math.random()-.5)*30;a.vy+=(Math.random()-.5)*30;a.vx*=.97;a.vy*=.97;a.x=(a.x+a.vx*dt+W)%W;a.y=(a.y+a.vy*dt+H)%H}
        const v=Math.min(1,Math.hypot(a.vx,a.vy)/120),g=c.createRadialGradient(a.x-1.5,a.y-1.5,0,a.x,a.y,5);
        g.addColorStop(0,'#fff');g.addColorStop(.5,`rgb(${Math.round(244-120*v)},${Math.round(244-68*v)},255)`);g.addColorStop(1,'rgba(124,176,255,0)');
        c.fillStyle=g;c.beginPath();c.arc(a.x,a.y,5,0,7);c.fill()}
      if(RM)boxRun++};
    requestAnimationFrame(f);
  };
  const openLammps=()=>{if(!lammps||lammps.open)return;if(typeof lammps.showModal==='function')lammps.showModal();else lammps.setAttribute('open','');atomBox()};
  lammps?.addEventListener('click',e=>{if(e.target===lammps)lammps.close()});

  /* Docs: the sidebar follows the section you are reading */
  const docs=VIEWS.docs;
  if(docs&&'IntersectionObserver' in window){
    const links=[...docs.querySelectorAll('.docs-side a')];
    const io=new IntersectionObserver(es=>{for(const e of es)if(e.isIntersecting)links.forEach(a=>a.classList.toggle('on',a.getAttribute('href')==='#'+e.target.id))},{root:docs,rootMargin:'-20% 0px -70% 0px'});
    docs.querySelectorAll('.doc section').forEach(s=>io.observe(s));
  }

  document.addEventListener('click',e=>{
    if(e.metaKey||e.ctrlKey)return;
    const side=e.target.closest('.docs-side a,.doc a[href^="#d-"]');
    if(side){e.preventDefault();docs.querySelector(side.getAttribute('href'))?.scrollIntoView({behavior:RM?'auto':'smooth',block:'start'});return}
    const l=e.target.closest('[data-open-lammps]');if(l){e.preventDefault();openLammps();return}
    if(e.target.closest('[data-close-lammps]')){lammps.close();return}
    const o=e.target.closest('[data-open-install],a[href="#install"]');if(o){e.preventDefault();window.openView('install',o);return}
    const d=e.target.closest('[data-open-docs],a[href="#docs"]');if(d){e.preventDefault();window.openView('docs',d);return}
    const c=e.target.closest('[data-close-view],[data-close-install]');if(c){e.preventDefault();window.closeView(c)}
  });
  addEventListener('keydown',e=>{
    if(!open||lammps?.open)return;const view=VIEWS[open];
    if(e.key==='Escape'){window.closeView(view.querySelector('.iv-back'));return}
    if(e.key==='Tab'){const f=[...view.querySelectorAll('a[href],button:not([disabled]),summary,[tabindex]:not([tabindex="-1"])')].filter(x=>x.offsetParent);if(!f.length)return;
      if(e.shiftKey&&document.activeElement===f[0]){e.preventDefault();f[f.length-1].focus()}else if(!e.shiftKey&&document.activeElement===f[f.length-1]){e.preventDefault();f[0].focus()}}
  });
  const route=()=>{const n=location.hash.slice(1);if(VIEWS[n])window.openView(n,null)};
  addEventListener('hashchange',route);
  if(VIEWS[location.hash.slice(1)]){if(D.classList.contains('go'))setTimeout(route,50);else addEventListener('lammps:go',route,{once:true})}
}

$('#tl').innerHTML=TL.map(([c,e,b,s])=>`<li class="${c}"><em>${esc(e)}</em><b>${esc(b)}</b><span>${esc(s)}</span></li>`).join('');
}
