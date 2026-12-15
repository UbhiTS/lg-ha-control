#!/usr/bin/env node
'use strict';

/**
 * Reliable webOS IPK installer over root SSH (Homebrew Channel Dropbear).
 * Reads host/port/user/privateKey from @webos-tools/cli device registry (~/.webos/ose/novacom-devices.json)
 * so zero personal IPs or key paths live in the repository.
 *
 * Usage:
 *   node scripts/deploy-root.js [--device living-room-root] [--ipk dist/com.ubhits.hacontrol_x.y.z_all.ipk] [--no-launch]
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const appInfo = JSON.parse(fs.readFileSync(path.join(rootDir, 'app', 'appinfo.json'), 'utf8'));

function parseArgs(argv) {
  const args = { device: 'living-room-root', ipk: null, launch: true };
  for (let i = 2; i < argv.length; i++) {
    if ((argv[i] === '--device' || argv[i] === '-d') && argv[i + 1]) {
      args.device = argv[++i];
    } else if (argv[i] === '--ipk' && argv[i + 1]) {
      args.ipk = argv[++i];
    } else if (argv[i] === '--no-launch') {
      args.launch = false;
    }
  }
  return args;
}

function loadDevice(name) {
  const appData = process.env.APPDATA || '';
  const candidates = [
    appData ? path.join(appData, '.webos', 'tv', 'novacom-devices.json') : '',
    appData ? path.join(appData, '.webos', 'ose', 'novacom-devices.json') : '',
    path.join(os.homedir(), '.webos', 'tv', 'novacom-devices.json'),
    path.join(os.homedir(), '.webos', 'ose', 'novacom-devices.json')
  ].filter(Boolean);
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    const list = JSON.parse(fs.readFileSync(file, 'utf8'));
    const match = list.find(d => d.name === name);
    if (match) return match;
  }
  throw new Error(`Device "${name}" not found in .webos novacom-devices.json. Run ares-setup-device first.`);
}

function buildSshArgs(dev) {
  const args = ['-o', 'BatchMode=yes', '-o', 'StrictHostKeyChecking=accept-new'];
  if (dev.port) args.push('-p', String(dev.port));
  if (dev.privateKey && dev.privateKey.openSsh) {
    const keyPath = path.isAbsolute(dev.privateKey.openSsh)
      ? dev.privateKey.openSsh
      : path.join(os.homedir(), '.ssh', dev.privateKey.openSsh);
    args.push('-i', keyPath);
  }
  args.push(`${dev.username || 'root'}@${dev.host}`);
  return args;
}

function runSsh(dev, remoteCmd, stdinFile, stopOnMatch) {
  return new Promise((resolve, reject) => {
    const child = spawn('ssh', [...buildSshArgs(dev), remoteCmd], {
      stdio: [stdinFile ? 'pipe' : 'ignore', 'pipe', 'pipe']
    });
    let out = '';
    let err = '';
    let settled = false;
    const finish = (ok, val) => {
      if (settled) return;
      settled = true;
      if (ok) resolve(val);
      else reject(val);
    };
    child.stdout.on('data', d => {
      out += d.toString('utf8');
      if (stopOnMatch && stopOnMatch(out)) {
        try { child.kill(); } catch (_) {}
        finish(true, out);
      }
    });
    child.stderr.on('data', d => { err += d.toString('utf8'); });
    child.on('error', e => finish(false, e));
    child.on('close', code => {
      if (code === 0) finish(true, out);
      else finish(false, new Error(`ssh exited ${code}: ${err || out}`));
    });
    if (stdinFile) {
      fs.createReadStream(stdinFile).pipe(child.stdin);
    }
  });
}

(async () => {
  const args = parseArgs(process.argv);
  const dev = loadDevice(args.device);
  const ipkPath = args.ipk
    ? path.resolve(rootDir, args.ipk)
    : path.join(rootDir, 'dist', `${appInfo.id}_${appInfo.version}_all.ipk`);

  if (!fs.existsSync(ipkPath)) {
    throw new Error(`IPK not found: ${ipkPath}`);
  }

  const remoteIpk = `/media/developer/temp/${path.basename(ipkPath)}`;
  console.log(`[1/3] Uploading ${path.basename(ipkPath)} -> ${dev.username}@${dev.host}:${remoteIpk}`);
  await runSsh(dev, `mkdir -p /media/developer/temp && cat > "${remoteIpk}"`, ipkPath);

  console.log(`[2/3] Installing ${appInfo.id} v${appInfo.version} via appInstallService...`);
  const payload = JSON.stringify({ id: appInfo.id, ipkUrl: remoteIpk, subscribe: true });
  const b64 = Buffer.from(payload, 'utf8').toString('base64');
  const installScript = `PAYLOAD=$(echo '${b64}' | base64 -d) && exec luna-send -i -f luna://com.webos.appInstallService/dev/install "$PAYLOAD"`;
  const instOut = await runSsh(dev, installScript, null, txt =>
    /"statusValue"\s*:\s*30\b/.test(txt) ||
    /"installed"/i.test(txt) ||
    /FAILED|"errorCode"/.test(txt)
  );
  await runSsh(dev, `rm -f "${remoteIpk}"`).catch(() => {});
  if (/FAILED|"errorCode"|"returnValue"\s*:\s*false/.test(instOut)) {
    throw new Error('Install failed:\n' + instOut);
  }
  console.log('      Installed successfully.');

  if (args.launch) {
    console.log(`[3/3] Relaunching ${appInfo.id}...`);
    const closePayload = Buffer.from(JSON.stringify({ id: appInfo.id }), 'utf8').toString('base64');
    await runSsh(dev, `P=$(echo '${closePayload}' | base64 -d); luna-send -n 1 -f luna://com.webos.applicationManager/closeByAppId "$P" >/dev/null 2>&1 || true; sleep 1; luna-send -n 1 -f luna://com.webos.applicationManager/launch "$P"`);
    console.log(`      Launched ${appInfo.id} v${appInfo.version} on ${args.device}.`);
  }
})().catch(err => {
  console.error('Deploy failed:', err.message);
  process.exit(1);
});
