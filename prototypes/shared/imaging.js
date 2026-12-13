// Imaging equipment people lie on: CT scanner (moving cradle + gantry) and X-ray room pieces.
// Patients use them with the 'bed' sit kind (seating.js): sit on the table edge -> lie down ->
// (the CT rig raises the cradle and slides it into the bore, scans, brings it back) -> get up.
import * as THREE from 'three';
import { BED, P } from './seating.js';

const M = {
  shell: new THREE.MeshStandardMaterial({ color: 0xf1f3f4, roughness: 0.35 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x9fb0bc, roughness: 0.4 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.5 }),
  pad: new THREE.MeshStandardMaterial({ color: 0x33475a, roughness: 0.7 }),
  glow: new THREE.MeshStandardMaterial({ color: 0x1d2b36, emissive: 0x39a0ff, emissiveIntensity: 0.0, roughness: 0.4 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x8d969c, roughness: 0.35, metalness: 0.6 }),
};
function box(g, w, h, d, m, x, y, z) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; g.add(b); return b;
}

export const CT = {
  gantryX: -1.45,      // gantry centre plane (local X); the cradle slides toward -X (head first)
  boreY: 0.98,         // bore centre height
  boreR: 0.40,         // bore radius (80 cm wide bore: hands at the sides clear the rim)
  housing: [0.8, 1.95, 2.0],   // gantry box: thickness (X), height, width (Z)
  raise: 0.43,         // cradle top goes 0.45 -> 0.88 m: body centred in the bore
  slide: 1.25,         // ...then slides this far in (torso in the scan plane)
};

/**
 * CT scanner. Origin = floor under the centre of the cradle at its loading position; the patient
 * lies along X with the head toward the gantry (-X) and gets on from the +Z side (bedSeat()).
 * userData.cradle = moving part, userData.light = ring light (on while scanning).
 */
export function makeCTScanner() {
  const g = new THREE.Group();
  const top = BED.mattressTop, [hx, hy, hz] = CT.housing;
  // gantry: a box with a round bore, extruded along X
  const sh = new THREE.Shape();
  const w = hz / 2, r = 0.22;
  sh.moveTo(-w + r, 0); sh.lineTo(w - r, 0); sh.quadraticCurveTo(w, 0, w, r); sh.lineTo(w, hy - r); sh.quadraticCurveTo(w, hy, w - r, hy);
  sh.lineTo(-w + r, hy); sh.quadraticCurveTo(-w, hy, -w, hy - r); sh.lineTo(-w, r); sh.quadraticCurveTo(-w, 0, -w + r, 0);
  const hole = new THREE.Path(); hole.absarc(0, CT.boreY, CT.boreR, 0, Math.PI * 2, true); sh.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(sh, { depth: hx, bevelEnabled: true, bevelSize: 0.03, bevelThickness: 0.03, bevelSegments: 3, curveSegments: 40 });
  geo.translate(0, 0, -hx / 2); geo.rotateY(Math.PI / 2);
  const gantry = new THREE.Mesh(geo, M.shell); gantry.position.x = CT.gantryX; gantry.castShadow = gantry.receiveShadow = true; g.add(gantry);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(CT.boreR + 0.06, 0.02, 10, 48), M.glow);
  ring.rotation.y = Math.PI / 2; ring.position.set(CT.gantryX + hx / 2 + 0.035, CT.boreY, 0); g.add(ring);
  const bezel = new THREE.Mesh(new THREE.TorusGeometry(CT.boreR + 0.01, 0.025, 10, 48), M.trim);
  bezel.rotation.y = Math.PI / 2; bezel.position.set(CT.gantryX + hx / 2 + 0.03, CT.boreY, 0); g.add(bezel);
  box(g, 0.02, 0.18, 0.3, M.dark, CT.gantryX + hx / 2 + 0.035, CT.boreY + 0.62, 0.45);       // little display
  // collider: points inside the housing but outside the bore
  gantry.userData.collider = 'CT gantry';
  const inv = new THREE.Matrix4(), l = new THREE.Vector3();
  gantry.userData.depthFn = p => {
    l.copy(p).applyMatrix4(inv.copy(gantry.matrixWorld).invert());      // gantry local: X axis = bore axis
    const dx = hx / 2 - Math.abs(l.x), dz = hz / 2 - Math.abs(l.z), dy = Math.min(l.y, hy - l.y);
    const dr = Math.hypot(l.y - CT.boreY, l.z) - CT.boreR;
    return Math.min(dx, dy, dz, dr);
  };
  // table pedestal + base (fixed)
  box(g, 1.3, 0.06, 0.6, M.trim, 0.25, 0.03, 0);
  box(g, 0.9, top - 0.16, 0.36, M.shell, 0.25, (top - 0.16) / 2 + 0.06, 0);
  const lift = box(g, 0.7, 0.12, 0.42, M.shell, 0.2, top - 0.12, 0);       // grows with the raise
  // cradle (moves): pad on a carbon tray
  const cradle = new THREE.Group(); g.add(cradle);
  box(cradle, 2.0, 0.04, 0.46, M.dark, -0.15, top - 0.08, 0);
  const pad = box(cradle, 1.95, 0.06, 0.5, M.pad, -0.15, top - 0.03, 0);
  pad.userData.collider = 'CT cradle'; pad.userData.support = true;
  const headrest = box(cradle, 0.3, 0.05, 0.3, M.pad, -0.8, top + 0.025, 0);
  headrest.userData.collider = 'head rest'; headrest.userData.support = true;
  g.userData = { cradle, lift, light: ring, kind: 'ct', top };
  return g;
}

/**
 * Drives the CT cradle while a patient lies on it (pass as `rig` on the route stop / SitRoutine).
 * Raise, slide in, scan (ring lights up), slide out, lower. Holds the routine in its lying phase
 * until the cradle is home again, so the patient never gets up inside the gantry.
 */
export class CTRig {
  constructor(scanner, { speed = 1 } = {}) {
    Object.assign(this, { scanner, speed, p: 0 });    // p: 0 home, 1 raised, 2 fully in
    this.dir = new THREE.Vector3();
  }
  get holding() { return this.p > 0.001; }
  update(routine, dt) {
    const lying = routine.step === 'lie_idle';
    const want = lying && routine.t > 1.2 && routine.t < routine.duration ? 2 : 0;
    const rate = (this.p < 1 || (want < this.p && this.p <= 1) ? 1 / 2.6 : 1 / 4.2) * this.speed;
    this.p += THREE.MathUtils.clamp(want - this.p, -rate * dt, rate * dt);
    const s = t => t * t * (3 - 2 * t);
    const up = s(THREE.MathUtils.clamp(this.p, 0, 1)) * CT.raise, inn = s(THREE.MathUtils.clamp(this.p - 1, 0, 1)) * CT.slide;
    const u = this.scanner.userData;
    u.cradle.position.set(-inn, up, 0);
    u.lift.scale.y = 1 + up / 0.12; u.lift.position.y = u.top - 0.12 + up / 2;
    u.light.material.emissiveIntensity = this.p > 1.95 ? 1.2 + 0.4 * Math.sin(performance.now() / 120) : 0.15;
    // the patient moves with the cradle
    this.dir.set(-1, 0, 0).applyQuaternion(this.scanner.quaternion);
    routine.offset.set(this.dir.x * inn, up, this.dir.z * inn);
  }
}

/** X-ray room: ceiling-mounted tube over a table and a wall (chest) stand. Origin = table centre. */
export function makeXRayRoom() {
  const g = new THREE.Group();
  const rail = box(g, 0.08, 0.06, 3.0, M.metal, 0, 2.7, 0); rail.castShadow = false;
  box(g, 0.12, 0.8, 0.12, M.trim, 0, 2.25, 0);
  const tube = box(g, 0.5, 0.22, 0.28, M.shell, 0, 1.75, 0);
  box(g, 0.3, 0.06, 0.3, M.dark, 0, 1.61, 0);
  // wall stand (chest X-ray) at +X end
  box(g, 0.12, 1.9, 0.12, M.trim, 1.6, 0.95, -0.6);
  box(g, 0.08, 0.5, 0.5, M.shell, 1.55, 1.35, -0.3);
  g.userData.tube = tube;
  return g;
}

/** Route stop helpers: a lying stop on a table/bed/scanner placed at `pose` {x, z, r}. */
export function lieStop(pose, extra = {}) {
  return { sit: 'bed', seat: P.mul(pose, { x: BED.pelvisX, z: BED.back, r: 0 }), ...extra };
}
