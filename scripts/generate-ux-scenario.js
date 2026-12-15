'use strict';
/**
 * Captures 100% generic Demo Mode 1920x1080 screenshots (intercepting config.js so zero personal data appears)
 * and generates a comprehensive LG webOS QA UX Scenario PDF at store-assets/UX_TEST_SCENARIO.pdf.
 */
const { spawn } = require('child_process');
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const appInfo = JSON.parse(fs.readFileSync(path.join(rootDir, 'app', 'appinfo.json'), 'utf8'));
const outShotsDir = path.join(os.tmpdir(), 'lg-ha-ux-shots');
fs.mkdirSync(outShotsDir, { recursive: true });
const outPdfPath = path.join(rootDir, 'store-assets', 'UX_TEST_SCENARIO.pdf');
const iconB64 = fs.readFileSync(path.join(rootDir, 'store-assets', 'store-icon-400x400.png')).toString('base64');

const edgeBin = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe'
].find(p => fs.existsSync(p));
if (!edgeBin) { console.error('Edge not found'); process.exit(1); }

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function getJson(url) {
  return new Promise((res, rej) => http.get(url, r => {
    let b = ''; r.on('data', d => b += d); r.on('end', () => res(JSON.parse(b)));
  }).on('error', rej));
}

(async () => {
  const port = 9258;
  const userDataDir = path.join(outShotsDir, 'profile');
  fs.rmSync(userDataDir, { recursive: true, force: true });

  const proc = spawn(edgeBin, [
    '--headless=new', '--disable-gpu', '--window-size=1920,1080',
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
    if (m.method === 'Fetch.requestPaused') {
      const reqId = m.params.requestId;
      const u = m.params.request.url;
      if (u.indexOf('config.js') !== -1) {
        // Serve empty store config (zero personal credentials)
        const emptyCfg = Buffer.from('window.HA_CONFIG = {};').toString('base64');
        ws.send(JSON.stringify({
          id: cid++,
          method: 'Fetch.fulfillRequest',
          params: {
            requestId: reqId,
            responseCode: 200,
            responseHeaders: [{ name: 'Content-Type', value: 'application/javascript' }],
            body: emptyCfg
          }
        }));
      } else {
        ws.send(JSON.stringify({ id: cid++, method: 'Fetch.continueRequest', params: { requestId: reqId } }));
      }
      return;
    }
    if (m.id && pending[m.id]) { pending[m.id](m); delete pending[m.id]; }
  };

  function send(method, params) {
    return new Promise(res => {
      const id = cid++;
      pending[id] = res;
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  async function evalJs(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  }

  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Fetch.enable', { patterns: [{ urlPattern: '*config.js*' }] });
  await send('Page.navigate', { url: 'http://127.0.0.1:8090/' });
  await sleep(2200);

  const shots = {};
  async function snap(key) {
    const res = await send('Page.captureScreenshot', { format: 'jpeg', quality: 88 });
    shots[key] = res.result.data;
    fs.writeFileSync(path.join(outShotsDir, key + '.jpg'), Buffer.from(res.result.data, 'base64'));
    console.log('Captured:', key);
  }

  // 1. Clean Store First-Launch Connect Wizard / Demo Mode screen
  await snap('onboarding');

  // Click Try Live Demo Mode
  await evalJs(`(function(){ var b = document.getElementById('cfg-demo-btn') || document.querySelector('[data-focus-id="cfg-demo"]'); if (b) b.click(); })()`);
  await sleep(1600);

  // 2. Home Cockpit (Demo Mode)
  await snap('home');

  // 3. Rooms Split View
  await evalJs(`document.querySelector('[data-tab="rooms"]').click()`);
  await sleep(600);
  await snap('rooms');

  // 4. Lights + Detail Modal
  await evalJs(`document.querySelector('[data-tab="lights"]').click()`);
  await sleep(500);
  await snap('lights');
  await evalJs(`(function(){ var b = document.querySelector('.tile-detail-btn'); if (b) b.click(); })()`);
  await sleep(400);
  await snap('light_modal');
  await evalJs(`(function(){ var b = document.getElementById('modal-close-btn'); if (b) b.click(); })()`);
  await sleep(300);

  // 5. Thermostats
  await evalJs(`document.querySelector('[data-tab="thermostats"]').click()`);
  await sleep(500);
  await snap('thermostats');

  // 6. Energy Dashboard
  await evalJs(`document.querySelector('[data-tab="energy"]').click()`);
  await sleep(600);
  await snap('energy_top');
  await evalJs(`document.getElementById('content-scroll').scrollTop = 580`);
  await sleep(300);
  await snap('energy_chart');

  // 7. Weather & Forecast
  await evalJs(`document.querySelector('[data-tab="weather"]') ? document.querySelector('[data-tab="weather"]').click() : document.getElementById('weather-pill').click()`);
  await sleep(600);
  await snap('weather');

  // 8. Doors & Security
  await evalJs(`document.querySelector('[data-tab="security"]').click()`);
  await sleep(500);
  await snap('security');

  // 9. People & Devices
  await evalJs(`document.querySelector('[data-tab="people"]').click()`);
  await sleep(500);
  await snap('people');

  // 10. Settings (showing Auto-Ambient idle toggle + interval + Slide Rotation)
  await evalJs(`document.querySelector('[data-tab="settings"]').click()`);
  await sleep(500);
  await evalJs(`document.getElementById('content-scroll').scrollTop = 360`);
  await sleep(250);
  await snap('settings');

  // 11. Ambient Mode slides (Clock, Energy, Weather, Full-Screen Calendar)
  await evalJs(`document.querySelector('[data-tab="home"]').click()`);
  await sleep(400);
  await evalJs(`document.getElementById('sidebar-ambient-btn').click()`);
  await sleep(600);
  await snap('amb_clock');
  await evalJs(`document.querySelectorAll('.ambient-dot')[1].click()`);
  await sleep(450);
  await snap('amb_energy');
  await evalJs(`document.querySelectorAll('.ambient-dot')[2].click()`);
  await sleep(450);
  await snap('amb_weather');
  await evalJs(`document.querySelectorAll('.ambient-dot')[3].click()`);
  await sleep(450);
  await snap('amb_calendar');

  // Build crisp 16:9 multi-slide UX Scenario HTML document and render to PDF
  const pdfHtml = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<title>Home Assistant (com.ubhits.hacontrol) - UX Scenario Guide</title>
<style>
  @page { size: 13.333in 7.5in; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
    background: #070d1a;
    color: #e2e8f0;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .slide {
    width: 13.333in;
    height: 7.5in;
    padding: 0.42in 0.52in;
    background: linear-gradient(155deg, #0b1326 0%, #060b16 100%);
    page-break-after: always;
    display: flex;
    flex-direction: column;
    position: relative;
    overflow: hidden;
  }
  .slide:last-child { page-break-after: auto; }
  .slide-top {
    display: flex;
    align-items: center;
    justify-content: space-between;
    border-bottom: 1px solid rgba(148,163,184,0.2);
    padding-bottom: 10px;
    margin-bottom: 16px;
  }
  .slide-kicker {
    font-size: 11px;
    font-weight: 800;
    letter-spacing: 1.4px;
    text-transform: uppercase;
    color: #38bdf8;
  }
  .slide-title {
    font-size: 24px;
    font-weight: 800;
    color: #ffffff;
    margin-top: 2px;
  }
  .page-badge {
    font-size: 12px;
    font-weight: 700;
    color: #94a3b8;
    background: rgba(255,255,255,0.06);
    border: 1px solid rgba(255,255,255,0.1);
    padding: 5px 12px;
    border-radius: 14px;
  }
  .cover-wrap {
    flex: 1;
    display: flex;
    align-items: center;
    gap: 44px;
  }
  .cover-left { flex: 1.15; }
  .cover-right { flex: 1; display: flex; flex-direction: column; gap: 14px; }
  .cover-brand { display: flex; align-items: center; gap: 18px; margin-bottom: 20px; }
  .cover-icon {
    width: 88px; height: 88px; border-radius: 18px;
    border: 2px solid rgba(56,189,248,0.45);
    box-shadow: 0 12px 28px rgba(0,0,0,0.45);
  }
  .cover-h1 { font-size: 40px; font-weight: 800; color: #ffffff; line-height: 1.08; }
  .cover-sub { font-size: 16px; color: #94a3b8; margin-top: 6px; }
  .cover-desc { font-size: 14.5px; color: #cbd5e1; line-height: 1.55; margin-bottom: 20px; }
  .meta-table {
    width: 100%; border-collapse: collapse; font-size: 13px;
    background: rgba(15,23,42,0.75); border: 1px solid rgba(148,163,184,0.2); border-radius: 12px; overflow: hidden;
  }
  .meta-table th, .meta-table td {
    padding: 9px 14px; text-align: left; border-bottom: 1px solid rgba(148,163,184,0.12);
  }
  .meta-table tr:last-child th, .meta-table tr:last-child td { border-bottom: none; }
  .meta-table th { width: 34%; color: #94a3b8; font-weight: 700; background: rgba(255,255,255,0.03); }
  .meta-table td { color: #f8fafc; font-weight: 600; }
  .qa-box {
    background: rgba(14,165,233,0.12); border: 1.5px solid rgba(56,189,248,0.42);
    border-radius: 14px; padding: 14px 18px;
  }
  .qa-box h3 { font-size: 14px; color: #7dd3fc; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.7px; }
  .qa-box p, .qa-box li { font-size: 13px; color: #e2e8f0; line-height: 1.48; }
  .qa-box ol { padding-left: 18px; }
  .shot-card {
    background: rgba(15,23,42,0.8);
    border: 1px solid rgba(148,163,184,0.22);
    border-radius: 12px;
    padding: 8px;
    display: flex;
    flex-direction: column;
  }
  .shot-card img {
    width: 100%;
    height: auto;
    border-radius: 8px;
    display: block;
    border: 1px solid rgba(255,255,255,0.08);
  }
  .shot-cap {
    font-size: 11.5px;
    font-weight: 700;
    color: #cbd5e1;
    margin-top: 6px;
    display: flex;
    justify-content: space-between;
  }
  .shot-cap span { color: #38bdf8; font-weight: 700; }
  .split-2 { flex: 1; display: flex; gap: 22px; align-items: stretch; min-height: 0; }
  .col-shot { flex: 1.55; display: flex; flex-direction: column; justify-content: center; }
  .col-info { flex: 1; display: flex; flex-direction: column; gap: 12px; justify-content: center; }
  .grid-2x2 { flex: 1; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 14px; min-height: 0; }
  .grid-2x1 { flex: 1; display: grid; grid-template-columns: 1fr 1fr; gap: 18px; align-items: center; }
  .info-card {
    background: rgba(15,23,42,0.72);
    border: 1px solid rgba(148,163,184,0.18);
    border-radius: 12px;
    padding: 13px 15px;
  }
  .info-card h4 { font-size: 13.5px; font-weight: 800; color: #38bdf8; margin-bottom: 6px; text-transform: uppercase; letter-spacing: 0.6px; }
  .info-card ul { padding-left: 16px; }
  .info-card li { font-size: 12.5px; color: #cbd5e1; line-height: 1.48; margin-bottom: 4px; }
  .info-card p { font-size: 12.5px; color: #cbd5e1; line-height: 1.48; }
  .key-table { width: 100%; border-collapse: collapse; font-size: 12.5px; background: rgba(15,23,42,0.8); border: 1px solid rgba(148,163,184,0.22); border-radius: 12px; overflow: hidden; }
  .key-table th { background: rgba(56,189,248,0.14); color: #7dd3fc; font-weight: 800; padding: 9px 12px; text-align: left; }
  .key-table td { padding: 8px 12px; border-top: 1px solid rgba(148,163,184,0.12); color: #e2e8f0; }
  .kbd { display: inline-block; padding: 2px 8px; border-radius: 6px; background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.22); font-weight: 700; color: #ffffff; font-size: 11.5px; }
  .mini-shot img { max-height: 2.35in; object-fit: contain; background: #050a14; }
  .foot-note { font-size: 11px; color: #64748b; margin-top: 8px; text-align: right; }
</style>
</head>
<body>

<!-- SLIDE 1: COVER & BASIC APP INFORMATION -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">LG webOS TV App QA · UX Scenario Document</div>
      <div class="slide-title">Home Assistant — Smart Home TV Controller</div>
    </div>
    <div class="page-badge">Page 1 of 9</div>
  </div>
  <div class="cover-wrap">
    <div class="cover-left">
      <div class="cover-brand">
        <img class="cover-icon" src="data:image/png;base64,${iconB64}" />
        <div>
          <div class="cover-h1">Home Assistant</div>
          <div class="cover-sub">TV-First Smart Home Dashboard &amp; Ambient Wall Display</div>
        </div>
      </div>
      <p class="cover-desc">
        <strong>Home Assistant</strong> is a standalone LG webOS TV dashboard for viewing and controlling any local Home Assistant smart-home server directly from the living room TV using a standard LG D-Pad remote or Magic Remote (Air Mouse &amp; Scroll Wheel). It includes a full built-in <strong>Live Demo Mode</strong> so QA testers and new users can evaluate every screen without needing a local Home Assistant server.
      </p>
      <table class="meta-table">
        <tr><th>Application Title</th><td>Home Assistant</td></tr>
        <tr><th>App ID / Version</th><td>com.ubhits.hacontrol &nbsp;·&nbsp; v${appInfo.version}</td></tr>
        <tr><th>Category &amp; Resolution</th><td>Life &nbsp;·&nbsp; 1920 × 1080 (Full HD Landscape)</td></tr>
        <tr><th>Supported Platforms</th><td>LG webOS TV 3.5 and newer (Pure ES5, zero external CDN dependencies)</td></tr>
        <tr><th>Supported Input</th><td>LG Standard Remote (5-Way D-Pad, Back, Ch+/Ch-, Color Keys) &amp; Magic Remote (Pointer + Wheel)</td></tr>
        <tr><th>App Tile / Icon Color</th><td>Solid Flat #0F172A (No Gradients)</td></tr>
      </table>
    </div>
    <div class="cover-right">
      <div class="qa-box">
        <h3>Quick Start for LG QA Testers (No Server Required)</h3>
        <ol>
          <li>Launch <strong>Home Assistant</strong> from the LG webOS Launcher.</li>
          <li>On the initial Connect screen, select the blue <strong>"Try Live Demo Mode"</strong> button using the D-Pad + OK or Magic Remote pointer.</li>
          <li>The app loads a complete simulated smart home (lights, fans, thermostats, energy/solar/battery, weather, security sensors, cameras, people, vacuums, media, routines, and 4-slide Ambient Mode) — every control is live and interactive.</li>
          <li>Press <strong>Back</strong> from the Home tab to verify the clean Exit Confirmation dialog.</li>
        </ol>
      </div>
      <div class="shot-card">
        <img src="data:image/jpeg;base64,${shots.home}" />
        <div class="shot-cap">Home Cockpit Overview (Live Demo Mode) <span>1920 × 1080</span></div>
      </div>
    </div>
  </div>
</div>

<!-- SLIDE 2: LAUNCH, ONBOARDING & DEMO MODE -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 1 · App Launch &amp; Onboarding Flow</div>
      <div class="slide-title">Initial Launch, Connection Wizard &amp; 1-Click Demo Mode</div>
    </div>
    <div class="page-badge">Page 2 of 9</div>
  </div>
  <div class="split-2">
    <div class="col-shot">
      <div class="shot-card">
        <img src="data:image/jpeg;base64,${shots.onboarding}" />
        <div class="shot-cap">First-Launch Screen (Unconfigured State) <span>Settings / Connect Wizard</span></div>
      </div>
    </div>
    <div class="col-info">
      <div class="info-card">
        <h4>3 Connection Options + Instant Demo</h4>
        <ul>
          <li><strong>Try Live Demo Mode:</strong> Highlighted at top-right so LG QA testers and prospective users can explore every tab and interactive control immediately without a Home Assistant server.</li>
          <li><strong>Option 1 — Scan with Your Phone:</strong> Displays a local-network QR code served by the bundled webOS JS service so users can authenticate with their phone's password manager &amp; 2FA.</li>
          <li><strong>Option 2 — Sign In on TV:</strong> Native Home Assistant OAuth username/password + 2FA login directly on the TV, with automatic LAN discovery.</li>
          <li><strong>Advanced — Access Token:</strong> Manual server URL + Long-Lived Access Token override stored locally on the TV.</li>
        </ul>
      </div>
      <div class="info-card">
        <h4>QA Verification Scenario</h4>
        <ul>
          <li>Verify splash screen dismisses cleanly and focus lands on an actionable control.</li>
          <li>Press <strong>OK</strong> on <strong>Try Live Demo Mode</strong> → app transitions smoothly to the Home Cockpit with live interactive devices and a convenient <strong>Exit Demo</strong> pill in the top-right banner.</li>
        </ul>
      </div>
    </div>
  </div>
</div>

<!-- SLIDE 3: HOME COCKPIT -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 2 · Main Navigation &amp; Home Cockpit</div>
      <div class="slide-title">Home Cockpit — Live Telemetry, Status Pills &amp; Quick Jump</div>
    </div>
    <div class="page-badge">Page 3 of 9</div>
  </div>
  <div class="split-2">
    <div class="col-shot">
      <div class="shot-card">
        <img src="data:image/jpeg;base64,${shots.home}" />
        <div class="shot-cap">Home Cockpit — Zero-Scroll Full HD Overview <span>D-Pad &amp; Magic Remote</span></div>
      </div>
    </div>
    <div class="col-info">
      <div class="info-card">
        <h4>Screen Architecture</h4>
        <ul>
          <li><strong>Left Navigation Rail:</strong> Clock, live weather pill (opens Weather &amp; Forecast), dynamic category tabs with live active badges, and <strong>Ambient Mode</strong> button at the bottom. Long-press <strong>OK</strong> on any nav item to reorder the sidebar.</li>
          <li><strong>Top Cockpit Banner:</strong> Contextual greeting, indoor average temperature, and clickable status pills (<strong>Open Doors</strong>, <strong>Lights On</strong>, <strong>Fans On</strong>, <strong>HVAC</strong>, <strong>People Home</strong>) that jump directly to the filtered "On / Open" view of that category.</li>
          <li><strong>5 Adaptive KPI Cards:</strong> Live House Load, Solar Generation, Net Grid Analog Gauge, Home Battery, and YTD Net Grid (automatically adapts to Lighting / Security / Climate cards for homes without solar or batteries).</li>
          <li><strong>3-Column Bento Row:</strong> Weather + 6-day forecast, Energy Distribution + live power bars, and Monthly Calendar with upcoming events.</li>
        </ul>
      </div>
      <div class="info-card">
        <h4>Navigation Scenario</h4>
        <p>Press <strong>Left</strong> from content to return to the sidebar; press <strong>Right</strong> to enter cards; press <strong>OK</strong> on any KPI or bento panel to jump to its detailed screen.</p>
      </div>
    </div>
  </div>
</div>

<!-- SLIDE 4: ROOMS, LIGHTS & DETAIL CONTROLS -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 3 · Room &amp; Device Controls</div>
      <div class="slide-title">Rooms Split-View, Lights Grid, Detail Modal &amp; Thermostats</div>
    </div>
    <div class="page-badge">Page 4 of 9</div>
  </div>
  <div class="grid-2x2">
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.rooms}" />
      <div class="shot-cap">Rooms Split View — Vertical Room List + Room Devices <span>OK to toggle, Hold to reorder</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.lights}" />
      <div class="shot-cap">Lights Tab — Favorites, On Now &amp; Room Filters <span>Quick All-Off &amp; Star Pinning</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.light_modal}" />
      <div class="shot-cap">Light Detail Modal — Brightness, Color Temp &amp; RGB Presets <span>Back closes cleanly</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.thermostats}" />
      <div class="shot-cap">Thermostats — HVAC Modes &amp; Target Temp Step Controls <span>°F / °C auto-detected</span></div>
    </div>
  </div>
  <div class="foot-note">QA Test: Toggle any light/fan card with OK; open Details button for brightness/color sliders; step thermostat temperature up/down and switch modes.</div>
</div>

<!-- SLIDE 5: ENERGY & WEATHER ANALYTICS -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 4 · Telemetry &amp; Forecasting</div>
      <div class="slide-title">Energy Analytics (Scrollable) &amp; Weather Forecast</div>
    </div>
    <div class="page-badge">Page 5 of 9</div>
  </div>
  <div class="grid-2x2">
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.energy_top}" />
      <div class="shot-cap">Energy — Live Power Flow &amp; Today's Totals <span>Toggle Live / Totals</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.energy_chart}" />
      <div class="shot-cap">Energy (Scrolled) — Multi-Year Cumulative Net Grid <span>D-Pad Down / Wheel / Scroll Buttons</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.weather}" />
      <div class="shot-cap">Weather &amp; Forecast — Temp/Rain Graph, Sun Path, Moon Phase &amp; 8-Day <span>Click any day</span></div>
    </div>
    <div class="info-card" style="display:flex;flex-direction:column;justify-content:center;">
      <h4>Universal Scrolling &amp; Interactive Controls</h4>
      <ul>
        <li><strong>D-Pad Scrolling:</strong> Pressing <strong>Up / Down</strong> smoothly scrolls tall pages (such as Energy's charts and tables) even when sections contain read-only visuals, and <strong>Ch+ / Ch-</strong> (PageUp / PageDown) page-scrolls.</li>
        <li><strong>Magic Remote &amp; Mouse:</strong> Scroll wheel, click-and-drag grab scrolling, wider scrollbar, and auto-hiding <strong>▲ / ▼</strong> buttons in the bottom-right corner work on every scrollable screen.</li>
        <li><strong>Weather Interactivity:</strong> Switch hourly window (Next 12h / 24h / Tomorrow / 48h) and select any forecast day in the 8-day list for detailed conditions.</li>
      </ul>
    </div>
  </div>
</div>

<!-- SLIDE 6: SECURITY, PEOPLE & SETTINGS -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 5 · Home Security, Presence &amp; Preferences</div>
      <div class="slide-title">Doors &amp; Security, People &amp; Devices, and App Settings</div>
    </div>
    <div class="page-badge">Page 6 of 9</div>
  </div>
  <div class="grid-2x2">
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.security}" />
      <div class="shot-cap">Doors &amp; Security — Garage Covers, Locks, Alarm &amp; Contact Sensors <span>Filter Open / All</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.people}" />
      <div class="shot-cap">People &amp; Devices — Resident Presence &amp; Tracked Device Battery/Location <span>Home / Away / Devices</span></div>
    </div>
    <div class="shot-card mini-shot">
      <img src="data:image/jpeg;base64,${shots.settings}" />
      <div class="shot-cap">Settings — Auto-Ambient Idle On/Off, Timeout Interval &amp; Slide Rotation <span>Persisted Locally</span></div>
    </div>
    <div class="info-card" style="display:flex;flex-direction:column;justify-content:center;">
      <h4>Additional Supported Categories</h4>
      <ul>
        <li><strong>Cameras:</strong> Live auto-refreshing snapshot grid with full-screen modal view (supports optional go2rtc stream URL or native HA snapshots).</li>
        <li><strong>Media Players:</strong> Play/pause, track skip, and volume control for TVs &amp; smart speakers.</li>
        <li><strong>Vacuums &amp; Routines:</strong> Start/pause/dock robot vacuums and trigger Home Assistant scenes &amp; scripts in one click.</li>
        <li><strong>Notifications:</strong> View and dismiss Home Assistant persistent notifications in real time.</li>
      </ul>
    </div>
  </div>
</div>

<!-- SLIDE 7: AMBIENT WALL DISPLAY MODE (PART 1) -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 6 · Ambient Wall Display Mode (Burn-In Safe)</div>
      <div class="slide-title">4-Slide Auto-Rotating Wall Display — Clock &amp; Energy Slides</div>
    </div>
    <div class="page-badge">Page 7 of 9</div>
  </div>
  <div class="grid-2x1">
    <div class="shot-card">
      <img src="data:image/jpeg;base64,${shots.amb_clock}" />
      <div class="shot-cap">Slide 1: Clock &amp; Home Pulse <span>Live Status Pills &amp; Bottom Telemetry Dock</span></div>
    </div>
    <div class="shot-card">
      <img src="data:image/jpeg;base64,${shots.amb_energy}" />
      <div class="shot-cap">Slide 2: Energy &amp; Past Years <span>Flow Diagram, Net Grid Gauge &amp; Multi-Year Curve</span></div>
    </div>
  </div>
  <div class="info-card" style="margin-top:14px;">
    <h4>Ambient Mode UX Flow &amp; OLED Protection</h4>
    <p>Launch manually from the sidebar <strong>Ambient Mode</strong> button or automatically after idle timeout (configurable in Settings: <strong>On / Off</strong>, default <strong>5 min</strong>). Rotates automatically across all 4 slides every 10 seconds (configurable: Off / 7s / 10s / 15s) with subtle pixel-shifting to prevent burn-in. Press <strong>Left / Right</strong> to browse slides manually; press <strong>OK / Back</strong> (or click) to exit back to the previous screen.</p>
  </div>
</div>

<!-- SLIDE 8: AMBIENT WALL DISPLAY MODE (PART 2) -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 7 · Ambient Wall Display Mode (Weather &amp; Calendar)</div>
      <div class="slide-title">Ambient Weather &amp; Sky + Full-Screen Monthly Wall Calendar</div>
    </div>
    <div class="page-badge">Page 8 of 9</div>
  </div>
  <div class="grid-2x1">
    <div class="shot-card">
      <img src="data:image/jpeg;base64,${shots.amb_weather}" />
      <div class="shot-cap">Slide 3: Weather &amp; Sky <span>Full-Day Graph with NOW Pointer, Sun/Moon &amp; Room Comfort Band</span></div>
    </div>
    <div class="shot-card">
      <img src="data:image/jpeg;base64,${shots.amb_calendar}" />
      <div class="shot-cap">Slide 4: Full-Screen Wall Calendar <span>Edge-to-Edge Day Boxes with Inline Color-Coded Events</span></div>
    </div>
  </div>
  <div class="info-card" style="margin-top:14px;">
    <h4>Highlights on Slides 3 &amp; 4</h4>
    <p><strong>Weather &amp; Sky:</strong> Combines today's observed history and remaining forecast into a full-day chart with a live <strong>NOW</strong> pointer, symmetrical <strong>Sun Path</strong> &amp; <strong>Moon Phase</strong> cards, 5-day outlook, and a comparative <strong>Indoor Room Climates</strong> chart showing each room relative to the green Comfort Zone. &nbsp;<strong>Calendar:</strong> Displays the full month edge-to-edge with color-coded Family, Birthday, and Holiday events right inside each day box.</p>
  </div>
</div>

<!-- SLIDE 9: REMOTE KEY MAP & QA CHECKLIST -->
<div class="slide">
  <div class="slide-top">
    <div>
      <div class="slide-kicker">Step 8 · Remote Control Key Mapping &amp; QA Checklist</div>
      <div class="slide-title">LG Standard Remote &amp; Magic Remote Specification</div>
    </div>
    <div class="page-badge">Page 9 of 9</div>
  </div>
  <div class="split-2">
    <div style="flex:1.25;">
      <table class="key-table">
        <thead>
          <tr><th style="width:28%;">Remote Key / Input</th><th>Behavior Across App</th></tr>
        </thead>
        <tbody>
          <tr><td><span class="kbd">▲</span> <span class="kbd">▼</span> <span class="kbd">◀</span> <span class="kbd">▶</span> D-Pad</td><td>Spatial 4-way focus navigation between sidebar, filters, and cards; automatically scrolls tall pages when no focusable lies ahead. In Ambient Mode, ◀ / ▶ switches slides.</td></tr>
          <tr><td><span class="kbd">OK / Enter</span></td><td>Activates focused button, toggles light/fan/switch/lock, opens modal, or exits Ambient Mode.</td></tr>
          <tr><td><span class="kbd">Long-Press OK</span></td><td>Enters drag/D-Pad reorder mode on sidebar items, room list items, or device tiles.</td></tr>
          <tr><td><span class="kbd">BACK</span> (keyCode 461)</td><td>Closes Ambient Mode → closes open modal/camera → cancels reorder mode → returns to Home tab → opens Exit Confirmation dialog (Confirm Exit / Cancel).</td></tr>
          <tr><td><span class="kbd">CH +</span> / <span class="kbd">CH -</span></td><td>Smoothly page-scrolls the active content area up or down by 65% of viewport height.</td></tr>
          <tr><td><span class="kbd">RED</span> / <span class="kbd">GREEN</span> / <span class="kbd">YELLOW</span> / <span class="kbd">BLUE</span></td><td>Quick shortcuts for Favorites / Refresh / Home / Settings &amp; Ambient Mode.</td></tr>
          <tr><td><span class="kbd">Magic Remote Pointer</span></td><td>Hover highlights cards without stealing keyboard focus from inputs; click activates; click-and-drag or scroll wheel scrolls any scrollable pane; auto-hiding ▲/▼ buttons available.</td></tr>
        </tbody>
      </table>
    </div>
    <div style="flex:0.9;display:flex;flex-direction:column;gap:14px;">
      <div class="info-card">
        <h4>Exit &amp; Lifecycle Handling</h4>
        <ul>
          <li>Pressing <strong>Back</strong> from the Home tab displays a clear modal dialog (<strong>Exit App</strong> / <strong>Stay</strong>) instead of exiting abruptly.</li>
          <li>Supports webOS <code>handlesRelaunch: true</code> and <code>disableBackHistoryAPI: true</code> for smooth relaunch and compliant Back key behavior.</li>
          <li>Automatically reconnects cleanly on network recovery or TV wake from standby.</li>
        </ul>
      </div>
      <div class="info-card">
        <h4>Privacy &amp; Security</h4>
        <ul>
          <li>Zero cloud relay or third-party analytics — connects strictly to the user's own local Home Assistant server over LAN/HTTPS.</li>
          <li>All credentials and preferences remain stored locally on the TV only.</li>
        </ul>
      </div>
    </div>
  </div>
</div>

</body>
</html>`;

  const htmlFile = path.join(outShotsDir, 'ux-scenario.html');
  fs.writeFileSync(htmlFile, pdfHtml, 'utf8');

  await send('Fetch.disable');
  await send('Emulation.clearDeviceMetricsOverride');
  await send('Page.navigate', { url: 'file:///' + htmlFile.replace(/\\/g, '/') });
  await sleep(1000);

  const pdfRes = await send('Page.printToPDF', {
    landscape: true,
    printBackground: true,
    paperWidth: 13.333,
    paperHeight: 7.5,
    marginTop: 0,
    marginBottom: 0,
    marginLeft: 0,
    marginRight: 0,
    preferCSSPageSize: true
  });
  const pdfBuf = Buffer.from(pdfRes.result.data, 'base64');
  fs.mkdirSync(path.dirname(outPdfPath), { recursive: true });
  fs.writeFileSync(outPdfPath, pdfBuf);
  console.log(`Generated ${outPdfPath} (${(pdfBuf.length / 1024).toFixed(1)} KB, 9 slides)`);

  ws.close();
  proc.kill();
  process.exit(0);
})().catch(err => { console.error(err); process.exit(1); });
