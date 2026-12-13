// Route-following locomotion for one character.
// Rules it follows (see docs/RULES.md "Locomotion"):
//  * Clips are IN-PLACE; this code moves the character.
//  * Playback speed = ground speed / clip's natural speed (catalog speed_mps) => no foot sliding.
//  * Above `fastThreshold` m/s it switches to walk_fast (phase-matched cross-fade).
//  * Slows for sharp turns and before stops, so turns look like arcs, not pivots.
//  * Sit stops ({sit: 'desk'|'chair', seat: {x, z, r}, dwellTime}) walk to the seat's approach
//    pose, turn into it, then play sit_down -> sit_idle -> stand_up (see seating.js).
import * as THREE from 'three';
import { approachPose, exitPose, canSit, SitRoutine } from './seating.js';

const TAU = Math.PI * 2;
const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;

export class Walker {
  /**
   * @param {object} character  Character from characters.js (or null for a "dumb" proxy)
   * @param {Array}  route      [{x, z, dwell?: clipName, dwellTime?: s, face?: [x, z]}
   *                             | {sit: 'desk'|'chair'|'bed', seat: {x, z, r}, dwellTime?: s,
   *                                furniture?: workstation (chair + hand surfaces), rig?: {update()}}]
   * @param {object} opts       {speed, fastThreshold, turnRate, accel, walkClip, object3d,
   *                             gait: 'normal' | 'tired' (limping walk_tired, patients only)}
   */
  constructor(character, route, opts = {}) {
    this.c = character;
    this.obj = opts.object3d ?? character.root;
    this.route = Walker.expandRoute(character, route);
    this.opts = Object.assign({ speed: 1.2, fastThreshold: 1.42, turnRate: 3.2, accel: 1.6, walkClip: 'walk' }, opts);
    this.i = 1 % this.route.length;
    this.pos = new THREE.Vector2(this.route[0].x, this.route[0].z);
    const n = this.route[this.i];
    this.yaw = Math.atan2(n.x - this.pos.x, n.z - this.pos.y);
    this.v = 0;
    this.state = 'moving';
    this.timer = 0;
    this.paused = false;
    this.brake = 1;          // 0..1, set by group logic (e.g. someone close ahead)
    this.walkChoice = null;  // current walk clip (sticky, to avoid flicker)
    this.sync();
    this.c?.play('idle', 0);
  }

  get target() { return this.route[this.i]; }
  get stopped() { return this.state !== 'moving'; }

  /**
   * Sit stops -> [lead-in, approach point, lead-out]. Lead-in/out keep people clear of furniture
   * and of neighbours' chairs and knees:
   *   desk: come in diagonally from behind-right (the clip walks in from the sitter's right with
   *         the chair pulled out), leave back-left.
   *   chair / bed: come straight at the seat from the front, turn on the spot, sit; leave
   *         straight forward.
   */
  static expandRoute(ch, route) {
    const out = [];
    for (const p of route) {
      if (!p.sit) { out.push(p); continue; }
      if (!canSit(ch, p.sit)) {          // proxies / characters without these clips: just stop there
        out.push({ x: p.seat.x, z: p.seat.z, dwell: 'idle', dwellTime: p.dwellTime });
        continue;
      }
      const a = approachPose(ch, p.seat, p.sit), e = exitPose(ch, p.seat, p.sit);
      const fa = [Math.sin(a.r), Math.cos(a.r)], fs = [Math.sin(p.seat.r), Math.cos(p.seat.r)], fe = [Math.sin(e.r), Math.cos(e.r)];
      if (p.sit === 'desk') {
        out.push({ x: a.x - fa[0] * 0.55 - fs[0] * 0.55, z: a.z - fa[1] * 0.55 - fs[1] * 0.55 },
          { ...p, x: a.x, z: a.z, approach: a },
          { x: e.x + fe[0] * 0.5 - fs[0] * 0.8, z: e.z + fe[1] * 0.5 - fs[1] * 0.8 });
      } else {
        const lead = p.leadIn ?? 0.85;
        out.push({ x: a.x + fa[0] * lead, z: a.z + fa[1] * lead },
          { ...p, x: a.x, z: a.z, approach: a },
          { x: e.x + fe[0] * 0.8, z: e.z + fe[1] * 0.8 });
      }
    }
    return out;
  }

  sync() {
    this.obj.position.set(this.pos.x, 0, this.pos.y);
    this.obj.rotation.y = this.yaw;
  }

  // Pick the walk whose natural speed is closest to `speed` (ratio-wise), so playback stays
  // near x1. walk_fast only above fastThreshold. Sticky: switch only if clearly better.
  walkClipFor(speed) {
    if (!this.c) return this.opts.walkClip;
    if (this.opts.gait === 'tired' && this.c.actions.walk_tired) return 'walk_tired';
    if (speed > this.opts.fastThreshold) return 'walk_fast';
    // walk_slow exists for patients/visitors (patient clip sets) and wins at low speeds
    const cands = ['walk', 'walk_alt', 'walk_slow'].filter(n => this.c.actions[n]);
    const cost = n => Math.abs(Math.log(Math.max(speed, 0.3) / (this.c.clipInfo(n).speed_mps || 1.2)));
    let best = cands.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    const cur = this.walkChoice;
    if (cur && cur !== best && cands.includes(cur) && cost(cur) - cost(best) < 0.08) best = cur;
    this.walkChoice = best;
    return best;
  }

  update(dt) {
    if (this.paused) { this.c?.update(dt * 0); return; }
    const o = this.opts;
    if (this.state === 'align') {                     // turn on the spot into the approach pose
      const a = this.target.approach;
      const err = wrap(a.r - this.yaw);
      this.yaw += THREE.MathUtils.clamp(err, -o.turnRate * dt * 0.55, o.turnRate * dt * 0.55);
      const k = Math.min(1, dt * 5);
      this.pos.x += (a.x - this.pos.x) * k; this.pos.y += (a.z - this.pos.y) * k;
      if (Math.abs(err) < 0.03) {
        this.pos.set(a.x, a.z); this.yaw = a.r;
        this.sync();
        const t = this.target;
        this.sit = new SitRoutine(this.c, t.sit, { duration: t.dwellTime ?? 8, seat: t.seat, furniture: t.furniture, chair: t.chair ?? t.furniture?.userData.chair, surfaces: t.surfaces ?? t.furniture?.userData.surfaces, rig: t.rig });
        this.state = 'sitting';
      } else this.sync();
      this.c.update(dt);
      return;
    }
    if (this.state === 'sitting') {
      this.sit.update(dt);                            // root stays put; the clips move the body
      if (this.sit.done) {
        const e = this.sit.exit;
        this.pos.set(e.x, e.z); this.yaw = e.r; this.v = 0.3;
        this.sit = null;
        this.i = (this.i + 1) % this.route.length;
        this.state = 'moving';
        this.sync();
      }
      return;
    }
    if (this.state === 'dwell') {
      const t = this.target;
      if (t.face) {
        const want = Math.atan2(t.face[0] - this.pos.x, t.face[1] - this.pos.y);
        this.yaw += THREE.MathUtils.clamp(wrap(want - this.yaw), -o.turnRate * dt * 0.6, o.turnRate * dt * 0.6);
      }
      this.timer -= dt;
      if (this.timer <= 0) {
        this.i = (this.i + 1) % this.route.length;
        this.state = 'moving';
      }
      this.sync();
      this.c?.update(dt);
      return;
    }

    const t = this.target;
    const dx = t.x - this.pos.x, dz = t.z - this.pos.y;
    const dist = Math.hypot(dx, dz);
    const want = Math.atan2(dx, dz);
    const err = wrap(want - this.yaw);
    this.yaw += THREE.MathUtils.clamp(err, -o.turnRate * dt, o.turnRate * dt);

    // speed planning: slow for turns and for an upcoming stop
    const turnFactor = THREE.MathUtils.clamp(1 - Math.abs(err) / (Math.PI * 0.7), 0.3, 1);
    const stopFactor = (t.dwell || t.sit) ? THREE.MathUtils.clamp(dist / 0.9, 0.45, 1) : 1;
    const vWant = o.speed * turnFactor * stopFactor * this.brake;
    const dv = vWant - this.v;
    this.v += THREE.MathUtils.clamp(dv, -o.accel * 1.5 * dt, o.accel * dt);

    const step = this.v * dt;
    this.pos.x += Math.sin(this.yaw) * step;
    this.pos.y += Math.cos(this.yaw) * step;

    const arriveR = (t.dwell || t.sit) ? 0.12 : 0.35;
    if (dist < arriveR || (dist < 0.8 && Math.abs(err) > Math.PI * 0.6 && !t.dwell && !t.sit)) {
      if (t.sit) {
        this.state = 'align';
        this.v = 0;
        this.c.play('idle', 0.3).timeScale = 1;
      } else if (t.dwell) {
        this.state = 'dwell';
        this.timer = t.dwellTime ?? 5;
        this.v = 0;
        this.c?.play(t.dwell, 0.45);
        this.c && (this.c.current.timeScale = 1);
      } else {
        this.i = (this.i + 1) % this.route.length;
      }
    } else if (this.c && this.v < 0.12 && vWant < 0.12) {
      this.c.play('idle', 0.35);       // held up by someone ahead: stand, don't moonwalk
      this.walkChoice = null;
    } else if (this.c) {
      // choose the clip from the cruising speed, not the momentary one (no switching while braking)
      const clip = this.walkClipFor(Math.max(this.v, o.speed * 0.8));
      const a = this.c.play(clip, 0.3);
      const natural = this.c.clipInfo(clip).speed_mps || 1.2;
      // match feet to ground; clamp so very slow starts still read as walking
      a.timeScale = THREE.MathUtils.clamp(this.v / natural, 0.35, 1.5);
    }
    this.sync();
    this.c?.update(dt);
  }
}

/**
 * Simple queueing for a group of walkers sharing a corridor: if someone is close ahead and
 * heading the same way, slow down (no walking through people). Opposite directions are assumed
 * to use separate lanes. Call once per frame before updating the walkers.
 */
export function applySpacing(walkers, { gap = 1.2, width = 0.5 } = {}) {
  for (const w of walkers) {
    let brake = 1;
    if (!w.stopped) {
      const fx = Math.sin(w.yaw), fz = Math.cos(w.yaw);
      for (const o of walkers) {
        if (o === w) continue;
        const dx = o.pos.x - w.pos.x, dz = o.pos.y - w.pos.y;
        const along = dx * fx + dz * fz;                 // distance ahead of me
        const side = Math.abs(dx * fz - dz * fx);        // distance off my line
        if (along <= 0 || along > gap || side > width) continue;   // not in my path
        const oncoming = Math.cos(o.yaw - w.yaw) < -0.3 && !o.stopped;
        if (oncoming) continue;                          // lanes keep opposite flows apart
        brake = Math.min(brake, THREE.MathUtils.clamp((along - 0.55) / (gap - 0.55), 0, 1));
      }
    }
    w.brake = brake;
  }
}

// Draws the route on the floor (debug / adjustment aid).
export function routeLine(route, color = 0x2a9d8f) {
  const pts = route.map(p => new THREE.Vector3(p.x, 0.012, p.z));
  pts.push(pts[0].clone());
  const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineDashedMaterial({ color, dashSize: 0.18, gapSize: 0.12 }));
  line.computeLineDistances();
  const g = new THREE.Group();
  g.add(line);
  for (const p of route) {
    if (!p.dwell && !p.sit) continue;
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.18, 0.24, 32),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.8 }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(p.x, 0.013, p.z);
    g.add(ring);
  }
  return g;
}
