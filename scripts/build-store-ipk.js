/*
 * Clean LG Content Store Release Builder
 * - Validates pure ES5 across all app & service JS files
 * - Stages a clean copy with blank config.js (zero personal URLs/tokens)
 * - Removes unused duplicate icons and example files
 * - Packages dist/store/com.ubhits.hacontrol_<version>_all.ipk via ares-package
 */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const rootDir = path.join(__dirname, '..');
const appSrc = path.join(rootDir, 'app');
const svcSrc = path.join(rootDir, 'service');
const outDir = path.join(rootDir, 'dist', 'store');

function copyDirFiltered(src, dst, skipNames) {
  fs.mkdirSync(dst, { recursive: true });
  const entries = fs.readdirSync(src, { withFileTypes: true });
  for (const entry of entries) {
    if (skipNames && skipNames.indexOf(entry.name) !== -1) {
      continue;
    }
    const s = path.join(src, entry.name);
    const d = path.join(dst, entry.name);
    if (entry.isDirectory()) {
      copyDirFiltered(s, d, skipNames);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

// 1. Run ES5 gate first
console.log('[1/4] Validating pure ES5...');
execFileSync(process.execPath, [path.join(__dirname, 'check-es5.js')], { stdio: 'inherit' });

// 2. Stage clean app + service in OS temp dir (avoids UNC issues with cmd.exe too)
const stageBase = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-ha-store-'));
const stageApp = path.join(stageBase, 'app');
const stageSvc = path.join(stageBase, 'service');
const stageOut = path.join(stageBase, 'out');
fs.mkdirSync(stageOut, { recursive: true });

console.log('[2/4] Staging clean store package (zero personal config)...');
copyDirFiltered(appSrc, stageApp, ['config.js', 'config.example.js', 'icon.png', 'largeIcon.png']);
copyDirFiltered(svcSrc, stageSvc, []);

// Write clean generic store config.js (blank URL/token so app opens straight to Connect / Demo wizard)
const cleanConfig =
  '/* Clean default config for LG Content Store release */\n' +
  'window.HA_DEFAULT_CONFIG = {\n' +
  "  haUrl: '',\n" +
  "  haToken: '',\n" +
  "  go2rtcUrl: '',\n" +
  "  defaultArea: 'living room',\n" +
  '  cameraRefreshMs: 12000\n' +
  '};\n';
fs.writeFileSync(path.join(stageApp, 'config.js'), cleanConfig, 'utf8');

// 3. Package via ares-package (--no-minify preserves strict ES5 bracket notation like ["class"] for webOS 3.5 analyzers)
console.log('[3/4] Running ares-package...');
const isWin = process.platform === 'win32';
const aresCmd = isWin ? 'ares-package.cmd' : 'ares-package';
execFileSync(aresCmd, ['--no-minify', stageApp, stageSvc, '-o', stageOut], { stdio: 'inherit', shell: isWin });

// 4. Copy generated .ipk into dist/store/
fs.mkdirSync(outDir, { recursive: true });
const ipks = fs.readdirSync(stageOut).filter(function (f) { return f.endsWith('.ipk'); });
if (ipks.length === 0) {
  throw new Error('ares-package did not produce an .ipk file');
}
for (const f of ipks) {
  const dest = path.join(outDir, f);
  fs.copyFileSync(path.join(stageOut, f), dest);
  console.log('[4/4] Store IPK ready:', dest);
}

// Cleanup temp stage
try {
  fs.rmSync(stageBase, { recursive: true, force: true });
} catch (e) {}
