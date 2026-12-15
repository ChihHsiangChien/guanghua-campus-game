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
let gear=1,thirdPerson=false,mission=true,playMode='mission',auto=false,paused=false,finished=false; // playMode: mission|free|bomb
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
  explosion(dist,scale){
    if(!this.ctx||!soundOnExplosion())return;
    try{
    dist=(dist===undefined?20:dist);scale=(scale===undefined?1:scale);
    const att=clamp(30/(dist+9),0.12,1)*scale;                 // 距離衰減
    const t=this.ctx.currentTime+Math.min(dist/600,0.22);      // 聲音傳播延遲（上限 0.22s 保打擊感）
    const sr=this.ctx.sampleRate;
    const noiseBuf=(dur,decay)=>{const len=Math.floor(sr*dur),buf=this.ctx.createBuffer(1,len,sr);
      const d=buf.getChannelData(0);let last=0;
      for(let i=0;i<len;i++){const w=Math.random()*2-1;last=(last+0.06*w)/1.06;
        d[i]=(w*0.65+last*2.2)*Math.exp(-i/len*decay);}return buf;};
    // 1) 低頻轟鳴：sine 120→28Hz 大音量衰減
    const o=this.ctx.createOscillator(),og=this.ctx.createGain();o.type='sine';
    o.frequency.setValueAtTime(120,t);o.frequency.exponentialRampToValueAtTime(28,t+1.5);
    og.gain.setValueAtTime(1.15*att,t);og.gain.exponentialRampToValueAtTime(0.001,t+1.7);
    o.connect(og);og.connect(this.ctx.destination);o.start(t);o.stop(t+1.75);
    // 2) 噪音爆破：寬頻噪音低通掃頻
    const src=this.ctx.createBufferSource();src.buffer=noiseBuf(1.6,3.0);
    const f=this.ctx.createBiquadFilter();f.type='lowpass';
    f.frequency.setValueAtTime(3400,t);f.frequency.exponentialRampToValueAtTime(48,t+1.45);
    const g=this.ctx.createGain();g.gain.setValueAtTime(1.0*att,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+1.6);
    src.connect(f);f.connect(g);g.connect(this.ctx.destination);src.start(t);
    // 3) 碎裂聲：高頻短噪音串（玻璃/混凝土崩裂）
    const nCrack=Math.round(16*scale)+6;
    for(let i=0;i<nCrack;i++){
      const ct=t+0.03+Math.random()*0.75;
      const cs=this.ctx.createBufferSource();cs.buffer=noiseBuf(0.07,5);
      const cf=this.ctx.createBiquadFilter();cf.type='highpass';cf.frequency.value=1800+Math.random()*2600;
      const cg=this.ctx.createGain();const cv=(0.05+Math.random()*0.16)*att;
      cg.gain.setValueAtTime(cv,ct);cg.gain.exponentialRampToValueAtTime(0.001,ct+0.08);
      cs.connect(cf);cf.connect(cg);cg.connect(this.ctx.destination);cs.start(ct);
    }
    // 4) 餘震隆隆：低通棕噪音長尾
    const rs=this.ctx.createBufferSource();rs.buffer=noiseBuf(3.0,1.7);
    const rf=this.ctx.createBiquadFilter();rf.type='lowpass';rf.frequency.value=95;
    const rg=this.ctx.createGain();rg.gain.setValueAtTime(0.55*att,t+0.08);
    rg.gain.exponentialRampToValueAtTime(0.001,t+3.0);
    rs.connect(rf);rf.connect(rg);rg.connect(this.ctx.destination);rs.start(t+0.05);
    }catch(e){}
  },
  /* 下落呼嘯：哨音頻率隨下落速度下滑、音量隨速度與接近程度上升 */
  whistleStart(b){
    if(!this.ctx||!this.soundOn||b.whistle)return;
    try{
      const o=this.ctx.createOscillator();o.type='sine';o.frequency.value=2300;
      const o2=this.ctx.createOscillator();o2.type='triangle';o2.frequency.value=3460;
      const g=this.ctx.createGain();g.gain.value=0;
      const g2=this.ctx.createGain();g2.gain.value=0.35;
      o.connect(g);o2.connect(g2);g2.connect(g);g.connect(this.ctx.destination);
      o.start();o2.start();b.whistle={osc:o,osc2:o2,gain:g};
    }catch(e){}
  },
  whistleUpdate(b,dist){
    if(!b.whistle||!this.ctx)return;
    const t=this.ctx.currentTime,sp=b.vel.length();
    const f=clamp(2450-sp*58,420,2450);                        // 越快音越低（下滑哨音）
    b.whistle.osc.frequency.setTargetAtTime(f,t,0.03);
    b.whistle.osc2.frequency.setTargetAtTime(f*1.5,t,0.03);
    const vol=this.soundOn?clamp(sp/26,0,1)*clamp(34/(dist+10),0.1,0.85)*0.16:0;
    b.whistle.gain.gain.setTargetAtTime(vol,t,0.04);
  },
  whistleStop(b){
    if(!b.whistle||!this.ctx){b.whistle=null;return;}
    try{const t=this.ctx.currentTime,w=b.whistle;
      w.gain.gain.cancelScheduledValues(t);
      w.gain.gain.setValueAtTime(w.gain.gain.value,t);
      w.gain.gain.exponentialRampToValueAtTime(0.001,t+0.06);
      w.osc.stop(t+0.09);w.osc2.stop(t+0.09);
    }catch(e){}
    b.whistle=null;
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
function soundOnExplosion(){return AudioSys.soundOn;}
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


/* ---------- 投彈玩法：炸彈/爆炸/建築破損倒塌（可重置） ----------
   建築以 GLB mesh 名稱前綴辨識（如 志學樓_*、綜合大樓2014_*）；破損以
   碎塊飛散＋焦痕＋局部 mesh 隱藏＋整棟傾倒下沉呈現，不改模型檔案，
   修復/離開模式時依儲存的原始 transform/visible 完全還原。 */
const BOMB_TARGETS=[
  {name:'志學樓',prefix:['志學樓'],cx:104,cy:-40,h:14,r:30,poly:[[72,-70],[120,-14],[136,-20],[88,-78]]},
  {name:'綜合大樓',prefix:['綜合大樓2014'],cx:34,cy:6,h:27,r:24,poly:[[5,0],[27,-23],[62,12],[41,32]]},
  {name:'忠孝樓',prefix:['忠孝樓','忠孝穿堂'],cx:-4,cy:4,h:11,r:24,poly:[[-42,-20],[8,-28],[10,16],[-30,18]]},
  {name:'體育館',prefix:['體育館'],cx:-59,cy:72,h:12,r:24,poly:[[-78,54],[-38,54],[-38,92],[-78,92]]},
  {name:'悅學樓',prefix:['悅學樓'],cx:-107,cy:15,h:17,r:24,poly:[[-128,-6],[-88,-6],[-88,36],[-128,36]]},
  {name:'信義樓',prefix:['信義樓'],cx:-16,cy:64,h:10,r:20,poly:[[-36,48],[16,48],[16,82],[-36,82]]},
  {name:'仁愛樓',prefix:['仁愛樓'],cx:-44,cy:47,h:11,r:20,poly:[[-68,30],[-26,30],[-26,64],[-68,64]]},
  {name:'和平樓',prefix:['和平樓'],cx:-82,cy:20,h:12,r:26,poly:[[-102,-28],[-44,-28],[-44,38],[-102,38]]},
  {name:'專科教室大樓',prefix:['專科教室大樓'],cx:-92,cy:48,h:11,r:18,poly:[[-110,40],[-74,40],[-74,62],[-110,62]]},
  {name:'圖書館大樓',prefix:['圖書館大樓'],cx:-23,cy:54,h:11,r:16,poly:[[-33,44],[-12,44],[-12,64],[-33,64]]}
];
const BOMB_SEQ=[0,1,2,3,4]; // 投彈任務依序目標：志學→綜合→忠孝→體育館→悅學
let bombAmmo=12,bombCd=0,bombRegen=0,bombScore=0,bombSeqIdx=0,bombDone=false;
let bombs=[],bombFx=null,predictMarker=null,targetMarker=null;
/* 打擊感狀態：慢動作（timeScale）、地面震動、FOV 衝擊、連擊、延遲連鎖爆炸、煙塵柱 */
let timeScale=1,slowmoT=0,groundShake=0,shakePhase=0,fovKick=0,flashDom=0;
let comboCount=0,comboTimer=0;
const chainQueue=[];      // {t:延遲秒, p:Vector3, scale}
const smokeEmitters=[];   // {p:Vector3, t:剩餘秒, dur, acc, strength}
BOMB_TARGETS.forEach(t=>{t.hp=3;t.maxHp=3;t.destroyed=false;t.collapseT=0;t.meshes=null;t.area=0;t.hitPoints=[];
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
function surfaceHeightAt(bx,by){
  let best=null;
  for(const t of BOMB_TARGETS){
    if(t.destroyed)continue;
    if(pointInPoly(bx,by,t.poly)&&(!best||t.area<best.area))best=t;
  }
  return best?best.h:0.3;
}
function collectBuildingMeshes(t){
  if(t.meshes&&t.meshes.length)return t.meshes;
  t.meshes=[];
  if(!scene)return t.meshes;
  scene.traverse(o=>{
    if(!o.isMesh||!o.name)return;
    if(!t.prefix.some(pre=>o.name.indexOf(pre)===0))return;
    let a=o,inFpv=false;
    while(a){if(a===group){inFpv=true;break;}a=a.parent;}
    if(inFpv)return;
    const box=new THREE.Box3().setFromObject(o);
    const size=box.getSize(new THREE.Vector3());
    t.meshes.push({o:o,pos:o.position.clone(),quat:o.quaternion.clone(),
      scale:o.scale.clone(),visible:o.visible,vol:Math.max(0.001,size.x*size.y*size.z),
      center:box.getCenter(new THREE.Vector3()),
      maxDim:Math.max(size.x,size.y,size.z)});
  });
  t.meshes.sort((a,b)=>a.vol-b.vol); // 小物件（窗/冷氣/欄杆）先破損消失
  return t.meshes;
}
function applyBuildingDamageVisual(t){
  const meshes=collectBuildingMeshes(t);
  const stage=t.destroyed?1:(t.maxHp-t.hp)/t.maxHp; // 0..1
  const hideFrac=t.destroyed?0.55:stage*0.45;
  meshes.forEach((m,i)=>{
    let vis=m.visible&&(i>=meshes.length*hideFrac);
    // 命中處大洞：命中點附近的中小型 mesh（牆板/窗/冷氣）直接消失，挖出破口
    if(vis&&m.maxDim<9&&t.hitPoints.length){
      const holeR=t.destroyed?11:6+stage*6;
      for(const hp of t.hitPoints){
        if(m.center.distanceTo(hp)<holeR){vis=false;break;}
      }
    }
    m.o.visible=vis;
  });
}
/* 分段倒塌曲線：第一段緩傾（結構撐住）→ 短暫停滯 → 第二段主傾倒下沉 → 第三段落定微彈 */
function collapseStageK(k){
  const ss=(a,b,x)=>{const u=clamp((x-a)/(b-a),0,1);return u*u*(3-2*u);};
  let v=0.16*ss(0,0.28,k)          // 第一段：緩慢傾斜 16%
       +0.10*ss(0.28,0.42,k)       // 停滯段：只再沉 10%（撐不住的前兆）
       +0.74*ss(0.42,0.82,k);      // 第二段：主倒塌
  if(k>0.82)v+=Math.sin((k-0.82)/0.18*Math.PI)*0.018*(1-k); // 落定回彈
  return Math.min(1.02,v);
}
function applyCollapse(t){
  const meshes=collectBuildingMeshes(t);
  const k=collapseStageK(t.collapseT);
  if(k<=0)return;
  const center=B2T(t.cx,t.cy,0);
  const sink=t.h*0.62*k*k,tilt=0.23*k;
  const axis=new THREE.Vector3(0.7,0,0.7).normalize();
  const q=new THREE.Quaternion().setFromAxisAngle(axis,tilt);
  for(const m of meshes){
    if(!m.o.visible)continue;
    const off=m.pos.clone().sub(center).applyQuaternion(q);
    m.o.position.copy(center).add(off);
    m.o.position.y=m.pos.y-sink+(off.y-(m.pos.y-center.y));
    m.o.position.x+=k*k*3.2;m.o.position.z+=k*k*2.4;   // 朝傾倒方向滑移
    m.o.quaternion.copy(q).multiply(m.quat);
  }
}
function repairBuildings(){
  for(const t of BOMB_TARGETS){
    t.hp=t.maxHp;t.destroyed=false;t.collapseT=0;t.hitPoints.length=0;
    if(t.meshes)for(const m of t.meshes){
      m.o.position.copy(m.pos);m.o.quaternion.copy(m.quat);
      m.o.scale.copy(m.scale);m.o.visible=m.visible;
    }
  }
  if(bombFx){
    bombFx.scorches.forEach(sc=>{sc.mesh.visible=false;sc.life=0;});
    bombFx.cracks.forEach(c=>{c.mesh.visible=false;c.life=0;});
    bombFx.holes.forEach(h=>{h.mesh.visible=false;h.life=0;});
    bombFx.rings.forEach(r=>{r.t=9;r.mesh.visible=false;});
    bombFx.shells.forEach(s=>{s.t=9;s.mesh.visible=false;});
    bombFx.flash.visible=false;bombFx.flashT=9;
    bombFx.lights.forEach(l=>{l.intensity=0;});
    const P=bombFx.particles,S=bombFx.smoke;
    for(let i=0;i<P.n;i++){P.life[i]=0;P.pos[i*3+1]=-60;}
    for(let i=0;i<S.n;i++){S.life[i]=0;S.pos[i*3+1]=-60;}
    bombFx.debris.items.forEach(it=>{it.life=0;it.pos.y=-60;});
  }
  chainQueue.length=0;smokeEmitters.length=0;
  comboCount=0;comboTimer=0;slowmoT=0;timeScale=1;groundShake=0;fovKick=0;flashDom=0;
  if(ui.fpvFlash)ui.fpvFlash.style.opacity='0';
  if(ui.fpvScorePops)ui.fpvScorePops.innerHTML='';
  bombScore=0;bombSeqIdx=0;bombDone=false;bombAmmo=12;bombCd=0;
  refreshTargetMarker();updateHUD();
}
function radialTex(stops){
  const cv=document.createElement('canvas');cv.width=cv.height=128;
  const c=cv.getContext('2d');const gr=c.createRadialGradient(64,64,2,64,64,62);
  stops.forEach(s=>gr.addColorStop(s[0],s[1]));
  c.fillStyle=gr;c.fillRect(0,0,128,128);
  return new THREE.CanvasTexture(cv);
}
function buildBombing(){
  const g=new THREE.Group();group.add(g);
  // 炸彈池（放大 2.2 倍：深色彈體＋紅色彈頭/尾翼＋白環＋紅色閃爍燈＋光暈）
  bombs=[];
  const bombMat=new THREE.MeshStandardMaterial({color:0x1c2129,roughness:0.35,metalness:0.65});
  const tipMat=new THREE.MeshStandardMaterial({color:0xe0112e,roughness:0.45,emissive:0x550008});
  const stripeMat=new THREE.MeshBasicMaterial({color:0xf8fafc});
  const glowTex=radialTex([[0,'rgba(255,90,60,0.95)'],[0.4,'rgba(255,40,30,0.45)'],[1,'rgba(255,0,0,0)']]);
  for(let i=0;i<12;i++){
    const b=new THREE.Group();
    const body=new THREE.Mesh(new THREE.SphereGeometry(0.34,16,12),bombMat);
    body.scale.set(1,1.9,1);b.add(body);
    const stripe=new THREE.Mesh(new THREE.TorusGeometry(0.345,0.05,8,20),stripeMat);
    stripe.rotation.x=Math.PI/2;stripe.position.y=0.12;b.add(stripe);
    const tip=new THREE.Mesh(new THREE.ConeGeometry(0.26,0.62,12),tipMat);
    tip.rotation.x=Math.PI;tip.position.y=-0.82;b.add(tip);
    for(let f=0;f<4;f++){
      const fin=new THREE.Mesh(new THREE.BoxGeometry(0.06,0.58,0.52),tipMat);
      fin.position.y=0.68;fin.rotation.y=f*Math.PI/2;
      fin.position.x=Math.sin(f*Math.PI/2)*0.27;fin.position.z=Math.cos(f*Math.PI/2)*0.27;
      b.add(fin);
    }
    const lamp=new THREE.Mesh(new THREE.SphereGeometry(0.11,10,8),
      new THREE.MeshBasicMaterial({color:0xff2233}));
    lamp.position.y=0.98;b.add(lamp);
    const glow=new THREE.Sprite(new THREE.SpriteMaterial({map:glowTex,transparent:true,
      opacity:0.9,depthWrite:false,blending:THREE.AdditiveBlending}));
    glow.scale.set(1.7,1.7,1);glow.position.y=0.4;b.add(glow);
    b.visible=false;g.add(b);
    bombs.push({mesh:b,pos:new THREE.Vector3(),vel:new THREE.Vector3(),active:false,
      lamp:lamp,glow:glow,spin:0,whistle:null,trailAcc:0});
  }
  const softTex=radialTex([[0,'rgba(255,255,255,1)'],[0.55,'rgba(255,255,255,0.5)'],[1,'rgba(255,255,255,0)']]);
  const mkPoints=(n,size,blending,opacity)=>{
    const geo=new THREE.BufferGeometry();
    const posA=new Float32Array(n*3),colA=new Float32Array(n*3);
    for(let i=0;i<n;i++)posA[i*3+1]=-60;
    geo.setAttribute('position',new THREE.BufferAttribute(posA,3));
    geo.setAttribute('color',new THREE.BufferAttribute(colA,3));
    const pts=new THREE.Points(geo,new THREE.PointsMaterial({size:size,
      map:softTex,vertexColors:true,transparent:true,opacity:opacity,
      depthWrite:false,blending:blending}));
    pts.frustumCulled=false;g.add(pts);
    return {n:n,pos:posA,col:colA,vel:new Float32Array(n*3),
      life:new Float32Array(n),grav:new Float32Array(n),head:0,geo:geo};
  };
  // 火光粒子池（加色混合）＋煙塵粒子池（正常混合，灰黑煙柱/揚塵/煙尾）
  const particles=mkPoints(2600,1.35,THREE.AdditiveBlending,0.95);
  const smoke=mkPoints(1100,3.6,THREE.NormalBlending,0.4);
  // 碎塊池（磚/混凝土，InstancedMesh 旋轉落地）— 數量/大小/飛距大幅增加
  const DN=720;
  const debris=new THREE.InstancedMesh(new THREE.BoxGeometry(0.62,0.44,0.52),
    new THREE.MeshStandardMaterial({roughness:0.95,flatShading:true}),DN);
  debris.instanceMatrix.setUsage(THREE.DynamicDrawUsage);debris.frustumCulled=false;
  const dc=new THREE.Color();
  const palette=[0x9a8d80,0xb0563a,0x6e625a,0xc9bda9,0x7a4a38,0x8a8f96,0x3a332e,0xd8cfc0];
  for(let i=0;i<DN;i++){dc.setHex(palette[i%palette.length]);debris.setColorAt(i,dc);}
  if(debris.instanceColor)debris.instanceColor.needsUpdate=true;
  g.add(debris);
  // 衝擊波地面環＋球殼衝擊波＋焦痕＋裂紋＋破口焦黑貼片＋閃光＋火光點光源池
  const rings=[],shells=[],scorches=[],cracks=[],holes=[];
  for(let i=0;i<12;i++){
    const m=new THREE.Mesh(new THREE.RingGeometry(0.78,1,48),
      new THREE.MeshBasicMaterial({color:0xffc46b,transparent:true,opacity:0,
        side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending}));
    m.rotation.x=-Math.PI/2;m.visible=false;g.add(m);rings.push({mesh:m,t:9,dur:0.85,maxR:26});
  }
  for(let i=0;i<6;i++){
    const m=new THREE.Mesh(new THREE.SphereGeometry(1,24,16),
      new THREE.MeshBasicMaterial({color:0xffd9a0,transparent:true,opacity:0,
        side:THREE.DoubleSide,depthWrite:false,blending:THREE.AdditiveBlending}));
    m.visible=false;g.add(m);shells.push({mesh:m,t:9,dur:0.55,maxR:17});
  }
  for(let i=0;i<48;i++){
    const m=new THREE.Mesh(new THREE.CircleGeometry(1,26),
      new THREE.MeshBasicMaterial({color:0x100906,transparent:true,opacity:0,depthWrite:false}));
    m.rotation.x=-Math.PI/2;m.visible=false;m.renderOrder=2;g.add(m);scorches.push({mesh:m,life:0});
  }
  // 裂紋：放射狀鋸齒線條（焦黑裂縫自命中點擴散）
  for(let i=0;i<28;i++){
    const pts=[];
    for(let s=0;s<9;s++){
      const a=s/9*Math.PI*2+Math.random()*0.4;
      let px=0,pz=0;
      for(let seg=0;seg<4;seg++){
        const nx=px+Math.cos(a+(Math.random()-0.5)*0.55)*(0.22+Math.random()*0.14);
        const nz=pz+Math.sin(a+(Math.random()-0.5)*0.55)*(0.22+Math.random()*0.14);
        pts.push(px,0,pz,nx,0,nz);px=nx;pz=nz;
      }
    }
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(pts),3));
    const m=new THREE.LineSegments(geo,new THREE.LineBasicMaterial({color:0x0a0605,
      transparent:true,opacity:0,depthWrite:false}));
    m.visible=false;m.renderOrder=3;g.add(m);cracks.push({mesh:m,life:0});
  }
  // 破口焦黑貼片：深色放射貼圖 sprite，貼在命中處形成大洞/焦黑擴散
  const holeTex=radialTex([[0,'rgba(5,3,2,0.98)'],[0.45,'rgba(12,7,4,0.92)'],
    [0.72,'rgba(30,16,8,0.55)'],[1,'rgba(40,20,10,0)']]);
  for(let i=0;i<28;i++){
    const m=new THREE.Sprite(new THREE.SpriteMaterial({map:holeTex,transparent:true,
      opacity:0,depthWrite:false}));
    m.visible=false;m.renderOrder=4;g.add(m);holes.push({mesh:m,life:0,grow:0,maxS:10});
  }
  const flash=new THREE.Sprite(new THREE.SpriteMaterial({map:softTex,color:0xffbe78,transparent:true,
    opacity:0,depthWrite:false,blending:THREE.AdditiveBlending}));
  flash.visible=false;g.add(flash);
  const lights=[];
  for(let i=0;i<3;i++){const l=new THREE.PointLight(0xff8a3a,0,85,1.5);g.add(l);lights.push(l);}
  bombFx={group:g,particles:particles,smoke:smoke,
    debris:{mesh:debris,n:DN,items:Array.from({length:DN},()=>({pos:new THREE.Vector3(0,-60,0),
      vel:new THREE.Vector3(),rot:new THREE.Euler(),rv:new THREE.Vector3(),life:0,scale:1})),head:0},
    rings:rings,shells:shells,scorches:scorches,cracks:cracks,holes:holes,
    flash:flash,flashT:9,light:lights[0],lights:lights,lightHead:0,lightT:9};
  // 落點預測標記（脈動大圈＋擴散圈＋十字＋光柱）
  predictMarker=new THREE.Group();
  const pm=new THREE.Mesh(new THREE.RingGeometry(2.15,2.85,40),
    new THREE.MeshBasicMaterial({color:0xff2233,transparent:true,opacity:0.95,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pm.renderOrder=99;pm.rotation.x=-Math.PI/2;predictMarker.add(pm);
  const pm2=new THREE.Mesh(new THREE.RingGeometry(0.4,0.68,20),
    new THREE.MeshBasicMaterial({color:0xffffff,transparent:true,opacity:0.95,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pm2.renderOrder=99;pm2.rotation.x=-Math.PI/2;predictMarker.add(pm2);
  const pmExpand=new THREE.Mesh(new THREE.RingGeometry(0.92,1,40),
    new THREE.MeshBasicMaterial({color:0xff5566,transparent:true,opacity:0.8,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pmExpand.renderOrder=99;pmExpand.rotation.x=-Math.PI/2;predictMarker.add(pmExpand);
  const crossMat=new THREE.MeshBasicMaterial({color:0xff2233,transparent:true,opacity:0.9,
    depthWrite:false,depthTest:false,side:THREE.DoubleSide});
  [[5.6,0.28],[0.28,5.6]].forEach(sz=>{
    const bar=new THREE.Mesh(new THREE.PlaneGeometry(sz[0],sz[1]),crossMat);
    bar.renderOrder=99;bar.rotation.x=-Math.PI/2;predictMarker.add(bar);
  });
  const pbeam=new THREE.Mesh(new THREE.CylinderGeometry(0.32,0.32,26,10,1,true),
    new THREE.MeshBasicMaterial({color:0xff3344,transparent:true,opacity:0.28,
      side:THREE.DoubleSide,depthWrite:false,depthTest:false}));
  pbeam.renderOrder=98;pbeam.position.y=13;predictMarker.add(pbeam);
  predictMarker.userData={expand:pmExpand,main:pm,beam:pbeam};
  predictMarker.visible=false;g.add(predictMarker);
  // 目標建築標記（光柱＋名牌）
  targetMarker=new THREE.Group();
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(0.8,0.8,70,14,1,true),
    new THREE.MeshBasicMaterial({color:0xff3344,transparent:true,opacity:0.12,
      side:THREE.DoubleSide,depthWrite:false}));
  beam.position.y=35;targetMarker.add(beam);
  const tring=new THREE.Mesh(new THREE.RingGeometry(6,7,40),
    new THREE.MeshBasicMaterial({color:0xff3344,transparent:true,opacity:0.8,
      side:THREE.DoubleSide,depthWrite:false}));
  tring.rotation.x=-Math.PI/2;tring.position.y=0.4;targetMarker.add(tring);
  targetMarker.visible=false;g.add(targetMarker);
  refreshTargetMarker();
}
function refreshTargetMarker(){
  if(!targetMarker)return;
  const show=playMode==='bomb'&&!bombDone&&bombSeqIdx<BOMB_SEQ.length;
  targetMarker.visible=!!show;
  if(show){
    const t=BOMB_TARGETS[BOMB_SEQ[bombSeqIdx]];
    targetMarker.position.copy(B2T(t.cx,t.cy,0));
  }
}
function predictLanding(){
  // 拋物線預測：繼承穿越機速度＋重力，碰到建築頂/地面/牆段為落點
  const p=pos.clone();p.y-=0.4;
  const v=vel.clone();v.y-=1.2;
  const dt=0.06;
  for(let i=0;i<110;i++){
    v.y-=22*dt;p.addScaledVector(v,dt);
    const bx=p.x,by=-p.z;
    if(p.y<=surfaceHeightAt(bx,by)+0.15)return p;
    for(const s of collSegs){
      if(p.y>=s.h+0.15)continue;
      if(bx<s.minx||bx>s.maxx||by<s.miny||by>s.maxy)continue;
      const dx=s.x2-s.x1,dy=s.y2-s.y1,len2=dx*dx+dy*dy;
      let tt=len2?((bx-s.x1)*dx+(by-s.y1)*dy)/len2:0;tt=clamp(tt,0,1);
      if(Math.hypot(bx-(s.x1+dx*tt),by-(s.y1+dy*tt))<0.45)return p;
    }
  }
  return p;
}
function dropBomb(){
  if(playMode!=='bomb'||paused||crashTimer>0)return false;
  if(bombCd>0||bombAmmo<=0){
    if(bombAmmo<=0)showWarn('炸彈用完！補給中…（每 4 秒補 1 顆）',1.4);
    return false;
  }
  const b=bombs.find(v=>!v.active);if(!b)return false;
  bombAmmo--;bombCd=0.7;
  b.active=true;b.mesh.visible=true;b.spin=0;b.trailAcc=0;
  b.pos.copy(pos);b.pos.y-=0.45;
  forwardVec(_fwd);
  b.vel.copy(vel).addScaledVector(_fwd,1.5);b.vel.y-=1.2;
  b.mesh.position.copy(b.pos);
  AudioSys.thud();AudioSys.whistleStart(b);
  updateHUD();
  return true;
}
function spawnInto(P,x,y,z,count,speed,up,life,c1,c2,grav,spread){
  spread=(spread===undefined?0.8:spread);
  for(let k=0;k<count;k++){
    const i=P.head;P.head=(P.head+1)%P.n;
    const a=Math.random()*Math.PI*2,sp=speed*(0.25+Math.random()*0.85);
    P.pos[i*3]=x+(Math.random()-0.5)*spread;P.pos[i*3+1]=y+(Math.random()-0.5)*spread;P.pos[i*3+2]=z+(Math.random()-0.5)*spread;
    P.vel[i*3]=Math.cos(a)*sp;P.vel[i*3+1]=up*(0.3+Math.random()*0.95);P.vel[i*3+2]=Math.sin(a)*sp;
    P.life[i]=life*(0.55+Math.random()*0.8);P.grav[i]=grav;
    const m=Math.random();
    P.col[i*3]=lerp(c1[0],c2[0],m);P.col[i*3+1]=lerp(c1[1],c2[1],m);P.col[i*3+2]=lerp(c1[2],c2[2],m);
  }
}
function spawnBombParticles(x,y,z,count,speed,up,life,c1,c2,grav){
  spawnInto(bombFx.particles,x,y,z,count,speed,up,life,c1,c2,grav);
}
function spawnSmoke(x,y,z,count,speed,up,life,dark){
  const c1=dark?[0.16,0.14,0.13]:[0.52,0.48,0.44];
  const c2=dark?[0.05,0.045,0.04]:[0.3,0.27,0.24];
  spawnInto(bombFx.smoke,x,y,z,count,speed,up,life,c1,c2,-1.15,2.2);
}
function spawnDebris(x,y,z,count,power){
  const D=bombFx.debris;
  for(let k=0;k<count;k++){
    const it=D.items[D.head];D.head=(D.head+1)%D.n;
    const a=Math.random()*Math.PI*2,sp=power*(0.3+Math.random()*1.05);
    it.pos.set(x+(Math.random()-0.5)*3.4,y+Math.random()*2.2,z+(Math.random()-0.5)*3.4);
    it.vel.set(Math.cos(a)*sp,6+Math.random()*13,Math.sin(a)*sp);
    it.rot.set(Math.random()*3,Math.random()*3,Math.random()*3);
    it.rv.set((Math.random()-0.5)*13,(Math.random()-0.5)*13,(Math.random()-0.5)*13);
    it.life=4+Math.random()*3;it.scale=0.6+Math.random()*2.6;
  }
}
/* 命中計分跳字（DOM 浮字放大彈跳） */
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
/* 爆炸視覺共用（主爆炸與連鎖小爆炸）：閃光/火球/煙塵/衝擊波/焦痕/裂紋/破口/碎塊/光源 */
function explosionVisual(p,scale,hitBuilding){
  const distCam=pos.distanceTo(p);
  bombFx.flash.position.copy(p);bombFx.flash.visible=true;bombFx.flashT=0;
  bombFx.flash.scale.set(6*scale,6*scale,1);bombFx.flash.material.opacity=0.72;
  const li=bombFx.lights[bombFx.lightHead%bombFx.lights.length];bombFx.lightHead++;
  li.position.copy(p);li.position.y+=2.5;li.intensity=4.2*scale;
  bombFx.light=li;bombFx.lightT=0;
  spawnBombParticles(p.x,p.y,p.z,Math.round(420*scale),17*scale,14,1.35,[1,0.8,0.28],[0.95,0.3,0.04],8);
  spawnBombParticles(p.x,p.y+0.6,p.z,Math.round(180*scale),9,9,2.2,[1,0.55,0.12],[0.6,0.12,0.02],3);
  spawnSmoke(p.x,p.y+0.8,p.z,Math.round(150*scale),8*scale,7,3.4,true);
  spawnSmoke(p.x,Math.max(1,p.y),p.z,Math.round(90*scale),13*scale,2.2,3.0,false);
  const ring=bombFx.rings.find(r=>r.t>=r.dur)||bombFx.rings[0];
  ring.t=0;ring.maxR=27*scale;ring.dur=0.85;ring.mesh.visible=true;
  ring.mesh.position.set(p.x,Math.max(0.45,p.y+0.3),p.z);
  const ring2=bombFx.rings.find(r=>r.t>=r.dur);
  if(ring2){ring2.t=-0.14;ring2.maxR=19*scale;ring2.dur=0.95;ring2.mesh.visible=true;
    ring2.mesh.position.set(p.x,Math.max(0.5,p.y+0.45),p.z);}
  const shell=bombFx.shells.find(s=>s.t>=s.dur)||bombFx.shells[0];
  shell.t=0;shell.maxR=18*scale;shell.mesh.visible=true;shell.mesh.position.copy(p);
  const scorch=bombFx.scorches.find(v=>v.life<=0)||bombFx.scorches[0];
  scorch.mesh.position.set(p.x,Math.max(0.42,p.y+0.1),p.z);
  const ss=9.5*scale;scorch.mesh.scale.set(ss,ss,ss);scorch.mesh.visible=true;
  scorch.life=999;scorch.mesh.material.opacity=0.8;
  const crack=bombFx.cracks.find(v=>v.life<=0)||bombFx.cracks[0];
  crack.mesh.position.set(p.x,Math.max(0.48,p.y+0.22),p.z);
  crack.mesh.rotation.y=Math.random()*Math.PI*2;
  crack.mesh.visible=true;crack.life=999;crack.grow=0;crack.maxS=11*scale;
  crack.mesh.scale.set(0.5,1,0.5);crack.mesh.material.opacity=0.9;
  if(hitBuilding){
    const hole=bombFx.holes.find(v=>v.life<=0)||bombFx.holes[0];
    const toCam=pos.clone().sub(p);toCam.y=0;
    if(toCam.lengthSq()>0.01)toCam.normalize();else toCam.set(0,0,1);
    hole.mesh.position.copy(p).addScaledVector(toCam,1.1);
    hole.mesh.visible=true;hole.life=999;hole.grow=0;hole.maxS=12*scale;
    hole.mesh.scale.set(2,2,1);hole.mesh.material.opacity=0.96;
    // 煙塵柱：命中處持續冒煙上升數秒
    smokeEmitters.push({p:p.clone(),t:5.5,dur:5.5,acc:0,strength:scale});
    if(smokeEmitters.length>10)smokeEmitters.shift();
  }
  return distCam;
}
function miniExplosion(p,scale){
  if(!bombFx)return;
  const distCam=explosionVisual(p,scale,true);
  spawnDebris(p.x,p.y,p.z,Math.round(70*scale),12*scale);
  AudioSys.explosion(distCam,0.5*scale);
  shake=Math.min(1.1,shake+clamp(7/Math.max(8,distCam),0.04,0.3)*scale);
  groundShake=Math.min(0.6,groundShake+0.18*scale);
}
function explodeAt(p){
  if(!bombFx)return;
  const distCam=pos.distanceTo(p);
  AudioSys.explosion(distCam,1);
  // 命中瞬間：全屏閃光＋慢動作＋鏡頭強震/地面震動＋FOV 衝擊
  flashDom=Math.max(flashDom,clamp(1.15-distCam/130,0.35,1));
  slowmoT=0.35;timeScale=0.25;
  shake=Math.min(1.5,shake+clamp(22/Math.max(6,distCam),0.2,1.25));
  groundShake=Math.min(0.9,groundShake+clamp(14/Math.max(8,distCam),0.12,0.75));
  fovKick=Math.min(9,fovKick+clamp(160/Math.max(10,distCam),1.5,7));
  // 範圍傷害判定（先判，視覺依是否命中建築）
  const bx=p.x,by=-p.z;
  let hitBuilding=null,hitDmg=0;
  for(const t of BOMB_TARGETS){
    if(t.destroyed)continue;
    const d=Math.hypot(bx-t.cx,by-t.cy);
    const inPoly=pointInPoly(bx,by,t.poly);
    if(inPoly||d<t.r*0.72){
      hitBuilding=t;hitDmg=(inPoly||d<t.r*0.45)?1:0.5;break;
    }
  }
  explosionVisual(p,1,!!hitBuilding);
  if(hitBuilding){
    const t=hitBuilding;
    comboCount++;comboTimer=4.5;
    const mult=comboMult();
    t.hp-=hitDmg;
    t.hitPoints.push(p.clone());
    const hitPts=Math.round(100*hitDmg*mult/10)*10;
    bombScore+=hitPts;
    scorePopup('命中 +'+hitPts+(mult>1?'　連擊 ×'+mult:''),'hit');
    spawnDebris(p.x,p.y,p.z,190,16);
    if(t.hp<=0){
      t.destroyed=true;t.collapseT=0.001;
      const colPts=Math.round(500*mult/10)*10;
      bombScore+=colPts;
      scorePopup('建築倒塌 +'+colPts,'collapse');
      spawnDebris(p.x,Math.min(p.y+5,t.h),p.z,320,19);
      spawnSmoke(p.x,t.h*0.55,p.z,170,10,4.5,4.2,false);
      smokeEmitters.push({p:B2T(t.cx,t.cy,t.h*0.4),t:7,dur:7,acc:0,strength:1.6});
      // 連鎖小爆炸：倒塌過程中延遲引爆（火球＋碎塊＋音效）
      for(let i=0;i<6;i++){
        const a=Math.random()*Math.PI*2,rr=t.r*(0.15+Math.random()*0.4);
        chainQueue.push({t:0.35+i*0.42+Math.random()*0.25,
          p:new THREE.Vector3(t.cx+Math.cos(a)*rr,
            Math.max(1.2,t.h*(0.75-i*0.11)),-(t.cy+Math.sin(a)*rr)),
          scale:0.55+Math.random()*0.35});
      }
      showWarn(t.name+' 倒塌！破壞分數 '+bombScore,2.6);
      if(BOMB_SEQ[bombSeqIdx]!==undefined&&BOMB_TARGETS[BOMB_SEQ[bombSeqIdx]]===t){
        bombSeqIdx++;
        if(bombSeqIdx>=BOMB_SEQ.length){
          bombDone=true;
          showWarn('投彈任務完成！總破壞分數 '+bombScore+'（Y 修復重玩）',4);
          AudioSys.chime();
        }
      }
    }else{
      showWarn('命中 '+t.name+'！耐久 '+Math.max(0,t.hp)+' / '+t.maxHp+'　分數 '+bombScore,1.8);
      // 受損建築延遲小爆炸（二次爆炸）
      chainQueue.push({t:0.55,p:p.clone().add(new THREE.Vector3(
        (Math.random()-0.5)*7,1.5,(Math.random()-0.5)*7)),scale:0.5});
    }
    applyBuildingDamageVisual(t);
  }else{
    comboCount=0;comboTimer=0;
    scorePopup('未命中','miss');
    spawnDebris(p.x,p.y,p.z,80,11);
  }
  refreshTargetMarker();updateHUD();
}
const _dm=new THREE.Matrix4(),_dq=new THREE.Quaternion(),_de=new THREE.Euler(),_ds=new THREE.Vector3();
const _down=new THREE.Vector3(0,-1,0),_bdir=new THREE.Vector3();
function updateParticlePool(P,dt){
  for(let i=0;i<P.n;i++){
    if(P.life[i]<=0)continue;
    P.life[i]-=dt;
    if(P.life[i]<=0){P.pos[i*3+1]=-60;continue;}
    P.vel[i*3+1]-=P.grav[i]*dt;
    const drag=Math.max(0,1-1.35*dt);
    P.vel[i*3]*=drag;P.vel[i*3+2]*=drag;
    P.pos[i*3]+=P.vel[i*3]*dt;P.pos[i*3+1]+=P.vel[i*3+1]*dt;P.pos[i*3+2]+=P.vel[i*3+2]*dt;
    if(P.pos[i*3+1]<0.32)P.pos[i*3+1]=0.32;
  }
  P.geo.attributes.position.needsUpdate=true;
  P.geo.attributes.color.needsUpdate=true;
}
function updateBombing(dt){
  if(!bombFx)return;
  bombCd=Math.max(0,bombCd-dt);
  if(comboTimer>0){comboTimer-=dt;if(comboTimer<=0)comboCount=0;}
  if(bombAmmo<12){
    bombRegen+=dt;
    if(bombRegen>=4){bombRegen=0;bombAmmo++;updateHUD();}
  }
  for(const b of bombs){
    if(!b.active)continue;
    const steps=4,sdt=dt/steps;
    for(let i=0;i<steps&&b.active;i++){
      b.vel.y-=22*sdt;b.pos.addScaledVector(b.vel,sdt);
      const bx=b.pos.x,by=-b.pos.z;
      let boom=b.pos.y<=surfaceHeightAt(bx,by)+0.15;
      if(!boom)for(const s of collSegs){
        if(b.pos.y>=s.h+0.15)continue;
        if(bx<s.minx||bx>s.maxx||by<s.miny||by>s.maxy)continue;
        const dx=s.x2-s.x1,dy=s.y2-s.y1,len2=dx*dx+dy*dy;
        let tt=len2?((bx-s.x1)*dx+(by-s.y1)*dy)/len2:0;tt=clamp(tt,0,1);
        if(Math.hypot(bx-(s.x1+dx*tt),by-(s.y1+dy*tt))<0.45){boom=true;break;}
      }
      if(boom){b.active=false;b.mesh.visible=false;AudioSys.whistleStop(b);explodeAt(b.pos.clone());}
    }
    if(b.active){
      b.mesh.position.copy(b.pos);
      // 彈體沿速度方向（彈頭朝前）＋繞彈軸旋轉
      if(b.vel.lengthSq()>0.5){
        _bdir.copy(b.vel).normalize();
        b.mesh.quaternion.setFromUnitVectors(_down,_bdir);
        b.spin+=dt*7;b.mesh.rotateY(b.spin);
      }
      // 紅色閃爍燈＋光暈脈動
      const blink=(Math.sin(elapsed*22)>0)?1:0.12;
      b.lamp.material.color.setRGB(1*blink+0.25,0.08*blink,0.12*blink);
      b.glow.material.opacity=0.35+0.6*blink;
      const gs=1.5+blink*0.9;b.glow.scale.set(gs,gs,1);
      AudioSys.whistleUpdate(b,pos.distanceTo(b.pos));
      // 下落軌跡煙尾（濃煙＋火花）
      b.trailAcc+=dt*70;
      while(b.trailAcc>=1){
        b.trailAcc-=1;
        spawnSmoke(b.pos.x,b.pos.y+0.7,b.pos.z,1,0.35,0.5,1.15,false);
        if(Math.random()<0.5)
          spawnBombParticles(b.pos.x,b.pos.y+0.7,b.pos.z,1,0.3,0.3,0.5,[1,0.6,0.15],[0.9,0.25,0.05],1);
      }
    }
  }
  // 落點預測（脈動放大＋擴散圈）
  if(predictMarker){
    const show=playMode==='bomb'&&!paused&&crashTimer<=0&&bombAmmo>0;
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
      u.beam.material.opacity=0.16+0.14*Math.sin(elapsed*7);
    }
  }
  if(targetMarker&&targetMarker.visible){
    targetMarker.rotation.y+=dt*0.7;
    const ts=1+Math.sin(elapsed*4)*0.07;targetMarker.scale.set(ts,1,ts);
  }
  // 延遲連鎖小爆炸
  for(let i=chainQueue.length-1;i>=0;i--){
    chainQueue[i].t-=dt;
    if(chainQueue[i].t<=0){
      const c=chainQueue.splice(i,1)[0];
      miniExplosion(c.p,c.scale);
    }
  }
  // 煙塵柱發射器（持續上升數秒，逐漸減弱）
  for(let i=smokeEmitters.length-1;i>=0;i--){
    const e=smokeEmitters[i];e.t-=dt;
    if(e.t<=0){smokeEmitters.splice(i,1);continue;}
    const k=e.t/e.dur;
    e.acc+=dt*46*e.strength*(0.35+0.65*k);
    while(e.acc>=1){
      e.acc-=1;
      spawnSmoke(e.p.x+(Math.random()-0.5)*3.5,e.p.y+Math.random()*1.5,
        e.p.z+(Math.random()-0.5)*3.5,1,0.7,4.6,3.6,Math.random()<0.55);
      if(Math.random()<0.16)
        spawnBombParticles(e.p.x,e.p.y+0.5,e.p.z,1,0.6,2.4,0.9,[1,0.5,0.1],[0.7,0.15,0.02],0.5);
    }
  }
  // 分段倒塌動畫（約 3.2 秒）＋揚塵大煙塵＋地面震動
  for(const t of BOMB_TARGETS){
    if(t.destroyed&&t.collapseT>0&&t.collapseT<1){
      const prev=t.collapseT;
      t.collapseT=Math.min(1,t.collapseT+dt*0.31);
      applyCollapse(t);
      const mainPhase=t.collapseT>0.42&&t.collapseT<0.86;
      groundShake=Math.min(0.85,groundShake+dt*(mainPhase?1.5:0.55));
      if(Math.random()<dt*(mainPhase?34:16)){
        const c=B2T(t.cx+(Math.random()-0.5)*t.r*0.7,t.cy+(Math.random()-0.5)*t.r*0.7,1.2);
        spawnSmoke(c.x,c.y,c.z,mainPhase?16:8,7,3.2,3.4,false);
        spawnDebris(c.x,t.h*0.3,c.z,mainPhase?12:5,8);
      }
      if(prev<0.42&&t.collapseT>=0.42){   // 進入主倒塌段：結構斷裂轟鳴＋大揚塵
        AudioSys.explosion(pos.distanceTo(B2T(t.cx,t.cy,t.h*0.5)),0.7);
        const c=B2T(t.cx,t.cy,1.5);
        spawnSmoke(c.x,c.y,c.z,120,13,4,4,false);
        shake=Math.min(1.2,shake+0.35);
      }
      if(t.collapseT>=1){
        const c=B2T(t.cx,t.cy,1.2);
        spawnSmoke(c.x,c.y,c.z,90,11,3,4.4,false);
        groundShake=Math.min(0.9,groundShake+0.4);
      }
    }
  }
  updateParticlePool(bombFx.particles,dt);
  updateParticlePool(bombFx.smoke,dt);
  // 碎塊
  const D=bombFx.debris;
  for(let i=0;i<D.n;i++){
    const it=D.items[i];
    if(it.life>0){
      it.life-=dt;
      it.vel.y-=20*dt;
      it.pos.addScaledVector(it.vel,dt);
      if(it.pos.y<0.3){it.pos.y=0.3;it.vel.y*=-0.32;it.vel.x*=0.62;it.vel.z*=0.62;it.rv.multiplyScalar(0.5);}
      it.rot.x+=it.rv.x*dt;it.rot.y+=it.rv.y*dt;it.rot.z+=it.rv.z*dt;
      if(it.life<=0)it.pos.y=-60;
    }
    _de.copy(it.rot);_dq.setFromEuler(_de);_ds.set(it.scale,it.scale,it.scale);
    _dm.compose(it.pos,_dq,_ds);
    D.mesh.setMatrixAt(i,_dm);
  }
  D.mesh.instanceMatrix.needsUpdate=true;
  for(const r of bombFx.rings){
    if(r.t>=r.dur){r.mesh.visible=false;continue;}
    r.t+=dt;if(r.t<0){r.mesh.material.opacity=0;continue;}
    const k=r.t/r.dur,e=1-Math.pow(1-k,2.4);
    const sc=Math.max(0.01,r.maxR*e);r.mesh.scale.set(sc,sc,sc);
    r.mesh.material.opacity=0.9*(1-k);
  }
  for(const s of bombFx.shells){
    if(s.t>=s.dur){s.mesh.visible=false;continue;}
    s.t+=dt;const k=s.t/s.dur,e=1-Math.pow(1-k,2);
    const sc=Math.max(0.01,s.maxR*e);s.mesh.scale.set(sc,sc*0.72,sc);
    s.mesh.material.opacity=0.34*(1-k);
  }
  // 裂紋焦黑擴散＋破口貼片長大（約 0.8 秒擴散到位後常駐，修復時清除）
  for(const c of bombFx.cracks){
    if(c.life>0&&c.grow<1){
      c.grow=Math.min(1,c.grow+dt*1.5);
      const e=1-Math.pow(1-c.grow,2),sc=0.5+(c.maxS-0.5)*e;
      c.mesh.scale.set(sc,1,sc);
    }
  }
  for(const h of bombFx.holes){
    if(h.life>0&&h.grow<1){
      h.grow=Math.min(1,h.grow+dt*1.8);
      const e=1-Math.pow(1-h.grow,2),sc=2+(h.maxS-2)*e;
      h.mesh.scale.set(sc,sc*0.85,1);
    }
  }
  if(bombFx.flashT<0.65){
    bombFx.flashT+=dt;
    const k=bombFx.flashT/0.65;
    const sc=6+k*26;bombFx.flash.scale.set(sc,sc,1);
    bombFx.flash.material.opacity=0.72*(1-k);
    if(k>=1)bombFx.flash.visible=false;
  }
  // 火光點光源閃爍衰減
  if(bombFx.lightT<1.4){
    bombFx.lightT+=dt;
    const k=bombFx.lightT/1.4;
    bombFx.light.intensity=Math.max(0,4.2*(1-k)*(0.72+Math.random()*0.55));
    if(k>=1)bombFx.light.intensity=0;
  }
}
function setPlayMode(m){
  playMode=m;mission=(m==='mission');finished=false;finishTimer=0;
  if(m==='mission'){cpIndex=0;missionTime=0;timerOn=false;collisions=0;}
  if(m==='bomb'){bombAmmo=Math.max(bombAmmo,6);refreshTargetMarker();}
  if(predictMarker)predictMarker.visible=false;
  refreshRings();refreshTargetMarker();syncButtons();updateHUD();
}
function cyclePlayMode(){
  setPlayMode(playMode==='mission'?'free':playMode==='free'?'bomb':'mission');
  showWarn(playMode==='mission'?'光圈任務模式':playMode==='free'?'自由飛行模式':'投彈任務模式（B 投彈）',1.8);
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
  '#fpvFlash{position:absolute;inset:0;pointer-events:none;opacity:0;'+
    'background:radial-gradient(circle at 50% 55%,rgba(255,246,220,0.98) 0%,'+
    'rgba(255,190,90,0.75) 42%,rgba(255,110,30,0.35) 72%,rgba(255,80,20,0) 100%)}'+
  '#fpvScorePops{position:absolute;left:50%;top:34%;transform:translateX(-50%);'+
    'text-align:center;pointer-events:none}'+
  '.fpvPop{position:relative;font-size:34px;font-weight:900;color:#fde68a;white-space:nowrap;'+
    'text-shadow:0 2px 0 #92400e,0 4px 14px rgba(0,0,0,.85);animation:fpvPopAnim 1.45s ease-out forwards}'+
  '.fpvPop.collapse{font-size:46px;color:#fca5a5;text-shadow:0 2px 0 #7f1d1d,0 5px 18px rgba(0,0,0,.9)}'+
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
    '<div id="fpvBomb" style="display:none;color:#fecaca"></div>'+
  '</div>'+
  '<div id="fpvFlash"></div>'+
  '<div id="fpvScorePops"></div>'+
  '<div id="fpvWarn"></div>'+
  '<div class="fpvPanel" id="fpvHelp">W/S 前後　A/D 偏航　Q/E 平移　空白/R 上升　F/Ctrl 下降　'+
    'Shift 加速　拖曳看方向　滾輪/＋－ 檔位　C 第三人稱　T 任務/自由/投彈　B/右鍵 投彈　Y 修復建築　0 重置　Esc 暫停</div>'+
  '<div id="fpvBtns">'+
    '<button class="fpvBtn" id="fpvBtnCam">第三人稱（C）</button>'+
    '<button class="fpvBtn" id="fpvBtnMode">自由飛行（T）</button>'+
    '<button class="fpvBtn" id="fpvBtnBomb" style="display:none;background:rgba(90,10,10,.85)">投彈（B）</button>'+
    '<button class="fpvBtn" id="fpvBtnRepair" style="display:none">修復建築（Y）</button>'+
    '<button class="fpvBtn" id="fpvBtnReset">重置（0）</button>'+
    '<button class="fpvBtn" id="fpvBtnSound">螺旋槳聲：開</button>'+
  '</div>'+
  '<div class="fpvJoy" id="fpvJoyL"><div class="fpvKnob"></div></div>'+
  '<div class="fpvJoy" id="fpvJoyR"><div class="fpvKnob"></div></div>';
  document.body.appendChild(root);
  ui.root=root;
  ['fpvSpeed','fpvAlt','fpvGear','fpvGearMax','fpvMode','fpvCp','fpvTime','fpvNext',
   'fpvDur','fpvDurNum','fpvBat','fpvBatNum','fpvBest','fpvBomb','fpvWarn','fpvFlash','fpvScorePops','fpvArrow','fpvTarget',
   'fpvHorizonInner','fpvBtnCam','fpvBtnMode','fpvBtnBomb','fpvBtnRepair','fpvBtnReset','fpvBtnSound',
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
    '<p><b>投彈任務：</b>依序炸毀志學樓 → 綜合大樓 → 忠孝樓 → 體育館 → 悅學樓（每棟 3 發），'+
    'B 鍵/滑鼠右鍵/投彈鈕投彈，紅色標記為預測落點，炸彈 12 顆自動補給，Y 修復建築。</p>'+
    '<p><b>手機/iPad：</b>左搖桿前後＋偏航、右搖桿平移＋升降、投彈鈕投彈。</p>'+
    '<div class="row"><button class="fpvBtn" id="fpvBtnGo">開始飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnFree">自由飛行</button>'+
    '<button class="fpvBtn" id="fpvBtnBombMode">投彈任務</button></div>');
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
  on('fpvBtnBombMode',()=>{ui.startPanel.style.display='none';setPlayMode('bomb');});
  on('fpvBtnResume',()=>setPaused(false));
  on('fpvBtnRestart',()=>{setPaused(false);reset(true);});
  on('fpvBtnToggleMode',()=>{setPaused(false);cyclePlayMode();});
  on('fpvBtnWalk',()=>{setPaused(false);if(ctxRef&&ctxRef.setMode)ctxRef.setMode('walk');});
  on('fpvBtnAgain',()=>{ui.resultPanel.style.display='none';reset(true);});
  on('fpvBtnResultFree',()=>{ui.resultPanel.style.display='none';setPlayMode('free');});
  ui.fpvBtnCam.onclick=()=>{enableSound();thirdPerson=!thirdPerson;syncButtons();};
  ui.fpvBtnMode.onclick=()=>{enableSound();cyclePlayMode();};
  ui.fpvBtnBomb.onclick=()=>{enableSound();dropBomb();};
  ui.fpvBtnRepair.onclick=()=>{enableSound();repairBuildings();showWarn('建築已修復',1.6);};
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
  ui.fpvBtnMode.textContent=playMode==='mission'?'自由飛行（T）':playMode==='free'?'投彈任務（T）':'光圈任務（T）';
  ui.fpvBtnSound.textContent='螺旋槳聲：'+(AudioSys.soundOn?'開':'關');
  if(ui.fpvBtnBomb)ui.fpvBtnBomb.style.display=playMode==='bomb'?'':'none';
  if(ui.fpvBtnRepair)ui.fpvBtnRepair.style.display=playMode==='bomb'?'':'none';
  ui.fpvMode.textContent=(playMode==='mission'?'光圈任務模式':playMode==='free'?'自由飛行':'投彈任務模式')+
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
  if(full&&playMode==='bomb'){bombAmmo=12;bombCd=0;}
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
    if(k==='b'&&!e.repeat)dropBomb();
    if(k==='y'&&!e.repeat){repairBuildings();showWarn('建築已修復',1.6);}
    if(k==='0'&&!e.repeat)reset(true);
    if((k==='+'||k==='=')&&!e.repeat)setGear(gear+1);
    if((k==='-'||k==='_')&&!e.repeat)setGear(gear-1);
  });
  addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
  addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
  renderer.domElement.addEventListener('pointerdown',e=>{
    if(!active)return;
    enableSound();
    if(e.button===2){dropBomb();return;}   // 滑鼠右鍵投彈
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
  }else if(auto&&playMode==='bomb'){
    const t=BOMB_TARGETS[BOMB_SEQ[Math.min(bombSeqIdx,BOMB_SEQ.length-1)]];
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
    pitch=lerp(pitch,-0.32,Math.min(1,dt*3)); // 俯視目標建築
    throttle=clamp(0.4+vel.length()/40,0,1);
    if(!bombDone&&bombCd<=0&&bombAmmo>0){
      const lp=predictLanding();
      if(Math.hypot(lp.x-t.cx,-lp.z-t.cy)<t.r*0.55)dropBomb();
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
  // 相機（爆炸強震：高頻隨機抖動＋地面震動低頻正弦衰減）
  shake=Math.max(0,shake-dt*1.15);
  groundShake=Math.max(0,groundShake-dt*0.55);
  const gX=Math.sin(shakePhase*39)*groundShake*0.34+Math.sin(shakePhase*23+1.7)*groundShake*0.22;
  const gY=Math.sin(shakePhase*47+0.6)*groundShake*0.4+Math.sin(shakePhase*29)*groundShake*0.2;
  const shX=(Math.random()-0.5)*shake*0.85+gX,shY=(Math.random()-0.5)*shake*0.85+gY;
  const shRoll=(Math.random()-0.5)*shake*0.16+Math.sin(shakePhase*31)*groundShake*0.05;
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
  // FOV 隨速度微增＋爆炸衝擊瞬間放大
  fovKick=Math.max(0,fovKick-dt*16);
  const fovT=68+clamp(vel.length()/36,0,1)*14+fovKick;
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
  if(ui.fpvBomb){
    ui.fpvBomb.style.display=playMode==='bomb'?'block':'none';
    if(playMode==='bomb'){
      const t=bombDone?null:BOMB_TARGETS[BOMB_SEQ[bombSeqIdx]];
      ui.fpvBomb.innerHTML='炸彈 <b>'+bombAmmo+'</b> / 12'+(bombCd>0?'（冷卻中）':'')+
        '<br>破壞分數 <b>'+bombScore+'</b>'+
        (comboCount>1?'<br>連擊 <b>×'+comboMult()+'</b>（'+comboCount+' 連命中）':'')+
        '<br>目標 '+(bombDone?'全部倒塌！Y 修復重玩':t.name+'（耐久 '+Math.max(0,t.hp)+' / '+t.maxHp+'）');
    }
  }
  if(playMode==='bomb'){
    if(bombDone){
      ui.fpvNext.textContent='投彈任務完成！Y 修復建築';
      ui.fpvTarget.textContent='';ui.fpvArrow.style.opacity='0.25';
    }else{
      const t=BOMB_TARGETS[BOMB_SEQ[bombSeqIdx]];
      const target=B2T(t.cx,t.cy,t.h);
      const d=pos.distanceTo(target);
      ui.fpvNext.textContent='目標建築：'+t.name+'（'+Math.round(d)+' m）B 投彈';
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
  buildRings();buildBombing();buildUI();bindInput();
}
function enter(ctx){
  init(ctx);ctxRef=ctx;active=true;paused=false;
  group.visible=true;
  refreshCollision();
  reset(true);
  if(params.get('fpv-bomb')==='1'||location.hash.includes('fpv-bomb'))setPlayMode('bomb');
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
  for(const b of bombs){if(b.active){b.active=false;b.mesh.visible=false;}AudioSys.whistleStop(b);}
  repairBuildings();              // 離開穿越機模式還原校園建築
  if(predictMarker)predictMarker.visible=false;
  if(targetMarker)targetMarker.visible=false;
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
  const realDt=Math.min(rawDt,0.05);
  // 慢動作：爆炸後 timeScale 0.25 持續 0.35 秒（真實時間計時），之後平滑恢復 1
  if(!paused&&slowmoT>0){slowmoT-=realDt;timeScale=0.25;}
  else if(!paused&&timeScale<1)timeScale=Math.min(1,timeScale+realDt*3.2);
  const dt=Math.max(realDt*timeScale,0.0001);
  elapsed+=dt;shakePhase+=realDt;
  if(paused){
    AudioSys.update(0,false);
    for(const b of bombs)if(b.active&&b.whistle)AudioSys.whistleUpdate(b,1e9);
    return;
  }
  // 全屏閃光以真實時間衰減（不受慢動作拖長）
  if(flashDom>0){
    flashDom=Math.max(0,flashDom-realDt*4.6);
    if(ui.fpvFlash)ui.fpvFlash.style.opacity=flashDom.toFixed(3);
  }
  if(hitCooldown>0)hitCooldown-=dt;
  if(warnTimer>0){warnTimer-=realDt;if(warnTimer<=0)ui.fpvWarn.style.display='none';}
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
  updateBombing(dt);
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
  dropBomb:dropBomb,repairBuildings:repairBuildings,
  get playMode(){return playMode;},
  get bombInfo(){return {ammo:bombAmmo,score:bombScore,seqIdx:bombSeqIdx,done:bombDone,
    targets:BOMB_TARGETS.map(t=>({name:t.name,hp:t.hp,destroyed:t.destroyed,collapseT:t.collapseT}))};},
  explodeAt:function(x,y,z){explodeAt(B2T(x,y,z));}, // 驗證把手（Blender 座標）
  get timeScale(){return timeScale;},
  get combo(){return {count:comboCount,mult:comboMult()};},
  get fxCounts(){return bombFx?{debris:bombFx.debris.n,particles:bombFx.particles.n,
    smoke:bombFx.smoke.n,chain:chainQueue.length,emitters:smokeEmitters.length}:null;},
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
