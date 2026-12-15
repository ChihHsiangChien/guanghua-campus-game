'use strict';
/* 光華國中史萊姆大作戰 + 校園立體檢視器
   座標：Blender (x,y,z) -> three (x,z,-y)，輔助函數 B(x,y,z)。
   遊戲邏輯（玩家/史萊姆/碰撞）一律用 Blender XY 平面公尺座標，高度另計。
   資源：單檔模式由 build_single.py 注入 window.__GLB_B64__ / window.__COLLISION__；
        GitHub Pages 模式 fetch 同目錄 guanghua_campus.glb 與 collision.json（可缺）。 */
const $=id=>document.getElementById(id);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const IS_TOUCH=window.matchMedia&&matchMedia('(pointer:coarse)').matches;
if(IS_TOUCH)$('barHint').textContent='環視：單指拖曳旋轉傾斜、雙指捏合縮放／扭轉旋轉／拖曳平移｜走入：拖曳看方向、搖桿移動';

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
controls.enabled=false; /* 環視改自訂 Google Earth 式操作 (下方 orbit), OrbitControls 僅借 target 儲存 */
const orbit={target:new THREE.Vector3(0,0,0),radius:300,azimuth:0,polar:0.9};
function orbitSyncFromCamera(){
  orbit.target.copy(controls.target);
  const d=camera.position.clone().sub(orbit.target);
  orbit.radius=clamp(d.length(),3,900);
  orbit.polar=clamp(Math.acos(clamp(d.y/(d.length()||1),-1,1)),0.05,1.52);
  orbit.azimuth=Math.atan2(d.x,d.z);
}
function orbitApply(){
  orbit.radius=clamp(orbit.radius,3,900);
  orbit.polar=clamp(orbit.polar,0.05,1.52);
  const sp=Math.sin(orbit.polar);
  camera.position.set(
    orbit.target.x+orbit.radius*sp*Math.sin(orbit.azimuth),
    Math.max(1.2,orbit.target.y+orbit.radius*Math.cos(orbit.polar)),
    orbit.target.z+orbit.radius*sp*Math.cos(orbit.azimuth));
  camera.lookAt(orbit.target);
  controls.target.copy(orbit.target);
}
function orbitPan(dxPx,dyPx){
  /* 左鍵拖曳平移地面: 內容跟著游標走 */
  const scale=orbit.radius*1.1/Math.max(innerHeight,1);
  const fwd=new THREE.Vector3(-Math.sin(orbit.azimuth),0,-Math.cos(orbit.azimuth));
  const right=new THREE.Vector3(Math.cos(orbit.azimuth),0,-Math.sin(orbit.azimuth));
  orbit.target.addScaledVector(right,-dxPx*scale).addScaledVector(fwd,dyPx*scale);
  orbitApply();
}
function orbitZoomAt(clientX,clientY,factor){
  /* 朝游標縮放: 地面交點在縮放前後盡量留在游標下 */
  const nd=new THREE.Vector2(clientX/innerWidth*2-1,-(clientY/innerHeight)*2+1);
  const ray=new THREE.Raycaster();ray.setFromCamera(nd,camera);
  const hit=new THREE.Vector3();
  const plane=new THREE.Plane(new THREE.Vector3(0,1,0),-orbit.target.y);
  const hasHit=ray.ray.intersectPlane(plane,hit);
  const oldR=orbit.radius;
  orbit.radius=clamp(orbit.radius*factor,3,900);
  if(hasHit){
    const k=1-orbit.radius/oldR;
    orbit.target.lerp(hit,k);
  }
  orbitApply();
}

/* ---------- 檢視器資料（沿用現有檢視器） ---------- */
const LABELS=[['志學樓',104,-40,19],['綜合大樓',34,6,31],['信義樓',-16,64,11],['體育館',-59,72,15],['和平樓',-82,20,16],['仁愛樓',-44,47,15],['忠孝樓',-4,4,15],['悅學樓',-107,15,22],['專科教室大樓',-92,48,15],['圖書館大樓',-23,54,15],['警衛室',71,-78,9],['校門',58,-82,6],['側校門',3,68,5],['後校門',-82,66,5],['司令臺（鐵架臺）',42,-3,6],['操場',59,-23,4],['光華園',-52,28,6],['風雨走廊',10,-45,7]];
const labelEls=LABELS.map(([n,x,y,z])=>{const d=document.createElement('div');d.className='lbl';d.textContent=n;document.body.appendChild(d);return{el:d,pos:B(x,y,z)};});
let showLabels=true;
/* 標籤遮擋測試: 被建築物擋住的標籤隱藏 (不透視顯示)。
   模型載入後收集大型量體 mesh (建築/屋頂等) 作遮擋物, 每 150ms 輪流 raycast。 */
let labelOccluders=[];const labelRay=new THREE.Raycaster();
let labelOccIdx=0,labelOccTimer=0;
function collectLabelOccluders(root){
  labelOccluders=[];
  const box=new THREE.Box3(),size=new THREE.Vector3();
  root.traverse(o=>{
    if(!o.isMesh||!o.geometry)return;
    box.setFromObject(o);box.getSize(size);
    if(Math.max(size.x,size.z)>8&&size.y>2.5)labelOccluders.push(o);
  });
}
const VIEWS=[
['校門',[58,-108,3],[58,-76,4]],
['志學樓正面',[62,-2,5],[106,-42,9]],
['操場',[98,-68,20],[52,-18,0]],
['光華園',[-18,-8,4],[-56,32,6]],
['和平樓折版屋頂',[-42,-18,18],[-86,24,11]],
['悅學樓5F高處',[-104,16,20],[-38,36,7]],
['綜合大樓司令臺',[64,-34,3.5],[42,-3,6]],
['風雨走廊',[34,-72,3],[-6,-22,3]],
['俯視全校',[0,-175,275],[0,8,0]]];
VIEWS.forEach(v=>{const b=document.createElement('button');b.textContent=v[0];
  b.onclick=()=>setView(v);$('views').appendChild(b);});

/* ---------- 碰撞（collision.json：{"segments":[[x1,y1,x2,y2]...],"spawn":[x,y]}，Blender XY） ---------- */
const FALLBACK_SEGMENTS=[[-125,-88,125,-88],[125,-88,125,88],[125,88,-125,88],[-125,88,-125,-88]]; // 校園邊界矩形
let collSegments=FALLBACK_SEGMENTS.slice();
const GATE_OUTSIDE=[58,-94]; // 校門外起點（Blender XY，校門在 [58,-82]）
let spawnPoint=GATE_OUTSIDE.slice(); // 預設校門外，collision.json 可覆寫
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
    if(window.__startMusic)window.__startMusic();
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
  gold: {r:0.5, hp:5, speed:5.6,score:150,dmg:15,color:0xfacc15,hop:0.65},
  fly:  {r:0.5, hp:2, speed:4.8,score:40, dmg:10,color:0xc084fc,hop:0.25,fly:true},
  bomb: {r:0.62,hp:3, speed:3.9,score:45, dmg:26,color:0x1f2937,hop:0.6,bomb:true},
  split:{r:0.85,hp:6, speed:2.7,score:70, dmg:14,color:0x2dd4bf,hop:0.75,split:true},
  mini: {r:0.34,hp:1, speed:5.4,score:15, dmg:6, color:0x5eead4,hop:0.5},
  spitter:{r:0.7,hp:5,speed:2.5,score:80, dmg:10,color:0xa3e635,hop:0.55,spitter:true},
  elite:{r:1.25,hp:22,speed:2.6,score:300,dmg:24,color:0x9333ea,hop:0.9,elite:true},
  boss: {r:2.3, hp:70,speed:2.0,score:1500,dmg:30,color:0xdc2626,hop:1.1,boss:true}
};
const SPAWN_POINTS=[ /* Blender XY：操場/光華園/校門/各大樓前 */
  [59,-23],[-52,28],[58,-78],[85,-35],[42,-16],[-4,-10],[-70,10],[-44,34],
  [-8,44],[-59,56],[-94,15],[-92,35],[-23,41],[70,-55],[-24,-28],[16,36]];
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
  if(t.fly){const wingMat=new THREE.MeshStandardMaterial({color:0xe9d5ff,transparent:true,opacity:0.75,side:THREE.DoubleSide});
    for(const sx of[-1,1]){const w=new THREE.Mesh(new THREE.CircleGeometry(0.62,10,0,Math.PI),wingMat);
      w.position.set(sx*0.85,0.45,-0.1);w.rotation.set(-0.5,sx*0.5,sx*0.7);w.name='wing'+sx;g.add(w);}}
  if(t.bomb){const spikeMat=new THREE.MeshStandardMaterial({color:0xf97316,roughness:0.4});
    for(let i=0;i<9;i++){const a=i/9*Math.PI*2;const sp=new THREE.Mesh(new THREE.ConeGeometry(0.13,0.42,7),spikeMat);
      sp.position.set(Math.cos(a)*0.92,0.25+0.35*Math.sin(i*2.3),Math.sin(a)*0.92);
      sp.rotation.z=-Math.PI/2;sp.rotation.y=-a;g.add(sp);}
    const fuse=new THREE.Mesh(new THREE.SphereGeometry(0.16,10,8),new THREE.MeshBasicMaterial({color:0xfacc15}));
    fuse.position.y=1.12;g.add(fuse);}
  if(t.elite||t.boss){const crownMat=new THREE.MeshStandardMaterial({color:0xfacc15,metalness:0.65,roughness:0.3});
    const band=new THREE.Mesh(new THREE.CylinderGeometry(0.52,0.58,0.3,14,1,true),crownMat);
    band.position.y=0.92;g.add(band);
    for(let i=0;i<6;i++){const a=i/6*Math.PI*2;const tip=new THREE.Mesh(new THREE.ConeGeometry(0.14,0.42,6),crownMat);
      tip.position.set(Math.cos(a)*0.52,1.25,Math.sin(a)*0.52);g.add(tip);}}
  if(t.spitter){const snout=new THREE.Mesh(new THREE.CylinderGeometry(0.2,0.3,0.55,12),
      new THREE.MeshStandardMaterial({color:0x65a30d,roughness:0.4}));
    snout.rotation.x=Math.PI/2.4;snout.position.set(0,-0.12,0.95);g.add(snout);}
  const mouth=new THREE.Mesh(new THREE.TorusGeometry(0.16,0.035,8,16,Math.PI),eyeMat);
  mouth.position.set(0,-0.08,0.92);mouth.rotation.z=Math.PI;g.add(mouth);
  g.scale.setScalar(t.r);
  slimeGroup.add(g);
  const s={type:typeName,x:x,y:y,h:t.fly?2.3:0,hp:t.hp+hpBonus,maxHp:t.hp+hpBonus,
    speed:t.speed*(speedMul||1),phase:Math.random(),flash:0,punch:0,group:g,bodyMat:bodyMat,
    fuse:-1,shootCd:1.5+Math.random(),shockCd:4,splitStage:0};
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
let mode='menu';           // menu | orbit | walk | game | paused | over | musou | fpv
let campusGroup=null;      // 校園 GLB（赤霞關戰場即校園操場，共用同一模型）
let yaw=0,pitch=0;         // 視角（walk/game 共用）
const player={x:spawnPoint[0],y:spawnPoint[1],hp:100,maxHp:100,invuln:0,bob:0};
let score=0,kills=0,wave=0,spawnQueue=[],spawnTimer=0,waveRest=0,runActive=false;
let fireCooldown=0,recoil=0,shake=0,bannerTimer=0;
let playerDamage=1,fireRate=6,moveMul=1,shield=0,buffSpeedT=0,buffRapidT=0,buffShieldT=0;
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
  $('remain').textContent=slimes.length+spawnQueue.length;
  $('kills').textContent=kills;
  if(window.__advHud)window.__advHud();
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
    if(spawnQueue.length&&typeof spawnQueue[0]==='object'){
      x=spawnQueue[0].x;y=spawnQueue[0].y;ok=true;break;}
    const sp=SPAWN_POINTS[Math.floor(Math.random()*SPAWN_POINTS.length)];
    x=sp[0]+(Math.random()*10-5);y=sp[1]+(Math.random()*10-5);
    ok=Math.hypot(x-player.x,y-player.y)>24;
  }
  if(!ok)return; // 離玩家太近就等下一次
  const item=spawnQueue.shift();
  const type=typeof item==='string'?item:item.type;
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
  /* 出生校門外、面向校門與校園（朝北，Blender +y 方向），由開啟的校門走入 */
  yaw=0;pitch=0; // yaw=0 時 three 前方 -z = Blender +y（朝北進校園）
  score=0;kills=0;wave=0;spawnQueue=[];waveRest=99999;runActive=true;
  playerDamage=1;fireRate=6;moveMul=1;shield=0;buffSpeedT=buffRapidT=buffShieldT=0;
  player.maxHp=100;player.hp=100;
  if(window.__advReset)window.__advReset();
  resetInput();updateHud();
  setMode('game');
  showBanner('第 1 章：校門守衛\n跟著任務光柱出發！',2.2);
}
function gameOver(){
  runActive=false;resetInput();
  if(document.pointerLockElement)document.exitPointerLock();
  $('overInfo').textContent='分數 '+score+'｜第 '+adv.chapter+' 章｜擊破史萊姆 '+kills+' 隻｜金幣 '+adv.coins;
  if(window.__advSave)window.__advSave(false);
  sfx.over();setMode('over');
}
function damagePlayer(dmg,fromX,fromY){
  if(player.invuln>0||mode!=='game')return;
  if(shield>0){const absorbed=Math.min(shield,dmg);shield-=absorbed;dmg-=absorbed;
    if(window.__advHud)window.__advHud();
    if(dmg<=0){player.invuln=0.5;sfx.hit();showToast('護盾擋下了攻擊！（剩 '+Math.ceil(shield)+'）',1.2);return;}}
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
    best.hp-=playerDamage;best.flash=0.12;best.punch=1;
    const t=SLIME_TYPES[best.type];
    burst(best.x,best.y,best.h+t.r*0.8,t.color,7,2.2);
    const hm=$('hitmark');hm.style.display='block';
    setTimeout(()=>hm.style.display='none',90);
    if(best.hp<=0){
      score+=t.score;kills++;
      burst(best.x,best.y,best.h+t.r*0.7,t.color,best.type==='red'?44:28,3.6);
      popup(new THREE.Vector3(best.x,best.h+t.r*1.6,-best.y),'+'+t.score);
      sfx.pop();
      if(window.__advKill)window.__advKill(best);
      removeSlime(best);
    }else sfx.hit();
    updateHud();
  }
}

/* ---------- 每幀遊戲更新 ---------- */
function updateGame(dt){
  /* 玩家移動：three 前方 (-sin yaw,-cos yaw) -> Blender (fx, -fz) */
  const run=(keys['shift'])?1.6:1;
  const speed=6*run*moveMul*(buffSpeedT>0?1.45:1);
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
  if(firing&&fireCooldown<=0){shoot();fireCooldown=1/(fireRate*(buffRapidT>0?1.9:1));}
  recoil=Math.max(0,recoil-dt*9);
  gun.position.z=-0.5+recoil*0.07;gun.rotation.x=recoil*0.16;
  if(muzzleFlash.visible&&recoil<0.55)muzzleFlash.visible=false;
  muzzleLight.intensity=Math.max(0,muzzleLight.intensity-dt*14);

  /* 波次推進 */
  if(spawnQueue.length){spawnTimer-=dt;if(spawnTimer<=0){trySpawn();trySpawn();spawnTimer=0.45;}}
  else if(!slimes.length&&waveRest<9000){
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
    s.h=t.fly?2.25+Math.sin(now*3.1+s.phase*6.28)*0.35:air*t.hop;
    if(t.fly){const w1=s.group.getObjectByName('wing-1'),w2=s.group.getObjectByName('wing1');
      const flap=Math.sin(now*22+s.phase*6.28)*0.75;
      if(w1)w1.rotation.z=-0.7-flap;if(w2)w2.rotation.z=0.7+flap;}
    const moveScale=0.25+0.85*air; // 空中前進、落地停頓的跳躍感
    const keepDist=t.spitter?13:(t.r+PLAYER_R*0.7);
    if(dist>keepDist||(t.spitter&&dist<8)){
      const dirSign=(t.spitter&&dist<8)?-1:1;
      const stepLen=s.speed*moveScale*dt*dirSign;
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
    if(dist<t.r+PLAYER_R&&(t.fly?s.h<2.9:s.h<1.1)&&!t.bomb){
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
  if(window.__advUpdate)window.__advUpdate(dt);
  if(bannerTimer>0){bannerTimer-=dt;if(bannerTimer<=0)$('waveBanner').style.display='none';}
}

/* ---------- 檢視模式 ---------- */
function setView(v){
  const cam=B(v[1][0],v[1][1],v[1][2]),tgt=B(v[2][0],v[2][1],v[2][2]);
  camera.position.copy(cam);
  if(mode==='orbit'||mode==='menu'){controls.target.copy(tgt);orbitSyncFromCamera();orbitApply();}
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
/* 額外模式（explore/race/defense/cs.js）：enter(ctx)/exit/update(dt) 同 musou/fpv 介面 */
const EXTRA_MODES={orient:()=>window.OrientMode,hide:()=>window.HideMode,
  parkour:()=>window.ParkourMode,kart:()=>window.KartMode,
  tower:()=>window.TowerMode,zombie:()=>window.ZombieMode,cs:()=>window.CsMode,
  stars:()=>window.StarsMode};
function modeCtx(){return{scene:scene,camera:camera,renderer:renderer,
  getSegments:()=>collSegments,setMode:setMode,
  collideWorld:(pos,r)=>{const p={x:pos.x,y:-pos.z};collideCircle(p,r);pos.x=p.x;pos.z=-p.y;}};}
/* 遊戲選單抽屜：頂部只留走入/環視/選單，全部模式收納於此 */
function menuOpen(){return $('gameMenu').style.display!=='none';}
function setMenu(open){
  $('gameMenu').style.display=open?'block':'none';
  $('menuScrim').style.display=open?'block':'none';
  $('btnMenu').classList.toggle('on',open);
  $('btnMenu').setAttribute('aria-expanded',open?'true':'false');
  if(open)syncMenuCurrent();
}
function syncMenuCurrent(){
  const cur=(mode==='menu'||mode==='paused'||mode==='over'||mode==='upgrade'||mode==='win')?'game':mode;
  document.querySelectorAll('.menuCard').forEach(c=>
    c.classList.toggle('current',c.dataset.mode===cur));
}
function gotoMode(m){
  setMenu(false);
  if(document.pointerLockElement)document.exitPointerLock();
  if(m==='game'){
    if(mode==='game')return;
    if(runActive)setMode('paused');else{setView(VIEWS[2]);setMode('menu');}
    return;
  }
  if(m==='orbit'||m==='walk'){if(mode==='game')pauseGame();setMode(m);return;}
  setMode(m);
}
function setMode(m){
  const prev=mode;mode=m;resetInput();
  if(window.ModeMusic)ModeMusic.setMode(m); // 每模式專屬背景音樂
  if(prev==='musou'&&m!=='musou'&&window.MusouMode)MusouMode.exit();
  if(prev==='fpv'&&m!=='fpv'&&window.FpvMode)FpvMode.exit();
  if(EXTRA_MODES[prev]&&m!==prev){const M=EXTRA_MODES[prev]();if(M)M.exit();}
  if(EXTRA_MODES[m]){const M=EXTRA_MODES[m]();
    if(M){if(!campusGroup)$('loading').style.display='block';M.enter(modeCtx());}}
  if(!campusGroup&&typeof loadAll==='function')loadAll(); // 赤霞關/FPV 都用校園 GLB，未載入先觸發載入
  if(m==='musou'&&window.MusouMode){
    if(!campusGroup)$('loading').style.display='block';
    MusouMode.enter({scene:scene,camera:camera,renderer:renderer,
      getSegments:()=>collSegments,
      collideWorld:(pos,r)=>{const p={x:pos.x,y:-pos.z};collideCircle(p,r);pos.x=p.x;pos.z=-p.y;}});
  }
  if(m==='fpv'&&window.FpvMode)FpvMode.enter({scene:scene,camera:camera,renderer:renderer,
    getSegments:()=>collSegments,setMode:setMode}); // 碰撞線段即時傳入，不複製一份過期資料
  if(campusGroup)campusGroup.visible=true; // 赤霞關場景就是校園，不隱藏
  controls.enabled=false;
  gun.visible=(m==='game'||m==='paused'||m==='upgrade');
  slimeGroup.visible=(m==='game'||m==='paused'||m==='over'||m==='upgrade'||m==='win');
  if(m!=='game')$('waveBanner').style.display='none';
  $('startScreen').style.display=m==='menu'?'flex':'none';
  $('pauseScreen').style.display=m==='paused'?'flex':'none';
  $('overScreen').style.display=m==='over'?'flex':'none';
  $('upgradeScreen').style.display=m==='upgrade'?'flex':'none';
  $('winScreen').style.display=m==='win'?'flex':'none';
  const viewer=(m==='orbit'||m==='walk');
  $('views').style.display=viewer?'flex':'none';
  $('hud').style.display=viewer?'block':'none';
  $('info').style.display=viewer?'block':'none';
  $('barHint').style.display=viewer?'':'none';
  const inGame=(m==='game'||m==='paused'||m==='over'||m==='upgrade'||m==='win');
  $('gameHud').style.display=inGame?'flex':'none';
  $('crosshair').style.display=m==='game'?'block':'none';
  updateLockHint();
  $('btnPause').style.display=m==='game'?'':'none';
  $('joy').style.display=(m==='walk'||(m==='game'&&IS_TOUCH))?'block':'none';
  $('btnFire').style.display=(m==='game'&&IS_TOUCH)?'block':'none';
  if(m!=='game'){$('btnInteract').style.display='none';$('toast').style.display='none';}
  $('mOrbit').classList.toggle('on',m==='orbit');
  $('mWalk').classList.toggle('on',m==='walk');
  syncMenuCurrent();
  try{const h={walk:'#walk',orbit:'#orbit',game:'#game',menu:'#game',musou:'#musou',fpv:'#fpv',
    orient:'#orient',hide:'#hide',parkour:'#parkour',kart:'#kart',tower:'#tower',
    zombie:'#zombie',cs:'#cs',stars:'#stars'}[m];
    if(h&&location.hash!==h&&!location.hash.includes('view='))history.replaceState(null,'',h);}catch(e){}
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
    orbitSyncFromCamera();orbitApply();
  }
  if(m==='paused')$('pauseInfo').textContent='分數 '+score+'｜第 '+adv.chapter+' 章｜擊破 '+kills+' 隻｜金幣 '+adv.coins;
}
function updateLockHint(){
  const locked=document.pointerLockElement===renderer.domElement;
  document.body.classList.toggle('pointer-locked',locked);
  $('lockHint').style.display=(mode==='game'&&locked&&!IS_TOUCH)?'block':'none';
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
  if(k==='escape'){if(menuOpen()){setMenu(false);return;}
    if(mode==='game'&&!document.pointerLockElement)pauseGame();return;}
  if(mode==='orbit'&&k==='home'){setView(VIEWS[VIEWS.length-1]);return;}
  if(mode==='orbit'&&['pageup','pagedown','home'].includes(k))e.preventDefault();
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
  updateLockHint();
  /* 桌面遊戲中按 Esc 離開 Pointer Lock -> 自動暫停 */
  if(!document.pointerLockElement&&mode==='game'&&!IS_TOUCH)pauseGame();
});
document.addEventListener('mousemove',e=>{
  if(mode!=='game'||document.pointerLockElement!==renderer.domElement)return;
  yaw-=e.movementX*0.0022;
  pitch=clamp(pitch-e.movementY*0.0022,-1.35,1.35);
});
/* 環視操作: 桌面 Google Earth 式 (左鍵平移、右鍵/中鍵旋轉傾斜、滾輪縮放、雙擊放大);
   觸控 (iPad/手機): 單指拖曳旋轉+傾斜、雙指捏合縮放+扭轉旋轉+拖曳平移。僅 orbit/menu。 */
let orbitDrag=null;const orbitPointers=new Map();let orbitGesture=null;
function orbitGestureState(){
  const pts=[...orbitPointers.values()];
  return{d:Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y),
    a:Math.atan2(pts[1].y-pts[0].y,pts[1].x-pts[0].x),
    cx:(pts[0].x+pts[1].x)/2,cy:(pts[0].y+pts[1].y)/2};
}
renderer.domElement.addEventListener('contextmenu',e=>e.preventDefault());
/* iPad Safari 雙指手勢不要觸發頁面縮放 */
document.addEventListener('gesturestart',e=>e.preventDefault(),{passive:false});
renderer.domElement.addEventListener('wheel',e=>{
  if(mode!=='orbit'&&mode!=='menu')return;
  e.preventDefault();
  orbitZoomAt(e.clientX,e.clientY,Math.exp(e.deltaY*0.0016));
},{passive:false});
renderer.domElement.addEventListener('dblclick',e=>{
  if(mode!=='orbit')return;
  orbitZoomAt(e.clientX,e.clientY,e.shiftKey?1.9:0.52);
});
/* 畫布拖曳看方向（walk 一律；game 觸控右半屏 / 未鎖定滑鼠）+ 點建築 */
renderer.domElement.addEventListener('pointerdown',e=>{
  if(mode==='orbit'||mode==='menu'){
    unlockAudio();
    try{renderer.domElement.setPointerCapture(e.pointerId);}catch(_){}
    orbitPointers.set(e.pointerId,{x:e.clientX,y:e.clientY,type:e.pointerType});
    if(orbitPointers.size===2){orbitGesture=orbitGestureState();orbitDrag=null;}
    else if(orbitPointers.size===1)
      orbitDrag={id:e.pointerId,button:e.button,type:e.pointerType,x:e.clientX,y:e.clientY,moved:0};
    return;
  }
  unlockAudio();
  if(mode==='game'&&!IS_TOUCH&&!lockFailed&&document.pointerLockElement!==renderer.domElement){
    lockPointer();return;
  }
  lookDrag={id:e.pointerId,x:e.clientX,y:e.clientY,moved:0};
  if(mode==='game'&&e.pointerType==='mouse')firing=true;
});
addEventListener('pointermove',e=>{
  if((mode==='orbit'||mode==='menu')&&orbitPointers.has(e.pointerId)){
    const prev=orbitPointers.get(e.pointerId);
    orbitPointers.set(e.pointerId,{x:e.clientX,y:e.clientY,type:prev.type});
    if(orbitPointers.size>=2&&orbitGesture){
      const g=orbitGestureState();
      /* 雙指: 捏合縮放 + 扭轉旋轉 + 中點拖曳平移 */
      let da=g.a-orbitGesture.a;
      if(da>Math.PI)da-=2*Math.PI;else if(da<-Math.PI)da+=2*Math.PI;
      orbit.azimuth+=da;
      orbitApply();
      if(orbitGesture.d>0&&g.d>0)orbitZoomAt(g.cx,g.cy,orbitGesture.d/g.d);
      orbitPan(g.cx-orbitGesture.cx,g.cy-orbitGesture.cy);
      orbitGesture=g;
      return;
    }
    if(orbitDrag&&e.pointerId===orbitDrag.id){
      const dx=e.clientX-orbitDrag.x,dy=e.clientY-orbitDrag.y;
      orbitDrag.moved+=Math.abs(dx)+Math.abs(dy);
      if(orbitDrag.type==='touch'||orbitDrag.type==='pen'||orbitDrag.button===2||orbitDrag.button===1){
        /* 觸控單指 / 滑鼠右鍵中鍵: 旋轉 + 傾斜 */
        orbit.azimuth-=dx*0.0055;
        orbit.polar=clamp(orbit.polar-dy*0.0055,0.05,1.52);
        orbitApply();
      }else orbitPan(dx,dy);
      orbitDrag.x=e.clientX;orbitDrag.y=e.clientY;
    }
    return;
  }
  if(!lookDrag||e.pointerId!==lookDrag.id)return;
  const dx=e.clientX-lookDrag.x,dy=e.clientY-lookDrag.y;
  lookDrag.moved+=Math.abs(dx)+Math.abs(dy);
  if(mode==='walk'||mode==='game'){
    yaw-=dx*0.0042;pitch=clamp(pitch-dy*0.0042,-1.35,1.35);
  }
  lookDrag.x=e.clientX;lookDrag.y=e.clientY;
});
function orbitPointerEnd(e,isUp){
  if(!orbitPointers.has(e.pointerId))return;
  orbitPointers.delete(e.pointerId);
  if(isUp&&orbitDrag&&e.pointerId===orbitDrag.id&&mode==='orbit'&&orbitDrag.moved<6)pick(e);
  if(orbitPointers.size===1){
    /* 雙指放開一指: 剩下那指無縫接手單指旋轉, 不跳動 */
    const [id,pt]=[...orbitPointers.entries()][0];
    orbitDrag={id,button:0,type:pt.type,x:pt.x,y:pt.y,moved:99};
    orbitGesture=null;
  }else if(orbitPointers.size===0){orbitDrag=null;orbitGesture=null;}
  else orbitGesture=orbitGestureState();
}
addEventListener('pointerup',e=>{
  orbitPointerEnd(e,true);
  if(lookDrag&&e.pointerId===lookDrag.id){
    if((mode==='orbit'||mode==='walk')&&lookDrag.moved<6)pick(e);
    lookDrag=null;
  }
  if(e.pointerType==='mouse')firing=false;
});
addEventListener('pointercancel',e=>{lookDrag=null;firing=false;orbitPointerEnd(e,false);});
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
$('mOrbit').onclick=()=>{clickSfx();gotoMode('orbit');};
$('mWalk').onclick=()=>{clickSfx();gotoMode('walk');};
$('btnMenu').onclick=()=>{clickSfx();setMenu(!menuOpen());};
$('btnMenuClose').onclick=()=>{clickSfx();setMenu(false);};
$('menuScrim').onclick=()=>setMenu(false);
document.querySelectorAll('.menuCard').forEach(c=>{
  c.onclick=()=>{clickSfx();gotoMode(c.dataset.mode);};});
$('btnPause').onclick=()=>{clickSfx();pauseGame();};
$('btnResume').onclick=()=>{clickSfx();resumeGame();};
$('btnPauseOrbit').onclick=()=>{clickSfx();setMode('orbit');};
$('btnPauseWalk').onclick=()=>{clickSfx();setMode('walk');};
$('btnPauseMute').onclick=e=>{clickSfx();$('btnMute').click();
  e.target.textContent=$('btnMute').textContent;};
$('btnRestart1').onclick=()=>{clickSfx();startGame();lockPointer();};
$('btnRestart2').onclick=()=>{clickSfx();startGame();lockPointer();};
$('btnQuitToViewer').onclick=()=>{clickSfx();runActive=false;clearSlimes();setMode('orbit');};
$('btnOverToViewer').onclick=()=>{clickSfx();clearSlimes();setMode('orbit');};
$('btnLabel').onclick=e=>{showLabels=!showLabels;e.target.classList.toggle('on',showLabels);};
$('btnMute').onclick=e=>{unlockAudio();muted=!muted;
  if(masterGain)masterGain.gain.value=muted?0:0.5;
  if(window.ModeMusic)ModeMusic.setMuted(muted);
  e.target.textContent=muted?'音樂/音效：關':'音樂/音效：開';};
$('hSlider').addEventListener('input',e=>{
  const v=parseFloat(e.target.value);
  if(mode==='orbit'||mode==='menu'){
    orbit.radius=clamp((v-orbit.target.y)/Math.max(Math.cos(orbit.polar),0.08),3,900);
    orbitApply();
  }else camera.position.y=v;
});

/* ---------- 載入模型與碰撞 ---------- */
function b64buf(b){const s=atob(b),u=new Uint8Array(s.length);
  for(let i=0;i<s.length;i++)u[i]=s.charCodeAt(i);return u.buffer;}
/* 預設走路模式起點：校門外、眼高 1.7m、面向校門與校園（朝北） */
function placeWalkAtGate(){
  camera.position.copy(B(GATE_OUTSIDE[0],GATE_OUTSIDE[1],EYE));
  controls.target.copy(B(58,-70,2));
  setMode('walk');
  yaw=0;pitch=-0.02; // yaw=0 朝北（Blender +y），正對開啟的校門
  $('hSlider').value=EYE;
  $('info').textContent='校門外：往前走進校園';
}
function onModelLoaded(gltf){
  campusGroup=gltf.scene;scene.add(gltf.scene);
  if(mode==='musou'||EXTRA_MODES[mode]){campusGroup.visible=true;$('loading').style.display='none';collectLabelOccluders(gltf.scene);return;}
  collectLabelOccluders(gltf.scene);
  $('loading').style.display='none';
  if(mode==='fpv')return; // 已先進穿越機模式：GLB 載入後自動顯示，不覆蓋 fpv
  const hv=parseInt((location.hash.match(/view=(\d+)/)||[])[1]);
  const extraHash=Object.keys(EXTRA_MODES).find(k=>location.hash==='#'+k);
  if(extraHash){setMode(extraHash);}
  else if(location.hash.includes('musou')){setMode('musou');}
  else if(location.hash.includes('fpv')||new URLSearchParams(location.search).get('fpv-auto')==='1'){setMode('fpv');}
  else if(location.hash.includes('game')){startGame();}
  else if(location.hash.includes('orbit')||!isNaN(hv)){
    setView(VIEWS[isNaN(hv)?VIEWS.length-1:Math.min(hv,VIEWS.length-1)]);
    setMode('orbit');
  }
  else placeWalkAtGate(); // 預設（含 #walk）：走路模式、校門外起點
}
let campusLoadStarted=false;
function loadAll(){
  if(campusLoadStarted)return;campusLoadStarted=true;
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
loadAll(); // 赤霞關戰場為校園操場，與其他模式共用 GLB，一律載入

/* ---------- 主迴圈 ---------- */
const clock=new THREE.Clock();
function animate(){
  requestAnimationFrame(animate);
  const dt=Math.min(clock.getDelta(),0.05);
  if(mode==='orbit'||mode==='menu'){
    if(mode==='menu')orbit.azimuth+=dt*0.05; /* 選單緩慢環繞 */
    if(mode==='orbit'){
      const panSp=orbit.radius*0.55*dt;
      const fwd=new THREE.Vector3(-Math.sin(orbit.azimuth),0,-Math.cos(orbit.azimuth));
      const right=new THREE.Vector3(Math.cos(orbit.azimuth),0,-Math.sin(orbit.azimuth));
      if(keys['w']||keys['arrowup'])orbit.target.addScaledVector(fwd,panSp);
      if(keys['s']||keys['arrowdown'])orbit.target.addScaledVector(fwd,-panSp);
      if(keys['a']||keys['arrowleft'])orbit.target.addScaledVector(right,-panSp);
      if(keys['d']||keys['arrowright'])orbit.target.addScaledVector(right,panSp);
      if(keys['q'])orbit.azimuth+=dt*1.4;
      if(keys['e'])orbit.azimuth-=dt*1.4;
      if(keys['+']||keys['='])orbit.radius*=Math.pow(0.35,dt);
      if(keys['-']||keys['_'])orbit.radius*=Math.pow(2.8,dt);
      if(keys['pageup']||keys['r'])orbit.polar-=dt*0.9;
      if(keys['pagedown']||keys['f'])orbit.polar+=dt*0.9;
    }
    orbitApply();
  }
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
  else if(mode==='musou'&&window.MusouMode)MusouMode.update(dt);
  else if(mode==='fpv'&&window.FpvMode)FpvMode.update(dt);
  else if(EXTRA_MODES[mode]){const M=EXTRA_MODES[mode]();if(M)M.update(dt);}
  updateParticles(dt);updateTracers(dt);
  $('hVal').textContent=camera.position.y.toFixed(1);
  const labelsOn=showLabels&&(mode==='orbit'||mode==='walk');
  /* 遮擋測試分攤: 每 150ms 測 4 個標籤, 相機到標籤之間有建築量體就隱藏 */
  labelOccTimer+=dt;
  if(labelsOn&&labelOccluders.length&&labelOccTimer>0.15){
    labelOccTimer=0;
    for(let n=0;n<4;n++){
      const L=labelEls[labelOccIdx++%labelEls.length];
      const dir=L.pos.clone().sub(camera.position);
      const dist=dir.length();
      labelRay.set(camera.position,dir.normalize());
      labelRay.far=dist-2.5; /* 標籤在本棟屋頂上方, 末段不算遮擋 */
      L.occluded=labelRay.intersectObjects(labelOccluders,false).length>0;
    }
  }
  for(const L of labelEls){
    if(!labelsOn){L.el.style.display='none';continue;}
    const p=L.pos.clone().project(camera);
    if(p.z>1||p.x<-1||p.x>1||p.y<-1||p.y>1||L.occluded){L.el.style.display='none';continue;}
    L.el.style.display='block';
    L.el.style.left=((p.x*0.5+0.5)*innerWidth)+'px';
    L.el.style.top=((-p.y*0.5+0.5)*innerHeight)+'px';
  }
  renderer.render(scene,camera);
}
animate();
if(location.hash.includes('fpv')||new URLSearchParams(location.search).get('fpv-auto')==='1')setMode('fpv'); // 先進 FPV，GLB 載入後自動顯示
else if(location.hash.includes('musou')||new URLSearchParams(location.search).get('auto')==='1')setMode('musou');
else{const eh=Object.keys(EXTRA_MODES).find(k=>location.hash==='#'+k);
  if(eh)setMode(eh);} // 額外模式 hash 直達，GLB 載入後自動顯示
addEventListener('resize',()=>{
  camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();
  renderer.setSize(innerWidth,innerHeight);
});
/* 除錯/自動化驗證用把手 */
window.__game={get mode(){return mode;},startGame:startGame,setMode:setMode,
  camera:camera,get spawnPoint(){return spawnPoint;},get yawPitch(){return[yaw,pitch];},
  get slimes(){return slimes;},get player(){return player;},
  get score(){return score;},get wave(){return wave;},
  makeSlime:makeSlime,shoot:shoot,collideCircle:collideCircle,
  setYawPitch:(y,p)=>{yaw=y;pitch=p;},
  get labelOccluders(){return labelOccluders.length;},
  get labelsOccluded(){return labelEls.map(L=>!!L.occluded);},
  pauseGame:pauseGame,resumeGame:resumeGame,
  get orbit(){return{target:orbit.target.toArray(),radius:orbit.radius,azimuth:orbit.azimuth,polar:orbit.polar};},
  orbitZoomAt:orbitZoomAt,orbitPan:orbitPan,
  setFiring:v=>{firing=v;}};

/* ================= 冒險模式：寶箱 / 任務 / 闖關 / Boss / 音樂 / 成長 ================= */
let toastTimer=0;
function showToast(text,sec){
  const t=$('toast');t.textContent=text;t.style.display='block';
  toastTimer=sec||2.4;
}
const adv={coins:0,level:1,xp:0,xpNext:40,chapter:1,questIdx:0,questProg:0,
  chestsOpened:0,badges:0,killQuestBase:0,checkpoints:[],bossSpawned:false,won:false,
  save:{best:0,unlocked:1,wins:0}};
try{const sv=JSON.parse(localStorage.getItem('guanghuaAdventure')||'null');
  if(sv)adv.save=Object.assign(adv.save,sv);}catch(e){}
function advSave(won){
  adv.save.best=Math.max(adv.save.best,score);
  if(won){adv.save.wins=(adv.save.wins||0)+1;adv.save.unlocked=3;}
  else adv.save.unlocked=Math.max(adv.save.unlocked||1,adv.chapter);
  try{localStorage.setItem('guanghuaAdventure',JSON.stringify(adv.save));}catch(e){}
  advSaveInfo();
}
function advSaveInfo(){
  const el=$('saveInfo');if(!el)return;
  el.textContent='存檔：最高分 '+(adv.save.best||0)+'｜已解鎖第 '+(adv.save.unlocked||1)+' 章｜通關 '+(adv.save.wins||0)+' 次';
}
advSaveInfo();

/* ---- 寶箱 ---- */
const CHEST_SPOTS=[
  ['校門旁',64,-64],['光華園中央',-52,26],['光華園圓形草坪',-42,24],
  ['忠孝樓穿堂',-8,-19],['和平—悅學穿廊',-94,13],['體育館前',-59,54],
  ['信義樓前',-8,44],['綜合大樓前',42,-16],['志學樓前',82,-32],
  ['操場司令臺旁',46,-8],['圖書館前',-23,39],['仁愛樓前',-44,32]];
const chestGroup=new THREE.Group();scene.add(chestGroup);
let chests=[];
function makeChest(name,x,y){
  const g=new THREE.Group();
  const wood=new THREE.MeshStandardMaterial({color:0x92400e,roughness:0.65});
  const gold=new THREE.MeshStandardMaterial({color:0xfacc15,metalness:0.7,roughness:0.3,emissive:0x854d0e,emissiveIntensity:0.35});
  const base=new THREE.Mesh(new THREE.BoxGeometry(1.15,0.62,0.8),wood);base.position.y=0.31;g.add(base);
  const lidPivot=new THREE.Group();lidPivot.position.set(0,0.62,-0.4);g.add(lidPivot);
  const lid=new THREE.Mesh(new THREE.BoxGeometry(1.2,0.34,0.84),wood);lid.position.set(0,0.17,0.4);lidPivot.add(lid);
  const band=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.98,0.86),gold);band.position.y=0.48;g.add(band);
  const lock=new THREE.Mesh(new THREE.BoxGeometry(0.3,0.34,0.12),gold);lock.position.set(0,0.55,0.45);g.add(lock);
  const glow=new THREE.Mesh(new THREE.SphereGeometry(0.16,10,8),
    new THREE.MeshBasicMaterial({color:0xffe58a,transparent:true,opacity:0.95}));
  glow.position.y=1.25;g.add(glow);
  g.position.set(x,0,-y);g.rotation.y=Math.random()*Math.PI*2;
  chestGroup.add(g);
  return {name:name,x:x,y:y,group:g,lid:lidPivot,glow:glow,opened:false,anim:0,phase:Math.random()*6.28};
}
function resetChests(){
  for(const c of chests)chestGroup.remove(c.group);
  chests=CHEST_SPOTS.map(s=>makeChest(s[0],s[1],s[2]));
}
const CHEST_REWARDS=[
  {id:'heal',label:'補血藥水',desc:'回復 40 體力',apply(){player.hp=Math.min(player.maxHp,player.hp+40);}},
  {id:'speed',label:'疾風鞋',desc:'移動加速 20 秒',apply(){buffSpeedT=20;}},
  {id:'rapid',label:'連射水槍',desc:'射速大幅提升 20 秒',apply(){buffRapidT=20;}},
  {id:'shield',label:'守護護盾',desc:'獲得 40 點護盾',apply(){shield+=40;buffShieldT=999;}},
  {id:'coins',label:'金幣袋',desc:'金幣 +30',apply(){adv.coins+=30;score+=100;}},
  {id:'xp',label:'經驗寶石',desc:'經驗 +30',apply(){gainXp(30);}}];
function openChest(c){
  if(!c||c.opened)return false;
  c.opened=true;c.anim=0.0001;adv.chestsOpened++;
  const r=CHEST_REWARDS[Math.floor(Math.random()*CHEST_REWARDS.length)];
  r.apply();
  burst(c.x,c.y,1.1,0xfacc15,42,3.2);
  popup(new THREE.Vector3(c.x,2.1,-c.y),r.label);
  showToast('開啟寶箱（'+c.name+'）\n'+r.label+'：'+r.desc,2.6);
  sfx.wave();tone(988,1319,0.22,'triangle',0.2,0.08);
  gainXp(12);updateHud();
  if(QUESTS[adv.questIdx]&&QUESTS[adv.questIdx].type==='chest')advQuestProgress(1);
  return true;
}
function nearestChest(){
  let best=null,bd=3.0;
  for(const c of chests){if(c.opened)continue;
    const d=Math.hypot(c.x-player.x,c.y-player.y);
    if(d<bd){bd=d;best=c;}}
  return best;
}

/* ---- 校園徽章（支線收集） ---- */
const BADGE_SPOTS=[[58,-58],[-52,28],[59,-40],[-76,-4],[90,-48],[-10,56]];
const badgeGroup=new THREE.Group();scene.add(badgeGroup);
let badges=[];
function resetBadges(){
  for(const b of badges)badgeGroup.remove(b.group);
  badges=BADGE_SPOTS.map((s,i)=>{
    const g=new THREE.Group();
    const disc=new THREE.Mesh(new THREE.CylinderGeometry(0.55,0.55,0.1,24),
      new THREE.MeshStandardMaterial({color:0xfacc15,metalness:0.75,roughness:0.25,emissive:0x854d0e,emissiveIntensity:0.5}));
    disc.rotation.x=Math.PI/2;g.add(disc);
    const star=new THREE.Mesh(new THREE.OctahedronGeometry(0.3),
      new THREE.MeshBasicMaterial({color:0xfff7cc}));
    g.add(star);
    g.position.set(s[0],1.5,-s[1]);badgeGroup.add(g);
    return {x:s[0],y:s[1],group:g,taken:false,phase:i*1.1};
  });
}

/* ---- 任務光柱 ---- */
const beacon=new THREE.Group();
const beaconCol=new THREE.Mesh(new THREE.CylinderGeometry(1.5,1.5,26,20,1,true),
  new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.22,side:THREE.DoubleSide,depthWrite:false}));
beaconCol.position.y=13;beacon.add(beaconCol);
const beaconRing=new THREE.Mesh(new THREE.TorusGeometry(1.7,0.1,8,36),
  new THREE.MeshBasicMaterial({color:0xffc845}));
beaconRing.rotation.x=Math.PI/2;beaconRing.position.y=0.25;beacon.add(beaconRing);
const beaconGem=new THREE.Mesh(new THREE.OctahedronGeometry(0.65),
  new THREE.MeshBasicMaterial({color:0xffe58a}));
beaconGem.position.y=4.2;beacon.add(beaconGem);
beacon.visible=false;scene.add(beacon);
function setBeacon(x,y){beacon.position.set(x,0,-y);beacon.visible=true;}

/* ---- 任務鏈 / 三章 ---- */
const QUESTS=[
  {chapter:1,title:'第 1 章・校門守衛',text:'前往校門集合點',type:'reach',x:58,y:-64,r:5,reward:20},
  {chapter:1,title:'第 1 章・校門守衛',text:'擊退校門口的史萊姆',type:'kills',need:6,reward:40,
   spawn:['green','green','green','blue','fly','green','bomb','blue']},
  {chapter:2,title:'第 2 章・光華園尋寶',text:'到光華園開啟 1 個寶箱',type:'chest',need:1,x:-52,y:28,r:8,reward:40},
  {chapter:2,title:'第 2 章・光華園尋寶',text:'收集校園徽章',type:'badges',need:3,reward:60},
  {chapter:2,title:'第 2 章・大樓巡邏',text:'巡邏忠孝樓、和平—悅學穿廊、體育館',type:'checkpoints',reward:80,
   points:[['忠孝樓穿堂',-8,-19],['和平—悅學穿廊',-94,13],['體育館前',-59,54]],
   spawn:['fly','spitter','split','blue','bomb','elite','fly','spitter']},
  {chapter:3,title:'第 3 章・操場決戰',text:'前往操場，迎戰史萊姆王！',type:'reach',x:59,y:-23,r:9,reward:50},
  {chapter:3,title:'第 3 章・操場決戰',text:'擊敗史萊姆王',type:'boss',need:1,reward:500}];
function questHud(){
  const q=QUESTS[adv.questIdx];
  $('chapter').textContent=adv.chapter;
  $('coins').textContent=adv.coins;
  $('plevel').textContent=adv.level;
  $('xpBar').style.width=clamp(adv.xp/adv.xpNext*100,0,100)+'%';
  const buffs=[];
  if(buffSpeedT>0)buffs.push('疾風'+Math.ceil(buffSpeedT)+'s');
  if(buffRapidT>0)buffs.push('連射'+Math.ceil(buffRapidT)+'s');
  if(shield>0)buffs.push('護盾'+Math.ceil(shield));
  $('buffs').textContent=buffs.join(' ');
  if(!q){$('questTitle').textContent='任務完成';$('questText').textContent='校園恢復和平！';
    $('questProg').textContent='寶箱 '+adv.chestsOpened+'｜徽章 '+adv.badges;return;}
  $('questTitle').textContent=q.title;
  $('questText').textContent=q.text;
  let prog='';
  if(q.type==='kills'||q.type==='badges'||q.type==='chest'||q.type==='boss')
    prog='進度 '+Math.min(adv.questProg,q.need||1)+' / '+(q.need||1);
  else if(q.type==='checkpoints')
    prog='已巡邏 '+adv.checkpoints.filter(Boolean).length+' / '+q.points.length+
      (adv.checkpoints.some(v=>!v)?'（下一站：'+q.points[adv.checkpoints.findIndex(v=>!v)][0]+'）':'');
  const tx=q.type==='checkpoints'?(q.points[adv.checkpoints.findIndex(v=>!v)]||[])[1]:q.x;
  const ty=q.type==='checkpoints'?(q.points[adv.checkpoints.findIndex(v=>!v)]||[])[2]:q.y;
  if(tx!==undefined&&tx!==null){
    const d=Math.hypot(tx-player.x,ty-player.y);
    prog+=(prog?'｜':'')+'距離 '+Math.round(d)+' 公尺';
  }
  prog+='｜寶箱 '+adv.chestsOpened+'｜徽章 '+adv.badges+'/6';
  $('questProg').textContent=prog;
}
window.__advHud=questHud;
function spawnAt(type,x,y){
  const p={x:x,y:y};collideCircle(p,SLIME_TYPES[type].r*0.85);
  const s=makeSlime(type,p.x,p.y,0,1);
  burst(p.x,p.y,0.6,SLIME_TYPES[type].color,10,1.8);
  return s;
}
function spawnQuestEnemies(list){
  const pts=[[59,-23],[-52,28],[58,-62],[85,-35],[-4,-14],[-70,10],[-59,50],[34,-16]];
  list.forEach((type,i)=>{
    const base=pts[i%pts.length];
    spawnQueue.push({type:type,x:base[0]+(Math.random()*12-6),y:base[1]+(Math.random()*12-6)});
  });
}
function startQuest(idx){
  adv.questIdx=idx;adv.questProg=0;
  const q=QUESTS[idx];
  if(!q){winGame();return;}
  if(q.chapter!==adv.chapter){
    adv.chapter=q.chapter;
    showBanner('第 '+q.chapter+' 章\n'+q.title.split('・')[1],2.4);
    player.hp=Math.min(player.maxHp,player.hp+30);
  }
  adv.checkpoints=q.type==='checkpoints'?q.points.map(()=>false):[];
  if(q.spawn)spawnQuestEnemies(q.spawn);
  if(q.type==='boss'&&!adv.bossSpawned){
    adv.bossSpawned=true;
    const boss=spawnAt('boss',59,-23);
    showBanner('史萊姆王出現了！\n小心衝擊波與分裂小史萊姆',3);
    sfx.over();
  }
  updateBeacon();questHud();updateHud();
}
function updateBeacon(){
  const q=QUESTS[adv.questIdx];
  if(!q){beacon.visible=false;return;}
  if(q.type==='checkpoints'){
    const i=adv.checkpoints.findIndex(v=>!v);
    if(i>=0)setBeacon(q.points[i][1],q.points[i][2]);else beacon.visible=false;
  }else if(q.x!==undefined)setBeacon(q.x,q.y);
  else if(q.type==='badges'){
    const b=badges.find(b=>!b.taken);
    if(b)setBeacon(b.x,b.y);else beacon.visible=false;
  }else if(q.type==='boss'){
    const boss=slimes.find(s=>s.type==='boss');
    if(boss)setBeacon(boss.x,boss.y);else beacon.visible=false;
  }else beacon.visible=false;
}
function advQuestProgress(n){
  const q=QUESTS[adv.questIdx];if(!q)return;
  adv.questProg+=n;
  if(adv.questProg>=(q.need||1))completeQuest();
  else questHud();
}
function completeQuest(){
  const q=QUESTS[adv.questIdx];if(!q)return;
  adv.coins+=q.reward;score+=q.reward*2;
  showToast('任務完成：'+q.text+'\n金幣 +'+q.reward,2.6);
  sfx.wave();gainXp(25);advSave(false);
  startQuest(adv.questIdx+1);updateHud();
}
function winGame(){
  if(adv.won)return;adv.won=true;runActive=false;resetInput();
  advSave(true);
  if(document.pointerLockElement)document.exitPointerLock();
  $('winInfo').textContent='分數 '+score+'｜金幣 '+adv.coins+'｜擊破 '+kills+
    ' 隻｜寶箱 '+adv.chestsOpened+' 個｜徽章 '+adv.badges+'/6｜等級 '+adv.level;
  sfx.wave();tone(784,1047,0.4,'triangle',0.22,0.3);
  setMode('win');
}

/* ---- 成長：經驗 / 升級三選一 ---- */
const UPGRADES=[
  {id:'dmg',label:'水壓強化',desc:'射擊傷害 +1',apply(){playerDamage+=1;}},
  {id:'rate',label:'連射模組',desc:'射速 +35%',apply(){fireRate*=1.35;}},
  {id:'speed',label:'輕便跑鞋',desc:'移動速度 +18%',apply(){moveMul*=1.18;}},
  {id:'hp',label:'體力上限',desc:'體力上限 +25 並回復 25',apply(){player.maxHp+=25;player.hp+=25;}},
  {id:'shield',label:'守護結界',desc:'立即獲得 50 護盾',apply(){shield+=50;}},
  {id:'magnet',label:'金幣磁吸',desc:'徽章與寶箱感應範圍變大，金幣 +20',apply(){adv.coins+=20;}}];
let pendingLevels=0;
function gainXp(n){
  if(!runActive&&mode!=='game')return;
  adv.xp+=n;
  while(adv.xp>=adv.xpNext){adv.xp-=adv.xpNext;adv.level++;adv.xpNext=Math.round(adv.xpNext*1.45);pendingLevels++;}
  questHud();
  if(pendingLevels>0&&mode==='game')openUpgrade();
}
function openUpgrade(){
  resetInput();
  const pool=UPGRADES.slice();const picks=[];
  while(picks.length<3&&pool.length)picks.push(pool.splice(Math.floor(Math.random()*pool.length),1)[0]);
  const box=$('upgradeBtns');box.innerHTML='';
  picks.forEach((u,i)=>{
    const b=document.createElement('button');
    b.innerHTML=(i+1)+'. '+u.label+'<small>'+u.desc+'</small>';
    b.onclick=()=>chooseUpgrade(u);
    box.appendChild(b);
  });
  window.__upgradePicks=picks;
  setMode('upgrade');
  if(document.pointerLockElement)document.exitPointerLock();
  sfx.wave();
}
function chooseUpgrade(u){
  if(mode!=='upgrade')return;
  u.apply();pendingLevels=Math.max(0,pendingLevels-1);
  showToast('強化：'+u.label,1.8);updateHud();
  if(pendingLevels>0){openUpgrade();return;}
  setMode('game');lockPointer();
}
addEventListener('keydown',e=>{
  if(mode==='upgrade'&&['1','2','3'].includes(e.key)){
    const u=(window.__upgradePicks||[])[Number(e.key)-1];
    if(u)chooseUpgrade(u);
  }
  if(mode==='game'&&(e.key==='e'||e.key==='E')){
    const c=nearestChest();if(c)openChest(c);
  }
});
$('btnInteract').onclick=()=>{unlockAudio();const c=nearestChest();if(c)openChest(c);};
$('btnWinRestart').onclick=()=>{clickSfx();startGame();lockPointer();};
$('btnWinToViewer').onclick=()=>{clickSfx();clearSlimes();setMode('orbit');};

/* ---- 敵人特殊行為 / 酸液 / 衝擊波 ---- */
const acidGroup=new THREE.Group();scene.add(acidGroup);
let acids=[]; // {x,y,h,vx,vy,vh,mesh}
function spitAcid(s){
  const dx=player.x-s.x,dy=player.y-s.y,d=Math.hypot(dx,dy)||1;
  const mesh=new THREE.Mesh(new THREE.SphereGeometry(0.22,12,10),
    new THREE.MeshBasicMaterial({color:0xa3e635}));
  acidGroup.add(mesh);
  acids.push({x:s.x,y:s.y,h:1.1,vx:dx/d*11,vy:dy/d*11,vh:3.2,mesh:mesh,life:3});
  tone(300,900,0.16,'sine',0.12);
}
const shockGroup=new THREE.Group();scene.add(shockGroup);
let shocks=[]; // {x,y,r,mesh,hitDone}
function bossShockwave(s){
  const mesh=new THREE.Mesh(new THREE.TorusGeometry(1,0.14,8,48),
    new THREE.MeshBasicMaterial({color:0xff6b35,transparent:true,opacity:0.9}));
  mesh.rotation.x=Math.PI/2;mesh.position.set(s.x,0.35,-s.y);
  shockGroup.add(mesh);
  shocks.push({x:s.x,y:s.y,r:1,mesh:mesh,hitDone:false});
  burst(s.x,s.y,0.5,0xff6b35,36,4.5);
  noiseBurst(0.35,0.3,500);shake=Math.max(shake,0.5);
  showToast('史萊姆王衝擊波！跳開距離或拉開！',1.4);
}
function explodeBomb(s){
  burst(s.x,s.y,0.8,0xf97316,55,5);
  burst(s.x,s.y,0.8,0x1f2937,30,3.5);
  noiseBurst(0.4,0.4,700);shake=Math.max(shake,0.6);
  const d=Math.hypot(player.x-s.x,player.y-s.y);
  if(d<4.2)damagePlayer(26,s.x,s.y);
}
window.__advKill=function(s){
  adv.coins+=Math.max(1,Math.round(SLIME_TYPES[s.type].score/10));
  gainXp(s.type==='boss'?120:s.type==='elite'?40:10);
  const q=QUESTS[adv.questIdx];
  if(s.type==='split'){
    for(let i=0;i<2;i++)spawnAt('mini',s.x+(Math.random()*2-1),s.y+(Math.random()*2-1));
    showToast('分裂史萊姆裂成小史萊姆了！',1.3);
  }
  if(s.type==='bomb')explodeBomb(s);
  if(q&&q.type==='kills')advQuestProgress(1);
  if(q&&q.type==='boss'&&s.type==='boss')advQuestProgress(1);
  questHud();
};

/* ---- 程序音樂：探索 / 戰鬥 / Boss ---- */
const music={step:0,nextTime:0,timer:null,intensity:0};
const CHORDS=[[220,261.6,329.6],[174.6,220,261.6],[196,246.9,293.7],[164.8,196,246.9]]; // Am F G Em
const MELODY=[440,0,523.3,659.3,0,587.3,523.3,0,440,0,392,440,523.3,0,0,0,
              349.2,0,440,523.3,0,466.2,440,0,392,0,329.6,392,440,0,0,0];
function musicNote(freq,time,dur,type,vol){
  if(!audioCtx||muted||!freq)return;
  const o=audioCtx.createOscillator(),g=audioCtx.createGain();
  o.type=type;o.frequency.value=freq;
  g.gain.setValueAtTime(0,time);
  g.gain.linearRampToValueAtTime(vol,time+0.02);
  g.gain.exponentialRampToValueAtTime(0.001,time+dur);
  o.connect(g);g.connect(masterGain);o.start(time);o.stop(time+dur+0.05);
}
function musicDrum(time,vol,high){
  if(!audioCtx||muted)return;
  const n=Math.floor(audioCtx.sampleRate*0.07);
  const buf=audioCtx.createBuffer(1,n,audioCtx.sampleRate);
  const ch=buf.getChannelData(0);
  for(let i=0;i<n;i++)ch[i]=(Math.random()*2-1)*(1-i/n);
  const src=audioCtx.createBufferSource();src.buffer=buf;
  const f=audioCtx.createBiquadFilter();f.type=high?'highpass':'lowpass';
  f.frequency.value=high?6000:220;
  const g=audioCtx.createGain();g.gain.value=vol;
  src.connect(f);f.connect(g);g.connect(masterGain);src.start(time);
}
function scheduleMusic(){
  if(!audioCtx)return;
  const spb=60/132/2; // 132 BPM 八分音符
  while(music.nextTime<audioCtx.currentTime+0.28){
    const step=music.step,t=music.nextTime;
    const chord=CHORDS[Math.floor(step/8)%4];
    const inten=music.intensity;
    if(step%8===0)chord.forEach(f=>musicNote(f,t,spb*8,'triangle',0.045));
    musicNote(chord[0]/2,t,spb*1.8,'sine',inten>0?0.13:0.08);
    if(inten>0&&step%2===1)musicNote(chord[0]/2,t,spb,'sine',0.07);
    const mel=MELODY[step%32];
    if(mel)musicNote(mel*(inten===2?1.5:1),t,spb*1.7,'square',inten===2?0.05:0.035);
    if(inten>0){
      if(step%4===0)musicDrum(t,0.16,false);
      if(step%4===2)musicDrum(t,0.10,true);
      if(inten===2&&step%2===0)musicDrum(t,0.05,true);
    }
    music.step++;music.nextTime+=spb;
  }
}
function startMusic(){return; // 已改由 music.js ModeMusic 統一管理各模式音樂
  if(!audioCtx||music.timer)return;
  music.nextTime=audioCtx.currentTime+0.06;music.step=0;
  music.timer=setInterval(scheduleMusic,90);
}
window.__startMusic=startMusic;

/* ---- 冒險主更新 ---- */
window.__advReset=function(){
  adv.coins=0;adv.level=1;adv.xp=0;adv.xpNext=40;adv.chapter=1;
  adv.chestsOpened=0;adv.badges=0;adv.bossSpawned=false;adv.won=false;pendingLevels=0;
  for(const a of acids)acidGroup.remove(a.mesh);acids=[];
  for(const sh of shocks)shockGroup.remove(sh.mesh);shocks=[];
  resetChests();resetBadges();
  chestGroup.visible=true;badgeGroup.visible=true;
  startQuest(0);
};
window.__advSave=advSave;
window.__advUpdate=function(dt){
  buffSpeedT=Math.max(0,buffSpeedT-dt);
  buffRapidT=Math.max(0,buffRapidT-dt);
  if(toastTimer>0){toastTimer-=dt;if(toastTimer<=0)$('toast').style.display='none';}
  const now=performance.now()/1000;
  /* 寶箱動畫 + 互動提示 */
  for(const c of chests){
    c.glow.visible=!c.opened;
    if(!c.opened)c.glow.position.y=1.25+Math.sin(now*3+c.phase)*0.12;
    if(c.anim>0&&c.anim<1){c.anim=Math.min(1,c.anim+dt*1.8);
      c.lid.rotation.x=-1.9*(1-Math.pow(1-c.anim,3));}
  }
  const near=nearestChest();
  const ib=$('btnInteract');
  if(near){ib.style.display='block';ib.textContent='開啟寶箱：'+near.name+(IS_TOUCH?'':'（E）');}
  else ib.style.display='none';
  /* 徽章 */
  for(const b of badges){
    if(b.taken)continue;
    b.group.rotation.y=now*2.4+b.phase;
    b.group.position.y=1.5+Math.sin(now*2.6+b.phase)*0.22;
    if(Math.hypot(b.x-player.x,b.y-player.y)<1.7){
      b.taken=true;b.group.visible=false;adv.badges++;
      adv.coins+=15;score+=80;
      burst(b.x,b.y,1.6,0xfacc15,30,3);
      showToast('收集校園徽章 '+adv.badges+'/6（金幣 +15）',2);
      sfx.wave();gainXp(15);
      const q=QUESTS[adv.questIdx];
      if(q&&q.type==='badges')advQuestProgress(1);
      updateBeacon();updateHud();
    }
  }
  /* 任務到達判定 */
  const q=QUESTS[adv.questIdx];
  if(q){
    if(q.type==='reach'&&Math.hypot(q.x-player.x,q.y-player.y)<q.r)completeQuest();
    else if(q.type==='checkpoints'){
      const i=adv.checkpoints.findIndex(v=>!v);
      if(i>=0&&Math.hypot(q.points[i][1]-player.x,q.points[i][2]-player.y)<5){
        adv.checkpoints[i]=true;
        showToast('巡邏完成：'+q.points[i][0],1.8);sfx.wave();gainXp(12);
        if(adv.checkpoints.every(Boolean))completeQuest();
        else{updateBeacon();questHud();}
      }
    }
    if(q.type==='boss')updateBeacon();
  }
  /* 敵人特殊行為 */
  for(let i=slimes.length-1;i>=0;i--){
    const s=slimes[i],t=SLIME_TYPES[s.type];
    const dist=Math.hypot(player.x-s.x,player.y-s.y);
    if(t.bomb){
      if(s.fuse<0&&dist<3.2){s.fuse=0.85;showToast('爆炸史萊姆要爆了，快跑！',1.1);tone(1200,1600,0.12,'square',0.14);}
      if(s.fuse>=0){
        s.fuse-=dt;
        s.bodyMat.emissive.setHex(Math.floor(now*14)%2?0xffffff:0xf97316);
        s.bodyMat.emissiveIntensity=1;
        if(s.fuse<0){explodeBomb(s);removeSlime(s);continue;}
      }
    }
    if(t.spitter&&dist<26&&dist>5){
      s.shootCd-=dt;
      if(s.shootCd<=0){spitAcid(s);s.shootCd=2.4+Math.random()*0.8;}
    }
    if(t.boss){
      s.shockCd-=dt;
      if(s.shockCd<=0&&dist<24){bossShockwave(s);s.shockCd=5.5;}
      const frac=s.hp/s.maxHp;
      const stage=frac<0.33?2:(frac<0.66?1:0);
      if(stage>s.splitStage){
        s.splitStage=stage;
        for(let k=0;k<4;k++)spawnAt(k%2?'mini':'green',s.x+(Math.random()*6-3),s.y+(Math.random()*6-3));
        showToast('史萊姆王分裂出小史萊姆！',1.8);
      }
    }
  }
  /* 酸液 */
  for(let i=acids.length-1;i>=0;i--){
    const a=acids[i];a.life-=dt;
    a.x+=a.vx*dt;a.y+=a.vy*dt;a.h+=a.vh*dt;a.vh-=8.5*dt;
    a.mesh.position.set(a.x,Math.max(0.15,a.h),-a.y);
    const hitPlayer=Math.hypot(a.x-player.x,a.y-player.y)<0.75&&a.h<2.1;
    if(hitPlayer){damagePlayer(12,a.x-a.vx*0.1,a.y-a.vy*0.1);
      burst(a.x,a.y,1.2,0xa3e635,16,2.4);}
    if(hitPlayer||a.h<=0.12||a.life<=0){
      if(!hitPlayer)burst(a.x,a.y,0.3,0xa3e635,10,1.8);
      acidGroup.remove(a.mesh);acids.splice(i,1);
    }
  }
  /* 衝擊波 */
  for(let i=shocks.length-1;i>=0;i--){
    const sh=shocks[i];sh.r+=dt*11;
    sh.mesh.scale.set(sh.r,sh.r,1);
    sh.mesh.material.opacity=Math.max(0,0.9-sh.r/16);
    const d=Math.hypot(player.x-sh.x,player.y-sh.y);
    if(!sh.hitDone&&Math.abs(d-sh.r)<0.9){
      sh.hitDone=true;damagePlayer(16,sh.x,sh.y);
    }
    if(sh.r>17){shockGroup.remove(sh.mesh);shocks.splice(i,1);}
  }
  /* 光柱動畫 */
  if(beacon.visible){
    beaconRing.rotation.z=now*1.6;
    beaconGem.position.y=4.2+Math.sin(now*2.8)*0.45;
    beaconGem.rotation.y=now*2.2;
    beaconCol.material.opacity=0.16+0.09*Math.sin(now*3.4);
  }
  /* 音樂強度 */
  const bossAlive=slimes.some(s=>s.type==='boss');
  const nearEnemy=slimes.some(s=>Math.hypot(s.x-player.x,s.y-player.y)<34);
  music.intensity=bossAlive?2:(nearEnemy?1:0);
  questHud();
};
/* 檢視模式隱藏冒險物件 */
const _setMode=setMode;
setMode=function(m){
  _setMode(m);
  const show=(m==='game'||m==='paused'||m==='over'||m==='upgrade'||m==='win');
  chestGroup.visible=show;badgeGroup.visible=show;
  beacon.visible=show&&!!QUESTS[adv.questIdx];
  if(show)updateBeacon();
};
/* 擴充除錯把手 */
Object.assign(window.__game,{
  openChest:openChest,nearestChest:nearestChest,spawnAt:spawnAt,
  completeQuest:completeQuest,startQuest:startQuest,gainXp:gainXp,
  chooseUpgrade:u=>chooseUpgrade(u),
  teleport:(x,y)=>{player.x=x;player.y=y;},
  quests:QUESTS});
Object.defineProperties(window.__game,{
  adv:{get:()=>adv},chests:{get:()=>chests},badges:{get:()=>badges},
  music:{get:()=>music},acids:{get:()=>acids},shocks:{get:()=>shocks}});
