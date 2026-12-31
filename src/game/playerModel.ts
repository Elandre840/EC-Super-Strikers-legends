import * as THREE from 'three';
import { createJerseyTexture } from './textures';

export interface PlayerRig {
  root: THREE.Group;
  body: THREE.Group;
  head: THREE.Mesh;
  leftLegPivot: THREE.Group;
  rightLegPivot: THREE.Group;
  leftArmPivot: THREE.Group;
  rightArmPivot: THREE.Group;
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

  const skinMat = track(
    new THREE.MeshStandardMaterial({
      color: opts.skinTone,
      roughness: 0.62,
      metalness: 0.04,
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
      roughness: 0.28,
      metalness: 0.42,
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
  const torsoGeo = track(new THREE.CylinderGeometry(0.27, 0.21, 0.62, 12));
  torsoGeo.scale(1.12, 1, 0.78);
  const torso = new THREE.Mesh(torsoGeo, jerseyMat);
  torso.position.y = 1.13;
  torso.rotation.y = Math.PI / 2;
  torso.castShadow = true;
  torso.receiveShadow = true;
  body.add(torso);

  // Shorts pelvis
  const pelvisGeo = track(new THREE.CylinderGeometry(0.21, 0.22, 0.24, 10));
  pelvisGeo.scale(1.06, 1, 0.82);
  const pelvis = new THREE.Mesh(pelvisGeo, shortsMat);
  pelvis.position.y = 0.76;
  pelvis.castShadow = true;
  body.add(pelvis);

  // Neck
  const neckGeo = track(new THREE.CylinderGeometry(0.085, 0.095, 0.12, 8));
  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = 1.48;
  body.add(neck);

  // Head
  const headGeo = track(new THREE.SphereGeometry(0.195, 16, 14));
  const head = new THREE.Mesh(headGeo, skinMat);
  head.position.y = 1.66;
  head.castShadow = true;
  body.add(head);

  // Hair cap
  const hairGeo = track(new THREE.SphereGeometry(0.205, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.56));
  const hair = new THREE.Mesh(hairGeo, hairMat);
  hair.position.set(0, 1.68, -0.015);
  hair.rotation.x = -0.18;
  body.add(hair);

  // Legs helper (pivot at hip y = 0.72 so boot bottom sits flush at y = 0!)
  const makeLeg = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.13, 0.72, 0);

    const thighGeo = track(new THREE.CylinderGeometry(0.095, 0.08, 0.34, 8));
    const thigh = new THREE.Mesh(thighGeo, skinMat);
    thigh.position.y = -0.17;
    thigh.castShadow = true;
    pivot.add(thigh);

    const sockGeo = track(new THREE.CylinderGeometry(0.078, 0.064, 0.3, 8));
    const sock = new THREE.Mesh(sockGeo, sockMat);
    sock.position.y = -0.47;
    sock.castShadow = true;
    pivot.add(sock);

    const bootGeo = track(new THREE.BoxGeometry(0.13, 0.11, 0.27));
    const boot = new THREE.Mesh(bootGeo, bootMat);
    boot.position.set(0, -0.665, 0.055);
    boot.castShadow = true;
    pivot.add(boot);

    return pivot;
  };

  const leftLegPivot = makeLeg(-1);
  const rightLegPivot = makeLeg(1);
  body.add(leftLegPivot, rightLegPivot);

  // Arms helper
  const makeArm = (side: -1 | 1) => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.33, 1.37, 0);

    const sleeveGeo = track(new THREE.CylinderGeometry(0.085, 0.074, 0.24, 8));
    const sleeve = new THREE.Mesh(sleeveGeo, jerseyMat);
    sleeve.position.y = -0.12;
    sleeve.castShadow = true;
    pivot.add(sleeve);

    const forearmGeo = track(new THREE.CylinderGeometry(0.068, 0.056, 0.28, 8));
    const forearm = new THREE.Mesh(forearmGeo, skinMat);
    forearm.position.y = -0.36;
    forearm.castShadow = true;
    pivot.add(forearm);

    const handGeo = track(new THREE.SphereGeometry(opts.isKeeper ? 0.085 : 0.058, 8, 8));
    const hand = new THREE.Mesh(handGeo, opts.isKeeper ? gloveMat : skinMat);
    hand.position.y = -0.52;
    pivot.add(hand);

    return pivot;
  };

  const leftArmPivot = makeArm(-1);
  const rightArmPivot = makeArm(1);
  body.add(leftArmPivot, rightArmPivot);

  return {
    root,
    body,
    head,
    leftLegPivot,
    rightLegPivot,
    leftArmPivot,
    rightArmPivot,
    selectionRing,
    chargeArc,
    shadow,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
