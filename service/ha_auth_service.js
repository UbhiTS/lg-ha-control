/*
 * Pure ES5 (Node 0.12+ compatible) LG webOS JS Service
 * Provides:
 *  - LAN Home Assistant (+ go2rtc) auto-discovery
 *  - Native OAuth2 Login Flow (/auth/login_flow + /auth/token) without browser CORS limits
 *  - OAuth2 Refresh Token exchange
 *  - Local temporary HTTP Pairing Server for QR-Code Phone Sign-In
 */
'use strict';

var http = require('http');
var https = require('https');
var net = require('net');
var os = require('os');
var urlMod = require('url');
var qs = require('querystring');
var crypto = require('crypto');

var pkgInfo = require('./package.json');
var Service = require('webos-service');
var service = new Service(pkgInfo.name);

var DEFAULT_CLIENT_ID = 'http://lg-ha-control.local/';
var DEFAULT_REDIRECT_URI = 'http://lg-ha-control.local/';

/* ==================== HELPERS ==================== */
function getLanIp() {
  var ifaces = os.networkInterfaces();
  var fallback = null;
  for (var name in ifaces) {
    if (!ifaces.hasOwnProperty(name)) { continue; }
    var list = ifaces[name];
    for (var i = 0; i < list.length; i++) {
      var addr = list[i];
      if (addr && addr.family === 'IPv4' && !addr.internal && addr.address) {
        if (addr.address.indexOf('192.168.') === 0 || addr.address.indexOf('10.') === 0 || addr.address.indexOf('172.') === 0) {
          return addr.address;
        }
        if (!fallback) { fallback = addr.address; }
      }
    }
  }
  return fallback || '127.0.0.1';
}

function normalizeBaseUrl(raw) {
  if (!raw || typeof raw !== 'string') { return ''; }
  var s = raw.trim().replace(/\/+$/, '');
  if (s && s.indexOf('http://') !== 0 && s.indexOf('https://') !== 0) {
    s = 'http://' + s;
  }
  var parsed = urlMod.parse(s);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    return '';
  }
  return parsed.protocol + '//' + parsed.host;
}

function escapeHtml(str) {
  if (str === null || str === undefined) { return ''; }
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function httpRequest(fullUrl, method, headers, bodyStr, timeoutMs, cb) {
  var parsed = urlMod.parse(fullUrl);
  if (!parsed || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || !parsed.hostname) {
    cb(new Error('Invalid URL: ' + fullUrl), null);
    return;
  }
  var isHttps = parsed.protocol === 'https:';
  var transport = isHttps ? https : http;
  var reqHeaders = {};
  if (headers) {
    for (var k in headers) {
      if (headers.hasOwnProperty(k)) { reqHeaders[k] = headers[k]; }
    }
  }
  if (bodyStr !== null && bodyStr !== undefined) {
    reqHeaders['Content-Length'] = Buffer.byteLength(bodyStr, 'utf8');
  }

  var opts = {
    hostname: parsed.hostname,
    port: parsed.port || (isHttps ? 443 : 80),
    path: parsed.path || '/',
    method: method || 'GET',
    headers: reqHeaders
  };
  if (isHttps) {
    opts.rejectUnauthorized = false;
  }

  var finished = false;
  function done(err, res) {
    if (finished) { return; }
    finished = true;
    cb(err, res);
  }

  var req = transport.request(opts, function (res) {
    var chunks = [];
    var totalLen = 0;
    res.on('data', function (chunk) {
      totalLen += chunk.length;
      if (totalLen <= 524288) {
        chunks.push(chunk);
      }
    });
    res.on('end', function () {
      var text = Buffer.concat(chunks).toString('utf8');
      done(null, { statusCode: res.statusCode, headers: res.headers, body: text });
    });
  });

  req.setTimeout(timeoutMs || 10000, function () {
    req.abort();
    done(new Error('Request timed out'), null);
  });

  req.on('error', function (err) {
    done(err, null);
  });

  if (bodyStr !== null && bodyStr !== undefined) {
    req.write(bodyStr, 'utf8');
  }
  req.end();
}

function exchangeAuthCode(haUrl, code, clientId, cb) {
  var body = qs.stringify({
    grant_type: 'authorization_code',
    code: code,
    client_id: clientId
  });
  httpRequest(haUrl + '/auth/token', 'POST', {
    'Content-Type': 'application/x-www-form-urlencoded'
  }, body, 10000, function (err, res) {
    if (err) { cb(err, null); return; }
    var data = null;
    try { data = JSON.parse(res.body); } catch (e) {}
    if (res.statusCode !== 200 || !data || !data.access_token) {
      cb(new Error((data && (data.error_description || data.error)) || ('Token exchange failed (HTTP ' + res.statusCode + ')')), null);
      return;
    }
    cb(null, data);
  });
}

function probeTcpPort(host, port, timeoutMs, cb) {
  var sock = new net.Socket();
  var doneFlag = false;
  function finish(open) {
    if (doneFlag) { return; }
    doneFlag = true;
    try { sock.destroy(); } catch (e) {}
    cb(open);
  }
  sock.setTimeout(timeoutMs || 450);
  sock.on('connect', function () { finish(true); });
  sock.on('timeout', function () { finish(false); });
  sock.on('error', function () { finish(false); });
  try {
    sock.connect(port, host);
  } catch (e) {
    finish(false);
  }
}

function verifyHaServer(baseUrl, cb) {
  httpRequest(baseUrl + '/auth/providers', 'GET', null, null, 2000, function (err, res) {
    if (err || !res || res.statusCode !== 200) {
      cb(null);
      return;
    }
    var providers = null;
    try { providers = JSON.parse(res.body); } catch (e) {}
    if (!providers || !providers.length) {
      cb(null);
      return;
    }
    var parsed = urlMod.parse(baseUrl);
    var host = parsed.hostname;
    // Also check if go2rtc is running on the same host at port 1984
    probeTcpPort(host, 1984, 500, function (hasGo2rtc) {
      cb({
        url: baseUrl,
        host: host,
        go2rtcUrl: hasGo2rtc ? ('http://' + host + ':1984') : '',
        providers: providers
      });
    });
  });
}

/* ==================== 1. PING & LAN DISCOVERY ==================== */
service.register('ping', function (message) {
  message.respond({
    returnValue: true,
    lanIp: getLanIp(),
    nodeVersion: process.version
  });
});

service.register('discover', function (message) {
  var lanIp = getLanIp();
  var parts = lanIp.split('.');
  var candidates = [];

  if (parts.length === 4 && lanIp !== '127.0.0.1') {
    var prefix = parts[0] + '.' + parts[1] + '.' + parts[2] + '.';
    for (var i = 1; i <= 254; i++) {
      candidates.push(prefix + i);
    }
  }

  var foundUrls = {};
  var foundList = [];
  var openHosts = [];
  var idx = 0;
  var active = 0;
  var MAX_CONCURRENT = 36;

  function finishDiscovery() {
    // Also check homeassistant.local
    verifyHaServer('http://homeassistant.local:8123', function (mdnsHit) {
      if (mdnsHit && !foundUrls[mdnsHit.url]) {
        foundUrls[mdnsHit.url] = true;
        foundList.unshift(mdnsHit);
      }
      message.respond({
        returnValue: true,
        lanIp: lanIp,
        servers: foundList
      });
    });
  }

  function verifyOpenHosts() {
    if (openHosts.length === 0) {
      finishDiscovery();
      return;
    }
    var pending = openHosts.length;
    for (var j = 0; j < openHosts.length; j++) {
      (function (h) {
        verifyHaServer('http://' + h + ':8123', function (hit) {
          if (hit && !foundUrls[hit.url]) {
            foundUrls[hit.url] = true;
            foundList.push(hit);
          }
          pending--;
          if (pending <= 0) {
            finishDiscovery();
          }
        });
      })(openHosts[j]);
    }
  }

  function pump() {
    while (active < MAX_CONCURRENT && idx < candidates.length) {
      var host = candidates[idx++];
      active++;
      (function (h) {
        probeTcpPort(h, 8123, 420, function (isOpen) {
          if (isOpen) { openHosts.push(h); }
          active--;
          if (idx >= candidates.length && active === 0) {
            verifyOpenHosts();
          } else {
            pump();
          }
        });
      })(host);
    }
    if (candidates.length === 0 && active === 0) {
      finishDiscovery();
    }
  }

  pump();
});

/* ==================== 2. NATIVE TV OAUTH2 LOGIN FLOW ==================== */
service.register('authStart', function (message) {
  var p = message.payload || {};
  var haUrl = normalizeBaseUrl(p.haUrl);
  if (!haUrl) {
    message.respond({ returnValue: false, errorText: 'Please enter a valid Home Assistant URL (e.g. http://homeassistant.local:8123)' });
    return;
  }
  var clientId = p.clientId || DEFAULT_CLIENT_ID;
  var redirectUri = p.redirectUri || DEFAULT_REDIRECT_URI;

  var body = JSON.stringify({
    client_id: clientId,
    handler: ['homeassistant', null],
    redirect_uri: redirectUri
  });

  httpRequest(haUrl + '/auth/login_flow', 'POST', {
    'Content-Type': 'application/json'
  }, body, 10000, function (err, res) {
    if (err) {
      message.respond({ returnValue: false, errorText: 'Cannot reach Home Assistant: ' + err.message });
      return;
    }
    var data = null;
    try { data = JSON.parse(res.body); } catch (e) {}
    if (res.statusCode !== 200 || !data || !data.flow_id) {
      message.respond({ returnValue: false, errorText: 'Login flow failed (HTTP ' + res.statusCode + ')' });
      return;
    }
    message.respond({
      returnValue: true,
      haUrl: haUrl,
      clientId: clientId,
      flowId: data.flow_id,
      stepId: data.step_id || 'init',
      dataSchema: data.data_schema || []
    });
  });
});

service.register('authSubmit', function (message) {
  var p = message.payload || {};
  var haUrl = normalizeBaseUrl(p.haUrl);
  var flowId = p.flowId;
  var clientId = p.clientId || DEFAULT_CLIENT_ID;
  if (!haUrl || !flowId) {
    message.respond({ returnValue: false, errorText: 'Missing haUrl or flowId' });
    return;
  }

  var payloadObj = { client_id: clientId };
  if (p.code !== undefined && p.code !== null && p.code !== '') {
    payloadObj.code = String(p.code);
  } else {
    payloadObj.username = p.username || '';
    payloadObj.password = p.password || '';
  }

  httpRequest(haUrl + '/auth/login_flow/' + encodeURIComponent(flowId), 'POST', {
    'Content-Type': 'application/json'
  }, JSON.stringify(payloadObj), 12000, function (err, res) {
    if (err) {
      message.respond({ returnValue: false, errorText: 'Login request failed: ' + err.message });
      return;
    }
    var data = null;
    try { data = JSON.parse(res.body); } catch (e) {}
    if (!data) {
      message.respond({ returnValue: false, errorText: 'Unexpected response (HTTP ' + res.statusCode + ')' });
      return;
    }
    if (data.type === 'form') {
      var errMsg = '';
      if (data.errors) {
        if (data.errors.base === 'invalid_auth') { errMsg = 'Invalid username or password'; }
        else if (data.errors.base === 'invalid_code') { errMsg = 'Invalid 2FA verification code'; }
        else if (data.errors.base) { errMsg = String(data.errors.base); }
        else {
          for (var ek in data.errors) {
            if (data.errors.hasOwnProperty(ek)) { errMsg = ek + ': ' + data.errors[ek]; break; }
          }
        }
      }
      message.respond({
        returnValue: true,
        status: data.step_id === 'mfa' ? 'mfa_required' : 'form_error',
        flowId: data.flow_id || flowId,
        stepId: data.step_id || 'init',
        errorText: errMsg,
        descriptionPlaceholders: data.description_placeholders || null
      });
      return;
    }
    if (data.type === 'create_entry' && data.result) {
      exchangeAuthCode(haUrl, data.result, clientId, function (tErr, tokens) {
        if (tErr) {
          message.respond({ returnValue: false, errorText: tErr.message });
          return;
        }
        message.respond({
          returnValue: true,
          status: 'authenticated',
          haUrl: haUrl,
          clientId: clientId,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token || '',
          expiresIn: tokens.expires_in || 1800
        });
      });
      return;
    }
    message.respond({ returnValue: false, errorText: data.message || ('Login aborted: ' + (data.reason || res.statusCode)) });
  });
});

service.register('authRefresh', function (message) {
  var p = message.payload || {};
  var haUrl = normalizeBaseUrl(p.haUrl);
  var refreshToken = p.refreshToken;
  var clientId = p.clientId || DEFAULT_CLIENT_ID;
  if (!haUrl || !refreshToken) {
    message.respond({ returnValue: false, errorText: 'Missing haUrl or refreshToken' });
    return;
  }
  var body = qs.stringify({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: clientId
  });
  httpRequest(haUrl + '/auth/token', 'POST', {
    'Content-Type': 'application/x-www-form-urlencoded'
  }, body, 10000, function (err, res) {
    if (err) {
      message.respond({ returnValue: false, errorText: err.message });
      return;
    }
    var data = null;
    try { data = JSON.parse(res.body); } catch (e) {}
    if (res.statusCode !== 200 || !data || !data.access_token) {
      message.respond({ returnValue: false, errorText: (data && data.error_description) || ('Refresh failed (HTTP ' + res.statusCode + ')') });
      return;
    }
    message.respond({
      returnValue: true,
      accessToken: data.access_token,
      expiresIn: data.expires_in || 1800
    });
  });
});

/* ==================== 3. LOCAL QR-CODE PHONE PAIRING SERVER ==================== */
var pairingServer = null;
var pairingAutoCloseTimer = null;
var pairingState = {
  active: false,
  status: 'idle', // 'idle' | 'waiting' | 'authenticated' | 'error'
  nonce: '',
  url: '',
  baseOrigin: '',
  haUrl: '',
  go2rtcUrl: '',
  result: null,
  errorText: ''
};

function stopPairingServer() {
  if (pairingAutoCloseTimer) {
    clearTimeout(pairingAutoCloseTimer);
    pairingAutoCloseTimer = null;
  }
  if (pairingServer) {
    try { pairingServer.close(); } catch (e) {}
    pairingServer = null;
  }
  pairingState.active = false;
}

function renderPhonePage(title, bodyHtml) {
  return (
    '<!DOCTYPE html><html><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1">' +
    '<title>' + escapeHtml(title) + '</title>' +
    '<style>' +
    'body{margin:0;padding:24px 18px;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;background:#0a0f1e;color:#f1f5f9;min-height:100vh;box-sizing:border-box;display:flex;align-items:center;justify-content:center;}' +
    '.card{width:100%;max-width:420px;background:#141d33;border:1px solid rgba(255,255,255,0.12);border-radius:20px;padding:26px 22px;box-shadow:0 20px 50px rgba(0,0,0,0.45);}' +
    'h1{margin:0 0 6px 0;font-size:22px;font-weight:700;color:#fff;}' +
    'p{margin:0 0 18px 0;font-size:14px;color:#94a3b8;line-height:1.45;}' +
    'label{display:block;font-size:13px;font-weight:600;color:#cbd5e1;margin:12px 0 6px 0;}' +
    'input{width:100%;box-sizing:border-box;padding:12px 14px;border-radius:12px;border:1px solid rgba(255,255,255,0.18);background:#0b1222;color:#fff;font-size:16px;outline:none;}' +
    'input:focus{border-color:#38bdf8;}' +
    'button{width:100%;margin-top:18px;padding:14px;border:none;border-radius:12px;background:#0284c7;color:#fff;font-size:16px;font-weight:700;cursor:pointer;}' +
    '.ok{color:#4ade80;font-size:44px;text-align:center;margin-bottom:8px;}' +
    '.err{background:rgba(244,63,94,0.15);border:1px solid rgba(244,63,94,0.4);color:#fda4af;padding:10px 12px;border-radius:10px;font-size:13px;margin-bottom:14px;}' +
    '.hint{font-size:12px;color:#64748b;margin-top:6px;}' +
    '</style></head><body><div class="card">' + bodyHtml + '</div></body></html>'
  );
}

service.register('pairingStart', function (message) {
  var p = message.payload || {};
  stopPairingServer();

  var lanIp = getLanIp();
  var nonce = crypto.randomBytes(10).toString('hex');
  pairingState = {
    active: true,
    status: 'waiting',
    nonce: nonce,
    url: '',
    baseOrigin: '',
    haUrl: normalizeBaseUrl(p.haUrl) || '',
    go2rtcUrl: normalizeBaseUrl(p.go2rtcUrl) || '',
    result: null,
    errorText: ''
  };

  var srv = http.createServer(function (req, res) {
    var parsed = urlMod.parse(req.url, true);
    var pathname = parsed.pathname || '/';
    var query = parsed.query || {};

    // Health check
    if (pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, status: pairingState.status }));
      return;
    }

    // Pairing landing page on user's phone
    if (pathname === '/' || pathname === '/pair') {
      if (query.s && query.s !== pairingState.nonce) {
        res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderPhonePage('Expired', '<h1>Session Expired</h1><p>Please scan the latest QR code shown on your TV.</p>'));
        return;
      }
      var errHtml = query.err ? ('<div class="err">' + escapeHtml(query.err) + '</div>') : '';
      var formHtml =
        '<h1>Connect LG TV to Home Assistant</h1>' +
        '<p>Confirm your Home Assistant server address, then sign in with your normal Home Assistant account.</p>' +
        errHtml +
        '<form method="GET" action="/go">' +
          '<input type="hidden" name="s" value="' + escapeHtml(pairingState.nonce) + '">' +
          '<label>Home Assistant URL</label>' +
          '<input type="url" name="haUrl" required placeholder="http://homeassistant.local:8123" value="' + escapeHtml(pairingState.haUrl) + '">' +
          '<label>go2rtc URL (Optional — Smooth Camera Video)</label>' +
          '<input type="url" name="go2rtcUrl" placeholder="http://homeassistant.local:1984" value="' + escapeHtml(pairingState.go2rtcUrl) + '">' +
          '<div class="hint">Leave blank to stream cameras directly from Home Assistant.</div>' +
          '<button type="submit">Sign in with Home Assistant &rarr;</button>' +
        '</form>';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(renderPhonePage('Connect TV', formHtml));
      return;
    }

    // Redirect phone browser straight to Home Assistant's official OAuth2 page
    if (pathname === '/go') {
      if (query.s !== pairingState.nonce) {
        res.writeHead(403, { 'Content-Type': 'text/plain' });
        res.end('Invalid pairing session');
        return;
      }
      var targetHa = normalizeBaseUrl(query.haUrl);
      if (!targetHa) {
        res.writeHead(302, { Location: '/pair?s=' + encodeURIComponent(pairingState.nonce) + '&err=' + encodeURIComponent('Please enter a valid http:// or https:// Home Assistant URL') });
        res.end();
        return;
      }
      pairingState.haUrl = targetHa;
      pairingState.go2rtcUrl = normalizeBaseUrl(query.go2rtcUrl) || '';

      var clientId = pairingState.baseOrigin + '/';
      var redirectUri = pairingState.baseOrigin + '/callback';
      var authUrl = targetHa + '/auth/authorize?client_id=' + encodeURIComponent(clientId) +
        '&redirect_uri=' + encodeURIComponent(redirectUri) +
        '&state=' + encodeURIComponent(pairingState.nonce);

      res.writeHead(302, { Location: authUrl });
      res.end();
      return;
    }

    // OAuth2 callback from Home Assistant
    if (pathname === '/callback') {
      if (query.state !== pairingState.nonce || !query.code) {
        res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderPhonePage('Sign-In Failed', '<h1>Sign-In Failed</h1><p>Invalid state or missing authorization code. Please try scanning the QR code again.</p>'));
        return;
      }
      var cbClientId = pairingState.baseOrigin + '/';
      exchangeAuthCode(pairingState.haUrl, query.code, cbClientId, function (err, tokens) {
        if (err) {
          pairingState.status = 'error';
          pairingState.errorText = err.message;
          res.writeHead(500, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(renderPhonePage('Error', '<h1>Could Not Complete Sign-In</h1><p>' + escapeHtml(err.message) + '</p>'));
          return;
        }
        pairingState.status = 'authenticated';
        pairingState.result = {
          haUrl: pairingState.haUrl,
          go2rtcUrl: pairingState.go2rtcUrl,
          clientId: cbClientId,
          accessToken: tokens.access_token,
          refreshToken: tokens.refresh_token || '',
          expiresIn: tokens.expires_in || 1800
        };
        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(renderPhonePage('Connected!', '<div class="ok">&#10003;</div><h1 style="text-align:center;">TV Connected!</h1><p style="text-align:center;">Your LG TV is now signed into Home Assistant. You can close this tab.</p>'));
        setTimeout(stopPairingServer, 4000);
      });
      return;
    }

    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('Not Found');
  });

  function onListening() {
    var addr = srv.address();
    var port = addr && addr.port ? addr.port : 8765;
    pairingServer = srv;
    pairingState.baseOrigin = 'http://' + lanIp + ':' + port;
    pairingState.url = pairingState.baseOrigin + '/pair?s=' + nonce;
    pairingAutoCloseTimer = setTimeout(stopPairingServer, 5 * 60 * 1000);
    message.respond({
      returnValue: true,
      url: pairingState.url,
      lanIp: lanIp,
      port: port
    });
  }

  srv.on('error', function (err) {
    if (err && err.code === 'EADDRINUSE') {
      // Fall back to any available ephemeral port
      srv.listen(0, '0.0.0.0', onListening);
    } else {
      pairingState.active = false;
      pairingState.status = 'error';
      message.respond({ returnValue: false, errorText: 'Pairing server error: ' + err.message });
    }
  });

  srv.listen(8765, '0.0.0.0', onListening);
});

service.register('pairingPoll', function (message) {
  message.respond({
    returnValue: true,
    active: pairingState.active,
    status: pairingState.status,
    url: pairingState.url,
    result: pairingState.result,
    errorText: pairingState.errorText
  });
});

service.register('pairingStop', function (message) {
  stopPairingServer();
  pairingState.status = 'idle';
  pairingState.result = null;
  message.respond({ returnValue: true });
});
