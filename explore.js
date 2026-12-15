/* 光華國中校園遊戲：定向越野尋寶（OrientMode）＋躲貓貓鬼抓人（HideMode）。
   相容 vendor Three.js r147 全域 THREE，不依賴 game.js 任何全域變數；
   場景/相機/碰撞都由 enter(ctx) 傳入，整合方式比照 fpv.js / musou.js：
     ctx = { scene, camera, renderer,
             getSegments: () => [[x1,y1,x2,y2], ...],   // Blender XY 碰撞線段
             collideWorld: (threeVector3, r) => {},      // 就地推擠（three 座標）
             setMode: (m) => {} }                        // 回走入校園用 setMode('walk')
   介面：window.OrientMode / window.HideMode，各
     { enter(ctx), exit(), update(dt), get active(), debug:{state,start,forceWin,forceLose,...} }
   座標：Blender (x東, y北, z高) -> three (x, z, -y)，輔助函數 B(x,y,z)。
   遊戲邏輯（玩家/小朋友/站點）一律用 Blender XY 平面公尺座標，高度另計；
   yaw=0 朝北（Blender +y），與 game.js walk 相同慣例。
   exit() 會移除自建 DOM、事件監聽與場景 group 並 dispose 自建 geometry/material，
   還原 camera.fov=58 與 scene 背景/霧；重新 enter 會重建，可反覆進出。 */
(function(){
'use strict';
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const B=(x,y,z)=>new THREE.Vector3(x,z,-y); // Blender -> three
function wrapAngle(a){while(a>Math.PI)a-=Math.PI*2;while(a<-Math.PI)a+=Math.PI*2;return a;}
function fmtTime(s){s=Math.max(0,s);const m=Math.floor(s/60),sec=s-m*60;
  return m+':'+(sec<10?'0':'')+sec.toFixed(1);}
function fmtClock(s){s=Math.max(0,Math.ceil(s));const m=Math.floor(s/60),sec=s-m*60;
  return m+':'+(sec<10?'0':'')+sec;}
const EYE=1.7,PLAYER_R=0.45,WALK_SPEED=5.2,RUN_SPEED=8.6;
const SPAWN={x:58,y:-94};                    // 校門外（同 collision.json spawn）
const IS_TOUCH=(window.matchMedia&&matchMedia('(pointer:coarse)').matches)||('ontouchstart' in window);

/* ---------- 音效（WebAudio 程序合成，首次互動才建立，音量低） ---------- */
const AudioSys={ctx:null,master:null,on:true,
  unlock(){
    if(this.ctx){if(this.ctx.state==='suspended')this.ctx.resume();return;}
    try{
      const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return;
      this.ctx=new AC();
      this.master=this.ctx.createGain();this.master.gain.value=0.12;
      this.master.connect(this.ctx.destination);
    }catch(e){/* 無音訊裝置時靜默 */}
  },
  tone(freq,dur,type,vol,delay,slideTo){
    if(!this.ctx||!this.on)return;
    const t=this.ctx.currentTime+(delay||0);
    const o=this.ctx.createOscillator(),g=this.ctx.createGain();
    o.type=type||'sine';o.frequency.setValueAtTime(freq,t);
    if(slideTo)o.frequency.exponentialRampToValueAtTime(slideTo,t+dur);
    g.gain.setValueAtTime(vol||0.5,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.master);o.start(t);o.stop(t+dur+0.02);
  },
  click(){this.tone(620,0.07,'triangle',0.35);},
  checkpoint(){this.tone(660,0.14,'triangle',0.5);this.tone(990,0.2,'triangle',0.5,0.1);},
  correct(){[784,988,1175].forEach((f,i)=>this.tone(f,0.18,'triangle',0.5,i*0.09));},
  wrong(){this.tone(196,0.28,'sawtooth',0.28,0,147);},
  catchKid(){this.tone(520,0.16,'sine',0.6,0,940);this.tone(1318,0.22,'triangle',0.45,0.12);},
  tick(){this.tone(1180,0.05,'square',0.12);},
  win(){[523,659,784,1047,1319].forEach((f,i)=>this.tone(f,0.3,'triangle',0.5,i*0.13));},
  lose(){[392,330,262].forEach((f,i)=>this.tone(f,0.32,'triangle',0.45,i*0.17));}
};

/* ---------- 共用 CSS（只注入一次；class 一律 ex- 前綴） ----------
   HUD top:64px 避開頂部列（#bar z-index 20），HUD z-index 15~19，面板 z-index 30。 */
let styleInjected=false;
function injectStyle(){
  if(styleInjected)return;styleInjected=true;
  const st=document.createElement('style');
  st.textContent=
  '.ex-root{position:absolute;inset:0;pointer-events:none;color:#eef7ff;'+
    'font-family:inherit;text-shadow:0 1px 3px rgba(0,0,0,.75)}'+
  '.ex-hud{position:absolute;top:64px;z-index:16;background:rgba(8,24,40,.66);'+
    'border:1px solid rgba(125,211,252,.45);border-radius:12px;padding:8px 12px;line-height:1.45}'+
  '.ex-hud-left{left:calc(10px + env(safe-area-inset-left));min-width:150px}'+
  '.ex-hud-right{right:calc(10px + env(safe-area-inset-right));text-align:right;min-width:150px}'+
  '.ex-hud-center{left:50%;transform:translateX(-50%);text-align:center;'+
    'max-width:min(540px,46vw);z-index:17}'+
  '.ex-big{font-size:24px;font-weight:900;color:#fff;line-height:1.15}'+
  '.ex-clue{font-size:16px;font-weight:700;color:#fde68a}'+
  '.ex-sub{font-size:13.5px;color:#bae6fd}'+
  '.ex-arrow{display:inline-block;width:0;height:0;margin:2px auto 0;'+
    'border-left:11px solid transparent;border-right:11px solid transparent;'+
    'border-bottom:20px solid #ffc845;filter:drop-shadow(0 2px 3px rgba(0,0,0,.8))}'+
  '.ex-heat{font-size:30px;font-weight:900;line-height:1.1}'+
  '.ex-btn{pointer-events:auto;cursor:pointer;border:1.5px solid rgba(125,211,252,.75);'+
    'background:rgba(8,24,40,.85);color:#e0f2fe;border-radius:10px;padding:8px 14px;'+
    'font-size:15px;font-family:inherit;min-height:44px}'+
  '.ex-btn:active{background:rgba(14,60,96,.9)}'+
  '.ex-btn-main{background:linear-gradient(180deg,#fbbf24,#f59e0b);color:#422006;'+
    'border-color:#fde68a;font-weight:900;font-size:17px}'+
  '.ex-btn-small{min-height:36px;padding:4px 10px;font-size:13.5px;margin-left:6px}'+
  '.ex-toast{position:absolute;left:50%;top:24%;transform:translateX(-50%);z-index:19;'+
    'font-size:26px;font-weight:900;color:#fde68a;text-align:center;white-space:pre-line;'+
    'pointer-events:none;display:none}'+
  '.ex-floater{position:absolute;z-index:17;transform:translate(-50%,-100%);'+
    'font-size:21px;font-weight:900;color:#a7f3d0;white-space:nowrap;pointer-events:none;display:none}'+
  '.ex-overlay{position:absolute;inset:0;z-index:30;display:none;align-items:center;'+
    'justify-content:center;background:rgba(4,14,26,.55);pointer-events:auto;padding:12px}'+
  '.ex-card{background:rgba(10,28,46,.95);border:1.5px solid rgba(125,211,252,.6);'+
    'border-radius:16px;padding:20px 24px;max-width:min(580px,94vw);max-height:88dvh;'+
    'overflow:auto;line-height:1.65;font-size:15.5px}'+
  '.ex-card h2{margin:0 0 8px;font-size:26px;color:#fff}'+
  '.ex-card p{margin:6px 0;white-space:pre-line}'+
  '.ex-row{display:flex;gap:9px;flex-wrap:wrap;margin-top:14px}'+
  '.ex-opts{display:grid;grid-template-columns:1fr 1fr;gap:9px;margin-top:12px}'+
  '.ex-opt{text-align:left;min-height:52px;font-size:16px}'+
  '.ex-opt.ex-good{background:rgba(22,101,52,.92);border-color:#4ade80;color:#dcfce7}'+
  '.ex-opt.ex-bad{background:rgba(127,29,29,.92);border-color:#f87171;color:#fee2e2;opacity:.75}'+
  '.ex-opt:disabled{cursor:default}'+
  '.ex-msg{min-height:26px;font-weight:800;margin-top:10px}'+
  '.ex-joy{position:absolute;z-index:18;left:calc(16px + env(safe-area-inset-left));'+
    'bottom:calc(84px + env(safe-area-inset-bottom));width:124px;height:124px;border-radius:50%;'+
    'background:rgba(8,24,40,.42);border:1.5px solid rgba(186,230,253,.55);'+
    'pointer-events:auto;touch-action:none;display:none}'+
  '.ex-knob{position:absolute;left:41px;top:41px;width:42px;height:42px;border-radius:50%;'+
    'background:rgba(224,242,254,.88)}'+
  '.ex-action{position:absolute;z-index:18;right:calc(18px + env(safe-area-inset-right));'+
    'bottom:calc(96px + env(safe-area-inset-bottom));width:92px;height:92px;border-radius:50%;'+
    'pointer-events:auto;touch-action:none;display:none;font-size:19px;font-weight:900;'+
    'background:rgba(146,64,14,.72);border:2px solid #fcd34d;color:#fff7ed;font-family:inherit}'+
  '.ex-root.ex-touch .ex-joy{display:block}'+
  '.ex-root.ex-touch .ex-action{display:block}'+
  '@media (max-width:760px){'+
    '.ex-hud-left,.ex-hud-right{min-width:112px;font-size:13.5px;padding:6px 9px}'+
    '.ex-big{font-size:19px}.ex-heat{font-size:24px}'+
    '.ex-hud-center{top:170px;max-width:92vw}.ex-clue{font-size:14.5px}'+
    '.ex-opts{grid-template-columns:1fr}.ex-toast{font-size:21px}}';
  document.head.appendChild(st);
}

/* ---------- 模式一資料：定向越野 8 站（Blender XY；站點取建築前開放處） ----------
   路線：校門→風雨走廊→忠孝穿堂→光華園→圖書館→體育館→操場司令臺→綜合大樓前。
   圖書館/體育館/綜合大樓本體實心，站點設在樓前開放地（同 game.js SPAWN_POINTS）。 */
const STATIONS=[
  {name:'校門',x:58,y:-82,r:4.5,
   clue:'第 1 站：每天進校園的第一道門，校名大字就在上方。',
   q:'植物行光合作用的主要場所是哪一個胞器？',
   opts:['粒線體','葉綠體','細胞核','液泡'],ans:1,
   why:'葉綠體含有葉綠素，是光合作用把光能轉成化學能的場所。'},
  {name:'風雨走廊',x:18,y:-50,r:4.5,
   clue:'第 2 站：下雨天也不怕淋濕，沿著樹列往西北走的有頂走廊。',
   q:'光合作用需要哪些原料？',
   opts:['氧氣和葡萄糖','氮氣和水','二氧化碳和水','葡萄糖和水'],ans:2,
   why:'光合作用：二氧化碳＋水 → 葡萄糖＋氧氣，需要光能推動。'},
  {name:'忠孝穿堂',x:-10,y:-18,r:4,
   clue:'第 3 站：能直接穿過忠孝樓的通道，南北兩端都看得到出口。',
   q:'細胞呼吸主要在哪一個胞器進行，並釋放能量供細胞使用？',
   opts:['葉綠體','細胞壁','高基氏體','粒線體'],ans:3,
   why:'粒線體分解葡萄糖釋放能量，是細胞的發電廠。'},
  {name:'光華園',x:-52,y:28,r:5,
   clue:'第 4 站：校園中央的庭園，有大樹、水池和刻字石。',
   q:'在生態系中，綠色植物扮演什麼角色？',
   opts:['生產者','消費者','分解者','清除者'],ans:0,
   why:'植物行光合作用製造養分，是生態系的生產者。'},
  {name:'圖書館',x:-23,y:41,r:4,
   clue:'第 5 站：藏書最多的地方，站在它南側的樓前空地。',
   q:'細胞的遺傳物質 DNA 主要存在於哪裡？',
   opts:['細胞質','細胞核','細胞膜','液泡'],ans:1,
   why:'DNA 主要位於細胞核內，帶有控制細胞活動的遺傳訊息。'},
  {name:'體育館',x:-59,y:56,r:4.5,
   clue:'第 6 站：室內球場所在的大房子，站在它南側門前。',
   q:'運動時呼吸變快，主要是為了讓細胞獲得更多什麼？',
   opts:['二氧化碳','葡萄糖','氧氣','水分'],ans:2,
   why:'細胞呼吸需要氧氣分解葡萄糖釋放能量，運動時需求大增。'},
  {name:'操場司令臺',x:48,y:-10,r:4.5,
   clue:'第 7 站：操場西側的高臺，朝會時師長站在上面說話。',
   q:'下列哪一條食物鏈的能量流動方向正確？',
   opts:['草食動物→植物→肉食動物','植物→草食動物→肉食動物',
         '肉食動物→草食動物→植物','植物→肉食動物→草食動物'],ans:1,
   why:'能量由生產者（植物）流向草食動物，再流向肉食動物。'},
  {name:'綜合大樓前',x:34,y:-30,r:5,
   clue:'第 8 站：全校最高的五層樓大樓，回到它南側的廣場完成挑戰。',
   q:'分解者在生態系中的主要功能是什麼？',
   opts:['製造氧氣','捕食其他生物','分解遺體、釋放養分回環境','吸收陽光製造養分'],ans:2,
   why:'細菌與真菌等分解者把遺體分解，讓養分回到環境再被利用。'}
];

/* ---------- 模式二資料：躲藏點（Blender XY，皆為開放處、靠掩體） ----------
   runner=true 的小朋友會在玩家接近時小跑換位到備用點。 */
const HIDE_SPOTS=[
  {x:-64,y:30,runner:true, where:'光華園西側樹叢'},
  {x:-52,y:40,runner:false,where:'光華園北側大樹下'},
  {x:-13,y:-21,runner:true,where:'忠孝穿堂裡'},
  {x:14,y:-46,runner:false,where:'風雨走廊柱子後'},
  {x:-26,y:38,runner:false,where:'圖書館前'},
  {x:-62,y:53,runner:false,where:'體育館前'},
  {x:-44,y:34,runner:true, where:'仁愛樓前'},
  {x:-70,y:10,runner:false,where:'和平樓前'},
  {x:-94,y:15,runner:false,where:'悅學樓前'},
  {x:-92,y:35,runner:true, where:'專科教室大樓前'}
];
const SPARE_SPOTS=[ // 換位備用點
  {x:-8,y:44},{x:85,y:-35},{x:0,y:64},{x:-79,y:62},
  {x:20,y:-30},{x:-40,y:24},{x:-7,y:-14},{x:24,y:-58},{x:58,y:-76},{x:-58,y:18}
];
const KID_DEFS=[
  {name:'小安',color:0xef4444},{name:'小蓁',color:0xf97316},
  {name:'阿哲',color:0xfacc15},{name:'小芸',color:0x22c55e},
  {name:'小宇',color:0x14b8a6},{name:'小婷',color:0x38bdf8},
  {name:'阿凱',color:0x6366f1},{name:'小萱',color:0xa855f7},
  {name:'小豪',color:0xec4899},{name:'小琳',color:0x84cc16}
];
const HIDE_TIME=180,CATCH_AUTO_R=3,CATCH_MANUAL_R=4.5;

/* ---------- 共通引擎：第一人稱步行＋HUD/面板＋輸入，兩模式共用 ---------- */
const MODES={}; // 進入一模式時自動退出另一模式
function createMode(kind){
  const isOrient=kind==='orient';
  const S={
    active:false,ctx:null,phase:'idle',pausedFrom:null, // ready|playing|quiz|paused|done
    player:{x:SPAWN.x,y:SPAWN.y},yaw:0,pitch:-0.02,bob:0,moving:false,running:false,
    keys:{},joy:{x:0,y:0},actionHeld:false,elapsed:0,
    group:null,ui:null,disposers:[],savedBg:null,savedFog:null,
    toastT:0,floaters:[],particles:null,
    // 定向越野
    station:0,time:0,wrong:0,answered:false,best:null,newBest:false,marker:null,doneRings:[],
    // 躲貓貓
    timeLeft:HIDE_TIME,caught:0,kids:[],lastTickSec:-1
  };
  try{const v=parseFloat(localStorage.getItem('guanghuaOrientBest'));
    if(isFinite(v)&&v>0)S.best=v;}catch(e){}
  const tmpV=new THREE.Vector3();

  /* ----- DOM 小工具 ----- */
  function h(tag,cls,text,parent){
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    if(text!=null)el.textContent=text;
    if(parent)parent.appendChild(el);
    return el;
  }
  function setText(el,txt){if(el&&el._exTxt!==txt){el._exTxt=txt;el.textContent=txt;}}
  function btn(cls,text,parent,fn){
    const b=h('button',cls,text,parent);
    b.onclick=()=>{AudioSys.unlock();AudioSys.click();fn();};
    return b;
  }
  function on(target,type,fn,opts){
    target.addEventListener(type,fn,opts);
    S.disposers.push(()=>target.removeEventListener(type,fn,opts));
  }

  /* ----- 碰撞：優先 ctx.collideWorld，缺席時用 getSegments 自行推擠 ----- */
  function collide(e,r){
    if(S.ctx&&S.ctx.collideWorld){
      tmpV.set(e.x,1,-e.y);S.ctx.collideWorld(tmpV,r);
      e.x=tmpV.x;e.y=-tmpV.z;return;
    }
    const segs=(S.ctx&&S.ctx.getSegments)?(S.ctx.getSegments()||[]):[];
    for(let iter=0;iter<2;iter++)for(const s of segs){
      const dx=s[2]-s[0],dy=s[3]-s[1],len2=dx*dx+dy*dy;
      let t=len2?((e.x-s[0])*dx+(e.y-s[1])*dy)/len2:0;t=clamp(t,0,1);
      const qx=s[0]+dx*t,qy=s[1]+dy*t;
      let ox=e.x-qx,oy=e.y-qy;const d2=ox*ox+oy*oy;
      if(d2<r*r){
        if(d2>1e-9){const d=Math.sqrt(d2);e.x=qx+ox/d*r;e.y=qy+oy/d*r;}
        else{const l=Math.sqrt(len2)||1;e.x=qx-dy/l*r;e.y=qy+dx/l*r;}
      }
    }
  }
  function moveEntity(e,dx,dy,r){
    const steps=Math.max(1,Math.ceil(Math.hypot(dx,dy)/0.18));
    for(let i=0;i<steps;i++){e.x+=dx/steps;e.y+=dy/steps;collide(e,r);}
  }

  /* ----- 粒子池（單一 Points，打卡/抓到時爆發） ----- */
  function buildParticles(){
    const N=240;
    const pos=new Float32Array(N*3),col=new Float32Array(N*3);
    for(let i=0;i<N;i++)pos[i*3+1]=-60;
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(pos,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(col,3));
    const mat=new THREE.PointsMaterial({size:0.22,vertexColors:true,transparent:true,
      opacity:0.95,depthWrite:false});
    const points=new THREE.Points(geo,mat);
    points.frustumCulled=false;
    S.group.add(points);
    S.particles={n:N,pos:pos,col:col,vel:new Float32Array(N*3),
      life:new Float32Array(N),head:0,geo:geo};
  }
  function burst(bx,by,bz,hex,count,speed){
    const P=S.particles;if(!P)return;
    const c=new THREE.Color(hex);
    for(let k=0;k<count;k++){
      const i=P.head;P.head=(P.head+1)%P.n;
      P.pos[i*3]=bx;P.pos[i*3+1]=bz;P.pos[i*3+2]=-by;
      const a=Math.random()*Math.PI*2,sp=(0.35+Math.random()*0.65)*(speed||2.4);
      P.vel[i*3]=Math.cos(a)*sp;P.vel[i*3+1]=1.6+Math.random()*2.2;P.vel[i*3+2]=Math.sin(a)*sp;
      P.col[i*3]=c.r;P.col[i*3+1]=c.g;P.col[i*3+2]=c.b;
      P.life[i]=0.7+Math.random()*0.5;
    }
    P.geo.attributes.color.needsUpdate=true;
  }
  function updateParticles(dt){
    const P=S.particles;if(!P)return;
    for(let i=0;i<P.n;i++){
      if(P.life[i]<=0)continue;
      P.life[i]-=dt;
      if(P.life[i]<=0){P.pos[i*3+1]=-60;continue;}
      P.vel[i*3+1]-=5.5*dt;
      P.pos[i*3]+=P.vel[i*3]*dt;P.pos[i*3+1]+=P.vel[i*3+1]*dt;P.pos[i*3+2]+=P.vel[i*3+2]*dt;
      if(P.pos[i*3+1]<0.06)P.pos[i*3+1]=0.06;
    }
    P.geo.attributes.position.needsUpdate=true;
  }

  /* ----- 浮字池（DOM，投影到螢幕） ----- */
  function floater(bx,by,bz,text,color){
    const f=S.floaters.find(v=>v.life<=0)||S.floaters[0];
    if(!f)return;
    f.x=bx;f.y=by;f.z=bz;f.life=1.5;
    f.el.textContent=text;f.el.style.color=color||'#a7f3d0';f.el.style.display='block';
  }
  function updateFloaters(dt){
    const cam=S.ctx&&S.ctx.camera;
    for(const f of S.floaters){
      if(f.life<=0)continue;
      f.life-=dt;f.z+=dt*0.9;
      if(f.life<=0||!cam){f.el.style.display='none';continue;}
      tmpV.set(f.x,f.z,-f.y).project(cam);
      if(tmpV.z>1){f.el.style.display='none';continue;}
      f.el.style.display='block';
      f.el.style.left=((tmpV.x*0.5+0.5)*window.innerWidth)+'px';
      f.el.style.top=((-tmpV.y*0.5+0.5)*window.innerHeight)+'px';
      f.el.style.opacity=String(clamp(f.life/0.6,0,1));
    }
  }
  function toast(text,dur){
    if(!S.ui)return;
    S.ui.toast.textContent=text;S.ui.toast.style.display='block';
    S.toastT=dur||1.8;
  }

  /* ----- 3D：定向標記 / 小朋友 ----- */
  function buildOrient3D(){
    const gold=new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.32,
      depthWrite:false,side:THREE.DoubleSide});
    const goldSolid=new THREE.MeshBasicMaterial({color:0xffd34d});
    const grp=new THREE.Group();
    const pillar=new THREE.Mesh(new THREE.CylinderGeometry(0.55,0.55,15,20,1,true),gold);
    pillar.position.y=7.5;grp.add(pillar);
    const ring=new THREE.Mesh(new THREE.TorusGeometry(2.2,0.09,10,44),
      new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.95}));
    ring.rotation.x=Math.PI/2;ring.position.y=0.16;grp.add(ring);
    const disc=new THREE.Mesh(new THREE.CircleGeometry(2.2,36),
      new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.16,
        side:THREE.DoubleSide,depthWrite:false}));
    disc.rotation.x=-Math.PI/2;disc.position.y=0.06;grp.add(disc);
    const diamond=new THREE.Mesh(new THREE.OctahedronGeometry(0.45),goldSolid);
    diamond.position.y=2.7;grp.add(diamond);
    S.group.add(grp);
    S.marker={grp:grp,ring:ring,diamond:diamond,pillar:pillar};
    // 已完成站點的綠色光圈（共用 geometry/material）
    const doneGeo=new THREE.TorusGeometry(1.6,0.07,8,36);
    const doneMat=new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.9});
    S.doneRings=STATIONS.map(st=>{
      const m=new THREE.Mesh(doneGeo,doneMat);
      m.rotation.x=Math.PI/2;m.position.copy(B(st.x,st.y,0.14));m.visible=false;
      S.group.add(m);return m;
    });
  }
  function buildHide3D(){
    // 共用 geometry（低 draw call 的前提：材質也盡量共用）
    const geo={
      torso:new THREE.CylinderGeometry(0.20,0.26,0.62,12),
      head:new THREE.SphereGeometry(0.21,14,12),
      cap:new THREE.SphereGeometry(0.23,14,8),
      limb:new THREE.BoxGeometry(0.13,0.5,0.13),
      ring:new THREE.TorusGeometry(0.55,0.05,8,28)
    };
    const skin=new THREE.MeshStandardMaterial({color:0xf2c49b,roughness:0.7});
    const dark=new THREE.MeshStandardMaterial({color:0x334155,roughness:0.8});
    const ringMat=new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.95});
    S.kids=KID_DEFS.map((def,i)=>{
      const mat=new THREE.MeshStandardMaterial({color:def.color,roughness:0.55});
      const g=new THREE.Group();
      const torso=new THREE.Mesh(geo.torso,mat);torso.position.y=0.86;g.add(torso);
      const head=new THREE.Mesh(geo.head,skin);head.position.y=1.42;g.add(head);
      const cap=new THREE.Mesh(geo.cap,mat);cap.scale.set(1,0.55,1);cap.position.y=1.56;g.add(cap);
      const mkLimb=(x,y,m)=>{
        const pivot=new THREE.Group();pivot.position.set(x,y,0);
        const mesh=new THREE.Mesh(geo.limb,m);mesh.position.y=-0.24;pivot.add(mesh);
        g.add(pivot);return pivot;
      };
      const armL=mkLimb(-0.31,1.12,mat),armR=mkLimb(0.31,1.12,mat);
      const legL=mkLimb(-0.13,0.56,dark),legR=mkLimb(0.13,0.56,dark);
      const ring=new THREE.Mesh(geo.ring,ringMat);
      ring.rotation.x=Math.PI/2;ring.position.y=0.1;ring.visible=false;g.add(ring);
      const scale=0.9+(i%4)*0.05;g.scale.setScalar(scale);
      S.group.add(g);
      return {name:def.name,color:def.color,x:0,y:0,home:null,runner:false,
        state:'hide',tx:0,ty:0,cooldown:0,runT:0,phase:Math.random()*6.28,
        faceYaw:Math.random()*6.28,group:g,armL:armL,armR:armR,legL:legL,legR:legR,ring:ring};
    });
  }

  /* ----- DOM：HUD / 面板 / 搖桿 / 動作鈕 ----- */
  function buildDOM(){
    injectStyle();
    const ui={};
    const root=h('div','ex-root'+(IS_TOUCH?' ex-touch':''),null,document.body);
    ui.root=root;
    // 左 HUD
    const left=h('div','ex-hud ex-hud-left',null,root);
    ui.leftTitle=h('div','ex-big','',left);
    ui.leftSub=h('div','ex-sub','',left);
    // 中央 HUD（線索/冷熱＋方向箭頭）
    const center=h('div','ex-hud ex-hud-center',null,root);
    ui.centerMain=h('div',isOrient?'ex-clue':'ex-heat','',center);
    const arrowWrap=h('div',null,null,center);
    ui.arrow=h('div','ex-arrow',null,arrowWrap);
    ui.centerSub=h('div','ex-sub','',center);
    // 右 HUD
    const right=h('div','ex-hud ex-hud-right',null,root);
    ui.rightTitle=h('div','ex-big','',right);
    ui.rightSub=h('div','ex-sub','',right);
    const btnRow=h('div',null,null,right);
    btn('ex-btn ex-btn-small','暫停',btnRow,()=>togglePause());
    ui.soundBtn=btn('ex-btn ex-btn-small',AudioSys.on?'音效：開':'音效：關',btnRow,()=>{
      AudioSys.on=!AudioSys.on;
      ui.soundBtn.textContent=AudioSys.on?'音效：開':'音效：關';
    });
    ui.toast=h('div','ex-toast','',root);
    S.floaters=[];
    for(let i=0;i<6;i++)
      S.floaters.push({el:h('div','ex-floater','',root),life:0,x:0,y:0,z:2});
    // 觸控搖桿＋動作鈕
    ui.joy=h('div','ex-joy',null,root);
    ui.knob=h('div','ex-knob',null,ui.joy);
    ui.action=h('button','ex-action',isOrient?'奔跑':'抓',root);

    const overlay=(title)=>{
      const o=h('div','ex-overlay',null,root);
      const card=h('div','ex-card',null,o);
      const t=h('h2',null,title,card);
      return {o:o,card:card,title:t};
    };
    // 開始面板
    const sp=overlay(isOrient?'校園定向越野尋寶':'躲貓貓鬼抓人');
    ui.startPanel=sp.o;
    h('p',null,isOrient?
      '依線索依序找到 8 個站點：校門 → 風雨走廊 → 忠孝穿堂 → 光華園 → 圖書館 → '+
      '體育館 → 操場司令臺 → 綜合大樓前。跟著金色光柱與箭頭走，進入光圈自動打卡，'+
      '答對一題國中生物選擇題才能解鎖下一站；答錯罰時 +10 秒。用最短時間完成挑戰！':
      '10 個小朋友躲在光華園樹叢、穿堂、走廊和各大樓角落，有些還會小跑換位！'+
      '限時 3 分鐘，靠「燙／熱／溫／涼／冷」提示和方向箭頭找人，靠近 3 公尺自動抓到，'+
      '也可以按 E 或「抓」按鈕抓 4.5 公尺內的小朋友。',sp.card);
    h('p',null,'操作：WASD／方向鍵移動，滑鼠或手指拖曳看方向，Shift 奔跑，Esc／P 暫停。'+
      (isOrient?'答題可按數字鍵 1～4。':'')+
      '手機：左下虛擬搖桿移動（推到底自動奔跑）、拖曳畫面看方向、右下按鈕'+
      (isOrient?'按住奔跑。':'抓人。'),sp.card);
    ui.startBest=h('p','ex-sub','',sp.card);
    const sRow=h('div','ex-row',null,sp.card);
    btn('ex-btn ex-btn-main',isOrient?'開始尋寶':'開始找人',sRow,()=>start());
    btn('ex-btn','回走入校園',sRow,()=>leave());
    // 暫停面板
    const pp=overlay('暫停');
    ui.pausePanel=pp.o;
    ui.pauseInfo=h('p',null,'',pp.card);
    const pRow=h('div','ex-row',null,pp.card);
    btn('ex-btn ex-btn-main','繼續',pRow,()=>resume());
    btn('ex-btn','重新開始',pRow,()=>start());
    btn('ex-btn','離開（回走入校園）',pRow,()=>leave());
    // 結束面板
    const ep=overlay('完成');
    ui.endPanel=ep.o;ui.endTitle=ep.title;
    ui.endInfo=h('p',null,'',ep.card);
    const eRow=h('div','ex-row',null,ep.card);
    btn('ex-btn ex-btn-main','再玩一次',eRow,()=>start());
    btn('ex-btn','回走入校園',eRow,()=>leave());
    // 答題面板（定向專用）
    if(isOrient){
      const qp=overlay('打卡成功');
      ui.quizPanel=qp.o;ui.quizTitle=qp.title;
      ui.quizQ=h('p',null,'',qp.card);
      const opts=h('div','ex-opts',null,qp.card);
      ui.quizOpts=[0,1,2,3].map(i=>
        btn('ex-btn ex-opt','',opts,()=>answer(i)));
      ui.quizMsg=h('div','ex-msg','',qp.card);
      const qRow=h('div','ex-row',null,qp.card);
      ui.quizNext=btn('ex-btn ex-btn-main','前往下一站',qRow,()=>nextStation());
      ui.quizNext.style.display='none';
    }
    S.ui=ui;
  }

  /* ----- 輸入：鍵盤 / 拖曳看方向 / 搖桿 / 動作鈕 ----- */
  function bindInput(){
    const canvas=S.ctx.renderer.domElement;
    on(window,'keydown',e=>{
      if(!S.active)return;
      AudioSys.unlock();
      if(e.code==='Escape'||e.code==='KeyP'){togglePause();return;}
      S.keys[e.code]=true;
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space'].indexOf(e.code)>=0)
        e.preventDefault();
      if(S.phase==='ready'&&e.code==='Enter'){start();return;}
      if(S.phase==='quiz'&&/^Digit[1-4]$/.test(e.code)){
        answer(parseInt(e.code.slice(5),10)-1);return;
      }
      if(!isOrient&&S.phase==='playing'&&e.code==='KeyE')tryCatch();
    });
    on(window,'keyup',e=>{S.keys[e.code]=false;});
    on(window,'blur',()=>{
      S.keys={};S.joy.x=0;S.joy.y=0;S.actionHeld=false;
      if(S.phase==='playing'||S.phase==='quiz')pause();
    });
    // 拖曳看方向（滑鼠與觸控共用 Pointer Events；面板/按鈕不在 canvas 上，不會誤觸）
    let dragId=null,lastX=0,lastY=0;
    on(canvas,'pointerdown',e=>{
      if(!S.active)return;
      AudioSys.unlock();
      if(IS_TOUCH&&S.ui)S.ui.root.classList.add('ex-touch');
      dragId=e.pointerId;lastX=e.clientX;lastY=e.clientY;
    });
    on(window,'pointermove',e=>{
      if(dragId===null||e.pointerId!==dragId||!S.active)return;
      if(S.phase!=='playing'&&S.phase!=='ready')return;
      S.yaw-=(e.clientX-lastX)*0.0034;
      S.pitch=clamp(S.pitch-(e.clientY-lastY)*0.0034,-1.35,1.35);
      lastX=e.clientX;lastY=e.clientY;
    });
    const dragEnd=e=>{if(e.pointerId===dragId)dragId=null;};
    on(window,'pointerup',dragEnd);
    on(window,'pointercancel',dragEnd);
    // 虛擬搖桿
    const joy=S.ui.joy,knob=S.ui.knob;
    let joyId=null;
    const joyMove=e=>{
      if(e.pointerId!==joyId)return;
      const r=joy.getBoundingClientRect();
      let dx=(e.clientX-r.left-r.width/2)/44,dy=(e.clientY-r.top-r.height/2)/44;
      const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
      S.joy.x=dx;S.joy.y=dy;
      knob.style.left=(41+dx*38)+'px';knob.style.top=(41+dy*38)+'px';
    };
    on(joy,'pointerdown',e=>{
      AudioSys.unlock();joyId=e.pointerId;
      try{joy.setPointerCapture(joyId);}catch(err){}
      joyMove(e);e.preventDefault();e.stopPropagation();
    });
    on(joy,'pointermove',joyMove);
    const joyEnd=()=>{
      joyId=null;S.joy.x=0;S.joy.y=0;
      knob.style.left='41px';knob.style.top='41px';
    };
    on(joy,'pointerup',joyEnd);
    on(joy,'pointercancel',joyEnd);
    // 動作鈕：定向按住奔跑；躲貓貓點按抓人
    on(S.ui.action,'pointerdown',e=>{
      AudioSys.unlock();e.preventDefault();e.stopPropagation();
      if(isOrient)S.actionHeld=true;
      else if(S.phase==='playing')tryCatch();
    });
    const actEnd=()=>{S.actionHeld=false;};
    on(S.ui.action,'pointerup',actEnd);
    on(S.ui.action,'pointercancel',actEnd);
    on(S.ui.action,'pointerleave',actEnd);
  }

  /* ----- 流程 ----- */
  function hidePanels(){
    if(!S.ui)return;
    S.ui.startPanel.style.display='none';
    S.ui.pausePanel.style.display='none';
    S.ui.endPanel.style.display='none';
    if(S.ui.quizPanel)S.ui.quizPanel.style.display='none';
  }
  function reset(){
    S.player.x=SPAWN.x;S.player.y=SPAWN.y;
    S.yaw=0;S.pitch=-0.02;S.bob=0;S.moving=false;S.running=false;
    S.keys={};S.joy.x=0;S.joy.y=0;S.actionHeld=false;S.toastT=0;
    if(S.ui)S.ui.toast.style.display='none';
    for(const f of S.floaters){f.life=0;f.el.style.display='none';}
    if(isOrient){
      S.station=0;S.time=0;S.wrong=0;S.answered=false;S.newBest=false;
      S.doneRings.forEach(m=>{m.visible=false;});
      placeMarker();
    }else{
      S.timeLeft=HIDE_TIME;S.caught=0;S.lastTickSec=-1;
      // 小朋友與躲藏點隨機配對，每局位置不同
      const spots=HIDE_SPOTS.slice();
      for(let i=spots.length-1;i>0;i--){
        const j=Math.floor(Math.random()*(i+1));
        const t=spots[i];spots[i]=spots[j];spots[j]=t;
      }
      S.kids.forEach((kid,i)=>{
        const sp=spots[i];
        kid.x=sp.x;kid.y=sp.y;kid.home=sp;kid.runner=sp.runner;
        kid.state='hide';kid.cooldown=0;kid.runT=0;
        kid.faceYaw=Math.random()*Math.PI*2;
        kid.ring.visible=false;
        collide(kid,0.35);
        syncKid(kid,0);
      });
    }
    updateHUD(0);
    applyCamera(0);
  }
  function start(){
    if(!S.active)return false;
    reset();
    hidePanels();
    S.phase='playing';
    toast(isOrient?'跟著金色光柱，前往第 1 站！':'小朋友躲好了，開始找人！',2);
    updateHUD(0);
    return true;
  }
  function pause(){
    if(S.phase!=='playing'&&S.phase!=='quiz')return;
    S.pausedFrom=S.phase;S.phase='paused';
    S.keys={};S.joy.x=0;S.joy.y=0;S.actionHeld=false;
    S.ui.pauseInfo.textContent=isOrient?
      '進度：第 '+Math.min(S.station+1,8)+' / 8 站　計時 '+fmtTime(S.time):
      '已抓到 '+S.caught+' / 10 人　剩餘時間 '+fmtClock(S.timeLeft);
    S.ui.pausePanel.style.display='flex';
  }
  function resume(){
    if(S.phase!=='paused')return;
    S.ui.pausePanel.style.display='none';
    S.phase=S.pausedFrom||'playing';
  }
  function togglePause(){
    if(S.phase==='paused')resume();
    else pause();
  }
  function leave(){
    const sm=S.ctx&&S.ctx.setMode;
    exit();
    if(sm)sm('walk');
  }
  function showEnd(title,info){
    hidePanels();
    S.phase='done';
    S.keys={};S.joy.x=0;S.joy.y=0;S.actionHeld=false;
    S.ui.endTitle.textContent=title;
    S.ui.endInfo.textContent=info;
    S.ui.endPanel.style.display='flex';
    updateHUD(0);
  }

  /* ----- 定向越野 ----- */
  function placeMarker(){
    if(!S.marker)return;
    const st=STATIONS[S.station];
    if(!st){S.marker.grp.visible=false;return;}
    S.marker.grp.visible=true;
    S.marker.grp.position.copy(B(st.x,st.y,0));
  }
  function ratingOrient(t){
    if(t<=150)return 'S 級・神速定向員';
    if(t<=210)return 'A 級・校園活地圖';
    if(t<=300)return 'B 級・穩健尋寶家';
    return 'C 級・完成挑戰';
  }
  function finishOrient(record){
    S.station=STATIONS.length;
    placeMarker();
    S.newBest=false;
    if(record&&(S.best===null||S.time<S.best)){
      S.best=Math.round(S.time*10)/10;S.newBest=true;
      try{localStorage.setItem('guanghuaOrientBest',String(S.best));}catch(e){}
    }
    AudioSys.win();
    burst(S.player.x,S.player.y,1.6,0xffc845,60,3.2);
    showEnd('尋寶完成！',
      '總時間 '+fmtTime(S.time)+'（含答錯 '+S.wrong+' 次、罰時 '+(S.wrong*10)+' 秒）\n'+
      '評級：'+ratingOrient(S.time)+'\n'+
      (S.newBest?'新紀錄！':(S.best!==null?'最佳紀錄 '+fmtTime(S.best):'')));
  }
  function openQuiz(){
    const st=STATIONS[S.station];
    S.phase='quiz';S.answered=false;
    S.keys={};S.joy.x=0;S.joy.y=0;
    AudioSys.checkpoint();
    burst(st.x,st.y,1.4,0xffc845,36,2.6);
    floater(st.x,st.y,2.2,'打卡成功：'+st.name,'#fde68a');
    S.ui.quizTitle.textContent='第 '+(S.station+1)+' 站打卡：'+st.name;
    S.ui.quizQ.textContent=st.q;
    st.opts.forEach((text,i)=>{
      const b=S.ui.quizOpts[i];
      b.textContent=(i+1)+'. '+text;
      b.className='ex-btn ex-opt';b.disabled=false;
    });
    S.ui.quizMsg.textContent='答錯罰時 +10 秒，可以再答。';
    S.ui.quizMsg.style.color='#bae6fd';
    S.ui.quizNext.style.display='none';
    S.ui.quizPanel.style.display='flex';
  }
  function answer(i){
    if(!isOrient||S.phase!=='quiz'||S.answered)return;
    const st=STATIONS[S.station];
    const b=S.ui.quizOpts[i];
    if(!b||b.disabled)return;
    if(i===st.ans){
      S.answered=true;
      b.className='ex-btn ex-opt ex-good';
      S.ui.quizOpts.forEach(o=>{o.disabled=true;});
      S.ui.quizMsg.textContent='答對了！'+st.why;
      S.ui.quizMsg.style.color='#a7f3d0';
      S.ui.quizNext.textContent=
        S.station>=STATIONS.length-1?'完成結算':'前往下一站';
      S.ui.quizNext.style.display='';
      AudioSys.correct();
    }else{
      S.wrong++;S.time+=10;
      b.className='ex-btn ex-opt ex-bad';b.disabled=true;
      S.ui.quizMsg.textContent='答錯了，罰時 +10 秒（目前計時 '+fmtTime(S.time)+'），再想想看。';
      S.ui.quizMsg.style.color='#fca5a5';
      AudioSys.wrong();
      updateHUD(0);
    }
  }
  function nextStation(){
    if(!isOrient||S.phase!=='quiz'||!S.answered)return;
    S.ui.quizPanel.style.display='none';
    S.doneRings[S.station].visible=true;
    S.station++;
    if(S.station>=STATIONS.length){finishOrient(true);return;}
    placeMarker();
    S.phase='playing';
    toast('第 '+(S.station+1)+' 站線索已更新',1.6);
    updateHUD(0);
  }

  /* ----- 躲貓貓 ----- */
  function syncKid(kid,dt){
    kid.group.position.copy(B(kid.x,kid.y,0));
    kid.group.rotation.y=kid.faceYaw;
    const t=S.elapsed*11+kid.phase;
    if(kid.state==='run'){
      const s=Math.sin(t)*0.75;
      kid.legL.rotation.x=s;kid.legR.rotation.x=-s;
      kid.armL.rotation.x=-s;kid.armR.rotation.x=s;
      kid.armL.rotation.z=0.15;kid.armR.rotation.z=-0.15;
      kid.group.position.y=Math.abs(Math.sin(t))*0.07;
    }else if(kid.state==='caught'){
      kid.legL.rotation.x=0;kid.legR.rotation.x=0;
      kid.armL.rotation.x=0;kid.armR.rotation.x=0;
      kid.armL.rotation.z=2.7;kid.armR.rotation.z=-2.7; // 舉手投降
      kid.group.position.y=Math.abs(Math.sin(S.elapsed*6+kid.phase))*0.16;
    }else{ // 躲藏：微微蹲下、輕輕晃動
      kid.legL.rotation.x=0.35;kid.legR.rotation.x=0.35;
      kid.armL.rotation.x=0.3;kid.armR.rotation.x=0.3;
      kid.armL.rotation.z=0.1;kid.armR.rotation.z=-0.1;
      kid.group.position.y=-0.14+Math.sin(S.elapsed*2+kid.phase)*0.02;
    }
  }
  function nearestKid(){
    let best=null,bestD=Infinity;
    for(const kid of S.kids){
      if(kid.state==='caught')continue;
      const d=Math.hypot(kid.x-S.player.x,kid.y-S.player.y);
      if(d<bestD){bestD=d;best=kid;}
    }
    return {kid:best,dist:bestD};
  }
  function catchKid(kid){
    if(kid.state==='caught')return;
    kid.state='caught';kid.ring.visible=true;
    kid.faceYaw=Math.atan2(S.player.x-kid.x,-(S.player.y-kid.y));
    S.caught++;
    AudioSys.catchKid();
    burst(kid.x,kid.y,1.3,kid.color,34,2.6);
    floater(kid.x,kid.y,2.1,'抓到'+kid.name+'！（'+S.caught+'/10）','#a7f3d0');
    syncKid(kid,0);
    if(S.caught>=S.kids.length)finishHide(true);
    else updateHUD(0);
  }
  function tryCatch(){
    if(isOrient||S.phase!=='playing')return;
    const n=nearestKid();
    if(n.kid&&n.dist<=CATCH_MANUAL_R)catchKid(n.kid);
    else toast('附近沒有小朋友，再靠近一點！',1.1);
  }
  function finishHide(win){
    if(win){
      AudioSys.win();
      burst(S.player.x,S.player.y,1.8,0x4ade80,60,3.2);
      const grade=S.timeLeft>=60?'S 級・鷹眼鬼王':
        S.timeLeft>=30?'A 級・搜尋高手':S.timeLeft>=10?'B 級・眼明手快':'C 級・壓線完成';
      showEnd('全部找到！',
        '10 個小朋友全數抓到，剩餘時間 '+fmtClock(S.timeLeft)+'\n評級：'+grade);
    }else{
      AudioSys.lose();
      const left=S.kids.filter(k=>k.state!=='caught')
        .map(k=>k.name+'（躲在'+(k.home?k.home.where:'校園某處')+'）').join('、');
      showEnd('時間到！',
        '抓到 '+S.caught+' / 10 人，還剩 '+(10-S.caught)+' 人沒找到。\n'+
        (left?'他們躲在：'+left:''));
    }
  }
  function updateKids(dt){
    for(const kid of S.kids){
      if(kid.state==='caught'){syncKid(kid,dt);continue;}
      kid.cooldown=Math.max(0,kid.cooldown-dt);
      const dp=Math.hypot(kid.x-S.player.x,kid.y-S.player.y);
      if(kid.state==='hide'){
        if(dp<10) // 玩家靠近時偷看玩家方向
          kid.faceYaw=Math.atan2(S.player.x-kid.x,-(S.player.y-kid.y));
        if(kid.runner&&dp<13&&kid.cooldown<=0){
          // 挑一個離玩家夠遠、沒人佔、且逃跑路徑不會從玩家身邊穿過的備用點
          const segPlayerDist=sp=>{
            const dx=sp.x-kid.x,dy=sp.y-kid.y,len2=dx*dx+dy*dy;
            let t=len2?((S.player.x-kid.x)*dx+(S.player.y-kid.y)*dy)/len2:0;
            t=clamp(t,0,1);
            return Math.hypot(S.player.x-(kid.x+dx*t),S.player.y-(kid.y+dy*t));
          };
          let cand=SPARE_SPOTS.filter(sp=>
            Math.hypot(sp.x-S.player.x,sp.y-S.player.y)>28&&
            segPlayerDist(sp)>8&&
            !S.kids.some(o=>o!==kid&&o.state!=='caught'&&
              Math.hypot(o.x-sp.x,o.y-sp.y)<4));
          if(!cand.length) // 退而求其次：離玩家最遠的備用點
            cand=SPARE_SPOTS.slice().sort((a,b)=>
              Math.hypot(b.x-S.player.x,b.y-S.player.y)-
              Math.hypot(a.x-S.player.x,a.y-S.player.y)).slice(0,1);
          const sp=cand[Math.floor(Math.random()*cand.length)];
          kid.tx=sp.x;kid.ty=sp.y;kid.state='run';kid.runT=0;
          kid.checkT=0;kid.lastX=kid.x;kid.lastY=kid.y;
          floater(kid.x,kid.y,2,'被發現了，快跑！','#fde68a');
        }
      }else if(kid.state==='run'){
        kid.runT+=dt;
        // 卡牆偵測：1.2 秒幾乎沒前進就放棄換位，就地再躲
        kid.checkT=(kid.checkT||0)+dt;
        if(kid.checkT>1.2){
          if(Math.hypot(kid.x-kid.lastX,kid.y-kid.lastY)<0.4){
            kid.state='hide';kid.cooldown=6;
            kid.home={x:kid.x,y:kid.y,where:'換了新躲藏點'};
          }
          kid.checkT=0;kid.lastX=kid.x;kid.lastY=kid.y;
        }
        const dx=kid.tx-kid.x,dy=kid.ty-kid.y,d=Math.hypot(dx,dy);
        if(kid.state==='run'&&(d<0.6||kid.runT>9)){
          kid.state='hide';kid.cooldown=8;
          kid.home={x:kid.x,y:kid.y,where:'換了新躲藏點'};
        }else if(kid.state==='run'){
          kid.faceYaw=Math.atan2(dx,-dy);
          const sp=4.3*dt;
          moveEntity(kid,dx/d*sp,dy/d*sp,0.35);
        }
      }
      syncKid(kid,dt);
      // 靠近 3 公尺自動抓到
      if(S.phase==='playing'&&
         Math.hypot(kid.x-S.player.x,kid.y-S.player.y)<=CATCH_AUTO_R)
        catchKid(kid);
    }
  }

  /* ----- HUD ----- */
  function bearingArrow(tx,ty){
    const desired=Math.atan2(-(tx-S.player.x),ty-S.player.y);
    const rel=wrapAngle(desired-S.yaw);
    S.ui.arrow.style.transform='rotate('+(-rel*180/Math.PI)+'deg)';
  }
  function updateHUD(){
    if(!S.ui)return;
    const ui=S.ui;
    if(isOrient){
      const done=S.station>=STATIONS.length;
      setText(ui.leftTitle,done?'8 / 8 站完成':
        '第 '+(S.station+1)+' / 8 站');
      setText(ui.leftSub,'最佳紀錄 '+(S.best!==null?fmtTime(S.best):'尚無'));
      setText(ui.rightTitle,fmtTime(S.time));
      setText(ui.rightSub,'答錯 '+S.wrong+' 次（罰時 '+(S.wrong*10)+' 秒）');
      if(done){
        setText(ui.centerMain,'尋寶完成！');
        setText(ui.centerSub,'');
        ui.arrow.style.opacity='0.25';
      }else{
        const st=STATIONS[S.station];
        const d=Math.hypot(st.x-S.player.x,st.y-S.player.y);
        setText(ui.centerMain,st.clue);
        setText(ui.centerSub,'距離約 '+Math.round(d)+' 公尺，箭頭指向站點');
        ui.arrow.style.opacity='1';
        bearingArrow(st.x,st.y);
      }
    }else{
      setText(ui.leftTitle,'還剩 '+(10-S.caught)+' 人');
      setText(ui.leftSub,'已抓到 '+S.caught+' / 10 人');
      setText(ui.rightTitle,fmtClock(S.timeLeft));
      setText(ui.rightSub,S.phase==='playing'?'靠近 3 公尺自動抓到':'限時 3 分鐘');
      ui.rightTitle.style.color=
        (S.phase==='playing'&&S.timeLeft<=15)?'#fca5a5':'#fff';
      const n=nearestKid();
      if(!n.kid){
        setText(ui.centerMain,'全部找到！');
        setText(ui.centerSub,'');
        ui.arrow.style.opacity='0.25';
      }else{
        const d=n.dist;
        const heat=d<=6?'燙':d<=12?'熱':d<=22?'溫':d<=38?'涼':'冷';
        const color=d<=6?'#f87171':d<=12?'#fb923c':d<=22?'#facc15':
          d<=38?'#7dd3fc':'#93c5fd';
        setText(ui.centerMain,heat);
        ui.centerMain.style.color=color;
        setText(ui.centerSub,'最近的小朋友：'+heat+'（箭頭指向他）');
        ui.arrow.style.opacity='1';
        bearingArrow(n.kid.x,n.kid.y);
      }
    }
  }

  /* ----- 移動與相機 ----- */
  function updatePlayer(dt){
    let mx=0,my=0;
    if(S.keys.KeyW||S.keys.ArrowUp)my+=1;
    if(S.keys.KeyS||S.keys.ArrowDown)my-=1;
    if(S.keys.KeyD||S.keys.ArrowRight)mx+=1;
    if(S.keys.KeyA||S.keys.ArrowLeft)mx-=1;
    mx+=S.joy.x;my+=-S.joy.y;
    const mLen=Math.hypot(mx,my);
    const joyFull=Math.hypot(S.joy.x,S.joy.y)>0.92;
    S.running=!!(S.keys.ShiftLeft||S.keys.ShiftRight||S.actionHeld||joyFull);
    S.moving=mLen>0.08;
    if(S.moving){
      const speed=S.running?RUN_SPEED:WALK_SPEED;
      const fx=-Math.sin(S.yaw),fy=Math.cos(S.yaw);   // 前（Blender）
      const rx=Math.cos(S.yaw),ry=Math.sin(S.yaw);    // 右（Blender）
      const s=speed*dt/Math.max(1,mLen);
      moveEntity(S.player,(fx*my+rx*mx)*s,(fy*my+ry*mx)*s,PLAYER_R);
      S.bob+=dt*(S.running?11:8);
    }
  }
  function applyCamera(){
    const cam=S.ctx&&S.ctx.camera;
    if(!cam)return;
    const bobY=S.moving?Math.sin(S.bob)*0.045:0;
    cam.position.set(S.player.x,EYE+bobY,-S.player.y);
    cam.rotation.order='YXZ';
    cam.rotation.y=S.yaw;cam.rotation.x=S.pitch;cam.rotation.z=0;
  }

  /* ----- 主更新（只在 active 時動作） ----- */
  function update(rawDt){
    if(!S.active)return;
    const dt=Math.min(Math.max(rawDt||0,0),0.05);
    if(S.phase==='paused')return;
    S.elapsed+=dt;
    if(S.toastT>0){
      S.toastT-=dt;
      if(S.toastT<=0&&S.ui)S.ui.toast.style.display='none';
    }
    if(S.phase==='playing'){
      updatePlayer(dt);
      if(isOrient){
        S.time+=dt;
        const st=STATIONS[S.station];
        if(st&&Math.hypot(st.x-S.player.x,st.y-S.player.y)<=st.r)openQuiz();
      }else{
        S.timeLeft-=dt;
        const sec=Math.ceil(S.timeLeft);
        if(sec!==S.lastTickSec){
          S.lastTickSec=sec;
          if(sec<=10&&sec>0)AudioSys.tick();
        }
        updateKids(dt);
        if(S.phase==='playing'&&S.timeLeft<=0){
          S.timeLeft=0;finishHide(false);
        }
      }
    }else if(S.phase==='quiz'){
      if(!S.answered)S.time+=dt; // 答題中計時照跑，答對後凍結到按下前往下一站
    }else if(!isOrient&&(S.phase==='ready'||S.phase==='done')){
      for(const kid of S.kids)syncKid(kid,dt); // 待機/結算時小朋友保持動畫
    }
    if(isOrient&&S.marker&&S.marker.grp.visible){
      const pulse=1+Math.sin(S.elapsed*4)*0.07;
      S.marker.ring.scale.set(pulse,pulse,1);
      S.marker.diamond.rotation.y=S.elapsed*2.2;
      S.marker.diamond.position.y=2.7+Math.sin(S.elapsed*2.6)*0.22;
      S.marker.pillar.material.opacity=0.26+Math.sin(S.elapsed*3)*0.08;
    }
    updateParticles(dt);
    applyCamera();
    updateFloaters(dt);
    if(S.phase==='playing'||S.phase==='quiz')updateHUD();
  }

  /* ----- 進入 / 離開 ----- */
  function enter(ctx){
    const other=MODES[isOrient?'hide':'orient'];
    if(other&&other.active)other.exit();
    if(S.active)exit();
    S.ctx=ctx;S.active=true;S.phase='ready';S.pausedFrom=null;
    S.savedBg=ctx.scene.background;S.savedFog=ctx.scene.fog;
    ctx.camera.fov=58;ctx.camera.updateProjectionMatrix();
    S.group=new THREE.Group();ctx.scene.add(S.group);
    buildParticles();
    if(isOrient)buildOrient3D();else buildHide3D();
    buildDOM();
    bindInput();
    reset();
    hidePanels();
    S.ui.startPanel.style.display='flex';
    setText(S.ui.startBest,isOrient?
      '最佳紀錄：'+(S.best!==null?fmtTime(S.best):'尚無，來創第一筆！'):
      '小朋友躲藏範圍：光華園、忠孝穿堂、風雨走廊與各大樓前。');
    updateHUD();
  }
  function exit(){
    if(!S.active&&!S.group&&!S.ui)return;
    S.active=false;S.phase='idle';
    S.keys={};S.joy.x=0;S.joy.y=0;S.actionHeld=false;
    for(const dispose of S.disposers)dispose();
    S.disposers=[];
    if(S.ui&&S.ui.root){
      if(S.ui.root.parentNode)S.ui.root.parentNode.removeChild(S.ui.root);
      else if(S.ui.root.remove)S.ui.root.remove();
    }
    S.ui=null;S.floaters=[];
    if(S.group){
      if(S.group.parent)S.group.parent.remove(S.group);
      const geos=new Set(),mats=new Set();
      S.group.traverse(o=>{
        if(o.geometry)geos.add(o.geometry);
        if(o.material)(Array.isArray(o.material)?o.material:[o.material])
          .forEach(m=>mats.add(m));
      });
      geos.forEach(g=>g.dispose());
      mats.forEach(m=>m.dispose());
      S.group=null;S.marker=null;S.doneRings=[];S.kids=[];S.particles=null;
    }
    if(S.ctx){
      if(S.ctx.camera&&Math.abs(S.ctx.camera.fov-58)>0.01){
        S.ctx.camera.fov=58;S.ctx.camera.updateProjectionMatrix();
      }
      if(S.ctx.scene){
        S.ctx.scene.background=S.savedBg;
        S.ctx.scene.fog=S.savedFog;
      }
    }
    S.ctx=null;
  }

  /* ----- debug 把手（headless 驗證用） ----- */
  const debug={
    state(){
      const base={mode:kind,active:S.active,phase:S.phase,
        player:{x:Math.round(S.player.x*10)/10,y:Math.round(S.player.y*10)/10,
          yaw:Math.round(S.yaw*1000)/1000}};
      if(isOrient){
        base.station=S.station;base.totalStations=STATIONS.length;
        base.stationName=STATIONS[S.station]?STATIONS[S.station].name:null;
        base.time=Math.round(S.time*10)/10;base.wrong=S.wrong;base.best=S.best;
      }else{
        base.caught=S.caught;base.remaining=10-S.caught;
        base.timeLeft=Math.round(S.timeLeft*10)/10;
        base.kids=S.kids.map(k=>({name:k.name,
          x:Math.round(k.x*10)/10,y:Math.round(k.y*10)/10,state:k.state}));
      }
      return base;
    },
    start(){return start();},
    forceWin(){
      if(!S.active)return false;
      hidePanels();
      if(isOrient){
        if(S.time<1)S.time=240;
        S.doneRings.forEach(m=>{m.visible=true;});
        finishOrient(false); // 不寫最佳紀錄，避免污染真實成績
      }else{
        S.kids.forEach(k=>{k.state='caught';k.ring.visible=true;syncKid(k,0);});
        S.caught=S.kids.length;
        finishHide(true);
      }
      return true;
    },
    forceLose(){
      if(!S.active)return false;
      hidePanels();
      if(isOrient){
        AudioSys.lose();
        showEnd('挑戰中止',
          '完成 '+S.station+' / 8 站，計時 '+fmtTime(S.time)+
          '（答錯 '+S.wrong+' 次）。\n再玩一次，挑戰完整路線！');
      }else{
        S.timeLeft=0;finishHide(false);
      }
      return true;
    },
    teleport(x,y){S.player.x=x;S.player.y=y;collide(S.player,PLAYER_R);applyCamera();},
    answer(i){answer(i);},
    catchNearest(){tryCatch();}
  };

  const api={enter:enter,exit:exit,update:update,debug:debug,
    get active(){return S.active;}};
  MODES[kind]=api;
  return api;
}

window.OrientMode=createMode('orient');
window.HideMode=createMode('hide');
})();
