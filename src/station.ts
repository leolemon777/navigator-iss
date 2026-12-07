import * as THREE from 'three';
import type { PBRTextureBundle } from './textures';
import type { CalloutDefinition, WeatherMode } from './types';

export interface NavigatorStation {
  root: THREE.Group;
  callouts: CalloutDefinition[];
  mossWorldPos: THREE.Vector3;
  beamOriginWorld: THREE.Vector3;
  update: (
    time: number,
    dt: number,
    explodeProgress: number,
    ignitionProgress: number,
    weather: WeatherMode
  ) => void;
  dispose: () => void;
}

interface ExplodePart {
  id: string;
  group: THREE.Group;
  delta: THREE.Vector3;
  baseAnchor: THREE.Vector3;
}

export function createNavigatorStation(mats: PBRTextureBundle): NavigatorStation {
  const root = new THREE.Group();
  root.name = 'NavigatorISS';

  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    geometries.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // Shared emissive & accent materials (selective bloom safe: controlled intensity)
  const mossEyeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#300404'),
      emissive: new THREE.Color('#ff2214'),
      emissiveIntensity: 2.35,
      roughness: 0.12,
      metalness: 0.2,
    })
  );
  const mossPupilMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ff9678'),
    })
  );
  const bridgeWindowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#1a2a38'),
      emissive: new THREE.Color('#ffb86c'),
      emissiveIntensity: 1.55,
      roughness: 0.2,
      metalness: 0.4,
    })
  );
  const dockingCyanMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#103044'),
      emissive: new THREE.Color('#4cc9ff'),
      emissiveIntensity: 1.75,
      roughness: 0.25,
      metalness: 0.3,
    })
  );
  const strobeRedMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#380808'),
      emissive: new THREE.Color('#ff3624'),
      emissiveIntensity: 2.1,
      roughness: 0.3,
    })
  );
  const strobeWhiteMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#333840'),
      emissive: new THREE.Color('#e6f4ff'),
      emissiveIntensity: 1.9,
      roughness: 0.3,
    })
  );
  const cargoOrangeMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#cc4b22'),
      roughness: 0.46,
      metalness: 0.28,
    })
  );
  const podGlowMat = trackMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#243242'),
      emissive: new THREE.Color('#ffbe73'),
      emissiveIntensity: 1.7,
      roughness: 0.3,
      metalness: 0.5,
    })
  );
  const thrusterCoreMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#78dcff'),
    })
  );

  // Volumetric fusion exhaust plume shader material
  const plumeMat = trackMat(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPower: { value: 1.0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uPower;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float softEdge = pow(max(abs(dot(n, vd)), 1e-5), 1.85);
          // Cylinder uv.y: 1 at nozzle throat, 0 at exhaust tail
          float axial = pow(max(vUv.y, 1e-5), 1.7);
          float machDiamonds = 0.78 + 0.22 * sin(vUv.y * 26.0 + uTime * 22.0);
          vec3 colHot = vec3(0.72, 0.94, 1.0);
          vec3 colTail = vec3(0.22, 0.58, 1.0);
          vec3 col = mix(colTail, colHot, smoothstep(0.35, 0.95, vUv.y));
          float a = softEdge * axial * machDiamonds * clamp(uPower, 0.0, 1.8) * 0.72;
          gl_FragColor = vec4(col * a * 1.25, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
  );

  const enableShadow = (obj: THREE.Object3D, cast = true, receive = true) => {
    obj.traverse((child) => {
      const m = child as THREE.Mesh;
      if (m.isMesh) {
        const skipCast = m.userData.noShadowCast === true;
        m.castShadow = cast && !skipCast;
        m.receiveShadow = receive && !skipCast;
      }
    });
  };

  const parts: ExplodePart[] = [];
  const makePart = (id: string, delta: THREE.Vector3, baseAnchor: THREE.Vector3): THREE.Group => {
    const g = new THREE.Group();
    g.name = id;
    root.add(g);
    parts.push({ id, group: g, delta, baseAnchor });
    return g;
  };

  // =========================================================================
  // SUBSYSTEM 1: Forward Command Bridge & MOSS (550W) Optical Core
  // Axial span: x in [+11.8, +17.0]
  // =========================================================================
  const commandCore = makePart(
    'commandCore',
    new THREE.Vector3(8.6, 0.9, 0),
    new THREE.Vector3(14.7, 0.5, 0.8)
  );

  {
    // Armored transition collar & hexagonal CIC drum
    const neck = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.75, 1.55, 1.6, 8)),
      mats.armorDarkMat
    );
    neck.rotation.z = -Math.PI / 2;
    neck.position.x = 12.5;
    commandCore.add(neck);

    const cicDrum = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(2.15, 1.82, 1.7, 6)),
      mats.hullMarkedMat
    );
    cicDrum.rotation.z = -Math.PI / 2;
    cicDrum.rotation.x = Math.PI / 6;
    cicDrum.position.x = 14.0;
    commandCore.add(cicDrum);

    // Forward armored hexagonal sensor bay framing MOSS 550W with high-contrast gunmetal titanium
    const cupola = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.32, 2.12, 1.15, 6)),
      mats.armorDarkMat
    );
    cupola.rotation.z = -Math.PI / 2;
    cupola.rotation.x = Math.PI / 6;
    cupola.position.x = 15.35;
    commandCore.add(cupola);

    // Recessed panoramic bridge slit windows around hexagonal cupola
    const slitGeo = trackGeo(new THREE.BoxGeometry(0.42, 0.14, 0.86));
    for (let i = 0; i < 6; i++) {
      const ang = (i * Math.PI) / 3 + Math.PI / 6;
      const r = 1.84;
      const slit = new THREE.Mesh(slitGeo, bridgeWindowMat);
      slit.position.set(14.65, Math.cos(ang) * r, Math.sin(ang) * r);
      slit.rotation.x = -ang;
      commandCore.add(slit);
    }

    // Armored dorsal radar & navigation bridge tower
    const bridgeFin = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(1.5, 0.82, 0.72)),
      mats.armorDarkMat
    );
    bridgeFin.position.set(13.95, 2.25, 0);
    commandCore.add(bridgeFin);

    const bridgeSlitTop = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(0.18, 0.16, 0.56)),
      bridgeWindowMat
    );
    bridgeSlitTop.position.set(14.7, 2.35, 0);
    commandCore.add(bridgeSlitTop);

    // ICONIC MOSS (550W) Optical Core Assembly (Mounted prominently on forward-starboard command prow)
    const mossPod = new THREE.Group();
    mossPod.name = 'MOSS_550W_Core';
    mossPod.position.set(15.55, -0.10, 0.72);
    mossPod.rotation.y = -0.60; // Angled toward (+X, +Z) for unmistakable Hero & Detail visibility
    mossPod.rotation.z = 0.16;
    commandCore.add(mossPod);

    // Outer armored circular optical dome housing
    const domeShroud = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.76, 0.88, 0.52, 32)),
      mats.mossHousingMat
    );
    domeShroud.rotation.z = -Math.PI / 2;
    mossPod.add(domeShroud);

    // 3 Concentric Titanium Iris Rings
    const irisBrightMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: new THREE.Color('#aeb9c7'),
        roughness: 0.24,
        metalness: 0.88,
      })
    );
    const irisRadii: Array<[number, number, number]> = [
      [0.60, 0.76, 0.28],
      [0.44, 0.57, 0.31],
      [0.31, 0.42, 0.34],
    ];
    for (let idx = 0; idx < irisRadii.length; idx++) {
      const [ri, ro, xOff] = irisRadii[idx];
      const ring = new THREE.Mesh(
        trackGeo(new THREE.RingGeometry(ri, ro, 36)),
        idx % 2 === 0 ? irisBrightMat : mats.armorDarkMat
      );
      ring.userData.noShadowCast = true;
      ring.rotation.y = Math.PI / 2;
      ring.position.x = xOff;
      mossPod.add(ring);
    }

    // Pulsing Crimson-Vermilion Single-Lens Aperture (MOSS 550W Red Eye)
    const mossLens = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.30, 28, 20, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      mossEyeMat
    );
    mossLens.rotation.z = -Math.PI / 2;
    mossLens.position.x = 0.24;
    mossPod.add(mossLens);

    const mossPupil = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.11, 16, 12)),
      mossPupilMat
    );
    mossPupil.position.x = 0.49;
    mossPod.add(mossPupil);

    // 12 Precision Micro-Telemetry LEDs ringing MOSS bezel
    const ledGeo = trackGeo(new THREE.SphereGeometry(0.028, 8, 8));
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const led = new THREE.Mesh(ledGeo, k % 3 === 0 ? strobeRedMat : dockingCyanMat);
      led.userData.noShadowCast = true;
      led.position.set(0.28, Math.cos(a) * 0.67, Math.sin(a) * 0.67);
      mossPod.add(led);
    }

    // Subtle short-range crimson point light illuminating titanium iris rings
    const mossLight = new THREE.PointLight('#ff2e1a', 1.8, 4.2, 2.0);
    mossLight.position.set(0.68, 0, 0);
    mossPod.add(mossLight);

    // Forward sensor nose cone & twin deep-space communications antenna booms out to x = +17.0
    const noseCap = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.45, 1.15, 0.55, 12)),
      mats.armorDarkMat
    );
    noseCap.rotation.z = -Math.PI / 2;
    noseCap.position.set(16.05, 0.22, -0.18);
    commandCore.add(noseCap);

    const spireGeo = trackGeo(new THREE.CylinderGeometry(0.025, 0.09, 1.35, 8));
    spireGeo.rotateZ(-Math.PI / 2);
    for (const [sy, sz] of [
      [0.42, -0.36],
      [-0.55, -0.52],
      [0.88, 0.35],
    ]) {
      const spire = new THREE.Mesh(spireGeo, mats.trussMat);
      spire.position.set(16.35, sy, sz);
      commandCore.add(spire);
    }
    const noseStrobe = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.065, 10, 10)),
      strobeRedMat
    );
    noseStrobe.position.set(17.0, 0.42, -0.36);
    commandCore.add(noseStrobe);

    enableShadow(commandCore);
  }

  // =========================================================================
  // SUBSYSTEM 2: 4-Way Heavy Docking Cross-Hub
  // Axial span: x in [+8.35, +11.4]
  // =========================================================================
  const dockingHub = makePart(
    'dockingHub',
    new THREE.Vector3(5.2, -1.0, 0),
    new THREE.Vector3(9.8, -3.5, 1.1)
  );
  const dockingBeaconGroups: THREE.Group[] = [];

  {
    const hubCore = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(2.02, 2.02, 2.7, 12)),
      mats.hullMarkedMat
    );
    hubCore.rotation.z = -Math.PI / 2;
    hubCore.position.x = 9.8;
    dockingHub.add(hubCore);

    // 4 Radial Heavy Docking Arms (+Y, -Y, +Z, -Z) out to r = 5.35
    const armGeo = trackGeo(new THREE.CylinderGeometry(0.84, 0.98, 3.3, 12));
    const collarGeo = trackGeo(new THREE.TorusGeometry(0.95, 0.14, 12, 28));
    const glowRingGeo = trackGeo(new THREE.TorusGeometry(0.82, 0.055, 10, 28));
    const gantryGeo = trackGeo(new THREE.BoxGeometry(0.22, 1.45, 0.22));
    const beaconGeo = trackGeo(new THREE.SphereGeometry(0.065, 8, 8));

    const dirs: Array<[number, number, number]> = [
      [0, 1, 0],
      [0, -1, 0],
      [0, 0, 1],
      [0, 0, -1],
    ];

    for (const [_, dy, dz] of dirs) {
      const armGroup = new THREE.Group();
      armGroup.position.x = 9.8;
      if (dy === -1) armGroup.rotation.x = Math.PI;
      else if (dz === 1) armGroup.rotation.x = Math.PI / 2;
      else if (dz === -1) armGroup.rotation.x = -Math.PI / 2;
      dockingHub.add(armGroup);

      const tunnel = new THREE.Mesh(armGeo, mats.hullMat);
      tunnel.position.y = 3.45;
      armGroup.add(tunnel);

      const collar = new THREE.Mesh(collarGeo, mats.armorDarkMat);
      collar.rotation.x = Math.PI / 2;
      collar.position.y = 5.15;
      armGroup.add(collar);

      const glowRing = new THREE.Mesh(glowRingGeo, dockingCyanMat);
      glowRing.rotation.x = Math.PI / 2;
      glowRing.position.y = 5.28;
      armGroup.add(glowRing);

      // Umbilical service crane gantry
      const gantry = new THREE.Mesh(gantryGeo, mats.trussMat);
      gantry.position.set(0.92, 4.55, 0.72);
      armGroup.add(gantry);

      // Rotating alignment beacon ring
      const bGroup = new THREE.Group();
      bGroup.position.y = 5.26;
      armGroup.add(bGroup);
      dockingBeaconGroups.push(bGroup);

      for (let b = 0; b < 4; b++) {
        const a = (b * Math.PI) / 2;
        const bm = new THREE.Mesh(beaconGeo, b % 2 === 0 ? dockingCyanMat : strobeWhiteMat);
        bm.userData.noShadowCast = true;
        bm.position.set(Math.cos(a) * 1.12, 0.04, Math.sin(a) * 1.12);
        bGroup.add(bm);
      }
    }

    // Zero-G Standardized Orbital Cargo Container Racks around x = 8.75 & x = 10.85
    const podGeo = trackGeo(new THREE.BoxGeometry(0.68, 0.44, 0.44));
    for (const cx of [8.78, 10.82]) {
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + Math.PI / 8;
        const r = 2.34;
        const mat =
          k % 3 === 0 ? cargoOrangeMat : k % 3 === 1 ? mats.goldFoilMat : mats.hullMat;
        const pod = new THREE.Mesh(podGeo, mat);
        pod.userData.noShadowCast = true;
        pod.position.set(cx, Math.cos(a) * r, Math.sin(a) * r);
        pod.rotation.x = -a;
        dockingHub.add(pod);
      }
    }

    enableShadow(dockingHub);
  }

  // =========================================================================
  // SUBSYSTEM 3: Outer Habitation Megaring (Radius = 11.5, x = +2.8)
  // 36 bulkhead bays + 6 radial elevator spokes + animated transit pods
  // =========================================================================
  const outerRing = makePart(
    'outerRing',
    new THREE.Vector3(2.2, 1.7, 0),
    new THREE.Vector3(2.8, 9.5, 6.2)
  );
  const outerRingRotor = new THREE.Group();
  outerRingRotor.position.x = 2.8;
  outerRing.add(outerRingRotor);
  const elevatorPods: Array<{ mesh: THREE.Mesh; phase: number }> = [];
  const outerStrobes: THREE.Mesh[] = [];

  {
    const R = 11.5;

    // Stationary central slip-ring bearing collar
    const bearingStatic = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.92, 1.92, 1.9, 24)),
      mats.armorDarkMat
    );
    bearingStatic.rotation.z = -Math.PI / 2;
    bearingStatic.position.x = 2.8;
    outerRing.add(bearingStatic);

    // Rotating hub collar
    const hubRotor = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(2.18, 2.18, 1.45, 24)),
      mats.hullMarkedMat
    );
    hubRotor.rotation.z = -Math.PI / 2;
    outerRingRotor.add(hubRotor);

    // Continuous main pressurized torus core + inner glowing tungsten-amber observation windows
    // Torus lies in X-Y by default -> rotateY(PI/2) puts it cleanly in Y-Z plane!
    const mainTorus = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(R, 0.72, 20, 72)),
      mats.habWindowMat
    );
    mainTorus.rotation.y = Math.PI / 2;
    outerRingRotor.add(mainTorus);

    // Outer armored gravity-floor deck band (r = 12.15)
    const floorBand = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(R + 0.76, R + 0.76, 1.36, 72, 1, true)),
      mats.hullMat
    );
    floorBand.rotation.z = -Math.PI / 2;
    outerRingRotor.add(floorBand);

    // Twin exterior service catwalk rails around perimeter
    const railGeo = trackGeo(new THREE.TorusGeometry(R + 0.92, 0.045, 8, 72));
    for (const rx of [-0.62, 0.62]) {
      const rail = new THREE.Mesh(railGeo, mats.trussMat);
      rail.rotation.y = Math.PI / 2;
      rail.position.x = rx;
      outerRingRotor.add(rail);
    }

    // 36 Arc-Uniform Structural Bulkhead Bays (InstancedMesh for crisp greebling & low draw calls)
    const bayCount = 36;
    const bulkheadGeo = trackGeo(new THREE.BoxGeometry(1.62, 1.66, 0.34));
    const bulkheadInst = new THREE.InstancedMesh(bulkheadGeo, mats.armorDarkMat, bayCount);

    const habCapGeo = trackGeo(new THREE.BoxGeometry(1.42, 0.36, 1.56));
    const habCapInst = new THREE.InstancedMesh(habCapGeo, mats.hullMarkedMat, bayCount);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < bayCount; i++) {
      const a = (i / bayCount) * Math.PI * 2;
      const cy = Math.cos(a) * R;
      const cz = Math.sin(a) * R;

      // Structural frame collar between bays
      dummy.position.set(0, cy, cz);
      dummy.rotation.set(-a, 0, 0);
      dummy.updateMatrix();
      bulkheadInst.setMatrixAt(i, dummy.matrix);

      // Outer armored bay hull shell
      const midA = a + Math.PI / bayCount;
      dummy.position.set(0, Math.cos(midA) * (R + 0.72), Math.sin(midA) * (R + 0.72));
      dummy.rotation.set(-midA, 0, 0);
      dummy.updateMatrix();
      habCapInst.setMatrixAt(i, dummy.matrix);

      // Every 3rd bay: external communication antenna spire + aviation navigation strobe
      if (i % 3 === 0) {
        const spire = new THREE.Mesh(
          trackGeo(new THREE.CylinderGeometry(0.025, 0.07, 1.05, 6)),
          mats.trussMat
        );
        spire.userData.noShadowCast = true;
        const rSpire = R + 1.32;
        spire.position.set(0, Math.cos(a) * rSpire, Math.sin(a) * rSpire);
        spire.rotation.x = a;
        outerRingRotor.add(spire);

        const isRed = (i / 3) % 2 === 0;
        const strobe = new THREE.Mesh(
          trackGeo(new THREE.SphereGeometry(0.085, 8, 8)),
          isRed ? strobeRedMat.clone() : strobeWhiteMat.clone()
        );
        strobe.userData.noShadowCast = true;
        materials.push(strobe.material as THREE.Material);
        const rTip = R + 1.86;
        strobe.position.set(0, Math.cos(a) * rTip, Math.sin(a) * rTip);
        outerRingRotor.add(strobe);
        outerStrobes.push(strobe);
      }
    }
    bulkheadInst.instanceMatrix.needsUpdate = true;
    habCapInst.instanceMatrix.needsUpdate = true;
    outerRingRotor.add(bulkheadInst, habCapInst);

    // 6 Heavy Armored Radial Spoke Elevator Shafts + Gliding Illuminated Transit Pods
    const spokeTubeGeo = trackGeo(new THREE.CylinderGeometry(0.28, 0.34, 8.8, 10));
    const spokeRailGeo = trackGeo(new THREE.BoxGeometry(0.14, 8.8, 0.14));
    const podGeo = trackGeo(new THREE.BoxGeometry(0.56, 0.86, 0.62));

    for (let s = 0; s < 6; s++) {
      const a = (s / 6) * Math.PI * 2;
      const spokeGroup = new THREE.Group();
      spokeGroup.rotation.x = a;
      outerRingRotor.add(spokeGroup);

      const tube = new THREE.Mesh(spokeTubeGeo, mats.hullMat);
      tube.position.y = 6.5;
      spokeGroup.add(tube);

      for (const rx of [-0.42, 0.42]) {
        const rail = new THREE.Mesh(spokeRailGeo, mats.trussMat);
        rail.position.set(rx, 6.5, 0);
        spokeGroup.add(rail);
      }

      // Gliding illuminated radial elevator pod
      const pod = new THREE.Mesh(podGeo, podGlowMat);
      pod.position.set(0, 6.5, 0);
      spokeGroup.add(pod);
      elevatorPods.push({ mesh: pod, phase: s * 1.05 });
    }

    enableShadow(outerRing);
  }

  // =========================================================================
  // SUBSYSTEM 4: Central Pressurized Axial Spine, Lattice Truss & Gold MLI Spheres
  // Axial span: x in [-7.8, +11.8]
  // =========================================================================
  const centralSpine = makePart(
    'centralSpine',
    new THREE.Vector3(0.0, -1.9, 0),
    new THREE.Vector3(5.8, -1.9, 1.5)
  );

  {
    // 4 Longitudinal Main Space-Frame Titanium Chords (x from -8.2 to +12.0)
    const spineLen = 20.2;
    const spineCenter = 1.9; // (-8.2 + 12.0) / 2
    const chordOffset = 1.02;
    const chordGeo = trackGeo(new THREE.CylinderGeometry(0.095, 0.095, spineLen, 8));
    chordGeo.rotateZ(-Math.PI / 2);

    for (const cy of [-chordOffset, chordOffset]) {
      for (const cz of [-chordOffset, chordOffset]) {
        const chord = new THREE.Mesh(chordGeo, mats.trussMat);
        chord.position.set(spineCenter, cy, cz);
        centralSpine.add(chord);
      }
    }

    // Open Space-Frame Cross-Bracing Lattice via single InstancedMesh (20 bays x 4 faces)
    const bays = 20;
    const bayLen = 1.0;
    const xStart = -8.1;
    // Per bay: 4 transverse struts + 4 diagonal cross struts = 8 struts -> 160 instances
    const strutGeo = trackGeo(new THREE.CylinderGeometry(0.048, 0.048, 1.0, 6));
    const totalStruts = (bays + 1) * 4 + bays * 4;
    const latticeInst = new THREE.InstancedMesh(strutGeo, mats.trussMat, totalStruts);

    let idx = 0;
    const pA = new THREE.Vector3();
    const pB = new THREE.Vector3();
    const mid = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const up = new THREE.Vector3(0, 1, 0);
    const quat = new THREE.Quaternion();
    const scale = new THREE.Vector3();
    const mat4 = new THREE.Matrix4();

    const addStrut = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
      pA.set(ax, ay, az);
      pB.set(bx, by, bz);
      mid.addVectors(pA, pB).multiplyScalar(0.5);
      dir.subVectors(pB, pA);
      const len = dir.length();
      dir.normalize();
      quat.setFromUnitVectors(up, dir);
      scale.set(1, len, 1);
      mat4.compose(mid, quat, scale);
      latticeInst.setMatrixAt(idx++, mat4);
    };

    const c = chordOffset;
    for (let b = 0; b <= bays; b++) {
      const x = xStart + b * bayLen;
      addStrut(x, -c, -c, x, c, -c);
      addStrut(x, c, -c, x, c, c);
      addStrut(x, c, c, x, -c, c);
      addStrut(x, -c, c, x, -c, -c);

      if (b < bays) {
        const nx = x + bayLen;
        // Alternating diagonal cross-bracing on all 4 truss faces
        if (b % 2 === 0) {
          addStrut(x, -c, c, nx, c, c);
          addStrut(x, c, -c, nx, -c, -c);
          addStrut(x, c, -c, nx, c, c);
          addStrut(x, -c, c, nx, -c, -c);
        } else {
          addStrut(x, c, c, nx, -c, c);
          addStrut(x, -c, -c, nx, c, -c);
          addStrut(x, c, c, nx, c, -c);
          addStrut(x, -c, -c, nx, -c, c);
        }
      }
    }
    latticeInst.count = idx;
    latticeInst.instanceMatrix.needsUpdate = true;
    centralSpine.add(latticeInst);

    // Central pressurized axial transfer tunnel (r = 0.72)
    const coreTube = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.72, 0.72, spineLen, 16)),
      mats.hullMat
    );
    coreTube.rotation.z = -Math.PI / 2;
    coreTube.position.x = spineCenter;
    centralSpine.add(coreTube);

    // Segmented White-Ceramic Hull Drums + Whipple Micrometeoroid Shield Baffles
    const drumPositions: Array<[number, number, number]> = [
      [0.45, 1.42, 1.5],
      [-3.45, 1.38, 1.3],
      [6.25, 1.48, 2.2],
    ];
    for (const [dx, dr, dl] of drumPositions) {
      const drum = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(dr, dr, dl, 20)),
        mats.hullMarkedMat
      );
      drum.rotation.z = -Math.PI / 2;
      drum.position.x = dx;
      centralSpine.add(drum);

      // Curved Whipple shield stand-off armor baffles
      for (const aOff of [0, Math.PI]) {
        const shield = new THREE.Mesh(
          trackGeo(
            new THREE.CylinderGeometry(dr + 0.22, dr + 0.22, dl * 0.86, 16, 1, true, aOff + 0.25, Math.PI * 0.68)
          ),
          mats.hullMat
        );
        shield.rotation.z = -Math.PI / 2;
        shield.position.x = dx;
        centralSpine.add(shield);
      }
    }

    // 16 Gleaming Crinkled Gold-Foil MLI Cryogenic Fuel Spheres in Structural Cradles
    // Strictly placed in guaranteed clearance zones: x = -7.05, +0.45, +5.45, +7.10
    const sphereClusters: Array<[number, number, number]> = [
      [-7.05, 0.78, 1.82],
      [0.45, 0.80, 1.86],
      [5.40, 0.84, 1.94],
      [7.15, 0.84, 1.94],
    ];
    const sphereGeo = trackGeo(new THREE.SphereGeometry(1.0, 28, 22));
    const cradleGeo = trackGeo(new THREE.TorusGeometry(1.04, 0.06, 8, 24));

    for (const [sx, sRad, rRadial] of sphereClusters) {
      for (let q = 0; q < 4; q++) {
        const a = (q * Math.PI) / 2 + Math.PI / 4;
        const sy = Math.cos(a) * rRadial;
        const sz = Math.sin(a) * rRadial;

        const tank = new THREE.Mesh(sphereGeo, mats.goldFoilMat);
        tank.scale.setScalar(sRad);
        tank.position.set(sx, sy, sz);
        centralSpine.add(tank);

        const cradle = new THREE.Mesh(cradleGeo, mats.trussMat);
        cradle.userData.noShadowCast = true;
        cradle.scale.setScalar(sRad);
        cradle.position.set(sx, sy, sz);
        cradle.rotation.y = Math.PI / 2;
        centralSpine.add(cradle);
      }
    }

    enableShadow(centralSpine);
  }

  // =========================================================================
  // SUBSYSTEM 5: Inner Counter-Rotating Cryo-Sleep & Ark Ring (Radius = 7.2, x = -1.9)
  // =========================================================================
  const innerRing = makePart(
    'innerRing',
    new THREE.Vector3(-1.8, 1.5, 0),
    new THREE.Vector3(-1.9, 6.2, -3.5)
  );
  const innerRingRotor = new THREE.Group();
  innerRingRotor.position.x = -1.9;
  innerRing.add(innerRingRotor);

  {
    const R = 7.2;

    const innerBearing = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.86, 1.86, 1.3, 20)),
      mats.armorDarkMat
    );
    innerBearing.rotation.z = -Math.PI / 2;
    innerBearing.position.x = -1.9;
    innerRing.add(innerBearing);

    // Toroidal ark spine
    const cryoTorus = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(R, 0.52, 16, 48)),
      mats.cryoVaultMat
    );
    cryoTorus.rotation.y = Math.PI / 2;
    innerRingRotor.add(cryoTorus);

    // 24 Modular White/Slate Cryo-Hibernation Vault Bays (InstancedMesh)
    const vaultCount = 24;
    const vaultGeo = trackGeo(new THREE.BoxGeometry(1.08, 0.92, 1.48));
    const vaultInst = new THREE.InstancedMesh(vaultGeo, mats.cryoVaultMat, vaultCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < vaultCount; i++) {
      const a = (i / vaultCount) * Math.PI * 2;
      dummy.position.set(0, Math.cos(a) * (R + 0.18), Math.sin(a) * (R + 0.18));
      dummy.rotation.set(-a, 0, 0);
      dummy.updateMatrix();
      vaultInst.setMatrixAt(i, dummy.matrix);
    }
    vaultInst.instanceMatrix.needsUpdate = true;
    innerRingRotor.add(vaultInst);

    // 6 Reinforced Radial Structural Ribs
    const ribGeo = trackGeo(new THREE.BoxGeometry(0.36, 5.1, 0.42));
    for (let s = 0; s < 6; s++) {
      const a = (s / 6) * Math.PI * 2 + Math.PI / 6;
      const rib = new THREE.Mesh(ribGeo, mats.trussMat);
      rib.position.set(0, Math.cos(a) * 4.35, Math.sin(a) * 4.35);
      rib.rotation.x = a;
      innerRingRotor.add(rib);
    }

    enableShadow(innerRing);
  }

  // =========================================================================
  // SUBSYSTEM 6: 8 Massive Articulated Photovoltaic Array Wings (4 Symmetrical Pairs)
  // Mounted at x = -4.85 along transverse boom z in [-16.2, +16.2]
  // =========================================================================
  const solarWings = makePart(
    'solarWings',
    new THREE.Vector3(-4.6, -0.7, 0),
    new THREE.Vector3(-4.85, -8.5, 12.2)
  );
  const solarPortBranch = new THREE.Group();
  const solarStbdBranch = new THREE.Group();
  solarWings.add(solarPortBranch, solarStbdBranch);
  const solarGimbalGroups: THREE.Group[] = [];

  {
    const xSolar = -4.85;

    const alphaCollar = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.96, 1.96, 1.05, 20)),
      mats.armorDarkMat
    );
    alphaCollar.rotation.z = -Math.PI / 2;
    alphaCollar.position.x = xSolar;
    solarWings.add(alphaCollar);

    // Transverse skeletal mast truss booms along -Z (port) and +Z (starboard)
    const boomGeo = trackGeo(new THREE.BoxGeometry(0.62, 0.62, 14.8));
    const portBoom = new THREE.Mesh(boomGeo, mats.trussMat);
    portBoom.position.set(xSolar, 0, -9.0);
    solarPortBranch.add(portBoom);

    const stbdBoom = new THREE.Mesh(boomGeo, mats.trussMat);
    stbdBoom.position.set(xSolar, 0, 9.0);
    solarStbdBranch.add(stbdBoom);

    // Build 4 symmetrical gimbal stations -> 8 massive dual-blanket solar wings!
    const zStations = [-14.8, -10.2, 10.2, 14.8];
    const blanketGeo = trackGeo(new THREE.BoxGeometry(0.055, 10.8, 1.32));
    const mastGeo = trackGeo(new THREE.CylinderGeometry(0.085, 0.11, 11.4, 8));
    const spreaderGeo = trackGeo(new THREE.BoxGeometry(0.12, 0.12, 3.1));
    const betaMotorGeo = trackGeo(new THREE.CylinderGeometry(0.52, 0.52, 0.88, 14));

    for (const zPos of zStations) {
      const parentBranch = zPos < 0 ? solarPortBranch : solarStbdBranch;
      const stationHolder = new THREE.Group();
      stationHolder.position.set(xSolar, 0, zPos);
      parentBranch.add(stationHolder);

      const betaHousing = new THREE.Mesh(betaMotorGeo, mats.goldFoilMat);
      stationHolder.add(betaHousing);

      const gimbal = new THREE.Group();
      // Tilt slightly toward key sun so individual solar cells flash crisply
      gimbal.rotation.z = 0.32;
      stationHolder.add(gimbal);
      solarGimbalGroups.push(gimbal);

      // Deploy Upper (+Y) and Lower (-Y) wings at each station -> 4 x 2 = 8 wings
      for (const dirY of [1, -1]) {
        const yCenter = dirY * 6.55;

        const mast = new THREE.Mesh(mastGeo, mats.trussMat);
        mast.position.y = yCenter;
        gimbal.add(mast);

        // Twin cobalt-gold silicon blankets flanking deployment mast
        for (const zSub of [-0.84, 0.84]) {
          const blanket = new THREE.Mesh(blanketGeo, mats.solarPanelMat);
          blanket.position.set(0, yCenter, zSub);
          gimbal.add(blanket);
        }

        // Tension spreader crossbars at root & tip
        for (const spY of [dirY * 1.1, dirY * 6.55, dirY * 12.0]) {
          const spreader = new THREE.Mesh(spreaderGeo, mats.trussMat);
          spreader.userData.noShadowCast = true;
          spreader.position.y = spY;
          gimbal.add(spreader);
        }
      }
    }

    enableShadow(solarWings);
  }

  // =========================================================================
  // SUBSYSTEM 7: Molten-Salt Thermal Radiator Fin Bank & Reactor Core
  // Axial span: x in [-13.3, -8.15]
  // =========================================================================
  const radiators = makePart(
    'radiators',
    new THREE.Vector3(-7.4, 1.1, 0),
    new THREE.Vector3(-10.7, 5.6, -3.2)
  );

  {
    // Central Heavy Fusion Reactor Core Pressure Drum
    const reactorDrum = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(1.78, 1.92, 4.9, 16)),
      mats.armorDarkMat
    );
    reactorDrum.rotation.z = -Math.PI / 2;
    reactorDrum.position.x = -10.7;
    radiators.add(reactorDrum);

    // Segmented white ceramic radiation shield collars
    for (const rx of [-9.1, -10.7, -12.3]) {
      const ring = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(2.02, 2.02, 0.58, 16)),
        mats.hullMarkedMat
      );
      ring.rotation.z = -Math.PI / 2;
      ring.position.x = rx;
      radiators.add(ring);
    }

    // 6 Glowing Cherry-Orange to Dull-Crimson Molten-Salt Radiator Wings (60 deg intervals)
    // Custom BufferGeometry so UV.x goes strictly 0 (hot manifold root) -> 1 (cool outer tip)!
    const finShapeGeo = (() => {
      const g = new THREE.BufferGeometry();
      // Swept aerospace trapezoidal blade in X-Y plane:
      // Root: y = 1.95, x in [-2.1, +2.1]; Tip: y = 7.65, x in [-2.55, +0.95]
      const pos = new Float32Array([
        -2.1, 1.95, 0,
         2.1, 1.95, 0,
         0.95, 7.65, 0,
        -2.55, 7.65, 0,
      ]);
      const uvs = new Float32Array([
        0.0, 0.0,
        0.0, 1.0,
        1.0, 1.0,
        1.0, 0.0,
      ]);
      const indices = [0, 1, 2, 0, 2, 3];
      g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      g.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      g.setIndex(indices);
      g.computeVertexNormals();
      return trackGeo(g);
    })();

    const boomEdgeGeo = trackGeo(new THREE.CylinderGeometry(0.08, 0.12, 5.8, 8));

    for (let f = 0; f < 6; f++) {
      const a = (f / 6) * Math.PI * 2 + Math.PI / 6;
      const finHolder = new THREE.Group();
      finHolder.position.x = -10.7;
      finHolder.rotation.x = a;
      radiators.add(finHolder);

      const panel = new THREE.Mesh(finShapeGeo, mats.radiatorMat);
      finHolder.add(panel);

      // Leading structural manifold boom
      const edgeBoom = new THREE.Mesh(boomEdgeGeo, mats.trussMat);
      edgeBoom.position.set(1.52, 4.8, 0);
      edgeBoom.rotation.z = 0.19;
      finHolder.add(edgeBoom);
    }

    enableShadow(radiators, true, false);
  }

  // =========================================================================
  // SUBSYSTEM 8: Aft Fusion Propulsion Cluster (Twin Triple-Bell Magnetic Nozzles)
  // Axial span: x in [-17.0, -13.4]
  // =========================================================================
  const aftThrusters = makePart(
    'aftThrusters',
    new THREE.Vector3(-10.4, -0.9, 0),
    new THREE.Vector3(-15.6, -1.2, 1.3)
  );
  const overdriveProjectorTip = new THREE.Object3D();

  {
    // Heavy octagonal thrust bulkhead & magnetic confinement block
    const thrustBlock = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(2.15, 2.38, 1.8, 8)),
      mats.armorDarkMat
    );
    thrustBlock.rotation.z = -Math.PI / 2;
    thrustBlock.position.x = -14.25;
    aftThrusters.add(thrustBlock);

    // Gold-foil cryogenic helium-3 injector accumulators around thrust block
    const accGeo = trackGeo(new THREE.SphereGeometry(0.46, 16, 14));
    for (let k = 0; k < 6; k++) {
      const a = (k / 6) * Math.PI * 2;
      const acc = new THREE.Mesh(accGeo, mats.goldFoilMat);
      acc.position.set(-14.1, Math.cos(a) * 2.25, Math.sin(a) * 2.25);
      aftThrusters.add(acc);
    }

    // Sculpted parabolic fusion thruster bell via LatheGeometry
    const bellPts: THREE.Vector2[] = [];
    for (let i = 0; i <= 14; i++) {
      const t = i / 14;
      const r = 0.24 + Math.pow(t, 0.72) * 0.54;
      const y = t * 1.85;
      bellPts.push(new THREE.Vector2(r, y));
    }
    const bellGeo = trackGeo(new THREE.LatheGeometry(bellPts, 24));
    bellGeo.rotateZ(Math.PI / 2); // Nozzle mouth opens toward -X!

    const coilGeo = trackGeo(new THREE.TorusGeometry(0.56, 0.055, 8, 20));
    coilGeo.rotateY(Math.PI / 2);

    const throatCoreGeo = trackGeo(new THREE.SphereGeometry(0.26, 14, 12));

    const plumeGeo = trackGeo(new THREE.CylinderGeometry(0.16, 0.72, 7.6, 18, 1, true));
    plumeGeo.translate(0, -3.8, 0);
    plumeGeo.rotateZ(-Math.PI / 2); // Extends aft toward -X

    // Twin Triple-Bell Cluster: Port Triad (z = -1.12) & Starboard Triad (z = +1.12)
    const triadOffsets: Array<[number, number]> = [
      // Port triad
      [0.72, -1.12],
      [-0.48, -1.68],
      [-0.48, -0.56],
      // Starboard triad
      [0.72, 1.12],
      [-0.48, 1.68],
      [-0.48, 0.56],
    ];

    for (const [ny, nz] of triadOffsets) {
      const bellGroup = new THREE.Group();
      bellGroup.position.set(-15.15, ny, nz);
      aftThrusters.add(bellGroup);

      const bell = new THREE.Mesh(bellGeo, mats.thrusterBellMat);
      bellGroup.add(bell);

      // External magnetic-confinement torus coils
      for (const cx of [-0.55, -1.15]) {
        const coil = new THREE.Mesh(coilGeo, mats.trussMat);
        coil.position.x = cx;
        const s = cx < -0.8 ? 1.18 : 0.92;
        coil.scale.set(1, s, s);
        bellGroup.add(coil);
      }

      // Glowing plasma fusion throat
      const core = new THREE.Mesh(throatCoreGeo, thrusterCoreMat);
      core.position.x = -0.32;
      bellGroup.add(core);

      // Volumetric ion-fusion exhaust plume
      const plume = new THREE.Mesh(plumeGeo, plumeMat);
      plume.position.x = -0.45;
      bellGroup.add(plume);
    }

    // Ventral-Aft High-Energy Ignition Projector Dish (for "Space 点燃木星")
    const projArm = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.22, 0.34, 1.2, 12)),
      mats.armorDarkMat
    );
    projArm.position.set(-14.6, -1.95, -0.95);
    projArm.rotation.x = -0.45;
    aftThrusters.add(projArm);

    overdriveProjectorTip.position.set(-15.0, -2.15, -1.35);
    aftThrusters.add(overdriveProjectorTip);

    enableShadow(aftThrusters, true, false);
  }

  // =========================================================================
  // CAD Explode Engineering Datum Guide Lines (Axial Centerline + Radial Ticks)
  // =========================================================================
  const cadGuideGroup = new THREE.Group();
  cadGuideGroup.visible = false;
  root.add(cadGuideGroup);

  const cadLinePositions = new Float32Array((1 + parts.length * 2) * 6);
  const cadLineGeo = trackGeo(new THREE.BufferGeometry());
  cadLineGeo.setAttribute('position', new THREE.BufferAttribute(cadLinePositions, 3));
  const cadLineMat = trackMat(
    new THREE.LineBasicMaterial({
      color: new THREE.Color('#4cc9ff'),
      transparent: true,
      opacity: 0.55,
      depthWrite: false,
    })
  );
  const cadLines = new THREE.LineSegments(cadLineGeo, cadLineMat);
  cadLines.frustumCulled = false;
  cadGuideGroup.add(cadLines);

  // =========================================================================
  // 8 Bilingual Aerospace CAD Callout Definitions (4 Left + 4 Right)
  // =========================================================================
  const calloutSpecs: Array<{
    partId: string;
    code: string;
    en: string;
    title: string;
    spec: string;
    side: 'left' | 'right';
  }> = [
    {
      partId: 'aftThrusters',
      code: 'SYS-08 // AFT-PROP',
      en: 'FUSION THRUSTER CLUSTER',
      title: '尾部磁约束聚变推进簇',
      spec: '双联三钟罩氦-3重核聚变喷管 · 高能引燃投射阵列',
      side: 'left',
    },
    {
      partId: 'radiators',
      code: 'SYS-07 // THERM-RAD',
      en: 'MOLTEN-SALT RADIATOR BANK',
      title: '熔盐热辐射散热翼阵',
      spec: '6 翼碳陶液态金属热管翼面 · 反应堆废热红外辐射排散',
      side: 'left',
    },
    {
      partId: 'solarWings',
      code: 'SYS-06 // PV-ARRAY',
      en: 'ARTICULATED SOLAR WINGS',
      title: '巨型铰接光伏帆板阵',
      spec: '4 对双轴追日砷化镓硅帆板 · 铜金母线阵列辅助供电',
      side: 'left',
    },
    {
      partId: 'innerRing',
      code: 'SYS-05 // ARK-CRYO',
      en: 'INNER CRYO-SLEEP ARK RING',
      title: '内层休眠与火种离心环',
      spec: '半径 720m 反向对转角动量平衡环 · 30万受精卵与火种基因库',
      side: 'left',
    },
    {
      partId: 'outerRing',
      code: 'SYS-03 // HAB-RING',
      en: 'OUTER HABITATION MEGARING',
      title: '外层居住离心重力大环',
      spec: '直径 2.3km / 36 扇区增压居住环 · 6 轴径向电梯模拟地球重力',
      side: 'right',
    },
    {
      partId: 'centralSpine',
      code: 'SYS-04 // AXIAL-SPINE',
      en: 'CENTRAL TRUSS & FUEL SPINE',
      title: '中央主桁架脊柱与燃料贮箱',
      spec: '2.5km 钛合金空间桁架 · 惠普尔防陨护盾与 16 组金箔低温球罐',
      side: 'right',
    },
    {
      partId: 'dockingHub',
      code: 'SYS-02 // DOCK-HUB',
      en: '4-WAY HEAVY DOCKING HUB',
      title: '四向重型停泊十字舱',
      spec: '四向微重力停泊对接口 · 脐带机械臂与标准化轨道货柜挂架',
      side: 'right',
    },
    {
      partId: 'commandCore',
      code: 'SYS-01 // CMD-550W',
      en: 'COMMAND CORE & MOSS 550W',
      title: '领航指令舱与 MOSS 核心',
      spec: '六棱装甲全景领航舰桥 · 550W 量子计算核心与单眼红光光学穹顶',
      side: 'right',
    },
  ];

  const callouts: CalloutDefinition[] = calloutSpecs.map((spec) => {
    const part = parts.find((p) => p.id === spec.partId)!;
    const anchorWorld = new THREE.Vector3();
    return {
      id: spec.partId,
      code: spec.code,
      en: spec.en,
      title: spec.title,
      spec: spec.spec,
      side: spec.side,
      anchorWorld,
      getAnchorWorld: () => {
        anchorWorld.copy(part.baseAnchor).applyMatrix4(part.group.matrixWorld);
        return anchorWorld;
      },
    };
  });

  const mossLocal = new THREE.Vector3(15.85, -0.14, 0.62);
  const mossWorldPos = new THREE.Vector3();
  const beamOriginWorld = new THREE.Vector3();

  const update = (
    time: number,
    _dt: number,
    explodeProgress: number,
    ignitionProgress: number,
    weather: WeatherMode
  ) => {
    // Smooth cubic ease for CAD explode separation
    const p = Math.max(0, Math.min(1, explodeProgress));
    const eased = p * p * (3 - 2 * p);

    for (const part of parts) {
      part.group.position.copy(part.delta).multiplyScalar(eased);
    }
    // Radially split port/starboard solar array branches slightly during explode
    solarPortBranch.position.z = -2.2 * eased;
    solarStbdBranch.position.z = 2.2 * eased;

    // Update CAD Datum Guide Lines when exploding
    if (eased > 0.01) {
      cadGuideGroup.visible = true;
      cadLineMat.opacity = 0.55 * eased;
      const arr = cadLineGeo.attributes.position.array as Float32Array;
      // Line 0: Main axial centerline datum from x = -28 to x = +26
      arr[0] = -28.0;
      arr[1] = 0;
      arr[2] = 0;
      arr[3] = 26.5;
      arr[4] = 0;
      arr[5] = 0;

      let ptr = 6;
      for (const part of parts) {
        const bx = part.baseAnchor.x;
        const by = part.baseAnchor.y;
        const bz = part.baseAnchor.z;
        const ex = bx + part.group.position.x;
        const ey = by + part.group.position.y;
        const ez = bz + part.group.position.z;

        // Displacement leader from original datum anchor to exploded anchor
        arr[ptr++] = bx;
        arr[ptr++] = by;
        arr[ptr++] = bz;
        arr[ptr++] = ex;
        arr[ptr++] = ey;
        arr[ptr++] = ez;

        // Radial drop tick down to central X-axis datum
        arr[ptr++] = ex;
        arr[ptr++] = ey;
        arr[ptr++] = ez;
        arr[ptr++] = ex;
        arr[ptr++] = 0;
        arr[ptr++] = 0;
      }
      cadLineGeo.attributes.position.needsUpdate = true;
    } else {
      cadGuideGroup.visible = false;
    }

    // Counter-Rotating Gravity Centrifuge Rings (strictly around X spine axis)
    outerRingRotor.rotation.x = time * 0.135;
    innerRingRotor.rotation.x = -time * 0.215;

    // Animated Radial Elevator Pods gliding between hub (r=2.8) and rim (r=10.1)
    for (const pod of elevatorPods) {
      const s = 0.5 + 0.5 * Math.sin(time * 0.65 + pod.phase);
      pod.mesh.position.y = 2.85 + s * 7.25;
    }

    // Rotating docking alignment beacons
    for (let i = 0; i < dockingBeaconGroups.length; i++) {
      dockingBeaconGroups[i].rotation.y = time * (i % 2 === 0 ? 1.1 : -1.1);
    }

    // MOSS 550W Red Eye Pulse (urgent rapid pulse during ignition overdrive or solar flare alert!)
    const isUrgent = ignitionProgress > 0.01 || weather === 'flare';
    const mossPulse = isUrgent
      ? 2.2 + 1.35 * Math.abs(Math.sin(time * 8.5))
      : 1.95 + 0.55 * Math.sin(time * 2.1);
    mossEyeMat.emissiveIntensity = mossPulse;

    // Perimeter aviation strobes & emergency flare strobes
    for (let i = 0; i < outerStrobes.length; i++) {
      const m = outerStrobes[i].material as THREE.MeshStandardMaterial;
      if (weather === 'flare') {
        const sweep = Math.sin(time * 6.0 - i * 0.75) > 0.2 ? 2.8 : 0.25;
        m.emissive.set('#ff2a14');
        m.emissiveIntensity = sweep;
      } else {
        const blink = Math.sin(time * 3.2 + i * 1.3) > 0.65 ? 2.3 : 0.35;
        m.emissive.set(i % 2 === 0 ? '#ff3624' : '#e6f4ff');
        m.emissiveIntensity = blink;
      }
    }

    // Molten-Salt Radiator Wings thermal load pulse (hotter in Solar Flare & Ignition Overdrive)
    const baseThermal = weather === 'flare' ? 1.85 : 1.28;
    const ignBoost = Math.sin(Math.min(1, ignitionProgress) * Math.PI) * 0.95;
    mats.radiatorMat.emissiveIntensity =
      baseThermal + 0.16 * Math.sin(time * 1.5) + ignBoost;

    // Aft Fusion Plume intensity
    plumeMat.uniforms.uTime.value = time;
    plumeMat.uniforms.uPower.value =
      0.85 + 0.12 * Math.sin(time * 7.0) + Math.sin(Math.min(1, ignitionProgress) * Math.PI) * 1.15;

    // Update world-space references
    root.updateMatrixWorld(true);
    const cmdPart = parts.find((pt) => pt.id === 'commandCore')!;
    mossWorldPos.copy(mossLocal).applyMatrix4(cmdPart.group.matrixWorld);
    overdriveProjectorTip.getWorldPosition(beamOriginWorld);
  };

  return {
    root,
    callouts,
    mossWorldPos,
    beamOriginWorld,
    update,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
