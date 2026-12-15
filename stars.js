'use strict';
/* 校園觀星（StarsMode）：在光華國中操場／光華園夜晚觀看真實星空。
   天文計算：儒略日、格林威治恆星時、赤經赤緯→地平座標（高度角/方位角）；
   太陽、月亮（位置＋月相）、五大行星（JPL 近似軌道根數）即時計算；
   亮星星表＋星座連線（繁中名）、銀河帶（銀河座標取樣轉赤道座標）、
   背景暗星（確定性亂數種子）、流星與主要流星雨提示。
   地點：新竹市立光華國民中學 約 24.818°N, 120.973°E，時間為台灣時間。
   介面比照其他模式：window.StarsMode {enter(ctx)/exit/update(dt)/active}。 */
(function(){
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const D2R=Math.PI/180,R2D=180/Math.PI;
const LAT=24.818,LON=120.973;
const B=(x,y,z)=>new THREE.Vector3(x,z,-y);
const IS_TOUCH=(window.matchMedia&&matchMedia('(pointer:coarse)').matches)||('ontouchstart' in window);

/* ---------- 亮星星表 [中文名, 赤經(時), 赤緯(度), 視星等, 星座] J2000 ---------- */
const STARS=[
['參宿四',5.919,7.41,0.42,'獵戶座'],['參宿五',5.418,6.35,1.64,'獵戶座'],
['參宿一',5.679,-1.94,1.88,'獵戶座'],['參宿二',5.604,-1.20,1.69,'獵戶座'],
['參宿三',5.533,-0.30,2.23,'獵戶座'],['參宿六',5.796,-9.67,2.09,'獵戶座'],
['參宿七',5.242,-8.20,0.13,'獵戶座'],
['畢宿五',4.599,16.51,0.86,'金牛座'],['五車五',5.438,28.61,1.68,'金牛座'],
['天關',5.627,21.14,3.0,'金牛座'],
['五車二',5.278,45.99,0.08,'御夫座'],['五車三',5.992,44.95,1.90,'御夫座'],
['五車一',5.995,37.21,2.65,'御夫座'],['五車四',4.950,33.16,2.69,'御夫座'],
['北河二',7.577,31.89,1.58,'雙子座'],['北河三',7.755,28.03,1.14,'雙子座'],
['井宿三',6.629,16.40,1.92,'雙子座'],['北河一',7.335,21.98,2.86,'雙子座'],
['天狼星',6.752,-16.72,-1.46,'大犬座'],['軍市一',6.378,-17.96,1.98,'大犬座'],
['弧矢七',7.140,-26.39,1.84,'大犬座'],['弧矢一',6.977,-28.97,1.50,'大犬座'],
['南河三',7.655,5.22,0.34,'小犬座'],['南河二',7.453,8.29,2.89,'小犬座'],
['軒轅十四',10.139,11.97,1.35,'獅子座'],['五帝座一',11.817,14.57,2.11,'獅子座'],
['軒轅十二',10.333,19.84,2.08,'獅子座'],['西上相',11.235,20.52,2.56,'獅子座'],
['軒轅十一',9.764,23.77,2.98,'獅子座'],['軒轅十',10.278,23.42,3.33,'獅子座'],
['角宿一',13.420,-11.16,0.97,'室女座'],['東上相',12.694,-1.45,2.74,'室女座'],
['東次相',13.036,10.96,2.85,'室女座'],
['大角星',14.261,19.18,-0.05,'牧夫座'],['右攝提一',13.911,18.40,2.68,'牧夫座'],
['七公五',15.032,40.39,3.49,'牧夫座'],['梗河一',14.535,38.31,3.03,'牧夫座'],
['梗河二',14.749,27.07,2.37,'牧夫座'],
['貫索四',15.578,26.71,2.23,'北冕座'],
['天樞',11.062,61.75,1.79,'大熊座'],['天璇',11.031,56.38,2.37,'大熊座'],
['天璣',11.897,53.69,2.44,'大熊座'],['天權',12.257,57.03,3.31,'大熊座'],
['玉衡',12.901,55.96,1.77,'大熊座'],['開陽',13.399,54.93,2.27,'大熊座'],
['搖光',13.792,49.31,1.86,'大熊座'],
['北極星',2.530,89.26,1.98,'小熊座'],['北極二',14.845,74.16,2.08,'小熊座'],
['太子',15.345,71.83,3.00,'小熊座'],
['王良四',0.153,59.15,2.27,'仙后座'],['王良一',0.675,56.54,2.24,'仙后座'],
['策',0.945,60.72,2.47,'仙后座'],['王良二',1.430,60.24,2.68,'仙后座'],
['閣道二',1.907,63.67,3.38,'仙后座'],
['壁宿二',0.139,29.09,2.06,'仙女座'],['奎宿九',1.162,35.62,2.07,'仙女座'],
['天大將軍一',2.065,42.33,2.10,'仙女座'],
['天船三',3.405,49.86,1.80,'英仙座'],['大陵五',3.136,40.96,2.09,'英仙座'],
['室宿一',23.079,15.21,2.49,'飛馬座'],['室宿二',23.063,28.08,2.44,'飛馬座'],
['壁宿一',0.220,15.18,2.84,'飛馬座'],['危宿三',21.736,9.88,2.39,'飛馬座'],
['天津四',20.690,45.28,1.25,'天鵝座'],['天津一',20.370,40.26,2.20,'天鵝座'],
['輦道增七',19.512,27.96,3.18,'天鵝座'],['天津二',19.749,45.13,2.87,'天鵝座'],
['天津九',20.770,33.97,2.46,'天鵝座'],
['織女星',18.616,38.78,0.03,'天琴座'],['漸台二',18.835,33.36,3.52,'天琴座'],
['漸台三',18.982,32.69,3.25,'天琴座'],
['牛郎星',19.846,8.87,0.76,'天鷹座'],['河鼓一',19.770,10.61,2.72,'天鷹座'],
['河鼓三',19.921,6.41,3.71,'天鷹座'],
['心宿二',16.490,-26.43,0.96,'天蠍座'],['房宿四',16.091,-19.81,2.62,'天蠍座'],
['房宿三',16.006,-22.62,2.29,'天蠍座'],['尾宿八',17.560,-37.10,1.63,'天蠍座'],
['尾宿七',17.512,-37.30,2.69,'天蠍座'],['尾宿五',17.622,-42.99,1.87,'天蠍座'],
['箕宿三',18.403,-34.38,1.85,'人馬座'],['斗宿四',18.921,-26.30,2.05,'人馬座'],
['斗宿五',19.043,-29.88,2.60,'人馬座'],['箕宿二',18.349,-29.83,2.70,'人馬座'],
['斗宿二',18.466,-25.42,2.82,'人馬座'],['箕宿一',18.096,-30.42,2.99,'人馬座'],
['虛宿一',21.526,-5.57,2.87,'寶瓶座'],['危宿一',22.096,-0.32,2.95,'寶瓶座'],
['外屏七',2.034,2.76,3.82,'雙魚座'],
['婁宿三',2.119,23.46,2.00,'白羊座'],['婁宿一',1.911,20.81,2.64,'白羊座'],
['天囷一',3.038,4.09,2.54,'鯨魚座'],['土司空',0.726,-17.99,2.04,'鯨魚座'],
['星宿一',9.460,-8.66,1.98,'長蛇座'],
['軫宿三',12.263,-17.54,2.59,'烏鴉座'],['軫宿一',12.497,-16.52,2.95,'烏鴉座'],
['軫宿二',12.573,-23.40,2.65,'烏鴉座'],['軫宿四',12.168,-22.62,3.02,'烏鴉座'],
['氐宿四',15.283,-9.38,2.61,'天秤座'],['氐宿一',14.848,-16.04,2.75,'天秤座'],
['候',17.588,12.56,2.07,'蛇夫座'],['宗正二',17.724,4.57,2.77,'蛇夫座'],
['河中',16.503,21.49,2.77,'武仙座'],['帝座',17.244,14.39,3.48,'武仙座'],
['右樞',14.073,64.38,3.65,'天龍座'],['天棓四',17.943,51.49,2.24,'天龍座'],
['天棓三',17.507,52.30,2.79,'天龍座'],
['天鈎五',21.309,62.59,2.45,'仙王座'],['上衛增一',21.479,70.56,3.23,'仙王座'],
['壘壁陣四',21.784,-16.13,2.85,'摩羯座'],['牛宿一',20.350,-14.78,3.05,'摩羯座'],
['北落師門',22.961,-29.62,1.16,'南魚座'],
['老人星',6.399,-52.70,-0.74,'船底座'],
['水委一',1.629,-57.24,0.46,'波江座']
];
const STAR_IDX={};STARS.forEach((s,i)=>STAR_IDX[s[0]]=i);
/* 星座連線（星名對） */
const LINES=[
['參宿四','參宿五'],['參宿四','參宿一'],['參宿五','參宿三'],['參宿一','參宿二'],
['參宿二','參宿三'],['參宿一','參宿六'],['參宿三','參宿七'],
['畢宿五','天關'],['畢宿五','五車五'],
['五車二','五車四'],['五車二','五車三'],['五車三','五車一'],['五車一','五車五'],['五車五','五車四'],
['北河二','北河三'],['北河二','井宿三'],['北河三','北河一'],
['天狼星','軍市一'],['天狼星','弧矢一'],['弧矢一','弧矢七'],
['南河三','南河二'],
['軒轅十四','軒轅十二'],['軒轅十二','軒轅十'],['軒轅十','軒轅十一'],
['軒轅十二','西上相'],['西上相','五帝座一'],['軒轅十四','五帝座一'],
['角宿一','東上相'],['東上相','東次相'],
['大角星','右攝提一'],['大角星','梗河二'],['梗河二','梗河一'],['梗河一','七公五'],['七公五','梗河二'],
['天樞','天璇'],['天璇','天璣'],['天璣','天權'],['天權','天樞'],
['天權','玉衡'],['玉衡','開陽'],['開陽','搖光'],
['北極星','太子'],['太子','北極二'],
['王良四','王良一'],['王良一','策'],['策','王良二'],['王良二','閣道二'],
['壁宿二','奎宿九'],['奎宿九','天大將軍一'],
['天船三','大陵五'],
['壁宿二','壁宿一'],['壁宿一','室宿一'],['室宿一','室宿二'],['室宿二','壁宿二'],['室宿一','危宿三'],
['天津四','天津一'],['天津一','輦道增七'],['天津二','天津一'],['天津一','天津九'],
['織女星','漸台二'],['漸台二','漸台三'],['漸台三','織女星'],
['牛郎星','河鼓一'],['牛郎星','河鼓三'],
['房宿三','房宿四'],['房宿四','心宿二'],['心宿二','尾宿五'],['尾宿五','尾宿七'],['尾宿七','尾宿八'],
['箕宿一','箕宿二'],['箕宿二','箕宿三'],['箕宿三','斗宿五'],['斗宿五','斗宿四'],
['斗宿四','斗宿二'],['斗宿二','箕宿二'],
['虛宿一','危宿一'],['婁宿三','婁宿一'],['天囷一','土司空'],
['軫宿三','軫宿一'],['軫宿一','軫宿二'],['軫宿二','軫宿四'],['軫宿四','軫宿三'],
['氐宿四','氐宿一'],['候','宗正二'],['河中','帝座'],
['天棓四','天棓三'],['天鈎五','上衛增一'],['壘壁陣四','牛宿一']
];
/* 星座故事小卡 */
const STORIES={
'獵戶座':'獵人俄里翁腰間三顆星排成一列（參宿一、二、三），冬夜南方最醒目。參宿四是紅超巨星，參宿七是藍白超巨星。',
'大熊座':'北斗七星就是大熊的尾巴與背部。把天樞、天璇連線延長五倍，就能找到北極星。',
'小熊座':'小熊尾巴尖端是北極星，幾乎正對地球自轉軸，一整夜位置幾乎不動，是找北方的好幫手。',
'仙后座':'W 形狀的五顆星，在北方天空與北斗七星隔著北極星相對，秋冬夜晚很明顯。',
'天蠍座':'夏夜南方的大蠍子，心宿二是紅色的心臟。傳說牠螫死了獵戶，所以兩者永遠不在同一片天空。',
'人馬座':'茶壺形狀，壺嘴指向銀河中心。夏夜銀河最濃的部分就在人馬座方向。',
'天鵝座':'十字形的天鵝沿著銀河飛翔，尾巴的天津四與織女星、牛郎星組成夏季大三角。',
'天琴座':'織女星是夏季大三角之一，距離地球約 25 光年，是夜空第五亮的恆星。',
'天鷹座':'牛郎星與織女星隔著銀河相望，就是七夕鵲橋的故事。',
'金牛座':'畢宿五是金牛的眼睛，旁邊的昴宿星團（七姊妹）在無光害時肉眼可見六七顆星。',
'雙子座':'北河二、北河三是雙胞胎兄弟的頭。每年 12 月中旬雙子座流星雨以此為輻射點。',
'獅子座':'春季星空的王者，軒轅十四在獅子心臟。鐮刀形狀的星群是獅子的頭。',
'室女座':'角宿一是春季大三角之一。室女座方向有許多遙遠星系，望遠鏡下很熱鬧。',
'牧夫座':'大角星是北半球最亮的恆星之一，橘色光芒，春季夜晚高掛南方。',
'大犬座':'天狼星是全天最亮的恆星，冬夜在獵戶座左下方閃爍。',
'御夫座':'五車二（卡佩拉）是黃色巨星，冬夜北方天空很亮。',
'飛馬座':'秋夜的飛馬座四邊形，與仙女座相連，仙女座大星系就在附近。',
'仙女座':'奎宿九附近有仙女座大星系（M31），250 萬光年外，是肉眼可見最遠的天體之一。',
'英仙座':'每年 8 月中旬英仙座流星雨的輻射點在此，暑假觀星的熱門目標。',
'北冕座':'半圓形的小皇冠，貫索四是其中最亮的一顆。',
'天秤座':'原是天蠍的螯，後來獨立成星座，氐宿是中國古代二十八宿之一。',
'蛇夫座':'唯一與黃道相交卻不在黃道十二宮的星座，候星是它的頭。',
'武仙座':'球狀星團 M13 就在武仙座，望遠鏡下像一團朦朧的光球。',
'烏鴉座':'春天南方的小四邊形，軫宿是二十八宿的最後一宿。',
'長蛇座':'全天最大的星座，星宿一是它唯一的一等星。',
'鯨魚座':'秋夜南方的海怪，土司空與天囷一是它的亮星。',
'白羊座':'黃道十二宮之首，春分點曾經在此（現在已移到雙魚座）。',
'寶瓶座':'秋夜的黃道星座，每年 5 月寶瓶座η流星雨來自哈雷彗星的塵埃。',
'摩羯座':'冬至點曾經在此星座，現在冬至點已移到人馬座。',
'南魚座':'北落師門是秋夜南方孤零零的一等星，被稱為「孤獨的星」。',
'船底座':'老人星是全天第二亮星，在台灣只能在冬夜南方低空短暫看見。',
'波江座':'水委一在台灣南方地平線附近，高度很低，要天氣極好才看得到。',
'小犬座':'南河三與天狼星、參宿四組成冬季大三角。',
'雙魚座':'秋夜暗淡的黃道星座，春分點目前就在雙魚座。',
'天龍座':'盤繞在小熊座周圍的長龍，右樞在五千年前曾是北極星。',
'仙王座':'北方天空的國王，天鈎五是其中最亮的星。'
};
const SEASON_TEXT={
spring:'春季星空：獅子座、室女座、牧夫座當空，大角星、角宿一、五帝座一組成春季大三角；北斗七星高掛北方。',
summer:'夏季星空：天蠍座與人馬座在南方，銀河最濃；織女星、牛郎星、天津四組成夏季大三角。',
autumn:'秋季星空：飛馬座四邊形與仙女座在頭頂，仙后座在北方，北落師門在南方低空孤亮。',
winter:'冬季星空：獵戶座在南方，天狼星、南河三、參宿四組成冬季大三角，亮星最多、最壯觀。'
};
/* 主要流星雨 [名稱, 月, 日(極大), 每小時顆數約] */
const SHOWERS=[
['象限儀座流星雨',1,3,80],['天琴座流星雨',4,22,18],['寶瓶座η流星雨',5,6,50],
['英仙座流星雨',8,12,100],['獵戶座流星雨',10,21,20],['獅子座流星雨',11,17,15],
['雙子座流星雨',12,13,120]
];

/* ---------- 天文計算 ---------- */
function julianDate(date){return date.getTime()/86400000+2440587.5;}
function gmstDeg(date){ // 格林威治恆星時（度）
  const jd=julianDate(date),T=(jd-2451545.0)/36525;
  let g=280.46061837+360.98564736629*(jd-2451545)+0.000387933*T*T-T*T*T/38710000;
  return ((g%360)+360)%360;
}
function lstDeg(date){return (gmstDeg(date)+LON+360)%360;}
/* 赤經(時)赤緯(度) -> 高度角/方位角(度，方位自北順時針) */
function altAz(raH,decD,date){
  const ha=((lstDeg(date)-raH*15+540)%360-180)*D2R;
  const dec=decD*D2R,lat=LAT*D2R;
  const alt=Math.asin(clamp(Math.sin(dec)*Math.sin(lat)+
    Math.cos(dec)*Math.cos(lat)*Math.cos(ha),-1,1));
  let az=Math.atan2(Math.sin(ha),
    Math.cos(ha)*Math.sin(lat)-Math.tan(dec)*Math.cos(lat))*R2D+180;
  return {alt:alt*R2D,az:((az%360)+360)%360};
}
function altAzToVec(alt,az,r){
  const a=alt*D2R,z=az*D2R;
  return new THREE.Vector3(Math.cos(a)*Math.sin(z)*r,Math.sin(a)*r,-Math.cos(a)*Math.cos(z)*r);
}
function eclipticToRaDec(lonD,latD){
  const eps=23.4393*D2R,lon=lonD*D2R,lat=latD*D2R;
  const x=Math.cos(lon)*Math.cos(lat);
  const y=Math.sin(lon)*Math.cos(lat)*Math.cos(eps)-Math.sin(lat)*Math.sin(eps);
  const z=Math.sin(lon)*Math.cos(lat)*Math.sin(eps)+Math.sin(lat)*Math.cos(eps);
  let ra=Math.atan2(y,x)*R2D;if(ra<0)ra+=360;
  return {ra:ra/15,dec:Math.asin(clamp(z,-1,1))*R2D};
}
function sunRaDec(date){
  const n=julianDate(date)-2451545.0;
  const L=((280.460+0.9856474*n)%360+360)%360;
  const g=((357.528+0.9856003*n)%360+360)%360*D2R;
  const lon=L+1.915*Math.sin(g)+0.020*Math.sin(2*g);
  return eclipticToRaDec(lon,0);
}
function moonInfo(date){
  const jd=julianDate(date),T=(jd-2451545.0)/36525;
  const Lp=((218.3165+481267.8813*T)%360+360)%360;
  const D=((297.8502+445267.1115*T)%360+360)%360;
  const M=((357.5291+35999.0503*T)%360+360)%360;
  const Mp=((134.9634+477198.8676*T)%360+360)%360;
  const F=((93.2721+483202.0175*T)%360+360)%360;
  const r=D2R;
  const lon=Lp+6.289*Math.sin(Mp*r)+1.274*Math.sin((2*D-Mp)*r)+0.658*Math.sin(2*D*r)
    +0.214*Math.sin(2*Mp*r)-0.186*Math.sin(M*r)-0.114*Math.sin(2*F*r);
  const lat=5.128*Math.sin(F*r)+0.281*Math.sin((Mp+F)*r)+0.278*Math.sin((Mp-F)*r)
    +0.173*Math.sin((2*D-F)*r);
  const rd=eclipticToRaDec(((lon%360)+360)%360,lat);
  const age=((jd-2451550.1)%29.53058867+29.53058867)%29.53058867; // 朔望月齡
  const illum=(1-Math.cos(age/29.53058867*Math.PI*2))/2;
  const phaseNames=['新月（朔）','眉月','上弦月','盈凸月','滿月（望）','虧凸月','下弦月','殘月'];
  const phase=phaseNames[Math.floor(((age/29.53058867)*8+0.5))%8];
  return {ra:rd.ra,dec:rd.dec,age:age,illum:illum,phase:phase};
}
/* 五大行星：JPL 近似軌道根數 [a,e,I,L,ϖ,Ω] 與每世紀變化率 */
const PLANETS=[
{name:'水星',color:0xc9b8a3,el:[0.38709927,0.20563593,7.00497902,252.25032350,77.45779628,48.33076593],
 rt:[0.00000037,0.00001906,-0.00594749,149472.67411175,0.16047689,-0.12534081]},
{name:'金星',color:0xffe9b0,el:[0.72333566,0.00677672,3.39467605,181.97909950,131.60246718,76.67984255],
 rt:[0.00000390,-0.00004107,-0.00078890,58517.81538729,0.00268329,-0.27769418]},
{name:'火星',color:0xff8a5c,el:[1.52371034,0.09339410,1.84969142,-4.55343205,-23.94362959,49.55953891],
 rt:[0.00001847,0.00007882,-0.00813131,19140.30268499,0.44441088,-0.29257343]},
{name:'木星',color:0xf5d7a1,el:[5.20288700,0.04838624,1.30439695,34.39644051,14.72847983,100.47390909],
 rt:[-0.00011607,-0.00013253,-0.00183714,3034.74612775,0.21252668,0.20469106]},
{name:'土星',color:0xe8d9a8,el:[9.53667594,0.05386179,2.48599187,49.95424423,92.59887831,113.66242448],
 rt:[-0.00025060,-0.00050991,0.00193609,1222.49362201,-0.41897216,-0.28867794]}
];
const EARTH_EL=[1.00000261,0.01671123,-0.00001531,100.46457166,102.93768193,0];
const EARTH_RT=[0.00000562,-0.00004392,-0.01294668,35999.37244981,0.32327364,0];
function helioXYZ(el,rt,T){
  const a=el[0]+rt[0]*T,e=el[1]+rt[1]*T,I=(el[2]+rt[2]*T)*D2R;
  const L=el[3]+rt[3]*T,peri=el[4]+rt[4]*T,node=(el[5]+rt[5]*T);
  const w=(peri-node)*D2R,M=((L-peri)%360+360)%360*D2R,om=node*D2R;
  let E=M+e*Math.sin(M);
  for(let i=0;i<6;i++)E=E-(E-e*Math.sin(E)-M)/(1-e*Math.cos(E));
  const xp=a*(Math.cos(E)-e),yp=a*Math.sqrt(1-e*e)*Math.sin(E);
  const cw=Math.cos(w),sw=Math.sin(w),co=Math.cos(om),so=Math.sin(om),
        ci=Math.cos(I),si=Math.sin(I);
  return {
    x:(cw*co-sw*so*ci)*xp+(-sw*co-cw*so*ci)*yp,
    y:(cw*so+sw*co*ci)*xp+(-sw*so+cw*co*ci)*yp,
    z:(sw*si)*xp+(cw*si)*yp};
}
function planetRaDec(p,date){
  const T=(julianDate(date)-2451545.0)/36525;
  const hp=helioXYZ(p.el,p.rt,T),he=helioXYZ(EARTH_EL,EARTH_RT,T);
  const x=hp.x-he.x,y=hp.y-he.y,z=hp.z-he.z; // 日心黃道 -> 地心黃道
  const lon=Math.atan2(y,x)*R2D,lat=Math.atan2(z,Math.hypot(x,y))*R2D;
  return eclipticToRaDec(((lon%360)+360)%360,lat);
}
/* 銀河座標 -> 赤道座標（J2000 旋轉矩陣轉置） */
function galacticToRaDec(lDeg,bDeg){
  const l=lDeg*D2R,b=bDeg*D2R;
  const gx=Math.cos(b)*Math.cos(l),gy=Math.cos(b)*Math.sin(l),gz=Math.sin(b);
  const x=-0.05487556*gx+0.49410943*gy-0.86766615*gz;
  const y=-0.87343709*gx-0.44482963*gy-0.19807637*gz;
  const z=-0.48383502*gx+0.74698224*gy+0.45598378*gz;
  let ra=Math.atan2(y,x)*R2D;if(ra<0)ra+=360;
  return {ra:ra/15,dec:Math.asin(clamp(z,-1,1))*R2D};
}
/* 確定性亂數（背景星每次相同） */
function mulberry(seed){return function(){seed|=0;seed=seed+0x6D2B79F5|0;
  let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;
  return ((t^t>>>14)>>>0)/4294967296;};}

/* ---------- 模式本體 ---------- */
let active=false,scene,camera,renderer,ctxRef=null,group=null,ui=null;
let savedBg=null,savedFog=null,savedLights=[];
let dateObj=new Date();
/* 時間一律以台灣時間（UTC+8）顯示與輸入，不受瀏覽器時區影響；
   dateObj 本身是絕對時刻，天文計算直接用。 */
function taipeiParts(d){const t=new Date(d.getTime()+8*3600000);
  return {y:t.getUTCFullYear(),mo:t.getUTCMonth(),d:t.getUTCDate(),
    h:t.getUTCHours(),mi:t.getUTCMinutes()};}
function fromTaipei(y,mo,d,h,mi){return new Date(Date.UTC(y,mo,d,h-8,mi||0,0));}
(function(){const p=taipeiParts(dateObj);dateObj=fromTaipei(p.y,p.mo,p.d,21,0);})();
let playSpeed=0; // 0 暫停，60/600/3600 倍速
let yaw=0.6,pitch=0.55,fovTarget=58; // yaw 0=北，順時針
const player=new THREE.Vector3(45,1.7,35); // 操場（three 座標）
let spotName='操場';
let showLines=true,showLabels=true,showMilky=true,lightsOn=true,redMode=false,telescope=false;
let skyTimer=0,meteorTimer=1,score=0,mission=[],missionIdx=0,lastInfo='';
const keys={};const joy={x:0,y:0};
let skyObjs=null,lamps=[],redLight=null,moonLight=null;
const SKY_R=1280;

function fmtDate(d){
  const p=n=>String(n).padStart(2,'0'),t=taipeiParts(d);
  return t.y+'-'+p(t.mo+1)+'-'+p(t.d)+' '+p(t.h)+':'+p(t.mi);
}
function seasonOf(d){const m=taipeiParts(d).mo+1;
  return (m>=3&&m<=5)?'spring':(m>=6&&m<=8)?'summer':(m>=9&&m<=11)?'autumn':'winter';}
function showerInfo(d){
  let best=null;
  const tp=taipeiParts(d);
  for(const s of SHOWERS){
    const peak=fromTaipei(tp.y,s[1]-1,s[2],21,0);
    let diff=Math.round((d-peak)/86400000);
    if(diff>180)diff-=365;if(diff<-180)diff+=365;
    if(Math.abs(diff)<=7&&(!best||Math.abs(diff)<Math.abs(best.diff)))
      best={name:s[0],diff:diff,zhr:s[3]};
  }
  return best;
}
function makeLabel(text,color,scale){
  const cv=document.createElement('canvas');cv.width=320;cv.height=80;
  const c=cv.getContext('2d');
  c.font='bold 44px "Noto Sans TC",sans-serif';c.textAlign='center';c.textBaseline='middle';
  c.shadowColor='rgba(0,0,0,0.9)';c.shadowBlur=8;
  c.fillStyle=color||'#dbeafe';c.fillText(text,160,42);
  const tex=new THREE.CanvasTexture(cv);
  const sp=new THREE.Sprite(new THREE.SpriteMaterial({map:tex,transparent:true,
    depthWrite:false,fog:false}));
  sp.scale.set(scale||120,(scale||120)/4,1);
  return sp;
}
function pointsCloud(n,size,opacity){
  const geo=new THREE.BufferGeometry();
  const pos=new Float32Array(n*3),col=new Float32Array(n*3);
  for(let i=0;i<n;i++)pos[i*3+1]=-2000;
  geo.setAttribute('position',new THREE.BufferAttribute(pos,3));
  geo.setAttribute('color',new THREE.BufferAttribute(col,3));
  const pts=new THREE.Points(geo,new THREE.PointsMaterial({size:size,sizeAttenuation:false,
    vertexColors:true,transparent:true,opacity:opacity,depthWrite:false,fog:false}));
  pts.frustumCulled=false;
  return {pts:pts,pos:pos,col:col,geo:geo,n:n};
}
function buildSky(){
  group=new THREE.Group();scene.add(group);
  /* 天空穹頂（漸層＋太陽方向輝光） */
  const skyMat=new THREE.ShaderMaterial({
    side:THREE.BackSide,depthWrite:false,fog:false,
    uniforms:{top:{value:new THREE.Color(0x02040c)},
      horizon:{value:new THREE.Color(0x0a1226)},
      sunDir:{value:new THREE.Vector3(0,-1,0)},
      sunGlow:{value:new THREE.Color(0x000000)}},
    vertexShader:'varying vec3 vDir;void main(){vDir=normalize(position);'+
      'gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader:'uniform vec3 top;uniform vec3 horizon;uniform vec3 sunDir;'+
      'uniform vec3 sunGlow;varying vec3 vDir;void main(){'+
      'float h=clamp(vDir.y,-0.08,1.0);'+
      'vec3 c=mix(horizon,top,pow(max(h,0.0),0.55));'+
      'float s=pow(max(dot(normalize(vDir),normalize(sunDir)),0.0),6.0);'+
      'c+=sunGlow*s;gl_FragColor=vec4(c,1.0);}'});
  const dome=new THREE.Mesh(new THREE.SphereGeometry(1450,32,18),skyMat);
  dome.frustumCulled=false;group.add(dome);

  /* 背景暗星：均勻天球取樣，星等 3~6.8 */
  const rnd=mulberry(20261215);
  const bg=pointsCloud(2600,1.7,0.95);bg.data=[];
  for(let i=0;i<bg.n;i++){
    const u=rnd()*2-1,ra=rnd()*24,dec=Math.asin(u)*R2D;
    const mag=3+Math.pow(rnd(),1.6)*3.8;
    bg.data.push({ra:ra,dec:dec,mag:mag});
  }
  group.add(bg.pts);
  /* 銀河帶：銀緯高斯分布，銀心方向較亮 */
  const milky=pointsCloud(4200,2.3,0.5);milky.data=[];
  for(let i=0;i<milky.n;i++){
    const l=rnd()*360;
    const b=(rnd()+rnd()+rnd()-1.5)*7; // 約 ±10 度集中
    const rd=galacticToRaDec(l,b);
    const centerBoost=Math.max(0,1-Math.abs(((l+180)%360)-180)/130);
    milky.data.push({ra:rd.ra,dec:rd.dec,mag:4.6+rnd()*2.4-centerBoost*1.1,b:b});
  }
  group.add(milky.pts);
  /* 亮星三個大小桶 */
  const buckets=[pointsCloud(24,5.2,1),pointsCloud(48,3.8,1),pointsCloud(96,2.7,1)];
  buckets.forEach(bk=>group.add(bk.pts));
  /* 星座連線 */
  const lineGeo=new THREE.BufferGeometry();
  const linePos=new Float32Array(LINES.length*6);
  lineGeo.setAttribute('position',new THREE.BufferAttribute(linePos,3));
  const lines=new THREE.LineSegments(lineGeo,new THREE.LineBasicMaterial({
    color:0x7dd3fc,transparent:true,opacity:0.42,fog:false,depthWrite:false}));
  lines.frustumCulled=false;group.add(lines);
  /* 星座標籤（以該星座亮星平均方向定位） */
  const constLabels={};
  const byConst={};
  STARS.forEach(s=>{(byConst[s[4]]=byConst[s[4]]||[]).push(s);});
  for(const name in byConst){
    let x=0,y=0,z=0;
    byConst[name].forEach(s=>{
      const ra=s[1]*15*D2R,dec=s[2]*D2R;
      x+=Math.cos(dec)*Math.cos(ra);y+=Math.cos(dec)*Math.sin(ra);z+=Math.sin(dec);});
    const ra=Math.atan2(y,x)*R2D/15,dec=Math.atan2(z,Math.hypot(x,y))*R2D;
    const sp=makeLabel(name,'#93c5fd',128);group.add(sp);
    constLabels[name]={sp:sp,ra:((ra%24)+24)%24,dec:dec};
  }
  /* 亮星名稱（星等 < 1.3） */
  const starLabels=[];
  STARS.forEach(s=>{if(s[3]<1.3){
    const sp=makeLabel(s[0],'#fde68a',86);group.add(sp);
    starLabels.push({sp:sp,ra:s[1],dec:s[2],name:s[0],const:s[4]});
  }});
  /* 行星 */
  const planetObjs=PLANETS.map(p=>{
    const dot=new THREE.Mesh(new THREE.SphereGeometry(9,14,10),
      new THREE.MeshBasicMaterial({color:p.color,fog:false}));
    group.add(dot);
    const sp=makeLabel(p.name,'#fde68a',96);group.add(sp);
    return {p:p,dot:dot,sp:sp,ra:0,dec:0,alt:-90,az:0};
  });
  /* 月亮（canvas 畫月相） */
  const moonCv=document.createElement('canvas');moonCv.width=moonCv.height=160;
  const moonTex=new THREE.CanvasTexture(moonCv);
  const moonSp=new THREE.Sprite(new THREE.SpriteMaterial({map:moonTex,transparent:true,
    depthWrite:false,fog:false}));
  moonSp.scale.set(105,105,1);group.add(moonSp);
  const moonLabel=makeLabel('月亮','#e2e8f0',96);group.add(moonLabel);
  /* 太陽輝光 */
  const sunCv=document.createElement('canvas');sunCv.width=sunCv.height=128;
  const sc=sunCv.getContext('2d');
  const gr=sc.createRadialGradient(64,64,2,64,64,62);
  gr.addColorStop(0,'rgba(255,244,200,1)');gr.addColorStop(0.35,'rgba(255,190,90,0.55)');
  gr.addColorStop(1,'rgba(255,140,60,0)');
  sc.fillStyle=gr;sc.fillRect(0,0,128,128);
  const sunSp=new THREE.Sprite(new THREE.SpriteMaterial({map:new THREE.CanvasTexture(sunCv),
    transparent:true,depthWrite:false,fog:false}));
  sunSp.scale.set(340,340,1);group.add(sunSp);
  /* 流星池 */
  const meteors=[];
  for(let i=0;i<14;i++){
    const g2=new THREE.BufferGeometry();
    g2.setAttribute('position',new THREE.BufferAttribute(new Float32Array(6),3));
    const line=new THREE.Line(g2,new THREE.LineBasicMaterial({color:0xffffff,
      transparent:true,opacity:0,fog:false,depthWrite:false}));
    line.frustumCulled=false;line.visible=false;group.add(line);
    meteors.push({line:line,t:9,dur:0.8,alt:40,az:0,dAlt:0,dAz:0});
  }
  /* 校園燈（光害來源） */
  lamps=[];
  const lampPos=[[45,-55],[70,-10],[20,-35],[-48,18],[-60,38],[58,-80],[-10,-25],[90,-45]];
  lampPos.forEach((p,i)=>{
    const bulb=new THREE.Mesh(new THREE.SphereGeometry(0.28,10,8),
      new THREE.MeshBasicMaterial({color:0xffd9a0}));
    bulb.position.copy(B(p[0],p[1],4.2));group.add(bulb);
    const pole=new THREE.Mesh(new THREE.CylinderGeometry(0.07,0.07,4.2,6),
      new THREE.MeshStandardMaterial({color:0x334155,roughness:0.7}));
    pole.position.copy(B(p[0],p[1],2.1));group.add(pole);
    let light=null;
    if(i%2===0){light=new THREE.PointLight(0xffc98a,0.85,42,1.6);
      light.position.copy(bulb.position);group.add(light);}
    lamps.push({bulb:bulb,light:light});
  });
  const hemi=new THREE.HemisphereLight(0x2a3a5f,0x0c100c,0.24);group.add(hemi);
  moonLight=new THREE.DirectionalLight(0xaac4e8,0.25);
  moonLight.position.set(60,120,-40);group.add(moonLight);
  redLight=new THREE.PointLight(0xff2211,0,16,1.5);group.add(redLight);
  skyObjs={dome:dome,skyMat:skyMat,bg:bg,milky:milky,buckets:buckets,
    lines:lines,linePos:linePos,constLabels:constLabels,starLabels:starLabels,
    planetObjs:planetObjs,moonSp:moonSp,moonCv:moonCv,moonTex:moonTex,
    moonLabel:moonLabel,sunSp:sunSp,meteors:meteors,
    sunAlt:-20,moon:null,visibleConsts:[]};
}
function drawMoonPhase(info){
  const c=skyObjs.moonCv.getContext('2d');
  c.clearRect(0,0,160,160);
  const cx=80,cy=80,r=58;
  c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);
  c.fillStyle='rgba(100,116,139,0.35)';c.fill(); // 地照（暗面微光）
  const k=info.illum,waxing=info.age<14.77;
  c.save();
  c.beginPath();c.arc(cx,cy,r,0,Math.PI*2);c.clip();
  c.fillStyle='#f1f5f9';
  if(waxing)c.fillRect(cx,cy-r,r,2*r);else c.fillRect(cx-r,cy-r,r,2*r);
  const rx=Math.abs(2*k-1)*r;
  c.beginPath();c.ellipse(cx,cy,Math.max(rx,0.1),r,0,0,Math.PI*2);
  c.fillStyle=(k>0.5)?'#f1f5f9':'#3f4c63';
  c.fill();
  c.fillStyle='rgba(148,163,184,0.5)';
  [[-18,-12,11],[14,8,8],[-4,24,7],[24,-22,6]].forEach(m=>{
    c.beginPath();c.arc(cx+m[0],cy+m[1],m[2],0,Math.PI*2);c.fill();});
  c.restore();
  skyObjs.moonTex.needsUpdate=true;
}

const PALETTES=[ // [太陽高度, 天頂, 地平, 輝光]
  [12,0x3a6ea5,0xcfe5f2,0xffe9b0],[2,0x2c4a7c,0xf2c48d,0xffb066],
  [-4,0x1b2a52,0xe8845c,0xff7a3c],[-10,0x0a1430,0x4a3a52,0xb0503c],
  [-16,0x030612,0x101a33,0x1a2440],[-30,0x02040c,0x0a1226,0x000000]];
function paletteAt(sunAlt){
  for(let i=0;i<PALETTES.length-1;i++){
    const a=PALETTES[i],b=PALETTES[i+1];
    if(sunAlt<=a[0]&&sunAlt>=b[0]){
      const t=(a[0]-sunAlt)/(a[0]-b[0]);
      const mix=(x,y)=>new THREE.Color(x).lerp(new THREE.Color(y),t);
      return {top:mix(a[1],b[1]),hor:mix(a[2],b[2]),glow:mix(a[3],b[3])};
    }
  }
  const p=sunAlt>12?PALETTES[0]:PALETTES[PALETTES.length-1];
  return {top:new THREE.Color(p[1]),hor:new THREE.Color(p[2]),glow:new THREE.Color(p[3])};
}
function fillPoints(cloud,list,vf,magLimit){
  for(let i=0;i<cloud.n;i++){
    const s=list[i];
    if(!s){cloud.pos[i*3+1]=-2000;continue;}
    const aa=altAz(s.ra,s.dec,dateObj);
    if(aa.alt<-1){cloud.pos[i*3+1]=-2000;cloud.col[i*3]=cloud.col[i*3+1]=cloud.col[i*3+2]=0;continue;}
    const v=altAzToVec(aa.alt,aa.az,SKY_R);
    cloud.pos[i*3]=v.x;cloud.pos[i*3+1]=v.y;cloud.pos[i*3+2]=v.z;
    let br=Math.pow(10,-0.22*(s.mag-1))*vf;
    if(s.mag>magLimit)br*=Math.max(0,1-(s.mag-magLimit)*1.4);
    br*=clamp(aa.alt/14,0.12,1); // 低空大氣消光
    br=clamp(br,0,1);
    cloud.col[i*3]=br*0.92;cloud.col[i*3+1]=br*0.95;cloud.col[i*3+2]=br;
  }
  cloud.geo.attributes.position.needsUpdate=true;
  cloud.geo.attributes.color.needsUpdate=true;
}
function updateSky(){
  if(!skyObjs)return;
  const sun=sunRaDec(dateObj),sunAA=altAz(sun.ra,sun.dec,dateObj);
  skyObjs.sunAlt=sunAA.alt;
  const vf=clamp((-sunAA.alt-1.5)/11,0,1); // 星空可見度（晨昏蒙影）
  const magLimit=lightsOn?3.4:6.4;
  const pal=paletteAt(sunAA.alt);
  if(lightsOn&&vf>0.4)pal.hor.lerp(new THREE.Color(0x3a2f1a),0.45); // 光害天光
  skyObjs.skyMat.uniforms.top.value.copy(pal.top);
  skyObjs.skyMat.uniforms.horizon.value.copy(pal.hor);
  skyObjs.skyMat.uniforms.sunGlow.value.copy(pal.glow);
  const sunVec=altAzToVec(sunAA.alt,sunAA.az,1);
  skyObjs.skyMat.uniforms.sunDir.value.copy(sunVec);
  skyObjs.sunSp.position.copy(sunVec).multiplyScalar(SKY_R-60);
  skyObjs.sunSp.material.opacity=clamp((sunAA.alt+16)/14,0,1);
  scene.background=pal.hor.clone();
  fillPoints(skyObjs.bg,skyObjs.bg.data,vf,magLimit);
  skyObjs.milky.pts.visible=showMilky;
  if(showMilky)fillPoints(skyObjs.milky,skyObjs.milky.data,vf*(lightsOn?0.18:0.85),magLimit+0.6);
  /* 亮星分桶 */
  const bucketLists=[[],[],[]];
  STARS.forEach(s=>{
    const b=s[3]<0.6?0:(s[3]<1.9?1:2);
    bucketLists[b].push({ra:s[1],dec:s[2],mag:s[3]});
  });
  skyObjs.buckets.forEach((bk,i)=>fillPoints(bk,bucketLists[i],vf,magLimit+1.2));
  /* 星座連線 */
  skyObjs.lines.visible=showLines&&vf>0.15;
  if(skyObjs.lines.visible){
    skyObjs.lines.material.opacity=0.42*vf;
    LINES.forEach((pair,i)=>{
      pair.forEach((name,j)=>{
        const s=STARS[STAR_IDX[name]],aa=altAz(s[1],s[2],dateObj);
        const v=altAzToVec(Math.max(aa.alt,-4),aa.az,SKY_R-25);
        skyObjs.linePos[i*6+j*3]=v.x;skyObjs.linePos[i*6+j*3+1]=v.y;
        skyObjs.linePos[i*6+j*3+2]=v.z;
      });
    });
    skyObjs.lines.geometry.attributes.position.needsUpdate=true;
  }
  /* 標籤 */
  skyObjs.visibleConsts=[];
  for(const name in skyObjs.constLabels){
    const L=skyObjs.constLabels[name],aa=altAz(L.ra,L.dec,dateObj);
    L.alt=aa.alt;L.az=aa.az;
    L.sp.visible=showLabels&&aa.alt>6&&vf>0.2;
    if(L.sp.visible){
      L.sp.position.copy(altAzToVec(aa.alt,aa.az,SKY_R-90));
      L.sp.material.opacity=0.85*vf;
    }
    if(aa.alt>12)skyObjs.visibleConsts.push(name);
  }
  skyObjs.starLabels.forEach(L=>{
    const aa=altAz(L.ra,L.dec,dateObj);L.alt=aa.alt;L.az=aa.az;
    L.sp.visible=showLabels&&aa.alt>4&&vf>0.25;
    if(L.sp.visible){
      L.sp.position.copy(altAzToVec(aa.alt,aa.az,SKY_R-80)).y+=34;
      L.sp.material.opacity=0.9*vf;
    }
  });
  /* 行星 */
  skyObjs.planetObjs.forEach(o=>{
    const rd=planetRaDec(o.p,dateObj);o.ra=rd.ra;o.dec=rd.dec;
    const aa=altAz(rd.ra,rd.dec,dateObj);o.alt=aa.alt;o.az=aa.az;
    const vis=aa.alt>1&&vf>0.08;
    o.dot.visible=vis;o.sp.visible=vis&&showLabels;
    if(vis){
      o.dot.position.copy(altAzToVec(aa.alt,aa.az,SKY_R-70));
      o.sp.position.copy(o.dot.position);o.sp.position.y+=40;
    }
  });
  /* 月亮 */
  const mi=moonInfo(dateObj);skyObjs.moon=mi;
  const maa=altAz(mi.ra,mi.dec,dateObj);mi.alt=maa.alt;mi.az=maa.az;
  const mvis=maa.alt>-2;
  skyObjs.moonSp.visible=mvis;
  skyObjs.moonLabel.visible=mvis&&showLabels;
  if(mvis){
    skyObjs.moonSp.position.copy(altAzToVec(maa.alt,maa.az,SKY_R-70));
    skyObjs.moonLabel.position.copy(skyObjs.moonSp.position);
    skyObjs.moonLabel.position.y+=62;
    drawMoonPhase(mi);
    if(moonLight){
      moonLight.position.copy(player).add(altAzToVec(maa.alt,maa.az,160));
      moonLight.intensity=0.08+0.3*mi.illum*clamp(maa.alt/30,0,1);
    }
  }
  updateInfoPanel(sunAA,vf);
}
function viewDir(){
  return new THREE.Vector3(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),
    -Math.cos(yaw)*Math.cos(pitch));
}
function angleTo(alt,az){
  const v=altAzToVec(alt,az,1),d=viewDir();
  return Math.acos(clamp(v.dot(d),-1,1))*R2D;
}
function nearestObject(){
  let best=null;
  const consider=(name,alt,az,kind,extra)=>{
    if(alt<0)return;
    const a=angleTo(alt,az);
    if(a<8&&(!best||a<best.angle))best={name:name,alt:alt,az:az,kind:kind,angle:a,extra:extra};
  };
  for(const name in skyObjs.constLabels){
    const L=skyObjs.constLabels[name];
    consider(name,L.alt,L.az,'星座',STORIES[name]||'');
  }
  skyObjs.planetObjs.forEach(o=>consider(o.p.name,o.alt,o.az,'行星',
    o.p.name==='金星'?'金星是天空中最亮的行星，常在清晨或黃昏出現。':
    o.p.name==='木星'?'木星是最大的行星，望遠鏡下可見四顆伽利略衛星排成一列。':
    o.p.name==='土星'?'土星的光環用小型望遠鏡就能看見，是觀星活動的人氣目標。':
    o.p.name==='火星'?'火星呈橘紅色，衝的時期最亮，約每兩年接近地球一次。':
    '水星離太陽近，只在日出前或日落後的低空短暫出現。'));
  if(skyObjs.moon)consider('月亮',skyObjs.moon.alt,skyObjs.moon.az,'月亮',
    skyObjs.moon.phase+'，月齡 '+skyObjs.moon.age.toFixed(1)+' 天，亮面 '+
    Math.round(skyObjs.moon.illum*100)+'%。滿月前後月光會掩蓋暗星與銀河。');
  skyObjs.starLabels.forEach(L=>consider(L.name,L.alt,L.az,L.const+'的亮星',
    STORIES[L.const]||''));
  return best;
}
function buildMission(){
  const cands=[];
  for(const name in skyObjs.constLabels){
    const L=skyObjs.constLabels[name];
    if(L.alt>18)cands.push({name:name,kind:'星座'});
  }
  skyObjs.planetObjs.forEach(o=>{if(o.alt>12)cands.push({name:o.p.name,kind:'行星'});});
  if(skyObjs.moon&&skyObjs.moon.alt>15)cands.push({name:'月亮',kind:'月亮'});
  const tp=taipeiParts(dateObj);const rnd=mulberry(tp.y*372+tp.mo*31+tp.d);
  for(let i=cands.length-1;i>0;i--){const j=Math.floor(rnd()*(i+1));
    const t=cands[i];cands[i]=cands[j];cands[j]=t;}
  mission=cands.slice(0,5);missionIdx=0;
  updateMissionUI();
}
function missionTargetPos(){
  if(missionIdx>=mission.length)return null;
  const m=mission[missionIdx];
  if(m.kind==='星座'){const L=skyObjs.constLabels[m.name];return L?{alt:L.alt,az:L.az}:null;}
  if(m.kind==='行星'){const o=skyObjs.planetObjs.find(x=>x.p.name===m.name);
    return o?{alt:o.alt,az:o.az}:null;}
  return skyObjs.moon?{alt:skyObjs.moon.alt,az:skyObjs.moon.az}:null;
}
function checkIn(){
  const pos=missionTargetPos();
  if(!pos){showToast('觀星任務全部完成！太棒了');return;}
  const a=angleTo(pos.alt,pos.az);
  if(a<(telescope?5:7)){
    score+=100;missionIdx++;
    showToast('打卡成功：'+mission[missionIdx-1].name+' +100 分');
    chime();
    if(missionIdx>=mission.length)showToast('觀星任務全部完成！總分 '+score);
    updateMissionUI();
  }else{
    showToast('還沒對準「'+mission[missionIdx].name+'」（差約 '+Math.round(a)+'°），把十字準星移到它身上再打卡');
  }
}
let toastTimer=0;
function showToast(msg){
  if(!ui)return;
  ui.toast.textContent=msg;ui.toast.style.display='block';toastTimer=3.2;
}
let audioCtx=null;
function chime(){
  try{
    if(!audioCtx)audioCtx=new (window.AudioContext||window.webkitAudioContext)();
    [784,988,1319].forEach((f,i)=>{
      const o=audioCtx.createOscillator(),g=audioCtx.createGain();
      o.type='sine';o.frequency.value=f;
      const t=audioCtx.currentTime+i*0.11;
      g.gain.setValueAtTime(0.07,t);g.gain.exponentialRampToValueAtTime(0.001,t+0.5);
      o.connect(g);g.connect(audioCtx.destination);o.start(t);o.stop(t+0.55);
    });
  }catch(e){}
}

function updateInfoPanel(sunAA,vf){
  if(!ui)return;
  const mi=skyObjs.moon;
  const twilight=sunAA.alt>0?'白天（星星還沒出來）':
    sunAA.alt>-6?'民用晨昏蒙影':sunAA.alt>-12?'航海晨昏蒙影':
    sunAA.alt>-18?'天文晨昏蒙影':'完全入夜';
  const shower=showerInfo(dateObj);
  ui.info.innerHTML='<b>校園觀星</b>　'+spotName+'<br>'+
    fmtDate(dateObj)+'（台灣時間）<br>'+
    '太陽高度 '+sunAA.alt.toFixed(1)+'°・'+twilight+'<br>'+
    (mi?'月亮：'+mi.phase+'・亮面 '+Math.round(mi.illum*100)+'%'+
      (mi.alt>0?'・高度 '+mi.alt.toFixed(0)+'°':'・在地平線下')+'<br>':'')+
    (shower?'<span class="st-shower">'+shower.name+
      (shower.diff===0?'今晚極大！':'極大在 '+(shower.diff>0?shower.diff+' 天後':(-shower.diff)+' 天前'))+
      '（每小時約 '+shower.zhr+' 顆）</span><br>':'')+
    '<span class="st-sub">'+SEASON_TEXT[seasonOf(dateObj)]+'</span>';
  ui.clock.textContent=fmtDate(dateObj);
  const tp=taipeiParts(dateObj);
  if(document.activeElement!==ui.timeSlider)
    ui.timeSlider.value=tp.h*60+tp.mi;
  if(document.activeElement!==ui.dateInput){
    const p=n=>String(n).padStart(2,'0');
    ui.dateInput.value=tp.y+'-'+p(tp.mo+1)+'-'+p(tp.d);
  }
}
function updateMissionUI(){
  if(!ui)return;
  if(!mission.length){ui.mission.innerHTML='<b>觀星任務</b><br>今晚這個時間可見目標較少，調整時間到入夜後再試。';return;}
  ui.mission.innerHTML='<b>觀星任務</b>　分數 '+score+'<br>'+
    mission.map((m,i)=>'<span class="'+(i<missionIdx?'st-done':i===missionIdx?'st-now':'')+'">'+
      (i<missionIdx?'✓ ':'')+(i+1)+'. 找到'+m.name+'</span>').join('<br>')+
    (missionIdx<mission.length?'<br><span class="st-sub">把十字準星對準目標，按 E 或「打卡」</span>'
      :'<br><span class="st-now">全部完成！</span>');
}
function buildUI(){
  const style=document.createElement('style');
  style.textContent=
  '#stRoot{position:absolute;inset:0;z-index:16;pointer-events:none;color:#e0f2fe;'+
    'font-family:inherit;text-shadow:0 1px 3px rgba(0,0,0,.85)}'+
  '.st-panel{position:absolute;background:rgba(6,14,30,.72);border:1px solid rgba(125,211,252,.45);'+
    'border-radius:12px;padding:9px 13px;line-height:1.5;font-size:14px}'+
  '#stInfo{left:calc(10px + env(safe-area-inset-left));top:64px;max-width:min(400px,72vw)}'+
  '#stMission{right:calc(10px + env(safe-area-inset-right));top:64px;min-width:168px}'+
  '.st-sub{color:#a5c8e8;font-size:12.5px}.st-shower{color:#fde68a;font-weight:700}'+
  '.st-done{color:#6ee7b7;text-decoration:line-through}.st-now{color:#fde68a;font-weight:800}'+
  '#stCross{position:absolute;left:50%;top:50%;width:30px;height:30px;transform:translate(-50%,-50%);opacity:.9}'+
  '#stCross:before,#stCross:after{content:"";position:absolute;background:rgba(224,242,254,.9)}'+
  '#stCross:before{left:50%;top:0;width:2px;height:100%;transform:translateX(-50%)}'+
  '#stCross:after{top:50%;left:0;height:2px;width:100%;transform:translateY(-50%)}'+
  '#stObj{left:50%;top:calc(50% + 44px);transform:translateX(-50%);text-align:center;'+
    'max-width:min(520px,88vw);display:none}'+
  '#stObj b{color:#fde68a;font-size:17px}'+
  '#stToast{position:absolute;left:50%;top:20%;transform:translateX(-50%);font-size:21px;'+
    'font-weight:900;color:#fde68a;display:none;text-align:center;max-width:92vw}'+
  '#stBar{position:absolute;left:50%;bottom:calc(10px + env(safe-area-inset-bottom));'+
    'transform:translateX(-50%);display:flex;gap:7px;align-items:center;flex-wrap:wrap;'+
    'justify-content:center;max-width:98vw;pointer-events:auto;background:rgba(6,14,30,.78);'+
    'border:1px solid rgba(125,211,252,.45);border-radius:14px;padding:8px 10px}'+
  '.st-btn{pointer-events:auto;cursor:pointer;border:1.5px solid rgba(125,211,252,.65);'+
    'background:rgba(12,30,54,.9);color:#e0f2fe;border-radius:9px;padding:7px 10px;'+
    'font-size:13.5px;font-family:inherit;min-height:40px}'+
  '.st-btn.on{background:#155e8a;color:#fff;border-color:#7dd3fc}'+
  '#stBar input[type=date]{background:#0c1e36;color:#e0f2fe;border:1px solid rgba(125,211,252,.65);'+
    'border-radius:9px;padding:7px;font-family:inherit;min-height:40px}'+
  '#stTime{width:min(220px,42vw);accent-color:#38bdf8}'+
  '#stClock{font-weight:800;color:#fff;white-space:nowrap}'+
  '#stScope{position:absolute;inset:0;display:none;pointer-events:none;'+
    'background:radial-gradient(circle at 50% 50%,transparent 34vmin,rgba(0,0,0,.96) 36vmin)}'+
  '#stJoy{position:absolute;left:calc(16px + env(safe-area-inset-left));'+
    'bottom:calc(118px + env(safe-area-inset-bottom));width:112px;height:112px;border-radius:50%;'+
    'background:rgba(6,14,30,.4);border:1.5px solid rgba(125,211,252,.55);pointer-events:auto;'+
    'touch-action:none;display:none}'+
  '#stKnob{position:absolute;left:37px;top:37px;width:38px;height:38px;border-radius:50%;'+
    'background:rgba(224,242,254,.85)}'+
  '#stRoot.red .st-panel,#stRoot.red #stBar{background:rgba(40,4,2,.82);border-color:rgba(255,90,70,.6);color:#fecaca}'+
  '#stRoot.red .st-btn{background:rgba(60,8,4,.9);color:#fecaca;border-color:rgba(255,90,70,.65)}'+
  '#stRoot.red .st-btn.on{background:#7f1d1d;color:#fff}'+
  '@media (max-width:760px){#stInfo{top:118px;font-size:12.5px;max-width:58vw}'+
    '#stMission{top:118px;min-width:128px;font-size:12.5px}#stObj{display:none!important}}';
  document.head.appendChild(style);
  const root=document.createElement('div');root.id='stRoot';
  root.innerHTML=
  '<div class="st-panel" id="stInfo"></div>'+
  '<div class="st-panel" id="stMission"></div>'+
  '<div id="stCross"></div>'+
  '<div class="st-panel" id="stObj"></div>'+
  '<div id="stToast"></div><div id="stScope"></div>'+
  '<div id="stJoy"><div id="stKnob"></div></div>'+
  '<div id="stBar">'+
    '<input type="date" id="stDate" aria-label="日期">'+
    '<input type="range" id="stTime" min="0" max="1439" step="1" aria-label="時間">'+
    '<span id="stClock"></span>'+
    '<button class="st-btn" id="stPlay">▶ 時間流逝</button>'+
    '<button class="st-btn" id="stNow">現在</button>'+
    '<button class="st-btn" data-season="2,20">春</button>'+
    '<button class="st-btn" data-season="5,21">夏</button>'+
    '<button class="st-btn" data-season="8,23">秋</button>'+
    '<button class="st-btn" data-season="11,21">冬</button>'+
    '<button class="st-btn on" id="stLines">星座線</button>'+
    '<button class="st-btn on" id="stLabels">標籤</button>'+
    '<button class="st-btn on" id="stMilky">銀河</button>'+
    '<button class="st-btn on" id="stLights">校園燈（光害）</button>'+
    '<button class="st-btn" id="stRed">紅光手電筒</button>'+
    '<button class="st-btn" id="stScopeBtn">望遠鏡</button>'+
    '<button class="st-btn" id="stSpot">去光華園</button>'+
    '<button class="st-btn" id="stCheck" style="background:#92600a;color:#fff">打卡（E）</button>'+
  '</div>';
  document.body.appendChild(root);
  const $=id=>root.querySelector('#'+id);
  ui={root:root,info:$('stInfo'),mission:$('stMission'),obj:$('stObj'),toast:$('stToast'),
    scope:$('stScope'),dateInput:$('stDate'),timeSlider:$('stTime'),clock:$('stClock'),
    playBtn:$('stPlay'),joy:$('stJoy'),knob:$('stKnob')};
  if(IS_TOUCH)ui.joy.style.display='block';
  const on=(id,fn)=>{$(id).addEventListener('click',e=>{e.stopPropagation();fn(e);});};
  ui.dateInput.addEventListener('change',()=>{
    const p=ui.dateInput.value.split('-').map(Number);
    if(p.length===3){const t=taipeiParts(dateObj);
      dateObj=fromTaipei(p[0],p[1]-1,p[2],t.h,t.mi);updateSky();buildMission();}
  });
  ui.timeSlider.addEventListener('input',()=>{
    const v=+ui.timeSlider.value,t=taipeiParts(dateObj);
    dateObj=fromTaipei(t.y,t.mo,t.d,Math.floor(v/60),v%60);updateSky();
  });
  on('stPlay',()=>{
    playSpeed=playSpeed===0?60:playSpeed===60?600:playSpeed===600?3600:0;
    ui.playBtn.textContent=playSpeed===0?'▶ 時間流逝':'⏸ '+playSpeed+' 倍速';
    ui.playBtn.classList.toggle('on',playSpeed>0);
  });
  on('stNow',()=>{dateObj=new Date();updateSky();buildMission();});
  root.querySelectorAll('[data-season]').forEach(btn=>{
    btn.addEventListener('click',()=>{
      const p=btn.dataset.season.split(',').map(Number);
      dateObj=fromTaipei(taipeiParts(dateObj).y,p[0],p[1],21,0);
      updateSky();buildMission();
      showToast('已切換到'+btn.textContent+'季星空（晚上 9 點）');
    });
  });
  const toggle=(id,get,set)=>on(id,()=>{set(!get());
    $(id).classList.toggle('on',get());updateSky();});
  toggle('stLines',()=>showLines,v=>showLines=v);
  toggle('stLabels',()=>showLabels,v=>showLabels=v);
  toggle('stMilky',()=>showMilky,v=>showMilky=v);
  on('stLights',()=>{
    lightsOn=!lightsOn;$('stLights').classList.toggle('on',lightsOn);
    lamps.forEach(l=>{l.bulb.material.color.setHex(lightsOn?0xffd9a0:0x475569);
      if(l.light)l.light.intensity=lightsOn?0.85:0;});
    showToast(lightsOn?'校園燈打開：光害讓暗星與銀河變淡':'校園燈關閉：銀河與暗星浮現了');
    updateSky();
  });
  on('stRed',()=>{
    redMode=!redMode;$('stRed').classList.toggle('on',redMode);
    root.classList.toggle('red',redMode);
    if(redLight)redLight.intensity=redMode?1.1:0;
    showToast(redMode?'紅光模式：保護夜視，眼睛比較不會被亮光影響':'紅光手電筒關閉');
  });
  on('stScopeBtn',()=>{
    telescope=!telescope;$('stScopeBtn').classList.toggle('on',telescope);
    fovTarget=telescope?14:58;
    ui.scope.style.display=telescope?'block':'none';
    showToast(telescope?'望遠鏡模式：滾輪可微調倍率，拖曳慢慢移動':'回到肉眼視野');
  });
  on('stSpot',()=>{
    if(spotName==='操場'){spotName='光華園';player.set(-48,1.7,-28);
      $('stSpot').textContent='去操場';}
    else{spotName='操場';player.set(45,1.7,35);$('stSpot').textContent='去光華園';}
    showToast('移動到'+spotName+'觀星');
  });
  on('stCheck',checkIn);
  /* 搖桿（觸控移動） */
  let joyId=null;
  ui.joy.addEventListener('pointerdown',e=>{joyId=e.pointerId;
    ui.joy.setPointerCapture(e.pointerId);});
  ui.joy.addEventListener('pointermove',e=>{
    if(e.pointerId!==joyId)return;
    const r=ui.joy.getBoundingClientRect();
    let dx=(e.clientX-r.left-56)/44,dy=(e.clientY-r.top-56)/44;
    const m=Math.hypot(dx,dy);if(m>1){dx/=m;dy/=m;}
    joy.x=dx;joy.y=dy;
    ui.knob.style.left=(37+dx*36)+'px';ui.knob.style.top=(37+dy*36)+'px';
  });
  const joyEnd=e=>{if(e.pointerId===joyId){joyId=null;joy.x=joy.y=0;
    ui.knob.style.left='37px';ui.knob.style.top='37px';}};
  ui.joy.addEventListener('pointerup',joyEnd);
  ui.joy.addEventListener('pointercancel',joyEnd);
}

/* ---------- 輸入 ---------- */
let dragId=null,dragX=0,dragY=0;
function onPointerDown(e){
  if(!active||e.target!==renderer.domElement)return;
  dragId=e.pointerId;dragX=e.clientX;dragY=e.clientY;
}
function onPointerMove(e){
  if(!active||e.pointerId!==dragId)return;
  const sens=telescope?0.0016:0.0042;
  yaw+=(e.clientX-dragX)*sens;
  pitch=clamp(pitch-(e.clientY-dragY)*sens,-0.12,1.52);
  dragX=e.clientX;dragY=e.clientY;
}
function onPointerUp(e){if(e.pointerId===dragId)dragId=null;}
function onWheel(e){
  if(!active)return;
  fovTarget=clamp(fovTarget+(e.deltaY>0?4:-4),10,62);
  telescope=fovTarget<30;
  if(ui)ui.scope.style.display=telescope?'block':'none';
}
function onKeyDown(e){
  if(!active)return;
  keys[e.key.toLowerCase()]=true;
  if(e.key==='e'||e.key==='E')checkIn();
  if(e.key===' '){e.preventDefault();if(ui)ui.playBtn.click();}
}
function onKeyUp(e){keys[e.key.toLowerCase()]=false;}

function enter(ctx){
  if(active)exit();
  scene=ctx.scene;camera=ctx.camera;renderer=ctx.renderer;ctxRef=ctx;
  active=true;
  savedBg=scene.background;savedFog=scene.fog;
  scene.fog=new THREE.Fog(0x0a1226,300,1500);
  savedLights=[];
  scene.traverse(o=>{
    if(o.isLight){savedLights.push({o:o,i:o.intensity});o.intensity*=0.045;}
  });
  buildSky();
  buildUI();
  player.set(45,1.7,35);spotName='操場';yaw=0.6;pitch=0.55;
  fovTarget=58;camera.fov=58;camera.updateProjectionMatrix();
  playSpeed=0;score=0;
  window.addEventListener('pointerdown',onPointerDown);
  window.addEventListener('pointermove',onPointerMove);
  window.addEventListener('pointerup',onPointerUp);
  window.addEventListener('wheel',onWheel,{passive:true});
  window.addEventListener('keydown',onKeyDown);
  window.addEventListener('keyup',onKeyUp);
  updateSky();buildMission();
  showToast('拖曳看星空、WASD 走動；調整日期時間看不同季節的星空');
}
function exit(){
  if(!active)return;
  active=false;
  window.removeEventListener('pointerdown',onPointerDown);
  window.removeEventListener('pointermove',onPointerMove);
  window.removeEventListener('pointerup',onPointerUp);
  window.removeEventListener('wheel',onWheel);
  window.removeEventListener('keydown',onKeyDown);
  window.removeEventListener('keyup',onKeyUp);
  if(ui&&ui.root.parentNode)ui.root.parentNode.removeChild(ui.root);
  ui=null;
  if(group){
    group.traverse(o=>{
      if(o.geometry)o.geometry.dispose();
      if(o.material){if(o.material.map)o.material.map.dispose();o.material.dispose();}
    });
    scene.remove(group);group=null;skyObjs=null;lamps=[];
  }
  savedLights.forEach(s=>{s.o.intensity=s.i;});savedLights=[];
  scene.background=savedBg||new THREE.Color(0x9db8cc);
  scene.fog=savedFog||new THREE.Fog(0x9db8cc,420,1100);
  camera.fov=58;camera.updateProjectionMatrix();
  for(const k in keys)keys[k]=false;
}
function spawnMeteor(shower){
  const m=skyObjs.meteors.find(x=>x.t>=x.dur);
  if(!m)return;
  m.t=0;m.dur=0.65+Math.random()*0.5;
  m.alt=28+Math.random()*45;m.az=Math.random()*360;
  const dir=Math.random()*Math.PI*2;
  m.dAlt=Math.cos(dir)*22;m.dAz=Math.sin(dir)*30;
  m.line.visible=true;
}
function update(dt){
  if(!active||!skyObjs)return;
  dt=Math.min(dt,0.05);
  if(playSpeed>0){
    dateObj=new Date(dateObj.getTime()+dt*playSpeed*1000);
    skyTimer-=dt;
    if(skyTimer<=0){skyTimer=0.12;updateSky();}
  }
  /* 移動 */
  let mx=joy.x,mz=-joy.y;
  if(keys['w']||keys['arrowup'])mz+=1;
  if(keys['s']||keys['arrowdown'])mz-=1;
  if(keys['a']||keys['arrowleft'])mx-=1;
  if(keys['d']||keys['arrowright'])mx+=1;
  if(mx||mz){
    const sp=(keys['shift']?8.5:4.6)*dt;
    const fx=Math.sin(yaw),fz=-Math.cos(yaw);
    const rx=Math.cos(yaw),rz=Math.sin(yaw);
    player.x+=(fx*mz+rx*mx)*sp;
    player.z+=(fz*mz+rz*mx)*sp;
    if(ctxRef&&ctxRef.collideWorld)ctxRef.collideWorld(player,0.45);
    player.x=clamp(player.x,-140,150);player.z=clamp(player.z,-110,105);
    player.y=1.7;
  }
  camera.position.copy(player);
  const d=viewDir();
  camera.lookAt(player.x+d.x,player.y+d.y,player.z+d.z);
  if(Math.abs(camera.fov-fovTarget)>0.05){
    camera.fov+=(fovTarget-camera.fov)*Math.min(1,dt*7);
    camera.updateProjectionMatrix();
  }
  group.position.set(player.x,0,player.z);
  if(redLight)redLight.position.set(player.x,2.2,player.z);
  /* 流星 */
  const shower=showerInfo(dateObj);
  const night=skyObjs.sunAlt<-8;
  meteorTimer-=dt;
  if(night&&meteorTimer<=0){
    spawnMeteor(shower);
    meteorTimer=shower?0.35+Math.random()*0.9:2.5+Math.random()*5;
  }
  skyObjs.meteors.forEach(m=>{
    if(m.t>=m.dur){m.line.visible=false;return;}
    m.t+=dt;
    const k=m.t/m.dur;
    const alt=m.alt+m.dAlt*k,az=m.az+m.dAz*k;
    const head=altAzToVec(alt,az,SKY_R-60);
    const tail=altAzToVec(alt-m.dAlt*0.14,az-m.dAz*0.14,SKY_R-60);
    const pos=m.line.geometry.attributes.position;
    pos.setXYZ(0,tail.x,tail.y,tail.z);pos.setXYZ(1,head.x,head.y,head.z);
    pos.needsUpdate=true;
    m.line.material.opacity=Math.sin(Math.min(k,1)*Math.PI)*0.95;
  });
  /* 中央物件資訊 */
  const near=nearestObject();
  if(ui){
    if(near&&near.angle<6){
      const key=near.name;
      if(key!==lastInfo){
        lastInfo=key;
        ui.obj.innerHTML='<b>'+near.name+'</b>（'+near.kind+'）高度 '+
          near.alt.toFixed(0)+'°<br><span class="st-sub">'+near.extra+'</span>';
      }
      ui.obj.style.display='block';
    }else{ui.obj.style.display='none';lastInfo='';}
    if(toastTimer>0){toastTimer-=dt;
      if(toastTimer<=0)ui.toast.style.display='none';}
  }
}
window.StarsMode={
  enter:enter,exit:exit,update:update,
  get active(){return active;},
  debug:{
    state:function(){return {active:active,date:fmtDate(dateObj),sunAlt:skyObjs?skyObjs.sunAlt:null,
      spot:spotName,score:score,mission:mission.map(m=>m.name),missionIdx:missionIdx,
      visibleConsts:skyObjs?skyObjs.visibleConsts:[],lightsOn:lightsOn,
      moon:skyObjs&&skyObjs.moon?{phase:skyObjs.moon.phase,illum:skyObjs.moon.illum,
        alt:skyObjs.moon.alt,az:skyObjs.moon.az}:null,
      planets:skyObjs?skyObjs.planetObjs.map(o=>({name:o.p.name,alt:o.alt,az:o.az})):[]};},
    setDateTime:function(iso){const m=iso.match(/(\d+)-(\d+)-(\d+)T(\d+):(\d+)/);
      dateObj=m?fromTaipei(+m[1],+m[2]-1,+m[3],+m[4],+m[5]):new Date(iso);
      updateSky();buildMission();},
    setView:function(yawDeg,pitchDeg){yaw=yawDeg*D2R;pitch=pitchDeg*D2R;},
    lookAtAltAz:function(alt,az){pitch=clamp(alt,-5,88)*D2R;yaw=az*D2R;},
    constAltAz:function(name){const L=skyObjs.constLabels[name];
      return L?{alt:L.alt,az:L.az}:null;},
    setLights:function(on){lightsOn=!!on;updateSky();},
    checkIn:checkIn,
    astro:{altAz:altAz,sunRaDec:sunRaDec,moonInfo:moonInfo,planetRaDec:planetRaDec,
      lstDeg:lstDeg,galacticToRaDec:galacticToRaDec}
  }
};
})();
