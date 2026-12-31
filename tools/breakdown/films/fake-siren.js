/**
 * The clip on the fake siren's page (game/shoppage.js): the taxi held up behind slow cars, the tap, and the street
 * pulling over for it. tools/shopclip.mjs films it, draws the button and the thumb over it, and makes the picture
 * both games ship. The same empty street and the same corner for the button, and the same pace, as `oil-slick`.
 */
(()=>{const T=__taxi,K=window.K,X=56,FROM=-58,TAP=40;let place;
import('/src/sim/traffic.js').then(m=>{place=m.placeCar;});
const S={tap:{n:196,tap:TAP,async setup(){while(!place)await new Promise(r=>setTimeout(r,50));
  T.garageShop.wear({siren:1});
  K.put({x:X,z:FROM,yaw:-Math.PI/2,v:13,loco:false});
  const cars=T.traffic.cars.filter(c=>!c.isTaxi&&!c.isTruck);
  // Two ahead of it, slow enough to be at the kerb before the junction: in one they roll on until they are over it.
  [12,6.8].forEach((back,n)=>{const c=cars[n];if(c){place(c,1,5,2,back);c.v=3;c.speedFactor=.3;}});
 },
 f(i){if(i===TAP)T.fakeSiren.fire();return {cam:K.gcam(52.8,-40.6,17),v:i<TAP+80?.5:.8};}}};
K.film={seed:296,extra:'cars=6&timedshift=classic&shiftstart=classic',shots:S};
})();
