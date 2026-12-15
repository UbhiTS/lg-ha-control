'use strict';
/**
 * Generates crisp, anti-aliased flat-background LG webOS app icons (ZERO gradients — LG QA compliant).
 * All icons share exact solid #0F172A background matching appinfo.json iconColor/bgColor and Seller Lounge Tile Color.
 * Outputs:
 *   app/icon-v8.png & app/icon.png (80x80)
 *   app/largeIcon-v8.png & app/largeIcon.png (130x130)
 *   store-assets/store-icon-400x400.png (400x400)
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const edgeBin = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].find(p => fs.existsSync(p));
if (!edgeBin) { console.error('Edge not found'); process.exit(1); }

const BG_HEX = '#0F172A';

function buildIconHtml(size, withLabel) {
  // Crisp Home Assistant house emblem on 100% solid flat #0F172A background (ZERO gradients, generous safe margins)
  const iconBox = withLabel ? Math.round(size * 0.48) : Math.round(size * 0.64);
  const fontSize = Math.round(size * 0.082);
  const labelGap = Math.round(size * 0.06);

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    width: ${size}px;
    height: ${size}px;
    overflow: hidden;
    background: ${BG_HEX};
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  }
  .lbl {
    margin-top: ${labelGap}px;
    color: #FFFFFF;
    font-size: ${fontSize}px;
    font-weight: 600;
    letter-spacing: -0.01em;
    line-height: 1.1;
    text-align: center;
  }
</style>
</head>
<body>
  <svg viewBox="0 0 240 240" width="${iconBox}" height="${iconBox}" xmlns="http://www.w3.org/2000/svg">
    <path d="M120 20 L216 106 C220 110 222 115 222 121 L222 204 C222 214 214 222 204 222 L36 222 C26 222 18 214 18 204 L18 121 C18 115 20 110 24 106 Z" fill="#18BCF2"/>
    <rect x="112" y="102" width="16" height="120" fill="#FFFFFF"/>
    <circle cx="120" cy="96" r="19" fill="#FFFFFF"/>
    <path d="M120 222 L72 174 L83 163 L120 200 Z" fill="#FFFFFF"/>
    <circle cx="72" cy="166" r="19" fill="#FFFFFF"/>
    <path d="M120 198 L168 150 L157 139 L120 176 Z" fill="#FFFFFF"/>
    <circle cx="168" cy="142" r="19" fill="#FFFFFF"/>
  </svg>
  ${withLabel ? '<div class="lbl">Home Assistant</div>' : ''}
</body>
</html>`;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((res, rej) => http.get(url, r => {
    let b = ''; r.on('data', d => b += d); r.on('end', () => res(JSON.parse(b)));
  }).on('error', rej));
}

(async () => {
  const port = 9255;
  const userDataDir = path.join(require('os').tmpdir(), 'lg-ha-icon-gen');
  const proc = spawn(edgeBin, [
    '--headless=new', '--disable-gpu', '--window-size=600,600',
    `--remote-debugging-port=${port}`, `--user-data-dir=${userDataDir}`, 'about:blank'
  ], { stdio: 'ignore' });

  let target = null;
  for (let i = 0; i < 30; i++) {
    try {
      const list = await getJson(`http://127.0.0.1:${port}/json`);
      target = list.find(t => t.type === 'page');
      if (target) break;
    } catch (_) {}
    await sleep(250);
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise(r => ws.onopen = r);
  let cid = 1;
  const pending = {};
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
  };
  function send(method, params) {
    return new Promise(res => {
      const id = cid++;
      pending[id] = res;
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }

  async function renderPng(size, withLabel, outPaths) {
    await send('Emulation.setDeviceMetricsOverride', {
      width: size, height: size, deviceScaleFactor: 1, mobile: false
    });
    const html = buildIconHtml(size, withLabel);
    await send('Page.navigate', { url: 'data:text/html;charset=utf-8,' + encodeURIComponent(html) });
    await sleep(250);
    const shot = await send('Page.captureScreenshot', {
      format: 'png',
      clip: { x: 0, y: 0, width: size, height: size, scale: 1 }
    });
    const buf = Buffer.from(shot.result.data, 'base64');
    for (const p of outPaths) {
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, buf);
      console.log(`Saved ${p} (${size}x${size}, ${buf.length} bytes)`);
    }
  }

  await renderPng(80, false, [
    path.join(rootDir, 'app', 'icon-v8.png'),
    path.join(rootDir, 'app', 'icon.png')
  ]);
  await renderPng(130, true, [
    path.join(rootDir, 'app', 'largeIcon-v8.png'),
    path.join(rootDir, 'app', 'largeIcon.png')
  ]);
  await renderPng(400, true, [
    path.join(rootDir, 'store-assets', 'store-icon-400x400.png')
  ]);

  ws.close();
  proc.kill();
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
