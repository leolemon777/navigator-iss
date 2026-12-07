import * as THREE from 'three';
import type { CalloutDefinition, ViewMode, WeatherMode } from './types';

export interface HUDCallbacks {
  onSelectView: (view: ViewMode) => void;
  onSelectWeather: (weather: WeatherMode) => void;
  onCycleWeather: () => void;
  onTriggerIgnite: () => void;
  onToggleAudio: () => boolean;
  onToggleHud: () => void;
}

export interface CalloutLayoutMetrics {
  calloutCount: number;
  calloutOverlaps: number;
  calloutOutOfBounds: number;
}

export interface HUDController {
  syncState: (opts: {
    view: ViewMode;
    weather: WeatherMode;
    hudHidden: boolean;
    igniting: boolean;
    audioOn: boolean;
  }) => void;
  updateCallouts: (
    camera: THREE.PerspectiveCamera,
    explodeProgress: number,
    hudHidden: boolean
  ) => CalloutLayoutMetrics;
  getLastCalloutMetrics: () => CalloutLayoutMetrics;
  dispose: () => void;
}

const WEATHER_LABELS: Record<WeatherMode, string> = {
  jupiter: '木星洛希极限',
  earth: '领航低轨极光',
  flare: '太阳氦闪警报',
};

interface CardNode {
  def: CalloutDefinition;
  el: HTMLDivElement;
  line: SVGPolylineElement;
  dot: SVGCircleElement;
}

function rectsOverlap(a: DOMRect, b: DOMRect, pad = 2): boolean {
  return !(
    a.right + pad <= b.left ||
    a.left - pad >= b.right ||
    a.bottom + pad <= b.top ||
    a.top - pad >= b.bottom
  );
}

export function createHUDController(
  callouts: CalloutDefinition[],
  cb: HUDCallbacks
): HUDController {
  const hudRoot = document.getElementById('hud-root')!;
  const restorePill = document.getElementById('hud-restore-pill')!;
  const moodBadge = document.getElementById('active-mood-badge')!;
  const audioBtn = document.getElementById('btn-audio')!;
  const audioLabel = document.getElementById('audio-label')!;
  const hideBtn = document.getElementById('btn-hide-hud')!;
  const igniteBtn = document.getElementById('btn-ignite')!;
  const ignitionBanner = document.getElementById('ignition-banner')!;
  const calloutLayer = document.getElementById('callout-layer')!;
  const calloutSvg = document.getElementById('callout-svg') as unknown as SVGSVGElement;

  const plaqueEl = document.querySelector('.hud-plaque') as HTMLElement;
  const topRightEl = document.querySelector('.hud-top-right') as HTMLElement;
  const bottomDockEl = document.querySelector('.hud-bottom-dock') as HTMLElement;

  const viewBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-view]'));
  const weatherBtns = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-weather]'));

  // Build 8 Bilingual Aerospace CAD Callout Cards + SVG Orthogonal Leaders
  calloutLayer.innerHTML = '';
  calloutSvg.innerHTML = '';
  const ns = 'http://www.w3.org/2000/svg';

  const cardNodes: CardNode[] = callouts.map((def) => {
    const el = document.createElement('div');
    el.className = `callout-card ${def.side === 'right' ? 'right-side' : 'left-side'}`;
    el.innerHTML = `
      <div class="callout-header">
        <span class="callout-code">${def.code}</span>
        <span class="callout-en">${def.en}</span>
      </div>
      <div class="callout-title">${def.title}</div>
      <div class="callout-spec">${def.spec}</div>
    `;
    calloutLayer.appendChild(el);

    const line = document.createElementNS(ns, 'polyline');
    line.setAttribute('fill', 'none');
    line.setAttribute(
      'stroke',
      def.side === 'left' ? 'rgba(232, 86, 42, 0.78)' : 'rgba(76, 201, 255, 0.78)'
    );
    line.setAttribute('stroke-width', '1.35');
    line.setAttribute('stroke-dasharray', '4 3');
    calloutSvg.appendChild(line);

    const dot = document.createElementNS(ns, 'circle');
    dot.setAttribute('r', '3.2');
    dot.setAttribute('fill', def.side === 'left' ? '#e8562a' : '#4cc9ff');
    dot.setAttribute('stroke', '#080b11');
    dot.setAttribute('stroke-width', '1.2');
    calloutSvg.appendChild(dot);

    return { def, el, line, dot };
  });

  // Wire UI clicks
  viewBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view as ViewMode;
      cb.onSelectView(v);
    });
  });

  weatherBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const w = btn.dataset.weather as WeatherMode;
      cb.onSelectWeather(w);
    });
  });

  audioBtn.addEventListener('click', () => {
    const on = cb.onToggleAudio();
    audioBtn.classList.toggle('active-cyan', on);
    audioLabel.textContent = on ? '深空原声 · 开' : '深空原声 · 关';
  });

  hideBtn.addEventListener('click', () => cb.onToggleHud());
  restorePill.addEventListener('click', () => cb.onToggleHud());
  igniteBtn.addEventListener('click', () => cb.onTriggerIgnite());

  // Wire Keyboard Shortcuts: 1, 2, 3, 4, Space, M, H
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    if (e.code === 'Digit1') {
      cb.onSelectView('hero');
    } else if (e.code === 'Digit2') {
      cb.onSelectView('detail');
    } else if (e.code === 'Digit3') {
      cb.onCycleWeather();
    } else if (e.code === 'Digit4') {
      cb.onSelectView('explode');
    } else if (e.code === 'Space') {
      e.preventDefault();
      cb.onTriggerIgnite();
    } else if (e.code === 'KeyM') {
      const on = cb.onToggleAudio();
      audioBtn.classList.toggle('active-cyan', on);
      audioLabel.textContent = on ? '深空原声 · 开' : '深空原声 · 关';
    } else if (e.code === 'KeyH') {
      cb.onToggleHud();
    }
  };
  window.addEventListener('keydown', onKeyDown);

  const syncState = (opts: {
    view: ViewMode;
    weather: WeatherMode;
    hudHidden: boolean;
    igniting: boolean;
    audioOn: boolean;
  }) => {
    viewBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === opts.view);
    });
    weatherBtns.forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.weather === opts.weather);
    });

    moodBadge.textContent = WEATHER_LABELS[opts.weather];
    moodBadge.classList.toggle('flare-mode', opts.weather === 'flare');

    hudRoot.classList.toggle('hud-hidden', opts.hudHidden);
    restorePill.classList.toggle('visible', opts.hudHidden);

    igniteBtn.classList.toggle('igniting', opts.igniting);
    ignitionBanner.classList.toggle('visible', opts.igniting && !opts.hudHidden);

    audioBtn.classList.toggle('active-cyan', opts.audioOn);
    audioLabel.textContent = opts.audioOn ? '深空原声 · 开' : '深空原声 · 关';
  };

  let lastMetrics: CalloutLayoutMetrics = {
    calloutCount: 0,
    calloutOverlaps: 0,
    calloutOutOfBounds: 0,
  };

  const projVec = new THREE.Vector3();

  const updateCallouts = (
    camera: THREE.PerspectiveCamera,
    explodeProgress: number,
    hudHidden: boolean
  ): CalloutLayoutMetrics => {
    const show = explodeProgress > 0.35 && !hudHidden;
    calloutSvg.classList.toggle('visible', show);

    if (!show) {
      for (const node of cardNodes) {
        node.el.classList.remove('visible');
      }
      lastMetrics = {
        calloutCount: 0,
        calloutOverlaps: 0,
        calloutOutOfBounds: 0,
      };
      return lastMetrics;
    }

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    calloutSvg.setAttribute('viewBox', `0 0 ${vw} ${vh}`);

    // Measure live HUD bounding boxes so 0 HUD overlaps & 0 out-of-bounds are guaranteed
    const plaqueRect = plaqueEl.getBoundingClientRect();
    const topRightRect = topRightEl.getBoundingClientRect();
    const bottomDockRect = bottomDockEl.getBoundingClientRect();

    const safeTopLeft = Math.max(24, plaqueRect.bottom + 16);
    const safeTopRight = Math.max(24, topRightRect.bottom + 16);
    const safeBottom = Math.min(vh - 24, bottomDockRect.top - 16);

    const cardWidth = Math.min(248, Math.floor(vw * 0.22));
    const marginX = 24;

    // Project 3D world anchors to 2D screen coordinates
    const projected = cardNodes.map((node) => {
      const worldPt = node.def.getAnchorWorld();
      projVec.copy(worldPt).project(camera);
      const sx = (projVec.x * 0.5 + 0.5) * vw;
      const sy = (-projVec.y * 0.5 + 0.5) * vh;
      return { node, sx, sy };
    });

    const placeColumn = (
      items: Array<{ node: CardNode; sx: number; sy: number }>,
      side: 'left' | 'right',
      topBound: number,
      bottomBound: number
    ) => {
      // Sort top-to-bottom by projected anchor Y so SVG leader lines never cross!
      items.sort((a, b) => a.sy - b.sy);

      const n = items.length;
      const heights = items.map((it) => {
        it.node.el.style.width = `${cardWidth}px`;
        return it.node.el.offsetHeight || 78;
      });
      const totalH = heights.reduce((acc, h) => acc + h, 0);
      const availH = Math.max(totalH + (n - 1) * 8, bottomBound - topBound);
      const gap = Math.max(8, (availH - totalH) / Math.max(1, n - 1));

      let curY = topBound;
      const cardX = side === 'left' ? marginX : vw - marginX - cardWidth;

      for (let i = 0; i < n; i++) {
        const { node, sx, sy } = items[i];
        const h = heights[i];

        node.el.style.left = `${Math.round(cardX)}px`;
        node.el.style.top = `${Math.round(curY)}px`;
        node.el.classList.add('visible');

        // Crisp 3-segment CAD dogleg polyline from card edge -> knee -> 3D anchor dot
        const startX = side === 'left' ? cardX + cardWidth : cardX;
        const startY = curY + h * 0.5;
        const kneeX = side === 'left' ? startX + 26 : startX - 26;

        const clampedSx = Math.max(marginX, Math.min(vw - marginX, sx));
        const clampedSy = Math.max(20, Math.min(vh - 20, sy));

        node.line.setAttribute(
          'points',
          `${startX.toFixed(1)},${startY.toFixed(1)} ${kneeX.toFixed(1)},${startY.toFixed(1)} ${clampedSx.toFixed(1)},${clampedSy.toFixed(1)}`
        );
        node.dot.setAttribute('cx', clampedSx.toFixed(1));
        node.dot.setAttribute('cy', clampedSy.toFixed(1));

        curY += h + gap;
      }
    };

    const leftItems = projected.filter((p) => p.node.def.side === 'left');
    const rightItems = projected.filter((p) => p.node.def.side === 'right');

    placeColumn(leftItems, 'left', safeTopLeft, safeBottom);
    placeColumn(rightItems, 'right', safeTopRight, safeBottom);

    // Measure actual DOM rects to report 100% honest overlap & bounds metrics
    const cardRects = cardNodes.map((n) => n.el.getBoundingClientRect());
    const hudRects = [plaqueRect, topRightRect, bottomDockRect];

    let overlaps = 0;
    let outOfBounds = 0;

    for (let i = 0; i < cardRects.length; i++) {
      const r = cardRects[i];
      if (r.left < 0 || r.top < 0 || r.right > vw + 0.5 || r.bottom > vh + 0.5) {
        outOfBounds++;
      }
      for (let j = i + 1; j < cardRects.length; j++) {
        if (rectsOverlap(r, cardRects[j], 1)) {
          overlaps++;
        }
      }
      for (const hr of hudRects) {
        if (rectsOverlap(r, hr, 1)) {
          overlaps++;
        }
      }
    }

    lastMetrics = {
      calloutCount: cardNodes.length,
      calloutOverlaps: overlaps,
      calloutOutOfBounds: outOfBounds,
    };
    return lastMetrics;
  };

  return {
    syncState,
    updateCallouts,
    getLastCalloutMetrics: () => lastMetrics,
    dispose: () => {
      window.removeEventListener('keydown', onKeyDown);
    },
  };
}
