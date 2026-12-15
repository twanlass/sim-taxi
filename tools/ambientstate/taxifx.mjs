// Game/TaxiFx.swift's constants that are read off built things: the taxi's axles (geometry/taxi.js
// derives them from the wheel anchors its mesh is built at) and the park's pond (city/props.js).
import {
  TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK,
} from '../../src/geometry/taxi.js';
import { POND_WATER_Y } from '../../src/city/pond.js';

export default (ctx) => {
  const pond = ctx.props.pond;
  return {
    TAXI_REAR_AXLE_BACK, TAXI_REAR_TRACK, TAXI_FRONT_AXLE_FWD, TAXI_FRONT_TRACK, POND_WATER_Y,
    pond: pond ? { shape: pond.shape ?? null, x: pond.x, z: pond.z, r: pond.r ?? null, hx: pond.hx ?? null, hz: pond.hz ?? null, rc: pond.rc ?? null } : null,
  };
};
