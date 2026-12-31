/**
 * The clip on the fake siren's page (game/shoppage.js): a cop on the taxi's tail, the tap, the cop's lights going out as it
 * turns off, and the cars ahead parting to both kerbs for the taxi to screech into the middle and drive between (Tyler, 2026-12-30: "cooler if cars
 * parted left and right and if a cop was following you and then sirens turned off and it disengaged").
 * tools/shopclip.mjs films it, draws the button and the thumb over it, and makes the picture both games ship.
 *
 * It is what the game does (`lose` in game/patrol.js, `sirenAsks` in sim/traffic.js). Only the street the cop
 * leaves by is the film's: the next right, which is the junction in the middle of the frame. The same ring road and pace as `oil-slick`.
 */
(()=>{const T=__taxi,K=window.K,X=56,FROM=-39.5,TAP=48,WEST=2;let place,cop,cars;
import('/src/sim/traffic.js').then(m=>{place=m.placeCar;});
const S={tap:{n:222,tap:TAP,async setup(){while(!place)await new Promise(r=>setTimeout(r,50));
  T.garageShop.wear({siren:1});
  K.put({x:X,z:FROM,yaw:-Math.PI/2,v:15,loco:false});
  T.traffic.enterPolice(1,T.traffic.taxi);cop=T.traffic.cars.find(c=>c.police);
  // Seven behind. Where it stands is worked out a step later, and the patrol asks now.
  place(cop,1,5,2,8.9);cop.v=15;cop.x=X;cop.z=FROM-7;T.patrol.pursueNearest([cop]);
  cars=T.traffic.cars.filter(c=>!c.isTaxi&&!c.isTruck&&!c.police);
  // Nobody else on the street: a truck doesn't pull over.
  T.traffic.cars.filter(c=>c.isTruck).concat(cars.slice(3)).forEach((c,n)=>place(c,1,1,1+n%2,3+6*(n>>1)));
  // Over the junction: two going its way and one coming, in red: the only one of its colour in the shot.
  [[1,5,3,12.6],[1,5,3,7.6],[3,5,2,7.6]].forEach(([d,i,j,back],n)=>{const c=cars[n];if(c){place(c,d,i,j,back);c.v=3;c.speedFactor=.3;}});
  cars[2].colorIndex=0;T.traffic.scareCop(cars[2],true);this.slid=0;},
 f(i){if(i<TAP)for(const c of cars.slice(0,3))c.v=2;
  if(i===TAP)T.fakeSiren.fire();
  // The screech into the middle: the brake and the stick together, then straight on. Counted in the sim's own frames.
  if(i===TAP+4){window.__gas=false;K.key('KeyS','s',true);K.push(1.2-Math.PI/2);}
  if(i>TAP+4&&this.slid<99){this.slid+=.5;if(this.slid===8){K.key('KeyS','s',false);window.__gas=true;}if(this.slid===10.5){K.push(-Math.PI/2);this.slid=99;}}
  if(i>TAP&&cop.state==='drive'&&cop.d===1)cop.route=[WEST];
  return {cam:K.gcam(51.6,-30.2,20),v:i<TAP+70?.5:1};}}};
K.film={seed:296,extra:'cars=8&timedshift=classic&shiftstart=classic',shots:S};
})();
