'use strict';
/* 光華國中校園遊戲：塔防守校門（TowerMode）＋夜晚殭屍生存（ZombieMode）。
   相容 vendor Three.js r147 全域 THREE。由 game.js setMode('tower'/'zombie') 進入，
   介面比照 fpv.js / musou.js：window.TowerMode / window.ZombieMode
   {enter(ctx), exit(), update(dt), get active(), debug:{state,start,forceWin,forceLose}}。
   ctx={scene,camera,renderer,getSegments:()=>[[x1,y1,x2,y2]...](Blender XY),
        collideWorld:(threeVector3,r)=>就地推擠,setMode:(m)=>{}}。
   座標：遊戲邏輯用 Blender XY 平面公尺（x 東、y 北），高度另計；
   three=(x,z,-y)，輔助函數 B(x,y,z)。本檔不依賴 game.js 全域變數。
   地標（Blender XY）：正校門 58,-82 側校門 3,68 後校門 -82,66 忠孝樓 -4,4（守點）
   光華園 -52,28 操場 59,-23 風雨走廊 18,-50 綜合 34,6 志學 104,-40
   和平 -82,20 體育館 -59,72 圖書館 -23,54 信義 -16,64。 */
(function(){
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const rand=(a,b)=>a+Math.random()*(b-a);
const B=(x,y,z)=>new THREE.Vector3(x,z||0,-y); // Blender -> three
const IS_TOUCH=!!(window.matchMedia&&window.matchMedia('(pointer:coarse)').matches);
const DEF_BG=0x9db8cc; // 原場景背景/霧（exit 還原用）

/* ---------- 共用 DOM 樣式（只注入一次，class 前綴 df-） ---------- */
function ensureStyle(){
  if(document.getElementById('df-style'))return;
  const s=document.createElement('style');s.id='df-style';
  s.textContent=[
  '.df-root{position:fixed;inset:0;z-index:20;pointer-events:none;color:#fff;',
  'font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;user-select:none;-webkit-user-select:none}',
  '.df-hud{position:absolute;top:64px;left:50%;transform:translateX(-50%);display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:98vw}',
  '.df-chip{background:rgba(15,23,42,.8);border:1px solid rgba(255,255,255,.28);border-radius:999px;padding:6px 14px;font-weight:700;font-size:15px;white-space:nowrap;text-shadow:0 1px 2px #000}',
  '.df-chip b{color:#facc15}',
  '.df-msg{position:absolute;top:112px;left:50%;transform:translateX(-50%);background:rgba(15,23,42,.85);border:1px solid rgba(250,204,21,.6);border-radius:12px;padding:8px 18px;font-size:16px;font-weight:700;opacity:0;transition:opacity .25s;white-space:nowrap;max-width:94vw}',
  '.df-panel{position:absolute;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;background:rgba(8,12,20,.55);pointer-events:auto;padding:12px;box-sizing:border-box}',
  '.df-card{background:rgba(17,24,39,.96);border:1px solid rgba(255,255,255,.25);border-radius:18px;max-width:min(580px,94vw);max-height:88vh;overflow:auto;padding:24px 28px;text-align:center;box-shadow:0 18px 50px rgba(0,0,0,.55)}',
  '.df-card h2{margin:0 0 10px;font-size:28px}',
  '.df-card p{margin:8px 0;line-height:1.65;font-size:15px;color:#e5e7eb;text-align:left}',
  '.df-card p.df-c{text-align:center}',
  '.df-btn{pointer-events:auto;cursor:pointer;border:0;border-radius:12px;padding:12px 24px;font-size:17px;font-weight:800;background:#f59e0b;color:#1f2937;margin:6px 4px;font-family:inherit}',
  '.df-btn:active{transform:scale(.97)}',
  '.df-btn2{background:#334155;color:#fff}',
  '.df-btn:disabled{opacity:.45;cursor:default}',
  '.df-bottom{position:absolute;left:50%;transform:translateX(-50%);bottom:10px;display:flex;gap:8px;flex-wrap:wrap;justify-content:center;max-width:99vw;z-index:25;pointer-events:none}',
  '.df-tower{pointer-events:auto;cursor:pointer;border:2px solid rgba(255,255,255,.3);border-radius:14px;background:rgba(15,23,42,.88);color:#fff;padding:9px 10px;min-width:108px;font-family:inherit;text-align:center}',
  '.df-tower .df-tn{font-size:16px;font-weight:800}',
  '.df-tower .df-td{font-size:12px;color:#cbd5e1;line-height:1.35}',
  '.df-tower.sel{border-color:#facc15;box-shadow:0 0 0 2px rgba(250,204,21,.5)}',
  '.df-tower.poor{opacity:.45}',
  '.df-info{position:absolute;left:50%;transform:translateX(-50%);bottom:96px;background:rgba(15,23,42,.92);border:1px solid rgba(255,255,255,.3);border-radius:14px;padding:10px 16px;text-align:center;z-index:26;pointer-events:auto;font-size:15px;max-width:94vw}',
  '.df-info .df-btn{padding:8px 16px;font-size:15px;margin:6px 3px 0}',
  '.df-bar{width:150px;height:12px;background:rgba(255,255,255,.2);border-radius:999px;overflow:hidden;display:inline-block;vertical-align:middle}',
  '.df-bar>i{display:block;height:100%;background:#22c55e;border-radius:999px;transition:width .2s}',
  '.df-cross{position:absolute;left:50%;top:50%;width:22px;height:22px;transform:translate(-50%,-50%);pointer-events:none}',
  '.df-cross:before,.df-cross:after{content:"";position:absolute;background:rgba(255,255,255,.9);box-shadow:0 0 3px #000}',
  '.df-cross:before{left:50%;top:0;width:2px;height:100%;transform:translateX(-50%)}',
  '.df-cross:after{top:50%;left:0;height:2px;width:100%;transform:translateY(-50%)}',
  '.df-hit{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%) rotate(45deg);width:26px;height:26px;pointer-events:none;opacity:0}',
  '.df-hit:before,.df-hit:after{content:"";position:absolute;background:#facc15}',
  '.df-hit:before{left:50%;top:0;width:3px;height:100%;transform:translateX(-50%)}',
  '.df-hit:after{top:50%;left:0;height:3px;width:100%;transform:translateY(-50%)}',
  '.df-flash{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 42%,rgba(220,38,38,.55) 100%);opacity:0;pointer-events:none;transition:opacity .12s}',
  '.df-joy{position:absolute;bottom:96px;left:20px;width:126px;height:126px;border-radius:50%;background:rgba(255,255,255,.1);border:2px solid rgba(255,255,255,.4);pointer-events:auto;touch-action:none;z-index:25}',
  '.df-joyknob{position:absolute;left:50%;top:50%;width:54px;height:54px;border-radius:50%;background:rgba(255,255,255,.45);transform:translate(-50%,-50%)}',
  '.df-tbtn{position:absolute;width:74px;height:74px;border-radius:50%;border:2px solid rgba(255,255,255,.45);background:rgba(15,23,42,.65);color:#fff;font-size:15px;font-weight:800;pointer-events:auto;touch-action:none;z-index:25;font-family:inherit}',
  '.df-tbtn:active{background:rgba(245,158,11,.8)}',
  '@media (max-width:640px){.df-chip{font-size:13px;padding:5px 10px}.df-tower{min-width:76px;padding:7px 6px}',
  '.df-tower .df-td{display:none}.df-card h2{font-size:23px}.df-bar{width:96px}}'
  ].join('');
  document.head.appendChild(s);
}
function el(tag,cls,html,parent){
  const d=document.createElement(tag);if(cls)d.className=cls;
  if(html!=null)d.innerHTML=html;if(parent)parent.appendChild(d);return d;
}
/* 事件監聽登記，exit 時一次清除 */
function makeListeners(){
  const arr=[];
  return{
    on(t,type,fn,opts){t.addEventListener(type,fn,opts);arr.push([t,type,fn,opts]);},
    clear(){arr.forEach(a=>a[0].removeEventListener(a[1],a[2],a[3]));arr.length=0;}
  };
}
function disposeGroup(g){
  if(!g)return;
  g.traverse(o=>{
    if(o.geometry)o.geometry.dispose();
    if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(m=>{
      if(m.map)m.map.dispose();m.dispose();});}
    if(o.isInstancedMesh&&o.dispose)o.dispose();
  });
  if(g.parent)g.parent.remove(g);
}
/* 文字標籤 sprite（校門/守點） */
function makeLabel(text,bg){
  const c=document.createElement('canvas');c.width=256;c.height=80;
  const g=c.getContext('2d');
  g.fillStyle=bg||'rgba(15,23,42,.82)';
  g.beginPath();g.roundRect?g.roundRect(6,10,244,58,16):g.rect(6,10,244,58);g.fill();
  g.fillStyle='#fff';g.font='bold 38px "Noto Sans TC",sans-serif';
  g.textAlign='center';g.textBaseline='middle';g.fillText(text,128,41);
  const tex=new THREE.CanvasTexture(c);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:false}));
  sp.scale.set(15,4.7,1);sp.renderOrder=5;return sp;
}

/* ---------- WebAudio 合成音效（低音量，首次互動解鎖） ---------- */
const Snd={ctx:null,master:null,last:{},
  init(){
    if(this.ctx){if(this.ctx.state==='suspended')this.ctx.resume();return;}
    try{
      const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
      this.ctx=new AC();
      this.master=this.ctx.createGain();this.master.gain.value=0.16;
      this.master.connect(this.ctx.destination);
    }catch(e){/* 無音訊裝置時靜默 */}
  },
  gate(key,ms){const n=performance.now();
    if(key&&this.last[key]&&n-this.last[key]<(ms||60))return false;
    if(key)this.last[key]=n;return true;},
  tone(f0,f1,dur,type,vol,delay,key,ms){
    if(!this.ctx||!this.gate(key,ms))return;
    const t=this.ctx.currentTime+(delay||0);
    const o=this.ctx.createOscillator(),g=this.ctx.createGain();
    o.type=type||'sine';o.frequency.setValueAtTime(f0,t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
    g.gain.setValueAtTime(vol||0.3,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.master);o.start(t);o.stop(t+dur+0.03);
  },
  noise(dur,vol,freq,key,ms){
    if(!this.ctx||!this.gate(key,ms))return;
    const t=this.ctx.currentTime,n=Math.max(1,Math.floor(this.ctx.sampleRate*dur));
    const buf=this.ctx.createBuffer(1,n,this.ctx.sampleRate);
    const ch=buf.getChannelData(0);
    for(let i=0;i<n;i++)ch[i]=(Math.random()*2-1)*(1-i/n);
    const src=this.ctx.createBufferSource();src.buffer=buf;
    const f=this.ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=freq||1200;
    const g=this.ctx.createGain();g.gain.value=vol||0.3;
    src.connect(f);f.connect(g);g.connect(this.master);src.start(t);
  },
  click(){this.tone(660,660,0.05,'sine',0.25);},
  shoot(){this.tone(920,300,0.07,'square',0.10,0,'tshoot',70);},
  boom(){this.noise(0.28,0.5,500,'boom',90);this.tone(130,45,0.28,'sine',0.5,0,'boom2',90);},
  zap(){this.tone(1500,240,0.12,'sawtooth',0.12,0,'zap',90);},
  frost(){this.tone(1250,1900,0.14,'sine',0.12,0,'frost',110);},
  pop(){this.noise(0.12,0.32,900,'pop',70);this.tone(430,80,0.14,'sine',0.3,0,'pop2',70);},
  coin(){this.tone(988,1319,0.09,'triangle',0.22,0,'coin',120);},
  build(){this.tone(330,330,0.09,'triangle',0.3);this.tone(495,495,0.12,'triangle',0.3,0.09);},
  hurt(){this.tone(190,70,0.22,'sawtooth',0.4,0,'hurt',150);},
  wave(){[523,659,784].forEach((f,i)=>this.tone(f,f,0.16,'triangle',0.32,i*0.13));},
  win(){[523,659,784,1047].forEach((f,i)=>this.tone(f,f,0.26,'triangle',0.34,i*0.16));},
  lose(){[392,330,262,196].forEach((f,i)=>this.tone(f,f*0.94,0.3,'triangle',0.34,i*0.2));},
  gun(){this.noise(0.14,0.85,2600,'gun',50);this.tone(160,55,0.12,'square',0.5,0,'gun2',50);},
  reload(){this.tone(300,180,0.07,'square',0.2);this.tone(520,700,0.07,'square',0.2,0.32);},
  melee(){this.noise(0.16,0.4,700,'melee',120);},
  groan(){const f=rand(70,115);
    this.tone(f,f*0.72,0.7,'sawtooth',0.16,0,'groan',900);
    this.tone(f*1.5,f*1.1,0.55,'square',0.05,0.05,'groan2',900);},
  pickup(){this.tone(784,784,0.1,'triangle',0.3);this.tone(1175,1175,0.16,'triangle',0.3,0.1);}
};

/* =====================================================================
   模式 1：TowerMode 塔防守校門
   史萊姆從正/側/後三個校門沿預設路徑走向忠孝樓守點（生命 20），
   玩家放塔（箭/砲/冰/雷）守 10 波。俯視斜角鏡頭可拖曳平移、滾輪/雙指縮放。
   ===================================================================== */
const TowerMode=(function(){
const ROUTES=[ // 路徑點（Blender XY），終點在忠孝樓守點 -4,4 附近
  {name:'正校門',pts:[[58,-88],[52,-66],[40,-50],[22,-40],[6,-30],[-1,-16],[-3,-4],[-4,1]]},
  {name:'側校門',pts:[[3,74],[1,56],[-1,40],[-2,24],[-3,10],[-4,3]]},
  {name:'後校門',pts:[[-86,68],[-70,60],[-54,50],[-38,40],[-24,28],[-13,15],[-6,6],[-4,2]]}
];
ROUTES.forEach(r=>{r.seg=[];r.len=0;
  for(let i=0;i<r.pts.length-1;i++){
    const a=r.pts[i],b=r.pts[i+1],l=Math.hypot(b[0]-a[0],b[1]-a[1]);
    r.seg.push({a:a,b:b,l:l,start:r.len});r.len+=l;}
});
function routePos(r,d,out){
  d=clamp(d,0,r.len);
  for(let i=0;i<r.seg.length;i++){const s=r.seg[i];
    if(d<=s.start+s.l||i===r.seg.length-1){
      const t=s.l?(d-s.start)/s.l:0;
      out.x=lerp(s.a[0],s.b[0],t);out.y=lerp(s.a[1],s.b[1],t);
      out.dx=s.l?(s.b[0]-s.a[0])/s.l:0;out.dy=s.l?(s.b[1]-s.a[1])/s.l:1;
      return out;}}
  return out;
}
const ETYPES={ // 史萊姆：血量/速度/半徑/獎勵金/扣生命/顏色
  green:{hp:42, speed:3.3,r:1.15,gold:7, dmg:1,color:0x22c55e,name:'綠史萊姆'},
  blue: {hp:110,speed:2.7,r:1.45,gold:11,dmg:1,color:0x3b82f6,name:'藍史萊姆'},
  fast: {hp:62, speed:5.4,r:1.0, gold:10,dmg:1,color:0xfacc15,name:'疾風史萊姆'},
  fly:  {hp:80, speed:4.3,r:1.05,gold:13,dmg:1,color:0xc084fc,name:'飛行史萊姆',fly:true},
  tank: {hp:520,speed:1.75,r:2.1,gold:30,dmg:3,color:0xef4444,name:'坦克史萊姆'},
  boss: {hp:3200,speed:1.4,r:3.3,gold:350,dmg:10,color:0x9333ea,name:'史萊姆王'}
};
const TTYPES={ // 塔：費用/射程/傷害/每秒發數/彈速
  arrow:{name:'箭塔',cost:50, range:27,dmg:16,rate:2.4,pspeed:65,color:0xd97706,desc:'快攻單體，可打飛行'},
  cannon:{name:'砲塔',cost:95,range:25,dmg:46,rate:0.55,pspeed:42,splash:7.5,color:0x475569,desc:'範圍爆炸，不能打飛行'},
  ice:  {name:'冰塔',cost:70, range:23,dmg:6, rate:1.1,pspeed:52,slow:0.45,slowDur:1.7,color:0x38bdf8,desc:'緩速敵人，可打飛行'},
  bolt: {name:'雷塔',cost:115,range:28,dmg:26,rate:0.85,chain:3,color:0xa855f7,desc:'閃電連鎖，可打飛行'}
};
const MAXWAVE=10,MAXE=96,MAXP=140;

let active=false,ctx=null,scene,camera,renderer,group=null,root=null,L=null;
let phase='ready'; // ready(開始面板) | prep(波間準備) | wave | over
let paused=false,speedMul=1,elapsed=0;
let gold=0,lives=20,wave=0,kills=0,leaked=0;
let enemies=[],queue=[],spawnTimer=0,towers=[],selType='arrow',selTower=null;
let camTarget=new THREE.Vector3(0,0,8),camDist=165,camAz=0; // 俯視斜角，az=0 鏡頭在南側看北
let ghost=null,ghostRing=null,ghostPos=null,ghostOk=false;
let hudEls={},msgTimer=0;
let bodyIM,eyeIM,wingIM,hpBgIM,hpFgIM,projIM;
let projPool=[],fxPool=[],beamPool=[];
const tmpV=new THREE.Vector3(),tmpM=new THREE.Matrix4(),tmpQ=new THREE.Quaternion(),
      tmpS=new THREE.Vector3(),tmpC=new THREE.Color(),tmpE=new THREE.Euler();
const routeTmp={x:0,y:0,dx:0,dy:1};

function buildWorld(){
  group=new THREE.Group();scene.add(group);
  // 路徑帶（半透明沙色平面條）＋校門/守點標記
  const pathMat=new THREE.MeshBasicMaterial({color:0xfbbf24,transparent:true,opacity:0.30,depthWrite:false});
  ROUTES.forEach(r=>{
    r.seg.forEach(s=>{
      const len=s.l,w=5.2;
      const m=new THREE.Mesh(new THREE.PlaneGeometry(len,w),pathMat);
      const mx=(s.a[0]+s.b[0])/2,my=(s.a[1]+s.b[1])/2;
      m.position.copy(B(mx,my,0.06));m.rotation.order='YXZ';
      m.rotation.y=Math.atan2(-(s.b[1]-s.a[1]),s.b[0]-s.a[0]);
      m.rotation.x=-Math.PI/2;m.renderOrder=1;group.add(m);
    });
    const p0=r.pts[0];
    const ring=new THREE.Mesh(new THREE.RingGeometry(3.4,4.2,36),
      new THREE.MeshBasicMaterial({color:0xef4444,transparent:true,opacity:0.85,side:THREE.DoubleSide,depthWrite:false}));
    ring.rotation.x=-Math.PI/2;ring.position.copy(B(p0[0],p0[1],0.12));ring.renderOrder=2;group.add(ring);
    const lb=makeLabel(r.name,'rgba(153,27,27,.85)');
    lb.position.copy(B(p0[0],p0[1],7));group.add(lb);
  });
  // 守點：忠孝樓前旗座＋光柱＋標籤
  const base=new THREE.Mesh(new THREE.CylinderGeometry(3.2,3.8,1.1,24),
    new THREE.MeshStandardMaterial({color:0x1d4ed8,roughness:0.5}));
  base.position.copy(B(-4,1,0.55));group.add(base);
  const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.14,0.14,9,8),
    new THREE.MeshStandardMaterial({color:0xe5e7eb,roughness:0.4}));
  pole.position.copy(B(-4,1,5.2));group.add(pole);
  const flag=new THREE.Mesh(new THREE.PlaneGeometry(3.6,2.1),
    new THREE.MeshBasicMaterial({color:0x2563eb,side:THREE.DoubleSide}));
  flag.position.copy(B(-2.1,1,8.4));group.add(flag);
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(2.6,2.6,26,20,1,true),
    new THREE.MeshBasicMaterial({color:0x60a5fa,transparent:true,opacity:0.14,side:THREE.DoubleSide,depthWrite:false}));
  beam.position.copy(B(-4,1,13));beam.renderOrder=2;group.add(beam);
  const lb2=makeLabel('忠孝樓守點','rgba(29,78,216,.88)');
  lb2.position.copy(B(-4,1,12.5));group.add(lb2);

  // 敵人池化：身體/眼睛/翅膀/血條皆 InstancedMesh，低 draw call
  bodyIM=new THREE.InstancedMesh(new THREE.SphereGeometry(1,20,14),
    new THREE.MeshStandardMaterial({transparent:true,opacity:0.85,roughness:0.18,
      emissive:0x222222,emissiveIntensity:0.5}),MAXE);
  eyeIM=new THREE.InstancedMesh(new THREE.SphereGeometry(0.13,8,6),
    new THREE.MeshStandardMaterial({color:0x111827,roughness:0.35}),MAXE*2);
  wingIM=new THREE.InstancedMesh(new THREE.SphereGeometry(1,10,6),
    new THREE.MeshStandardMaterial({color:0xe9d5ff,transparent:true,opacity:0.75,roughness:0.4}),MAXE*2);
  hpBgIM=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),
    new THREE.MeshBasicMaterial({color:0x111827,transparent:true,opacity:0.65,depthWrite:false}),MAXE);
  hpFgIM=new THREE.InstancedMesh(new THREE.PlaneGeometry(1,1),
    new THREE.MeshBasicMaterial({color:0x4ade80,depthWrite:false}),MAXE);
  [bodyIM,eyeIM,wingIM,hpBgIM,hpFgIM].forEach(m=>{
    m.count=0;m.frustumCulled=false;m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    group.add(m);});
  hpBgIM.renderOrder=4;hpFgIM.renderOrder=5;
  for(let i=0;i<MAXE;i++)bodyIM.setColorAt(i,tmpC.setHex(0xffffff));
  // 彈道池
  projIM=new THREE.InstancedMesh(new THREE.SphereGeometry(0.34,10,8),
    new THREE.MeshBasicMaterial({color:0xffffff}),MAXP);
  projIM.count=0;projIM.frustumCulled=false;
  projIM.instanceMatrix.setUsage(THREE.DynamicDrawUsage);group.add(projIM);
  for(let i=0;i<MAXP;i++){projIM.setColorAt(i,tmpC.setHex(0xffffff));
    projPool.push({active:false,x:0,y:0,h:0,target:null,tx:0,ty:0,th:0,
      speed:50,dmg:0,splash:0,slow:0,slowDur:0,type:'arrow'});}
  // 命中特效環池
  const fxGeo=new THREE.RingGeometry(0.78,1,28);
  for(let i=0;i<26;i++){
    const m=new THREE.Mesh(fxGeo,new THREE.MeshBasicMaterial({color:0xffffff,
      transparent:true,opacity:0,side:THREE.DoubleSide,depthWrite:false}));
    m.rotation.x=-Math.PI/2;m.visible=false;m.renderOrder=3;group.add(m);
    fxPool.push({m:m,t:0,dur:0.4,maxR:4,active:false});
  }
  // 閃電束池（折線）
  for(let i=0;i<18;i++){
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(5*3),3));
    const line=new THREE.Line(geo,new THREE.LineBasicMaterial({color:0xd8b4fe,
      transparent:true,opacity:0}));
    line.visible=false;line.frustumCulled=false;group.add(line);
    beamPool.push({line:line,t:0,active:false});
  }
  // 放塔預覽：塔身幽靈＋射程圈
  ghost=new THREE.Group();
  const gm=new THREE.Mesh(new THREE.CylinderGeometry(1.7,2.1,3.4,14),
    new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.45,depthWrite:false}));
  gm.position.y=1.7;ghost.add(gm);
  ghostRing=new THREE.Mesh(new THREE.RingGeometry(0.97,1,56),
    new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.5,
      side:THREE.DoubleSide,depthWrite:false}));
  ghostRing.rotation.x=-Math.PI/2;ghostRing.position.y=0.15;ghostRing.renderOrder=3;
  ghost.add(ghostRing);ghost.visible=false;group.add(ghost);
}
function fx(x,y,h,color,maxR,dur){
  const f=fxPool.find(o=>!o.active);if(!f)return;
  f.active=true;f.t=0;f.dur=dur||0.4;f.maxR=maxR||4;
  f.m.visible=true;f.m.material.color.setHex(color);
  f.m.position.copy(B(x,y,Math.max(0.15,h||0.15)));
}
function beam(x1,y1,h1,x2,y2,h2){
  const b=beamPool.find(o=>!o.active);if(!b)return;
  b.active=true;b.t=0;b.line.visible=true;b.line.material.opacity=0.95;
  const pos=b.line.geometry.attributes.position;
  for(let i=0;i<5;i++){const t=i/4,j=(i===0||i===4)?0:1.1;
    const p=B(lerp(x1,x2,t)+rand(-j,j),lerp(y1,y2,t)+rand(-j,j),lerp(h1,h2,t)+rand(-j,j)*0.5);
    pos.setXYZ(i,p.x,p.y,p.z);}
  pos.needsUpdate=true;
}

/* ---------- 塔 ---------- */
const towerGeoCache={};
function towerMesh(type,lvl){
  const t=TTYPES[type],g=new THREE.Group();
  const stone=new THREE.MeshStandardMaterial({color:0x9ca3af,roughness:0.85});
  const main=new THREE.MeshStandardMaterial({color:t.color,roughness:0.45,
    emissive:t.color,emissiveIntensity:0.18});
  const base=new THREE.Mesh(new THREE.CylinderGeometry(1.8,2.2,1.0,8),stone);
  base.position.y=0.5;g.add(base);
  const body=new THREE.Mesh(new THREE.CylinderGeometry(1.25,1.55,2.6,8),main);
  body.position.y=2.3;g.add(body);
  const top=new THREE.Group();top.position.y=3.9;g.add(top);
  if(type==='arrow'){
    const roof=new THREE.Mesh(new THREE.ConeGeometry(1.7,1.5,8),
      new THREE.MeshStandardMaterial({color:0x92400e,roughness:0.7}));
    roof.position.y=0.9;top.add(roof);
    const bow=new THREE.Mesh(new THREE.TorusGeometry(0.75,0.09,6,14,Math.PI),main);
    bow.position.set(0,0.1,0.9);bow.rotation.z=Math.PI/2;top.add(bow);
  }else if(type==='cannon'){
    const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.42,0.5,2.4,12),
      new THREE.MeshStandardMaterial({color:0x1f2937,roughness:0.35,metalness:0.5}));
    barrel.rotation.x=Math.PI/2-0.35;barrel.position.set(0,0.35,0.9);top.add(barrel);
    const ball=new THREE.Mesh(new THREE.SphereGeometry(0.55,12,10),
      new THREE.MeshStandardMaterial({color:0x111827,roughness:0.3}));
    ball.position.set(0.95,-0.25,0.4);top.add(ball);
  }else if(type==='ice'){
    const cry=new THREE.Mesh(new THREE.OctahedronGeometry(1.05),
      new THREE.MeshStandardMaterial({color:0xbae6fd,transparent:true,opacity:0.9,
        roughness:0.15,emissive:0x38bdf8,emissiveIntensity:0.55}));
    cry.position.y=0.85;cry.name='spin';top.add(cry);
  }else{ // bolt
    const orb=new THREE.Mesh(new THREE.SphereGeometry(0.8,16,12),
      new THREE.MeshStandardMaterial({color:0xe9d5ff,emissive:0xa855f7,emissiveIntensity:0.8,roughness:0.2}));
    orb.position.y=0.8;orb.name='spin';top.add(orb);
    for(let i=0;i<4;i++){const a=i/4*Math.PI*2;
      const spike=new THREE.Mesh(new THREE.ConeGeometry(0.16,0.9,6),main);
      spike.position.set(Math.cos(a)*0.95,0.55,Math.sin(a)*0.95);
      spike.rotation.z=-Math.PI/2;spike.rotation.y=-a;top.add(spike);}
  }
  // 等級星（小球，升級時重建）
  for(let i=0;i<lvl;i++){
    const s=new THREE.Mesh(new THREE.SphereGeometry(0.22,8,6),
      new THREE.MeshBasicMaterial({color:0xfacc15}));
    s.position.set((i-(lvl-1)/2)*0.55,1.25,1.62);g.add(s);
  }
  g.userData.top=top;
  return g;
}
function towerStats(tw){
  const t=TTYPES[tw.type],k=tw.lvl-1;
  return{range:t.range+k*2.5,dmg:t.dmg*Math.pow(1.75,k),rate:t.rate*(1+k*0.18),
    splash:(t.splash||0)*(1+k*0.25),slow:Math.min(0.75,(t.slow||0)+k*0.12),
    slowDur:(t.slowDur||0)+k*0.5,chain:(t.chain||0)+k};
}
function distToRoutes(x,y){
  let best=1e9;
  ROUTES.forEach(r=>r.seg.forEach(s=>{
    const dx=s.b[0]-s.a[0],dy=s.b[1]-s.a[1],l2=dx*dx+dy*dy;
    let t=l2?((x-s.a[0])*dx+(y-s.a[1])*dy)/l2:0;t=clamp(t,0,1);
    const d=Math.hypot(x-(s.a[0]+dx*t),y-(s.a[1]+dy*t));
    if(d<best)best=d;}));
  return best;
}
function distToSegments(x,y){
  let segs=[];try{segs=(ctx&&ctx.getSegments&&ctx.getSegments())||[];}catch(e){}
  let best=1e9;
  for(let i=0;i<segs.length;i++){const s=segs[i];
    const dx=s[2]-s[0],dy=s[3]-s[1],l2=dx*dx+dy*dy;
    let t=l2?((x-s[0])*dx+(y-s[1])*dy)/l2:0;t=clamp(t,0,1);
    const d=Math.hypot(x-(s[0]+dx*t),y-(s[1]+dy*t));
    if(d<best)best=d;if(best<2.6)break;}
  return best;
}
function canPlace(x,y){
  if(x<-112||x>122||y<-86||y>86)return '超出校園範圍';
  if(Math.hypot(x+4,y-1)<7)return '太靠近守點';
  if(distToRoutes(x,y)<4.4)return '不能蓋在史萊姆路徑上';
  if(towers.some(t=>Math.hypot(t.x-x,t.y-y)<4.6))return '與其他塔太近';
  if(distToSegments(x,y)<2.6)return '太靠近建築或圍牆';
  return '';
}
function placeTower(x,y){
  const t=TTYPES[selType];
  if(gold<t.cost){msg('金幣不足，需要 '+t.cost);Snd.hurt();return;}
  const why=canPlace(x,y);
  if(why){msg(why);Snd.hurt();return;}
  gold-=t.cost;
  const g=towerMesh(selType,1);g.position.copy(B(x,y,0));group.add(g);
  towers.push({type:selType,x:x,y:y,lvl:1,cool:0,invested:t.cost,group:g,top:g.userData.top});
  fx(x,y,0.2,0xfacc15,4.5,0.45);Snd.build();refreshHud();
}
function selectTower(tw){
  selTower=tw;refreshInfo();
  if(tw&&ghost){ // 顯示所選塔射程圈
    ghost.visible=true;ghost.position.copy(B(tw.x,tw.y,0));
    const st=towerStats(tw);ghostRing.scale.set(st.range,st.range,1);
    ghostRing.material.color.setHex(0xfacc15);
    ghost.children[0].visible=false;
  }else if(ghost)ghost.children[0].visible=true;
}

/* ---------- 波次 ---------- */
function buildWave(w){
  const q=[],n=9+w*3;
  const routes=w===1?[0,0,1]:[0,1,2]; // 第1波正門+側門，之後三路齊來
  for(let i=0;i<n;i++){
    let type='green';const r=Math.random();
    if(w>=2&&r<0.30)type='blue';
    if(w>=3&&r>=0.30&&r<0.48)type='fast';
    if(w>=4&&r>=0.48&&r<0.63)type='fly';
    if(w>=5&&r>=0.63&&r<0.76)type='tank';
    if(w>=7&&r>=0.76&&r<0.86)type='blue';
    q.push({type:type,route:routes[i%routes.length]});
  }
  if(w===5)q.push({type:'tank',route:0},{type:'tank',route:2});
  if(w===8)q.push({type:'tank',route:1},{type:'fly',route:0},{type:'fly',route:2});
  if(w===10)q.push({type:'tank',route:0},{type:'tank',route:1},
    {type:'tank',route:2},{type:'boss',route:0});
  return q;
}
function spawnEnemy(spec){
  const t=ETYPES[spec.type],hpMul=1+(wave-1)*0.38;
  const e={type:spec.type,route:ROUTES[spec.route],d:0,x:0,y:0,dx:0,dy:1,
    hp:t.hp*hpMul,maxHp:t.hp*hpMul,slowUntil:0,slowF:1,flash:0,
    phase:rand(0,Math.PI*2),alive:true};
  routePos(e.route,0,routeTmp);e.x=routeTmp.x;e.y=routeTmp.y;
  enemies.push(e);
}
function damage(e,dmg,slow,slowDur){
  if(!e.alive)return;
  e.hp-=dmg;e.flash=0.09;
  if(slow){e.slowF=Math.min(e.slowF,1-slow);e.slowUntil=Math.max(e.slowUntil,elapsed+slowDur);}
  if(e.hp<=0){
    e.alive=false;kills++;
    const g=ETYPES[e.type].gold;gold+=g;
    fx(e.x,e.y,ETYPES[e.type].fly?5:0.4,ETYPES[e.type].color,ETYPES[e.type].r*3.2,0.4);
    Snd.pop();if(ETYPES[e.type].gold>=25)Snd.coin();
    refreshHud();
  }
}
function startWave(){
  if(phase!=='prep'||paused)return;
  wave++;queue=buildWave(wave);spawnTimer=0;phase='wave';
  msg('第 '+wave+' 波來襲！'+(wave===10?'史萊姆王出現了！':''));
  Snd.wave();refreshHud();
}
function waveCleared(){
  const bonus=30+wave*6;gold+=bonus;
  if(wave>=MAXWAVE){endGame(true);return;}
  phase='prep';
  msg('第 '+wave+' 波守住了！獎勵 '+bonus+' 金幣，準備下一波');
  Snd.coin();refreshHud();
}
function endGame(win){
  phase='over';paused=false;hidePanel('pause');
  if(win)Snd.win();else Snd.lose();
  showEnd(win);
  refreshHud();
}

/* ---------- DOM ---------- */
function msg(t){
  if(!hudEls.msg)return;
  hudEls.msg.textContent=t;hudEls.msg.style.opacity='1';msgTimer=2.6;
}
function refreshHud(){
  if(!root)return;
  hudEls.gold.innerHTML='金幣 <b>'+gold+'</b>';
  hudEls.lives.innerHTML='守點生命 <b>'+Math.max(0,lives)+'</b>';
  hudEls.wave.innerHTML='波次 <b>'+wave+' / '+MAXWAVE+'</b>';
  const remain=enemies.filter(e=>e.alive).length+queue.length;
  hudEls.remain.innerHTML='剩餘敵人 <b>'+remain+'</b>';
  hudEls.startBtn.disabled=!(phase==='prep'&&!paused);
  hudEls.startBtn.textContent=phase==='wave'?'第 '+wave+' 波進行中…':
    (wave===0?'開始第 1 波':'開始第 '+(wave+1)+' 波');
  hudEls.speedBtn.textContent='速度 '+speedMul+'x';
  Object.keys(TTYPES).forEach(k=>{
    const b=hudEls.tbtns[k];if(!b)return;
    b.classList.toggle('sel',k===selType&&!selTower);
    b.classList.toggle('poor',gold<TTYPES[k].cost);
  });
}
function refreshInfo(){
  const info=hudEls.info;if(!info)return;
  if(!selTower){info.style.display='none';return;}
  const tw=selTower,t=TTYPES[tw.type],st=towerStats(tw);
  const upCost=tw.lvl>=3?null:Math.round(t.cost*0.85*tw.lvl);
  const sellVal=Math.round(tw.invested*0.7);
  info.style.display='block';
  info.innerHTML='<b>'+t.name+'</b> Lv'+tw.lvl+'｜傷害 '+Math.round(st.dmg)+
    '｜射程 '+st.range.toFixed(0)+'<br>';
  const up=el('button','df-btn',upCost?('升級（'+upCost+' 金幣）'):'已滿級',info);
  up.disabled=!upCost||gold<upCost;
  up.onclick=()=>{Snd.init();
    if(!upCost||gold<upCost)return;
    gold-=upCost;tw.invested+=upCost;tw.lvl++;
    const ng=towerMesh(tw.type,tw.lvl);ng.position.copy(B(tw.x,tw.y,0));
    group.remove(tw.group);disposeGroup(tw.group);
    tw.group=ng;tw.top=ng.userData.top;group.add(ng);
    fx(tw.x,tw.y,0.3,0xfacc15,5,0.5);Snd.build();
    selectTower(tw);refreshHud();};
  const sell=el('button','df-btn df-btn2','賣出（+'+sellVal+'）',info);
  sell.onclick=()=>{Snd.init();gold+=sellVal;
    group.remove(tw.group);disposeGroup(tw.group);
    towers=towers.filter(o=>o!==tw);selectTower(null);
    if(ghost)ghost.visible=false;Snd.coin();refreshHud();};
  const close=el('button','df-btn df-btn2','關閉',info);
  close.onclick=()=>{selectTower(null);if(ghost)ghost.visible=false;refreshHud();};
}
function hidePanel(k){if(hudEls[k])hudEls[k].style.display='none';}
function showPanel(k){if(hudEls[k])hudEls[k].style.display='flex';}
function buildDom(){
  root=el('div','df-root',null,document.body);
  const hud=el('div','df-hud',null,root);
  hudEls.gold=el('span','df-chip',null,hud);
  hudEls.lives=el('span','df-chip',null,hud);
  hudEls.wave=el('span','df-chip',null,hud);
  hudEls.remain=el('span','df-chip',null,hud);
  hudEls.msg=el('div','df-msg','',root);
  hudEls.info=el('div','df-info',null,root);hudEls.info.style.display='none';
  const bottom=el('div','df-bottom',null,root);
  hudEls.tbtns={};
  Object.keys(TTYPES).forEach(k=>{const t=TTYPES[k];
    const b=el('button','df-tower',
      '<div class="df-tn">'+t.name+' '+t.cost+'</div><div class="df-td">'+t.desc+'</div>',bottom);
    b.onclick=()=>{Snd.init();Snd.click();selType=k;selectTower(null);
      if(ghost)ghost.visible=false;refreshHud();};
    hudEls.tbtns[k]=b;
  });
  hudEls.startBtn=el('button','df-btn','開始第 1 波',bottom);
  hudEls.startBtn.onclick=()=>{Snd.init();startWave();};
  hudEls.speedBtn=el('button','df-btn df-btn2','速度 1x',bottom);
  hudEls.speedBtn.onclick=()=>{Snd.init();speedMul=speedMul===1?2:1;refreshHud();};
  const pauseBtn=el('button','df-btn df-btn2','暫停',bottom);
  pauseBtn.onclick=()=>{Snd.init();setPaused(true);};

  // 開始面板
  hudEls.start=el('div','df-panel',null,root);
  const c1=el('div','df-card',null,hudEls.start);
  el('h2',null,'塔防守校門',c1);
  el('p',null,'史萊姆大軍從<b>正校門、側校門、後校門</b>三路入侵，沿著黃色路徑走向<b>忠孝樓守點</b>（生命 20）。在路徑旁蓋塔，撐完 <b>10 波</b>就勝利；守點生命歸零就失敗。',c1);
  el('p',null,'四種塔：<b>箭塔</b>快攻、<b>砲塔</b>範圍爆炸（不能打飛行）、<b>冰塔</b>緩速、<b>雷塔</b>閃電連鎖。擊殺得金幣，點塔可升級（最高 3 級）或賣出。飛行、快速、坦克史萊姆會陸續出現，最後一波有史萊姆王。',c1);
  el('p',null,IS_TOUCH?'操作：點下方塔種，再點地面放塔；單指拖曳平移地圖、雙指縮放；點已蓋的塔升級/賣出。':
    '操作：點下方塔種（或按 1-4），再點地面放塔；拖曳平移地圖、滾輪縮放；點已蓋的塔升級/賣出；Esc 或 P 暫停。',c1);
  const sb=el('button','df-btn','開始守校',c1);
  sb.onclick=()=>{Snd.init();Snd.click();start();};
  const qb=el('button','df-btn df-btn2','回走入模式',c1);
  qb.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};

  // 暫停面板
  hudEls.pause=el('div','df-panel',null,root);hudEls.pause.style.display='none';
  const c2=el('div','df-card',null,hudEls.pause);
  el('h2',null,'暫停',c2);
  const rb=el('button','df-btn','繼續',c2);
  rb.onclick=()=>setPaused(false);
  const rsb=el('button','df-btn df-btn2','重新開始',c2);
  rsb.onclick=()=>{Snd.init();resetGame();start();};
  const lb=el('button','df-btn df-btn2','離開（回走入）',c2);
  lb.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};

  // 結束面板
  hudEls.end=el('div','df-panel',null,root);hudEls.end.style.display='none';
  hudEls.endCard=el('div','df-card',null,hudEls.end);
}
function showEnd(win){
  const c=hudEls.endCard;c.innerHTML='';
  el('h2',null,win?'守校成功！':'守點被攻破了',c);
  el('p','df-c',win?'十波史萊姆全數擊退，忠孝樓平安無事。':'史萊姆衝進了忠孝樓，下次多蓋幾座塔試試。',c);
  el('p','df-c','到達波次 <b>'+wave+' / '+MAXWAVE+'</b>｜擊殺 <b>'+kills+
    '</b>｜漏掉 <b>'+leaked+'</b>｜剩餘生命 <b>'+Math.max(0,lives)+'</b>｜金幣 <b>'+gold+'</b>',c);
  const again=el('button','df-btn','再玩一次',c);
  again.onclick=()=>{Snd.init();resetGame();start();};
  const back=el('button','df-btn df-btn2','回走入模式',c);
  back.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};
  showPanel('end');
}
function setPaused(p){
  if(phase!=='prep'&&phase!=='wave')return;
  paused=p;
  if(p)showPanel('pause');else hidePanel('pause');
  refreshHud();
}
function resetGame(){
  towers.forEach(t=>{group.remove(t.group);disposeGroup(t.group);});
  towers=[];enemies=[];queue=[];selTower=null;
  projPool.forEach(p=>p.active=false);
  fxPool.forEach(f=>{f.active=false;f.m.visible=false;});
  beamPool.forEach(b=>{b.active=false;b.line.visible=false;});
  if(ghost)ghost.visible=false;
  gold=280;lives=20;wave=0;kills=0;leaked=0;elapsed=0;speedMul=1;
  phase='prep';paused=false;
  camTarget.set(0,0,8);camDist=165;camAz=0;
  hidePanel('end');hidePanel('pause');refreshInfo();refreshHud();
}
function start(){
  hidePanel('start');hidePanel('end');hidePanel('pause');
  if(phase==='ready'||phase==='over')resetGame();
  paused=false;phase=(phase==='wave')?'wave':'prep';
  msg('選塔種點地面放塔，準備好按「開始第 1 波」');
  refreshHud();
}

/* ---------- 鏡頭與輸入 ---------- */
function applyCamera(){
  const pol=0.74; // 俯視斜角
  camera.position.set(
    camTarget.x+camDist*Math.sin(pol)*Math.sin(camAz),
    camDist*Math.cos(pol),
    camTarget.z+camDist*Math.sin(pol)*Math.cos(camAz));
  camera.lookAt(camTarget.x,0,camTarget.z);
}
function screenToGround(cx,cy){
  const nd=new THREE.Vector2(cx/innerWidth*2-1,-(cy/innerHeight)*2+1);
  const ray=new THREE.Raycaster();ray.setFromCamera(nd,camera);
  const hit=new THREE.Vector3();
  const ok=ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0,1,0),0),hit);
  if(!ok)return null;
  return{x:hit.x,y:-hit.z};
}
function bindInput(){
  const cv=renderer.domElement;
  const pointers=new Map();let downInfo=null,pinchD=0;
  L.on(cv,'pointerdown',e=>{
    Snd.init();
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===1)downInfo={x:e.clientX,y:e.clientY,t:performance.now(),moved:false};
    if(pointers.size===2){const p=[...pointers.values()];
      pinchD=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);downInfo=null;}
  });
  L.on(cv,'pointermove',e=>{
    // 幽靈預覽（滑鼠懸停）
    if(e.pointerType==='mouse'&&(phase==='prep'||phase==='wave')&&!paused&&!selTower){
      const g=screenToGround(e.clientX,e.clientY);
      if(g){ghostPos=g;ghost.visible=true;
        ghost.children[0].visible=true;
        ghost.position.copy(B(g.x,g.y,0));
        ghostRing.scale.set(TTYPES[selType].range,TTYPES[selType].range,1);
        ghostOk=!canPlace(g.x,g.y)&&gold>=TTYPES[selType].cost;
        const col=ghostOk?0x4ade80:0xef4444;
        ghostRing.material.color.setHex(col);
        ghost.children[0].material.color.setHex(col);
      }
    }
    if(!pointers.has(e.pointerId))return;
    const prev=pointers.get(e.pointerId);
    const dx=e.clientX-prev.x,dy=e.clientY-prev.y;
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if(pointers.size===2){
      const p=[...pointers.values()];
      const d=Math.hypot(p[0].x-p[1].x,p[0].y-p[1].y);
      if(pinchD>0)camDist=clamp(camDist*pinchD/Math.max(d,1),55,280);
      pinchD=d;applyCamera();return;
    }
    if(downInfo&&Math.hypot(e.clientX-downInfo.x,e.clientY-downInfo.y)>7)downInfo.moved=true;
    if(downInfo&&downInfo.moved){ // 拖曳平移（內容跟著游標）
      const scale=camDist*1.05/Math.max(innerHeight,1);
      const fwdX=-Math.sin(camAz),fwdZ=-Math.cos(camAz);
      const rightX=Math.cos(camAz),rightZ=-Math.sin(camAz);
      camTarget.x=clamp(camTarget.x-rightX*dx*scale+fwdX*dy*scale,-115,125);
      camTarget.z=clamp(camTarget.z-rightZ*dx*scale+fwdZ*dy*scale,-95,95);
      applyCamera();
    }
  });
  const up=e=>{
    pointers.delete(e.pointerId);
    if(downInfo&&!downInfo.moved&&performance.now()-downInfo.t<600){
      if((phase==='prep'||phase==='wave')&&!paused){
        const g=screenToGround(e.clientX,e.clientY);
        if(g){
          const tw=towers.find(t=>Math.hypot(t.x-g.x,t.y-g.y)<3.4);
          if(tw){selectTower(tw);Snd.click();}
          else if(selTower){selectTower(null);if(ghost)ghost.visible=false;}
          else placeTower(g.x,g.y);
          refreshHud();
        }
      }
    }
    if(pointers.size===0)downInfo=null;
  };
  L.on(cv,'pointerup',up);
  L.on(cv,'pointercancel',up);
  L.on(cv,'wheel',e=>{e.preventDefault();
    camDist=clamp(camDist*(e.deltaY>0?1.12:0.89),55,280);applyCamera();
  },{passive:false});
  L.on(window,'keydown',e=>{
    if(!active)return;
    if(e.code==='Escape'||e.code==='KeyP'){
      if(phase==='prep'||phase==='wave')setPaused(!paused);
    }
    const idx=['Digit1','Digit2','Digit3','Digit4'].indexOf(e.code);
    if(idx>=0){selType=Object.keys(TTYPES)[idx];selectTower(null);
      if(ghost)ghost.visible=false;refreshHud();}
    if(e.code==='Space'){e.preventDefault();Snd.init();startWave();}
  });
}

/* ---------- 更新 ---------- */
function fire(tw,st,target){
  const t=TTYPES[tw.type];
  if(tw.type==='bolt'){ // 閃電連鎖（即時命中）
    let cur=target,from={x:tw.x,y:tw.y,h:4.8};
    const hitSet=new Set();
    for(let i=0;i<st.chain&&cur;i++){
      const th=ETYPES[cur.type].fly?5.5:ETYPES[cur.type].r;
      beam(from.x,from.y,from.h,cur.x,cur.y,th);
      damage(cur,st.dmg*Math.pow(0.72,i));
      hitSet.add(cur);from={x:cur.x,y:cur.y,h:th};
      let best=null,bd=11;
      enemies.forEach(e=>{if(!e.alive||hitSet.has(e))return;
        const d=Math.hypot(e.x-cur.x,e.y-cur.y);
        if(d<bd){bd=d;best=e;}});
      cur=best;
    }
    Snd.zap();return;
  }
  const p=projPool.find(o=>!o.active);if(!p)return;
  p.active=true;p.type=tw.type;p.x=tw.x;p.y=tw.y;p.h=4.6;
  p.target=target;p.tx=target.x;p.ty=target.y;
  p.th=ETYPES[target.type].fly?5.5:ETYPES[target.type].r*0.8;
  p.speed=t.pspeed;p.dmg=st.dmg;p.splash=st.splash;
  p.slow=st.slow;p.slowDur=st.slowDur;
  if(tw.type==='arrow')Snd.shoot();
  else if(tw.type==='cannon')Snd.boom();
  else if(tw.type==='ice')Snd.frost();
}
function update(dt){
  if(!active)return;
  applyCamera();
  if(msgTimer>0){msgTimer-=dt;if(msgTimer<=0&&hudEls.msg)hudEls.msg.style.opacity='0';}
  if(paused||phase==='ready'||phase==='over'){renderInstances();return;}
  const step=dt*speedMul;
  elapsed+=step;
  // 出怪
  if(phase==='wave'&&queue.length){
    spawnTimer-=step;
    if(spawnTimer<=0&&enemies.filter(e=>e.alive).length<MAXE){
      spawnEnemy(queue.shift());
      spawnTimer=Math.max(0.45,0.95-wave*0.05);
      refreshHud();
    }
  }
  // 敵人移動
  enemies.forEach(e=>{
    if(!e.alive)return;
    const t=ETYPES[e.type];
    if(elapsed>e.slowUntil)e.slowF=1;
    e.d+=t.speed*e.slowF*step;
    routePos(e.route,e.d,routeTmp);
    e.x=routeTmp.x;e.y=routeTmp.y;e.dx=routeTmp.dx;e.dy=routeTmp.dy;
    if(e.flash>0)e.flash-=step;
    if(e.d>=e.route.len-0.5){
      e.alive=false;leaked++;lives-=t.dmg;
      fx(e.x,e.y,0.4,0xef4444,6,0.6);Snd.hurt();
      msg(t.name+'衝進守點！生命 -'+t.dmg);
      refreshHud();
      if(lives<=0){lives=0;endGame(false);}
    }
  });
  enemies=enemies.filter(e=>e.alive);
  // 塔攻擊（打路徑進度最前者）
  towers.forEach(tw=>{
    const st=towerStats(tw);
    tw.cool-=step;
    let best=null;
    enemies.forEach(e=>{
      if(!e.alive)return;
      if(tw.type==='cannon'&&ETYPES[e.type].fly)return;
      if(Math.hypot(e.x-tw.x,e.y-tw.y)<=st.range&&(!best||e.d>best.d))best=e;
    });
    if(best){
      const ang=Math.atan2(-(best.x-tw.x),best.y-tw.y); // rotation.y 使前方(-sin,cos)對準敵人
      tw.top.rotation.y=ang;
      const spin=tw.top.getObjectByName('spin');
      if(spin)spin.rotation.y+=step*2.4;
      if(tw.cool<=0){tw.cool=1/st.rate;fire(tw,st,best);}
    }
  });
  // 彈道
  projPool.forEach(p=>{
    if(!p.active)return;
    if(p.target&&p.target.alive){p.tx=p.target.x;p.ty=p.target.y;
      p.th=ETYPES[p.target.type].fly?5.5:ETYPES[p.target.type].r*0.8;}
    const dx=p.tx-p.x,dy=p.ty-p.y,dh=p.th-p.h;
    const dist=Math.hypot(dx,dy,dh),move=p.speed*step;
    if(dist<=Math.max(move,0.7)){
      p.active=false;
      if(p.splash>0){
        fx(p.tx,p.ty,0.3,0xf97316,p.splash,0.45);Snd.boom();
        enemies.slice().forEach(e=>{
          if(e.alive&&!ETYPES[e.type].fly&&
             Math.hypot(e.x-p.tx,e.y-p.ty)<=p.splash+ETYPES[e.type].r)
            damage(e,p.dmg);});
      }else if(p.target&&p.target.alive){
        damage(p.target,p.dmg,p.slow||0,p.slowDur||0);
        fx(p.tx,p.ty,p.th,p.type==='ice'?0x7dd3fc:0xfde68a,1.6,0.25);
      }
    }else{
      p.x+=dx/dist*move;p.y+=dy/dist*move;p.h+=dh/dist*move;
    }
  });
  // 特效
  fxPool.forEach(f=>{if(!f.active)return;f.t+=step;
    const k=f.t/f.dur;
    if(k>=1){f.active=false;f.m.visible=false;return;}
    const r=0.4+f.maxR*k;f.m.scale.set(r,r,1);
    f.m.material.opacity=0.85*(1-k);});
  beamPool.forEach(b=>{if(!b.active)return;b.t+=step;
    b.line.material.opacity=Math.max(0,0.95-b.t*5);
    if(b.t>0.22){b.active=false;b.line.visible=false;}});
  // 波次結束判定
  if(phase==='wave'&&queue.length===0&&enemies.length===0&&lives>0)waveCleared();
  renderInstances();
}
function renderInstances(){
  if(!bodyIM)return;
  const n=Math.min(enemies.length,MAXE);
  for(let i=0;i<n;i++){
    const e=enemies[i],t=ETYPES[e.type];
    const hop=t.fly?5.5+Math.sin(elapsed*5+e.phase)*0.5:
      t.r*0.82+Math.abs(Math.sin(elapsed*6+e.phase))*t.r*0.45;
    const squash=1+Math.sin(elapsed*6+e.phase)*0.13;
    tmpQ.setFromEuler(tmpE.set(0,Math.atan2(e.dx,-e.dy),0));
    tmpM.compose(tmpV.copy(B(e.x,e.y,hop)),
      tmpQ,tmpS.set(t.r,t.r*(2-squash)*0.92,t.r));
    bodyIM.setMatrixAt(i,tmpM);
    bodyIM.setColorAt(i,e.flash>0?tmpC.setHex(0xffffff):
      (elapsed<e.slowUntil?tmpC.setHex(0x7dd3fc):tmpC.setHex(t.color)));
    // 眼睛（朝行進方向）
    const px=-e.dy,py=e.dx;
    for(let s=0;s<2;s++){const sg=s?1:-1;
      tmpM.compose(tmpV.copy(B(
        e.x+e.dx*t.r*0.82+px*sg*t.r*0.36,
        e.y+e.dy*t.r*0.82+py*sg*t.r*0.36,hop+t.r*0.22)),
        tmpQ,tmpS.set(1,1,1).multiplyScalar(t.r));
      eyeIM.setMatrixAt(i*2+s,tmpM);
      // 翅膀（只有飛行種顯示）
      const flap=t.fly?Math.sin(elapsed*22+e.phase)*0.5:0;
      tmpQ.setFromEuler(tmpE.set(0,Math.atan2(e.dx,-e.dy),sg*(0.5+flap)));
      tmpM.compose(tmpV.copy(B(
        e.x+px*sg*t.r*1.05,e.y+py*sg*t.r*1.05,hop+t.r*0.55)),
        tmpQ,t.fly?tmpS.set(t.r*0.95,t.r*0.12,t.r*0.5):tmpS.set(0,0,0));
      wingIM.setMatrixAt(i*2+s,tmpM);
    }
    // 血條（面向鏡頭）
    const frac=clamp(e.hp/e.maxHp,0,1),bw=Math.max(2.2,t.r*2.1);
    tmpQ.copy(camera.quaternion);
    tmpM.compose(tmpV.copy(B(e.x,e.y,hop+t.r+0.85)),tmpQ,tmpS.set(bw,0.3,1));
    hpBgIM.setMatrixAt(i,tmpM);
    tmpM.compose(tmpV.copy(B(e.x,e.y,hop+t.r+0.85)),tmpQ,tmpS.set(bw*frac,0.2,1));
    hpFgIM.setMatrixAt(i,tmpM);
  }
  bodyIM.count=n;eyeIM.count=n*2;wingIM.count=n*2;hpBgIM.count=n;hpFgIM.count=n;
  [bodyIM,eyeIM,wingIM,hpBgIM,hpFgIM].forEach(m=>{
    m.instanceMatrix.needsUpdate=true;});
  if(bodyIM.instanceColor)bodyIM.instanceColor.needsUpdate=true;
  let pc=0;
  projPool.forEach(p=>{if(!p.active||pc>=MAXP)return;
    tmpQ.identity();
    tmpM.compose(tmpV.copy(B(p.x,p.y,p.h)),tmpQ,
      tmpS.set(1,1,1).multiplyScalar(p.type==='cannon'?1.7:1));
    projIM.setMatrixAt(pc,tmpM);
    projIM.setColorAt(pc,tmpC.setHex(
      p.type==='cannon'?0x1f2937:p.type==='ice'?0x7dd3fc:0xfde68a));
    pc++;});
  projIM.count=pc;projIM.instanceMatrix.needsUpdate=true;
  if(projIM.instanceColor)projIM.instanceColor.needsUpdate=true;
}

/* ---------- 介面 ---------- */
function enter(c){
  if(active)return;
  if(window.ZombieMode&&ZombieMode.active)ZombieMode.exit();
  ensureStyle();
  ctx=c;scene=c.scene;camera=c.camera;renderer=c.renderer;
  active=true;phase='ready';paused=false;
  camera.fov=58;camera.updateProjectionMatrix();
  buildWorld();buildDom();L=makeListeners();bindInput();
  resetGame();phase='ready';showPanel('start');applyCamera();refreshHud();
}
function exit(){
  if(!active)return;
  active=false;paused=false;
  if(L)L.clear();L=null;
  if(root)root.remove();root=null;hudEls={};
  disposeGroup(group);group=null;
  towers=[];enemies=[];queue=[];projPool=[];fxPool=[];beamPool=[];
  bodyIM=eyeIM=wingIM=hpBgIM=hpFgIM=projIM=null;ghost=null;selTower=null;
  if(camera){camera.fov=58;camera.updateProjectionMatrix();}
  if(scene){scene.background=new THREE.Color(DEF_BG);
    scene.fog=new THREE.Fog(DEF_BG,420,1100);}
  ctx=null;
}
return{
  enter:enter,exit:exit,update:update,
  get active(){return active;},
  debug:{
    state(){return{mode:'tower',active:active,phase:phase,paused:paused,
      gold:gold,lives:lives,wave:wave,maxWave:MAXWAVE,kills:kills,leaked:leaked,
      alive:enemies.length,queued:queue.length,towers:towers.length};},
    start(){Snd.init();if(active)start();},
    forceWin(){if(!active)return;wave=MAXWAVE;queue=[];enemies=[];endGame(true);},
    forceLose(){if(!active)return;lives=0;endGame(false);}
  }
};
})();

/* =====================================================================
   模式 2：ZombieMode 夜晚殭屍生存
   第一人稱守夜：殭屍從各棟建築周邊湧向玩家，撐完 6 波到天亮勝利。
   桌面 pointer lock 滑鼠 + WASD + Shift 奔跑 + 左鍵射擊 + R 換彈 + V/右鍵近戰；
   手機左搖桿 + 拖曳看 + 射擊/近戰/換彈鈕。夜晚深藍背景+霧+手電筒+月光，
   天空隨進度逐漸變亮；exit 還原原背景/霧/fov，燈光只加自己的、不動原有。
   ===================================================================== */
const ZombieMode=(function(){
const MAXWAVE=6,MAXZ=40;
const SPAWNS=[ // 各棟建築周邊（Blender XY）
  [34,6],[104,-40],[-82,20],[-59,72],[-23,54],[-16,64],[-52,28],[59,-23],
  [18,-50],[58,-82],[3,68],[-82,66],[-44,47],[-107,15],[42,-16],[-70,10]];
const ZTYPES={
  normal:{hp:75, speed:2.25,r:0.55,dmg:10,scale:1,   skin:0x65a30d,shirt:0x475569},
  fast:  {hp:58, speed:4.0, r:0.5, dmg:8, scale:0.95,skin:0x84cc16,shirt:0xb45309},
  tank:  {hp:340,speed:1.55,r:0.8, dmg:22,scale:1.38,skin:0x3f6212,shirt:0x7f1d1d}
};
const SHIRT_COLORS=[0x475569,0x7c2d12,0x1e3a5f,0x4a044e,0x365314,0x713f12,0x500724];

let active=false,ctx=null,scene,camera,renderer,group=null,root=null,L=null;
let phase='ready'; // ready | playing | over
let paused=false,elapsed=0,lockWanted=false,intentionalUnlock=false;
let player={x:10,y:-26,yaw:0,pitch:0,hp:100,maxHp:100};
let ammo=12,magSize=12,reserve=84,reloading=0,fireCool=0,meleeCool=0,meleeAnim=0;
let wave=0,kills=0,queue=[],spawnTimer=0,waveTotal=0,waveKilled=0;
let zombies=[],drops=[],shake=0,hurtFlash=0,hitmark=0,groanTimer=3;
let gun=null,muzzle=null,muzzleLight=null,flashlight=null,moon=null,hemi=null;
let torsoIM,headIM,armIM,legIM;
let hudEls={},msgTimer=0;
const keys={};
const joy={x:0,y:0,id:null};
let lookTouch={id:null,x:0,y:0},firing=false;
const tmpV=new THREE.Vector3(),tmpM=new THREE.Matrix4(),tmpQ=new THREE.Quaternion(),
      tmpS=new THREE.Vector3(),tmpC=new THREE.Color(),tmpE=new THREE.Euler();
const collTmp=new THREE.Vector3();

function collide(pos,r){ // pos={x,y} Blender，就地推擠
  if(ctx&&ctx.collideWorld){
    collTmp.set(pos.x,0,-pos.y);ctx.collideWorld(collTmp,r);
    pos.x=collTmp.x;pos.y=-collTmp.z;
  }
  pos.x=clamp(pos.x,-124,124);pos.y=clamp(pos.y,-87,87);
}
function dawnFrac(){ // 天亮進度 0..1（波次＋本波清除比例）
  if(phase==='over'&&player.hp>0)return 1;
  const inWave=waveTotal?clamp(waveKilled/waveTotal,0,1):0;
  return clamp(((Math.max(wave,1)-1)+inWave)/MAXWAVE,0,1);
}
let lastSky=-1;
function applySky(){
  const t=dawnFrac();
  if(Math.abs(t-lastSky)<0.004&&phase!=='over')return;
  lastSky=t;
  const night=new THREE.Color(0x0a1424),dawn=new THREE.Color(0x8fb0cc);
  const col=night.lerp(dawn,Math.pow(t,1.4));
  scene.background=col;
  scene.fog=new THREE.Fog(col.getHex(),lerp(16,120,t),lerp(95,620,t));
  if(moon)moon.intensity=lerp(0.35,0.9,t);
  if(hemi)hemi.intensity=lerp(0.32,0.75,t);
  if(flashlight)flashlight.intensity=lerp(2.6,0.7,t);
  if(group){const stars=group.getObjectByName('stars');
    if(stars)stars.material.opacity=0.85*(1-t);}
}
function buildWorld(){
  group=new THREE.Group();scene.add(group);
  // 自己的燈光（不動原有燈光）：月光＋夜空環境光＋手電筒
  hemi=new THREE.HemisphereLight(0x33415e,0x1a2016,0.32);group.add(hemi);
  moon=new THREE.DirectionalLight(0xaac4e8,0.35);
  moon.position.set(-120,180,-80);group.add(moon);
  flashlight=new THREE.SpotLight(0xfff3d6,2.6,85,0.46,0.45,1.2);
  group.add(flashlight);group.add(flashlight.target);
  // 月亮本體
  const moonBall=new THREE.Mesh(new THREE.SphereGeometry(14,20,14),
    new THREE.MeshBasicMaterial({color:0xe8eef7,fog:false}));
  moonBall.position.copy(B(-260,420,230));group.add(moonBall);
  // 星星（Points，一次 draw call）
  const starGeo=new THREE.BufferGeometry();
  const sp=new Float32Array(420*3);
  for(let i=0;i<420;i++){
    const a=rand(0,Math.PI*2),e=rand(0.18,1.45),r=900;
    sp[i*3]=Math.cos(a)*Math.cos(e)*r;
    sp[i*3+1]=Math.sin(e)*r;
    sp[i*3+2]=Math.sin(a)*Math.cos(e)*r;
  }
  starGeo.setAttribute('position',new THREE.BufferAttribute(sp,3));
  const stars=new THREE.Points(starGeo,new THREE.PointsMaterial({
    color:0xcfe0f5,size:2.2,sizeAttenuation:false,fog:false,transparent:true,opacity:0.85}));
  stars.name='stars';group.add(stars);

  // 殭屍池化：軀幹/頭/手臂/腿 InstancedMesh（程序人形，搖晃行走）
  torsoIM=new THREE.InstancedMesh(new THREE.BoxGeometry(0.62,0.78,0.34),
    new THREE.MeshStandardMaterial({roughness:0.85}),MAXZ);
  headIM=new THREE.InstancedMesh(new THREE.BoxGeometry(0.4,0.44,0.4),
    new THREE.MeshStandardMaterial({roughness:0.8}),MAXZ);
  armIM=new THREE.InstancedMesh(new THREE.BoxGeometry(0.17,0.72,0.17),
    new THREE.MeshStandardMaterial({roughness:0.85}),MAXZ*2);
  legIM=new THREE.InstancedMesh(new THREE.BoxGeometry(0.22,0.82,0.22),
    new THREE.MeshStandardMaterial({color:0x2f3742,roughness:0.9}),MAXZ*2);
  [torsoIM,headIM,armIM,legIM].forEach(m=>{
    m.count=0;m.frustumCulled=false;
    m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);group.add(m);});
  for(let i=0;i<MAXZ;i++){
    torsoIM.setColorAt(i,tmpC.setHex(0x475569));
    headIM.setColorAt(i,tmpC.setHex(0x65a30d));
    armIM.setColorAt(i*2,tmpC.setHex(0x65a30d));
    armIM.setColorAt(i*2+1,tmpC.setHex(0x65a30d));
  }
  // 槍枝 viewmodel（每幀跟隨鏡頭）
  gun=new THREE.Group();
  const gunMat=new THREE.MeshStandardMaterial({color:0x1f2937,roughness:0.35,metalness:0.55});
  const gripMat=new THREE.MeshStandardMaterial({color:0x78350f,roughness:0.7});
  const body=new THREE.Mesh(new THREE.BoxGeometry(0.07,0.13,0.52),gunMat);gun.add(body);
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.025,0.025,0.34,10),gunMat);
  barrel.rotation.x=Math.PI/2;barrel.position.set(0,0.035,-0.4);gun.add(barrel);
  const grip=new THREE.Mesh(new THREE.BoxGeometry(0.06,0.2,0.09),gripMat);
  grip.position.set(0,-0.14,0.14);grip.rotation.x=0.35;gun.add(grip);
  const mag=new THREE.Mesh(new THREE.BoxGeometry(0.055,0.2,0.08),gunMat);
  mag.position.set(0,-0.15,-0.05);mag.rotation.x=-0.15;gun.add(mag);
  const sight=new THREE.Mesh(new THREE.BoxGeometry(0.02,0.06,0.02),
    new THREE.MeshBasicMaterial({color:0xfacc15}));
  sight.position.set(0,0.1,-0.3);gun.add(sight);
  muzzle=new THREE.Mesh(new THREE.ConeGeometry(0.09,0.3,8),
    new THREE.MeshBasicMaterial({color:0xfbbf24,transparent:true,opacity:0}));
  muzzle.rotation.x=-Math.PI/2;muzzle.position.set(0,0.035,-0.68);gun.add(muzzle);
  muzzleLight=new THREE.PointLight(0xffc266,0,16,1.6);
  muzzleLight.position.set(0,0.1,-0.8);gun.add(muzzleLight);
  group.add(gun);
}
function makeDrop(x,y,kind){
  const g=new THREE.Group();
  if(kind==='med'){
    const box=new THREE.Mesh(new THREE.BoxGeometry(0.62,0.34,0.62),
      new THREE.MeshStandardMaterial({color:0xf8fafc,roughness:0.5}));
    g.add(box);
    const cm=new THREE.MeshBasicMaterial({color:0xdc2626});
    const c1=new THREE.Mesh(new THREE.BoxGeometry(0.4,0.36,0.14),cm);g.add(c1);
    const c2=new THREE.Mesh(new THREE.BoxGeometry(0.14,0.36,0.4),cm);g.add(c2);
  }else{
    const box=new THREE.Mesh(new THREE.BoxGeometry(0.66,0.36,0.46),
      new THREE.MeshStandardMaterial({color:0x4d5b2f,roughness:0.7}));
    g.add(box);
    const lid=new THREE.Mesh(new THREE.BoxGeometry(0.7,0.1,0.5),
      new THREE.MeshStandardMaterial({color:0xf59e0b,roughness:0.5}));
    lid.position.y=0.22;g.add(lid);
  }
  const ring=new THREE.Mesh(new THREE.RingGeometry(0.55,0.72,24),
    new THREE.MeshBasicMaterial({color:kind==='med'?0x4ade80:0xfacc15,
      transparent:true,opacity:0.8,side:THREE.DoubleSide,depthWrite:false}));
  ring.rotation.x=-Math.PI/2;ring.position.y=-0.42;g.add(ring);
  g.position.copy(B(x,y,0.55));group.add(g);
  drops.push({x:x,y:y,kind:kind,g:g,t:0});
}

/* ---------- 波次 ---------- */
function buildWave(w){
  const q=[],n=7+w*4;
  for(let i=0;i<n;i++){
    let type='normal';const r=Math.random();
    if(w>=3&&r<0.32)type='fast';
    if(w>=4&&r>=0.32&&r<0.46)type='tank';
    if(w>=5&&r>=0.46&&r<0.60)type='fast';
    q.push(type);
  }
  if(w===6)q.push('tank','tank','fast','fast');
  return q;
}
function spawnZombie(type){
  const t=ZTYPES[type];
  let sx=0,sy=0,best=-1;
  for(let i=0;i<8;i++){ // 挑離玩家夠遠的建築周邊
    const s=SPAWNS[Math.floor(Math.random()*SPAWNS.length)];
    const x=s[0]+rand(-7,7),y=s[1]+rand(-7,7);
    const d=Math.hypot(x-player.x,y-player.y);
    if(d>best){best=d;sx=x;sy=y;}
    if(d>34)break;
  }
  const hpMul=1+(wave-1)*0.22;
  const z={type:type,x:sx,y:sy,hp:t.hp*hpMul,maxHp:t.hp*hpMul,
    phase:rand(0,Math.PI*2),flash:0,attackCool:rand(0,0.4),dead:0,alive:true,
    shirt:SHIRT_COLORS[Math.floor(Math.random()*SHIRT_COLORS.length)],
    kx:0,ky:0};
  collide(z,t.r);
  zombies.push(z);
}
function startWave(w){
  wave=w;queue=buildWave(w);waveTotal=queue.length;waveKilled=0;
  spawnTimer=0.5;
  msg(w===1?'夜幕降臨，殭屍來了！守到天亮（6 波）':
    '第 '+w+' 波'+(w===MAXWAVE?'——最後一波，天快亮了！':''));
  Snd.wave();refreshHud();
}
function damageZombie(z,dmg,kx,ky){
  if(!z.alive)return;
  z.hp-=dmg;z.flash=0.1;hitmark=0.14;
  if(kx){z.kx+=kx;z.ky+=ky;}
  if(z.hp<=0){
    z.alive=false;z.dead=0.0001;kills++;waveKilled++;
    Snd.pop();
    if(Math.random()<0.24)makeDrop(z.x,z.y,Math.random()<0.45?'med':'ammo');
    refreshHud();
  }
}
function endGame(win){
  phase='over';paused=false;firing=false;
  intentionalUnlock=true;
  if(document.pointerLockElement)document.exitPointerLock();
  hidePanel('pause');
  if(win){applySky();Snd.win();}else Snd.lose();
  showEnd(win);refreshHud();
}

/* ---------- DOM ---------- */
function msg(t){
  if(!hudEls.msg)return;
  hudEls.msg.textContent=t;hudEls.msg.style.opacity='1';msgTimer=3;
}
let hudCache='';
function refreshHud(){
  if(!root)return;
  const remain0=zombies.filter(z=>z.alive).length+queue.length;
  const key=[Math.ceil(player.hp),ammo,reserve,reloading>0,wave,remain0,
    Math.round(dawnFrac()*100)].join('|');
  if(key===hudCache)return;hudCache=key;
  const hpFrac=clamp(player.hp/player.maxHp,0,1);
  hudEls.hp.innerHTML='體力 <span class="df-bar"><i style="width:'+
    Math.round(hpFrac*100)+'%;background:'+(hpFrac>0.35?'#22c55e':'#ef4444')+'"></i></span> '+
    Math.ceil(Math.max(0,player.hp));
  hudEls.ammo.innerHTML='彈藥 <b>'+ammo+'</b> / '+reserve+
    (reloading>0?'（換彈中）':ammo===0?'（按 R 換彈）':'');
  hudEls.wave.innerHTML='波次 <b>'+wave+' / '+MAXWAVE+'</b>';
  const remain=zombies.filter(z=>z.alive).length+queue.length;
  hudEls.remain.innerHTML='剩餘殭屍 <b>'+remain+'</b>';
  hudEls.dawn.innerHTML='天亮進度 <span class="df-bar"><i style="width:'+
    Math.round(dawnFrac()*100)+'%;background:#fbbf24"></i></span>';
}
function hidePanel(k){if(hudEls[k])hudEls[k].style.display='none';}
function showPanel(k){if(hudEls[k])hudEls[k].style.display='flex';}
function buildDom(){
  root=el('div','df-root',null,document.body);
  const hud=el('div','df-hud',null,root);
  hudEls.hp=el('span','df-chip',null,hud);
  hudEls.ammo=el('span','df-chip',null,hud);
  hudEls.wave=el('span','df-chip',null,hud);
  hudEls.remain=el('span','df-chip',null,hud);
  hudEls.dawn=el('span','df-chip',null,hud);
  hudEls.msg=el('div','df-msg','',root);
  hudEls.cross=el('div','df-cross',null,root);
  hudEls.hit=el('div','df-hit',null,root);
  hudEls.flash=el('div','df-flash',null,root);
  if(IS_TOUCH){
    hudEls.joy=el('div','df-joy',null,root);
    hudEls.knob=el('div','df-joyknob',null,hudEls.joy);
    hudEls.btnFire=el('button','df-tbtn','射擊',root);
    hudEls.btnFire.style.cssText='right:24px;bottom:104px;width:88px;height:88px';
    hudEls.btnMelee=el('button','df-tbtn','近戰',root);
    hudEls.btnMelee.style.cssText='right:126px;bottom:76px';
    hudEls.btnReload=el('button','df-tbtn','換彈',root);
    hudEls.btnReload.style.cssText='right:36px;bottom:208px;width:62px;height:62px';
    hudEls.btnPause=el('button','df-tbtn','暫停',root);
    hudEls.btnPause.style.cssText='right:16px;top:118px;width:56px;height:56px;font-size:13px';
  }
  // 開始面板
  hudEls.start=el('div','df-panel',null,root);
  const c1=el('div','df-card',null,hudEls.start);
  el('h2',null,'夜晚殭屍生存',c1);
  el('p',null,'夜幕降臨光華國中，殭屍從各棟建築周邊湧出。拿著手電筒和步槍，撐完 <b>6 波</b>到天亮就勝利；體力歸零就倒下。殭屍倒下可能掉<b>醫療包</b>（回復體力）或<b>彈藥箱</b>，走過去撿。後期會有跑者與坦克殭屍，瞄準頭部傷害更高。',c1);
  el('p',null,IS_TOUCH?'操作：左搖桿移動（推到底奔跑）、拖曳右半屏看方向、按住「射擊」開火、「近戰」揮擊、「換彈」補彈。':
    '操作：滑鼠看方向（點開始後鎖定滑鼠）、WASD 移動、Shift 奔跑、左鍵射擊、R 換彈、V 或右鍵近戰、Esc 或 P 暫停。',c1);
  const sb=el('button','df-btn','開始守夜',c1);
  sb.onclick=()=>{Snd.init();Snd.click();start();lockPointer();};
  const qb=el('button','df-btn df-btn2','回走入模式',c1);
  qb.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};
  // 暫停面板
  hudEls.pause=el('div','df-panel',null,root);hudEls.pause.style.display='none';
  const c2=el('div','df-card',null,hudEls.pause);
  el('h2',null,'暫停',c2);
  const rb=el('button','df-btn','繼續',c2);
  rb.onclick=()=>{setPaused(false);lockPointer();};
  const rsb=el('button','df-btn df-btn2','重新開始',c2);
  rsb.onclick=()=>{Snd.init();resetGame();start();lockPointer();};
  const lb=el('button','df-btn df-btn2','離開（回走入）',c2);
  lb.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};
  // 結束面板
  hudEls.end=el('div','df-panel',null,root);hudEls.end.style.display='none';
  hudEls.endCard=el('div','df-card',null,hudEls.end);
}
function showEnd(win){
  const c=hudEls.endCard;c.innerHTML='';
  el('h2',null,win?'天亮了，你活下來了！':'你倒在了夜裡…',c);
  el('p','df-c',win?'六波殭屍全數擊退，晨光照進光華國中。':'殭屍攻陷了校園，天亮之前再試一次。',c);
  el('p','df-c','擊殺殭屍 <b>'+kills+'</b>｜到達波次 <b>'+wave+' / '+MAXWAVE+
    '</b>｜剩餘體力 <b>'+Math.ceil(Math.max(0,player.hp))+'</b>',c);
  const again=el('button','df-btn','再玩一次',c);
  again.onclick=()=>{Snd.init();resetGame();start();lockPointer();};
  const back=el('button','df-btn df-btn2','回走入模式',c);
  back.onclick=()=>{if(ctx&&ctx.setMode)ctx.setMode('walk');};
  showPanel('end');
}
function setPaused(p){
  if(phase!=='playing')return;
  paused=p;firing=false;
  if(p)showPanel('pause');else hidePanel('pause');
}
function resetGame(){
  zombies=[];drops.forEach(d=>{group.remove(d.g);disposeGroup(d.g);});drops=[];
  queue=[];wave=0;kills=0;waveTotal=0;waveKilled=0;elapsed=0;
  player={x:10,y:-26,yaw:0,pitch:0,hp:100,maxHp:100};
  ammo=magSize;reserve=84;reloading=0;fireCool=0;meleeCool=0;meleeAnim=0;
  shake=0;hurtFlash=0;phase='playing';paused=false;firing=false;
  lastSky=-1;hudCache='';
  hidePanel('end');hidePanel('pause');applySky();refreshHud();
}
function start(){
  hidePanel('start');hidePanel('end');hidePanel('pause');
  if(phase!=='playing')resetGame();
  paused=false;
  if(wave===0)startWave(1);
  refreshHud();
}
function lockPointer(){
  if(IS_TOUCH||!renderer)return;
  lockWanted=true;intentionalUnlock=false;
  try{
    const p=renderer.domElement.requestPointerLock();
    if(p&&p.catch)p.catch(()=>{});
  }catch(e){}
}

/* ---------- 戰鬥 ---------- */
function shoot(){
  if(phase!=='playing'||paused||reloading>0||fireCool>0)return;
  if(ammo<=0){Snd.click();msg('沒子彈了，按 R 換彈');fireCool=0.3;return;}
  ammo--;fireCool=0.16;Snd.gun();
  shake=Math.min(shake+0.35,0.7);
  if(muzzle){muzzle.material.opacity=0.95;muzzle.scale.setScalar(rand(0.8,1.3));}
  if(muzzleLight)muzzleLight.intensity=2.2;
  player.pitch=clamp(player.pitch+0.008,-1.35,1.35);
  // hitscan：射線與殭屍身體球體求交，取最近者；高處命中算爆頭
  const dir=new THREE.Vector3();camera.getWorldDirection(dir);
  const origin=camera.position.clone();
  let best=null,bestT=1e9,bestHead=false;
  zombies.forEach(z=>{
    if(!z.alive)return;
    const t=ZTYPES[z.type];
    const center=B(z.x,z.y,1.05*t.scale);
    const toC=center.clone().sub(origin);
    const along=toC.dot(dir);
    if(along<0||along>90)return;
    const closest=origin.clone().addScaledVector(dir,along);
    const d=closest.distanceTo(center);
    if(d<0.62*t.scale&&along<bestT){
      best=z;bestT=along;bestHead=closest.y>1.5*t.scale;
    }
  });
  if(best){
    const dmg=bestHead?80:36;
    damageZombie(best,dmg,
      dir.x*1.6,-dir.z*1.6);
    if(bestHead)msg('爆頭！');
  }
  if(ammo===0&&reserve>0)startReload();
  refreshHud();
}
function startReload(){
  if(reloading>0||ammo>=magSize||reserve<=0)return;
  reloading=1.15;Snd.reload();refreshHud();
}
function melee(){
  if(phase!=='playing'||paused||meleeCool>0)return;
  meleeCool=0.55;meleeAnim=1;Snd.melee();
  const fx=-Math.sin(player.yaw),fy=Math.cos(player.yaw); // Blender 前方
  let hitAny=false;
  zombies.forEach(z=>{
    if(!z.alive)return;
    const dx=z.x-player.x,dy=z.y-player.y,d=Math.hypot(dx,dy);
    if(d<2.9&&(dx*fx+dy*fy)/(d||1)>0.35){
      damageZombie(z,60,dx/(d||1)*4.5,dy/(d||1)*4.5);hitAny=true;
    }
  });
  if(hitAny)Snd.pop();
}

/* ---------- 輸入 ---------- */
function bindInput(){
  const cv=renderer.domElement;
  L.on(window,'keydown',e=>{
    if(!active)return;
    keys[e.code]=true;
    if(e.code==='Escape'||e.code==='KeyP'){
      if(phase==='playing'){
        if(paused){setPaused(false);lockPointer();}
        else{intentionalUnlock=true;
          if(document.pointerLockElement)document.exitPointerLock();
          setPaused(true);}
      }
    }
    if(e.code==='KeyR')startReload();
    if(e.code==='KeyV')melee();
  });
  L.on(window,'keyup',e=>{keys[e.code]=false;});
  L.on(document,'pointerlockchange',()=>{
    if(!active)return;
    if(!document.pointerLockElement&&lockWanted&&!intentionalUnlock&&
       phase==='playing'&&!paused){
      setPaused(true); // pointer lock 下按 Esc 會離開鎖定 -> 自動暫停
    }
    if(document.pointerLockElement)intentionalUnlock=false;
  });
  L.on(document,'mousemove',e=>{
    if(!active||paused||phase!=='playing')return;
    if(document.pointerLockElement!==cv)return;
    player.yaw-=e.movementX*0.0021;
    player.pitch=clamp(player.pitch-e.movementY*0.0021,-1.35,1.35);
  });
  L.on(cv,'mousedown',e=>{
    Snd.init();
    if(phase!=='playing'||paused)return;
    if(!IS_TOUCH&&document.pointerLockElement!==cv){lockPointer();return;}
    if(e.button===0)firing=true;
    if(e.button===2)melee();
  });
  L.on(window,'mouseup',e=>{if(e.button===0)firing=false;});
  L.on(cv,'contextmenu',e=>e.preventDefault());
  if(IS_TOUCH){
    const joyEl=hudEls.joy;
    const joyMove=e=>{
      const r=joyEl.getBoundingClientRect();
      let dx=(e.clientX-(r.left+r.width/2))/(r.width/2);
      let dy=(e.clientY-(r.top+r.height/2))/(r.height/2);
      const m=Math.hypot(dx,dy);
      if(m>1){dx/=m;dy/=m;}
      joy.x=dx;joy.y=dy;
      hudEls.knob.style.transform='translate(calc(-50% + '+(dx*38)+'px),calc(-50% + '+(dy*38)+'px))';
    };
    L.on(joyEl,'pointerdown',e=>{Snd.init();joy.id=e.pointerId;
      joyEl.setPointerCapture(e.pointerId);joyMove(e);e.preventDefault();});
    L.on(joyEl,'pointermove',e=>{if(e.pointerId===joy.id)joyMove(e);});
    const joyEnd=e=>{if(e.pointerId!==joy.id)return;joy.id=null;joy.x=joy.y=0;
      hudEls.knob.style.transform='translate(-50%,-50%)';};
    L.on(joyEl,'pointerup',joyEnd);L.on(joyEl,'pointercancel',joyEnd);
    // 右半屏拖曳看方向（畫布上的觸控）
    L.on(cv,'pointerdown',e=>{
      Snd.init();
      if(e.pointerType!=='touch')return;
      if(lookTouch.id===null&&e.clientX>innerWidth*0.35)
        lookTouch={id:e.pointerId,x:e.clientX,y:e.clientY};
    });
    L.on(cv,'pointermove',e=>{
      if(e.pointerId!==lookTouch.id||paused||phase!=='playing')return;
      player.yaw-=(e.clientX-lookTouch.x)*0.0045;
      player.pitch=clamp(player.pitch-(e.clientY-lookTouch.y)*0.0045,-1.35,1.35);
      lookTouch.x=e.clientX;lookTouch.y=e.clientY;
    });
    const lookEnd=e=>{if(e.pointerId===lookTouch.id)lookTouch.id=null;};
    L.on(cv,'pointerup',lookEnd);L.on(cv,'pointercancel',lookEnd);
    const hold=(btn,on,off)=>{
      L.on(btn,'pointerdown',e=>{Snd.init();e.preventDefault();on();});
      L.on(btn,'pointerup',off);L.on(btn,'pointercancel',off);
      L.on(btn,'pointerleave',off);
    };
    hold(hudEls.btnFire,()=>{firing=true;},()=>{firing=false;});
    hold(hudEls.btnMelee,()=>melee(),()=>{});
    hold(hudEls.btnReload,()=>startReload(),()=>{});
    hold(hudEls.btnPause,()=>setPaused(true),()=>{});
  }
}

/* ---------- 更新 ---------- */
function update(dt){
  if(!active)return;
  dt=Math.min(dt,0.05);
  if(msgTimer>0){msgTimer-=dt;if(msgTimer<=0&&hudEls.msg)hudEls.msg.style.opacity='0';}
  if(hurtFlash>0){hurtFlash=Math.max(0,hurtFlash-dt*1.6);
    if(hudEls.flash)hudEls.flash.style.opacity=String(hurtFlash);}
  if(hitmark>0){hitmark-=dt;
    if(hudEls.hit)hudEls.hit.style.opacity=hitmark>0?'1':'0';}
  const playing=phase==='playing'&&!paused;
  if(playing){
    elapsed+=dt;
    // 移動（WASD/搖桿，Shift 或搖桿推到底奔跑）
    let mx=0,my=0;
    if(keys.KeyW||keys.ArrowUp)my+=1;
    if(keys.KeyS||keys.ArrowDown)my-=1;
    if(keys.KeyA||keys.ArrowLeft)mx-=1;
    if(keys.KeyD||keys.ArrowRight)mx+=1;
    if(joy.id!==null){mx+=joy.x;my+=-joy.y;}
    const mLen=Math.hypot(mx,my);
    const sprint=keys.ShiftLeft||keys.ShiftRight||mLen>0.92;
    if(mLen>0.05){
      const sp=(sprint?7.4:4.6)*Math.min(mLen,1);
      const fx=-Math.sin(player.yaw),fy=Math.cos(player.yaw);
      const rx=Math.cos(player.yaw),ry=Math.sin(player.yaw);
      const vx=(fx*my+rx*mx)/(mLen||1)*sp,vy=(fy*my+ry*mx)/(mLen||1)*sp;
      const steps=Math.max(1,Math.ceil(Math.hypot(vx,vy)*dt/0.18));
      for(let i=0;i<steps;i++){
        player.x+=vx*dt/steps;player.y+=vy*dt/steps;
        collide(player,0.55);
      }
    }
    // 射擊/換彈/近戰冷卻
    fireCool-=dt;meleeCool-=dt;
    if(meleeAnim>0)meleeAnim=Math.max(0,meleeAnim-dt*3.2);
    if(firing)shoot();
    if(reloading>0){reloading-=dt;
      if(reloading<=0){
        const take=Math.min(magSize-ammo,reserve);
        ammo+=take;reserve-=take;refreshHud();
      }}
    // 出怪
    if(queue.length){
      spawnTimer-=dt;
      if(spawnTimer<=0&&zombies.filter(z=>z.alive).length<MAXZ){
        spawnZombie(queue.shift());
        spawnTimer=Math.max(0.55,1.5-wave*0.14);
        refreshHud();
      }
    }
    // 殭屍 AI：直線追玩家＋彼此分離＋建築推擠
    groanTimer-=dt;
    if(groanTimer<=0){groanTimer=rand(2.5,6);
      if(zombies.some(z=>z.alive))Snd.groan();}
    zombies.forEach(z=>{
      if(z.flash>0)z.flash-=dt;
      if(!z.alive){z.dead+=dt;return;}
      const t=ZTYPES[z.type];
      const dx=player.x-z.x,dy=player.y-z.y,d=Math.hypot(dx,dy)||1;
      let vx=dx/d*t.speed+z.kx,vy=dy/d*t.speed+z.ky;
      z.kx*=Math.pow(0.001,dt);z.ky*=Math.pow(0.001,dt); // 擊退衰減
      zombies.forEach(o=>{
        if(o===z||!o.alive)return;
        const ox=z.x-o.x,oy=z.y-o.y,od=Math.hypot(ox,oy);
        const min=(t.r+ZTYPES[o.type].r)*1.15;
        if(od>0.01&&od<min){vx+=ox/od*(min-od)*2.2;vy+=oy/od*(min-od)*2.2;}
      });
      if(d>1.55){
        z.x+=vx*dt;z.y+=vy*dt;collide(z,t.r);
      }else{ // 攻擊玩家
        z.attackCool-=dt;
        if(z.attackCool<=0){
          z.attackCool=0.95;
          player.hp-=t.dmg;hurtFlash=0.9;shake=Math.min(shake+0.6,1);
          Snd.hurt();refreshHud();
          if(player.hp<=0){player.hp=0;endGame(false);}
        }
      }
    });
    zombies=zombies.filter(z=>z.alive||z.dead<1.4);
    // 掉落物撿拾
    drops=drops.filter(d=>{
      d.t+=dt;d.g.rotation.y+=dt*2.2;
      d.g.position.y=0.55+Math.sin(elapsed*3+d.x)*0.14;
      if(Math.hypot(d.x-player.x,d.y-player.y)<1.9){
        if(d.kind==='med'){player.hp=Math.min(player.maxHp,player.hp+38);
          msg('醫療包：體力 +38');}
        else{reserve+=36;msg('彈藥箱：備彈 +36');}
        Snd.pickup();group.remove(d.g);disposeGroup(d.g);
        refreshHud();return false;
      }
      if(d.t>28){group.remove(d.g);disposeGroup(d.g);return false;}
      return true;
    });
    // 波次結束 -> 下一波或天亮勝利
    if(phase==='playing'&&queue.length===0&&
       !zombies.some(z=>z.alive)&&player.hp>0){
      if(wave>=MAXWAVE)endGame(true);
      else{player.hp=Math.min(player.maxHp,player.hp+12);
        reserve+=24;msg('守住第 '+wave+' 波！體力 +12、備彈 +24');
        startWave(wave+1);}
    }
    applySky();refreshHud();
  }
  // 鏡頭（第一人稱）＋震動
  shake=Math.max(0,shake-dt*3.4);
  const bob=(playing&&(keys.KeyW||keys.KeyA||keys.KeyS||keys.KeyD||joy.id!==null))?
    Math.sin(elapsed*9)*0.045:0;
  camera.position.copy(B(player.x,player.y,1.68+bob));
  camera.rotation.order='YXZ';
  camera.rotation.y=player.yaw+rand(-1,1)*shake*0.012;
  camera.rotation.x=player.pitch+rand(-1,1)*shake*0.012;
  camera.rotation.z=Math.sin(elapsed*1.3)*0.002;
  // 手電筒跟隨鏡頭
  if(flashlight){
    flashlight.position.copy(camera.position);
    const dir=new THREE.Vector3();camera.getWorldDirection(dir);
    flashlight.target.position.copy(camera.position).addScaledVector(dir,30);
  }
  // 槍枝跟隨＋後座/近戰揮擊
  if(gun){
    gun.position.copy(camera.position);
    gun.quaternion.copy(camera.quaternion);
    const swing=Math.sin(meleeAnim*Math.PI);
    gun.translateX(0.24-swing*0.3);
    gun.translateY(-0.22+swing*0.12-(reloading>0?0.07:0));
    gun.translateZ(-0.45+Math.max(0,fireCool)*0.35);
    gun.rotateY(swing*1.1);
    gun.rotateX(-swing*0.5);
    gun.visible=phase!=='ready';
  }
  if(muzzle&&muzzle.material.opacity>0)
    muzzle.material.opacity=Math.max(0,muzzle.material.opacity-dt*14);
  if(muzzleLight&&muzzleLight.intensity>0)
    muzzleLight.intensity=Math.max(0,muzzleLight.intensity-dt*26);
  renderZombies();
}
function partMatrix(iMesh,idx,x,y,h,yaw,tiltZ,tiltX,sx,sy,sz){
  tmpQ.setFromEuler(tmpE.set(tiltX||0,yaw,tiltZ||0,'YXZ'));
  tmpM.compose(tmpV.copy(B(x,y,h)),tmpQ,tmpS.set(sx,sy,sz));
  iMesh.setMatrixAt(idx,tmpM);
}
function renderZombies(){
  if(!torsoIM)return;
  const n=Math.min(zombies.length,MAXZ);
  for(let i=0;i<n;i++){
    const z=zombies[i],t=ZTYPES[z.type],s=t.scale;
    const dx=player.x-z.x,dy=player.y-z.y;
    const yaw=Math.atan2(-dx,dy); // 面向玩家（three rotation.y）
    const walk=z.alive?Math.sin(elapsed*(t.speed*2.6)+z.phase):0;
    const sway=z.alive?Math.sin(elapsed*2.1+z.phase)*0.09:0;
    const fall=z.alive?0:clamp(z.dead*2.4,0,1); // 倒地
    const baseH=(1-fall)*1.18*s+fall*0.32;
    const tiltX=fall*Math.PI/2*0.92+(z.alive?0.1:0);
    const flash=z.flash>0;
    partMatrix(torsoIM,i,z.x,z.y,baseH,yaw,sway,tiltX,s,s,s);
    torsoIM.setColorAt(i,flash?tmpC.setHex(0xffffff):tmpC.setHex(z.shirt));
    // 頭（倒地時往後倒）
    const hy=z.y-Math.cos(yaw)*0,headOff=fall*0.75*s;
    partMatrix(headIM,i,
      z.x-Math.sin(yaw)*0+ (dx/(Math.hypot(dx,dy)||1))*-headOff,
      hy+(dy/(Math.hypot(dx,dy)||1))*-headOff,
      baseH+(1-fall)*0.62*s+fall*0.05,yaw,sway*1.6,tiltX,s,s,s);
    headIM.setColorAt(i,flash?tmpC.setHex(0xffffff):tmpC.setHex(t.skin));
    // 手臂前伸搖晃、腿交替跨步（相對朝向的左右偏移）
    const rx=Math.cos(yaw),ry=Math.sin(yaw); // Blender 右向量近似
    for(let side=0;side<2;side++){
      const sg=side?1:-1;
      const ax=z.x+rx*sg*0.42*s,ay=z.y+ry*sg*0.42*s;
      const armSwing=z.alive?Math.sin(elapsed*2.6+z.phase+sg)*0.16:0;
      partMatrix(armIM,i*2+side,ax,ay,baseH+0.12*s,yaw,sg*0.14+sway,
        tiltX-1.25+armSwing,s,s,s); // 手臂朝前伸（殭屍式）
      armIM.setColorAt(i*2+side,flash?tmpC.setHex(0xffffff):tmpC.setHex(t.skin));
      const lx=z.x+rx*sg*0.18*s,ly=z.y+ry*sg*0.18*s;
      partMatrix(legIM,i*2+side,lx,ly,(1-fall)*0.42*s+fall*0.2,yaw,0,
        tiltX+(z.alive?walk*sg*0.55:0),s,s,s);
    }
  }
  torsoIM.count=n;headIM.count=n;armIM.count=n*2;legIM.count=n*2;
  [torsoIM,headIM,armIM,legIM].forEach(m=>{
    m.instanceMatrix.needsUpdate=true;
    if(m.instanceColor)m.instanceColor.needsUpdate=true;});
}

/* ---------- 介面 ---------- */
function enter(c){
  if(active)return;
  if(window.TowerMode&&TowerMode.active)TowerMode.exit();
  ensureStyle();
  ctx=c;scene=c.scene;camera=c.camera;renderer=c.renderer;
  active=true;phase='ready';paused=false;lockWanted=false;intentionalUnlock=false;
  camera.fov=68;camera.updateProjectionMatrix();
  buildWorld();buildDom();L=makeListeners();bindInput();
  player={x:10,y:-26,yaw:0,pitch:0,hp:100,maxHp:100};
  wave=0;kills=0;queue=[];zombies=[];drops=[];
  ammo=magSize;reserve=84;lastSky=-1;hudCache='';
  applySky();showPanel('start');refreshHud();update(0);
}
function exit(){
  if(!active)return;
  active=false;paused=false;firing=false;lockWanted=false;
  intentionalUnlock=true;
  if(document.pointerLockElement)document.exitPointerLock();
  Object.keys(keys).forEach(k=>keys[k]=false);
  joy.id=null;joy.x=joy.y=0;lookTouch.id=null;
  if(L)L.clear();L=null;
  if(root)root.remove();root=null;hudEls={};
  disposeGroup(group);group=null;
  zombies=[];drops=[];queue=[];
  gun=muzzle=muzzleLight=flashlight=moon=hemi=null;
  torsoIM=headIM=armIM=legIM=null;
  if(camera){camera.fov=58;camera.updateProjectionMatrix();
    camera.rotation.set(0,0,0);}
  if(scene){scene.background=new THREE.Color(DEF_BG);
    scene.fog=new THREE.Fog(DEF_BG,420,1100);}
  ctx=null;
}
return{
  enter:enter,exit:exit,update:update,
  get active(){return active;},
  debug:{
    state(){return{mode:'zombie',active:active,phase:phase,paused:paused,
      hp:Math.ceil(player.hp),ammo:ammo,reserve:reserve,wave:wave,
      maxWave:MAXWAVE,kills:kills,
      alive:zombies.filter(z=>z.alive).length,queued:queue.length,
      dawn:Math.round(dawnFrac()*100),x:Math.round(player.x),y:Math.round(player.y)};},
    start(){Snd.init();if(active)start();},
    forceWin(){if(!active)return;wave=MAXWAVE;queue=[];
      zombies.forEach(z=>z.alive=false);endGame(true);},
    forceLose(){if(!active)return;player.hp=0;endGame(false);}
  }
};
})();

window.TowerMode=TowerMode;
window.ZombieMode=ZombieMode;
})();
