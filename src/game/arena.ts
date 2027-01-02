import * as THREE from 'three';
import { createBannerTexture, createPitchTextures } from './textures';

export interface ArenaBuild {
  group: THREE.Group;
  leftNet: THREE.Mesh;
  rightNet: THREE.Mesh;
  crowdMesh: THREE.InstancedMesh;
  crowdBasePositions: Float32Array;
  crowdCount: number;
  rainPoints: THREE.Points;
  presentationGroup: THREE.Group;
  dispose: () => void;
}

export interface ArenaConfig {
  halfW: number;
  halfH: number;
  goalHalfWidth: number;
  goalHeight: number;
  goalDepth: number;
  isStreetCage: boolean;
  townName: string;
  maxAnisotropy: number;
}

export function buildQonceArena(cfg: ArenaConfig): ArenaBuild {
  const { halfW, halfH, goalHalfWidth, goalHeight, goalDepth, isStreetCage, townName, maxAnisotropy } = cfg;
  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(x: T): T => {
    disposables.push(x);
    return x;
  };

  const group = new THREE.Group();
  const presentationGroup = new THREE.Group();
  group.add(presentationGroup);

  // 1. Extended dusk surrounding ground (never a floating box in a void!)
  const surroundGeo = track(new THREE.CircleGeometry(140, 48));
  const surroundMat = track(
    new THREE.MeshStandardMaterial({
      color: '#111514',
      roughness: 0.96,
      metalness: 0.02,
    }),
  );
  const surround = new THREE.Mesh(surroundGeo, surroundMat);
  surround.rotation.x = -Math.PI / 2;
  surround.position.y = -0.06;
  surround.receiveShadow = true;
  group.add(surround);

  // Outer concrete / tarmac apron around the pitch
  const apronGeo = track(new THREE.PlaneGeometry(halfW * 2 + 12, halfH * 2 + 11));
  const apronMat = track(
    new THREE.MeshStandardMaterial({
      color: '#1c2026',
      roughness: 0.85,
      metalness: 0.08,
    }),
  );
  const apron = new THREE.Mesh(apronGeo, apronMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.y = -0.02;
  apron.receiveShadow = true;
  group.add(apron);

  // 2. Main rain-slicked pitch with mowed stripes & PBR roughness map
  const { map: pitchMap, roughnessMap: pitchRough } = createPitchTextures(maxAnisotropy, isStreetCage);
  track(pitchMap);
  track(pitchRough);
  const pitchGeo = track(new THREE.PlaneGeometry(halfW * 2 + 1.8, halfH * 2 + 1.6));
  const pitchMat = track(
    new THREE.MeshStandardMaterial({
      map: pitchMap,
      roughnessMap: pitchRough,
      roughness: 0.82,
      metalness: 0.06,
    }),
  );
  const pitch = new THREE.Mesh(pitchGeo, pitchMat);
  pitch.rotation.x = -Math.PI / 2;
  pitch.receiveShadow = true;
  group.add(pitch);

  // 3. Distant Eastern Cape hillside silhouettes & warm town house lights
  const hillMat = track(
    new THREE.MeshStandardMaterial({
      color: '#0e131b',
      roughness: 0.98,
      metalness: 0,
    }),
  );
  const hillPositions: Array<[number, number, number, number, number]> = [
    [-46, -6, -54, 34, 18],
    [0, -8, -68, 46, 24],
    [52, -6, -50, 36, 17],
    [-68, -7, -12, 28, 13],
    [68, -7, -14, 30, 14],
    [-38, -8, 60, 34, 13],
    [40, -8, 62, 34, 14],
  ];
  hillPositions.forEach(([x, y, z, rad, ht]) => {
    const geo = track(new THREE.SphereGeometry(rad, 16, 12));
    geo.scale(1.4, ht / rad, 0.9);
    const mesh = new THREE.Mesh(geo, hillMat);
    mesh.position.set(x, y, z);
    presentationGroup.add(mesh);
  });

  // Distant twinkling township house lights via InstancedMesh
  const houseLightCount = 95;
  const hGeo = track(new THREE.BoxGeometry(0.65, 0.4, 0.4));
  const hMat = track(new THREE.MeshBasicMaterial({ color: '#ffcf70' }));
  const houseLights = new THREE.InstancedMesh(hGeo, hMat, houseLightCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < houseLightCount; i++) {
    const angle = Math.PI * 0.1 + Math.random() * Math.PI * 0.8; // mainly behind far side
    const dist = 36 + Math.random() * 26;
    const x = Math.cos(angle) * dist * 1.18;
    const z = -Math.sin(angle) * dist - 4;
    const y = 1.6 + Math.random() * 7.5;
    dummy.position.set(x, y, z);
    dummy.scale.setScalar(0.7 + Math.random() * 0.8);
    dummy.updateMatrix();
    houseLights.setMatrixAt(i, dummy.matrix);
    cTmp.setHex(Math.random() > 0.25 ? 0xffcb66 : 0xfff0c2);
    houseLights.setColorAt(i, cTmp);
  }
  houseLights.instanceMatrix.needsUpdate = true;
  if (houseLights.instanceColor) houseLights.instanceColor.needsUpdate = true;
  houseLights.computeBoundingSphere();
  presentationGroup.add(houseLights);

  // 4. Perimeter rebound boards / Street Kings cage
  const boardH = isStreetCage ? 1.45 : 0.95;
  const bannerTexts = [
    `${townName} · Night Derby`,
    'Respect Cannot Be Bought',
    'Play As Yourself',
    'EC Super Strikers',
  ];
  const boardMatMain = track(
    new THREE.MeshStandardMaterial({
      map: track(createBannerTexture(bannerTexts[0], isStreetCage ? '#f2b72c' : '#2eb872')),
      roughness: 0.45,
      metalness: 0.25,
    }),
  );
  const boardMatAlt = track(
    new THREE.MeshStandardMaterial({
      map: track(createBannerTexture(bannerTexts[1], '#f2b72c')),
      roughness: 0.45,
      metalness: 0.25,
    }),
  );
  const steelMat = track(
    new THREE.MeshStandardMaterial({
      color: '#2b303a',
      roughness: 0.35,
      metalness: 0.78,
    }),
  );
  const goldTrimMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f2b72c',
      roughness: 0.26,
      metalness: 0.85,
    }),
  );

  // North & South sideline boards
  const sideGeo = track(new THREE.BoxGeometry(halfW * 2 + 0.6, boardH, 0.28));
  const northBoard = new THREE.Mesh(sideGeo, boardMatMain);
  northBoard.position.set(0, boardH / 2, -(halfH + 0.24));
  northBoard.castShadow = true;
  northBoard.receiveShadow = true;
  group.add(northBoard);

  const southBoard = new THREE.Mesh(sideGeo, boardMatAlt);
  southBoard.position.set(0, boardH / 2, halfH + 0.24);
  southBoard.receiveShadow = true;
  group.add(southBoard);

  // Top gold rail along walls in Street Cage mode
  const railGeo = track(new THREE.BoxGeometry(halfW * 2 + 0.8, 0.1, 0.36));
  const nRail = new THREE.Mesh(railGeo, isStreetCage ? goldTrimMat : steelMat);
  nRail.position.set(0, boardH + 0.05, -(halfH + 0.24));
  const sRail = new THREE.Mesh(railGeo, isStreetCage ? goldTrimMat : steelMat);
  sRail.position.set(0, boardH + 0.05, halfH + 0.24);
  group.add(nRail, sRail);

  // End walls left & right of goals
  const wingLen = halfH - goalHalfWidth;
  const wingGeo = track(new THREE.BoxGeometry(0.28, boardH, wingLen));
  ([-1, 1] as const).forEach((sx) => {
    ([-1, 1] as const).forEach((sz) => {
      const wing = new THREE.Mesh(wingGeo, boardMatAlt);
      wing.position.set(sx * (halfW + 0.24), boardH / 2, sz * (goalHalfWidth + wingLen / 2));
      wing.castShadow = true;
      wing.receiveShadow = true;
      group.add(wing);

      if (isStreetCage) {
        // Tall metallic fence stanchions behind rebound walls
        const postGeo = track(new THREE.CylinderGeometry(0.06, 0.06, 2.2, 8));
        for (let k = 0; k <= 1; k++) {
          const post = new THREE.Mesh(postGeo, steelMat);
          post.position.set(
            sx * (halfW + 0.28),
            boardH + 1.05,
            sz * (goalHalfWidth + 0.3 + k * (wingLen - 0.6)),
          );
          group.add(post);
        }
      }
    });
  });

  // Translucent cage mesh top wire in Street Kings mode
  if (isStreetCage) {
    const meshMat = track(
      new THREE.MeshBasicMaterial({
        color: '#f2b72c',
        transparent: true,
        opacity: 0.14,
        wireframe: true,
      }),
    );
    const northFence = new THREE.Mesh(
      track(new THREE.PlaneGeometry(halfW * 2, 1.9, 28, 4)),
      meshMat,
    );
    northFence.position.set(0, boardH + 0.95, -(halfH + 0.28));
    group.add(northFence);
  }

  // 5. 3D Goals with bevelled frames & reactive mesh nets
  const postMat = track(
    new THREE.MeshStandardMaterial({
      color: '#f4f4f1',
      roughness: 0.22,
      metalness: 0.5,
    }),
  );
  const netMat = track(
    new THREE.MeshStandardMaterial({
      color: '#e8e5dd',
      roughness: 0.9,
      wireframe: true,
      transparent: true,
      opacity: 0.55,
      side: THREE.DoubleSide,
    }),
  );

  const buildGoal = (side: -1 | 1): THREE.Mesh => {
    const g = new THREE.Group();
    const xBase = side * halfW;

    // Two vertical posts
    const postGeo = track(new THREE.CylinderGeometry(0.085, 0.085, goalHeight, 12));
    const p1 = new THREE.Mesh(postGeo, postMat);
    p1.position.set(xBase, goalHeight / 2, -goalHalfWidth);
    p1.castShadow = true;
    const p2 = new THREE.Mesh(postGeo, postMat);
    p2.position.set(xBase, goalHeight / 2, goalHalfWidth);
    p2.castShadow = true;
    g.add(p1, p2);

    // Crossbar
    const barGeo = track(new THREE.CylinderGeometry(0.085, 0.085, goalHalfWidth * 2 + 0.16, 12));
    const bar = new THREE.Mesh(barGeo, postMat);
    bar.rotation.x = Math.PI / 2;
    bar.position.set(xBase, goalHeight, 0);
    bar.castShadow = true;
    g.add(bar);

    // Back stanchions
    const stGeo = track(new THREE.CylinderGeometry(0.055, 0.055, goalDepth, 8));
    [-goalHalfWidth, goalHalfWidth].forEach((zOff) => {
      const topSt = new THREE.Mesh(stGeo, steelMat);
      topSt.rotation.z = Math.PI / 2;
      topSt.position.set(xBase + side * (goalDepth / 2), goalHeight, zOff);
      const backSt = new THREE.Mesh(track(new THREE.CylinderGeometry(0.055, 0.055, goalHeight, 8)), steelMat);
      backSt.position.set(xBase + side * goalDepth, goalHeight / 2, zOff);
      g.add(topSt, backSt);
    });

    // Goal line glow strip
    const stripGeo = track(new THREE.PlaneGeometry(0.14, goalHalfWidth * 2));
    const stripMat = track(
      new THREE.MeshBasicMaterial({
        color: side === -1 ? '#f2b72c' : '#ffe08a',
        transparent: true,
        opacity: 0.72,
      }),
    );
    const strip = new THREE.Mesh(stripGeo, stripMat);
    strip.rotation.x = -Math.PI / 2;
    strip.position.set(xBase, 0.015, 0);
    g.add(strip);

    // Reactive back net
    const backNetGeo = track(new THREE.PlaneGeometry(goalHalfWidth * 2, goalHeight, 12, 8));
    const backNet = new THREE.Mesh(backNetGeo, netMat);
    backNet.position.set(xBase + side * goalDepth, goalHeight / 2, 0);
    backNet.rotation.y = side === 1 ? -Math.PI / 2 : Math.PI / 2;
    g.add(backNet);

    // Side & roof nets
    const sideNetGeo = track(new THREE.PlaneGeometry(goalDepth, goalHeight, 6, 6));
    [-goalHalfWidth, goalHalfWidth].forEach((zOff) => {
      const sn = new THREE.Mesh(sideNetGeo, netMat);
      sn.position.set(xBase + side * (goalDepth / 2), goalHeight / 2, zOff);
      g.add(sn);
    });
    const roofNetGeo = track(new THREE.PlaneGeometry(goalDepth, goalHalfWidth * 2, 6, 10));
    const rn = new THREE.Mesh(roofNetGeo, netMat);
    rn.rotation.x = Math.PI / 2;
    rn.position.set(xBase + side * (goalDepth / 2), goalHeight, 0);
    g.add(rn);

    group.add(g);
    return backNet;
  };

  const leftNet = buildGoal(-1);
  const rightNet = buildGoal(1);

  // 6. Tiered Community Stands & Packed Crowd (InstancedMesh)
  const standMat = track(
    new THREE.MeshStandardMaterial({
      color: '#1b1f29',
      roughness: 0.85,
      metalness: 0.12,
    }),
  );
  const roofMat = track(
    new THREE.MeshStandardMaterial({
      color: '#252a36',
      roughness: 0.55,
      metalness: 0.45,
    }),
  );
  const amberRibbonMat = track(
    new THREE.MeshBasicMaterial({
      color: '#f2a922',
    }),
  );

  // Far north grandstand tiers
  for (let t = 0; t < 4; t++) {
    const tier = new THREE.Mesh(
      track(new THREE.BoxGeometry(halfW * 2 + 8, 0.9 + t * 0.85, 2.0)),
      standMat,
    );
    tier.position.set(0, (0.9 + t * 0.85) / 2, -(halfH + 2.8 + t * 1.9));
    tier.receiveShadow = true;
    presentationGroup.add(tier);
  }
  // Grandstand overhanging canopy + warm amber LED fascia ribbon
  const canopy = new THREE.Mesh(
    track(new THREE.BoxGeometry(halfW * 2 + 9, 0.35, 9.2)),
    roofMat,
  );
  canopy.position.set(0, 7.6, -(halfH + 5.8));
  canopy.rotation.x = 0.08;
  presentationGroup.add(canopy);

  const ribbon = new THREE.Mesh(
    track(new THREE.BoxGeometry(halfW * 2 + 9, 0.24, 0.18)),
    amberRibbonMat,
  );
  ribbon.position.set(0, 7.18, -(halfH + 1.25));
  presentationGroup.add(ribbon);

  // Low side stands behind left and right goals
  ([-1, 1] as const).forEach((sx) => {
    for (let t = 0; t < 2; t++) {
      const endTier = new THREE.Mesh(
        track(new THREE.BoxGeometry(1.8, 0.85 + t * 0.8, halfH * 1.85)),
        standMat,
      );
      endTier.position.set(sx * (halfW + 3.4 + t * 1.7), (0.85 + t * 0.8) / 2, 0);
      presentationGroup.add(endTier);
    }
  });

  // Spectators (colorful joyful crowd silhouettes!)
  const crowdColors = ['#f2b72c', '#e04f3e', '#2f80ed', '#22c55e', '#f6f4ee', '#fb923c', '#a855f7'];
  const crowdCount = 240;
  const specGeo = track(new THREE.CylinderGeometry(0.2, 0.26, 0.92, 6));
  const specMat = track(
    new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.8,
      metalness: 0.05,
    }),
  );
  const crowdMesh = new THREE.InstancedMesh(specGeo, specMat, crowdCount);
  const crowdBasePositions = new Float32Array(crowdCount * 3);

  let idx = 0;
  // North stand crowd (180)
  for (let i = 0; i < 180 && idx < crowdCount; i++) {
    const tier = i % 4;
    const x = (Math.random() * 2 - 1) * (halfW + 3.1);
    const z = -(halfH + 2.75 + tier * 1.9 + (Math.random() - 0.5) * 0.5);
    const y = 1.35 + tier * 0.85;
    crowdBasePositions[idx * 3] = x;
    crowdBasePositions[idx * 3 + 1] = y;
    crowdBasePositions[idx * 3 + 2] = z;
    dummy.position.set(x, y, z);
    dummy.scale.set(0.9 + Math.random() * 0.25, 0.88 + Math.random() * 0.26, 0.9 + Math.random() * 0.25);
    dummy.rotation.set(0, Math.random() * Math.PI, 0);
    dummy.updateMatrix();
    crowdMesh.setMatrixAt(idx, dummy.matrix);
    cTmp.set(crowdColors[Math.floor(Math.random() * crowdColors.length)]);
    crowdMesh.setColorAt(idx, cTmp);
    idx++;
  }
  // End stand crowd (60)
  for (let i = 0; i < 60 && idx < crowdCount; i++) {
    const sx = i % 2 === 0 ? -1 : 1;
    const tier = Math.floor(i / 2) % 2;
    const x = sx * (halfW + 3.3 + tier * 1.7);
    const z = (Math.random() * 2 - 1) * (halfH * 0.82);
    const y = 1.3 + tier * 0.8;
    crowdBasePositions[idx * 3] = x;
    crowdBasePositions[idx * 3 + 1] = y;
    crowdBasePositions[idx * 3 + 2] = z;
    dummy.position.set(x, y, z);
    dummy.scale.set(0.92, 0.9 + Math.random() * 0.24, 0.92);
    dummy.updateMatrix();
    crowdMesh.setMatrixAt(idx, dummy.matrix);
    cTmp.set(crowdColors[Math.floor(Math.random() * crowdColors.length)]);
    crowdMesh.setColorAt(idx, cTmp);
    idx++;
  }
  crowdMesh.instanceMatrix.needsUpdate = true;
  if (crowdMesh.instanceColor) crowdMesh.instanceColor.needsUpdate = true;
  crowdMesh.computeBoundingSphere();
  presentationGroup.add(crowdMesh);

  // 7. Four Iconic Floodlight Towers
  const bulbMat = track(
    new THREE.MeshBasicMaterial({
      color: '#fff1c9',
    }),
  );
  const coneMat = track(
    new THREE.MeshBasicMaterial({
      color: '#ffca64',
      transparent: true,
      opacity: 0.055,
      side: THREE.DoubleSide,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );

  const corners: Array<[number, number]> = [
    [-(halfW + 5.2), -(halfH + 4.8)],
    [halfW + 5.2, -(halfH + 4.8)],
    [-(halfW + 6.2), halfH + 4.2],
    [halfW + 6.2, halfH + 4.2],
  ];

  corners.forEach(([cx, cz]) => {
    const tower = new THREE.Group();
    tower.position.set(cx, 0, cz);

    const mast = new THREE.Mesh(
      track(new THREE.CylinderGeometry(0.18, 0.34, 15.5, 8)),
      steelMat,
    );
    mast.position.y = 7.75;
    tower.add(mast);

    const bank = new THREE.Group();
    bank.position.y = 15.4;
    bank.lookAt(0, 0, 0);

    const housing = new THREE.Mesh(
      track(new THREE.BoxGeometry(3.4, 1.5, 0.5)),
      steelMat,
    );
    bank.add(housing);

    const panel = new THREE.Mesh(
      track(new THREE.PlaneGeometry(3.0, 1.2)),
      bulbMat,
    );
    panel.position.z = 0.27;
    bank.add(panel);

    // Subtle soft volumetric beam cone pointing onto the wet pitch
    const cone = new THREE.Mesh(
      track(new THREE.ConeGeometry(8.2, 22, 16, 1, true)),
      coneMat,
    );
    cone.rotation.x = -Math.PI / 2;
    cone.position.z = 11.2;
    bank.add(cone);

    tower.add(bank);
    presentationGroup.add(tower);
  });

  // 8. Atmospheric fine rain streaks illuminated by the floodlights
  const rainCount = 360;
  const rainPositions = new Float32Array(rainCount * 3);
  for (let i = 0; i < rainCount; i++) {
    rainPositions[i * 3] = (Math.random() - 0.5) * (halfW * 2 + 18);
    rainPositions[i * 3 + 1] = Math.random() * 14;
    rainPositions[i * 3 + 2] = (Math.random() - 0.5) * (halfH * 2 + 16);
  }
  const rainGeo = track(new THREE.BufferGeometry());
  rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
  const rainMat = track(
    new THREE.PointsMaterial({
      color: '#ffd98f',
      size: 0.11,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
    }),
  );
  const rainPoints = new THREE.Points(rainGeo, rainMat);
  group.add(rainPoints);

  return {
    group,
    leftNet,
    rightNet,
    crowdMesh,
    crowdBasePositions,
    crowdCount,
    rainPoints,
    presentationGroup,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
