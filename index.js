// hospital-people: package entry point. Everything an app needs, re-exported from prototypes/shared/
// (where the prototypes use it from). See docs/INTEGRATION.md.
//
//   import { setAssetBase, loadCatalog, loadTemplate, Character, CharacterDriver } from 'hospital-people';

// characters: loading, instancing, clips, materials
export { setAssetBase, assetBase, loadCatalog, loadTemplate, releaseTemplate, Character,
  DEFAULT_LOOK, applyLook, countTriangles } from './prototypes/shared/characters.js';

// moving people: driven by your code (driver) or by a route (Walker)
export { CharacterDriver } from './prototypes/shared/driver.js';
export { Walker, applySpacing, routeLine } from './prototypes/shared/locomotion.js';

// sitting / lying + the furniture it is measured against
export { P, FURNITURE, BED, canSit, bedSeat, approachPose, standUpPose, exitPose, SitRoutine,
  makeOfficeChair, makeWaitingChair, makeExamChair, makeWorkstation, makeHospitalBed, placeAt } from './prototypes/shared/seating.js';
export { CT, makeCTScanner, CTRig, makeXRayRoom, lieStop } from './prototypes/shared/imaging.js';

// patient transport and mobility aids
export { Convoy, makeWheelchair, makeStretcher, makeAmbulance } from './prototypes/shared/transport.js';
export { makeWalkingFrame, Cane, Companion } from './prototypes/shared/mobility.js';

// props, IK helpers, collision checking
export { makeClipboard, makeSurgicalCap, equipProps, PROP_TUNING } from './prototypes/shared/props.js';
export { HandGuard, Typing, armRig, placeHand, twoBoneIK, rotateWorld } from './prototypes/shared/ik.js';
export { collectColliders, BodyProbe } from './prototypes/shared/collision.js';
