import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { DioramaMetrics, DioramaStateOptions, ViewMode, WeatherMode } from './types';
import { createOrbitalEnvironments, createStationMaterials } from './textures';
import { createPlanetaryBackdrop } from './planets';
import { createNavigatorStation } from './station';
import { createOrbitalTraffic } from './traffic';
import { createCinemaPostPipeline } from './postprocessing';
import { createOrbitalAudio } from './audio';
import { createHUDController } from './hud';

interface CameraPreset {
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

const CAMERA_PRESETS: Record<ViewMode, CameraPreset> = {
  // 1 巨构全景: Sweeping elevated three-quarter framing cleanly above bottom dock against Jupiter/Earth limb
  hero: {
    pos: new THREE.Vector3(22.8, 13.0, 41.2),
    target: new THREE.Vector3(-0.6, -1.15, 0.0),
  },
  // 2 离心环与 MOSS 特写: Dramatic close-up beside MOSS 550W red eye, docking traffic, gold tanks & glowing habitation ring
  detail: {
    pos: new THREE.Vector3(19.35, 1.15, 5.55),
    target: new THREE.Vector3(10.8, 0.45, 0.10),
  },
  // 4 空间站轴向拆解: Clean orthographic-like wide framing between 4 Left + 4 Right CAD Callout Cards
  explode: {
    pos: new THREE.Vector3(-0.8, 14.2, 64.0),
    target: new THREE.Vector3(-0.8, -0.4, 0.0),
  },
};

const WEATHER_ORDER: WeatherMode[] = ['jupiter', 'earth', 'flare'];

function bootstrap() {
  const container = document.getElementById('canvas-container')!;
  const initW = window.innerWidth || 1440;
  const initH = window.innerHeight || 810;

  // WebGLRenderer configured strictly for Chrome Metal / ANGLE WebGL2 safety
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false,
  });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(initW, initH);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap; // Strictly THREE.PCFShadowMap
  renderer.info.autoReset = false;
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#04060b');

  const camera = new THREE.PerspectiveCamera(43, initW / initH, 0.25, 1600);
  camera.position.copy(CAMERA_PRESETS.hero.pos);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.065;
  controls.rotateSpeed = 0.72;
  controls.zoomSpeed = 0.85;
  controls.panSpeed = 0.75;
  controls.minDistance = 4.5;
  controls.maxDistance = 120.0;
  controls.target.copy(CAMERA_PRESETS.hero.target);
  controls.update();

  // Procedural Canvas2D PBR Materials + Orbital PMREM Environment Maps
  const stationMats = createStationMaterials(renderer);
  const orbitalEnvs = createOrbitalEnvironments(renderer);
  scene.environment = orbitalEnvs.jupiter;
  scene.environmentIntensity = 0.85;

  // Harsh Orbital Lighting Contrast (Solar Directional Shadow Key + Planetary Bounce Fill)
  const sunLight = new THREE.DirectionalLight('#fff6ea', 3.45);
  sunLight.position.set(28, 19, 24);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(2048, 2048);
  sunLight.shadow.camera.left = -24;
  sunLight.shadow.camera.right = 24;
  sunLight.shadow.camera.top = 18;
  sunLight.shadow.camera.bottom = -18;
  sunLight.shadow.camera.near = 4;
  sunLight.shadow.camera.far = 96;
  sunLight.shadow.bias = -0.0005;
  sunLight.shadow.normalBias = 0.025;
  scene.add(sunLight);

  const bounceLight = new THREE.DirectionalLight('#e8843c', 1.38);
  bounceLight.position.set(-24, -16, -22);
  scene.add(bounceLight);

  const hemiFill = new THREE.HemisphereLight('#38527a', '#6e3b1e', 0.42);
  scene.add(hemiFill);

  // Build Cosmic Planetary Backdrop, 2.5km Navigator ISS Megastructure & Live Orbital Traffic
  const backdrop = createPlanetaryBackdrop();
  scene.add(backdrop.root);

  const station = createNavigatorStation(stationMats);
  scene.add(station.root);

  const traffic = createOrbitalTraffic(stationMats);
  scene.add(traffic.root);

  // Cinema Optical Post-Processing Pipeline
  const postPipeline = createCinemaPostPipeline(renderer, scene, camera, initW, initH);

  // Deep-Space Procedural WebAudio Engine
  const audio = createOrbitalAudio();

  // Simulation State
  let currentView: ViewMode = 'hero';
  let currentWeather: WeatherMode = 'jupiter';
  let simTime = 0.0;
  let explodeProgress = 0.0;
  let targetExplode = 0.0;
  let hudHidden = false;
  let autoOrbit = true;
  let userDragging = false;

  // Jovian Ignition Sequence State (Duration = 4.8s, Peak = 2.4s -> progress = 0.5)
  const IGNITION_DURATION = 4.8;
  let igniting = false;
  let ignitionTimer = 0.0;
  let ignitionProgress = 0.0;

  // Camera smooth transition state for interactive button clicks
  let camTransitioning = false;
  const camGoalPos = CAMERA_PRESETS.hero.pos.clone();
  const camGoalTarget = CAMERA_PRESETS.hero.target.clone();

  controls.addEventListener('start', () => {
    userDragging = true;
    camTransitioning = false;
    audio.unlockIfActive();
  });
  controls.addEventListener('end', () => {
    userDragging = false;
  });

  const applyWeatherLighting = (mode: WeatherMode) => {
    currentWeather = mode;
    backdrop.setWeather(mode);
    scene.environment = orbitalEnvs[mode];

    if (mode === 'jupiter') {
      scene.environmentIntensity = 0.82;
      sunLight.color.set('#fff5e6');
      sunLight.intensity = 3.05;
      sunLight.position.set(28, 19, 24);

      bounceLight.color.set('#e88038');
      bounceLight.intensity = 1.38;
      bounceLight.position.set(-24, -16, -22);

      hemiFill.color.set('#38527a');
      hemiFill.groundColor.set('#7a3e1d');
      hemiFill.intensity = 0.40;
      renderer.toneMappingExposure = 1.05;
    } else if (mode === 'earth') {
      scene.environmentIntensity = 0.82;
      sunLight.color.set('#f4f8ff');
      sunLight.intensity = 2.75;
      sunLight.position.set(-26, 20, 24);

      bounceLight.color.set('#45b8ff');
      bounceLight.intensity = 1.48;
      bounceLight.position.set(6, -26, -14);

      hemiFill.color.set('#4478a6');
      hemiFill.groundColor.set('#1f5a88');
      hemiFill.intensity = 0.45;
      renderer.toneMappingExposure = 1.04;
    } else {
      scene.environmentIntensity = 0.86;
      sunLight.color.set('#ffb470');
      sunLight.intensity = 3.35;
      sunLight.position.set(26, 16, -20);

      bounceLight.color.set('#ff4e22');
      bounceLight.intensity = 1.45;
      bounceLight.position.set(-20, -12, 22);

      hemiFill.color.set('#6e2c22');
      hemiFill.groundColor.set('#4a1912');
      hemiFill.intensity = 0.42;
      renderer.toneMappingExposure = 1.03;
    }
  };

  const selectViewInteractive = (view: ViewMode, immediate = false) => {
    currentView = view;
    targetExplode = view === 'explode' ? 1.0 : 0.0;
    const preset = CAMERA_PRESETS[view];
    camGoalPos.copy(preset.pos);
    camGoalTarget.copy(preset.target);

    if (immediate) {
      explodeProgress = targetExplode;
      camera.position.copy(preset.pos);
      controls.target.copy(preset.target);
      controls.update();
      camTransitioning = false;
    } else {
      camTransitioning = true;
    }
    syncHUD();
  };

  const triggerIgniteSequence = () => {
    // Ensure Jupiter Roche-limit gas stream is visible or trigger overdrive in current mood
    igniting = true;
    ignitionTimer = 0.0;
    ignitionProgress = 0.01;
    audio.triggerIgnition();
    syncHUD();
  };

  const hud = createHUDController(station.callouts, {
    onSelectView: (v) => {
      audio.unlockIfActive();
      selectViewInteractive(v, false);
    },
    onSelectWeather: (w) => {
      audio.unlockIfActive();
      applyWeatherLighting(w);
      syncHUD();
    },
    onCycleWeather: () => {
      audio.unlockIfActive();
      const idx = WEATHER_ORDER.indexOf(currentWeather);
      const next = WEATHER_ORDER[(idx + 1) % WEATHER_ORDER.length];
      applyWeatherLighting(next);
      syncHUD();
    },
    onTriggerIgnite: () => {
      audio.unlockIfActive();
      triggerIgniteSequence();
    },
    onToggleAudio: () => audio.toggle(),
    onToggleHud: () => {
      hudHidden = !hudHidden;
      syncHUD();
    },
  });

  function syncHUD() {
    hud.syncState({
      view: currentView,
      weather: currentWeather,
      hudHidden,
      igniting,
      audioOn: audio.isEnabled(),
    });
  }

  applyWeatherLighting('jupiter');
  syncHUD();

  // FPS & Render Telemetry Tracking
  let smoothedFps = 60.0;
  let lastTriangles = 0;
  let lastDrawCalls = 0;

  const stepSimulation = (dt: number) => {
    const safeDt = Math.max(0.0, Math.min(dt, 2.0));
    simTime += safeDt;

    if (safeDt > 1e-4 && safeDt < 0.25) {
      const instFps = 1.0 / safeDt;
      smoothedFps = smoothedFps * 0.88 + instFps * 0.12;
    }

    // Smooth explode interpolation
    if (Math.abs(explodeProgress - targetExplode) > 1e-4) {
      const speed = 1.65;
      if (explodeProgress < targetExplode) {
        explodeProgress = Math.min(targetExplode, explodeProgress + safeDt * speed);
      } else {
        explodeProgress = Math.max(targetExplode, explodeProgress - safeDt * speed);
      }
    } else {
      explodeProgress = targetExplode;
    }

    // Jovian Ignition Overdrive sequence progression
    if (igniting) {
      ignitionTimer += safeDt;
      ignitionProgress = Math.min(1.0, ignitionTimer / IGNITION_DURATION);
      if (ignitionTimer >= IGNITION_DURATION) {
        igniting = false;
        ignitionTimer = 0.0;
        ignitionProgress = 0.0;
        syncHUD();
      }
    }

    // Smooth camera preset transition or serene orbital drift
    if (camTransitioning && safeDt > 0) {
      const alpha = 1.0 - Math.exp(-safeDt * 4.2);
      camera.position.lerp(camGoalPos, alpha);
      controls.target.lerp(camGoalTarget, alpha);
      if (
        camera.position.distanceTo(camGoalPos) < 0.04 &&
        controls.target.distanceTo(camGoalTarget) < 0.04
      ) {
        camera.position.copy(camGoalPos);
        controls.target.copy(camGoalTarget);
        camTransitioning = false;
      }
    } else if (autoOrbit && !userDragging && currentView === 'hero' && safeDt > 0) {
      // Gentle serene orbital drift around Hero framing so planets & station stay beautifully composed
      const driftAngle = Math.sin(simTime * 0.09) * 0.11;
      const base = CAMERA_PRESETS.hero.pos;
      const cosA = Math.cos(driftAngle);
      const sinA = Math.sin(driftAngle);
      camera.position.x = base.x * cosA + base.z * sinA;
      camera.position.z = -base.x * sinA + base.z * cosA;
      camera.position.y = base.y + Math.sin(simTime * 0.13) * 0.65;
    }

    controls.update();

    // Update 3D Megastructure, Traffic & Cosmic Shaders
    station.update(simTime, safeDt, explodeProgress, ignitionProgress, currentWeather);
    traffic.update(simTime, safeDt, explodeProgress);
    backdrop.update(simTime, safeDt, ignitionProgress, station.beamOriginWorld);

    const ignWave = Math.sin(ignitionProgress * Math.PI);
    postPipeline.update(simTime, ignWave);
  };

  const renderFrame = () => {
    camera.updateMatrixWorld(true);
    hud.updateCallouts(camera, explodeProgress, hudHidden);

    // Measure pure 3D scene triangles & draw calls accurately
    renderer.info.reset();
    postPipeline.render();
    lastTriangles = renderer.info.render.triangles;
    lastDrawCalls = renderer.info.render.calls;
  };

  // Initial warm-up step & render
  stepSimulation(0.016);
  renderFrame();

  // Resize Handler
  const onResize = () => {
    const w = window.innerWidth || 1440;
    const h = window.innerHeight || 810;
    const pr = Math.min(window.devicePixelRatio || 1, 2);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    postPipeline.setSize(w, h, pr);
    renderFrame();
  };
  window.addEventListener('resize', onResize);

  // Main Animation Loop
  let lastRafTime = performance.now();
  const animate = (now: number) => {
    requestAnimationFrame(animate);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastRafTime) / 1000));
    lastRafTime = now;
    stepSimulation(dt);
    renderFrame();
  };
  requestAnimationFrame(animate);

  // =========================================================================
  // REQUIRED DETERMINISTIC AUTOMATION & QA HOOKS ON WINDOW
  // =========================================================================
  window.__setDioramaState = (opts: DioramaStateOptions) => {
    if (opts.time !== undefined) {
      simTime = opts.time;
    }
    if (opts.autoOrbit !== undefined) {
      autoOrbit = opts.autoOrbit;
    }
    if (opts.weather !== undefined) {
      applyWeatherLighting(opts.weather);
    }
    if (opts.view !== undefined) {
      selectViewInteractive(opts.view, true);
    }
    if (opts.exploded !== undefined) {
      targetExplode = opts.exploded ? 1.0 : 0.0;
      if (opts.explodeProgress === undefined) {
        explodeProgress = targetExplode;
      }
    }
    if (opts.explodeProgress !== undefined) {
      const clamped = Math.max(0.0, Math.min(1.0, opts.explodeProgress));
      explodeProgress = clamped;
      targetExplode = clamped;
    }
    if (opts.hudHidden !== undefined) {
      hudHidden = opts.hudHidden;
    }
    if (opts.ignite !== undefined) {
      if (opts.ignite) {
        igniting = true;
        // Start at active beam build-up; advancing +1.6..2.2s hits peak shockwave
        ignitionTimer = 0.35;
        ignitionProgress = ignitionTimer / IGNITION_DURATION;
      } else {
        igniting = false;
        ignitionTimer = 0.0;
        ignitionProgress = 0.0;
      }
    }

    syncHUD();
    stepSimulation(0.0);
    renderFrame();
  };

  window.__advanceSimulation = (dt: number) => {
    // Allow large deterministic steps (e.g. __advanceSimulation(2.0)) by sub-stepping cleanly
    const total = Math.max(0, dt);
    const maxStep = 0.1;
    let remaining = total;
    if (remaining === 0) {
      stepSimulation(0);
    } else {
      while (remaining > 1e-6) {
        const s = Math.min(maxStep, remaining);
        stepSimulation(s);
        remaining -= s;
      }
    }
    renderFrame();
  };

  window.__setCameraPose = (pos: [number, number, number], target: [number, number, number]) => {
    camTransitioning = false;
    autoOrbit = false;
    camera.position.set(pos[0], pos[1], pos[2]);
    controls.target.set(target[0], target[1], target[2]);
    controls.update();
    renderFrame();
  };

  window.__getDioramaMetrics = (): DioramaMetrics => {
    const cm = hud.getLastCalloutMetrics();
    return {
      fps: Math.round(smoothedFps * 10) / 10,
      triangles: lastTriangles,
      drawCalls: lastDrawCalls,
      weather: currentWeather,
      view: currentView,
      exploded: explodeProgress > 0.5,
      explodeProgress: Math.round(explodeProgress * 1000) / 1000,
      calloutCount: cm.calloutCount,
      calloutOverlaps: cm.calloutOverlaps,
      calloutOutOfBounds: cm.calloutOutOfBounds,
    };
  };
}

bootstrap();
