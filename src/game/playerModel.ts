import * as THREE from 'three';
import { createJerseyTexture } from './textures';
import { getPlayerVisualProfile } from './playerAppearance.mjs';

// Shared low-poly primitives keep the larger player count in Local Versus cheap.
// Materials and jersey canvases remain per player because their colors/numbers differ.
const SHARED = {
  sphere: new THREE.SphereGeometry(1, 12, 8),
  detailSphere: new THREE.SphereGeometry(1, 8, 6),
  torso: new THREE.CylinderGeometry(0.82, 0.64, 1, 12),
  cylinder: new THREE.CylinderGeometry(1, 1, 1, 8),
  leg: new THREE.CylinderGeometry(1, 0.82, 1, 9),
  boot: new THREE.BoxGeometry(1, 1, 1),
  sole: new THREE.BoxGeometry(1, 1, 1),
};

export interface PlayerRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Mesh;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
  leftForearmPivot: THREE.Group;
  rightForearmPivot: THREE.Group;
  selectionRing: THREE.Mesh;
  chargeArc: THREE.Mesh;
  shadow: THREE.Mesh;
  nameSprite?: THREE.Sprite;
  dispose: () => void;
}

export interface PlayerRigOptions {
  primaryHex: string;
  secondaryHex: string;
  skinTone: string;
  hairColor: string;
  bootColor: string;
  jerseyNumber: number;
  isUserHero?: boolean;
  isKeeper?: boolean;
  contactShadowTex: THREE.Texture;
  playerId?: string;
  attributes?: { strength?: number; pace?: number };
  detailLevel?: 'high' | 'balanced' | 'low';
}

export function createPlayerRig(opts: PlayerRigOptions): PlayerRig {
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const root = new THREE.Group();
  const body = new THREE.Group();
  root.add(body);
  const visual = getPlayerVisualProfile(opts.playerId, opts.attributes);
  body.scale.y = visual.height;

  const skinMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.skinTone,
      roughness: 0.78,
      metalness: 0,
    }),
  );

  const hairMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.hairColor,
      roughness: 0.85,
      metalness: 0.05,
    }),
  );

  const jerseyTex = track(
    createJerseyTexture(opts.primaryHex, opts.secondaryHex, opts.jerseyNumber),
  );
  const jerseyMat = track(
    new THREE.MeshStandardMaterial({
      map: jerseyTex,
      roughness: 0.72,
      metalness: 0.05,
    }),
  );

  const shortsMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.secondaryHex,
      roughness: 0.78,
      metalness: 0.04,
    }),
  );

  const sockMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.primaryHex,
      roughness: 0.82,
      metalness: 0.02,
    }),
  );

  const bootMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.bootColor,
      roughness: 0.48,
      metalness: 0.08,
    }),
  );

  const gloveMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f5f5f5',
      roughness: 0.65,
      metalness: 0.1,
    }),
  );

  // Soft grounded contact shadow
  const shadowGeo = track(new THREE.PlaneGeometry(1.15, 1.15));
  const shadowMat = track(
    new THREE.MeshBasicMaterial({
      map: opts.contactShadowTex,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
    }),
  );
  const shadow = new THREE.Mesh(shadowGeo, shadowMat);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.02;
  root.add(shadow);

  // Selection ring (active controlled player)
  const ringGeo = track(new THREE.RingGeometry(0.56, 0.72, 32));
  const ringMat = track(
    new THREE.MeshBasicMaterial({
      color: opts.isUserHero ? '#f2b72c' : '#ffe08a',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const selectionRing = new THREE.Mesh(ringGeo, ringMat);
  selectionRing.rotation.x = -Math.PI / 2;
  selectionRing.position.y = 0.035;
  root.add(selectionRing);

  // Shot power / skill arc under boots
  const arcGeo = track(new THREE.RingGeometry(0.76, 0.92, 24, 1, -Math.PI * 0.4, Math.PI * 0.8));
  const arcMat = track(
    new THREE.MeshBasicMaterial({
      color: '#ff6b35',
      transparent: true,
      opacity: 0,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  const chargeArc = new THREE.Mesh(arcGeo, arcMat);
  chargeArc.rotation.x = -Math.PI / 2;
  chargeArc.position.y = 0.04;
  root.add(chargeArc);

  // Torso (tapered athletic chest)
  const torso = new THREE.Mesh(SHARED.torso, jerseyMat);
  torso.scale.set(0.39 * visual.shoulder, 0.78, 0.23);
  torso.position.y = 1.13;
  torso.castShadow = true;
  torso.receiveShadow = true;
  body.add(torso);

  // Shorts pelvis
  const pelvis = new THREE.Mesh(SHARED.cylinder, shortsMat);
  pelvis.scale.set(0.22, 0.23, 0.17);
  pelvis.position.y = 0.76;
  pelvis.castShadow = true;
  body.add(pelvis);

  // Neck
  const neck = new THREE.Mesh(SHARED.cylinder, skinMat);
  neck.scale.set(0.075, 0.12, 0.075);
  neck.position.y = 1.48;
  body.add(neck);

  // Head
  const head = new THREE.Mesh(SHARED.sphere, skinMat);
  const faceWidth = visual.face === 0 ? 0.164 : visual.face === 1 ? 0.15 : 0.17;
  head.scale.set(faceWidth, 0.19, 0.15);
  head.position.y = 1.66;
  head.castShadow = true;
  body.add(head);

  // Small jaw/chin, nose and ears add a readable human profile without textures.
  const jaw = new THREE.Mesh(SHARED.detailSphere, skinMat);
  jaw.scale.set(faceWidth * 0.78, 0.074, 0.116);
  jaw.position.set(0, 1.57, 0.035);
  body.add(jaw);
  const nose = new THREE.Mesh(SHARED.detailSphere, skinMat);
  nose.scale.set(0.027, 0.045, 0.055);
  nose.position.set(0, 1.65, 0.151);
  body.add(nose);
  const earGeo = SHARED.detailSphere;
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.scale.set(0.032, 0.052, 0.025);
    ear.position.set(side * (faceWidth * 0.96), 1.66, 0);
    body.add(ear);
  }

  if (opts.detailLevel !== 'low') {
    const featureMat = track(new THREE.MeshStandardMaterial({ color: '#211a18', roughness: 0.9 }));
    const mouthMat = track(new THREE.MeshStandardMaterial({ color: '#653d37', roughness: 0.9 }));
    const eyeScale = visual.face === 1 ? 0.84 : 1;
    for (const side of [-1, 1]) {
      const eye = new THREE.Mesh(SHARED.detailSphere, featureMat);
      eye.scale.set(0.018 * eyeScale, 0.012, 0.012);
      eye.position.set(side * 0.052 * eyeScale, 1.677, 0.137);
      body.add(eye);
      const brow = new THREE.Mesh(SHARED.detailSphere, hairMat);
      brow.scale.set(0.031 * eyeScale, 0.009, 0.012);
      brow.position.set(side * 0.052 * eyeScale, 1.698, 0.132);
      body.add(brow);
    }
    const mouth = new THREE.Mesh(SHARED.detailSphere, mouthMat);
    mouth.scale.set(0.032, 0.007, 0.009);
    mouth.position.set(0, 1.606, 0.139);
    body.add(mouth);
  }

  // Hair cap
  if (visual.hairstyle !== 5) {
    const hair = new THREE.Mesh(SHARED.sphere, hairMat);
    hair.scale.set(visual.hairstyle === 2 || visual.hairstyle === 3 ? 0.172 : 0.153, visual.hairstyle === 2 ? 0.105 : 0.075, 0.153);
    hair.position.set(0, 1.817, -0.018);
    body.add(hair);
    if ((visual.hairstyle === 2 || visual.hairstyle === 3) && opts.detailLevel !== 'low') {
      // Three shared-geometry curls give afro/twist silhouettes at gameplay distance.
      for (const side of [-1, 0, 1]) {
        const curl = new THREE.Mesh(SHARED.detailSphere, hairMat);
        curl.scale.set(0.061, 0.065, 0.064);
        curl.position.set(side * 0.09, 1.84 + (side === 0 ? 0.025 : 0), -0.012);
        body.add(curl);
      }
    }
  }

  // Legs helper (pivot at hip y = 0.72 so boot bottom sits flush at y = 0!)
  const makeLeg = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.13, 0.72, 0);

    const thigh = new THREE.Mesh(SHARED.leg, skinMat);
    thigh.scale.set(0.09, 0.34 * visual.leg, 0.09);
    thigh.position.y = -0.17;
    pivot.add(thigh);

    const sock = new THREE.Mesh(SHARED.leg, sockMat);
    sock.scale.set(0.073, 0.3 * visual.leg, 0.073);
    sock.position.y = -0.47;
    pivot.add(sock);

    const boot = new THREE.Mesh(SHARED.boot, bootMat);
    boot.scale.set(0.14, 0.09, 0.29);
    boot.position.set(0, -0.665, 0.06);
    pivot.add(boot);
    const toe = new THREE.Mesh(SHARED.sphere, bootMat);
    toe.scale.set(0.067, 0.047, 0.068);
    toe.position.set(0, -0.66, 0.18);
    pivot.add(toe);
    const sole = new THREE.Mesh(SHARED.sole, shortsMat);
    sole.scale.set(0.142, 0.018, 0.285);
    sole.position.set(0, -0.713, 0.06);
    pivot.add(sole);

    return pivot;
  };

  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  body.add(leftLegPivot, rightLegPivot);

  // Arms helper
  const makeArm = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.31 * visual.shoulder, 1.38, 0);

    const sleeve = new THREE.Mesh(SHARED.cylinder, jerseyMat);
    sleeve.scale.set(0.088, 0.25, 0.083);
    sleeve.position.y = -0.12;
    pivot.add(sleeve);

    const elbowPivot = new THREE.Group();
    elbowPivot.position.y = -0.24;
    const forearm = new THREE.Mesh(SHARED.cylinder, skinMat);
    forearm.scale.set(0.061, 0.27, 0.061);
    forearm.position.y = -0.135;
    elbowPivot.add(forearm);

    const hand = new THREE.Mesh(SHARED.detailSphere, opts.isKeeper ? gloveMat : skinMat);
    hand.scale.setScalar(opts.isKeeper ? 0.085 : 0.058);
    hand.position.y = -0.29;
    elbowPivot.add(hand);
    pivot.add(elbowPivot);

    return { pivot, elbowPivot };
  };

  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  const leftArmPivot = leftArm.pivot;
  const rightArmPivot = rightArm.pivot;
  body.add(leftArmPivot, rightArmPivot);

  return {
    root,
    body,
    head,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    leftForearmPivot: leftArm.elbowPivot,
    rightForearmPivot: rightArm.elbowPivot,
    selectionRing,
    chargeArc,
    shadow,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
