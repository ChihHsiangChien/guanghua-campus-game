'use strict';
/* 穿越機模式（FPV drone）：在校園 GLB 上飛穿越機，檢查點光圈任務＋自由飛行。
   相容 vendor Three.js r147 全域 THREE。由 game.js setMode('fpv') 進入，
   介面比照 musou.js：window.FpvMode {enter(ctx)/exit/update(dt)/active/...}。
   本檔在 index.html 於 musou.js 之後、game.js 之前載入：game.js 引用時
   一律以 window.FpvMode 防 undefined；fpv.js 不依賴 game.js 的任何全域變數，
   場景/相機/碰撞線段都由 enter(ctx) 傳入。
   座標：內部飛行狀態用 three 座標 (x, 高度, z)；校園 Blender 座標 (x東, y北, z上)
   與 three 的關係是 three=(x, z, -y)，即 Blender y = -three z。
   collision.json 線段是 Blender XY，碰撞時把無人機位置換成 (bx=pos.x, by=-pos.z)
   做圓-線段推擠，法線再換回 three (nx, 0, -ny)。檢查點表用 Blender (x,y,高度) 書寫。 */
(function(){
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const params=new URLSearchParams(location.search);
const B2T=(x,y,z)=>new THREE.Vector3(x,z,-y); // Blender -> three

/* ---------- 檢查點路線（Blender x, y, 高度 m；半徑 3m 光圈） ----------
   路線以 collision.json 線段＋下方建築高度表做直線淨空驗證（每段取樣，
   高度低於建築高度時與牆段最小距離 >=2.7m）。忠孝穿堂段（第 3->4 圈）
   自動巡航時在穿堂範圍內限高 2.8m 穿過穿堂；手動飛行請自行保持低空。 */
const CHECKPOINTS=[
  {name:'校門',        x:58,  y:-82, z:3},
  {name:'風雨走廊',    x:18,  y:-50, z:2.4},
  {name:'忠孝穿堂',    x:-10, y:-18, z:2.4},
  {name:'光華園',      x:-52, y:28,  z:9},
  {name:'忠孝樓南側',  x:8,   y:-34, z:7},
  {name:'操場',        x:59,  y:-23, z:9},
  {name:'志學樓前',    x:88,  y:-38, z:14},
  {name:'綜合大樓屋頂旁',x:66,y:20,  z:34},
  {name:'圖書館／信義樓',x:-16,y:58, z:20},
  {name:'體育館',      x:-59, y:58,  z:16},
  {name:'和平樓折版旁',x:-70, y:2,   z:16},
  {name:'回校門',      x:58,  y:-86, z:4}
];
const SPAWN={x:58,y:-94,z:2.2};           // 校門外（同 collision.json spawn）
const GEARS=[                              // 速度檔位：最大水平速度 m/s
  {name:'慢速',max:6},{name:'中速',max:12},{name:'快速',max:22},{name:'極速',max:36}];

/* ---------- 建築高度近似表 ----------
   collision.json 只有平面線段、無高度；依線段中點落入的建築範圍粗分高度（公尺）：
   綜合大樓 5F 約 27、悅學樓 5F 約 17、志學樓 4F 約 14、體育館約 12、
   和平樓 3F＋折版約 12、仁愛/忠孝/專科/圖書館 3F 約 11、信義樓 2F 約 10、
   警衛室/司令臺約 4、穿廊柱約 3.5、側/後校門柱約 2.5、圍牆約 1.8 取 2。
   風雨走廊（頂高約 3.25m）不在 collision.json 內，無碰撞：可低空穿過或飛越，
   頂棚不會擋（已知限制）。忠孝穿堂兩側牆段為全高，穿堂開口本身無線段，
   低空（<約 3.2m）可穿；穿堂天花板無碰撞判定，飛太高會視覺穿頂（限制）。
   樹木無座標資料，以少數近似樹幹圓柱代表（風雨走廊西側樹列、光華園北/西側），
   非每棵樹都有碰撞（限制）。 */
const HEIGHT_ZONES=[ // [x0,x1,y0,y1,高度]（Blender XY，依序比對，順序有意義）
  [66,76,-82,-74,4],      // 警衛室（兼校門東側圍牆段，高估為 4）
  [36,58,-13,7,4],        // 司令臺（另以線段長度 <=23 與綜合大樓牆段區分）
  [-35,-28,3,10,1.5],     // 光華園刻字石
  [-20,-9,10,22,1],       // 光華園水池
  [0,6,63,72,2.5],        // 側校門柱
  [-85,-78,62,70,2.5],    // 後校門柱
  [-131,-86,-9,37,17],    // 悅學樓
  [-114,-70,36,66,11],    // 專科教室大樓
  [-78,-36,54,96,12],     // 體育館
  [-34,-8,40,68,11],      // 圖書館大樓
  [-42,10,-32,18,11],     // 忠孝樓（含穿堂兩側牆）
  [0,66,-26,32,27],       // 綜合大樓
  [68,137,-83,-8,14],     // 志學樓（東側緊鄰圍牆段一併高估）
  [-77,-20,19,68,11],     // 仁愛樓
  [-40,24,28,94,10],      // 信義樓
  [-108,-36,-36,44,12]    // 和平樓
];
function segHeight(s){
  const mx=(s[0]+s[2])/2,my=(s[1]+s[3])/2;
  const len=Math.hypot(s[2]-s[0],s[3]-s[1]);
  if(len<1)return 3.5;                       // 通廊/門柱小段
  for(let i=0;i<HEIGHT_ZONES.length;i++){
    const zn=HEIGHT_ZONES[i];
    if(i===1&&len>23)continue;               // 司令臺範圍內的長段是綜合大樓牆
    if(mx>=zn[0]&&mx<=zn[1]&&my>=zn[2]&&my<=zn[3])return zn[4];
  }
  return 2;                                  // 其餘視為圍牆
}
/* 近似樹幹：[Blender x, y, 半徑, 高度] */
const TREES=[
  [26,-66,1.1,9],[18,-56,1.1,9],[10,-46,1.1,9],[2,-36,1.1,9],[-4,-28,1.0,8], // 風雨走廊西側樹列（近似）
  [-66,34,1.3,10],[-60,42,1.2,10],[-44,44,1.2,9]                              // 光華園北/西側（近似）
];

/* ---------- 狀態 ---------- */
let inited=false,active=false,scene,camera,renderer,ctxRef=null;
let group=null,drone=null,props=[],ringMeshes=[],beacon=null;
let collSegs=[],collSrcRef=null;             // 由 ctx.getSegments() 取得的即時線段（不複製過期資料）
const pos=B2T(SPAWN.x,SPAWN.y,SPAWN.z);      // three 座標
const vel=new THREE.Vector3();
let yaw=0,pitch=0,roll=0,yawVel=0;           // yaw=0 朝北（Blender +y / three -z），與 game.js walk 相同慣例
let gear=1,thirdPerson=false,mission=true,playMode='mission',auto=false,paused=false,finished=false; // playMode: mission|free|supply（舊名 bomb 相容）
let cpIndex=0,missionTime=0,timerOn=false,collisions=0,durability=100,battery=100;
let shake=0,hitCooldown=0,crashTimer=0,warnTimer=0,finishTimer=0,laps=0,elapsed=0; // shake 僅供撞擊回饋
let best=null;try{best=JSON.parse(localStorage.getItem('guanghuaFpvBest')||'null');}catch(e){}
const keys={};
const joyL={x:0,y:0},joyR={x:0,y:0};        // 觸控雙搖桿：左=前後/偏航，右=平移/升降

/* ---------- 螺旋槳聲（WebAudio 程序合成，首次互動啟動） ---------- */
const AudioSys={ctx:null,gain:null,osc:null,osc2:null,noiseGain:null,soundOn:true,
  init(){
    if(this.ctx)return true;
    try{
      const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return false;
      this.ctx=new AC();
      this.gain=this.ctx.createGain();this.gain.gain.value=0;
      const lp=this.ctx.createBiquadFilter();lp.type='lowpass';lp.frequency.value=2400;
      this.gain.connect(lp);lp.connect(this.ctx.destination);
      this.osc=this.ctx.createOscillator();this.osc.type='sawtooth';this.osc.frequency.value=90;
      const og=this.ctx.createGain();og.gain.value=0.5;this.osc.connect(og);og.connect(this.gain);
      this.osc2=this.ctx.createOscillator();this.osc2.type='square';this.osc2.frequency.value=181;
      const og2=this.ctx.createGain();og2.gain.value=0.22;this.osc2.connect(og2);og2.connect(this.gain);
      const len=this.ctx.sampleRate;const buf=this.ctx.createBuffer(1,len,this.ctx.sampleRate);
      const ch=buf.getChannelData(0);for(let i=0;i<len;i++)ch[i]=Math.random()*2-1;
      const src=this.ctx.createBufferSource();src.buffer=buf;src.loop=true;
      const bp=this.ctx.createBiquadFilter();bp.type='bandpass';bp.frequency.value=900;bp.Q.value=0.8;
      this.noiseGain=this.ctx.createGain();this.noiseGain.gain.value=0.35;
      src.connect(bp);bp.connect(this.noiseGain);this.noiseGain.connect(this.gain);
      this.osc.start();this.osc2.start();src.start();
      return true;
    }catch(e){return false;}
  },
  update(throttle,on){
    if(!this.ctx)return;
    const t=this.ctx.currentTime;
    const f=85+throttle*165;                                   // 音高隨油門
    this.osc.frequency.setTargetAtTime(f,t,0.05);
    this.osc2.frequency.setTargetAtTime(f*2.02,t,0.05);
    this.gain.gain.setTargetAtTime(on&&this.soundOn?0.028+throttle*0.05:0,t,0.08);
  },
  thud(){
    if(!this.ctx||!this.soundOn)return;
    const t=this.ctx.currentTime,o=this.ctx.createOscillator(),g=this.ctx.createGain();
    o.type='sine';o.frequency.setValueAtTime(120,t);
    o.frequency.exponentialRampToValueAtTime(45,t+0.18);
    g.gain.setValueAtTime(0.25,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.2);
    o.connect(g);g.connect(this.ctx.destination);o.start(t);o.stop(t+0.22);
  },
  /* 送達慶典音：啵聲＋上行琶音（big 時多兩音） */
  pop(dist,vol){
    if(!this.ctx||!this.soundOn)return;
    try{
      const att=clamp(36/((dist===undefined?20:dist)+12),0.15,1)*(vol===undefined?1:vol);
      const t=this.ctx.currentTime,o=this.ctx.createOscillator(),g=this.ctx.createGain();
      o.type='sine';
      o.frequency.setValueAtTime(540,t);
      o.frequency.exponentialRampToValueAtTime(175,t+0.13);
      g.gain.setValueAtTime(0.34*att,t);
      g.gain.exponentialRampToValueAtTime(0.001,t+0.16);
      o.connect(g);g.connect(this.ctx.destination);o.start(t);o.stop(t+0.18);
    }catch(e){}
  },
  celebrate(dist,big){
    if(!this.ctx||!this.soundOn)return;
    this.pop(dist,1);
    try{
      const att=clamp(36/((dist===undefined?20:dist)+12),0.15,1);
      const t=this.ctx.currentTime+0.05;
      const notes=big?[523.25,659.25,783.99,1046.5,1318.5,1568]:[523.25,659.25,783.99,1046.5];
      notes.forEach((f,i)=>{
        const o=this.ctx.createOscillator(),g=this.ctx.createGain();
        o.type='triangle';o.frequency.value=f;
        const st=t+i*0.09;
        g.gain.setValueAtTime(0.0001,st);
        g.gain.exponentialRampToValueAtTime(0.16*att,st+0.02);
        g.gain.exponentialRampToValueAtTime(0.001,st+0.55);
        o.connect(g);g.connect(this.ctx.destination);o.start(st);o.stop(st+0.6);
      });
    }catch(e){}
  },
  /* 下落風鈴：補給箱緩降時偶爾輕響五聲音階，音量隨距離衰減 */
  fallChimeStart(b){b.chimeOn=true;b.nextNote=0;},
  fallChimeUpdate(b,dist){
    if(!b.chimeOn||!this.ctx||!this.soundOn)return;
    if(elapsed<b.nextNote)return;
    b.nextNote=elapsed+0.34+Math.random()*0.3;
    try{
      const notes=[1318.5,1568,1760,2093,2349.3];
      const f=notes[Math.floor(Math.random()*notes.length)];
      const att=clamp(30/(dist+12),0.08,0.8);
      const t=this.ctx.currentTime,o=this.ctx.createOscillator(),g=this.ctx.createGain();
      o.type='sine';o.frequency.value=f;
      g.gain.setValueAtTime(0.0001,t);
      g.gain.exponentialRampToValueAtTime(0.055*att,t+0.015);
      g.gain.exponentialRampToValueAtTime(0.001,t+0.7);
      o.connect(g);g.connect(this.ctx.destination);o.start(t);o.stop(t+0.75);
    }catch(e){}
  },
  fallChimeStop(b){b.chimeOn=false;},
  chime(){
    if(!this.ctx||!this.soundOn)return;
    const t=this.ctx.currentTime;
    [880,1318].forEach((f,i)=>{
      const o=this.ctx.createOscillator(),g=this.ctx.createGain();
      o.type='sine';o.frequency.value=f;
      g.gain.setValueAtTime(0.12,t+i*0.09);
      g.gain.exponentialRampToValueAtTime(0.001,t+i*0.09+0.35);
      o.connect(g);g.connect(this.ctx.destination);o.start(t+i*0.09);o.stop(t+i*0.09+0.4);
    });
  }
};
function enableSound(){if(AudioSys.init()&&AudioSys.ctx.state==='suspended')AudioSys.ctx.resume();}

/* ---------- 3D：穿越機模型與光圈 ---------- */
function buildDrone(){
  const g=new THREE.Group();
  const bodyMat=new THREE.MeshStandardMaterial({color:0x1f2937,roughness:0.45,metalness:0.4});
  const accent=new THREE.MeshStandardMaterial({color:0xf59e0b,roughness:0.4,metalness:0.3});
  const body=new THREE.Mesh(new THREE.BoxGeometry(0.34,0.13,0.46),bodyMat);g.add(body);
  const top=new THREE.Mesh(new THREE.BoxGeometry(0.22,0.07,0.3),accent);
  top.position.y=0.1;g.add(top);
  const nose=new THREE.Mesh(new THREE.ConeGeometry(0.09,0.22,10),accent);
  nose.rotation.x=-Math.PI/2;nose.position.set(0,0,-0.33);g.add(nose);   // 機頭朝 -z（前方）
  const cam=new THREE.Mesh(new THREE.SphereGeometry(0.07,12,10),
    new THREE.MeshStandardMaterial({color:0x111827,roughness:0.2,metalness:0.6}));
  cam.position.set(0,0.02,-0.26);g.add(cam);
  const lens=new THREE.Mesh(new THREE.CircleGeometry(0.04,12),
    new THREE.MeshBasicMaterial({color:0x38bdf8}));
  lens.position.set(0,0.02,-0.325);lens.rotation.y=Math.PI;g.add(lens);
  props=[];
  [[-0.3,-0.3],[0.3,-0.3],[-0.3,0.3],[0.3,0.3]].forEach((p,i)=>{
    const arm=new THREE.Mesh(new THREE.BoxGeometry(0.42,0.045,0.07),bodyMat);
    arm.position.set(p[0]/2,0.02,p[1]/2);
    arm.rotation.y=-Math.atan2(p[1],p[0]);g.add(arm);
    const motor=new THREE.Mesh(new THREE.CylinderGeometry(0.05,0.05,0.09,10),accent);
    motor.position.set(p[0],0.05,p[1]);g.add(motor);
    const prop=new THREE.Group();prop.position.set(p[0],0.11,p[1]);
    const blade=new THREE.Mesh(new THREE.BoxGeometry(0.52,0.012,0.055),
      new THREE.MeshBasicMaterial({color:0xe5e7eb,transparent:true,opacity:0.75}));
    prop.add(blade);
    const disc=new THREE.Mesh(new THREE.CircleGeometry(0.27,20),
      new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.13,side:THREE.DoubleSide,depthWrite:false}));
    disc.rotation.x=-Math.PI/2;prop.add(disc);
    g.add(prop);props.push({g:prop,dir:i%2?1:-1});
    const led=new THREE.Mesh(new THREE.SphereGeometry(0.035,8,8),
      new THREE.MeshBasicMaterial({color:p[1]<0?0x22ff88:0xff3344}));   // 前綠後紅
    led.position.set(p[0],-0.03,p[1]);g.add(led);
  });
  g.scale.setScalar(1.6);   // 稍放大，第三人稱看得清楚
  return g;
}
function buildRings(){
  ringMeshes=CHECKPOINTS.map((cp,i)=>{
    const grp=new THREE.Group();
    grp.position.copy(B2T(cp.x,cp.y,cp.z));
    const prev=i===0?SPAWN:CHECKPOINTS[i-1];
    const dir=B2T(cp.x,cp.y,cp.z).sub(B2T(prev.x,prev.y,prev.z)).normalize();
    grp.lookAt(grp.position.clone().add(dir));        // 光圈平面垂直於飛行方向
    const ring=new THREE.Mesh(new THREE.TorusGeometry(3,0.14,10,44),
      new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:0.85}));
    grp.add(ring);
    const disc=new THREE.Mesh(new THREE.CircleGeometry(2.9,36),
      new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:0.10,
        side:THREE.DoubleSide,depthWrite:false}));
    grp.add(disc);
    const num=makeTextSprite(String(i+1));
    num.position.copy(B2T(cp.x,cp.y,cp.z+3.7));   // 編號牌固定在光圈上方，不隨光圈旋轉
    group.add(num);
    grp.userData={ring:ring,disc:disc,num:num,baseQ:grp.quaternion.clone(),phase:i*0.7};
    group.add(grp);
    return grp;
  });
  beacon=new THREE.Mesh(new THREE.CylinderGeometry(0.5,0.5,60,12,1,true),
    new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.16,
      side:THREE.DoubleSide,depthWrite:false}));
  group.add(beacon);
}
function makeTextSprite(text){
  const cv=document.createElement('canvas');cv.width=cv.height=96;
  const c=cv.getContext('2d');
  c.fillStyle='rgba(10,20,35,0.75)';c.beginPath();c.arc(48,48,42,0,7);c.fill();
  c.fillStyle='#fff';c.font='bold 52px sans-serif';c.textAlign='center';c.textBaseline='middle';
  c.fillText(text,48,50);
  const tex=new THREE.CanvasTexture(cv);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,depthTest:false}));
  sp.scale.set(1.7,1.7,1);
  return sp;
}
function refreshRings(){
  ringMeshes.forEach((grp,i)=>{
    const u=grp.userData;
    grp.visible=mission;u.num.visible=mission;
    let col=0x38bdf8,op=0.55;                        // 未到：青色
    if(i<cpIndex){col=0x22c55e;op=0.28;}             // 已過：綠色淡
    if(i===cpIndex&&!finished){col=0xffc845;op=1;}   // 下一個：金色
    u.ring.material.color.setHex(col);u.ring.material.opacity=op;
    u.disc.material.color.setHex(col);
    u.disc.material.opacity=i===cpIndex?0.16:0.06;
  });
  if(beacon){
    const show=mission&&!finished&&cpIndex<CHECKPOINTS.length;
    beacon.visible=!!show;
    if(show){const cp=CHECKPOINTS[cpIndex];beacon.position.copy(B2T(cp.x,cp.y,cp.z));}
  }
}


/* ---------- 空中補給投放玩法：補給箱（降落傘＋彩帶）送達屋頂/操場 ----------
   依序把補給箱送到指定建築屋頂（每棟送達 3 箱），操場目標區也可送達得分。
   建築全程保持完整：不隱藏、不移動任何校園 mesh，命中只有彩帶/氣球/花瓣慶典。
   舊參數 ?fpv-bomb=1 與舊 API 名稱保留相容別名，行為一律是補給投放。 */
const SUPPLY_TARGETS=[ // cx/cy/h/r 為 Blender 座標與屋頂高度，poly 為屋頂範圍
  {name:'志學樓',cx:104,cy:-40,h:14,r:30,poly:[[72,-70],[120,-14],[136,-20],[88,-78]]},
  {name:'綜合大樓',cx:34,cy:6,h:27,r:24,poly:[[5,0],[27,-23],[62,12],[41,32]]},
  {name:'忠孝樓',cx:-4,cy:4,h:11,r:24,poly:[[-42,-20],[8,-28],[10,16],[-30,18]]},
  {name:'體育館',cx:-59,cy:72,h:12,r:24,poly:[[-78,54],[-38,54],[-38,92],[-78,92]]},
  {name:'悅學樓',cx:-107,cy:15,h:17,r:24,poly:[[-128,-6],[-88,-6],[-88,36],[-128,36]]},
  {name:'信義樓',cx:-16,cy:64,h:10,r:20,poly:[[-36,48],[16,48],[16,82],[-36,82]]},
  {name:'仁愛樓',cx:-44,cy:47,h:11,r:20,poly:[[-68,30],[-26,30],[-26,64],[-68,64]]},
  {name:'和平樓',cx:-82,cy:20,h:12,r:26,poly:[[-102,-28],[-44,-28],[-44,38],[-102,38]]},
  {name:'專科教室大樓',cx:-92,cy:48,h:11,r:18,poly:[[-110,40],[-74,40],[-74,62],[-110,62]]},
  {name:'圖書館大樓',cx:-23,cy:54,h:11,r:16,poly:[[-33,44],[-12,44],[-12,64],[-33,64]]}
];
const SUPPLY_SEQ=[0,1,2,3,4]; // 任務依序目標：志學→綜合→忠孝→體育館→悅學
const SUPPLY_NEED=3;          // 每棟送達 3 箱
const PLAYGROUND={name:'操場目標區',cx:59,cy:-23,r:10}; // 操場獎勵送達區（不計任務進度）
let supplyAmmo=12,supplyCd=0,supplyRegen=0,supplyScore=0,supplySeqIdx=0,supplyDone=false;
let crates=[],supplyFx=null,predictMarker=null,targetMarker=null,playgroundMarker=null;
let comboCount=0,comboTimer=0;
SUPPLY_TARGETS.forEach(t=>{t.delivered=0;t.area=0;
  for(let i=0;i<t.poly.length;i++){const a=t.poly[i],b=t.poly[(i+1)%t.poly.length];t.area+=a[0]*b[1]-b[0]*a[1];}
  t.area=Math.abs(t.area/2);});
function pointInPoly(x,y,poly){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const xi=poly[i][0],yi=poly[i][1],xj=poly[j][0],yj=poly[j][1];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;
  }
  return inside;
}
function roofTargetAt(bx,by){
  let best=null;
  for(const t of SUPPLY_TARGETS){
    if(pointInPoly(bx,by,t.poly)&&(!best||t.area<best.area))best=t;
  }
  return best;
}
function surfaceHeightAt(bx,by){
  const t=roofTargetAt(bx,by);
  return t?t.h:0.3;
}
/* 建築保持完整：以下兩個舊函式保留為 no-op，確保任何舊呼叫都不會改動建築 */
function applyBuildingDamageVisual(t){}
function applyCollapse(t){}
function resetSupply(){
  for(const t of SUPPLY_TARGETS)t.delivered=0;
  for(const b of crates){
    b.active=false;b.state='idle';b.mesh.visible=false;AudioSys.fallChimeStop(b);
  }
  if(supplyFx){
    supplyFx.rings.forEach(r=>{r.t=9;r.mesh.visible=false;});
    supplyFx.balloons.forEach(bl=>{bl.life=0;bl.mesh.visible=false;});
    const P=supplyFx.petals;
    for(let i=0;i<P.n;i++){P.life[i]=0;P.pos[i*3+1]=-60;}
  }
  comboCount=0;comboTimer=0;
  if(ui.fpvScorePops)ui.fpvScorePops.innerHTML='';
  supplyScore=0;supplySeqIdx=0;supplyDone=false;supplyAmmo=12;supplyCd=0;supplyRegen=0;
  refreshTargetMarker();updateHUD();
}
function radialTex(stops){
  const cv=document.createElement('canvas');cv.width=cv.height=128;
  const c=cv.getContext('2d');const gr=c.createRadialGradient(64,64,2,64,64,62);
  stops.forEach(s=>gr.addColorStop(s[0],s[1]));
  c.fillStyle=gr;c.fillRect(0,0,128,128);
  return new THREE.CanvasTexture(cv);
}
function heartTex(){
  const cv=document.createElement('canvas');cv.width=cv.height=128;
  const c=cv.getContext('2d');
  c.fillStyle='#fff7e6';c.fillRect(0,0,128,128);
  c.fillStyle='#f43f5e';c.beginPath();
  c.moveTo(64,104);
  c.bezierCurveTo(18,72,26,30,50,30);
  c.bezierCurveTo(60,30,64,38,64,44);
  c.bezierCurveTo(64,38,68,30,78,30);
  c.bezierCurveTo(102,30,110,72,64,104);
  c.fill();
  return new THREE.CanvasTexture(cv);
}
function makeLabelSprite(text){
  const cv=document.createElement('canvas');cv.width=320;cv.height=96;
  const c=cv.getContext('2d');
  c.fillStyle='rgba(6,78,59,0.78)';
  c.beginPath();
  if(c.roundRect)c.roundRect(6,14,308,68,34);else c.rect(6,14,308,68);
  c.fill();
  c.fillStyle='#ecfdf5';c.font='bold 40px sans-serif';
  c.textAlign='center';c.textBaseline='middle';
  c.fillText(text,160,50);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial(
    {map:new THREE.CanvasTexture(cv),transparent:true,depthWrite:false}));
  sp.scale.set(8,2.4,1);
  return sp;
}
const FEST_COLORS=[0xf472b6,0xfbbf24,0x34d399,0x38bdf8,0xa78bfa,0xfb7185,0xfde68a];
function buildSupply(){
  const g=new THREE.Group();group.add(g);
  // 補給箱池：箱體＋愛心標誌＋束帶＋降落傘＋傘繩＋彩帶
  crates=[];
  const boxMat=new THREE.MeshStandardMaterial({color:0xf3e5c3,roughness:0.75});
  const strapMat=new THREE.MeshStandardMaterial({color:0x0d9488,roughness:0.6});
  const canopyMat=new THREE.MeshStandardMaterial({color:0xfb7185,roughness:0.65,
    side:THREE.DoubleSide});
  const canopyCapMat=new THREE.MeshStandardMaterial({color:0xfff7e6,roughness:0.65,
    side:THREE.DoubleSide});
  const heartMat=new THREE.MeshBasicMaterial({map:heartTex()});
  const ribbonMats=FEST_COLORS.slice(0,3).map(col=>
    new THREE.MeshBasicMaterial({color:col,side:THREE.DoubleSide}));
  const lineMat=new THREE.LineBasicMaterial({color:0x475569,transparent:true,opacity:0.85});
  for(let i=0;i<12;i++){
    const b=new THREE.Group();
    const box=new THREE.Mesh(new THREE.BoxGeometry(0.92,0.72,0.92),boxMat);b.add(box);
    const strap1=new THREE.Mesh(new THREE.BoxGeometry(0.97,0.77,0.2),strapMat);b.add(strap1);
    const strap2=new THREE.Mesh(new THREE.BoxGeometry(0.2,0.77,0.97),strapMat);b.add(strap2);
    [0.465,-0.465].forEach((z,fi)=>{
      const heart=new THREE.Mesh(new THREE.PlaneGeometry(0.6,0.6),heartMat);
      heart.position.z=z;if(fi)heart.rotation.y=Math.PI;b.add(heart);
    });
    const canopy=new THREE.Group();canopy.position.y=1.32;b.add(canopy);
    const dome=new THREE.Mesh(
      new THREE.SphereGeometry(1.15,20,10,0,Math.PI*2,0,Math.PI/2),canopyMat);
    dome.scale.y=0.55;canopy.add(dome);
    const cap=new THREE.Mesh(
      new THREE.SphereGeometry(0.52,16,8,0,Math.PI*2,0,Math.PI/2),canopyCapMat);
    cap.scale.y=0.55;cap.position.y=0.34;canopy.add(cap);
    const beacon=new THREE.Mesh(new THREE.SphereGeometry(0.11,10,8),
      new THREE.MeshBasicMaterial({color:0xfbbf24}));
    beacon.position.y=0.72;canopy.add(beacon);
    const linePts=[];
    [[0.78,0.78],[-0.78,0.78],[0.78,-0.78],[-0.78,-0.78]].forEach(cn=>{
      linePts.push(cn[0],1.32,cn[1],cn[0]*0.45,0.38,cn[1]*0.45);
    });
    const lineGeo=new THREE.BufferGeometry();
    lineGeo.setAttribute('position',
      new THREE.BufferAttribute(new Float32Array(linePts),3));
    b.add(new THREE.LineSegments(lineGeo,lineMat));
    const ribbons=[];
    ribbonMats.forEach((m,ri)=>{
      const geo=new THREE.PlaneGeometry(0.15,0.9);geo.translate(0,-0.45,0);
      const rb=new THREE.Mesh(geo,m);
      rb.position.set((ri-1)*0.34,-0.36,0.3);
      b.add(rb);ribbons.push(rb);
    });
    b.visible=false;g.add(b);
    crates.push({mesh:b,pos:new THREE.Vector3(),vel:new THREE.Vector3(),
      active:false,state:'idle',age:0,landT:0,phase:i*1.37,canopy:canopy,
      ribbons:ribbons,beacon:beacon,trailAcc:0,chimeOn:false,nextNote:0});
  }
  // 花瓣/彩紙粒子池（柔和圓點，緩慢飄落）
  const softTex=radialTex([[0,'rgba(255,255,255,1)'],[0.55,'rgba(255,255,255,0.55)'],
    [1,'rgba(255,255,255,0)']]);
  const mkPoints=(n,size,opacity)=>{
    const geo=new THREE.BufferGeometry();
    const posA=new Float32Array(n*3),colA=new Float32Array(n*3);
    for(let i=0;i<n;i++)posA[i*3+1]=-60;
    geo.setAttribute('position',new THREE.BufferAttribute(posA,3));
    geo.setAttribute('color',new THREE.BufferAttribute(colA,3));
    const pts=new THREE.Points(geo,new THREE.PointsMaterial({size:size,
      map:softTex,vertexColors:true,transparent:true,opacity:opacity,
      depthWrite:false}));
    pts.frustumCulled=false;g.add(pts);
    return {n:n,pos:posA,col:colA,vel:new Float32Array(n*3),
      life:new Float32Array(n),grav:new Float32Array(n),head:0,geo:geo};
  };
  const petals=mkPoints(1800,0.85,0.95);
  // 氣球池（送達時升起，輕晃淡出）
  const balloons=[];
  for(let i=0;i<42;i++){
    const col=FEST_COLORS[i%FEST_COLORS.length];
    const bg=new THREE.Group();
    const mat=new THREE.MeshStandardMaterial({color:col,roughness:0.35,
      transparent:true,opacity:0.95});
    const body=new THREE.Mesh(new THREE.SphereGeometry(0.55,16,12),mat);
    body.scale.y=1.22;bg.add(body);
    const knot=new THREE.Mesh(new THREE.ConeGeometry(0.12,0.2,8),mat);
    knot.rotation.x=Math.PI;knot.position.y=-0.72;bg.add(knot);
    const sGeo=new THREE.BufferGeometry().setFromPoints(
      [new THREE.Vector3(0,-0.8,0),new THREE.Vector3(0.1,-1.7,0)]);
    bg.add(new THREE.Line(sGeo,lineMat));
    bg.visible=false;g.add(bg);
    balloons.push({mesh:bg,mat:mat,vel:new THREE.Vector3(),life:0,dur:1,phase:i*0.83});
  }
  // 慶典擴散環（屋頂/地面柔和光圈）
  const rings=[];
  for(let i=0;i<10;i++){
    const m=new THREE.Mesh(new THREE.RingGeometry(0.86,1,48),
      new THREE.MeshBasicMaterial({color:0x34d399,transparent:true,opacity:0,
        side:THREE.DoubleSide,depthWrite:false}));
    m.rotation.x=-Math.PI/2;m.visible=false;g.add(m);
    rings.push({mesh:m,t:9,dur:1.15,maxR:14});
  }
  supplyFx={group:g,petals:petals,balloons:balloons,rings:rings,balloonHead:0};
  // 落點預測標記（綠色：脈動大圈＋擴散圈＋十字＋光柱）
  predictMarker=new THREE.Group();
  const pm=new THREE.Mesh(new THREE.RingGeometry(2.15,2.85,40),
    new THREE.MeshBasicMaterial({color:0x22c55e,transparent:true,opacity:0.95,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pm.renderOrder=99;pm.rotation.x=-Math.PI/2;predictMarker.add(pm);
  const pm2=new THREE.Mesh(new THREE.RingGeometry(0.4,0.68,20),
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.95,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pm2.renderOrder=99;pm2.rotation.x=-Math.PI/2;predictMarker.add(pm2);
  const pmExpand=new THREE.Mesh(new THREE.RingGeometry(0.92,1,40),
    new THREE.MeshBasicMaterial({color:0x86efac,transparent:true,opacity:0.8,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pmExpand.renderOrder=99;pmExpand.rotation.x=-Math.PI/2;predictMarker.add(pmExpand);
  const crossMat=new THREE.MeshBasicMaterial({color:0x22c55e,transparent:true,opacity:0.9,
    depthWrite:false,depthTest:false,side:THREE.DoubleSide});
  [[5.6,0.28],[0.28,5.6]].forEach(sz=>{
    const bar=new THREE.Mesh(new THREE.PlaneGeometry(sz[0],sz[1]),crossMat);
    bar.renderOrder=99;bar.rotation.x=-Math.PI/2;predictMarker.add(bar);
  });
  const pbeam=new THREE.Mesh(new THREE.CylinderGeometry(0.32,0.32,26,10,1,true),
    new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.25,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pbeam.renderOrder=98;pbeam.position.y=13;predictMarker.add(pbeam);
  predictMarker.userData={expand:pmExpand,main:pm,beam:pbeam};
  predictMarker.visible=false;g.add(predictMarker);
  // 目標建築標記（綠色光柱＋屋頂金圈）
  targetMarker=new THREE.Group();
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(0.8,0.8,70,14,1,true),
    new THREE.MeshBasicMaterial({color:0x34d399,transparent:true,opacity:0.1,
      side:THREE.DoubleSide,depthWrite:false}));
  beam.position.y=35;targetMarker.add(beam);
  const tring=new THREE.Mesh(new THREE.RingGeometry(6,7,40),
    new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.85,
      side:THREE.DoubleSide,depthWrite:false}));
  tring.rotation.x=-Math.PI/2;targetMarker.add(tring);
  targetMarker.userData={ring:tring};
  targetMarker.visible=false;g.add(targetMarker);
  // 操場目標區標記（地面綠圈＋名牌）
  playgroundMarker=new THREE.Group();
  playgroundMarker.position.copy(B2T(PLAYGROUND.cx,PLAYGROUND.cy,0));
  const pgRing=new THREE.Mesh(new THREE.RingGeometry(PLAYGROUND.r-0.9,PLAYGROUND.r,48),
    new THREE.MeshBasicMaterial({color:0x22c55e,transparent:true,opacity:0.8,
      side:THREE.DoubleSide,depthWrite:false}));
  pgRing.rotation.x=-Math.PI/2;pgRing.position.y=0.45;playgroundMarker.add(pgRing);
  const pgInner=new THREE.Mesh(new THREE.RingGeometry(2.1,2.6,32),
    new THREE.MeshBasicMaterial({color:0xa7f3d0,transparent:true,opacity:0.8,
      side:THREE.DoubleSide,depthWrite:false}));
  pgInner.rotation.x=-Math.PI/2;pgInner.position.y=0.45;playgroundMarker.add(pgInner);
  const pgLabel=makeLabelSprite('操場補給區');
  pgLabel.position.y=3.2;playgroundMarker.add(pgLabel);
  playgroundMarker.visible=false;g.add(playgroundMarker);
  refreshTargetMarker();
}
function refreshTargetMarker(){
  const inSupply=playMode==='supply';
  if(playgroundMarker)playgroundMarker.visible=inSupply;
  if(!targetMarker)return;
  const show=inSupply&&!supplyDone&&supplySeqIdx<SUPPLY_SEQ.length;
  targetMarker.visible=!!show;
  if(show){
    const t=SUPPLY_TARGETS[SUPPLY_SEQ[supplySeqIdx]];
    targetMarker.position.copy(B2T(t.cx,t.cy,0));
    targetMarker.userData.ring.position.y=t.h+0.45;
  }
}
/* 補給箱緩降物理（預測與實際共用同一模型）：傘在約 0.5 秒內張開，
   水平速度被阻力收掉，垂直終端速度約 4.3 m/s，輕柔落下。 */
function supplyVelStep(v,age,dt){
  const o=clamp(age/0.5,0,1),open=o*o*(3-2*o);
  v.y-=lerp(13,2.0,open)*dt;
  const dragH=Math.exp(-lerp(0.04,1.05,open)*dt);
  v.x*=dragH;v.z*=dragH;
  const term=lerp(-15,-4.3,open);
  if(v.y<term)v.y=term;
  return age+dt;
}
function crateHitsSurface(p){
  const bx=p.x,by=-p.z;
  if(p.y<=surfaceHeightAt(bx,by)+0.45)return true;
  if(p.y>28)return false; // 高於所有屋頂，不必查牆段
  for(const s of collSegs){
    if(p.y>=s.h+0.15)continue;
    if(bx<s.minx||bx>s.maxx||by<s.miny||by>s.maxy)continue;
    const dx=s.x2-s.x1,dy=s.y2-s.y1,len2=dx*dx+dy*dy;
    let tt=len2?((bx-s.x1)*dx+(by-s.y1)*dy)/len2:0;tt=clamp(tt,0,1);
    if(Math.hypot(bx-(s.x1+dx*tt),by-(s.y1+dy*tt))<0.5)return true;
  }
  return false;
}
function predictLanding(){
  // 落點預測：繼承穿越機速度＋降落傘緩降，碰到屋頂/地面/牆段為落點
  const p=pos.clone();p.y-=0.45;
  forwardVec(_fwd);
  const v=vel.clone().addScaledVector(_fwd,1.0);v.y-=0.6;
  let age=0;const dt=0.05;
  for(let i=0;i<420;i++){
    age=supplyVelStep(v,age,dt);
    p.addScaledVector(v,dt);
    if(crateHitsSurface(p))return p;
  }
  return p;
}
function dropSupply(){
  if(playMode!=='supply'||paused||crashTimer>0)return false;
  if(supplyCd>0||supplyAmmo<=0){
    if(supplyAmmo<=0)showWarn('補給箱用完！補充中…（每 4 秒補 1 箱）',1.4);
    return false;
  }
  const b=crates.find(v=>!v.active);if(!b)return false;
  supplyAmmo--;supplyCd=0.7;
  b.active=true;b.state='falling';b.age=0;b.landT=0;b.trailAcc=0;
  b.mesh.visible=true;b.mesh.scale.setScalar(1);
  b.canopy.scale.set(0.3,0.3,0.3);
  b.pos.copy(pos);b.pos.y-=0.45;
  forwardVec(_fwd);
  b.vel.copy(vel).addScaledVector(_fwd,1.0);b.vel.y-=0.6;
  b.mesh.position.copy(b.pos);
  AudioSys.pop(pos.distanceTo(b.pos),0.55);
  AudioSys.fallChimeStart(b);
  updateHUD();
  return true;
}
const _festCol=new THREE.Color();
function spawnPetals(x,y,z,count,speed,up,life,grav){
  const P=supplyFx.petals;
  for(let k=0;k<count;k++){
    const i=P.head;P.head=(P.head+1)%P.n;
    const a=Math.random()*Math.PI*2,sp=speed*(0.25+Math.random()*0.85);
    P.pos[i*3]=x+(Math.random()-0.5)*1.6;
    P.pos[i*3+1]=y+(Math.random()-0.5)*1.2;
    P.pos[i*3+2]=z+(Math.random()-0.5)*1.6;
    P.vel[i*3]=Math.cos(a)*sp;
    P.vel[i*3+1]=up*(0.35+Math.random()*0.95);
    P.vel[i*3+2]=Math.sin(a)*sp;
    P.life[i]=life*(0.6+Math.random()*0.8);P.grav[i]=grav;
    _festCol.setHex(FEST_COLORS[Math.floor(Math.random()*FEST_COLORS.length)]);
    P.col[i*3]=_festCol.r;P.col[i*3+1]=_festCol.g;P.col[i*3+2]=_festCol.b;
  }
}
function spawnBalloons(x,y,z,count){
  for(let k=0;k<count;k++){
    const bl=supplyFx.balloons[supplyFx.balloonHead%supplyFx.balloons.length];
    supplyFx.balloonHead++;
    const a=Math.random()*Math.PI*2,rr=1+Math.random()*4.5;
    bl.mesh.position.set(x+Math.cos(a)*rr,y+0.8+Math.random()*1.5,z+Math.sin(a)*rr);
    bl.mesh.scale.setScalar(0.6);
    bl.mesh.visible=true;
    bl.vel.set((Math.random()-0.5)*1.2,2.6+Math.random()*1.9,(Math.random()-0.5)*1.2);
    bl.dur=3.6+Math.random()*1.6;bl.life=bl.dur;
    bl.mat.opacity=0.95;
  }
}
/* 送達計分跳字（DOM 浮字放大彈跳） */
function scorePopup(text,cls){
  if(!ui.fpvScorePops)return;
  const el=document.createElement('div');
  el.className='fpvPop '+(cls||'');
  el.textContent=text;
  el.style.left=(Math.random()*90-45)+'px';
  ui.fpvScorePops.appendChild(el);
  while(ui.fpvScorePops.children.length>6)ui.fpvScorePops.removeChild(ui.fpvScorePops.firstChild);
  setTimeout(()=>{if(el.parentNode)el.parentNode.removeChild(el);},1500);
}
function comboMult(){return 1+Math.min(Math.max(comboCount-1,0),4)*0.5;}
/* 慶典視覺：花瓣彩紙＋氣球升起＋柔和擴散環（建築保持完整） */
function celebrationVisual(p,scale,balloonCount){
  spawnPetals(p.x,p.y+0.7,p.z,Math.round(150*scale),6.5*scale,6.5,2.3,1.7);
  spawnPetals(p.x,p.y+1.4,p.z,Math.round(70*scale),3.5,4.5,2.8,1.25);
  spawnBalloons(p.x,p.y,p.z,balloonCount);
  const ring=supplyFx.rings.find(r=>r.t>=r.dur)||supplyFx.rings[0];
  ring.t=0;ring.maxR=14*scale;ring.dur=1.15;ring.mesh.visible=true;
  ring.mesh.material.color.setHex(0x34d399);
  ring.mesh.position.set(p.x,p.y+0.35,p.z);
  const ring2=supplyFx.rings.find(r=>r.t>=r.dur);
  if(ring2){
    ring2.t=-0.16;ring2.maxR=10*scale;ring2.dur=1.3;ring2.mesh.visible=true;
    ring2.mesh.material.color.setHex(0xffc845);
    ring2.mesh.position.set(p.x,p.y+0.5,p.z);
  }
}
function deliverAt(p){
  if(!supplyFx)return;
  const distCam=pos.distanceTo(p);
  const bx=p.x,by=-p.z;
  const roof=roofTargetAt(bx,by);
  const onPlayground=!roof&&p.y<2.5&&
    Math.hypot(bx-PLAYGROUND.cx,by-PLAYGROUND.cy)<=PLAYGROUND.r;
  if(roof||onPlayground){
    comboCount++;comboTimer=4.5;
    const mult=comboMult();
    const current=supplyDone?null:SUPPLY_TARGETS[SUPPLY_SEQ[supplySeqIdx]];
    if(roof&&current&&roof===current){
      roof.delivered=Math.min(SUPPLY_NEED,roof.delivered+1);
      const pts=Math.round(100*mult/10)*10;
      supplyScore+=pts;
      scorePopup('送達 +'+pts+(mult>1?'　連擊 ×'+mult:''),'hit');
      if(roof.delivered>=SUPPLY_NEED){
        const bonus=Math.round(500*mult/10)*10;
        supplyScore+=bonus;
        scorePopup('送達完成 +'+bonus,'complete');
        celebrationVisual(p,1.5,16);
        AudioSys.celebrate(distCam,true);
        supplySeqIdx++;
        if(supplySeqIdx>=SUPPLY_SEQ.length){
          supplyDone=true;
          showWarn('空中補給投放完成！總慶典分數 '+supplyScore+'（Y 重置）',4);
          AudioSys.chime();
        }else{
          showWarn(roof.name+'補給送達完成！下一站：'+
            SUPPLY_TARGETS[SUPPLY_SEQ[supplySeqIdx]].name+'屋頂',2.6);
        }
      }else{
        celebrationVisual(p,1,9);
        AudioSys.celebrate(distCam,false);
        showWarn('補給箱送達'+roof.name+'屋頂！（'+roof.delivered+' / '+SUPPLY_NEED+
          '）慶典分數 '+supplyScore,1.9);
      }
    }else if(roof){
      const pts=Math.round(40*mult/10)*10;
      supplyScore+=pts;
      scorePopup('送達 +'+pts+(mult>1?'　連擊 ×'+mult:''),'hit');
      celebrationVisual(p,0.8,6);
      AudioSys.celebrate(distCam,false);
      showWarn('補給箱送達'+roof.name+'屋頂！'+
        (current?'目前目標：'+current.name+'屋頂':'慶典分數 '+supplyScore),1.9);
    }else{
      const pts=Math.round(60*mult/10)*10;
      supplyScore+=pts;
      scorePopup('操場送達 +'+pts+(mult>1?'　連擊 ×'+mult:''),'hit');
      celebrationVisual(p,0.9,8);
      AudioSys.celebrate(distCam,false);
      showWarn('補給箱送達操場目標區！慶典分數 '+supplyScore,1.9);
    }
  }else{
    comboCount=0;comboTimer=0;
    scorePopup('落在空地','miss');
    spawnPetals(p.x,p.y+0.5,p.z,36,2.6,2.6,1.6,1.5);
    AudioSys.pop(distCam,0.8);
    showWarn('補給箱落在空地，下次瞄準綠色落點標記',1.7);
  }
  refreshTargetMarker();updateHUD();
}
function updateParticlePool(P,dt){
  for(let i=0;i<P.n;i++){
    if(P.life[i]<=0)continue;
    P.life[i]-=dt;
    if(P.life[i]<=0){P.pos[i*3+1]=-60;continue;}
    P.vel[i*3+1]-=P.grav[i]*dt;
    const drag=Math.exp(-1.15*dt);
    P.vel[i*3]*=drag;P.vel[i*3+2]*=drag;
    P.vel[i*3+1]*=Math.exp(-0.55*dt);       // 花瓣緩緩飄落
    P.vel[i*3]+=Math.sin(elapsed*5.2+i*1.7)*dt*1.6;   // 飄搖
    P.vel[i*3+2]+=Math.cos(elapsed*4.6+i*2.3)*dt*1.6;
    P.pos[i*3]+=P.vel[i*3]*dt;P.pos[i*3+1]+=P.vel[i*3+1]*dt;P.pos[i*3+2]+=P.vel[i*3+2]*dt;
    if(P.pos[i*3+1]<0.32)P.pos[i*3+1]=0.32;
  }
  P.geo.attributes.position.needsUpdate=true;
  P.geo.attributes.color.needsUpdate=true;
}
function updateSupply(dt){
  if(!supplyFx)return;
  supplyCd=Math.max(0,supplyCd-dt);
  if(comboTimer>0){comboTimer-=dt;if(comboTimer<=0)comboCount=0;}
  if(supplyAmmo<12){
    supplyRegen+=dt;
    if(supplyRegen>=4){supplyRegen=0;supplyAmmo++;updateHUD();}
  }
  for(const b of crates){
    if(!b.active)continue;
    if(b.state==='landed'){
      // 落地停留：傘面攤平、箱體輕彈，約 5 秒後縮小收起
      b.landT+=dt;
      const flat=clamp(b.landT/0.6,0,1);
      b.canopy.scale.set(1+flat*0.25,Math.max(0.16,1-flat*0.84),1+flat*0.25);
      b.canopy.rotation.z=flat*0.5;
      b.mesh.position.y=b.pos.y+Math.abs(Math.sin(Math.min(b.landT,0.9)*7))*
        0.12*Math.max(0,1-b.landT/0.9);
      b.ribbons.forEach((rb,ri)=>{rb.rotation.x=Math.sin(elapsed*3+ri*2+b.phase)*0.25;});
      if(b.landT>4.6){
        const k=clamp(1-(b.landT-4.6)/0.5,0.01,1);
        b.mesh.scale.setScalar(k);
      }
      if(b.landT>=5.1){b.active=false;b.state='idle';b.mesh.visible=false;}
      continue;
    }
    const steps=4,sdt=dt/steps;
    for(let i=0;i<steps&&b.state==='falling';i++){
      b.age=supplyVelStep(b.vel,b.age,sdt);
      b.pos.addScaledVector(b.vel,sdt);
      if(crateHitsSurface(b.pos)){
        b.state='landed';b.landT=0;
        AudioSys.fallChimeStop(b);
        deliverAt(b.pos.clone());
      }
    }
    if(b.state==='falling'){
      b.mesh.position.copy(b.pos);
      const o=clamp(b.age/0.5,0,1),open=o*o*(3-2*o);
      const cs=lerp(0.3,1,open);
      b.canopy.scale.set(cs,cs,cs);
      b.canopy.rotation.z=0;
      b.mesh.rotation.z=Math.sin(elapsed*2.1+b.phase)*0.15*open;
      b.mesh.rotation.x=Math.cos(elapsed*1.7+b.phase)*0.11*open;
      b.mesh.rotation.y+=dt*0.35;
      const pulse=1+Math.sin(elapsed*6+b.phase)*0.25;
      b.beacon.scale.setScalar(pulse);
      b.ribbons.forEach((rb,ri)=>{
        rb.rotation.x=Math.sin(elapsed*9+ri*2.1+b.phase)*0.55;
        rb.rotation.z=Math.cos(elapsed*7.4+ri*1.7+b.phase)*0.4;
      });
      AudioSys.fallChimeUpdate(b,pos.distanceTo(b.pos));
      // 下落彩紙小尾巴
      b.trailAcc+=dt*13;
      while(b.trailAcc>=1){
        b.trailAcc-=1;
        spawnPetals(b.pos.x,b.pos.y+0.7,b.pos.z,1,0.3,0.15,0.95,0.7);
      }
    }else{
      b.mesh.position.copy(b.pos);
      b.mesh.rotation.z*=0.6;b.mesh.rotation.x*=0.6;
    }
  }
  // 落點預測（綠色脈動＋擴散圈）
  if(predictMarker){
    const show=playMode==='supply'&&!paused&&crashTimer<=0&&supplyAmmo>0;
    predictMarker.visible=!!show;
    if(show){
      const lp=predictLanding();
      predictMarker.position.set(lp.x,lp.y+0.25,lp.z);
      const s=1+Math.sin(elapsed*7)*0.2;
      predictMarker.scale.set(s,1,s);
      const u=predictMarker.userData;
      const ek=(elapsed*1.6)%1;
      u.expand.scale.set(2.6+ek*4.6,2.6+ek*4.6,1);
      u.expand.material.opacity=0.85*(1-ek);
      u.main.material.opacity=0.7+0.3*Math.sin(elapsed*7);
      u.beam.material.opacity=0.14+0.12*Math.sin(elapsed*7);
    }
  }
  if(targetMarker&&targetMarker.visible){
    targetMarker.rotation.y+=dt*0.7;
    const ts=1+Math.sin(elapsed*4)*0.07;targetMarker.scale.set(ts,1,ts);
  }
  if(playgroundMarker&&playgroundMarker.visible){
    const ps=1+Math.sin(elapsed*3.2)*0.03;
    playgroundMarker.scale.set(ps,1,ps);
  }
  updateParticlePool(supplyFx.petals,dt);
  for(const bl of supplyFx.balloons){
    if(bl.life<=0)continue;
    bl.life-=dt;
    if(bl.life<=0){bl.mesh.visible=false;continue;}
    bl.mesh.position.addScaledVector(bl.vel,dt);
    bl.mesh.position.x+=Math.sin(elapsed*2.4+bl.phase)*dt*0.9;
    bl.mesh.position.z+=Math.cos(elapsed*2.1+bl.phase)*dt*0.9;
    bl.mesh.rotation.z=Math.sin(elapsed*2.6+bl.phase)*0.16;
    const age=bl.dur-bl.life;
    const popIn=clamp(age/0.28,0.01,1);
    bl.mesh.scale.setScalar(0.6+0.4*(1-Math.pow(1-popIn,2)));
    bl.mat.opacity=bl.life<0.7?0.95*clamp(bl.life/0.7,0,1):0.95;
  }
  for(const r of supplyFx.rings){
    if(r.t>=r.dur){r.mesh.visible=false;continue;}
    r.t+=dt;if(r.t<0){r.mesh.material.opacity=0;continue;}
    const k=r.t/r.dur,e=1-Math.pow(1-k,2.4);
    const sc=Math.max(0.01,r.maxR*e);r.mesh.scale.set(sc,sc,sc);
    r.mesh.material.opacity=0.8*(1-k);
  }
}
function setPlayMode(m){
  if(m==='bomb')m='supply';   // 舊名稱相容：行為一律是空中補給投放
  playMode=m;mission=(m==='mission');finished=false;finishTimer=0;
  if(m==='mission'){cpIndex=0;missionTime=0;timerOn=false;collisions=0;}
  if(m==='supply'){supplyAmmo=Math.max(supplyAmmo,6);refreshTargetMarker();}
  if(predictMarker)predictMarker.visible=false;
  refreshRings();refreshTargetMarker();syncButtons();updateHUD();
}
function cyclePlayMode(){
  setPlayMode(playMode==='mission'?'free':playMode==='free'?'supply':'mission');
  showWarn(playMode==='mission'?'光圈任務模式':playMode==='free'?'自由飛行模式':'空中補給投放模式（B 投放補給）',1.8);
}

/* ---------- HUD（自建 DOM＋CSS，繁中） ---------- */
const ui={};
function buildUI(){
  const style=document.createElement('style');
  style.textContent=
  '#fpvHud{position:absolute;inset:0;z-index:16;pointer-events:none;color:#e8f6ff;'+
    'font-family:inherit;text-shadow:0 1px 3px rgba(0,0,0,.8);display:none}'+
  '.fpvPanel{position:absolute;background:rgba(8,22,38,.62);border:1px solid rgba(125,211,252,.45);'+
    'border-radius:12px;padding:9px 13px;line-height:1.45}'+
  '#fpvLeft{left:calc(10px + env(safe-area-inset-left));top:118px;min-width:168px}'+
  '#fpvRight{right:calc(10px + env(safe-area-inset-right));top:118px;text-align:right;min-width:168px}'+
  '#fpvSpeed{font-size:34px;font-weight:900;color:#fff;line-height:1}'+
  '#fpvSpeed small{font-size:14px;color:#bae6fd}'+
  '.fpvBig{font-size:21px;font-weight:800;color:#fff}'+
  '.fpvBarBg{height:9px;border-radius:5px;background:rgba(255,255,255,.22);margin:3px 0 6px;overflow:hidden}'+
  '.fpvBar{height:100%;border-radius:5px;background:linear-gradient(90deg,#34d399,#a3e635)}'+
  '.fpvBar.low{background:linear-gradient(90deg,#ef4444,#f97316)}'+
  '#fpvCross{position:absolute;left:50%;top:50%;width:34px;height:34px;transform:translate(-50%,-50%)}'+
  '#fpvCross:before,#fpvCross:after{content:"";position:absolute;background:rgba(255,255,255,.9);'+
    'box-shadow:0 0 4px rgba(0,0,0,.8)}'+
  '#fpvCross:before{left:50%;top:0;width:2px;height:100%;transform:translateX(-50%)}'+
  '#fpvCross:after{top:50%;left:0;height:2px;width:100%;transform:translateY(-50%)}'+
  '#fpvHorizon{position:absolute;left:50%;top:50%;width:190px;height:190px;'+
    'transform:translate(-50%,-50%);border-radius:50%;overflow:hidden;'+
    'border:1.5px solid rgba(186,230,253,.5);opacity:.85}'+
  '#fpvHorizonInner{position:absolute;left:-60%;top:-60%;width:220%;height:220%;'+
    'background:linear-gradient(rgba(56,150,220,.5) 49.6%,#fff 49.6%,#fff 50.4%,rgba(146,96,44,.55) 50.4%)}'+
  '#fpvArrowWrap{position:absolute;left:50%;top:calc(50% - 128px);transform:translateX(-50%);'+
    'text-align:center;font-size:14px;font-weight:700}'+
  '#fpvArrow{display:inline-block;font-size:34px;color:#ffc845;line-height:1;'+
    'text-shadow:0 2px 6px rgba(0,0,0,.85)}'+
  '#fpvHelp{left:50%;bottom:calc(10px + env(safe-area-inset-bottom));transform:translateX(-50%);'+
    'font-size:13.5px;white-space:nowrap;max-width:96vw;overflow:hidden;text-overflow:ellipsis}'+
  '#fpvWarn{position:absolute;left:50%;top:22%;transform:translateX(-50%);font-size:26px;'+
    'font-weight:900;color:#fde68a;display:none}'+
  '#fpvScorePops{position:absolute;left:50%;top:34%;transform:translateX(-50%);'+
    'text-align:center;pointer-events:none}'+
  '.fpvPop{position:relative;font-size:34px;font-weight:900;color:#fde68a;white-space:nowrap;'+
    'text-shadow:0 2px 0 #92400e,0 4px 14px rgba(0,0,0,.85);animation:fpvPopAnim 1.45s ease-out forwards}'+
  '.fpvPop.complete{font-size:46px;color:#86efac;text-shadow:0 2px 0 #14532d,0 5px 18px rgba(0,0,0,.9)}'+
  '.fpvPop.miss{font-size:22px;color:#cbd5e1}'+
  '@keyframes fpvPopAnim{0%{opacity:0;transform:scale(0.4) translateY(16px)}'+
    '14%{opacity:1;transform:scale(1.28) translateY(0)}26%{transform:scale(1)}'+
    '72%{opacity:1;transform:scale(1.04) translateY(-26px)}'+
    '100%{opacity:0;transform:scale(1.08) translateY(-58px)}}'+
  '#fpvBtns{position:absolute;right:calc(10px + env(safe-area-inset-right));'+
    'bottom:calc(52px + env(safe-area-inset-bottom));display:flex;gap:8px;pointer-events:auto}'+
  '.fpvBtn{pointer-events:auto;cursor:pointer;border:1.5px solid rgba(125,211,252,.7);'+
    'background:rgba(8,22,38,.78);color:#e0f2fe;border-radius:10px;padding:8px 12px;'+
    'font-size:15px;font-family:inherit;min-height:44px}'+
  '.fpvJoy{position:absolute;bottom:calc(86px + env(safe-area-inset-bottom));width:124px;height:124px;'+
    'border-radius:50%;background:rgba(8,22,38,.4);border:1.5px solid rgba(186,230,253,.55);'+
    'pointer-events:auto;touch-action:none;display:none}'+
  '#fpvJoyL{left:calc(16px + env(safe-area-inset-left))}'+
  '#fpvJoyR{right:calc(16px + env(safe-area-inset-right))}'+
  '.fpvKnob{position:absolute;left:41px;top:41px;width:42px;height:42px;border-radius:50%;'+
    'background:rgba(224,242,254,.85)}'+
  '.fpvOverlay{position:absolute;inset:0;z-index:25;display:none;align-items:center;'+
    'justify-content:center;background:rgba(4,12,24,.55);pointer-events:auto}'+
  '.fpvCard{background:rgba(10,26,44,.94);border:1.5px solid rgba(125,211,252,.6);border-radius:16px;'+
    'color:#e8f6ff;padding:20px 26px;max-width:min(560px,92vw);max-height:88dvh;overflow:auto;line-height:1.65}'+
  '.fpvCard h2{margin:0 0 8px;font-size:26px;color:#fff}'+
  '.fpvCard .row{display:flex;gap:9px;flex-wrap:wrap;margin-top:14px}'+
  '@media (max-width:760px){#fpvLeft{top:150px;min-width:128px}#fpvRight{top:150px;min-width:128px}'+
    '#fpvSpeed{font-size:26px}#fpvHelp{display:none}#fpvHorizon{width:140px;height:140px}}';
  document.head.appendChild(style);

  const root=document.createElement('div');root.id='fpvHud';
  root.innerHTML=
  '<div id="fpvHorizon"><div id="fpvHorizonInner"></div></div>'+
  '<div id="fpvCross"></div>'+
  '<div id="fpvArrowWrap"><span id="fpvArrow">▲</span><div id="fpvTarget"></div></div>'+
  '<div class="fpvPanel" id="fpvLeft">'+
    '<div id="fpvSpeed">0 <small>km/h</small></div>'+
    '<div>高度 <span class="fpvBig" id="fpvAlt">0.0</span> m</div>'+
    '<div>速度檔位 <b id="fpvGear">中速</b>（上限 <span id="fpvGearMax">12</span> m/s）</div>'+
    '<div id="fpvMode">任務模式</div>'+
  '</div>'+
  '<div class="fpvPanel" id="fpvRight">'+
    '<div>任務 <b id="fpvCp">0 / 12</b>　計時 <span class="fpvBig" id="fpvTime">0:00.0</span></div>'+
    '<div id="fpvNext">下一個光圈：校門</div>'+
    '<div>耐久 <b id="fpvDurNum">100</b></div><div class="fpvBarBg"><div class="fpvBar" id="fpvDur" style="width:100%"></div></div>'+
    '<div>電量 <b id="fpvBatNum">100%</b></div><div class="fpvBarBg"><div class="fpvBar" id="fpvBat" style="width:100%"></div></div>'+
    '<div id="fpvBest"></div>'+
    '<div id="fpvSupply" style="display:none;color:#bbf7d0"></div>'+
  '</div>'+
  '<div id="fpvScorePops"></div>'+
  '<div id="fpvWarn"></div>'+
  '<div class="fpvPanel" id="fpvHelp">W/S 前後　A/D 偏航　Q/E 平移　空白/R 上升　F/Ctrl 下降　'+
    'Shift 加速　拖曳看方向　滾輪/＋－ 檔位　C 第三人稱　T 任務/自由/補給投放　B/右鍵 投放補給　Y 重置補給　0 重置　Esc 暫停</div>'+
  '<div id="fpvBtns">'+
    '<button class="fpvBtn" id="fpvBtnCam">第三人稱（C）</button>'+
    '<button class="fpvBtn" id="fpvBtnMode">自由飛行（T）</button>'+
    '<button class="fpvBtn" id="fpvBtnSupply" style="display:none;background:rgba(6,78,59,.88)">投放補給（B）</button>'+
    '<button class="fpvBtn" id="fpvBtnResetSupply" style="display:none">重置補給（Y）</button>'+
    '<button class="fpvBtn" id="fpvBtnReset">重置（0）</button>'+
    '<button class="fpvBtn" id="fpvBtnSound">螺旋槳聲：開</button>'+
  '</div>'+
  '<div class="fpvJoy" id="fpvJoyL"><div class="fpvKnob"></div></div>'+
  '<div class="fpvJoy" id="fpvJoyR"><div class="fpvKnob"></div></div>';
  document.body.appendChild(root);
  ui.root=root;
  ['fpvSpeed','fpvAlt','fpvGear','fpvGearMax','fpvMode','fpvCp','fpvTime','fpvNext',
   'fpvDur','fpvDurNum','fpvBat','fpvBatNum','fpvBest','fpvSupply','fpvWarn','fpvScorePops','fpvArrow','fpvTarget',
   'fpvHorizonInner','fpvBtnCam','fpvBtnMode','fpvBtnSupply','fpvBtnResetSupply','fpvBtnReset','fpvBtnSound',
   'fpvJoyL','fpvJoyR'].forEach(id=>{ui[id]=document.getElementById(id);});

  const mkOverlay=(id,html)=>{
    const o=document.createElement('div');o.className='fpvOverlay';o.id=id;
    o.innerHTML='<div class="fpvCard">'+html+'</div>';
    document.body.appendChild(o);return o;
  };
  ui.startPanel=mkOverlay('fpvStart',
    '<h2>穿越機模式</h2>'+
    '<p>從校門外起飛，依序穿過 12 個金色光圈：校門 → 風雨走廊 → 忠孝穿堂（低空穿過）→ '+
    '光華園 → 忠孝樓南側 → 操場 → 志學樓前 → 綜合大樓屋頂旁 → 圖書館／信義樓 → 體育館 → '+
    '和平樓折版旁 → 回校門。撞牆、撞地會扣耐久，耐久歸零墜毀並在校門外重生。</p>'+
    '<p><b>桌面：</b>W/S 前進後退、A/D 偏航轉向、Q/E 左右平移（方向鍵同理：上/下前後、左/右偏航）、'+
    '空白或 R 上升、F 或 Ctrl 下降、Shift 加速、滑鼠拖曳看方向、滾輪或 ＋/－ 調速度檔位、'+
    'C 切第一/第三人稱、T 切任務/自由、0 重置、Esc 暫停。</p>'+
    '<p><b>空中補給投放：</b>依序把補給箱送到志學樓 → 綜合大樓 → 忠孝樓 → 體育館 → 悅學樓屋頂'+
    '（每棟送達 3 箱），B 鍵/滑鼠右鍵/投放鈕投放補給，綠色標記為預測落點，'+
    '補給箱 12 個自動補充，操場目標區也可送達得分，Y 重置。</p>'+
    '<p><b>手機/iPad：</b>左搖桿前後＋偏航、右搖桿平移＋升降、投放鈕投放補給。</p>'+
    '<div class="row"><button class="fpvBtn" id="fpvBtnGo">開始飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnFree">自由飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnSupplyMode">空中補給投放</button></div>');
  ui.pausePanel=mkOverlay('fpvPause',
    '<h2>穿越機暫停</h2><p id="fpvPauseInfo"></p>'+
    '<div class="row"><button class="fpvBtn" id="fpvBtnResume">繼續飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnRestart">重置到校門外</button>'+
    '<button class="fpvBtn" id="fpvBtnToggleMode">切換任務/自由</button>'+
    '<button class="fpvBtn" id="fpvBtnWalk">回走入校園</button></div>');
  ui.resultPanel=mkOverlay('fpvResult',
    '<h2>任務完成！</h2><p id="fpvResultInfo"></p>'+
    '<div class="row"><button class="fpvBtn" id="fpvBtnAgain">再飛一次</button>'+
    '<button class="fpvBtn" id="fpvBtnResultFree">自由飛行</button></div>');
  ui.pauseInfo=document.getElementById('fpvPauseInfo');
  ui.resultInfo=document.getElementById('fpvResultInfo');

  const on=(id,fn)=>{document.getElementById(id).onclick=()=>{enableSound();fn();};};
  on('fpvBtnGo',()=>{ui.startPanel.style.display='none';});
  on('fpvBtnFree',()=>{ui.startPanel.style.display='none';setPlayMode('free');});
  on('fpvBtnSupplyMode',()=>{ui.startPanel.style.display='none';setPlayMode('supply');});
  on('fpvBtnResume',()=>setPaused(false));
  on('fpvBtnRestart',()=>{setPaused(false);reset(true);});
  on('fpvBtnToggleMode',()=>{setPaused(false);cyclePlayMode();});
  on('fpvBtnWalk',()=>{setPaused(false);if(ctxRef&&ctxRef.setMode)ctxRef.setMode('walk');});
  on('fpvBtnAgain',()=>{ui.resultPanel.style.display='none';reset(true);});
  on('fpvBtnResultFree',()=>{ui.resultPanel.style.display='none';setPlayMode('free');});
  ui.fpvBtnCam.onclick=()=>{enableSound();thirdPerson=!thirdPerson;syncButtons();};
  ui.fpvBtnMode.onclick=()=>{enableSound();cyclePlayMode();};
  ui.fpvBtnSupply.onclick=()=>{enableSound();dropSupply();};
  ui.fpvBtnResetSupply.onclick=()=>{enableSound();resetSupply();showWarn('補給任務已重置',1.6);};
  ui.fpvBtnReset.onclick=()=>{enableSound();reset(true);};
  ui.fpvBtnSound.onclick=()=>{
    enableSound();AudioSys.soundOn=!AudioSys.soundOn;syncButtons();};
  bindJoystick(ui.fpvJoyL,joyL);
  bindJoystick(ui.fpvJoyR,joyR);
}
function bindJoystick(el,vec){
  let id=null;const knob=el.firstChild;
  const move=e=>{
    if(e.pointerId!==id)return;
    const r=el.getBoundingClientRect();
    let dx=(e.clientX-r.left-r.width/2)/42,dy=(e.clientY-r.top-r.height/2)/42;
    const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
    vec.x=dx;vec.y=dy;
    knob.style.left=(41+dx*36)+'px';knob.style.top=(41+dy*36)+'px';
  };
  el.addEventListener('pointerdown',e=>{
    enableSound();id=e.pointerId;el.setPointerCapture(id);move(e);e.preventDefault();});
  el.addEventListener('pointermove',move);
  const end=()=>{id=null;vec.x=0;vec.y=0;knob.style.left='41px';knob.style.top='41px';};
  el.addEventListener('pointerup',end);
  el.addEventListener('pointercancel',end);
}
function syncButtons(){
  if(!ui.fpvBtnCam)return;
  ui.fpvBtnCam.textContent=thirdPerson?'第一人稱（C）':'第三人稱（C）';
  ui.fpvBtnMode.textContent=playMode==='mission'?'自由飛行（T）':playMode==='free'?'空中補給投放（T）':'光圈任務（T）';
  ui.fpvBtnSound.textContent='螺旋槳聲：'+(AudioSys.soundOn?'開':'關');
  if(ui.fpvBtnSupply)ui.fpvBtnSupply.style.display=playMode==='supply'?'':'none';
  if(ui.fpvBtnResetSupply)ui.fpvBtnResetSupply.style.display=playMode==='supply'?'':'none';
  ui.fpvMode.textContent=(playMode==='mission'?'光圈任務模式':playMode==='free'?'自由飛行':'空中補給投放模式')+
    (auto?'・自動巡航中':'')+(thirdPerson?'・第三人稱':'・第一人稱');
}
function fmtTime(s){
  const m=Math.floor(s/60),sec=s-m*60;
  return m+':'+(sec<10?'0':'')+sec.toFixed(1);
}
function showWarn(text,sec){
  ui.fpvWarn.textContent=text;ui.fpvWarn.style.display='block';
  warnTimer=sec||1.6;
}

/* ---------- 模式控制 ---------- */
function setMission(v){setPlayMode(v?'mission':'free');}
function setPaused(v){
  paused=v;
  if(ui.pausePanel){
    ui.pausePanel.style.display=v?'flex':'none';
    if(v)ui.pauseInfo.textContent=(mission
      ?'任務進度 '+cpIndex+' / '+CHECKPOINTS.length+'　計時 '+fmtTime(missionTime)
      :'自由飛行')+'　耐久 '+Math.round(durability)+'　電量 '+Math.round(battery)+'%';
  }
}
function reset(full){
  if(ui.fpvWarn)ui.fpvWarn.style.display='none';warnTimer=0;
  pos.copy(B2T(SPAWN.x,SPAWN.y,SPAWN.z));
  vel.set(0,0,0);yaw=0;pitch=0;roll=0;yawVel=0;
  durability=100;battery=100;crashTimer=0;shake=0;
  if(full&&mission){cpIndex=0;missionTime=0;timerOn=false;collisions=0;finished=false;}
  if(full&&playMode==='supply'){supplyAmmo=12;supplyCd=0;}
  refreshRings();updateHUD();
}
function setGear(i){
  gear=clamp(Math.round(i),0,GEARS.length-1);
  updateHUD();
}
function setAuto(v){
  auto=!!v;
  if(auto){
    if(playMode==='free')setPlayMode('mission');
    if(finished)reset(true);
    if(gear<2)gear=2;                       // 自動巡航預設快速檔
    if(ui.startPanel)ui.startPanel.style.display='none';
    if(ui.resultPanel)ui.resultPanel.style.display='none';
    setPaused(false);
  }
  syncButtons();updateHUD();
}
function completeMission(){
  finished=true;timerOn=false;finishTimer=0;laps++;
  const t=missionTime;
  const grade=(t<=180&&collisions<=2)?'S':(t<=240&&collisions<=5)?'A':(t<=330)?'B':'C';
  let bestText='';
  if(!best||t<best.time){
    best={time:Math.round(t*10)/10,collisions:collisions,grade:grade};
    try{localStorage.setItem('guanghuaFpvBest',JSON.stringify(best));}catch(e){}
    bestText='（新最佳紀錄！）';
  }
  AudioSys.chime();
  if(!auto){
    ui.resultInfo.innerHTML='完成時間 <b>'+fmtTime(t)+'</b>'+bestText+
      '<br>撞擊次數 '+collisions+'　評級 <b style="font-size:30px;color:#ffc845">'+grade+'</b>'+
      (best?'<br>最佳時間 '+fmtTime(best.time)+'（撞擊 '+best.collisions+'、評級 '+best.grade+'）':'');
    ui.resultPanel.style.display='flex';
  }else{
    showWarn('任務完成 '+fmtTime(t)+'・評級 '+grade,3.5);
  }
  refreshRings();updateHUD();
}

/* ---------- 碰撞 ---------- */
function refreshCollision(){
  if(!ctxRef||!ctxRef.getSegments)return;
  const src=ctxRef.getSegments();
  if(src===collSrcRef&&collSegs.length)return;   // 同一份資料不重建；game.js 更新後自動跟上
  collSrcRef=src;
  collSegs=(src||[]).map(s=>({x1:s[0],y1:s[1],x2:s[2],y2:s[3],h:segHeight(s),
    minx:Math.min(s[0],s[2])-1,maxx:Math.max(s[0],s[2])+1,
    miny:Math.min(s[1],s[3])-1,maxy:Math.max(s[1],s[3])+1}));
}
function registerHit(impact){
  if(hitCooldown>0||crashTimer>0)return;
  hitCooldown=0.35;collisions++;
  const dmg=clamp((impact-2)*4,3,30);
  durability-=dmg;
  shake=Math.min(0.55,0.12+impact*0.035);
  AudioSys.thud();
  if(durability<=0){
    durability=0;crashTimer=1.4;
    showWarn('耐久歸零・墜毀！重生校門外…',1.4);
  }else{
    showWarn('撞擊！耐久 '+Math.round(durability),1.1);
  }
  updateHUD();
}
/* 分步移動＋圓-線段推擠（Blender XY）＋樹幹圓柱＋地面/天花板，防高速穿牆 */
function moveWithCollision(dt){
  const dist=vel.length()*dt;
  const steps=clamp(Math.ceil(dist/0.22),1,48);
  const sdt=dt/steps,R=0.38;
  for(let step=0;step<steps;step++){
    pos.addScaledVector(vel,sdt);
    // 地面與高度上限
    if(pos.y<0.35){
      if(vel.y<-4.2)registerHit(-vel.y);
      pos.y=0.35;
      vel.y=vel.y<-3?-vel.y*0.25:Math.max(vel.y,0);
    }
    if(pos.y>90){pos.y=90;vel.y=Math.min(vel.y,0);}
    let bx=pos.x,by=-pos.z;                    // three -> Blender XY
    for(const s of collSegs){
      if(pos.y>=s.h+0.15)continue;             // 飛得比建築高，不碰撞
      if(bx<s.minx||bx>s.maxx||by<s.miny||by>s.maxy)continue;
      const dx=s.x2-s.x1,dy=s.y2-s.y1,len2=dx*dx+dy*dy;
      let t=len2?((bx-s.x1)*dx+(by-s.y1)*dy)/len2:0;t=clamp(t,0,1);
      const qx=s.x1+dx*t,qy=s.y1+dy*t;
      let ox=bx-qx,oy=by-qy;const d2=ox*ox+oy*oy;
      if(d2<R*R){
        let d=Math.sqrt(d2);
        if(d<1e-6){const l=Math.sqrt(len2)||1;ox=-dy/l;oy=dx/l;d=1;}
        const nx=ox/d,ny=oy/d;                 // Blender 平面法線
        bx=qx+nx*R;by=qy+ny*R;
        pos.x=bx;pos.z=-by;
        const n3x=nx,n3z=-ny;                  // 法線換回 three
        const vn=vel.x*n3x+vel.z*n3z;
        if(vn<0){
          if(-vn>2.2)registerHit(-vn);
          vel.x-=1.35*vn*n3x;vel.z-=1.35*vn*n3z;   // 彈開（回復係數約 0.35）
        }
      }
    }
    for(const tr of TREES){
      if(pos.y>=tr[3])continue;
      const ox=bx-tr[0],oy=by-tr[1],rr=tr[2]+R,d2=ox*ox+oy*oy;
      if(d2<rr*rr&&d2>1e-9){
        const d=Math.sqrt(d2),nx=ox/d,ny=oy/d;
        bx=tr[0]+nx*rr;by=tr[1]+ny*rr;pos.x=bx;pos.z=-by;
        const vn=vel.x*nx+vel.z*(-ny);
        if(vn<0){
          if(-vn>2.2)registerHit(-vn);
          vel.x-=1.35*vn*nx;vel.z-=1.35*vn*(-ny);
        }
      }
    }
  }
}

/* ---------- 輸入 ---------- */
let dragLook=null;
function bindInput(){
  addEventListener('keydown',e=>{
    if(!active)return;
    const k=e.key.toLowerCase();
    keys[k]=true;
    if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();
    enableSound();
    if(auto&&['w','a','s','d','b','arrowup','arrowdown','arrowleft','arrowright',' '].includes(k)){
      setAuto(false);showWarn('手動接管',1.2);
    }
    if(k==='escape'&&!e.repeat)setPaused(!paused);
    if(paused)return;
    if(k==='c'&&!e.repeat){thirdPerson=!thirdPerson;syncButtons();}
    if(k==='t'&&!e.repeat)cyclePlayMode();
    if(k==='b'&&!e.repeat)dropSupply();
    if(k==='y'&&!e.repeat){resetSupply();showWarn('補給任務已重置',1.6);}
    if(k==='0'&&!e.repeat)reset(true);
    if((k==='+'||k==='=')&&!e.repeat)setGear(gear+1);
    if((k==='-'||k==='_')&&!e.repeat)setGear(gear-1);
  });
  addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
  addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
  renderer.domElement.addEventListener('pointerdown',e=>{
    if(!active)return;
    enableSound();
    if(e.button===2){dropSupply();return;}   // 滑鼠右鍵投放補給
    dragLook={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
  renderer.domElement.addEventListener('contextmenu',e=>{if(active)e.preventDefault();});
  addEventListener('pointermove',e=>{
    if(!active||!dragLook||e.pointerId!==dragLook.id)return;
    const dx=e.clientX-dragLook.x,dy=e.clientY-dragLook.y;
    if(!auto&&!paused){
      yaw-=dx*0.0042;                          // 拖曳看方向（不干擾頂部按鈕）
      pitch=clamp(pitch-dy*0.0042,-1.15,1.15);
    }
    dragLook.x=e.clientX;dragLook.y=e.clientY;
  });
  addEventListener('pointerup',()=>{dragLook=null;});
  addEventListener('pointercancel',()=>{dragLook=null;});
  renderer.domElement.addEventListener('wheel',e=>{
    if(!active)return;
    e.preventDefault();enableSound();
    setGear(gear+(e.deltaY<0?1:-1));
  },{passive:false});
}

/* ---------- 飛行物理 ---------- */
const _fwd=new THREE.Vector3(),_right=new THREE.Vector3(),_acc=new THREE.Vector3(),_des=new THREE.Vector3();
function forwardVec(out){
  return out.set(-Math.sin(yaw),0,-Math.cos(yaw));   // yaw=0 朝北
}
function wrapAngle(a){
  while(a>Math.PI)a-=Math.PI*2;
  while(a<-Math.PI)a+=Math.PI*2;
  return a;
}
function stepPhysics(dt){
  const maxSpeed=GEARS[gear].max;
  let throttle=0.25;
  if(auto&&mission&&!finished){
    /* 自動巡航：朝下一個光圈的期望速度控制（轉向＋加減速＋穿圈） */
    const cp=CHECKPOINTS[cpIndex];
    const target=B2T(cp.x,cp.y,cp.z);
    // 忠孝穿堂段限高：在穿堂範圍內把目標高度壓到 2.8m，低空穿過
    const bx=pos.x,by=-pos.z;
    if(cpIndex===3&&bx>-32&&bx<-4&&by>-24&&by<8)target.y=Math.min(target.y,2.8);
    _des.copy(target).sub(pos);
    const dist=_des.length();
    let cruise=maxSpeed;
    if(cpIndex===3&&dist<46)cruise=Math.min(cruise,9);       // 穿堂段減速
    if(cpIndex===2&&dist<30)cruise=Math.min(cruise,10);
    if(cpIndex===4)cruise=Math.min(cruise,13);   // 光華園->忠孝南側貼忠孝樓西南牆，減速防擦牆
    const speedWanted=clamp(dist*0.6,3.5,cruise);
    _des.normalize().multiplyScalar(speedWanted);
    // 急轉彎先減速，避免衝過頭撞牆
    const hv=Math.hypot(vel.x,vel.z);
    if(hv>1){
      const dot=(vel.x*_des.x+vel.z*_des.z)/(hv*Math.max(0.001,Math.hypot(_des.x,_des.z)));
      if(dot<0.45)_des.multiplyScalar(0.5);
    }
    _acc.copy(_des).sub(vel).multiplyScalar(1.7);
    if(_acc.length()>30)_acc.setLength(30);
    vel.addScaledVector(_acc,dt);
    // 機頭朝向水平速度方向
    if(hv>0.8){
      const yawT=Math.atan2(-vel.x,-vel.z);
      const dy=wrapAngle(yawT-yaw);
      yawVel=clamp(dy*3,-2.4,2.4);
      yaw+=yawVel*dt;
    }
    pitch=lerp(pitch,clamp(-vel.y*0.03,-0.35,0.35),Math.min(1,dt*3));
    throttle=clamp(0.35+vel.length()/40,0,1);
  }else if(auto&&playMode==='supply'){
    const t=SUPPLY_TARGETS[SUPPLY_SEQ[Math.min(supplySeqIdx,SUPPLY_SEQ.length-1)]];
    const target=B2T(t.cx,t.cy,t.h+20);
    _des.copy(target).sub(pos);
    const dist=_des.length();
    _des.normalize().multiplyScalar(clamp(dist*0.55,4,GEARS[gear].max));
    _acc.copy(_des).sub(vel).multiplyScalar(1.7);
    if(_acc.length()>30)_acc.setLength(30);
    vel.addScaledVector(_acc,dt);
    const hv2=Math.hypot(vel.x,vel.z);
    if(hv2>0.8){
      const yawT=Math.atan2(-vel.x,-vel.z);
      yawVel=clamp(wrapAngle(yawT-yaw)*3,-2.4,2.4);yaw+=yawVel*dt;
    }
    pitch=lerp(pitch,-0.32,Math.min(1,dt*3)); // 俯視目標屋頂
    throttle=clamp(0.4+vel.length()/40,0,1);
    if(!supplyDone&&supplyCd<=0&&supplyAmmo>0){
      // 緩降約 5 秒：在途箱數已達該棟尚缺數就先等落地，不連丟浪費
      const falling=crates.filter(b=>b.state==='falling').length;
      const lp=predictLanding();
      if(falling<SUPPLY_NEED-t.delivered&&pointInPoly(lp.x,-lp.z,t.poly))dropSupply();
    }
  }else if(!finished||!mission){
    const fwdIn=((keys['w']||keys['arrowup'])?1:0)-((keys['s']||keys['arrowdown'])?1:0)-joyL.y;
    const yawIn=((keys['a']||keys['arrowleft'])?1:0)-((keys['d']||keys['arrowright'])?1:0)-joyL.x;
    const strafeIn=((keys['e'])?1:0)-((keys['q'])?1:0)+joyR.x;
    const vertIn=((keys[' ']||keys['r'])?1:0)-((keys['f']||keys['control'])?1:0)-joyR.y;
    const boost=(keys['shift'])?1.5:1;          // Shift 加速（下降用 F/Ctrl，避免衝突）
    yawVel=lerp(yawVel,clamp(yawIn,-1,1)*1.9,Math.min(1,dt*7));
    yaw+=yawVel*dt;
    forwardVec(_fwd);_right.set(Math.cos(yaw),0,-Math.sin(yaw));
    const A=(maxSpeed*1.15+7)*boost;
    _acc.set(0,0,0)
      .addScaledVector(_fwd,clamp(fwdIn,-1,1)*A*Math.cos(pitch))
      .addScaledVector(_right,clamp(strafeIn,-1,1)*A*0.8);
    _acc.y=clamp(vertIn,-1,1)*A*0.85+clamp(fwdIn,-1,1)*A*Math.sin(pitch)*0.7;
    vel.addScaledVector(_acc,dt);
    const anyInput=Math.abs(fwdIn)+Math.abs(strafeIn)+Math.abs(vertIn)>0.05;
    const damp=Math.exp(-(anyInput?0.5:1.15)*dt);   // 慣性＋阻尼（放開自動煞停懸停）
    vel.x*=damp;vel.z*=damp;
    vel.y*=Math.exp(-1.6*dt);
    const cap=maxSpeed*boost;
    const hs=Math.hypot(vel.x,vel.z);
    if(hs>cap){vel.x*=cap/hs;vel.z*=cap/hs;}
    vel.y=clamp(vel.y,-(4+gear*2.5),5+gear*2.5);
    throttle=clamp(0.25+Math.abs(fwdIn)*0.4+Math.abs(vertIn)*0.3+hs/60,0,1);
    if(!timerOn&&mission&&anyInput)timerOn=true;
  }
  if(battery<=0){                                // 電量耗盡：強制緩降
    vel.y=Math.min(vel.y,-1.2);
    if(Math.random()<dt*0.5)showWarn('電量耗盡！按 0 重置',1.4);
  }
  moveWithCollision(dt);
  // 姿態傾斜（banking）：依偏航率與側向速度
  forwardVec(_fwd);_right.set(Math.cos(yaw),0,-Math.sin(yaw));
  const latVel=vel.x*_right.x+vel.z*_right.z;
  const fwdVel=vel.x*_fwd.x+vel.z*_fwd.z;
  const rollT=clamp(yawVel*0.34-latVel*0.022,-0.72,0.72);
  roll=lerp(roll,rollT,Math.min(1,dt*5));
  const tilt=clamp(fwdVel*0.028,-0.5,0.55);      // 前進俯衝傾斜
  // 無人機模型姿態
  if(drone){
    drone.position.copy(pos);
    drone.rotation.order='YXZ';
    drone.rotation.y=yaw;
    drone.rotation.x=-tilt;
    drone.rotation.z=roll;
    drone.visible=thirdPerson;
    for(const p of props)p.g.rotation.y+=p.dir*dt*(46+throttle*70);
  }
  // 相機（shake 僅來自撞擊回饋，補給送達不震動）
  shake=Math.max(0,shake-dt*1.15);
  const shX=(Math.random()-0.5)*shake*0.5,shY=(Math.random()-0.5)*shake*0.5;
  const shRoll=(Math.random()-0.5)*shake*0.1;
  if(thirdPerson){
    forwardVec(_fwd);
    camera.position.copy(pos).addScaledVector(_fwd,-7.5);
    camera.position.y=pos.y+2.7;
    camera.position.x+=shX;camera.position.y+=shY;
    camera.lookAt(pos.x+_fwd.x*7,pos.y+0.4,pos.z+_fwd.z*7);
    camera.rotateZ(roll*0.55+shRoll);
  }else{
    camera.position.copy(pos);
    camera.position.x+=shX;camera.position.y+=shY;
    camera.rotation.order='YXZ';
    camera.rotation.y=yaw+(Math.random()-0.5)*shake*0.05;
    camera.rotation.x=pitch-tilt*0.55+(Math.random()-0.5)*shake*0.05;
    camera.rotation.z=roll+shRoll;
  }
  // FOV 隨速度微增
  const fovT=68+clamp(vel.length()/36,0,1)*14;
  if(Math.abs(camera.fov-fovT)>0.05){camera.fov=lerp(camera.fov,fovT,Math.min(1,dt*4));camera.updateProjectionMatrix();}
  AudioSys.update(throttle,active&&!paused);
  // 電量消耗（約 4 分鐘續航，油門越大耗越快）
  battery=Math.max(0,battery-dt*(100/240)*(0.55+throttle*0.8));
}

/* ---------- 任務判定 ---------- */
function checkCheckpoint(){
  if(!mission||finished||cpIndex>=CHECKPOINTS.length)return;
  const cp=CHECKPOINTS[cpIndex];
  const d=pos.distanceTo(B2T(cp.x,cp.y,cp.z));
  if(d<3.2){
    cpIndex++;
    AudioSys.chime();
    if(cpIndex>=CHECKPOINTS.length){completeMission();return;}
    showWarn('通過 '+cp.name+'！下一個：'+CHECKPOINTS[cpIndex].name,1.6);
    refreshRings();updateHUD();
  }
}

/* ---------- HUD 更新 ---------- */
function updateHUD(){
  if(!ui.root)return;
  const kmh=Math.round(vel.length()*3.6);
  ui.fpvSpeed.innerHTML=kmh+' <small>km/h</small>';
  ui.fpvAlt.textContent=pos.y.toFixed(1);
  ui.fpvGear.textContent=GEARS[gear].name;
  ui.fpvGearMax.textContent=GEARS[gear].max;
  ui.fpvCp.textContent=Math.min(cpIndex,CHECKPOINTS.length)+' / '+CHECKPOINTS.length;
  ui.fpvTime.textContent=fmtTime(missionTime);
  ui.fpvDur.style.width=clamp(durability,0,100)+'%';
  ui.fpvDur.className='fpvBar'+(durability<35?' low':'');
  ui.fpvDurNum.textContent=Math.round(durability);
  ui.fpvBat.style.width=clamp(battery,0,100)+'%';
  ui.fpvBat.className='fpvBar'+(battery<25?' low':'');
  ui.fpvBatNum.textContent=Math.round(battery)+'%';
  ui.fpvBest.textContent=best?('最佳 '+fmtTime(best.time)+'・評級 '+best.grade):'';
  if(ui.fpvSupply){
    ui.fpvSupply.style.display=playMode==='supply'?'block':'none';
    if(playMode==='supply'){
      const t=supplyDone?null:SUPPLY_TARGETS[SUPPLY_SEQ[supplySeqIdx]];
      ui.fpvSupply.innerHTML='補給箱 <b>'+supplyAmmo+'</b> / 12'+(supplyCd>0?'（冷卻中）':'')+
        '<br>慶典分數 <b>'+supplyScore+'</b>'+
        (comboCount>1?'<br>連擊 <b>×'+comboMult()+'</b>（'+comboCount+' 連送達）':'')+
        '<br>目標 '+(supplyDone?'全部送達！Y 重置':t.name+'屋頂（送達 '+t.delivered+' / '+SUPPLY_NEED+' 箱）');
    }
  }
  if(playMode==='supply'){
    if(supplyDone){
      ui.fpvNext.textContent='空中補給投放完成！Y 重置';
      ui.fpvTarget.textContent='';ui.fpvArrow.style.opacity='0.25';
    }else{
      const t=SUPPLY_TARGETS[SUPPLY_SEQ[supplySeqIdx]];
      const target=B2T(t.cx,t.cy,t.h);
      const d=pos.distanceTo(target);
      ui.fpvNext.textContent='目標屋頂：'+t.name+'（'+Math.round(d)+' m）B 投放補給';
      ui.fpvTarget.textContent=t.name+' '+Math.round(d)+'m';
      ui.fpvArrow.style.opacity='1';
      const yawT=Math.atan2(-(target.x-pos.x),-(target.z-pos.z));
      ui.fpvArrow.style.transform='rotate('+(-wrapAngle(yawT-yaw)*180/Math.PI)+'deg)';
    }
  }else if(!mission){
    ui.fpvNext.textContent='自由飛行（T 切換模式）';
    ui.fpvTarget.textContent='';
    ui.fpvArrow.style.opacity='0.25';
  }else if(finished){
    ui.fpvNext.textContent='任務完成！';
    ui.fpvTarget.textContent='';
    ui.fpvArrow.style.opacity='0.25';
  }else{
    const cp=CHECKPOINTS[cpIndex];
    const target=B2T(cp.x,cp.y,cp.z);
    const d=pos.distanceTo(target);
    ui.fpvNext.textContent='下一個光圈：'+cp.name+'（'+Math.round(d)+' m）';
    ui.fpvTarget.textContent=cp.name+' '+Math.round(d)+'m';
    ui.fpvArrow.style.opacity='1';
    const yawT=Math.atan2(-(target.x-pos.x),-(target.z-pos.z));
    const rel=wrapAngle(yawT-yaw);
    ui.fpvArrow.style.transform='rotate('+(-rel*180/Math.PI)+'deg)';
  }
  // 人工水平線：隨 roll 旋轉、隨 pitch 上下移
  ui.fpvHorizonInner.style.transform=
    'rotate('+(-roll*180/Math.PI)+'deg) translateY('+(pitch*90)+'px)';
}

/* ---------- 進入 / 離開 / 主更新 ---------- */
function init(ctx){
  if(inited)return;inited=true;
  scene=ctx.scene;camera=ctx.camera;renderer=ctx.renderer;
  group=new THREE.Group();group.visible=false;scene.add(group);
  drone=buildDrone();group.add(drone);
  buildRings();buildSupply();buildUI();bindInput();
}
function enter(ctx){
  init(ctx);ctxRef=ctx;active=true;paused=false;
  group.visible=true;
  refreshCollision();
  reset(true);
  if(params.get('fpv-supply')==='1'||params.get('fpv-bomb')==='1'||
     location.hash.includes('fpv-supply')||location.hash.includes('fpv-bomb'))setPlayMode('supply');
  else if(params.get('fpv-free')==='1')setPlayMode('free');
  if(params.get('fpv-auto')==='1'||location.hash.includes('fpv-auto'))setAuto(true);
  ui.root.style.display='block';
  const touch=window.matchMedia&&matchMedia('(pointer:coarse)').matches;
  ui.fpvJoyL.style.display=touch?'block':'none';
  ui.fpvJoyR.style.display=touch?'block':'none';
  // 開始說明面板：自動巡航時不擋畫面
  ui.startPanel.style.display=auto?'none':'flex';
  syncButtons();refreshRings();updateHUD();
  stepPhysics(0.001);            // 立刻把相機放到出生點
}
function exit(){
  active=false;
  resetSupply();                  // 離開穿越機模式清除補給箱與慶典效果（建築從未被改動）
  if(predictMarker)predictMarker.visible=false;
  if(targetMarker)targetMarker.visible=false;
  if(playgroundMarker)playgroundMarker.visible=false;
  if(group)group.visible=false;
  if(ui.root)ui.root.style.display='none';
  if(ui.startPanel)ui.startPanel.style.display='none';
  if(ui.pausePanel)ui.pausePanel.style.display='none';
  if(ui.resultPanel)ui.resultPanel.style.display='none';
  for(const k in keys)keys[k]=false;
  AudioSys.update(0,false);
  if(camera&&Math.abs(camera.fov-58)>0.01){camera.fov=58;camera.updateProjectionMatrix();}
}
function update(rawDt){
  if(!active)return;
  refreshCollision();            // GLB/collision 延遲載入完成後自動取得最新線段
  const dt=Math.max(Math.min(rawDt,0.05),0.0001);
  elapsed+=dt;
  if(paused){
    AudioSys.update(0,false);
    return;
  }
  if(hitCooldown>0)hitCooldown-=dt;
  if(warnTimer>0){warnTimer-=dt;if(warnTimer<=0)ui.fpvWarn.style.display='none';}
  if(crashTimer>0){
    crashTimer-=dt;
    vel.y-=9.8*dt;               // 墜落
    pos.addScaledVector(vel,dt);
    if(pos.y<0.35)pos.y=0.35;
    if(drone){drone.position.copy(pos);drone.rotation.z+=dt*7;drone.visible=true;}
    camera.position.copy(pos);camera.rotation.order='YXZ';
    camera.rotation.y=yaw;camera.rotation.x=pitch-0.4;camera.rotation.z=roll+Math.sin(elapsed*22)*0.25;
    if(crashTimer<=0){reset(false);showWarn('已在校門外重生',1.6);}
    updateHUD();
    return;
  }
  if(mission&&!finished&&(timerOn||auto))missionTime+=dt;
  if(auto&&mission&&!finished)timerOn=true;
  stepPhysics(dt);
  updateSupply(dt);
  checkCheckpoint();
  // 光圈旋轉發光
  for(const grp of ringMeshes){
    if(!grp.visible)continue;
    const u=grp.userData;
    const q=new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1),elapsed*0.9+u.phase);
    grp.quaternion.copy(u.baseQ).multiply(q);
    const s=(grp===ringMeshes[cpIndex]&&mission&&!finished)?1+Math.sin(elapsed*4)*0.045:1;
    grp.scale.setScalar(s);
  }
  if(finished&&auto&&params.get('fpv-auto')==='1'){
    finishTimer+=dt;             // 影片/展示用：完成後停留 5 秒自動重跑
    if(finishTimer>5){reset(true);}
  }
  updateHUD();
}
window.FpvMode={
  enter:enter,exit:exit,update:update,
  get active(){return active;},
  get auto(){return auto;},
  setAuto:setAuto,reset:function(){reset(true);},setGear:setGear,
  setMission:setMission,setPlayMode:setPlayMode,cyclePlayMode:cyclePlayMode,
  dropSupply:dropSupply,dropBomb:dropSupply,           // dropBomb 為舊名別名（投放補給）
  resetSupply:resetSupply,repairBuildings:resetSupply, // repairBuildings 為舊名別名（重置補給）
  get playMode(){return playMode;},
  get supplyInfo(){return {ammo:supplyAmmo,score:supplyScore,seqIdx:supplySeqIdx,
    done:supplyDone,need:SUPPLY_NEED,
    targets:SUPPLY_TARGETS.map(t=>({name:t.name,delivered:t.delivered,need:SUPPLY_NEED,
      complete:t.delivered>=SUPPLY_NEED}))};},
  get bombInfo(){return {ammo:supplyAmmo,score:supplyScore,seqIdx:supplySeqIdx,
    done:supplyDone,
    targets:SUPPLY_TARGETS.map(t=>({name:t.name,delivered:t.delivered,need:SUPPLY_NEED,
      hp:SUPPLY_NEED-t.delivered,destroyed:false,collapseT:0}))};},
  deliverAt:function(x,y,z){deliverAt(B2T(x,y,z));},   // 驗證把手（Blender 座標）
  explodeAt:function(x,y,z){deliverAt(B2T(x,y,z));},   // 舊名別名（送達慶典）
  get timeScale(){return 1;},
  get combo(){return {count:comboCount,mult:comboMult()};},
  get fxCounts(){return supplyFx?{petals:supplyFx.petals.n,
    balloons:supplyFx.balloons.length,rings:supplyFx.rings.length,
    crates:crates.length,
    landed:crates.filter(b=>b.state==='landed').length}:null;},
  setThirdPerson:function(v){thirdPerson=!!v;syncButtons();},
  get pos(){return {x:pos.x,y:-pos.z,z:pos.y};},       // Blender 座標 (x東,y北,z高)
  get speed(){return vel.length();},
  get checkpointIndex(){return cpIndex;},
  get checkpoints(){return CHECKPOINTS;},
  get durability(){return durability;},
  get collisions(){return collisions;},
  get gear(){return gear;},
  get missionTime(){return missionTime;},
  get finished(){return finished;},
  get laps(){return laps;},
  get mission(){return mission;},
  /* 驗證把手：直接設定位置/速度（Blender 座標） */
  teleport:function(x,y,z,vx,vy,vz){
    pos.copy(B2T(x,y,z));
    vel.set(vx||0,vz||0,-(vy||0));
  }
};
})();
