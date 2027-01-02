/**
 * game/ambulance.js for the native port: what Game/Ambulance.swift reads rather than works out again. Where
 * the hospital stands (city/hospital.js) and the block the skatepark is on, which `planAmbulance` finds its
 * two stops from. The stops themselves are found at run time, off the road network.
 */
import { nativeLayout } from '../nativelayout.mjs';
import { makeRng } from '../../src/util/rng.js';
import { createProps } from '../../src/city/props.js';
import { createHospitalBridge } from '../../src/city/hospital.js';

export function state({ seed }) {
  const layout = nativeLayout(seed);
  const park = createProps(makeRng(seed + 33), layout).skatepark;
  const at = createHospitalBridge({ y: 0.15 })?.at;
  const b = park?.plot?.bounds;
  return {
    hospital: at ? { x: at.x, z: at.z } : null,
    bounds: b ? { x0: b.x0, x1: b.x1, z0: b.z0, z1: b.z1 } : null,
  };
}
