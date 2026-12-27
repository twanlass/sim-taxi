/**
 * The page kit, part one: cameras, the clock, and a frame of the real game.
 *
 * Runs inside the filming copy of the game (tools/breakdown/studio.mjs), as a plain script. World
 * axes are the game's: x east, z south, y up, and a yaw of 0 faces east, PI/2 faces north.
 */
(()=>{const T=__taxi,THREE=T.THREE,K=window.K={};
K.cv=[...document.querySelectorAll('canvas')].sort((a,b)=>b.width*b.height-a.width*a.height)[0];
// --- small maths every shot wants
K.lerp=(a,b,t)=>a+(b-a)*t;K.clamp=(v,a=0,b=1)=>Math.max(a,Math.min(b,v));
K.ss=(a,b,v)=>{const t=K.clamp((v-a)/(b-a));return t*t*(3-2*t);};
K.wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
// a straight line as points, so a dash or a partial draw has something to work with
K.line=(a,b,n=40)=>Array.from({length:n+1},(_,i)=>[K.lerp(a[0],b[0],i/n),K.lerp(a[1],b[1],i/n)]);
K.part=(p,f)=>p.slice(0,Math.max(2,Math.ceil(p.length*f)));
// --- the clock: `v` of real time per frame, 1 is real speed. The sim takes exactly this step.
K.step=(v=1)=>{const dt=Math.max(v,1e-5)/60;window.__dt=dt;__adv(dt*1000);};
K.key=(code,key,down)=>document.body.dispatchEvent(new KeyboardEvent(down?'keydown':'keyup',{code,key,bubbles:true,cancelable:true}));
// --- cameras
K.persp=(p,t,fov=35,near=.3,up)=>{const c=new THREE.PerspectiveCamera(fov,K.cv.width/K.cv.height,near,1500);c.position.set(...p);if(up)c.up.set(...up);c.lookAt(...t);c.layers.mask=T.cam0.layers.mask;c.updateMatrixWorld();c.updateProjectionMatrix();return c;};
K.ortho=(p,t,h,near=.3,up)=>{const a=K.cv.width/K.cv.height;const c=new THREE.OrthographicCamera(-h*a/2,h*a/2,h/2,-h/2,near,1500);c.position.set(...p);if(up)c.up.set(...up);c.lookAt(...t);c.layers.mask=T.cam0.layers.mask;c.updateMatrixWorld();c.updateProjectionMatrix();return c;};
// game camera: the fixed diagonal. az in degrees round from it, el in degrees
K.gcam=(x,z,h,{az=0,el=33.05,y=0}={})=>{const a=(45+az)*Math.PI/180,e=el*Math.PI/180,D=200;const up=[-Math.sin(a)*Math.sin(e),Math.cos(e),-Math.cos(a)*Math.sin(e)];return K.ortho([x+Math.sin(a)*Math.cos(e)*D,y+Math.sin(e)*D,z+Math.cos(a)*Math.cos(e)*D],[x,y,z],h,.3,up);};

// The see-through taxi outline draws where the taxi is behind something; on a film camera that is noise.
T.scene.traverse(o=>{const m=o.material;if(o.isMesh&&m&&!Array.isArray(m)&&m.depthFunc===THREE.GreaterDepth)m.visible=false;});
// --- one frame of the real game
K.snap=(q=.95)=>K.cv.toDataURL('image/jpeg',q);
K.frame=(cam)=>{window.__shotCam=cam;window.__hold=false;T.renderFrame();window.__hold=true;return K.snap(.94);};
})();
