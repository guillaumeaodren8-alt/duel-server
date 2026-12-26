'use strict';
/* ====================== DUEL — SERVEUR MULTIJOUEUR ======================
   Node.js + ws. Sert aussi les fichiers du jeu (http://localhost:8080).
   Autoritaire : le serveur simule les déplacements, tirs (hitscan), dégâts, zones de touche (tête ×3, corps ×1, jambes ×0,75),
   réapparitions et scores. Les clients n'envoient que leurs commandes (touches, angle de visée).
   Salles publiques (matchmaking automatique) et privées (code à 4 lettres), reconnexion 30 s avec jeton. */
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
let WebSocketServer; try{ WebSocketServer=require('ws').WebSocketServer||require('ws').Server; }catch(e){ console.error('Module "ws" introuvable : lance "npm install" dans le dossier server.'); process.exit(1); }
const DATA=(()=>{ const j=path.join(__dirname,'data.json'); if(fs.existsSync(j)) return JSON.parse(fs.readFileSync(j,'utf8')); return require('./datalite'); })(), WEAPONS=DATA.weapons, AGENTS=DATA.agents, WALK=DATA.walk, HEAD_Z=DATA.hit.head, LEG_Z=DATA.hit.leg;
const MAPS=DATA.maps.map(m=>{ const w=m.w,h=m.h; return Object.assign(m,{grid:m.rows,hg:m.heights}); });
const PORT=+process.env.PORT||8080, TICK=30, SNAP_EVERY=2, MAXP=8, KILLS=+process.env.DUEL_KILLS||20, MATCH_SECS=+process.env.DUEL_SECS||300, REWIND=.1;
const WEB=path.join(__dirname,'..'), MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json'};
const srv=http.createServer((q,r)=>{ let u=decodeURIComponent((q.url||'/').split('?')[0]); if(u==='/') u='/index.html'; const f=path.normalize(path.join(WEB,u)); if(!f.startsWith(WEB)||u.startsWith('/server')){ r.writeHead(403); return r.end('403'); }
  fs.readFile(f,(e,b)=>{ if(e){ r.writeHead(404); return r.end('404'); } r.writeHead(200,{'Content-Type':MIME[path.extname(f)]||'application/octet-stream'}); r.end(b); }); });
const wss=new WebSocketServer({server:srv});

/* ---------- géométrie (même logique que le client) ---------- */
function cell(M,x,y){ return (x<0||y<0||x>=M.w||y>=M.h)?1:M.grid[y][x]; }
function gh(M,x,y){ if(!M.hg) return 0; const ix=Math.floor(x),iy=Math.floor(y); return (ix<0||iy<0||ix>=M.w||iy>=M.h)?0:M.hg[iy*M.w+ix]; }
function canStand(M,x,y,r){ return !cell(M,Math.floor(x-r),Math.floor(y-r))&&!cell(M,Math.floor(x+r),Math.floor(y-r))&&!cell(M,Math.floor(x-r),Math.floor(y+r))&&!cell(M,Math.floor(x+r),Math.floor(y+r)); }
function stepOK(M,e,x,y){ if(!M.hg) return true; const r=.2,m=e.z+.22; return gh(M,x-r,y-r)<=m&&gh(M,x+r,y-r)<=m&&gh(M,x-r,y+r)<=m&&gh(M,x+r,y+r)<=m; }
function move(M,e,dx,dy){ if(canStand(M,e.x+dx,e.y,.2)&&stepOK(M,e,e.x+dx,e.y)) e.x+=dx; if(canStand(M,e.x,e.y+dy,.2)&&stepOK(M,e,e.x,e.y+dy)) e.y+=dy; }
function cast(M,ox,oy,dx,dy){ let mx=Math.floor(ox),my=Math.floor(oy); const ddx=Math.abs(1/(dx||1e-9)),ddy=Math.abs(1/(dy||1e-9)); let sx,sy,sdx,sdy;
  if(dx<0){sx=-1;sdx=(ox-mx)*ddx}else{sx=1;sdx=(mx+1-ox)*ddx} if(dy<0){sy=-1;sdy=(oy-my)*ddy}else{sy=1;sdy=(my+1-oy)*ddy}
  let side=0,n=0; while(n++<140){ if(sdx<sdy){sdx+=ddx;mx+=sx;side=0}else{sdy+=ddy;my+=sy;side=1} { const c=cell(M,mx,my); if(c&&c!==10) break; } } return side===0?sdx-ddx:sdy-ddy; }

/* ---------- Spike : visibilité des ennemis (autoritaire) ----------
   Un ennemi n'est transmis à une équipe que s'il est réellement vu par un de ses joueurs vivants :
   distance, champ de vision et murs (même lancer de rayon que les tirs). Sinon seules ses infos non positionnelles partent. */
const SP_VIS_R=+process.env.SP_VIS_R||46, SP_FOV=+process.env.SP_FOV||1.15;
function spSeen(M,a,e){ const dx=e.x-a.x, dy=e.y-a.y, d=Math.hypot(dx,dy); if(d>SP_VIS_R) return false; if(d>2.2){ let da=Math.atan2(dy,dx)-a.a; da=Math.atan2(Math.sin(da),Math.cos(da)); if(Math.abs(da)>SP_FOV) return false; } return cast(M,a.x,a.y,dx/(d||1),dy/(d||1))>=d-.12; }
function spVis(r){ const vis=[new Set(),new Set()], L=[...r.players.values()]; for(const a of L){ if(!a.alive||(a.team!==0&&a.team!==1)) continue; for(const e of L){ if(!e.alive||e.team===a.team||vis[a.team].has(e.id)) continue; if(spSeen(r.M,a,e)) vis[a.team].add(e.id); } } return vis; }
/* ---------- salles ---------- */
const rooms=new Map(); let nextId=1;
function code(){ const A='ABCDEFGHJKLMNPQRSTUVWXYZ'; let c; do{ c=''; for(let i=0;i<4;i++) c+=A[Math.random()*A.length|0]; }while(rooms.has(c)); return c; }
function newRoom(priv,mapId,opt){ const M=MAPS[(mapId!=null&&MAPS[mapId])?mapId:Math.random()*MAPS.length|0], r={code:code(),priv,M,players:new Map(),tick:0,t0:Date.now(),state:'live',endAt:0,events:[],hist:[],time:MATCH_SECS}; if(opt&&opt.fmt) r.tm={fmt:opt.fmt,need:opt.need,tk:[0,0],tickets:new Map(),size:opt.size||[0,0]}; if(opt&&opt.sp) r.sp={atk:0,round:0,score:[0,0],need:SP_HALF+1,ph:'wait',t:SP_WAIT,planted:false,sx:0,sy:0,st:0,total:opt.total||2}; rooms.set(r.code,r); log('salle '+r.code+(priv?' (privée)':' (publique)')+' carte '+M.name); return r; }
function log(s){ console.log(new Date().toISOString().slice(11,19)+' '+s); }
function spawnPoint(r,p){ if(process.env.DUEL_TEST){ const L=r.M.spawns[0]; return L[(p.id*2)%L.length]; } const side=r.sp?(p.team===r.sp.atk?0:1):p.team, own=(r.tm&&(p.team===0||p.team===1)&&r.M.spawns[side]&&r.M.spawns[side].length)?r.M.spawns[side]:null; const all=own||r.M.spawns[0].concat(r.M.spawns[1]); const sc=all.map(s=>{ let m=1e9; for(const o of r.players.values()){ if(o===p||!o.alive||(r.tm&&o.team===p.team)) continue; m=Math.min(m,Math.hypot(o.x-s[0],o.y-s[1])); } return {s,m}; }).sort((a,b)=>b.m-a.m); return sc[Math.random()*Math.min(4,sc.length)|0].s; }
function respawn(r,p){ const s=spawnPoint(r,p), W=WEAPONS[p.weapon], A=AGENTS[p.agent]; Object.assign(p,{x:s[0],y:s[1],z:0,vx:0,vy:0,vz:0,a:Math.random()*6.28,pitch:0,hp:A.hp,maxhp:A.hp,alive:true,respawnT:0,spawnT:1.5,cur:0,ammo:[W.mag,WEAPONS[5].mag],reload:0,cd:0,abCd:0,boost:0,dash:0,shieldT:0,tele:(p.tele||0)+1}); }
function addPlayer(r,ws,j,fid){ const id=fid||nextId++, p={id,token:crypto.randomBytes(8).toString('hex'),name:String(j.name||'Joueur').slice(0,14),agent:Math.max(0,Math.min(AGENTS.length-1,j.agent|0)),weapon:Math.max(0,Math.min(4,j.weapon|0)),ws,team:(j.team===0||j.team===1)?j.team:undefined,kills:0,deaths:0,input:{mx:0,my:0,a:0,pitch:0,fire:false,jump:false,crouch:false,seq:0},ack:0,crouch:0,disc:0,lastFire:false,hist:[]};
  r.players.set(id,p); respawn(r,p); return p; }
function send(p,o){ if(p.ws&&p.ws.readyState===1){ try{ p.ws.send(JSON.stringify(o)); }catch(e){} } }
function bcast(r,o){ for(const p of r.players.values()) send(p,o); }
function roomInfo(r,p){ return {t:'welcome',id:p.id,token:p.token,code:r.code,priv:r.priv,map:r.M.id,mapName:r.M.name,kills:r.tm?r.tm.need:KILLS,time:r.time,players:r.players.size,team:p.team,fmt:r.tm?r.tm.fmt:undefined,sp:r.sp?{atk:r.sp.atk,need:r.sp.need,half:SP_HALF,sites:SP_SITES}:undefined}; }

/* ---------- IA : des bots comblent les places vides (au moins MINP combattants par salle) ---------- */
const MINP=+process.env.DUEL_MINP||6, BOTN=['Kira','Odin','Lynx','Mako','Zed','Vex','Juno','Rook','Echo','Axel','Nyx','Sol'];
const humans=r=>{ let n=0; for(const p of r.players.values()) if(!p.bot) n++; return n; };
function fillBots(r){ if(r.tm) return; const h=humans(r); let b=r.players.size-h;
  while(h>0&&h+b<MINP){ const id=nextId++, p=addPlayer(r,null,{name:'🤖 '+BOTN[id%BOTN.length],agent:id%AGENTS.length,weapon:[0,1,2,3][id%4]},id); p.bot=true; p.bs={t:0,sd:1,wa:Math.random()*6.28}; b++; }
  while(b>0&&h+b>MINP||(h===0&&b>0)){ const bot=[...r.players.values()].find(p=>p.bot); if(!bot) break; r.players.delete(bot.id); b--; } }
function botThink(r,p,dt){ const i=p.input, bs=p.bs; if(!p.alive){ i.fire=false; return; }
  let tg=null,bd=1e9; for(const o of r.players.values()){ if(o===p||!o.alive||o.spawnT>0) continue; const d=Math.hypot(o.x-p.x,o.y-p.y); if(d<bd&&d<22&&cast(r.M,p.x,p.y,(o.x-p.x)/d,(o.y-p.y)/d)>=d-.1){ bd=d; tg=o; } }
  bs.t-=dt; if(bs.t<=0){ bs.t=.6+Math.random()*1.2; bs.sd=Math.random()<.5?-1:1; }
  if(tg){ const want=Math.atan2(tg.y-p.y,tg.x-p.x); let df=want-p.a; df=Math.atan2(Math.sin(df),Math.cos(df)); const mxT=4*dt; i.a=p.a+Math.max(-mxT,Math.min(mxT,df))+(Math.random()-.5)*.02; i.pitch=0; i.my=bd>7?1:(bd<3?-.6:0); i.mx=bs.sd*.8; i.fire=Math.abs(df)<.1+bd*.004&&Math.random()<.8; i.jump=Math.random()<.004; bs.wa=i.a; }
  else { i.fire=false; i.my=1; i.mx=0; const ahead=cast(r.M,p.x,p.y,Math.cos(bs.wa),Math.sin(bs.wa)); if(ahead<1.2||Math.random()<.004){ bs.wa+=(Math.random()<.5?1:-1)*(1+Math.random()*1.6); } let df=bs.wa-p.a; df=Math.atan2(Math.sin(df),Math.cos(df)); i.a=p.a+Math.max(-3*dt,Math.min(3*dt,df)); } }

/* ---------- simulation ---------- */
function stepPlayer(r,p,dt){
  const M=r.M, i=p.input, A=AGENTS[p.agent], W=WEAPONS[p.cur===1?5:p.weapon];
  p.cd=Math.max(0,p.cd-dt); p.abCd=Math.max(0,p.abCd-dt); p.boost=Math.max(0,p.boost-dt); p.dash=Math.max(0,p.dash-dt); p.shieldT=Math.max(0,p.shieldT-dt); p.spawnT=Math.max(0,(p.spawnT||0)-dt); p.flash=Math.max(0,(p.flash||0)-dt);
  if(!p.alive){ p.respawnT-=dt; if(p.respawnT<=0&&r.state==='live'&&!r.sp) respawn(r,p); return; }
  p.a=+i.a||0; p.pitch=Math.max(-.6,Math.min(.6,+i.pitch||0)); p.crouch+=((i.crouch?1:0)-p.crouch)*Math.min(1,dt*10);
  const lock=r.sp&&r.sp.ph!=='live', nofire=r.sp&&r.sp.ph!=='live'; let mx=lock?0:Math.max(-1,Math.min(1,+i.mx||0)), my=lock?0:Math.max(-1,Math.min(1,+i.my||0)); const l=Math.hypot(mx,my); if(l>1){mx/=l;my/=l;}
  const fx=Math.cos(p.a), fy=Math.sin(p.a), wx=fx*my-fy*mx, wy=fy*my+fx*mx, spd=WALK*A.spd*(1-p.crouch*.5)*(p.boost>0?1.25:1);
  if(p.dash>0){ p.vx=p.dx*WALK*2.6; p.vy=p.dy*WALK*2.6; } else { const k=Math.min(1,dt*(p.z>gh(M,p.x,p.y)+.01?3:9)); p.vx+=(wx*spd-p.vx)*k; p.vy+=(wy*spd-p.vy)*k; }
  move(M,p,p.vx*dt,p.vy*dt);
  const g=gh(M,p.x,p.y); if(i.jump&&!lock&&p.vz===0&&p.z<=g+.01&&p.crouch<.4) p.vz=2.6;
  if(p.z>g+.001||p.vz>0){ p.vz-=9.5*dt; p.z+=p.vz*dt; if(p.z<=g&&p.vz<=0){ p.z=g; p.vz=0; } } else if(p.z<g) p.z=Math.min(g,p.z+dt*2.6); else p.z=g;
  if(p.reload>0){ p.reload-=dt; if(p.reload<=0){ p.reload=0; p.ammo[p.cur]=(p.cur?WEAPONS[5]:WEAPONS[p.weapon]).mag; } }
  if(i.reload&&!p.reload&&p.ammo[p.cur]<W.mag){ p.reload=W.reload; i.reload=false; }
  if(i.sw&&p.noprim){ i.sw=false; } if(i.sw){ p.cur=1-p.cur; p.reload=0; p.cd=Math.max(p.cd,.35); i.sw=false; }
  if(i.ab&&p.abCd<=0){ const k=A.ab; p.abCd=A.cd; if(k==='heal') p.hp=Math.min(p.maxhp,p.hp+50); else if(k==='shield') p.shieldT=4; else if(k==='boost') p.boost=3; else if(k==='dash'){ p.dash=.25; const ll=Math.hypot(p.vx,p.vy); p.dx=ll>.2?p.vx/ll:fx; p.dy=ll>.2?p.vy/ll:fy; } i.ab=false; }
  const trig=i.fire&&!nofire&&(W.auto||!p.lastFire); p.lastFire=i.fire;
  if(trig&&p.cd<=0&&!p.reload){ if(p.ammo[p.cur]>0) fire(r,p,W); else if(!p.reload) p.reload=W.reload; }
  p.hist.push({t:r.tick,x:p.x,y:p.y,z:p.z}); if(p.hist.length>12) p.hist.shift();
}
function posAt(o,tick){ for(let k=o.hist.length-1;k>=0;k--) if(o.hist[k].t<=tick) return o.hist[k]; return o.hist[0]||o; }
function fire(r,e,W){
  const M=r.M; e.ammo[e.cur]--; e.cd=W.rate/(e.boost>0?1.8:1); e.flash=.07; const bloom=W.hip*(Math.hypot(e.vx,e.vy)>.5?1.6:1)*(i_ads(e)?0:1)+W.spread;
  const eye=.5+e.z-e.crouch*.08, rt=Math.round(REWIND*TICK), back=r.tick-rt;
  for(let q=0;q<W.pellets;q++){ const ang=e.a+(Math.random()-.5)*2*bloom, dx=Math.cos(ang), dy=Math.sin(ang), sl=e.pitch+(Math.random()-.5)*2*bloom*.8, wall=cast(M,e.x,e.y,dx,dy);
    let best=null,bt=wall,bz=0,bp=null;
    for(const o of r.players.values()){ if(o===e||!o.alive||(r.tm&&o.team===e.team)) continue; const P=posAt(o,back), vx=P.x-e.x, vy=P.y-e.y, t=vx*dx+vy*dy; if(t<.1||t>bt) continue; const perp=Math.abs(vx*dy-vy*dx); if(perp>=.23) continue; const hh=eye+sl*t-P.z; if(hh<-.03||hh>.66) continue; best=o;bt=t;bz=hh;bp=perp; }
    const ex=e.x+dx*bt, ey=e.y+dy*bt, ez=eye+sl*bt; r.events.push({t:'shot',src:e.id,ex:+ex.toFixed(2),ey:+ey.toFixed(2),ez:+ez.toFixed(2),hit:!!best});
    if(best){ const zone=(bz>HEAD_Z&&bp<.16)?'head':(bz<LEG_Z?'leg':'body'); let dmg=W.dmg*W.hb[zone]; if(W.falloff) dmg*=Math.max(.25,1-bt/9); damage(r,best,e,dmg,zone==='head'); } }
}
function i_ads(){ return false; }
function damage(r,v,src,amt,head){ if(!v.alive||v.spawnT>0) return; if(r.sp&&r.sp.ph!=='live') return; if(v.shieldT>0) amt*=.4; if(v.armor>0){ const ab=Math.min(v.armor,amt*.5); v.armor-=ab; amt-=ab; } const before=v.hp; v.hp-=amt; const wi=src.cur?5:src.weapon; r.events.push({t:'hit',src:src.id,dst:v.id,hp:Math.max(0,Math.round(v.hp)),head:!!head,d:Math.max(1,Math.round(Math.min(amt,before))),w:wi});
  if(v.hp<=0){ v.hp=0; v.alive=false; v.respawnT=2.8; v.deaths++; src.kills++; r.events.push({t:'kill',src:src.id,dst:v.id,head:!!head,w:wi}); if(r.sp){ /* manches gérées par spTick */ } else if(r.tm){ r.tm.tk[src.team]++; if(r.tm.tk[src.team]>=r.tm.need) endMatch(r); } else if(src.kills>=KILLS) endMatch(r); } }
function endMatch(r){ if(r.state!=='live') return; r.state='ended'; r.endAt=Date.now()+12000; const rank=[...r.players.values()].sort((a,b)=>b.kills-a.kills||a.deaths-b.deaths).map(p=>({id:p.id,name:p.name,k:p.kills,d:p.deaths})); let tmx; if(r.sp) r.tm.tk=r.sp.score.slice(); if(r.tm){ const a=r.tm.tk[0], b=r.tm.tk[1], w=r.tm.forfeit!=null?r.tm.forfeit:(a>b?0:b>a?1:-1); tmx={tk:r.tm.tk.slice(),win:w,fmt:r.tm.fmt,sp:!!r.sp}; } bcast(r,{t:'end',rank,tm:tmx}); log('salle '+r.code+' terminée, vainqueur '+(tmx?('équipe '+tmx.win):(rank[0]&&rank[0].name))); }
function resetMatch(r){ if(r.tm){ r.tm.tk=[0,0]; r.tm.forfeit=null; } if(r.sp){ Object.assign(r.sp,{atk:0,round:0,score:[0,0],ph:'wait',t:3,planted:false}); } r.state='live'; r.time=MATCH_SECS; r.t0=Date.now(); for(const p of r.players.values()){ p.kills=0; p.deaths=0; respawn(r,p); } bcast(r,{t:'restart'}); }


/* ====================== SPIKE EN LIGNE (manches, achats, pose / désamorçage) ====================== */
const SP_HALF=3, SP_ROUND=100, SP_PLANT=3.2, SP_DEFUSE=5, SP_FUSE=+process.env.DUEL_FUSE||40, SP_FAST=!!process.env.DUEL_SPFAST, SP_WAIT=45, SP_SITES=[{n:'A',x:50.5,y:7.5,r:2.6},{n:'B',x:50.5,y:36.5,r:2.6}];
const SP_PRICES=[[1,1600],[2,1900],[0,2900],[3,3300],[4,4500],[-1,650]];
const teamPlayers=(r,t)=>[...r.players.values()].filter(p=>p.team===t), aliveN=(r,t)=>teamPlayers(r,t).filter(p=>p.alive).length;
function spStartRound(r){ const S=r.sp; if(S.round===SP_HALF){ S.atk=1-S.atk; for(const p of r.players.values()){ p.money=1000; p.noprim=true; p.armor=0; } r.events.push({t:'side',atk:S.atk}); }
  S.round++; S.planted=false; S.ph='freeze'; S.t=SP_FAST?1:((S.round===1||S.round===SP_HALF+1)?9:7); r.time=SP_ROUND;
  for(const p of r.players.values()){ if(p.money==null){ p.money=1000; p.noprim=true; p.armor=0; } p.plantT=p.defT=0; respawn(r,p); p.spawnT=0; if(p.noprim) p.cur=1; }
  r.events.push({t:'rstart',rd:S.round,atk:S.atk}); }
function spEnd(r,w,why){ const S=r.sp; if(S.ph==='roundEnd'||r.state!=='live') return; S.ph='roundEnd'; S.t=SP_FAST?.5:3.8; S.planted=false; if(w>=0) S.score[w]++;
  for(const p of r.players.values()){ p.money=Math.min(9000,(p.money||0)+(p.team===w?3000:1900)); if(!p.alive){ p.noprim=true; p.armor=0; } p.plantT=p.defT=0; }
  r.events.push({t:'rend',w,why,sc:S.score.slice()}); if(w>=0&&S.score[w]>=S.need) endMatch(r); }
function spBuy(r,p,i){ const S=r.sp; if(!S||(S.ph!=='freeze')||!p.alive) return; const pr=SP_PRICES[i]; if(!pr||(p.money||0)<pr[1]) return send(p,{t:'bought',ok:0,mo:p.money}); if(pr[0]<0){ if(p.armor>=50) return; p.armor=50; } else { p.weapon=pr[0]; p.noprim=false; p.cur=0; p.ammo[0]=WEAPONS[pr[0]].mag; p.reload=0; } p.money-=pr[1]; send(p,{t:'bought',ok:1,mo:p.money,w:p.noprim?5:p.weapon,ar:p.armor}); }
function spTick(r,dt){ const S=r.sp;
  if(S.ph==='wait'){ S.t-=dt; if(humans(r)>=S.total||S.t<=0){ if(teamPlayers(r,0).length&&teamPlayers(r,1).length) spStartRound(r); else S.t=5; } return; }
  if(S.ph==='freeze'){ S.t-=dt; if(S.t<=0){ S.ph='live'; S.t=0; r.time=SP_ROUND; } return; }
  if(S.ph==='roundEnd'){ S.t-=dt; if(S.t<=0) spStartRound(r); return; }
  r.time-=dt; S.t=r.time; const at=S.atk, df=1-at, aA=aliveN(r,at), aD=aliveN(r,df);
  for(const p of r.players.values()){ const i=p.input, still=Math.hypot(+i.mx||0,+i.my||0)<.2;
    if(!p.alive||!i.use||!still){ p.plantT=0; p.defT=0; continue; }
    if(p.team===at&&!S.planted){ const st=SP_SITES.find(s=>Math.hypot(p.x-s.x,p.y-s.y)<s.r); if(st){ p.plantT=(p.plantT||0)+dt; if(p.plantT>=SP_PLANT){ S.planted=true; S.sx=p.x; S.sy=p.y; S.st=SP_FUSE; p.plantT=0; p.money=Math.min(9000,(p.money||0)+300); r.events.push({t:'plant',x:+p.x.toFixed(2),y:+p.y.toFixed(2),site:st.n,by:p.id}); } } else p.plantT=0; }
    else if(p.team===df&&S.planted&&Math.hypot(p.x-S.sx,p.y-S.sy)<1.5){ p.defT=(p.defT||0)+dt; if(p.defT>=SP_DEFUSE){ r.events.push({t:'defuse',by:p.id}); return spEnd(r,df,'SPIKE DÉSAMORCÉ'); } } else p.defT=0; }
  if(S.planted){ S.st-=dt; if(S.st<=0){ S.planted=false; r.events.push({t:'boom',x:+S.sx.toFixed(2),y:+S.sy.toFixed(2)}); for(const p of r.players.values()){ if(!p.alive) continue; const d=Math.hypot(p.x-S.sx,p.y-S.sy); if(d<5){ p.hp-=Math.round(220*(1-d/5)); if(p.hp<=0){ p.hp=0; p.alive=false; p.deaths++; r.events.push({t:'kill',src:p.id,dst:p.id,head:false,w:5}); } } } return spEnd(r,at,'EXPLOSION DU SPIKE'); }
    if(aD===0) return spEnd(r,at,'DÉFENSEURS ÉLIMINÉS'); }
  else { if(aD===0) return spEnd(r,at,'DÉFENSEURS ÉLIMINÉS'); if(aA===0) return spEnd(r,df,'ATTAQUANTS ÉLIMINÉS'); if(r.time<=0) return spEnd(r,df,'TEMPS ÉCOULÉ'); } }

setInterval(()=>{ const dt=1/TICK;
  for(const r of rooms.values()){
    r.tick++; if(r.tick%30===0) fillBots(r); for(const p of r.players.values()) if(p.bot) botThink(r,p,dt);
    if(r.sp){ if(r.state==='live') spTick(r,dt); }
    else if(r.state==='live'){ r.time-=dt; if(r.time<=0) endMatch(r); }
    else if(Date.now()>r.endAt) resetMatch(r);
    for(const [id,p] of r.players){ if(!p.bot&&p.disc&&Date.now()-p.disc>30000){ r.players.delete(id); log('joueur '+p.name+' retiré (déconnecté)'); continue; } if(r.state==='live'||p.alive) stepPlayer(r,p,dt); }
    if(r.tm&&r.state==='live'){ const c=[0,0]; for(const p of r.players.values()) if(p.team===0||p.team===1) c[p.team]++; r.tm.seen=r.tm.seen||[false,false]; for(let t=0;t<2;t++) if(c[t]>0) r.tm.seen[t]=true; for(let t=0;t<2;t++) if(r.tm.size[t]>0&&c[t]===0&&(r.tm.seen[t]||Date.now()-r.t0>120000)){ r.tm.forfeit=1-t; endMatch(r); break; } }
    if(!humans(r)&&Date.now()-r.t0>60000){ rooms.delete(r.code); log('salle '+r.code+' fermée'); continue; }
    if(r.tick%SNAP_EVERY===0){ const ps=[...r.players.values()].map(p=>({id:p.id,x:+p.x.toFixed(3),y:+p.y.toFixed(3),z:+p.z.toFixed(3),a:+p.a.toFixed(3),p:+p.pitch.toFixed(3),hp:Math.round(p.hp),al:p.alive?1:0,w:p.cur?5:p.weapon,k:p.kills,d:p.deaths,n:p.name,ag:p.agent,fl:p.flash>0?1:0,sh:p.shieldT>0?1:0,am:p.ammo[p.cur],ack:p.ack,tl:p.tele,rl:p.reload>0?1:0,tm:p.team,mo:p.money,ar:Math.round(p.armor||0),pw:p.noprim?5:p.weapon,pp:r.sp?+((p.plantT||0)/SP_PLANT+(p.defT||0)/SP_DEFUSE).toFixed(2):undefined}));
      const msg={t:'snap',tick:r.tick,time:Math.round(r.time*10)/10,st:r.state,ps,ev:r.events}; if(r.tm) msg.tk=r.sp?r.sp.score:r.tm.tk; if(r.sp) msg.sp={ph:r.sp.ph,t:+Math.max(0,r.sp.t).toFixed(1),rd:r.sp.round,atk:r.sp.atk,pl:r.sp.planted?[+r.sp.sx.toFixed(2),+r.sp.sy.toFixed(2),+Math.max(0,r.sp.st).toFixed(1)]:0}; const evs=r.events; r.events=[];
      if(r.sp){ const vis=spVis(r), tmOf=new Map([...r.players.values()].map(p=>[p.id,p.team])), cache=[null,null];
        const forTeam=t=>{ if(cache[t]) return cache[t]; const V=vis[t], psT=ps.map(q=>(q.tm===t||(q.tm!==0&&q.tm!==1)||V.has(q.id))?q:{id:q.id,n:q.n,tm:q.tm,k:q.k,d:q.d,al:q.al,ag:q.ag,hid:1});
          const evT=evs.filter(ev=>!(ev.t==='shot'&&tmOf.get(ev.src)!==t&&tmOf.has(ev.src)&&!V.has(ev.src))); return cache[t]=JSON.stringify(Object.assign({},msg,{ps:psT,ev:evT})); };
        for(const p of r.players.values()) if(p.ws&&p.ws.readyState===1) p.ws.send(forTeam(p.team===1?1:0)); }
      else { msg.ev=evs; const s=JSON.stringify(msg); for(const p of r.players.values()) if(p.ws&&p.ws.readyState===1) p.ws.send(s); } }
  } },1000/TICK);

/* ---------- comptes : vérification du jeton Supabase (si SUPABASE_URL / SUPABASE_ANON_KEY définis) ---------- */
const SB_URL=process.env.SUPABASE_URL||'', SB_KEY=process.env.SUPABASE_ANON_KEY||'', NEED_AUTH=!!(SB_URL&&SB_KEY&&process.env.DUEL_REQUIRE_AUTH!=='0');
async function verifyJwt(jwt){ if(!NEED_AUTH) return {name:null,uid:null}; if(!jwt) throw new Error('Connexion requise : connecte-toi à ton compte.');
  const r=await fetch(SB_URL+'/auth/v1/user',{headers:{Authorization:'Bearer '+jwt,apikey:SB_KEY}}); if(!r.ok) throw new Error('Session de compte invalide, reconnecte-toi.');
  const u=await r.json(); return {uid:u.id,name:(u.user_metadata&&(u.user_metadata.pseudo||u.user_metadata.name))||String(u.email||'Joueur').split('@')[0]}; }


/* ====================== GROUPES, AMIS EN LIGNE, INVITATIONS ======================
   Identité : le navigateur envoie le jeton de compte GHOSTLINE (Supabase gl_*) ; le serveur le VÉRIFIE (gl_me) et relit lui-même la liste d'amis (gl_friends_list).
   Aucune action de groupe n'est acceptée sans identité vérifiée. Groupes, invitations et présence sont en mémoire (perdus si le serveur redémarre).
   Les demandes d'amis (ajout / acceptation / suppression) restent dans Supabase ; ce serveur les notifie en temps réel (poke) et fournit les statuts. */
const GL_URL=process.env.GL_SB_URL||'https://zddeylfnqplyhsdbzkoc.supabase.co', GL_KEY=process.env.GL_SB_KEY||'sb_publishable_Vv0pnDcd6dkONZmt3K86jg_lqhh0Iwv';
async function sbRpc(fn,args){ const r=await fetch(GL_URL+'/rest/v1/rpc/'+fn,{method:'POST',headers:{'Content-Type':'application/json',apikey:GL_KEY,Authorization:'Bearer '+GL_KEY},body:JSON.stringify(args)}); const j=await r.json().catch(()=>null); if(!r.ok) throw new Error((j&&j.message)||('Erreur '+r.status)); return j; }
const users=new Map(), parties=new Map(), lc=s=>String(s).toLowerCase(), now=()=>Date.now();
const PARTY_T=new Set(['hello','invite','invite_cancel','invite_reply','join_code','leave_party','kick','leader','pmode','pstart','profile','status','friends_refresh','poke','search','pping','pteam','brs','brc','brend']);
const INV_TTL=90000, TEAMFMT={'1v1':[1,1],'2v2':[2,2],'1v2':[1,2]}, TEAMNEED={'1v1':10,'2v2':20,'1v2':15};
function pcode(){ const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; let c; do{ c=''; for(let i=0;i<5;i++) c+=A[Math.random()*A.length|0]; }while(parties.has(c)); return c; }
function pmax(m){ const t=m&&m.type; if(t==='br') return Math.max(1,Math.min(4,(m.squad|0)||1)); if(t==='tact') return m.team==='sp'?4:5; if(t==='dm'){ const f=TEAMFMT[m.team]; return f?f[0]+f[1]:4; } if(t==='train') return 1; return 4; }
function cleanMode(m){ m=m||{}; const t=['br','tact','dm','train'].includes(m.type)?m.type:'br'; return {type:t,squad:Math.max(1,Math.min(4,m.squad|0||1)),vis:Math.max(0,Math.min(3,m.vis|0)),fmt:Math.max(0,Math.min(3,m.fmt|0)),map:Math.max(-1,Math.min(40,m.map|0)),team:(t==='dm'&&TEAMFMT[m.team])?m.team:(t==='tact'&&(m.vis|0)>=1?'sp':'')}; }
const isOn=U=>!!(U&&U.ws&&U.ws.readyState===1);
function usend(U,o){ if(isOn(U)){ try{ U.ws.send(JSON.stringify(o)); }catch(e){} } }
function newParty(U){ const P={code:pcode(),leader:U.lc,members:[U.lc],mode:cleanMode(U.mode),invited:new Map(),t0:now(),go:0}; P.max=pmax(P.mode); parties.set(P.code,P); U.party=P; return P; }
function fixTeams(P){ if(P.mode.team==='sp'){ const T=P.teams||(P.teams=new Map()); for(const k of [...T.keys()]) if(!P.members.includes(k)) T.delete(k); const cnt=[0,0]; for(const k of P.members){ const t=T.get(k); if(t===0||t===1) cnt[t]++; else T.delete(k); } for(const k of P.members){ if(T.has(k)) continue; const t=cnt[0]<=cnt[1]?0:1; T.set(k,t); cnt[t]++; } return; }
  const f=TEAMFMT[P.mode.team]; if(!f){ P.teams=null; return; } const T=P.teams||(P.teams=new Map()); for(const k of [...T.keys()]) if(!P.members.includes(k)) T.delete(k);
  const cnt=[0,0]; for(const k of P.members){ const t=T.get(k); if(t===0||t===1){ if(cnt[t]<f[t]) cnt[t]++; else T.delete(k); } else T.delete(k); }
  for(const k of P.members){ if(T.has(k)) continue; const t=cnt[0]<f[0]?0:(cnt[1]<f[1]?1:-1); if(t>=0){ T.set(k,t); cnt[t]++; } } }
function pview(P){ fixTeams(P); return {t:'party',code:P.code,leader:users.get(P.leader).pseudo,max:P.max,mode:P.mode,go:P.go>now(),
  members:P.members.map(k=>{ const u=users.get(k); return {pseudo:u.pseudo,agent:u.agent,st:u.st,on:isOn(u),tm:P.teams&&P.teams.has(k)?P.teams.get(k):undefined}; }),
  invited:[...P.invited.entries()].filter(([k,e])=>e>now()&&users.has(k)).map(([k])=>users.get(k).pseudo)}; }
function pushParty(P){ const v=pview(P); for(const k of P.members) usend(users.get(k),v); }
const dirty=new Set();
function markDirty(U){ if(U) dirty.add(U.lc); }
function statusOf(O){ if(!isOn(O)) return {st:'off'}; if(O.st==='game') return {st:'game'}; const P=O.party; if(P&&P.members.length>1) return {st:'party',size:P.members.length,max:P.max,code:P.code}; return {st:'menu'}; }
function friendsView(U){ const out=[]; for(const [k,f] of U.friends){ const O=users.get(k); out.push(Object.assign({pseudo:f.pseudo,rel:f.rel},f.rel==='accepted'?statusOf(O):{})); } return {t:'friends',list:out}; }
function sendFriends(U){ usend(U,friendsView(U)); }
function sweepInvites(){ const t=now(); for(const P of parties.values()){ let ch=false; for(const [k,e] of P.invited) if(e<=t){ P.invited.delete(k); const T=users.get(k); if(T) T.invitesIn.delete(P.code); ch=true; } if(ch) pushParty(P); } }
setInterval(()=>{ sweepInvites(); if(dirty.size){ const ds=[...dirty]; dirty.clear(); for(const U of users.values()){ if(ds.some(k=>U.friends.has(k)&&U.friends.get(k).rel==='accepted')||ds.includes(U.lc)) sendFriends(U); } } },250);
async function refreshFriends(U){ if(now()-(U.lastRef||0)<700) return; U.lastRef=now(); try{ const j=await sbRpc('gl_friends_list',{p_token:U.token}); const old=U.friends; U.friends=new Map((j||[]).map(f=>[lc(f.pseudo),{pseudo:f.pseudo,rel:f.rel}])); for(const [k,f] of U.friends) if(f.rel==='incoming'&&!(old.get(k)&&old.get(k).rel==='incoming')) usend(U,{t:'friend_req',from:f.pseudo}); sendFriends(U); }catch(e){ if(/Session expir/i.test(e.message)) usend(U,{t:'authfail'}); } }
function leaveParty(U,fresh){ const P=U.party; if(!P) return; P.members=P.members.filter(k=>k!==U.lc); U.party=null;
  if(!P.members.length){ parties.delete(P.code); for(const k of P.invited.keys()){ const T=users.get(k); if(T) T.invitesIn.delete(P.code); } }
  else { if(P.leader===U.lc){ P.leader=P.members[0]; } pushParty(P); for(const k of P.members) markDirty(users.get(k)); }
  markDirty(U); if(fresh){ const N=newParty(U); usend(U,pview(N)); } }
function joinParty(U,P){ if(U.party===P) return; leaveParty(U,false); P.members.push(U.lc); P.invited.delete(U.lc); U.party=P; U.invitesIn.delete(P.code); pushParty(P); for(const k of P.members) markDirty(users.get(k)); }
function dropUser(U){ if(U.ws&&U.ws.readyState===1) return; leaveParty(U,false); for(const P of parties.values()) P.invited.delete(U.lc); users.delete(U.lc); for(const O of users.values()) markDirty(O); markDirty(U); log('compte '+U.pseudo+' hors ligne'); }
function perr(U,msg){ usend(U,{t:'perr',msg}); }
async function partyMsg(ws,m){
  if(m.t==='hello'){ if(ws.U||ws.helloing) return; ws.helloing=true; let j; try{ j=await sbRpc('gl_me',{p_token:String(m.token||'')}); }catch(e){ ws.helloing=false; return ws.send(JSON.stringify({t:'authfail',msg:e.message})); }
    ws.helloing=false; const pseudo=String(j&&j.pseudo||'').slice(0,14); if(!pseudo) return ws.send(JSON.stringify({t:'authfail',msg:'Compte invalide.'}));
    let U=users.get(lc(pseudo)); if(U){ if(U.ws&&U.ws!==ws){ try{ U.ws.send(JSON.stringify({t:'dup'})); U.ws.U=null; U.ws.close(); }catch(e){} } clearTimeout(U.offT); U.ws=ws; U.token=String(m.token); }
    else { U={pseudo,lc:lc(pseudo),token:String(m.token),ws,party:null,friends:new Map(),st:'menu',agent:0,invitesIn:new Map(),mode:null}; users.set(U.lc,U); newParty(U); }
    ws.U=U; U.agent=Math.max(0,Math.min(AGENTS.length-1,m.agent|0)); U.st='menu';
    usend(U,{t:'hello_ok',pseudo:U.pseudo}); usend(U,pview(U.party)); for(const [c,e] of U.invitesIn) if(e.exp>now()) usend(U,{t:'invite',from:e.from,code:c,exp:e.exp});
    pushParty(U.party); markDirty(U); await refreshFriends(U); log('compte '+U.pseudo+' connecté au salon'); return; }
  const U=ws.U; if(!U) return; if(m.t==='pping') return usend(U,{t:'ppong'});
  const P=U.party, lead=P&&P.leader===U.lc;
  switch(m.t){
  case 'status': { const st=m.st==='game'?'game':'menu'; if(U.st!==st){ U.st=st; pushParty(P); markDirty(U); for(const k of P.members) markDirty(users.get(k)); } break; }
  case 'profile': { U.agent=Math.max(0,Math.min(AGENTS.length-1,m.agent|0)); pushParty(P); break; }
  case 'friends_refresh': refreshFriends(U); break;
  case 'poke': { const T=users.get(lc(m.to||'')); if(!T||T===U) break; if(now()-(U.lastPoke||0)<500) break; U.lastPoke=now(); usend(T,{t:'poke'}); break; }
  case 'search': { const q=lc(String(m.q||'').trim()); if(q.length<2||now()-(U.lastSearch||0)<400) { usend(U,{t:'results',q,list:[]}); break; } U.lastSearch=now(); const list=[]; for(const O of users.values()){ if(O===U||!isOn(O)||!O.lc.includes(q)) continue; const f=U.friends.get(O.lc); list.push({pseudo:O.pseudo,rel:f?f.rel:'none'}); if(list.length>=8) break; } usend(U,{t:'results',q,list}); break; }
  case 'invite': { const T=users.get(lc(m.to||'')); if(!lead) return perr(U,'Seul le chef du groupe peut inviter.'); if(!T||!isOn(T)||T===U) return perr(U,'Ce joueur est hors ligne.');
    const f=U.friends.get(T.lc); if(!f||f.rel!=='accepted') return perr(U,'Ce joueur n’est pas dans tes amis.'); if(P.members.includes(T.lc)) return perr(U,'Ce joueur est déjà dans ton groupe.');
    if(P.members.length>=P.max) return perr(U,'Groupe complet ('+P.members.length+'/'+P.max+').'); if(T.st==='game') return perr(U,T.pseudo+' est en partie.');
    if((P.invited.get(T.lc)||0)>now()) return perr(U,'Invitation déjà envoyée à '+T.pseudo+'.'); if(P.invited.size>=8) return perr(U,'Trop d’invitations en attente.');
    const exp=now()+INV_TTL; P.invited.set(T.lc,exp); T.invitesIn.set(P.code,{from:U.pseudo,exp}); usend(T,{t:'invite',from:U.pseudo,code:P.code,exp}); pushParty(P); break; }
  case 'invite_cancel': { const T=users.get(lc(m.to||'')); if(!lead||!T) break; if(P.invited.delete(T.lc)){ T.invitesIn.delete(P.code); usend(T,{t:'invite_gone',code:P.code}); pushParty(P); } break; }
  case 'invite_reply': { const c=String(m.code||''), inv=U.invitesIn.get(c); if(!inv||inv.exp<=now()){ U.invitesIn.delete(c); usend(U,{t:'invite_gone',code:c}); return perr(U,'Cette invitation a expiré.'); } U.invitesIn.delete(c); const Q=parties.get(c);
    if(!Q){ usend(U,{t:'invite_gone',code:c}); return perr(U,'Ce groupe n’existe plus.'); } Q.invited.delete(U.lc);
    if(!m.accept){ usend(users.get(Q.leader),{t:'declined',by:U.pseudo}); pushParty(Q); break; }
    if(Q.members.length>=Q.max){ pushParty(Q); return perr(U,'Le groupe est complet.'); } if(Q.go>now()) return perr(U,'Le groupe vient de lancer une partie.'); joinParty(U,Q); break; }
  case 'join_code': { const c=String(m.code||'').toUpperCase().replace(/[^A-Z0-9]/g,'').slice(0,5), Q=parties.get(c); if(!Q) return perr(U,'Aucun groupe avec le code « '+c+' ».'); if(Q===P) return perr(U,'Tu es déjà dans ce groupe.');
    if(Q.members.length>=Q.max) return perr(U,'Ce groupe est complet ('+Q.members.length+'/'+Q.max+').'); if(Q.go>now()) return perr(U,'Ce groupe vient de lancer une partie.'); joinParty(U,Q); break; }
  case 'leave_party': leaveParty(U,true); break;
  case 'kick': { const T=users.get(lc(m.pseudo||'')); if(!lead) return perr(U,'Seul le chef peut expulser.'); if(!T||T===U||!P.members.includes(T.lc)) return perr(U,'Membre introuvable.'); usend(T,{t:'kicked'}); leaveParty(T,true); break; }
  case 'leader': { const T=users.get(lc(m.pseudo||'')); if(!lead) return perr(U,'Seul le chef peut transférer son rôle.'); if(!T||T===U||!P.members.includes(T.lc)) return perr(U,'Membre introuvable.'); P.leader=T.lc; pushParty(P); break; }
  case 'pmode': { if(!lead) return; const nm=cleanMode(m.mode), mx=pmax(nm); if(P.members.length>mx){ usend(U,pview(P)); return perr(U,'Ce mode accepte '+mx+' joueur'+(mx>1?'s':'')+' maximum : ton groupe en compte '+P.members.length+'.'); } P.mode=nm; P.max=mx; U.mode=nm; for(const k of [...P.invited.keys()]) if(P.members.length+P.invited.size>mx&&P.invited.size) { /* invitations conservées : vérifiées à l'acceptation */ } pushParty(P); break; }
  case 'pteam': { if(!lead) return perr(U,'Seul le chef peut composer les équipes.'); const T=users.get(lc(m.pseudo||'')), f=TEAMFMT[P.mode.team];
    if(P.mode.team==='sp'){ if(!T||!P.members.includes(T.lc)) return perr(U,'Membre introuvable.'); fixTeams(P); const want=m.team===1?1:0; P.teams.set(T.lc,want); pushParty(P); break; }
    if(!f) return perr(U,'Choisis d’abord un format d’équipes (1v1, 2v2 ou 1v2).'); if(!T||!P.members.includes(T.lc)) return perr(U,'Membre introuvable.'); const want=m.team===1?1:0; fixTeams(P); const cur=P.teams.get(T.lc);
    if(cur===want){ pushParty(P); break; } const inWant=P.members.filter(k=>P.teams.get(k)===want);
    if(inWant.length>=f[want]){ const other=inWant.find(k=>k!==P.leader&&k!==T.lc)||inWant.find(k=>k!==T.lc); if(!other) return perr(U,'Équipe pleine.'); P.teams.set(other,cur===undefined?(want===0?1:0):cur); }
    P.teams.set(T.lc,want); pushParty(P); break; }
  case 'brs': { if(!lead||!P.brg||!m.d) return; const j=JSON.stringify({t:'brs',d:m.d}); if(j.length>120000) return; const to=m.to; P.members.forEach((k,i)=>{ if(k===U.lc) return; if(to!=null&&to!==i) return; const u=users.get(k); if(isOn(u)) try{ u.ws.send(j); }catch(e){} }); break; }
  case 'brc': { if(lead||!P||!P.brg||!m.d) return; const ld=users.get(P.leader), idx=P.members.indexOf(U.lc), j=JSON.stringify({t:'brc',from:idx,d:m.d}); if(j.length>20000) return; if(isOn(ld)) try{ ld.ws.send(j); }catch(e){} break; }
  case 'brend': { if(lead&&P.brg){ P.brg=null; } break; }
  case 'pstart': { if(!lead) return perr(U,'Seul le chef peut lancer la partie.'); const nm=cleanMode(m.mode||P.mode), mx=pmax(nm); P.mode=nm; P.max=mx; if(P.members.length>mx) return perr(U,'Ce mode accepte '+mx+' joueur'+(mx>1?'s':'')+' maximum : ton groupe en compte '+P.members.length+'.');
    if(P.members.length<2) return perr(U,'Lance la partie normalement : tu es seul dans le groupe.');
    if(nm.type==='br'){ const seed=(Math.random()*2147483646|0)+1; P.brg={seed,t0:now(),host:P.leader}; P.go=now()+20000; log('groupe '+P.code+' → Battle Royale ('+P.members.length+' joueurs)');
      const roster=P.members.map((k,i)=>({idx:i,pseudo:users.get(k)?users.get(k).pseudo:k}));
      P.members.forEach((k,i)=>usend(users.get(k),{t:'go',fmt:'br',seed,idx:i,host:users.get(P.leader).pseudo,roster})); pushParty(P); break; }
    if(!((nm.type==='dm'&&nm.vis>=1)||(nm.type==='tact'&&nm.team==='sp'))) return perr(U,'Ce mode n’est pas encore jouable en ligne. Seul le Deathmatch en ligne permet de jouer ensemble pour le moment.');
    if(!MAPS.length) return perr(U,'Aucune carte disponible.'); let opt=null; if(nm.team==='sp'){ fixTeams(P); const c=[0,0]; for(const k of P.members) c[P.teams.get(k)]++; if(P.members.length<2) return perr(U,'Le Spike en ligne demande au moins 2 joueurs.'); if(!c[0]||!c[1]) return perr(U,'Il faut au moins un joueur dans chaque équipe : ouvre ⚔ Équipes pour les composer.'); opt={fmt:'spike',need:SP_HALF+1,size:c,sp:true,total:P.members.length}; }
    else if(nm.team){ const f=TEAMFMT[nm.team]; fixTeams(P); const c=[0,0]; for(const k of P.members){ const t=P.teams.get(k); if(t===0||t===1) c[t]++; }
      if(P.members.length!==f[0]+f[1]) return perr(U,'Pour un '+nm.team+', il faut exactement '+(f[0]+f[1])+' joueurs dans le groupe (tu en as '+P.members.length+').');
      if(c[0]!==f[0]||c[1]!==f[1]) return perr(U,'Les équipes ne sont pas correctes pour un '+nm.team+' : '+f[0]+' joueur(s) dans l’équipe 1 et '+f[1]+' dans l’équipe 2.'); opt={fmt:nm.team,need:TEAMNEED[nm.team],size:f}; }
    const r=newRoom(true,nm.map>=0&&MAPS[nm.map]?nm.map:null,opt); P.go=now()+20000; log('groupe '+P.code+' → salle '+r.code+' ('+P.members.length+' joueurs)');
    for(const k of P.members){ const u=users.get(k), g={t:'go',room:r.code}; if(opt){ g.ticket=crypto.randomBytes(8).toString('hex'); g.team=P.teams.get(k); g.fmt=nm.team==='sp'?'sp':nm.team; r.tm.tickets.set(g.ticket,{team:g.team,name:u.pseudo}); } usend(u,g); } pushParty(P); break; }
  }
}
function partyClose(ws){ const U=ws.U; if(!U||U.ws!==ws) return; markDirty(U); for(const k of (U.party?U.party.members:[])) markDirty(users.get(k)); if(U.party) pushParty(U.party); U.offT=setTimeout(()=>dropUser(U),10000); }

/* ---------- connexions ---------- */
wss.on('connection',ws=>{
  let me=null, room=null; ws.on('error',()=>{});
  ws.on('message',async raw=>{ let m; try{ m=JSON.parse(raw); }catch(e){ return; }
    if(m&&PARTY_T.has(m.t)){ try{ await partyMsg(ws,m); }catch(e){ log('erreur groupe '+e.message); } return; }
    if(m.t==='join'&&!me&&!ws.joining){ if(!m.token){ ws.joining=true; try{ const v=await verifyJwt(m.jwt); if(v.name) m.name=v.name; m.uid=v.uid; }catch(e){ ws.joining=false; return ws.send(JSON.stringify({t:'err',msg:e.message})); } ws.joining=false; if(me) return; }
      if(m.token){ for(const r of rooms.values()) for(const p of r.players.values()) if(p.token===m.token){ me=p; room=r; p.ws=ws; p.disc=0; log(p.name+' reconnecté'); send(p,Object.assign(roomInfo(r,p),{reconnect:true})); return; } return ws.send(JSON.stringify({t:'err',msg:'Session expirée.'})); }
      if(m.priv){ if(m.code){ room=rooms.get(String(m.code).toUpperCase()); if(!room){ return ws.send(JSON.stringify({t:'err',msg:'Salle introuvable : '+m.code})); }
          if(room.tm){ const tk=room.tm.tickets.get(String(m.ticket||'')); if(!tk){ room=null; return ws.send(JSON.stringify({t:'err',msg:'Cette salle est réservée aux joueurs de ce groupe.'})); } room.tm.tickets.delete(String(m.ticket)); m.team=tk.team; m.name=tk.name; } } else room=newRoom(true,m.map>=0?m.map:null); }
      else { room=[...rooms.values()].find(r=>!r.priv&&humans(r)<MAXP&&r.state==='live')||newRoom(false,m.map>=0?m.map:null); }
      if(humans(room)>=MAXP){ room=null; return ws.send(JSON.stringify({t:'err',msg:'Salle pleine (8 joueurs max).'})); }
      me=addPlayer(room,ws,m); send(me,roomInfo(room,me)); log(me.name+' a rejoint '+room.code+' ('+room.players.size+' joueurs)'); return; }
    if(!me||!room) return;
    if(m.t==='in'){ const i=me.input; i.mx=m.mx; i.my=m.my; i.a=m.a; i.pitch=m.p; i.fire=!!m.fire; i.jump=!!m.jump; i.crouch=!!m.crouch; i.use=!!m.use; if(m.reload) i.reload=true; if(m.sw) i.sw=true; if(m.ab) i.ab=true; if(m.seq>me.ack) me.ack=m.seq; }
    else if(m.t==='ping') ws.send(JSON.stringify({t:'pong',c:m.c}));
    else if(m.t==='dbg'&&process.env.DUEL_TEST){ me.x=+m.x; me.y=+m.y; }
    else if(m.t==='buy'&&room.sp) spBuy(room,me,m.i|0);
    else if(m.t==='leave'){ room.players.delete(me.id); me=null; room=null; }
  });
  ws.on('close',()=>{ partyClose(ws); if(me&&room&&room.players.has(me.id)){ me.disc=Date.now(); me.input.fire=false; me.input.mx=me.input.my=0; log(me.name+' déconnecté (réservé 30 s)'); } });
});
srv.listen(PORT,()=>{ console.log('DUEL — serveur prêt : http://localhost:'+PORT+'  (WebSocket ws://localhost:'+PORT+')'); });
