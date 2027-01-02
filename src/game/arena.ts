import * as THREE from 'three';
import { createBannerTexture, createPitchTextures } from './textures';
import { buildDamagedGoalNetIndices, hasGoalNetOpening } from './goalNetDamage.mjs';

export interface ArenaBuild {
  group: THREE.Group;
  leftNet: THREE.Mesh;
  rightNet: THREE.Mesh;
  damageGoalNet: (scoringTeam: 'home' | 'away', hitZ: number, hitY: number) => boolean;
  deformGoalNetAt: (scoringTeam: 'home' | 'away', hitZ: number, hitY: number, amount: number) => void;
  resetGoalNets: () => void;
  crowdMesh: THREE.InstancedMesh;
  crowdLegsMesh: THREE.InstancedMesh;
  crowdHeadMesh: THREE.InstancedMesh;
  crowdHairMesh: THREE.InstancedMesh;
  crowdArmMesh: THREE.InstancedMesh;
  crowdBasePositions: Float32Array;
  crowdYaws: Float32Array;
  crowdScales: Float32Array;
  crowdPhases: Float32Array;
  crowdCount: number;
  rainPoints: THREE.Points;
  crowdGroup: THREE.Group;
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
  const crowdGroup = new THREE.Group();
  const presentationGroup = new THREE.Group();
  group.add(crowdGroup);
  group.add(presentationGroup);

  // 1. Extended dusk surrounding ground (always extends well beyond the pitch and hills)
  const surroundRadius = Math.max(185, halfW * 3.8 + halfH * 2.2);
  const surroundGeo = track(new THREE.CircleGeometry(surroundRadius, 48));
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
  // Positioned dynamically relative to halfW/halfH so hills NEVER clip into the pitch, goals, or stands
  const hillMat = track(
    new THREE.MeshStandardMaterial({
      color: '#0e131b',
      roughness: 0.98,
      metalness: 0,
    }),
  );
  const hillDefs: Array<[number, number, number, number, number]> = [
    // Far north ridge strictly behind the north grandstand canopy (inner Z edge <= -(halfH + 22))
    [-(halfW + 34), -6, -(halfH + 54), 34, 18],
    [0, -8, -(halfH + 66), Math.max(46, halfW * 1.15), 25],
    [halfW + 36, -6, -(halfH + 52), 34, 18],
    // West & east hills pushed well beyond goals, end stands & floodlight towers (inner |X| >= halfW + 22)
    [-(halfW + 64), -7, -10, 28, 14],
    [halfW + 64, -7, -12, 28, 15],
    // Distant south hills strictly behind the Broadcast camera
    [-(halfW + 20), -8, halfH + 64, 34, 13],
    [halfW + 22, -8, halfH + 66, 34, 14],
  ];
  hillDefs.forEach(([x, y, z, rad, ht]) => {
    const geo = track(new THREE.SphereGeometry(rad, 16, 12));
    geo.scale(1.4, ht / rad, 0.9);
    const mesh = new THREE.Mesh(geo, hillMat);
    mesh.position.set(x, y, z);
    presentationGroup.add(mesh);
  });

  // Distant twinkling township house lights via InstancedMesh (strictly behind north grandstand)
  const houseLightCount = 95;
  const hGeo = track(new THREE.BoxGeometry(0.65, 0.4, 0.4));
  const hMat = track(new THREE.MeshBasicMaterial({ color: '#ffcf70' }));
  const houseLights = new THREE.InstancedMesh(hGeo, hMat, houseLightCount);
  const dummy = new THREE.Object3D();
  const cTmp = new THREE.Color();
  for (let i = 0; i < houseLightCount; i++) {
    const tSpread = Math.random() * 2 - 1;
    const x = tSpread * (halfW + 46);
    const z = -(halfH + 28 + Math.random() * 34);
    const y = 3.2 + Math.random() * 10.5;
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
  const intactLeftIndices = Array.from((leftNet.geometry as THREE.BufferGeometry).index?.array ?? []);
  const intactRightIndices = Array.from((rightNet.geometry as THREE.BufferGeometry).index?.array ?? []);
  const leftNetBasePositions = new Float32Array((leftNet.geometry as THREE.BufferGeometry).attributes.position.array as Float32Array);
  const rightNetBasePositions = new Float32Array((rightNet.geometry as THREE.BufferGeometry).attributes.position.array as Float32Array);
  let leftNetDamaged = false;
  let rightNetDamaged = false;
  const damageGoalNet = (scoringTeam: 'home' | 'away', hitZ: number, hitY: number): boolean => {
    const side: -1 | 1 = scoringTeam === 'home' ? 1 : -1;
    const net = side > 0 ? rightNet : leftNet;
    const intact = side > 0 ? intactRightIndices : intactLeftIndices;
    const damaged = side > 0 ? rightNetDamaged : leftNetDamaged;
    if (damaged) return true;
    const geometry = net.geometry as THREE.BufferGeometry;
    const indices = buildDamagedGoalNetIndices({
      goalHalfWidth,
      goalHeight,
      localHitZ: side > 0 ? hitZ : -hitZ,
      hitY,
    });
    if (!hasGoalNetOpening(indices, intact.length)) return false;
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    if (side > 0) rightNetDamaged = true;
    else leftNetDamaged = true;
    return true;
  };
  const deformGoalNetAt = (scoringTeam: 'home' | 'away', hitZ: number, hitY: number, amount: number) => {
    const side: -1 | 1 = scoringTeam === 'home' ? 1 : -1;
    const net = side > 0 ? rightNet : leftNet;
    const base = side > 0 ? rightNetBasePositions : leftNetBasePositions;
    const geometry = net.geometry as THREE.BufferGeometry;
    const position = geometry.attributes.position as THREE.BufferAttribute;
    const localHitZ = side > 0 ? hitZ : -hitZ;
    for (let i = 0; i < position.count; i++) {
      const dx = position.getX(i) - localHitZ;
      const dy = position.getY(i) - (hitY - goalHeight / 2);
      const weight = Math.max(0, 1 - Math.hypot(dx, dy) / 1.35);
      position.setZ(i, base[i * 3 + 2] + Math.max(0, Math.min(0.65, amount)) * weight);
    }
    position.needsUpdate = true;
    geometry.computeVertexNormals();
  };
  const resetGoalNets = () => {
    (leftNet.geometry as THREE.BufferGeometry).setIndex(intactLeftIndices);
    (rightNet.geometry as THREE.BufferGeometry).setIndex(intactRightIndices);
    (leftNet.geometry as THREE.BufferGeometry).computeVertexNormals();
    (rightNet.geometry as THREE.BufferGeometry).computeVertexNormals();
    leftNetDamaged = false;
    rightNetDamaged = false;
    (leftNet.geometry as THREE.BufferGeometry).attributes.position.array.set(leftNetBasePositions);
    (rightNet.geometry as THREE.BufferGeometry).attributes.position.array.set(rightNetBasePositions);
    (leftNet.geometry as THREE.BufferGeometry).attributes.position.needsUpdate = true;
    (rightNet.geometry as THREE.BufferGeometry).attributes.position.needsUpdate = true;
  };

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
    crowdGroup.add(tier);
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

  // Structural rear support columns grounding the north grandstand canopy
  const colCount = halfW > 30 ? 7 : 5;
  const colGeo = track(new THREE.BoxGeometry(0.32, 7.8, 0.32));
  for (let c = 0; c < colCount; c++) {
    const u = (c / (colCount - 1)) * 2 - 1;
    const col = new THREE.Mesh(colGeo, steelMat);
    col.position.set(u * (halfW + 3.6), 3.9, -(halfH + 9.45));
    presentationGroup.add(col);
  }

  // Low side stands behind left and right goals
  ([-1, 1] as const).forEach((sx) => {
    for (let t = 0; t < 2; t++) {
      const endTier = new THREE.Mesh(
        track(new THREE.BoxGeometry(1.8, 0.85 + t * 0.8, halfH * 1.85)),
        standMat,
      );
      endTier.position.set(sx * (halfW + 3.4 + t * 1.7), (0.85 + t * 0.8) / 2, 0);
      crowdGroup.add(endTier);
    }
  });

  // Proper multi-part stylized stadium fans (5 instanced draw calls total, grounded flush on tiers!)
  const jerseyColors = [
    '#f2b72c', '#e04f3e', '#2f80ed', '#22c55e', '#f6f4ee',
    '#fb923c', '#a855f7', '#38bdf8', '#14b8a6', '#be123c',
  ];
  const pantsColors = ['#181c24', '#1f2937', '#272c38', '#334155', '#3b332b'];
  const skinColors = ['#4a2e1e', '#6b442a', '#8c5a37', '#b47b52', '#d2a27d', '#5c3824'];
  const hairCapColors = ['#141212', '#261a14', '#1f2937', '#f2b72c', '#e04f3e', '#f6f4ee', '#2f80ed'];

  // Scale fan density with stadium size while staying lightweight on Android (Galaxy A13)
  const northCols = Math.min(82, Math.max(36, Math.round((halfW * 2 + 5.6) / 1.05)));
  const endColsPerSide = Math.min(24, Math.max(12, Math.round((halfH * 1.62) / 1.25)));
  const crowdSlots: Array<{ x: number; y: number; z: number; yaw: number; scale: number; phase: number }> = [];

  // Staggered rows across all 4 north grandstand tiers with natural aisle gaps
  for (let tier = 0; tier < 4; tier++) {
    const tierTopY = 0.9 + tier * 0.85;
    const baseZ = -(halfH + 2.7 + tier * 1.9);
    const widthSpan = halfW + 3.4;
    for (let col = 0; col < northCols; col++) {
      // Narrow vertical concrete aisles every ~15 seats & occasional natural gap
      if (col > 4 && col < northCols - 4 && col % 18 === 0) continue;
      if (Math.random() < 0.08) continue;
      const u = ((col + (tier % 2) * 0.45) / northCols) * 2 - 1;
      const x = u * widthSpan + (Math.random() - 0.5) * 0.24;
      const z = baseZ + (Math.random() - 0.5) * 0.42;
      const yaw = Math.atan2(-x, -z) + (Math.random() - 0.5) * 0.22;
      crowdSlots.push({
        x,
        y: tierTopY,
        z,
        yaw,
        scale: 0.90 + Math.random() * 0.20,
        phase: Math.random() * Math.PI * 2,
      });
    }
  }

  // Packed supporters behind both left and right goals
  ([-1, 1] as const).forEach((sx) => {
    for (let tier = 0; tier < 2; tier++) {
      const tierTopY = 0.85 + tier * 0.8;
      const baseX = sx * (halfW + 3.4 + tier * 1.7);
      const zSpan = halfH * 0.80;
      for (let col = 0; col < endColsPerSide; col++) {
        if (Math.random() < 0.12) continue;
        const u = ((col + (tier % 2) * 0.4) / endColsPerSide) * 2 - 1;
        const z = u * zSpan + (Math.random() - 0.5) * 0.26;
        const x = baseX + (Math.random() - 0.5) * 0.30;
        const yaw = Math.atan2(-x, -z) + (Math.random() - 0.5) * 0.22;
        crowdSlots.push({
          x,
          y: tierTopY,
          z,
          yaw,
          scale: 0.90 + Math.random() * 0.20,
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
  });

  const crowdCount = crowdSlots.length;

  // 1) Rounded shoulder/jersey torso (LatheGeometry, origin at bottom of torso y=0.36..0.90)
  const torsoProfile = [
    new THREE.Vector2(0.0, 0.36),
    new THREE.Vector2(0.17, 0.37),
    new THREE.Vector2(0.19, 0.48),
    new THREE.Vector2(0.24, 0.72),
    new THREE.Vector2(0.25, 0.83),
    new THREE.Vector2(0.16, 0.89),
    new THREE.Vector2(0.07, 0.91),
    new THREE.Vector2(0.0, 0.91),
  ];
  const torsoGeo = track(new THREE.LatheGeometry(torsoProfile, 8));
  torsoGeo.scale(1.06, 1.0, 0.66);
  const torsoMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.82, metalness: 0.04 }));
  const crowdMesh = new THREE.InstancedMesh(torsoGeo, torsoMat, crowdCount);

  // 2) Grounded legs/trousers block (y = 0.0 .. 0.39 flush on concrete tier)
  const legsGeo = track(new THREE.BoxGeometry(0.30, 0.39, 0.20));
  legsGeo.translate(0, 0.195, 0);
  const legsMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.90, metalness: 0.02 }));
  const crowdLegsMesh = new THREE.InstancedMesh(legsGeo, legsMat, crowdCount);

  // 3) Smooth head (y centered at 1.05, resting naturally on neck/collar)
  const headGeo = track(new THREE.SphereGeometry(0.142, 8, 6));
  headGeo.translate(0, 1.05, 0);
  const headMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.72, metalness: 0.04 }));
  const crowdHeadMesh = new THREE.InstancedMesh(headGeo, headMat, crowdCount);

  // 4) Hair / Cap / Beanie dome perched naturally atop head
  const hairGeo = track(new THREE.SphereGeometry(0.152, 8, 5, 0, Math.PI * 2, 0, Math.PI * 0.58));
  hairGeo.translate(0, 1.068, -0.008);
  const hairMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.85, metalness: 0.05 }));
  const crowdHairMesh = new THREE.InstancedMesh(hairGeo, hairMat, crowdCount);

  // 5) Paired cheering arms (2 instances per spectator: left + right arm, origin at shoulder socket)
  const armGeo = track(new THREE.CylinderGeometry(0.046, 0.058, 0.42, 5));
  armGeo.translate(0, -0.17, 0);
  const armMat = track(new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.80, metalness: 0.04 }));
  const crowdArmMesh = new THREE.InstancedMesh(armGeo, armMat, crowdCount * 2);

  const crowdBasePositions = new Float32Array(crowdCount * 3);
  const crowdYaws = new Float32Array(crowdCount);
  const crowdScales = new Float32Array(crowdCount);
  const crowdPhases = new Float32Array(crowdCount);
  const armColor = new THREE.Color();

  for (let i = 0; i < crowdCount; i++) {
    const slot = crowdSlots[i];
    crowdBasePositions[i * 3] = slot.x;
    crowdBasePositions[i * 3 + 1] = slot.y;
    crowdBasePositions[i * 3 + 2] = slot.z;
    crowdYaws[i] = slot.yaw;
    crowdScales[i] = slot.scale;
    crowdPhases[i] = slot.phase;

    dummy.position.set(slot.x, slot.y, slot.z);
    dummy.rotation.set(0, slot.yaw, 0);
    dummy.scale.setScalar(slot.scale);
    dummy.updateMatrix();

    crowdMesh.setMatrixAt(i, dummy.matrix);
    crowdLegsMesh.setMatrixAt(i, dummy.matrix);
    crowdHeadMesh.setMatrixAt(i, dummy.matrix);
    crowdHairMesh.setMatrixAt(i, dummy.matrix);

    const jColor = jerseyColors[Math.floor(Math.random() * jerseyColors.length)];
    cTmp.set(jColor);
    crowdMesh.setColorAt(i, cTmp);
    armColor.copy(cTmp);

    cTmp.set(pantsColors[Math.floor(Math.random() * pantsColors.length)]);
    crowdLegsMesh.setColorAt(i, cTmp);

    cTmp.set(skinColors[Math.floor(Math.random() * skinColors.length)]);
    crowdHeadMesh.setColorAt(i, cTmp);

    // 70% dark natural hair, 30% club-colored cap/beanie/bucket hat
    const capRoll = Math.random();
    if (capRoll < 0.70) {
      cTmp.set(hairCapColors[Math.floor(Math.random() * 3)]);
    } else {
      cTmp.set(hairCapColors[3 + Math.floor(Math.random() * (hairCapColors.length - 3))]);
    }
    crowdHairMesh.setColorAt(i, cTmp);

    // Initial resting arm stance for both left & right shoulders
    const cosY = Math.cos(slot.yaw);
    const sinY = Math.sin(slot.yaw);
    const shOff = 0.25 * slot.scale;
    const shY = slot.y + 0.80 * slot.scale;
    for (let s = 0; s < 2; s++) {
      const side = s === 0 ? -1 : 1;
      dummy.position.set(slot.x + side * cosY * shOff, shY, slot.z - side * sinY * shOff);
      dummy.rotation.set(0, slot.yaw, side * 0.22);
      dummy.scale.setScalar(slot.scale);
      dummy.updateMatrix();
      crowdArmMesh.setMatrixAt(i * 2 + s, dummy.matrix);
      crowdArmMesh.setColorAt(i * 2 + s, armColor);
    }
  }

  for (const m of [crowdMesh, crowdLegsMesh, crowdHeadMesh, crowdHairMesh, crowdArmMesh]) {
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.frustumCulled = false;
    m.computeBoundingSphere();
    crowdGroup.add(m);
  }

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
    damageGoalNet,
    deformGoalNetAt,
    resetGoalNets,
    crowdMesh,
    crowdLegsMesh,
    crowdHeadMesh,
    crowdHairMesh,
    crowdArmMesh,
    crowdBasePositions,
    crowdYaws,
    crowdScales,
    crowdPhases,
    crowdCount,
    rainPoints,
    crowdGroup,
    presentationGroup,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
