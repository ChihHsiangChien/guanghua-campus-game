'use strict';
/* 光華國中史萊姆大作戰 + 校園立體檢視器
   座標：Blender (x,y,z) -> three (x,z,-y)，輔助函數 B(x,y,z)。
   遊戲邏輯（玩家/史萊姆/碰撞）一律用 Blender XY 平面公尺座標，高度另計。
   資源：單檔模式由 build_single.py 注入 window.__GLB_B64__ / window.__COLLISION__；
        GitHub Pages 模式 fetch 同目錄 guanghua_campus.glb 與 collision.json（可缺）。 */
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const IS_TOUCH=window.matchMedia&&matchMedia('(pointer:coarse)').matches;

/* ---------- Three 場景 ---------- */
const renderer=new THREE.WebGLRenderer({antialias:true});
renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2));
renderer.setSize(innerWidth,innerHeight);
renderer.outputEncoding=THREE.sRGBEncoding;
$('app').appendChild(renderer.domElement);
const scene=new THREE.Scene();
scene.background=new THREE.Color(0x9db8cc);
scene.fog=new THREE.Fog(0x9db8cc,420,1100);
const camera=new THREE.PerspectiveCamera(58,innerWidth/innerHeight,0.1,3000);
scene.add(new THREE.HemisphereLight(0xdfeaf5,0x6a7a5f,0.95));
const sun=new THREE.DirectionalLight(0xfff2dd,1.15);
sun.position.set(-180,260,140);scene.add(sun);
const B=(x,y,z)=>new THREE.Vector3(x,z,-y); // Blender -> three
const controls=new THREE.OrbitControls(camera,renderer.domElement);
controls.enableDamping=true;controls.maxPolarAngle=Math.PI*0.495;
controls.maxDistance=650;controls.minDistance=3;controls.autoRotateSpeed=0.55;

/* ---------- 檢視器資料（沿用現有檢視器） ---------- */
const LABELS=[['志學樓',104,-40,19],['綜合大樓',34,6,31],['信義樓',-16,64,11],['體育館',-59,72,15],['和平樓',-82,20,16],['仁愛樓',-44,47,15],['忠孝樓',-4,4,15],['悅學樓',-107,15,22],['專科教室大樓',-92,48,15],['圖書館大樓',-23,54,15],['警衛室',71,-78,9],['校門',58,-82,6],['司令臺（鐵架臺）',42,-3,6],['操場',59,-23,4],['光華園',-52,28,6],['風雨走廊',-2,-54,7]];
const labelEls=LABELS.map(([n,x,y,z])=>{const d=document.createElement('div');d.className='lbl';d.textContent=n;document.body.appendChild(d);return{el:d,pos:B(x,y,z)};});
let showLabels=true;
const VIEWS=[
['校門',[58,-108,3],[58,-76,4]],
['志學樓正面',[62,-2,5],[106,-42,9]],
['操場',[98,-68,20],[52,-18,0]],
['光華園',[-18,-8,4],[-56,32,6]],
['和平樓折版屋頂',[-42,-18,18],[-86,24,11]],
['悅學樓5F高處',[-104,16,20],[-38,36,7]],
['綜合大樓司令臺',[64,-34,3.5],[42,-3,6]],
['風雨走廊',[52,-84,3],[-10,-52,3]],
['俯視全校',[0,-175,275],[0,8,0]]];
VIEWS.forEach(v=>{const b=document.createElement('button');b.textContent=v[0];
  b.onclick=()=>setView(v);$('views').appendChild(b);});

/* ---------- 碰撞（collision.json：{"segments":[[x1,y1,x2,y2]...],"spawn":[x,y]}，Blender XY） ---------- */
const FALLBACK_SEGMENTS=[[-125,-88,125,-88],[125,-88,125,88],[125,88,-125,88],[-125,88,-125,-88]]; // 校園邊界矩形
let collSegments=FALLBACK_SEGMENTS.slice();
let spawnPoint=[58,-70]; // 校門內
const collGrid=new Map();const CELL=8;
function buildCollGrid(){
  collGrid.clear();
  collSegments.forEach((s,i)=>{
    const x0=Math.floor(Math.min(s[0],s[2])/CELL),x1=Math.floor(Math.max(s[0],s[2])/CELL);
    const y0=Math.floor(Math.min(s[1],s[3])/CELL),y1=Math.floor(Math.max(s[1],s[3])/CELL);
    for(let cx=x0;cx<=x1;cx++)for(let cy=y0;cy<=y1;cy++){
      const k=cx+','+cy;if(!collGrid.has(k))collGrid.set(k,[]);collGrid.get(k).push(i);}
  });
}
function applyCollisionData(data){
  if(data&&Array.isArray(data.segments)&&data.segments.length){
    collSegments=data.segments.filter(s=>Array.isArray(s)&&s.length===4);
    if(Array.isArray(data.spawn)&&data.spawn.length===2)spawnPoint=data.spawn;
  }
  buildCollGrid();
}
/* 圓-線段推擠滑動：p={x,y}（Blender XY），就地修正 */
function collideCircle(p,r){
  for(let iter=0;iter<2;iter++){
    const cx=Math.floor(p.x/CELL),cy=Math.floor(p.y/CELL);
    const seen=new Set();
    for(let gx=cx-1;gx<=cx+1;gx++)for(let gy=cy-1;gy<=cy+1;gy++){
      const list=collGrid.get(gx+','+gy);if(!list)continue;
      for(const i of list){
        if(seen.has(i))continue;seen.add(i);
        const s=collSegments[i];
        const dx=s[2]-s[0],dy=s[3]-s[1],len2=dx*dx+dy*dy;
        let t=len2?((p.x-s[0])*dx+(p.y-s[1])*dy)/len2:0;t=clamp(t,0,1);
        const qx=s[0]+dx*t,qy=s[1]+dy*t;
        let ox=p.x-qx,oy=p.y-qy;const d2=ox*ox+oy*oy;
        if(d2<r*r){
          if(d2>1e-9){const d=Math.sqrt(d2);p.x=qx+ox/d*r;p.y=qy+oy/d*r;}
          else{const l=Math.sqrt(len2)||1;p.x=qx-dy/l*r;p.y=qy+dx/l*r;}
        }
      }
    }
  }
}

/* 分段移動+碰撞，避免擊退等大位移穿牆 */
function moveCollide(p,dx,dy,r){
  const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/0.18));
  for(let i=0;i<steps;i++){p.x+=dx/steps;p.y+=dy/steps;collideCircle(p,r);}
}

/* ---------- 音效（WebAudio 合成，首次互動解鎖） ---------- */
let audioCtx=null,masterGain=null,muted=false;
function unlockAudio(){
  if(audioCtx){if(audioCtx.state==='suspended')audioCtx.resume();return;}
  try{
    audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    masterGain=audioCtx.createGain();masterGain.gain.value=muted?0:0.5;
    masterGain.connect(audioCtx.destination);
  }catch(e){/* 無音訊裝置時靜默 */}
}
function tone(f0,f1,dur,type,vol,delay){
  if(!audioCtx||muted)return;
  const t=audioCtx.currentTime+(delay||0);
  const o=audioCtx.createOscillator(),g=audioCtx.createGain();
  o.type=type;o.frequency.setValueAtTime(f0,t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
  g.gain.setValueAtTime(vol,t);g.gain.exponentialRampToValueAtTime(0.001,t+dur);
  o.connect(g);g.connect(masterGain);o.start(t);o.stop(t+dur+0.02);
}
function noiseBurst(dur,vol,freq,delay){
  if(!audioCtx||muted)return;
  const t=audioCtx.currentTime+(delay||0);
  const n=Math.floor(audioCtx.sampleRate*dur);
  const buf=audioCtx.createBuffer(1,n,audioCtx.sampleRate);
  const ch=buf.getChannelData(0);
  for(let i=0;i<n;i++)ch[i]=(Math.random()*2-1)*(1-i/n);
  const src=audioCtx.createBufferSource();src.buffer=buf;
  const f=audioCtx.createBiquadFilter();f.type='lowpass';f.frequency.value=freq;
  const g=audioCtx.createGain();g.gain.value=vol;
  src.connect(f);f.connect(g);g.connect(masterGain);src.start(t);
}
const sfx={
  shoot(){tone(880,220,0.09,'square',0.10);noiseBurst(0.05,0.10,3200);},
  hit(){tone(520,700,0.06,'sine',0.14);},
  pop(){noiseBurst(0.16,0.28,900);tone(420,60,0.18,'sine',0.24);},
  hurt(){tone(180,70,0.22,'sawtooth',0.22);noiseBurst(0.12,0.14,600);},
  wave(){tone(523,523,0.14,'triangle',0.2);tone(659,659,0.14,'triangle',0.2,0.14);tone(784,784,0.24,'triangle',0.22,0.28);},
  over(){tone(392,392,0.25,'triangle',0.22);tone(330,330,0.25,'triangle',0.22,0.26);tone(262,196,0.5,'triangle',0.24,0.52);},
  click(){tone(660,660,0.05,'sine',0.1);}
};

/* ---------- 史萊姆 ---------- */
const SLIME_TYPES={
  green:{r:0.45,hp:1, speed:4.4,score:10, dmg:8, color:0x22c55e,hop:0.55},
  blue: {r:0.65,hp:3, speed:3.2,score:25, dmg:12,color:0x3b82f6,hop:0.7},
  red:  {r:1.0, hp:8, speed:2.1,score:60, dmg:20,color:0xef4444,hop:0.85},
  gold: {r:0.5, hp:5, speed:5.6,score:150,dmg:15,color:0xfacc15,hop:0.65}
};
const SPAWN_POINTS=[ /* Blender XY：操場/光華園/校門/各大樓前 */
  [59,-23],[-52,28],[58,-78],[85,-35],[34,-14],[-4,-10],[-70,10],[-44,34],
  [-16,50],[-59,56],[-94,15],[-92,35],[-23,41],[70,-55],[-30,-30],[20,40]];
const slimeGroup=new THREE.Group();scene.add(slimeGroup);
const bodyGeo=new THREE.SphereGeometry(1,24,18);
const eyeGeo=new THREE.SphereGeometry(0.11,10,8);
const glintGeo=new THREE.SphereGeometry(0.045,8,6);
const eyeMat=new THREE.MeshStandardMaterial({color:0x111827,roughness:0.35});
const glintMat=new THREE.MeshBasicMaterial({color:0xffffff});
let slimes=[]; // {type,x,y,h,hp,maxHp,phase,flash,punch,group,bodyMat}
function makeSlime(typeName,x,y,hpBonus,speedMul){
  const t=SLIME_TYPES[typeName];
  const g=new THREE.Group();
  const bodyMat=new THREE.MeshStandardMaterial({color:t.color,transparent:true,opacity:0.84,
    roughness:0.18,metalness:0,emissive:t.color,emissiveIntensity:0.22});
  const body=new THREE.Mesh(bodyGeo,bodyMat);g.add(body);
  const core=new THREE.Mesh(bodyGeo,new THREE.MeshStandardMaterial({color:t.color,
    roughness:0.4,emissive:t.color,emissiveIntensity:0.35}));
  core.scale.setScalar(0.45);core.position.y=-0.25;g.add(core);
  for(const sx of[-1,1]){
    const eye=new THREE.Mesh(eyeGeo,eyeMat);
    eye.position.set(sx*0.34,0.18,0.88);g.add(eye);
    const gl=new THREE.Mesh(glintGeo,glintMat);
    gl.position.set(sx*0.34+0.04,0.26,0.97);g.add(gl);
  }
  const mouth=new THREE.Mesh(new THREE.TorusGeometry(0.16,0.035,8,16,Math.PI),eyeMat);
  mouth.position.set(0,-0.08,0.92);mouth.rotation.z=Math.PI;g.add(mouth);
  g.scale.setScalar(t.r);
  slimeGroup.add(g);
  const s={type:typeName,x:x,y:y,h:0,hp:t.hp+hpBonus,maxHp:t.hp+hpBonus,
    speed:t.speed*speedMul,phase:Math.random(),flash:0,punch:0,group:g,bodyMat:bodyMat};
  slimes.push(s);updateHud();return s;
}
function removeSlime(s){
  slimeGroup.remove(s.group);
  s.bodyMat.dispose();
  slimes.splice(slimes.indexOf(s),1);updateHud();
}
function clearSlimes(){while(slimes.length)removeSlime(slimes[0]);}

/* ---------- 爆漿粒子（Points 池） ---------- */
const P_MAX=900;
const pPos=new Float32Array(P_MAX*3),pCol=new Float32Array(P_MAX*3);
const pVel=new Float32Array(P_MAX*3),pLife=new Float32Array(P_MAX);
let pCursor=0;
const pGeo=new THREE.BufferGeometry();
pGeo.setAttribute('position',new THREE.BufferAttribute(pPos,3));
pGeo.setAttribute('color',new THREE.BufferAttribute(pCol,3));
(function(){for(let i=0;i<P_MAX;i++)pPos[i*3+1]=-100;})();
const pTex=(()=>{const c=document.createElement('canvas');c.width=c.height=64;
  const g=c.getContext('2d');const gr=g.createRadialGradient(32,32,4,32,32,30);
  gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(0.7,'rgba(255,255,255,.9)');
  gr.addColorStop(1,'rgba(255,255,255,0)');g.fillStyle=gr;g.fillRect(0,0,64,64);
  return new THREE.CanvasTexture(c);})();
const points=new THREE.Points(pGeo,new THREE.PointsMaterial({size:0.34,map:pTex,
  vertexColors:true,transparent:true,depthWrite:false}));
points.frustumCulled=false;scene.add(points);
const _c=new THREE.Color();
function burst(x,y,h,colorHex,count,speed){
  _c.setHex(colorHex);
  for(let n=0;n<count;n++){
    const i=pCursor;pCursor=(pCursor+1)%P_MAX;
    pPos[i*3]=x;pPos[i*3+1]=h;pPos[i*3+2]=-y;
    const a=Math.random()*Math.PI*2,up=Math.random()*0.9+0.25,sp=speed*(0.4+Math.random()*0.8);
    pVel[i*3]=Math.cos(a)*sp;pVel[i*3+1]=up*speed;pVel[i*3+2]=Math.sin(a)*sp;
    const v=0.75+Math.random()*0.45;
    pCol[i*3]=Math.min(1,_c.r*v);pCol[i*3+1]=Math.min(1,_c.g*v);pCol[i*3+2]=Math.min(1,_c.b*v);
    pLife[i]=0.55+Math.random()*0.5;
  }
}
function updateParticles(dt){
  for(let i=0;i<P_MAX;i++){
    if(pLife[i]<=0)continue;
    pLife[i]-=dt;
    if(pLife[i]<=0){pPos[i*3+1]=-100;continue;}
    pVel[i*3+1]-=9.8*dt;
    pPos[i*3]+=pVel[i*3]*dt;pPos[i*3+1]+=pVel[i*3+1]*dt;pPos[i*3+2]+=pVel[i*3+2]*dt;
    if(pPos[i*3+1]<0.06){pPos[i*3+1]=0.06;pVel[i*3+1]*=-0.35;pVel[i*3]*=0.7;pVel[i*3+2]*=0.7;}
  }
  pGeo.attributes.position.needsUpdate=true;
  pGeo.attributes.color.needsUpdate=true;
}

/* ---------- 水槍（掛在相機上）+ 槍口閃光 + 曳光線 ---------- */
const gun=new THREE.Group();
(function(){
  const orange=new THREE.MeshStandardMaterial({color:0xf97316,roughness:0.45});
  const blue=new THREE.MeshStandardMaterial({color:0x2563eb,roughness:0.45});
  const tank=new THREE.Mesh(new THREE.CylinderGeometry(0.045,0.045,0.24,14),
    new THREE.MeshStandardMaterial({color:0x7dd3fc,transparent:true,opacity:0.75,roughness:0.15}));
  tank.rotation.x=Math.PI/2;tank.position.set(0,0.055,-0.1);gun.add(tank);
  const barrel=new THREE.Mesh(new THREE.CylinderGeometry(0.026,0.032,0.34,14),orange);
  barrel.rotation.x=Math.PI/2;barrel.position.set(0,0,-0.16);gun.add(barrel);
  const nozzle=new THREE.Mesh(new THREE.CylinderGeometry(0.016,0.026,0.07,12),blue);
  nozzle.rotation.x=Math.PI/2;nozzle.position.set(0,0,-0.36);gun.add(nozzle);
  const grip=new THREE.Mesh(new THREE.BoxGeometry(0.045,0.15,0.06),blue);
  grip.position.set(0,-0.09,0.02);grip.rotation.x=0.35;gun.add(grip);
  const body=new THREE.Mesh(new THREE.BoxGeometry(0.07,0.09,0.2),orange);
  body.position.set(0,0,0.02);gun.add(body);
})();
gun.position.set(0.25,-0.26,-0.5);gun.scale.setScalar(0.85);gun.visible=false;
camera.add(gun);scene.add(camera);
const flashMat=new THREE.MeshBasicMaterial({color:0xbfe9ff,transparent:true,opacity:0.95,
  blending:THREE.AdditiveBlending,depthWrite:false});
const muzzleFlash=new THREE.Mesh(new THREE.SphereGeometry(0.07,10,8),flashMat);
muzzleFlash.position.set(0,0,-0.44);muzzleFlash.visible=false;gun.add(muzzleFlash);
const muzzleLight=new THREE.PointLight(0x9fd8ff,0,9);scene.add(muzzleLight);
const tracers=[]; // {line,life}
function spawnTracer(from,to){
  const g=new THREE.BufferGeometry().setFromPoints([from,to]);
  const line=new THREE.Line(g,new THREE.LineBasicMaterial({color:0xbfe9ff,transparent:true,opacity:0.9}));
  line.frustumCulled=false;scene.add(line);
  tracers.push({line:line,life:0.07});
}
function updateTracers(dt){
  for(let i=tracers.length-1;i>=0;i--){
    const t=tracers[i];t.life-=dt;
    t.line.material.opacity=Math.max(0,t.life/0.07)*0.9;
    if(t.life<=0){scene.remove(t.line);t.line.geometry.dispose();t.line.material.dispose();tracers.splice(i,1);}
  }
}

/* ---------- 遊戲狀態 ---------- */
let mode='menu';           // menu | orbit | walk | game | paused | over
let yaw=0,pitch=0;         // 視角（walk/game 共用）
const player={x:spawnPoint[0],y:spawnPoint[1],hp:100,maxHp:100,invuln:0,bob:0};
let score=0,kills=0,wave=0,spawnQueue=[],spawnTimer=0,waveRest=0,runActive=false;
let fireCooldown=0,recoil=0,shake=0,bannerTimer=0;
const keys={};let joyVec={x:0,y:0},firing=false;
const EYE=1.7,PLAYER_R=0.45;

function resetInput(){
  for(const k in keys)delete keys[k];
  joyVec={x:0,y:0};firing=false;lookDrag=null;
  $('knob').style.left='42px';$('knob').style.top='42px';
  $('btnFire').classList.remove('held');
}
function updateHud(){
  $('hpNum').textContent=Math.max(0,Math.ceil(player.hp));
  const pct=clamp(player.hp/player.maxHp*100,0,100);
  $('hpBar').style.width=pct+'%';
  $('hpBar').classList.toggle('low',pct<=30);
  $('score').textContent=score;
  $('wave').textContent=Math.max(1,wave);
  $('remain').textContent=slimes.length+spawnQueue.length;
  $('kills').textContent=kills;
}
function showBanner(text,sec){
  const b=$('waveBanner');b.textContent=text;b.style.display='block';
  bannerTimer=sec||2.2;
}
function popup(worldPos,text){
  const p=worldPos.clone().project(camera);
  if(p.z>1)return;
  const d=document.createElement('div');d.className='popup';d.textContent=text;
  d.style.left=((p.x*0.5+0.5)*innerWidth)+'px';
  d.style.top=((-p.y*0.5+0.5)*innerHeight)+'px';
  $('popups').appendChild(d);
  setTimeout(()=>d.remove(),920);
}

/* ---------- 波次 ---------- */
function waveComposition(w){
  const total=5+w*3,list=[];
  for(let i=0;i<total;i++){
    const r=Math.random();let type='green';
    if(w>=2&&r<0.04)type='gold';
    else if(w>=3&&r<0.04+Math.min(0.22,0.06+w*0.02))type='red';
    else if(w>=2&&r<0.45)type='blue';
    else if(w===1&&r<0.15)type='blue';
    list.push(type);
  }
  return list;
}
function startWave(w){
  wave=w;spawnQueue=waveComposition(w);spawnTimer=0.4;
  showBanner('第 '+w+' 波來襲！\n史萊姆 × '+spawnQueue.length,2.4);
  sfx.wave();updateHud();
}
function trySpawn(){
  if(!spawnQueue.length||slimes.length>=26)return;
  let x=0,y=0,ok=false;
  for(let tries=0;tries<12&&!ok;tries++){
    const sp=SPAWN_POINTS[Math.floor(Math.random()*SPAWN_POINTS.length)];
    x=sp[0]+(Math.random()*10-5);y=sp[1]+(Math.random()*10-5);
    ok=Math.hypot(x-player.x,y-player.y)>24;
  }
  if(!ok)return; // 離玩家太近就等下一次
  const type=spawnQueue.shift();
  const hpBonus=(type==='blue'||type==='red')?Math.floor((wave-1)/3):0;
  const speedMul=1+Math.min(0.6,(wave-1)*0.05);
  const p={x:x,y:y};collideCircle(p,SLIME_TYPES[type].r);
  makeSlime(type,p.x,p.y,hpBonus,speedMul);
  burst(p.x,p.y,0.5,SLIME_TYPES[type].color,8,1.6);
  updateHud();
}
function startGame(){
  clearSlimes();
  player.x=spawnPoint[0];player.y=spawnPoint[1];
  player.hp=player.maxHp;player.invuln=0;
  /* 出生校門內、面向校園（朝北，Blender +y 方向） */
  yaw=0;pitch=0; // yaw=0 時 three 前方 -z = Blender +y（朝北進校園）
  score=0;kills=0;wave=0;spawnQueue=[];waveRest=1.2;runActive=true;
  resetInput();updateHud();
  setMode('game');
  showBanner('史萊姆大作戰開始！',1.8);
}
function gameOver(){
  runActive=false;resetInput();
  if(document.pointerLockElement)document.exitPointerLock();
  $('overInfo').textContent='分數 '+score+'｜撐到第 '+wave+' 波｜擊破史萊姆 '+kills+' 隻';
  sfx.over();setMode('over');
}
function damagePlayer(dmg,fromX,fromY){
  if(player.invuln>0||mode!=='game')return;
  player.hp-=dmg;player.invuln=0.85;shake=0.45;
  const dx=player.x-fromX,dy=player.y-fromY,d=Math.hypot(dx,dy)||1;
  moveCollide(player,dx/d*1.6,dy/d*1.6,PLAYER_R);
  const f=$('dmgFlash');f.style.transition='none';f.style.opacity='1';
  requestAnimationFrame(()=>{f.style.transition='opacity .5s';f.style.opacity='0';});
  sfx.hurt();updateHud();
  if(player.hp<=0){player.hp=0;updateHud();gameOver();}
}

/* ---------- 射擊（hitscan 球體判定） ---------- */
const _dir=new THREE.Vector3(),_origin=new THREE.Vector3(),_center=new THREE.Vector3();
function shoot(){
  sfx.shoot();recoil=1;
  muzzleFlash.visible=true;muzzleFlash.scale.setScalar(0.8+Math.random()*0.7);
  camera.getWorldDirection(_dir);_origin.copy(camera.position);
  let best=null,bestDist=140;
  for(const s of slimes){
    const t=SLIME_TYPES[s.type];
    _center.set(s.x,s.h+t.r*0.78,-s.y);
    const toC=_center.clone().sub(_origin);
    const along=toC.dot(_dir);
    if(along<0||along>bestDist)continue;
    const perp2=toC.lengthSq()-along*along;
    const hitR=t.r*1.18;
    if(perp2<hitR*hitR){best=s;bestDist=along;}
  }
  const muzzleWorld=new THREE.Vector3();
  muzzleFlash.getWorldPosition(muzzleWorld);
  muzzleLight.position.copy(muzzleWorld);muzzleLight.intensity=1.6;
  const end=_origin.clone().addScaledVector(_dir,best?bestDist:90);
  spawnTracer(muzzleWorld,end);
  if(best){
    best.hp-=1;best.flash=0.12;best.punch=1;
    const t=SLIME_TYPES[best.type];
    burst(best.x,best.y,best.h+t.r*0.8,t.color,7,2.2);
    const hm=$('hitmark');hm.style.display='block';
    setTimeout(()=>hm.style.display='none',90);
    if(best.hp<=0){
      score+=t.score;kills++;
      burst(best.x,best.y,best.h+t.r*0.7,t.color,best.type==='red'?44:28,3.6);
      popup(new THREE.Vector3(best.x,best.h+t.r*1.6,-best.y),'+'+t.score);
      sfx.pop();removeSlime(best);
    }else sfx.hit();
    updateHud();
  }
}

/* ---------- 每幀遊戲更新 ---------- */
function updateGame(dt){
  /* 玩家移動：three 前方 (-sin yaw,-cos yaw) -> Blender (fx, -fz) */
  const run=(keys['shift'])?1.6:1;
  const speed=6*run;
  let mx=0,my=0; // Blender XY 位移方向
  const fx=-Math.sin(yaw),fy=Math.cos(yaw);       // 前（Blender）
  const rx=Math.cos(yaw),ry=Math.sin(yaw);        // 右（Blender）
  if(keys['w']||keys['arrowup'])my+=1;
  if(keys['s']||keys['arrowdown'])my-=1;
  if(keys['d']||keys['arrowright'])mx+=1;
  if(keys['a']||keys['arrowleft'])mx-=1;
  mx+=joyVec.x;my+=-joyVec.y;
  const mLen=Math.hypot(mx,my);
  if(mLen>0.01){
    const s=speed*dt/Math.max(1,mLen);
    const steps=Math.max(1,Math.ceil(speed*dt/0.18)); // 子步防高速穿牆
    for(let i=0;i<steps;i++){
      player.x+=(fx*my+rx*mx)*s/steps;
      player.y+=(fy*my+ry*mx)*s/steps;
      collideCircle(player,PLAYER_R);
    }
    player.bob+=dt*(run>1?11:8);
  }
  player.invuln=Math.max(0,player.invuln-dt);
  shake=Math.max(0,shake-dt*1.6);
  const bobY=mLen>0.01?Math.sin(player.bob)*0.045:0;
  const shX=shake?(Math.random()-0.5)*shake*0.14:0;
  const shY=shake?(Math.random()-0.5)*shake*0.14:0;
  camera.position.set(player.x+shX,EYE+bobY+shY,-player.y);
  camera.rotation.order='YXZ';camera.rotation.y=yaw;camera.rotation.x=pitch;camera.rotation.z=0;

  /* 射擊：約 6 發/秒 */
  fireCooldown-=dt;
  if(firing&&fireCooldown<=0){shoot();fireCooldown=1/6;}
  recoil=Math.max(0,recoil-dt*9);
  gun.position.z=-0.5+recoil*0.07;gun.rotation.x=recoil*0.16;
  if(muzzleFlash.visible&&recoil<0.55)muzzleFlash.visible=false;
  muzzleLight.intensity=Math.max(0,muzzleLight.intensity-dt*14);

  /* 波次推進 */
  if(spawnQueue.length){spawnTimer-=dt;if(spawnTimer<=0){trySpawn();spawnTimer=0.7;}}
  else if(!slimes.length){
    waveRest-=dt;
    if(waveRest<=0){
      if(wave>0){player.hp=Math.min(player.maxHp,player.hp+20);updateHud();}
      startWave(wave+1);waveRest=3;
    }else if(wave>0&&Math.ceil(waveRest)!==Math.ceil(waveRest+dt)){
      showBanner('第 '+(wave+1)+' 波即將來襲… '+Math.ceil(waveRest),1.05);
    }
  }

  /* 史萊姆追逐 + 跳躍 + 碰撞 */
  const now=performance.now()/1000;
  for(const s of slimes){
    const t=SLIME_TYPES[s.type];
    const dx=player.x-s.x,dy=player.y-s.y;
    const dist=Math.hypot(dx,dy)||0.001;
    const hopFreq=1.5+s.speed*0.16;
    const ph=(now*hopFreq+s.phase)%1;
    const air=Math.sin(Math.PI*ph);
    s.h=air*t.hop;
    const moveScale=0.25+0.85*air; // 空中前進、落地停頓的跳躍感
    if(dist>t.r+PLAYER_R*0.7){
      const stepLen=s.speed*moveScale*dt;
      const steps=Math.max(1,Math.ceil(stepLen/0.18));
      for(let i=0;i<steps;i++){
        s.x+=dx/dist*stepLen/steps;
        s.y+=dy/dist*stepLen/steps;
        collideCircle(s,t.r*0.85); // 半徑小於門寬，可進穿廊/門洞
      }
    } else collideCircle(s,t.r*0.85);
    /* 擠壓變形：落地壓扁、空中拉長；受擊縮小 */
    s.punch=Math.max(0,s.punch-dt*6);
    const squash=1-0.34*Math.pow(1-air,2)+0.10*air;
    const punchScale=1-0.28*s.punch;
    s.group.scale.set(t.r*punchScale*(1+(1-squash)*0.55),t.r*punchScale*squash,t.r*punchScale*(1+(1-squash)*0.55));
    s.group.position.set(s.x,s.h+t.r*0.78*squash,-s.y);
    s.group.rotation.y=Math.atan2(dx,-dy); // 臉朝玩家（three: dx, dz=-dy）
    if(s.flash>0){s.flash-=dt;s.bodyMat.emissive.setHex(0xffffff);s.bodyMat.emissiveIntensity=0.9;}
    else{s.bodyMat.emissive.setHex(t.color);s.bodyMat.emissiveIntensity=0.22;}
    /* 撞到玩家 */
    if(dist<t.r+PLAYER_R&&s.h<1.1){
      damagePlayer(t.dmg,s.x,s.y);
      moveCollide(s,-dx/dist*1.2,-dy/dist*1.2,t.r*0.85); // 史萊姆也被彈開
    }
  }
  /* 史萊姆互相推擠，避免疊成一團 */
  for(let i=0;i<slimes.length;i++)for(let j=i+1;j<slimes.length;j++){
    const a=slimes[i],b=slimes[j];
    const dx=b.x-a.x,dy=b.y-a.y;
    const min=SLIME_TYPES[a.type].r+SLIME_TYPES[b.type].r;
    const d=Math.hypot(dx,dy);
    if(d>0.001&&d<min){
      const push=(min-d)/2/d;
      a.x-=dx*push;a.y-=dy*push;b.x+=dx*push;b.y+=dy*push;
    }
  }
  if(bannerTimer>0){bannerTimer-=dt;if(bannerTimer<=0)$('waveBanner').style.display='none';}
}

/* ---------- 檢視模式 ---------- */
function setView(v){
  const cam=B(v[1][0],v[1][1],v[1][2]),tgt=B(v[2][0],v[2][1],v[2][2]);
  camera.position.copy(cam);
  if(mode==='orbit'||mode==='menu'){controls.target.copy(tgt);controls.update();}
  else{const d=tgt.clone().sub(cam);yaw=Math.atan2(-d.x,-d.z);
    pitch=Math.atan2(d.y,Math.hypot(d.x,d.z));}
  $('hSlider').value=clamp(cam.y,1.6,300);
  $('info').textContent='視點：'+v[0]+'（對應實際照片站位）';
}
function pick(e){
  const nd=new THREE.Vector2(e.clientX/innerWidth*2-1,-(e.clientY/innerHeight)*2+1);
  const ray=new THREE.Raycaster();ray.setFromCamera(nd,camera);
  const hits=ray.intersectObjects(scene.children,true);
  if(hits.length){
    let n=hits[0].object.name||'（未命名物件）';
    n=n.replace(/_\d+$/,'').replace(/2014_.*/,'（使用者2014模型）');
    $('info').textContent='點選：'+n;
  }
}

/* ---------- 模式切換 ---------- */
function setMode(m){
  const prev=mode;mode=m;resetInput();
  controls.enabled=(m==='orbit'||m==='menu');
  controls.autoRotate=(m==='menu');
  gun.visible=(m==='game'||m==='paused');
  slimeGroup.visible=(m==='game'||m==='paused'||m==='over');
  if(m!=='game')$('waveBanner').style.display='none';
  $('startScreen').style.display=m==='menu'?'flex':'none';
  $('pauseScreen').style.display=m==='paused'?'flex':'none';
  $('overScreen').style.display=m==='over'?'flex':'none';
  const viewer=(m==='orbit'||m==='walk');
  $('views').style.display=viewer?'flex':'none';
  $('hud').style.display=viewer?'block':'none';
  $('info').style.display=viewer?'block':'none';
  $('barHint').style.display=viewer?'':'none';
  const inGame=(m==='game'||m==='paused'||m==='over');
  $('gameHud').style.display=inGame?'flex':'none';
  $('crosshair').style.display=m==='game'?'block':'none';
  $('btnPause').style.display=m==='game'?'':'none';
  $('joy').style.display=(m==='walk'||(m==='game'&&IS_TOUCH))?'block':'none';
  $('btnFire').style.display=(m==='game'&&IS_TOUCH)?'block':'none';
  $('mGame').classList.toggle('on',m==='game'||m==='menu'||m==='paused'||m==='over');
  $('mOrbit').classList.toggle('on',m==='orbit');
  $('mWalk').classList.toggle('on',m==='walk');
  $('btnStart').textContent=runActive?'繼續遊戲':'開始遊戲';
  if(m==='walk'&&prev!=='walk'){
    const d=controls.target.clone().sub(camera.position);
    yaw=Math.atan2(-d.x,-d.z);pitch=Math.atan2(d.y,Math.hypot(d.x,d.z));
    if(camera.position.y>25)camera.position.y=EYE;
  }
  if(m==='orbit'&&(prev==='walk'||prev==='game'||prev==='paused'||prev==='over'||prev==='menu')){
    if(prev!=='menu'){
      const f=new THREE.Vector3(-Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),-Math.cos(yaw)*Math.cos(pitch));
      controls.target.copy(camera.position).add(f.multiplyScalar(40));
    }
    controls.update();
  }
  if(m==='paused')$('pauseInfo').textContent='分數 '+score+'｜第 '+Math.max(1,wave)+' 波｜擊破 '+kills+' 隻';
}
function pauseGame(){
  if(mode!=='game')return;
  if(document.pointerLockElement)document.exitPointerLock();
  setMode('paused');
}
function resumeGame(){
  setMode('game');
  lockPointer();
}
let lockFailed=false;
function lockPointer(){
  if(IS_TOUCH||mode!=='game')return;
  const el=renderer.domElement;
  if(el.requestPointerLock&&document.pointerLockElement!==el){
    const p=el.requestPointerLock();
    if(p&&p.catch)p.catch(()=>{lockFailed=true;});
  }
}

/* ---------- 輸入 ---------- */
let lookDrag=null;
addEventListener('pointerdown',unlockAudio,{passive:true});
addEventListener('keydown',e=>{
  unlockAudio();
  const k=e.key.toLowerCase();
  if(k==='escape'){if(mode==='game'&&!document.pointerLockElement)pauseGame();return;}
  keys[k]=true;
  if(['arrowup','arrowdown','arrowleft','arrowright',' '].includes(k))e.preventDefault();
});
addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
addEventListener('blur',resetInput);
document.addEventListener('visibilitychange',()=>{if(document.hidden){resetInput();if(mode==='game')pauseGame();}});
document.addEventListener('dblclick',e=>{
  if(!e.target.closest('button,input,select,textarea,a'))e.preventDefault();
});
document.addEventListener('pointerlockerror',()=>{lockFailed=true;});
document.addEventListener('pointerlockchange',()=>{
  if(document.pointerLockElement)lockFailed=false;
  /* 桌面遊戲中按 Esc 離開 Pointer Lock -> 自動暫停 */
  if(!document.pointerLockElement&&mode==='game'&&!IS_TOUCH)pauseGame();
});
document.addEventListener('mousemove',e=>{
  if(mode!=='game'||document.pointerLockElement!==renderer.domElement)return;
  yaw-=e.movementX*0.0022;
  pitch=clamp(pitch-e.movementY*0.0022,-1.35,1.35);
});
/* 畫布拖曳看方向（walk 一律；game 觸控右半屏 / 未鎖定滑鼠）+ 點建築 */
renderer.domElement.addEventListener('pointerdown',e=>{
  unlockAudio();
  if(mode==='game'&&!IS_TOUCH&&!lockFailed&&document.pointerLockElement!==renderer.domElement){
    lockPointer();return;
  }
  lookDrag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:0};
  if(mode==='game'&&e.pointerType==='mouse')firing=true;
});
addEventListener('pointermove',e=>{
  if(!lookDrag||e.pointerId!==lookDrag.id)return;
  const dx=e.clientX-lookDrag.x,dy=e.clientY-lookDrag.y;
  lookDrag.moved+=Math.abs(dx)+Math.abs(dy);
  if(mode==='walk'||mode==='game'){
    yaw-=dx*0.0042;pitch=clamp(pitch-dy*0.0042,-1.35,1.35);
  }
  lookDrag.x=e.clientX;lookDrag.y=e.clientY;
});
addEventListener('pointerup',e=>{
  if(lookDrag&&e.pointerId===lookDrag.id){
    if((mode==='orbit'||mode==='walk')&&lookDrag.moved<6)pick(e);
    lookDrag=null;
  }
  if(e.pointerType==='mouse')firing=false;
});
addEventListener('pointercancel',()=>{lookDrag=null;firing=false;});
/* 虛擬搖桿 */
const joyEl=$('joy');let joyId=null;
joyEl.addEventListener('pointerdown',e=>{
  unlockAudio();joyId=e.pointerId;joyEl.setPointerCapture(joyId);joyMove(e);
});
function joyMove(e){
  if(e.pointerId!==joyId)return;
  const r=joyEl.getBoundingClientRect();
  let dx=(e.clientX-r.left-r.width/2)/46,dy=(e.clientY-r.top-r.height/2)/46;
  const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
  joyVec={x:dx,y:dy};
  $('knob').style.left=(42+dx*38)+'px';$('knob').style.top=(42+dy*38)+'px';
}
joyEl.addEventListener('pointermove',joyMove);
const joyEnd=()=>{joyId=null;joyVec={x:0,y:0};$('knob').style.left='42px';$('knob').style.top='42px';};
joyEl.addEventListener('pointerup',joyEnd);
joyEl.addEventListener('pointercancel',joyEnd);
/* 射擊鈕（長按連射） */
const fireBtn=$('btnFire');
fireBtn.addEventListener('pointerdown',e=>{
  unlockAudio();e.preventDefault();
  fireBtn.setPointerCapture(e.pointerId);
  firing=true;fireBtn.classList.add('held');
});
const fireEnd=()=>{firing=false;fireBtn.classList.remove('held');};
fireBtn.addEventListener('pointerup',fireEnd);
fireBtn.addEventListener('pointercancel',fireEnd);
fireBtn.addEventListener('contextmenu',e=>e.preventDefault());

/* ---------- 按鈕 ---------- */
function clickSfx(){unlockAudio();sfx.click();}
$('btnStart').onclick=()=>{clickSfx();if(runActive)resumeGame();else{startGame();lockPointer();}};
$('btnToOrbit').onclick=()=>{clickSfx();setMode('orbit');};
$('btnToWalk').onclick=()=>{clickSfx();setMode('walk');};
$('mGame').onclick=()=>{clickSfx();if(mode==='game')return;
  if(runActive)setMode('paused');else{setView(VIEWS[2]);setMode('menu');}};
$('mOrbit').onclick=()=>{clickSfx();if(mode==='game')pauseGame();setMode('orbit');};
$('mWalk').onclick=()=>{clickSfx();if(mode==='game')pauseGame();setMode('walk');};
$('btnPause').onclick=()=>{clickSfx();pauseGame();};
$('btnResume').onclick=()=>{clickSfx();resumeGame();};
$('btnRestart1').onclick=()=>{clickSfx();startGame();lockPointer();};
$('btnRestart2').onclick=()=>{clickSfx();startGame();lockPointer();};
$('btnQuitToViewer').onclick=()=>{clickSfx();runActive=false;clearSlimes();setMode('orbit');};
$('btnOverToViewer').onclick=()=>{clickSfx();clearSlimes();setMode('orbit');};
$('btnLabel').onclick=e=>{showLabels=!showLabels;e.target.classList.toggle('on',showLabels);};
$('btnMute').onclick=e=>{unlockAudio();muted=!muted;
  if(masterGain)masterGain.gain.value=muted?0:0.5;
  e.target.textContent=muted?'音效：關':'音效：開';};
$('hSlider').addEventListener('input',e=>{camera.position.y=parseFloat(e.target.value);});

/* ---------- 載入模型與碰撞 ---------- */
function b64buf(b){const s=atob(b),u=new Uint8Array(s.length);
  for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return u.buffer;}
function onModelLoaded(gltf){
  scene.add(gltf.scene);
  $('loading').style.display='none';
  const hv=parseInt((location.hash.match(/view=(\d+)/)||[])[1]);
  setView(VIEWS[isNaN(hv)?VIEWS.length-1:Math.min(hv,VIEWS.length-1)]);
  if(location.hash.includes('walk'))setMode('walk');
  else if(location.hash.includes('orbit'))setMode('orbit');
  else if(location.hash.includes('game')){startGame();}
  else{setView(VIEWS[2]);setMode('menu');}
}
function loadAll(){
  applyCollisionData(window.__COLLISION__||null);
  if(window.__GLB_B64__){
    new THREE.GLTFLoader().parse(b64buf(window.__GLB_B64__),'',onModelLoaded,
      err=>{$('loading').textContent='模型載入失敗：'+err;});
    return;
  }
  /* GitHub Pages：外部檔案，collision.json 可缺（fallback 邊界矩形） */
  fetch('collision.json').then(r=>r.ok?r.json():null)
    .then(d=>applyCollisionData(d)).catch(()=>applyCollisionData(null));
  new THREE.GLTFLoader().load('guanghua_campus.glb',onModelLoaded,
    xhr=>{if(xhr.total)$('loading').textContent=
      '載入校園模型中… '+Math.round(xhr.loaded/xhr.total*100)+'%';},
    err=>{$('loading').textContent='模型載入失敗，請確認 guanghua_campus.glb 與本頁同目錄。';});
}
loadAll();

/* ---------- 主迴圈 ---------- */
const clock=new THREE.Clock();
function animate(){
  requestAnimationFrame(animate);
  const dt=Math.min(clock.getDelta(),0.05);
  if(mode==='orbit'||mode==='menu'||mode==='over')controls.update();
  else if(mode==='walk'){
    camera.rotation.order='YXZ';camera.rotation.y=yaw;camera.rotation.x=pitch;camera.rotation.z=0;
    const sp=parseFloat($('spd').value)*dt;
    const f=new THREE.Vector3(-Math.sin(yaw),0,-Math.cos(yaw));
    const r=new THREE.Vector3(Math.cos(yaw),0,-Math.sin(yaw));
    if(keys['w']||keys['arrowup'])camera.position.addScaledVector(f,sp);
    if(keys['s']||keys['arrowdown'])camera.position.addScaledVector(f,-sp);
    if(keys['a']||keys['arrowleft'])camera.position.addScaledVector(r,-sp);
    if(keys['d']||keys['arrowright'])camera.position.addScaledVector(r,sp);
    if(keys['q'])camera.position.y-=sp;
    if(keys['e'])camera.position.y+=sp;
    camera.position.addScaledVector(f,-joyVec.y*sp);
    camera.position.addScaledVector(r,joyVec.x*sp);
    camera.position.y=Math.max(1.2,camera.position.y);
    $('hSlider').value=Math.min(300,camera.position.y);
  }
  else if(mode==='game')updateGame(dt);
  updateParticles(dt);updateTracers(dt);
  $('hVal').textContent=camera.position.y.toFixed(1);
  const labelsOn=showLabels&&(mode==='orbit'||mode==='walk');
  for(const L of labelEls){
    if(!labelsOn){L.el.style.display='none';continue;}
    const p=L.pos.clone().project(camera);
    if(p.z>1||p.x<-1||p.x>1||p.y<-1||p.y>1){L.el.style.display='none';continue;}
    L.el.style.display='block';
    L.el.style.left=((p.x*0.5+0.5)*innerWidth)+'px';
    L.el.style.top=((-p.y*0.5+0.5)*innerHeight)+'px';
  }
  renderer.render(scene,camera);
}
animate();
addEventListener('resize',()=>{
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
});
/* 除錯/自動化驗證用把手 */
window.__game={get mode(){return mode;},startGame:startGame,setMode:setMode,
  get slimes(){return slimes;},get player(){return player;},
  get score(){return score;},get wave(){return wave;},
  makeSlime:makeSlime,shoot:shoot,collideCircle:collideCircle,
  setYawPitch:(y,p)=>{yaw=y;pitch=p;},
  setFiring:v=>{firing=v;}};
