(async () => {
'use strict';
const $ = id => document.getElementById(id);
const paletteIndex=JSON.parse($('catalog').textContent);
async function publicItems(){
  // Cached colors are not an article list. Membership always comes from the public feed.
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),8500);
  try{
    const res=await fetch('/api/bundle',{signal:controller.signal});
    if(!res.ok)return null;
    const {files,ok}=await res.json();
    if(!ok||!files||!window.MenteaReel)return null;
    const gallery=JSON.parse(files['content/gallery.json']||'{}');
    const tag=String(gallery.tag??'插画').trim().toLowerCase();
    const list=v=>(Array.isArray(v)?v:[v]).map(s=>String(s??'').trim()).filter(Boolean);
    const byCover=new Map(paletteIndex.map(item=>[item.cover,item]));
    const result=[];
    for(const [path,raw] of Object.entries(files)){
      const match=/^content\/notes\/([^/]+)\.mdx?$/i.exec(path);
      if(!match||typeof raw!=='string')continue;
      const {data:d}=MenteaReel.parseFrontmatter(raw);
      if([d.hidden,d.draft].some(v=>String(v).trim().toLowerCase()==='true'))continue;
      if(!list(d.gallery_tags).length&&!(tag&&list(d.tags).some(t=>t.toLowerCase()===tag)))continue;
      const id=match[1],cover=String(d.thumbnail||d.cover||d.image||'').trim();
      if(!cover)continue;
      let preview=byCover.get(cover);
      if(!preview){
        // A new, uncached image is loaded only if its node becomes visible.
        let url;
        try{url=new URL(cover,location.origin)}catch{continue}
        if(url.origin===location.origin){
          if(!url.pathname.startsWith('/assets/images/'))continue;
        }else if(url.protocol!=='https:'||url.username||url.password)continue;
        preview={src:url.href,palette:[],color:'#a7aed5'};
      }
      const date=String(d.date||'').match(/^\d{4}-\d{2}-\d{2}/)?.[0]||'';
      result.push({...preview,id,title:String(d.title||id),date});
    }
    return result.sort((a,b)=>b.date.localeCompare(a.date)||a.id.localeCompare(b.id));
  }catch{return null}
  finally{clearTimeout(timer)}
}

const data=await publicItems();
if(!data?.length){
  document.body.setAttribute('aria-busy','false');
  $('loading').textContent=data?'暂时还没有公开的画作':'作品列表暂时无法加载，请刷新重试';
  return;
}
document.body.removeAttribute('aria-busy');
$('loading').remove();
$('surprise').disabled=data.length<2;
const graph=$('universe'), canvas=$('space'), ctx=canvas.getContext('2d');
const TAU=Math.PI*2, clip=(x,a,b)=>Math.min(b,Math.max(a,x)), rms=Math.hypot;
const smooth=x=>x*x*(3-2*x);
const reduced=matchMedia('(prefers-reduced-motion:reduce)');
const visited=new Set(), trail=[], cursor=new Map();
let paused=reduced.matches, mobile=false, short=false, w,h,cx,cy,rx,ry,k;
let size0, focus=0, mode='color', links=[], hover=-1, drag=false, ready=false;
let zoom=1, dx=0, dy=0, blend=1, tick=0, raf=0, previous=0, gesture;
let pull=null, unfold=false, oldMode=mode;
const first=data.findIndex(d=>d.id==='2026-11-25-26-11-25');
// Unindexed new uploads are grouped by publication order until the palette cache is rebuilt.
const sorted=data.map((a,n)=>{
  const distances=data.map((b,i)=>a.vector&&b.vector ?
    a.vector.reduce((s,v,j)=>s+(v-b.vector[j])**2,0) :
    (a.vector?10:0)+Math.abs(i-n));
  return data.map((_,i)=>i).filter(i=>i!==n).sort((i,j)=>distances[i]-distances[j]);
});
const path=new URLSearchParams(location.search);
const deep=data.findIndex(d=>d.id===path.get('art'));
const nodes=data.map((item,i)=>{
  const el=document.createElement('button'), orb=document.createElement('span'), label=document.createElement('span');
  el.type='button';el.className='star'; el.dataset.index=i; el.setAttribute('aria-label',item.title+' · '+item.date+' · 第'+(i+1)+'幅');
  const tone=item.mono?'#a7aed5':item.color;
  el.style.setProperty('--tone',tone);el.style.setProperty('--aura',tone+'94');
  label.textContent=item.title;label.className='caption';orb.className='orb';
  el.append(orb,label);$('nodes').append(el);
  el.addEventListener('pointerenter',e=>{if(e.pointerType==='mouse'&&!cursor.size){hover=i;wake()}});
  el.addEventListener('pointerleave',()=>{if(hover===i){hover=-1;wake()}});
  el.addEventListener('focus',()=>{if(el.matches(':focus-visible')){hover=i;wake()}});
  el.addEventListener('blur',()=>{if(hover===i){hover=-1;wake()}});
  el.addEventListener('click',e=>{if(!e.detail)select(i)});
  return {i,el,orb,label,tone,phase:i*2.39996,target:null,from:null,px:0,py:0,pr:0,display:''};
});
function thumbnail(n){
  if(n.img)return;
  const img=new Image(); img.alt='';img.draggable=false;img.decoding='async';img.referrerPolicy='no-referrer';
  img.onerror=()=>{img.hidden=true;img.style.display='none'};
  img.style.objectPosition='50% '+(data[n.i].h>data[n.i].w?'31%':'50%');
  img.src=data[n.i].src;n.orb.append(img);n.img=img;
}
const stars=Array.from({length:490},(_,i)=>{
  const a=(Math.sin(i*237.7+29)*4325.23),b=(Math.sin(i*738.3+8)*49562.93);
  return [a-Math.floor(a),b-Math.floor(b),i%5*.15+.38];
});
function measure(){
  w=graph.clientWidth;h=graph.clientHeight;const scale=Math.min(2,devicePixelRatio||1);
  canvas.width=Math.round(w*scale);canvas.height=Math.round(h*scale);ctx.setTransform(scale,0,0,scale,0,0);
  short=h<=530&&w>h;mobile=w<=740&&!short;
  const top=short?50:mobile?134:92, bottom=short?50:mobile?122:102;
  cx=w/2;cy=top+(h-top-bottom)/2;
  rx=w/2;ry=Math.max(115,(h-top-bottom)/2);
  k=mobile?clip(Math.min(w/400,ry/260),.67,1.4):clip(Math.min(w/1250,ry/335),.48,1.65);
  size0=(mobile?59:100)*k;
  layout(true);
}
function set(i,x,y,r,level){
  const n=nodes[i];n.target={x,y,r,level};
  return n;
}
function edge(a,b,level,curve=0){links.push({a,b,level,curve})}
function cluster(){
  const anchors=mobile?
    [[-.55,-.47],[-.05,-.67],[.56,-.43],[.61,.33],[.03,.63],[-.57,.39]]:
    [[-.40,-.55],[.065,-.69],[.49,-.47],[.62,.12],[.29,.56],[-.13,.68],[-.53,.43],[-.62,-.085]];
  let seed=focus*1913+3,order=sorted[focus],chosen=new Set([focus]);
  function rand(){seed=(1664525*seed+1013904223)>>>0;return seed/4294967296}
  const head=set(focus,0,0,size0,0);
  const placed=[head],branch=[],tips=[];
  anchors.slice(0,order.length).forEach(([x,y],j)=>{
    const i=order[j],r=(mobile?[31,27,33,27,34,26]:[51,41,57,42,52,45,56,43])[j]*k;
    const n=set(i,x*rx,y*ry,r,1);
    edge(focus,i,1,(j%2?1:-1)*.09);
    placed.push(n);branch.push(n);chosen.add(i);
  });
  // Best of several nearby positions keeps siblings apart and leaves room for labels.
  function place(parent,i,level,angle){
    const r=level===2?(mobile?13:20+rand()*8)*k:(1.9+rand()*1.6)*Math.max(k,.78);
    const {x,y,r:pr}=parent.target;
    let best=-Infinity,bx,by;
    for(let a=0;a<40;a++){
      const dir=angle+(rand()-.5)*(a<14?1.7:6.28);
      const length=pr+r+((level===2?(mobile?14:40):16)+rand()*(mobile?65:132))*k;
      const px=x+Math.cos(dir)*length*(mobile?1:1.32),py=y+Math.sin(dir)*length;
      let free=Infinity;
      for(const other of placed){
        const t=other.target, gap=rms(px-t.x,py-t.y)-r-t.r-(t.level===0?32*k:t.level===1?20*k:0);
        if(gap<free)free=gap;
      }
      const inbounds=Math.min(rx*.97-Math.abs(px)-r,ry*(mobile?1.02:1)-Math.abs(py)-r);
      const score=Math.min(40*k,free)+Math.min(0,inbounds)*.75-length*.08-(a>=14?9*k:0);
      if(score>best){best=score;bx=px;by=py}
    }
    const child=set(i,bx,by,r,level);
    placed.push(child);chosen.add(i);edge(parent.i,i,level,(rand()-.5)*.21);
    return child;
  }
  for(let round=0;round<(mobile?1:2);round++){
    for(const parent of branch){
      if(chosen.size===data.length)return;
      const id=sorted[parent.i].find(i=>!chosen.has(i));
      const a=Math.atan2(parent.target.y,parent.target.x)+(round?.73:-.73);
      tips.push(place(parent,id,2,a));
    }
  }
  const sprigs=[...tips];
  while(chosen.size<data.length){
    const parent=sprigs[Math.floor(rand()*sprigs.length)];
    const id=sorted[parent.i].find(i=>!chosen.has(i));
    const a=Math.atan2(parent.target.y,parent.target.x)+(rand()-.5)*3.6;
    const child=place(parent,id,3,a);
    if(rand()<.6)sprigs.push(child);
  }
}
function timeline(){
  // Fold one continuous chronological path into rows, always keeping the selected work in the middle.
  const per=mobile?3:5, half=(per-1)/2;
  const pitch=rx*(mobile?.65:.39),height=ry*(mobile?.55:.68);
  set(focus,0,0,(mobile?52:84)*k,0);
  const mid=focus-half;
  for(let i=0;i<nodes.length;i++){
    if(i===focus)continue;
    const row=Math.floor((i-mid)/per);
    const col=((i-mid)%per+per)%per-half;
    const x=col*pitch*(row%2===0?1:-1);
    const y=row*height+(col%2?1:-1)*(row%2?1:-1)*Math.sin(col*1.7)*k*(mobile?13:38);
    const level=Math.abs(row)<2?1:2;
    const r=Math.min((level===1?(mobile?28:47):(mobile?21:36))*k,height*.29);
    set(i,x,y,r,level);
  }
  for(let i=1;i<nodes.length;i++){
    const turn=(i-mid)%per===0;
    edge(i-1,i,1,turn?(nodes[i].target.x<0?.4:-.4):.10);
  }
}
function layout(now=false){
  links=[];
  // Capture the current screen positions before resetting a panned or zoomed view.
  for(const n of nodes)n.from={x:n.sx-cx,y:n.sy-cy,r:n.display==='dot'?n.pr*zoom:n.sr};
  cameraReset();stopPull();
  unfold=mode==='time'||oldMode==='time';
  oldMode=mode;
  if(mode==='color')cluster();else timeline();
  blend=now||paused?1:0;
  for(const n of nodes){
    const p=n.target;
    // Don't fly the whole gallery across the screen when unfolding the timeline.
    if(now||!n.visible||(unfold&&n.i!==focus))n.from={x:p.x*.92,y:p.y*.92,r:p.r*.85};
    n.label.textContent=mode==='time'&&data[n.i].date ? data[n.i].date.slice(mobile?2:0).replaceAll('-','.') : data[n.i].title;
    n.el.tabIndex=n.target.level<2?0:-1;
    n.el.setAttribute('aria-pressed',String(n.i===focus));
    n.display='';
  }
  hover=-1;wake();
}
function activate(i,record=true){
  if(record&&i!==focus)trail.push(focus);
  focus=i;const item=data[i];
  visited.add(i);
  $('prev').disabled=!trail.length;$('found').textContent=visited.size;$('count').textContent=data.length;
  $('current').textContent=item.title;
  $('sample').style.backgroundImage='url('+JSON.stringify(item.src)+')';
  $('colors').replaceChildren(...item.palette.map(c=>{const chip=document.createElement('i');chip.style.background=c;return chip}));
  $('detail').setAttribute('aria-label','查看作品 '+item.title);
  $('update').textContent='当前作品 '+item.title+'。已探索 '+visited.size+' 幅。';
  graph.style.setProperty('--tint',item.color);
  layout(!ready);ready=true;
}
function select(i){
  if(i===focus){openArt();return}
  if(i>=0&&i<nodes.length)activate(i);
}
function openArt(){
  const a=data[focus];
  $('artName').textContent=a.title;$('art').src=a.src;$('art').alt=a.title;
  $('artMeta').textContent=a.date+' · Mentea';
  $('origin').href='/gallery/?art='+encodeURIComponent(a.id);
  $('viewer').showModal();
}
$('dismiss').onclick=()=>$('viewer').close();
$('viewer').addEventListener('close',()=>{previous=0;wake()});
$('viewer').onclick=e=>{const r=e.currentTarget.getBoundingClientRect();if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)e.currentTarget.close()};
$('detail').onclick=openArt;
$('surprise').onclick=()=>{
  let pick=nodes.filter(n=>!visited.has(n.i));if(!pick.length)pick=nodes.filter(n=>n.i!==focus);
  activate(pick[Math.floor(Math.random()*pick.length)].i);
};
$('prev').onclick=()=>{if(trail.length)activate(trail.pop(),false)};
for(const b of $('modes').querySelectorAll('button'))b.onclick=()=>{
  if(mode===b.dataset.mode)return;
  mode=b.dataset.mode;for(const other of $('modes').children)other.setAttribute('aria-pressed',String(b===other));
  $('guide').firstElementChild.textContent=mode==='color'?'点画作沿线探索':'沿线看创作顺序';
  layout();
};
function cameraReset(){dx=dy=0;zoom=1}
function limit(){
  const bounds=nodes.reduce((t,n)=>{
    const p=n.target;
    return [Math.min(t[0],p.x),Math.max(t[1],p.x),Math.min(t[2],p.y),Math.max(t[3],p.y)]
  },[0,0,0,0]);
  dx=clip(dx,-bounds[1]*zoom, -bounds[0]*zoom);
  dy=clip(dy,-bounds[3]*zoom, -bounds[2]*zoom);
}
function zoomAt(f,x=cx,y=cy){
  const z=clip(zoom*f,.42,3.4);
  dx=x-cx-(x-cx-dx)*z/zoom;dy=y-cy-(y-cy-dy)*z/zoom;zoom=z;limit();wake();
}
$('fit').onclick=()=>{cameraReset();wake()};
$('out').onclick=()=>zoomAt(1/1.27);$('in').onclick=()=>zoomAt(1.27);
function motion(stop){
  paused=stop;
  $('motion').title=paused?'开启动效':'暂停动效';
  $('motion').setAttribute('aria-label',$('motion').title);
  $('motion').querySelector('use').setAttribute('href',paused?'#play':'#pause');
  if(stop){blend=1;stopPull()}
  wake();
}
$('motion').onclick=()=>motion(!paused);reduced.addEventListener?.('change',e=>motion(e.matches));


function backdrop(){
  ctx.clearRect(0,0,w,h);
  ctx.fillStyle='#e9e4ff';
  const count=Math.min(stars.length,Math.floor(w*h/1750));
  for(let i=0;i<count;i++){
    const [u,v,s]=stars[i], x=((u*w+dx*.035)%w+w)%w,y=((v*h+dy*.035)%h+h)%h;
    ctx.globalAlpha=.21+.13*Math.cos(i*25.3+tick*.9)+(i%9===0?.27:0);
    if(i%23===0){
      ctx.fillRect(x-2.8,y-.45,5.6,.9);ctx.fillRect(x-.45,y-2.8,.9,5.6);
    }else ctx.fillRect(x,y,s*1.25,s*1.25);
  }
  ctx.globalAlpha=1;
  if(mode!=='color')return;
  ctx.save();ctx.translate(cx+dx,cy+dy);ctx.scale(zoom,zoom);
  ctx.lineWidth=.8/zoom;
  for(const [j,scale] of [.48,.88,1.27].entries()){
    ctx.beginPath();ctx.ellipse(0,0,rx*scale,ry*scale,-.18+j*.16,0,TAU);
    ctx.strokeStyle=j===1?'#bdbaf91a':'#bdbaf911';ctx.setLineDash(j===0?[3,7]:[]);ctx.stroke();
  }
  ctx.restore();
}
function thread(e){
  const a=nodes[e.a],b=nodes[e.b],x=a.sx,y=a.sy,X=b.sx,Y=b.sy;
  if((x<0&&X<0)||(y<0&&Y<0)||(x>w&&X>w)||(y>h&&Y>h))return;
  const mx=(x+X)/2-(Y-y)*e.curve, my=(y+Y)/2+(X-x)*e.curve;
  const hot=hover===e.a||hover===e.b||pull?.node===a||pull?.node===b;
  ctx.lineWidth=hot?1.75:e.level===1?1.14:.85;
  const light=mode==='time'?'#b6a9ff':e.level===1?'#c7bbf8':'#a3a3db';
  ctx.strokeStyle=hot?'#efe9ff':light+['','88','60','36'][e.level];
  ctx.beginPath();ctx.moveTo(x,y);ctx.quadraticCurveTo(mx,my,X,Y);ctx.stroke();
  if(e.level===1||hot){
    const t=((tick*.105+e.b*.237)%1),u=1-t,px=u*u*x+2*u*t*mx+t*t*X,py=u*u*y+2*u*t*my+t*t*Y;
    ctx.beginPath();ctx.arc(px,py,hot?3:1.85,0,TAU);
    ctx.fillStyle='#eee7ff';ctx.shadowColor='#c6b4ff';ctx.shadowBlur=8;ctx.fill();ctx.shadowBlur=0;
  }
}
function compass(n){
  const r=n.sr+Math.max(16,19*k);
  ctx.save();ctx.translate(n.sx,n.sy);ctx.rotate(tick*.046);
  ctx.strokeStyle='#d4c0fe66';ctx.lineWidth=1;
  for(let j=0;j<80;j++){
    ctx.beginPath();ctx.moveTo(0,r);ctx.lineTo(0,r+(j%10===0?8:j%5===0?4:2));ctx.stroke();ctx.rotate(TAU/80);
  }
  ctx.strokeStyle='#dfd6ff';ctx.lineWidth=1.6;
  for(let j=0;j<4;j++){
    ctx.beginPath();ctx.arc(0,0,r-5,-.21,.19);ctx.stroke();ctx.rotate(TAU/4);
  }
  ctx.restore();
}
function position(n,t){
  const {target:p,from:f}=n, wave=tick*.46+n.phase;
  const drift=p.level===0?0:(mobile?2.2:4.6)*k;
  const baseX=f.x+(p.x-f.x)*t,baseY=f.y+(p.y-f.y)*t;
  n.px=baseX;n.py=baseY;n.pr=f.r+(p.r-f.r)*t;
  const showR=n.pr*zoom;
  const small=p.level===3&&zoom<1.65;
  const held=pull?.node===n;
  const pop=small&&((hover===n.i&&!cursor.size)||held);
  n.sx=cx+dx+baseX*zoom+Math.sin(wave)*drift*t+(held?pull.x:0);
  n.sy=cy+dy+baseY*zoom+Math.cos(wave*1.28)*drift*t+(held?pull.y:0);
  n.sr=pop?31:small?Math.max(10,showR):p.level===3?Math.max(15,zoom*11):showR;
  const visible=n.sx+n.sr>-15&&n.sx-n.sr<w+15&&n.sy+n.sr>-15&&n.sy-n.sr<h+15;
  if(n.visible!==visible){n.el.hidden=!visible;n.el.style.display=visible?'block':'none';n.visible=visible}
  if(!visible)return;
  const display=pop?'sat':small?'dot':['main','neighbor','sat','sat'][p.level];
  const isLabel=(p.level===1||mode==='time'&&p.level===2)&&zoom>.82&&(!short||zoom>1.3);
  const alpha=unfold&&n.i!==focus?t:1;
  if(n.opacity!==alpha){n.el.style.opacity=alpha===1?'':alpha;n.opacity=alpha}
  if(display!==n.display){
    n.display=display;n.el.className='star '+display+(visited.has(n.i)?' seen':'');
    if(display!=='dot')thumbnail(n);
  }
  if(n.wasLabel!==isLabel){n.el.toggleAttribute('data-label',isLabel);n.wasLabel=isLabel}
  if(display==='dot'&&n.pad!==n.sr-showR){n.pad=n.sr-showR;n.el.style.setProperty('--pad',n.pad+'px')}
  if(n.lastR!==n.sr){n.lastR=n.sr;n.el.style.width=n.el.style.height=(n.sr*2)+'px'}
  n.el.style.transform='translate3d('+(n.sx-n.sr).toFixed(2)+'px,'+(n.sy-n.sr).toFixed(2)+'px,0)';
}
function wake(){if(!raf&&!document.hidden&&!$('viewer').open)raf=requestAnimationFrame(draw)}
function stopPull(){
  if(!pull)return;
  pull.node.el.style.zIndex='';
  pull=null;
}
function release(){
  if(!pull||pull.released)return;
  if(paused){stopPull();return}
  pull.released=performance.now();pull.x0=pull.x;pull.y0=pull.y;
}
function settle(time){
  if(!pull?.released)return;
  const t=Math.max(0,time-pull.released)/1000;
  if(t>.66){stopPull();return}
  // Damped spring, solved in real time so the feel is the same at 30 and 120 Hz.
  const factor=Math.exp(-11*t)*(Math.cos(15*t)+11/15*Math.sin(15*t));
  pull.x=pull.x0*factor;pull.y=pull.y0*factor;
}
function draw(time){
  raf=0;
  if(document.hidden||$('viewer').open)return;
  const step=previous?Math.min(50,time-previous):17;
  if(previous&&!paused&&blend===1&&!cursor.size&&!pull&&step<29){wake();return}
  previous=time;
  settle(time);
  if(!paused&&!cursor.size)tick+=step/1000;
  blend=paused?1:Math.min(1,blend+step/660);
  const easing=smooth(blend);
  backdrop();
  for(const n of nodes)position(n,easing);
  if(unfold)ctx.globalAlpha=easing;
  for(const e of links)thread(e);
  ctx.globalAlpha=1;
  compass(nodes[focus]);
  $('in').disabled=zoom>=3.4;$('out').disabled=zoom<=.42;
  const tip=$('bubble');
  if(hover>=0&&!drag&&blend===1){
    const n=nodes[hover],item=data[hover];
    const msg=hover===focus?'点开查看作品':item.title+(mode==='time'?' · '+item.date:'');
    if(tip.textContent!==msg)tip.textContent=msg;
    tip.hidden=false;
    tip.style.left=clip(n.sx-tip.offsetWidth/2,8,w-tip.offsetWidth-8)+'px';
    tip.style.top=Math.max(8,n.sy-n.sr-45)+'px';
  }else tip.hidden=true;
  if(!paused)wake();
}
function resetGesture(){
  const pts=Array.from(cursor.values());
  if(!pts.length){gesture=null;return}
  const [a,b]=pts;
  gesture={x:a.x,y:a.y,dx,dy,zoom};
  if(b)Object.assign(gesture,{mx:(a.x+b.x)/2,my:(a.y+b.y)/2,len:Math.max(1,rms(a.x-b.x,a.y-b.y))});
}
graph.addEventListener('pointerdown',e=>{
  if(e.button!==0||cursor.size>=2)return;
  cursor.set(e.pointerId,{x:e.clientX,y:e.clientY,target:e.target.closest('.star')});
  graph.setPointerCapture(e.pointerId);
  drag=cursor.size>1;
  if(drag)release();
  resetGesture();
  const target=e.target.closest('.star:not(.dot)');
  if(!drag&&target){
    gesture.node=nodes[Number(target.dataset.index)];
    gesture.x0=pull?.node===gesture.node?pull.x:0;
    gesture.y0=pull?.node===gesture.node?pull.y:0;
  }
  hover=-1;wake();
});
graph.addEventListener('pointermove',e=>{
  const pt=cursor.get(e.pointerId);
  if(!pt||!gesture)return;
  pt.x=e.clientX;pt.y=e.clientY;
  const [a,b]=cursor.values(),g=gesture;
  if(b){
    zoom=clip(g.zoom*rms(a.x-b.x,a.y-b.y)/g.len,.42,3.4);
    dx=(a.x+b.x)/2-cx-(g.mx-cx-g.dx)*zoom/g.zoom;
    dy=(a.y+b.y)/2-cy-(g.my-cy-g.dy)*zoom/g.zoom;
    drag=true;
  }else{
    if(!drag&&rms(pt.x-g.x,pt.y-g.y)<6)return;
    drag=true;
    if(g.node){
      if(pull?.node!==g.node||pull.released){
        stopPull();
        pull={node:g.node};
        g.node.el.style.zIndex='5';
      }
      pull.x=g.x0+pt.x-g.x;pull.y=g.y0+pt.y-g.y;
    }else{
      dx=g.dx+pt.x-g.x;dy=g.dy+pt.y-g.y;
    }
  }
  graph.classList.add('dragging');limit();wake();
});
function end(e){
  const pt=cursor.get(e.pointerId);if(!pt)return;
  const hit=!drag&&e.type==='pointerup'&&rms(pt.x-e.clientX,pt.y-e.clientY)<8&&pt.target;
  release();cursor.delete(e.pointerId);resetGesture();
  if(!cursor.size){drag=false;graph.classList.remove('dragging')}
  if(hit)select(Number(hit.dataset.index));
  wake();
}
for(const event of ['pointerup','pointercancel','lostpointercapture'])graph.addEventListener(event,end);
graph.addEventListener('wheel',e=>{
  e.preventDefault();
  zoomAt(Math.exp(-clip(e.deltaY*(e.deltaMode?13:1),-150,150)*.002),e.clientX,e.clientY);
},{passive:false});
document.addEventListener('keydown',e=>{
  if($('viewer').open||e.altKey||e.ctrlKey||e.metaKey)return;
  if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
    e.preventDefault();const direction=e.key==='ArrowRight'?1:-1;
    select((focus+direction+nodes.length)%nodes.length);
  }else if(e.key==='+'||e.key==='=')zoomAt(1.25);
  else if(e.key==='-')zoomAt(.8);
  else if(e.key==='0')$('fit').click();
});
addEventListener('resize',measure);
document.addEventListener('visibilitychange',()=>{previous=0;wake()});
if(matchMedia('(pointer: coarse)').matches||innerWidth<=740)$('device').textContent='单指拖动 · 双指缩放';
focus=deep!==-1?deep:Math.max(0,first);measure();activate(focus,false);motion(paused);
})();
