'use strict';
/* Cartes NEXUS + Citadelle générées côté serveur (mêmes spécifications que le jeu) + armes/agents. */
const MAPDEFS=[];
'use strict';
/* ====================== NEXUS : première carte compétitive (A / Mid / B) ======================
   Source unique = NEXUS_SPEC (rectangles, hauteurs, escaliers). Le rendu actuel (raycasting) en tire une grille
   jouable ; un futur backend Three.js extrudera les mêmes volumes (champ z/h). */
const NEXUS_SPEC={
  size:[64,44], theme:6,
  /* zones : f = sol, z = altitude en cases (non rendue par le raycaster) */
  zones:[
    {n:'Hangar Attaque',r:[1,15,11,14],f:':'},{n:'Mid',r:[24,12,16,20],f:','},
    {n:'Spawn→Mid',r:[12,20,12,4],f:'-'},{n:'Mid Bas',r:[12,26,13,3],f:'.'},{n:'Conduit A',r:[14,8,3,12],f:'.'},{n:'Conduit B',r:[14,24,3,12],f:'.'},
    {n:'A Main route',r:[8,7,3,8],f:'.'},{n:'A Lobby',r:[4,2,22,6],f:'.'},{n:'A Main',r:[26,3,14,4],f:'-'},{n:'A Short',r:[31,7,4,6],f:'.'},
    {n:'Site A',r:[40,2,20,10],f:'.'},{n:'Plante A',r:[46,4,8,6],f:'a'},{n:'Mid-A',r:[38,10,3,3],f:'.'},
    {n:'B Main route',r:[8,29,3,8],f:'.'},{n:'B Lobby',r:[4,36,20,6],f:'.'},{n:'B Main',r:[24,37,14,4],f:'-'},{n:'Mid Connector',r:[28,31,5,7],f:'.'},
    {n:'Site B',r:[40,31,20,10],f:'.'},{n:'Plante B',r:[46,33,8,6],f:'b'},{n:'Mid-B',r:[38,30,3,3],f:'.'},
    {n:'Hangar Défense',r:[52,13,11,17],f:':'},{n:'Sortie A',r:[55,11,3,3],f:'.'},{n:'Sortie B',r:[55,29,3,3],f:'.'},{n:'Défense Mid',r:[40,20,12,4],f:'-'}
  ],
  /* z : altitude de sol (0=bas, 1=plateforme, 2=haute) pour le futur moteur 3D ; stairs = escaliers entre deux altitudes */
  platforms:[{n:'Passerelle A',r:[42,2,6,3],z:1},{n:'Plateforme Mid',r:[24,12,4,4],z:1},{n:'Tour B',r:[52,35,5,4],z:1},{n:'Balcon Mid-Est',r:[36,13,4,3],z:1}],
  stairs:[{r:[40,3,2,2],dir:'e'},{r:[28,13,2,2],dir:'w'},{r:[49,36,3,2],dir:'e'},{r:[33,14,3,2],dir:'e'}],
  stairFloor:'z',
  spawns:[{team:0,r:[2,17,9,10]},{team:1,r:[55,16,6,10]}],
  solids:[ /* [x,y,w,h,char] k=caisses m=conteneurs t=tuyaux/câbles f=machines g=écrans w=portes */
    [30,18,6,8,'#'],[26,14,3,2,'m'],[37,17,2,2,'m'],[26,28,3,2,'m'],[36,28,3,2,'m'],[28,17,1,1,'t'],[38,17,1,1,'t'],[28,26,1,1,'t'],[38,26,1,1,'t'],[25,21,1,2,'k'],[34,15,1,1,'k'],[30,29,1,1,'k'],
    [6,3,2,2,'k'],[12,5,3,2,'m'],[19,3,2,1,'t'],[22,6,1,1,'k'],[27,5,2,1,'k'],[33,4,1,2,'t'],
    [44,8,3,2,'k'],[49,2,4,2,'m'],[57,8,2,3,'f'],[41,6,1,2,'t'],[53,10,2,1,'k'],[47,5,1,1,'t'],
    [6,38,3,2,'m'],[12,37,2,3,'k'],[18,39,3,2,'t'],[30,38,2,1,'k'],[35,40,2,1,'m'],[26,38,1,2,'t'],
    [43,32,6,3,'#'],[57,37,2,3,'f'],[41,38,3,2,'m'],[57,32,2,2,'m'],[54,31,2,1,'k'],[46,40,2,1,'t'],[44,36,2,2,'k'],
    [57,19,3,2,'k'],[54,25,2,2,'m'],[44,21,1,2,'t'],[47,22,1,1,'k'],[4,19,2,2,'t'],[8,25,2,1,'k'],[8,17,1,1,'t'],
    [15,13,1,1,'t'],[15,30,1,1,'t'],[18,21,1,1,'k'],[20,27,1,1,'t']
  ],
  inner:{r:[31,19,4,6],f:':',doors:[[30,21,1,2],[35,21,1,2]]}, /* Tour du Mid : salle avec 2 portes */
  signs:[{x:50,y:1,s:0},{x:57,y:1,s:0},{x:50,y:42,s:1},{x:44,y:42,s:1}], /* A orange / B cyan sur les murs du fond */
  calls:[['Spawn Attaque',6,22],['Spawn Défense',58,21],['A Lobby',14,4],['A Main',32,5],['A Short',33,9],['Site A',50,7],['Conduit A',15,13],['Mid',31,16],['Mid Haut',26,13],['Mid Bas',20,27],['Tour du Mid',33,22],['Défense Mid',45,22],['Mid Connector',30,34],['B Lobby',12,38],['B Main',31,39],['Site B',50,36],['Conduit B',15,30],['Tour B',54,36],['Sortie A',56,12],['Sortie B',56,30]],
  chests:[[10,4,'heal'],[45,8,'power'],[32,9,'heal'],[27,22,'heal'],[33,22,'power'],[55,38,'power'],[8,39,'heal'],[58,22,'heal'],[15,16,'heal'],[15,32,'heal'],[44,35,'heal'],[36,38,'heal']],
  lanes:[
    [[[9,12],[9,5],[20,4],[34,4],[46,7]],[[16,21],[24,21],[34,17]],[[9,31],[9,38],[20,38],[34,38],[46,36]],[[16,27],[26,27],[32,33],[34,38]]],
    [[[57,14],[54,8],[44,6]],[[44,21],[38,21]],[[57,30],[52,35],[44,36]],[[44,21],[34,28],[32,34]]]
  ],
  sites:[{n:'A',x:50,y:7},{n:'B',x:50,y:36}]
};
function buildNexus(sp){
  const W=sp.size[0], H=sp.size[1], G=Array.from({length:H},()=>Array(W).fill('#'));
  const R=(x,y,w,h,c)=>{ for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++) if(i>0&&j>0&&i<W-1&&j<H-1) G[j][i]=c; };
  (sp.houses||[]).forEach(h=>{ sp.platforms.push({r:h.plat,z:1}); sp.stairs.push({r:h.stairs.slice(0,4),dir:h.stairs[4]}); });
  sp.zones.forEach(z=>R(z.r[0],z.r[1],z.r[2],z.r[3],z.f));
  sp.platforms.forEach(p=>R(p.r[0],p.r[1],p.r[2],p.r[3],'|'));
  sp.stairs.forEach(s=>R(s.r[0],s.r[1],s.r[2],s.r[3],sp.stairFloor));
  sp.spawns.forEach(s=>R(s.r[0],s.r[1],s.r[2],s.r[3],'S'));
  sp.solids.forEach(s=>R(s[0],s[1],s[2],s[3],s[4]));
  (sp.houses||[]).forEach(h=>{ R(h.r[0],h.r[1],h.r[2],h.r[3],'#'); R(h.r[0]+1,h.r[1]+1,h.r[2]-2,h.r[3]-2,':'); h.doors.forEach(d=>R(d[0],d[1],d[2],d[3],':')); h.glass.forEach(d=>R(d[0],d[1],d[2],d[3],'G')); });
  { const t=sp.inner.r; R(t[0],t[1],t[2],t[3],sp.inner.f); for(const d of sp.inner.doors) R(d[0],d[1],d[2],d[3],sp.inner.f); }
  // variété de murs : bandes de panneaux, cloisons de verre, portes
  for(let y=1;y<H-1;y++) for(let x=1;x<W-1;x++){ if(G[y][x]!=='#') continue; let near=false; for(const [a,b] of [[1,0],[-1,0],[0,1],[0,-1]]){ const c=G[y+b][x+a]; if(c&&!'#=%wmtfgk'.includes(c)) near=true; }
    if(!near) continue; const h=(x*7+y*13)%11; G[y][x]=h<4?'#':h<6?'=':h<8?'%':h<9?'f':h<10?'t':'g'; }
  for(let i=0;i<W;i++){ G[0][i]='#'; G[H-1][i]='#'; } for(let j=0;j<H;j++){ G[j][0]='#'; G[j][W-1]='#'; }
  const heights=(Hh,Wd)=>{ const L=.3;
    for(const p of sp.platforms) for(let j=p.r[1];j<p.r[1]+p.r[3];j++) for(let i=p.r[0];i<p.r[0]+p.r[2];i++) Hh[j*Wd+i]=p.z*L;
    for(const s of sp.stairs){ const [x,y,w,h]=s.r; for(let j=y;j<y+h;j++) for(let i=x;i<x+w;i++){ const t=s.dir==='e'?(i-x+1)/w:s.dir==='w'?(x+w-i)/w:s.dir==='s'?(j-y+1)/h:(y+h-j)/h; Hh[j*Wd+i]=((s.z||0)+t)*L; } } };
  const texOv=new Map(); for(const s of sp.signs) texOv.set(s.y*W+s.x,s.s);
  const calls=sp.calls.map(c=>({n:c[0],x:c[1]+.5,y:c[2]+.5}));
  return {name:'NEXUS',theme:sp.theme,desc:'Complexe industriel futuriste : A Main, grand Mid avec tour, Mid Connector vers B, conduits secrets.',
    rows:G.map(r=>r.join('')),lanes:[],lanesAbs:sp.lanes,chestQ:[],chestAbs:sp.chests.map(c=>[c[0]+.5,c[1]+.5,c[2]]),callsFull:calls,texOv,sites:sp.sites,spec:sp,heights};
}
MAPDEFS.push(buildNexus(NEXUS_SPEC));

'use strict';
/* ====================== CITADELLE : carte de ville tactique à dénivelés (sites A / B surélevés, mid à deux niveaux, ciels A/B) ====================== */
const CITA_SPEC={
  size:[64,44], theme:0,
  zones:[
    {n:'Hangar Attaque',r:[1,15,11,14],f:':'},{n:'Rue Spawn',r:[12,19,10,6],f:'-'},{n:'Mid',r:[22,14,19,16],f:'-'},
    {n:'Allée A',r:[8,6,4,9],f:'.'},{n:'A Lobby',r:[4,2,18,5],f:'.'},{n:'Marché A',r:[22,3,18,5],f:'-'},{n:'Site A',r:[41,2,19,11],f:'.'},{n:'Plante A',r:[47,4,8,6],f:'a'},{n:'A Court',r:[38,8,3,6],f:'.'},{n:'Mid-A',r:[36,12,4,3],f:'.'},
    {n:'Allée B',r:[8,29,4,9],f:'.'},{n:'B Lobby',r:[4,37,18,5],f:'.'},{n:'Marché B',r:[22,36,18,5],f:'-'},{n:'Site B',r:[41,31,19,11],f:'.'},{n:'Plante B',r:[47,33,8,6],f:'b'},{n:'B Court',r:[38,30,3,6],f:'.'},{n:'Mid-B',r:[36,29,4,3],f:'.'},{n:'Connecteur B',r:[30,30,6,7],f:'.'},
    {n:'Hangar Défense',r:[52,14,11,16],f:':'},{n:'Sortie A',r:[55,12,3,3],f:'.'},{n:'Sortie B',r:[55,29,3,3],f:'.'},{n:'Défense Mid',r:[41,19,11,5],f:'-'}
  ],
  platforms:[{n:'Site A',r:[45,3,14,9],z:1},{n:'Ciel A',r:[53,2,7,3],z:2},{n:'Passerelle Mid',r:[24,14,12,3],z:1},{n:'Site B',r:[45,32,14,9],z:1},{n:'Ciel B',r:[53,39,7,3],z:2}],
  stairs:[
    {r:[41,5,4,3],dir:'e'},{r:[41,9,4,3],dir:'e'},{r:[55,12,3,3],dir:'n'},{r:[50,2,3,3],dir:'e',z:1},
    {r:[27,17,4,2],dir:'n'},{r:[36,14,2,3],dir:'w'},
    {r:[41,34,4,3],dir:'e'},{r:[41,38,4,3],dir:'e'},{r:[55,29,3,3],dir:'s'},{r:[50,39,3,3],dir:'e',z:1}
  ],
  stairFloor:'z',
  spawns:[{team:0,r:[2,17,9,10]},{team:1,r:[54,16,7,10]}],
  solids:[
    [29,19,6,6,'#'],[24,19,2,2,'m'],[38,25,2,2,'m'],[25,26,3,2,'k'],[37,17,2,1,'k'],
    [8,3,2,2,'k'],[14,4,3,1,'k'],[18,5,2,1,'m'],[30,5,2,1,'k'],[34,4,1,2,'k'],
    [43,3,2,2,'k'],[49,3,3,2,'m'],[56,7,2,3,'#'],[52,10,2,1,'k'],[47,10,2,1,'k'],[38,10,1,1,'k'],
    [8,39,2,2,'k'],[14,39,3,1,'k'],[18,38,2,1,'m'],[30,38,2,1,'k'],[34,38,1,2,'k'],
    [43,40,2,2,'k'],[49,39,3,2,'m'],[56,34,2,3,'#'],[52,32,2,1,'k'],[47,32,2,1,'k'],[38,32,1,1,'k'],
    [4,17,2,2,'k'],[4,25,2,2,'k'],[9,21,1,2,'t'],[57,17,3,2,'k'],[54,25,2,2,'m'],[44,21,1,2,'t'],[32,32,2,2,'k']
  ],
  houses:[
    {r:[24,8,8,6],doors:[[29,8,2,1]],glass:[[25,8,3,1],[26,13,4,1]],plat:[25,9,6,2],stairs:[25,11,2,2,'n']},
    {r:[23,30,7,6],doors:[[26,35,2,1]],glass:[[24,35,2,1],[28,35,1,1],[25,30,4,1]],plat:[24,31,5,2],stairs:[24,33,2,2,'n']},
    {r:[13,7,8,7],doors:[[18,7,2,1]],glass:[[14,7,3,1]],plat:[14,8,6,2],stairs:[14,10,2,2,'n']},
    {r:[13,30,8,7],doors:[[18,36,2,1]],glass:[[14,36,3,1]],plat:[14,31,6,2],stairs:[14,33,2,2,'n']}
  ],
  inner:{r:[0,0,0,0],f:':',doors:[]},
  signs:[],
  calls:[['Maison A',28,11],['Maison B',26,33],['Maison Lobby A',17,10],['Maison Lobby B',17,33],['Spawn Attaque',6,22],['Spawn Défense',58,22],['A Lobby',12,4],['Marché A',30,6],['A Court',39,10],['Site A',50,7],['Ciel A',56,3],['Mid',27,23],['Passerelle Mid',29,15],['Défense Mid',46,21],['B Lobby',12,40],['Marché B',30,39],['B Court',39,33],['Site B',50,36],['Ciel B',56,40],['Connecteur B',32,34]],
  chests:[[29,9,'power'],[27,32,'power'],[19,9,'power'],[19,32,'power'],[10,5,'heal'],[27,5,'power'],[44,8,'power'],[27,22,'heal'],[37,22,'power'],[16,22,'heal'],[56,6,'heal'],[10,40,'heal'],[27,38,'power'],[44,37,'power'],[56,37,'heal'],[58,22,'heal']],
  lanes:[
    [[[9,14],[9,6],[16,4],[30,5],[42,7]],[[16,22],[24,22],[28,16]],[[9,30],[9,38],[16,39],[30,38],[42,36]],[[16,25],[25,24],[32,33],[34,38]]],
    [[[57,15],[56,12],[50,7]],[[46,21],[40,21]],[[57,28],[56,31],[50,36]],[[46,21],[38,28],[33,33]]]
  ],
  sites:[{n:'A',x:50,y:7},{n:'B',x:50,y:36}]
};
{ const m=buildNexus(CITA_SPEC); m.name='Citadelle'; m.desc='Ville à étages : sites A et B surélevés, ciels, passerelle de mid, rues commerçantes avec magasins.'; MAPDEFS.push(m); }

const WALLCH={'#':1,'=':2,'%':3,'w':4,'m':5,'t':6,'f':7,'g':8,'k':9,'G':10};
const maps=MAPDEFS.map((d,i)=>{ const h=d.rows.length, w=d.rows[0].length, rows=[], spawns=[[],[]];
  for(let y=0;y<h;y++){ const r=[]; for(let x=0;x<w;x++){ const ch=d.rows[y][x]; r.push(WALLCH[ch]||0); if(ch==='S') spawns[x<w/2?0:1].push([x+.5,y+.5]); } rows.push(r); }
  const hg=new Float32Array(w*h); if(d.heights) d.heights(hg,w,h);
  return {id:i+8,name:d.name,theme:d.theme,w,h,rows,heights:d.heights?Array.from(hg):null,spawns}; });
module.exports={maps,weapons:[{"id":"ar","type":"rifle","name":"AR-7 Fusil d'assaut","dmg":26,"rate":0.12,"mag":30,"reload":2.1,"spread":0.009,"hip":0.014,"pellets":1,"auto":true,"zoom":1.5,"hb":{"head":4,"body":1,"leg":0.8}},{"id":"smg","type":"smg","name":"SMG-9","dmg":14,"rate":0.075,"mag":35,"reload":1.8,"spread":0.02,"hip":0.02,"pellets":1,"auto":true,"zoom":1.3,"hb":{"head":2.5,"body":1,"leg":0.8}},{"id":"sg","type":"shotgun","name":"SG-12 Pompe","dmg":13,"rate":0.85,"mag":6,"reload":2.7,"spread":0.045,"hip":0.035,"pellets":8,"auto":false,"zoom":1.2,"falloff":true,"hb":{"head":1.5,"body":1,"leg":0.8}},{"id":"dmr","type":"dmr","name":"M-14 Tireur d'\u00e9lite","dmg":48,"rate":0.42,"mag":10,"reload":2.4,"spread":0.003,"hip":0.03,"pellets":1,"auto":false,"zoom":2.3,"hb":{"head":3,"body":1,"leg":0.8}},{"id":"sn","type":"sniper","name":"LR-90 Sniper","dmg":70,"rate":1.3,"mag":5,"reload":3.1,"spread":0.0015,"hip":0.06,"pellets":1,"auto":false,"zoom":3.6,"scope":true,"hb":{"head":1.8,"body":1,"leg":0.95}},{"id":"pi","type":"pistol","name":"P-12 Pistolet","dmg":26,"rate":0.2,"mag":12,"reload":1.5,"spread":0.007,"hip":0.012,"pellets":1,"auto":false,"zoom":1.35,"hb":{"head":3,"body":1,"leg":0.8}},{"id":"fist","type":"fist","name":"Poings","dmg":18,"rate":0.45,"mag":999,"reload":0,"spread":0,"hip":0,"pellets":1,"auto":true,"zoom":1,"melee":1.3,"hb":{"head":4,"body":1,"leg":0.8}}],agents:[{"id":"nova","name":"Nova","hp":100,"spd":1,"ab":"dash","cd":7},{"id":"brute","name":"Brute","hp":130,"spd":0.92,"ab":"shield","cd":18},{"id":"spectre","name":"Spectre","hp":90,"spd":1,"ab":"radar","cd":20},{"id":"rush","name":"Rush","hp":90,"spd":1.07,"ab":"boost","cd":16},{"id":"doc","name":"Doc","hp":100,"spd":1,"ab":"heal","cd":20},{"id":"vesper","name":"Vesper","hp":95,"spd":1.02,"ab":"shield","cd":16},{"id":"raven","name":"Raven","hp":90,"spd":1.03,"ab":"radar","cd":19},{"id":"dune","name":"Dune","hp":100,"spd":1.05,"ab":"boost","cd":15},{"id":"caspian","name":"Caspian","hp":120,"spd":0.95,"ab":"heal","cd":20},{"id":"helix","name":"Helix","hp":105,"spd":1,"ab":"dash","cd":7}],hit:{"head": 0.54, "leg": 0.24},walk:2.3};
