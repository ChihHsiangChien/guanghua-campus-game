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
let gear=1,thirdPerson=false,mission=true,auto=false,paused=false,finished=false;
let cpIndex=0,missionTime=0,timerOn=false,collisions=0,durability=100,battery=100;
let shake=0,hitCooldown=0,crashTimer=0,warnTimer=0,finishTimer=0,laps=0,elapsed=0;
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
    'font-weight:900;color:#fca5a5;display:none}'+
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
  '</div>'+
  '<div id="fpvWarn"></div>'+
  '<div class="fpvPanel" id="fpvHelp">W/S 前後　A/D 偏航　Q/E 平移　空白/R 上升　F/Ctrl 下降　'+
    'Shift 加速　拖曳看方向　滾輪/＋－ 檔位　C 第三人稱　T 任務/自由　0 重置　Esc 暫停</div>'+
  '<div id="fpvBtns">'+
    '<button class="fpvBtn" id="fpvBtnCam">第三人稱（C）</button>'+
    '<button class="fpvBtn" id="fpvBtnMode">自由飛行（T）</button>'+
    '<button class="fpvBtn" id="fpvBtnReset">重置（0）</button>'+
    '<button class="fpvBtn" id="fpvBtnSound">螺旋槳聲：開</button>'+
  '</div>'+
  '<div class="fpvJoy" id="fpvJoyL"><div class="fpvKnob"></div></div>'+
  '<div class="fpvJoy" id="fpvJoyR"><div class="fpvKnob"></div></div>';
  document.body.appendChild(root);
  ui.root=root;
  ['fpvSpeed','fpvAlt','fpvGear','fpvGearMax','fpvMode','fpvCp','fpvTime','fpvNext',
   'fpvDur','fpvDurNum','fpvBat','fpvBatNum','fpvBest','fpvWarn','fpvArrow','fpvTarget',
   'fpvHorizonInner','fpvBtnCam','fpvBtnMode','fpvBtnReset','fpvBtnSound',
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
    '<p><b>手機/iPad：</b>左搖桿前後＋偏航、右搖桿平移＋升降。</p>'+
    '<div class="row"><button class="fpvBtn" id="fpvBtnGo">開始飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnFree">自由飛行</button></div>');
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
  on('fpvBtnFree',()=>{ui.startPanel.style.display='none';setMission(false);});
  on('fpvBtnResume',()=>setPaused(false));
  on('fpvBtnRestart',()=>{setPaused(false);reset(true);});
  on('fpvBtnToggleMode',()=>{setPaused(false);setMission(!mission);});
  on('fpvBtnWalk',()=>{setPaused(false);if(ctxRef&&ctxRef.setMode)ctxRef.setMode('walk');});
  on('fpvBtnAgain',()=>{ui.resultPanel.style.display='none';reset(true);});
  on('fpvBtnResultFree',()=>{ui.resultPanel.style.display='none';setMission(false);});
  ui.fpvBtnCam.onclick=()=>{enableSound();thirdPerson=!thirdPerson;syncButtons();};
  ui.fpvBtnMode.onclick=()=>{enableSound();setMission(!mission);};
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
  ui.fpvBtnMode.textContent=mission?'自由飛行（T）':'任務模式（T）';
  ui.fpvBtnSound.textContent='螺旋槳聲：'+(AudioSys.soundOn?'開':'關');
  ui.fpvMode.textContent=(mission?'任務模式':'自由飛行')+(auto?'・自動巡航中':'')+
    (thirdPerson?'・第三人稱':'・第一人稱');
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
function setMission(v){
  mission=v;finished=false;finishTimer=0;
  if(v){cpIndex=0;missionTime=0;timerOn=false;collisions=0;}
  refreshRings();syncButtons();updateHUD();
}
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
  refreshRings();updateHUD();
}
function setGear(i){
  gear=clamp(Math.round(i),0,GEARS.length-1);
  updateHUD();
}
function setAuto(v){
  auto=!!v;
  if(auto){
    if(!mission)setMission(true);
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
    if(auto&&['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright',' '].includes(k)){
      setAuto(false);showWarn('手動接管',1.2);
    }
    if(k==='escape'&&!e.repeat)setPaused(!paused);
    if(paused)return;
    if(k==='c'&&!e.repeat){thirdPerson=!thirdPerson;syncButtons();}
    if(k==='t'&&!e.repeat)setMission(!mission);
    if(k==='0'&&!e.repeat)reset(true);
    if((k==='+'||k==='=')&&!e.repeat)setGear(gear+1);
    if((k==='-'||k==='_')&&!e.repeat)setGear(gear-1);
  });
  addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
  addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
  renderer.domElement.addEventListener('pointerdown',e=>{
    if(!active)return;
    enableSound();
    dragLook={id:e.pointerId,x:e.clientX,y:e.clientY};
  });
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
  // 相機
  shake=Math.max(0,shake-dt*1.4);
  const shX=(Math.random()-0.5)*shake,shY=(Math.random()-0.5)*shake;
  if(thirdPerson){
    forwardVec(_fwd);
    camera.position.copy(pos).addScaledVector(_fwd,-7.5);
    camera.position.y=pos.y+2.7;
    camera.lookAt(pos.x+_fwd.x*7,pos.y+0.4,pos.z+_fwd.z*7);
    camera.rotateZ(roll*0.55);
  }else{
    camera.position.copy(pos);
    camera.position.x+=shX;camera.position.y+=shY;
    camera.rotation.order='YXZ';
    camera.rotation.y=yaw;
    camera.rotation.x=pitch-tilt*0.55;
    camera.rotation.z=roll;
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
  if(!mission){
    ui.fpvNext.textContent='自由飛行（T 切回任務）';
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
  buildRings();buildUI();bindInput();
}
function enter(ctx){
  init(ctx);ctxRef=ctx;active=true;paused=false;
  group.visible=true;
  refreshCollision();
  reset(true);
  if(params.get('fpv-auto')==='1'||location.hash.includes('fpv-auto'))setAuto(true);
  else if(params.get('fpv-free')==='1')setMission(false);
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
  let dt=Math.min(rawDt,0.05);
  elapsed+=dt;
  if(hitCooldown>0)hitCooldown-=dt;
  if(warnTimer>0){warnTimer-=dt;if(warnTimer<=0)ui.fpvWarn.style.display='none';}
  if(paused){AudioSys.update(0,false);return;}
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
  setMission:setMission,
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
