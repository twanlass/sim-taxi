/**
 * Lane assist and the corner pilot: the worked example. Both assists are shown the same way: the
 * trouble at real speed, the same approach with the assist on, a cut to the render view for a slow
 * turn round the car and up to a plan, and the payoff at real speed. steering.json is its cut.
 */
(()=>{const T=__taxi,K=window.K,F=T.freeDrive,I=F.inputs,t=T.traffic.taxi,S={};
const {lerp,ss,ribbon,ring,disc,cross,line:smp,part}=K,W=K.WHITE,O=K.ORANGE,PI=Math.PI,R=PI/180;
const dash=(p,w,c,a,y,d)=>K.dash(p,w,c,a,d);
// the bank: the box whose front corner both takes meet
const bank=I.boxes.reduce((b,q)=>Math.hypot(q.cx+q.hx-29.6,q.cz+q.hz+6)<Math.hypot(b.cx+b.hx-29.6,b.cz+b.hz+6)?q:b);
const blocks=(g)=>K.show({blocks:q=>q===bank?1.5:1.5*g});
// one camera path for both render views: the game's view, once round, and up
const orbit=(i,A,B,g,o,top)=>{const z=ss(A[0],A[0]+90,i),u=ss(B[0],B[1],i);const az=lerp(0,-405,ss(A[0],A[1],i));const el=lerp(lerp(33.05,27,Math.sin(PI*ss(A[0],A[1],i))),89.9,u);
 return {u,c:K.gcam(lerp(lerp(g[0],o[0],z),top[0],u),lerp(lerp(g[1],o[1],z),top[1],u),lerp(lerp(g[2],o[2],z),top[2],u),{az,el})};};
// ---------------- lane assist: let go eight degrees off, on the river street
const LZ=-3.75,X0=60,XR=51.8,YA=(180-8)*R;const zAt=x=>LZ-(XR-x)*Math.tan(8*R);
let assist=false;
const la=(on)=>{K.put({x:X0,z:zAt(X0),yaw:YA,tune:{laneOn:0}});assist=on;};
const laTick=()=>{if(assist&&t.x<=XR)F.tune.laneOn=1;};
const lcam=s=>[lerp(36,s.x,.3),lerp(-7,s.z,.3),25];
S.laoff={n:140,setup(){la(false);this.h=null;},f(i){const s=K.st();if(s.v<6&&this.h==null){this.h=i;window.__gas=false;}return {cam:K.gcam(...lcam(s)),s,hit:this.h};}};
const LC=52,LO=[LC+24,LC+314],LT=[LC+300,LC+380];
S.lahero={n:LC+585,setup(){la(true);this.tr=[];},f(i){laTick();const s=K.st();const min=i>=LC;let v,r;
 if(!min)v=s.x>53.5?1:Math.max(.02,(s.x-51.6)/1.9);
 else v=i<LT[0]?.012:s.x>27?lerp(.02,.34,ss(LT[0]+30,LT[1]+30,i)):.34;
 if(!min)r={cam:K.gcam(...lcam(s)),s,v};
 else{const j=i-LC;const g=lcam(s);const {c,u}=orbit(i,LO,LT,g,[s.x-4.5,s.z,15.5],[37.6,-4.4,17]);K.clear();blocks(1-ss(30,80,j));
  this.tr.push([s.x,s.z]);const ln=ss(24,90,j);
  dash(smp([58,LZ],[lerp(58,8,ln),LZ]),.06,W,.75);
  const own=ss(20,70,j);const far=[29.6+1.1,zAt(30.7)];if(own>0&&u<1)dash([[51.8,zAt(51.8)],[lerp(51.8,far[0],own),lerp(zAt(51.8),far[1],own)]],.05,W,.4,.05,[.18,.3]);
  if(u>0){dash([[51.8,zAt(51.8)],far],.05,W,.4*u,.05,[.18,.3]);cross(far[0],far[1],.55,.8*u);}
  const a=ss(150,205,j),fade=1-ss(LT[1]+130,LT[1]+165,i);const L=16*.9;
  if(a>0){ribbon([[s.x,s.z],[lerp(s.x,s.x-L,a),lerp(s.z,LZ,a)]],.09,O,.95*fade,.06);disc(s.x-L*a,lerp(s.z,LZ,a),.32,O,a*fade,.07);ring(s.x-L*a,lerp(s.z,LZ,a),.62,.05,O,a*fade,.07);}
  if(u>0&&this.tr.length>2)ribbon([[X0,zAt(X0)],...this.tr],.13,O,u,.06);
  r={cam:c,s,v,min:1,foc:[lerp(s.x-3,40,u),s.z]};}
 return r;}};
S.laend={n:112,setup(){la(true);for(let i=0;i<14;i++){laTick();K.step();}},f(i){laTick();const s=K.st();return {cam:K.gcam(lerp(lerp(36,s.x,.3),s.x-2,ss(20,90,i)),lerp(-7,s.z,.3),25),s};}};
// ---------------- the corner pilot: south on x=31.5, the stick pushed west nine units short
const PX=31.5,PZ=-15,EZ=-3.75,WEST=PI;
const pl=(on,z0)=>K.put({x:PX,z:z0,yaw:-PI/2,tune:{pilot:on?1:0}});
const pt=()=>{if(t.z>=PZ)K.push(WEST);};
const pcam=s=>[lerp(29,s.x,.5),lerp(-9,s.z,.5),24];
S.poff={n:134,setup(){pl(false,-31);this.h=null;},f(i){pt();const s=K.st();if(s.v<5&&this.h==null)this.h=i;if(this.h!=null){window.__gas=false;K.push(null);}return {cam:K.gcam(...pcam(s)),s,hit:this.h};}};
// what the pilot looks at: the swing the car makes if it is left to the stick
const own=(s,yaw,secs)=>{const p=[[s.x,s.z]];let x=s.x,z=s.z,th=s.yaw,hit=null;const u=F.tune,top=u.gasTop??16,sp=Math.max(s.v,3),circ=Math.max(u.turnTight,u.turnTop*(sp/top)**2),rate=Math.min(4,sp/circ);
 for(let q=0;q<secs;q+=.0125){th+=Math.max(-rate*.0125,Math.min(rate*.0125,K.wrap(yaw-th)));x+=Math.cos(th)*sp*.0125;z-=Math.sin(th)*sp*.0125;p.push([x,z]);if(F.collider.distance(x,z)<u.bodyR+.15){hit=[x,z];break;}}return {p,hit};};
const PC=84,PO=[PC+30,PC+400],PT=[PC+385,PC+465];
S.phero={n:PC+680,setup(){pl(true,-31.5);this.tr=[];this.own=null;},f(i){pt();const s=K.st();const min=i>=PC;let v,r;
 if(!min)v=s.z<PZ-1.6?1:Math.max(.02,(PZ+.35-s.z)/1.95);
 else v=i<PT[0]?.012:lerp(.02,.27,ss(PT[0]+30,PT[1]+30,i));
 if(!min)r={cam:K.gcam(...pcam(s)),s,v};
 else{const j=i-PC;const {c,u}=orbit(i,PO,PT,pcam(s),[s.x-2.6,s.z+4,16],[24.8,-7.4,20.2]);K.clear();blocks(1-ss(30,80,j));
  this.tr.push([s.x,s.z]);if(!this.own){this.own=own(s,WEST,.8);}const o=this.own;const w=ss(34,104,j);
  dash(part(o.p,w),.07,W,lerp(.95,.6,u),.07,[.3,.24]);if(o.hit&&w>.98){const k=ss(104,122,j);cross(o.hit[0],o.hit[1],.6*k,1);}
  const a=ss(196,262,j);
  if(a>0){dash(smp([38,EZ],[lerp(38,4,a),EZ]),.06,W,.7);const p=s.p;const q=p?[p.ax,p.az]:null;
   if(q){this.q=q;}if(this.q&&s.p){const f=a;disc(this.q[0],this.q[1],.34*f,O,1,.07);ring(this.q[0],this.q[1],.66*f,.05,O,1,.07);if(!(s.p.hold))ribbon([[s.x,s.z],this.q],.06,O,.8,.06);else dash([[s.x,s.z],[s.x,lerp(s.z,s.z+7,a)]],.08,O,.95,.06,[.5,.3]);}}
  if(u>0&&this.tr.length>2)ribbon([[PX,-24],...this.tr],.13,O,u,.06);
  r={cam:c,s,v,min:1,foc:[lerp(s.x,25,u),lerp(s.z+3,-7,u)]};}
 return r;}};
S.fan={n:220,setup(){
 // the same turn pushed early to late, driven by the real model: stop at a wall, or run on past the corner
 const run=(pilot,lead)=>K.run({x:PX,z:-24,yaw:-PI/2,tune:{pilot},n:190,stopOnHit:true,each:()=>{if(t.z>=-6-lead)K.push(WEST);}});
 const L=[3,4.5,6,7.5,9,10.5,12];this.a=L.map(l=>run(0,l));this.b=L.map(l=>run(1,l));K.put({x:PX,z:-60,yaw:-PI/2,v:0,warm:1});},
 f(i){K.clear();blocks(0);dash([[38,EZ],[4,EZ]],.06,W,.45);const A=ss(4,70,i),B=ss(74,160,i),dim=1-ss(74,110,i)*.72;
 for(const o of this.a){const n=Math.ceil(o.path.length*A);if(n>1)ribbon(o.path.slice(0,n),.07,W,.9*dim,.06);if(o.hit!=null&&A>.97){const e=o.path.at(-1);cross(e[0],e[1],.5,1*dim);}}
 for(const o of this.b){const n=Math.ceil(o.path.length*B);if(B>0&&n>1)ribbon(o.path.slice(0,n),.1,O,1,.08);}
 const a=ss(0,220,i);return {cam:K.gcam(25.5,lerp(-7.4,-8,a),lerp(19,17.8,a),{az:-45,el:89.9}),s:K.st(),min:1,foc:[25,-7],hide:1};}};
S.pay={n:176,setup(){pl(true,-33);},f(i){pt();const s=K.st();if(t.x<27)K.push(null);const w=ss(0,80,i);return {cam:K.gcam(lerp(29,s.x-1,lerp(.5,1,w)),lerp(-9,s.z,lerp(.5,1,w)),lerp(24,26,w)),s};}};
K.film={seed:296,shots:S};
})();
