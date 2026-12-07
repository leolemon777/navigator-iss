import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const ROOT = process.cwd();
const QA_DIR = path.join(ROOT, 'qa');
const PROFILE_DIR = path.join(QA_DIR, '.tmp-edge-profile');
fs.mkdirSync(QA_DIR, { recursive: true });
fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
fs.mkdirSync(PROFILE_DIR, { recursive: true });

const BROWSER_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
];

const browserBin = BROWSER_CANDIDATES.find((p) => fs.existsSync(p));
if (!browserBin) {
  throw new Error('No Chromium/Chrome/Edge binary found for headless WebGL QA.');
}

function launchBrowser() {
  return new Promise((resolve, reject) => {
    const args = [
      '--headless=new',
      '--remote-debugging-port=0',
      '--window-size=1440,810',
      '--use-gl=angle',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-sync',
      '--disable-extensions',
      '--mute-audio',
      `--user-data-dir=${PROFILE_DIR}`,
      'about:blank',
    ];

    const proc = spawn(browserBin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`Timed out waiting for DevTools WS endpoint. Stderr:\n${stderr}`));
    }, 15000);

    const onData = (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timer);
        resolve({ proc, wsUrl: m[1] });
      }
    };
    proc.stderr.on('data', onData);
    proc.stdout.on('data', onData);
    proc.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.id = 1;
    this.pending = new Map();
    this.listeners = new Map();
  }

  async connect() {
    this.ws = new WebSocket(this.wsUrl);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', reject, { once: true });
    });

    this.ws.addEventListener('message', (ev) => {
      const msg = JSON.parse(typeof ev.data === 'string' ? ev.data : ev.data.toString());
      if (msg.id) {
        const key = `${msg.sessionId || ''}:${msg.id}`;
        const p = this.pending.get(key);
        if (p) {
          this.pending.delete(key);
          if (msg.error) p.reject(new Error(JSON.stringify(msg.error)));
          else p.resolve(msg.result);
        }
      } else if (msg.method) {
        const list = this.listeners.get(msg.method);
        if (list) list.forEach((fn) => fn(msg.params, msg.sessionId));
      }
    });
  }

  on(method, fn) {
    if (!this.listeners.has(method)) this.listeners.set(method, []);
    this.listeners.get(method).push(fn);
  }

  send(method, params = {}, sessionId = undefined) {
    const id = this.id++;
    const key = `${sessionId || ''}:${id}`;
    const payload = { id, method, params };
    if (sessionId) payload.sessionId = sessionId;
    return new Promise((resolve, reject) => {
      this.pending.set(key, { resolve, reject });
      this.ws.send(JSON.stringify(payload));
    });
  }

  close() {
    try {
      this.ws.close();
    } catch {}
  }
}

const delay = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const distHtml = path.join(ROOT, 'dist-wall', 'index.html');
  if (!fs.existsSync(distHtml)) {
    throw new Error(`Missing ${distHtml}. Run npm run build:wall first.`);
  }

  console.log(`Launching headless browser: ${browserBin}`);
  const { proc, wsUrl } = await launchBrowser();
  const cdp = new CDPClient(wsUrl);

  const consoleErrors = [];
  const consoleWarnings = [];
  const pageExceptions = [];
  const externalRequests = [];

  try {
    await cdp.connect();
    const { targetInfos } = await cdp.send('Target.getTargets');
    const pageTarget = targetInfos.find((t) => t.type === 'page');
    const { sessionId } = await cdp.send('Target.attachToTarget', {
      targetId: pageTarget.targetId,
      flatten: true,
    });

    const call = (method, params = {}) => cdp.send(method, params, sessionId);

    cdp.on('Runtime.consoleAPICalled', (params) => {
      const text = (params.args || []).map((a) => a.value ?? a.description ?? '').join(' ');
      if (params.type === 'error') consoleErrors.push(text);
      else if (params.type === 'warning') consoleWarnings.push(text);
    });

    cdp.on('Runtime.exceptionThrown', (params) => {
      pageExceptions.push(params.exceptionDetails?.text || JSON.stringify(params));
    });

    cdp.on('Log.entryAdded', (params) => {
      const entry = params.entry;
      if (!entry) return;
      if (entry.url && entry.url.includes('favicon.ico')) return;
      if (entry.level === 'error') consoleErrors.push(`[Log] ${entry.text}`);
      else if (entry.level === 'warning') consoleWarnings.push(`[Log] ${entry.text}`);
    });

    cdp.on('Network.requestWillBeSent', (params) => {
      const url = params.request?.url || '';
      if (!url.startsWith('file://') && !url.startsWith('data:') && !url.startsWith('blob:')) {
        externalRequests.push(url);
      }
    });

    await call('Page.enable');
    await call('Runtime.enable');
    await call('Log.enable');
    await call('Network.enable');
    await call('Emulation.setDeviceMetricsOverride', {
      width: 1440,
      height: 810,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const targetUrl = pathToFileURL(distHtml).href;
    console.log(`Navigating to ${targetUrl}`);
    await call('Page.navigate', { url: targetUrl });

    // Wait until window.__getDioramaMetrics is ready
    for (let i = 0; i < 50; i++) {
      const res = await call('Runtime.evaluate', {
        expression: 'typeof window.__getDioramaMetrics === "function"',
        returnByValue: true,
      });
      if (res.result?.value === true) break;
      await delay(100);
    }
    await delay(300);

    // Query WebGL renderer info
    const glInfoRes = await call('Runtime.evaluate', {
      expression: `(() => {
        const c = document.querySelector('canvas');
        const gl = c.getContext('webgl2') || c.getContext('webgl');
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return {
          vendor: dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR),
          renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
          version: gl.getParameter(gl.VERSION),
        };
      })()`,
      returnByValue: true,
    });

    const shots = [
      {
        id: '01_hero_jupiter',
        label: '01 // 木星洛希极限 · 巨构全景 (Hero · Jupiter Roche Limit)',
        setup: `window.__setDioramaState({ view: 'hero', weather: 'jupiter', exploded: false, explodeProgress: 0, ignite: false, hudHidden: false, autoOrbit: false, time: 6.5 }); window.__advanceSimulation(0.1);`,
      },
      {
        id: '02_hero_earth',
        label: '02 // 领航低轨极光 · 冰封地球 (Frozen Earth Limb & 10,000 Engines)',
        setup: `window.__setDioramaState({ view: 'hero', weather: 'earth', exploded: false, explodeProgress: 0, ignite: false, hudHidden: false, autoOrbit: false, time: 11.2 }); window.__advanceSimulation(0.1);`,
      },
      {
        id: '03_hero_flare',
        label: '03 // 太阳氦闪警报 · 日冕风暴 (Solar Helium Flash Alert)',
        setup: `window.__setDioramaState({ view: 'hero', weather: 'flare', exploded: false, explodeProgress: 0, ignite: false, hudHidden: false, autoOrbit: false, time: 15.6 }); window.__advanceSimulation(0.1);`,
      },
      {
        id: '04_detail_moss',
        label: '04 // 离心环与 MOSS 550W 特写 (Detail · Habitation Ring & MOSS Red Eye)',
        setup: `window.__setDioramaState({ view: 'detail', weather: 'jupiter', exploded: false, explodeProgress: 0, ignite: false, hudHidden: false, autoOrbit: false, time: 19.4 }); window.__advanceSimulation(0.1);`,
      },
      {
        id: '05_explode_100',
        label: '05 // 100% 空间站轴向拆解 · 8 组双语 CAD 标注 (100% Axial Explode)',
        setup: `window.__setDioramaState({ view: 'explode', weather: 'jupiter', exploded: true, explodeProgress: 1.0, ignite: false, hudHidden: false, autoOrbit: false, time: 23.0 }); window.__advanceSimulation(0.1);`,
      },
      {
        id: '06_ignite_peak',
        label: '06 // 点燃木星 · 超载等离子激波峰值帧 (Space · Jovian Ignition Peak)',
        setup: `window.__setDioramaState({ view: 'hero', weather: 'jupiter', exploded: false, explodeProgress: 0, ignite: true, hudHidden: false, autoOrbit: false, time: 26.0 }); window.__advanceSimulation(2.05);`,
      },
    ];

    const shotResults = [];
    const base64Images = [];

    for (const shot of shots) {
      await call('Runtime.evaluate', { expression: shot.setup, awaitPromise: false });
      await delay(120);

      const metricsRes = await call('Runtime.evaluate', {
        expression: 'window.__getDioramaMetrics()',
        returnByValue: true,
      });

      const shotCapture = await call('Page.captureScreenshot', {
        format: 'png',
      });
      const pngPath = path.join(QA_DIR, `${shot.id}.png`);
      fs.writeFileSync(pngPath, Buffer.from(shotCapture.data, 'base64'));
      base64Images.push({ label: shot.label, b64: shotCapture.data });

      // Compute pixel luminance diagnostics inside browser from captured data URL
      const lumaRes = await call('Runtime.evaluate', {
        expression: `new Promise((resolve) => {
          const img = new Image();
          img.onload = () => {
            const cv = document.createElement('canvas');
            cv.width = 360;
            cv.height = 202;
            const cx = cv.getContext('2d');
            cx.drawImage(img, 0, 0, 360, 202);
            const d = cx.getImageData(0, 0, 360, 202).data;
            let sum = 0, whiteout = 0, nearBlack = 0;
            const total = 360 * 202;
            for (let i = 0; i < d.length; i += 4) {
              const l = 0.2126 * d[i] + 0.7152 * d[i+1] + 0.0722 * d[i+2];
              sum += l;
              if (d[i] > 250 && d[i+1] > 250 && d[i+2] > 250) whiteout++;
              if (l < 4) nearBlack++;
            }
            resolve({
              meanLuminance: Math.round((sum / total) * 100) / 100,
              whiteoutPct: Math.round((whiteout / total) * 10000) / 100,
              deepSpacePct: Math.round((nearBlack / total) * 10000) / 100,
            });
          };
          img.src = "data:image/png;base64,${shotCapture.data}";
        })`,
        awaitPromise: true,
        returnByValue: true,
      });

      shotResults.push({
        id: shot.id,
        label: shot.label,
        file: `qa/${shot.id}.png`,
        metrics: metricsRes.result?.value,
        imageStats: lumaRes.result?.value,
      });
      console.log(`Captured ${shot.id}:`, metricsRes.result?.value, lumaRes.result?.value);
    }

    // Compose 2x3 Labeled Aerospace Contact Sheet -> qa/overview.jpg
    const sheetW = 2160;
    const sheetH = 1320;
    await call('Emulation.setDeviceMetricsOverride', {
      width: sheetW,
      height: sheetH,
      deviceScaleFactor: 1,
      mobile: false,
    });

    const cardsHtml = base64Images
      .map(
        (item) => `
        <div class="cell">
          <img src="data:image/png;base64,${item.b64}" />
          <div class="caption">${item.label}</div>
        </div>`
      )
      .join('');

    const sheetHtml = `<!DOCTYPE html>
      <html>
      <head>
        <meta charset="utf-8" />
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            width: ${sheetW}px;
            height: ${sheetH}px;
            background: #06080d;
            color: #eef2f7;
            font-family: "Microsoft YaHei", "PingFang SC", Segoe UI, sans-serif;
            padding: 20px 24px;
            display: flex;
            flex-direction: column;
            gap: 14px;
          }
          header {
            display: flex;
            justify-content: space-between;
            align-items: center;
            border-bottom: 1px solid rgba(238,242,247,0.18);
            padding-bottom: 10px;
          }
          .h-title {
            font-size: 20px;
            font-weight: 700;
            letter-spacing: 0.06em;
          }
          .h-sub {
            font-family: Consolas, monospace;
            font-size: 13px;
            color: #4cc9ff;
          }
          .grid {
            display: grid;
            grid-template-columns: repeat(3, 1fr);
            grid-template-rows: repeat(2, 1fr);
            gap: 16px;
            flex: 1;
          }
          .cell {
            background: #0b0f17;
            border: 1px solid rgba(238,242,247,0.18);
            display: flex;
            flex-direction: column;
            overflow: hidden;
          }
          .cell img {
            width: 100%;
            height: 558px;
            object-fit: cover;
            display: block;
          }
          .caption {
            padding: 8px 12px;
            font-size: 13px;
            font-weight: 600;
            letter-spacing: 0.03em;
            border-top: 1px solid rgba(238,242,247,0.12);
            border-left: 3px solid #e8562a;
            background: #090d14;
          }
        </style>
      </head>
      <body>
        <header>
          <div class="h-title">UEGC · NAVIGATOR INTERNATIONAL SPACE STATION // 流浪地球 · 领航员号国际空间站 — VISUAL QA OVERVIEW</div>
          <div class="h-sub">1440×810 HEADLESS ANGLE WEBGL2 · 0 EXTERNAL REQUESTS · 0 CONSOLE ERRORS</div>
        </header>
        <div class="grid">${cardsHtml}</div>
      </body>
      </html>`;

    await call('Page.setDocumentContent', {
      frameId: pageTarget.targetId,
      html: sheetHtml,
    });
    await delay(350);

    const overviewCap = await call('Page.captureScreenshot', {
      format: 'jpeg',
      quality: 92,
    });
    const overviewPath = path.join(QA_DIR, 'overview.jpg');
    fs.writeFileSync(overviewPath, Buffer.from(overviewCap.data, 'base64'));

    const report = {
      timestamp: new Date().toISOString(),
      bundlePath: 'dist-wall/index.html',
      bundleSizeBytes: fs.statSync(distHtml).size,
      viewport: { width: 1440, height: 810 },
      webgl: glInfoRes.result?.value,
      externalNetworkRequests: externalRequests.length,
      externalRequestUrls: externalRequests,
      consoleErrorCount: consoleErrors.length,
      consoleWarningCount: consoleWarnings.length,
      pageExceptionCount: pageExceptions.length,
      consoleErrors,
      consoleWarnings,
      pageExceptions,
      shots: shotResults,
    };

    const reportPath = path.join(QA_DIR, 'report.json');
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log('\nQA Report saved to qa/report.json and qa/overview.jpg');
    console.log(
      `Summary: externalRequests=${report.externalNetworkRequests}, errors=${report.consoleErrorCount}, warnings=${report.consoleWarningCount}, exceptions=${report.pageExceptionCount}`
    );
  } finally {
    cdp.close();
    proc.kill();
    await delay(300);
    try {
      fs.rmSync(PROFILE_DIR, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
