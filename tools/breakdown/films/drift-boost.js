/**
 * The clip on the garage's drift boost page (game/shoppage.js): one corner on the chrome wheels, the brake held
 * through it and the gas after. tools/shopclip.mjs films it and makes the picture both games ship.
 *
 * The slide runs wide, over the pavement's corner and through a post box (Tyler, 2026-12-31: "placing a mailbox on the
 * corner and having the taxi drift through it"). The box is the film's: the city has none on this corner. Time slows as it goes.
 *
 * The camera stands still, close, with the whole corner in it: the taxi drives in at the right and is shot out at the left,
 * so the arc is what is seen, and the street costs the file one frame.
 */
(()=>{const T=__taxi,K=window.K;
// South on x=31.5 and right onto the river street, whose lane west is z=-3.75. Braking a unit late
// carries the slide over the corner, which is at about 30, -3.
const X=31.5,FROM=-21,BRAKE=-10.4,HOLD=42,BOX={x:28,z:-3};
const S={turn:{n:174,setup(){T.garageShop.wear({tyres:1});
  // The riverwalk's own floor, so the letters land on the pavement here and on the road past it.
  const floor=T.streetProps.props.find(p=>p.kind==='mailbox'&&p.floor).floor;
  this.box=T.streetProps.add({kind:'mailbox',...BOX,turn:0,paved:true,floor});
  K.put({x:X,z:FROM,yaw:-Math.PI/2,v:19,loco:false});this.at=null;this.slid=0;this.out=false;this.hit=0;},
 f(){const s=K.st();
  if(this.at===null&&s.z>=BRAKE){this.at=1;window.__gas=false;K.key('KeyS','s',true);K.push(Math.PI);}
  // Counted in the sim's own frames, which the slower speed stretches.
  if(this.at!==null&&!this.out&&this.slid>=HOLD){this.out=true;K.key('KeyS','s',false);window.__gas=true;}
  // The stick goes over halfway round, so the kick leaves the pavement short of the trees; then straight down the street.
  if(this.at!==null&&!this.out&&this.slid>=20)K.push(Math.PI-.5);
  if(this.out&&s.z<-5)K.push(Math.PI);
  if(this.box.state!=='standing')this.hit++;
  const v=this.at===null?1:this.out?.6:this.hit?.5:.85;
  if(this.at!==null)this.slid+=v;
  return {cam:K.gcam(24.4,-7.4,14.8),v,hit:this.hit===1};}}};
K.film={seed:296,extra:'parts=tyres&timedshift=classic&shiftstart=classic',shots:S};
})();
