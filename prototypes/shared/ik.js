// Procedural pose layers applied AFTER the animation mixer each frame:
//  * twoBoneIK(): analytic arm IK (shoulder-elbow-wrist) keeping the clip's elbow plane.
//  * Typing: lean the seated body toward the desk and put the hands on keyboard / mouse.
// Rocketbox has no typing clip; its "sit at table" idle rests the hands on the lap, so this layer
// turns any seated character into someone working at a computer.
import * as THREE from 'three';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const _ab = new THREE.Vector3(), _ac = new THREE.Vector3(), _at = new THREE.Vector3(), _ba = new THREE.Vector3(), _bc = new THREE.Vector3();
const _ax0 = new THREE.Vector3(), _ax1 = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qw = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _r = new THREE.Quaternion();
const clamp1 = x => Math.max(-1, Math.min(1, x));

/** Rotate `bone` by world-space rotation `r` (keeps its children attached). */
export function rotateWorld(bone, r, weight = 1) {
  bone.parent.getWorldQuaternion(_qp);
  bone.getWorldQuaternion(_qw);
  // local' = Qp^-1 * r * Qw
  _q.copy(_qp).invert().multiply(_r.copy(r).multiply(_qw));
  if (weight >= 1) bone.quaternion.copy(_q); else bone.quaternion.slerp(_q, weight);
  bone.updateMatrixWorld(true);
}

/**
 * Two-bone IK (after D. Holden's analytic solver): rotates upper + lower so `end` reaches
 * `target` (world). The bend plane is the current (animated) one, so elbows stay natural.
 */
export function twoBoneIK(upper, lower, end, target, weight = 1) {
  upper.getWorldPosition(_a); lower.getWorldPosition(_b); end.getWorldPosition(_c);
  const lab = _ab.subVectors(_b, _a).length(), lcb = _bc.subVectors(_c, _b).length();
  const lat = THREE.MathUtils.clamp(_at.subVectors(target, _a).length(), 0.01, (lab + lcb) * 0.999);
  _ac.subVectors(_c, _a);
  const ac_ab_0 = Math.acos(clamp1(_ac.clone().normalize().dot(_ab.clone().normalize())));
  const ba_bc_0 = Math.acos(clamp1(_ba.subVectors(_a, _b).normalize().dot(_bc.clone().normalize())));
  const ac_at_0 = Math.acos(clamp1(_ac.clone().normalize().dot(_at.clone().normalize())));
  const ac_ab_1 = Math.acos(clamp1((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat)));
  const ba_bc_1 = Math.acos(clamp1((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb)));
  _ax0.crossVectors(_ac, _ab).normalize();
  _ax1.crossVectors(_ac, _at);
  if (_ax0.lengthSq() < 1e-8) return;
  rotateWorld(upper, _r.setFromAxisAngle(_ax0, ac_ab_1 - ac_ab_0), weight);
  rotateWorld(lower, _r.setFromAxisAngle(_ax0, ba_bc_1 - ba_bc_0), weight);
  if (_ax1.lengthSq() > 1e-10) rotateWorld(upper, _r.setFromAxisAngle(_ax1.normalize(), ac_at_0), weight);
}

/** Arm bones of a character: {L: {s, up, lo, hand, fing, thumb}, R: {...}}. */
export function armRig(ch) {
  const b = n => ch.bone(n);
  return Object.fromEntries(['L', 'R'].map(s => [s, { s, up: b(`Bip01 ${s} UpperArm`), lo: b(`Bip01 ${s} Forearm`), hand: b(`Bip01 ${s} Hand`), fing: b(`Bip01 ${s} Finger2`), thumb: b(`Bip01 ${s} Finger0`) }]));
}

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3(), _v3 = new THREE.Vector3();
/**
 * Put a hand on something: wrist IK to `wrist` (world), then turn the hand so the fingers point
 * along `along` and the thumb toward `inward` (both world directions; palm faces down-ish).
 */
export function placeHand(arm, wrist, along, inward, w = 1) {
  twoBoneIK(arm.up, arm.lo, arm.hand, wrist, w);
  const h = arm.hand.getWorldPosition(_v1), f = arm.fing.getWorldPosition(_v2);
  rotateWorld(arm.hand, _r.setFromUnitVectors(_v3.subVectors(f, h).normalize(), along), w);
  const th = arm.thumb.getWorldPosition(_v2).sub(arm.hand.getWorldPosition(_v1));
  th.addScaledVector(along, -th.dot(along)).normalize();
  const inw = _v3.copy(inward).addScaledVector(along, -inward.dot(along)).normalize();
  const ang = Math.atan2(_v1.crossVectors(th, inw).dot(along), th.dot(inw));
  rotateWorld(arm.hand, _r.setFromAxisAngle(along, ang * 0.85), w);
}

/**
 * Keep hands from sinking into surfaces they rest or push on (desk tops, table edges). Mocap was
 * recorded at one table height, but bodies differ in size, so a resting hand lands 0.71-0.75 m
 * high depending on the person. Each frame: if a hand is over a surface box and its palm is below
 * the top, lift the wrist with arm IK by exactly that much (hand orientation kept), fading out
 * over `margin` past the surface's edges so nothing pops.
 *   surfaces = box meshes (BoxGeometry), e.g. workstation.userData.surfaces
 */
export class HandGuard {
  constructor(ch, surfaces, { margin = 0.1, release = 0.25 } = {}) {
    Object.assign(this, { ch, surfaces, margin, release, arms: armRig(ch) });
    // every skin vertex of each hand (hand + finger bones): the real underside, fingertips included
    for (const a of Object.values(this.arms)) { a.verts = []; a.lift = 0; }
    ch.model.traverse(m => {
      if (!m.isSkinnedMesh) return;
      const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      const side = m.skeleton.bones.map(b => { const k = b.name.match(/_([LR])_(Hand|Finger)/); return k ? k[1] : null; });
      for (let i = 0; i < si.count; i++) {
        let best = 0;
        for (let k = 1; k < 4; k++) if (sw.getComponent(i, k) > sw.getComponent(i, best)) best = k;
        const s = side[si.getComponent(i, best)];
        if (s) this.arms[s].verts.push([m, i]);
      }
    });
  }
  apply(weight = 1, dt = 1 / 60) {
    if (!weight || !this.surfaces.length) return;
    for (const arm of Object.values(this.arms)) {
      let lift = 0;
      const hp = arm.hand.getWorldPosition(_v2);
      for (const m of this.surfaces) {
        const g = m.geometry.parameters, top = g.height / 2;
        _inv.copy(m.matrixWorld).invert();
        const l = _v1.copy(hp).applyMatrix4(_inv);
        if (Math.max(Math.abs(l.x) - g.width / 2, Math.abs(l.z) - g.depth / 2) > this.margin + 0.2) continue;
        if (l.y < -top - 0.2 || l.y > top + 0.25) continue;            // under the desk / well above it
        for (const [mesh, i] of arm.verts) {
          mesh.getVertexPosition(i, _v1).applyMatrix4(mesh.matrixWorld).applyMatrix4(_inv);
          if (Math.abs(_v1.x) > g.width / 2 || Math.abs(_v1.z) > g.depth / 2 || _v1.y < -top - 0.06) continue;
          lift = Math.max(lift, top + 0.004 - _v1.y);
        }
      }
      // rise at once, let go slowly (a hand sliding off an edge doesn't drop in one frame)
      arm.lift = Math.max(lift, arm.lift - this.release * dt);
      if (arm.lift <= 0.001) { arm.lift = 0; continue; }
      arm.hand.getWorldQuaternion(_hq);
      const target = arm.hand.getWorldPosition(_v3);
      target.y += arm.lift * weight;
      twoBoneIK(arm.up, arm.lo, arm.hand, target, 1);
      arm.hand.getWorldQuaternion(_r);
      rotateWorld(arm.hand, _hq.multiply(_r.invert()), 1);      // world orientation as animated
    }
  }
}
const _inv = new THREE.Matrix4(), _hq = new THREE.Quaternion();

/** Smooth value noise in [-1, 1] (cheap, deterministic). */
function noise(t, seed) {
  const i = Math.floor(t), f = t - i, h = n => { const s = Math.sin((n + seed * 57.3) * 12.9898) * 43758.5453; return (s - Math.floor(s)) * 2 - 1; };
  const u = f * f * (3 - 2 * f);
  return h(i) * (1 - u) + h(i + 1) * u;
}

/**
 * Seated computer work. `desk` = {x, z, r, keyboard: [fwd, up], mouse: [left, fwd, up]} in the
 * seat frame (origin = floor under the hip joint, r = facing). Call update(dt, active) after the
 * mixer; `active` eases the layer in/out (e.g. only while the seated idle plays).
 */
export class Typing {
  constructor(ch, desk, { lean = 0.26, seed = Math.random() * 100 } = {}) {
    Object.assign(this, { ch, desk, lean, seed, w: 0, t: 0, mouseW: 0, nextSwitch: 3, onMouse: false });
    const b = n => ch.bone(n);
    this.spine = b('Bip01 Spine1') ?? b('Bip01 Spine');
    this.head = b('Bip01 Head');
    this.arms = Object.values(armRig(ch));
    this.target = new THREE.Vector3();
  }

  // seat-frame (left, up, fwd) -> world
  _w(out, left, up, fwd) {
    const { x, z, r } = this.desk, c = Math.cos(r), s = Math.sin(r);
    return out.set(x + left * c + fwd * s, up, z - left * s + fwd * c);
  }

  update(dt, active) {
    this.w += THREE.MathUtils.clamp((active ? 1 : 0) - this.w, -dt * 2.5, dt * 1.5);
    if (this.w <= 0.001) return;
    const w = this.w * this.w * (3 - 2 * this.w);
    this.t += dt;
    // occasionally move the right hand to the mouse and back
    this.nextSwitch -= dt;
    if (this.nextSwitch <= 0) { this.onMouse = !this.onMouse; this.nextSwitch = this.onMouse ? 2 + Math.random() * 3 : 3 + Math.random() * 5; }
    this.mouseW += THREE.MathUtils.clamp((this.onMouse ? 1 : 0) - this.mouseW, -dt * 3, dt * 3);
    const r = this.desk.r;
    const left = new THREE.Vector3(Math.cos(r), 0, -Math.sin(r));
    const fwd = new THREE.Vector3(Math.sin(r), 0, Math.cos(r));
    // 1) lean forward from the waist, head compensates to keep looking at the screen
    this.ch.root.updateMatrixWorld(true);
    rotateWorld(this.spine, _r.setFromAxisAngle(left, this.lean), w);
    rotateWorld(this.head, _r.setFromAxisAngle(left, -this.lean * 0.55 + noise(this.t * 0.3, this.seed) * 0.05), w);
    // 2) hands: wrists just in front of the keys, little typing motions
    const [kf, ku] = this.desk.keyboard, [ml, mf, mu] = this.desk.mouse;
    for (const a of this.arms) {
      const side = a.s === 'L' ? 1 : -1;
      const tap = noise(this.t * 6 + side * 10, this.seed + side) * 0.012;
      this._w(this.target, side * 0.11, ku + 0.035 + Math.max(0, tap), kf - 0.07 + noise(this.t * 0.7, this.seed + side * 3) * 0.015);
      if (a.s === 'R' && this.mouseW > 0) {
        const m = this._w(new THREE.Vector3(), ml, mu + 0.04, mf - 0.06);
        this.target.lerp(m, this.mouseW * this.mouseW * (3 - 2 * this.mouseW));
      }
      // fingers forward and slightly down, thumbs toward the body's midline
      const along = fwd.clone().multiplyScalar(0.94).add(new THREE.Vector3(0, -0.34, 0)).addScaledVector(left, -side * 0.12).normalize();
      placeHand(a, this.target, along, left.clone().multiplyScalar(-side), w);
    }
  }
}
