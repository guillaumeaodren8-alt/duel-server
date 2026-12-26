'use strict';
/* Exporte les cartes du jeu (grille, hauteurs, points d'apparition) vers data.json pour le serveur.
   Usage : node export_maps.js   (depuis le dossier server/) */
const vm=require('vm'),fs=require('fs'),path=require('path');
const dir=path.join(__dirname,'..');
const order=['weapons.js','audio.js','config.js','maps.js','graphics.js','graphics3d.js','player.js','enemies.js','modes.js','nexus.js','citadelle.js','lobby.js','main.js'];
const src=order.map(f=>fs.readFileSync(path.join(dir,f),'utf8')).join('\n');
const mk=()=>new Proxy(function(){},{get:(t,k)=>{ if(k==='measureText')return ()=>({width:50}); if(k==='toDataURL')return ()=>'data:'; if(k==='getImageData'||k==='createImageData')return (a,b,w,h)=>{ if(k==='createImageData'){w=a;h=b;} return {data:new Uint8ClampedArray(w*h*4)}; }; return mk(); },apply:()=>mk(),set:()=>true});
const P=mk(), el=()=>({getContext:()=>P,addEventListener(){},style:{},set innerHTML(v){},querySelectorAll:()=>[],closest(){return null},parentNode:{addEventListener(){}},width:480,height:270,dataset:{},classList:{toggle(){}}});
const store={}; const ctx={document:{getElementById:()=>el(),createElement:()=>el(),pointerLockElement:null},localStorage:{getItem:k=>store[k]||null,setItem:(k,v)=>{store[k]=v},removeItem:k=>{delete store[k]}},window:null,navigator:{getGamepads:()=>[]},performance:{now:()=>0},innerWidth:1280,innerHeight:720,devicePixelRatio:1,console,Math,setInterval(){},clearInterval(){},requestAnimationFrame(){}};
ctx.window=ctx; ctx.addEventListener=()=>{}; vm.createContext(ctx);
const out=vm.runInContext(src+`
(function(){ const L=[]; MAPDEFS.forEach((d,i)=>{ loadMap(d); L.push({id:i,name:d.name,theme:d.theme,w:MW,h:MH,rows:map.map(r=>Array.from(r)),heights:HAS_H?Array.from(HGT):null,spawns:spawns}); }); return JSON.stringify({maps:L,weapons:WEAPONS,agents:AGENTS.map(a=>({id:a.id,name:a.name,hp:a.hp,spd:a.spd,ab:a.ab.kind,cd:a.ab.cd})),hit:{head:HIT_HEAD_Z,leg:HIT_LEG_Z},walk:WALK}); })()`,ctx);
fs.writeFileSync(path.join(__dirname,'data.json'),out); console.log('data.json écrit :',JSON.parse(out).maps.map(m=>m.name).join(', '));
