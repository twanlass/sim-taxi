/**
 * The clip on the oil slick's page (game/shoppage.js): a cop on the taxi's tail, the tap, and the cop going round on
 * the oil. tools/shopclip.mjs films it, draws the button and the thumb over it, and makes the picture both games ship.
 *
 * The camera stands still on the ring road, where nothing stands between it and the street, and the bottom right
 * corner is empty for the button.
 */
(()=>{const T=__taxi,K=window.K,X=56,FROM=-55,TAP=30;let cop,place;
import('/src/sim/traffic.js').then(m=>{place=m.placeCar;});
const S={tap:{n:160,tap:TAP,async setup(){while(!place)await new Promise(r=>setTimeout(r,50));
  T.garageShop.wear({oil:1});T.traffic.enterPolice(1,T.traffic.taxi);cop=T.traffic.cars.find(c=>c.police);
  K.put({x:X,z:FROM,yaw:-Math.PI/2,v:15,loco:false});
  // South on the ring, 7 behind the taxi: the lane from z=-73.9 to -59.6.
  place(cop,1,5,1,.4);cop.v=15;T.patrol.pursueNearest([cop]);},
 f(i){if(i===TAP)T.oil.fire();return {cam:K.gcam(52.8,-40.6,17),v:i>TAP+14&&i<TAP+70?.7:1};}}};
K.film={seed:296,extra:'timedshift=classic&shiftstart=classic',shots:S};
})();
