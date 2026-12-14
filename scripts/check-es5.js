const fs = require('fs');
const path = require('path');

const appDir = path.join(__dirname, '..', 'app');
const files = [
  'config.js',
  'js/polyfills.js',
  'js/webos-auth.js',
  'js/ha-client.js',
  'js/demo-client.js',
  'js/nav.js',
  'js/app.js',
  '../service/ha_auth_service.js'
];

let hasError = false;
for (const rel of files) {
  const full = path.join(appDir, rel);
  if (rel === 'config.js' && !fs.existsSync(full)) {
    console.log(rel, '-> skipped (optional local config)');
    continue;
  }
  const src = fs.readFileSync(full, 'utf8');
  try {
    new Function(src);
  } catch (e) {
    console.error('SYNTAX ERROR in', rel, e.message);
    hasError = true;
    continue;
  }
  const warns = [];
  if (/\b(const|let)\s+/.test(src)) warns.push('const/let');
  if (/=>/.test(src)) warns.push('arrow-fn');
  if (src.indexOf('`') !== -1) warns.push('template-literal');
  if (/\bclass\s+[A-Za-z_]/.test(src)) warns.push('class');
  if (/\basync\s+function/.test(src)) warns.push('async');
  if (warns.length && rel !== 'config.js') {
    console.error(rel, '-> ES6 ERROR (must be pure ES5 for webOS 3.5+):', warns.join(', '));
    hasError = true;
  } else {
    console.log(rel, '-> syntax OK,', warns.length ? 'ES6 WARNING: ' + warns.join(', ') : 'pure ES5');
  }
}
if (hasError) process.exit(1);
