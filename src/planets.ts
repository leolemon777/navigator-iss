import * as THREE from 'three';
import type { WeatherMode } from './types';

export interface PlanetaryBackdrop {
  root: THREE.Group;
  setWeather: (mode: WeatherMode) => void;
  update: (time: number, dt: number, ignitionProgress: number, stationBeamOrigin: THREE.Vector3) => void;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GLSL_NOISE = /* glsl */ `
float hash31(vec3 p) {
  p = fract(p * vec3(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3(vec3 x) {
  vec3 i = floor(x);
  vec3 f = fract(x);
  f = f * f * (3.0 - 2.0 * f);

  return mix(
    mix(mix(hash31(i + vec3(0,0,0)), hash31(i + vec3(1,0,0)), f.x),
        mix(hash31(i + vec3(0,1,0)), hash31(i + vec3(1,1,0)), f.x), f.y),
    mix(mix(hash31(i + vec3(0,0,1)), hash31(i + vec3(1,0,1)), f.x),
        mix(hash31(i + vec3(0,1,1)), hash31(i + vec3(1,1,1)), f.x), f.y),
    f.z
  );
}

float fbm4(vec3 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += a * noise3(p);
    p = p * 2.04 + vec3(17.1, 31.7, 11.3);
    a *= 0.5;
  }
  return v;
}
`;

export function createPlanetaryBackdrop(): PlanetaryBackdrop {
  const root = new THREE.Group();
  root.name = 'CosmicBackdrop';

  const disposables: Array<{ dispose: () => void }> = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  // =========================================================================
  // 1. Deep Crisp Starfield + Faint Inclined Milky Way Dust Band
  // =========================================================================
  const starCount = 6500;
  const starPos = new Float32Array(starCount * 3);
  const starCol = new Float32Array(starCount * 3);
  const starSize = new Float32Array(starCount);
  const rng = mulberry32(20770501);

  const milkyTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.38, -0.32, 0.54));
  const tmpV = new THREE.Vector3();

  for (let i = 0; i < starCount; i++) {
    const isBand = i < 2600;
    let u = rng() * 2 - 1;
    if (isBand) {
      u = (rng() - 0.5) * 0.30 + (rng() - 0.5) * 0.14;
    }
    const theta = rng() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0.0, 1.0 - u * u));
    const rad = 640 + rng() * 80;
    tmpV.set(rad * s * Math.cos(theta), rad * u, rad * s * Math.sin(theta));
    if (isBand) tmpV.applyQuaternion(milkyTilt);

    starPos[i * 3] = tmpV.x;
    starPos[i * 3 + 1] = tmpV.y;
    starPos[i * 3 + 2] = tmpV.z;

    const temp = rng();
    const c = new THREE.Color();
    if (temp < 0.24) c.setRGB(0.66, 0.82, 1.0);
    else if (temp < 0.68) c.setRGB(0.95, 0.96, 1.0);
    else if (temp < 0.88) c.setRGB(1.0, 0.92, 0.8);
    else c.setRGB(1.0, 0.76, 0.54);

    const lum = isBand ? 0.38 + Math.pow(rng(), 2.0) * 0.62 : 0.48 + Math.pow(rng(), 2.3) * 0.52;
    starCol[i * 3] = c.r * lum;
    starCol[i * 3 + 1] = c.g * lum;
    starCol[i * 3 + 2] = c.b * lum;

    starSize[i] = isBand ? 1.0 + Math.pow(rng(), 3.0) * 2.5 : 1.15 + Math.pow(rng(), 2.8) * 3.1;
  }

  const starGeo = track(new THREE.BufferGeometry());
  starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
  starGeo.setAttribute('aColor', new THREE.BufferAttribute(starCol, 3));
  starGeo.setAttribute('aSize', new THREE.BufferAttribute(starSize, 1));

  const starMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        varying vec3 vColor;
        varying float vTwinkle;
        uniform float uTime;
        uniform float uPixelRatio;
        void main() {
          vColor = aColor;
          float phase = dot(position, vec3(0.037, 0.053, 0.029));
          vTwinkle = 0.86 + 0.14 * sin(uTime * 1.4 + phase);
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * uPixelRatio, 1.0, 6.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vColor;
        varying float vTwinkle;
        void main() {
          vec2 uv = gl_PointCoord - vec2(0.5);
          float d = length(uv) * 2.0;
          if (d > 1.0) discard;
          float core = pow(max(1.0 - d, 1e-5), 2.2);
          gl_FragColor = vec4(vColor * vTwinkle * core, core);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const starPoints = new THREE.Points(starGeo, starMat);
  starPoints.frustumCulled = false;
  root.add(starPoints);

  // =========================================================================
  // 2. Colossal Banded Jupiter + Great Red Spot + Atmospheric Fresnel Rim
  // Positioned lower-left so curved Jovian limb & deep starry space split frame!
  // =========================================================================
  const jupiterGroup = new THREE.Group();
  jupiterGroup.position.set(-232, -104, -245);
  root.add(jupiterGroup);

  const sunDirUniform = { value: new THREE.Vector3(0.68, 0.40, 0.61).normalize() };

  const jupiterSurfaceMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: sunDirUniform,
        uIgnitionGlow: { value: 0 },
        uImpactDir: { value: new THREE.Vector3(0.84, 0.50, 0.22).normalize() },
        uEclipseTint: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;
        void main() {
          vLocalPos = normalize(position + vec3(1e-6, 0.0, 0.0));
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * vLocalPos + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uTime;
        uniform vec3 uSunDir;
        uniform float uIgnitionGlow;
        uniform vec3 uImpactDir;
        uniform float uEclipseTint;

        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;

        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 p = normalize(vLocalPos + vec3(1e-6, 0.0, 0.0));

          // Slight axial tilt for dramatic diagonal cloud bands across curved limb
          vec3 tp = normalize(vec3(p.x * 0.96 - p.y * 0.28, p.x * 0.28 + p.y * 0.96, p.z) + vec3(1e-6, 0.0, 0.0));
          float lat = asin(clamp(tp.y, -0.999, 0.999));
          float lon = atan(tp.x, tp.z);

          float zonalFlow = sin(lat * 18.0) * 0.16 + cos(lat * 8.0) * 0.09;
          float drift = uTime * 0.014 * (1.0 + sin(lat * 13.0) * 0.65);

          // Great Red Spot positioned prominently on upper-right visible hemisphere
          vec2 grsCenter = vec2(0.48, 0.16);
          vec2 dGrs = vec2(lon - grsCenter.x, (lat - grsCenter.y) * 1.9);
          dGrs.x = mod(dGrs.x + 3.14159265, 6.2831853) - 3.14159265;
          float grsR = length(dGrs * vec2(2.4, 3.2));
          float grsMask = exp(-grsR * grsR * 1.55);

          float swirlAngle = grsMask * 4.2 - uTime * 0.09 * grsMask;
          float cs = cos(swirlAngle);
          float sn = sin(swirlAngle);
          vec2 swirled = mat2(cs, -sn, sn, cs) * dGrs;

          vec3 samplePos = vec3(
            (lon + drift + zonalFlow) * 3.4 + swirled.x * grsMask * 2.8,
            lat * 13.5 + swirled.y * grsMask * 3.2,
            uTime * 0.012
          );
          float turb1 = fbm4(samplePos);
          float turb2 = fbm4(samplePos * 2.5 + vec3(turb1 * 1.8, -turb1 * 1.3, 4.2));

          float bandCoord = lat * 11.2 + (turb1 - 0.5) * 1.15 + (turb2 - 0.5) * 0.52;
          float b1 = sin(bandCoord * 3.14159);
          float b2 = cos(bandCoord * 6.28318 + turb2 * 2.5);

          // High-contrast cinema Jovian palette (never washed out pale cream!)
          vec3 colCream = vec3(0.82, 0.71, 0.56);
          vec3 colOchre = vec3(0.74, 0.43, 0.19);
          vec3 colRust  = vec3(0.49, 0.16, 0.08);
          vec3 colSlate = vec3(0.24, 0.17, 0.17);

          vec3 cloudCol = mix(colOchre, colCream, smoothstep(-0.25, 0.72, b1));
          cloudCol = mix(cloudCol, colRust, smoothstep(0.05, 0.82, b2) * 0.76);
          cloudCol = mix(cloudCol, colSlate, smoothstep(0.56, 0.92, turb2) * 0.48);

          // Great Red Spot vortex coloration
          float grsSpiral = fbm4(vec3(swirled * 15.0, uTime * 0.04));
          vec3 grsCol = mix(vec3(0.68, 0.15, 0.07), vec3(0.92, 0.39, 0.16), grsSpiral);
          float collar = smoothstep(0.96, 0.68, grsR) * smoothstep(0.35, 0.68, grsR);
          cloudCol = mix(cloudCol, colCream * 1.05, collar * 0.52);
          cloudCol = mix(cloudCol, grsCol, smoothstep(0.88, 0.16, grsR));

          vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float ndl = dot(n, normalize(uSunDir + vec3(1e-6, 0.0, 0.0)));
          float lit = smoothstep(-0.16, 0.82, ndl);
          float ndv = max(dot(n, viewDir), 0.0);
          float limbDark = pow(max(ndv, 1e-5), 0.42);

          float fresnel = pow(max(1.0 - ndv, 1e-5), 3.4);
          vec3 rimCol = mix(vec3(0.94, 0.50, 0.18), vec3(0.98, 0.25, 0.11), uEclipseTint);

          vec3 finalCol = cloudCol * (lit * 0.88 + 0.02) * limbDark;
          finalCol += rimCol * fresnel * smoothstep(-0.20, 0.60, ndl) * 0.75;

          // Controlled Jovian Ignition expanding plasma shockwave on upper limb (ZERO whiteout!)
          if (uIgnitionGlow > 0.001) {
            float impDot = max(dot(p, normalize(uImpactDir + vec3(1e-6, 0.0, 0.0))), 0.0);
            float angDist = acos(clamp(impDot, -0.9999, 0.9999));
            float ringRadius = uIgnitionGlow * 0.40;
            float shockRing = exp(-pow((angDist - ringRadius) / 0.036, 2.0));
            float secondRing = exp(-pow((angDist - ringRadius * 0.62) / 0.028, 2.0)) * 0.65;
            float coreFlash = exp(-angDist * 9.5) * (1.0 - uIgnitionGlow * 0.45);
            float ignFade = sin(clamp(uIgnitionGlow, 0.0, 1.0) * 3.14159265);
            vec3 fireCol = mix(vec3(0.96, 0.40, 0.10), vec3(0.45, 0.86, 1.0), coreFlash * 0.55);
            finalCol = mix(finalCol, fireCol * 1.15, clamp((shockRing + secondRing + coreFlash) * ignFade * 0.88, 0.0, 0.92));
          }

          gl_FragColor = vec4(clamp(finalCol, 0.0, 1.15), 1.0);
        }
      `,
    })
  );

  const jupiterRadius = 194;
  const jupiterGeo = track(new THREE.SphereGeometry(jupiterRadius, 96, 72));
  const jupiterMesh = new THREE.Mesh(jupiterGeo, jupiterSurfaceMat);
  jupiterGroup.add(jupiterMesh);

  const jupiterAtmoMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: sunDirUniform,
        uHaloColor: { value: new THREE.Color('#e87c38') },
        uIntensity: { value: 0.78 },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * position + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        uniform vec3 uHaloColor;
        uniform float uIntensity;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 viewDir = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float rim = clamp(1.0 + dot(n, viewDir) * 2.25, 0.0, 1.0);
          float glow = pow(max(rim, 1e-5), 3.1);
          float sunFacing = smoothstep(-0.30, 0.65, dot(n, normalize(uSunDir + vec3(1e-6, 0.0, 0.0))));
          float alpha = glow * sunFacing * uIntensity;
          gl_FragColor = vec4(uHaloColor * alpha, alpha);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const jupiterAtmo = new THREE.Mesh(
    track(new THREE.SphereGeometry(jupiterRadius * 1.038, 72, 56)),
    jupiterAtmoMat
  );
  jupiterGroup.add(jupiterAtmo);

  // =========================================================================
  // 3. Distant Frozen Earth Crescent + Roche-Limit Captured Gas Stream
  // Framed cleanly in the upper-right dark starry sky arching down into Jupiter!
  // =========================================================================
  const rocheGroup = new THREE.Group();
  root.add(rocheGroup);

  const distantEarthPos = new THREE.Vector3(-12, 24, -212);
  const distantEarthMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: sunDirUniform,
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormal = normalize(mat3(modelMatrix) * position + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform vec3 uSunDir;
        varying vec3 vNormal;
        varying vec3 vWorldPos;
        void main() {
          vec3 n = normalize(vNormal + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float c = fbm4(n * 4.5);
          vec3 iceCol = mix(vec3(0.32, 0.54, 0.78), vec3(0.86, 0.94, 1.0), smoothstep(0.35, 0.72, c));
          float lit = smoothstep(-0.18, 0.75, dot(n, normalize(uSunDir + vec3(1e-6, 0.0, 0.0))));
          float fres = pow(max(1.0 - max(dot(n, vd), 0.0), 1e-5), 2.8);
          vec3 col = iceCol * (lit * 0.90 + 0.04) + vec3(0.28, 0.78, 1.0) * fres * 0.95;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    })
  );
  const distantEarthMesh = new THREE.Mesh(
    track(new THREE.SphereGeometry(6.8, 40, 32)),
    distantEarthMat
  );
  distantEarthMesh.position.copy(distantEarthPos);
  rocheGroup.add(distantEarthMesh);

  // Curved Volumetric Plasma-Gas Accretion Ribbon arching across open starry sky from Earth -> Jupiter limb
  const shockImpactPos = new THREE.Vector3(-64, 14, -186);
  const streamCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-12, 24, -211),
    new THREE.Vector3(-28, 28, -203),
    new THREE.Vector3(-46, 24, -194),
    shockImpactPos.clone(),
    new THREE.Vector3(-86, -2, -178),
    new THREE.Vector3(-112, -26, -170),
  ]);

  const gasStreamMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIgnition: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vUv = uv;
          float flare = mix(0.25, 2.25, pow(max(uv.x, 1e-5), 1.1));
          vec3 displaced = position + normal * (flare - 1.0) * 2.8;
          vec4 wp = modelMatrix * vec4(displaced, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * normal + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uTime;
        uniform float uIgnition;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;

        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float radialSoft = pow(max(abs(dot(n, vd)), 1e-5), 1.85);

          vec3 flowCoord = vec3(vUv.x * 10.0 - uTime * 0.34, vUv.y * 5.0, uTime * 0.09);
          float f1 = fbm4(flowCoord);
          float f2 = fbm4(flowCoord * 2.4 + vec3(f1 * 1.9, 0.0, 3.1));
          float filaments = smoothstep(0.28, 0.80, f1 * 0.58 + f2 * 0.48);

          float endMask = smoothstep(0.0, 0.08, vUv.x) * smoothstep(1.0, 0.84, vUv.x);

          vec3 colCyan = vec3(0.28, 0.78, 1.0);
          vec3 colAmber = vec3(0.95, 0.54, 0.20);
          vec3 streamCol = mix(colCyan, colAmber, smoothstep(0.32, 0.88, vUv.x));

          float intensity = 0.85;
          if (uIgnition > 0.001) {
            float ignPulse = sin(clamp(uIgnition, 0.0, 1.0) * 3.14159265);
            float burnWave = exp(-pow((vUv.x - 0.78) / (0.14 + uIgnition * 0.36), 2.0));
            streamCol = mix(streamCol, vec3(1.0, 0.62, 0.18), burnWave * ignPulse * 0.90);
            intensity += burnWave * ignPulse * 0.55;
          }

          float alpha = clamp(radialSoft * filaments * endMask * intensity, 0.0, 0.90);
          gl_FragColor = vec4(streamCol * alpha, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
  );

  const streamTubeOuter = new THREE.Mesh(
    track(new THREE.TubeGeometry(streamCurve, 96, 5.2, 24, false)),
    gasStreamMat
  );
  const streamTubeCore = new THREE.Mesh(
    track(new THREE.TubeGeometry(streamCurve, 96, 2.2, 18, false)),
    gasStreamMat
  );
  rocheGroup.add(streamTubeOuter, streamTubeCore);

  // =========================================================================
  // 4. Jovian Ignition High-Energy Overdrive Plasma Beam & Controlled Shockwave
  // =========================================================================
  const ignitionGroup = new THREE.Group();
  ignitionGroup.visible = false;
  root.add(ignitionGroup);

  const beamGeo = track(new THREE.CylinderGeometry(0.32, 2.15, 1.0, 20, 1, true));
  beamGeo.translate(0, 0.5, 0);
  beamGeo.rotateX(Math.PI * 0.5);

  const beamMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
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
        uniform float uIntensity;
        varying vec2 vUv;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float edge = pow(max(abs(dot(n, vd)), 1e-5), 2.1);
          float pulse = 0.82 + 0.18 * sin(vUv.y * 48.0 - uTime * 30.0);
          float taper = smoothstep(0.0, 0.03, vUv.y) * smoothstep(1.0, 0.85, vUv.y);
          vec3 col = mix(vec3(0.98, 0.50, 0.16), vec3(0.38, 0.86, 1.0), smoothstep(0.65, 0.0, vUv.y));
          float a = clamp(edge * pulse * taper * uIntensity, 0.0, 0.88);
          gl_FragColor = vec4(col * a, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    })
  );
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  ignitionGroup.add(beamMesh);

  // Normal-blended fiery plasma shockwave ring at Jupiter's dark upper limb -> 0% whiteout!
  const shockPlaneMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uProgress: { value: 0 },
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uProgress;
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float ang = atan(vUv.y, vUv.x);
          float turb = fbm4(vec3(cos(ang) * 3.5, sin(ang) * 3.5, r * 4.0 - uTime * 0.6));

          float ringR = 0.14 + uProgress * 0.74;
          float ring1 = exp(-pow((r + (turb - 0.5) * 0.08 - ringR) / 0.065, 2.0));
          float ring2 = exp(-pow((r - ringR * 0.58) / 0.055, 2.0)) * 0.65;
          float core = exp(-r * 6.5) * (1.0 - uProgress * 0.4);
          float fade = sin(clamp(uProgress, 0.0, 1.0) * 3.14159265);

          vec3 colOuter = vec3(0.95, 0.36, 0.09);
          vec3 colMid   = vec3(1.0, 0.68, 0.22);
          vec3 colCore  = vec3(0.62, 0.90, 1.0);

          vec3 col = mix(colOuter, colMid, clamp(ring1 + core, 0.0, 1.0));
          col = mix(col, colCore, clamp(core * 0.85, 0.0, 1.0));

          float a = clamp((ring1 * 0.85 + ring2 * 0.55 + core * 0.90) * fade * (1.0 - r * r), 0.0, 0.88);
          gl_FragColor = vec4(col, a);
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
    })
  );
  const shockPlane = new THREE.Mesh(track(new THREE.PlaneGeometry(78, 78)), shockPlaneMat);
  shockPlane.position.copy(shockImpactPos);
  shockPlane.lookAt(20, 10, 35);
  ignitionGroup.add(shockPlane);

  // =========================================================================
  // 5. Frozen Earth Limb + Twilight Terminator + 10,000 Engines + Polar Aurora
  // =========================================================================
  const frozenEarthGroup = new THREE.Group();
  frozenEarthGroup.position.set(-54, -252, -118);
  frozenEarthGroup.visible = false;
  root.add(frozenEarthGroup);

  const earthRadius = 224;
  // Twilight crescent sun on left limb so right/center reveals dark night-side 10,000 Planetary Engines & Aurora!
  const earthSunDir = new THREE.Vector3(-0.86, 0.18, -0.48).normalize();

  const frozenEarthMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSunDir: { value: earthSunDir },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;
        void main() {
          vLocalPos = normalize(position + vec3(1e-6, 0.0, 0.0));
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * vLocalPos + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uTime;
        uniform vec3 uSunDir;
        varying vec3 vNormalWorld;
        varying vec3 vLocalPos;
        varying vec3 vWorldPos;

        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 p = normalize(vLocalPos + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));

          float cont = fbm4(p * 4.5 + vec3(1.7, 2.3, 0.8));
          float ridge = fbm4(p * 18.0 + vec3(cont * 1.5));
          float isLand = smoothstep(0.42, 0.54, cont);

          vec3 frozenOcean = mix(vec3(0.16, 0.28, 0.44), vec3(0.46, 0.64, 0.82), ridge * 0.75);
          vec3 glacialLand = mix(vec3(0.54, 0.66, 0.78), vec3(0.86, 0.93, 1.0), smoothstep(0.28, 0.82, ridge));
          vec3 surfaceCol = mix(frozenOcean, glacialLand, isLand);

          float clouds = fbm4(p * 8.0 + vec3(uTime * 0.008, 0.0, -uTime * 0.005));
          float cloudMask = smoothstep(0.52, 0.82, clouds) * 0.48;
          surfaceCol = mix(surfaceCol, vec3(0.92, 0.97, 1.0), cloudMask);

          float ndl = dot(n, normalize(uSunDir + vec3(1e-6, 0.0, 0.0)));
          float day = smoothstep(-0.12, 0.68, ndl);
          float nightMask = smoothstep(0.22, -0.18, ndl);

          float ndv = max(dot(n, vd), 0.0);
          float fresnel = pow(max(1.0 - ndv, 1e-5), 3.0);
          vec3 rayleigh = vec3(0.16, 0.68, 1.0) * fresnel * (0.38 + 0.62 * smoothstep(-0.45, 0.55, ndl));

          // Soft icy earthshine on night hemisphere so glacial continents & 10,000 engines pop
          vec3 col = surfaceCol * (day * 0.86 + 0.035) + rayleigh;

          // 10,000 Planetary Engines: crisp pinpoint cyan-blue plasma beacons across night continents!
          vec3 gridP = p * 130.0;
          vec3 cellId = floor(gridP);
          vec3 cellUv = fract(gridP) - vec3(0.5);
          float h = hash31(cellId);
          if (h > 0.48 && isLand > 0.22) {
            vec3 jitter = vec3(hash31(cellId + 7.1), hash31(cellId + 13.7), hash31(cellId + 29.3)) - 0.5;
            float dPt = length(cellUv - jitter * 0.45);
            float beacon = smoothstep(0.23, 0.03, dPt);
            float pulse = 0.82 + 0.18 * sin(uTime * 3.2 + h * 40.0);
            col += vec3(0.35, 0.90, 1.0) * beacon * nightMask * pulse * (1.0 - cloudMask * 0.35) * 1.95;
          }

          gl_FragColor = vec4(clamp(col, 0.0, 1.15), 1.0);
        }
      `,
    })
  );
  const frozenEarthMesh = new THREE.Mesh(
    track(new THREE.SphereGeometry(earthRadius, 96, 72)),
    frozenEarthMat
  );
  frozenEarthGroup.add(frozenEarthMesh);

  // Electric Sapphire-Cyan Rayleigh Atmospheric Horizon Halo
  const earthAtmoMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uSunDir: { value: earthSunDir },
      },
      vertexShader: /* glsl */ `
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec4 wp = modelMatrix * vec4(position, 1.0);
          vWorldPos = wp.xyz;
          vNormalWorld = normalize(mat3(modelMatrix) * position + vec3(1e-6, 0.0, 0.0));
          gl_Position = projectionMatrix * viewMatrix * wp;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uSunDir;
        varying vec3 vNormalWorld;
        varying vec3 vWorldPos;
        void main() {
          vec3 n = normalize(vNormalWorld + vec3(1e-6, 0.0, 0.0));
          vec3 vd = normalize(cameraPosition - vWorldPos + vec3(1e-6, 0.0, 0.0));
          float rim = clamp(1.0 + dot(n, vd) * 2.2, 0.0, 1.0);
          float glow = pow(max(rim, 1e-5), 2.8);
          float sunMask = smoothstep(-0.55, 0.55, dot(n, normalize(uSunDir + vec3(1e-6, 0.0, 0.0))));
          vec3 haloCol = mix(vec3(0.08, 0.46, 0.98), vec3(0.36, 0.88, 1.0), glow);
          float a = glow * (0.38 + 0.62 * sunMask) * 0.95;
          gl_FragColor = vec4(haloCol * a, a);
        }
      `,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  const earthAtmoMesh = new THREE.Mesh(
    track(new THREE.SphereGeometry(earthRadius * 1.034, 72, 56)),
    earthAtmoMat
  );
  frozenEarthGroup.add(earthAtmoMesh);

  // Shimmering Polar Aurora Curtains skimming right above the visible Frozen Earth horizon limb!
  const auroraMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        uniform float uTime;
        void main() {
          vUv = uv;
          float wave = sin(uv.x * 28.0 + uTime * 0.8) * 1.8 + cos(uv.x * 15.0 - uTime * 0.6) * 1.4;
          vec3 p = position + vec3(0.0, 0.0, wave);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float rays = fbm4(vec3(vUv.x * 38.0 + uTime * 0.25, vUv.y * 1.6, uTime * 0.16));
          float streak = pow(max(rays, 1e-5), 1.85);
          float vert = smoothstep(0.0, 0.18, vUv.y) * pow(max(1.0 - vUv.y, 1e-5), 1.65);
          float arcFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
          vec3 cBottom = vec3(0.14, 0.84, 0.74);
          vec3 cMid    = vec3(0.26, 0.72, 1.00);
          vec3 cTop    = vec3(0.52, 0.36, 0.94);
          vec3 col = mix(cBottom, cMid, smoothstep(0.10, 0.50, vUv.y));
          col = mix(col, cTop, smoothstep(0.50, 0.92, vUv.y));
          float a = clamp(streak * vert * arcFade * 0.88, 0.0, 0.85);
          gl_FragColor = vec4(col * a, a);
        }
      `,
      side: THREE.DoubleSide,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );

  // Place curved aurora ribbons right above the visible horizon crest
  for (let k = 0; k < 2; k++) {
    const auroraGeo = track(
      new THREE.CylinderGeometry(118 + k * 10, 126 + k * 10, 22 + k * 4, 96, 1, true, -0.55, 1.10)
    );
    const auroraRibbon = new THREE.Mesh(auroraGeo, auroraMat);
    auroraRibbon.position.set(14 + k * 8, earthRadius + 4 + k * 3, 28 + k * 10);
    auroraRibbon.rotation.y = Math.PI;
    auroraRibbon.rotation.x = -0.14;
    frozenEarthGroup.add(auroraRibbon);
  }

  // =========================================================================
  // 6. Solar Helium Flash Alert: Blazing Corona + Solar Wind Particle Streaks
  // =========================================================================
  const flareGroup = new THREE.Group();
  flareGroup.visible = false;
  root.add(flareGroup);

  const coronaMat = track(
    new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv * 2.0 - 1.0;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        ${GLSL_NOISE}
        uniform float uTime;
        varying vec2 vUv;
        void main() {
          float r = length(vUv);
          if (r > 1.0) discard;
          float ang = atan(vUv.y, vUv.x);

          float rayNoise = fbm4(vec3(cos(ang) * 4.5, sin(ang) * 4.5, r * 3.2 - uTime * 0.35));
          float fineRays = fbm4(vec3(ang * 6.0, r * 5.2 - uTime * 0.55, uTime * 0.15));

          float core = exp(-r * 6.5) * 0.88;
          float innerCorona = exp(-r * 2.7) * (0.45 + 0.55 * rayNoise);
          float outerStreamers = pow(max(1.0 - r, 1e-5), 2.0) * smoothstep(0.30, 0.84, fineRays) * 0.62;

          vec3 colCore = vec3(1.0, 0.84, 0.55);
          vec3 colMid  = vec3(0.96, 0.40, 0.12);
          vec3 colRim  = vec3(0.66, 0.11, 0.07);

          vec3 col = mix(colRim, colMid, smoothstep(0.75, 0.22, r));
          col = mix(col, colCore, smoothstep(0.24, 0.04, r));

          float intensity = clamp(core + innerCorona * 0.72 + outerStreamers, 0.0, 0.92);
          float alpha = intensity * smoothstep(1.0, 0.70, r);
          gl_FragColor = vec4(col * intensity, alpha);
        }
      `,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    })
  );
  // Placed in upper-right sky behind forward command bridge within Hero frustum!
  const coronaQuad = new THREE.Mesh(track(new THREE.PlaneGeometry(185, 185)), coronaMat);
  coronaQuad.position.set(14, 18, -195);
  coronaQuad.lookAt(20, 12, 38);
  flareGroup.add(coronaQuad);

  // High-Energy Solar Wind Particle Streaks streaming past station
  const streakCount = 320;
  const streakPositions = new Float32Array(streakCount * 6);
  const streakSeeds: Array<{ x: number; y: number; z: number; speed: number; len: number }> = [];
  const srng = mulberry32(911550);
  for (let i = 0; i < streakCount; i++) {
    streakSeeds.push({
      x: (srng() - 0.5) * 95,
      y: (srng() - 0.5) * 56,
      z: (srng() - 0.5) * 80,
      speed: 24 + srng() * 34,
      len: 2.2 + srng() * 4.5,
    });
  }
  const streakGeo = track(new THREE.BufferGeometry());
  streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPositions, 3));
  const streakMat = track(
    new THREE.LineBasicMaterial({
      color: new THREE.Color('#ff8348'),
      transparent: true,
      opacity: 0.48,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    })
  );
  const streakLines = new THREE.LineSegments(streakGeo, streakMat);
  streakLines.frustumCulled = false;
  flareGroup.add(streakLines);

  let currentMode: WeatherMode = 'jupiter';
  const windDir = new THREE.Vector3(-0.78, -0.32, 0.54).normalize();

  const setWeather = (mode: WeatherMode) => {
    currentMode = mode;
    if (mode === 'jupiter') {
      jupiterGroup.visible = true;
      jupiterGroup.position.set(-232, -104, -245);
      jupiterGroup.scale.setScalar(1.0);
      sunDirUniform.value.set(0.68, 0.40, 0.61).normalize();
      jupiterSurfaceMat.uniforms.uEclipseTint.value = 0.0;
      jupiterAtmoMat.uniforms.uHaloColor.value.set('#e87c38');
      jupiterAtmoMat.uniforms.uIntensity.value = 0.78;

      rocheGroup.visible = true;
      frozenEarthGroup.visible = false;
      flareGroup.visible = false;
    } else if (mode === 'earth') {
      jupiterGroup.visible = true;
      jupiterGroup.position.set(-185, 42, -390);
      jupiterGroup.scale.setScalar(0.14);
      sunDirUniform.value.set(-0.62, 0.48, 0.62).normalize();
      jupiterSurfaceMat.uniforms.uEclipseTint.value = 0.0;
      jupiterAtmoMat.uniforms.uHaloColor.value.set('#e87c38');
      jupiterAtmoMat.uniforms.uIntensity.value = 0.45;

      rocheGroup.visible = false;
      frozenEarthGroup.visible = true;
      flareGroup.visible = false;
    } else {
      jupiterGroup.visible = true;
      jupiterGroup.position.set(-195, -92, -255);
      jupiterGroup.scale.setScalar(0.94);
      sunDirUniform.value.set(0.76, 0.42, -0.49).normalize();
      jupiterSurfaceMat.uniforms.uEclipseTint.value = 1.0;
      jupiterAtmoMat.uniforms.uHaloColor.value.set('#ff4a1f');
      jupiterAtmoMat.uniforms.uIntensity.value = 0.85;

      rocheGroup.visible = false;
      frozenEarthGroup.visible = false;
      flareGroup.visible = true;
    }
  };

  setWeather('jupiter');

  const update = (
    time: number,
    _dt: number,
    ignitionProgress: number,
    stationBeamOrigin: THREE.Vector3
  ) => {
    starMat.uniforms.uTime.value = time;
    jupiterSurfaceMat.uniforms.uTime.value = time;
    jupiterSurfaceMat.uniforms.uIgnitionGlow.value = ignitionProgress;
    gasStreamMat.uniforms.uTime.value = time;
    gasStreamMat.uniforms.uIgnition.value = ignitionProgress;
    frozenEarthMat.uniforms.uTime.value = time;
    auroraMat.uniforms.uTime.value = time;
    coronaMat.uniforms.uTime.value = time;

    if (ignitionProgress > 0.001) {
      ignitionGroup.visible = true;
      const beamBurst = Math.sin(Math.min(1.0, ignitionProgress * 1.15) * Math.PI);
      beamMat.uniforms.uTime.value = time;
      beamMat.uniforms.uIntensity.value = Math.max(0, beamBurst) * 0.88;

      beamMesh.position.copy(stationBeamOrigin);
      const dist = stationBeamOrigin.distanceTo(shockImpactPos);
      beamMesh.scale.set(1, 1, dist);
      beamMesh.lookAt(shockImpactPos);

      shockPlaneMat.uniforms.uProgress.value = ignitionProgress;
      shockPlaneMat.uniforms.uTime.value = time;
      const sScale = 0.42 + ignitionProgress * 1.18;
      shockPlane.scale.setScalar(sScale);
    } else {
      ignitionGroup.visible = false;
    }

    if (currentMode === 'flare') {
      const arr = streakGeo.attributes.position.array as Float32Array;
      for (let i = 0; i < streakCount; i++) {
        const s = streakSeeds[i];
        const travel = ((time * s.speed + i * 7.3) % 110) - 55;
        const px = s.x + windDir.x * travel;
        const py = s.y + windDir.y * travel;
        const pz = s.z + windDir.z * travel;

        const idx = i * 6;
        arr[idx] = px;
        arr[idx + 1] = py;
        arr[idx + 2] = pz;
        arr[idx + 3] = px - windDir.x * s.len;
        arr[idx + 4] = py - windDir.y * s.len;
        arr[idx + 5] = pz - windDir.z * s.len;
      }
      streakGeo.attributes.position.needsUpdate = true;
    }
  };

  return {
    root,
    setWeather,
    update,
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
