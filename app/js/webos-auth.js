/*
 * Pure ES5 Bridge to bundled LG webOS JS Service (com.ubhits.hacontrol.service)
 * Handles LAN discovery, OAuth2 Login Flow, Token Refresh, and QR Phone Pairing.
 */
(function (global) {
  'use strict';

  var SERVICE_URI = 'luna://com.ubhits.hacontrol.service/';

  function isAvailable() {
    return typeof global.PalmServiceBridge === 'function' ||
      (global.webOS && global.webOS.service && typeof global.webOS.service.request === 'function');
  }

  function callService(method, params, cb) {
    params = params || {};
    cb = cb || function () {};

    if (global.webOS && global.webOS.service && typeof global.webOS.service.request === 'function') {
      try {
        global.webOS.service.request('luna://com.ubhits.hacontrol.service', {
          method: method,
          parameters: params,
          onSuccess: function (res) { cb(null, res); },
          onFailure: function (err) { cb(err || { errorText: 'Service call failed' }, null); }
        });
        return;
      } catch (e) {}
    }

    if (typeof global.PalmServiceBridge === 'function') {
      try {
        var bridge = new global.PalmServiceBridge();
        bridge.onservicecallback = function (msg) {
          var parsed = null;
          try { parsed = JSON.parse(msg); } catch (e) {}
          if (!parsed) {
            cb({ errorText: 'Invalid service response' }, null);
            return;
          }
          if (parsed.returnValue === false) {
            cb(parsed, null);
          } else {
            cb(null, parsed);
          }
        };
        bridge.call(SERVICE_URI + method, JSON.stringify(params));
        return;
      } catch (e2) {
        cb({ errorText: e2.message || 'Bridge call failed' }, null);
        return;
      }
    }

    cb({ errorText: 'LG webOS service not available in this browser' }, null);
  }

  function xhrRefreshToken(haUrl, refreshToken, clientId, cb) {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open('POST', haUrl.replace(/\/+$/, '') + '/auth/token', true);
      xhr.setRequestHeader('Content-Type', 'application/x-www-form-urlencoded');
      xhr.timeout = 10000;
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4) { return; }
        var data = null;
        try { data = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status === 200 && data && data.access_token) {
          cb(null, {
            accessToken: data.access_token,
            expiresIn: data.expires_in || 1800
          });
        } else {
          cb({ errorText: (data && data.error_description) || ('Token refresh HTTP ' + xhr.status) }, null);
        }
      };
      xhr.onerror = function () {
        cb({ errorText: 'Network error refreshing token' }, null);
      };
      xhr.ontimeout = function () {
        cb({ errorText: 'Timeout refreshing token' }, null);
      };
      var body = 'grant_type=refresh_token' +
        '&refresh_token=' + encodeURIComponent(refreshToken) +
        '&client_id=' + encodeURIComponent(clientId || 'http://lg-ha-control.local/');
      xhr.send(body);
    } catch (e) {
      cb({ errorText: e.message || 'Refresh failed' }, null);
    }
  }

  global.WebOSAuth = {
    isAvailable: isAvailable,
    ping: function (cb) {
      callService('ping', {}, cb);
    },
    discover: function (cb) {
      callService('discover', {}, cb);
    },
    authStart: function (haUrl, cb) {
      callService('authStart', { haUrl: haUrl }, cb);
    },
    authSubmit: function (haUrl, flowId, clientId, creds, cb) {
      var payload = {
        haUrl: haUrl,
        flowId: flowId,
        clientId: clientId
      };
      if (creds && creds.code !== undefined) {
        payload.code = creds.code;
      } else {
        payload.username = (creds && creds.username) || '';
        payload.password = (creds && creds.password) || '';
      }
      callService('authSubmit', payload, cb);
    },
    authRefresh: function (haUrl, refreshToken, clientId, cb) {
      // HA natively allows CORS on /auth/token, so try direct XHR first, then service fallback
      xhrRefreshToken(haUrl, refreshToken, clientId, function (err, res) {
        if (!err && res && res.accessToken) {
          cb(null, res);
          return;
        }
        if (isAvailable()) {
          callService('authRefresh', {
            haUrl: haUrl,
            refreshToken: refreshToken,
            clientId: clientId
          }, cb);
        } else {
          cb(err || { errorText: 'Refresh failed' }, null);
        }
      });
    },
    pairingStart: function (haUrl, go2rtcUrl, cb) {
      callService('pairingStart', { haUrl: haUrl || '', go2rtcUrl: go2rtcUrl || '' }, cb);
    },
    pairingPoll: function (cb) {
      callService('pairingPoll', {}, cb);
    },
    pairingStop: function (cb) {
      if (!isAvailable()) { if (cb) { cb(null, { returnValue: true }); } return; }
      callService('pairingStop', {}, cb);
    }
  };
})(window);
