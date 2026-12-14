/*
 * Pure ES5 Home Assistant WebSocket Client
 * Compatible with LG webOS 3.5 (Chromium 38) and all modern browsers.
 */
(function (global) {
  'use strict';

  function HAClient(options) {
    this.haUrl = (options.haUrl || '').replace(/\/+$/, '');
    this.haToken = options.haToken || '';
    this.refreshToken = options.refreshToken || '';
    this.clientId = options.clientId || 'http://lg-ha-control.local/';
    this.tokenExpiresAt = options.tokenExpiresAt || 0;
    this.onTokenRefreshed = options.onTokenRefreshed || function () {};
    this.onStatus = options.onStatus || function () {};
    this.onReady = options.onReady || function () {};
    this.onStateChanged = options.onStateChanged || function () {};
    this.onNotifications = options.onNotifications || function () {};
    this.onError = options.onError || function () {};

    this.ws = null;
    this.msgId = 1;
    this.pending = {};
    this.subscriptions = {};
    this.states = {};
    this.areas = {};         // area_id -> { area_id, name }
    this.devices = {};       // device_id -> { area_id, name }
    this.entities = {};      // entity_id -> { area_id, device_id, disabled_by, hidden_by }
    this.dashboardIcons = {}; // entity_id -> 'mdi:...' discovered from Lovelace dashboards
    this.energyPrefs = null;  // HA Energy Dashboard preferences (energy/get_prefs)
    this.notifications = {}; // notification_id -> { notification_id, title, message, created_at }

    this.connected = false;
    this.manualClose = false;
    this.reconnectDelay = 2000;
    this.reconnectTimer = null;
    this.connectWatchdog = null;
    this.pingTimer = null;
    this.pongTimer = null;
    this.tokenRefreshTimer = null;
    this.retriedAuthRefresh = false;
  }

  HAClient.prototype.isValidHttpUrl = function (url) {
    return typeof url === 'string' && (url.indexOf('http://') === 0 || url.indexOf('https://') === 0);
  };

  HAClient.prototype.getWsUrl = function () {
    var base = this.haUrl;
    if (base.indexOf('https://') === 0) {
      return 'wss://' + base.slice(8) + '/api/websocket';
    }
    if (base.indexOf('http://') === 0) {
      return 'ws://' + base.slice(7) + '/api/websocket';
    }
    return '';
  };

  HAClient.prototype._refreshAccessToken = function (cb) {
    var self = this;
    if (!this.refreshToken || !global.WebOSAuth) {
      cb(new Error('No refresh token available'));
      return;
    }
    global.WebOSAuth.authRefresh(this.haUrl, this.refreshToken, this.clientId, function (err, res) {
      if (err || !res || !res.accessToken) {
        cb(new Error((err && (err.errorText || err.message)) || 'Token refresh failed'));
        return;
      }
      self.haToken = res.accessToken;
      var expiresIn = res.expiresIn || 1800;
      self.tokenExpiresAt = new Date().getTime() + (expiresIn * 1000);
      self.onTokenRefreshed(self.haToken, self.tokenExpiresAt);
      self._scheduleTokenRefresh(expiresIn);
      cb(null, self.haToken);
    });
  };

  HAClient.prototype._scheduleTokenRefresh = function (expiresInSec) {
    var self = this;
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    if (!this.refreshToken) { return; }
    var delayMs = Math.max(60000, ((expiresInSec || 1800) - 240) * 1000);
    this.tokenRefreshTimer = setTimeout(function () {
      if (!self.manualClose && self.refreshToken) {
        self._refreshAccessToken(function () {});
      }
    }, delayMs);
  };

  HAClient.prototype.connect = function () {
    var self = this;
    this.manualClose = false;
    this._clearTimers();

    if (!this.haUrl || (!this.haToken && !this.refreshToken)) {
      this.onStatus('unconfigured', 'Sign in to Home Assistant in Settings');
      return;
    }
    if (!this.isValidHttpUrl(this.haUrl)) {
      this.onStatus('error', 'URL must start with http:// or https://');
      return;
    }

    var now = new Date().getTime();
    if (this.refreshToken && (!this.haToken || (this.tokenExpiresAt && now >= this.tokenExpiresAt - 60000))) {
      this.onStatus('authenticating', 'Refreshing session...');
      this._refreshAccessToken(function (err) {
        if (err) {
          self.onStatus('error', 'Session refresh failed — retrying...');
          self._scheduleReconnect();
          return;
        }
        self._openSocket();
      });
      return;
    }

    this._openSocket();
  };

  HAClient.prototype._openSocket = function () {
    var self = this;
    this.onStatus('connecting', 'Connecting to ' + this.haUrl + '...');

    try {
      this.ws = new WebSocket(this.getWsUrl());
    } catch (e) {
      this.onStatus('error', 'WebSocket init failed: ' + e.message);
      this._scheduleReconnect();
      return;
    }

    if (this.connectWatchdog) { clearTimeout(this.connectWatchdog); }
    this.connectWatchdog = setTimeout(function () {
      self.connectWatchdog = null;
      if (!self.connected && self.ws && !self.manualClose) {
        try { self.ws.close(); } catch (e) {}
      }
    }, 5000);

    this.ws.onopen = function () {
      self.onStatus('authenticating', 'Authenticating...');
    };

    this.ws.onmessage = function (evt) {
      var data;
      try {
        data = JSON.parse(evt.data);
      } catch (e) {
        return;
      }
      self._handleMessage(data);
    };

    this.ws.onerror = function () {
      self.onStatus('error', 'Connection error');
    };

    this.ws.onclose = function () {
      self.connected = false;
      self._clearPing();
      self.pending = {};
      self.subscriptions = {};
      if (!self.manualClose) {
        self.onStatus('disconnected', 'Disconnected — reconnecting...');
        self._scheduleReconnect();
      }
    };
  };

  HAClient.prototype.disconnect = function () {
    this.manualClose = true;
    this._clearTimers();
    if (this.ws) {
      try {
        this.ws.close();
      } catch (e) {}
      this.ws = null;
    }
    this.connected = false;
  };

  HAClient.prototype._clearTimers = function () {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.connectWatchdog) {
      clearTimeout(this.connectWatchdog);
      this.connectWatchdog = null;
    }
    if (this.tokenRefreshTimer) {
      clearTimeout(this.tokenRefreshTimer);
      this.tokenRefreshTimer = null;
    }
    this._clearPing();
  };

  HAClient.prototype._clearPing = function () {
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.pongTimer) {
      clearTimeout(this.pongTimer);
      this.pongTimer = null;
    }
  };

  HAClient.prototype._scheduleReconnect = function () {
    var self = this;
    if (this.manualClose || this.reconnectTimer) {
      return;
    }
    var delay = this.reconnectDelay;
    this.reconnectDelay = Math.min(this.reconnectDelay * 1.5, 15000);
    this.reconnectTimer = setTimeout(function () {
      self.reconnectTimer = null;
      self.connect();
    }, delay);
  };

  HAClient.prototype._startPing = function () {
    var self = this;
    this._clearPing();
    this.pingTimer = setInterval(function () {
      if (self.connected && self.ws && self.ws.readyState === 1) {
        if (self.pongTimer) { clearTimeout(self.pongTimer); }
        self.pongTimer = setTimeout(function () {
          // Half-open / zombie WebSocket detected — force reconnect
          if (self.ws) {
            try { self.ws.close(); } catch (e) {}
          }
        }, 10000);
        self.sendCommand({ type: 'ping' });
      }
    }, 30000);
  };

  HAClient.prototype.checkHealth = function () {
    if (this.manualClose) { return; }
    if (!this.ws || this.ws.readyState > 1) {
      this.reconnectDelay = 1000;
      this.connect();
    } else if (this.connected && this.ws.readyState === 1) {
      this.sendCommand({ type: 'ping' });
    }
  };

  HAClient.prototype.sendCommand = function (payload, callback, onEvent) {
    if (!this.ws || this.ws.readyState !== 1) {
      if (callback) {
        callback({ message: 'Not connected' }, null);
      }
      return null;
    }
    var id = this.msgId++;
    payload.id = id;
    if (callback) {
      this.pending[id] = callback;
    }
    if (onEvent) {
      this.subscriptions[id] = onEvent;
    }
    try {
      this.ws.send(JSON.stringify(payload));
    } catch (e) {
      delete this.pending[id];
      delete this.subscriptions[id];
      if (callback) {
        callback(e, null);
      }
      return null;
    }
    return id;
  };

  HAClient.prototype._handleMessage = function (msg) {
    if (msg.type === 'auth_required') {
      this.ws.send(JSON.stringify({
        type: 'auth',
        access_token: this.haToken
      }));
      return;
    }

    if (msg.type === 'auth_invalid') {
      var self = this;
      if (this.refreshToken && !this.retriedAuthRefresh) {
        this.retriedAuthRefresh = true;
        this.onStatus('authenticating', 'Refreshing session...');
        this._refreshAccessToken(function (err) {
          if (err) {
            self.manualClose = true;
            self.onStatus('auth_error', 'Session expired — sign in again in Settings');
            self.onError('Session expired: ' + err.message);
            return;
          }
          try { if (self.ws) { self.ws.close(); } } catch (e) {}
          self._openSocket();
        });
        return;
      }
      this.manualClose = true;
      this.onStatus('auth_error', 'Authentication failed — sign in again in Settings');
      this.onError('Authentication failed: ' + (msg.message || 'Invalid token'));
      return;
    }

    if (msg.type === 'auth_ok') {
      if (this.connectWatchdog) {
        clearTimeout(this.connectWatchdog);
        this.connectWatchdog = null;
      }
      this.connected = true;
      this.retriedAuthRefresh = false;
      this.reconnectDelay = 2000;
      this.onStatus('connected', 'Connected');
      this._startPing();
      if (this.refreshToken) {
        var remainSec = this.tokenExpiresAt ? Math.round((this.tokenExpiresAt - new Date().getTime()) / 1000) : 1500;
        this._scheduleTokenRefresh(Math.max(120, remainSec));
      }
      this._bootstrap();
      return;
    }

    if (msg.type === 'pong') {
      if (this.pongTimer) {
        clearTimeout(this.pongTimer);
        this.pongTimer = null;
      }
      return;
    }

    if (msg.type === 'result' && msg.id && this.pending[msg.id]) {
      var cb = this.pending[msg.id];
      delete this.pending[msg.id];
      if (msg.success) {
        cb(null, msg.result);
      } else {
        cb(msg.error || { message: 'Command failed' }, null);
      }
      return;
    }

    if (msg.type === 'event' && msg.id && this.subscriptions[msg.id]) {
      this.subscriptions[msg.id](msg.event);
    }
  };

  HAClient.prototype._bootstrap = function () {
    var self = this;
    var remaining = 5;

    function doneOne() {
      remaining--;
      if (remaining <= 0) {
        self._subscribeAll();
        self.onReady();
        // Load Lovelace dashboard icons non-blocking in the background after UI is already live
        self._loadDashboardIcons(function () {});
      }
    }

    // 1. All current states
    this.sendCommand({ type: 'get_states' }, function (err, result) {
      if (!err && result && result.length) {
        self.states = {};
        for (var i = 0; i < result.length; i++) {
          self.states[result[i].entity_id] = result[i];
        }
      }
      doneOne();
    });

    // 2. Areas
    this.sendCommand({ type: 'config/area_registry/list' }, function (err, result) {
      self.areas = {};
      if (!err && result && result.length) {
        for (var i = 0; i < result.length; i++) {
          self.areas[result[i].area_id] = result[i];
        }
      }
      doneOne();
    });

    // 3. Devices
    this.sendCommand({ type: 'config/device_registry/list' }, function (err, result) {
      self.devices = {};
      if (!err && result && result.length) {
        for (var i = 0; i < result.length; i++) {
          self.devices[result[i].id] = result[i];
        }
      }
      doneOne();
    });

    // 4. Entities
    this.sendCommand({ type: 'config/entity_registry/list' }, function (err, result) {
      self.entities = {};
      if (!err && result && result.length) {
        for (var i = 0; i < result.length; i++) {
          self.entities[result[i].entity_id] = result[i];
        }
      }
      doneOne();
    });

    // 5. Home Assistant Energy Dashboard preferences (100% generic across any HA energy setup)
    this.sendCommand({ type: 'energy/get_prefs' }, function (err, result) {
      self.energyPrefs = (!err && result && result.energy_sources) ? result : null;
      doneOne();
    });
  };

  HAClient.prototype._loadDashboardIcons = function (done) {
    var self = this;
    self.dashboardIcons = {};

    function walkNode(node) {
      if (!node || typeof node !== 'object') {
        return;
      }
      if (node instanceof Array) {
        for (var i = 0; i < node.length; i++) {
          walkNode(node[i]);
        }
        return;
      }
      if (typeof node.entity === 'string' && typeof node.icon === 'string' && node.icon.indexOf('mdi:') === 0) {
        if (!self.dashboardIcons[node.entity]) {
          self.dashboardIcons[node.entity] = node.icon;
        }
      }
      for (var k in node) {
        if (node.hasOwnProperty(k)) {
          walkNode(node[k]);
        }
      }
    }

    this.sendCommand({ type: 'lovelace/dashboards/list' }, function (err, list) {
      var paths = [null];
      if (!err && list && list.length) {
        for (var i = 0; i < list.length; i++) {
          if (list[i] && list[i].url_path) {
            paths.push(list[i].url_path);
          }
        }
      }
      var left = paths.length;
      if (left === 0) {
        done();
        return;
      }
      for (var p = 0; p < paths.length; p++) {
        var cmd = { type: 'lovelace/config' };
        if (paths[p]) {
          cmd.url_path = paths[p];
        }
        self.sendCommand(cmd, function (err2, cfg) {
          if (!err2 && cfg) {
            walkNode(cfg);
          }
          left--;
          if (left <= 0) {
            done();
          }
        });
      }
    });
  };

  HAClient.prototype._subscribeAll = function () {
    var self = this;

    // Live state changes
    this.sendCommand(
      { type: 'subscribe_events', event_type: 'state_changed' },
      null,
      function (evt) {
        if (!evt || !evt.data) {
          return;
        }
        var entityId = evt.data.entity_id;
        var newState = evt.data.new_state;
        if (newState) {
          self.states[entityId] = newState;
        } else {
          delete self.states[entityId];
        }
        self.onStateChanged(entityId, newState, evt.data.old_state);
      }
    );

    // Live persistent notifications
    this.sendCommand(
      { type: 'persistent_notification/subscribe' },
      function (err) {
        if (err) {
          // Fallback for older HA versions
          self.sendCommand({ type: 'persistent_notification/get' }, function (err2, res2) {
            if (!err2 && res2) {
              self.notifications = {};
              for (var i = 0; i < res2.length; i++) {
                self.notifications[res2[i].notification_id] = res2[i];
              }
              self.onNotifications(self.getNotificationsList(), false);
            }
          });
        }
      },
      function (evt) {
        if (!evt) {
          return;
        }
        var isNew = false;
        if (evt.type === 'current') {
          self.notifications = evt.notifications || {};
        } else if (evt.type === 'added' && evt.notifications) {
          for (var k in evt.notifications) {
            if (evt.notifications.hasOwnProperty(k)) {
              self.notifications[k] = evt.notifications[k];
              isNew = true;
            }
          }
        } else if (evt.type === 'updated' && evt.notifications) {
          for (var ku in evt.notifications) {
            if (evt.notifications.hasOwnProperty(ku)) {
              self.notifications[ku] = evt.notifications[ku];
            }
          }
        } else if (evt.type === 'removed' && evt.notifications) {
          for (var kr in evt.notifications) {
            if (evt.notifications.hasOwnProperty(kr)) {
              delete self.notifications[kr];
            }
          }
        }
        self.onNotifications(self.getNotificationsList(), isNew);
      }
    );
  };

  HAClient.prototype.getNotificationsList = function () {
    var list = [];
    for (var k in this.notifications) {
      if (this.notifications.hasOwnProperty(k)) {
        list.push(this.notifications[k]);
      }
    }
    list.sort(function (a, b) {
      var ta = a.created_at || '';
      var tb = b.created_at || '';
      return ta < tb ? 1 : (ta > tb ? -1 : 0);
    });
    return list;
  };

  HAClient.prototype.getAreaName = function (entityId) {
    var reg = this.entities[entityId];
    var areaId = null;
    if (reg) {
      if (reg.area_id) {
        areaId = reg.area_id;
      } else if (reg.device_id && this.devices[reg.device_id]) {
        areaId = this.devices[reg.device_id].area_id;
      }
    }
    if (areaId && this.areas[areaId]) {
      return this.areas[areaId].name;
    }
    return 'Other';
  };

  HAClient.prototype.isEntityVisible = function (entityId) {
    var reg = this.entities[entityId];
    if (!reg) {
      return true;
    }
    if (reg.disabled_by || reg.hidden_by) {
      return false;
    }
    return true;
  };

  HAClient.prototype.callService = function (domain, service, serviceData, callback) {
    this.sendCommand({
      type: 'call_service',
      domain: domain,
      service: service,
      service_data: serviceData || {}
    }, callback);
  };

  HAClient.prototype.dismissNotification = function (notificationId, callback) {
    this.callService('persistent_notification', 'dismiss', {
      notification_id: notificationId
    }, callback);
  };

  HAClient.prototype.dismissAllNotifications = function (callback) {
    this.callService('persistent_notification', 'dismiss_all', {}, callback);
  };

  HAClient.prototype.signPath = function (path, expires, callback) {
    var self = this;
    this.sendCommand({
      type: 'auth/sign_path',
      path: path,
      expires: expires || 300
    }, function (err, res) {
      if (err || !res || !res.path) {
        callback(err || { message: 'Could not sign path' }, null);
      } else {
        callback(null, self.haUrl + res.path);
      }
    });
  };

  HAClient.prototype.getEnergyDayStats = function (statIds, callback) {
    if (!statIds || !statIds.length) {
      if (callback) { callback(null, {}); }
      return;
    }
    var startOfDay = new Date();
    startOfDay.setHours(0, 0, 0, 0);
    this.sendCommand({
      type: 'recorder/statistics_during_period',
      start_time: startOfDay.toISOString(),
      statistic_ids: statIds,
      period: 'day',
      units: { energy: 'kWh' },
      types: ['change', 'state']
    }, function (err, result) {
      if (callback) {
        callback(err, (!err && result) ? result : {});
      }
    });
  };

  HAClient.prototype.get24hStats = function (statIds, callback) {
    if (!statIds || !statIds.length) {
      if (callback) { callback(null, {}); }
      return;
    }
    var start24 = new Date(new Date().getTime() - 24 * 3600000);
    this.sendCommand({
      type: 'recorder/statistics_during_period',
      start_time: start24.toISOString(),
      statistic_ids: statIds,
      period: 'hour',
      types: ['mean', 'state']
    }, function (err, result) {
      if (callback) {
        callback(err, (!err && result) ? result : {});
      }
    });
  };

  HAClient.prototype.getEnergySameDayHistory = function (statIds, yearsBack, callback) {
    if (!statIds || !statIds.length) {
      if (callback) { callback(null, []); }
      return;
    }
    var count = yearsBack || 5;
    var now = new Date();
    var curY = now.getFullYear();
    var curM = now.getMonth();
    var curD = now.getDate();
    var results = [];
    var remaining = count;
    var self = this;

    // Fetch month-to-date (1st of current month through current day) for each past year
    // so YTD cumulative net grid as-of-today is exact to the day across every year.
    function queryYear(yr) {
      var s = new Date(yr, curM, 1, 0, 0, 0, 0);
      var e = new Date(yr, curM, curD, 23, 59, 59, 0);
      self.sendCommand({
        type: 'recorder/statistics_during_period',
        start_time: s.toISOString(),
        end_time: e.toISOString(),
        statistic_ids: statIds,
        period: 'day',
        units: { energy: 'kWh' },
        types: ['change']
      }, function (err, res) {
        if (!err && res) {
          results.push({ year: yr, stats: res });
        }
        remaining--;
        if (remaining <= 0) {
          results.sort(function (a, b) { return b.year - a.year; });
          if (callback) { callback(null, results); }
        }
      });
    }

    for (var i = 1; i <= count; i++) {
      queryYear(curY - i);
    }
  };

  HAClient.prototype.getYearlyMonthlyNetGrid = function (gridOutIds, gridInIds, yearsBack, callback) {
    var ids = [];
    var seen = {};
    var raw = [].concat(gridOutIds || [], gridInIds || []);
    for (var i = 0; i < raw.length; i++) {
      if (raw[i] && !seen[raw[i]]) {
        seen[raw[i]] = true;
        ids.push(raw[i]);
      }
    }
    if (!ids.length) {
      if (callback) { callback(null, {}); }
      return;
    }
    var now = new Date();
    var startY = now.getFullYear() - (yearsBack || 5);
    var startDt = new Date(startY, 0, 1, 0, 0, 0, 0);
    this.sendCommand({
      type: 'recorder/statistics_during_period',
      start_time: startDt.toISOString(),
      statistic_ids: ids,
      period: 'month',
      units: { energy: 'kWh' },
      types: ['change']
    }, function (err, res) {
      if (callback) {
        callback(err, (!err && res) ? res : {});
      }
    });
  };

  HAClient.prototype.getCalendarEvents = function (calendarIds, startIso, endIso, callback) {
    if (!calendarIds || !calendarIds.length) {
      if (callback) { callback(null, {}); }
      return;
    }
    this.sendCommand({
      type: 'call_service',
      domain: 'calendar',
      service: 'get_events',
      service_data: {
        start_date_time: startIso,
        end_date_time: endIso
      },
      target: { entity_id: calendarIds },
      return_response: true
    }, function (err, res) {
      if (callback) {
        callback(err, (!err && res && res.response) ? res.response : {});
      }
    });
  };

  HAClient.prototype.getWeatherForecasts = function (entityId, callback) {
    if (!entityId) {
      if (callback) { callback(null, { daily: [], hourly: [], todayHistory: [] }); }
      return;
    }
    var self = this;
    var out = { daily: [], hourly: [], todayHistory: [] };
    var remaining = 3;

    function doneOne() {
      remaining--;
      if (remaining <= 0) {
        if (out.daily.length === 0 && self.states && self.states[entityId] &&
            self.states[entityId].attributes && self.states[entityId].attributes.forecast) {
          out.daily = self.states[entityId].attributes.forecast;
        }
        if (callback) { callback(null, out); }
      }
    }

    function fetchType(kind) {
      self.sendCommand({
        type: 'call_service',
        domain: 'weather',
        service: 'get_forecasts',
        service_data: { type: kind },
        target: { entity_id: entityId },
        return_response: true
      }, function (err, res) {
        if (!err && res && res.response && res.response[entityId] && res.response[entityId].forecast) {
          out[kind] = res.response[entityId].forecast;
        }
        doneOne();
      });
    }

    function fetchTodayHistory() {
      var now = new Date();
      var startOfDay = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0);
      self.sendCommand({
        type: 'history/history_during_period',
        start_time: startOfDay.toISOString(),
        end_time: now.toISOString(),
        entity_ids: [entityId],
        significant_changes_only: false,
        minimal_response: false,
        no_attributes: false
      }, function (err, res) {
        if (!err && res && res[entityId] && res[entityId].length > 0) {
          var raw = res[entityId];
          var curH = now.getHours();
          var slots = {};
          var lastKnownTemp = null;
          var lastKnownCond = 'sunny';
          for (var i = 0; i < raw.length; i++) {
            var pt = raw[i];
            var tsSec = pt.lu !== undefined ? pt.lu : pt.lc;
            if (!tsSec) { continue; }
            var dt = new Date(tsSec * 1000);
            if (isNaN(dt.getTime())) { continue; }
            var attrs = pt.a || {};
            var tVal = attrs.temperature !== undefined ? parseFloat(attrs.temperature) : NaN;
            if (isNaN(tVal)) { continue; }
            var cond = pt.s || lastKnownCond;
            lastKnownTemp = tVal;
            lastKnownCond = cond;
            if (dt.getFullYear() === now.getFullYear() && dt.getMonth() === now.getMonth() && dt.getDate() === now.getDate()) {
              var hr = dt.getHours();
              // Prefer the sample closest to the top of the hour (or earliest sample in that hour)
              if (!slots[hr] || dt.getMinutes() < slots[hr].min) {
                slots[hr] = { min: dt.getMinutes(), temp: tVal, cond: cond };
              }
            } else if (!slots[0]) {
              slots[0] = { min: 0, temp: tVal, cond: cond };
            }
          }
          var carryTemp = lastKnownTemp;
          var carryCond = lastKnownCond;
          for (var fh = 0; fh <= curH; fh++) {
            if (slots[fh]) { carryTemp = slots[fh].temp; carryCond = slots[fh].cond; break; }
          }
          var histList = [];
          for (var h = 0; h <= curH; h++) {
            if (slots[h]) {
              carryTemp = slots[h].temp;
              carryCond = slots[h].cond;
            }
            if (carryTemp !== null) {
              var slotDt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, 0, 0, 0);
              var isRain = /rain|pour|snow|hail|lightning/i.test(carryCond);
              histList.push({
                datetime: slotDt.toISOString(),
                condition: carryCond,
                temperature: carryTemp,
                precipitation_probability: isRain ? 60 : 0,
                isObserved: true
              });
            }
          }
          out.todayHistory = histList;
        }
        doneOne();
      });
    }

    fetchType('daily');
    fetchType('hourly');
    fetchTodayHistory();
  };

  HAClient.prototype.getCameraStream = function (entityId, callback) {
    var self = this;
    this.sendCommand({
      type: 'camera/stream',
      entity_id: entityId,
      format: 'hls'
    }, function (err, res) {
      if (err || !res || !res.url) {
        callback(err || { message: 'Stream unavailable' }, null);
      } else {
        var url = res.url;
        if (url.indexOf('http://') !== 0 && url.indexOf('https://') !== 0) {
          url = self.haUrl + url;
        }
        callback(null, url);
      }
    });
  };

  global.HAClient = HAClient;
})(window);
