import * as THREE from 'three';
import type { WeatherMode } from './types';

export interface PBRTextureBundle {
  hullMat: THREE.MeshStandardMaterial;
  hullMarkedMat: THREE.MeshStandardMaterial;
  trussMat: THREE.MeshStandardMaterial;
  armorDarkMat: THREE.MeshStandardMaterial;
  goldFoilMat: THREE.MeshStandardMaterial;
  solarPanelMat: THREE.MeshStandardMaterial;
  habWindowMat: THREE.MeshStandardMaterial;
  cryoVaultMat: THREE.MeshStandardMaterial;
  radiatorMat: THREE.MeshStandardMaterial;
  thrusterBellMat: THREE.MeshStandardMaterial;
  mossHousingMat: THREE.MeshStandardMaterial;
  dispose: () => void;
}

// Deterministic PRNG so textures are 100% reproducible across QA runs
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

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  return [c, ctx];
}

function heightToNormalCanvas(heightCanvas: HTMLCanvasElement, strength = 2.4): HTMLCanvasElement {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d')!;
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const [outCanvas, outCtx] = makeCanvas(w, h);
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  const sample = (x: number, y: number): number => {
    const wx = ((x % w) + w) % w;
    const wy = ((y % h) + h) % h;
    return src[(wy * w + wx) * 4] / 255;
  };

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const tl = sample(x - 1, y - 1);
      const t = sample(x, y - 1);
      const tr = sample(x + 1, y - 1);
      const l = sample(x - 1, y);
      const r = sample(x + 1, y);
      const bl = sample(x - 1, y + 1);
      const b = sample(x, y + 1);
      const br = sample(x + 1, y + 1);

      const dX = tr + 2 * r + br - (tl + 2 * l + bl);
      const dY = bl + 2 * b + br - (tl + 2 * t + tr);

      let nx = -dX * strength;
      let ny = -dY * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(Math.max(1e-6, nx * nx + ny * ny + nz * nz));
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (y * w + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

function canvasToTexture(
  canvas: HTMLCanvasElement,
  anisotropy: number,
  isSRGB: boolean,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.anisotropy = anisotropy;
  tex.colorSpace = isSRGB ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export function createStationMaterials(renderer: THREE.WebGLRenderer): PBRTextureBundle {
  const maxAniso = Math.min(16, renderer.capabilities.getMaxAnisotropy() || 4);
  const textures: THREE.Texture[] = [];
  const materials: THREE.Material[] = [];

  const regTex = (t: THREE.CanvasTexture) => {
    textures.push(t);
    return t;
  };
  const regMat = <T extends THREE.Material>(m: T): T => {
    materials.push(m);
    return m;
  };

  // -------------------------------------------------------------------------
  // 1. White Aerospace Thermal Ceramic Hull Tiles (Plain + Stenciled Markings)
  // -------------------------------------------------------------------------
  const buildCeramicSet = (withStencils: boolean) => {
    const S = 1024;
    const rng = mulberry32(withStencils ? 104729 : 55213);
    const [colC, colCtx] = makeCanvas(S, S);
    const [hgtC, hgtCtx] = makeCanvas(S, S);
    const [rghC, rghCtx] = makeCanvas(S, S);

    // Base aerospace off-white ceramic
    colCtx.fillStyle = '#dde3ea';
    colCtx.fillRect(0, 0, S, S);
    hgtCtx.fillStyle = '#c8c8c8';
    hgtCtx.fillRect(0, 0, S, S);
    rghCtx.fillStyle = '#8c8c8c'; // ~0.55 roughness
    rghCtx.fillRect(0, 0, S, S);

    // Subtle tile tone variation & micro-weathering
    const cols = 8;
    const rows = 8;
    const cw = S / cols;
    const ch = S / rows;

    for (let ry = 0; ry < rows; ry++) {
      for (let rx = 0; rx < cols; rx++) {
        const x = rx * cw;
        const y = ry * ch;
        const shade = 212 + Math.floor((rng() - 0.5) * 22);
        colCtx.fillStyle = `rgb(${shade}, ${shade + 4}, ${shade + 10})`;
        colCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);

        const rVal = 126 + Math.floor((rng() - 0.5) * 32);
        rghCtx.fillStyle = `rgb(${rVal},${rVal},${rVal})`;
        rghCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);

        const hVal = 190 + Math.floor((rng() - 0.5) * 20);
        hgtCtx.fillStyle = `rgb(${hVal},${hVal},${hVal})`;
        hgtCtx.fillRect(x + 3, y + 3, cw - 6, ch - 6);

        // Panel seam grooves
        colCtx.strokeStyle = '#6d7785';
        colCtx.lineWidth = 2.5;
        colCtx.strokeRect(x + 1, y + 1, cw - 2, ch - 2);

        hgtCtx.strokeStyle = '#383838';
        hgtCtx.lineWidth = 3;
        hgtCtx.strokeRect(x + 1, y + 1, cw - 2, ch - 2);

        // Corner rivets & fastener latches
        colCtx.fillStyle = '#535c68';
        hgtCtx.fillStyle = '#555555';
        const pad = 10;
        const pts = [
          [x + pad, y + pad],
          [x + cw - pad, y + pad],
          [x + pad, y + ch - pad],
          [x + cw - pad, y + ch - pad],
        ];
        for (const [px, py] of pts) {
          colCtx.beginPath();
          colCtx.arc(px, py, 2.2, 0, Math.PI * 2);
          colCtx.fill();
          hgtCtx.beginPath();
          hgtCtx.arc(px, py, 2.5, 0, Math.PI * 2);
          hgtCtx.fill();
        }
      }
    }

    // Micrometeoroid thermal streaks & subtle grime along panel seams
    for (let i = 0; i < 180; i++) {
      const sx = rng() * S;
      const sy = rng() * S;
      const len = 12 + rng() * 44;
      const grad = colCtx.createLinearGradient(sx, sy, sx + len, sy);
      grad.addColorStop(0, 'rgba(58, 66, 78, 0.22)');
      grad.addColorStop(1, 'rgba(58, 66, 78, 0.0)');
      colCtx.fillStyle = grad;
      colCtx.fillRect(sx, sy, len, 2 + rng() * 4);
    }

    if (withStencils) {
      // UEGC Vermilion identification bands
      colCtx.fillStyle = '#d84a22';
      colCtx.fillRect(0, 148, S, 36);
      colCtx.fillStyle = '#232a34';
      colCtx.fillRect(0, 188, S, 10);

      // Hazard chevrons strip
      colCtx.save();
      colCtx.beginPath();
      colCtx.rect(0, 740, S, 26);
      colCtx.clip();
      colCtx.fillStyle = '#232830';
      colCtx.fillRect(0, 740, S, 26);
      colCtx.fillStyle = '#d98a2b';
      for (let hx = -40; hx < S + 40; hx += 36) {
        colCtx.beginPath();
        colCtx.moveTo(hx, 766);
        colCtx.lineTo(hx + 18, 740);
        colCtx.lineTo(hx + 34, 740);
        colCtx.lineTo(hx + 16, 766);
        colCtx.closePath();
        colCtx.fill();
      }
      colCtx.restore();

      // Aerospace Stenciled Markings: UEGC / CN-01 / UEG-NAV (oriented for horizontal axial drums)
      colCtx.save();
      colCtx.translate(S / 2, 335);
      colCtx.rotate(Math.PI);
      colCtx.translate(-S / 2, -335);
      colCtx.fillStyle = '#1f2630';
      colCtx.font = 'bold 64px "JetBrains Mono", Consolas, monospace';
      colCtx.fillText('UEGC // CN-01', 54, 320);
      colCtx.fillText('UEG-NAV', 570, 320);

      colCtx.fillStyle = '#c8431f';
      colCtx.font = 'bold 34px "Microsoft YaHei", sans-serif';
      colCtx.fillText('领航员号 · 联合政府空间站', 56, 372);
      colCtx.fillText('PRESSURIZED CORE // 550W', 568, 372);
      colCtx.restore();

      // Stencil alignment crosses
      colCtx.strokeStyle = '#39424e';
      colCtx.lineWidth = 2;
      for (const cx of [128, 384, 640, 896]) {
        colCtx.beginPath();
        colCtx.moveTo(cx - 12, 560);
        colCtx.lineTo(cx + 12, 560);
        colCtx.moveTo(cx, 548);
        colCtx.lineTo(cx, 572);
        colCtx.stroke();
      }
    }

    const nrmC = heightToNormalCanvas(hgtC, 2.6);
    const repeat = withStencils ? 1 : 2;
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, repeat, repeat)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, repeat, repeat)),
        normalScale: new THREE.Vector2(0.85, 0.85),
        roughnessMap: regTex(canvasToTexture(rghC, maxAniso, false, repeat, repeat)),
        roughness: 0.58,
        metalness: 0.22,
      })
    );
  };

  const hullMat = buildCeramicSet(false);
  const hullMarkedMat = buildCeramicSet(true);

  // -------------------------------------------------------------------------
  // 2. Brushed Gunmetal Titanium Truss & Dark Carbon-Composite Armor
  // -------------------------------------------------------------------------
  const buildGunmetal = (baseHex: string, metal: number, rough: number, seed: number) => {
    const S = 512;
    const rng = mulberry32(seed);
    const [colC, colCtx] = makeCanvas(S, S);
    const [hgtC, hgtCtx] = makeCanvas(S, S);
    const [rghC, rghCtx] = makeCanvas(S, S);

    colCtx.fillStyle = baseHex;
    colCtx.fillRect(0, 0, S, S);
    hgtCtx.fillStyle = '#808080';
    hgtCtx.fillRect(0, 0, S, S);
    rghCtx.fillStyle = '#7a7a7a';
    rghCtx.fillRect(0, 0, S, S);

    // Directional brushed metal lines
    for (let i = 0; i < 650; i++) {
      const y = Math.floor(rng() * S);
      const alpha = 0.04 + rng() * 0.08;
      const bright = rng() > 0.5;
      colCtx.fillStyle = bright ? `rgba(220,232,248,${alpha})` : `rgba(12,16,22,${alpha})`;
      colCtx.fillRect(0, y, S, 1 + Math.floor(rng() * 2));
      const hv = bright ? 150 : 106;
      hgtCtx.fillStyle = `rgba(${hv},${hv},${hv},0.35)`;
      hgtCtx.fillRect(0, y, S, 1);
    }

    // Bolted structural plates
    const step = 128;
    for (let y = 0; y < S; y += step) {
      for (let x = 0; x < S; x += step) {
        colCtx.strokeStyle = 'rgba(15, 19, 26, 0.65)';
        colCtx.lineWidth = 2;
        colCtx.strokeRect(x + 2, y + 2, step - 4, step - 4);
        hgtCtx.strokeStyle = '#303030';
        hgtCtx.lineWidth = 3;
        hgtCtx.strokeRect(x + 2, y + 2, step - 4, step - 4);

        // Diagonal rib emboss
        hgtCtx.fillStyle = '#9e9e9e';
        hgtCtx.fillRect(x + 18, y + 18, step - 36, 10);
        hgtCtx.fillRect(x + 18, y + step - 28, step - 36, 10);
        rghCtx.fillStyle = '#606060';
        rghCtx.fillRect(x + 18, y + 18, step - 36, 10);
      }
    }

    const nrmC = heightToNormalCanvas(hgtC, 2.2);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 2, 2)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 2, 2)),
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughnessMap: regTex(canvasToTexture(rghC, maxAniso, false, 2, 2)),
        roughness: rough,
        metalness: metal,
      })
    );
  };

  const trussMat = buildGunmetal('#505a68', 0.76, 0.38, 8812);
  const armorDarkMat = buildGunmetal('#2a313c', 0.68, 0.44, 9917);

  // -------------------------------------------------------------------------
  // 3. Crinkled Gold-Amber Kapton MLI Foil (Cryogenic Tanks & Blankets)
  // -------------------------------------------------------------------------
  const goldFoilMat = (() => {
    const S = 512;
    const rng = mulberry32(314159);
    const [colC, colCtx] = makeCanvas(S, S);
    const [hgtC, hgtCtx] = makeCanvas(S, S);
    const [rghC, rghCtx] = makeCanvas(S, S);

    colCtx.fillStyle = '#e2a32b';
    colCtx.fillRect(0, 0, S, S);
    rghCtx.fillStyle = '#424242';
    rghCtx.fillRect(0, 0, S, S);

    // Cellular multi-scale crinkle facets (Voronoi-like shard polygons)
    const pts: Array<[number, number, number]> = [];
    const N = 260;
    for (let i = 0; i < N; i++) {
      pts.push([rng() * S, rng() * S, rng()]);
    }

    const img = hgtCtx.createImageData(S, S);
    const colImg = colCtx.getImageData(0, 0, S, S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) {
        let d1 = 1e9;
        let d2 = 1e9;
        let id1 = 0;
        for (let i = 0; i < N; i++) {
          let dx = Math.abs(x - pts[i][0]);
          let dy = Math.abs(y - pts[i][1]);
          if (dx > S * 0.5) dx = S - dx;
          if (dy > S * 0.5) dy = S - dy;
          const d = dx * dx + dy * dy;
          if (d < d1) {
            d2 = d1;
            d1 = d;
            id1 = i;
          } else if (d < d2) {
            d2 = d;
          }
        }
        const edge = Math.min(1, (Math.sqrt(d2) - Math.sqrt(d1)) / 12.0);
        const facet = pts[id1][2];
        const hVal = Math.floor((edge * 0.65 + facet * 0.35) * 255);
        const idx = (y * S + x) * 4;
        img.data[idx] = hVal;
        img.data[idx + 1] = hVal;
        img.data[idx + 2] = hVal;
        img.data[idx + 3] = 255;

        // Slight amber-copper color shift per crinkle facet
        colImg.data[idx] = Math.min(255, Math.floor(214 + facet * 38));
        colImg.data[idx + 1] = Math.min(255, Math.floor(148 + facet * 44));
        colImg.data[idx + 2] = Math.min(255, Math.floor(30 + facet * 26));
      }
    }
    hgtCtx.putImageData(img, 0, 0);
    colCtx.putImageData(colImg, 0, 0);

    // Kapton tape seam grid
    colCtx.strokeStyle = 'rgba(148, 82, 12, 0.65)';
    colCtx.lineWidth = 3;
    hgtCtx.strokeStyle = '#202020';
    hgtCtx.lineWidth = 4;
    for (let p = 0; p < S; p += 128) {
      colCtx.beginPath();
      colCtx.moveTo(p, 0);
      colCtx.lineTo(p, S);
      colCtx.moveTo(0, p);
      colCtx.lineTo(S, p);
      colCtx.stroke();

      hgtCtx.beginPath();
      hgtCtx.moveTo(p, 0);
      hgtCtx.lineTo(p, S);
      hgtCtx.moveTo(0, p);
      hgtCtx.lineTo(S, p);
      hgtCtx.stroke();
    }

    const nrmC = heightToNormalCanvas(hgtC, 3.8);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 3, 2)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 3, 2)),
        normalScale: new THREE.Vector2(1.25, 1.25),
        roughnessMap: regTex(canvasToTexture(rghC, maxAniso, false, 3, 2)),
        roughness: 0.26,
        metalness: 0.94,
      })
    );
  })();

  // -------------------------------------------------------------------------
  // 4. Photovoltaic Solar Cell Matrix (Cobalt-Indigo Silicon + Copper Busbars)
  // -------------------------------------------------------------------------
  const solarPanelMat = (() => {
    const S = 512;
    const [colC, colCtx] = makeCanvas(S, S);
    const [hgtC, hgtCtx] = makeCanvas(S, S);
    const [rghC, rghCtx] = makeCanvas(S, S);

    colCtx.fillStyle = '#0d2559';
    colCtx.fillRect(0, 0, S, S);
    hgtCtx.fillStyle = '#c8c8c8';
    hgtCtx.fillRect(0, 0, S, S);
    rghCtx.fillStyle = '#323232'; // Glossy encapsulated solar glass
    rghCtx.fillRect(0, 0, S, S);

    const cellsX = 8;
    const cellsY = 16;
    const cw = S / cellsX;
    const ch = S / cellsY;

    for (let cy = 0; cy < cellsY; cy++) {
      for (let cx = 0; cx < cellsX; cx++) {
        const x = cx * cw;
        const y = cy * ch;

        // Subtle wafer iridescent blue variance
        const bShift = ((cx * 7 + cy * 13) % 5) * 5;
        const grad = colCtx.createLinearGradient(x, y, x + cw, y + ch);
        grad.addColorStop(0, `rgb(${12 + bShift}, ${38 + bShift}, ${94 + bShift * 2})`);
        grad.addColorStop(1, `rgb(${18 + bShift}, ${52 + bShift}, ${118 + bShift * 2})`);
        colCtx.fillStyle = grad;
        colCtx.fillRect(x + 2, y + 2, cw - 4, ch - 4);

        // Fine silver micro-finger collector traces
        colCtx.fillStyle = 'rgba(150, 188, 235, 0.26)';
        for (let fy = y + 6; fy < y + ch - 4; fy += 5) {
          colCtx.fillRect(x + 3, fy, cw - 6, 1);
        }

        // Copper-gold main interconnect busbar
        colCtx.fillStyle = '#d79a3e';
        colCtx.fillRect(x + cw * 0.47, y + 2, cw * 0.06, ch - 4);
        rghCtx.fillStyle = '#686868';
        rghCtx.fillRect(x + cw * 0.47, y + 2, cw * 0.06, ch - 4);
        hgtCtx.fillStyle = '#eeeeee';
        hgtCtx.fillRect(x + cw * 0.47, y + 2, cw * 0.06, ch - 4);

        // Dark structural sub-frame border & groove
        colCtx.strokeStyle = '#070f24';
        colCtx.lineWidth = 2.2;
        colCtx.strokeRect(x + 1, y + 1, cw - 2, ch - 2);
        hgtCtx.strokeStyle = '#303030';
        hgtCtx.lineWidth = 3;
        hgtCtx.strokeRect(x + 1, y + 1, cw - 2, ch - 2);
      }
    }

    // Thick gold-copper module divider crossbars
    colCtx.fillStyle = '#dfa344';
    colCtx.fillRect(0, S / 2 - 4, S, 8);
    colCtx.fillRect(S / 2 - 4, 0, 8, S);
    hgtCtx.fillStyle = '#ffffff';
    hgtCtx.fillRect(0, S / 2 - 4, S, 8);
    hgtCtx.fillRect(S / 2 - 4, 0, 8, S);

    const nrmC = heightToNormalCanvas(hgtC, 2.8);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 2, 6)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 2, 6)),
        normalScale: new THREE.Vector2(0.95, 0.95),
        roughnessMap: regTex(canvasToTexture(rghC, maxAniso, false, 2, 6)),
        roughness: 0.22,
        metalness: 0.62,
      })
    );
  })();

  // -------------------------------------------------------------------------
  // 5. Outer Habitation Ring Observation Window Bands (Tungsten-Amber Glow)
  // -------------------------------------------------------------------------
  const habWindowMat = (() => {
    const W = 1024;
    const H = 256;
    const rng = mulberry32(77441);
    const [colC, colCtx] = makeCanvas(W, H);
    const [hgtC, hgtCtx] = makeCanvas(W, H);
    const [emiC, emiCtx] = makeCanvas(W, H);

    colCtx.fillStyle = '#cfd7e2';
    colCtx.fillRect(0, 0, W, H);
    hgtCtx.fillStyle = '#b8b8b8';
    hgtCtx.fillRect(0, 0, W, H);
    emiCtx.fillStyle = '#000000';
    emiCtx.fillRect(0, 0, W, H);

    // Armored titanium structural bands top/bottom
    colCtx.fillStyle = '#485260';
    colCtx.fillRect(0, 0, W, 38);
    colCtx.fillRect(0, H - 38, W, 38);
    colCtx.fillStyle = '#d84a22';
    colCtx.fillRect(0, 38, W, 7);
    colCtx.fillRect(0, H - 45, W, 7);

    // 3 tiers of civic & residential observation corridor windows
    const rowY = [62, 114, 166];
    const winH = 28;
    const cols = 48;
    const stepX = W / cols;

    for (const ry of rowY) {
      for (let i = 0; i < cols; i++) {
        // Structural bulkhead pillar every 8 windows
        if (i % 8 === 0) continue;
        const wx = i * stepX + 3;
        const ww = stepX - 6;

        // Window frame recess
        hgtCtx.fillStyle = '#353535';
        hgtCtx.fillRect(wx - 1, ry - 1, ww + 2, winH + 2);

        const lit = rng();
        if (lit > 0.14) {
          const warm = 0.55 + rng() * 0.45;
          const r = Math.floor(255 * warm);
          const g = Math.floor((168 + rng() * 42) * warm);
          const b = Math.floor((78 + rng() * 38) * warm);
          const colorStr = `rgb(${r},${g},${b})`;
          colCtx.fillStyle = colorStr;
          colCtx.fillRect(wx, ry, ww, winH);
          emiCtx.fillStyle = colorStr;
          emiCtx.fillRect(wx, ry, ww, winH);
        } else {
          colCtx.fillStyle = '#182230';
          colCtx.fillRect(wx, ry, ww, winH);
        }
      }
    }

    const nrmC = heightToNormalCanvas(hgtC, 2.4);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 12, 1)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 12, 1)),
        emissiveMap: regTex(canvasToTexture(emiC, maxAniso, true, 12, 1)),
        emissive: new THREE.Color('#ffaa4c'),
        emissiveIntensity: 1.55,
        roughness: 0.42,
        metalness: 0.35,
      })
    );
  })();

  // -------------------------------------------------------------------------
  // 6. Inner Cryo-Sleep & Ark Ring Vault Material (Ice-Blue Telemetry Strips)
  // -------------------------------------------------------------------------
  const cryoVaultMat = (() => {
    const W = 512;
    const H = 256;
    const rng = mulberry32(90312);
    const [colC, colCtx] = makeCanvas(W, H);
    const [hgtC, hgtCtx] = makeCanvas(W, H);
    const [emiC, emiCtx] = makeCanvas(W, H);

    colCtx.fillStyle = '#c8d2de';
    colCtx.fillRect(0, 0, W, H);
    hgtCtx.fillStyle = '#b0b0b0';
    hgtCtx.fillRect(0, 0, W, H);
    emiCtx.fillStyle = '#000000';
    emiCtx.fillRect(0, 0, W, H);

    // Slate armored rib dividers
    for (let x = 0; x < W; x += 64) {
      colCtx.fillStyle = '#3d4756';
      colCtx.fillRect(x, 0, 10, H);
      hgtCtx.fillStyle = '#e8e8e8';
      hgtCtx.fillRect(x, 0, 10, H);

      // Ice-blue cryo hibernation status strips
      for (const sy of [52, 120, 188]) {
        const bright = 0.65 + rng() * 0.35;
        const cStr = `rgb(${Math.floor(72 * bright)}, ${Math.floor(205 * bright)}, ${Math.floor(255 * bright)})`;
        colCtx.fillStyle = cStr;
        colCtx.fillRect(x + 16, sy, 40, 11);
        emiCtx.fillStyle = cStr;
        emiCtx.fillRect(x + 16, sy, 40, 11);
        hgtCtx.fillStyle = '#404040';
        hgtCtx.fillRect(x + 15, sy - 1, 42, 13);
      }
    }

    const nrmC = heightToNormalCanvas(hgtC, 2.3);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 8, 1)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 8, 1)),
        emissiveMap: regTex(canvasToTexture(emiC, maxAniso, true, 8, 1)),
        emissive: new THREE.Color('#4cc9ff'),
        emissiveIntensity: 1.4,
        roughness: 0.45,
        metalness: 0.32,
      })
    );
  })();

  // -------------------------------------------------------------------------
  // 7. Molten-Salt Thermal Radiator Wing Material (Cherry-Orange -> Crimson)
  // -------------------------------------------------------------------------
  const radiatorMat = (() => {
    const W = 512;
    const H = 256;
    const [colC, colCtx] = makeCanvas(W, H);
    const [hgtC, hgtCtx] = makeCanvas(W, H);
    const [emiC, emiCtx] = makeCanvas(W, H);

    // Base dark carbon-ceramic radiator slate
    colCtx.fillStyle = '#1e191a';
    colCtx.fillRect(0, 0, W, H);
    hgtCtx.fillStyle = '#808080';
    hgtCtx.fillRect(0, 0, W, H);

    // Thermal gradient from root (x=0, hot cherry-orange) to tip (x=W, deep dull-crimson)
    const emiGrad = emiCtx.createLinearGradient(0, 0, W, 0);
    emiGrad.addColorStop(0.0, '#ff7b29');
    emiGrad.addColorStop(0.28, '#e84418');
    emiGrad.addColorStop(0.65, '#a31c10');
    emiGrad.addColorStop(1.0, '#470907');
    emiCtx.fillStyle = emiGrad;
    emiCtx.fillRect(0, 0, W, H);

    // Heat-pipe micro-channels & structural carbon ribs (masking emissive slightly between tubes)
    for (let y = 0; y < H; y += 12) {
      colCtx.fillStyle = '#2d2526';
      colCtx.fillRect(0, y, W, 4);
      emiCtx.fillStyle = 'rgba(0, 0, 0, 0.48)';
      emiCtx.fillRect(0, y, W, 3);
      hgtCtx.fillStyle = '#d0d0d0';
      hgtCtx.fillRect(0, y, W, 4);
    }
    for (let x = 0; x < W; x += 64) {
      colCtx.fillStyle = '#2a2e35';
      colCtx.fillRect(x, 0, 6, H);
      emiCtx.fillStyle = 'rgba(0, 0, 0, 0.72)';
      emiCtx.fillRect(x, 0, 6, H);
      hgtCtx.fillStyle = '#f0f0f0';
      hgtCtx.fillRect(x, 0, 6, H);
    }

    const nrmC = heightToNormalCanvas(hgtC, 2.5);
    return regMat(
      new THREE.MeshStandardMaterial({
        map: regTex(canvasToTexture(colC, maxAniso, true, 1, 1)),
        normalMap: regTex(canvasToTexture(nrmC, maxAniso, false, 1, 1)),
        emissiveMap: regTex(canvasToTexture(emiC, maxAniso, true, 1, 1)),
        emissive: new THREE.Color('#ff5924'),
        emissiveIntensity: 1.35,
        roughness: 0.52,
        metalness: 0.45,
        side: THREE.DoubleSide,
      })
    );
  })();

  const thrusterBellMat = regMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#3c4452'),
      roughness: 0.28,
      metalness: 0.88,
      side: THREE.DoubleSide,
    })
  );

  const mossHousingMat = regMat(
    new THREE.MeshStandardMaterial({
      color: new THREE.Color('#202630'),
      roughness: 0.24,
      metalness: 0.86,
    })
  );

  return {
    hullMat,
    hullMarkedMat,
    trussMat,
    armorDarkMat,
    goldFoilMat,
    solarPanelMat,
    habWindowMat,
    cryoVaultMat,
    radiatorMat,
    thrusterBellMat,
    mossHousingMat,
    dispose: () => {
      textures.forEach((t) => t.dispose());
      materials.forEach((m) => m.dispose());
    },
  };
}

/**
 * Generates procedural orbital PMREM environment maps for each of the 3 orbital atmospheres
 * so metallic gold foil, ceramic panels, titanium trusses, and solar arrays catch realistic
 * planetary bounce + harsh solar speculars without crushing shadows to flat black.
 */
export function createOrbitalEnvironments(
  renderer: THREE.WebGLRenderer
): Record<WeatherMode, THREE.Texture> {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const buildEnv = (mode: WeatherMode): THREE.Texture => {
    const W = 512;
    const H = 256;
    const [c, ctx] = makeCanvas(W, H);

    // Deep space zenith to planetary bounce nadir gradient
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    if (mode === 'jupiter') {
      bg.addColorStop(0.0, '#0a0f1c');
      bg.addColorStop(0.45, '#1b1820');
      bg.addColorStop(0.75, '#6e3a1e');
      bg.addColorStop(1.0, '#c26b36');
    } else if (mode === 'earth') {
      bg.addColorStop(0.0, '#070d1a');
      bg.addColorStop(0.45, '#10243d');
      bg.addColorStop(0.78, '#286f9e');
      bg.addColorStop(1.0, '#7cc9f0');
    } else {
      bg.addColorStop(0.0, '#180a0c');
      bg.addColorStop(0.45, '#3b1512');
      bg.addColorStop(0.75, '#8c2d19');
      bg.addColorStop(1.0, '#e0672b');
    }
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, W, H);

    // Bright solar key specular hotspot
    const sunX = mode === 'flare' ? W * 0.72 : W * 0.24;
    const sunY = H * 0.28;
    const sunGrad = ctx.createRadialGradient(sunX, sunY, 2, sunX, sunY, 72);
    sunGrad.addColorStop(0.0, mode === 'flare' ? '#fff3d6' : '#ffffff');
    sunGrad.addColorStop(0.25, mode === 'flare' ? 'rgba(255, 160, 80, 0.85)' : 'rgba(255, 244, 224, 0.72)');
    sunGrad.addColorStop(1.0, 'rgba(255, 220, 180, 0.0)');
    ctx.fillStyle = sunGrad;
    ctx.fillRect(0, 0, W, H);

    // Secondary planetary limb glow lobe
    const limbX = W * 0.68;
    const limbY = H * 0.62;
    const limbGrad = ctx.createRadialGradient(limbX, limbY, 8, limbX, limbY, 140);
    if (mode === 'jupiter') {
      limbGrad.addColorStop(0.0, 'rgba(240, 152, 82, 0.72)');
      limbGrad.addColorStop(1.0, 'rgba(240, 152, 82, 0.0)');
    } else if (mode === 'earth') {
      limbGrad.addColorStop(0.0, 'rgba(92, 210, 255, 0.78)');
      limbGrad.addColorStop(1.0, 'rgba(92, 210, 255, 0.0)');
    } else {
      limbGrad.addColorStop(0.0, 'rgba(255, 100, 48, 0.82)');
      limbGrad.addColorStop(1.0, 'rgba(255, 100, 48, 0.0)');
    }
    ctx.fillStyle = limbGrad;
    ctx.fillRect(0, 0, W, H);

    const eqTex = new THREE.CanvasTexture(c);
    eqTex.mapping = THREE.EquirectangularReflectionMapping;
    eqTex.colorSpace = THREE.SRGBColorSpace;
    const rt = pmrem.fromEquirectangular(eqTex);
    eqTex.dispose();
    return rt.texture;
  };

  const envs: Record<WeatherMode, THREE.Texture> = {
    jupiter: buildEnv('jupiter'),
    earth: buildEnv('earth'),
    flare: buildEnv('flare'),
  };
  pmrem.dispose();
  return envs;
}
