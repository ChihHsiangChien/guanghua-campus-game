/* 校園漆彈：溫和漆彈對抗模式（第一人稱，玩家＋2 名 AI 隊友 vs 5 名紅隊 AI）。
   不使用任何既有遊戲的商標、名稱或素材；人形、漆彈槍、掩體、音效皆程序生成。
   命中只會留下彩色漆漬並出局休息，沒有死亡、倒地或血腥表現。
   介面契約：window.CsMode {enter(ctx)/exit()/update(dt)/active/debug{state,start,forceWin,forceLose}}
   ctx={scene,camera,renderer,getSegments:()=>[[x1,y1,x2,y2]...],
        collideWorld:(threeVector3,r)=>就地推擠,setMode:(m)=>{}}
   座標：Blender x東 y北 z高，three=(x,z,-y)，輔助函數 B()。遊戲邏輯用 Blender XY。
   本檔自建 DOM HUD/面板（class 前綴 cs-，style 只注入一次，面板 z-index 30，
   HUD 避開頂部列），exit() 清 DOM/監聽/group 並 dispose、還原 fov 58 與背景、
   退出 pointer lock。曳光與粒子皆池化。不用 emoji。 */
(function(){
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const rand=(a,b)=>a+Math.random()*(b-a);
const dist2=(x1,y1,x2,y2)=>Math.hypot(x2-x1,y2-y1);
const B=(x,y,z)=>new THREE.Vector3(x,z,-y); /* Blender -> three */
const IS_TOUCH=(window.matchMedia&&matchMedia('(pointer:coarse)').matches)||'ontouchstart' in window;

/* ---------- 地標（Blender XY） ---------- */
const LM={
  gate:[58,-82],sideGate:[3,68],backGate:[-82,66],passage:[-10,-18],
  garden:[-52,28],field:[59,-23],corridor:[18,-50],zonghe:[34,6],
  zhixue:[104,-40],heping:[-82,20],gym:[-59,72],library:[-23,54],
  xinyi:[-16,64],stage:[42,-3]
};
const OBJECTIVE={x:LM.garden[0],y:LM.garden[1],r:9,name:'光華園守點'};

/* ---------- 掩體箱（x,y,寬x,深y,高）散布操場/走廊/光華園/穿堂口/校門 ---------- */
const CRATES=[
  [48,-30,1.6,1.2,1.15],[62,-16,1.2,1.6,1.15],[72,-32,1.6,1.2,2.2],[52,-8,1.2,1.2,1.15],
  [80,-12,1.6,1.2,1.15],[40,-38,1.2,1.6,2.2],[66,-44,1.4,1.2,1.15],
  [14,-58,1.4,1.2,1.15],[22,-44,1.2,1.4,1.15],[10,-42,1.2,1.2,2.2],[26,-62,1.4,1.2,1.15],
  [-58,20,1.5,1.2,1.15],[-46,36,1.2,1.5,1.15],[-62,38,1.4,1.2,2.2],[-40,18,1.2,1.2,1.15],
  [-52,12,1.6,1.2,1.15],[-44,44,1.2,1.2,1.15],
  [-16,-12,1.3,1.2,1.15],[-4,-24,1.3,1.2,1.15],[-18,-24,1.2,1.2,2.2],[2,-12,1.2,1.3,1.15],
  [50,-70,1.5,1.2,1.15],[66,-68,1.2,1.5,1.15],[38,-62,1.3,1.2,1.15],
  [-66,4,1.4,1.2,1.15],[-30,38,1.3,1.2,1.15],[-70,42,1.2,1.4,2.2],
  [36,-14,1.3,1.2,1.15],[48,2,1.2,1.3,1.15],[-24,-34,1.3,1.2,1.15],[6,34,1.3,1.2,1.15]
];

/* ---------- 導航節點（開闊處；邊以碰撞線段遮擋判定，A* 找路） ---------- */
const NAV=[
  [58,-78],[45,-70],[30,-62],[18,-50],[8,-38],[2,-18],[-10,-18],[-22,-18],
  [-34,-6],[-44,14],[-52,28],[-52,44],[-68,28],[-70,10],[-92,24],[-78,58],
  [-59,56],[-38,48],[-23,41],[-8,44],[3,60],[16,36],[30,22],[42,-3],
  [59,-23],[85,-23],[86,-40],[70,-55],[42,-16],[-24,-28],[16,-66]
];
let navEdges=[];

/* ---------- 武器 ---------- */
const WEAPONS={
  rifle:{name:'連發漆彈槍',auto:true,dmg:26,headMul:1,rate:0.1,mag:30,reserve:90,
    reload:1.6,spread:0.009,bloom:0.011,speedMul:1,price:1800,refill:300},
  pistol:{name:'輕型漆彈槍',auto:false,dmg:18,headMul:1,rate:0.24,mag:12,reserve:48,
    reload:1.1,spread:0.006,bloom:0.008,speedMul:1.04,price:0,refill:0},
  sniper:{name:'長距離漆彈槍',auto:false,dmg:60,headMul:1,rate:1.05,mag:5,reserve:15,
    reload:2.4,spread:0.032,bloom:0.02,speedMul:0.94,price:3200,refill:500}
};
const WIN_SCORE=5;

/* ---------- 狀態 ---------- */
let active=false,scene=null,camera=null,renderer=null,ctxRef=null;
let group=null,gunGroup=null,viewGuns={},muzzleTip=null,muzzleFlash=null,muzzleLight=null;
let savedBg=null,phase='menu',paused=false,prevPhase='menu';
let segs=[],segTimer=0,elapsed=0,lockFailed=false,expectUnlock=false;
let bannerT=0,hitmarkT=0,dmgFlashT=0,feedTimers=[],allTimers=[];
const keys={};let firing=false,triggerEdge=false,scoping=false,scopeToggle=false;
let joy={x:0,y:0},lookDrag=null,mouseDrag=null;
const G={round:1,playerScore:0,enemyScore:0,objective:'elim',timer:110,capture:0,
  money:3000,kills:0,deaths:0,roundEarned:0,roundReason:'',buyWindow:0,contactT:0};
const P={x:58,y:-78,z:0,vz:0,vx:0,vy:0,yaw:0,pitch:0,hp:100,armor:0,dead:false,
  crouch:false,crouchToggle:false,weapon:'pistol',prevWeapon:'pistol',
  owned:{rifle:false,pistol:true,sniper:false},
  ammo:{rifle:{mag:0,res:0},pistol:{mag:12,res:48},sniper:{mag:0,res:0}},
  grenades:1,fireCd:0,reloadT:0,bloom:0,recoil:0,bob:0,stepAcc:0,moving:0,sprinting:false,
  spectate:-1,landT:0};
let agents=[],coverPts=[],grenades=[],objectiveMesh=null,spawnDiscs=[];
let paintSplats=[],splatCursor=0;
const PAINT_BLUE=[0x06b6d4,0x3b82f6,0xfacc15,0x22c55e];
const PAINT_RED=[0xec4899,0xf97316,0xa855f7,0xef4444];
const paintColor=team=>(team==='enemy'?PAINT_RED:PAINT_BLUE)[Math.floor(Math.random()*4)];
let ui={},rootEl=null;

/* ---------- 音效（WebAudio 合成，低音量） ---------- */
const Sfx={ctx:null,master:null,noiseBuf:null,
  init(){if(this.ctx){if(this.ctx.state==='suspended')this.ctx.resume();return;}
    try{const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
      this.ctx=new AC();this.master=this.ctx.createGain();this.master.gain.value=0.32;
      this.master.connect(this.ctx.destination);
      const len=this.ctx.sampleRate;this.noiseBuf=this.ctx.createBuffer(1,len,this.ctx.sampleRate);
      const ch=this.noiseBuf.getChannelData(0);
      for(let i=0;i<len;i++)ch[i]=Math.random()*2-1;
    }catch(e){}},
  tone(f0,f1,dur,type,vol,delay){if(!this.ctx)return;const t=this.ctx.currentTime+(delay||0);
    const o=this.ctx.createOscillator(),g=this.ctx.createGain();
    o.type=type||'sine';o.frequency.setValueAtTime(f0,t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
    g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.master);o.start(t);o.stop(t+dur+0.02);},
  noise(dur,freq,vol,type,delay){if(!this.ctx)return;const t=this.ctx.currentTime+(delay||0);
    const s=this.ctx.createBufferSource();s.buffer=this.noiseBuf;s.loop=true;
    s.playbackRate.value=rand(0.9,1.1);
    const f=this.ctx.createBiquadFilter();f.type=type||'lowpass';f.frequency.value=freq;
    const g=this.ctx.createGain();g.gain.setValueAtTime(vol,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    s.connect(f);f.connect(g);g.connect(this.master);s.start(t);s.stop(t+dur+0.02);},
  shot(kind,vol){vol=vol==null?1:vol;if(vol<=0.02)return;
    /* 漆彈槍「啵」聲：短促氣壓彈出，不是槍聲 */
    const base=kind==='sniper'?340:kind==='pistol'?620:500;
    this.tone(base,base*0.42,0.09,'sine',0.22*vol);
    this.noise(0.05,1800,0.1*vol,'bandpass');},
  splat(vol){vol=vol==null?1:vol;this.tone(300,90,0.12,'sine',0.16*vol);
    this.noise(0.09,900,0.1*vol,'lowpass');},
  reload(){this.noise(0.05,1800,0.12,'bandpass');this.noise(0.05,1200,0.14,'bandpass',0.28);
    this.noise(0.06,2200,0.16,'bandpass',0.55);},
  empty(){this.noise(0.04,2400,0.1,'bandpass');},
  step(run){this.noise(0.07,320,run?0.1:0.06);},
  hit(out){this.tone(out?1046:880,out?1318:880,0.09,'sine',0.1);
    if(out)this.tone(1568,1568,0.12,'sine',0.1,0.08);},
  hurt(){this.tone(520,260,0.14,'sine',0.13);this.noise(0.08,1000,0.08,'lowpass');},
  buy(){this.tone(880,880,0.07,'sine',0.12);this.tone(1320,1320,0.1,'sine',0.12,0.07);},
  denied(){this.tone(220,180,0.14,'square',0.08);},
  boom(vol){/* 水球潑濺聲 */this.noise(0.4,700,0.3*(vol||1),'lowpass');this.tone(260,70,0.35,'sine',0.22*(vol||1));this.noise(0.25,1600,0.1*(vol||1),'bandpass',0.05);},
  throwG(){this.noise(0.16,900,0.08,'bandpass');},
  scope(){this.noise(0.04,3000,0.07,'bandpass');},
  round(win){const seq=win?[523,659,784,1046]:[392,330,262,196];
    seq.forEach((f,i)=>this.tone(f,f,0.22,'triangle',0.14,i*0.14));},
  horn(){this.tone(440,440,0.18,'triangle',0.13);this.tone(660,660,0.24,'triangle',0.13,0.16);},
  close(){if(this.ctx){try{this.ctx.close();}catch(e){}this.ctx=null;this.master=null;}}
};

/* ---------- 監聽器登記（exit 全清） ---------- */
let listeners=[];
function on(target,type,fn,opts){target.addEventListener(type,fn,opts);
  listeners.push([target,type,fn,opts]);}
function clearListeners(){listeners.forEach(l=>{try{l[0].removeEventListener(l[1],l[2],l[3]);}catch(e){}});
  listeners=[];}
function later(fn,ms){const id=setTimeout(fn,ms);allTimers.push(id);return id;}

/* ---------- 碰撞 ---------- */
let _v3=null;function v3(){if(!_v3)_v3=new THREE.Vector3();return _v3;}
function collideCircle(o,r){
  for(let iter=0;iter<2;iter++){
    if(ctxRef&&ctxRef.collideWorld){
      const t=v3();t.set(o.x,0,-o.y);ctxRef.collideWorld(t,r);o.x=t.x;o.y=-t.z;
    }else{
      for(const s of segs){
        const dx=s[2]-s[0],dy=s[3]-s[1],L2=dx*dx+dy*dy||1e-6;
        let t=((o.x-s[0])*dx+(o.y-s[1])*dy)/L2;t=clamp(t,0,1);
        const px=s[0]+dx*t,py=s[1]+dy*t;
        let ox=o.x-px,oy=o.y-py;const d=Math.hypot(ox,oy);
        if(d<r){if(d<1e-4){ox=-dy;oy=dx;const m=Math.hypot(ox,oy)||1;ox/=m;oy/=m;}
          else{ox/=d;oy/=d;}o.x=px+ox*r;o.y=py+oy*r;}
      }
    }
    for(const c of CRATES){
      const hw=c[2]/2,hd=c[3]/2;
      const nx=clamp(o.x,c[0]-hw,c[0]+hw),ny=clamp(o.y,c[1]-hd,c[1]+hd);
      let ox=o.x-nx,oy=o.y-ny;const d=Math.hypot(ox,oy);
      if(d<r){
        if(d<1e-4){ /* 中心在箱內：往最近邊推 */
          const dl=o.x-(c[0]-hw),dr=(c[0]+hw)-o.x,db=o.y-(c[1]-hd),dt2=(c[1]+hd)-o.y;
          const m=Math.min(dl,dr,db,dt2);
          if(m===dl)o.x=c[0]-hw-r;else if(m===dr)o.x=c[0]+hw+r;
          else if(m===db)o.y=c[1]-hd-r;else o.y=c[1]+hd+r;
        }else{o.x=nx+ox/d*r;o.y=ny+oy/d*r;}
      }
    }
  }
  o.x=clamp(o.x,-118,128);o.y=clamp(o.y,-97,92);
}
function segIntersect(ax,ay,bx,by,cx,cy,dx,dy){
  const r_x=bx-ax,r_y=by-ay,s_x=dx-cx,s_y=dy-cy;
  const den=r_x*s_y-r_y*s_x;if(Math.abs(den)<1e-9)return -1;
  const t=((cx-ax)*s_y-(cy-ay)*s_x)/den,u=((cx-ax)*r_y-(cy-ay)*r_x)/den;
  return (t>0.02&&t<0.98&&u>0&&u<1)?t:-1;
}
function crateBlocks2D(ax,ay,bx,by,onlyTall){
  for(const c of CRATES){
    if(onlyTall&&c[4]<1.8)continue;
    const hw=c[2]/2,hd=c[3]/2;
    if(Math.max(ax,bx)<c[0]-hw||Math.min(ax,bx)>c[0]+hw||
       Math.max(ay,by)<c[1]-hd||Math.min(ay,by)>c[1]+hd)continue;
    /* 線段-AABB（slab） */
    let t0=0,t1=1;const dx=bx-ax,dy=by-ay;let ok=true;
    const slabs=[[ax,dx,c[0]-hw,c[0]+hw],[ay,dy,c[1]-hd,c[1]+hd]];
    for(const s of slabs){
      if(Math.abs(s[1])<1e-9){if(s[0]<s[2]||s[0]>s[3]){ok=false;break;}}
      else{let ta=(s[2]-s[0])/s[1],tb=(s[3]-s[0])/s[1];
        if(ta>tb){const tmp=ta;ta=tb;tb=tmp;}
        t0=Math.max(t0,ta);t1=Math.min(t1,tb);if(t0>t1){ok=false;break;}}
    }
    if(ok&&t1>0.03&&t0<0.97)return true;
  }
  return false;
}
/* 簡化遮擋：牆段或高掩體擋視線；蹲在低掩體後也擋 */
function hasLOS(ax,ay,bx,by,targetCrouch){
  if(crateBlocks2D(ax,ay,bx,by,!targetCrouch))return false;
  for(const s of segs){
    if(Math.max(ax,bx)<Math.min(s[0],s[2])-1||Math.min(ax,bx)>Math.max(s[0],s[2])+1)continue;
    if(Math.max(ay,by)<Math.min(s[1],s[3])-1||Math.min(ay,by)>Math.max(s[1],s[3])+1)continue;
    if(segIntersect(ax,ay,bx,by,s[0],s[1],s[2],s[3])>0)return false;
  }
  return true;
}
function buildNav(){
  navEdges=NAV.map(()=>[]);
  for(let i=0;i<NAV.length;i++)for(let j=i+1;j<NAV.length;j++){
    const d=dist2(NAV[i][0],NAV[i][1],NAV[j][0],NAV[j][1]);
    if(d>52)continue;
    let blocked=false;
    for(const s of segs){
      if(segIntersect(NAV[i][0],NAV[i][1],NAV[j][0],NAV[j][1],s[0],s[1],s[2],s[3])>0){
        blocked=true;break;}
    }
    if(!blocked){navEdges[i].push(j);navEdges[j].push(i);}
  }
}
function findPath(sx,sy,tx,ty){
  let si=0,ti=0,sd=1e9,td=1e9;
  NAV.forEach((n,i)=>{const a=dist2(sx,sy,n[0],n[1]),b=dist2(tx,ty,n[0],n[1]);
    if(a<sd){sd=a;si=i;}if(b<td){td=b;ti=i;}});
  if(si===ti)return [[tx,ty]];
  const open=[si],came={},gs={};gs[si]=0;const seen={};seen[si]=true;
  while(open.length){
    let bi=0,bf=1e18;
    open.forEach((n,i)=>{const f=(gs[n]||0)+dist2(NAV[n][0],NAV[n][1],NAV[ti][0],NAV[ti][1]);
      if(f<bf){bf=f;bi=i;}});
    const cur=open.splice(bi,1)[0];
    if(cur===ti)break;
    for(const nb of navEdges[cur]||[]){
      const g=(gs[cur]||0)+dist2(NAV[cur][0],NAV[cur][1],NAV[nb][0],NAV[nb][1]);
      if(gs[nb]==null||g<gs[nb]){gs[nb]=g;came[nb]=cur;
        if(!seen[nb]){seen[nb]=true;open.push(nb);}}
    }
  }
  if(came[ti]==null&&ti!==si)return [[tx,ty]]; /* 無路：直線（碰撞推擠滑牆） */
  const path=[];let cur=ti;
  while(cur!=null&&cur!==si){path.unshift([NAV[cur][0],NAV[cur][1]]);cur=came[cur];}
  path.push([tx,ty]);
  return path;
}

/* ---------- 池：曳光 / 粒子 / 傷害數字 ---------- */
const TR_MAX=48;let tracers=[],trCursor=0;
const PA_MAX=600;let pGeo=null,pPos=null,pCol=null,pVel=null,pLife=null,pCursor=0;
const POP_MAX=14;let popups=[],popCursor=0;
function buildPools(){
  tracers=[];trCursor=0;
  for(let i=0;i<TR_MAX;i++){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(new Float32Array(6),3));
    const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:0xffd27a,
      transparent:true,opacity:0,blending:THREE.AdditiveBlending,depthWrite:false}));
    line.frustumCulled=false;line.visible=false;group.add(line);
    tracers.push({line:line,life:0,max:0.09});
  }
  pPos=new Float32Array(PA_MAX*3);pCol=new Float32Array(PA_MAX*3);
  pVel=new Float32Array(PA_MAX*3);pLife=new Float32Array(PA_MAX);pCursor=0;
  for(let i=0;i<PA_MAX;i++)pPos[i*3+1]=-100;
  pGeo=new THREE.BufferGeometry();
  pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
  pGeo.setAttribute('color',new THREE.BufferAttribute(pCol,3));
  const cv=document.createElement('canvas');cv.width=cv.height=64;
  const c2=cv.getContext('2d');const gr=c2.createRadialGradient(32,32,4,32,32,30);
  gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(1,'rgba(255,255,255,0)');
  c2.fillStyle=gr;c2.fillRect(0,0,64,64);
  const pts=new THREE.Points(pGeo,new THREE.PointsMaterial({size:0.3,
    map:new THREE.CanvasTexture(cv),vertexColors:true,transparent:true,depthWrite:false}));
  pts.frustumCulled=false;group.add(pts);
  paintSplats=[];splatCursor=0;
  for(let i=0;i<140;i++){
    const sm=new THREE.Mesh(new THREE.CircleGeometry(0.15,9),
      new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.92,
        depthWrite:false,side:THREE.DoubleSide}));
    sm.visible=false;sm.renderOrder=3;group.add(sm);paintSplats.push(sm);
  }
  grenades=[];
  for(let i=0;i<4;i++){
    const m=new THREE.Mesh(new THREE.SphereGeometry(0.14,12,10),
      new THREE.MeshStandardMaterial({color:0x38bdf8,roughness:0.25}));
    m.visible=false;group.add(m);
    grenades.push({mesh:m,active:false,x:0,y:0,z:0,vx:0,vy:0,vz:0,fuse:0,fromPlayer:true});
  }
}
function spawnTracer(from,to,color){
  const t=tracers[trCursor];trCursor=(trCursor+1)%TR_MAX;
  const a=t.line.geometry.attributes.position.array;
  a[0]=from.x;a[1]=from.y;a[2]=from.z;a[3]=to.x;a[4]=to.y;a[5]=to.z;
  t.line.geometry.attributes.position.needsUpdate=true;
  t.line.material.color.setHex(color||0xffd27a);
  t.life=t.max;t.line.visible=true;t.line.material.opacity=0.95;
}
let _col=null;
function burst(bx,by,h,colorHex,count,speed){
  if(!pGeo)return;if(!_col)_col=new THREE.Color();_col.setHex(colorHex);
  for(let n=0;n<count;n++){
    const i=pCursor;pCursor=(pCursor+1)%PA_MAX;
    pPos[i*3]=bx;pPos[i*3+1]=h;pPos[i*3+2]=-by;
    const a=Math.random()*Math.PI*2,sp=speed*(0.35+Math.random()*0.85);
    pVel[i*3]=Math.cos(a)*sp;pVel[i*3+1]=(0.3+Math.random()*0.9)*speed;
    pVel[i*3+2]=Math.sin(a)*sp;
    const v=0.7+Math.random()*0.5;
    pCol[i*3]=Math.min(1,_col.r*v);pCol[i*3+1]=Math.min(1,_col.g*v);
    pCol[i*3+2]=Math.min(1,_col.b*v);
    pLife[i]=0.45+Math.random()*0.5;
  }
}
function spawnPaintSplat(bx,by,h,colorHex,faceX,faceY,scale){
  if(!paintSplats.length)return;
  const m=paintSplats[splatCursor];splatCursor=(splatCursor+1)%paintSplats.length;
  m.material.color.setHex(colorHex);
  const sc=(scale||1)*(0.65+Math.random()*0.7);
  m.scale.set(sc,sc*(0.7+Math.random()*0.5),1);
  m.rotation.z=Math.random()*Math.PI*2;
  if(h<=0.09){ /* 地面漆漬平貼 */
    m.position.copy(B(bx,by,0.045));m.rotation.set(-Math.PI/2,0,Math.random()*Math.PI*2);
  }else{
    const fx=faceX==null?bx:faceX,fy=faceY==null?by:faceY;
    const dx=fx-bx,dy=fy-by,dl=Math.hypot(dx,dy)||1;
    m.position.copy(B(bx+dx/dl*0.06,by+dy/dl*0.06,h));
    m.lookAt(B(fx,fy,h));
  }
  m.visible=true;
}
function addBodySplat(a,colorHex){
  const d=new THREE.Mesh(new THREE.CircleGeometry(0.07+Math.random()*0.05,9),
    new THREE.MeshBasicMaterial({color:colorHex,transparent:true,opacity:0.95,
      depthWrite:false,side:THREE.DoubleSide}));
  d.position.set(rand(-0.2,0.2),rand(1.02,1.52),-0.185);
  d.rotation.z=Math.random()*Math.PI*2;d.renderOrder=3;
  a.model.upper.add(d);a.splats.push(d);
  const d2=d.clone();d2.position.z=0.185;d2.rotation.y=Math.PI;
  a.model.upper.add(d2);a.splats.push(d2);
}
function addDecorSplats(){
  /* 掩體上先噴幾處彩色漆漬，營造漆彈場 */
  CRATES.slice(0,18).forEach((c,i)=>{
    spawnPaintSplat(c[0]+rand(-0.4,0.4),c[1]-c[3]/2-0.02,rand(0.4,c[4]*0.85),
      (i%2?PAINT_RED:PAINT_BLUE)[i%4],c[0],c[1]-6,1.1);
  });
}
function clearPaint(){
  paintSplats.forEach(m=>{m.visible=false;});
  agents.forEach(a=>{a.splats.forEach(d=>{if(d.parent)d.parent.remove(d);
    d.geometry.dispose();d.material.dispose();});a.splats=[];});
}
function updatePools(dt){
  for(const t of tracers){
    if(t.life<=0)continue;t.life-=dt;
    t.line.material.opacity=Math.max(0,t.life/t.max)*0.95;
    if(t.life<=0)t.line.visible=false;
  }
  if(pGeo){
    for(let i=0;i<PA_MAX;i++){
      if(pLife[i]<=0)continue;pLife[i]-=dt;
      if(pLife[i]<=0){pPos[i*3+1]=-100;continue;}
      pVel[i*3+1]-=9.8*dt;
      pPos[i*3]+=pVel[i*3]*dt;pPos[i*3+1]+=pVel[i*3+1]*dt;pPos[i*3+2]+=pVel[i*3+2]*dt;
      if(pPos[i*3+1]<0.05){pPos[i*3+1]=0.05;pVel[i*3+1]*=-0.35;}
    }
    pGeo.attributes.position.needsUpdate=true;
    pGeo.attributes.color.needsUpdate=true;
  }
  if(muzzleLight)muzzleLight.intensity=Math.max(0,muzzleLight.intensity-dt*26);
}

/* ---------- 程序漆彈選手人形（彩色運動服＋護目鏡） ---------- */
function mat(color,rough){return new THREE.MeshStandardMaterial({color:color,
  roughness:rough==null?0.75:rough});}
function box(w,h,d,color,x,y,z){
  const m=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),mat(color));
  m.position.set(x||0,y||0,z||0);return m;
}
function nameSprite(text,color){
  const cv=document.createElement('canvas');cv.width=256;cv.height=64;
  const c=cv.getContext('2d');
  c.fillStyle='rgba(6,18,30,.72)';c.fillRect(28,8,200,48);
  c.strokeStyle=color;c.lineWidth=3;c.strokeRect(28,8,200,48);
  c.fillStyle='#fff';c.font='bold 30px sans-serif';c.textAlign='center';
  c.fillText(text,128,44);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(cv),
    transparent:true,depthWrite:false}));
  sp.scale.set(1.7,0.43,1);return sp;
}
function buildAgentModel(team,name){
  const ally=team==='ally';
  const uniform=ally?0x06b6d4:0xec4899,vest=ally?0xfacc15:0xf97316,
        cap=ally?0x0284c7:0xdb2777,pants=ally?0x1d4ed8:0x7c3aed;
  const root=new THREE.Group(),tilt=new THREE.Group();root.add(tilt);
  /* 腿（髖部樞紐） */
  const legs=[];
  [-0.14,0.14].forEach(x=>{
    const hip=new THREE.Group();hip.position.set(x,0.95,0);
    hip.add(box(0.19,0.88,0.22,pants,0,-0.44,0));
    hip.add(box(0.2,0.12,0.32,0xf8fafc,0,-0.9,-0.05)); /* 運動鞋 */
    tilt.add(hip);legs.push(hip);
  });
  const upper=new THREE.Group();tilt.add(upper);
  const torsoMat=mat(vest,0.6);
  const torso=new THREE.Mesh(new THREE.BoxGeometry(0.56,0.68,0.34),torsoMat);
  torso.position.y=1.28;upper.add(torso);                       /* 背心 */
  upper.add(box(0.58,0.16,0.36,uniform,0,0.98,0));             /* 腰帶 */
  [-0.16,0,0.16].forEach((x,i)=>upper.add(box(0.12,0.18,0.06,[0x22c55e,0x3b82f6,0xec4899][i],x,1.22,-0.2))); /* 漆彈罐 */
  upper.add(box(0.4,0.3,0.1,ally?0x22c55e:0xa855f7,0,1.34,0.22)); /* 彩色背包 */
  const headMat=mat(0xe8b48c,0.65);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.21,14,12),headMat);
  head.position.y=1.82;upper.add(head);
  const helm=new THREE.Mesh(new THREE.SphereGeometry(0.25,14,10,0,Math.PI*2,0,Math.PI*0.55),
    mat(cap,0.6));
  helm.position.y=1.87;upper.add(helm);                        /* 運動帽 */
  upper.add(box(0.3,0.04,0.2,cap,0,1.92,-0.28));               /* 帽簷 */
  upper.add(box(0.36,0.13,0.06,ally?0xfacc15:0x22d3ee,0,1.83,-0.19)); /* 彩色護目鏡框 */
  upper.add(box(0.3,0.08,0.03,0x164e63,0,1.83,-0.225));        /* 護目鏡片 */
  upper.add(box(0.34,0.14,0.05,vest,0,1.66,-0.16));            /* 防護背心領口 */
  /* 手臂（肩樞紐） */
  const arms=[];
  [-0.36,0.36].forEach((x,i)=>{
    const sh=new THREE.Group();sh.position.set(x,1.52,0);
    sh.add(box(0.16,0.62,0.18,uniform,0,-0.3,0));
    sh.add(box(0.15,0.16,0.16,0xe8b48c,0,-0.66,0));
    sh.rotation.x=i===1?1.3:1.05;sh.rotation.z=i===1?-0.15:0.35;
    upper.add(sh);arms.push(sh);
  });
  /* 漆彈槍（朝 -Z，彩色槍身＋上方料斗） */
  const gun=new THREE.Group();gun.position.set(0.2,1.42,-0.34);
  gun.add(box(0.08,0.12,0.5,ally?0x0284c7:0xdb2777,0,0,-0.14));
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.03,0.03,0.3,8),mat(0xfacc15,0.4));
  barrel.rotation.x=Math.PI/2;barrel.position.set(0,0.03,-0.52);gun.add(barrel);
  gun.add(box(0.05,0.16,0.07,0x334155,0,-0.13,-0.18));
  const hopper=new THREE.Mesh(new THREE.SphereGeometry(0.13,12,10),
    mat(ally?0xfacc15:0x22d3ee,0.35));
  hopper.scale.set(1,0.85,1.25);hopper.position.set(0,0.17,-0.12);gun.add(hopper);
  upper.add(gun);
  const flash=new THREE.Mesh(new THREE.SphereGeometry(0.11,8,6),
    new THREE.MeshBasicMaterial({color:ally?0x22d3ee:0xec4899,transparent:true,opacity:0.8,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  flash.position.set(0.2,1.45,-0.95);flash.visible=false;upper.add(flash);
  const label=nameSprite(name,ally?'#22d3ee':'#fb923c');
  label.position.y=2.32;root.add(label);
  const hpBg=new THREE.Mesh(new THREE.PlaneGeometry(0.9,0.11),
    new THREE.MeshBasicMaterial({color:0x111827,transparent:true,opacity:0.75,depthWrite:false}));
  hpBg.position.y=2.08;root.add(hpBg);
  const hpFg=new THREE.Mesh(new THREE.PlaneGeometry(0.86,0.07),
    new THREE.MeshBasicMaterial({color:ally?0x22d3ee:0xfb923c,depthWrite:false}));
  hpFg.position.set(0,2.08,0.01);root.add(hpFg);
  return {root:root,tilt:tilt,upper:upper,legs:legs,arms:arms,flash:flash,
    label:label,hpBg:hpBg,hpFg:hpFg,torsoMat:torsoMat,headMat:headMat};
}
function makeAgent(team,name,x,y,heading,route){
  const model=buildAgentModel(team,name);
  group.add(model.root);
  const a={team:team,name:name,x:x,y:y,heading:heading,hp:100,alive:true,
    state:'patrol',path:[],pathI:0,destX:x,destY:y,route:route||[],routeI:0,
    target:null,lastSeen:null,perceptT:Math.random()*0.15,fireT:rand(0.4,1),
    cycleT:0,cyclePhase:'hide',cover:null,peekX:x,peekY:y,retreatT:0,advanceT:rand(14,26),
    crouchAmt:0,walkPhase:Math.random()*6,speedNow:0,flashT:0,deathT:0,shotAgo:99,
    stuckT:0,lastX:x,lastY:y,repathT:0,model:model,homeX:x,homeY:y,splats:[],outT:0,rested:false};
  agents.push(a);syncAgentModel(a,0);return a;
}
function syncAgentModel(a,dt){
  const m=a.model;
  m.root.position.copy(B(a.x,a.y,0));
  m.root.rotation.y=a.heading-Math.PI/2;
  const moving=a.speedNow>0.3&&a.alive;
  if(moving)a.walkPhase+=dt*a.speedNow*2.1;
  const sw=moving?Math.sin(a.walkPhase)*0.55:0;
  const c=a.crouchAmt;
  m.legs[0].rotation.x=sw+0.95*c;m.legs[1].rotation.x=-sw+0.55*c;
  m.upper.position.y=-0.44*c+(moving?Math.abs(Math.sin(a.walkPhase))*0.04:0);
  m.upper.rotation.x=0.28*c;
  const aiming=a.alive&&(a.state==='engage'||a.state==='cover');
  m.arms[0].rotation.x=aiming?1.05:1.05+ (moving?-sw*0.5:0);
  m.arms[1].rotation.x=aiming?1.32:1.3+(moving?sw*0.3:0);
  if(!a.alive){
    /* 出局：舉雙手示意，稍後到休息區坐下，不倒地 */
    a.deathT=Math.min(1,a.deathT+dt*2.4);
    m.tilt.rotation.x=0;m.tilt.position.y=0;
    m.arms[0].rotation.x=lerp(m.arms[0].rotation.x,2.85,Math.min(1,dt*8+0.2));
    m.arms[1].rotation.x=lerp(m.arms[1].rotation.x,2.85,Math.min(1,dt*8+0.2));
    m.arms[0].rotation.z=0.45;m.arms[1].rotation.z=-0.45;
    m.label.visible=true;m.hpBg.visible=false;m.hpFg.visible=false;
    if(a.rested){m.upper.position.y=-0.5;m.legs[0].rotation.x=1.35;m.legs[1].rotation.x=1.35;
      m.arms[0].rotation.x=0.4;m.arms[1].rotation.x=0.4;}
  }else{
    m.tilt.rotation.x=0;m.tilt.position.y=0;
    m.label.visible=true;m.hpBg.visible=true;m.hpFg.visible=true;
    const pct=clamp(a.hp/100,0,1);
    m.hpFg.scale.x=Math.max(0.001,pct);
    m.hpFg.position.x=-0.43*(1-pct);
    if(camera){m.hpBg.lookAt(camera.position);m.hpFg.lookAt(camera.position);}
  }
  if(a.flashT>0){a.flashT-=dt;
    m.torsoMat.emissive.setHex(0x713f12);m.headMat.emissive.setHex(0x713f12);
  }else{m.torsoMat.emissive.setHex(0x000000);m.headMat.emissive.setHex(0x000000);}
  if(m.flash.visible&&a.flashT<0.02)m.flash.visible=false;
}

/* ---------- 世界建置 ---------- */
function buildWorld(){
  group=new THREE.Group();scene.add(group);
  /* 掩體箱 */
  const crateCols=[0x6b7c4f,0x8a7a52,0x5b6b73,0x77694a];
  CRATES.forEach((c,i)=>{
    const m=new THREE.Mesh(new THREE.BoxGeometry(c[2],c[4],c[3]),
      mat(crateCols[i%crateCols.length],0.85));
    m.position.copy(B(c[0],c[1],c[4]/2));group.add(m);
    const top=new THREE.Mesh(new THREE.BoxGeometry(c[2]*1.02,0.07,c[3]*1.02),mat(0x3f4a3a,0.9));
    top.position.copy(B(c[0],c[1],c[4]+0.035));group.add(top);
    const stripe=new THREE.Mesh(new THREE.BoxGeometry(c[2]*1.01,0.14,c[3]*1.01),
      mat(i%2?0xd97706:0x0e7490,0.7));
    stripe.position.copy(B(c[0],c[1],c[4]*0.72));group.add(stripe);
    const edge=new THREE.LineSegments(new THREE.EdgesGeometry(m.geometry),
      new THREE.LineBasicMaterial({color:0x1f2937,transparent:true,opacity:0.55}));
    edge.position.copy(m.position);group.add(edge);
  });
  coverPts=[];
  CRATES.forEach(c=>{
    const hw=c[2]/2,hd=c[3]/2;
    [[c[0],c[1]-hd-0.75],[c[0],c[1]+hd+0.75],[c[0]-hw-0.75,c[1]],[c[0]+hw+0.75,c[1]]]
      .forEach(p=>coverPts.push({x:p[0],y:p[1],cx:c[0],cy:c[1],tall:c[4]>1.8}));
  });
  addDecorSplats();
  /* 守點光圈＋光柱 */
  objectiveMesh=new THREE.Group();
  const ring=new THREE.Mesh(new THREE.TorusGeometry(OBJECTIVE.r,0.14,8,48),
    new THREE.MeshBasicMaterial({color:0xfacc15,transparent:true,opacity:0.9}));
  ring.rotation.x=Math.PI/2;ring.position.y=0.12;objectiveMesh.add(ring);
  const disc=new THREE.Mesh(new THREE.CircleGeometry(OBJECTIVE.r,40),
    new THREE.MeshBasicMaterial({color:0xfacc15,transparent:true,opacity:0.13,
      depthWrite:false,side:THREE.DoubleSide}));
  disc.rotation.x=-Math.PI/2;disc.position.y=0.06;objectiveMesh.add(disc);
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(0.5,0.9,26,12,1,true),
    new THREE.MeshBasicMaterial({color:0xfde68a,transparent:true,opacity:0.22,
      depthWrite:false,side:THREE.DoubleSide,blending:THREE.AdditiveBlending}));
  beam.position.y=13;objectiveMesh.add(beam);
  const ol=nameSprite('光華園守點','#facc15');ol.scale.set(4.4,1.1,1);ol.position.y=6;
  objectiveMesh.add(ol);
  objectiveMesh.position.copy(B(OBJECTIVE.x,OBJECTIVE.y,0));
  objectiveMesh.visible=false;group.add(objectiveMesh);
  spawnDiscs=[];
  [0x22d3ee,0xfb923c].forEach(col=>{
    const d=new THREE.Mesh(new THREE.CircleGeometry(3.2,28),
      new THREE.MeshBasicMaterial({color:col,transparent:true,opacity:0.18,depthWrite:false}));
    d.rotation.x=-Math.PI/2;d.position.y=0.05;group.add(d);spawnDiscs.push(d);
  });
  buildPools();
  muzzleLight=new THREE.PointLight(0xffc845,0,11);group.add(muzzleLight);
  buildViewGuns();
  /* 人員 */
  agents=[];
  makeAgent('ally','隊友・阿哲',54,-80,Math.PI/2);
  makeAgent('ally','隊友・小涵',62,-80,Math.PI/2);
  const routes=[
    [[-52,28],[-44,34],[-34,-6],[-44,14]],
    [[-70,10],[-68,28],[-52,44],[-52,28]],
    [[-44,14],[-22,-18],[-10,-18],[2,-18]],
    [[-52,44],[-38,48],[-23,41],[-8,44]],
    [[-68,28],[-92,24],[-70,10],[-52,28]]
  ];
  for(let i=0;i<5;i++)
    makeAgent('enemy','紅隊 '+(i+1),routes[i][0][0],routes[i][0][1],-Math.PI/2,routes[i]);
}
function buildViewGuns(){
  gunGroup=new THREE.Group();group.add(gunGroup);
  viewGuns={};
  const dark=0x0284c7,mid=0xfacc15;
  /* 連發漆彈槍 */
  let g=new THREE.Group();
  g.add(box(0.055,0.09,0.52,dark,0,0,-0.16));
  g.add(box(0.045,0.07,0.3,mid,0,0.01,-0.52));
  const rb=new THREE.Mesh(new THREE.CylinderGeometry(0.014,0.014,0.22,8),mat(0x111827,0.4));
  rb.rotation.x=Math.PI/2;rb.position.set(0,0.02,-0.76);g.add(rb);
  g.add(box(0.04,0.15,0.06,mid,0,-0.11,-0.28));g.children[g.children.length-1].rotation.x=0.25;
  g.add(box(0.045,0.13,0.06,dark,0,-0.1,0.02));g.children[g.children.length-1].rotation.x=0.4;
  g.add(box(0.05,0.08,0.2,dark,0,-0.01,0.2));
  g.add(box(0.03,0.06,0.12,0x334155,0,0.085,-0.18));
  const hop1=new THREE.Mesh(new THREE.SphereGeometry(0.075,12,10),mat(0xec4899,0.35));hop1.scale.set(1,0.85,1.3);hop1.position.set(0,0.11,-0.3);g.add(hop1);
  g.add(box(0.05,0.05,0.1,0x0e7490,0,0.02,-0.44));
  gunGroup.add(g);viewGuns.rifle=g;
  /* 輕型漆彈槍 */
  g=new THREE.Group();
  g.add(box(0.045,0.06,0.24,dark,0,0.02,-0.1));
  g.add(box(0.04,0.05,0.1,mid,0,-0.02,-0.05));
  g.add(box(0.045,0.15,0.06,dark,0,-0.1,0.03));g.children[g.children.length-1].rotation.x=0.35;
  g.add(box(0.012,0.035,0.02,0xfacc15,0,0.07,-0.2));
  const hop2=new THREE.Mesh(new THREE.SphereGeometry(0.038,12,10),mat(0x22c55e,0.35));hop2.position.set(0,0.09,-0.08);g.add(hop2);
  gunGroup.add(g);viewGuns.pistol=g;
  /* 長距離漆彈槍 */
  g=new THREE.Group();
  g.add(box(0.05,0.08,0.66,dark,0,0,-0.2));
  const sb=new THREE.Mesh(new THREE.CylinderGeometry(0.016,0.016,0.5,8),mat(0x111827,0.35));
  sb.rotation.x=Math.PI/2;sb.position.set(0,0.025,-0.72);g.add(sb);
  const scope=new THREE.Mesh(new THREE.CylinderGeometry(0.032,0.032,0.24,12),mat(0x7c3aed,0.3));
  const hop3=new THREE.Mesh(new THREE.SphereGeometry(0.07,12,10),mat(0xf97316,0.35));hop3.scale.set(1,0.85,1.3);hop3.position.set(0,0.12,-0.42);g.add(hop3);
  scope.rotation.x=Math.PI/2;scope.position.set(0,0.1,-0.22);g.add(scope);
  const lens=new THREE.Mesh(new THREE.CircleGeometry(0.026,12),
    new THREE.MeshBasicMaterial({color:0x38bdf8}));
  lens.position.set(0,0.1,-0.345);lens.rotation.y=Math.PI;g.add(lens);
  g.add(box(0.04,0.16,0.06,mid,0,-0.12,-0.3));
  g.add(box(0.055,0.1,0.26,0x44403c,0,-0.02,0.24));
  gunGroup.add(g);viewGuns.sniper=g;
  muzzleTip=new THREE.Object3D();gunGroup.add(muzzleTip);
  muzzleFlash=new THREE.Mesh(new THREE.SphereGeometry(0.07,8,6),
    new THREE.MeshBasicMaterial({color:0x22d3ee,transparent:true,opacity:0.75,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  muzzleFlash.visible=false;gunGroup.add(muzzleFlash);
  syncViewGun();
}
function syncViewGun(){
  Object.keys(viewGuns).forEach(k=>{viewGuns[k].visible=(k===P.weapon);});
  const tipZ=P.weapon==='sniper'?-1.0:P.weapon==='rifle'?-0.9:-0.26;
  if(muzzleTip)muzzleTip.position.set(0,0.02,tipZ);
  if(muzzleFlash)muzzleFlash.position.set(0,0.02,tipZ-0.05);
}

/* ---------- DOM / HUD ---------- */
function injectStyle(){
  if(document.getElementById('cs-style'))return; /* 只注入一次 */
  const st=document.createElement('style');st.id='cs-style';
  st.textContent=
  '.cs-root{position:absolute;inset:0;z-index:16;pointer-events:none;color:#eef6ff;'+
    'font-family:inherit;text-shadow:0 1px 3px rgba(0,0,0,.85)}'+
  '.cs-panel{background:rgba(7,20,34,.68);border:1px solid rgba(125,211,252,.45);'+
    'border-radius:12px;padding:9px 13px;line-height:1.45}'+
  '.cs-score{position:absolute;left:50%;top:78px;transform:translateX(-50%);text-align:center;'+
    'min-width:300px;max-width:94vw}'+
  '.cs-score .cs-big{font-size:26px;font-weight:900;color:#fff}'+
  '.cs-blue{color:#38bdf8}.cs-red{color:#fb923c}.cs-gold{color:#facc15}'+
  '.cs-mapwrap{position:absolute;left:calc(10px + env(safe-area-inset-left));top:78px;padding:6px}'+
  '.cs-map{display:block;width:152px;height:128px;border-radius:8px;background:rgba(10,30,24,.85)}'+
  '.cs-feed{position:absolute;right:calc(10px + env(safe-area-inset-right));top:78px;'+
    'text-align:right;font-size:14px;font-weight:700}'+
  '.cs-feed div{background:rgba(7,20,34,.62);border-radius:8px;padding:3px 9px;margin-bottom:5px}'+
  '.cs-status{position:absolute;left:calc(12px + env(safe-area-inset-left));'+
    'bottom:calc(12px + env(safe-area-inset-bottom));min-width:190px}'+
  '.cs-weapon{position:absolute;right:calc(12px + env(safe-area-inset-right));'+
    'bottom:calc(12px + env(safe-area-inset-bottom));text-align:right;min-width:180px}'+
  '.cs-hpnum{font-size:34px;font-weight:900;color:#fff;line-height:1}'+
  '.cs-barbg{height:10px;border-radius:5px;background:rgba(255,255,255,.22);margin:4px 0 7px;overflow:hidden}'+
  '.cs-bar{height:100%;border-radius:5px;background:linear-gradient(90deg,#22c55e,#a3e635)}'+
  '.cs-bar.low{background:linear-gradient(90deg,#ef4444,#f97316)}'+
  '.cs-armorbar{background:linear-gradient(90deg,#38bdf8,#818cf8)}'+
  '.cs-capbar{background:linear-gradient(90deg,#f59e0b,#ef4444)}'+
  '.cs-ammo{font-size:34px;font-weight:900;color:#fff;line-height:1}'+
  '.cs-cross{position:absolute;left:50%;top:50%;width:0;height:0;--cs-spread:9px}'+
  '.cs-cross i{position:absolute;background:rgba(255,255,255,.95);box-shadow:0 0 4px #000}'+
  '.cs-cross .cs-t{left:-1px;top:calc(-14px - var(--cs-spread));width:2px;height:11px}'+
  '.cs-cross .cs-b{left:-1px;top:var(--cs-spread);width:2px;height:11px}'+
  '.cs-cross .cs-l{top:-1px;left:calc(-14px - var(--cs-spread));height:2px;width:11px}'+
  '.cs-cross .cs-r{top:-1px;left:var(--cs-spread);height:2px;width:11px}'+
  '.cs-hitmark{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(45deg);'+
    'width:22px;height:22px;display:none}'+
  '.cs-hitmark:before,.cs-hitmark:after{content:"";position:absolute;background:#fff;'+
    'box-shadow:0 0 5px #000}'+
  '.cs-hitmark:before{left:50%;top:0;width:3px;height:100%;transform:translateX(-50%)}'+
  '.cs-hitmark:after{top:50%;left:0;height:3px;width:100%;transform:translateY(-50%)}'+
  '.cs-hitmark.cs-kill:before,.cs-hitmark.cs-kill:after{background:#facc15}'+
  '.cs-banner{position:absolute;left:50%;top:27%;transform:translateX(-50%);text-align:center;'+
    'font-size:30px;font-weight:900;color:#fff;white-space:pre-line;display:none;'+
    'text-shadow:0 2px 10px rgba(0,0,0,.9)}'+
  '.cs-dmg{position:absolute;inset:0;background:radial-gradient(ellipse at center,'+
    'transparent 42%,rgba(236,72,153,.45) 78%,rgba(6,182,212,.5) 100%);opacity:0}'+
  '.cs-scope{position:absolute;inset:0;display:none;background:radial-gradient(circle at center,'+
    'transparent 31vmin,rgba(0,0,0,.96) 32vmin)}'+
  '.cs-scope:before,.cs-scope:after{content:"";position:absolute;background:rgba(0,0,0,.85)}'+
  '.cs-scope:before{left:50%;top:0;width:1.5px;height:100%}'+
  '.cs-scope:after{top:50%;left:0;height:1.5px;width:100%}'+
  '.cs-pop{position:absolute;transform:translate(-50%,-50%);font-weight:900;font-size:19px;'+
    'color:#fde68a;display:none;text-shadow:0 1px 4px #000}'+
  '.cs-pop.cs-head{color:#fca5a5;font-size:23px}'+
  '.cs-help{position:absolute;left:50%;bottom:calc(8px + env(safe-area-inset-bottom));'+
    'transform:translateX(-50%);font-size:13px;white-space:nowrap;max-width:96vw;'+
    'overflow:hidden;text-overflow:ellipsis}'+
  '.cs-wrap{position:absolute;inset:0;z-index:30;display:none;align-items:center;'+
    'justify-content:center;background:rgba(4,14,26,.55);pointer-events:auto}'+
  '.cs-card{background:rgba(8,24,42,.95);border:1.5px solid rgba(125,211,252,.6);'+
    'border-radius:16px;color:#e8f6ff;padding:20px 26px;width:min(620px,94vw);'+
    'max-height:calc(100dvh - 96px);overflow:auto;line-height:1.65;margin-top:64px}'+
  '.cs-card h2{margin:0 0 8px;font-size:27px;color:#fff}'+
  '.cs-card p{margin:7px 0}'+
  '.cs-row{display:flex;gap:9px;flex-wrap:wrap;margin-top:14px}'+
  '.cs-btn{pointer-events:auto;cursor:pointer;border:1.5px solid rgba(125,211,252,.75);'+
    'background:rgba(8,30,52,.9);color:#e0f2fe;border-radius:10px;padding:9px 15px;'+
    'font-size:16px;font-family:inherit;min-height:46px}'+
  '.cs-btn:hover{background:rgba(14,60,96,.95)}'+
  '.cs-btn:disabled{opacity:.42;cursor:default}'+
  '.cs-btn.cs-primary{background:linear-gradient(180deg,#0ea5e9,#0369a1);color:#fff;font-weight:800}'+
  '.cs-shop{display:grid;grid-template-columns:repeat(auto-fit,minmax(128px,1fr));gap:9px;margin-top:10px}'+
  '.cs-shop .cs-btn{text-align:left;line-height:1.4}'+
  '.cs-shop b{display:block;font-size:17px;color:#fff}'+
  '.cs-joy{position:absolute;left:calc(18px + env(safe-area-inset-left));'+
    'bottom:calc(96px + env(safe-area-inset-bottom));width:128px;height:128px;border-radius:50%;'+
    'background:rgba(8,22,38,.42);border:1.5px solid rgba(186,230,253,.6);pointer-events:auto;'+
    'touch-action:none;display:none;z-index:18}'+
  '.cs-knob{position:absolute;left:42px;top:42px;width:44px;height:44px;border-radius:50%;'+
    'background:rgba(224,242,254,.88)}'+
  '.cs-look{position:absolute;right:0;top:120px;bottom:0;width:56%;pointer-events:auto;'+
    'touch-action:none;display:none;z-index:17}'+
  '.cs-touchbtns{position:absolute;right:calc(12px + env(safe-area-inset-right));'+
    'bottom:calc(104px + env(safe-area-inset-bottom));display:none;gap:8px;z-index:19;'+
    'grid-template-columns:repeat(3,58px)}'+
  '.cs-tbtn{pointer-events:auto;touch-action:none;width:58px;height:58px;border-radius:50%;'+
    'border:1.5px solid rgba(186,230,253,.75);background:rgba(8,22,38,.66);color:#e0f2fe;'+
    'font-size:14px;font-family:inherit;font-weight:700}'+
  '.cs-tbtn.cs-fire{width:74px;height:74px;background:rgba(2,132,199,.78);font-size:16px}'+
  '.cs-tbtn.cs-on{background:rgba(14,116,144,.9)}'+
  '@media (max-width:820px){.cs-score{top:118px;min-width:0;width:62vw;padding:6px 8px}'+
    '.cs-score .cs-big{font-size:20px}.cs-mapwrap{top:118px}.cs-map{width:104px;height:88px}'+
    '.cs-feed{top:196px;font-size:12px}.cs-help{display:none}'+
    '.cs-status{min-width:132px;padding:7px 10px}.cs-weapon{min-width:126px;padding:7px 10px}'+
    '.cs-hpnum,.cs-ammo{font-size:25px}.cs-banner{font-size:23px;top:34%}}';
  document.head.appendChild(st);
}
function buildUI(){
  injectStyle();
  rootEl=document.createElement('div');rootEl.className='cs-root';
  rootEl.innerHTML=
  '<div class="cs-dmg"></div><div class="cs-scope"></div>'+
  '<div class="cs-panel cs-score"><div class="cs-big"><span class="cs-blue">藍隊 <span class="cs-ps">0</span></span>'+
    '　<span class="cs-gold">先贏 '+WIN_SCORE+' 回合</span>　'+
    '<span class="cs-red"><span class="cs-es">0</span> 紅隊</span></div>'+
    '<div class="cs-obj">第 1 回合</div>'+
    '<div class="cs-capwrap" style="display:none">守點讀條<div class="cs-barbg">'+
    '<div class="cs-bar cs-capbar cs-cap" style="width:0%"></div></div></div></div>'+
  '<div class="cs-panel cs-mapwrap"><canvas class="cs-map" width="304" height="256"></canvas>'+
    '<div style="font-size:12px;text-align:center">小地圖（對手發射漆彈才短暫顯示）</div></div>'+
  '<div class="cs-feed"></div>'+
  '<div class="cs-panel cs-status"><div>防護點 <span class="cs-hpnum">100</span></div>'+
    '<div class="cs-barbg"><div class="cs-bar cs-hpbar" style="width:100%"></div></div>'+
    '<div>護具 <b class="cs-armor">0</b>　金錢 <b class="cs-gold">$<span class="cs-money">3000</span></b></div>'+
    '<div class="cs-barbg"><div class="cs-bar cs-armorbar" style="width:0%"></div></div>'+
    '<div class="cs-team" style="font-size:13px"></div></div>'+
  '<div class="cs-panel cs-weapon"><div class="cs-wname" style="font-weight:800">輕型漆彈槍</div>'+
    '<div class="cs-ammo"><span class="cs-mag">12</span><small style="font-size:16px;color:#bae6fd"> / <span class="cs-res">48</span></small></div>'+
    '<div>彩色水球 <b class="cs-nades">1</b>（G）　<span class="cs-reload" style="color:#facc15"></span></div></div>'+
  '<div class="cs-cross"><i class="cs-t"></i><i class="cs-b"></i><i class="cs-l"></i><i class="cs-r"></i></div>'+
  '<div class="cs-hitmark"></div><div class="cs-banner"></div>'+
  '<div class="cs-panel cs-help">WASD 移動　滑鼠瞄準　左鍵發射漆彈　右鍵瞄準/開鏡　1 連發 2 輕型 3 長距離漆彈槍　'+
    'R 補漆彈　G 彩色水球　Shift 衝刺　Ctrl/C 蹲下　空白跳　Esc 暫停</div>'+
  '<div class="cs-look"></div>'+
  '<div class="cs-joy"><div class="cs-knob"></div></div>'+
  '<div class="cs-touchbtns">'+
    '<button class="cs-tbtn cs-btn-switch">換裝備</button>'+
    '<button class="cs-tbtn cs-btn-scope">開鏡</button>'+
    '<button class="cs-tbtn cs-btn-jump">跳</button>'+
    '<button class="cs-tbtn cs-btn-reload">補彈</button>'+
    '<button class="cs-tbtn cs-btn-crouch">蹲下</button>'+
    '<button class="cs-tbtn cs-btn-nade">水球</button>'+
    '<span></span><button class="cs-tbtn cs-fire cs-btn-fire">發射</button><span></span></div>';
  document.body.appendChild(rootEl);
  const q=s=>rootEl.querySelector(s);
  ui={root:rootEl,dmg:q('.cs-dmg'),scope:q('.cs-scope'),ps:q('.cs-ps'),es:q('.cs-es'),
    obj:q('.cs-obj'),capwrap:q('.cs-capwrap'),cap:q('.cs-cap'),map:q('.cs-map'),
    feed:q('.cs-feed'),hpnum:q('.cs-hpnum'),hpbar:q('.cs-hpbar'),armor:q('.cs-armor'),
    armorbar:q('.cs-armorbar'),money:q('.cs-money'),team:q('.cs-team'),
    wname:q('.cs-wname'),mag:q('.cs-mag'),res:q('.cs-res'),nades:q('.cs-nades'),
    reload:q('.cs-reload'),cross:q('.cs-cross'),hitmark:q('.cs-hitmark'),
    banner:q('.cs-banner'),help:q('.cs-help'),look:q('.cs-look'),joy:q('.cs-joy'),
    knob:q('.cs-knob'),touchbtns:q('.cs-touchbtns')};
  popups=[];popCursor=0;
  for(let i=0;i<POP_MAX;i++){
    const d=document.createElement('div');d.className='cs-pop';rootEl.appendChild(d);
    popups.push({el:d,life:0,x:0,y:0,h:0});
  }
  const mkPanel=(cls,html)=>{
    const w=document.createElement('div');w.className='cs-wrap '+cls;
    w.innerHTML='<div class="cs-card">'+html+'</div>';rootEl.appendChild(w);return w;
  };
  ui.startPanel=mkPanel('cs-start',
    '<h2>校園漆彈</h2>'+
    '<p>你是藍隊隊長，帶 2 名 AI 隊友和 5 名紅隊玩溫和漆彈對抗，人人戴護目鏡、穿彩色運動服。'+
    '先贏 <b>'+WIN_SCORE+' 回合</b>獲勝。漆彈命中只會在身上留下彩色漆漬；防護點歸零就舉手出局、'+
    '到休息區坐下看比賽，<b>沒有死亡、沒有倒地</b>。回合交替兩種目標：<b>團隊對抗</b>（校門出發，'+
    '紅隊在光華園／和平樓一帶）與<b>守點</b>（藍隊守光華園，紅隊從校門進點讀條）。'+
    '掩體箱散布操場、風雨走廊、光華園與忠孝穿堂口，蹲在掩體後探頭發射。</p>'+
    '<p><b>桌面：</b>WASD 移動、滑鼠瞄準（點畫面鎖定）、左鍵發射漆彈、右鍵瞄準（長距離漆彈槍開鏡）、'+
    '1 連發漆彈槍／2 輕型漆彈槍／3 長距離漆彈槍、R 補漆彈、G 丟彩色水球、Shift 衝刺、'+
    'Ctrl 或 C 蹲下、空白跳、滾輪換裝備、Esc 暫停。</p>'+
    '<p><b>手機/iPad：</b>左搖桿移動、右側拖曳看方向，發射／補彈／換裝備／蹲下／跳／開鏡／水球鈕。</p>'+
    '<p><b>補給：</b>回合開始到補給站換裝備；命中讓對手出局 +$300、勝回合 +$1800、敗回合 +$900。'+
    '起始 $3000、輕型漆彈槍與彩色水球 1 顆。移動、衝刺、跳躍會降低對手命中率，蹲下更難被漆彈打中。</p>'+
    '<div class="cs-row"><button class="cs-btn cs-primary cs-go">開始比賽（先補給）</button>'+
    '<button class="cs-btn cs-leave">離開回走入校園</button></div>');
  ui.buyPanel=mkPanel('cs-buy',
    '<h2 class="cs-buy-title">回合開始・補給站</h2><p class="cs-buy-info"></p>'+
    '<div class="cs-shop">'+
    '<button class="cs-btn" data-buy="rifle"><b>連發漆彈槍 $1800</b>連續發射，30 顆<br>已擁有時 $300 補漆彈</button>'+
    '<button class="cs-btn" data-buy="sniper"><b>長距離漆彈槍 $3200</b>射程遠，右鍵開鏡<br>已擁有時 $500 補漆彈</button>'+
    '<button class="cs-btn" data-buy="armor"><b>防護背心 $800</b>護具補滿 100<br>減少漆彈標記點</button>'+
    '<button class="cs-btn" data-buy="grenade"><b>彩色水球 $300</b>潑灑一片彩色漆（G 投擲）<br>最多攜帶 3 顆</button>'+
    '</div><p class="cs-buy-money"></p>'+
    '<div class="cs-row"><button class="cs-btn cs-primary cs-deploy">出發</button></div>');
  ui.roundPanel=mkPanel('cs-round',
    '<h2 class="cs-round-title">回合結算</h2><p class="cs-round-info"></p>'+
    '<div class="cs-row"><button class="cs-btn cs-primary cs-next">下一回合（補給）</button></div>');
  ui.pausePanel=mkPanel('cs-pause',
    '<h2>暫停</h2><p class="cs-pause-info"></p>'+
    '<div class="cs-row"><button class="cs-btn cs-primary cs-resume">繼續</button>'+
    '<button class="cs-btn cs-restart">重開比賽</button>'+
    '<button class="cs-btn cs-leave2">離開回走入校園</button></div>');
  ui.endPanel=mkPanel('cs-end',
    '<h2 class="cs-end-title">比賽結束</h2><p class="cs-end-info"></p>'+
    '<div class="cs-row"><button class="cs-btn cs-primary cs-again">再玩一次</button>'+
    '<button class="cs-btn cs-leave3">離開回走入校園</button></div>');
  const click=(sel,fn)=>{const el=rootEl.querySelector(sel);
    if(el)el.addEventListener('click',()=>{Sfx.init();fn();});};
  click('.cs-go',()=>{startMatch();});
  click('.cs-deploy',()=>{beginPlay(true);});
  click('.cs-next',()=>{nextRound();});
  click('.cs-resume',()=>{setPaused(false);lockPointer();});
  click('.cs-restart',()=>{paused=false;ui.pausePanel.style.display='none';startMatch();});
  click('.cs-again',()=>{startMatch();});
  ['.cs-leave','.cs-leave2','.cs-leave3'].forEach(s=>click(s,leaveToWalk));
  rootEl.querySelectorAll('[data-buy]').forEach(btn=>{
    btn.addEventListener('click',()=>{Sfx.init();buy(btn.getAttribute('data-buy'));});
  });
  bindTouch();
  if(IS_TOUCH){
    ui.joy.style.display='block';ui.look.style.display='block';
    ui.touchbtns.style.display='grid';ui.help.style.display='none';
  }
}
function showPanel(which){
  ['startPanel','buyPanel','roundPanel','pausePanel','endPanel'].forEach(k=>{
    if(ui[k])ui[k].style.display=(k===which)?'flex':'none';});
}
function banner(text,sec){
  if(!ui.banner)return;ui.banner.textContent=text;ui.banner.style.display='block';
  bannerT=sec||2.2;
}
function feed(html){
  if(!ui.feed)return;
  const d=document.createElement('div');d.innerHTML=html;ui.feed.appendChild(d);
  while(ui.feed.children.length>5)ui.feed.removeChild(ui.feed.firstChild);
  const id=later(()=>{if(d.parentNode)d.parentNode.removeChild(d);},4600);
  feedTimers.push(id);
}
function popupNum(bx,by,h,text,head){
  const p=popups[popCursor];popCursor=(popCursor+1)%POP_MAX;
  p.x=bx;p.y=by;p.h=h;p.life=0.85;
  p.el.textContent=text;p.el.className='cs-pop'+(head?' cs-head':'');
  p.el.style.display='block';
}
function updatePopups(dt){
  for(const p of popups){
    if(p.life<=0)continue;p.life-=dt;p.h+=dt*0.9;
    if(p.life<=0){p.el.style.display='none';continue;}
    const pv=v3();pv.copy(B(p.x,p.y,p.h)).project(camera);
    if(pv.z>1){p.el.style.display='none';continue;}
    p.el.style.display='block';
    p.el.style.left=((pv.x*0.5+0.5)*innerWidth)+'px';
    p.el.style.top=((-pv.y*0.5+0.5)*innerHeight)+'px';
    p.el.style.opacity=clamp(p.life/0.5,0,1);
  }
}

/* ---------- 小地圖 ---------- */
let mapT=0;
function drawMap(){
  if(!ui.map)return;
  const c=ui.map.getContext('2d'),W=ui.map.width,H=ui.map.height;
  const mx=x=>(x+118)/246*W,my=y=>H-(y+100)/196*H;
  c.clearRect(0,0,W,H);
  c.fillStyle='#14332a';c.fillRect(0,0,W,H);
  c.fillStyle='#2e6b3e'; /* 操場 */
  c.fillRect(mx(28),my(6),mx(92)-mx(28),my(-52)-my(6));
  c.strokeStyle='rgba(255,255,255,.5)';c.strokeRect(mx(28),my(6),mx(92)-mx(28),my(-52)-my(6));
  c.fillStyle='#256b4a';c.beginPath(); /* 光華園 */
  c.ellipse(mx(-52),my(28),34,26,0,0,Math.PI*2);c.fill();
  c.fillStyle='rgba(148,163,184,.85)'; /* 建築簡圖 */
  const blocks=[[8,66,-26,32,'綜合'],[68,137,-83,-8,'志學'],[-42,10,-32,18,'忠孝'],
    [-108,-36,-36,44,'和平'],[-78,-36,54,96,'體育館'],[-34,-8,40,68,'圖書館'],
    [-40,24,28,94,'信義'],[-77,-20,19,68,'仁愛']];
  c.font='17px sans-serif';c.textAlign='center';
  blocks.forEach(b=>{
    c.fillRect(mx(b[0]),my(b[3]),mx(b[1])-mx(b[0]),my(b[2])-my(b[3]));
    c.fillStyle='#0f172a';c.fillText(b[4],mx((b[0]+b[1])/2),my((b[2]+b[3])/2)+6);
    c.fillStyle='rgba(148,163,184,.85)';
  });
  c.fillStyle='rgba(250,204,21,.9)';
  c.fillText('光華園',mx(-52),my(28)+6);
  c.fillStyle='#e2e8f0';c.fillText('校門',mx(58),my(-82)+18);
  c.fillText('操場',mx(59),my(-23)+6);
  c.fillStyle='rgba(217,180,120,.9)';
  CRATES.forEach(cr=>c.fillRect(mx(cr[0])-2,my(cr[1])-2,4,4));
  if(G.objective==='defend'){
    c.strokeStyle='#facc15';c.lineWidth=3;c.beginPath();
    c.ellipse(mx(OBJECTIVE.x),my(OBJECTIVE.y),OBJECTIVE.r/246*W,OBJECTIVE.r/196*H,0,0,Math.PI*2);
    c.stroke();c.lineWidth=1;
  }
  agents.forEach(a=>{
    if(!a.alive)return;
    if(a.team==='ally'){
      c.fillStyle='#22d3ee';c.beginPath();c.arc(mx(a.x),my(a.y),5,0,Math.PI*2);c.fill();
    }else if(a.shotAgo<2.5){ /* 對手發射漆彈才短暫顯示 */
      c.fillStyle='rgba(239,68,68,'+clamp(1-a.shotAgo/2.5,0.15,1)+')';
      c.beginPath();c.arc(mx(a.x),my(a.y),5.5,0,Math.PI*2);c.fill();
    }
  });
  if(!P.dead){
    const px=mx(P.x),py=my(P.y),fx=-Math.sin(P.yaw),fy=Math.cos(P.yaw);
    c.fillStyle='#fff';c.beginPath();
    c.moveTo(px+fx*10,py-fy*10);
    c.lineTo(px-fy*6-fx*5,py-fx*6+fy*5);
    c.lineTo(px+fy*6-fx*5,py+fx*6+fy*5);
    c.closePath();c.fill();
  }
}

/* ---------- HUD 更新 ---------- */
function fmtTime(s){s=Math.max(0,Math.ceil(s));
  return Math.floor(s/60)+':'+(s%60<10?'0':'')+(s%60);}
function updateHUD(){
  if(!ui.ps)return;
  ui.ps.textContent=G.playerScore;ui.es.textContent=G.enemyScore;
  const allies=agents.filter(a=>a.team==='ally'&&a.alive).length+(P.dead?0:1);
  const enemies=agents.filter(a=>a.team==='enemy'&&a.alive).length;
  const objName=G.objective==='defend'?'守點：守住光華園':'團隊對抗：讓紅隊出局休息';
  ui.obj.innerHTML='第 '+G.round+' 回合・'+objName+'・剩 '+fmtTime(G.timer)+
    '　<span class="cs-blue">藍隊場上 '+allies+'</span>／<span class="cs-red">紅隊場上 '+enemies+'</span>'+
    (P.dead?'　<span class="cs-gold">你出局休息中，觀看隊友比賽</span>':'');
  ui.capwrap.style.display=G.objective==='defend'?'block':'none';
  ui.cap.style.width=clamp(G.capture*100,0,100)+'%';
  ui.hpnum.textContent=Math.max(0,Math.ceil(P.hp));
  ui.hpbar.style.width=clamp(P.hp,0,100)+'%';
  ui.hpbar.className='cs-bar cs-hpbar'+(P.hp<=30?' low':'');
  ui.armor.textContent=Math.ceil(P.armor);
  ui.armorbar.style.width=clamp(P.armor,0,100)+'%';
  ui.money.textContent=G.money;
  ui.team.textContent=agents.filter(a=>a.team==='ally')
    .map(a=>a.name.split('・')[1]+' '+(a.alive?Math.ceil(a.hp):'休息中')).join('　');
  const w=WEAPONS[P.weapon],am=P.ammo[P.weapon];
  ui.wname.textContent=w.name+(P.weapon==='sniper'?'（右鍵開鏡）':'');
  ui.mag.textContent=am.mag;ui.res.textContent=am.res;
  ui.nades.textContent=P.grenades;
  ui.reload.textContent=P.reloadT>0?'補漆彈中…':(am.mag===0?'按 R 補漆彈':'');
  const spreadPx=5+P.bloom*900+(P.moving>0.5?5:0)+(scoping?-3:0);
  ui.cross.style.setProperty('--cs-spread',clamp(spreadPx,3,34)+'px');
  ui.cross.style.display=(phase==='playing'&&!P.dead&&!isScoped())?'block':'none';
  ui.scope.style.display=isScoped()?'block':'none';
}
function isScoped(){return scoping&&P.weapon==='sniper'&&phase==='playing'&&!P.dead;}
function refreshBuy(){
  if(!ui.buyPanel)return;
  ui.buyPanel.querySelector('.cs-buy-title').textContent=
    '第 '+G.round+' 回合・補給站（藍隊 '+G.playerScore+'：'+G.enemyScore+' 紅隊）';
  ui.buyPanel.querySelector('.cs-buy-info').innerHTML=G.objective==='defend'
    ?'本回合目標：<b>守點</b>。藍隊在光華園布防，紅隊從校門進場；'+
     '紅隊在守點內無人干擾時讀條，讀滿紅隊勝；守滿時間或紅隊全員出局休息，藍隊勝。'
    :'本回合目標：<b>團隊對抗</b>。藍隊從正校門出發，紅隊在光華園／和平樓一帶活動；'+
     '讓紅隊全員出局休息獲勝，時間到紅隊仍有人在場上則紅隊勝。';
  ui.buyPanel.querySelector('.cs-buy-money').innerHTML=
    '金錢 <b class="cs-gold">$'+G.money+'</b>　體力 '+Math.ceil(P.hp)+
    '　護具 '+Math.ceil(P.armor)+'　彩色水球 '+P.grenades+
    '　擁有：輕型漆彈槍'+(P.owned.rifle?'、連發漆彈槍':'')+(P.owned.sniper?'、長距離漆彈槍':'');
  ui.buyPanel.querySelectorAll('[data-buy]').forEach(btn=>{
    const k=btn.getAttribute('data-buy');
    let cost=0,dis=false;
    if(k==='rifle')cost=P.owned.rifle?WEAPONS.rifle.refill:WEAPONS.rifle.price;
    if(k==='sniper')cost=P.owned.sniper?WEAPONS.sniper.refill:WEAPONS.sniper.price;
    if(k==='armor'){cost=800;dis=P.armor>=100;}
    if(k==='grenade'){cost=300;dis=P.grenades>=3;}
    btn.disabled=dis||G.money<cost;
  });
}

/* ---------- 經濟 / 回合流程 ---------- */
function buy(kind){
  let cost=0;
  if(kind==='rifle'){
    cost=P.owned.rifle?WEAPONS.rifle.refill:WEAPONS.rifle.price;
    if(G.money<cost){Sfx.denied();return;}
    G.money-=cost;P.owned.rifle=true;
    P.ammo.rifle.mag=WEAPONS.rifle.mag;P.ammo.rifle.res=WEAPONS.rifle.reserve;
    switchWeapon('rifle');
  }else if(kind==='sniper'){
    cost=P.owned.sniper?WEAPONS.sniper.refill:WEAPONS.sniper.price;
    if(G.money<cost){Sfx.denied();return;}
    G.money-=cost;P.owned.sniper=true;
    P.ammo.sniper.mag=WEAPONS.sniper.mag;P.ammo.sniper.res=WEAPONS.sniper.reserve;
    switchWeapon('sniper');
  }else if(kind==='armor'){
    cost=800;if(G.money<cost||P.armor>=100){Sfx.denied();return;}
    G.money-=cost;P.armor=100;
  }else if(kind==='grenade'){
    cost=300;if(G.money<cost||P.grenades>=3){Sfx.denied();return;}
    G.money-=cost;P.grenades++;
  }
  Sfx.buy();refreshBuy();updateHUD();
}
function placeRound(){
  G.objective=(G.round%2===0)?'defend':'elim'; /* 交替 */
  G.timer=G.objective==='defend'?100:110;G.capture=0;G.contactT=0;
  P.hp=100;P.dead=false;P.z=0;P.vz=0;P.vx=0;P.vy=0;P.reloadT=0;P.bloom=0;
  P.crouch=false;P.crouchToggle=false;P.spectate=-1;
  if(!P.owned[P.weapon])P.weapon='pistol';
  /* 每回合補滿輕型漆彈、已購裝備至少半個料斗 */
  P.ammo.pistol.mag=WEAPONS.pistol.mag;
  P.ammo.pistol.res=Math.max(P.ammo.pistol.res,24);
  ['rifle','sniper'].forEach(k=>{if(P.owned[k])
    P.ammo[k].mag=Math.max(P.ammo[k].mag,Math.ceil(WEAPONS[k].mag/2));});
  const allySpawns=G.objective==='defend'
    ?[[-58,34],[-44,20]]:[[54,-80],[62,-80]];
  const enemySpawns=G.objective==='defend'
    ?[[54,-78],[62,-78],[48,-70],[68,-68],[59,-58]]
    :[[-52,28],[-70,10],[-44,14],[-52,44],[-68,28]];
  if(G.objective==='defend'){
    P.x=-48;P.y=24;
    P.yaw=Math.atan2(-(10-P.x),-30-P.y); /* 面向東南來襲方向 */
  }else{P.x=58;P.y=-78;P.yaw=0;}
  P.pitch=0;
  let ai=0,ei=0;
  agents.forEach(a=>{
    a.hp=100;a.alive=true;a.deathT=0;a.outT=0;a.rested=false;a.target=null;a.lastSeen=null;
    a.state='patrol';a.path=[];a.crouchAmt=0;a.speedNow=0;a.shotAgo=99;
    a.cyclePhase='hide';a.cycleT=0;a.retreatT=0;a.advanceT=rand(16,28);
    a.model.tilt.rotation.x=0;a.model.tilt.position.y=0;
    if(a.team==='ally'){
      const s=allySpawns[ai++%allySpawns.length];a.x=s[0];a.y=s[1];
      a.heading=G.objective==='defend'?-0.7:Math.PI/2;a.routeI=0;
    }else{
      const s=enemySpawns[ei++%enemySpawns.length];a.x=s[0];a.y=s[1];
      a.heading=G.objective==='defend'?Math.PI/2:-Math.PI/2;
      a.routeI=Math.floor(Math.random()*(a.route.length||1));
    }
    a.homeX=a.x;a.homeY=a.y;a.destX=a.x;a.destY=a.y;
    collideCircle(a,0.45);syncAgentModel(a,0);
  });
  collideCircle(P,0.45);
  clearPaint();addDecorSplats();
  if(objectiveMesh)objectiveMesh.visible=(G.objective==='defend');
  if(spawnDiscs[0])spawnDiscs[0].position.set(P.x,0.05,-P.y);
  if(spawnDiscs[1]){
    const e=agents.find(a=>a.team==='enemy');
    if(e)spawnDiscs[1].position.set(e.x,0.05,-e.y);
  }
  grenades.forEach(g=>{g.active=false;g.mesh.visible=false;});
  syncViewGun();updateHUD();drawMap();
}
function startMatch(){
  G.round=1;G.playerScore=0;G.enemyScore=0;G.money=3000;G.kills=0;G.deaths=0;
  P.armor=0;P.grenades=1;P.owned={rifle:false,pistol:true,sniper:false};
  P.weapon='pistol';P.prevWeapon='pistol';
  P.ammo={rifle:{mag:0,res:0},pistol:{mag:12,res:48},sniper:{mag:0,res:0}};
  paused=false;placeRound();phase='buy';refreshBuy();showPanel('buyPanel');
  unlockPointer();updateCamera(0);updateHUD();
}
function beginPlay(lock){
  if(phase!=='buy'&&phase!=='menu')return;
  phase='playing';paused=false;showPanel(null);
  banner('第 '+G.round+' 回合\n'+(G.objective==='defend'?'守住光華園守點':'團隊漆彈對抗'),2.4);
  Sfx.horn();updateHUD();
  if(lock&&!IS_TOUCH)lockPointer();
}
function nextRound(){
  G.round++;placeRound();phase='buy';refreshBuy();showPanel('buyPanel');
  unlockPointer();updateCamera(0);updateHUD();
}
function endRound(playerWon,reason){
  if(phase!=='playing')return;
  phase='roundEnd';firing=false;scoping=false;scopeToggle=false;
  if(playerWon)G.playerScore++;else G.enemyScore++;
  G.roundEarned=playerWon?1800:900;G.money+=G.roundEarned;
  G.roundReason=reason;
  Sfx.round(playerWon);
  feed('<span class="'+(playerWon?'cs-blue':'cs-red')+'">'+
    (playerWon?'藍隊贏得回合':'紅隊贏得回合')+'</span> '+reason);
  unlockPointer();
  if(G.playerScore>=WIN_SCORE||G.enemyScore>=WIN_SCORE){
    phase='matchEnd';
    const won=G.playerScore>=WIN_SCORE;
    ui.endPanel.querySelector('.cs-end-title').textContent=
      won?'藍隊獲勝，玩得漂亮':'紅隊獲勝，再接再厲';
    ui.endPanel.querySelector('.cs-end-info').innerHTML=
      '最終比分 <b class="cs-blue">藍隊 '+G.playerScore+'</b>：'+
      '<b class="cs-red">'+G.enemyScore+' 紅隊</b>（先贏 '+WIN_SCORE+' 回合）<br>'+
      '你命中出局 '+G.kills+' 人　你出局 '+G.deaths+' 次　剩餘金錢 $'+G.money+'<br>'+
      '最後一回合：'+reason;
    showPanel('endPanel');
  }else{
    ui.roundPanel.querySelector('.cs-round-title').textContent=
      playerWon?'藍隊贏得第 '+G.round+' 回合':'紅隊贏得第 '+G.round+' 回合';
    ui.roundPanel.querySelector('.cs-round-info').innerHTML=
      reason+'<br>比分 <b class="cs-blue">藍隊 '+G.playerScore+'</b>：'+
      '<b class="cs-red">'+G.enemyScore+' 紅隊</b>（先贏 '+WIN_SCORE+' 回合）<br>'+
      '回合獎金 +$'+G.roundEarned+'　目前金錢 $'+G.money+
      '　你命中出局 '+G.kills+' 人　你出局 '+G.deaths+' 次';
    showPanel('roundPanel');
    banner(playerWon?'藍隊贏得回合':'紅隊贏得回合',2.6);
  }
  updateHUD();
}
function checkRoundEnd(){
  if(phase!=='playing')return;
  const enemiesAlive=agents.some(a=>a.team==='enemy'&&a.alive);
  const blueAlive=!P.dead||agents.some(a=>a.team==='ally'&&a.alive);
  if(!enemiesAlive)endRound(true,'紅隊全員出局到休息區');
  else if(!blueAlive)endRound(false,'藍隊全員出局到休息區');
}
function setPaused(v){
  if(phase!=='playing'&&v)return;
  paused=v;
  if(v){
    ui.pausePanel.querySelector('.cs-pause-info').innerHTML=
      '第 '+G.round+' 回合・比分 藍隊 '+G.playerScore+'：'+G.enemyScore+' 紅隊<br>'+
      '防護點 '+Math.ceil(P.hp)+'　護具 '+Math.ceil(P.armor)+'　金錢 $'+G.money+
      '　命中出局 '+G.kills+' 人';
    showPanel('pausePanel');unlockPointer();
  }else showPanel(null);
}
function leaveToWalk(){
  const cb=ctxRef&&ctxRef.setMode;
  exitMode();
  if(cb)cb('walk');
}
function lockPointer(){
  if(IS_TOUCH||lockFailed||!renderer)return;
  try{const p=renderer.domElement.requestPointerLock();
    if(p&&p.catch)p.catch(()=>{lockFailed=true;});}catch(e){lockFailed=true;}
}
function unlockPointer(){
  expectUnlock=true;
  if(document.pointerLockElement)document.exitPointerLock();
  later(()=>{expectUnlock=false;},120);
}

/* ---------- 武器操作 ---------- */
function switchWeapon(k){
  if(!P.owned[k]){banner('尚未領取'+WEAPONS[k].name+'（回合開始到補給站）',1.4);Sfx.denied();return;}
  if(P.weapon===k)return;
  P.prevWeapon=P.weapon;P.weapon=k;P.reloadT=0;P.fireCd=Math.max(P.fireCd,0.22);
  scoping=false;scopeToggle=false;syncViewGun();Sfx.scope();updateHUD();
}
function cycleWeapon(dir){
  const order=['rifle','pistol','sniper'].filter(k=>P.owned[k]);
  let i=order.indexOf(P.weapon);
  i=(i+dir+order.length)%order.length;switchWeapon(order[i]);
}
function startReload(){
  const w=WEAPONS[P.weapon],am=P.ammo[P.weapon];
  if(P.reloadT>0||am.mag>=w.mag||am.res<=0)return;
  P.reloadT=w.reload;Sfx.reload();updateHUD();
}
function throwGrenade(){
  if(phase!=='playing'||P.dead||paused)return;
  if(P.grenades<=0){banner('沒有彩色水球了（回合開始可補給）',1.4);Sfx.denied();return;}
  const g=grenades.find(x=>!x.active);if(!g)return;
  P.grenades--;
  const fx=-Math.sin(P.yaw)*Math.cos(P.pitch),fy=Math.cos(P.yaw)*Math.cos(P.pitch);
  g.active=true;g.fromPlayer=true;g.fuse=1.6;
  g.x=P.x+fx*0.6;g.y=P.y+fy*0.6;g.z=1.55+P.z;
  g.vx=fx*17;g.vy=fy*17;g.vz=Math.sin(P.pitch)*17+4.5;
  g.mesh.material.color.setHex([0x38bdf8,0xec4899,0xfacc15][P.grenades%3]);g.mesh.visible=true;Sfx.throwG();updateHUD();
}
function explodeGrenade(g){
  g.active=false;g.mesh.visible=false;
  [0x06b6d4,0xec4899,0xfacc15,0x22c55e].forEach(col=>
    burst(g.x,g.y,Math.max(0.4,g.z),col,20,4.6));
  for(let i=0;i<7;i++){const aa=Math.random()*Math.PI*2,rr=Math.random()*2.6;
    spawnPaintSplat(g.x+Math.cos(aa)*rr,g.y+Math.sin(aa)*rr,0.05,
      [0x06b6d4,0xec4899,0xfacc15,0x22c55e][i%4],null,null,1.7);}
  if(muzzleLight){muzzleLight.position.copy(B(g.x,g.y,1.2));
    muzzleLight.color.setHex(0x7dd3fc);muzzleLight.intensity=1.4;}
  const pd=dist2(g.x,g.y,P.x,P.y);
  Sfx.boom(clamp(1.15-pd/55,0.12,1));
  const R=7.5;
  agents.forEach(a=>{
    if(!a.alive)return;
    const d=dist2(g.x,g.y,a.x,a.y);if(d>R)return;
    let dmg=lerp(95,12,d/R);
    if(crateBlocks2D(g.x,g.y,a.x,a.y,false))dmg*=0.35;
    damageAgent(a,dmg,'player','彩色水球',false);
  });
  if(!P.dead&&pd<R){
    let dmg=lerp(70,8,pd/R);
    if(crateBlocks2D(g.x,g.y,P.x,P.y,false))dmg*=0.35;
    damagePlayer(dmg,g.x,g.y,'彩色水球');
  }
  checkRoundEnd();
}
function updateGrenades(dt){
  grenades.forEach(g=>{
    if(!g.active)return;
    g.fuse-=dt;g.vz-=13*dt;
    g.x+=g.vx*dt;g.y+=g.vy*dt;g.z+=g.vz*dt;
    if(g.z<0.12){g.z=0.12;g.vz*=-0.42;g.vx*=0.72;g.vy*=0.72;}
    for(const c of CRATES){
      if(Math.abs(g.x-c[0])<c[2]/2+0.1&&Math.abs(g.y-c[1])<c[3]/2+0.1&&g.z<c[4]){
        g.z=c[4]+0.1;g.vz=Math.abs(g.vz)*0.35;g.vx*=0.7;g.vy*=0.7;
      }
    }
    const o={x:g.x,y:g.y};collideCircle(o,0.12);g.x=o.x;g.y=o.y;
    g.mesh.position.copy(B(g.x,g.y,g.z));
    g.mesh.rotation.x+=dt*7;g.mesh.rotation.z+=dt*5;
    if(g.fuse<=0)explodeGrenade(g);
  });
}

/* ---------- 傷害 ---------- */
function damagePlayer(dmg,fromX,fromY,srcName){
  if(P.dead||phase!=='playing')return;
  if(P.armor>0){
    const absorbed=Math.min(P.armor,dmg*0.55);
    P.armor-=absorbed;dmg-=absorbed;
  }
  P.hp-=dmg;dmgFlashT=1;Sfx.hurt();
  if(ui.dmg)ui.dmg.style.opacity='1';
  if(P.hp<=0){
    P.hp=0;P.dead=true;G.deaths++;firing=false;scoping=false;
    burst(P.x,P.y,1.2,0xec4899,34,3.4);burst(P.x,P.y,1.2,0xfacc15,20,2.6);
    Sfx.splat(1);
    feed('<span class="cs-red">'+(srcName||'紅隊')+'</span> 命中 <span class="cs-blue">你</span>，你出局休息');
    banner('你被漆彈命中出局\n舉手到休息區，觀看隊友比賽',2.6);
    const idx=agents.findIndex(a=>a.team==='ally'&&a.alive);
    P.spectate=idx;
    checkRoundEnd();
  }
  updateHUD();
}
function damageAgent(a,dmg,source,weaponName,head){
  if(!a.alive||phase!=='playing')return;
  const shownDmg=Math.min(dmg,Math.max(0,a.hp));
  a.hp-=dmg;a.flashT=0.14;
  const pcol=paintColor(a.team==='enemy'?'ally':'enemy');
  burst(a.x,a.y,head?1.75:1.15,pcol,head?16:12,2.6);
  addBodySplat(a,pcol);Sfx.splat(0.8);
  if(source==='player'){
    popupNum(a.x,a.y,head?2.05:1.65,'命中 +'+Math.round(shownDmg),head);
    Sfx.hit(a.hp<=0);
    hitmarkT=0.16;
    if(ui.hitmark){ui.hitmark.style.display='block';
      ui.hitmark.className='cs-hitmark'+(a.hp<=0?' cs-kill':'');}
  }
  if(a.hp<=0){
    a.hp=0;a.alive=false;a.deathT=0;a.speedNow=0;a.outT=0;a.rested=false;
    burst(a.x,a.y,1.2,pcol,36,3.8);addBodySplat(a,pcol);addBodySplat(a,paintColor(a.team==='enemy'?'ally':'enemy'));
    const killer=source==='player'?'你':source;
    feed('<span class="'+(a.team==='enemy'?'cs-blue':'cs-red')+'">'+killer+'</span> 以'+
      weaponName+'命中 <span class="'+(a.team==='enemy'?'cs-red':'cs-blue')+'">'+a.name+'</span>，出局休息');
    if(source==='player'&&a.team==='enemy'){
      G.kills++;G.money+=300;
      banner('命中 '+a.name+' 出局　+$300',1.3);
    }
    if(a.team==='ally'&&P.dead){
      P.spectate=agents.findIndex(x=>x.team==='ally'&&x.alive);
    }
    checkRoundEnd();
  }else if(a.team==='enemy'&&source==='player'){
    /* 被漆彈命中：記住玩家位置，防護點低時退掩體 */
    a.lastSeen={x:P.x,y:P.y,t:elapsed};
    if(a.hp<48&&a.state!=='retreat'){a.state='retreat';a.retreatT=2.6;a.cover=null;}
    else if(a.state==='patrol')a.state='engage';
  }
  updateHUD();
}

/* ---------- 玩家射擊（hitscan） ---------- */
function rayCrateDist(ox,oy,oz,dx,dy,dz){
  let best=1e9;
  for(const c of CRATES){
    const minx=c[0]-c[2]/2,maxx=c[0]+c[2]/2,miny=c[1]-c[3]/2,maxy=c[1]+c[3]/2;
    let t0=0,t1=1e9,ok=true;
    const slabs=[[ox,dx,minx,maxx],[oy,dy,miny,maxy],[oz,dz,0,c[4]]];
    for(const s of slabs){
      if(Math.abs(s[1])<1e-9){if(s[0]<s[2]||s[0]>s[3]){ok=false;break;}}
      else{let ta=(s[2]-s[0])/s[1],tb=(s[3]-s[0])/s[1];
        if(ta>tb){const tmp=ta;ta=tb;tb=tmp;}
        t0=Math.max(t0,ta);t1=Math.min(t1,tb);if(t0>t1){ok=false;break;}}
    }
    if(ok&&t0>0.1&&t0<best)best=t0;
  }
  return best;
}
function rayWallDist(ox,oy,oz,dx,dy,dz){
  const horiz=Math.hypot(dx,dy);if(horiz<1e-6)return 1e9;
  const ux=dx/horiz,uy=dy/horiz;let best=1e9;
  const ex=ox+ux*160,ey=oy+uy*160;
  for(const s of segs){
    const t=segIntersect(ox,oy,ex,ey,s[0],s[1],s[2],s[3]);
    if(t>0){
      const planeDist=t*160;
      const h=oz+dz/horiz*planeDist;
      if(h<4.6){const d=planeDist/horiz;if(d<best)best=d;}
    }
  }
  return best;
}
function playerShoot(){
  const w=WEAPONS[P.weapon],am=P.ammo[P.weapon];
  if(am.mag<=0){Sfx.empty();P.fireCd=0.3;startReload();return;}
  am.mag--;P.fireCd=w.rate;
  const scoped=isScoped();
  let spread=scoped?0.0006:w.spread+P.bloom;
  if(P.moving>0.5)spread+=0.008;
  if(P.sprinting)spread+=0.012;
  if(P.z>0.05)spread+=0.02;
  if(scoping&&!scoped)spread*=0.55;
  if(P.crouch)spread*=0.65;
  const yaw=P.yaw+(Math.random()+Math.random()-1)*spread;
  const pitch=P.pitch+(Math.random()+Math.random()-1)*spread;
  const dx=-Math.sin(yaw)*Math.cos(pitch),dy=Math.cos(yaw)*Math.cos(pitch),
        dz=Math.sin(pitch);
  const eyeH=(P.crouch?1.18:1.66)+P.z;
  let bestDist=Math.min(rayCrateDist(P.x,P.y,eyeH,dx,dy,dz),
                        rayWallDist(P.x,P.y,eyeH,dx,dy,dz),170);
  let hitAgent=null,hitHead=false;
  agents.forEach(a=>{
    if(!a.alive||a.team!=='enemy')return;
    const c=a.crouchAmt;
    const spheres=[
      {h:1.8-0.44*c,r:0.25,head:true},
      {h:1.22-0.36*c,r:0.44,head:false},
      {h:0.5-0.15*c,r:0.37,head:false}];
    spheres.forEach(s=>{
      const tx=a.x-P.x,ty=a.y-P.y,tz=s.h-eyeH;
      const along=tx*dx+ty*dy+tz*dz;
      if(along<0.3||along>bestDist)return;
      const perp2=tx*tx+ty*ty+tz*tz-along*along;
      if(perp2<s.r*s.r){bestDist=along;hitAgent=a;hitHead=s.head;}
    });
  });
  const endX=P.x+dx*bestDist,endY=P.y+dy*bestDist,endH=Math.max(0.05,eyeH+dz*bestDist);
  const from=new THREE.Vector3();
  if(muzzleTip)muzzleTip.getWorldPosition(from);
  else from.copy(B(P.x,P.y,eyeH));
  spawnTracer(from,B(endX,endY,endH),paintColor('ally'));
  if(muzzleFlash){muzzleFlash.visible=true;
    muzzleFlash.scale.setScalar(P.weapon==='sniper'?1.9:rand(0.8,1.3));}
  if(muzzleLight){muzzleLight.position.copy(from);muzzleLight.intensity=1.7;}
  Sfx.shot(P.weapon,1);
  P.recoil=1;P.bloom=Math.min(0.05,P.bloom+w.bloom);
  P.pitch=clamp(P.pitch+(P.weapon==='sniper'?0.035:P.weapon==='rifle'?0.0075:0.011),
    -1.35,1.35);
  if(hitAgent){
    const d=dist2(P.x,P.y,hitAgent.x,hitAgent.y);
    let dmg=w.dmg*(hitHead?w.headMul:1);
    if(P.weapon==='rifle'&&d>45)dmg*=0.75;
    if(P.weapon==='pistol'&&d>28)dmg*=0.6;
    damageAgent(hitAgent,dmg,'player',w.name,hitHead);
  }else if(bestDist<169){
    const pcol=paintColor('ally');
    burst(endX,endY,endH,pcol,10,1.9);
    spawnPaintSplat(endX,endY,endH,pcol,P.x,P.y,1);
    Sfx.splat(0.55);
  }
  if(am.mag===0)later(()=>{if(active&&phase==='playing')startReload();},260);
  updateHUD();
}

/* ---------- AI ---------- */
function angleDiff(a,b){let d=a-b;
  while(d>Math.PI)d-=Math.PI*2;while(d<-Math.PI)d+=Math.PI*2;return d;}
function setDest(a,x,y){
  a.destX=x;a.destY=y;
  if(dist2(a.x,a.y,x,y)>13){a.path=findPath(a.x,a.y,x,y);a.pathI=0;}
  else{a.path=[[x,y]];a.pathI=0;}
}
function moveToward(a,tx,ty,speed,dt){
  const dx=tx-a.x,dy=ty-a.y,d=Math.hypot(dx,dy);
  if(d<0.25){a.speedNow=0;return true;}
  const want=Math.atan2(dy,dx);
  a.heading+=clamp(angleDiff(want,a.heading),-dt*4.2,dt*4.2);
  const sp=speed*(Math.abs(angleDiff(want,a.heading))>1.2?0.35:1);
  a.x+=Math.cos(a.heading)*sp*dt;a.y+=Math.sin(a.heading)*sp*dt;
  a.speedNow=sp;
  collideCircle(a,0.45);
  /* 卡住偵測：側移脫困 */
  a.stuckT+=dt;
  if(a.stuckT>0.9){
    if(dist2(a.x,a.y,a.lastX,a.lastY)<0.35){
      const side=Math.random()<0.5?1:-1;
      a.x+=Math.cos(a.heading+side*Math.PI/2)*1.1;
      a.y+=Math.sin(a.heading+side*Math.PI/2)*1.1;
      collideCircle(a,0.45);a.path=[];a.repathT=0;
    }
    a.lastX=a.x;a.lastY=a.y;a.stuckT=0;
  }
  return d<0.7;
}
function followPath(a,speed,dt){
  if(!a.path.length||a.pathI>=a.path.length){
    if(dist2(a.x,a.y,a.destX,a.destY)>1.2&&a.repathT<=0){
      setDest(a,a.destX,a.destY);a.repathT=2.5;
    }else{a.speedNow=0;return true;}
  }
  const wp=a.path[a.pathI];
  if(moveToward(a,wp[0],wp[1],speed,dt))a.pathI++;
  return a.pathI>=a.path.length;
}
function opponentsOf(a){
  const list=[];
  if(a.team==='enemy'){
    if(!P.dead)list.push({kind:'player',x:P.x,y:P.y,crouch:P.crouch,moving:P.moving,
      sprint:P.sprinting,air:P.z>0.05});
    agents.forEach(o=>{if(o.team==='ally'&&o.alive)
      list.push({kind:'agent',ref:o,x:o.x,y:o.y,crouch:o.crouchAmt>0.5,moving:o.speedNow});});
  }else{
    agents.forEach(o=>{if(o.team==='enemy'&&o.alive)
      list.push({kind:'agent',ref:o,x:o.x,y:o.y,crouch:o.crouchAmt>0.5,moving:o.speedNow});});
  }
  return list;
}
function perceive(a){
  let best=null,bestScore=1e9;
  opponentsOf(a).forEach(o=>{
    const d=dist2(a.x,a.y,o.x,o.y);
    const maxD=a.team==='ally'?72:58;
    if(d>maxD)return;
    const ang=Math.abs(angleDiff(Math.atan2(o.y-a.y,o.x-a.x),a.heading));
    if(ang>1.75&&d>9)return; /* 視角約 200 度，近身全向察覺 */
    if(!hasLOS(a.x,a.y,o.x,o.y,o.crouch))return;
    const score=d+(o.kind==='player'?-6:0);
    if(score<bestScore){bestScore=score;best=o;}
  });
  return best;
}
function pickCover(a,threatX,threatY,preferFar){
  let best=null,bestScore=1e18;
  coverPts.forEach(cp=>{
    const dSelf=dist2(a.x,a.y,cp.x,cp.y);
    if(dSelf>30)return;
    const dThreat=dist2(cp.x,cp.y,threatX,threatY);
    if(dThreat<7)return;
    const shielded=crateBlocks2D(cp.x,cp.y,threatX,threatY,false);
    let score=dSelf*1.4+(shielded?-14:10)+Math.abs(dThreat-(preferFar?38:24))*0.35;
    if(cp.tall)score-=2;
    if(score<bestScore){bestScore=score;best=cp;}
  });
  return best;
}
function aiShoot(a,target){
  const d=dist2(a.x,a.y,target.x,target.y);
  a.shotAgo=0;a.model.flash.visible=true;a.flashT=Math.max(a.flashT,0.05);
  const from=B(a.x+Math.cos(a.heading)*0.75,a.y+Math.sin(a.heading)*0.75,
    1.42-0.44*a.crouchAmt);
  let hitChance=clamp(0.6-d*0.0085,0.1,0.52);
  if(target.kind==='player'){
    if(target.moving>0.5)hitChance*=0.58;
    if(target.sprint)hitChance*=0.78;
    if(target.crouch)hitChance*=0.62;
    if(target.air)hitChance*=0.55;
    if(scoping)hitChance*=1.12;
  }else{
    if(target.moving>0.5)hitChance*=0.7;
    if(target.crouch)hitChance*=0.7;
  }
  if(a.team==='ally')hitChance=clamp(hitChance*1.15,0.08,0.5);
  const hit=Math.random()<hitChance;
  const th=target.crouch?1.0:1.3;
  let ex=target.x,ey=target.y;
  if(!hit){ex+=rand(-1.6,1.6);ey+=rand(-1.6,1.6);}
  spawnTracer(from,B(ex,ey,th+rand(-0.25,0.25)),paintColor(a.team));
  if(muzzleLight&&d<26){muzzleLight.position.copy(from);muzzleLight.intensity=1.1;}
  Sfx.shot('rifle',clamp(0.85-d/70,0.06,0.8));
  if(hit){
    const dmg=a.team==='ally'?rand(9,16):rand(6,11.5);
    if(target.kind==='player')damagePlayer(dmg,a.x,a.y,a.name);
    else damageAgent(target.ref,dmg,a.name,'漆彈槍',false);
  }else{
    const pcol=paintColor(a.team);
    burst(ex,ey,0.7,pcol,7,1.6); /* 漆彈落點 */
    spawnPaintSplat(ex,ey,0.05,pcol,null,null,0.9);
  }
}
function updateAgent(a,dt){
  if(!a.alive){
    a.speedNow=0;a.outT+=dt;
    if(a.outT>1.5&&!a.rested){
      /* 舉手示意後到休息區坐下 */
      a.rested=true;
      if(a.team==='ally'){a.x=50+agents.indexOf(a)*3;a.y=-88;}
      else{a.x=-62+(agents.indexOf(a)-2)*3.2;a.y=50;}
      a.heading=a.team==='ally'?Math.PI/2:-Math.PI/2;
    }
    syncAgentModel(a,dt);return;
  }
  a.shotAgo+=dt;a.repathT-=dt;a.fireT-=dt;
  a.perceptT-=dt;
  if(a.perceptT<=0){
    a.perceptT=0.16+Math.random()*0.08;
    const seen=perceive(a);
    if(seen){
      a.target=seen;a.lastSeen={x:seen.x,y:seen.y,t:elapsed};
      if(a.state==='patrol'||a.state==='advance'||a.state==='follow')a.state='engage';
    }else if(a.target){
      /* 目標失效或失去視線：保留記憶，稍後推進 */
      const t=a.target;
      if(t.kind==='agent'&&!t.ref.alive)a.target=null;
      else if(t.kind==='player'&&P.dead)a.target=null;
      else if(a.lastSeen&&elapsed-a.lastSeen.t>5)a.target=null;
    }
  }
  const tgt=a.target;
  let wantCrouch=0;
  if(a.state==='retreat'){
    a.retreatT-=dt;wantCrouch=0.4;
    if(!a.cover){
      a.cover=pickCover(a,P.x,P.y,true);
      if(a.cover)setDest(a,a.cover.x,a.cover.y);
      else setDest(a,a.homeX,a.homeY);
    }
    if(followPath(a,4.6,dt)||a.retreatT<=0){
      a.state=a.target?'cover':'patrol';a.cyclePhase='hide';a.cycleT=rand(0.8,1.5);
    }
  }else if(tgt&&(a.state==='engage'||a.state==='cover')){
    const tx=tgt.kind==='player'?P.x:tgt.ref.x;
    const ty=tgt.kind==='player'?P.y:tgt.ref.y;
    const d=dist2(a.x,a.y,tx,ty);
    const los=hasLOS(a.x,a.y,tx,ty,tgt.crouch);
    a.heading+=clamp(angleDiff(Math.atan2(ty-a.y,tx-a.x),a.heading),-dt*5,dt*5);
    if(!los||d>46){
      /* 失去視線或太遠：往最後目擊點推進 */
      a.state='advance';
      const ls=a.lastSeen||{x:tx,y:ty};
      setDest(a,ls.x+rand(-3,3),ls.y+rand(-3,3));
    }else{
      if(a.state==='engage'){
        a.cover=pickCover(a,tx,ty,false);
        if(a.cover&&dist2(a.x,a.y,a.cover.x,a.cover.y)>1.4){
          a.state='cover';a.cyclePhase='move';setDest(a,a.cover.x,a.cover.y);
        }else{a.state='cover';a.cyclePhase='peek';a.cycleT=rand(0.7,1.3);
          a.peekX=a.x;a.peekY=a.y;}
      }
      if(a.cyclePhase==='move'){
        wantCrouch=0.25;
        if(followPath(a,4.4,dt)){a.cyclePhase='hide';a.cycleT=rand(0.5,1.1);}
      }else if(a.cyclePhase==='hide'){
        wantCrouch=1;a.speedNow=0;
        if(a.cover)moveToward(a,a.cover.x,a.cover.y,2.6,dt);
        a.cycleT-=dt;
        if(a.cycleT<=0){
          a.cyclePhase='peek';a.cycleT=rand(0.8,1.5);
          /* 探頭點：掩體側邊，找得到視線的一側 */
          if(a.cover){
            const px=-(ty-a.cover.y),py=(tx-a.cover.x);
            const m=Math.hypot(px,py)||1;
            const c1=[a.cover.x+px/m*0.95,a.cover.y+py/m*0.95];
            const c2=[a.cover.x-px/m*0.95,a.cover.y-py/m*0.95];
            const pick=hasLOS(c1[0],c1[1],tx,ty,tgt.crouch)?c1:c2;
            a.peekX=pick[0];a.peekY=pick[1];
          }else{a.peekX=a.x;a.peekY=a.y;}
        }
      }else{ /* peek：探頭射擊 */
        wantCrouch=a.cover&&!a.cover.tall?0.55:0.15;
        moveToward(a,a.peekX,a.peekY,3.2,dt);
        a.heading+=clamp(angleDiff(Math.atan2(ty-a.y,tx-a.x),a.heading),-dt*6,dt*6);
        if(a.fireT<=0&&hasLOS(a.x,a.y,tx,ty,tgt.crouch)){
          aiShoot(a,tgt);
          a.fireT=a.team==='ally'?rand(0.34,0.55):rand(0.24,0.46);
        }
        a.cycleT-=dt;
        if(a.cycleT<=0){a.cyclePhase='hide';a.cycleT=rand(0.7,1.7);
          if(Math.random()<0.3)a.cover=null; /* 偶爾換掩體 */
          if(!a.cover){a.state='engage';}}
      }
    }
  }else if(a.team==='ally'){
    /* 隊友跟隨玩家（守點時守在玩家附近） */
    a.state='follow';
    const idx=agents.filter(x=>x.team==='ally').indexOf(a);
    const fx=-Math.sin(P.yaw),fy=Math.cos(P.yaw),rx=Math.cos(P.yaw),ry=Math.sin(P.yaw);
    const anchor=P.dead?{x:OBJECTIVE.x,y:OBJECTIVE.y}:{x:P.x,y:P.y};
    const ox=anchor.x+rx*(idx===0?-3.4:3.4)-fx*2.6;
    const oy=anchor.y+ry*(idx===0?-3.4:3.4)-fy*2.6;
    const d=dist2(a.x,a.y,ox,oy);
    if(d>2.2){
      if(d>14&&a.repathT<=0){setDest(a,ox,oy);a.repathT=1.6;followPath(a,5.4,dt);}
      else moveToward(a,ox,oy,d>7?5.6:4.2,dt);
    }else{
      a.speedNow=0;wantCrouch=G.objective==='defend'?0.6:0;
      const look=G.objective==='defend'?Math.atan2(-60-a.y,30-a.x):P.yaw;
      const want=G.objective==='defend'?look:Math.atan2(fy,fx);
      a.heading+=clamp(angleDiff(want,a.heading),-dt*3,dt*3);
    }
  }else{
    /* 紅隊：巡邏 / 推進 */
    if(G.objective==='defend'){
      a.state='advance';
      const dObj=dist2(a.x,a.y,OBJECTIVE.x,OBJECTIVE.y);
      if(dObj>OBJECTIVE.r*0.72){
        if(a.repathT<=0){setDest(a,OBJECTIVE.x+rand(-4,4),OBJECTIVE.y+rand(-4,4));
          a.repathT=3;}
        followPath(a,4.3,dt);
      }else{ /* 進點讀條中：找掩體蹲守 */
        wantCrouch=0.85;a.speedNow=0;
        a.heading+=clamp(angleDiff(Math.atan2(P.y-a.y,P.x-a.x),a.heading),-dt*3,dt*3);
      }
    }else{
      a.advanceT-=dt;
      if(a.state==='advance'||a.advanceT<=0){
        a.state='advance';
        const goal=a.lastSeen||{x:P.x,y:P.y};
        if(a.repathT<=0){setDest(a,goal.x+rand(-5,5),goal.y+rand(-5,5));a.repathT=3.5;}
        if(followPath(a,4.2,dt)){a.state='patrol';a.advanceT=rand(10,18);}
      }else{
        a.state='patrol';
        if(!a.route.length)a.route=[[a.homeX,a.homeY]];
        const wp=a.route[a.routeI%a.route.length];
        if(dist2(a.x,a.y,wp[0],wp[1])<2.4)a.routeI++;
        else{
          if(a.repathT<=0&&dist2(a.x,a.y,wp[0],wp[1])>16){
            setDest(a,wp[0],wp[1]);a.repathT=3;followPath(a,3.1,dt);
          }else moveToward(a,wp[0],wp[1],3.1,dt);
        }
      }
    }
  }
  a.crouchAmt=lerp(a.crouchAmt,wantCrouch,Math.min(1,dt*7));
  syncAgentModel(a,dt);
}

/* ---------- 玩家移動 / 相機 ---------- */
function updatePlayer(dt){
  if(P.dead)return;
  const w=WEAPONS[P.weapon];
  P.fireCd-=dt;P.bloom=Math.max(0,P.bloom-dt*0.055);
  P.recoil=Math.max(0,P.recoil-dt*7);
  if(P.reloadT>0){
    P.reloadT-=dt;
    if(P.reloadT<=0){
      const am=P.ammo[P.weapon],need=w.mag-am.mag,take=Math.min(need,am.res);
      am.mag+=take;am.res-=take;updateHUD();
    }
  }
  P.crouch=!!(keys['control']||P.crouchToggle);
  let mx=0,my=0;
  if(keys['w']||keys['arrowup'])my+=1;
  if(keys['s']||keys['arrowdown'])my-=1;
  if(keys['d']||keys['arrowright'])mx+=1;
  if(keys['a']||keys['arrowleft'])mx-=1;
  mx+=joy.x;my+=-joy.y;
  const mLen=Math.hypot(mx,my);
  P.sprinting=!!keys['shift']&&my>0.3&&!P.crouch&&!scoping;
  let speed=5.3*w.speedMul;
  if(P.sprinting)speed=7.7;else if(P.crouch)speed=2.7;else if(scoping)speed=2.9;
  const fx=-Math.sin(P.yaw),fy=Math.cos(P.yaw),rx=Math.cos(P.yaw),ry=Math.sin(P.yaw);
  let tvx=0,tvy=0;
  if(mLen>0.05){
    const s=speed/Math.max(1,mLen);
    tvx=(fx*my+rx*mx)*s;tvy=(fy*my+ry*mx)*s;
  }
  const accel=P.z>0.02?3.2:11;
  P.vx=lerp(P.vx,tvx,Math.min(1,dt*accel));
  P.vy=lerp(P.vy,tvy,Math.min(1,dt*accel));
  P.moving=Math.hypot(P.vx,P.vy);
  const steps=Math.max(1,Math.ceil(P.moving*dt/0.16));
  for(let i=0;i<steps;i++){
    P.x+=P.vx*dt/steps;P.y+=P.vy*dt/steps;collideCircle(P,0.45);
  }
  if(P.z>0||P.vz>0){
    P.vz-=13.5*dt;P.z+=P.vz*dt;
    if(P.z<=0){P.z=0;P.vz=0;P.landT=0.16;Sfx.step(true);}
  }
  P.landT=Math.max(0,P.landT-dt);
  if(P.moving>0.6&&P.z===0){
    P.bob+=dt*(P.sprinting?11:8.4);
    P.stepAcc+=P.moving*dt;
    const stride=P.sprinting?3.6:P.crouch?1.7:2.7;
    if(P.stepAcc>stride){P.stepAcc=0;Sfx.step(P.sprinting);}
  }
  /* 射擊 */
  const wantFire=firing&&(w.auto||triggerEdge);
  if(wantFire&&P.fireCd<=0&&P.reloadT<=0)playerShoot();
  triggerEdge=false;
  if(muzzleFlash&&P.recoil<0.45)muzzleFlash.visible=false;
}
function updateCamera(dt){
  if(!camera)return;
  let cx=P.x,cy=P.y,eye=(P.crouch?1.18:1.66)+P.z;
  let yaw=P.yaw,pitch=P.pitch;
  if(P.dead){
    const ally=agents[P.spectate];
    if(ally&&ally.alive){
      cx=ally.x-Math.cos(ally.heading)*4.2;
      cy=ally.y-Math.sin(ally.heading)*4.2;eye=2.6;
      yaw=Math.atan2(-Math.cos(ally.heading),Math.sin(ally.heading));
      pitch=-0.12;
    }else eye=7;
  }
  const bobY=(P.moving>0.6&&!P.dead&&P.z===0)?Math.sin(P.bob)*0.04:0;
  const landY=-P.landT*0.35;
  camera.position.set(cx,eye+bobY+landY,-cy);
  camera.rotation.order='YXZ';
  camera.rotation.y=yaw;camera.rotation.x=pitch;camera.rotation.z=0;
  const targetFov=P.dead?58:isScoped()?17:scoping?47:P.sprinting?62:58;
  if(Math.abs(camera.fov-targetFov)>0.05){
    camera.fov=lerp(camera.fov,targetFov,Math.min(1,dt*11+0.001));
    camera.updateProjectionMatrix();
  }
  /* 漆彈槍模型跟隨相機 */
  if(gunGroup){
    gunGroup.visible=!P.dead&&phase!=='menu';
    const fx=-Math.sin(yaw)*Math.cos(pitch),fy=Math.cos(yaw)*Math.cos(pitch),
          fz=Math.sin(pitch);
    const rx=Math.cos(yaw),ry=Math.sin(yaw);
    const ads=scoping&&!isScoped()?0.55:0; /* 瞄準時槍往中心靠 */
    const offR=lerp(0.24,0.02,ads),offD=lerp(-0.24,-0.155,ads);
    const sway=Math.sin(P.bob*0.5)*0.008*(P.moving>0.6?1:0);
    gunGroup.position.set(
      cx+rx*offR+fx*(0.55-P.recoil*0.05),
      eye+bobY+landY+offD+fz*0.55+sway-(P.reloadT>0?0.07:0),
      -(cy+ry*offR+fy*(0.55-P.recoil*0.05)));
    gunGroup.rotation.order='YXZ';
    gunGroup.rotation.y=yaw;gunGroup.rotation.x=pitch+P.recoil*0.09+
      (P.reloadT>0?-0.5:0)+(P.sprinting?0.22:0);
    gunGroup.rotation.z=P.sprinting?0.35:0;
    if(isScoped())gunGroup.visible=false;
  }
}

/* ---------- 輸入 ---------- */
function bindTouch(){
  const joyEl=ui.joy,knob=ui.knob;let joyId=null;
  const joyMove=e=>{
    const r=joyEl.getBoundingClientRect();
    let dx=(e.clientX-r.left-r.width/2)/46,dy=(e.clientY-r.top-r.height/2)/46;
    const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
    joy.x=dx;joy.y=dy;
    knob.style.left=(42+dx*38)+'px';knob.style.top=(42+dy*38)+'px';
  };
  joyEl.addEventListener('pointerdown',e=>{Sfx.init();joyId=e.pointerId;
    try{joyEl.setPointerCapture(joyId);}catch(err){}joyMove(e);e.preventDefault();});
  joyEl.addEventListener('pointermove',e=>{if(e.pointerId===joyId)joyMove(e);});
  const joyEnd=e=>{if(e.pointerId!==joyId)return;joyId=null;joy.x=0;joy.y=0;
    knob.style.left='42px';knob.style.top='42px';};
  joyEl.addEventListener('pointerup',joyEnd);
  joyEl.addEventListener('pointercancel',joyEnd);
  /* 右側拖曳看方向 */
  ui.look.addEventListener('pointerdown',e=>{Sfx.init();
    lookDrag={id:e.pointerId,x:e.clientX,y:e.clientY};e.preventDefault();});
  ui.look.addEventListener('pointermove',e=>{
    if(!lookDrag||e.pointerId!==lookDrag.id||phase!=='playing'||paused||P.dead)return;
    const sens=isScoped()?0.0016:0.0042;
    P.yaw-=(e.clientX-lookDrag.x)*sens;
    P.pitch=clamp(P.pitch-(e.clientY-lookDrag.y)*sens,-1.35,1.35);
    lookDrag.x=e.clientX;lookDrag.y=e.clientY;
  });
  const lookEnd=e=>{if(lookDrag&&e.pointerId===lookDrag.id)lookDrag=null;};
  ui.look.addEventListener('pointerup',lookEnd);
  ui.look.addEventListener('pointercancel',lookEnd);
  const hold=(sel,down,up)=>{
    const el=rootEl.querySelector(sel);if(!el)return;
    el.addEventListener('pointerdown',e=>{Sfx.init();e.preventDefault();down(el);});
    if(up){el.addEventListener('pointerup',e=>{e.preventDefault();up(el);});
      el.addEventListener('pointercancel',()=>up(el));}
  };
  hold('.cs-btn-fire',()=>{firing=true;triggerEdge=true;},()=>{firing=false;});
  hold('.cs-btn-reload',()=>startReload());
  hold('.cs-btn-switch',()=>cycleWeapon(1));
  hold('.cs-btn-jump',()=>jump());
  hold('.cs-btn-nade',()=>throwGrenade());
  hold('.cs-btn-crouch',el=>{P.crouchToggle=!P.crouchToggle;
    el.classList.toggle('cs-on',P.crouchToggle);});
  hold('.cs-btn-scope',el=>{scopeToggle=!scopeToggle;scoping=scopeToggle;
    el.classList.toggle('cs-on',scoping);Sfx.scope();});
}
function jump(){
  if(phase!=='playing'||paused||P.dead)return;
  if(P.z===0&&!P.crouch){P.vz=4.7;P.z=0.01;}
}
function bindInput(){
  on(window,'keydown',e=>{
    if(!active)return;
    const k=e.key.toLowerCase();
    if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();
    Sfx.init();
    if(k==='escape'){
      if(phase==='playing')setPaused(!paused);
      return;
    }
    keys[k]=true;
    if(phase!=='playing'||paused||P.dead)return;
    if(k===' ')jump();
    else if(k==='1')switchWeapon('rifle');
    else if(k==='2')switchWeapon('pistol');
    else if(k==='3')switchWeapon('sniper');
    else if(k==='q')switchWeapon(P.prevWeapon);
    else if(k==='r')startReload();
    else if(k==='g')throwGrenade();
    else if(k==='c')P.crouchToggle=!P.crouchToggle;
  });
  on(window,'keyup',e=>{keys[e.key.toLowerCase()]=false;});
  on(window,'blur',()=>{for(const k in keys)keys[k]=false;firing=false;});
  on(document,'pointerlockchange',()=>{
    if(!active||expectUnlock)return;
    const locked=renderer&&document.pointerLockElement===renderer.domElement;
    if(!locked&&phase==='playing'&&!paused&&!IS_TOUCH)setPaused(true);
  });
  on(document,'pointerlockerror',()=>{lockFailed=true;});
  if(renderer){
    on(renderer.domElement,'contextmenu',e=>{if(active)e.preventDefault();});
    on(renderer.domElement,'pointerdown',e=>{
      if(!active)return;Sfx.init();
      if(phase!=='playing'||paused)return;
      const locked=document.pointerLockElement===renderer.domElement;
      if(e.button===0){
        if(!locked&&!IS_TOUCH&&!lockFailed){lockPointer();
          mouseDrag={x:e.clientX,y:e.clientY};return;}
        firing=true;triggerEdge=true;
        mouseDrag={x:e.clientX,y:e.clientY};
      }else if(e.button===2){scoping=true;Sfx.scope();}
    });
    on(renderer.domElement,'wheel',e=>{
      if(!active||phase!=='playing'||paused)return;
      e.preventDefault();cycleWeapon(e.deltaY>0?1:-1);
    },{passive:false});
  }
  on(window,'pointermove',e=>{
    if(!active||phase!=='playing'||paused||P.dead)return;
    const locked=renderer&&document.pointerLockElement===renderer.domElement;
    if(locked){
      const sens=isScoped()?0.00085:0.0021;
      P.yaw-=e.movementX*sens;
      P.pitch=clamp(P.pitch-e.movementY*sens,-1.35,1.35);
    }else if(mouseDrag&&lockFailed){
      const sens=isScoped()?0.0016:0.004;
      P.yaw-=(e.clientX-mouseDrag.x)*sens;
      P.pitch=clamp(P.pitch-(e.clientY-mouseDrag.y)*sens,-1.35,1.35);
      mouseDrag.x=e.clientX;mouseDrag.y=e.clientY;
    }
  });
  on(window,'pointerup',e=>{
    if(e.button===0){firing=false;mouseDrag=null;}
    if(e.button===2&&!scopeToggle)scoping=false;
  });
}

/* ---------- 主更新 ---------- */
function update(rawDt){
  if(!active)return;
  const dt=Math.min(rawDt||0.016,0.05);
  elapsed+=dt;
  segTimer-=dt;
  if(segTimer<=0){
    segTimer=1.2;
    const s=ctxRef&&ctxRef.getSegments?ctxRef.getSegments():[];
    if(s&&s.length!==segs.length){segs=s;buildNav();}
  }
  if(bannerT>0){bannerT-=dt;if(bannerT<=0&&ui.banner)ui.banner.style.display='none';}
  if(hitmarkT>0){hitmarkT-=dt;
    if(hitmarkT<=0&&ui.hitmark)ui.hitmark.style.display='none';}
  if(dmgFlashT>0){dmgFlashT-=dt*1.6;
    if(ui.dmg)ui.dmg.style.opacity=clamp(dmgFlashT,0,1);}
  updatePools(dt);updatePopups(dt);
  if(objectiveMesh&&objectiveMesh.visible)
    objectiveMesh.rotation.y+=dt*0.25;
  if(paused){updateHUD();return;}
  if(phase==='menu'){
    /* 開始面板後緩慢環視校門 */
    P.yaw=Math.sin(elapsed*0.14)*0.55;
    agents.forEach(a=>syncAgentModel(a,dt));
    updateCamera(dt);return;
  }
  if(phase==='buy'||phase==='roundEnd'||phase==='matchEnd'){
    agents.forEach(a=>{a.speedNow=0;syncAgentModel(a,dt);});
    updateCamera(dt);updateHUD();return;
  }
  if(phase!=='playing')return;
  G.timer-=dt;G.contactT+=dt;
  updatePlayer(dt);
  agents.forEach(a=>updateAgent(a,dt));
  updateGrenades(dt);
  /* 守點讀條 */
  if(G.objective==='defend'&&phase==='playing'){
    const inPoint=a=>a.alive&&dist2(a.x,a.y,OBJECTIVE.x,OBJECTIVE.y)<OBJECTIVE.r;
    const reds=agents.filter(a=>a.team==='enemy'&&inPoint(a)).length;
    const blues=agents.filter(a=>a.team==='ally'&&inPoint(a)).length+
      (!P.dead&&dist2(P.x,P.y,OBJECTIVE.x,OBJECTIVE.y)<OBJECTIVE.r?1:0);
    if(reds>0&&blues===0){
      G.capture+=dt/17*(1+0.3*(reds-1));
      if(G.capture>0.02&&Math.floor(G.capture*10)!==Math.floor((G.capture-dt/17)*10))
        banner('紅隊正在佔領守點！',1.1);
      if(G.capture>=1){G.capture=1;endRound(false,'紅隊佔領光華園守點');}
    }else if(reds===0){
      G.capture=Math.max(0,G.capture-dt/26);
    }
    if(phase==='playing'&&G.timer<=0)
      endRound(true,'守滿時間，光華園守點未失守');
  }else if(phase==='playing'&&G.timer<=0){
    endRound(false,'時間到，紅隊仍有人在場上');
  }
  checkRoundEnd();
  updateCamera(dt);
  mapT-=dt;if(mapT<=0){mapT=0.12;drawMap();}
  updateHUD();
}

/* ---------- 進入 / 離開 ---------- */
function disposeGroup(g){
  if(!g)return;
  g.traverse(o=>{
    if(o.geometry)o.geometry.dispose();
    if(o.material){
      const ms=Array.isArray(o.material)?o.material:[o.material];
      ms.forEach(m=>{if(m.map)m.map.dispose();m.dispose();});
    }
  });
  if(g.parent)g.parent.remove(g);
}
function enter(ctx){
  if(active)exitMode();
  ctxRef=ctx||{};
  scene=ctxRef.scene;camera=ctxRef.camera;renderer=ctxRef.renderer;
  if(!scene||!camera)return;
  savedBg=scene.background&&scene.background.isColor
    ?scene.background.clone():scene.background;
  scene.background=new THREE.Color(0x8fb4c9);
  camera.fov=58;camera.updateProjectionMatrix();
  segs=(ctxRef.getSegments&&ctxRef.getSegments())||[];
  buildNav();
  buildWorld();
  buildUI();
  bindInput();
  active=true;paused=false;phase='menu';lockFailed=false;
  G.round=1;G.playerScore=0;G.enemyScore=0;G.money=3000;G.kills=0;G.deaths=0;
  P.armor=0;P.grenades=1;P.owned={rifle:false,pistol:true,sniper:false};
  P.weapon='pistol';P.prevWeapon='pistol';
  P.ammo={rifle:{mag:0,res:0},pistol:{mag:12,res:48},sniper:{mag:0,res:0}};
  placeRound();
  showPanel('startPanel');
  updateCamera(0);updateHUD();drawMap();
  feed('<span class="cs-blue">藍隊</span> 進入校園，準備漆彈比賽');
}
function exitMode(){
  if(!active&&!group&&!rootEl)return;
  active=false;paused=false;firing=false;scoping=false;scopeToggle=false;
  for(const k in keys)keys[k]=false;
  joy.x=0;joy.y=0;lookDrag=null;mouseDrag=null;
  allTimers.forEach(id=>clearTimeout(id));allTimers=[];feedTimers=[];
  clearListeners();
  if(document.pointerLockElement)document.exitPointerLock();
  if(rootEl&&rootEl.parentNode)rootEl.parentNode.removeChild(rootEl);
  rootEl=null;ui={};popups=[];
  disposeGroup(group);group=null;gunGroup=null;viewGuns={};
  agents=[];tracers=[];grenades=[];paintSplats=[];objectiveMesh=null;spawnDiscs=[];
  pGeo=null;muzzleTip=null;muzzleFlash=null;muzzleLight=null;
  if(camera){camera.fov=58;camera.updateProjectionMatrix();}
  if(scene&&savedBg!==undefined)scene.background=savedBg;
  savedBg=null;Sfx.close();
  scene=null;camera=null;renderer=null;ctxRef=null;phase='menu';
}

/* ---------- 對外介面 ---------- */
window.CsMode={
  enter:enter,
  exit:exitMode,
  update:update,
  get active(){return active;},
  debug:{
    state:function(){
      return {active:active,phase:phase,paused:paused,round:G.round,
        playerScore:G.playerScore,enemyScore:G.enemyScore,objective:G.objective,
        timer:Math.round(G.timer*10)/10,capture:Math.round(G.capture*100)/100,
        money:G.money,hp:Math.ceil(P.hp),armor:Math.ceil(P.armor),
        weapon:P.weapon,owned:Object.assign({},P.owned),
        ammo:{mag:P.ammo[P.weapon].mag,res:P.ammo[P.weapon].res},
        grenades:P.grenades,kills:G.kills,deaths:G.deaths,mode:'paintball',outs:G.kills,paintSplats:paintSplats.filter(m=>m.visible).length,
        player:{x:Math.round(P.x*10)/10,y:Math.round(P.y*10)/10,dead:P.dead},
        alliesAlive:agents.filter(a=>a.team==='ally'&&a.alive).length,
        enemiesAlive:agents.filter(a=>a.team==='enemy'&&a.alive).length,
        agents:agents.map(a=>({team:a.team,name:a.name,hp:Math.ceil(a.hp),
          alive:a.alive,state:a.state,
          x:Math.round(a.x*10)/10,y:Math.round(a.y*10)/10}))};
    },
    start:function(){
      if(!active)return null;
      Sfx.init();
      if(phase==='menu'||phase==='matchEnd'||phase==='roundEnd'){
        startMatch();beginPlay(false);
      }else if(phase==='buy')beginPlay(false);
      else if(paused)setPaused(false);
      return this.state();
    },
    forceWin:function(){
      if(!active)return null;
      if(phase!=='playing'){startMatch();beginPlay(false);}
      G.playerScore=WIN_SCORE-1;
      endRound(true,'（測試）強制獲勝');
      return this.state();
    },
    paintDemo:function(){
      if(!active)return null;
      if(phase!=='playing'){startMatch();beginPlay(false);}
      const e=agents.find(a=>a.team==='enemy'&&a.alive);
      if(e){
        const fx=-Math.sin(P.yaw),fy=Math.cos(P.yaw);
        e.x=P.x+fx*6;e.y=P.y+fy*6;e.heading=Math.atan2(-fy,-fx);
        for(let i=0;i<5;i++)addBodySplat(e,paintColor('ally'));
        for(let i=0;i<8;i++)spawnPaintSplat(e.x+rand(-2.4,2.4),e.y+rand(-1,1),
          i<4?0.05:rand(0.5,1.6),paintColor('ally'),P.x,P.y,1.5);
        damageAgent(e,999,'player','輕型漆彈槍',false);
        syncAgentModel(e,0.1);
      }
      return this.state();
    },
    forceLose:function(){
      if(!active)return null;
      if(phase!=='playing'){startMatch();beginPlay(false);}
      G.enemyScore=WIN_SCORE-1;
      endRound(false,'（測試）強制落敗');
      return this.state();
    }
  }
};
})();
