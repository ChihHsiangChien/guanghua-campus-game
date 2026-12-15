'use strict';
/* 屋頂跑酷（ParkourMode）＋操場卡丁車（KartMode）。
   相容 vendor Three.js r147 全域 THREE。介面比照 fpv.js / musou.js：
   window.ParkourMode / window.KartMode 各 {enter(ctx),exit(),update(dt),active,debug}，
   ctx={scene,camera,renderer,getSegments,collideWorld,setMode}。
   座標：邏輯一律用 Blender (x東, y北, z高)，three=(x,z,-y)，輔助函數 B(x,y,z)。
   本檔自建 DOM HUD/面板（class 前綴 rc-），exit() 清 DOM/監聽/group 並 dispose，
   還原 camera fov 58 與場景背景/霧。 */
(function(){
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const TAU=Math.PI*2;
function wrapAngle(a){while(a>Math.PI)a-=TAU;while(a<-Math.PI)a+=TAU;return a;}
function lerpAngle(a,b,t){return a+wrapAngle(b-a)*clamp(t,0,1);}
const B=(x,y,z)=>new THREE.Vector3(x,z,-y);           // Blender -> three
const IS_TOUCH=!!(window.matchMedia&&matchMedia('(pointer:coarse)').matches);
function fmtTime(s){
  if(s==null||!isFinite(s))return '--:--.-';
  s=Math.max(0,s);const m=Math.floor(s/60),sec=s-m*60;
  return m+':'+(sec<10?'0':'')+sec.toFixed(1);
}
function lsGet(k){try{const v=localStorage.getItem(k);return v==null?null:JSON.parse(v);}catch(e){return null;}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v));}catch(e){}}

/* ---------- WebAudio 合成音效（低音量，首次互動啟動） ---------- */
const RcAudio={ctx:null,master:null,engOsc:null,engOsc2:null,engGain:null,
  init(){
    if(this.ctx){if(this.ctx.state==='suspended')this.ctx.resume();return true;}
    try{
      const AC=window.AudioContext||window.webkitAudioContext;if(!AC)return false;
      this.ctx=new AC();
      this.master=this.ctx.createGain();this.master.gain.value=0.32;
      this.master.connect(this.ctx.destination);
      return true;
    }catch(e){return false;}
  },
  tone(f0,f1,dur,type,vol,delay){
    if(!this.init())return;
    const t=this.ctx.currentTime+(delay||0);
    const o=this.ctx.createOscillator(),g=this.ctx.createGain();
    o.type=type||'sine';o.frequency.setValueAtTime(f0,t);
    o.frequency.exponentialRampToValueAtTime(Math.max(20,f1),t+dur);
    g.gain.setValueAtTime(vol||0.12,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.master);o.start(t);o.stop(t+dur+0.03);
  },
  noise(dur,vol,freq){
    if(!this.init())return;
    const t=this.ctx.currentTime,n=Math.floor(this.ctx.sampleRate*dur);
    const buf=this.ctx.createBuffer(1,n,this.ctx.sampleRate),ch=buf.getChannelData(0);
    for(let i=0;i<n;i++)ch[i]=(Math.random()*2-1)*(1-i/n);
    const src=this.ctx.createBufferSource();src.buffer=buf;
    const f=this.ctx.createBiquadFilter();f.type='lowpass';f.frequency.value=freq||900;
    const g=this.ctx.createGain();g.gain.value=vol||0.12;
    src.connect(f);f.connect(g);g.connect(this.master);src.start(t);
  },
  chime(){this.tone(880,880,0.22,'sine',0.10);this.tone(1318,1318,0.3,'sine',0.10,0.09);},
  fanfare(){[523,659,784,1046].forEach((f,i)=>this.tone(f,f,0.32,'triangle',0.12,i*0.13));},
  beep(go){this.tone(go?880:440,go?880:440,go?0.42:0.18,'square',0.07);},
  thud(){this.tone(130,48,0.18,'sine',0.20);this.noise(0.10,0.08,500);},
  jump(){this.tone(320,640,0.14,'sine',0.06);},
  bounce(){this.tone(240,900,0.22,'sine',0.10);},
  pickup(){this.tone(660,990,0.14,'triangle',0.10);this.tone(990,1320,0.16,'triangle',0.08,0.08);},
  slip(){this.tone(900,220,0.4,'sawtooth',0.06);},
  engineStart(){
    if(!this.init()||this.engOsc)return;
    const c=this.ctx;
    this.engGain=c.createGain();this.engGain.gain.value=0;
    const lp=c.createBiquadFilter();lp.type='lowpass';lp.frequency.value=1100;
    this.engGain.connect(lp);lp.connect(this.master);
    this.engOsc=c.createOscillator();this.engOsc.type='sawtooth';this.engOsc.frequency.value=60;
    const g1=c.createGain();g1.gain.value=0.55;
    this.engOsc.connect(g1);g1.connect(this.engGain);
    this.engOsc2=c.createOscillator();this.engOsc2.type='square';this.engOsc2.frequency.value=121;
    const g2=c.createGain();g2.gain.value=0.25;
    this.engOsc2.connect(g2);g2.connect(this.engGain);
    this.engOsc.start();this.engOsc2.start();
  },
  engineUpdate(speedRatio,throttle,on){
    if(!this.ctx||!this.engOsc)return;
    const t=this.ctx.currentTime,f=55+Math.abs(speedRatio)*165+(throttle>0?18:0);
    this.engOsc.frequency.setTargetAtTime(f,t,0.06);
    this.engOsc2.frequency.setTargetAtTime(f*2.02,t,0.06);
    this.engGain.gain.setTargetAtTime(on?0.035+Math.abs(speedRatio)*0.045:0,t,0.09);
  },
  engineStop(){
    if(!this.engOsc)return;
    try{this.engOsc.stop();this.engOsc2.stop();}catch(e){}
    try{this.engGain.disconnect();}catch(e){}
    this.engOsc=null;this.engOsc2=null;this.engGain=null;
  }
};

/* ---------- 共用樣式（注入一次） ---------- */
function injectStyle(){
  if(document.getElementById('rc-style'))return;
  const st=document.createElement('style');st.id='rc-style';
  st.textContent=
  '.rc-root{position:fixed;inset:0;z-index:20;pointer-events:none;color:#eef7ff;'+
    'font-family:"Noto Sans TC","PingFang TC","Microsoft JhengHei",sans-serif;user-select:none;-webkit-user-select:none}'+
  '.rc-hud{position:absolute;top:64px;display:flex;flex-direction:column;gap:6px}'+
  '.rc-hudL{left:calc(10px + env(safe-area-inset-left))}'+
  '.rc-hudR{right:calc(10px + env(safe-area-inset-right));align-items:flex-end;text-align:right}'+
  '.rc-card{background:rgba(10,24,38,.68);border:1px solid rgba(150,210,255,.35);border-radius:12px;'+
    'padding:8px 12px;backdrop-filter:blur(4px);min-width:132px}'+
  '.rc-big{font-size:30px;font-weight:900;line-height:1.05;color:#fff}'+
  '.rc-big small{font-size:13px;color:#a5d8ff;font-weight:700}'+
  '.rc-lab{font-size:12px;color:#a5d8ff;font-weight:700;letter-spacing:.08em}'+
  '.rc-sub{font-size:14px;font-weight:700}'+
  '.rc-next{display:flex;align-items:center;gap:8px}'+
  '.rc-arrow{width:0;height:0;border-left:9px solid transparent;border-right:9px solid transparent;'+
    'border-bottom:16px solid #ffc845;flex:none;transition:transform .08s linear}'+
  '.rc-barWrap{height:9px;background:rgba(255,255,255,.18);border-radius:5px;overflow:hidden;margin-top:4px}'+
  '.rc-bar{height:100%;width:0%;background:#38bdf8;border-radius:5px}'+
  '.rc-toast{position:absolute;left:50%;top:21%;transform:translateX(-50%);font-size:clamp(20px,4vw,32px);'+
    'font-weight:900;color:#ffc845;text-shadow:0 2px 10px rgba(0,0,0,.65);display:none;text-align:center;white-space:nowrap}'+
  '.rc-count{position:absolute;left:50%;top:34%;transform:translate(-50%,-50%);font-size:clamp(64px,14vw,128px);'+
    'font-weight:900;color:#fff;text-shadow:0 4px 24px rgba(0,0,0,.7);display:none}'+
  '.rc-help{position:absolute;left:50%;bottom:calc(8px + env(safe-area-inset-bottom));transform:translateX(-50%);'+
    'background:rgba(10,24,38,.55);border-radius:10px;padding:5px 12px;font-size:13px;white-space:nowrap}'+
  '.rc-panelWrap{position:absolute;inset:0;z-index:30;display:none;align-items:center;justify-content:center;'+
    'background:rgba(4,14,24,.45);pointer-events:auto;padding:14px;box-sizing:border-box}'+
  '.rc-panel{background:rgba(10,28,44,.94);border:1px solid rgba(150,210,255,.45);border-radius:18px;'+
    'max-width:560px;width:100%;max-height:88vh;overflow:auto;padding:22px 24px;box-sizing:border-box;'+
    'box-shadow:0 18px 50px rgba(0,0,0,.5)}'+
  '.rc-panel h2{margin:0 0 10px;font-size:28px;color:#fff}'+
  '.rc-panel p{margin:8px 0;line-height:1.65;font-size:15px;color:#dbeafe}'+
  '.rc-row{display:flex;gap:10px;flex-wrap:wrap;margin-top:16px}'+
  '.rc-btn{pointer-events:auto;cursor:pointer;border:1px solid rgba(150,210,255,.55);border-radius:12px;'+
    'background:rgba(14,64,102,.9);color:#fff;font-size:16px;font-weight:800;padding:11px 20px;font-family:inherit}'+
  '.rc-btn:hover{background:rgba(20,92,142,.95)}'+
  '.rc-btn.rc-main{background:#b45309;border-color:#fbbf24}'+
  '.rc-btn.rc-main:hover{background:#d97706}'+
  '.rc-pauseBtn{position:absolute;top:64px;left:50%;transform:translateX(-50%);pointer-events:auto;cursor:pointer;'+
    'border:1px solid rgba(150,210,255,.5);border-radius:10px;background:rgba(10,24,38,.68);color:#eef7ff;'+
    'font-size:14px;font-weight:800;padding:7px 14px;font-family:inherit}'+
  '.rc-joy{position:absolute;left:calc(18px + env(safe-area-inset-left));bottom:calc(26px + env(safe-area-inset-bottom));'+
    'width:124px;height:124px;border-radius:50%;background:rgba(255,255,255,.10);border:2px solid rgba(255,255,255,.35);'+
    'pointer-events:auto;touch-action:none;display:none}'+
  '.rc-knob{position:absolute;left:41px;top:41px;width:42px;height:42px;border-radius:50%;'+
    'background:rgba(255,255,255,.55);border:2px solid rgba(255,255,255,.8)}'+
  '.rc-touchBtns{position:absolute;right:calc(16px + env(safe-area-inset-right));'+
    'bottom:calc(22px + env(safe-area-inset-bottom));display:none;gap:10px;align-items:flex-end;pointer-events:none}'+
  '.rc-tbtn{pointer-events:auto;touch-action:none;width:66px;height:66px;border-radius:50%;cursor:pointer;'+
    'border:2px solid rgba(255,255,255,.55);background:rgba(14,64,102,.72);color:#fff;font-size:15px;'+
    'font-weight:900;font-family:inherit}'+
  '.rc-tbtn.rc-on{background:rgba(217,119,6,.9)}'+
  '.rc-tbtn.rc-big2{width:82px;height:82px;font-size:17px}'+
  '@media (max-width:760px){.rc-card{min-width:104px;padding:6px 9px}.rc-big{font-size:23px}'+
    '.rc-help{display:none}.rc-panel h2{font-size:23px}}';
  document.head.appendChild(st);
}

/* ---------- 輸入：監聽統一登記，exit 時全清 ---------- */
function createInput(){
  const inp={keys:new Set(),listeners:[],
    on(target,type,fn,opts){target.addEventListener(type,fn,opts);
      inp.listeners.push([target,type,fn,opts]);},
    down(){for(let i=0;i<arguments.length;i++)if(inp.keys.has(arguments[i]))return true;return false;},
    destroy(){inp.listeners.forEach(function(l){l[0].removeEventListener(l[1],l[2],l[3]);});
      inp.listeners.length=0;inp.keys.clear();}
  };
  return inp;
}
function bindKeys(inp,onKeyDown){
  inp.on(window,'keydown',function(e){
    if(['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].indexOf(e.code)>=0)e.preventDefault();
    if(!e.repeat){inp.keys.add(e.code);if(onKeyDown)onKeyDown(e.code);}
    else inp.keys.add(e.code);
  });
  inp.on(window,'keyup',function(e){inp.keys.delete(e.code);});
  inp.on(window,'blur',function(){inp.keys.clear();});
}
function bindDrag(inp,canvas,onDrag){
  let id=null,lx=0,ly=0;
  inp.on(canvas,'pointerdown',function(e){
    RcAudio.init();id=e.pointerId;lx=e.clientX;ly=e.clientY;
  });
  inp.on(window,'pointermove',function(e){
    if(e.pointerId!==id)return;
    onDrag(e.clientX-lx,e.clientY-ly);lx=e.clientX;ly=e.clientY;
  });
  const end=function(e){if(e.pointerId===id)id=null;};
  inp.on(window,'pointerup',end);
  inp.on(window,'pointercancel',end);
}

/* ---------- 共用 UI 骨架：HUD / 開始 / 暫停 / 結束面板 / 搖桿 / 觸控鈕 ---------- */
function createShell(inp,cfg){
  injectStyle();
  const root=document.createElement('div');root.className='rc-root';
  root.innerHTML=
    '<div class="rc-hud rc-hudL"></div>'+
    '<div class="rc-hud rc-hudR"></div>'+
    '<button class="rc-pauseBtn" type="button">暫停</button>'+
    '<div class="rc-toast"></div><div class="rc-count"></div>'+
    '<div class="rc-help"></div>'+
    '<div class="rc-joy"><div class="rc-knob"></div></div>'+
    '<div class="rc-touchBtns"></div>';
  const q=function(s){return root.querySelector(s);};
  const ui={root:root,hudL:q('.rc-hudL'),hudR:q('.rc-hudR'),toast:q('.rc-toast'),
    count:q('.rc-count'),help:q('.rc-help'),joyEl:q('.rc-joy'),knob:q('.rc-knob'),
    touchBtns:q('.rc-touchBtns'),pauseBtn:q('.rc-pauseBtn'),
    joy:{x:0,y:0,active:false},toastT:0};
  ui.help.textContent=cfg.help||'';
  function mkPanel(title,bodyHTML,buttons){
    const wrap=document.createElement('div');wrap.className='rc-panelWrap';
    const panel=document.createElement('div');panel.className='rc-panel';
    panel.innerHTML='<h2></h2><div class="rc-body"></div><div class="rc-row"></div>';
    panel.querySelector('h2').textContent=title;
    panel.querySelector('.rc-body').innerHTML=bodyHTML;
    const row=panel.querySelector('.rc-row');
    buttons.forEach(function(b){
      const btn=document.createElement('button');btn.type='button';
      btn.className='rc-btn'+(b.main?' rc-main':'');btn.textContent=b.label;
      btn.addEventListener('click',function(){RcAudio.init();b.fn();});
      row.appendChild(btn);
    });
    wrap.appendChild(panel);root.appendChild(wrap);
    return {wrap:wrap,title:panel.querySelector('h2'),body:panel.querySelector('.rc-body')};
  }
  ui.startPanel=mkPanel(cfg.title,cfg.startBody,[
    {label:cfg.startLabel||'開始',main:true,fn:cfg.onStart},
    {label:'回走入校園',fn:cfg.onLeave}]);
  ui.pausePanel=mkPanel(cfg.title+'・暫停','<p class="rc-pauseInfo"></p>',[
    {label:'繼續',main:true,fn:cfg.onResume},
    {label:'重新開始',fn:cfg.onRestart},
    {label:'離開・回走入',fn:cfg.onLeave}]);
  ui.pauseInfo=ui.pausePanel.body.querySelector('.rc-pauseInfo');
  ui.endPanel=mkPanel('完成','<p></p>',[
    {label:'再玩一次',main:true,fn:cfg.onAgain},
    {label:'回走入校園',fn:cfg.onLeave}]);
  ui.showPanel=function(which){
    ui.startPanel.wrap.style.display=which==='start'?'flex':'none';
    ui.pausePanel.wrap.style.display=which==='pause'?'flex':'none';
    ui.endPanel.wrap.style.display=which==='end'?'flex':'none';
  };
  ui.showToast=function(text,sec){
    ui.toast.textContent=text;ui.toast.style.display='block';ui.toastT=sec||1.8;
  };
  ui.tickToast=function(dt){
    if(ui.toastT>0){ui.toastT-=dt;if(ui.toastT<=0)ui.toast.style.display='none';}
  };
  ui.pauseBtn.addEventListener('click',function(){RcAudio.init();cfg.onPauseBtn();});
  /* 搖桿（手機） */
  let joyId=null;
  const joyMove=function(e){
    if(e.pointerId!==joyId)return;
    const r=ui.joyEl.getBoundingClientRect();
    let dx=(e.clientX-r.left-r.width/2)/44,dy=(e.clientY-r.top-r.height/2)/44;
    const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
    ui.joy.x=dx;ui.joy.y=dy;ui.joy.active=true;
    ui.knob.style.left=(41+dx*36)+'px';ui.knob.style.top=(41+dy*36)+'px';
  };
  inp.on(ui.joyEl,'pointerdown',function(e){
    RcAudio.init();joyId=e.pointerId;
    try{ui.joyEl.setPointerCapture(joyId);}catch(err){}
    joyMove(e);e.preventDefault();
  });
  inp.on(ui.joyEl,'pointermove',joyMove);
  const joyEnd=function(e){
    if(e.pointerId!==joyId)return;joyId=null;
    ui.joy.x=0;ui.joy.y=0;ui.joy.active=false;
    ui.knob.style.left='41px';ui.knob.style.top='41px';
  };
  inp.on(ui.joyEl,'pointerup',joyEnd);
  inp.on(ui.joyEl,'pointercancel',joyEnd);
  ui.addTouchButton=function(label,big,onDown,onUp){
    const b=document.createElement('button');b.type='button';
    b.className='rc-tbtn'+(big?' rc-big2':'');b.textContent=label;
    inp.on(b,'pointerdown',function(e){RcAudio.init();b.classList.add('rc-on');
      if(onDown)onDown();e.preventDefault();});
    const up=function(){b.classList.remove('rc-on');if(onUp)onUp();};
    inp.on(b,'pointerup',up);inp.on(b,'pointercancel',up);inp.on(b,'pointerleave',up);
    ui.touchBtns.appendChild(b);return b;
  };
  ui.setTouchVisible=function(v){
    ui.joyEl.style.display=v?'block':'none';
    ui.touchBtns.style.display=v?'flex':'none';
  };
  document.body.appendChild(root);
  return ui;
}
function hudCard(parent,label){
  const d=document.createElement('div');d.className='rc-card';
  d.innerHTML='<div class="rc-lab"></div><div class="rc-big"></div><div class="rc-sub"></div>';
  d.querySelector('.rc-lab').textContent=label;
  parent.appendChild(d);
  return {root:d,big:d.querySelector('.rc-big'),sub:d.querySelector('.rc-sub')};
}

/* ---------- 3D 共用小件 ---------- */
function disposeGroup(scene,group){
  if(!group)return;
  const geos=new Set(),mats=new Set();
  group.traverse(function(o){
    if(o.geometry)geos.add(o.geometry);
    if(o.material){(Array.isArray(o.material)?o.material:[o.material]).forEach(function(m){mats.add(m);});}
  });
  geos.forEach(function(g){g.dispose();});
  mats.forEach(function(m){if(m.map)m.map.dispose();m.dispose();});
  if(scene)scene.remove(group);
}
const MAT={
  ringNext:function(){return new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.95});},
  ringTodo:function(){return new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:0.45});},
  ringDone:function(){return new THREE.MeshBasicMaterial({color:0x4ade80,transparent:true,opacity:0.35});}
};
/* 光圈檢查點：垂直於路線方向的圓環＋光柱信標（只給下一個目標） */
function buildRing(radius){
  const g=new THREE.Group();
  const torus=new THREE.Mesh(new THREE.TorusGeometry(radius,Math.max(0.09,radius*0.05),10,44),MAT.ringTodo());
  g.add(torus);
  const disc=new THREE.Mesh(new THREE.CircleGeometry(radius*0.96,36),
    new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:0.08,
      side:THREE.DoubleSide,depthWrite:false}));
  g.add(disc);
  const beam=new THREE.Mesh(new THREE.CylinderGeometry(radius*0.32,radius*0.32,60,12,1,true),
    new THREE.MeshBasicMaterial({color:0xffc845,transparent:true,opacity:0.13,
      side:THREE.DoubleSide,depthWrite:false}));
  beam.position.y=30-radius;beam.visible=false;g.add(beam);
  g.userData={torus:torus,disc:disc,beam:beam};
  return g;
}
function setRingState(ring,state){ /* next | todo | done */
  const u=ring.userData;
  u.torus.material.dispose();
  u.torus.material=state==='next'?MAT.ringNext():state==='done'?MAT.ringDone():MAT.ringTodo();
  u.disc.material.color.set(state==='next'?0xffc845:state==='done'?0x4ade80:0x38bdf8);
  u.beam.visible=state==='next';
  ring.visible=state!=='done';
}
/* 池化粒子（Points，單一 draw call） */
function createParticles(group,max){
  max=max||360;
  const pos=new Float32Array(max*3),col=new Float32Array(max*3);
  const vel=new Float32Array(max*3),life=new Float32Array(max);
  for(let i=0;i<max;i++)pos[i*3+1]=-100;
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  const pts=new THREE.Points(geo,new THREE.PointsMaterial({size:0.32,vertexColors:true,
    transparent:true,opacity:0.95,depthWrite:false}));
  pts.frustumCulled=false;group.add(pts);
  let head=0;const tmpC=new THREE.Color();
  return {
    burst:function(p,color,count,speed,up){
      tmpC.set(color);
      for(let n=0;n<count;n++){
        const i=head;head=(head+1)%max;
        pos[i*3]=p.x;pos[i*3+1]=p.y;pos[i*3+2]=p.z;
        const a=Math.random()*TAU,r=(0.3+Math.random()*0.7)*(speed||4);
        vel[i*3]=Math.cos(a)*r;vel[i*3+2]=Math.sin(a)*r;
        vel[i*3+1]=(up==null?3.2:up)*(0.4+Math.random());
        col[i*3]=tmpC.r;col[i*3+1]=tmpC.g;col[i*3+2]=tmpC.b;
        life[i]=0.55+Math.random()*0.6;
      }
    },
    update:function(dt){
      let any=false;
      for(let i=0;i<max;i++){
        if(life[i]<=0)continue;any=true;life[i]-=dt;
        if(life[i]<=0){pos[i*3+1]=-100;continue;}
        vel[i*3+1]-=7.5*dt;
        pos[i*3]+=vel[i*3]*dt;pos[i*3+1]+=vel[i*3+1]*dt;pos[i*3+2]+=vel[i*3+2]*dt;
      }
      if(any){geo.attributes.position.needsUpdate=true;geo.attributes.color.needsUpdate=true;}
    }
  };
}
/* 圓-線段推擠（Blender XY）；ctx.collideWorld 缺席時用 getSegments 自行碰撞 */
function collideFallback(ctx,p,r){
  if(ctx&&ctx.collideWorld){
    const v=B(p.x,p.y,0),ox=v.x,oz=v.z;
    ctx.collideWorld(v,r);
    p.x=v.x;p.y=-v.z;
    return Math.hypot(v.x-ox,v.z-oz);
  }
  if(!ctx||!ctx.getSegments)return 0;
  const segs=ctx.getSegments()||[];let pushed=0;
  for(let iter=0;iter<2;iter++){
    for(let i=0;i<segs.length;i++){
      const s=segs[i];
      if(p.x<Math.min(s[0],s[2])-r||p.x>Math.max(s[0],s[2])+r||
         p.y<Math.min(s[1],s[3])-r||p.y>Math.max(s[1],s[3])+r)continue;
      const dx=s[2]-s[0],dy=s[3]-s[1],len2=dx*dx+dy*dy;
      let t=len2?((p.x-s[0])*dx+(p.y-s[1])*dy)/len2:0;t=clamp(t,0,1);
      const qx=s[0]+dx*t,qy=s[1]+dy*t;
      let ox=p.x-qx,oy=p.y-qy;const d2=ox*ox+oy*oy;
      if(d2<r*r){
        const d=Math.sqrt(d2);
        if(d>1e-6){p.x=qx+ox/d*r;p.y=qy+oy/d*r;pushed=Math.max(pushed,r-d);}
        else{const l=Math.sqrt(len2)||1;p.x=qx-dy/l*r;p.y=qy+dx/l*r;pushed=r;}
      }
    }
  }
  return pushed;
}
function pointInPoly(x,y,poly){
  let inside=false;
  for(let i=0,j=poly.length-1;i<poly.length;j=i++){
    const xi=poly[i][0],yi=poly[i][1],xj=poly[j][0],yj=poly[j][1];
    if(((yi>y)!==(yj>y))&&(x<(xj-xi)*(y-yi)/(yj-yi)+xi))inside=!inside;
  }
  return inside;
}
function distToSeg(x,y,s){
  const dx=s[2]-s[0],dy=s[3]-s[1],len2=dx*dx+dy*dy;
  let t=len2?((x-s[0])*dx+(y-s[1])*dy)/len2:0;t=clamp(t,0,1);
  return Math.hypot(x-(s[0]+dx*t),y-(s[1]+dy*t));
}

/* =====================================================================
   模式 1：屋頂跑酷 ParkourMode
   路線：風雨走廊棚頂 → 忠孝樓頂 → 仁愛樓頂 → 和平折版屋頂 → 體育館屋頂
         → 綜合大樓屋頂終點，中間以程序平台鏈（含移動平台、跳板）銜接。
   ===================================================================== */
const PK_CP=[
  {name:'風雨走廊棚頂',x:14,y:-46,z:3.25},
  {name:'忠孝樓頂',x:-4,y:4,z:11},
  {name:'仁愛樓頂',x:-44,y:47,z:11},
  {name:'和平樓折版屋頂',x:-82,y:20,z:12},
  {name:'體育館屋頂',x:-59,y:72,z:12},
  {name:'綜合大樓屋頂・終點',x:34,y:6,z:27}
];
const PK_SPAWN={x:27,y:-55,z:3.25};
/* 屋頂平面高度表（Blender XY 多邊形＋高度）；風雨走廊為膠囊形棚頂 */
const PK_ROOFS=[
  {name:'忠孝樓',h:11,poly:[[-1.4,16.4],[8.3,5.8],[-9.9,-11],[-19.5,-0.3]]},
  {name:'仁愛樓',h:11,poly:[[-69.2,19.9],[-32.3,54],[-20.4,64.8],[-32.7,67],[-75.9,27.2]]},
  {name:'和平樓',h:12,poly:[[-89.8,13],[-45.7,-34.4],[-38.2,-27.4],[-76.5,13.8],[-82.1,20],[-85.1,23.3],[-97.4,36.6],[-99.3,42.2],[-106.6,30.9]]},
  {name:'體育館',h:12,poly:[[-64.4,56.2],[-51.7,67.5],[-41.4,77.2],[-42.3,86.1],[-48.9,93.8],[-56.9,86.7],[-68.9,75.9],[-76.1,60.4],[-70.4,55.5]]},
  {name:'綜合大樓',h:27,poly:[[5.2,0.2],[27.5,-22.6],[62.3,11.6],[41.1,32.3]]},
  {name:'志學樓',h:15,poly:[[119.4,-13.7],[71.7,-70.6],[78.9,-76.1],[84.4,-80.4],[135.2,-18.6],[122.2,-10.5]]},
  {name:'圖書館',h:11,poly:[[-32.3,54],[-21.6,42.2],[-9.7,53.1],[-20.4,64.8]]},
  {name:'信義樓',h:10,poly:[[-38,84],[-22.7,67.3],[-9.7,53.1],[12.4,29.7],[21.4,37.9],[-29.7,92]]},
  {name:'專科教室大樓',h:11,poly:[[-95.7,38],[-74.5,56.4],[-81.7,64.7],[-102.9,45.8],[-99.3,42.2]]},
  {name:'悅學樓',h:17,poly:[[-129.2,23.1],[-100.2,-7.7],[-90.9,0.8],[-87.8,3.5],[-116.4,34.9]]}
];
const PK_CORRIDOR={seg:[38,-66,2,-36],r:4.6,h:3.25};

function buildRunner(){
  const g=new THREE.Group();
  const skin=new THREE.MeshStandardMaterial({color:0xf2c49b,roughness:0.7});
  const shirt=new THREE.MeshStandardMaterial({color:0xdc2626,roughness:0.6});
  const pants=new THREE.MeshStandardMaterial({color:0x1e3a8a,roughness:0.65});
  const shoe=new THREE.MeshStandardMaterial({color:0xf8fafc,roughness:0.5});
  const capM=new THREE.MeshStandardMaterial({color:0xf59e0b,roughness:0.55});
  const torso=new THREE.Mesh(new THREE.BoxGeometry(0.46,0.62,0.26),shirt);
  torso.position.y=1.12;g.add(torso);
  const stripe=new THREE.Mesh(new THREE.BoxGeometry(0.48,0.12,0.28),
    new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.6}));
  stripe.position.y=1.22;g.add(stripe);
  const head=new THREE.Mesh(new THREE.SphereGeometry(0.21,16,12),skin);
  head.position.y=1.66;g.add(head);
  const cap=new THREE.Mesh(new THREE.SphereGeometry(0.225,16,8,0,TAU,0,Math.PI*0.45),capM);
  cap.position.y=1.70;g.add(cap);
  const brim=new THREE.Mesh(new THREE.BoxGeometry(0.3,0.04,0.24),capM);
  brim.position.set(0,1.74,-0.26);g.add(brim);            // 帽簷朝 -z（前方）
  function limb(x,y,len,mat,r){
    const pivot=new THREE.Group();pivot.position.set(x,y,0);
    const m=new THREE.Mesh(new THREE.CylinderGeometry(r,r*0.85,len,8),mat);
    m.position.y=-len/2;pivot.add(m);g.add(pivot);return pivot;
  }
  const armL=limb(-0.32,1.36,0.58,skin,0.075),armR=limb(0.32,1.36,0.58,skin,0.075);
  const legL=limb(-0.14,0.84,0.8,pants,0.095),legR=limb(0.14,0.84,0.8,pants,0.095);
  [legL,legR].forEach(function(leg){
    const s=new THREE.Mesh(new THREE.BoxGeometry(0.15,0.09,0.3),shoe);
    s.position.set(0,-0.82,-0.06);leg.add(s);
  });
  const shadow=new THREE.Mesh(new THREE.CircleGeometry(0.42,20),
    new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.28,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=0.03;g.add(shadow);
  g.userData={armL:armL,armR:armR,legL:legL,legR:legR,torso:torso,head:head};
  return g;
}

const ParkourMode=(function(){
  let active=false,ctx=null,scene=null,camera=null,group=null,ui=null,inp=null;
  let savedBg=null,savedFog=null,particles=null,runner=null,rings=[];
  let platforms=[],movingPlats=[],pads=[];
  let phase='idle',paused=false,elapsed=0;
  let cpIndex=0,time=0,falls=0,best=lsGet('guanghuaParkourBest');
  let camYaw=0,camPitch=0.32,runPhase=0,celebrateT=0;
  const P={x:PK_SPAWN.x,y:PK_SPAWN.y,z:PK_SPAWN.z,vx:0,vy:0,vz:0,
    heading:0,grounded:true,coyote:0,jumpBuf:0,standing:null,respawnGuard:0};
  let hudTime=null,hudCp=null,hudNext=null,hudArrow=null;

  function roofHeightAt(x,y){
    let h=-1;
    if(distToSeg(x,y,PK_CORRIDOR.seg)<=PK_CORRIDOR.r)h=Math.max(h,PK_CORRIDOR.h);
    for(let i=0;i<PK_ROOFS.length;i++)
      if(pointInPoly(x,y,PK_ROOFS[i].poly))h=Math.max(h,PK_ROOFS[i].h);
    return h;
  }
  /* 支撐面高度：平台 AABB＋屋頂平面＋地面 0；只取不高於 maxTop 的最高面 */
  function supportAt(x,y,maxTop){
    let bestSup=0,stand=null;
    const rh=roofHeightAt(x,y);
    if(rh>bestSup&&rh<=maxTop)bestSup=rh;
    for(let i=0;i<platforms.length;i++){
      const p=platforms[i];
      if(Math.abs(x-p.x)<=p.hw+0.28&&Math.abs(y-p.y)<=p.hd+0.28&&
         p.top>bestSup&&p.top<=maxTop){bestSup=p.top;stand=p;}
    }
    return {h:bestSup,plat:stand};
  }
  function buildPlatforms(){
    platforms=[];movingPlats=[];pads=[];
    /* 綜合大樓段先繞北側中繼點爬升，避免平台埋進建築量體 */
    const anchors=[PK_SPAWN].concat(PK_CP.slice(0,5),
      [{x:-16,y:52,z:19},{x:16,y:40,z:24.5},PK_CP[5]]);
    /* 每個檢查點加落點平台，保證重生/站立支撐（屋頂多邊形邊緣亦然） */
    PK_CP.forEach(function(cp){
      platforms.push({x:cp.x,y:cp.y,baseX:cp.x,baseY:cp.y,baseTop:cp.z,
        hw:2.6,hd:2.6,top:cp.z,moving:false,axis:'x',amp:0,phase:0,
        dx:0,dy:0,dtop:0,mesh:null,pad:false});
    });
    for(let leg=1;leg<anchors.length;leg++){
      const A=anchors[leg-1],B=anchors[leg];
      const D=Math.hypot(B.x-A.x,B.y-A.y);
      const n=Math.max(1,Math.round(D/5.8));
      const px=-(B.y-A.y)/D,py=(B.x-A.x)/D;               // 垂直方向
      for(let k=1;k<n;k++){
        const t=k/n;
        const sway=Math.sin(t*Math.PI*2+leg*1.7)*1.7;
        const x=lerp(A.x,B.x,t)+px*sway,y=lerp(A.y,B.y,t)+py*sway;
        const tt=B.z>A.z?Math.pow(t,0.8):t;               // 爬升段提早拉高
        const top=lerp(A.z,B.z,tt)+Math.sin(t*Math.PI)*0.8;
        const rh=roofHeightAt(x,y);
        if(rh>=top-1.3&&rh<=top+0.9)continue;             // 屋頂高度接近，可直接跑
        const isMoving=(leg===3&&k===Math.floor(n/2))||(leg===7&&k===Math.floor(n/2));
        const plat={x:x,y:y,baseX:x,baseY:y,baseTop:top,hw:1.9,hd:1.9,top:top,
          moving:isMoving,axis:(leg===7?'y':'x'),amp:leg===7?1.25:2.3,
          phase:leg*1.3,dx:0,dy:0,dtop:0,mesh:null,pad:false};
        if((leg===2&&k===Math.floor(n*0.45))||(leg===6&&k===Math.floor(n*0.5))||
           (leg===8&&k===Math.floor(n*0.4)))
          plat.pad=true;
        platforms.push(plat);
        if(isMoving)movingPlats.push(plat);
        if(plat.pad)pads.push(plat);
      }
    }
    /* 靜態平台 InstancedMesh（本體＋亮色頂板，2 draw calls） */
    const statik=platforms.filter(function(p){return !p.moving;});
    const boxGeo=new THREE.BoxGeometry(1,1,1);
    const body=new THREE.InstancedMesh(boxGeo,
      new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.65}),Math.max(1,statik.length));
    const topPlate=new THREE.InstancedMesh(boxGeo,
      new THREE.MeshStandardMaterial({color:0xffffff,roughness:0.45,emissive:0x222222}),
      Math.max(1,statik.length));
    const m4=new THREE.Matrix4(),q=new THREE.Quaternion(),sc=new THREE.Vector3(),pv=new THREE.Vector3();
    const col=new THREE.Color();
    const palette=[0x2563eb,0x0891b2,0x7c3aed,0xdb2777,0xea580c];
    statik.forEach(function(p,i){
      sc.set(p.hw*2,0.55,p.hd*2);pv.copy(B(p.x,p.y,p.top-0.28));
      m4.compose(pv,q,sc);body.setMatrixAt(i,m4);
      col.set(palette[i%palette.length]);body.setColorAt(i,col);
      sc.set(p.hw*2+0.16,0.14,p.hd*2+0.16);pv.copy(B(p.x,p.y,p.top-0.07));
      m4.compose(pv,q,sc);topPlate.setMatrixAt(i,m4);
      col.set(0xf8fafc);topPlate.setColorAt(i,col);
    });
    body.count=statik.length;topPlate.count=statik.length;
    group.add(body);group.add(topPlate);
    /* 移動平台：獨立 mesh（金色，方便辨認） */
    movingPlats.forEach(function(p){
      const mesh=new THREE.Group();
      const b=new THREE.Mesh(new THREE.BoxGeometry(p.hw*2,0.55,p.hd*2),
        new THREE.MeshStandardMaterial({color:0xd97706,roughness:0.5,emissive:0x3a2000}));
      b.position.y=-0.28;mesh.add(b);
      const t=new THREE.Mesh(new THREE.BoxGeometry(p.hw*2+0.16,0.14,p.hd*2+0.16),
        new THREE.MeshStandardMaterial({color:0xfde68a,roughness:0.4}));
      t.position.y=-0.07;mesh.add(t);
      mesh.position.copy(B(p.x,p.y,p.top));
      group.add(mesh);p.mesh=mesh;
    });
    /* 跳板：青色圓盤＋彈簧柱 */
    pads.forEach(function(p){
      const padG=new THREE.Group();
      const disc=new THREE.Mesh(new THREE.CylinderGeometry(0.95,1.05,0.22,20),
        new THREE.MeshStandardMaterial({color:0x06b6d4,roughness:0.35,emissive:0x064e63}));
      disc.position.y=0.11;padG.add(disc);
      const ringM=new THREE.Mesh(new THREE.TorusGeometry(0.7,0.07,8,24),
        new THREE.MeshBasicMaterial({color:0xa5f3fc}));
      ringM.rotation.x=Math.PI/2;ringM.position.y=0.24;padG.add(ringM);
      padG.position.copy(B(p.x,p.y,p.top));
      group.add(padG);p.padMesh=padG;
    });
  }
  function buildRings(){
    rings=PK_CP.map(function(cp,i){
      const prev=i===0?PK_SPAWN:PK_CP[i-1];
      const ring=buildRing(2.6);
      ring.position.copy(B(cp.x,cp.y,cp.z+1.7));
      const dir=B(cp.x,cp.y,cp.z).sub(B(prev.x,prev.y,prev.z)).normalize();
      ring.lookAt(ring.position.clone().add(dir));
      group.add(ring);return ring;
    });
  }
  function refreshRings(){
    rings.forEach(function(r,i){
      setRingState(r,i<cpIndex?'done':i===cpIndex?'next':'todo');
    });
  }
  function respawnAt(idx,penalty){
    const at=idx<0?PK_SPAWN:PK_CP[idx];
    const next=PK_CP[Math.min(idx+1,PK_CP.length-1)];
    P.x=at.x;P.y=at.y;P.z=at.z;P.vx=0;P.vy=0;P.vz=0;
    P.heading=Math.atan2(next.y-at.y,next.x-at.x);
    P.grounded=true;P.standing=null;P.respawnGuard=0.6;
    camYaw=Math.atan2(-Math.cos(P.heading),Math.sin(P.heading))+Math.PI;
    /* camYaw 定義見 updateCamera：鏡頭在跑者後方 */
    camYaw=P.heading+Math.PI;camPitch=0.34;
    if(penalty){falls++;time+=5;ui.showToast('掉落地面・加 5 秒，回到檢查點',2.0);RcAudio.thud();}
    syncRunner(0);
  }
  function resetRun(){
    cpIndex=0;time=0;falls=0;celebrateT=0;
    respawnAt(-1,false);refreshRings();updateHUD();
  }
  function startRun(){
    resetRun();phase='playing';paused=false;
    ui.showPanel(null);ui.showToast('出發！依序穿過金色光圈',1.8);
    RcAudio.beep(true);
  }
  function finishRun(won){
    phase='finished';paused=false;celebrateT=0;
    let bestText='';
    if(won){
      if(best==null||time<best){best=Math.round(time*10)/10;
        lsSet('guanghuaParkourBest',best);bestText='（新最佳紀錄！）';}
      RcAudio.fanfare();
      particles.burst(B(P.x,P.y,P.z+2),0xffc845,90,6,6);
      particles.burst(B(P.x,P.y,P.z+2),0x4ade80,60,5,5);
    }else RcAudio.tone(392,262,0.5,'triangle',0.10);
    const grade=!won?'—':time<=150?'S':time<=210?'A':time<=300?'B':'C';
    ui.endPanel.title.textContent=won?'登頂成功！':'挑戰結束';
    ui.endPanel.body.innerHTML='<p>'+(won?'你一路跑過六處屋頂，站上綜合大樓屋頂。':'這次先到這裡，調整路線再試一次。')+
      '<br>完成時間 <b>'+fmtTime(time)+'</b>'+bestText+
      '<br>檢查點 '+cpIndex+' / '+PK_CP.length+'　掉落 '+falls+' 次'+
      (won?'　評級 <b style="font-size:26px;color:#ffc845">'+grade+'</b>':'')+
      (best!=null?'<br>最佳時間 '+fmtTime(best):'')+'</p>';
    ui.showPanel('end');updateHUD();
  }
  function setPaused(v){
    if(phase!=='playing'&&v)return;
    paused=v;
    if(v){
      ui.pauseInfo.textContent='進度 '+cpIndex+' / '+PK_CP.length+'　時間 '+fmtTime(time)+'　掉落 '+falls+' 次';
      ui.showPanel('pause');
    }else ui.showPanel(null);
  }
  function leave(){const sm=ctx&&ctx.setMode;exit();if(sm)sm('walk');}
  function updateHUD(){
    if(!ui)return;
    hudTime.big.innerHTML=fmtTime(time)+(best!=null?' <small>最佳 '+fmtTime(best)+'</small>':'');
    hudTime.sub.textContent='掉落 '+falls+' 次（每次 +5 秒）';
    hudCp.big.innerHTML=cpIndex+' <small>/ '+PK_CP.length+'</small>';
    if(cpIndex<PK_CP.length){
      const cp=PK_CP[cpIndex];
      const d=Math.hypot(cp.x-P.x,cp.y-P.y);
      hudNext.sub.textContent='下一個：'+cp.name+'（'+Math.round(d)+' m）';
      const targetA=Math.atan2(cp.y-P.y,cp.x-P.x);
      const rel=wrapAngle(targetA-P.heading);
      hudArrow.style.transform='rotate('+(-rel*180/Math.PI)+'deg)';
    }else hudNext.sub.textContent='全部檢查點完成';
  }
  function syncRunner(dt){
    if(!runner)return;
    runner.position.copy(B(P.x,P.y,P.z));
    /* 模型前方 -z；Blender heading 角 a -> three yaw=atan2(-cos a, sin a) */
    runner.rotation.y=Math.atan2(-Math.cos(P.heading),Math.sin(P.heading));
    const speed=Math.hypot(P.vx,P.vy);
    const u=runner.userData;
    if(phase==='finished'&&cpIndex>=PK_CP.length){
      const bounce=Math.abs(Math.sin(celebrateT*6))*0.35;
      runner.position.y+=bounce;
      u.armL.rotation.x=Math.PI*0.92;u.armR.rotation.x=Math.PI*0.92;
      u.legL.rotation.x=0.25;u.legR.rotation.x=-0.25;
    }else if(!P.grounded){
      u.armL.rotation.x=-2.4;u.armR.rotation.x=-0.7;
      u.legL.rotation.x=-0.85;u.legR.rotation.x=0.55;
    }else if(speed>0.6){
      runPhase+=dt*(4.5+speed*1.25);
      const s=Math.sin(runPhase),amp=clamp(0.45+speed*0.055,0.45,0.95);
      u.legL.rotation.x=s*amp;u.legR.rotation.x=-s*amp;
      u.armL.rotation.x=-s*amp*0.85;u.armR.rotation.x=s*amp*0.85;
      runner.position.y+=Math.abs(Math.cos(runPhase))*0.07;
    }else{
      const idle=Math.sin(elapsed*2.2)*0.06;
      u.armL.rotation.x=idle;u.armR.rotation.x=-idle;
      u.legL.rotation.x=0;u.legR.rotation.x=0;
    }
    runner.rotation.x=clamp(speed*0.012,0,0.14);           // 前傾
  }
  function updateCamera(dt){
    /* camYaw：鏡頭相對跑者的方位角（Blender 平面），鏡頭在 camYaw 方向、看向跑者 */
    const dist=9.5;
    const cx=P.x+Math.cos(camYaw)*Math.cos(camPitch)*dist;
    const cy=P.y+Math.sin(camYaw)*Math.cos(camPitch)*dist;
    const cz=P.z+1.6+Math.sin(camPitch)*dist;
    const target=B(cx,cy,Math.max(cz,P.z+1.2));
    if(dt>0)camera.position.lerp(target,1-Math.exp(-dt*7));
    else camera.position.copy(target);
    camera.lookAt(B(P.x,P.y,P.z+1.55));
    const speed=Math.hypot(P.vx,P.vy);
    const wantFov=58+clamp((speed-7)*1.1,0,7);
    if(Math.abs(camera.fov-wantFov)>0.05){camera.fov=lerp(camera.fov,wantFov,0.12);
      camera.updateProjectionMatrix();}
  }
  function stepPhysics(dt){
    /* 移動平台先動，站上去的玩家被帶著走 */
    movingPlats.forEach(function(p){
      const s=Math.sin(elapsed*1.45+p.phase);
      const nx=p.axis==='x'?p.baseX+s*p.amp:p.baseX;
      const ny=p.axis==='x'?p.baseY:p.baseY;              // y 軸移動改高度
      const ntop=p.axis==='y'?p.baseTop+s*p.amp:p.baseTop;
      p.dx=nx-p.x;p.dy=ny-p.y;p.dtop=ntop-p.top;
      p.x=nx;p.y=ny;p.top=ntop;
      if(p.mesh)p.mesh.position.copy(B(p.x,p.y,p.top));
      if(P.standing===p&&P.grounded){P.x+=p.dx;P.y+=p.dy;P.z=p.top;}
    });
    /* 輸入方向（相對鏡頭）：W 朝鏡頭前方 */
    let ix=0,iy=0;
    if(inp.down('KeyW','ArrowUp'))iy+=1;
    if(inp.down('KeyS','ArrowDown'))iy-=1;
    if(inp.down('KeyA','ArrowLeft'))ix-=1;
    if(inp.down('KeyD','ArrowRight'))ix+=1;
    if(ui.joy.active){ix+=ui.joy.x;iy+=-ui.joy.y;}
    const im=Math.hypot(ix,iy);if(im>1){ix/=im;iy/=im;}
    const fwdA=camYaw+Math.PI;                            // 鏡頭看向
    const fx=Math.cos(fwdA),fy=Math.sin(fwdA);
    const rx=fy,ry=-fx;                                   // 右方
    const wishX=fx*iy+rx*ix,wishY=fy*iy+ry*ix;
    const sprint=inp.down('ShiftLeft','ShiftRight')||touchSprint;
    const maxSpeed=sprint?10.2:6.6;
    const accel=P.grounded?42:17;                         // 空中控制較弱但可修正
    P.vx+=wishX*accel*dt;P.vy+=wishY*accel*dt;
    const hs=Math.hypot(P.vx,P.vy);
    if(P.grounded&&im<0.05){                              // 地面摩擦停下
      const f=Math.max(0,1-dt*9);P.vx*=f;P.vy*=f;
    }else if(hs>maxSpeed){
      const over=hs-maxSpeed,cut=P.grounded?Math.min(over,26*dt):Math.min(over,3.5*dt);
      const k=(hs-cut)/hs;P.vx*=k;P.vy*=k;
    }
    if(im>0.08)P.heading=lerpAngle(P.heading,Math.atan2(wishY,wishX),dt*11);
    /* 跳躍（coyote＋buffer） */
    if(P.grounded)P.coyote=0.13;else P.coyote-=dt;
    P.jumpBuf-=dt;
    if(P.jumpBuf>0&&(P.grounded||P.coyote>0)){
      P.vz=9.9;P.grounded=false;P.coyote=0;P.jumpBuf=0;P.standing=null;
      RcAudio.jump();
      particles.burst(B(P.x,P.y,P.z+0.15),0xffffff,10,1.6,0.8);
    }
    const prevZ=P.z;
    P.x+=P.vx*dt;P.y+=P.vy*dt;
    if(P.z<1.1){const p={x:P.x,y:P.y};collideFallback(ctx,p,0.42);P.x=p.x;P.y=p.y;}
    if(P.grounded){
      const sup=supportAt(P.x,P.y,P.z+0.55);
      if(sup.h>=P.z-0.65){P.z=sup.h;P.vz=0;P.standing=sup.plat;}
      else{P.grounded=false;P.standing=null;P.vz=0;}
    }
    if(!P.grounded){
      P.vz-=24*dt;P.z+=P.vz*dt;
      if(P.vz<=0){
        const sup=supportAt(P.x,P.y,prevZ+0.32);
        if(P.z<=sup.h){
          P.z=sup.h;P.grounded=true;P.standing=sup.plat;
          if(P.vz<-7)particles.burst(B(P.x,P.y,P.z+0.12),0xdbeafe,12,2.2,1);
          P.vz=0;
        }
      }
    }
    /* 跳板 */
    if(P.grounded&&P.standing&&P.standing.pad){
      P.vz=14.6;P.grounded=false;P.standing=null;
      RcAudio.bounce();ui.showToast('跳板！',0.8);
      particles.burst(B(P.x,P.y,P.z+0.3),0x22d3ee,26,3.4,3.6);
    }
    /* 掉落地面：扣 5 秒回最近檢查點 */
    if(P.respawnGuard>0)P.respawnGuard-=dt;
    if(phase==='playing'&&P.grounded&&P.z<=0.05&&P.respawnGuard<=0){
      respawnAt(cpIndex-1,true);
      return;
    }
    /* 檢查點 */
    if(phase==='playing'&&cpIndex<PK_CP.length){
      const cp=PK_CP[cpIndex];
      if(Math.hypot(cp.x-P.x,cp.y-P.y)<3.1&&Math.abs(P.z-cp.z)<3.6){
        cpIndex++;RcAudio.chime();
        particles.burst(B(cp.x,cp.y,cp.z+1.7),0xffc845,44,4.6,3.4);
        if(cpIndex>=PK_CP.length){refreshRings();finishRun(true);return;}
        ui.showToast('檢查點 '+cpIndex+' / '+PK_CP.length+'・'+cp.name,1.7);
        refreshRings();
      }
    }
  }
  let touchSprint=false;
  function enter(c){
    if(active)exit();
    if(window.KartMode&&window.KartMode.active)window.KartMode.exit();
    ctx=c;scene=c.scene;camera=c.camera;active=true;paused=false;elapsed=0;
    savedBg=scene.background;savedFog=scene.fog;
    scene.background=new THREE.Color(0x8fc3e8);
    scene.fog=new THREE.Fog(0x8fc3e8,300,1000);
    camera.fov=58;camera.updateProjectionMatrix();
    group=new THREE.Group();scene.add(group);
    buildPlatforms();buildRings();
    runner=buildRunner();group.add(runner);
    particles=createParticles(group,360);
    inp=createInput();
    ui=createShell(inp,{
      title:'屋頂跑酷',
      help:'WASD 移動・Shift 奔跑・空白鍵跳躍・拖曳轉鏡頭・Esc/P 暫停',
      startLabel:'開始跑酷',
      startBody:'<p>從<b>風雨走廊棚頂</b>出發，踩著平台一路跑過<b>忠孝樓頂 → 仁愛樓頂 → '+
        '和平樓折版屋頂 → 體育館屋頂</b>，最後登上<b>綜合大樓屋頂</b>。金色光圈是下一個檢查點，'+
        '金色平台會移動，青色跳板可以彈高。</p>'+
        '<p><b>桌面：</b>WASD／方向鍵移動（相對鏡頭）、Shift 奔跑、空白鍵跳躍、滑鼠拖曳轉鏡頭、Esc／P 暫停。</p>'+
        '<p><b>手機：</b>左搖桿移動、右下「跳」跳躍、「跑」切換奔跑，拖曳畫面轉鏡頭。</p>'+
        '<p>掉到地面會<b>加 5 秒</b>並回到最近的檢查點。'+
        (best!=null?'目前最佳時間 <b>'+fmtTime(best)+'</b>。':'')+'</p>',
      onStart:startRun,onResume:function(){setPaused(false);},
      onRestart:function(){paused=false;startRun();},
      onAgain:startRun,onLeave:leave,
      onPauseBtn:function(){if(phase==='playing')setPaused(!paused);}
    });
    hudTime=hudCard(ui.hudL,'時間');
    hudCp=hudCard(ui.hudR,'檢查點');
    hudNext=hudCard(ui.hudL,'目標');
    hudNext.big.innerHTML='<span class="rc-next"><span class="rc-arrow"></span><span>跟著金色光圈</span></span>';
    hudArrow=hudNext.big.querySelector('.rc-arrow');
    const sprintBtn=ui.addTouchButton('跑：關',false,function(){touchSprint=!touchSprint;
      sprintBtn.textContent=touchSprint?'跑：開':'跑：關';},null);
    ui.addTouchButton('跳',true,function(){P.jumpBuf=0.14;},null);
    ui.setTouchVisible(IS_TOUCH);
    bindKeys(inp,function(code){
      RcAudio.init();
      if(code==='Escape'||code==='KeyP'){if(phase==='playing')setPaused(!paused);}
      if(code==='Space')P.jumpBuf=0.14;
    });
    bindDrag(inp,c.renderer.domElement,function(dx,dy){
      camYaw-=dx*0.0052;camPitch=clamp(camPitch+dy*0.004,0.06,1.15);
    });
    phase='ready';resetRun();ui.showPanel('start');
    updateCamera(0);
  }
  function exit(){
    if(!active)return;
    active=false;phase='idle';paused=false;touchSprint=false;
    if(inp)inp.destroy();inp=null;
    if(ui&&ui.root)ui.root.remove();ui=null;
    disposeGroup(scene,group);group=null;runner=null;rings=[];platforms=[];
    movingPlats=[];pads=[];particles=null;
    if(scene){scene.background=savedBg;scene.fog=savedFog;}
    if(camera){camera.fov=58;camera.updateProjectionMatrix();}
    ctx=null;
  }
  function update(rawDt){
    if(!active)return;
    const dt=clamp(rawDt||0,0,0.05);
    if(paused)return;
    elapsed+=dt;
    if(ui)ui.tickToast(dt);
    if(phase==='playing'){time+=dt;stepPhysics(dt);}
    else if(phase==='ready'){
      /* 待機：鏡頭緩慢環繞跑者 */
      camYaw+=dt*0.16;
      movingPlats.forEach(function(p){
        const s=Math.sin(elapsed*1.45+p.phase);
        p.x=p.axis==='x'?p.baseX+s*p.amp:p.baseX;
        p.top=p.axis==='y'?p.baseTop+s*p.amp:p.baseTop;
        if(p.mesh)p.mesh.position.copy(B(p.x,p.y,p.top));
      });
    }
    else if(phase==='finished'){celebrateT+=dt;camYaw+=dt*0.35;}
    rings.forEach(function(r,i){
      if(!r.visible)return;
      const s=i===cpIndex&&phase==='playing'?1+Math.sin(elapsed*4.5)*0.06:1;
      r.scale.setScalar(s);
      r.userData.torus.rotation.z+=dt*0.9;
    });
    pads.forEach(function(p,i){
      if(p.padMesh)p.padMesh.scale.y=1+Math.sin(elapsed*5+i)*0.12;
    });
    if(particles)particles.update(dt);
    syncRunner(dt);
    updateCamera(dt);
    if(phase==='playing')updateHUD();
  }
  return {
    enter:enter,exit:exit,update:update,
    get active(){return active;},
    debug:{
      state:function(){return {mode:'parkour',active:active,phase:phase,paused:paused,
        time:Math.round(time*10)/10,checkpoint:cpIndex,checkpoints:PK_CP.length,
        falls:falls,best:best,pos:{x:P.x,y:P.y,z:P.z},grounded:P.grounded};},
      start:function(){if(active)startRun();},
      forceWin:function(){if(!active)return;if(phase==='ready')startRun();
        cpIndex=PK_CP.length;refreshRings();finishRun(true);},
      forceLose:function(){if(!active)return;if(phase==='ready')startRun();finishRun(false);}
    }
  };
})();

/* =====================================================================
   模式 2：操場卡丁車 KartMode
   路線：操場一圈 → 校門 → 風雨走廊旁 → 忠孝南（穿堂）→ 光華園外圍折返
         → 回操場，共 2 圈。3 台 AI 對手沿路線行駛，道具箱隨機給
         加速／香蕉皮／護盾，Shift 甩尾蓄力放開加速。
   ===================================================================== */
function buildKartPath(){
  const nodes=[];
  for(let i=0;i<=12;i++){                                /* 操場橢圓（中心 59,-23）先向西 */
    const a=-Math.PI/2-i*Math.PI/6;
    nodes.push([59+25*Math.cos(a),-23+14*Math.sin(a)]);
  }
  const out=[[52,-52],[57,-68],[58,-78],[46,-73],[32,-61],[18,-46],[8,-32],
    [2,-20],[-10,-18],[-22,-4],[-34,4],[-50,12],[-62,20]];
  out.forEach(function(p){nodes.push(p);});
  for(let i=out.length-2;i>=0;i--)nodes.push(out[i]);    /* 光華園外圍折返 */
  nodes.push([74,-46],[68,-39]);                         /* 繞回操場南側順向進場 */
  const cum=[0];
  for(let i=1;i<=nodes.length;i++){
    const a=nodes[i-1],b=nodes[i%nodes.length];
    cum.push(cum[i-1]+Math.hypot(b[0]-a[0],b[1]-a[1]));
  }
  return {nodes:nodes,cum:cum,total:cum[nodes.length]};
}
const KART_PATH=buildKartPath();
const KART_CP=[                                          /* node 索引 -> 光圈 */
  {node:3,name:'操場西側'},{node:6,name:'操場北側'},{node:9,name:'操場東側'},
  {node:12,name:'操場南側・一圈完成'},{node:15,name:'校門'},
  {node:18,name:'風雨走廊旁'},{node:20,name:'忠孝樓南側'},
  {node:23,name:'光華園外圍'},{node:25,name:'光華園西端・折返'},
  {node:29,name:'回程・忠孝穿堂'},{node:32,name:'回程・風雨走廊'},
  {node:35,name:'回程・校門'}
];
const KART_LAPS=2;
function kartPointAt(s){
  const total=KART_PATH.total,nodes=KART_PATH.nodes,cum=KART_PATH.cum;
  s=((s%total)+total)%total;
  let lo=0,hi=nodes.length-1;
  while(lo<hi){const mid=(lo+hi+1)>>1;if(cum[mid]<=s)lo=mid;else hi=mid-1;}
  const a=nodes[lo],b=nodes[(lo+1)%nodes.length];
  const segLen=cum[lo+1]-cum[lo]||1,t=(s-cum[lo])/segLen;
  const dx=b[0]-a[0],dy=b[1]-a[1],len=Math.hypot(dx,dy)||1;
  return {x:lerp(a[0],b[0],t),y:lerp(a[1],b[1],t),
    tx:dx/len,ty:dy/len,seg:lo};
}
function buildKart(color){
  const g=new THREE.Group();
  const bodyMat=new THREE.MeshStandardMaterial({color:color,roughness:0.42,metalness:0.15});
  const dark=new THREE.MeshStandardMaterial({color:0x1f2937,roughness:0.6});
  const body=new THREE.Mesh(new THREE.BoxGeometry(1.15,0.34,2.05),bodyMat);
  body.position.y=0.42;g.add(body);
  const nose=new THREE.Mesh(new THREE.BoxGeometry(0.92,0.24,0.62),bodyMat);
  nose.position.set(0,0.36,-1.22);g.add(nose);           // 車頭朝 -z
  const seat=new THREE.Mesh(new THREE.BoxGeometry(0.72,0.62,0.24),dark);
  seat.position.set(0,0.72,0.62);seat.rotation.x=0.18;g.add(seat);
  const driverBody=new THREE.Mesh(new THREE.CylinderGeometry(0.24,0.3,0.55,10),
    new THREE.MeshStandardMaterial({color:0x334155,roughness:0.65}));
  driverBody.position.set(0,0.85,0.38);g.add(driverBody);
  const helmet=new THREE.Mesh(new THREE.SphereGeometry(0.27,16,12),
    new THREE.MeshStandardMaterial({color:0xf8fafc,roughness:0.3}));
  helmet.position.set(0,1.28,0.38);g.add(helmet);
  const visor=new THREE.Mesh(new THREE.BoxGeometry(0.4,0.13,0.1),dark);
  visor.position.set(0,1.3,0.14);g.add(visor);
  const wheelGeo=new THREE.CylinderGeometry(0.34,0.34,0.26,16);
  const hubGeo=new THREE.CylinderGeometry(0.15,0.15,0.28,10);
  const hubMat=new THREE.MeshStandardMaterial({color:0xe5e7eb,roughness:0.4});
  const wheels=[];
  [[-0.68,-0.82],[0.68,-0.82],[-0.68,0.82],[0.68,0.82]].forEach(function(p,i){
    const pivot=new THREE.Group();pivot.position.set(p[0],0.34,p[1]);
    const spin=new THREE.Group();
    const tire=new THREE.Mesh(wheelGeo,dark);tire.rotation.z=Math.PI/2;spin.add(tire);
    const hub=new THREE.Mesh(hubGeo,hubMat);hub.rotation.z=Math.PI/2;spin.add(hub);
    pivot.add(spin);g.add(pivot);
    wheels.push({pivot:pivot,spin:spin,front:i<2});
  });
  const spoiler=new THREE.Mesh(new THREE.BoxGeometry(1.25,0.08,0.34),dark);
  spoiler.position.set(0,0.86,1.02);g.add(spoiler);
  const flame=new THREE.Mesh(new THREE.ConeGeometry(0.3,1.5,12),
    new THREE.MeshBasicMaterial({color:0x38bdf8,transparent:true,opacity:0.85,
      blending:THREE.AdditiveBlending,depthWrite:false}));
  flame.rotation.x=-Math.PI/2;flame.position.set(0,0.42,1.75);
  flame.visible=false;g.add(flame);
  const shield=new THREE.Mesh(new THREE.SphereGeometry(1.45,20,14),
    new THREE.MeshBasicMaterial({color:0x67e8f9,transparent:true,opacity:0.20,
      side:THREE.DoubleSide,depthWrite:false}));
  shield.position.y=0.65;shield.visible=false;g.add(shield);
  const shadow=new THREE.Mesh(new THREE.CircleGeometry(1.05,22),
    new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.26,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2;shadow.position.y=0.03;shadow.scale.set(0.8,1.25,1);g.add(shadow);
  g.userData={wheels:wheels,flame:flame,shield:shield,body:body};
  return g;
}

const KartMode=(function(){
  let active=false,ctx=null,scene=null,camera=null,group=null,ui=null,inp=null;
  let savedBg=null,savedFog=null,particles=null,rings=[],itemBoxes=[],bananas=[];
  let phase='idle',paused=false,elapsed=0,countT=0,lastCount=9,goT=0;
  let raceTime=0,cpIndex=0,lapStartTime=0,lastLap=null,bestLap=lsGet('guanghuaKartBestLap');
  let bestTotal=lsGet('guanghuaKartBest'),finishedRank=0,shake=0,camHeading=0;
  let hudLap=null,hudRank=null,hudTime=null,hudSpeed=null,hudItem=null,hudArrow=null,hudDrift=null;
  const touch={gas:false,brake:false,drift:false,left:false,right:false};
  /* 玩家狀態（Blender XY，heading 為平面角，0=東、逆時針為正） */
  const P={x:59,y:-37,vx:0,vy:0,heading:Math.PI,steer:0,progress:-6,lastS:0,distPath:0,
    item:null,boostT:0,shieldT:0,spinT:0,driftCharge:0,drifting:false,hitCd:0,
    kart:null,wheelSpin:0};
  const AI_DEF=[
    {name:'小綠號',color:0x22c55e,skill:0.94,lane:2.4},
    {name:'小圓號',color:0xf97316,skill:0.98,lane:-2.4},
    {name:'史萊姆號',color:0xa855f7,skill:1.0,lane:0}
  ];
  let ais=[];
  const ITEMS=[{id:'boost',name:'加速'},{id:'banana',name:'香蕉皮'},{id:'shield',name:'護盾'}];

  function placeOnGrid(){
    const startS=KART_PATH.total-6;
    const pt=kartPointAt(startS);
    P.x=pt.x-pt.ty*(-2.2);P.y=pt.y+pt.tx*(-2.2);
    P.vx=0;P.vy=0;P.heading=Math.atan2(pt.ty,pt.tx);P.steer=0;
    P.progress=-6;P.lastS=startS;P.item=null;P.boostT=0;P.shieldT=0;P.spinT=0;
    P.driftCharge=0;P.drifting=false;P.hitCd=0;
    camHeading=P.heading;
    ais.forEach(function(ai,i){
      ai.progress=-10-i*4.5;ai.speed=0;ai.spinT=0;ai.finished=false;ai.finishTime=null;
      ai.smoothLane=ai.lane;
      syncAi(ai,0);
    });
    syncPlayerKart(0);
  }
  function resetRace(){
    raceTime=0;cpIndex=0;lastLap=null;lapStartTime=0;finishedRank=0;shake=0;
    bananas.forEach(function(b){b.active=false;b.mesh.visible=false;});
    itemBoxes.forEach(function(b){b.active=true;b.respawnT=0;b.mesh.visible=true;});
    placeOnGrid();refreshRings();updateHUD();
  }
  function startRace(){
    resetRace();phase='countdown';paused=false;countT=3.2;lastCount=9;goT=0;
    ui.showPanel(null);RcAudio.engineStart();
  }
  function currentLap(){return clamp(Math.floor(P.progress/KART_PATH.total)+1,1,KART_LAPS);}
  function rankOf(){
    let rank=1;
    ais.forEach(function(ai){if(ai.progress>P.progress)rank++;});
    return rank;
  }
  function finishRace(rank,won){
    phase='finished';paused=false;finishedRank=rank;
    RcAudio.engineUpdate(0,0,false);
    let bestText='';
    if(won&&phase!=='idle'){
      if(bestTotal==null||raceTime<bestTotal){bestTotal=Math.round(raceTime*10)/10;
        lsSet('guanghuaKartBest',bestTotal);bestText='（新最佳總時間！）';}
      RcAudio.fanfare();
      particles.burst(B(P.x,P.y,2.2),0xffc845,90,6,6);
    }else RcAudio.tone(392,262,0.5,'triangle',0.10);
    const order=[{name:'你',progress:P.progress}]
      .concat(ais.map(function(ai){return {name:ai.name,progress:ai.progress};}))
      .sort(function(a,b){return b.progress-a.progress;});
    ui.endPanel.title.textContent=rank===1?'冠軍！':'比賽結束';
    ui.endPanel.body.innerHTML='<p>你的名次 <b style="font-size:30px;color:#ffc845">第 '+rank+' 名</b>'+
      '<br>總時間 <b>'+fmtTime(raceTime)+'</b>'+bestText+
      '<br>最佳單圈 '+(bestLap!=null?fmtTime(bestLap):'—')+
      (bestTotal!=null?'<br>最佳總時間 '+fmtTime(bestTotal):'')+
      '<br>目前順序：'+order.map(function(o,i){return (i+1)+'. '+o.name;}).join('　')+'</p>';
    ui.showPanel('end');updateHUD();
  }
  function setPaused(v){
    if((phase!=='playing'&&phase!=='countdown')&&v)return;
    paused=v;
    if(v){
      ui.pauseInfo.textContent='第 '+currentLap()+' / '+KART_LAPS+' 圈　排名第 '+rankOf()+
        '　時間 '+fmtTime(raceTime);
      ui.showPanel('pause');RcAudio.engineUpdate(0,0,false);
    }else ui.showPanel(null);
  }
  function leave(){const sm=ctx&&ctx.setMode;exit();if(sm)sm('walk');}
  function refreshRings(){
    rings.forEach(function(r,i){
      setRingState(r,i<cpIndex?'done':i===cpIndex?'next':'todo');
    });
  }
  function updateHUD(){
    if(!ui)return;
    hudLap.big.innerHTML=currentLap()+' <small>/ '+KART_LAPS+' 圈</small>';
    hudLap.sub.textContent=lastLap!=null?'上一圈 '+fmtTime(lastLap):
      (bestLap!=null?'最佳單圈 '+fmtTime(bestLap):'完成 2 圈');
    hudRank.big.innerHTML='第 '+rankOf()+' <small>/ 4 名</small>';
    hudTime.big.textContent=fmtTime(raceTime);
    const fSpeed=P.vx*Math.cos(P.heading)+P.vy*Math.sin(P.heading);
    hudSpeed.big.innerHTML=Math.round(Math.abs(fSpeed)*3.6)+' <small>km/h</small>';
    hudItem.big.textContent=P.item?P.item.name:'（無）';
    hudItem.sub.textContent=P.shieldT>0?'護盾 '+P.shieldT.toFixed(0)+' 秒':
      P.boostT>0?'加速中':'按空白鍵使用道具';
    if(hudDrift){
      const pct=clamp(P.driftCharge/1.6*100,0,100);
      hudDrift.style.width=pct+'%';
      hudDrift.style.background=P.driftCharge>=1.6?'#fbbf24':P.driftCharge>=0.7?'#38bdf8':'#64748b';
    }
    if(cpIndex<KART_CP.length){
      const node=KART_PATH.nodes[KART_CP[cpIndex].node];
      const d=Math.round(Math.hypot(node[0]-P.x,node[1]-P.y));
      const key=cpIndex+':'+d;
      if(key!==hudRank._nextKey){
        hudRank._nextKey=key;
        hudRank.sub.innerHTML='<span class="rc-next"><span class="rc-arrow"></span><span>'+
          KART_CP[cpIndex].name+' '+d+' m</span></span>';
        hudRank._arrow=hudRank.sub.querySelector('.rc-arrow');
      }
      const rel=wrapAngle(Math.atan2(node[1]-P.y,node[0]-P.x)-P.heading);
      if(hudRank._arrow)hudRank._arrow.style.transform=
        'rotate('+(-rel*180/Math.PI)+'deg)';
    }else if(hudRank._nextKey!=='finish'){
      hudRank._nextKey='finish';hudRank.sub.textContent='衝向終點線！';
    }
  }
  function syncKartMesh(kart,x,y,heading,steer,wheelSpin,roll){
    kart.position.copy(B(x,y,0.05));
    kart.rotation.y=Math.atan2(-Math.cos(heading),Math.sin(heading));
    kart.rotation.z=roll||0;
    kart.userData.wheels.forEach(function(w){
      w.spin.rotation.x=wheelSpin;
      if(w.front)w.pivot.rotation.y=-steer*0.42;
    });
  }
  function syncPlayerKart(dt){
    if(!P.kart)return;
    const fSpeed=P.vx*Math.cos(P.heading)+P.vy*Math.sin(P.heading);
    P.wheelSpin+=fSpeed*dt/0.34;
    syncKartMesh(P.kart,P.x,P.y,P.heading,P.steer,P.wheelSpin,
      clamp(-P.steer*Math.abs(fSpeed)*0.004,-0.1,0.1));
    P.kart.userData.flame.visible=P.boostT>0;
    if(P.boostT>0)P.kart.userData.flame.scale.set(1,0.8+Math.random()*0.5,1);
    P.kart.userData.shield.visible=P.shieldT>0;
    if(P.spinT>0)P.kart.rotation.y+=Math.sin(elapsed*26)*0.9;
  }
  function syncAi(ai,dt){
    const pt=kartPointAt(ai.progress);
    ai.x=pt.x-pt.ty*ai.smoothLane;ai.y=pt.y+pt.tx*ai.smoothLane;
    ai.heading=Math.atan2(pt.ty,pt.tx);
    ai.wheelSpin+=ai.speed*dt/0.34;
    syncKartMesh(ai.kart,ai.x,ai.y,ai.heading,ai.steerVis||0,ai.wheelSpin,0);
    if(ai.spinT>0)ai.kart.rotation.y+=Math.sin(elapsed*24+ai.lane)*0.9;
  }
  function useItem(){
    if(phase!=='playing'||!P.item||P.spinT>0)return;
    const item=P.item;P.item=null;
    if(item.id==='boost'){P.boostT=Math.max(P.boostT,2.4);ui.showToast('加速！',1.0);
      RcAudio.tone(300,900,0.4,'sawtooth',0.05);}
    else if(item.id==='shield'){P.shieldT=8;ui.showToast('護盾啟動',1.0);RcAudio.pickup();}
    else{
      const slot=bananas.find(function(b){return !b.active;});
      if(slot){
        slot.active=true;slot.ownerT=1.2;
        slot.x=P.x-Math.cos(P.heading)*2.6;slot.y=P.y-Math.sin(P.heading)*2.6;
        slot.mesh.position.copy(B(slot.x,slot.y,0.32));
        slot.mesh.visible=true;
      }
      ui.showToast('丟出香蕉皮',1.0);RcAudio.tone(700,350,0.18,'sine',0.07);
    }
    updateHUD();
  }
  function stepPlayer(dt){
    const gas=inp.down('KeyW','ArrowUp')||touch.gas||ui.joy.y<-0.35;
    const brake=inp.down('KeyS','ArrowDown')||touch.brake||ui.joy.y>0.45;
    let steerIn=0;
    if(inp.down('KeyA','ArrowLeft')||touch.left)steerIn+=1;
    if(inp.down('KeyD','ArrowRight')||touch.right)steerIn-=1;
    if(ui.joy.active&&Math.abs(ui.joy.x)>0.18)steerIn-=ui.joy.x;
    steerIn=clamp(steerIn,-1,1);
    P.steer=lerp(P.steer,steerIn,1-Math.exp(-dt*10));
    const fx=Math.cos(P.heading),fy=Math.sin(P.heading);
    let fSpeed=P.vx*fx+P.vy*fy;
    let lSpeed=-P.vx*fy+P.vy*fx;
    const wantDrift=(inp.down('ShiftLeft','ShiftRight')||touch.drift)&&
      Math.abs(steerIn)>0.25&&fSpeed>9&&P.spinT<=0;
    if(wantDrift){
      if(!P.drifting){P.drifting=true;P.driftCharge=0;}
      P.driftCharge+=dt*(0.75+Math.abs(steerIn)*0.45);
      if(Math.random()<0.75)
        particles.burst(B(P.x-fx*1.1,P.y-fy*1.1,0.35),
          P.driftCharge>=1.6?0xfbbf24:P.driftCharge>=0.7?0x38bdf8:0xe2e8f0,2,1.4,1.2);
    }else if(P.drifting){
      P.drifting=false;
      if(P.driftCharge>=1.6){P.boostT=Math.max(P.boostT,1.7);ui.showToast('甩尾大加速！',1.0);}
      else if(P.driftCharge>=0.7){P.boostT=Math.max(P.boostT,0.85);ui.showToast('甩尾加速',0.9);}
      if(P.driftCharge>=0.7)RcAudio.tone(320,880,0.32,'sawtooth',0.045);
      P.driftCharge=0;
    }
    /* 轉向：速度越快轉向率越低，甩尾時放大 */
    if(P.spinT>0){
      P.spinT-=dt;P.heading+=dt*7.5;
      fSpeed*=Math.max(0,1-dt*2.6);lSpeed*=Math.max(0,1-dt*3);
    }else{
      const yawRate=P.steer*clamp(2.05-Math.abs(fSpeed)*0.028,0.85,2.05)*
        (P.drifting?1.5:1)*clamp(Math.abs(fSpeed)/4,0,1)*(fSpeed<0?-1:1);
      P.heading+=yawRate*dt;
    }
    const boosting=P.boostT>0;
    if(boosting)P.boostT-=dt;
    if(P.shieldT>0)P.shieldT-=dt;
    const maxF=boosting?34:26.5;
    if(gas&&P.spinT<=0)fSpeed+=(boosting?17:12.5)*dt*(1-clamp(fSpeed/maxF,0,1)*0.72);
    if(brake&&P.spinT<=0)fSpeed-=(fSpeed>0.6?19:8.5)*dt;
    fSpeed-=fSpeed*(P.distPath>17?0.55:0.16)*dt;          // 離開路線（草地）阻力較大
    fSpeed=clamp(fSpeed,-8.5,maxF+2);
    const grip=P.drifting?2.1:8.5;
    lSpeed*=Math.exp(-grip*dt);
    const nfx=Math.cos(P.heading),nfy=Math.sin(P.heading);
    P.vx=nfx*fSpeed-nfy*lSpeed;P.vy=nfy*fSpeed+nfx*lSpeed;
    P.x+=P.vx*dt;P.y+=P.vy*dt;
    /* 建築碰撞推擠＋減速 */
    const p={x:P.x,y:P.y};
    const pushed=collideFallback(ctx,p,0.95);
    P.x=p.x;P.y=p.y;
    if(P.hitCd>0)P.hitCd-=dt;
    if(pushed>0.06&&Math.abs(fSpeed)>6&&P.hitCd<=0){
      P.hitCd=0.5;shake=Math.min(0.5,Math.abs(fSpeed)*0.016);
      if(P.shieldT<=0){P.vx*=0.5;P.vy*=0.5;}
      RcAudio.thud();ui.showToast('撞到建築，減速了',1.0);
    }
    /* 進度追蹤：只在預期路段附近投影，避免折返路段混淆 */
    trackProgress();
    /* 檢查點光圈 */
    if(cpIndex<KART_CP.length){
      const node=KART_PATH.nodes[KART_CP[cpIndex].node];
      if(Math.hypot(node[0]-P.x,node[1]-P.y)<6){
        const name=KART_CP[cpIndex].name;cpIndex++;refreshRings();
        RcAudio.chime();
        particles.burst(B(node[0],node[1],2.4),0xffc845,36,4.4,3.2);
        ui.showToast(name+'（'+cpIndex+' / '+KART_CP.length+'）',1.4);
      }
    }
    /* 道具箱 */
    itemBoxes.forEach(function(b){
      if(!b.active)return;
      if(Math.hypot(b.x-P.x,b.y-P.y)<2.3){
        b.active=false;b.respawnT=8;b.mesh.visible=false;
        if(!P.item){
          P.item=ITEMS[Math.floor(Math.random()*ITEMS.length)];
          ui.showToast('拿到道具：'+P.item.name+'（空白鍵使用）',1.6);
        }else ui.showToast('道具箱（已持有 '+P.item.name+'）',1.1);
        RcAudio.pickup();updateHUD();
      }
    });
    /* 香蕉皮 */
    bananas.forEach(function(b){
      if(!b.active)return;
      if(b.ownerT>0)b.ownerT-=dt;
      if(b.ownerT<=0&&P.spinT<=0&&Math.hypot(b.x-P.x,b.y-P.y)<1.7){
        b.active=false;b.mesh.visible=false;
        if(P.shieldT>0){ui.showToast('護盾擋下香蕉皮',1.2);RcAudio.pickup();}
        else{P.spinT=1.25;P.drifting=false;P.driftCharge=0;
          ui.showToast('踩到香蕉皮，打滑了！',1.5);RcAudio.slip();}
      }
    });
    /* 與 AI 車身碰撞 */
    ais.forEach(function(ai){
      const dx=P.x-ai.x,dy=P.y-ai.y,d=Math.hypot(dx,dy);
      if(d<2.1&&d>0.01){
        const push=(2.1-d)/2;P.x+=dx/d*push;P.y+=dy/d*push;
        ai.smoothLane=clamp(ai.smoothLane+(dx/d>0?-0.6:0.6),-3.4,3.4);
        if(P.shieldT<=0&&Math.abs(fSpeed)>8){P.vx*=0.82;P.vy*=0.82;}
        if(P.hitCd<=0){P.hitCd=0.4;RcAudio.thud();}
      }
    });
    RcAudio.engineUpdate(fSpeed/30,gas?1:0,phase==='playing');
  }
  function trackProgress(){
    const nodes=KART_PATH.nodes,cum=KART_PATH.cum,total=KART_PATH.total;
    const approx=((P.progress%total)+total)%total;
    let bestD=1e9,bestS=approx;
    for(let i=0;i<nodes.length;i++){
      const a=nodes[i],b=nodes[(i+1)%nodes.length];
      let ds=cum[i]-approx;ds=((ds%total)+total*1.5)%total-total/2;
      if(ds<-45||ds>70)continue;                          /* 只看前後路段 */
      const dx=b[0]-a[0],dy=b[1]-a[1],len2=dx*dx+dy*dy;
      let t=len2?((P.x-a[0])*dx+(P.y-a[1])*dy)/len2:0;t=clamp(t,0,1);
      const qx=a[0]+dx*t,qy=a[1]+dy*t;
      const d=Math.hypot(P.x-qx,P.y-qy);
      if(d<bestD){bestD=d;bestS=cum[i]+Math.sqrt(len2)*t;}
    }
    let delta=bestS-P.lastS;
    delta=((delta%total)+total*1.5)%total-total/2;
    const prev=P.progress;
    P.progress+=clamp(delta,-3,3);
    P.lastS=bestS;P.distPath=bestD;
    /* 跨圈計時 */
    const lapLine=Math.floor(prev/total),newLine=Math.floor(P.progress/total);
    if(newLine>lapLine&&phase==='playing'){
      if(newLine>=1){
        lastLap=raceTime-lapStartTime;
        if(bestLap==null||lastLap<bestLap){bestLap=Math.round(lastLap*10)/10;
          lsSet('guanghuaKartBestLap',bestLap);}
      }
      lapStartTime=raceTime;
      if(P.progress>=KART_LAPS*total){
        finishRace(rankOf(),true);
      }else if(newLine>=1){
        cpIndex=0;refreshRings();
        ui.showToast('第 '+currentLap()+' 圈・上一圈 '+fmtTime(lastLap),2.0);
        RcAudio.chime();
      }
    }
  }
  function stepAi(ai,dt){
    if(ai.spinT>0){ai.spinT-=dt;ai.speed=Math.max(2.5,ai.speed-14*dt);}
    else{
      const ahead=kartPointAt(ai.progress+17);
      const here=kartPointAt(ai.progress+3);
      const turn=Math.abs(wrapAngle(Math.atan2(ahead.ty,ahead.tx)-
        Math.atan2(here.ty,here.tx)));
      let target=23*ai.skill*clamp(1.18-turn*0.5,0.5,1);
      const gap=ai.progress-P.progress;                   /* 輕微橡皮筋，保持競賽感 */
      if(gap>65)target*=0.95;else if(gap<-65)target*=1.05;
      if(ai.finished)target=Math.min(target,13);
      const rate=target>ai.speed?9:16;
      ai.speed+=clamp(target-ai.speed,-rate*dt,rate*dt);
    }
    ai.progress+=ai.speed*dt;
    ai.smoothLane=lerp(ai.smoothLane,ai.lane,dt*0.8);
    ai.steerVis=clamp(wrapAngle(Math.atan2(kartPointAt(ai.progress+9).ty,
      kartPointAt(ai.progress+9).tx)-ai.heading)*1.6,-1,1);
    if(!ai.finished&&ai.progress>=KART_LAPS*KART_PATH.total){
      ai.finished=true;ai.finishTime=raceTime;
      ui.showToast(ai.name+' 完賽',1.6);
    }
    /* AI 踩香蕉 */
    bananas.forEach(function(b){
      if(b.active&&b.ownerT<=0&&ai.spinT<=0&&Math.hypot(b.x-ai.x,b.y-ai.y)<1.7){
        b.active=false;b.mesh.visible=false;ai.spinT=1.3;
        ui.showToast(ai.name+' 踩到香蕉皮！',1.5);RcAudio.slip();
      }
    });
    syncAi(ai,dt);
  }
  function updateCamera(dt){
    camHeading=lerpAngle(camHeading,P.heading,1-Math.exp(-dt*4.2));
    const dist=11.5+clamp(Math.hypot(P.vx,P.vy)*0.06,0,2.4);
    const cx=P.x-Math.cos(camHeading)*dist;
    const cy=P.y-Math.sin(camHeading)*dist;
    const target=B(cx,cy,5.4);
    if(dt>0)camera.position.lerp(target,1-Math.exp(-dt*6));
    else camera.position.copy(target);
    if(shake>0){
      camera.position.x+=(Math.random()-0.5)*shake;
      camera.position.y+=(Math.random()-0.5)*shake*0.6;
      shake=Math.max(0,shake-dt*1.6);
    }
    camera.lookAt(B(P.x+Math.cos(camHeading)*7,P.y+Math.sin(camHeading)*7,1.1));
    const wantFov=P.boostT>0?67:58;
    if(Math.abs(camera.fov-wantFov)>0.05){camera.fov=lerp(camera.fov,wantFov,0.1);
      camera.updateProjectionMatrix();}
  }
  function buildWorld(){
    rings=KART_CP.map(function(cp){
      const node=KART_PATH.nodes[cp.node];
      const pt=kartPointAt(KART_PATH.cum[cp.node]);
      const ring=buildRing(4.6);
      ring.position.copy(B(node[0],node[1],2.6));
      ring.lookAt(ring.position.clone().add(new THREE.Vector3(pt.tx,0,-pt.ty)));
      group.add(ring);return ring;
    });
    /* 起終點線 */
    const startPt=kartPointAt(0);
    const line=new THREE.Mesh(new THREE.BoxGeometry(11,0.06,1.6),
      new THREE.MeshBasicMaterial({color:0xf8fafc}));
    line.position.copy(B(startPt.x,startPt.y,0.09));
    line.rotation.y=Math.atan2(-startPt.tx,-startPt.ty)+Math.PI/2;
    group.add(line);
    /* 道具箱：沿路線分布，旋轉浮動 */
    itemBoxes=[0.07,0.2,0.34,0.47,0.6,0.73,0.86,0.95].map(function(f,i){
      const pt=kartPointAt(f*KART_PATH.total);
      const lane=i%2?3.1:-3.1;
      const x=pt.x-pt.ty*lane,y=pt.y+pt.tx*lane;
      const mesh=new THREE.Group();
      const box=new THREE.Mesh(new THREE.BoxGeometry(1.15,1.15,1.15),
        new THREE.MeshStandardMaterial({color:0xf59e0b,roughness:0.35,
          emissive:0x5b3400,transparent:true,opacity:0.92}));
      mesh.add(box);
      const core=new THREE.Mesh(new THREE.OctahedronGeometry(0.42),
        new THREE.MeshBasicMaterial({color:0xfff7ed}));
      mesh.add(core);
      mesh.position.copy(B(x,y,1.15));
      group.add(mesh);
      return {x:x,y:y,mesh:mesh,active:true,respawnT:0,phase:i*1.1};
    });
    /* 香蕉皮池 */
    bananas=[];
    for(let i=0;i<12;i++){
      const mesh=new THREE.Mesh(new THREE.TorusGeometry(0.48,0.17,8,14,Math.PI*0.95),
        new THREE.MeshStandardMaterial({color:0xfacc15,roughness:0.55}));
      mesh.rotation.x=Math.PI/2.4;mesh.visible=false;
      group.add(mesh);
      bananas.push({x:0,y:0,mesh:mesh,active:false,ownerT:0});
    }
    P.kart=buildKart(0x2563eb);group.add(P.kart);
    ais=AI_DEF.map(function(def){
      const ai={name:def.name,skill:def.skill,lane:def.lane,smoothLane:def.lane,
        progress:-10,speed:0,x:0,y:0,heading:0,wheelSpin:0,spinT:0,
        finished:false,finishTime:null,steerVis:0,kart:buildKart(def.color)};
      group.add(ai.kart);return ai;
    });
  }
  function enter(c){
    if(active)exit();
    if(window.ParkourMode&&window.ParkourMode.active)window.ParkourMode.exit();
    ctx=c;scene=c.scene;camera=c.camera;active=true;paused=false;elapsed=0;
    savedBg=scene.background;savedFog=scene.fog;
    scene.background=new THREE.Color(0x9fc8e8);
    scene.fog=new THREE.Fog(0x9fc8e8,320,1050);
    camera.fov=58;camera.updateProjectionMatrix();
    group=new THREE.Group();scene.add(group);
    buildWorld();
    particles=createParticles(group,360);
    inp=createInput();
    ui=createShell(inp,{
      title:'操場卡丁車',
      help:'W/S 油門煞車・A/D 轉向・Shift 甩尾・空白鍵道具・Esc/P 暫停',
      startLabel:'開始比賽',
      startBody:'<p>從<b>操場</b>出發跑一圈，經<b>校門 → 風雨走廊旁 → 忠孝樓南側穿堂 → '+
        '光華園外圍</b>折返回操場，共 <b>2 圈</b>，和 3 台 AI 卡丁車比名次。'+
        '金色光圈依序引導路線，撞到建築會減速。</p>'+
        '<p><b>桌面：</b>W 油門、S 煞車／倒車、A/D 轉向、Shift 甩尾（蓄力後放開加速）、'+
        '空白鍵使用道具、Esc／P 暫停。</p>'+
        '<p><b>手機：</b>左搖桿轉向，右下按鈕油門／煞車／甩尾／道具。</p>'+
        '<p>道具箱隨機給<b>加速、香蕉皮、護盾</b>。'+
        (bestLap!=null?'最佳單圈 <b>'+fmtTime(bestLap)+'</b>。':'')+'</p>',
      onStart:startRace,onResume:function(){setPaused(false);},
      onRestart:function(){paused=false;startRace();},
      onAgain:startRace,onLeave:leave,
      onPauseBtn:function(){if(phase==='playing'||phase==='countdown')setPaused(!paused);}
    });
    hudLap=hudCard(ui.hudL,'圈數');
    hudTime=hudCard(ui.hudL,'時間');
    hudRank=hudCard(ui.hudR,'排名');
    hudSpeed=hudCard(ui.hudR,'速度');
    hudItem=hudCard(ui.hudR,'道具');
    const driftCard=hudCard(ui.hudL,'甩尾蓄力');
    driftCard.big.style.display='none';driftCard.sub.style.display='none';
    driftCard.root.innerHTML='<div class="rc-lab">甩尾蓄力</div>'+
      '<div class="rc-barWrap"><div class="rc-bar"></div></div>';
    hudDrift=driftCard.root.querySelector('.rc-bar');
    ui.addTouchButton('道具',false,function(){useItem();},null);
    ui.addTouchButton('甩尾',false,function(){touch.drift=true;},
      function(){touch.drift=false;});
    ui.addTouchButton('煞車',false,function(){touch.brake=true;},
      function(){touch.brake=false;});
    ui.addTouchButton('油門',true,function(){touch.gas=true;},
      function(){touch.gas=false;});
    ui.setTouchVisible(IS_TOUCH);
    bindKeys(inp,function(code){
      RcAudio.init();
      if(code==='Escape'||code==='KeyP'){
        if(phase==='playing'||phase==='countdown')setPaused(!paused);}
      if(code==='Space')useItem();
    });
    phase='ready';resetRace();ui.showPanel('start');
    updateCamera(0);
  }
  function exit(){
    if(!active)return;
    active=false;phase='idle';paused=false;
    touch.gas=touch.brake=touch.drift=touch.left=touch.right=false;
    RcAudio.engineStop();
    if(inp)inp.destroy();inp=null;
    if(ui&&ui.root)ui.root.remove();ui=null;
    disposeGroup(scene,group);group=null;rings=[];itemBoxes=[];bananas=[];
    ais=[];P.kart=null;particles=null;
    if(scene){scene.background=savedBg;scene.fog=savedFog;}
    if(camera){camera.fov=58;camera.updateProjectionMatrix();}
    ctx=null;
  }
  function update(rawDt){
    if(!active)return;
    const dt=clamp(rawDt||0,0,0.05);
    if(paused)return;
    elapsed+=dt;
    if(ui)ui.tickToast(dt);
    if(phase==='countdown'){
      countT-=dt;
      const n=Math.ceil(countT);
      if(countT>0.2){
        ui.count.textContent=String(clamp(n,1,3));
        ui.count.style.display='block';ui.count.style.color='#ffffff';
        if(n!==lastCount){lastCount=n;RcAudio.beep(false);}
      }else{
        phase='playing';goT=0.85;lapStartTime=0;
        ui.count.textContent='GO';ui.count.style.color='#4ade80';
        RcAudio.beep(true);
      }
      const gas=inp.down('KeyW','ArrowUp')||touch.gas;
      RcAudio.engineUpdate(gas?0.35:0.05,gas?1:0,true);
      ais.forEach(function(ai){syncAi(ai,0);});
      syncPlayerKart(0);
    }else if(phase==='playing'){
      raceTime+=dt;
      if(goT>0){goT-=dt;if(goT<=0)ui.count.style.display='none';}
      stepPlayer(dt);
      if(phase==='playing')ais.forEach(function(ai){stepAi(ai,dt);});
      syncPlayerKart(dt);
    }else if(phase==='finished'){
      P.vx*=Math.max(0,1-dt*1.4);P.vy*=Math.max(0,1-dt*1.4);
      P.x+=P.vx*dt;P.y+=P.vy*dt;
      ais.forEach(function(ai){stepAi(ai,dt);});
      syncPlayerKart(dt);
      RcAudio.engineUpdate(0,0,false);
    }else if(phase==='ready'){
      camHeading+=dt*0.14;                               /* 待機環繞起跑格 */
      const cx=P.x-Math.cos(camHeading)*13,cy=P.y-Math.sin(camHeading)*13;
      camera.position.lerp(B(cx,cy,6),1-Math.exp(-dt*3));
      camera.lookAt(B(P.x,P.y,1));
      syncPlayerKart(0);
      ais.forEach(function(ai){syncAi(ai,0);});
    }
    rings.forEach(function(r,i){
      if(!r.visible)return;
      const s=i===cpIndex&&phase==='playing'?1+Math.sin(elapsed*4.5)*0.05:1;
      r.scale.setScalar(s);
      r.userData.torus.rotation.z+=dt*0.8;
    });
    itemBoxes.forEach(function(b){
      if(!b.active){
        b.respawnT-=dt;
        if(b.respawnT<=0&&phase==='playing'){b.active=true;b.mesh.visible=true;}
        return;
      }
      b.mesh.rotation.y+=dt*2.4;
      b.mesh.position.y=1.15+Math.sin(elapsed*3+b.phase)*0.18;
    });
    if(particles)particles.update(dt);
    if(phase!=='ready')updateCamera(dt);
    if(phase==='playing'||phase==='countdown')updateHUD();
  }
  return {
    enter:enter,exit:exit,update:update,
    get active(){return active;},
    debug:{
      state:function(){return {mode:'kart',active:active,phase:phase,paused:paused,
        lap:currentLap(),laps:KART_LAPS,rank:rankOf(),time:Math.round(raceTime*10)/10,
        checkpoint:cpIndex,progress:Math.round(P.progress),trackLength:Math.round(KART_PATH.total),
        item:P.item?P.item.id:null,bestLap:bestLap,finishedRank:finishedRank,
        pos:{x:P.x,y:P.y},speed:Math.round(Math.hypot(P.vx,P.vy)*10)/10,
        ai:ais.map(function(ai){return {name:ai.name,progress:Math.round(ai.progress)};})};},
      start:function(){if(active)startRace();},
      forceWin:function(){if(!active)return;if(phase==='ready')startRace();
        phase='playing';ui.count.style.display='none';
        P.progress=Math.max(P.progress,KART_LAPS*KART_PATH.total+1);
        finishRace(1,true);},
      forceLose:function(){if(!active)return;if(phase==='ready')startRace();
        phase='playing';ui.count.style.display='none';finishRace(4,false);}
    }
  };
})();

window.ParkourMode=ParkourMode;
window.KartMode=KartMode;
})();
