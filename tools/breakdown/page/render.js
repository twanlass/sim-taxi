/**
 * The page kit, part two: the render view. Near-black ground with a faint grid, the real taxi mesh in
 * white with thin edge lines, the game's own collision shapes in grey, and flat overlays on top.
 * Drawn at 3840 and averaged down, because every line in it is an edge.
 */
(()=>{const T=__taxi,THREE=T.THREE,R=T.rendererObj,K=window.K;
K.WHITE=0xffffff;K.ORANGE=0xff5a1f;   // the whole palette: orange is what the feature decides, white is everything else
const THEME={bg:[.045,.048,.055],grid:[.19,.195,.21],line:[.05,.05,.055],t0:[.50,.50,.505],t1:[.914,.914,.918],c0:[.30,.31,.33],c1:[.80,.81,.83]};const SHADE=.55;
const vs=`varying vec3 vW;
#include <common>
void main(){vec4 p=vec4(position,1.);
#ifdef USE_INSTANCING
p=instanceMatrix*p;
#endif
vec4 w=modelMatrix*p;vW=w.xyz;gl_Position=projectionMatrix*viewMatrix*w;}`;
const mk=id=>new THREE.ShaderMaterial({vertexShader:vs,fragmentShader:`varying vec3 vW;uniform float id;void main(){vec3 n=normalize(cross(dFdx(vW),dFdy(vW)));gl_FragColor=vec4(n*.5+.5,id);}`,side:THREE.DoubleSide,blending:THREE.NoBlending,uniforms:{id:{value:id}}});
const mT=mk(1),mC=mk(.5),mG=mk(.1);
const ms=new THREE.Scene();{const g=new THREE.Mesh(new THREE.PlaneGeometry(600,600),mG);g.rotation.x=-Math.PI/2;ms.add(g);for(const c of T.lColumns){const b=new THREE.Mesh(new THREE.BoxGeometry(.7,5.6,.7),mC);b.position.set(c.x,2.8,c.z);b.userData.i=T.lColumns.indexOf(c);ms.add(b);}}
const mB=mk(.3);const bx=[];for(const q of T.freeDrive.inputs.boxes){const b=new THREE.Mesh(new THREE.BoxGeometry(q.hx*2,1,q.hz*2),mB);b.position.set(q.cx,.5,q.cz);b.userData.q=q;ms.add(b);bx.push(b);}
const cs=ms.children.filter(b=>b.userData.i!=null);
// what stands on the ground: heights in units, per building box ({cx,cz,hx,hz}) and per L train column index
const stand=(b,h,full)=>{b.visible=h>.01;b.scale.y=Math.max(h,.01)/full;b.position.y=Math.max(h,.01)/2;b.updateMatrixWorld();};
K.show=({blocks=()=>0,columns=()=>0}={})=>{for(const b of bx)stand(b,blocks(b.userData.q),1);for(const b of cs)stand(b,columns(b.userData.i),5.6);};
const W=3840,H=2160;const A=new THREE.WebGLRenderTarget(W,H,{minFilter:THREE.NearestFilter,magFilter:THREE.NearestFilter});A.depthTexture=new THREE.DepthTexture(W,H,THREE.UnsignedIntType);
const B=new THREE.WebGLRenderTarget(W,H,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter});
const qc=new THREE.OrthographicCamera(-1,1,1,-1,0,1);const u={n:{value:A.texture},d:{value:A.depthTexture},px:{value:new THREE.Vector2(1/W,1/H)},inv:{value:new THREE.Matrix4()},cw:{value:new THREE.Matrix4()},foc:{value:new THREE.Vector2()},rad:{value:26},taxi:{value:new THREE.Vector3()},sh:{value:.5}};for(const k of ['bg','grid','line','t0','t1','c0','c1'])u[k]={value:new THREE.Vector3(...THEME[k])};
const vq=`varying vec2 u;void main(){u=uv;gl_Position=vec4(position.xy,0.,1.);}`;
const quad=m=>{const s=new THREE.Scene(),q=new THREE.Mesh(new THREE.PlaneGeometry(2,2),m);q.frustumCulled=false;s.add(q);return s;};
const comp=quad(new THREE.ShaderMaterial({depthFunc:THREE.AlwaysDepth,uniforms:u,vertexShader:vq,fragmentShader:`varying vec2 u;uniform sampler2D n,d;uniform vec2 px,foc;uniform float rad,sh;uniform vec3 taxi,bg,grid,line,t0,t1,c0,c1;uniform mat4 inv,cw;
vec3 wp(vec2 q){float z=texture2D(d,q).r;vec4 p=inv*vec4(vec3(q,z)*2.-1.,1.);return (cw*vec4(p.xyz/p.w,1.)).xyz;}
float box(vec2 p,vec2 b,float r){vec2 q=abs(p)-b+r;return length(max(q,0.))+min(max(q.x,q.y),0.)-r;}
void main(){vec4 c=texture2D(n,u);float z=texture2D(d,u).r;vec3 N=c.xyz*2.-1.;vec3 P=wp(u);vec3 o=bg;
 if(c.w<.05&&z>=1.)o=bg;
 else if(c.w<.2){float f=1.-smoothstep(rad*.25,rad,length(P.xz-foc));vec2 q=P.xz/2.;vec2 fw=fwidth(q);vec2 g=abs(fract(q)-.5);g=.5-g;float gl=max(1.-smoothstep(fw.x*1.2,fw.x*2.2,g.x),1.-smoothstep(fw.y*1.2,fw.y*2.2,g.y));o=mix(bg,grid,gl*f);
  vec2 r=P.xz-taxi.xy;float s=sin(taxi.z),k=cos(taxi.z);r=vec2(k*r.x-s*r.y,s*r.x+k*r.y);float b=box(r,vec2(1.25,2.05),.6);o*=1.-sh*(1.-smoothstep(-.7,.75,b));
 }else{float e=0.;for(int i=0;i<4;i++){vec2 q=i==0?vec2(1,0):i==1?vec2(0,1):i==2?vec2(1,1):vec2(1,-1);q*=px*1.3;vec4 a=texture2D(n,u+q),b=texture2D(n,u-q);if(a.w>.2&&b.w>.2)e=max(e,smoothstep(.5,1.,length(a.xyz-b.xyz)*2.));vec3 wa=wp(u+q),wb=wp(u-q);e=max(e,smoothstep(.12,.3,abs(dot(wa+wb-2.*P,N))));}
  float l=clamp(.52+.42*N.y+.16*N.x-.10*N.z,0.,1.);
  if(c.w>.9)o=mix(mix(t0,t1,l),line,e*.55);else{o=mix(c0,c1,l);if(c.w<.4)o*=.42;o=mix(o,line,e*.5);}
 }
 gl_FragColor=vec4(o,1.);gl_FragDepth=z;}`}));
const pm=new THREE.ShaderMaterial({depthTest:false,depthWrite:false,uniforms:{t:{value:B.texture}},vertexShader:vq,fragmentShader:`varying vec2 u;uniform sampler2D t;void main(){gl_FragColor=vec4(texture2D(t,u).rgb,1.);}`});const post=quad(pm);
// overlays: raw display-space colour
const ov=K.ov2=new THREE.Scene();K.clear=()=>{for(const c of [...ov.children]){ov.remove(c);c.geometry.dispose();c.material.dispose();}};
K.poly=(tris,c,a,dt=true)=>{const g=new THREE.BufferGeometry();g.setAttribute('position',new THREE.Float32BufferAttribute(tris,3));const m=new THREE.ShaderMaterial({transparent:true,depthTest:dt,depthWrite:false,side:THREE.DoubleSide,uniforms:{c:{value:new THREE.Vector4((c>>16&255)/255,(c>>8&255)/255,(c&255)/255,a)}},vertexShader:`void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}`,fragmentShader:`uniform vec4 c;void main(){gl_FragColor=c;}`});const o=new THREE.Mesh(g,m);o.frustumCulled=false;o.renderOrder=ov.children.length;ov.add(o);return o;};
// pts [[x,z]], flat ribbon; dash [on,off] in units
K.ribbon=(pts,w,c,a=1,y=.3,{dash,dt=true}={})=>{const tr=[];let s=0;const nrm=[];
 for(let i=0;i<pts.length;i++){const p=pts[Math.max(0,i-1)],q=pts[Math.min(pts.length-1,i+1)];const l=Math.hypot(q[0]-p[0],q[1]-p[1])||1;nrm.push([-(q[1]-p[1])/l*w/2,(q[0]-p[0])/l*w/2]);}
 const seg=(p,n,q,m)=>tr.push(p[0]+n[0],y,p[1]+n[1],p[0]-n[0],y,p[1]-n[1],q[0]+m[0],y,q[1]+m[1],q[0]+m[0],y,q[1]+m[1],p[0]-n[0],y,p[1]-n[1],q[0]-m[0],y,q[1]-m[1]);
 for(let i=1;i<pts.length;i++){const p=pts[i-1],q=pts[i],l=Math.hypot(q[0]-p[0],q[1]-p[1]);if(!l)continue;
  if(!dash){seg(p,nrm[i-1],q,nrm[i]);continue;}
  const per=dash[0]+dash[1];let u=0;while(u<l-1e-6){const ph=(s+u)%per;const on=ph<dash[0]-1e-6;const len=Math.max(1e-4,Math.min(l-u,(on?dash[0]:per)-ph));
   if(on){const f=u/l,g=(u+len)/l;seg([p[0]+(q[0]-p[0])*f,p[1]+(q[1]-p[1])*f],nrm[i],[p[0]+(q[0]-p[0])*g,p[1]+(q[1]-p[1])*g],nrm[i]);}u+=len;}s+=l;}
 return tr.length?K.poly(tr,c,a,dt):null;};
K.circle=(x,z,r,n=72)=>Array.from({length:n+1},(_,i)=>[x+Math.cos(i/n*6.28318)*r,z+Math.sin(i/n*6.28318)*r]);
K.ring=(x,z,r,w,c,a,y=.3,o)=>K.ribbon(K.circle(x,z,r),w,c,a,y,o);
K.disc=(x,z,r,c,a,y=.28,dt)=>{const p=K.circle(x,z,r),t=[];for(let i=1;i<p.length;i++)t.push(x,y,z,p[i-1][0],y,p[i-1][1],p[i][0],y,p[i][1]);return K.poly(t,c,a,dt);};
K.tube=(x,z,r,y0,y1,c,a)=>{const p=K.circle(x,z,r),t=[];for(let i=1;i<p.length;i++){const [a0,b0]=p[i-1],[a1,b1]=p[i];t.push(a0,y0,b0,a1,y0,b1,a1,y1,b1,a0,y0,b0,a1,y1,b1,a0,y1,b0);}return K.poly(t,c,a);};
K.quad=(a,b,c,d,col,al,y=.27,dt)=>K.poly([a[0],y,a[1],b[0],y,b[1],c[0],y,c[1],a[0],y,a[1],c[0],y,c[1],d[0],y,d[1]],col,al,dt);
// `foc` is where the grid is brightest, `taxi:false` leaves the car out
K.min=(cam,{foc,taxi=true,rad=26}={})=>{const S=T.scene,tg=T.traffic.taxiGroup,s=K.st();
 u.foc.value.set(...(foc||[s.x,s.z]));u.rad.value=rad;u.sh.value=taxi?SHADE:0;u.taxi.value.set(s.x,s.z,s.yaw-Math.PI/2);
 u.inv.value.copy(cam.projectionMatrixInverse);u.cw.value.copy(cam.matrixWorld);
 const cl=new THREE.Color();R.getClearColor(cl);const ca=R.getClearAlpha(),au=R.shadowMap.autoUpdate,ac=R.autoClear;R.shadowMap.autoUpdate=false;R.autoClear=false;
 R.setRenderTarget(A);R.setClearColor(0,0);R.clear();R.render(ms,cam);
 if(taxi){const hid=[];tg.traverse(o=>{const m=Array.isArray(o.material)?o.material[0]:o.material;if(o.visible&&(o.isSprite||o.isPoints||o.isLine||(o.isMesh&&(!m||m.transparent||m.visible===false||m.isShaderMaterial||m.colorWrite===false||m.side===THREE.BackSide||m.blending!==THREE.NormalBlending)))){hid.push(o);o.visible=false;}});
  let top=tg;while(top.parent&&top.parent!==S)top=top.parent;for(const c of S.children)if(c!==top&&c.visible&&!c.isLight){hid.push(c);c.visible=false;}
  const bg=S.background;S.background=null;S.overrideMaterial=mT;R.render(S,cam);S.overrideMaterial=null;S.background=bg;hid.forEach(o=>o.visible=true);}
 R.setRenderTarget(B);R.clear();R.render(comp,qc);R.render(ov,cam);R.setRenderTarget(null);R.setClearColor(cl,ca);R.clear();R.render(post,qc);R.autoClear=ac;R.shadowMap.autoUpdate=au;return K.snap(.95);};
K.cross=(x,z,s=.55,a=1)=>{const k=s*.7071;for(const [p,q] of [[1,1],[1,-1]])K.ribbon([[x-k*p,z-k*q],[x+k*p,z+k*q]],.13,K.WHITE,a,.09,{dt:false});};
K.dash=(p,w=.06,c=K.WHITE,a=.75,d=[.4,.32])=>K.ribbon(p,w,c,a,.05,{dash:d});
K.target=(x,z,a=1)=>{K.disc(x,z,.33,K.ORANGE,a,.07);K.ring(x,z,.64,.05,K.ORANGE,a,.07);};
K.show();
})();
