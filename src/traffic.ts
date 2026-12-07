import * as THREE from 'three';
import type { PBRTextureBundle } from './textures';

export interface OrbitalTraffic {
  root: THREE.Group;
  update: (time: number, dt: number, explodeProgress: number) => void;
  dispose: () => void;
}

interface ShuttleLane {
  curve: THREE.CatmullRomCurve3;
  speed: number;
  offset: number;
  scale: number;
}

export function createOrbitalTraffic(mats: PBRTextureBundle): OrbitalTraffic {
  const root = new THREE.Group();
  root.name = 'OrbitalShuttleTraffic';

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

  // 16 collision-free closed 3D Bézier/Catmull-Rom orbital approach & departure lanes
  const lanes: ShuttleLane[] = [];

  // 6 Docking Cross-Hub & Forward Command flyby lanes (prominently visible in Detail & Hero!)
  for (let i = 0; i < 6; i++) {
    const a0 = (i / 6) * Math.PI * 2 + 0.35;
    const rNear = 6.6 + (i % 2) * 1.4;
    const rMid = 14.2 + (i % 3) * 1.6;
    const pts = [
      new THREE.Vector3(10.2, Math.cos(a0) * rNear, Math.sin(a0) * rNear),
      new THREE.Vector3(15.6, Math.cos(a0 + 0.5) * (rNear + 1.8), Math.sin(a0 + 0.5) * (rNear + 1.8)),
      new THREE.Vector3(18.8, Math.cos(a0 + 1.2) * (rNear + 3.2), Math.sin(a0 + 1.2) * (rNear + 3.2)),
      new THREE.Vector3(11.5, Math.cos(a0 + 2.0) * rMid, Math.sin(a0 + 2.0) * rMid),
      new THREE.Vector3(3.2, Math.cos(a0 + 2.9) * (rMid + 1.2), Math.sin(a0 + 2.9) * (rMid + 1.2)),
      new THREE.Vector3(6.8, Math.cos(a0 + 4.4) * (rNear + 3.8), Math.sin(a0 + 4.4) * (rNear + 3.8)),
    ];
    lanes.push({
      curve: new THREE.CatmullRomCurve3(pts, true, 'catmullrom', 0.5),
      speed: 0.026 + (i % 3) * 0.006,
      offset: i / 6,
      scale: 0.85 + (i % 2) * 0.25,
    });
  }

  // 6 Outer Habitation Ring patrol & personnel ferry lanes
  for (let i = 0; i < 6; i++) {
    const tilt = (i - 2.5) * 0.24;
    const rOrbit = 14.5 + (i % 3) * 1.8;
    const xBase = 2.8 + (i % 2 === 0 ? 1.8 : -1.4);
    const pts: THREE.Vector3[] = [];
    for (let s = 0; s < 8; s++) {
      const ang = (s / 8) * Math.PI * 2 * (i % 2 === 0 ? 1 : -1);
      pts.push(
        new THREE.Vector3(
          xBase + Math.sin(ang * 2) * 2.4 + Math.cos(ang) * tilt * 3.0,
          Math.cos(ang) * rOrbit,
          Math.sin(ang) * rOrbit
        )
      );
    }
    lanes.push({
      curve: new THREE.CatmullRomCurve3(pts, true),
      speed: 0.022 + (i % 3) * 0.005,
      offset: (i * 0.19) % 1,
      scale: 0.9 + (i % 3) * 0.15,
    });
  }

  // 4 Heavy Cryogenic Fuel Tugs patrolling full station length outside solar wings
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const rOuter = 17.6 + (i % 2) * 1.8;
    const pts = [
      new THREE.Vector3(-14.5, Math.cos(a) * 9.5, Math.sin(a) * 9.5),
      new THREE.Vector3(-5.0, Math.cos(a + 0.4) * rOuter, Math.sin(a + 0.4) * rOuter),
      new THREE.Vector3(4.5, Math.cos(a + 0.9) * rOuter, Math.sin(a + 0.9) * rOuter),
      new THREE.Vector3(12.5, Math.cos(a + 1.5) * 8.5, Math.sin(a + 1.5) * 8.5),
      new THREE.Vector3(4.5, Math.cos(a + 2.5) * rOuter, Math.sin(a + 2.5) * rOuter),
      new THREE.Vector3(-6.0, Math.cos(a + 3.4) * rOuter, Math.sin(a + 3.4) * rOuter),
    ];
    lanes.push({
      curve: new THREE.CatmullRomCurve3(pts, true),
      speed: 0.017 + i * 0.003,
      offset: i * 0.27,
      scale: 1.22,
    });
  }

  const count = lanes.length; // 16 shuttles & tugs

  // Angular hard-sci-fi fuselage (+Z forward)
  const hullGeo = trackGeo(new THREE.ConeGeometry(0.19, 0.78, 6));
  hullGeo.rotateX(Math.PI / 2);

  // Swept delta wing / cargo saddle (+Z forward)
  const wingGeo = trackGeo(new THREE.BoxGeometry(0.66, 0.055, 0.32));

  // Gold propellant saddle pod
  const podGeo = trackGeo(new THREE.CylinderGeometry(0.09, 0.09, 0.38, 10));
  podGeo.rotateX(Math.PI / 2);

  // Cyan engine glow dot (-Z aft)
  const engineMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#66e0ff'),
    })
  );
  const engineGeo = trackGeo(new THREE.SphereGeometry(0.085, 8, 8));

  // Alternating red/amber navigation strobe dot
  const strobeMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#ffffff'),
    })
  );
  const strobeGeo = trackGeo(new THREE.SphereGeometry(0.055, 8, 8));

  // Faint cyan RCS thruster puffs (2 per craft)
  const rcsMat = trackMat(
    new THREE.MeshBasicMaterial({
      color: new THREE.Color('#7ce8ff'),
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const rcsGeo = trackGeo(new THREE.ConeGeometry(0.075, 0.34, 8, 1, true));

  const hullInst = new THREE.InstancedMesh(hullGeo, mats.hullMat, count);
  const wingInst = new THREE.InstancedMesh(wingGeo, mats.armorDarkMat, count);
  const podInst = new THREE.InstancedMesh(podGeo, mats.goldFoilMat, count);
  const engineInst = new THREE.InstancedMesh(engineGeo, engineMat, count);
  const strobeInst = new THREE.InstancedMesh(strobeGeo, strobeMat, count);
  const rcsInst = new THREE.InstancedMesh(rcsGeo, rcsMat, count * 2);

  // Per-instance color support for navigation strobes (red / amber blink)
  const cRed = new THREE.Color('#ff3b24');
  const cAmber = new THREE.Color('#ffaa2b');
  const cDim = new THREE.Color('#20100c');
  for (let i = 0; i < count; i++) {
    strobeInst.setColorAt(i, i % 2 === 0 ? cRed : cAmber);
  }

  root.add(hullInst, wingInst, podInst, engineInst, strobeInst, rcsInst);

  const pos = new THREE.Vector3();
  const nextPos = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const up = new THREE.Vector3(0, 1, 0);
  const dummy = new THREE.Object3D();
  const offsetVec = new THREE.Vector3();

  const update = (time: number, _dt: number, explodeProgress: number) => {
    const radialExpand = 1.0 + explodeProgress * 0.45;

    for (let i = 0; i < count; i++) {
      const lane = lanes[i];
      const u = (time * lane.speed + lane.offset) % 1.0;
      const uNext = (u + 0.004) % 1.0;

      lane.curve.getPointAt(u, pos);
      lane.curve.getPointAt(uNext, nextPos);

      pos.y *= radialExpand;
      pos.z *= radialExpand;
      nextPos.y *= radialExpand;
      nextPos.z *= radialExpand;

      dir.subVectors(nextPos, pos).normalize();

      // Main fuselage
      dummy.position.copy(pos);
      dummy.up.copy(up);
      dummy.lookAt(nextPos);
      dummy.scale.setScalar(lane.scale);
      dummy.updateMatrix();
      hullInst.setMatrixAt(i, dummy.matrix);

      // Winglet / structural crossbar slightly aft
      offsetVec.set(0, -0.02 * lane.scale, -0.10 * lane.scale).applyQuaternion(dummy.quaternion);
      dummy.position.copy(pos).add(offsetVec);
      dummy.updateMatrix();
      wingInst.setMatrixAt(i, dummy.matrix);

      // Gold fuel saddle tank dorsal
      offsetVec.set(0, 0.11 * lane.scale, -0.06 * lane.scale).applyQuaternion(dummy.quaternion);
      dummy.position.copy(pos).add(offsetVec);
      dummy.updateMatrix();
      podInst.setMatrixAt(i, dummy.matrix);

      // Aft cyan ion engine glow
      offsetVec.set(0, 0, -0.42 * lane.scale).applyQuaternion(dummy.quaternion);
      dummy.position.copy(pos).add(offsetVec);
      const pulse = 0.85 + 0.25 * Math.sin(time * 16.0 + i * 2.1);
      dummy.scale.setScalar(lane.scale * pulse);
      dummy.updateMatrix();
      engineInst.setMatrixAt(i, dummy.matrix);

      // Dorsal alternating Red/Amber navigation strobe
      offsetVec.set(0, 0.18 * lane.scale, 0.05 * lane.scale).applyQuaternion(dummy.quaternion);
      dummy.position.copy(pos).add(offsetVec);
      const strobeOn = Math.sin(time * 5.2 + i * 1.7) > 0.52;
      dummy.scale.setScalar(strobeOn ? lane.scale * 1.15 : lane.scale * 0.45);
      dummy.updateMatrix();
      strobeInst.setMatrixAt(i, dummy.matrix);
      strobeInst.setColorAt(i, strobeOn ? (i % 2 === 0 ? cRed : cAmber) : cDim);

      // Intermittent faint cyan RCS attitude-control thruster puffs (port / starboard)
      for (let side = 0; side < 2; side++) {
        const rcsIdx = i * 2 + side;
        const puffWave = Math.sin(time * 4.3 + i * 2.9 + side * 3.14);
        const puffActive = puffWave > 0.72 ? (puffWave - 0.72) / 0.28 : 0.0;
        const sign = side === 0 ? 1 : -1;
        offsetVec
          .set(sign * 0.34 * lane.scale, 0, 0.08 * lane.scale)
          .applyQuaternion(dummy.quaternion);
        dummy.position.copy(pos).add(offsetVec);
        dummy.rotateZ(sign * Math.PI * 0.5);
        dummy.scale.setScalar(lane.scale * puffActive);
        dummy.updateMatrix();
        rcsInst.setMatrixAt(rcsIdx, dummy.matrix);
        // Restore orientation for next iteration
        dummy.lookAt(nextPos);
      }
    }

    hullInst.instanceMatrix.needsUpdate = true;
    wingInst.instanceMatrix.needsUpdate = true;
    podInst.instanceMatrix.needsUpdate = true;
    engineInst.instanceMatrix.needsUpdate = true;
    strobeInst.instanceMatrix.needsUpdate = true;
    if (strobeInst.instanceColor) strobeInst.instanceColor.needsUpdate = true;
    rcsInst.instanceMatrix.needsUpdate = true;
  };

  return {
    root,
    update,
    dispose: () => {
      geometries.forEach((g) => g.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}
