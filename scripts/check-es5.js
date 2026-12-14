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

// Detect ES5 strict-mode illegal block-scoped function declarations (e.g. `if (...) { function foo() {} }`),
// which modern Node allows (ES6+) but Chromium 38 (LG webOS 3.5) rejects with SyntaxError!
function findBlockScopedFunctions(src) {
  let i = 0;
  let line = 1;
  const n = src.length;
  const tokens = [];
  while (i < n) {
    const ch = src[i];
    if (ch === '\n') { line++; i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') i++;
      continue;
    }
    if (ch === '/' && src[i + 1] === '*') {
      i += 2;
      while (i < n && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const q = ch; i++;
      while (i < n && src[i] !== q) { if (src[i] === '\\') i++; if (src[i] === '\n') line++; i++; }
      i++;
      tokens.push({ t: 'str', v: '""', line });
      continue;
    }
    if (ch === '/') {
      const prev = tokens[tokens.length - 1];
      const isDiv = prev && (prev.t === 'id' || prev.t === 'num' || prev.v === ')' || prev.v === ']') && !['return', 'case', 'typeof', 'in', 'else'].includes(prev.v);
      if (!isDiv) {
        i++;
        let inClass = false;
        while (i < n && (inClass || src[i] !== '/')) {
          if (src[i] === '\\') i++;
          else if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          i++;
        }
        i++;
        while (i < n && /[a-z]/i.test(src[i])) i++;
        tokens.push({ t: 'regex', v: '/r/', line });
        continue;
      }
    }
    if (/[a-zA-Z_$]/.test(ch)) {
      let s = '';
      while (i < n && /[a-zA-Z0-9_$]/.test(src[i])) s += src[i++];
      tokens.push({ t: 'id', v: s, line });
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let s = '';
      while (i < n && /[0-9a-fA-Fx.]/.test(src[i])) s += src[i++];
      tokens.push({ t: 'num', v: s, line });
      continue;
    }
    tokens.push({ t: 'p', v: ch, line });
    i++;
  }

  const stack = ['top'];
  const issues = [];
  for (let k = 0; k < tokens.length; k++) {
    const tk = tokens[k];
    if (tk.v === 'function') {
      const next = tokens[k + 1];
      const prev = tokens[k - 1];
      const isDecl = next && next.t === 'id' && (!prev || [';', '{', '}', ':'].includes(prev.v) || prev.v === 'else');
      if (isDecl && stack[stack.length - 1] === 'block') {
        issues.push(`${next.v} (line ${tk.line})`);
      }
    }
    if (tk.v === '{') {
      const prev = tokens[k - 1];
      let kind = 'block';
      if (prev && prev.v === ')') {
        let depth = 0;
        let p = k - 1;
        while (p >= 0) {
          if (tokens[p].v === ')') depth++;
          else if (tokens[p].v === '(') { depth--; if (depth === 0) break; }
          p--;
        }
        const beforeParen = tokens[p - 1];
        const before2 = tokens[p - 2];
        kind = ((beforeParen && beforeParen.v === 'function') || (before2 && before2.v === 'function')) ? 'fn' : 'block';
      } else if (prev && ['else', 'try', 'finally', 'do'].includes(prev.v)) {
        kind = 'block';
      } else {
        kind = 'obj';
      }
      stack.push(kind);
    } else if (tk.v === '}') {
      stack.pop();
    }
  }
  return issues;
}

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
  const blockFns = findBlockScopedFunctions(src);
  if (blockFns.length) warns.push('block-scoped-fn: ' + blockFns.join(', '));

  if (warns.length && rel !== 'config.js') {
    console.error(rel, '-> ES6 ERROR (must be pure ES5 for webOS 3.5+):', warns.join(', '));
    hasError = true;
  } else {
    console.log(rel, '-> syntax OK,', warns.length ? 'ES6 WARNING: ' + warns.join(', ') : 'pure ES5');
  }
}
if (hasError) process.exit(1);
