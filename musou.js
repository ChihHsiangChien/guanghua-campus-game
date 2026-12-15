'use strict';
/* 赤霞關・呂布無雙：原創三國題材 3D 第三人稱動作模式
   程序建模（無外部資產）、InstancedMesh 批次敵兵、粒子/刀光/衝擊波物件池。
   相容 vendor Three.js r147 全域 THREE。由 game.js setMode('musou') 進入。 */
(function(){
const M={};
let inited=false,active=false,scene,camera,renderer,group;
let autoMode=true,soundOn=false;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const lerp=(a,b,t)=>a+(b-a)*t;
const rand=(a,b)=>a+Math.random()*(b-a);
const V3=THREE.Vector3;
const tmpV=new V3(),tmpV2=new V3(),tmpQ=new THREE.Quaternion(),tmpE=new THREE.Euler(),tmpM=new THREE.Matrix4(),tmpS=new V3(1,1,1);
const params=new URLSearchParams(location.search);

/* ---------- 材質 ---------- */
function mat(c,r,m){return new THREE.MeshStandardMaterial({color:c,roughness:r==null?0.75:r,metalness:m||0,flatShading:true});}
const MAT={
  black:mat(0x17181c,0.55,0.55),black2:mat(0x23242b,0.5,0.6),gold:mat(0xd9a441,0.32,0.9),
  goldBright:mat(0xffc95e,0.25,0.95),red:mat(0xa8121c,0.85),redDark:mat(0x6d0d14,0.9),
  skin:mat(0xd9a37e,0.7),steel:mat(0xb9c2cc,0.3,0.9),wood:mat(0x5a3d24,0.9),
  woodDark:mat(0x3d2817,0.95),stone:mat(0x6e625a,0.95),stoneDark:mat(0x4c443f,0.95),
  roof:mat(0x2e2a33,0.85),dirt:mat(0x6b5138,1),banner:mat(0x8f1018,0.9),
};
MAT.red.side=THREE.DoubleSide;MAT.banner.side=THREE.DoubleSide;
function box(w,h,d,material,x,y,z,parent){
  const o=new THREE.Mesh(new THREE.BoxGeometry(w,h,d),material);
  o.position.set(x||0,y||0,z||0);o.castShadow=true;o.receiveShadow=true;
  if(parent)parent.add(o);return o;
}
function cyl(rt,rb,h,seg,material,x,y,z,parent){
  const o=new THREE.Mesh(new THREE.CylinderGeometry(rt,rb,h,seg),material);
  o.position.set(x||0,y||0,z||0);o.castShadow=true;o.receiveShadow=true;
  if(parent)parent.add(o);return o;
}

/* ---------- 場景：赤霞關 ---------- */
const flags=[],braziers=[];
function buildEnvironment(){
  const g=new THREE.Group();group.add(g);
  // 天空穹頂（夕陽漸層）
  const sky=new THREE.Mesh(new THREE.SphereGeometry(420,24,14),new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,fog:false,
    uniforms:{},
    vertexShader:'varying vec3 vP;void main(){vP=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:'varying vec3 vP;void main(){float h=normalize(vP).y;'+
      'vec3 top=vec3(0.16,0.10,0.28);vec3 mid=vec3(0.72,0.26,0.16);vec3 low=vec3(1.0,0.55,0.22);'+
      'vec3 c=h>0.22?mix(mid,top,smoothstep(0.22,0.75,h)):mix(low,mid,smoothstep(-0.05,0.22,h));'+
      'gl_FragColor=vec4(c,1.0);}'
  }));
  g.add(sky);
  // 夕陽
  const sunSprite=new THREE.Mesh(new THREE.CircleGeometry(26,32),
    new THREE.MeshBasicMaterial({color:0xffd9a0,fog:false,transparent:true,opacity:0.95}));
  sunSprite.position.set(-90,52,-330);g.add(sunSprite);
  const sunGlow=new THREE.Mesh(new THREE.CircleGeometry(58,32),
    new THREE.MeshBasicMaterial({color:0xff7a30,fog:false,transparent:true,opacity:0.28,depthWrite:false}));
  sunGlow.position.set(-90,52,-335);g.add(sunGlow);
  // 地面（程序紋理）
  const cv=document.createElement('canvas');cv.width=cv.height=512;
  const cx=cv.getContext('2d');cx.fillStyle='#4e3826';cx.fillRect(0,0,512,512);
  for(let i=0;i<9000;i++){cx.fillStyle='rgba('+(60+Math.random()*90|0)+','+(42+Math.random()*60|0)+','+(24+Math.random()*36|0)+',0.5)';
    cx.fillRect(Math.random()*512,Math.random()*512,2+Math.random()*5,2+Math.random()*5);}
  for(let i=0;i<60;i++){cx.strokeStyle='rgba(40,26,16,0.35)';cx.beginPath();
    const x=Math.random()*512,y=Math.random()*512;cx.moveTo(x,y);cx.lineTo(x+rand(-60,60),y+rand(-24,24));cx.stroke();}
  const gtex=new THREE.CanvasTexture(cv);gtex.wrapS=gtex.wrapT=THREE.RepeatWrapping;gtex.repeat.set(16,16);
  gtex.encoding=THREE.sRGBEncoding;
  const ground=new THREE.Mesh(new THREE.CircleGeometry(190,48),
    new THREE.MeshStandardMaterial({map:gtex,roughness:1}));
  ground.rotation.x=-Math.PI/2;ground.receiveShadow=true;g.add(ground);
  // 中央紅土大道
  const road=new THREE.Mesh(new THREE.PlaneGeometry(17,150),mat(0x5f3826,1));
  road.rotation.x=-Math.PI/2;road.position.set(0,0.03,-12);road.receiveShadow=true;g.add(road);
  // 焦痕池（炎爆後留下）
  M.scorchPool=[];
  for(let i=0;i<10;i++){
    const s=new THREE.Mesh(new THREE.CircleGeometry(1,24),
      new THREE.MeshBasicMaterial({color:0x120a06,transparent:true,opacity:0,depthWrite:false}));
    s.rotation.x=-Math.PI/2;s.position.y=0.05;s.visible=false;g.add(s);
    M.scorchPool.push({mesh:s,life:0});
  }
  /* 城牆與門樓（北側 z=-52） */
  const wall=new THREE.Group();wall.position.z=-52;g.add(wall);
  box(150,13,7,MAT.stone,0,6.5,0,wall);
  box(150,1.6,8.4,MAT.stoneDark,0,13.6,0,wall);
  for(let x=-72;x<=72;x+=6)box(3.2,2.2,1.2,MAT.stoneDark,x,15.2,3.4,wall); // 垛口
  // 城門洞（黑底 + 拱框）
  const gateDark=box(15,10.5,1,mat(0x0d0705,1),0,5.25,3.6,wall);gateDark.castShadow=false;
  box(2,11,1.4,MAT.woodDark,-8.4,5.5,3.7,wall);box(2,11,1.4,MAT.woodDark,8.4,5.5,3.7,wall);
  box(19,2,1.4,MAT.woodDark,0,11.4,3.7,wall);
  // 門樓
  const tower=new THREE.Group();tower.position.set(0,14.4,0);wall.add(tower);
  box(30,8,11,MAT.redDark,0,4,0,tower);
  for(let x=-12;x<=12;x+=6)box(1.1,8,1.1,MAT.woodDark,x,4,5.6,tower);
  box(33,1.2,13,MAT.woodDark,0,8.4,0,tower);
  const roof1=new THREE.Mesh(new THREE.ConeGeometry(21,6.5,4),MAT.roof);
  roof1.position.y=12.2;roof1.rotation.y=Math.PI/4;roof1.scale.set(1.25,1,0.62);
  roof1.castShadow=true;tower.add(roof1);
  box(2.2,3.4,0.4,MAT.gold,0,5.6,5.9,tower); // 匾額
  // 兩側角樓
  [-52,52].forEach(x=>{
    const t=new THREE.Group();t.position.set(x,0,0);wall.add(t);
    box(13,17,10,MAT.stoneDark,0,8.5,0,t);
    const r=new THREE.Mesh(new THREE.ConeGeometry(11,5.5,4),MAT.roof);
    r.position.y=19.8;r.rotation.y=Math.PI/4;r.scale.set(1,1,0.8);r.castShadow=true;t.add(r);
    box(3.4,4.6,0.5,MAT.redDark,0,12,5.2,t);
  });
  // 旌旗
  function flag(x,y,z,h,scale){
    const pole=cyl(0.09,0.11,h,6,MAT.woodDark,x,y+h/2,z,g);
    const geo=new THREE.PlaneGeometry(3.4*scale,1.7*scale,10,4);geo.translate(1.7*scale,0,0);
    const f=new THREE.Mesh(geo,MAT.banner);f.position.set(x,y+h-1.1*scale,z);f.castShadow=true;g.add(f);
    const trim=new THREE.Mesh(new THREE.PlaneGeometry(3.4*scale,0.22*scale),MAT.gold);
    trim.position.set(0,-0.74*scale,0.01);f.add(trim);
    flags.push({mesh:f,phase:Math.random()*9,base:geo.attributes.position.array.slice()});
    return pole;
  }
  flag(-17,14.4,-52,13,1.25);flag(17,14.4,-52,13,1.25);
  flag(-52,17,-52,10,1);flag(52,17,-52,10,1);
  [-26,26].forEach(x=>{flag(x,0,-30,9,1);flag(x,0,6,9,1);flag(x,0,38,9,1);});
  // 火盆
  function brazier(x,z){
    cyl(0.16,0.3,1.5,7,MAT.black2,x,0.75,z,g);
    cyl(0.85,0.45,0.55,9,MAT.black2,x,1.7,z,g);
    const fire=new THREE.Mesh(new THREE.ConeGeometry(0.55,1.5,8),
      new THREE.MeshBasicMaterial({color:0xff7a26,transparent:true,opacity:0.85}));
    fire.position.set(x,2.6,z);g.add(fire);
    const pt={intensity:1.15}; // 火光以火焰 mesh 表現，不加 PointLight（效能）
    braziers.push({fire:fire,light:pt,phase:Math.random()*9,x:x,z:z});
  }
  brazier(-11,-38);brazier(11,-38);brazier(-20,-6);brazier(20,-6);brazier(-20,26);brazier(20,26);
  // 拒馬
  function barricade(x,z,rot){
    const b=new THREE.Group();b.position.set(x,0,z);b.rotation.y=rot;g.add(b);
    for(let i=-1;i<=1;i++){
      const log=cyl(0.11,0.13,4.6,6,MAT.wood,i*1.5,1.05,0,b);
      log.rotation.z=0.72;log.rotation.x=0.25;
      const log2=cyl(0.11,0.13,4.6,6,MAT.wood,i*1.5,1.05,0,b);
      log2.rotation.z=-0.72;log2.rotation.x=-0.25;
      const spike=new THREE.Mesh(new THREE.ConeGeometry(0.13,1.5,6),MAT.woodDark);
      spike.position.set(i*1.5,1.15,0.9);spike.rotation.x=Math.PI/2.4;spike.castShadow=true;b.add(spike);
    }
    const beam=cyl(0.13,0.13,5.4,6,MAT.woodDark,0,1.5,0,b);beam.rotation.z=Math.PI/2;
  }
  barricade(-17,-24,0.25);barricade(17,-24,-0.25);barricade(-24,14,1.1);barricade(24,14,-1.1);
  barricade(-14,44,0.1);barricade(15,45,-0.15);
  // 遠山
  for(let i=0;i<14;i++){
    const a=i/14*Math.PI*2+rand(-0.1,0.1),d=rand(230,320);
    if(Math.sin(a)<-0.55)continue;
    const h=rand(38,86);
    const mtn=new THREE.Mesh(new THREE.ConeGeometry(rand(46,84),h,6),mat(0x4a3040,1));
    mtn.position.set(Math.cos(a)*d,h/2-4,Math.sin(a)*d);g.add(mtn);
  }
  // 戰場邊界木樁
  for(let i=0;i<36;i++){
    const a=i/36*Math.PI*2;
    cyl(0.09,0.13,1.7,5,MAT.woodDark,Math.cos(a)*58,0.85,Math.sin(a)*58+2,g);
  }
  // 燈光
  const hemi=new THREE.HemisphereLight(0xffc9a3,0x3a2028,0.32);g.add(hemi);
  const dir=new THREE.DirectionalLight(0xffb37a,0.85);
  dir.position.set(-55,68,-80);dir.castShadow=true;
  dir.shadow.mapSize.set(1024,1024);
  dir.shadow.camera.left=-46;dir.shadow.camera.right=46;dir.shadow.camera.top=46;dir.shadow.camera.bottom=-46;
  dir.shadow.camera.near=5;dir.shadow.camera.far=260;dir.shadow.bias=-0.0006;
  g.add(dir);g.add(dir.target);M.sunLight=dir;
}

/* ---------- 呂布（程序建模） ---------- */
const P={pos:new V3(0,0,16),angle:Math.PI,vel:new V3(),hp:100,maxHp:100,gauge:35,
  attackT:-1,attackStage:0,buffered:false,hitDone:false,musouT:-1,musouBlasted:false,
  dashT:0,dashCd:0,hurtT:0,runPhase:0,moving:false,speedNow:0,deadT:0};
let lubu={};
function buildLuBu(){
  const root=new THREE.Group();root.scale.setScalar(1.16);group.add(root);
  const body=new THREE.Group();body.position.y=0.98;root.add(body);
  // 腿
  function leg(side){
    const hip=new THREE.Group();hip.position.set(0.23*side,0,0);body.add(hip);
    box(0.3,0.52,0.36,MAT.black,0,-0.24,0,hip);
    box(0.34,0.14,0.4,MAT.gold,0,-0.06,0,hip);
    const knee=new THREE.Group();knee.position.y=-0.5;hip.add(knee);
    box(0.26,0.46,0.3,MAT.black2,0,-0.22,0,knee);
    box(0.3,0.2,0.34,MAT.gold,0,-0.1,0.02,knee);
    box(0.28,0.16,0.52,MAT.black,0,-0.46,0.1,knee); // 戰靴
    return {hip:hip,knee:knee};
  }
  const legL=leg(-1),legR=leg(1);
  // 裙甲（甲片圍一圈）
  const skirt=new THREE.Group();skirt.position.y=0.1;body.add(skirt);
  for(let i=0;i<9;i++){
    const a=(i/9)*Math.PI*2;
    const plate=box(0.3,0.52,0.07,i%2?MAT.black2:MAT.black,Math.sin(a)*0.42,-0.2,Math.cos(a)*0.42,skirt);
    plate.rotation.y=a;plate.rotation.x=0.16;
    const trim=box(0.3,0.07,0.08,MAT.gold,0,-0.24,0,plate);
  }
  // 軀幹重甲
  const torso=new THREE.Group();torso.position.y=0.12;body.add(torso);
  box(0.78,0.86,0.5,MAT.black,0,0.48,0,torso);
  box(0.86,0.3,0.56,MAT.black2,0,0.78,0,torso);
  const chestL=box(0.4,0.55,0.1,MAT.black2,-0.2,0.52,0.28,torso);chestL.rotation.y=0.22;
  const chestR=box(0.4,0.55,0.1,MAT.black2,0.2,0.52,0.28,torso);chestR.rotation.y=-0.22;
  box(0.2,0.2,0.08,MAT.goldBright,0,0.62,0.33,torso).rotation.z=Math.PI/4; // 護心鏡
  box(0.84,0.16,0.56,MAT.gold,0,0.1,0,torso); // 金腰帶
  box(0.3,0.22,0.08,MAT.red,0,0.1,0.3,torso);
  for(let i=0;i<3;i++)box(0.8,0.06,0.54,MAT.gold,0,0.3+i*0.24,0,torso);
  // 肩甲（層疊）
  function pauldron(side){
    const p=new THREE.Group();p.position.set(0.52*side,0.86,0);torso.add(p);
    for(let i=0;i<3;i++){
      const s=new THREE.Mesh(new THREE.SphereGeometry(0.34-i*0.045,10,7,0,Math.PI*2,0,Math.PI/2),
        i===1?MAT.gold:MAT.black);
      s.position.set(0.07*side*i,-0.13*i,0);s.scale.set(1,0.78,1);s.castShadow=true;p.add(s);
    }
    const spike=new THREE.Mesh(new THREE.ConeGeometry(0.09,0.42,6),MAT.goldBright);
    spike.position.set(0.16*side,0.28,0);spike.rotation.z=-0.5*side;spike.castShadow=true;p.add(spike);
    return p;
  }
  pauldron(-1);pauldron(1);
  // 手臂
  function arm(side){
    const sh=new THREE.Group();sh.position.set(0.55*side,0.8,0);torso.add(sh);
    box(0.27,0.5,0.3,MAT.black,0.04*side,-0.24,0,sh);
    box(0.3,0.12,0.33,MAT.gold,0.04*side,-0.44,0,sh);
    const el=new THREE.Group();el.position.set(0.05*side,-0.5,0);sh.add(el);
    box(0.23,0.46,0.26,MAT.black2,0,-0.2,0,el);
    box(0.27,0.3,0.3,MAT.gold,0,-0.3,0,el); // 護腕
    const hand=new THREE.Group();hand.position.y=-0.48;el.add(hand);
    box(0.2,0.2,0.22,MAT.skin,0,-0.05,0,hand);
    return {sh:sh,el:el,hand:hand};
  }
  const armL=arm(-1),armR=arm(1);
  // 頭 + 盔 + 雙雉雞翎
  const head=new THREE.Group();head.position.y=1.12;torso.add(head);
  const face=new THREE.Mesh(new THREE.SphereGeometry(0.27,14,11),MAT.skin);
  face.position.y=0.22;face.scale.set(0.92,1.05,0.96);face.castShadow=true;head.add(face);
  const beard=new THREE.Mesh(new THREE.ConeGeometry(0.17,0.52,8),mat(0x14100c,0.95));
  beard.position.set(0,-0.06,0.17);beard.rotation.x=0.28;beard.castShadow=true;head.add(beard);
  box(0.34,0.07,0.06,mat(0x14100c,0.95),0,0.34,0.24,head); // 濃眉
  const dome=new THREE.Mesh(new THREE.SphereGeometry(0.33,14,9,0,Math.PI*2,0,Math.PI/1.9),MAT.black);
  dome.position.y=0.3;dome.castShadow=true;head.add(dome);
  cyl(0.36,0.39,0.13,14,MAT.gold,0,0.34,0,head);
  box(0.14,0.3,0.34,MAT.goldBright,0,0.62,0,head); // 盔脊
  const feathers=[];
  [-1,1].forEach(side=>{
    const fg=new THREE.Group();fg.position.set(0.2*side,0.58,-0.05);head.add(fg);
    const pts=[new V3(0,0,0),new V3(0.34*side,0.75,-0.28),new V3(0.52*side,1.5,-0.72),new V3(0.42*side,2.05,-1.25)];
    const tube=new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts),20,0.035,6),MAT.goldBright);
    tube.castShadow=true;fg.add(tube);
    for(let i=1;i<=5;i++){
      const t=i/6,p=new THREE.CatmullRomCurve3(pts).getPoint(t);
      const vane=new THREE.Mesh(new THREE.ConeGeometry(0.06,0.5,6),i%2?MAT.gold:MAT.redDark);
      vane.position.copy(p);vane.rotation.z=(-0.55+0.2*t)*side;vane.rotation.x=-0.5;vane.castShadow=true;fg.add(vane);
    }
    feathers.push(fg);
  });
  // 方天畫戟（右手）
  const halberd=new THREE.Group();armR.hand.add(halberd);
  halberd.position.set(0,-0.05,0.05);halberd.rotation.x=Math.PI/2.25;
  const shaft=cyl(0.045,0.055,3.6,8,MAT.woodDark,0,0.55,0,halberd);
  cyl(0.075,0.075,0.5,8,MAT.gold,0,1.75,0,halberd);
  cyl(0.07,0.07,0.34,8,MAT.red,0,-0.95,0,halberd);
  const tip=new THREE.Mesh(new THREE.ConeGeometry(0.11,0.85,8),MAT.steel);
  tip.position.y=2.72;tip.castShadow=true;halberd.add(tip);
  [-1,1].forEach(side=>{
    const blade=new THREE.Mesh(new THREE.TorusGeometry(0.46,0.075,7,14,Math.PI*1.15),MAT.steel);
    blade.position.set(0.34*side,2.05,0);blade.rotation.z=side>0?-0.5:Math.PI+0.5;
    blade.scale.set(1,1.25,0.45);blade.castShadow=true;halberd.add(blade);
    const edge=new THREE.Mesh(new THREE.ConeGeometry(0.1,0.55,6),MAT.goldBright);
    edge.position.set(0.82*side,2.32,0);edge.rotation.z=-1.15*side;edge.castShadow=true;halberd.add(edge);
  });
  box(0.34,0.3,0.1,MAT.gold,0,2.05,0,halberd);
  // 紅披風（布料擺動）
  const capeGeo=new THREE.PlaneGeometry(1.25,1.95,8,10);capeGeo.translate(0,-0.98,0);
  const cape=new THREE.Mesh(capeGeo,new THREE.MeshStandardMaterial({
    color:0x8f0f1c,roughness:0.92,side:THREE.DoubleSide,flatShading:true}));
  cape.position.set(0,0.92,-0.3);cape.rotation.x=0.24;cape.castShadow=true;torso.add(cape);
  box(1.05,0.14,0.08,MAT.gold,0,0.94,-0.3,torso);
  // 假陰影
  const blob=new THREE.Mesh(new THREE.CircleGeometry(0.85,20),
    new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.34,depthWrite:false}));
  blob.rotation.x=-Math.PI/2;blob.position.y=0.04;group.add(blob);
  lubu={root:root,body:body,torso:torso,head:head,armL:armL,armR:armR,legL:legL,legR:legR,
    feathers:feathers,cape:cape,capeBase:capeGeo.attributes.position.array.slice(),halberd:halberd,blob:blob};
}

/* ---------- 敵兵：InstancedMesh 批次渲染 ---------- */
const SOLDIER_N=150;
const soldiers=[];
let soldierParts=[];
function buildSoldiers(){
  const defs=[
    {geo:new THREE.BoxGeometry(0.62,0.8,0.38),mat:mat(0xffffff,0.8),off:[0,1.16,0],kind:'torso',color:true},
    {geo:new THREE.CylinderGeometry(0.3,0.46,0.48,7),mat:mat(0x39435c,0.9),off:[0,0.72,0],kind:'skirt'},
    {geo:new THREE.SphereGeometry(0.21,10,8),mat:MAT.skin,off:[0,1.8,0],kind:'head'},
    {geo:new THREE.SphereGeometry(0.28,10,6,0,Math.PI*2,0,Math.PI/2),mat:mat(0x4a141c,0.7,0.3),off:[0,1.84,0],kind:'helmet'},
    {geo:new THREE.BoxGeometry(0.2,0.78,0.24).translate(0,-0.36,0),mat:mat(0x2c3140,0.9),off:[-0.17,0.8,0],kind:'legL'},
    {geo:new THREE.BoxGeometry(0.2,0.78,0.24).translate(0,-0.36,0),mat:mat(0x2c3140,0.9),off:[0.17,0.8,0],kind:'legR'},
    {geo:new THREE.BoxGeometry(0.16,0.7,0.18).translate(0,-0.3,0),mat:mat(0x46506b,0.85),off:[-0.43,1.46,0],kind:'armL'},
    {geo:new THREE.BoxGeometry(0.16,0.7,0.18).translate(0,-0.3,0),mat:mat(0x46506b,0.85),off:[0.43,1.46,0],kind:'armR'},
    {geo:new THREE.CylinderGeometry(0.028,0.028,2.7,5).translate(0,0.75,0),mat:MAT.wood,off:[0.52,0.95,0.12],kind:'spear'},
    {geo:new THREE.ConeGeometry(0.07,0.42,6).translate(0,2.3,0),mat:MAT.steel,off:[0.52,0.95,0.12],kind:'spear'},
    {geo:new THREE.BoxGeometry(0.09,0.78,0.54),mat:mat(0x57161e,0.8),off:[-0.56,1.08,0.08],kind:'shield'},
    {geo:new THREE.CircleGeometry(0.55,14).rotateX(-Math.PI/2),mat:new THREE.MeshBasicMaterial({color:0x000000,transparent:true,opacity:0.3,depthWrite:false}),off:[0,0.035,0],kind:'blob',noShadow:true},
  ];
  const palette=[0x2e3a56,0x27334d,0x4a3826,0x3d2c42,0x2b3d47,0x4c3222,0x243d4d];
  defs.forEach(d=>{
    const im=new THREE.InstancedMesh(d.geo,d.mat,SOLDIER_N);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.castShadow=!d.noShadow;im.receiveShadow=false;im.frustumCulled=false;
    if(d.color){
      const c=new THREE.Color();
      for(let i=0;i<SOLDIER_N;i++){c.setHex(palette[i%palette.length]).offsetHSL(0,0,rand(-0.03,0.03));im.setColorAt(i,c);}
      if(im.instanceColor)im.instanceColor.needsUpdate=true;
    }
    group.add(im);
    soldierParts.push({mesh:im,off:new V3(d.off[0],d.off[1],d.off[2]),kind:d.kind});
  });
  for(let i=0;i<SOLDIER_N;i++){
    soldiers.push({i:i,pos:new V3(),vel:new V3(),y:0,vy:0,angle:0,state:'run',t:rand(0,9),
      hp:30,phase:rand(0,9),slotA:i*2.39996,slotR:2.0+(i%5)*1.05+rand(0,0.7),
      tumbleX:0,tumbleZ:0,spin:0,atkCd:rand(0.5,2.5),scale:rand(0.92,1.06),deadCounted:false,
      speed:rand(4.2,5.6)});
    respawnSoldier(soldiers[i],true);
  }
}
function respawnSoldier(s,initial){
  const side=Math.random();
  if(initial){
    const a=rand(0,Math.PI*2),d=rand(9,34);
    s.pos.set(P.pos.x+Math.cos(a)*d,0,P.pos.z+Math.sin(a)*d-6);
  }else if(side<0.55){s.pos.set(rand(-7,7),0,-46);}        // 城門湧出
  else if(side<0.8){s.pos.set(rand()<0.5?-52:52,0,rand(-30,30));}
  else{s.pos.set(rand(-40,40),0,52);}
  s.y=0;s.vy=0;s.vel.set(0,0,0);s.hp=30;s.state='run';s.tumbleX=0;s.tumbleZ=0;s.deadCounted=false;
  s.angle=Math.atan2(P.pos.x-s.pos.x,P.pos.z-s.pos.z);
}
const partEuler=new THREE.Euler(),partQ=new THREE.Quaternion(),offV=new V3();
function updateSoldierMatrices(){
  for(let i=0;i<SOLDIER_N;i++){
    const s=soldiers[i];
    tmpE.set(s.tumbleX,s.angle,s.tumbleZ,'YXZ');tmpQ.setFromEuler(tmpE);
    const runSwing=(s.state==='run')?Math.sin(s.phase*9)*0.75:0;
    const bob=(s.state==='run')?Math.abs(Math.sin(s.phase*9))*0.09:0;
    for(let p=0;p<soldierParts.length;p++){
      const part=soldierParts[p];
      let rx=0,rz=0,ry=0,oy=0;
      if(part.kind==='legL')rx=runSwing;
      else if(part.kind==='legR')rx=-runSwing;
      else if(part.kind==='armL')rx=-runSwing*0.8;
      else if(part.kind==='armR'){
        if(s.state==='attack')rx=-2.3+Math.max(0,s.t-0.32)*7;
        else rx=runSwing*0.8-0.35;
      }
      else if(part.kind==='spear'){rx=s.state==='attack'?-1.15:-0.55;}
      else if(part.kind==='shield'){ry=0.25;}
      if(s.state==='down'||s.state==='dead'){rx+=0.2;}
      partEuler.set(rx,ry,rz);partQ.setFromEuler(partEuler);
      offV.copy(part.off);if(part.kind!=='blob')offV.y+=bob;
      offV.multiplyScalar(s.scale).applyQuaternion(tmpQ);
      tmpV.set(s.pos.x+offV.x,(part.kind==='blob'?0.035:s.y+offV.y),s.pos.z+offV.z);
      tmpQ.multiply(partQ);
      const sc=part.kind==='blob'?s.scale*clamp(1.15-s.y*0.09,0.4,1.15):s.scale;
      tmpS.set(sc,sc,sc);
      tmpM.compose(tmpV,tmpQ,tmpS);
      part.mesh.setMatrixAt(i,tmpM);
      tmpE.set(s.tumbleX,s.angle,s.tumbleZ,'YXZ');tmpQ.setFromEuler(tmpE); // 還原本體朝向
    }
  }
  soldierParts.forEach(p=>{p.mesh.instanceMatrix.needsUpdate=true;});
}

/* ---------- 粒子 / 刀光 / 衝擊波 物件池 ---------- */
function makeParticles(n,size,additive,opacity){
  const geo=new THREE.BufferGeometry();
  const pos=new Float32Array(n*3),col=new Float32Array(n*3);
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  const cv=document.createElement('canvas');cv.width=cv.height=64;
  const cx=cv.getContext('2d');const gr=cx.createRadialGradient(32,32,2,32,32,30);
  gr.addColorStop(0,'rgba(255,255,255,1)');gr.addColorStop(0.5,'rgba(255,255,255,0.55)');gr.addColorStop(1,'rgba(255,255,255,0)');
  cx.fillStyle=gr;cx.fillRect(0,0,64,64);
  const material=new THREE.PointsMaterial({size:size,map:new THREE.CanvasTexture(cv),vertexColors:true,
    transparent:true,opacity:opacity,depthWrite:false,
    blending:additive?THREE.AdditiveBlending:THREE.NormalBlending});
  const points=new THREE.Points(geo,material);points.frustumCulled=false;group.add(points);
  return {n:n,pos:pos,col:col,vel:new Float32Array(n*3),life:new Float32Array(n),maxLife:new Float32Array(n),
    grav:new Float32Array(n),head:0,geo:geo,
    spawn:function(x,y,z,vx,vy,vz,life,r,g,b,grav){
      const i=this.head;this.head=(this.head+1)%this.n;
      this.pos[i*3]=x;this.pos[i*3+1]=y;this.pos[i*3+2]=z;
      this.vel[i*3]=vx;this.vel[i*3+1]=vy;this.vel[i*3+2]=vz;
      this.life[i]=life;this.maxLife[i]=life;this.grav[i]=grav||0;
      this.col[i*3]=r;this.col[i*3+1]=g;this.col[i*3+2]=b;
    },
    burst:function(x,y,z,count,speed,up,life,c1,c2,grav,spreadY){
      for(let k=0;k<count;k++){
        const a=rand(0,Math.PI*2),sp=speed*rand(0.25,1);
        const mix=Math.random();
        this.spawn(x+rand(-0.2,0.2),y+rand(-0.2,0.2),z+rand(-0.2,0.2),
          Math.cos(a)*sp,up*rand(0.3,1.15),Math.sin(a)*sp,life*rand(0.55,1.25),
          lerp(c1[0],c2[0],mix),lerp(c1[1],c2[1],mix),lerp(c1[2],c2[2],mix),grav);
      }
    },
    update:function(dt){
      for(let i=0;i<this.n;i++){
        if(this.life[i]<=0)continue;
        this.life[i]-=dt;
        if(this.life[i]<=0){this.pos[i*3+1]=-50;continue;}
        this.vel[i*3+1]-=this.grav[i]*dt;
        const drag=Math.max(0,1-1.6*dt);
        this.vel[i*3]*=drag;this.vel[i*3+2]*=drag;
        this.pos[i*3]+=this.vel[i*3]*dt;this.pos[i*3+1]+=this.vel[i*3+1]*dt;this.pos[i*3+2]+=this.vel[i*3+2]*dt;
        if(this.pos[i*3+1]<0.05){this.pos[i*3+1]=0.05;this.vel[i*3+1]*=-0.35;}
      }
      this.geo.attributes.position.needsUpdate=true;
      this.geo.attributes.color.needsUpdate=true;
    }};
}
let sparks,dust,arcs=[],rings=[],pillar;
function buildEffects(){
  sparks=makeParticles(2600,0.34,true,0.95);
  dust=makeParticles(1400,0.85,false,0.34);
  for(let i=0;i<14;i++){
    const m=new THREE.Mesh(new THREE.RingGeometry(2.5,4.1,26,1,0,2.15),
      new THREE.MeshBasicMaterial({color:0xffd75e,transparent:true,opacity:0,side:THREE.DoubleSide,
        depthWrite:false,blending:THREE.AdditiveBlending}));
    m.visible=false;group.add(m);arcs.push({mesh:m,t:9,dur:0.22,spin:0});
  }
  for(let i=0;i<10;i++){
    const m=new THREE.Mesh(new THREE.RingGeometry(0.86,1,44),
      new THREE.MeshBasicMaterial({color:0xffb52e,transparent:true,opacity:0,side:THREE.DoubleSide,
        depthWrite:false,blending:THREE.AdditiveBlending}));
    m.rotation.x=-Math.PI/2;m.visible=false;group.add(m);
    rings.push({mesh:m,t:9,dur:0.55,maxR:8});
  }
  pillar=new THREE.Mesh(new THREE.CylinderGeometry(2.6,4.4,17,20,1,true),
    new THREE.MeshBasicMaterial({color:0xff6a1a,transparent:true,opacity:0,side:THREE.DoubleSide,
      depthWrite:false,blending:THREE.AdditiveBlending}));
  pillar.visible=false;group.add(pillar);
}
function spawnArc(angle,tilt,scale,color){
  const a=arcs.find(x=>x.t>=x.dur)||arcs[0];
  a.t=0;a.mesh.visible=true;
  a.mesh.material.color.setHex(color||0xffd75e);
  a.mesh.position.set(P.pos.x,1.55,P.pos.z);
  a.mesh.rotation.set(-Math.PI/2+tilt,0,0);
  a.mesh.rotateY(0);a.spin=angle;a.baseScale=scale||1;
  a.mesh.rotation.order='YXZ';a.mesh.rotation.y=angle;a.mesh.rotation.x=-Math.PI/2+tilt;
}
function spawnRing(x,z,maxR,color,dur,y){
  const r=rings.find(v=>v.t>=v.dur)||rings[0];
  r.t=0;r.maxR=maxR;r.dur=dur||0.55;r.mesh.visible=true;
  r.mesh.material.color.setHex(color||0xffb52e);
  r.mesh.position.set(x,y||0.16,z);
}
function updateEffects(dt){
  sparks.update(dt);dust.update(dt);
  arcs.forEach(a=>{
    if(a.t>=a.dur){a.mesh.visible=false;return;}
    a.t+=dt;const k=a.t/a.dur;
    const s=(a.baseScale||1)*(0.72+k*0.65);
    a.mesh.scale.set(s,s,s);
    a.mesh.material.opacity=0.6*(1-k);
    a.mesh.rotation.y=a.spin-k*1.5;
  });
  rings.forEach(r=>{
    if(r.t>=r.dur){r.mesh.visible=false;return;}
    r.t+=dt;const k=r.t/r.dur,e=1-Math.pow(1-k,2.4);
    const s=Math.max(0.01,r.maxR*e);r.mesh.scale.set(s,s,s);
    r.mesh.material.opacity=0.85*(1-k);
  });
  M.scorchPool.forEach(s=>{
    if(s.life<=0)return;s.life-=dt;
    s.mesh.material.opacity=clamp(s.life/6,0,1)*0.62;
    if(s.life<=0)s.mesh.visible=false;
  });
}

/* ---------- 音效（WebAudio 程序合成） ---------- */
const AudioSys={ctx:null,master:null,drumT:0,beat:0,
  init:function(){
    if(this.ctx)return true;
    try{
      this.ctx=new (window.AudioContext||window.webkitAudioContext)();
      this.master=this.ctx.createGain();this.master.gain.value=0.55;this.master.connect(this.ctx.destination);
      const len=this.ctx.sampleRate*1.2,buf=this.ctx.createBuffer(1,len,this.ctx.sampleRate);
      const d=buf.getChannelData(0);for(let i=0;i<len;i++)d[i]=Math.random()*2-1;
      this.noiseBuf=buf;return true;
    }catch(e){return false;}
  },
  noise:function(dur,fType,f0,f1,gain,q){
    if(!this.ctx||!soundOn)return;const t=this.ctx.currentTime;
    const src=this.ctx.createBufferSource();src.buffer=this.noiseBuf;src.loop=true;
    const f=this.ctx.createBiquadFilter();f.type=fType;f.Q.value=q||0.8;
    f.frequency.setValueAtTime(f0,t);f.frequency.exponentialRampToValueAtTime(Math.max(30,f1),t+dur);
    const g=this.ctx.createGain();g.gain.setValueAtTime(gain,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    src.connect(f);f.connect(g);g.connect(this.master);src.start(t);src.stop(t+dur+0.05);
  },
  tone:function(dur,type,f0,f1,gain){
    if(!this.ctx||!soundOn)return;const t=this.ctx.currentTime;
    const o=this.ctx.createOscillator();o.type=type;
    o.frequency.setValueAtTime(f0,t);o.frequency.exponentialRampToValueAtTime(Math.max(24,f1),t+dur);
    const g=this.ctx.createGain();g.gain.setValueAtTime(gain,t);
    g.gain.exponentialRampToValueAtTime(0.001,t+dur);
    o.connect(g);g.connect(this.master);o.start(t);o.stop(t+dur+0.05);
  },
  drum:function(big){this.tone(big?0.5:0.32,'sine',big?118:96,42,big?0.85:0.55);
    this.noise(0.12,'lowpass',900,240,big?0.3:0.16);},
  whoosh:function(){this.noise(0.22,'bandpass',420,2400,0.34,2.2);},
  hit:function(n){this.noise(0.13,'bandpass',2600,700,0.4,1.4);this.tone(0.16,'triangle',190,70,0.42);
    if(n>4)this.tone(0.3,'sine',130,48,0.55);},
  land:function(){this.noise(0.16,'lowpass',420,90,0.22);this.tone(0.18,'sine',84,40,0.3);},
  explosion:function(){this.noise(1.5,'lowpass',3200,60,1.0);this.tone(1.3,'sine',150,30,1.0);
    this.noise(0.5,'bandpass',900,180,0.5,1);},
  charge:function(){this.tone(0.6,'sawtooth',90,420,0.16);this.noise(0.6,'bandpass',300,1800,0.2,3);},
  hurt:function(){this.tone(0.18,'square',220,110,0.16);},
  update:function(dt){
    if(!this.ctx||!soundOn)return;
    this.drumT-=dt;
    if(this.drumT<=0){this.beat++;this.drum(this.beat%4===1);if(this.beat%2===0)this.noise(0.06,'highpass',5000,7000,0.05);
      this.drumT=0.46;}
  }
};

/* ---------- 戰鬥狀態 ---------- */
const G={combo:0,comboTimer:0,comboPop:0,kills:0,time:0,hitstop:0,slowmo:0,shake:0,
  camYaw:Math.PI,camPitch:0.42,camDist:13.5,cineT:0,cineIdx:0,autoAtkT:0,autoMusouCd:6,fps:60};
const keys={};let joyVec={x:0,y:0};
const ATTACKS=[
  {dur:0.36,range:4.6,arc:2.5,dmg:32,knock:13,up:5.5,tilt:0.12},   // 橫掃
  {dur:0.36,range:4.8,arc:2.2,dmg:34,knock:15,up:6.5,tilt:-0.55},  // 斜劈
  {dur:0.44,range:5.0,arc:6.3,dmg:38,knock:17,up:7.5,tilt:0.05},   // 迴旋
  {dur:0.42,range:5.4,arc:1.5,dmg:48,knock:20,up:11,tilt:0.75},    // 上挑
];
/* 姿勢關鍵影格：[蓄勢, 出招, 收招] shR/elR/shL/elL/bodyY/bodyRX/bodyRY/hipL/hipR */
const POSES=[
  [[-0.4,0,-2.2],-0.5,[-0.5,0,0.7],-0.8,-0.1,0.12,0.65,0.5,-0.4],
  [[-1.5,0,0.9],-0.15,[-0.9,0,-0.5],-0.4,-0.16,0.3,-0.7,-0.55,0.5],
  [[-0.2,0,-0.7],-0.9,[-0.2,0,0.7],-0.9,0,0.05,0.2,0.2,-0.2],
];
const POSES2=[ // 斜劈
  [[-2.7,0,-0.7],-0.9,[-0.4,0,0.6],-0.7,0.04,-0.18,0.5,-0.4,0.45],
  [[-0.5,0,1.15],-0.1,[-1.1,0,-0.6],-0.5,-0.2,0.42,-0.55,0.55,-0.5],
  [[-0.3,0,0.5],-0.7,[-0.3,0,0.5],-0.8,0,0.1,-0.15,0.15,-0.15],
];
const POSES3=[ // 迴旋
  [[-1.3,0,-2.4],-0.4,[-1.3,0,2.4],-0.4,-0.12,0.22,0.9,0.45,-0.45],
  [[-1.45,0,2.2],-0.25,[-1.45,0,-2.2],-0.25,-0.14,0.26,-2.6,-0.5,0.5],
  [[-0.8,0,0.9],-0.6,[-0.8,0,-0.9],-0.6,0,0.08,-3.4,0.2,-0.2],
];
const POSES4=[ // 上挑
  [[0.75,0,-0.9],-1.25,[-0.7,0,0.8],-0.6,-0.24,0.38,0.45,0.7,-0.65],
  [[-2.95,0,0.35],-0.12,[-1.6,0,-0.9],-0.35,0.1,-0.24,-0.4,-0.7,0.6],
  [[-2.3,0,0.6],-0.5,[-1.0,0,-0.6],-0.6,0.02,-0.05,-0.2,-0.3,0.3],
];
const ALL_POSES=[POSES,POSES2,POSES3,POSES4];
function poseLerp(a,b,t,out){
  for(let i=0;i<a.length;i++){
    if(Array.isArray(a[i]))out[i]=[lerp(a[i][0],b[i][0],t),lerp(a[i][1],b[i][1],t),lerp(a[i][2],b[i][2],t)];
    else out[i]=lerp(a[i],b[i],t);
  }
  return out;
}
const curPose=[[-0.3,0,-0.25],-0.5,[-0.3,0,0.25],-0.5,0,0.05,0,0,0];
function applyPose(p){
  lubu.armR.sh.rotation.set(p[0][0],p[0][1],p[0][2]);
  lubu.armR.el.rotation.x=p[1];
  lubu.armL.sh.rotation.set(p[2][0],p[2][1],p[2][2]);
  lubu.armL.el.rotation.x=p[3];
  lubu.body.position.y=0.98+p[4];
  lubu.body.rotation.x=p[5];
  lubu.torso.rotation.y=p[6];
  lubu.legL.hip.rotation.x=p[7];lubu.legR.hip.rotation.x=p[8];
  lubu.legL.knee.rotation.x=Math.max(0,-p[7])*0.9+0.08;
  lubu.legR.knee.rotation.x=Math.max(0,-p[8])*0.9+0.08;
}
function startAttack(){
  if(P.musouT>=0||P.deadT>0)return;
  if(P.attackT>=0){P.buffered=true;return;}
  P.attackT=0;P.hitDone=false;
  AudioSys.whoosh();
}
function doAttackHit(){
  const atk=ATTACKS[P.attackStage];
  const fx=Math.sin(P.angle),fz=Math.cos(P.angle);
  let hits=0;
  for(const s of soldiers){
    if(s.state==='dead')continue;
    const dx=s.pos.x-P.pos.x,dz=s.pos.z-P.pos.z;
    const d=Math.hypot(dx,dz);
    if(d>atk.range+0.6)continue;
    if(atk.arc<6){
      const dot=(dx*fx+dz*fz)/(d||1);
      if(dot<Math.cos(atk.arc/2))continue;
    }
    hits++;
    const nx=d>0.01?dx/d:fx,nz=d>0.01?dz/d:fz;
    damageSoldier(s,atk.dmg,nx*atk.knock+fx*4,nz*atk.knock+fz*4,atk.up*rand(0.8,1.2));
  }
  spawnArc(P.angle+(P.attackStage%2?-0.7:0.7),atk.tilt,1.05);
  spawnArc(P.angle+(P.attackStage%2?-0.35:0.35),atk.tilt+0.22,0.8,0xfff0b0);
  if(hits>0){
    G.combo+=hits;G.comboTimer=4;G.comboPop=1;
    P.gauge=clamp(P.gauge+hits*1.7,0,100);
    G.hitstop=Math.max(G.hitstop,hits>=6?0.075:0.04);
    G.shake=Math.max(G.shake,clamp(0.14+hits*0.035,0,0.55));
    AudioSys.hit(hits);
    const hx=P.pos.x+fx*3.2,hz=P.pos.z+fz*3.2;
    sparks.burst(hx,1.5,hz,Math.min(90,16+hits*7),7,4.5,0.55,[1,0.82,0.3],[1,0.42,0.12],9);
    dust.burst(hx,0.5,hz,Math.min(36,6+hits*3),3.4,1.6,0.9,[0.55,0.42,0.3],[0.4,0.3,0.22],2.2);
    if(hits>=8)spawnRing(P.pos.x,P.pos.z,5.4,0xffd75e,0.4);
  }
  updateUI();
}
function damageSoldier(s,dmg,vx,vz,vy){
  s.hp-=dmg;
  s.vel.x=vx;s.vel.z=vz;s.vy=vy;s.y=Math.max(s.y,0.05);
  s.state='fly';s.t=0;s.spin=rand(5,11)*(Math.random()<0.5?-1:1);
  s.angle=Math.atan2(-vx,-vz)+rand(-0.5,0.5);
  if(s.hp<=0&&!s.deadCounted){s.deadCounted=true;G.kills++;}
}
function startMusou(){
  if(P.musouT>=0||P.deadT>0)return false;
  if(P.gauge<50)return false;
  P.gauge=Math.max(0,P.gauge-50);
  P.musouT=0;P.musouBlasted=false;P.attackT=-1;
  G.slowmo=0.62;AudioSys.charge();
  showBanner('炎爆');
  updateUI();return true;
}
function musouBlast(){
  P.musouBlasted=true;
  G.shake=1.25;G.hitstop=0.09;G.slowmo=Math.max(G.slowmo,0.4);
  AudioSys.explosion();
  let hits=0;
  for(const s of soldiers){
    if(s.state==='dead')continue;
    const dx=s.pos.x-P.pos.x,dz=s.pos.z-P.pos.z,d=Math.hypot(dx,dz);
    if(d>14)continue;
    hits++;
    const nx=d>0.1?dx/d:rand(-1,1),nz=d>0.1?dz/d:rand(-1,1);
    const power=clamp(30-d*1.25,11,30);
    damageSoldier(s,120,nx*power,nz*power,rand(10,17));
  }
  G.combo+=hits;G.comboTimer=3.5;G.comboPop=1.4;
  pillar.position.set(P.pos.x,8.5,P.pos.z);pillar.visible=true;pillar.material.opacity=0.75;
  pillar.scale.set(0.4,1,0.4);
  spawnRing(P.pos.x,P.pos.z,15,0xff7a26,0.85,0.22);
  spawnRing(P.pos.x,P.pos.z,10,0xffd75e,0.6,0.5);
  spawnRing(P.pos.x,P.pos.z,19,0xc8401a,1.1,0.12);
  sparks.burst(P.pos.x,1,P.pos.z,520,17,15,1.35,[1,0.75,0.22],[0.92,0.26,0.05],10);
  sparks.burst(P.pos.x,0.5,P.pos.z,220,23,6,0.9,[1,0.9,0.45],[1,0.5,0.1],7);
  dust.burst(P.pos.x,0.6,P.pos.z,150,13,5,1.8,[0.5,0.36,0.26],[0.28,0.2,0.16],2.5);
  const sc=M.scorchPool.find(v=>v.life<=0)||M.scorchPool[0];
  sc.mesh.position.x=P.pos.x;sc.mesh.position.z=P.pos.z;
  sc.mesh.scale.set(9,9,9);sc.mesh.visible=true;sc.life=14;sc.mesh.material.opacity=0.62;
  updateUI();
}
function hurtPlayer(dmg){
  if(P.musouT>=0||P.deadT>0||P.hurtT>0.25)return;
  P.hp-=dmg;P.hurtT=0.45;G.shake=Math.max(G.shake,0.3);
  AudioSys.hurt();
  const h=document.getElementById('musouHurt');
  if(h){h.style.opacity='1';setTimeout(()=>{h.style.opacity='0';},130);}
  if(P.hp<=0){
    P.hp=0;P.deadT=2.6;showBanner('再起');
    G.combo=0;
  }
  updateUI();
}

/* ---------- 更新 ---------- */
function updateSoldiers(dt){
  const px=P.pos.x,pz=P.pos.z;
  for(const s of soldiers){
    s.t+=dt;s.phase+=dt*(s.state==='run'?1:0.25);
    if(s.state==='fly'){
      s.vy-=24*dt;s.y+=s.vy*dt;
      s.pos.x+=s.vel.x*dt;s.pos.z+=s.vel.z*dt;
      s.vel.x*=Math.max(0,1-0.55*dt);s.vel.z*=Math.max(0,1-0.55*dt);
      s.tumbleX+=s.spin*dt;s.tumbleZ+=s.spin*0.37*dt;
      if(s.y<=0){
        s.y=0;s.tumbleX=-Math.PI/2+rand(-0.25,0.25);s.tumbleZ=rand(-0.3,0.3);
        dust.burst(s.pos.x,0.3,s.pos.z,9,2.2,1.4,0.8,[0.55,0.42,0.3],[0.4,0.3,0.22],2);
        const dP=Math.hypot(s.pos.x-px,s.pos.z-pz);
        if(dP<17)AudioSys.land();
        s.state=s.hp<=0?'dead':'down';s.t=0;
      }
    }else if(s.state==='down'){
      if(s.t>rand(0.9,1.5)){s.state='getup';s.t=0;}
    }else if(s.state==='getup'){
      const k=clamp(s.t/0.55,0,1);
      s.tumbleX=lerp(-Math.PI/2,0,k*k);s.tumbleZ=lerp(s.tumbleZ,0,k);
      if(k>=1){s.state='run';s.tumbleX=0;s.tumbleZ=0;}
    }else if(s.state==='dead'){
      if(s.t>2.4)respawnSoldier(s,false);
    }else{
      // 包圍站位：環繞玩家，整圈緩慢轉動
      const slotA=s.slotA+G.time*0.055;
      const tx=px+Math.cos(slotA)*s.slotR,tz=pz+Math.sin(slotA)*s.slotR;
      const dx=tx-s.pos.x,dz=tz-s.pos.z,d=Math.hypot(dx,dz);
      const dP=Math.hypot(px-s.pos.x,pz-s.pos.z);
      s.atkCd-=dt;
      if(s.state==='attack'){
        if(s.t>0.34&&!s.atkHit){
          s.atkHit=true;
          if(dP<2.7)hurtPlayer(rand(2.2,4.2));
        }
        if(s.t>0.72){s.state='run';s.atkCd=rand(1.1,2.8);}
      }else if(dP<2.05&&s.atkCd<=0&&P.deadT<=0){
        s.state='attack';s.t=0;s.atkHit=false;
        s.angle=Math.atan2(px-s.pos.x,pz-s.pos.z);
      }else if(d>0.35){
        const sp=s.speed*clamp(d/3.2,0.35,1.35);
        s.pos.x+=dx/d*sp*dt;s.pos.z+=dz/d*sp*dt;
        const targetA=Math.atan2(dx,dz);
        let da=targetA-s.angle;
        while(da>Math.PI)da-=Math.PI*2;while(da<-Math.PI)da+=Math.PI*2;
        s.angle+=da*clamp(dt*7,0,1);
      }else{
        s.angle=Math.atan2(px-s.pos.x,pz-s.pos.z);
      }
    }
    // 戰場邊界
    const dc=Math.hypot(s.pos.x,s.pos.z-2);
    if(dc>57&&s.state!=='fly'){s.pos.x*=57/dc;s.pos.z=2+(s.pos.z-2)*57/dc;}
  }
  // 分離（避免重疊成一團）
  for(let i=0;i<SOLDIER_N;i++){
    const a=soldiers[i];if(a.state==='fly'||a.state==='dead')continue;
    for(let j=i+1;j<SOLDIER_N;j++){
      const b=soldiers[j];if(b.state==='fly'||b.state==='dead')continue;
      const dx=b.pos.x-a.pos.x,dz=b.pos.z-a.pos.z,d2=dx*dx+dz*dz;
      if(d2>0.72||d2<0.0001)continue;
      const d=Math.sqrt(d2),push=(0.85-d)*0.5/d;
      a.pos.x-=dx*push;a.pos.z-=dz*push;b.pos.x+=dx*push;b.pos.z+=dz*push;
    }
  }
  updateSoldierMatrices();
}
function nearestSoldier(){
  let best=null,bd=1e9;
  for(const s of soldiers){
    if(s.state==='dead'||s.state==='down')continue;
    const d=(s.pos.x-P.pos.x)*(s.pos.x-P.pos.x)+(s.pos.z-P.pos.z)*(s.pos.z-P.pos.z);
    if(d<bd){bd=d;best=s;}
  }
  return best;
}
function countNear(r){
  let n=0;
  for(const s of soldiers){
    if(s.state==='dead')continue;
    if(Math.hypot(s.pos.x-P.pos.x,s.pos.z-P.pos.z)<r)n++;
  }
  return n;
}
let autoTarget=null,autoRetarget=0,autoMoveA=0;
function autoControl(dt){
  autoRetarget-=dt;G.autoAtkT-=dt;G.autoMusouCd-=dt;
  if(autoRetarget<=0){autoTarget=nearestSoldier();autoRetarget=0.7;}
  let mx=0,mz=0;
  if(autoTarget){
    const dx=autoTarget.pos.x-P.pos.x,dz=autoTarget.pos.z-P.pos.z,d=Math.hypot(dx,dz);
    if(d>2.6||countNear(5)<7){mx=dx/d;mz=dz/d;
      if(d<4.2&&G.autoAtkT<=0){startAttack();G.autoAtkT=rand(0.3,0.44);}}
    else{
      const want=Math.atan2(dx,dz);
      let da=want-P.angle;while(da>Math.PI)da-=Math.PI*2;while(da<-Math.PI)da+=Math.PI*2;
      P.angle+=da*clamp(dt*10,0,1);
      if(G.autoAtkT<=0){startAttack();G.autoAtkT=rand(0.3,0.44);}
    }
    // 偶爾換位衝向人堆
    autoMoveA-=dt;
    if(autoMoveA<=0){autoMoveA=rand(2.5,4.5);autoTarget=null;autoRetarget=0;}
  }
  if(P.gauge>=50&&G.autoMusouCd<=0&&(countNear(12)>=16||P.gauge>=100)){
    if(startMusou())G.autoMusouCd=rand(9,13);
  }
  P.gauge=clamp(P.gauge+dt*2.1,0,100); // 展示模式無雙累積較快
  return {x:mx,z:mz};
}
function manualControl(dt){
  let ix=0,iz=0;
  if(keys['w']||keys['arrowup'])iz+=1;
  if(keys['s']||keys['arrowdown'])iz-=1;
  if(keys['a']||keys['arrowleft'])ix-=1;
  if(keys['d']||keys['arrowright'])ix+=1;
  ix+=joyVec.x;iz-=joyVec.y;
  const m=Math.hypot(ix,iz);
  if(m<0.08)return {x:0,z:0};
  ix/=Math.max(1,m);iz/=Math.max(1,m);
  const fx=Math.sin(G.camYaw),fz=Math.cos(G.camYaw);
  const rx=fz,rz=-fx;
  return {x:fx*iz+rx*ix,z:fz*iz+rz*ix};
}
function updatePlayer(dt){
  P.hurtT=Math.max(0,P.hurtT-dt);
  P.dashCd=Math.max(0,P.dashCd-dt);
  if(P.deadT>0){
    P.deadT-=dt;
    lubu.body.rotation.x=lerp(lubu.body.rotation.x,-1.25,dt*5);
    if(P.deadT<=0){P.hp=P.maxHp;P.pos.set(0,0,16);lubu.body.rotation.x=0;updateUI();}
    lubu.root.position.copy(P.pos);lubu.root.rotation.y=P.angle;
    return;
  }
  const move=autoMode?autoControl(dt):manualControl(dt);
  const moveMag=Math.hypot(move.x,move.z);
  P.moving=moveMag>0.1&&P.attackT<0&&P.musouT<0;
  let speed=7.4;
  if(P.dashT>0){P.dashT-=dt;speed=19;
    sparks.burst(P.pos.x,0.8,P.pos.z,3,1.4,1.2,0.4,[1,0.8,0.35],[1,0.45,0.1],2);
  }
  if(P.attackT>=0)speed=1.6;
  if(P.musouT>=0)speed=0;
  if(moveMag>0.1){
    const want=Math.atan2(move.x,move.z);
    if(P.attackT<0){
      let da=want-P.angle;while(da>Math.PI)da-=Math.PI*2;while(da<-Math.PI)da+=Math.PI*2;
      P.angle+=da*clamp(dt*13,0,1);
    }
    P.pos.x+=move.x*speed*dt;P.pos.z+=move.z*speed*dt;
  }
  const dc=Math.hypot(P.pos.x,P.pos.z-2);
  if(dc>54){P.pos.x*=54/dc;P.pos.z=2+(P.pos.z-2)*54/dc;}
  P.speedNow=lerp(P.speedNow,P.moving?speed:0,dt*8);
  P.runPhase+=dt*(2.2+P.speedNow*1.25);
  P.hp=clamp(P.hp+dt*1.1,0,P.maxHp);
  // 攻擊連段
  if(P.attackT>=0){
    const atk=ATTACKS[P.attackStage];
    P.attackT+=dt;
    const t=P.attackT/atk.dur;
    if(!P.hitDone&&t>=0.42){P.hitDone=true;doAttackHit();}
    const poses=ALL_POSES[P.attackStage];
    if(t<0.38)poseLerp(poses[0],poses[1],Math.pow(t/0.38,1.6),curPose);
    else poseLerp(poses[1],poses[2],clamp((t-0.38)/0.62,0,1),curPose);
    if(t>=1){
      P.attackStage=(P.attackStage+1)%4;
      if(P.buffered||(!autoMode&&keys['j'])||(autoMode&&countNear(4.6)>=2)){
        P.buffered=false;P.attackT=0;P.hitDone=false;AudioSys.whoosh();
      }else{P.attackT=-1;P.attackStage=0;}
    }
    applyPose(curPose);
  }else if(P.musouT>=0){
    P.musouT+=dt;
    const t=P.musouT;
    if(t<0.55){ // 蓄力下蹲
      const k=t/0.55;
      poseLerp([[-0.3,0,-0.6],-0.7,[-0.3,0,0.6],-0.7,-0.05,0.15,0,0.25,-0.25],
        [[0.8,0,-1.1],-1.35,[-0.9,0,1.0],-0.9,-0.42,0.5,0.55,0.85,-0.85],k,curPose);
      applyPose(curPose);
      sparks.burst(P.pos.x,0.4,P.pos.z,7,4.5,5.5,0.55,[1,0.72,0.2],[0.95,0.3,0.05],4);
      lubu.root.position.y=0;
    }else if(t<0.95){ // 躍起
      const k=(t-0.55)/0.4;
      poseLerp([[0.8,0,-1.1],-1.35,[-0.9,0,1.0],-0.9,-0.42,0.5,0.55,0.85,-0.85],
        [[-3.05,0,0.25],-0.1,[-2.2,0,-1.1],-0.3,0.12,-0.3,-0.35,-0.75,0.65],k,curPose);
      applyPose(curPose);
      lubu.root.position.y=Math.sin(k*Math.PI)*3.1;
      P.angle+=dt*7;
    }else{
      if(!P.musouBlasted){lubu.root.position.y=0;musouBlast();}
      const k=clamp((t-0.95)/0.65,0,1);
      poseLerp([[-3.05,0,0.25],-0.1,[-2.2,0,-1.1],-0.3,0.12,-0.3,-0.35,-0.75,0.65],
        [[-0.55,0,1.25],-0.25,[-1.2,0,-0.8],-0.5,-0.3,0.55,-0.6,0.8,-0.8],Math.pow(k,0.6),curPose);
      applyPose(curPose);
      if(pillar.visible){
        pillar.scale.x=pillar.scale.z=lerp(pillar.scale.x,2.5,dt*7);
        pillar.material.opacity=Math.max(0,pillar.material.opacity-dt*1.15);
        if(pillar.material.opacity<=0)pillar.visible=false;
      }
      if(t>1.75){P.musouT=-1;pillar.visible=false;}
    }
  }else if(P.moving){
    const sw=Math.sin(P.runPhase*2.6);
    poseLerp([[sw*0.75-0.25,0,-0.32],-0.75,[-sw*0.75-0.25,0,0.32],-0.75,
      Math.abs(Math.cos(P.runPhase*2.6))*0.09-0.04,0.3,sw*0.16,sw*0.95,-sw*0.95],
      [[sw*0.75-0.25,0,-0.32],-0.75,[-sw*0.75-0.25,0,0.32],-0.75,
      Math.abs(Math.cos(P.runPhase*2.6))*0.09-0.04,0.3,sw*0.16,sw*0.95,-sw*0.95],0,curPose);
    applyPose(curPose);
    lubu.root.position.y=0;
  }else{
    const br=Math.sin(G.time*2.1)*0.035;
    poseLerp([[-0.32+br,0,-0.3],-0.62,[-0.32-br,0,0.3],-0.62,br*0.6,0.07,Math.sin(G.time*0.7)*0.06,0.14,-0.14],
      [[-0.32+br,0,-0.3],-0.62,[-0.32-br,0,0.3],-0.62,br*0.6,0.07,Math.sin(G.time*0.7)*0.06,0.14,-0.14],0,curPose);
    applyPose(curPose);
    lubu.root.position.y=0;
  }
  lubu.root.position.x=P.pos.x;lubu.root.position.z=P.pos.z;
  lubu.root.rotation.y=P.angle;
  lubu.blob.position.set(P.pos.x,0.04,P.pos.z);
  const blobS=clamp(1.15-lubu.root.position.y*0.13,0.45,1.15);
  lubu.blob.scale.set(blobS,blobS,blobS);
  // 披風與雉雞翎擺動
  const capePos=lubu.cape.geometry.attributes.position;
  const wind=0.35+P.speedNow*0.16+(P.musouT>=0?1.1:0);
  for(let i=0;i<capePos.count;i++){
    const bx=lubu.capeBase[i*3],by=lubu.capeBase[i*3+1];
    const depth=-by/1.95;
    capePos.setZ(i,Math.sin(G.time*7+by*3.2+bx*2.4)*0.14*depth*wind-depth*depth*wind*0.55);
    capePos.setX(i,bx*(1+depth*0.22)+Math.sin(G.time*3.4+by*2)*0.05*depth);
  }
  capePos.needsUpdate=true;
  lubu.cape.geometry.computeVertexNormals();
  lubu.feathers.forEach((f,i)=>{
    f.rotation.x=Math.sin(G.time*5.2+i*2.1)*0.09-P.speedNow*0.028;
    f.rotation.z=Math.sin(G.time*4.1+i*3.3)*0.07;
  });
  lubu.head.rotation.y=clamp(Math.sin(G.time*0.6)*0.14,-0.3,0.3);
}
function updateCamera(dt){
  G.cineT-=dt;
  let dist=G.camDist,pitch=G.camPitch;
  if(autoMode){
    if(G.cineT<=0){G.cineT=rand(5,7.5);G.cineIdx=(G.cineIdx+1)%4;}
    const presets=[{d:13.5,p:0.42},{d:10.5,p:0.3},{d:17,p:0.62},{d:12,p:0.24}];
    const pr=presets[G.cineIdx];
    G.camDist=lerp(G.camDist,pr.d,dt*0.7);
    G.camPitch=lerp(G.camPitch,pr.p,dt*0.7);
    G.camYaw+=dt*0.14;
    dist=G.camDist;pitch=G.camPitch;
  }
  if(P.musouT>=0){
    const t=P.musouT;
    if(t<0.95){dist=lerp(dist,6.2,clamp(t/0.55,0,1));pitch=lerp(pitch,0.2,0.6);G.camYaw+=dt*1.5;}
    else{dist=lerp(7,15.5,clamp((t-0.95)/0.8,0,1));pitch=lerp(pitch,0.5,0.5);}
  }
  const fx=Math.sin(G.camYaw),fz=Math.cos(G.camYaw);
  const cx=P.pos.x-fx*Math.cos(pitch)*dist;
  const cz=P.pos.z-fz*Math.cos(pitch)*dist;
  const cy=Math.max(1.6,2.1+Math.sin(pitch)*dist);
  camera.position.lerp(tmpV.set(cx,cy,cz),clamp(dt*7.5,0,1));
  if(G.shake>0.003){
    camera.position.x+=rand(-1,1)*G.shake*0.34;
    camera.position.y+=rand(-1,1)*G.shake*0.26;
    camera.position.z+=rand(-1,1)*G.shake*0.34;
    G.shake*=Math.max(0,1-dt*6.5);
  }
  camera.lookAt(P.pos.x+fx*2.2,2.0+lubu.root.position.y*0.55,P.pos.z+fz*2.2);
  if(M.sunLight){
    M.sunLight.position.set(P.pos.x-55,68,P.pos.z-80);
    M.sunLight.target.position.copy(P.pos);
  }
}
function updateAmbient(dt){
  flags.forEach(f=>{
    const pos=f.mesh.geometry.attributes.position;
    for(let i=0;i<pos.count;i++){
      const bx=f.base[i*3],by=f.base[i*3+1];
      pos.setZ(i,Math.sin(G.time*6.2+f.phase+bx*1.7)*0.16*(bx/3.4+0.25));
      pos.setY(i,by+Math.sin(G.time*4.4+f.phase+bx*1.2)*0.07*(bx/3.4+0.2));
    }
    pos.needsUpdate=true;
  });
  braziers.forEach(b=>{
    const fl=0.88+Math.sin(G.time*11+b.phase)*0.16+Math.sin(G.time*23+b.phase*2)*0.08;
    b.fire.scale.set(fl,fl*rand(0.96,1.08),fl);
    b.light.intensity=1.05+Math.sin(G.time*13+b.phase)*0.22;
    if(Math.random()<dt*7)
      sparks.spawn(b.x+rand(-0.3,0.3),2.7,b.z+rand(-0.3,0.3),rand(-0.4,0.4),rand(1.6,2.8),rand(-0.4,0.4),
        rand(0.5,1),1,0.62,0.18,-1.5);
  });
}

/* ---------- UI ---------- */
let ui={};
function buildUI(){
  const style=document.createElement('style');
  style.textContent=
  '#musouUI{position:fixed;inset:0;z-index:18;pointer-events:none;display:none;'+
  'font-family:"Noto Serif TC","PMingLiU","Microsoft JhengHei",serif;color:#f5e6c8;text-shadow:0 2px 8px rgba(0,0,0,.85)}'+
  '#musouTitle{position:absolute;left:26px;top:64px}'+
  '#musouTitle h1{margin:0;font-size:62px;letter-spacing:13px;line-height:1;font-weight:900;'+
  'background:linear-gradient(180deg,#fff3c4,#ffd75e 48%,#b8860b 82%,#ffe9a8);-webkit-background-clip:text;background-clip:text;color:transparent;'+
  'filter:drop-shadow(0 3px 0 #5c0d0d) drop-shadow(0 6px 14px rgba(0,0,0,.8))}'+
  '#musouTitle .sub{margin-top:5px;font-size:16px;letter-spacing:6px;color:#ffb3a0}'+
  '#musouTitle .line{height:3px;width:265px;margin-top:7px;background:linear-gradient(90deg,#c8102e,#ffd75e,transparent)}'+
  '#musouCombo{position:absolute;right:34px;top:118px;text-align:right;transform-origin:right center}'+
  '#musouComboNum{font-size:100px;font-weight:900;font-style:italic;line-height:.95;'+
  'background:linear-gradient(180deg,#fff8d6,#ffd75e 52%,#c8860a);-webkit-background-clip:text;background-clip:text;color:transparent;'+
  'filter:drop-shadow(0 4px 0 #6b0f0f) drop-shadow(0 8px 18px rgba(0,0,0,.85))}'+
  '#musouComboLabel{font-size:25px;letter-spacing:10px;color:#ffe9a8}'+
  '#musouKills{position:absolute;right:38px;top:278px;font-size:21px;letter-spacing:3px;text-align:right}'+
  '#musouKills b{color:#ff5a3c;font-size:29px}'+
  '#musouBars{position:absolute;left:26px;bottom:28px;width:335px}'+
  '.musouBarLabel{display:flex;justify-content:space-between;font-size:15px;letter-spacing:4px;margin:8px 2px 4px;color:#ffe9a8}'+
  '.musouBar{height:16px;border:2px solid rgba(255,215,94,.85);background:rgba(0,0,0,.62);transform:skewX(-14deg);overflow:hidden}'+
  '.musouFill{height:100%;transition:width .12s}'+
  '#musouHpFill{background:linear-gradient(90deg,#7d0d12,#e02a1e,#ff7a4d);width:100%}'+
  '#musouGaugeFill{background:linear-gradient(90deg,#8a5a00,#ffd75e,#fff3c4);width:35%}'+
  '#musouGaugeFill.full{animation:musouPulse .55s infinite alternate}'+
  '@keyframes musouPulse{from{filter:brightness(1)}to{filter:brightness(1.7)}}'+
  '#musouHelp{position:absolute;left:26px;bottom:126px;font-size:14.5px;line-height:1.75}'+
  '#musouHelp b{color:#ffd75e}'+
  '#musouModeTag{position:absolute;left:50%;top:66px;transform:translateX(-50%);font-size:16px;letter-spacing:5px;'+
  'background:rgba(20,4,4,.55);padding:7px 20px;border:1px solid rgba(255,215,94,.45);border-radius:999px;white-space:nowrap}'+
  '#musouBtns{position:absolute;right:22px;top:64px;display:flex;gap:9px;pointer-events:auto}'+
  '.musouBtn{pointer-events:auto;cursor:pointer;border:1.5px solid #c8860a;background:rgba(24,6,6,.8);color:#ffe9a8;'+
  'padding:9px 15px;font-size:15px;letter-spacing:2px;font-family:inherit;border-radius:4px;min-height:42px}'+
  '#musouBanner{position:absolute;left:50%;top:36%;transform:translate(-50%,-50%);font-size:148px;font-weight:900;letter-spacing:26px;opacity:0;'+
  'background:linear-gradient(180deg,#fff8d6,#ffb52e 55%,#c8102e);-webkit-background-clip:text;background-clip:text;color:transparent;'+
  'filter:drop-shadow(0 6px 0 #4d0606) drop-shadow(0 0 42px rgba(255,90,0,.75))}'+
  '#musouBanner.show{animation:musouBannerIn 1.5s ease-out forwards}'+
  '@keyframes musouBannerIn{0%{opacity:0;transform:translate(-50%,-50%) scale(2.4)}18%{opacity:1;transform:translate(-50%,-50%) scale(1)}78%{opacity:1}100%{opacity:0;transform:translate(-50%,-54%) scale(.96)}}'+
  '#musouHurt{position:absolute;inset:0;background:radial-gradient(ellipse at center,transparent 52%,rgba(200,10,20,.55));opacity:0;transition:opacity .12s}'+
  '#musouFps{position:absolute;right:22px;bottom:16px;font-size:13px;color:rgba(255,233,168,.8)}'+
  '#musouJoy{position:absolute;left:32px;bottom:118px;width:126px;height:126px;border:2px solid rgba(255,215,94,.5);border-radius:50%;'+
  'background:rgba(0,0,0,.3);pointer-events:auto;touch-action:none;display:none}'+
  '#musouJoyKnob{position:absolute;left:38px;top:38px;width:50px;height:50px;border-radius:50%;background:rgba(255,215,94,.55)}'+
  '.musouTBtn{position:absolute;width:86px;height:86px;border-radius:50%;border:2px solid #c8860a;background:rgba(90,10,10,.62);'+
  'color:#ffe9a8;font-size:19px;letter-spacing:2px;pointer-events:auto;touch-action:none;font-family:inherit;display:none}'+
  '#musouBtnAtk{right:34px;bottom:126px}#musouBtnMusou{right:136px;bottom:94px;width:72px;height:72px;font-size:16px}'+
  '@media(max-width:900px){#musouTitle{top:104px}#musouTitle h1{font-size:36px;letter-spacing:7px}'+
  '#musouComboNum{font-size:58px}#musouCombo{top:150px}#musouKills{top:238px;font-size:16px}'+
  '#musouBars{width:225px;bottom:16px}#musouHelp{display:none}#musouBanner{font-size:80px;letter-spacing:13px}'+
  '#musouModeTag{top:104px;font-size:13px}#musouBtns{top:104px}}';
  document.head.appendChild(style);
  const root=document.createElement('div');root.id='musouUI';
  root.innerHTML=
    '<div id="musouHurt"></div>'+
    '<div id="musouTitle"><h1>赤霞關</h1><div class="sub">呂布・一騎當千</div><div class="line"></div></div>'+
    '<div id="musouModeTag">自動展示中</div>'+
    '<div id="musouBtns"><button class="musouBtn" id="musouModeBtn">手動接管</button>'+
    '<button class="musouBtn" id="musouSoundBtn">開啟音效</button></div>'+
    '<div id="musouCombo"><div id="musouComboNum">0</div><div id="musouComboLabel">連擊</div></div>'+
    '<div id="musouKills">擊破 <b id="musouKillNum">0</b> 人</div>'+
    '<div id="musouHelp"><b>WASD</b> 移動　<b>J</b> 連續攻擊　<b>K</b> 炎爆<br><b>空白</b> 衝刺　滑鼠拖曳轉鏡頭　滾輪縮放</div>'+
    '<div id="musouBars">'+
    '<div class="musouBarLabel"><span>呂布</span><span id="musouHpText">100</span></div>'+
    '<div class="musouBar"><div class="musouFill" id="musouHpFill"></div></div>'+
    '<div class="musouBarLabel"><span>無雙</span><span id="musouGaugeText">35%</span></div>'+
    '<div class="musouBar"><div class="musouFill" id="musouGaugeFill"></div></div></div>'+
    '<div id="musouBanner">炎爆</div><div id="musouFps"></div>'+
    '<div id="musouJoy"><div id="musouJoyKnob"></div></div>'+
    '<button class="musouTBtn" id="musouBtnMusou">炎爆</button>'+
    '<button class="musouTBtn" id="musouBtnAtk">攻擊</button>';
  document.body.appendChild(root);
  ui={root:root,comboNum:root.querySelector('#musouComboNum'),comboBox:root.querySelector('#musouCombo'),
    killNum:root.querySelector('#musouKillNum'),hpFill:root.querySelector('#musouHpFill'),
    hpText:root.querySelector('#musouHpText'),gaugeFill:root.querySelector('#musouGaugeFill'),
    gaugeText:root.querySelector('#musouGaugeText'),banner:root.querySelector('#musouBanner'),
    modeTag:root.querySelector('#musouModeTag'),modeBtn:root.querySelector('#musouModeBtn'),
    soundBtn:root.querySelector('#musouSoundBtn'),fps:root.querySelector('#musouFps')};
  ui.modeBtn.onclick=function(){setAuto(!autoMode);enableSound();};
  ui.soundBtn.onclick=function(){enableSound();};
  const isTouch=window.matchMedia&&matchMedia('(pointer:coarse)').matches;
  if(isTouch){
    root.querySelector('#musouJoy').style.display='block';
    root.querySelector('#musouBtnAtk').style.display='block';
    root.querySelector('#musouBtnMusou').style.display='block';
  }
  // 觸控搖桿與按鈕
  const joy=root.querySelector('#musouJoy'),knob=root.querySelector('#musouJoyKnob');
  let joyId=null;
  function joyMove(e){
    if(e.pointerId!==joyId)return;
    const r=joy.getBoundingClientRect();
    let dx=(e.clientX-r.left-r.width/2)/46,dy=(e.clientY-r.top-r.height/2)/46;
    const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
    joyVec={x:dx,y:dy};
    knob.style.left=(38+dx*36)+'px';knob.style.top=(38+dy*36)+'px';
    if(autoMode&&(Math.abs(dx)>0.25||Math.abs(dy)>0.25))setAuto(false);
  }
  joy.addEventListener('pointerdown',e=>{joyId=e.pointerId;joy.setPointerCapture(joyId);joyMove(e);enableSound();});
  joy.addEventListener('pointermove',joyMove);
  const joyEnd=()=>{joyId=null;joyVec={x:0,y:0};knob.style.left='38px';knob.style.top='38px';};
  joy.addEventListener('pointerup',joyEnd);joy.addEventListener('pointercancel',joyEnd);
  const atk=root.querySelector('#musouBtnAtk'),mus=root.querySelector('#musouBtnMusou');
  atk.addEventListener('pointerdown',e=>{e.preventDefault();enableSound();if(autoMode)setAuto(false);startAttack();});
  mus.addEventListener('pointerdown',e=>{e.preventDefault();enableSound();if(autoMode)setAuto(false);startMusou();});
}
function showBanner(text){
  if(!ui.banner)return;
  ui.banner.textContent=text;
  ui.banner.classList.remove('show');void ui.banner.offsetWidth;ui.banner.classList.add('show');
}
function updateUI(){
  if(!ui.comboNum)return;
  ui.comboNum.textContent=G.combo;
  ui.killNum.textContent=G.kills;
  ui.hpFill.style.width=clamp(P.hp/P.maxHp*100,0,100)+'%';
  ui.hpText.textContent=Math.ceil(P.hp);
  ui.gaugeFill.style.width=P.gauge+'%';
  ui.gaugeFill.classList.toggle('full',P.gauge>=50);
  ui.gaugeText.textContent=Math.floor(P.gauge)+(P.gauge>=50?'%・K 炎爆':'%');
}
function setAuto(v){
  autoMode=v;
  if(ui.modeTag)ui.modeTag.textContent=v?'自動展示中・按 WASD / J 接管':'手動遊玩中';
  if(ui.modeBtn)ui.modeBtn.textContent=v?'手動接管':'自動展示';
}
function enableSound(){
  if(AudioSys.init()&&AudioSys.ctx.state==='suspended')AudioSys.ctx.resume();
  soundOn=true;
  if(ui.soundBtn)ui.soundBtn.textContent='音效：開';
}

/* ---------- 輸入 ---------- */
let dragLook=null;
function bindInput(){
  addEventListener('keydown',e=>{
    if(!active)return;
    const k=e.key.toLowerCase();keys[k]=true;
    if([' ','arrowup','arrowdown','arrowleft','arrowright'].includes(k))e.preventDefault();
    enableSound();
    if(autoMode&&['w','a','s','d','j','k',' '].includes(k))setAuto(false);
    if(k==='j'&&!e.repeat)startAttack();
    if(k==='k'&&!e.repeat)startMusou();
    if(k===' '&&P.dashCd<=0&&P.musouT<0){P.dashT=0.24;P.dashCd=0.85;AudioSys.whoosh();}
  });
  addEventListener('keyup',e=>{keys[e.key.toLowerCase()]=false;});
  addEventListener('blur',()=>{for(const k in keys)keys[k]=false;});
  renderer.domElement.addEventListener('pointerdown',e=>{
    if(!active)return;
    dragLook={id:e.pointerId,x:e.clientX,y:e.clientY};
    enableSound();
  });
  addEventListener('pointermove',e=>{
    if(!active||!dragLook||e.pointerId!==dragLook.id)return;
    const dx=e.clientX-dragLook.x,dy=e.clientY-dragLook.y;
    if(!autoMode){G.camYaw-=dx*0.0052;G.camPitch=clamp(G.camPitch+dy*0.0038,0.08,1.05);}
    dragLook.x=e.clientX;dragLook.y=e.clientY;
  });
  addEventListener('pointerup',()=>{dragLook=null;});
  renderer.domElement.addEventListener('wheel',e=>{
    if(!active||autoMode)return;
    e.preventDefault();
    G.camDist=clamp(G.camDist+Math.sign(e.deltaY)*1.6,7,24);
  },{passive:false});
}

/* ---------- 進入 / 離開 / 主更新 ---------- */
let savedBg=null,savedFog=null;
function init(ctx){
  if(inited)return;inited=true;
  scene=ctx.scene;camera=ctx.camera;renderer=ctx.renderer;
  renderer.shadowMap.enabled=true;renderer.shadowMap.type=THREE.PCFSoftShadowMap;
  group=new THREE.Group();group.visible=false;scene.add(group);
  buildEnvironment();buildLuBu();buildSoldiers();buildEffects();buildUI();bindInput();
  if(params.get('manual')==='1')autoMode=false;
  setAuto(autoMode);
  updateUI();
}
function enter(ctx){
  init(ctx);active=true;group.visible=true;
  if(savedBg===null){savedBg=scene.background;savedFog=scene.fog;}
  scene.traverse(o=>{if(o.isLight&&!group.children.includes(o)&&o.parent!==group&&o.userData._musouDim===undefined){
    o.userData._musouDim=o.intensity;}});
  scene.traverse(o=>{if(o.isLight&&o.userData._musouDim!==undefined)o.intensity=o.userData._musouDim*0.34;});
  scene.background=new THREE.Color(0x35131f);
  scene.fog=new THREE.Fog(0x6e2a22,55,300);
  camera.fov=58;camera.updateProjectionMatrix();
  ui.root.style.display='block';
  G.camYaw=P.angle;G.camDist=13.5;G.camPitch=0.42;G.cineT=0;
  camera.position.set(P.pos.x-Math.sin(G.camYaw)*13,7,P.pos.z-Math.cos(G.camYaw)*13);
  if(params.get('auto')==='1'||location.hash.includes('musou-auto'))setAuto(true);
  if(params.get('manual')==='1')setAuto(false);
  if(params.get('sound')==='1')enableSound();
  updateUI();
}
function exit(){
  active=false;if(group)group.visible=false;
  if(ui.root)ui.root.style.display='none';
  if(savedBg!==null){scene.background=savedBg;scene.fog=savedFog;}
  if(scene)scene.traverse(o=>{if(o.isLight&&o.userData._musouDim!==undefined)o.intensity=o.userData._musouDim;});
  for(const k in keys)keys[k]=false;
}
let fpsAcc=0,fpsN=0,fpsT=0,stepping=false;
function update(rawDt){
  if(!active)return;
  if(params.get('record')==='1'&&!stepping)return;
  let dt=Math.min(rawDt,0.05);
  // FPS 統計（實際幀率）
  fpsAcc+=rawDt;fpsN++;fpsT+=rawDt;
  if(fpsT>=0.5){
    G.fps=Math.round(fpsN/Math.max(fpsAcc,0.001));
    if(ui.fps)ui.fps.textContent=G.fps+' FPS・'+SOLDIER_N+' 敵兵・'+renderer.info.render.calls+' draw calls';
    fpsAcc=0;fpsN=0;fpsT=0;
  }
  let scale=1;
  if(G.hitstop>0){G.hitstop-=dt;scale=0.06;}
  else if(G.slowmo>0){G.slowmo-=dt;scale=0.26;}
  dt*=scale;
  G.time+=dt;
  if(G.comboTimer>0){G.comboTimer-=dt;if(G.comboTimer<=0){G.combo=0;updateUI();}}
  if(G.comboPop>0){G.comboPop=Math.max(0,G.comboPop-rawDt*4);
    if(ui.comboBox)ui.comboBox.style.transform='scale('+(1+G.comboPop*0.22)+')';}
  updatePlayer(dt);
  updateSoldiers(dt);
  updateEffects(dt);
  updateAmbient(dt);
  updateCamera(Math.min(rawDt,0.05));
  AudioSys.update(dt);
  if(Math.random()<0.12)updateUI();
}
window.MusouMode={
  enter:enter,exit:exit,update:update,
  get active(){return active;},
  get auto(){return autoMode;},
  setAuto:setAuto,startAttack:startAttack,startMusou:startMusou,
  get combo(){return G.combo;},get kills(){return G.kills;},
  get fps(){return G.fps;},get gauge(){return P.gauge;},
  setGauge:function(v){P.gauge=clamp(v,0,100);updateUI();},
  get playerPos(){return P.pos;},get soldiers(){return soldiers;},
  enableSound:enableSound,
  step:function(dt){stepping=true;update(dt||1/30);stepping=false;renderer.render(scene,camera);},
  get renderer(){return renderer;},get scene(){return scene;}
};
})();
