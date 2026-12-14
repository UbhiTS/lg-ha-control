/*
 * Captures 5 pixel-perfect 1920x1080 store screenshots in Demo Mode
 * using a local HTTP server + headless Microsoft Edge + Chrome DevTools Protocol (CDP).
 */
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const rootDir = path.join(__dirname, '..');
const appDir = path.join(rootDir, 'app');
const outDir = path.join(rootDir, 'store-assets');
fs.mkdirSync(outDir, { recursive: true });

const edgePath = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf'
};

const server = http.createServer(function (req, res) {
  const urlObj = new URL(req.url, 'http://127.0.0.1');
  const pathname = urlObj.pathname === '/' ? '/index.html' : urlObj.pathname;

  if (pathname === '/config.js') {
    res.writeHead(200, { 'Content-Type': MIME['.js'] });
    res.end("window.HA_DEFAULT_CONFIG = { haUrl: '', haToken: '', go2rtcUrl: '', defaultArea: 'living room', cameraRefreshMs: 12000 };");
    return;
  }

  const fullPath = path.join(appDir, pathname);
  if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
    res.writeHead(404);
    res.end('Not found');
    return;
  }

  const ext = path.extname(fullPath).toLowerCase();
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
  fs.createReadStream(fullPath).pipe(res);
});

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

async function waitForCdp(debugPort) {
  for (let i = 0; i < 40; i++) {
    try {
      const r = await fetch('http://127.0.0.1:' + debugPort + '/json/list');
      const list = await r.json();
      const page = list.find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (page) return page.webSocketDebuggerUrl;
    } catch (e) {}
    await sleep(200);
  }
  throw new Error('Edge CDP did not start');
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    ws.onopen = () => resolve({
      send(method, params) {
        return new Promise((res, rej) => {
          const id = nextId++;
          pending.set(id, { res, rej });
          ws.send(JSON.stringify({ id, method, params: params || {} }));
        });
      },
      close() { try { ws.close(); } catch (e) {} }
    });
    ws.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) p.rej(new Error(msg.error.message));
        else p.res(msg.result);
      }
    };
    ws.onerror = (e) => reject(e);
  });
}

server.listen(0, '127.0.0.1', async function () {
  const port = server.address().port;
  const debugPort = 9237;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-ha-cdp-'));
  const proc = spawn(edgePath, [
    '--headless=new',
    '--disable-gpu',
    '--no-first-run',
    '--no-default-browser-check',
    '--remote-debugging-port=' + debugPort,
    '--user-data-dir=' + tmpDir,
    '--window-size=1920,1080',
    'about:blank'
  ], { stdio: 'ignore' });

  try {
    const wsUrl = await waitForCdp(debugPort);
    const cdp = await createCdpClient(wsUrl);
    await cdp.send('Emulation.setDeviceMetricsOverride', {
      width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false
    });
    await cdp.send('Page.navigate', { url: 'http://127.0.0.1:' + port + '/index.html' });
    await sleep(900);

    // 1. Capture Sign-In screen (populate sample QR code for crisp visual)
    await cdp.send('Runtime.evaluate', {
      expression: `(function(){
        var box = document.getElementById('qr-code-box');
        if (box && typeof qrcode === 'function') {
          var qr = qrcode(0, 'M'); qr.addData('http://192.168.1.100:8765/pair?s=sample'); qr.make();
          box.innerHTML = qr.createImgTag(5, 2);
        }
        var u = document.getElementById('qr-url-text');
        if (u) { u.textContent = 'http://192.168.1.100:8765'; u.className = 'qr-url'; }
        var st = document.getElementById('qr-status-text');
        if (st) { st.textContent = 'Scan with your phone camera, then sign in to Home Assistant'; }
      })()`
    });
    await sleep(300);
    let shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
    fs.writeFileSync(path.join(outDir, 'screenshot-5-signin.png'), Buffer.from(shot.data, 'base64'));
    console.log('Saved screenshot-5-signin.png');

    // Enter Demo Mode
    await cdp.send('Runtime.evaluate', { expression: `document.getElementById('try-demo-btn').click();` });
    await sleep(700);
    await cdp.send('Runtime.evaluate', { expression: `var t=document.getElementById('toast'); if(t) t.className='toast hidden';` });
    await sleep(250);

    const tabs = [
      { file: 'screenshot-1-home.png', tab: 'home' },
      { file: 'screenshot-2-lights.png', tab: 'lights' },
      { file: 'screenshot-3-thermostats.png', tab: 'thermostats' },
      { file: 'screenshot-4-cameras.png', tab: 'cameras' }
    ];
    for (const item of tabs) {
      if (item.tab !== 'home') {
        await cdp.send('Runtime.evaluate', {
          expression: `document.querySelector('.nav-item[data-tab="${item.tab}"]').click();`
        });
        await sleep(650);
      }
      await cdp.send('Runtime.evaluate', { expression: `var t=document.getElementById('toast'); if(t) t.className='toast hidden';` });
      await sleep(150);
      shot = await cdp.send('Page.captureScreenshot', { format: 'png' });
      const outPath = path.join(outDir, item.file);
      fs.writeFileSync(outPath, Buffer.from(shot.data, 'base64'));
      console.log('Saved', item.file, '(' + fs.statSync(outPath).size + ' bytes)');
    }

    cdp.close();
  } finally {
    try { proc.kill(); } catch (e) {}
    server.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (e) {}
  }
});
