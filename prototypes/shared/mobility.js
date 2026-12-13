// Mobility aids and companions for patients.
//  * makeWalkingFrame({style: 'rollator' | 'frame'}): pushed like a tiny vehicle with a Convoy
//    (no rider): hands IK-locked on the grips, wheels roll. 'frame' = front-wheeled walker whose
//    back legs glide (that is how they are used in hospitals); 'rollator' = 4 wheels + seat.
//  * Cane: a cane in one hand whose tip plants on the floor in step with the OPPOSITE foot (the
//    normal way to walk with a cane); the arm follows by IK. Leans against the chair when seated.
//  * Companion: someone walking beside a leader (caretaker, family) in step, at a fixed offset.
import * as THREE from 'three';
import { armRig, placeHand } from './ik.js';

const M = {
  alu: new THREE.MeshStandardMaterial({ color: 0xc3c9ce, roughness: 0.3, metalness: 0.8 }),
  blue: new THREE.MeshStandardMaterial({ color: 0x2f5f8f, roughness: 0.4, metalness: 0.5 }),
  grip: new THREE.MeshStandardMaterial({ color: 0x202326, roughness: 0.8 }),
  tyre: new THREE.MeshStandardMaterial({ color: 0x18191b, roughness: 0.85 }),
  cane: new THREE.MeshStandardMaterial({ color: 0x5a3a22, roughness: 0.5 }),
  caneMetal: new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.3, metalness: 0.8 }),
};
function rodBetween(g, a, b, r, m) {
  const d = new THREE.Vector3().subVectors(b, a);
  const o = new THREE.Mesh(new THREE.CylinderGeometry(r, r, d.length(), 8), m);
  o.position.copy(a).addScaledVector(d, 0.5);
  o.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
  o.castShadow = true; g.add(o); return o;
}
function smallWheel(g, x, z, r = 0.07) {
  const w = new THREE.Mesh(new THREE.CylinderGeometry(r, r, 0.03, 16), M.tyre);
  w.geometry.rotateZ(Math.PI / 2);
  const wg = new THREE.Group(); wg.position.set(x, r, z); wg.add(w); g.add(wg);
  wg.userData.radius = r; return wg;
}

/** Walker / rollator. Origin = floor under the middle of the frame; +Z = forward. */
export function makeWalkingFrame({ style = 'frame' } = {}) {
  const g = new THREE.Group(), V = (x, y, z) => new THREE.Vector3(x, y, z), wheels = [];
  const H = 0.86, hw = style === 'rollator' ? 0.27 : 0.26, back = -0.22, front = 0.24;
  const m = style === 'rollator' ? M.blue : M.alu;
  for (const s of [-1, 1]) {
    const x = s * hw;
    rodBetween(g, V(x, 0.02, back), V(x, H, back + 0.04), 0.012, m);                  // back leg
    rodBetween(g, V(x, style === 'rollator' ? 0.12 : 0.07, front), V(x, H - 0.05, back + 0.08), 0.012, m);   // front leg
    rodBetween(g, V(x, H, back + 0.04), V(x, H, back - 0.1), 0.017, M.grip);           // grip (points back)
    rodBetween(g, V(x, 0.32, back + 0.01), V(x, 0.36, front - 0.03), 0.01, m);         // side brace
    wheels.push(smallWheel(g, x, front + 0.01, style === 'rollator' ? 0.1 : 0.065));
    if (style === 'rollator') wheels.push(smallWheel(g, x, back, 0.1));
    else { const glide = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), M.grip); glide.position.set(x, 0.02, back); g.add(glide); }
  }
  rodBetween(g, V(-hw, H - 0.12, back + 0.06), V(hw, H - 0.12, back + 0.06), 0.011, m); // cross bar
  if (style === 'rollator') {
    const seat = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 - 0.04, 0.03, 0.26), M.grip);
    seat.position.set(0, 0.56, 0.0); seat.castShadow = true; g.add(seat);
    const basket = new THREE.Mesh(new THREE.BoxGeometry(hw * 2 - 0.1, 0.14, 0.22), new THREE.MeshStandardMaterial({ color: 0x3a3f44, roughness: 0.9, wireframe: true }));
    basket.position.set(0, 0.36, 0.05); g.add(basket);
  }
  g.userData = {
    wheels, kind: 'walker', length: front - back + 0.1,
    grips: { L: V(hw, H + 0.01, back - 0.05), R: V(-hw, H + 0.01, back - 0.05) },
    handAlong: [0.35, -0.94],   // fingers mostly down around a horizontal grip
  };
  return g;
}

const _v = new THREE.Vector3(), _f = new THREE.Vector3();

/**
 * Cane in one hand. Call update() every frame AFTER the character's mixer update.
 * The tip follows the opposite foot (planted while that foot is planted), offset to the cane
 * side; the hand holds the top. `standing()` decides whether it is used for walking.
 */
export class Cane {
  constructor(scene, ch, { side = 'R', length = null } = {}) {
    Object.assign(this, { ch, side });
    this.arm = armRig(ch)[side];
    this.foot = ch.bone(`Bip01 ${side === 'R' ? 'L' : 'R'} Foot`);
    const h = ch.entry.height_m ?? 1.75;
    this.length = length ?? h * 0.49;                      // wrist-crease height, ~0.85 m
    this.obj = new THREE.Group();
    this.shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 1, 8), M.cane);
    this.shaft.castShadow = true;
    this.handle = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.13, 8), M.cane);
    this.tip = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.04, 8), M.grip);
    this.obj.add(this.shaft, this.handle, this.tip);
    scene.add(this.obj);
    this.tipPos = null; this.lean = null;
  }

  /** place the cane from tip (floor) to top (world) */
  _draw(tip, top, fwd) {
    const d = _v.subVectors(top, tip), len = d.length();
    this.shaft.scale.y = len;
    this.shaft.position.copy(tip).addScaledVector(d, 0.5);
    this.shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize());
    this.tip.position.copy(tip).y += 0.02;
    this.handle.position.copy(top).addScaledVector(fwd, 0.045);
    this.handle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), fwd);
  }

  update(standing = true) {
    const root = this.ch.root;
    root.updateMatrixWorld(true);
    const yaw = root.getWorldQuaternion(new THREE.Quaternion());
    const fwd = new THREE.Vector3(0, 0, 1).applyQuaternion(yaw).setY(0).normalize();
    const left = new THREE.Vector3(1, 0, 0).applyQuaternion(yaw).setY(0).normalize();
    const out = left.clone().multiplyScalar(this.side === 'L' ? 1 : -1);    // toward the cane side
    if (!standing) {
      // seated: cane leans against the seat on the cane side, where it was last planted
      if (!this.lean) {
        const p = this.ch.bone('Bip01 Pelvis').getWorldPosition(new THREE.Vector3());
        const tip = p.clone().addScaledVector(out, 0.42).addScaledVector(fwd, 0.25); tip.y = 0;
        this.lean = { tip, top: tip.clone().addScaledVector(out, -0.12).setY(this.length * 0.98) };
      }
      this._draw(this.lean.tip, this.lean.top, fwd);
      return;
    }
    this.lean = null;
    // tip: opposite foot's position, pushed out to the cane side and a little forward
    const foot = this.foot.getWorldPosition(_f);
    const lift = Math.max(0, foot.y - 0.1) * 0.9;
    const pelvis = this.ch.bone('Bip01 Pelvis').getWorldPosition(new THREE.Vector3());
    const tip = foot.clone().addScaledVector(out, 0.22).addScaledVector(fwd, 0.06);
    // keep the tip at a sensible distance to the side of the body line
    const side = new THREE.Vector3().subVectors(tip, pelvis).dot(out);
    tip.addScaledVector(out, THREE.MathUtils.clamp(0.3 - side, -0.1, 0.1));
    tip.y = lift;
    const top = tip.clone().addScaledVector(out, -0.06).addScaledVector(fwd, -0.03); top.y = lift + this.length;
    this._draw(tip, top, fwd);
    // hand on the handle: wrist just above it, fingers forward-down, thumb forward
    const wrist = top.clone().addScaledVector(fwd, 0.03); wrist.y += 0.05;
    const along = fwd.clone().multiplyScalar(0.55).add(new THREE.Vector3(0, -0.8, 0)).addScaledVector(out, -0.2).normalize();
    placeHand(this.arm, wrist, along, fwd);
  }

  dispose() { this.obj.removeFromParent(); }
}

/**
 * Someone walking beside a leader (a Walker) at `offset` = {x: + left / - right, z: + ahead}
 * in the leader's frame, in step (same clip, same playback speed).
 */
export class Companion {
  constructor(ch, leader, { x = 0.75, z = 0.0 } = {}) {
    Object.assign(this, { ch, leader, x, z });
    ch.play('idle', 0);
  }
  update(dt) {
    const L = this.leader, c = Math.cos(L.yaw), s = Math.sin(L.yaw);
    this.ch.root.position.set(L.pos.x + this.x * c + this.z * s, 0, L.pos.y - this.x * s + this.z * c);
    this.ch.root.rotation.y = L.yaw;
    const lc = L.c.current, name = lc?.getClip().name ?? 'idle';
    // sit stops etc. belong to the leader; the companion just waits standing
    const mine = L.state === 'moving' || L.state === 'dwell' ? (this.ch.actions[name] ? name : 'idle') : 'idle';
    const a = this.ch.play(mine, 0.35);
    a.timeScale = mine === name ? lc.timeScale : 1;
    this.ch.update(dt);
  }
}
