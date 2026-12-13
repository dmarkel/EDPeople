// Patient transport: wheelchair, hospital stretcher, EMS cot, and a Convoy that moves a pusher,
// the vehicle, its rider and an optional second helper as one unit.
//
//  * One Walker drives the whole unit (pusher's feet/clip speed are matched to ground speed).
//  * Vehicles are built so their origin is the floor under the rider's hip joint (wheelchair)
//    or the mattress centre (stretchers); +Z = direction of travel.
//  * Hands are locked onto the handles each frame with two-bone IK (ik.js), after the mixer.
//  * Seated riders use the chair sit clips (sit_idle_chair). Rocketbox has no lying clips, so a
//    lying rider is the idle pose turned flat under a blanket.
import * as THREE from 'three';
import { Walker } from './locomotion.js';
import { CharacterDriver } from './driver.js';
import { approachPose, SitRoutine, FURNITURE, BED, bedSeat } from './seating.js';
import { armRig, placeHand, rotateWorld } from './ik.js';

const M = {
  frame: new THREE.MeshStandardMaterial({ color: 0xb8c0c6, roughness: 0.3, metalness: 0.75 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x1f2326, roughness: 0.55 }),
  tyre: new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 0.85 }),
  sling: new THREE.MeshStandardMaterial({ color: 0x2d3b48, roughness: 0.85 }),
  mattress: new THREE.MeshStandardMaterial({ color: 0x3b4f63, roughness: 0.7 }),
  sheet: new THREE.MeshStandardMaterial({ color: 0xf2f4f5, roughness: 0.9 }),
  blanket: new THREE.MeshStandardMaterial({ color: 0x9fc3dc, roughness: 0.95 }),
  emsBlanket: new THREE.MeshStandardMaterial({ color: 0xd9dfe4, roughness: 0.95 }),
  ems: new THREE.MeshStandardMaterial({ color: 0xf2c230, roughness: 0.45, metalness: 0.2 }),
  strap: new THREE.MeshStandardMaterial({ color: 0xe0582b, roughness: 0.7 }),
  grip: new THREE.MeshStandardMaterial({ color: 0x26292c, roughness: 0.8 }),
};
function add(g, geo, m, x, y, z, rx = 0, ry = 0, rz = 0) {
  const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.rotation.set(rx, ry, rz);
  o.castShadow = true; o.receiveShadow = true; g.add(o); return o;
}
const box = (g, w, h, d, m, x, y, z) => add(g, new THREE.BoxGeometry(w, h, d), m, x, y, z);
const rod = (g, len, r, m, x, y, z, rx = 0, ry = 0, rz = 0) => add(g, new THREE.CylinderGeometry(r, r, len, 10), m, x, y, z, rx, ry, rz);
function wheel(g, r, w, x, y, z, spokes = true) {
  const wg = new THREE.Group(); wg.position.set(x, y, z); g.add(wg);
  add(wg, new THREE.TorusGeometry(r - 0.015, 0.018, 8, 32), M.tyre, 0, 0, 0, 0, Math.PI / 2);
  if (spokes) {
    add(wg, new THREE.TorusGeometry(r - 0.045, 0.006, 6, 32), M.frame, w * 0.6, 0, 0, 0, Math.PI / 2);   // push rim
    for (let i = 0; i < 6; i++) rod(wg, (r - 0.03) * 2, 0.004, M.frame, 0, 0, 0, (i / 6) * Math.PI);
    rod(wg, 0.06, 0.025, M.frame, 0, 0, 0, 0, 0, Math.PI / 2);
  } else add(wg, new THREE.CylinderGeometry(r, r, w, 16), M.tyre, 0, 0, 0, 0, 0, Math.PI / 2);
  wg.userData.radius = r;
  return wg;
}
function caster(g, x, z, r = 0.05) {
  rod(g, 0.12, 0.012, M.frame, x, r + 0.08, z);
  const w = wheel(g, r, 0.035, x, r, z, false);
  return w;
}

/**
 * Wheelchair. Origin = floor under the seated hip joint, +Z forward. grips = handle points
 * (vehicle-local) for a pusher standing behind.
 */
export function makeWheelchair() {
  const g = new THREE.Group(), seatH = FURNITURE.seatHeight, wheels = [];
  const tag = (o, name, support = false) => { o.userData.collider = name; o.userData.support = support; return o; };
  tag(box(g, 0.46, 0.05, 0.44, M.sling, 0, seatH - 0.03, 0.04), 'wheelchair seat', true);   // seat
  const back = tag(box(g, 0.46, 0.44, 0.04, M.sling, 0, seatH + 0.25, -0.2), 'wheelchair back', 'z'); back.rotation.x = -0.1;
  for (const sx of [-0.26, 0.26]) {
    rod(g, 0.62, 0.014, M.frame, sx, seatH + 0.22, -0.22, -0.1);                   // back posts
    rod(g, 0.13, 0.016, M.grip, sx, seatH + 0.5, -0.3, Math.PI / 2 - 0.35);        // push handles
    rod(g, 0.5, 0.014, M.frame, sx, seatH - 0.05, 0.02, Math.PI / 2);              // seat rails
    rod(g, 0.42, 0.012, M.frame, sx, seatH - 0.22, 0.27, 0.45);                    // front legs
    tag(box(g, 0.05, 0.025, 0.3, M.dark, sx * 1.23, seatH + 0.2, 0.02), 'armrest');  // armrests (clear of a pushing-up forearm)
    rod(g, 0.2, 0.012, M.frame, sx * 1.23, seatH + 0.1, 0.12);
    box(g, 0.16, 0.012, 0.12, M.dark, sx * 0.55, 0.1, 0.48);                       // footrests
    wheels.push(wheel(g, 0.3, 0.03, sx * 1.33, 0.3, -0.12));                       // big rear wheels
    wheels.push(caster(g, sx * 0.9, 0.3));
  }
  g.userData = {
    wheels, kind: 'wheelchair',
    grips: { L: new THREE.Vector3(0.26, seatH + 0.5, -0.35), R: new THREE.Vector3(-0.26, seatH + 0.5, -0.35) },
    seat: { x: 0, z: 0, r: 0 },       // rider sits here (seat frame for approachPose)
    length: 1.05,
  };
  return g;
}

/**
 * Stretcher / cot. Origin = floor under the mattress centre, +Z = foot end (direction of travel).
 * style 'hospital' (low, grey frame, side rails) or 'ems' (yellow cot, orange straps).
 */
export function makeStretcher({ style = 'hospital' } = {}) {
  const g = new THREE.Group(), ems = style === 'ems';
  const top = ems ? 0.86 : 0.76, L = ems ? 1.95 : 2.0, W = ems ? 0.58 : 0.68, frameM = ems ? M.ems : M.frame, wheels = [];
  box(g, W, 0.11, L, M.mattress, 0, top - 0.055, 0);
  box(g, W + 0.01, 0.012, L - 0.1, M.sheet, 0, top + 0.001, 0.02);
  box(g, W + 0.04, 0.05, L + 0.04, frameM, 0, top - 0.14, 0);                       // deck
  for (const sx of [-1, 1]) {
    rod(g, L * 0.8, 0.015, frameM, sx * (W / 2 + 0.03), top + 0.1, 0, Math.PI / 2);  // side rails
    for (const z of [-L * 0.38, 0, L * 0.38]) rod(g, 0.24, 0.012, frameM, sx * (W / 2 + 0.03), top - 0.02, z);
  }
  // undercarriage: scissor legs (ems) or column base (hospital)
  if (ems) {
    for (const sx of [-0.2, 0.2]) {
      rod(g, 1.12, 0.02, M.ems, sx, (top - 0.17) / 2 + 0.07, 0, 0.98);
      rod(g, 1.12, 0.02, M.ems, sx, (top - 0.17) / 2 + 0.07, 0, -0.98);
    }
    for (const z of [-0.62, 0.62]) for (const sx of [-0.22, 0.22]) wheels.push(caster(g, sx, z, 0.06));
    for (const z of [-0.65, 0.65]) rod(g, 0.5, 0.018, M.ems, 0, 0.14, z, 0, 0, Math.PI / 2);
  } else {
    box(g, 0.22, top - 0.3, 0.3, M.frame, 0, (top - 0.3) / 2 + 0.16, 0);
    box(g, 0.5, 0.06, L - 0.3, M.dark, 0, 0.14, 0);
    for (const z of [-(L / 2 - 0.25), L / 2 - 0.25]) for (const sx of [-0.2, 0.2]) wheels.push(caster(g, sx, z, 0.065));
  }
  // push bar at the head end (-Z), at hand height
  const barH = ems ? 1.0 : 0.98, barZ = -L / 2 - (ems ? 0.14 : 0.1);
  rod(g, W - 0.08, 0.017, ems ? M.ems : M.frame, 0, barH, barZ, 0, 0, Math.PI / 2);
  for (const sx of [-1, 1]) rod(g, 0.36, 0.015, ems ? M.ems : M.frame, sx * (W / 2 - 0.05), (barH + top - 0.14) / 2, barZ + 0.05, 0.25);
  // pillow + sheet at the head end
  const pillow = box(g, W - 0.14, 0.07, 0.32, M.sheet, 0, top + 0.035, -L / 2 + 0.24);
  pillow.scale.set(1, 1, 1);
  g.userData = {
    wheels, kind: style, top, length: L, width: W,
    grips: { L: new THREE.Vector3(0.2, barH, barZ), R: new THREE.Vector3(-0.2, barH, barZ) },
    // a helper at the foot end, beside it on the left (+X), holding the rail with the right hand
    helperGrip: { R: new THREE.Vector3(W / 2 + 0.03, top + 0.1, L / 2 - 0.35) },
  };
  return g;
}

/** Blanket over a lying rider: flat-topped soft profile (superellipse), extruded along Z. */
function makeBlanket(len, width, height, mat) {
  const shape = new THREE.Shape(), n = 28, hw = width / 2;
  for (let i = 0; i <= n; i++) {
    const t = -1 + (2 * i) / n;                              // -1..1 across
    const y = height * Math.pow(Math.max(0, 1 - Math.abs(t) ** 3.4), 1 / 3.4);
    i === 0 ? shape.moveTo(t * hw, 0) : shape.lineTo(t * hw, y);
  }
  shape.lineTo(hw, 0);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: len, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.04, bevelSegments: 3, curveSegments: 4 });
  geo.translate(0, 0, -len / 2);
  const m = new THREE.Mesh(geo, mat);
  m.castShadow = m.receiveShadow = true;
  return m;
}

/**
 * Convoy: pusher (+ optional helper) moving a vehicle with a rider along a route.
 *   new Convoy({ scene, pusher, vehicle, rider, helper, route, speed })
 * route = null: your code moves `convoy.unit` each frame (origin = the pusher's feet, facing +Z).
 * pusher/helper/rider are Characters (rider/helper optional). Call update(dt) every frame.
 */
export class Convoy {
  constructor({ scene, pusher, vehicle, rider = null, helper = null, route, speed = 1.0, lean = 0.12, behind = 0.46, walkerOpts = {} }) {
    Object.assign(this, { pusher, vehicle, rider, helper, lean, ik: true });
    const u = vehicle.userData;
    this.unit = new THREE.Group();
    scene.add(this.unit);
    // pusher stands at the unit origin; the vehicle is ahead so its grips are `behind` m in front
    this.unit.add(pusher.root);
    pusher.root.position.set(0, 0, 0); pusher.root.rotation.set(0, 0, 0);
    vehicle.position.set(0, 0, -u.grips.L.z + behind);
    this.unit.add(vehicle);
    this.pArms = armRig(pusher);
    this.pSpine = pusher.bone('Bip01 Spine1') ?? pusher.bone('Bip01 Spine');
    this.pHead = pusher.bone('Bip01 Head');
    if (rider) this._seatRider(rider, u);
    this.handAlong = u.handAlong ?? [0.75, -0.55];   // fingers: forward, down
    if (helper) {
      const hg = u.helperGrip.R;
      this.unit.add(helper.root);
      helper.root.position.set(hg.x + 0.32, 0, vehicle.position.z + hg.z - 0.1);
      helper.root.rotation.set(0, 0, 0);
      this.hArms = armRig(helper);
      helper.play('idle', 0);
    }
    // route: null -> your code moves `convoy.unit` (position + rotation.y) and a CharacterDriver
    // animates the pusher from that movement (see docs/INTEGRATION.md)
    this.walker = route
      ? new Walker(pusher, route, { speed, object3d: this.unit, turnRate: 1.6, accel: 0.9, ...walkerOpts })
      : new CharacterDriver(pusher, { object3d: this.unit, ...walkerOpts });
    this.length = vehicle.position.z + u.length / 2 + 0.1;
  }

  _seatRider(rider, u) {
    if (u.kind === 'wheelchair') {
      const a = approachPose(rider, u.seat, 'chair');
      this.vehicle.add(rider.root);
      rider.root.position.set(a.x, 0, a.z); rider.root.rotation.set(0, a.r, 0);
      this.riderRoutine = new SitRoutine(rider, 'chair', { duration: Infinity, seatedStart: true });
    } else if (rider.actions.lie_idle) {
      // real lying pose (generated lie clips, patients): head toward -Z, pelvis on the centre line
      this.vehicle.add(rider.root);
      const h = rider.entry.height_m ?? 1.75;
      const a = approachPose(rider, bedSeat({ x: 0, z: 0, r: -Math.PI / 2 }), 'bed');
      rider.root.position.set(a.x, u.top - BED.mattressTop, a.z); rider.root.rotation.set(0, a.r, 0);
      this.riderRoutine = new SitRoutine(rider, 'bed', { duration: Infinity, seatedStart: true });
      const zPelvis = BED.pelvisX;
      this._blanket(u, zPelvis + h * 0.62, zPelvis - h * 0.2, 0.36);   // tall enough for upturned toes
    } else {
      // lying on the back, feet toward +Z: rotate the standing idle pose flat (head to -Z)
      this.vehicle.add(rider.root);
      const h = rider.entry.height_m ?? 1.75;
      rider.root.rotation.set(-Math.PI / 2, 0, 0);
      rider.root.position.set(0, u.top + 0.125, h / 2 - 0.12);
      rider.play('idle', 0).timeScale = 0.35;
      // from just past the feet up to the chest
      const zFeet = h / 2 - 0.12 + 0.1;
      this._blanket(u, zFeet, zFeet - 0.1 - h * 0.74, 0.27);
    }
  }

  _blanket(u, zFeet, zChest, bh) {
    {
      const bl = makeBlanket(zFeet - zChest, u.width + 0.02, bh, u.kind === 'ems' ? M.emsBlanket : M.blanket);
      bl.position.set(0, u.top, (zFeet + zChest) / 2);
      this.vehicle.add(bl);
      if (u.kind === 'ems') {               // cot straps across the blanket
        for (const z of [zChest + 0.25, (zFeet + zChest) / 2 + 0.05, zFeet - 0.35]) {
          const st = new THREE.Mesh(new THREE.BoxGeometry(u.width * 0.8, 0.012, 0.05), M.strap);
          st.position.set(0, u.top + bh + 0.045, z); this.vehicle.add(st);
        }
      }
    }
  }

  update(dt) {
    const w = this.walker;
    w.update(dt);                          // moves the unit, plays walk/idle on the pusher
    const clip = this.pusher.current?.getClip().name ?? 'idle';
    if (this.helper) {
      const a = this.helper.play(clip, 0.3);
      // keep the helper's steps in phase with the pusher's (same clip, same speed)
      a.timeScale = this.pusher.current.timeScale;
      this.helper.update(dt);
    }
    if (this.riderRoutine) this.riderRoutine.update(dt);
    else if (this.rider) this.rider.update(dt);
    for (const wh of this.vehicle.userData.wheels) wh.rotation.x += (w.v * dt) / wh.userData.radius;
    if (!this.ik) return;
    // hands on the handles (after the mixer has posed the body)
    this.unit.updateMatrixWorld(true);
    const fwd = new THREE.Vector3(0, 0, 1).transformDirection(this.unit.matrixWorld);
    const left = new THREE.Vector3(1, 0, 0).transformDirection(this.unit.matrixWorld);
    rotateWorld(this.pSpine, new THREE.Quaternion().setFromAxisAngle(left, this.lean), 1);
    rotateWorld(this.pHead, new THREE.Quaternion().setFromAxisAngle(left, -this.lean * 0.7), 1);
    const down = new THREE.Vector3(0, -1, 0);
    for (const s of ['L', 'R']) {
      const g = this.vehicle.localToWorld(this.vehicle.userData.grips[s].clone());
      const along = fwd.clone().multiplyScalar(this.handAlong[0]).addScaledVector(down, -this.handAlong[1]).normalize();
      // wrist sits just behind/above the grip point
      g.addScaledVector(along, -0.075).y += 0.02;
      placeHand(this.pArms[s], g, along, left.clone().multiplyScalar(s === 'L' ? -1 : 1));
    }
    if (this.helper) {
      const g = this.vehicle.localToWorld(this.vehicle.userData.helperGrip.R.clone());
      const along = left.clone().multiplyScalar(-0.6).addScaledVector(down, 0.8).normalize();
      g.addScaledVector(along, -0.07);
      placeHand(this.hArms.R, g, along, fwd);
    }
  }
}

/** Simple ambulance (box van). Origin = ground under the rear bumper centre; it faces +X, so
 *  the open rear doors face -X. */
export function makeAmbulance() {
  const g = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f5f2, roughness: 0.35, metalness: 0.1 });
  const red = new THREE.MeshStandardMaterial({ color: 0xc8262e, roughness: 0.45 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x1b2530, roughness: 0.1, metalness: 0.5 });
  const dark = M.dark, inside = new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.6, side: THREE.BackSide });
  const W = 2.3, boxL = 3.9, boxH = 2.45, floorY = 0.62;
  // patient module (hollow so the open back shows an interior)
  const mod = new THREE.Mesh(new THREE.BoxGeometry(boxL, boxH, W), [white, inside, white, white, white, white]);
  mod.position.set(boxL / 2 + 0.05, floorY + boxH / 2 - 0.1, 0); mod.castShadow = true; g.add(mod);
  const innerBack = new THREE.Mesh(new THREE.PlaneGeometry(W - 0.1, boxH - 0.15), new THREE.MeshStandardMaterial({ color: 0x2a3036 }));
  innerBack.position.set(0.07, floorY + boxH / 2 - 0.1, 0); innerBack.rotation.y = Math.PI / 2; g.add(innerBack);
  box(g, boxL + 0.02, 0.28, W + 0.02, red, boxL / 2 + 0.05, floorY + 1.05, 0);         // stripe
  box(g, 0.25, 0.12, 1.4, red, boxL / 2, floorY + boxH - 0.02, 0);                       // light bar
  // cab
  box(g, 1.9, 1.35, W - 0.1, white, boxL + 1.0, floorY + 0.55, 0);
  const hood = box(g, 0.9, 0.55, W - 0.12, white, boxL + 1.95 + 0.1, floorY + 0.15, 0); hood.position.y = 0.75;
  const ws = box(g, 0.05, 0.75, W - 0.25, glass, boxL + 1.6, floorY + 1.0, 0); ws.rotation.z = 0.45;
  for (const sz of [-1, 1]) box(g, 1.0, 0.55, 0.02, glass, boxL + 0.95, floorY + 0.95, sz * (W / 2 - 0.04));
  box(g, boxL + 3.0, 0.3, W - 0.1, dark, (boxL + 2.4) / 2, 0.45, 0);                    // chassis
  for (const x of [0.9, boxL + 1.6]) for (const sz of [-1, 1]) {
    const t = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 0.28, 20), M.tyre);
    t.rotation.x = Math.PI / 2; t.position.set(x, 0.4, sz * (W / 2 - 0.12)); t.castShadow = true; g.add(t);
  }
  box(g, 0.35, 0.18, W - 0.2, dark, -0.1, 0.42, 0);                                       // rear step
  // open rear doors
  for (const sz of [-1, 1]) {
    const d = new THREE.Group(); d.position.set(0.05, 0, sz * W / 2); g.add(d);
    box(d, 0.05, boxH - 0.15, W / 2 - 0.02, white, 0, floorY + boxH / 2 - 0.1, -sz * (W / 4)).parent.rotation.y = sz * 1.75;
    box(d, 0.06, 0.25, W / 2 - 0.02, red, -0.005, floorY + 1.05, -sz * (W / 4));
  }
  return g;
}
