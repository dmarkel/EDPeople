// Sitting at desks, on chairs, and lying on beds / exam tables / the CT table.
//
// How it works (see docs/RULES.md "Sitting" and "Lying"):
//  * Kinds: 'desk' (computer workstation), 'chair' (waiting / exam chair, wheelchair) and 'bed'
//    (hospital bed, exam table, CT and X-ray tables: sit on the edge, then lie down).
//  * Each kind's clips keep their real root motion and the build aligns them to ONE frame:
//    sit_down starts with the pelvis at the root origin facing +Z (like an in-place walk), the
//    held pose starts where sit_down ends, and getting up starts there too. So a routine plays
//    with the character root standing still at the APPROACH POSE.
//    bed = sit_down_chair -> sit_idle_chair -> lie_down_bed -> lie_idle -> get_up_bed -> stand_up_chair
//    (the lying clips are generated in the build from real seated / standing poses).
//  * No body part may pass through furniture (checked with shared/collision.js). For desks that
//    means doing it like people do: the chair is pulled OUT while you step in, slides under you
//    as you lower, then you SCOOT in to the desk; reverse to get up.
//  * Furniture is placed by its SEAT pose {x, z, r}: floor point under the seated hip joint
//    (after scooting in, for desks), r = the way the sitter faces.
import * as THREE from 'three';
import { HandGuard } from './ik.js';

// ---- 2D rigid poses {x, z, r}; r = rotation.y (three.js), forward = (sin r, cos r)
export const P = {
  rot(r, x, z) { const c = Math.cos(r), s = Math.sin(r); return [x * c + z * s, -x * s + z * c]; },
  mul(a, b) { const [x, z] = P.rot(a.r, b.x, b.z); return { x: a.x + x, z: a.z + z, r: a.r + b.r }; },
  inv(a) { const [x, z] = P.rot(-a.r, a.x, a.z); return { x: -x, z: -z, r: -a.r }; },
  fromClip(k) { return { x: k.x, z: k.z, r: k.facing }; },
  fwd(p) { return [Math.sin(p.r), Math.cos(p.r)]; },
};

// Dimensions (metres), from the Rocketbox poses: seated hip joint 0.61 m above the floor.
export const FURNITURE = {
  deskHeight: 0.725,        // the desk clips push on / rest the hands ON the top (mocap table ~0.725 m)
  seatHeight: 0.45,         // top of the cushion: the Rocketbox seated clips were captured at ~0.45 m
                            // (measured: buttocks 0.42-0.47 m, thighs at the knee 0.42 m)
  hipToSeatCentre: 0.03,    // seat centre is this far in front of the hip joint
  hipToDeskEdge: 0.16,      // desk front edge in front of the hip joint, once scooted in (clears bellies)
  deskScoot: 0.25,          // how far a seated person rolls in toward the desk
  deskBackOff: 0.15,        // ...and rolls back this much further than they sat down before standing
                            // (stand_up_desk steps 0.3 m forward-left: clears the desk corner)
  chairPark: 0.62,          // pulled-out chair: seat centre this far behind the seated hip
};
// Lying geometry: must match "lie" in assets/manifest.json (the build bakes it into the clips).
export const BED = {
  back: 0.26,               // lying pelvis is this far behind the bed-edge seat (fits 0.5 m CT cradles)
  pelvisX: -0.1,            // lying pelvis along the bed (head end is -X)
  mattressTop: 0.45,        // lowered for getting on/off, same as a seat
};

const HOLD = { desk: 'sit_idle_desk', chair: 'sit_idle_chair', bed: 'lie_idle' };
export const canSit = (ch, kind) => !!ch && (kind === 'bed'
  ? !!(ch.actions.lie_down_bed && ch.clipInfo('sit_idle_chair').root)
  : !!(ch.actions[`sit_down_${kind}`] && ch.clipInfo(`sit_idle_${kind}`).root));
const clipKind = kind => (kind === 'bed' ? 'chair' : kind);    // bed uses the chair sit/stand clips

/** Seat on the edge of a bed/table placed at `bed` {x, z, r} (sitter faces the bed's +Z side). */
export function bedSeat(bed) { return P.mul(bed, { x: BED.pelvisX, z: BED.back, r: 0 }); }

/**
 * Approach pose: where the character root stands (in-place idle, facing r) when sit_down starts;
 * it stays there for the whole routine. Desk seats are the scooted-in position, so the approach
 * is computed from the seat `deskScoot` further back.
 */
export function approachPose(ch, seat, kind) {
  const k = clipKind(kind);
  const s = kind === 'desk' ? P.mul(seat, { x: 0, z: -FURNITURE.deskScoot, r: 0 }) : seat;
  return P.mul(s, P.inv(P.fromClip(ch.clipInfo(`sit_idle_${k}`).root.start)));
}

/** Root pose after standing up (pelvis where stand_up ends, facing its final direction). */
export function standUpPose(ch, approach, kind) {
  return P.mul(approach, P.fromClip(ch.clipInfo(`stand_up_${clipKind(kind)}`).root.end));
}

/** Exit pose for a seat: where the person stands after getting up (the Walker walks on from here). */
export function exitPose(ch, seat, kind) {
  let a = approachPose(ch, seat, kind);
  if (kind === 'desk') {
    const [fx, fz] = P.fwd(seat), k = -FURNITURE.deskBackOff;
    a = { x: a.x + fx * k, z: a.z + fz * k, r: a.r };
  }
  return P.mul(a, P.fromClip(ch.clipInfo(`stand_up_${clipKind(kind)}`).root.end));
}

const smooth = (e0, e1, x) => { const t = THREE.MathUtils.clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };

/**
 * One sit (or lie) routine. The caller has placed the root at approachPose().
 *   options: duration (s, Infinity = stay), seatedStart, seat (world seat pose; needed for desks),
 *            furniture (workstation group: supplies chair + hand surfaces), chair (desk chair
 *            Object3D, moves along its local Z), surfaces (box meshes hands may rest on, kept on
 *            top by HandGuard IK), rig ({update(routine, dt)}: e.g. a CT table that raises and
 *            slides while the patient lies on it)
 * update(dt) advances; `phase` is 'down' | 'sit' (the held pose) | 'up' | 'standing';
 * `done` is true once standing again, and `exit` holds the root pose to walk on from.
 */
export class SitRoutine {
  constructor(ch, kind, { duration = 8, seatedStart = false, seat = null, furniture = null, chair = furniture?.userData.chair ?? null,
    surfaces = furniture?.userData.surfaces ?? [], rig = null } = {}) {
    Object.assign(this, { ch, kind, duration, seat, chair, rig, done: false, t: 0 });
    this.guard = surfaces.length ? new HandGuard(ch, surfaces) : null;
    this.base = { x: ch.root.position.x, y: ch.root.position.y, z: ch.root.position.z, r: ch.root.rotation.y };
    this.approach = { x: this.base.x, z: this.base.z, r: this.base.r };
    this.scoot = 0;            // 0 = pulled back, 1 = rolled in to the desk
    this.chairIn = 0;          // 0 = chair parked out, 1 = chair under the sitter
    this.offset = new THREE.Vector3();   // extra root offset from a rig (CT table)
    const ck = clipKind(kind);
    if (kind === 'desk') {
      this.steps = [['sit_down_desk', 'down'], ['scoot_in', 'down'], [HOLD.desk, 'sit'], ['scoot_out', 'up'], ['stand_up_desk', 'up']];
    } else if (kind === 'bed') {
      this.steps = [['sit_down_chair', 'down'], ['sit_idle_chair', 'down', 0.6], ['lie_down_bed', 'down'], [HOLD.bed, 'sit'],
        ['get_up_bed', 'up'], ['sit_idle_chair', 'up', 0.8], ['stand_up_chair', 'up']];
    } else {
      this.steps = [[`sit_down_${ck}`, 'down'], [HOLD[kind], 'sit'], [`stand_up_${ck}`, 'up']];
    }
    this.i = -1;
    if (seatedStart) {
      this.i = this.steps.findIndex(s => s[1] === 'sit') - 1;
      this.scoot = 1; this.chairIn = 1;
      this._next(0);
      ch.current.time = Math.random() * 4;
    } else this._next(0.3);
    this._apply();
  }

  get phase() { return this.done ? 'standing' : this.steps[this.i][1]; }
  get step() { return this.steps[this.i]?.[0]; }

  /** cut the held pose short (Line-up "stand up" button etc.) */
  standUp() { if (this.phase === 'sit') this.duration = this.t; }

  _next(fade = 0.35) {
    this.i++; this.t = 0;
    if (this.i >= this.steps.length) return this._finish();
    const [name, , hold] = this.steps[this.i];
    this.len = hold ?? null;
    if (name === 'scoot_in' || name === 'scoot_out') {
      this.len = name === 'scoot_in' ? 0.9 : 1.1;
      if (name === 'scoot_in') this.ch.play(HOLD[this.kind], fade).timeScale = 1;   // seated idle while rolling in
      return;
    }
    const isHold = this.steps[this.i][1] === 'sit' || hold;
    const a = this.ch.play(name, fade, { once: !isHold });
    a.timeScale = 1;
    if (!isHold) this.len = a.getClip().duration;
  }

  _finish() {
    // from where the root is now (approach + any scoot offset)
    const r0 = this.ch.root;
    this.exit = P.mul({ x: r0.position.x, z: r0.position.z, r: r0.rotation.y }, P.fromClip(this.ch.clipInfo(`stand_up_${clipKind(this.kind)}`).root.end));
    const r = this.ch.root;
    r.position.set(this.exit.x, this.base.y, this.exit.z); r.rotation.y = this.exit.r;
    this.ch.play('idle', 0);
    this.ch.update(0);       // pose the skeleton NOW: the last stand_up frame is offset from the new root
    this.done = true;
  }

  _apply() {
    // root = approach + scoot toward the desk + rig offset
    const r = this.ch.root;
    let dx = 0, dz = 0;
    if (this.kind === 'desk' && this.seat) {
      const [fx, fz] = P.fwd(this.seat), k = FURNITURE.deskScoot * this.scoot;
      dx = fx * k; dz = fz * k;
    }
    r.position.set(this.base.x + dx + this.offset.x, this.base.y + this.offset.y, this.base.z + dz + this.offset.z);
    if (this.chair) {
      // chair local Z (workstation frame, 0 = under the scooted-in sitter)
      const z = THREE.MathUtils.lerp(-FURNITURE.chairPark, -FURNITURE.deskScoot, this.chairIn) + FURNITURE.deskScoot * this.scoot;
      this.chair.position.z = z;
    }
  }

  update(dt) {
    if (this.done) { this.ch.update(dt); return; }
    const ch = this.ch;
    this.t += dt;
    const name = this.step, phase = this.phase;
    if (name === 'scoot_in') this.scoot = smooth(0, this.len, this.t);
    if (name === 'scoot_out') this.scoot = 1 - (1 + FURNITURE.deskBackOff / FURNITURE.deskScoot) * smooth(0, this.len, this.t);
    const ending = phase === 'sit' ? this.t >= this.duration && !this.rig?.holding
      : this.len != null && this.t >= this.len - (name.startsWith('sit_down') ? 0.35 : 0.02);
    if (ending) this._next(phase === 'sit' ? 0.4 : 0.35);
    if (this.done) return;
    ch.update(dt);
    // chair follows the hips: parked while standing, under the sitter once the hips are low
    if (this.chair && (this.step === 'sit_down_desk' || this.step === 'stand_up_desk')) {
      ch.root.updateMatrixWorld(true);
      const y = (this.pelvis ??= ch.bone('Bip01 Pelvis')).getWorldPosition(_v).y - ch.root.position.y;
      this.chairIn = smooth(0.84, 0.67, y);
    }
    this.rig?.update(this, dt);
    this._apply();
    if (this.guard) { ch.root.updateMatrixWorld(true); this.guard.apply(1, dt); }
  }
}
const _v = new THREE.Vector3();

// ---- furniture (primitives) ------------------------------------------------------------------
// Solid parts carry userData.collider = name (shared/collision.js checks the body against them);
// userData.support = true (top face) or 'z' (front face, backrests) marks padded surfaces people
// rest on: a small sink-in is allowed, measured from that face.
const M = {
  deskTop: new THREE.MeshStandardMaterial({ color: 0xe9e3d6, roughness: 0.45 }),
  desk: new THREE.MeshStandardMaterial({ color: 0xc9c1b1, roughness: 0.6 }),
  metal: new THREE.MeshStandardMaterial({ color: 0x8d969c, roughness: 0.35, metalness: 0.6 }),
  dark: new THREE.MeshStandardMaterial({ color: 0x24292d, roughness: 0.45 }),
  screen: new THREE.MeshStandardMaterial({ color: 0x0d1216, roughness: 0.2, emissive: 0x3a6d96, emissiveIntensity: 0.45 }),
  seat: new THREE.MeshStandardMaterial({ color: 0x2f4a59, roughness: 0.8 }),
  waiting: new THREE.MeshStandardMaterial({ color: 0x4f8a80, roughness: 0.75 }),
  mattress: new THREE.MeshStandardMaterial({ color: 0xdfe6ea, roughness: 0.85 }),
  sheet: new THREE.MeshStandardMaterial({ color: 0xf4f6f7, roughness: 0.9 }),
  vinyl: new THREE.MeshStandardMaterial({ color: 0x3e6c8a, roughness: 0.55 }),
  plastic: new THREE.MeshStandardMaterial({ color: 0xeef0f1, roughness: 0.4 }),
  bedFrame: new THREE.MeshStandardMaterial({ color: 0xb6bec4, roughness: 0.35, metalness: 0.5 }),
  board: new THREE.MeshStandardMaterial({ color: 0x9fb4c2, roughness: 0.5 }),
};
function box(g, w, h, d, m, x, y, z, collider = null, support = false) {
  const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
  b.position.set(x, y, z); b.castShadow = b.receiveShadow = true; g.add(b);
  if (collider) { b.userData.collider = collider; b.userData.support = support; }
  return b;
}

/** Office chair; origin = floor under the seated hip joint, sitter faces +Z. */
export function makeOfficeChair() {
  const g = new THREE.Group();
  const h = FURNITURE.seatHeight, c = FURNITURE.hipToSeatCentre;
  box(g, 0.47, 0.07, 0.45, M.seat, 0, h - 0.035, c, 'chair seat', true);
  const back = box(g, 0.44, 0.46, 0.06, M.seat, 0, h + 0.33, c - 0.31, 'chair back', 'z');
  back.rotation.x = -0.16;
  box(g, 0.05, 0.3, 0.03, M.dark, 0, h + 0.07, c - 0.29);
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, h - 0.15, 10), M.metal);
  pole.position.set(0, (h - 0.15) / 2 + 0.08, c); g.add(pole);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.3;
    const leg = box(g, 0.04, 0.035, 0.3, M.dark, Math.sin(a) * 0.14, 0.06, c + Math.cos(a) * 0.14);
    leg.rotation.y = a;
    const wheel = box(g, 0.04, 0.05, 0.05, M.dark, Math.sin(a) * 0.28, 0.025, c + Math.cos(a) * 0.28);
    wheel.rotation.y = a;
  }
  g.name = 'office chair';
  return g;
}

/** Waiting-room chair; origin = floor under the seated hip joint, sitter faces +Z. */
export function makeWaitingChair() {
  const g = new THREE.Group();
  const h = FURNITURE.seatHeight, c = FURNITURE.hipToSeatCentre;
  box(g, 0.58, 0.06, 0.46, M.waiting, 0, h - 0.03, c, 'chair seat', true);
  box(g, 0.58, 0.45, 0.05, M.waiting, 0, h + 0.28, c - 0.25, 'chair back', 'z').rotation.x = -0.08;
  for (const sx of [-0.26, 0.26]) for (const sz of [-0.2, 0.2]) box(g, 0.035, h - 0.06, 0.035, M.metal, sx, (h - 0.06) / 2, c + sz);
  for (const sx of [-0.32, 0.32]) {   // armrests clear wide hips and duty belts when pushing up
    box(g, 0.05, 0.03, 0.42, M.dark, sx, h + 0.2, c + 0.01, 'armrest');
    box(g, 0.03, 0.2, 0.03, M.metal, sx, h + 0.1, c + 0.18);
  }
  return g;
}

/** Exam / procedure chair (padded, wide armrests, leg rest). Origin as makeWaitingChair. */
export function makeExamChair() {
  const g = new THREE.Group();
  const h = FURNITURE.seatHeight - 0.025, c = FURNITURE.hipToSeatCentre;   // thick soft cushion: a touch lower
  box(g, 0.56, 0.09, 0.48, M.vinyl, 0, h - 0.045, c, 'exam chair seat', true);
  const back = box(g, 0.54, 0.7, 0.09, M.vinyl, 0, h + 0.36, c - 0.3, 'exam chair back', 'z'); back.rotation.x = -0.16;
  const head = box(g, 0.3, 0.16, 0.08, M.vinyl, 0, h + 0.8, c - 0.37); head.rotation.x = -0.16;
  for (const sx of [-0.34, 0.34]) {
    box(g, 0.1, 0.06, 0.5, M.vinyl, sx, h + 0.22, c - 0.02, 'armrest', true);
    box(g, 0.04, 0.2, 0.04, M.metal, sx, h + 0.1, c - 0.1);
  }
  const rest = box(g, 0.5, 0.06, 0.34, M.vinyl, 0, h - 0.17, c + 0.36); rest.rotation.x = 0.9;   // leg rest (under the calves)
  box(g, 0.36, h - 0.1, 0.36, M.plastic, 0, (h - 0.1) / 2, c - 0.05);
  box(g, 0.62, 0.05, 0.62, M.plastic, 0, 0.025, c - 0.05);
  return g;
}

/**
 * Computer workstation: desk + monitor + keyboard (+ office chair unless chair:false).
 * Origin = floor under the seated (scooted-in) hip joint; the sitter faces +Z toward the screen.
 * userData.chair = the chair (a SitRoutine moves it along its local Z).
 */
export function makeWorkstation({ width = 1.2, depth = 0.7, chair = true, screens = 1, parked = false } = {}) {
  const g = new THREE.Group();
  const H = FURNITURE.deskHeight, edge = FURNITURE.hipToDeskEdge, cz = edge + depth / 2;
  const top = box(g, width, 0.035, depth, M.deskTop, 0, H - 0.0175, cz, 'desk top');
  box(g, 0.04, H - 0.035, depth - 0.06, M.desk, -width / 2 + 0.03, (H - 0.035) / 2, cz, 'desk side');
  box(g, 0.04, H - 0.035, depth - 0.06, M.desk, width / 2 - 0.03, (H - 0.035) / 2, cz, 'desk side');
  box(g, width - 0.08, 0.38, 0.02, M.desk, 0, H - 0.24, cz + depth / 2 - 0.05, 'desk panel');
  for (let i = 0; i < screens; i++) {
    const x = (i - (screens - 1) / 2) * 0.6, yaw = -(i - (screens - 1) / 2) * 0.35;
    const s = new THREE.Group(); s.position.set(x, H, cz + 0.14); s.rotation.y = yaw; g.add(s);
    box(s, 0.56, 0.34, 0.025, M.screen, 0, 0.32, 0, 'monitor');
    box(s, 0.05, 0.16, 0.04, M.metal, 0, 0.08, 0.03);
    box(s, 0.22, 0.012, 0.16, M.metal, 0, 0.006, 0.03);
  }
  box(g, 0.44, 0.02, 0.14, M.dark, 0, H + 0.01, edge + 0.12);                           // keyboard
  box(g, 0.06, 0.02, 0.1, M.dark, -0.3, H + 0.01, edge + 0.14);                         // mouse (right hand)
  if (chair) {
    const c = makeOfficeChair();
    if (parked) c.position.z = -FURNITURE.chairPark;
    g.add(c); g.userData.chair = c;
  }
  g.userData.surfaces = [top];
  g.userData.desk = { keyboard: [edge + 0.12, H + 0.01], mouse: [-0.3, edge + 0.14, H + 0.01] };
  return g;
}

/**
 * Hospital bed / stretcher-height exam table. Origin = floor under the mattress centre; head
 * end = -X; people get on from the +Z side (use bedSeat(bedPose) for the route stop).
 * style: 'bed' (hospital bed) | 'exam' (exam table with paper roll)
 */
export function makeHospitalBed({ style = 'bed' } = {}) {
  const g = new THREE.Group(), top = BED.mattressTop, L = style === 'bed' ? 2.0 : 1.85, W = style === 'bed' ? 0.9 : 0.68;
  box(g, L, 0.14, W, style === 'bed' ? M.mattress : M.vinyl, 0, top - 0.07, 0, 'mattress', true);
  if (style === 'exam') box(g, L * 0.8, 0.004, 0.5, M.sheet, 0.12, top + 0.002, 0);
  if (style === 'bed') box(g, 0.42, 0.055, W * 0.66, M.sheet, -L / 2 + 0.25, top + 0.0275, 0, 'pillow', true);
  else box(g, 0.34, 0.05, 0.4, M.vinyl, -L / 2 + 0.2, top + 0.025, 0, 'head pad', true);
  box(g, L, 0.07, W - 0.06, M.bedFrame, 0, top - 0.17, 0);
  if (style === 'bed') {
    box(g, 0.05, 0.75, W + 0.05, M.board, -L / 2 - 0.03, 0.62, 0, 'headboard');
    box(g, 0.05, 0.45, W + 0.05, M.board, L / 2 + 0.03, 0.55, 0, 'footboard');
    for (const x of [-0.45, 0.35]) box(g, 0.75, 0.22, 0.03, M.board, x, top + 0.2, -W / 2 - 0.03, 'side rail');   // far side up
    for (const x of [-0.45, 0.35]) box(g, 0.75, 0.16, 0.03, M.board, x, top - 0.25, W / 2 + 0.03);               // near side lowered
    box(g, L * 0.75, 0.08, 0.4, M.bedFrame, 0, 0.18, 0);
    for (const x of [-L / 2 + 0.15, L / 2 - 0.15]) for (const z of [-W / 2 + 0.1, W / 2 - 0.1]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 14), M.dark); w.rotation.x = Math.PI / 2; w.position.set(x, 0.06, z); g.add(w);
    }
  } else {
    box(g, L - 0.2, top - 0.25, W - 0.12, M.plastic, 0, (top - 0.25) / 2 + 0.02, 0);
    box(g, 0.05, 0.3, W * 0.8, M.vinyl, L / 2 - 0.1, 0.2, 0);
  }
  g.userData.top = top;
  return g;
}

/** Place a furniture group at a seat/furniture pose {x, z, r}. */
export function placeAt(obj, pose) {
  obj.position.set(pose.x, 0, pose.z);
  obj.rotation.y = pose.r;
  return obj;
}
