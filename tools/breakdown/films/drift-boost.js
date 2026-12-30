/**
 * The clip on the garage's drift boost page (game/driftpage.js): one corner on the chrome wheels, the brake held
 * through it and the gas after. tools/driftclip.mjs films it and makes the picture both games ship.
 *
 * The camera stands still, close, with the whole corner in it: the taxi drives in at the right and is shot out at the left,
 * so the clip loops without a jump, the arc is what is seen, and the street costs the file one frame.
 */
(()=>{const T=__taxi,K=window.K;
// South on x=31.5 and right onto the river street, whose lane west is z=-3.75.
const X=31.5,FROM=-21,BRAKE=-11.5,HOLD=44;
const S={turn:{n:140,setup(){T.garageShop.wear({tyres:1});K.put({x:X,z:FROM,yaw:-Math.PI/2,v:19,loco:false});this.at=null;this.slid=0;this.out=false;},
 f(){const s=K.st();
  if(this.at===null&&s.z>=BRAKE){this.at=1;window.__gas=false;K.key('KeyS','s',true);K.push(Math.PI);}
  // Counted in the sim's own frames, which the slower speed stretches.
  if(this.at!==null&&!this.out&&this.slid>=HOLD){this.out=true;K.key('KeyS','s',false);window.__gas=true;}
  const v=this.at===null?1:this.out?.6:.85;
  if(this.at!==null)this.slid+=v;
  return {cam:K.gcam(23.6,-8.6,15),v};}}};
K.film={seed:296,extra:'parts=tyres&timedshift=classic&shiftstart=classic',shots:S};
})();
