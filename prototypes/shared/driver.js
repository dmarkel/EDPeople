// CharacterDriver: animate a character that YOUR code moves (an existing app with its own
// pathfinding / agent logic), instead of following a Walker route.
//
//   const d = new CharacterDriver(ch);          // ch = Character (characters.js), in the scene
//   // every frame, after your code has set ch.root.position / rotation:
//   d.update(dt);                               // picks idle / walk / walk_fast, matches feet to speed
//
//   const where = d.approachFor('chair', chairPose);   // send your agent here (x, z, facing r)...
//   await d.sit('chair', chairPose, { duration: 10 }); // ...then sit; resolves after standing up
//   await d.lie(bedPose, { duration: Infinity });     // lie on a bed; call d.standUp() later
//   await d.perform('check_chart', { duration: 6 });  // gesture in place
//
// While a routine (sit / lie) runs the driver owns the character's root: don't move it. When the
// returned promise resolves, the root stands at the exit pose (also in the resolved value) and
// your code can take over again.
//
// The driver exposes the same fields as a Walker (c, pos, yaw, v, state, stopped), so a
// Companion can walk beside it and a Convoy can be driven by it (Convoy option `route: null`).
import * as THREE from 'three';
import { Walker } from './locomotion.js';
import { approachPose, bedSeat, canSit, SitRoutine } from './seating.js';
import { Typing } from './ik.js';

const TAU = Math.PI * 2;
const wrap = a => ((a + Math.PI) % TAU + TAU) % TAU - Math.PI;

export class CharacterDriver {
  /**
   * @param {Character} character
   * @param {object} opts
   *   object3d      the Object3D your code moves (default character.root; a Convoy passes its unit)
   *   gait          'normal' | 'tired' (patients: limping walk_tired)
   *   fastThreshold m/s above which walk_fast plays (default 1.42)
   *   faceMovement  true = the driver turns the character toward where it is moving (use this if
   *                 your app only sets positions); false = your code sets rotation.y (default)
   *   turnRate      rad/s for faceMovement (default 6)
   *   walkAbove / idleBelow  m/s hysteresis between idle and walking (default 0.15 / 0.07)
   *   speedWindow   seconds of movement the speed is measured over (default 0.3): copes with apps
   *                 that update positions less often than they render (e.g. 10 Hz server ticks)
   *   teleport      a jump longer than this (m) in one update is a teleport, not walking (default 1)
   *   idleClip      clip played when standing still (default 'idle')
   *   alignRate     rad/s for turning on the spot into a seat's approach pose (default 1.8)
   */
  constructor(character, opts = {}) {
    this.c = character;
    this.obj = opts.object3d ?? character.root;
    this.opts = Object.assign({ gait: 'normal', fastThreshold: 1.42, faceMovement: false, turnRate: 6,
      walkAbove: 0.15, idleBelow: 0.07, idleClip: 'idle', walkClip: 'walk', speedWindow: 0.3, teleport: 1, alignRate: 1.8 }, opts);
    this.samples = [];         // [time, x, z] over the last speedWindow seconds
    this.time = 0;
    this.pos = new THREE.Vector2(this.obj.position.x, this.obj.position.z);
    this.yaw = this.obj.rotation.y;
    this.v = 0;                // smoothed ground speed, m/s
    this.state = 'moving';     // 'moving' (free; includes standing still) | 'dwell' (gesture) | 'sitting'
    this.walkChoice = null;
    this.walking = false;
    this.routine = null;       // SitRoutine while sitting / lying
    this.gesture = null;
    this.c?.play(this.opts.idleClip, 0);
  }

  get stopped() { return this.state !== 'moving' || !this.walking; }
  /** 'free' | 'gesture' | 'down' (sitting / lying down) | 'sit' (held pose) | 'up' (getting up) */
  /** 'free' | 'gesture' | 'align' (turning into place) | 'down' | 'sit' (held) | 'up' */
  get phase() { return this.routine ? this.routine.phase : this.gesture ? 'gesture' : 'free'; }
  get busy() { return !!this.routine; }

  /** Can this character do `kind` ('desk' | 'chair' | 'bed')? Staff can't lie; patients/visitors can. */
  can(kind) { return canSit(this.c, kind); }

  /**
   * Where the character must stand (root position, facing r) to start sitting on / lying on the
   * furniture placed at `place` {x, z, r} (the same pose you gave placeAt()). Walk your agent
   * there and face r; sit()/lie() snap the last few cm.
   */
  approachFor(kind, place) { return approachPose(this.c, this._seat(kind, place), kind); }

  /**
   * Sit at a desk / on a chair (kind 'desk' | 'chair') or lie on a bed / table (kind 'bed').
   * @param place  furniture pose {x, z, r} (as passed to placeAt)
   * The character first turns on the spot to face the approach heading (phase 'align', ~1 s for a
   * half turn; align: false skips it), then sits.
   * @param opts   duration (s held; Infinity = until standUp()), furniture (the workstation group, for
   *               desks: moves its chair, keeps hands on the top), rig (e.g. new CTRig(scanner)),
   *               seatedStart (start already seated / lying), onPhase(phase) callback,
   *               typing (desks: hands type on the workstation's keyboard / mouse; default true)
   * @returns Promise<{x, z, r} | null> exit pose once standing again; null if cancelled (another
   *          sit()/lie() or dispose()); rejects only if the character can't do `kind`
   */
  sit(kind, place, opts = {}) {
    if (!this.can(kind)) return Promise.reject(new Error(`${this.c.entry.id ?? 'character'} has no '${kind}' clips`));
    this._endRoutine();
    this._endGesture(false);
    const seat = this._seat(kind, place);
    const a = approachPose(this.c, seat, kind);
    // the routine runs on the character root: if your code moves a parent object (Convoy unit),
    // sit with a character that is a direct child of the scene
    this.state = 'sitting';
    this.onPhase = opts.onPhase ?? null;
    this._lastPhase = null;
    const start = () => {
      const r = this.c.root;
      r.position.set(a.x, r.position.y, a.z); r.rotation.y = a.r;
      this.routine = new SitRoutine(this.c, kind, { duration: opts.duration ?? 8, seat, seatedStart: !!opts.seatedStart,
        furniture: opts.furniture ?? null, rig: opts.rig ?? null });
      const desk = kind === 'desk' && opts.typing !== false ? opts.furniture?.userData.desk : null;
      this.typing = desk ? new Typing(this.c, { ...seat, ...desk }, { lean: opts.lean ?? 0.26 }) : null;
    };
    // Turn on the spot into the approach pose first (and slide the last few cm), like a Walker
    // does: people walk up facing the furniture and turn round to sit. seatedStart: no turn.
    this.routine = { align: true, a, start, phase: 'align', done: false };
    if (opts.seatedStart || opts.align === false) this._startRoutine();
    else this.c.play(this.opts.idleClip, 0.3).timeScale = 1;
    return new Promise((resolve, reject) => { this._resolve = resolve; this._reject = reject; });
  }

  /** Lie on a hospital bed / exam table / CT or X-ray table placed at `place`. Patients/visitors only. */
  lie(place, opts = {}) { return this.sit('bed', place, opts); }

  /** End a held sit/lie now (a CT rig first brings the patient out). No-op when not seated. */
  standUp() {
    const R = this.routine;
    if (!R) return;
    if (R.align) { this._endRoutine(); return; }          // hadn't sat down yet: just stay standing
    if (R.phase === 'sit') R.standUp(); else R.duration = 0;
  }

  /**
   * Play a clip in place (check_chart, look_around, any clip). Loops for `duration` seconds
   * (default: one play-through). Cancelled (resolves false) if your code moves the character.
   */
  perform(clip, { duration = null, fade = 0.4 } = {}) {
    if (!this.c.actions[clip]) return Promise.reject(new Error(`no clip '${clip}'`));
    if (this.routine) return Promise.reject(new Error('busy sitting/lying: standUp() first'));
    this._endGesture(false);
    const a = this.c.play(clip, fade);
    a.timeScale = 1;
    this.gesture = { clip, left: duration ?? a.getClip().duration, x: this.obj.position.x, z: this.obj.position.z };
    this.state = 'dwell';
    return new Promise(resolve => { this.gesture.resolve = resolve; });
  }

  /** Call every frame (after your code moved the object for this frame). */
  update(dt) {
    if (this.routine) return this._updateRoutine(dt);
    const o = this.opts, obj = this.obj;
    const dx = obj.position.x - this.pos.x, dz = obj.position.z - this.pos.y;
    const d = Math.hypot(dx, dz), teleported = d > o.teleport;
    // ground speed = distance over the last speedWindow seconds (smooth even with sparse updates)
    this.time += dt;
    const S = this.samples;
    if (teleported) S.length = 0;
    S.push([this.time, obj.position.x, obj.position.z]);
    while (S.length > 2 && this.time - S[1][0] >= o.speedWindow) S.shift();
    const span = this.time - S[0][0];
    const vNow = span > 1e-3 ? Math.hypot(obj.position.x - S[0][1], obj.position.z - S[0][2]) / span : 0;
    this.v += (vNow - this.v) * Math.min(1, dt * 12);
    if (o.faceMovement && d > 1e-4 && !teleported) {
      const want = Math.atan2(dx, dz);
      this.yaw += THREE.MathUtils.clamp(wrap(want - this.yaw), -o.turnRate * dt, o.turnRate * dt);
      obj.rotation.y = this.yaw;
    } else this.yaw = obj.rotation.y;
    this.pos.set(obj.position.x, obj.position.z);

    if (this.gesture) {
      const g = this.gesture;
      if (Math.hypot(obj.position.x - g.x, obj.position.z - g.z) > 0.1) this._endGesture(false);   // moved: cancel
      else {
        this.gesture.left -= dt;
        if (this.gesture.left <= 0) this._endGesture(true);
      }
    }
    if (!this.gesture && this.c) {
      if (this.walking ? this.v < o.idleBelow : this.v > o.walkAbove) this.walking = !this.walking;
      if (!this.walking) {
        this.c.play(o.idleClip, 0.35).timeScale = 1;
        this.walkChoice = null;
      } else {
        const clip = Walker.prototype.walkClipFor.call(this, this.v);
        const a = this.c.play(clip, 0.3);
        a.timeScale = THREE.MathUtils.clamp(this.v / (this.c.clipInfo(clip).speed_mps || 1.2), 0.35, 1.6);
      }
    }
    this.c?.update(dt);
  }

  dispose() { this._endRoutine(); this._endGesture(false); }

  // ---- internals
  _seat(kind, place) { return kind === 'bed' ? bedSeat(place) : place; }

  _startRoutine() { const al = this.routine; this.routine = null; al.start(); }

  _updateRoutine(dt) {
    if (this.routine.align) {
      const { a } = this.routine, r = this.c.root, rate = this.opts.alignRate;
      const err = wrap(a.r - r.rotation.y);
      r.rotation.y += THREE.MathUtils.clamp(err, -rate * dt, rate * dt);
      const k = Math.min(1, dt * 5);
      r.position.x += (a.x - r.position.x) * k; r.position.z += (a.z - r.position.z) * k;
      if (this._lastPhase !== 'align') { this._lastPhase = 'align'; this.onPhase?.('align'); }
      if (Math.abs(err) < 0.03) this._startRoutine();
      this.c.update(dt);
      return;
    }
    const R = this.routine;
    R.update(dt);
    if (this.typing && !R.done) {        // after the mixer: arms to keyboard/mouse, palms kept on the top
      this.typing.update(dt, R.phase === 'sit' && R.t > 0.4);
      R.guard?.apply(1, dt);
    }
    const ph = R.phase;
    if (ph !== this._lastPhase) { this._lastPhase = ph; this.onPhase?.(ph); }
    if (R.done) {
      const e = R.exit;
      this.routine = null; this.typing = null;
      this.state = 'moving';
      this.walking = false; this.v = 0; this.samples.length = 0;
      this.pos.set(e.x, e.z); this.yaw = e.r;
      this.obj === this.c.root || (this.obj.position.set(e.x, this.obj.position.y, e.z), this.obj.rotation.y = e.r);
      const res = this._resolve; this._resolve = this._reject = null;
      res?.(e);
    }
  }

  _endRoutine() {
    if (!this.routine) return;
    this.routine = null; this.typing = null; this.state = 'moving';
    const res = this._resolve; this._resolve = this._reject = null;
    res?.(null);                 // cancelled (replaced / disposed): resolves null, never throws
  }

  _endGesture(finished) {
    if (!this.gesture) return;
    const g = this.gesture; this.gesture = null;
    if (this.state === 'dwell') this.state = 'moving';
    g.resolve?.(finished);
  }
}
