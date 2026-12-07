import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

export interface CinemaPostPipeline {
  composer: EffectComposer;
  bloomPass: UnrealBloomPass;
  anamorphicPass: ShaderPass;
  setSize: (width: number, height: number, pixelRatio: number) => void;
  update: (time: number, ignitionBoost: number) => void;
  render: () => void;
  dispose: () => void;
}

const AnamorphicCinemaShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1440, 810) },
    uTime: { value: 0 },
    uAnamorphicStrength: { value: 0.14 },
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uAnamorphicStrength;
    varying vec2 vUv;

    float luma(vec3 c) {
      return dot(c, vec3(0.2126, 0.7152, 0.0722));
    }

    void main() {
      vec2 centered = vUv - vec2(0.5);
      float r2 = dot(centered, centered);

      // Gentle radial edge chromatic aberration polish (zero at center, subtle at corners)
      vec2 caOffset = centered * r2 * 0.0042;
      float r = texture2D(tDiffuse, clamp(vUv + caOffset, 0.0005, 0.9995)).r;
      float g = texture2D(tDiffuse, vUv).g;
      float b = texture2D(tDiffuse, clamp(vUv - caOffset, 0.0005, 0.9995)).b;
      vec3 col = vec3(r, g, b);

      // Restrained horizontal anamorphic lens highlight streak hint (high-threshold taps only)
      vec2 texel = vec2(1.0 / max(uResolution.x, 1.0), 0.0);
      vec3 streakAcc = vec3(0.0);
      float weights[4];
      weights[0] = 0.34;
      weights[1] = 0.24;
      weights[2] = 0.15;
      weights[3] = 0.08;

      for (int i = 1; i <= 4; i++) {
        float off = float(i) * 5.5;
        vec3 sL = texture2D(tDiffuse, clamp(vUv - texel * off, 0.0005, 0.9995)).rgb;
        vec3 sR = texture2D(tDiffuse, clamp(vUv + texel * off, 0.0005, 0.9995)).rgb;
        float mL = smoothstep(0.86, 1.0, luma(sL));
        float mR = smoothstep(0.86, 1.0, luma(sR));
        streakAcc += (sL * mL + sR * mR) * weights[i - 1];
      }
      // Subtle cinema cyan-amber anamorphic tint
      col += streakAcc * vec3(0.58, 0.82, 1.0) * uAnamorphicStrength;

      // Subtle cool-shadow / warm-highlight aerospace cinema split-toning
      float lum = clamp(luma(col), 0.0, 1.0);
      vec3 shadowTint = vec3(0.95, 0.98, 1.04);
      vec3 highTint   = vec3(1.02, 1.00, 0.97);
      col *= mix(shadowTint, highTint, smoothstep(0.08, 0.78, lum));

      // Soft cinema vignette
      float vig = 1.0 - smoothstep(0.22, 0.88, r2 * 1.45) * 0.24;
      col *= vig;

      // Micro film grain to eliminate 8-bit space gradient banding
      float grain = fract(sin(dot(vUv * uResolution + vec2(uTime * 37.0, uTime * 19.0), vec2(12.9898, 78.233))) * 43758.5453);
      col += (grain - 0.5) * 0.012;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

export function createCinemaPostPipeline(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number
): CinemaPostPipeline {
  const pr = renderer.getPixelRatio();
  const rt = new THREE.WebGLRenderTarget(
    Math.max(1, Math.floor(width * pr)),
    Math.max(1, Math.floor(height * pr)),
    {
      type: THREE.HalfFloatType,
      samples: 4,
    }
  );

  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(pr);
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // Strict selective bloom: threshold = 0.90 >= 0.88 so zero whiteout ever occurs
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.38, // strength
    0.52, // radius
    0.90  // threshold (>= 0.88)
  );
  composer.addPass(bloomPass);

  // OutputPass performs ACESFilmicToneMapping + sRGB conversion
  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // Final display-space Anamorphic Cinema polish pass
  const anamorphicPass = new ShaderPass(AnamorphicCinemaShader);
  anamorphicPass.uniforms.uResolution.value.set(width * pr, height * pr);
  composer.addPass(anamorphicPass);

  return {
    composer,
    bloomPass,
    anamorphicPass,
    setSize: (w: number, h: number, pixelRatio: number) => {
      composer.setPixelRatio(pixelRatio);
      composer.setSize(w, h);
      bloomPass.setSize(w, h);
      anamorphicPass.uniforms.uResolution.value.set(w * pixelRatio, h * pixelRatio);
    },
    update: (time: number, ignitionBoost: number) => {
      anamorphicPass.uniforms.uTime.value = time;
      anamorphicPass.uniforms.uAnamorphicStrength.value = 0.13 + ignitionBoost * 0.10;
      bloomPass.strength = 0.38 + ignitionBoost * 0.12;
    },
    render: () => {
      composer.render();
    },
    dispose: () => {
      composer.dispose();
      rt.dispose();
    },
  };
}
