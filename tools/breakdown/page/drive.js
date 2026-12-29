/**
 * The page kit, part three: putting the taxi on a line at a speed and driving it, and the shot runner.
 */
(()=>{const T=__taxi,K=window.K,F=T.freeDrive,I=F.inputs,t=T.traffic.taxi;
K.defaults={...F.tune};window.__stick=null;window.__gas=false;
// `yaw` is the heading the stick asks for, null lets go of it. The stick itself is in screen space.
K.push=yaw=>{if(yaw==null){window.__stick=null;return;}const s=K.headingToStick(yaw,F.toScreen,F.tune.stickCorrect);window.__stick={dx:s.x*34,dy:s.y*34,len:34};};
const clean=()=>F.setState({...F.state(),drifting:false,kickLeft:0,uturnLeft:0,detentAt:null,pilotWant:null,cornerSwept:0,cornerQuiet:0,wallWas:false,reverseClock:0,unwind:0,swept:0});
/**
 * On a line, at speed, with every setting back to the shipped one (then `tune` on top), gas held and
 * hands off. Gas alone holds 16; `loco` holds 24. `warm` frames settle the suspension and engine.
 */
K.put=({x,z,yaw,v=16,loco=v>17,warm=20,tune={}})=>{Object.assign(F.tune,K.defaults,tune);T.boost.topUp?.(1);t.stalled=false;t.crashed=false;K.push(null);window.__gas=true;K.key('Space',' ',false);
 F.place(x,z,yaw);t.v=v;if(loco)K.key('Space',' ',true);
 for(let i=0;i<warm;i++){F.place(x,z,yaw);t.v=v;K.step();}
 F.place(x,z,yaw);t.v=v;clean();K.step(0);T.skids?.clear?.();};
/**
 * The same with no drawing or traffic, for sweeps and for tracing many lines: runs `n` sim frames and
 * returns the points driven, wall hits and the lowest speed. `each(i)` runs before a frame.
 * The taxi's own x and z are stale until the first update after a `place`, so `each` starts at 1.
 */
K.run=({x,z,yaw,v=16,tune={},n=180,each,stopOnHit=false})=>{Object.assign(F.tune,K.defaults,tune);window.__gas=true;K.push(null);t.stalled=false;t.crashed=false;t.stun=0;t.freeWallHit=0;F.place(x,z,yaw);t.v=v;clean();
 const path=[];let hit=null,hits=0,vmin=99;for(let i=0;i<n;i++){if(i){each?.(i,t);path.push([t.x,t.z]);}F.update(1/60);vmin=Math.min(vmin,t.v);if(t.freeWallHit){t.freeWallHit=0;hits++;hit??=i;if(stopOnHit)break;}}
 path.push([t.x,t.z]);return {path,hit,hits,vmin,x:t.x,z:t.z,yaw:t.yaw,v:t.v};};
K.st=()=>({x:t.x,z:t.z,yaw:t.yaw,v:t.v,wall:!!t.freeWallHit,p:F.debug.pilot?{...F.debug.pilot,cands:undefined}:null,keep:F.debug.keep?{...F.debug.keep}:null});
/** The L train columns as the taxi meets them: 'nudge' (shipped), 'ghost' (drive through), or a solid one by index. */
K.columns=(mode)=>{const L=T.lColumns;I.nudgePosts.length=0;I.capsules.splice(0,I.capsules.length,...I.capsules.filter(c=>!c.film));
 if(mode==='nudge')I.nudgePosts.push(...L.map(c=>({x:c.x,z:c.z,r:.35})));
 else if(mode!=='ghost'){const c=L[mode];I.capsules.push({ax:c.x-1.2,az:c.z,bx:c.x+1.2,bz:c.z,r:1.3,film:1});}};
/**
 * The runner. A film sets `K.film={seed,extra,shots:{name:{n,setup(),f(i)}}}`; `f` returns
 * `{cam, v, min, foc, hide, hit}` for frame i: `v` is the speed of time after it (default 1), `min`
 * draws the render view, `hit` the frame of an impact. film.mjs calls these two.
 */
let cur;K.shot=async n=>{cur=K.film.shots[n];await cur.setup?.();};
K.fr=(i,on)=>{const {cam,v=1,...m}=cur.f(i);const d=on?(m.min?K.min(cam,{foc:m.foc,taxi:!m.hide}):K.frame(cam)):null;const s=K.st();K.step(v);return {d,m:{v,min:m.min,hit:m.hit,x:+s.x.toFixed(2),z:+s.z.toFixed(2),yaw:+s.yaw.toFixed(3),speed:+s.v.toFixed(1)}};};
})();
