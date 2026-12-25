/*
 * Home Assistant LG webOS 3.5+ TV Control App
 * Pure ES5 (Chromium 38 compatible)
 */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'lg_ha_control_config_v1';
  var FAV_STORAGE_KEY = 'lg_ha_control_favorites_v1';
  var ORDER_STORAGE_KEY = 'lg_ha_control_order_v1';
  var CAM_MODE_STORAGE_KEY = 'lg_ha_control_cam_mode_v1';
  var CAM_LAYOUT_STORAGE_KEY = 'lg_ha_control_cam_layout_v1';

  var CAM_THUMB_W = 512;
  var CAM_THUMB_H = 288;
  var MAX_CAM_THUMB_CACHE = 24;

  var client = null;
  var config = loadConfig();
  var favorites = loadFavorites();
  var customOrders = loadCustomOrders();

  var activeTab = 'home';
  var reorderMode = false;
  var reorderPickedId = null;
  var dragSourceId = null;
  var dragOverId = null;
  var sidebarReorderMode = false;
  var sidebarPickedTab = null;
  var sidebarDragTab = null;
  var roomReorderMode = false;
  var roomPickedName = null;
  var roomDragName = null;
  var longPressTimer = null;
  var suppressNextClick = false;
  var DEFAULT_SIDEBAR_ORDER = ['home', 'rooms', 'lights', 'fans', 'thermostats', 'energy', 'cameras', 'media', 'security', 'people', 'routines', 'vacuum', 'notifications', 'settings'];

  var selectedRoomName = null;
  var selectedLightFilter = null;
  var selectedFanFilter = null;
  var selectedThermostatFilter = null;
  var selectedCameraFilter = null;
  var selectedMediaFilter = null;
  var selectedSecurityFilter = null;
  var selectedPeopleFilter = null;
  var selectedRoutineFilter = null;
  var notificationsList = [];

  var cameraRefreshTimer = null;
  var cameraAgeTimer = null;
  var cameraEntityIds = [];
  var cameraThumbCache = {};       // eid -> { canvas: HTMLCanvasElement, ts: number }
  var cameraThumbCacheOrder = [];  // LRU list of entity_ids
  var cameraLastLoadedAt = {};     // eid -> timestamp of last successful frame
  var cameraFailCooldown = {};     // eid -> retry-after timestamp
  var cameraFailCount = {};        // eid -> consecutive failure count
  var cameraGo2rtcBackoff = {};    // eid -> retry-after timestamp for go2rtc frame.jpeg
  var cameraFastGo2rtc = {};       // eid -> true when go2rtc snapshot succeeded fast
  var go2rtcKnownStreams = null;   // null = unknown, or { streamName: true }
  var go2rtcCatalogUrl = '';
  var go2rtcStreamsFetchedAt = 0;
  var go2rtcStreamsFetching = false;
  var go2rtcConsecFailCount = 0;
  var go2rtcSnapDisabledUntil = 0;
  var activeThumbLoaders = [];
  var cameraInFlightMap = {};      // idx -> true
  var cameraActiveWorkers = 0;
  var cameraRefreshSeq = 0;
  var cameraRingToggle = {};       // idx -> boolean (zero-reflow A/B CSS animation toggle)
  var cachedVisibleCamIndices = [];
  var cameraScrollDebounce = null;
  var cameraRefreshPaused = false;
  var cameraForceOnceMap = {};     // eid -> true (one-shot refresh even while paused/manual)
  var cameraLayoutCols = loadCameraLayout(); // 0 = auto, 2, 3, or 4
  var activeCameraIndex = -1;
  var cameraStreamMode = loadCameraMode(); // 'mjpeg' | 'hls' | 'fullres'
  var cameraMuted = false;
  var cameraFullSnapTimer = null;
  var activeHls = null;
  var cameraLoadSeq = 0;
  var lastCamPaintAt = 0;
  var lastUserInteractionAt = 0;
  var lastSidebarBadgeAt = 0;

  var showConnectWizard = false;
  var showAdvancedToken = false;
  var demoMode = false;
  var exitModalOpen = false;
  var discoveredServers = [];
  var discoverBusy = false;
  var pairingPollTimer = null;
  var pairingUrl = '';
  var pairingStatusText = '';
  var tvLoginState = { haUrl: '', go2rtcUrl: '', username: '', flowId: '', clientId: '', step: 'creds', busy: false, error: '' };

  var activeModalEntityId = null;
  var activeModalType = null; // 'light' | 'fan'
  var toastTimer = null;
  var mediaVolCache = {};
  var energyDayStatsCache = {};
  var energyStatsFetchedAt = 0;
  var energyStatsFetching = false;
  var energyHistoryCache = [];
  var yearlyNetCurvesCache = [];
  var energyHistoryFetchedAt = 0;
  var energyHistoryFetching = false;
  var energyEntitySet = {};
  var energyFlowMode = 'live'; // 'live' | 'today'
  var climateSensorSet = {};
  var peopleSensorSet = {};
  var weatherForecastCache = { entityId: null, daily: [], hourly: [], todayHistory: [], fetchedAt: 0 };
  var weatherForecastFetching = false;
  var selectedWeatherRange = '12h'; // '12h' | '24h' | 'tomorrow' | '48h'
  var selectedWeatherDayIdx = 0;
  var stats24hCache = {};
  var stats24hFetchedAt = 0;
  var stats24hFetching = false;
  var calendarMonthCache = { monthKey: '', byDate: {}, upcoming: [], allEvents: [], fetchedAt: 0 };
  var calendarFetching = false;
  var ambientActive = false;
  var ambientOpenedAt = 0;
  var ambientShiftTimer = null;
  var ambientShiftStep = 0;
  var ambientSlideIdx = 0;
  var ambientRotateTimer = null;
  var ambientIdleTimer = null;
  var ambientPrevFocusId = null;
  var renderThrottleTimer = null;
  var pendingContentRender = false;
  var pendingBadgeUpdate = false;
  var initialBootDone = false;
  var bootFallbackTimer = null;

  function setBootStatus(msg) {
    var el = document.getElementById('boot-splash-status');
    if (el) { el.textContent = msg; }
  }

  function dismissBootSplash(immediate) {
    if (bootFallbackTimer) {
      clearTimeout(bootFallbackTimer);
      bootFallbackTimer = null;
    }
    initialBootDone = true;
    var el = document.getElementById('boot-splash');
    if (!el || el.className.indexOf('hidden') !== -1) { return; }
    if (immediate) {
      el.className = 'boot-splash hidden';
      return;
    }
    if (el.className.indexOf('is-fading') === -1) {
      el.className = 'boot-splash is-fading';
      setTimeout(function () {
        if (el) { el.className = 'boot-splash hidden'; }
      }, 300);
    }
  }

  function normalizeBaseUrl(u) {
    return (typeof u === 'string') ? u.replace(/^\s+|\s+$/g, '').replace(/\/+$/, '') : '';
  }

  function urlMatchesAny(u, list) {
    var target = normalizeBaseUrl(u).toLowerCase();
    if (!target || !list || !list.length) { return false; }
    for (var i = 0; i < list.length; i++) {
      if (normalizeBaseUrl(list[i]).toLowerCase() === target) { return true; }
    }
    return false;
  }

  function loadConfig() {
    var def = global.HA_DEFAULT_CONFIG || {};
    var saved = {};
    var hasSaved = false;
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        saved = JSON.parse(raw) || {};
        hasSaved = true;
      }
    } catch (e) {}

    var defHa = normalizeBaseUrl(def.haUrl);
    var defG2 = normalizeBaseUrl(def.go2rtcUrl);
    var defVer = (def.configVersion !== undefined && def.configVersion !== null) ? String(def.configVersion) : '';
    var prevDef = (saved.appliedDefaults && typeof saved.appliedDefaults === 'object') ? saved.appliedDefaults : {};
    var prevDefHa = normalizeBaseUrl(prevDef.haUrl);
    var prevDefG2 = normalizeBaseUrl(prevDef.go2rtcUrl);
    var prevDefVer = (prevDef.configVersion !== undefined && prevDef.configVersion !== null) ? String(prevDef.configVersion) : '';

    var savedHa = normalizeBaseUrl(saved.haUrl);
    var haUrl = savedHa || defHa || 'http://homeassistant.local:8123';
    var migratedHa = false;
    if (defHa && savedHa && savedHa !== defHa) {
      if (urlMatchesAny(savedHa, def.migrateHaUrls) ||
          (prevDefHa && savedHa === prevDefHa && defHa !== prevDefHa) ||
          (defVer && defVer !== prevDefVer && !saved.userSetHa)) {
        haUrl = defHa;
        migratedHa = true;
      }
    }

    var savedG2 = normalizeBaseUrl(saved.go2rtcUrl);
    var go2rtcUrl = (saved.go2rtcUrl !== undefined ? savedG2 : defG2);
    var migratedG2 = false;
    if (defG2 && saved.go2rtcUrl !== undefined && savedG2 !== defG2) {
      if (urlMatchesAny(savedG2, def.migrateGo2rtcUrls) ||
          (prevDefG2 && savedG2 === prevDefG2 && defG2 !== prevDefG2) ||
          (defVer && defVer !== prevDefVer && !saved.userSetGo2rtc)) {
        go2rtcUrl = defG2;
        migratedG2 = true;
      }
    }

    var rawRefresh = (saved.cameraRefreshMs !== undefined && saved.cameraRefreshMs !== null && saved.cameraRefreshMs !== '')
      ? parseInt(saved.cameraRefreshMs, 10)
      : ((def.cameraRefreshMs !== undefined && def.cameraRefreshMs !== null && def.cameraRefreshMs !== '')
        ? parseInt(def.cameraRefreshMs, 10)
        : 8000);
    if (isNaN(rawRefresh) || rawRefresh < 0) { rawRefresh = 8000; }
    if (rawRefresh > 0 && rawRefresh < 3000) { rawRefresh = 3000; }

    var nextApplied = {
      configVersion: defVer || prevDefVer,
      haUrl: defHa || prevDefHa,
      go2rtcUrl: defG2 || prevDefG2
    };
    var cfg = {
      haUrl: haUrl,
      haToken: saved.haToken !== undefined ? saved.haToken : (def.haToken || ''),
      refreshToken: saved.refreshToken || '',
      clientId: saved.clientId || 'http://lg-ha-control.local/',
      tokenExpiresAt: saved.tokenExpiresAt || 0,
      authMethod: saved.authMethod || (saved.refreshToken ? 'oauth' : 'token'),
      go2rtcUrl: go2rtcUrl,
      defaultArea: (saved.defaultArea || def.defaultArea || 'living room').toLowerCase(),
      cameraRefreshMs: rawRefresh,
      ambientIdleEnabled: saved.ambientIdleEnabled !== undefined ? !!saved.ambientIdleEnabled : true,
      ambientIdleMin: (saved.ambientIdleMin && parseInt(saved.ambientIdleMin, 10) > 0) ? parseInt(saved.ambientIdleMin, 10) : 5,
      ambientSlideSec: saved.ambientSlideSec !== undefined ? (parseInt(saved.ambientSlideSec, 10) || 0) : 10,
      userSetHa: migratedHa ? false : !!saved.userSetHa,
      userSetGo2rtc: migratedG2 ? false : !!saved.userSetGo2rtc,
      appliedDefaults: nextApplied
    };

    var defaultsChanged = (nextApplied.configVersion !== prevDefVer) || (nextApplied.haUrl !== prevDefHa) || (nextApplied.go2rtcUrl !== prevDefG2);
    if (hasSaved && (migratedHa || migratedG2 || defaultsChanged)) {
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg)); } catch (e) {}
    }
    if (migratedG2) {
      try {
        if (localStorage.getItem(CAM_MODE_STORAGE_KEY) === 'fullres') {
          localStorage.setItem(CAM_MODE_STORAGE_KEY, 'hls');
        }
      } catch (e) {}
    }
    return cfg;
  }

  function loadCustomOrders() {
    var parsed = {};
    try {
      var raw = localStorage.getItem(ORDER_STORAGE_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') { parsed = obj; }
      }
    } catch (e) {}
    var renames = (global.HA_DEFAULT_CONFIG && global.HA_DEFAULT_CONFIG.entityRenames) ? global.HA_DEFAULT_CONFIG.entityRenames : null;
    if (renames) {
      var changed = false;
      for (var cat in parsed) {
        if (!parsed.hasOwnProperty(cat) || !parsed[cat] || !parsed[cat].length) { continue; }
        var src = parsed[cat];
        var next = [];
        var seen = {};
        for (var i = 0; i < src.length; i++) {
          var id = src[i];
          var mapped = renames.hasOwnProperty(id) ? renames[id] : id;
          if (mapped !== id) { changed = true; }
          if (mapped && !seen[mapped]) {
            seen[mapped] = true;
            next.push(mapped);
          }
        }
        parsed[cat] = next;
      }
      if (changed) {
        try { localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(parsed)); } catch (e) {}
      }
    }
    return parsed;
  }

  function saveCustomOrders() {
    try {
      localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(customOrders));
    } catch (e) {}
  }

  function applyCustomOrder(category, list) {
    var order = customOrders[category];
    if (!order || !order.length || list.length <= 1) {
      return list;
    }
    var rank = {};
    for (var i = 0; i < order.length; i++) {
      rank[order[i]] = i;
    }
    var copy = list.slice();
    copy.sort(function (a, b) {
      var ra = rank.hasOwnProperty(a.entity_id) ? rank[a.entity_id] : 999999;
      var rb = rank.hasOwnProperty(b.entity_id) ? rank[b.entity_id] : 999999;
      if (ra !== rb) { return ra - rb; }
      return 0;
    });
    return copy;
  }

  function moveEntityInOrder(category, currentIds, fromId, toId) {
    if (!fromId || !toId || fromId === toId) { return; }
    var base = (customOrders[category] && customOrders[category].length) ? customOrders[category].slice() : [];
    for (var i = 0; i < currentIds.length; i++) {
      if (base.indexOf(currentIds[i]) === -1) {
        base.push(currentIds[i]);
      }
    }
    var fromIdx = base.indexOf(fromId);
    var toIdx = base.indexOf(toId);
    if (fromIdx === -1 || toIdx === -1) { return; }
    base.splice(fromIdx, 1);
    base.splice(toIdx, 0, fromId);
    customOrders[category] = base;
    saveCustomOrders();
    reorderPickedId = null;
    renderCurrentTab(true);
  }

  function stepEntityInOrder(category, visibleIds, entityId, delta) {
    var idx = visibleIds.indexOf(entityId);
    var targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= visibleIds.length) { return; }
    moveEntityInOrder(category, visibleIds, entityId, visibleIds[targetIdx]);
  }

  function resetCategoryOrder(category) {
    delete customOrders[category];
    saveCustomOrders();
    reorderPickedId = null;
    showToast('Order reset to default');
    renderCurrentTab(true);
  }

  function isSafeUrl(url) {
    return typeof url === 'string' && (url.indexOf('http://') === 0 || url.indexOf('https://') === 0);
  }

  function saveConfig(newCfg) {
    if (config) {
      if (newCfg.appliedDefaults === undefined && config.appliedDefaults) {
        newCfg.appliedDefaults = config.appliedDefaults;
      }
      if (newCfg.userSetHa === undefined) {
        newCfg.userSetHa = !!config.userSetHa;
      }
      if (newCfg.userSetGo2rtc === undefined) {
        newCfg.userSetGo2rtc = !!config.userSetGo2rtc;
      }
    }
    config = newCfg;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(config));
    } catch (e) {}
  }

  function loadFavorites() {
    var parsed = {};
    try {
      var raw = localStorage.getItem(FAV_STORAGE_KEY);
      if (raw) {
        var obj = JSON.parse(raw);
        if (obj && typeof obj === 'object') { parsed = obj; }
      }
    } catch (e) {}
    var renames = (global.HA_DEFAULT_CONFIG && global.HA_DEFAULT_CONFIG.entityRenames) ? global.HA_DEFAULT_CONFIG.entityRenames : null;
    if (renames) {
      var changed = false;
      for (var oldId in renames) {
        if (renames.hasOwnProperty(oldId) && parsed[oldId]) {
          var newId = renames[oldId];
          delete parsed[oldId];
          if (newId) { parsed[newId] = true; }
          changed = true;
        }
      }
      if (changed) {
        try { localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(parsed)); } catch (e) {}
      }
    }
    return parsed;
  }

  function saveFavorites() {
    try {
      localStorage.setItem(FAV_STORAGE_KEY, JSON.stringify(favorites));
    } catch (e) {}
  }

  function loadCameraMode() {
    try {
      var m = localStorage.getItem(CAM_MODE_STORAGE_KEY);
      if (m === 'hls' || m === 'mjpeg' || m === 'fullres') { return m; }
    } catch (e) {}
    return 'mjpeg';
  }

  function saveCameraMode(mode) {
    cameraStreamMode = mode;
    try {
      localStorage.setItem(CAM_MODE_STORAGE_KEY, mode);
    } catch (e) {}
  }

  function loadCameraLayout() {
    try {
      var v = parseInt(localStorage.getItem(CAM_LAYOUT_STORAGE_KEY), 10);
      if (v === 2 || v === 3 || v === 4) { return v; }
    } catch (e) {}
    return 0; // 0 = auto (4x3 wall for 7+ cameras, 3x2 otherwise)
  }

  function saveCameraLayout(cols) {
    cameraLayoutCols = (cols === 2 || cols === 3 || cols === 4) ? cols : 0;
    try {
      localStorage.setItem(CAM_LAYOUT_STORAGE_KEY, String(cameraLayoutCols));
    } catch (e) {}
  }

  function getEffectiveCameraCols(camCount) {
    if (cameraLayoutCols === 2 || cameraLayoutCols === 3 || cameraLayoutCols === 4) {
      return cameraLayoutCols;
    }
    return camCount >= 7 ? 4 : 3;
  }

  function markUserInteraction() {
    lastUserInteractionAt = new Date().getTime();
  }

  function clearCameraCaches() {
    for (var k in cameraThumbCache) {
      if (cameraThumbCache.hasOwnProperty(k) && cameraThumbCache[k] && cameraThumbCache[k].canvas) {
        try {
          cameraThumbCache[k].canvas.width = 1;
          cameraThumbCache[k].canvas.height = 1;
        } catch (e) {}
      }
    }
    cameraThumbCache = {};
    cameraThumbCacheOrder = [];
    cameraLastLoadedAt = {};
    cameraFailCooldown = {};
    cameraFailCount = {};
    cameraGo2rtcBackoff = {};
    cameraFastGo2rtc = {};
    cameraForceOnceMap = {};
    go2rtcKnownStreams = null;
    go2rtcCatalogUrl = '';
    go2rtcStreamsFetchedAt = 0;
    go2rtcStreamsFetching = false;
    go2rtcConsecFailCount = 0;
    go2rtcSnapDisabledUntil = 0;
  }

  function isFavorite(entityId) {
    return !!favorites[entityId];
  }

  function countFavoritesIn(list) {
    var count = 0;
    for (var i = 0; i < list.length; i++) {
      if (favorites[list[i].entity_id]) { count++; }
    }
    return count;
  }

  function toggleFavorite(entityId) {
    if (favorites[entityId]) {
      delete favorites[entityId];
      showToast('Removed from Favorites');
    } else {
      favorites[entityId] = true;
      showToast('Added to Favorites \u2605');
    }
    saveFavorites();
    renderCurrentTab(true);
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

  function showToast(text, durationMs) {
    var el = document.getElementById('toast');
    if (!el) { return; }
    el.textContent = text;
    el.className = 'toast';
    if (toastTimer) { clearTimeout(toastTimer); }
    toastTimer = setTimeout(function () {
      el.className = 'toast hidden';
    }, durationMs || 3200);
  }

  function updateClock() {
    var now = new Date();
    var el = document.getElementById('clock-display');
    if (el) {
      var h = now.getHours();
      var m = now.getMinutes();
      var ampm = h >= 12 ? 'PM' : 'AM';
      h = h % 12;
      if (h === 0) { h = 12; }
      var mStr = m < 10 ? '0' + m : '' + m;
      el.textContent = h + ':' + mStr + ' ' + ampm;
    }
    var dateEl = document.getElementById('date-display');
    if (dateEl) {
      var days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      var months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      dateEl.textContent = days[now.getDay()] + ', ' + months[now.getMonth()] + ' ' + now.getDate();
    }
    if (ambientActive) {
      renderAmbientMode();
    }
    var hClock = document.getElementById('cw-clock');
    if (hClock) {
      var hh = now.getHours();
      var mm = now.getMinutes();
      var ap = hh >= 12 ? 'PM' : 'AM';
      hh = hh % 12;
      if (hh === 0) { hh = 12; }
      var tTxt = hh + ':' + (mm < 10 ? '0' + mm : '' + mm) + ' ' + ap;
      hClock.textContent = tTxt;
      var subTime = document.getElementById('cockpit-sub-time');
      if (subTime) { subTime.textContent = tTxt; }
    }
  }

  function updateWeatherWidget() {
    var pill = document.getElementById('weather-pill');
    var iconEl = document.getElementById('weather-icon');
    var textEl = document.getElementById('weather-text');
    if (!pill || !client || !client.states) { return; }

    var weatherSt = null;
    for (var id in client.states) {
      if (client.states.hasOwnProperty(id) && id.indexOf('weather.') === 0) {
        var st = client.states[id];
        if (st && st.state !== 'unavailable' && st.state !== 'unknown') {
          weatherSt = st;
          break;
        }
      }
    }
    if (!weatherSt) {
      pill.className = 'weather-pill hidden';
      return;
    }

    var map = {
      'sunny': 'weather-sunny',
      'clear-night': 'weather-night',
      'partlycloudy': 'weather-partly-cloudy',
      'cloudy': 'weather-cloudy',
      'rainy': 'weather-rainy',
      'pouring': 'weather-pouring',
      'snowy': 'weather-snowy',
      'snowy-rainy': 'weather-snowy-rainy',
      'lightning': 'weather-lightning',
      'lightning-rainy': 'weather-lightning-rainy',
      'windy': 'weather-windy',
      'windy-variant': 'weather-windy-variant',
      'fog': 'weather-fog',
      'hail': 'weather-hail'
    };
    var cond = (weatherSt.state || '').toLowerCase();
    var mdi = map[cond] || 'weather-partly-cloudy';
    var temp = weatherSt.attributes && weatherSt.attributes.temperature !== undefined
      ? Math.round(weatherSt.attributes.temperature) + '\u00B0'
      : '';
    var condLabel = cond.replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    if (condLabel === 'Partlycloudy') { condLabel = 'Partly Cloudy'; }

    iconEl.className = 'mdi mdi-' + mdi;
    textEl.textContent = (temp ? temp + ' \u00B7 ' : '') + condLabel;
    pill.className = 'weather-pill';
  }

  function setConnStatus(state, text) {
    var dot = document.getElementById('conn-dot');
    var label = document.getElementById('conn-label');
    if (dot) {
      dot.className = 'conn-dot' + (state === 'connected' ? ' ok' : (state === 'error' || state === 'auth_error' ? ' err' : ''));
    }
    if (label) {
      label.textContent = text || state;
    }
  }

  function getFriendlyName(stateObj) {
    if (!stateObj) { return ''; }
    if (stateObj.attributes && stateObj.attributes.friendly_name) {
      return stateObj.attributes.friendly_name;
    }
    return stateObj.entity_id;
  }

  function getDomain(entityId) {
    var idx = entityId.indexOf('.');
    return idx === -1 ? '' : entityId.slice(0, idx);
  }

  function getEntityIconHtml(st, fallbackMdi) {
    var raw = null;
    if (st && client && client.dashboardIcons && client.dashboardIcons[st.entity_id]) {
      raw = client.dashboardIcons[st.entity_id];
    } else if (st && st.attributes && st.attributes.icon) {
      raw = st.attributes.icon;
    } else if (st && client && client.entities && client.entities[st.entity_id]) {
      var reg = client.entities[st.entity_id];
      raw = reg.icon || reg.original_icon || null;
    }
    var iconName = fallbackMdi;
    if (raw && raw.indexOf('mdi:') === 0) {
      iconName = raw.slice(4);
    } else if (st && getDomain(st.entity_id) === 'switch' && st.attributes && st.attributes.device_class === 'outlet') {
      iconName = 'power-plug';
    }
    return '<i class="mdi mdi-' + escapeHtml(iconName) + '"></i>';
  }

  function renderFavButton(entityId, prefix, extraClass) {
    var fav = isFavorite(entityId);
    var starHtml = '<i class="mdi ' + (fav ? 'mdi-star' : 'mdi-star-outline') + '"></i>';
    var cls = 'fav-btn focusable' + (fav ? ' is-fav' : '') + (extraClass ? ' ' + extraClass : '');
    return '<button class="' + cls + '" title="' + (fav ? 'Remove Favorite' : 'Add Favorite') + '" data-focus-id="' + prefix + '-fav-' + escapeHtml(entityId) + '" data-fav-id="' + escapeHtml(entityId) + '">' + starHtml + '</button>';
  }

  function bindFavButtons(container) {
    var favBtns = container.querySelectorAll('.fav-btn');
    for (var i = 0; i < favBtns.length; i++) {
      favBtns[i].onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        toggleFavorite(this.getAttribute('data-fav-id'));
      };
    }
  }

  function getEntitiesByFilter(predicate) {
    var list = [];
    if (!client || !client.states) { return list; }
    for (var id in client.states) {
      if (!client.states.hasOwnProperty(id)) { continue; }
      if (!client.isEntityVisible(id)) { continue; }
      var st = client.states[id];
      if (st.state === 'unavailable') { continue; }
      if (predicate(id, st)) { list.push(st); }
    }
    list.sort(function (a, b) {
      var na = getFriendlyName(a).toLowerCase();
      var nb = getFriendlyName(b).toLowerCase();
      return na < nb ? -1 : (na > nb ? 1 : 0);
    });
    return list;
  }

  function getSmartPlugSwitchReplacements() {
    // Generic detection for smart plugs/switches (e.g. Aeotec Smart Switch 6, Zooz, Inovelli)
    // that expose a status LED ring as light.* alongside the device's primary power switch.*.
    var smartPlugModelRe = /(smart\s*switch|smart\s*plug|outlet|socket)/i;
    var indicatorLightRe = /(indicator|status_led|rgb_dimmer|led_ring|nightlight)/i;
    var excludeSwitchRe = /(nightlight|sync_send|sync_receive|reverse|freeze|music_auto_color|gradient_toggle|dream_view|power_switch|do_not_disturb|pre_release|indicator|status_led|led_mode)/i;

    var switchByDevice = {};
    var excludedLights = {};
    var promotedSwitches = {};

    if (!client || !client.states || !client.entities) {
      return { excludedLights: excludedLights, promotedSwitches: promotedSwitches };
    }

    for (var sid in client.states) {
      if (!client.states.hasOwnProperty(sid) || getDomain(sid) !== 'switch') { continue; }
      var sst = client.states[sid];
      if (!sst || (sst.state !== 'on' && sst.state !== 'off')) { continue; }
      if (!client.isEntityVisible(sid) || excludeSwitchRe.test(sid)) { continue; }
      var sreg = client.entities[sid];
      if (!sreg || !sreg.device_id) { continue; }
      if (sreg.entity_category === 'config' || sreg.entity_category === 'diagnostic') { continue; }
      if (!switchByDevice[sreg.device_id]) {
        switchByDevice[sreg.device_id] = sid;
      }
    }

    var favChanged = false;
    var orderChanged = false;
    for (var lid in client.states) {
      if (!client.states.hasOwnProperty(lid) || getDomain(lid) !== 'light') { continue; }
      var lreg = client.entities[lid];
      if (!lreg || !lreg.device_id) { continue; }
      var primarySw = switchByDevice[lreg.device_id];
      if (!primarySw) { continue; }
      var dev = (client.devices && client.devices[lreg.device_id]) ? client.devices[lreg.device_id] : null;
      var devModel = dev ? ((dev.model || '') + ' ' + (dev.name || '')) : '';
      if (smartPlugModelRe.test(devModel) || indicatorLightRe.test(lid)) {
        excludedLights[lid] = primarySw;
        promotedSwitches[primarySw] = true;
        if (favorites[lid]) {
          if (!favorites[primarySw]) { favorites[primarySw] = true; }
          delete favorites[lid];
          favChanged = true;
        }
        if (customOrders.lights && customOrders.lights.length) {
          var oIdx = customOrders.lights.indexOf(lid);
          if (oIdx !== -1) {
            if (customOrders.lights.indexOf(primarySw) === -1) {
              customOrders.lights[oIdx] = primarySw;
            } else {
              customOrders.lights.splice(oIdx, 1);
            }
            orderChanged = true;
          }
        }
      }
    }
    if (favChanged) { saveFavorites(); }
    if (orderChanged) { saveCustomOrders(); }

    return { excludedLights: excludedLights, promotedSwitches: promotedSwitches };
  }

  function isLightNamedSwitch(id, st) {
    var lightWordRe = /(^|[\s_\-\/])(light|lights|lamp|lamps|led|leds|sconce|chandelier|pendant|lantern)($|[\s_\-\/])/i;
    var name = getFriendlyName(st);
    var icon = (st.attributes && st.attributes.icon) ? st.attributes.icon : '';
    if (icon.indexOf('mdi:light') === 0 || icon.indexOf('mdi:lamp') === 0 ||
        icon.indexOf('mdi:ceiling-fan-light') === 0 || icon.indexOf('mdi:led-') === 0 ||
        icon.indexOf('mdi:wall-sconce') === 0 || icon.indexOf('mdi:floor-lamp') === 0) {
      return true;
    }
    return lightWordRe.test(id) || lightWordRe.test(name);
  }

  function getLightEntities() {
    var excludeSwitchRe = /(nightlight|sync_send|sync_receive|reverse|freeze|music_auto_color|gradient_toggle|dream_view|power_switch|do_not_disturb|pre_release|indicator|status_led|led_mode)/i;
    var plugInfo = getSmartPlugSwitchReplacements();

    return applyCustomOrder('lights', getEntitiesByFilter(function (id, st) {
      var dom = getDomain(id);
      if (dom === 'light') {
        return !plugInfo.excludedLights[id];
      }
      if (dom === 'switch' && (st.state === 'on' || st.state === 'off')) {
        if (excludeSwitchRe.test(id)) { return false; }
        if (plugInfo.promotedSwitches[id]) { return true; }
        return isLightNamedSwitch(id, st);
      }
      return false;
    }));
  }

  function getFanEntities() {
    return applyCustomOrder('fans', getEntitiesByFilter(function (id, st) {
      var dom = getDomain(id);
      if (dom === 'fan') { return true; }
      if (dom === 'switch') {
        var name = (id + ' ' + getFriendlyName(st)).toLowerCase();
        if (name.indexOf('fan') !== -1) { return true; }
      }
      return false;
    }));
  }

  function getClimateEntities() {
    var list = getEntitiesByFilter(function (id) {
      return getDomain(id) === 'climate';
    });
    list.sort(function (a, b) {
      var al = a.entity_id.indexOf('living') !== -1 ? 0 : 1;
      var bl = b.entity_id.indexOf('living') !== -1 ? 0 : 1;
      if (al !== bl) { return al - bl; }
      return getFriendlyName(a).localeCompare(getFriendlyName(b));
    });
    return applyCustomOrder('thermostats', list);
  }

  function getCameraEntities() {
    return applyCustomOrder('cameras', getEntitiesByFilter(function (id) {
      return getDomain(id) === 'camera';
    }));
  }

  function getMediaEntities() {
    var list = getEntitiesByFilter(function (id) {
      return getDomain(id) === 'media_player';
    });
    list.sort(function (a, b) {
      var ap = a.state === 'playing' ? 0 : (a.state === 'paused' || a.state === 'on' ? 1 : 2);
      var bp = b.state === 'playing' ? 0 : (b.state === 'paused' || b.state === 'on' ? 1 : 2);
      if (ap !== bp) { return ap - bp; }
      return getFriendlyName(a).localeCompare(getFriendlyName(b));
    });
    return applyCustomOrder('media', list);
  }

  function getCoverEntities() {
    return applyCustomOrder('security', getEntitiesByFilter(function (id) { return getDomain(id) === 'cover'; }));
  }

  function getLockEntities() {
    return applyCustomOrder('security', getEntitiesByFilter(function (id) { return getDomain(id) === 'lock'; }));
  }

  function getAlarmEntities() {
    return applyCustomOrder('security', getEntitiesByFilter(function (id) { return getDomain(id) === 'alarm_control_panel'; }));
  }

  function getDoorWindowSensors() {
    var tamperIdRe = /(cover_status|tamper|enclosure)/i;
    var tamperNameRe = /(cover\s+status|tamper)/i;
    var doorStateDupRe = /^(.+)_door_state(_\d+)?$/i;

    var list = getEntitiesByFilter(function (id, st) {
      if (getDomain(id) !== 'binary_sensor') { return false; }
      if (st.state !== 'on' && st.state !== 'off') { return false; }
      var dc = st.attributes ? st.attributes.device_class : '';
      if (dc !== 'door' && dc !== 'window' && dc !== 'garage_door' && dc !== 'opening') {
        return false;
      }
      // Exclude HA diagnostic/config sensors and Z-Wave/Zigbee enclosure tamper (cover_status) sensors
      var reg = (client && client.entities) ? client.entities[id] : null;
      if (reg && (reg.entity_category === 'diagnostic' || reg.entity_category === 'config')) {
        return false;
      }
      var name = getFriendlyName(st);
      if (tamperIdRe.test(id) || tamperNameRe.test(name)) {
        return false;
      }
      // Deduplicate raw *_door_state entities when the primary binary_sensor.<base> exists
      var dupMatch = doorStateDupRe.exec(id);
      if (dupMatch && client && client.states && client.states[dupMatch[1]]) {
        return false;
      }
      return true;
    });
    list.sort(function (a, b) {
      var ao = a.state === 'on' ? 0 : 1;
      var bo = b.state === 'on' ? 0 : 1;
      if (ao !== bo) { return ao - bo; }
      return getFriendlyName(a).localeCompare(getFriendlyName(b));
    });
    return list;
  }

  function getRoutineEntities() {
    return applyCustomOrder('routines', getEntitiesByFilter(function (id) {
      var dom = getDomain(id);
      return dom === 'scene' || dom === 'script';
    }));
  }

  function getVacuumEntities() {
    return getEntitiesByFilter(function (id) {
      return getDomain(id) === 'vacuum';
    });
  }

  function getClimateTargetInfo(st) {
    var attrs = st.attributes || {};
    var mode = st.state;
    var hasLow = attrs.target_temp_low !== undefined && attrs.target_temp_low !== null;
    var hasHigh = attrs.target_temp_high !== undefined && attrs.target_temp_high !== null;
    var hasTemp = attrs.temperature !== undefined && attrs.temperature !== null;
    var step = attrs.target_temp_step || 1;
    var isClimC = (attrs.current_temperature !== undefined && attrs.current_temperature !== null && parseFloat(attrs.current_temperature) < 42) ||
      (attrs.temperature !== undefined && attrs.temperature !== null && parseFloat(attrs.temperature) < 42);
    var minT = attrs.min_temp !== undefined && attrs.min_temp !== null ? attrs.min_temp : (isClimC ? 10 : 45);
    var maxT = attrs.max_temp !== undefined && attrs.max_temp !== null ? attrs.max_temp : (isClimC ? 32 : 90);

    if (mode === 'off') {
      return { kind: 'off', display: 'OFF', step: step, min: minT, max: maxT };
    }
    if ((mode === 'auto' || mode === 'heat_cool') && hasLow && hasHigh) {
      var lo = Math.round(attrs.target_temp_low);
      var hi = Math.round(attrs.target_temp_high);
      return { kind: 'range', low: lo, high: hi, display: lo + '\u00B0\u2013' + hi + '\u00B0', step: step, min: minT, max: maxT };
    }
    if (mode === 'heat' && hasLow) {
      var hv = Math.round(attrs.target_temp_low);
      return { kind: 'heat_low', value: hv, display: hv + '\u00B0', step: step, min: minT, max: maxT };
    }
    if (mode === 'cool' && hasHigh) {
      var cv = Math.round(attrs.target_temp_high);
      return { kind: 'cool_high', value: cv, display: cv + '\u00B0', step: step, min: minT, max: maxT };
    }
    if (hasTemp) {
      var sv = Math.round(attrs.temperature);
      return { kind: 'single', value: sv, display: sv + '\u00B0', step: step, min: minT, max: maxT };
    }
    if (hasLow && hasHigh) {
      var lo2 = Math.round(attrs.target_temp_low);
      var hi2 = Math.round(attrs.target_temp_high);
      return { kind: 'range', low: lo2, high: hi2, display: lo2 + '\u00B0\u2013' + hi2 + '\u00B0', step: step, min: minT, max: maxT };
    }
    return { kind: 'none', display: '--', step: step, min: minT, max: maxT };
  }

  function getEffectiveHvacAction(st, tInfo) {
    var attrs = st.attributes || {};
    var hvacAction = attrs.hvac_action || st.state || 'idle';
    var curNum = attrs.current_temperature !== undefined && attrs.current_temperature !== null ? parseFloat(attrs.current_temperature) : null;
    if ((hvacAction === 'idle' || !attrs.hvac_action) && curNum !== null && st.state !== 'off') {
      if (st.state === 'heat' && tInfo.value !== undefined && curNum < tInfo.value) {
        hvacAction = 'heating';
      } else if (st.state === 'cool' && tInfo.value !== undefined && curNum > tInfo.value) {
        hvacAction = 'cooling';
      } else if ((st.state === 'auto' || st.state === 'heat_cool') && tInfo.kind === 'range') {
        if (curNum < tInfo.low) { hvacAction = 'heating'; }
        else if (curNum > tInfo.high) { hvacAction = 'cooling'; }
      }
    }
    return hvacAction;
  }

  function setNavVisible(tab, visible) {
    var btn = document.querySelector('.nav-item[data-tab="' + tab + '"]');
    if (!btn) { return; }
    var cls = btn.className.replace(/\bhidden\b/g, '').replace(/\s+/g, ' ').trim();
    if (!visible) { cls += ' hidden'; }
    btn.className = cls;
  }

  function updateSidebarBadges() {
    updateWeatherWidget();

    var roomsList = getRoomsList();
    setNavVisible('rooms', roomsList.length > 0);
    var bRooms = document.getElementById('badge-rooms');
    if (bRooms) { bRooms.textContent = '' + roomsList.length; }

    var lights = getLightEntities();
    var lightsOn = 0;
    for (var i = 0; i < lights.length; i++) {
      if (lights[i].state === 'on') { lightsOn++; }
    }
    var bLights = document.getElementById('badge-lights');
    if (bLights) {
      bLights.textContent = '' + lightsOn;
      bLights.className = 'nav-badge' + (lightsOn > 0 ? ' has-active' : '');
    }

    var fans = getFanEntities();
    setNavVisible('fans', fans.length > 0);
    var fansOn = 0;
    for (var f = 0; f < fans.length; f++) {
      if (fans[f].state === 'on') { fansOn++; }
    }
    var bFans = document.getElementById('badge-fans');
    if (bFans) {
      bFans.textContent = '' + fansOn;
      bFans.className = 'nav-badge' + (fansOn > 0 ? ' has-active' : '');
    }

    var climates = getClimateEntities();
    setNavVisible('thermostats', climates.length > 0);
    var bTherm = document.getElementById('badge-thermostats');
    if (bTherm) {
      var lrTemp = null;
      if (climates.length > 0 && climates[0].attributes && climates[0].attributes.current_temperature !== undefined) {
        lrTemp = climates[0].attributes.current_temperature;
      }
      bTherm.textContent = lrTemp !== null ? (Math.round(lrTemp) + '\u00B0') : ('' + climates.length);
    }

    var energySnap = getEnergySnapshot();
    setNavVisible('energy', energySnap.hasEnergy);
    var bEnergy = document.getElementById('badge-energy');
    if (bEnergy && energySnap.hasEnergy) {
      var badgeKw = energySnap.houseKw !== null ? energySnap.houseKw : energySnap.solarKw;
      bEnergy.textContent = badgeKw !== null ? (badgeKw.toFixed(1) + 'kW') : '--';
      bEnergy.className = 'nav-badge' + ((energySnap.solarKw !== null && energySnap.solarKw >= 0.05) ? ' has-active' : '');
    }

    var cams = getCameraEntities();
    setNavVisible('cameras', cams.length > 0);
    var bCams = document.getElementById('badge-cameras');
    if (bCams) { bCams.textContent = '' + cams.length; }

    var media = getMediaEntities();
    setNavVisible('media', media.length > 0);
    var mediaActive = 0;
    for (var mi = 0; mi < media.length; mi++) {
      if (media[mi].state === 'playing' || media[mi].state === 'on') { mediaActive++; }
    }
    var bMedia = document.getElementById('badge-media');
    if (bMedia) {
      bMedia.textContent = '' + (mediaActive > 0 ? mediaActive : media.length);
      bMedia.className = 'nav-badge' + (mediaActive > 0 ? ' has-active' : '');
    }

    var covers = getCoverEntities();
    var locks = getLockEntities();
    var alarms = getAlarmEntities();
    var sensors = getDoorWindowSensors();
    var secTotal = covers.length + locks.length + alarms.length + sensors.length;
    setNavVisible('security', secTotal > 0);
    var openCount = 0;
    var garageOpen = false;
    for (var ci = 0; ci < covers.length; ci++) {
      if (covers[ci].state === 'open' || covers[ci].state === 'opening') { openCount++; garageOpen = true; }
    }
    for (var li = 0; li < locks.length; li++) {
      if (locks[li].state === 'unlocked') { openCount++; }
    }
    for (var si = 0; si < sensors.length; si++) {
      if (sensors[si].state === 'on') { openCount++; }
    }
    var bSec = document.getElementById('badge-security');
    if (bSec) {
      bSec.textContent = '' + openCount;
      bSec.className = 'nav-badge' + (garageOpen ? ' badge-alert has-alert' : (openCount > 0 ? ' has-active' : ''));
    }

    var peopleList = getPersonEntities();
    var trackedDevices = getTrackedDeviceEntities();
    setNavVisible('people', peopleList.length > 0 || trackedDevices.length > 0);
    var pplHomeCount = 0;
    for (var pi = 0; pi < peopleList.length; pi++) {
      if (peopleList[pi].state === 'home') { pplHomeCount++; }
    }
    var bPpl = document.getElementById('badge-people');
    if (bPpl) {
      bPpl.textContent = '' + (peopleList.length > 0 ? pplHomeCount : trackedDevices.length);
      bPpl.className = 'nav-badge' + (pplHomeCount > 0 ? ' has-active' : '');
    }

    var routines = getRoutineEntities();
    setNavVisible('routines', routines.length > 0);
    var bRout = document.getElementById('badge-routines');
    if (bRout) { bRout.textContent = '' + routines.length; }

    var vacs = getVacuumEntities();
    setNavVisible('vacuum', vacs.length > 0);
    var bVac = document.getElementById('badge-vacuum');
    if (bVac) {
      var vacActive = false;
      for (var vi = 0; vi < vacs.length; vi++) {
        if (vacs[vi].state === 'cleaning') { vacActive = true; }
      }
      bVac.textContent = vacs.length > 0 ? (vacActive ? 'ON' : (vacs[0].state || '').slice(0, 4).toUpperCase()) : '0';
      bVac.className = 'nav-badge' + (vacActive ? ' has-active' : '');
    }

    var bNotif = document.getElementById('badge-notifications');
    if (bNotif) {
      bNotif.textContent = '' + notificationsList.length;
      bNotif.className = 'nav-badge badge-alert' + (notificationsList.length > 0 ? ' has-alert' : '');
    }
  }

  function applySidebarOrder() {
    var navList = document.getElementById('nav-list');
    if (!navList) { return; }
    var order = (customOrders.sidebar && customOrders.sidebar.length) ? customOrders.sidebar : DEFAULT_SIDEBAR_ORDER;
    var byTab = {};
    var items = navList.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      byTab[items[i].getAttribute('data-tab')] = items[i];
    }
    var appended = {};
    for (var j = 0; j < order.length; j++) {
      var tab = order[j];
      if (byTab[tab] && !appended[tab]) {
        navList.appendChild(byTab[tab]);
        appended[tab] = true;
      }
    }
    for (var k = 0; k < DEFAULT_SIDEBAR_ORDER.length; k++) {
      var defTab = DEFAULT_SIDEBAR_ORDER[k];
      if (byTab[defTab] && !appended[defTab]) {
        navList.appendChild(byTab[defTab]);
        appended[defTab] = true;
      }
    }
  }

  function getVisibleSidebarTabs() {
    var navList = document.getElementById('nav-list');
    if (!navList) { return []; }
    var items = navList.querySelectorAll('.nav-item');
    var tabs = [];
    for (var i = 0; i < items.length; i++) {
      if (items[i].className.indexOf('hidden') === -1) {
        tabs.push(items[i].getAttribute('data-tab'));
      }
    }
    return tabs;
  }

  function moveSidebarTab(fromTab, toTab) {
    if (!fromTab || !toTab || fromTab === toTab) { return; }
    var navList = document.getElementById('nav-list');
    var items = navList.querySelectorAll('.nav-item');
    var order = [];
    for (var i = 0; i < items.length; i++) {
      order.push(items[i].getAttribute('data-tab'));
    }
    var fromIdx = order.indexOf(fromTab);
    var toIdx = order.indexOf(toTab);
    if (fromIdx === -1 || toIdx === -1) { return; }
    order.splice(fromIdx, 1);
    order.splice(toIdx, 0, fromTab);
    customOrders.sidebar = order;
    saveCustomOrders();
    sidebarPickedTab = null;
    applySidebarOrder();
    renderSidebarReorderControls();
  }

  function stepSidebarTab(tab, delta) {
    var visible = getVisibleSidebarTabs();
    var idx = visible.indexOf(tab);
    var targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= visible.length) { return; }
    moveSidebarTab(tab, visible[targetIdx]);
  }

  function renderSidebarReorderControls() {
    var navList = document.getElementById('nav-list');
    var hintEl = document.getElementById('sidebar-hint');
    var doneBtn = document.getElementById('sidebar-done-btn');
    var resetBtn = document.getElementById('sidebar-reset-btn');
    if (!navList) { return; }

    var prevFocus = TVNav.getCurrentFocusId();
    navList.className = sidebarReorderMode ? 'nav-list sidebar-reordering' : 'nav-list';
    if (hintEl) {
      hintEl.className = 'remote-hints' + (sidebarReorderMode ? ' hidden' : '');
    }
    var ambBtn = document.getElementById('sidebar-ambient-btn');
    if (ambBtn) {
      ambBtn.className = 'sidebar-util-btn sidebar-ambient-btn focusable' + (sidebarReorderMode ? ' hidden' : '');
    }
    if (doneBtn) {
      doneBtn.className = 'sidebar-util-btn active focusable' + (sidebarReorderMode ? '' : ' hidden');
    }
    if (resetBtn) {
      resetBtn.className = 'sidebar-util-btn focusable' + (sidebarReorderMode ? '' : ' hidden');
    }

    var items = navList.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      var item = items[i];
      var tab = item.getAttribute('data-tab');
      var existing = item.querySelector('.nav-move-group');
      if (existing) { item.removeChild(existing); }
      var badge = item.querySelector('.nav-badge');
      item.className = item.className.replace(/\breorder-(picked|drop-over)\b/g, '').replace(/\s+/g, ' ').trim();

      if (sidebarReorderMode) {
        if (badge) { badge.style.display = 'none'; }
        if (sidebarPickedTab === tab) { item.className += ' reorder-picked'; }
        var grp = document.createElement('span');
        grp.className = 'nav-move-group';
        grp.innerHTML =
          '<button class="nav-move-btn focusable" data-focus-id="sbm-u-' + tab + '" data-sb-step="-1" data-sb-tab="' + tab + '" title="Move Up">&#9650;</button>' +
          '<button class="nav-move-btn focusable" data-focus-id="sbm-d-' + tab + '" data-sb-step="1" data-sb-tab="' + tab + '" title="Move Down">&#9660;</button>';
        item.appendChild(grp);

        var btns = grp.querySelectorAll('.nav-move-btn');
        for (var b = 0; b < btns.length; b++) {
          btns[b].onclick = function (e) {
            if (e && e.stopPropagation) { e.stopPropagation(); }
            stepSidebarTab(this.getAttribute('data-sb-tab'), parseInt(this.getAttribute('data-sb-step'), 10));
          };
        }

        item.onmousedown = function (e) {
          if (e && e.target && e.target.className && e.target.className.indexOf('nav-move-btn') !== -1) { return; }
          sidebarDragTab = this.getAttribute('data-tab');
          if (this.className.indexOf('reorder-picked') === -1) { this.className += ' reorder-picked'; }
        };
        item.onmouseenter = function () {
          if (!sidebarDragTab) { return; }
          var t = this.getAttribute('data-tab');
          if (t && t !== sidebarDragTab && this.className.indexOf('reorder-drop-over') === -1) {
            this.className += ' reorder-drop-over';
          }
        };
        item.onmouseleave = function () {
          this.className = this.className.replace(/\breorder-drop-over\b/g, '').replace(/\s+/g, ' ').trim();
        };
        item.onmouseup = function () {
          if (!sidebarDragTab) { return; }
          var src = sidebarDragTab;
          var dst = this.getAttribute('data-tab');
          sidebarDragTab = null;
          if (dst && dst !== src) {
            moveSidebarTab(src, dst);
          } else {
            renderSidebarReorderControls();
          }
        };
      } else {
        if (badge) { badge.style.display = ''; }
        item.onmousedown = null;
        item.onmouseenter = null;
        item.onmouseleave = null;
        item.onmouseup = null;
      }
    }

    if (prevFocus) { TVNav.focusById(prevFocus); }
  }

  function updateNavActiveClass() {
    var items = document.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      var tab = items[i].getAttribute('data-tab');
      var cls = items[i].className.replace(/\bactive\b/g, '').replace(/\s+/g, ' ').trim();
      if (tab === activeTab) { cls += ' active'; }
      items[i].className = cls;
    }
    var cwBtn = document.getElementById('clock-weather-btn');
    if (cwBtn) {
      var cwCls = cwBtn.className.replace(/\bactive\b/g, '').replace(/\s+/g, ' ').trim();
      if (activeTab === 'weather') { cwCls += ' active'; }
      cwBtn.className = cwCls;
    }
  }

  function stopPairingSession() {
    if (pairingPollTimer) {
      clearInterval(pairingPollTimer);
      pairingPollTimer = null;
    }
    if (global.WebOSAuth) {
      global.WebOSAuth.pairingStop();
    }
  }

  function stopCameraPolling() {
    cameraRefreshSeq++;
    cameraActiveWorkers = 0;
    cameraInFlightMap = {};
    if (cameraRefreshTimer) {
      clearTimeout(cameraRefreshTimer);
      cameraRefreshTimer = null;
    }
    if (cameraAgeTimer) {
      clearInterval(cameraAgeTimer);
      cameraAgeTimer = null;
    }
    if (cameraScrollDebounce) {
      clearTimeout(cameraScrollDebounce);
      cameraScrollDebounce = null;
    }
    // Immediately abort any in-flight thumbnail Image requests to free all browser sockets for fullscreen video
    for (var i = 0; i < activeThumbLoaders.length; i++) {
      var ldr = activeThumbLoaders[i];
      try {
        ldr.onload = null;
        ldr.onerror = null;
        ldr.src = '';
      } catch (e) {}
    }
    activeThumbLoaders = [];
  }

  // Zero-reflow refresh flash: alternates between two identical CSS keyframe names
  // so Chromium restarts the opacity animation on the compositor with zero layout reads.
  function flashCameraRefreshRing(idx) {
    var ring = document.getElementById('cam-ring-' + idx);
    if (!ring) { return; }
    cameraRingToggle[idx] = !cameraRingToggle[idx];
    ring.className = cameraRingToggle[idx] ? 'camera-refresh-ring flash-a' : 'camera-refresh-ring flash-b';
  }

  function startCameraGridLoop(forceImmediate) {
    stopCameraPolling();
    if (reorderMode || document.hidden || cameraEntityIds.length === 0) { return; }
    if (activeTab !== 'cameras' && activeTab !== 'home' && activeTab !== 'rooms') { return; }

    refreshVisibleCameraCache(false);
    if (forceImmediate) {
      lastUserInteractionAt = 0;
      for (var fi = 0; fi < cachedVisibleCamIndices.length; fi++) {
        var fEid = cameraEntityIds[cachedVisibleCamIndices[fi]];
        if (fEid) {
          delete cameraFailCooldown[fEid];
          delete cameraFailCount[fEid];
          cameraForceOnceMap[fEid] = true;
        }
      }
      go2rtcSnapDisabledUntil = 0;
      go2rtcConsecFailCount = 0;
    }

    var bootSeq = cameraRefreshSeq;
    if (!demoMode && config.go2rtcUrl && isSafeUrl(config.go2rtcUrl) && go2rtcKnownStreams === null) {
      ensureGo2rtcStreamCatalog(function () {
        if (bootSeq === cameraRefreshSeq && !reorderMode && !document.hidden && activeCameraIndex === -1 &&
            (activeTab === 'cameras' || activeTab === 'home' || activeTab === 'rooms')) {
          startSmartCameraScheduler();
        }
      });
    } else {
      ensureGo2rtcStreamCatalog();
      startSmartCameraScheduler();
    }
  }

  function switchTab(tab, initialFilter) {
    if (activeTab === 'settings' && tab !== 'settings') {
      stopPairingSession();
    }
    activeTab = tab;
    reorderMode = false;
    reorderPickedId = null;
    dragSourceId = null;
    dragOverId = null;
    roomReorderMode = false;
    roomPickedName = null;
    roomDragName = null;
    if (tab === 'lights') { selectedLightFilter = initialFilter || null; }
    else if (tab === 'fans') { selectedFanFilter = initialFilter || null; }
    else if (tab === 'thermostats') { selectedThermostatFilter = initialFilter || null; }
    else if (tab === 'cameras') { selectedCameraFilter = initialFilter || null; }
    else if (tab === 'media') { selectedMediaFilter = initialFilter || null; }
    else if (tab === 'security') { selectedSecurityFilter = initialFilter || null; }
    else if (tab === 'people') { selectedPeopleFilter = initialFilter || null; }
    else if (tab === 'routines') { selectedRoutineFilter = initialFilter || null; }
    stopCameraPolling();
    updateNavActiveClass();
    renderCurrentTab(false);
  }

  function isDomainRelevantToApp(entityId, st) {
    var dom = getDomain(entityId);
    if (dom === 'light' || dom === 'fan' || dom === 'switch' || dom === 'climate' ||
        dom === 'camera' || dom === 'media_player' || dom === 'cover' || dom === 'lock' ||
        dom === 'alarm_control_panel' || dom === 'scene' || dom === 'script' ||
        dom === 'vacuum' || dom === 'weather' || dom === 'person' || dom === 'device_tracker' || dom === 'sun') {
      return true;
    }
    if (dom === 'binary_sensor') {
      if (peopleSensorSet[entityId]) { return true; }
      var dc = st && st.attributes ? st.attributes.device_class : '';
      return dc === 'door' || dc === 'window' || dc === 'garage_door' || dc === 'opening';
    }
    if (dom === 'sensor' && (energyEntitySet[entityId] || climateSensorSet[entityId] || peopleSensorSet[entityId])) {
      return true;
    }
    return false;
  }

  function isDomainRelevantToActiveTab(entityId, st) {
    var dom = getDomain(entityId);
    if (activeTab === 'cameras' || activeTab === 'settings' || activeTab === 'notifications') {
      return false;
    }
    if (activeTab === 'energy') {
      return !!energyEntitySet[entityId];
    }
    if (activeTab === 'weather') {
      return dom === 'weather' || dom === 'sun' || dom === 'climate' || !!climateSensorSet[entityId];
    }
    if (activeTab === 'rooms') {
      return dom !== 'camera' && dom !== 'weather' && dom !== 'person' && dom !== 'device_tracker' && dom !== 'sun' &&
        (dom !== 'sensor' || !!climateSensorSet[entityId]);
    }
    if (activeTab === 'home') {
      return dom !== 'camera' && dom !== 'sun' && dom !== 'device_tracker' &&
        (dom !== 'sensor' || !!energyEntitySet[entityId] || !!climateSensorSet[entityId]);
    }
    if (activeTab === 'people') {
      return dom === 'person' || dom === 'device_tracker' || !!peopleSensorSet[entityId];
    }
    if (activeTab === 'lights') { return dom === 'light' || dom === 'switch'; }
    if (activeTab === 'fans') { return dom === 'fan' || dom === 'switch'; }
    if (activeTab === 'thermostats') { return dom === 'climate' || !!climateSensorSet[entityId]; }
    if (activeTab === 'media') { return dom === 'media_player'; }
    if (activeTab === 'security') { return dom === 'cover' || dom === 'lock' || dom === 'alarm_control_panel' || dom === 'binary_sensor'; }
    if (activeTab === 'routines') { return dom === 'scene' || dom === 'script'; }
    if (activeTab === 'vacuum') { return dom === 'vacuum'; }
    return false;
  }

  function handleEntityStateChange(entityId, newState, oldState) {
    // Ignore hundreds of high-frequency sensor/tracker/automation ticks that never affect our UI
    if (!isDomainRelevantToApp(entityId, newState || oldState)) {
      return;
    }
    // Ignore no-op attribute churn on cameras (e.g. token rotation) while on camera grid
    if (getDomain(entityId) === 'camera' && newState && oldState && newState.state === oldState.state) {
      return;
    }
    pendingBadgeUpdate = true;
    if (activeModalEntityId === entityId || (!reorderMode && isDomainRelevantToActiveTab(entityId, newState || oldState))) {
      pendingContentRender = true;
    }
    if (renderThrottleTimer) { return; }
    function flushPendingStateUi() {
      renderThrottleTimer = null;
      var now = new Date().getTime();
      // Yield to active remote/scroll input so background HA updates never cause stutter
      if ((now - lastUserInteractionAt) < 420 && !activeModalEntityId) {
        renderThrottleTimer = setTimeout(flushPendingStateUi, 320);
        return;
      }
      var doBadges = pendingBadgeUpdate;
      var doContent = pendingContentRender;
      pendingBadgeUpdate = false;
      pendingContentRender = false;
      if (doBadges) {
        // On Cameras tab, coalesce full 1500-entity badge sweeps to at most once per 1.5s
        if (activeTab !== 'cameras' || (now - lastSidebarBadgeAt) >= 1500) {
          lastSidebarBadgeAt = now;
          updateSidebarBadges();
        } else {
          pendingBadgeUpdate = true;
        }
      }
      if (ambientActive) { renderAmbientMode(); }
      if (activeModalEntityId) { renderDetailModal(); }
      if (doContent && initialBootDone && activeCameraIndex === -1 && !reorderMode && !document.hidden) {
        var activeTag = document.activeElement ? document.activeElement.tagName : '';
        if (activeTag !== 'INPUT' && activeTag !== 'TEXTAREA') {
          renderCurrentTab(true);
        }
      }
    }
    renderThrottleTimer = setTimeout(flushPendingStateUi, 280);
  }

  function renderCurrentTab(preserveFocus) {
    var prevFocusId = preserveFocus ? TVNav.getCurrentFocusId() : null;

    var titleEl = document.getElementById('section-title');
    var subEl = document.getElementById('section-subtitle');
    var actionsEl = document.getElementById('header-actions');
    var filterEl = document.getElementById('filter-bar');
    var bodyEl = document.getElementById('content-body');

    var mainEl = document.getElementById('main');
    if (mainEl) {
      var isAuthOk = (demoMode || config.haToken || config.refreshToken);
      if (activeTab === 'home' && isAuthOk) {
        mainEl.className = 'main is-home-cockpit';
      } else if (activeTab === 'weather' && isAuthOk) {
        mainEl.className = 'main is-weather-cockpit';
      } else if (activeTab === 'rooms' && isAuthOk) {
        mainEl.className = 'main is-rooms-split';
      } else {
        mainEl.className = 'main';
      }
    }

    actionsEl.innerHTML = '';
    filterEl.innerHTML = '';
    filterEl.className = 'filter-bar hidden';

    if (!demoMode && !config.haToken && !config.refreshToken && activeTab !== 'settings') {
      titleEl.textContent = 'Connect to Home Assistant';
      subEl.textContent = 'Sign in with a QR code on your phone, your Home Assistant account, or try Demo Mode.';
      bodyEl.innerHTML =
        '<div class="empty-state">' +
          '<div class="empty-state-title">Not Signed In Yet</div>' +
          '<div class="empty-state-desc">Open Settings to scan the QR code with your phone or sign in directly on the TV.</div>' +
          '<div style="margin-top:28px;">' +
            '<button id="goto-settings-btn" class="btn btn-primary focusable" data-focus-id="goto-settings" style="margin-right:12px;">Sign In</button>' +
            '<button id="empty-demo-btn" class="btn btn-dark focusable" data-focus-id="empty-demo">Try Demo Mode</button>' +
          '</div>' +
        '</div>';
      var goBtn = document.getElementById('goto-settings-btn');
      if (goBtn) {
        goBtn.onclick = function () {
          showConnectWizard = true;
          switchTab('settings');
        };
      }
      var demoBtn = document.getElementById('empty-demo-btn');
      if (demoBtn) {
        demoBtn.onclick = function () { enterDemoMode(); };
      }
      if (prevFocusId) { TVNav.focusById(prevFocusId); }
      return;
    }

    if (activeTab === 'home') {
      renderHomeTab(titleEl, subEl, actionsEl, bodyEl);
    } else if (activeTab === 'rooms') {
      renderRoomsTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'weather') {
      renderWeatherTab(titleEl, subEl, actionsEl, bodyEl);
    } else if (activeTab === 'lights') {
      renderLightsTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'fans') {
      renderFansTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'thermostats') {
      renderThermostatsTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'energy') {
      renderEnergyTab(titleEl, subEl, actionsEl, bodyEl);
    } else if (activeTab === 'cameras') {
      renderCamerasTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'media') {
      renderMediaTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'security') {
      renderSecurityTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'people') {
      renderPeopleTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'routines') {
      renderRoutinesTab(titleEl, subEl, actionsEl, filterEl, bodyEl);
    } else if (activeTab === 'vacuum') {
      renderVacuumTab(titleEl, subEl, actionsEl, bodyEl);
    } else if (activeTab === 'notifications') {
      renderNotificationsTab(titleEl, subEl, actionsEl, bodyEl);
    } else if (activeTab === 'settings') {
      renderSettingsTab(titleEl, subEl, actionsEl, bodyEl);
    }

    if (demoMode && activeTab !== 'settings' && !reorderMode && !roomReorderMode) {
      var exitDemoHtml = '<button id="header-exit-demo" class="btn btn-ghost focusable" data-focus-id="header-exit-demo" style="margin-left:10px;">Exit Demo</button>';
      actionsEl.innerHTML += exitDemoHtml;
      var exDemoBtn = document.getElementById('header-exit-demo');
      if (exDemoBtn) {
        exDemoBtn.onclick = function () { exitDemoMode(); };
      }
    }

    if (prevFocusId) {
      if (!TVNav.focusById(prevFocusId)) { TVNav.ensureFocus(); }
    }
  }

  /* ==================== REORDER / DRAG & DROP HELPERS ==================== */
  function getReorderOverlayHtml(entityId, category, focusPrefix) {
    if (!reorderMode) { return ''; }
    var isPicked = reorderPickedId === entityId;
    var pickLabel = isPicked ? 'Picked (Cancel)' : (reorderPickedId ? 'Place Here' : 'Move');
    return (
      '<div class="reorder-controls">' +
        '<button class="reorder-step-btn focusable" data-focus-id="' + focusPrefix + '-rml-' + escapeHtml(entityId) + '" data-reorder-step="-1" data-reorder-cat="' + category + '" data-reorder-id="' + escapeHtml(entityId) + '">&#9664;</button>' +
        '<button class="reorder-step-btn pick-btn focusable' + (isPicked ? ' is-picked' : '') + '" data-focus-id="' + focusPrefix + '-rmp-' + escapeHtml(entityId) + '" data-reorder-pick="1" data-reorder-cat="' + category + '" data-reorder-id="' + escapeHtml(entityId) + '">' + pickLabel + '</button>' +
        '<button class="reorder-step-btn focusable" data-focus-id="' + focusPrefix + '-rmr-' + escapeHtml(entityId) + '" data-reorder-step="1" data-reorder-cat="' + category + '" data-reorder-id="' + escapeHtml(entityId) + '">&#9654;</button>' +
      '</div>'
    );
  }

  function addReorderButtonsToHeader(actionsEl, category, itemCount) {
    // Only show Done / Reset buttons while actively in iPhone-style Reorder Mode (zero clutter normally!)
    if (!reorderMode || itemCount < 2) { return; }
    var html =
      '<button id="reorder-reset-btn" class="btn btn-ghost focusable" data-focus-id="reorder-reset">Reset Order</button>' +
      '<button id="reorder-toggle-btn" class="btn btn-primary focusable" data-focus-id="reorder-toggle">Done</button>';
    actionsEl.innerHTML += html;
    var toggleBtn = document.getElementById('reorder-toggle-btn');
    if (toggleBtn) {
      toggleBtn.onclick = function () {
        reorderMode = false;
        reorderPickedId = null;
        dragSourceId = null;
        dragOverId = null;
        renderCurrentTab(true);
      };
    }
    var resetBtn = document.getElementById('reorder-reset-btn');
    if (resetBtn) {
      resetBtn.onclick = function () {
        resetCategoryOrder(category);
      };
    }
  }

  function bindReorderInteractions(container, category, visibleIds) {
    if (!reorderMode) {
      if (container.id === 'content-body') { container.className = 'content-body'; }
      return;
    }
    if (container.id === 'content-body') { container.className = 'content-body reorder-active'; }

    var stepBtns = container.querySelectorAll('[data-reorder-step]');
    for (var s = 0; s < stepBtns.length; s++) {
      stepBtns[s].onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        var eid = this.getAttribute('data-reorder-id');
        var cat = this.getAttribute('data-reorder-cat') || category;
        var delta = parseInt(this.getAttribute('data-reorder-step'), 10);
        stepEntityInOrder(cat, visibleIds, eid, delta);
      };
    }

    var pickBtns = container.querySelectorAll('[data-reorder-pick]');
    for (var p = 0; p < pickBtns.length; p++) {
      pickBtns[p].onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        var eid = this.getAttribute('data-reorder-id');
        var cat = this.getAttribute('data-reorder-cat') || category;
        if (!reorderPickedId) {
          reorderPickedId = eid;
          showToast('Now click "Place Here" on any destination card');
          renderCurrentTab(true);
        } else if (reorderPickedId === eid) {
          reorderPickedId = null;
          renderCurrentTab(true);
        } else {
          moveEntityInOrder(cat, visibleIds, reorderPickedId, eid);
          showToast('Moved item');
        }
      };
    }

    // Pointer-based Drag & Drop (works reliably on LG Magic Remote Air Mouse & desktop mouse)
    var cards = container.querySelectorAll('.reorderable-card');
    for (var i = 0; i < cards.length; i++) {
      cards[i].onmousedown = function (e) {
        if (e && e.target && e.target.tagName === 'BUTTON') { return; }
        dragSourceId = this.getAttribute('data-order-id');
        dragOverId = null;
        if (this.className.indexOf('reorder-picked') === -1) {
          this.className += ' reorder-picked';
        }
      };
      cards[i].onmouseenter = function () {
        if (!dragSourceId) { return; }
        var tid = this.getAttribute('data-order-id');
        if (tid && tid !== dragSourceId) {
          dragOverId = tid;
          if (this.className.indexOf('reorder-drop-over') === -1) {
            this.className += ' reorder-drop-over';
          }
        }
      };
      cards[i].onmouseleave = function () {
        this.className = this.className.replace(/\breorder-drop-over\b/g, '').replace(/\s+/g, ' ').trim();
      };
      cards[i].onmouseup = function () {
        if (!dragSourceId) { return; }
        var src = dragSourceId;
        var dst = this.getAttribute('data-order-id') || dragOverId;
        var cat = this.getAttribute('data-order-cat') || category;
        dragSourceId = null;
        dragOverId = null;
        if (dst && dst !== src) {
          moveEntityInOrder(cat, visibleIds, src, dst);
          showToast('Reordered');
        } else {
          renderCurrentTab(true);
        }
      };
    }
  }

  /* ==================== SHARED CARD BUILDERS ==================== */
  function buildLightCardHtml(st, focusPrefix) {
    var isOn = st.state === 'on';
    var attrs = st.attributes || {};
    var briPct = isOn && attrs.brightness !== undefined && attrs.brightness !== null
      ? Math.max(1, Math.round((attrs.brightness / 255) * 100))
      : (isOn ? 100 : 0);
    var supportsDim = attrs.supported_color_modes &&
      (attrs.supported_color_modes.indexOf('brightness') !== -1 ||
       attrs.supported_color_modes.indexOf('color_temp') !== -1 ||
       attrs.supported_color_modes.indexOf('hs') !== -1 ||
       attrs.supported_color_modes.indexOf('rgb') !== -1 ||
       attrs.supported_color_modes.indexOf('xy') !== -1);
    var areaLabel = client.getAreaName(st.entity_id);

    // Real RGB color glow if the light reports a visible rgb_color while ON
    // Guard against near-black/very dim RGB values (e.g. [27,20,27]) so ON cards stay clearly lit
    var cardStyle = '';
    var iconStyle = '';
    var fillStyle = 'width:' + briPct + '%;';
    if (isOn && attrs.rgb_color && attrs.rgb_color.length === 3) {
      var r = attrs.rgb_color[0], g = attrs.rgb_color[1], b = attrs.rgb_color[2];
      var maxCh = Math.max(r, g, b);
      if (maxCh >= 75) {
        var lum = (0.299 * r + 0.587 * g + 0.114 * b);
        var iconFg = lum > 150 ? '#0f172a' : '#ffffff';
        cardStyle = ' style="border-color:rgba(' + r + ',' + g + ',' + b + ',0.5);background:linear-gradient(155deg, rgba(' + r + ',' + g + ',' + b + ',0.22) 0%, rgba(16,22,38,0.95) 75%);"';
        iconStyle = ' style="background-color:rgb(' + r + ',' + g + ',' + b + ');color:' + iconFg + ';box-shadow:0 0 22px rgba(' + r + ',' + g + ',' + b + ',0.6);"';
        fillStyle += 'background:rgb(' + r + ',' + g + ',' + b + ');';
      }
    }

    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="tile-card reorderable-card' + (isOn ? ' is-on' : '') + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '"' + cardStyle + '>' +
        getReorderOverlayHtml(st.entity_id, 'lights', focusPrefix) +
        '<button class="tile-main-btn focusable" data-focus-id="' + focusPrefix + '-' + escapeHtml(st.entity_id) + '" data-entity-id="' + escapeHtml(st.entity_id) + '" data-domain="' + getDomain(st.entity_id) + '">' +
          '<div class="tile-top">' +
            '<div class="tile-icon"' + iconStyle + '>' + getEntityIconHtml(st, isOn ? 'lightbulb-on' : 'lightbulb') + '</div>' +
            '<div class="tile-state-pill">' + (isOn ? (supportsDim ? briPct + '%' : 'ON') : 'OFF') + '</div>' +
          '</div>' +
          '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
          '<div class="tile-area">' + escapeHtml(areaLabel) + '</div>' +
        '</button>' +
        '<div class="tile-footer">' +
          '<div class="brightness-track"><div class="brightness-fill" style="' + fillStyle + '"></div></div>' +
          (supportsDim
            ? '<button class="tile-adjust-btn focusable" data-focus-id="' + focusPrefix + '-adj-' + escapeHtml(st.entity_id) + '" data-adjust-id="' + escapeHtml(st.entity_id) + '" data-adjust-type="light">Adjust</button>'
            : '') +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
      '</div>'
    );
  }

  function buildFanCardHtml(st, focusPrefix) {
    var isOn = st.state === 'on';
    var dom = getDomain(st.entity_id);
    var attrs = st.attributes || {};
    var pct = isOn && attrs.percentage !== undefined && attrs.percentage !== null
      ? attrs.percentage
      : (isOn ? 100 : 0);
    var hasSpeed = dom === 'fan' && attrs.percentage !== undefined;

    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="tile-card fan-card reorderable-card' + (isOn ? ' is-on' : '') + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'fans', focusPrefix) +
        '<button class="tile-main-btn focusable" data-focus-id="' + focusPrefix + '-' + escapeHtml(st.entity_id) + '" data-entity-id="' + escapeHtml(st.entity_id) + '" data-domain="' + dom + '">' +
          '<div class="tile-top">' +
            '<div class="tile-icon">' + getEntityIconHtml(st, 'fan') + '</div>' +
            '<div class="tile-state-pill">' + (isOn ? (hasSpeed ? pct + '%' : 'ON') : 'OFF') + '</div>' +
          '</div>' +
          '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
          '<div class="tile-area">' + escapeHtml(client.getAreaName(st.entity_id)) + '</div>' +
        '</button>' +
        '<div class="tile-footer">' +
          '<div class="brightness-track"><div class="brightness-fill" style="width:' + pct + '%;"></div></div>' +
          (hasSpeed
            ? '<button class="tile-adjust-btn focusable" data-focus-id="' + focusPrefix + '-adj-' + escapeHtml(st.entity_id) + '" data-adjust-id="' + escapeHtml(st.entity_id) + '" data-adjust-type="fan">Speed</button>'
            : '') +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
      '</div>'
    );
  }

  function buildClimateCardHtml(st, focusPrefix) {
    var attrs = st.attributes || {};
    var curTemp = attrs.current_temperature !== undefined && attrs.current_temperature !== null
      ? Math.round(attrs.current_temperature) + '\u00B0'
      : '--';
    var tInfo = getClimateTargetInfo(st);
    var targetTemp = tInfo.display;
    var targetCls = 'temp-value target' + (tInfo.kind === 'range' ? ' is-range' : '');
    var hvacAction = getEffectiveHvacAction(st, tInfo);

    var cardCls = '';
    if (st.state === 'heat') { cardCls += ' mode-heat'; }
    else if (st.state === 'cool') { cardCls += ' mode-cool'; }
    else if (st.state === 'auto' || st.state === 'heat_cool') { cardCls += ' mode-auto'; }

    if (hvacAction === 'heating') { cardCls += ' action-heating'; }
    else if (hvacAction === 'cooling') { cardCls += ' action-cooling'; }

    var badgeText = hvacAction;
    if (st.state === 'off') { badgeText = 'OFF'; }
    else if (hvacAction === 'heating') { badgeText = '\u25CF HEATING'; }
    else if (hvacAction === 'cooling') { badgeText = '\u25CF COOLING'; }
    else if (hvacAction === 'idle') { badgeText = 'IDLE \u00B7 ' + (st.state === 'heat_cool' ? 'AUTO' : st.state.toUpperCase()); }

    var hvacModes = attrs.hvac_modes || ['off', 'heat', 'cool'];
    var modeLabels = { off: 'Off', heat: 'Heat', cool: 'Cool', heat_cool: 'Heat/Cool', auto: 'Auto', dry: 'Dry', fan_only: 'Fan' };
    var modeIcons = {
      off: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M13 3h-2v10h2V3zm4.83 2.17l-1.42 1.42C17.99 7.86 19 9.81 19 12c0 3.87-3.13 7-7 7s-7-3.13-7-7c0-2.19 1.01-4.14 2.58-5.42L6.17 5.17C4.23 6.82 3 9.26 3 12c0 4.97 4.03 9 9 9s9-4.03 9-9c0-2.74-1.23-5.18-3.17-6.83z"/></svg>',
      heat: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z"/></svg>',
      cool: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M22 11h-4.17l3.24-3.24-1.41-1.42L15 11h-2V9l4.66-4.66-1.42-1.41L13 6.17V2h-2v4.17L7.76 2.93 6.34 4.34 11 9v2H9L4.34 6.34 2.93 7.76 6.17 11H2v2h4.17l-3.24 3.24 1.41 1.42L9 13h2v2l-4.66 4.66 1.42 1.41L11 17.83V22h2v-4.17l3.24 3.24 1.42-1.41L13 15v-2h2l4.66 4.66 1.41-1.42L17.83 13H22v-2z"/></svg>',
      heat_cool: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 6v3l4-4-4-4v3c-4.42 0-8 3.58-8 8 0 1.57.46 3.03 1.24 4.26L6.7 14.8c-.45-.83-.7-1.79-.7-2.8 0-3.31 2.69-6 6-6zm6.76 1.74L17.3 9.2c.44.84.7 1.79.7 2.8 0 3.31-2.69 6-6 6v-3l-4 4 4 4v-3c4.42 0 8-3.58 8-8 0-1.57-.46-3.03-1.24-4.26z"/></svg>',
      auto: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18c-4.41 0-8-3.59-8-8s3.59-8 8-8 8 3.59 8 8-3.59 8-8 8zm-1.15-13h2.3l3.35 9.5h-2.15l-.65-2.05h-3.4l-.65 2.05H7.5L10.85 7zm.05 5.75h2.2L12 9.25l-1.1 3.5z"/></svg>',
      dry: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 2c-5.33 4.55-8 8.48-8 11.8 0 4.98 3.8 8.2 8 8.2s8-3.22 8-8.2c0-3.32-2.67-7.25-8-11.8z"/></svg>',
      fan_only: '<svg viewBox="0 0 24 24" width="26" height="26" fill="currentColor"><path d="M12 11c-.55 0-1 .45-1 1s.45 1 1 1 1-.45 1-1-.45-1-1-1zm.11-8.98C9.04 2.01 7.6 4.28 8.85 6.8c.53 1.07 1.37 1.98 2.15 2.71-.91-.13-1.91-.11-2.97.32-2.52 1.02-4.8-.42-4.8 2.66 0 3.07 2.27 4.51 4.8 3.26 1.07-.53 1.98-1.37 2.71-2.15-.13.91-.11 1.91.32 2.97 1.02 2.52-.42 4.8 2.66 4.8 3.07 0 4.51-2.27 3.26-4.8-.53-1.07-1.37-1.98-2.15-2.71.91.13 1.91.11 2.97-.32 2.52-1.02 4.8.42 4.8-2.66 0-3.07-2.27-4.51-4.8-3.26-1.07.53-1.98 1.37-2.71 2.15.13-.91.11-1.91-.32-2.97-1.02-2.52.42-4.8-2.66-4.8z"/></svg>'
    };
    var modesHtml = '<div class="climate-modes">';
    for (var mIdx = 0; mIdx < hvacModes.length; mIdx++) {
      var mVal = hvacModes[mIdx];
      var mLabel = modeLabels[mVal] || mVal;
      var mContent = modeIcons[mVal] || escapeHtml(mLabel);
      var mCls = 'climate-mode-btn focusable';
      if (st.state === mVal) {
        mCls += ' mode-active';
        if (mVal === 'heat') { mCls += ' mode-active-heat'; }
        else if (mVal === 'cool') { mCls += ' mode-active-cool'; }
        else if (mVal === 'heat_cool' || mVal === 'auto') { mCls += ' mode-active-auto'; }
      }
      modesHtml += '<button class="' + mCls + '" title="' + escapeHtml(mLabel) + '" aria-label="' + escapeHtml(mLabel) + '" data-focus-id="' + focusPrefix + '-mode-' + escapeHtml(st.entity_id) + '-' + escapeHtml(mVal) + '" data-entity-id="' + escapeHtml(st.entity_id) + '" data-hvac-mode="' + escapeHtml(mVal) + '">' + mContent + '</button>';
    }
    modesHtml += '</div>';

    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="climate-card reorderable-card' + cardCls + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'thermostats', focusPrefix) +
        '<div class="climate-header">' +
          '<div class="climate-name"><span style="margin-right:10px;opacity:0.85;">' + getEntityIconHtml(st, 'thermometer') + '</span>' + escapeHtml(getFriendlyName(st)) + '</div>' +
          '<div class="climate-header-right">' +
            '<div class="climate-action-badge">' + escapeHtml(badgeText) + '</div>' +
            renderFavButton(st.entity_id, focusPrefix) +
          '</div>' +
        '</div>' +
        '<div class="climate-temps">' +
          '<div class="temp-block">' +
            '<span class="temp-label">Current</span>' +
            '<span class="temp-value">' + curTemp + '</span>' +
            (attrs.current_humidity !== undefined && attrs.current_humidity !== null
              ? '<span class="temp-sub"><i class="mdi mdi-water-percent"></i> ' + Math.round(attrs.current_humidity) + '%</span>'
              : '') +
          '</div>' +
          '<div class="temp-block target-block">' +
            '<span class="temp-label">Target</span>' +
            '<div class="target-stepper">' +
              '<button class="climate-btn focusable" title="Decrease Temperature" data-focus-id="' + focusPrefix + '-down-' + escapeHtml(st.entity_id) + '" data-clim-action="down" data-entity-id="' + escapeHtml(st.entity_id) + '">&minus;</button>' +
              '<span class="' + targetCls + '">' + targetTemp + '</span>' +
              '<button class="climate-btn focusable" title="Increase Temperature" data-focus-id="' + focusPrefix + '-up-' + escapeHtml(st.entity_id) + '" data-clim-action="up" data-entity-id="' + escapeHtml(st.entity_id) + '">+</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        modesHtml +
      '</div>'
    );
  }

  function buildCameraCardHtml(st, idx, focusPrefix) {
    var hasCached = !!(cameraThumbCache[st.entity_id] && cameraThumbCache[st.entity_id].canvas);
    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="camera-card reorderable-card' + pickedCls + '" id="cam-card-' + idx + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'cameras', focusPrefix) +
        '<button class="camera-thumb-btn focusable" data-focus-id="' + focusPrefix + '-' + escapeHtml(st.entity_id) + '" data-cam-index="' + idx + '">' +
          '<div class="camera-placeholder" id="cam-ph-' + idx + '"' + (hasCached ? ' style="display:none;"' : '') + '><i class="mdi mdi-cctv"></i><span>Loading...</span></div>' +
          '<canvas class="camera-thumb" id="cam-canvas-' + idx + '" width="' + CAM_THUMB_W + '" height="' + CAM_THUMB_H + '"' + (hasCached ? '' : ' style="visibility:hidden;"') + '></canvas>' +
          '<div class="camera-scrim">' +
            '<div class="camera-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
            '<div class="camera-status-pill" id="cam-pill-' + idx + '">' + escapeHtml(st.state) + '</div>' +
          '</div>' +
        '</button>' +
        '<div class="camera-refresh-ring" id="cam-ring-' + idx + '"></div>' +
        (reorderMode ? '' : renderFavButton(st.entity_id, focusPrefix, 'camera-fav-float')) +
      '</div>'
    );
  }

  function buildMediaCardHtml(st, focusPrefix) {
    var attrs = st.attributes || {};
    var isPlaying = st.state === 'playing';
    var isOn = st.state !== 'off' && st.state !== 'standby';
    var ep = attrs.entity_picture;
    var artUrl = null;
    if (ep && typeof ep === 'string') {
      var candidate = (ep.indexOf('http://') === 0 || ep.indexOf('https://') === 0) ? ep : (ep.indexOf('/') === 0 ? (client.haUrl + ep) : '');
      if (isSafeUrl(candidate)) { artUrl = candidate; }
    }
    var fallbackIcon = attrs.device_class === 'tv' ? 'television' : 'speaker';
    var artHtml = artUrl
      ? '<img src="' + escapeHtml(artUrl) + '" alt="" onerror="this.style.display=\'none\'">'
      : getEntityIconHtml(st, fallbackIcon);

    var nowParts = [];
    if (attrs.media_title) { nowParts.push(attrs.media_title); }
    if (attrs.media_artist) { nowParts.push(attrs.media_artist); }
    else if (attrs.app_name) { nowParts.push(attrs.app_name); }
    else if (attrs.source) { nowParts.push(attrs.source); }
    var nowText = nowParts.length > 0 ? nowParts.join(' \u00B7 ') : (st.state ? st.state.toUpperCase() : 'IDLE');

    var cachedVol = (attrs.volume_level !== undefined && attrs.volume_level !== null)
      ? attrs.volume_level
      : (mediaVolCache.hasOwnProperty(st.entity_id) ? mediaVolCache[st.entity_id] : null);
    var volPct = cachedVol !== null
      ? Math.round(cachedVol * 100) + '%'
      : '--';
    var isMuted = !!attrs.is_volume_muted;
    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';

    return (
      '<div class="media-card reorderable-card' + (isPlaying ? ' is-playing' : '') + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'media', focusPrefix) +
        '<div class="media-top">' +
          '<div class="media-art">' + artHtml + '</div>' +
          '<div class="media-info">' +
            '<div class="media-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
            '<div class="media-now">' + escapeHtml(nowText) + '</div>' +
          '</div>' +
          '<div class="tile-state-pill">' + escapeHtml(st.state) + '</div>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
        '<div class="media-controls">' +
          '<div class="media-btn-group">' +
            '<button class="media-btn focusable" title="Power" data-focus-id="' + focusPrefix + '-mpwr-' + escapeHtml(st.entity_id) + '" data-media-act="power" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-power"></i></button>' +
            '<button class="media-btn focusable" title="Previous" data-focus-id="' + focusPrefix + '-mprev-' + escapeHtml(st.entity_id) + '" data-media-act="prev" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-skip-previous"></i></button>' +
            '<button class="media-btn play-primary focusable" title="Play / Pause" data-focus-id="' + focusPrefix + '-mplay-' + escapeHtml(st.entity_id) + '" data-media-act="play_pause" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi ' + (isPlaying ? 'mdi-pause' : 'mdi-play') + '"></i></button>' +
            '<button class="media-btn focusable" title="Next" data-focus-id="' + focusPrefix + '-mnext-' + escapeHtml(st.entity_id) + '" data-media-act="next" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-skip-next"></i></button>' +
          '</div>' +
          '<div class="media-btn-group">' +
            '<button class="media-btn focusable' + (isMuted ? ' is-muted' : '') + '" title="Mute" data-focus-id="' + focusPrefix + '-mmute-' + escapeHtml(st.entity_id) + '" data-media-act="mute" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi ' + (isMuted ? 'mdi-volume-off' : 'mdi-volume-high') + '"></i></button>' +
            '<button class="media-btn focusable" title="Volume Down" data-focus-id="' + focusPrefix + '-mvdown-' + escapeHtml(st.entity_id) + '" data-media-act="vol_down" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-volume-minus"></i></button>' +
            '<span class="media-vol-label">' + (isOn ? volPct : 'OFF') + '</span>' +
            '<button class="media-btn focusable" title="Volume Up" data-focus-id="' + focusPrefix + '-mvup-' + escapeHtml(st.entity_id) + '" data-media-act="vol_up" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-volume-plus"></i></button>' +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildCoverCardHtml(st, focusPrefix) {
    var isOpen = st.state === 'open' || st.state === 'opening';
    var dc = st.attributes ? st.attributes.device_class : '';
    var fallbackIcon = dc === 'garage' ? (isOpen ? 'garage-open' : 'garage') : (isOpen ? 'window-shutter-open' : 'window-shutter');
    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="security-card reorderable-card ' + (isOpen ? 'is-open' : 'is-closed') + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'security', focusPrefix) +
        '<div class="security-top">' +
          '<div class="security-title-row">' +
            '<div class="security-icon">' + getEntityIconHtml(st, fallbackIcon) + '</div>' +
            '<div class="media-info">' +
              '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
              '<div class="tile-area">' + escapeHtml(st.state.toUpperCase()) + '</div>' +
            '</div>' +
          '</div>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
        '<div class="security-actions">' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-copen-' + escapeHtml(st.entity_id) + '" data-sec-dom="cover" data-sec-svc="open_cover" data-entity-id="' + escapeHtml(st.entity_id) + '">Open</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-cstop-' + escapeHtml(st.entity_id) + '" data-sec-dom="cover" data-sec-svc="stop_cover" data-entity-id="' + escapeHtml(st.entity_id) + '">Stop</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-cclose-' + escapeHtml(st.entity_id) + '" data-sec-dom="cover" data-sec-svc="close_cover" data-entity-id="' + escapeHtml(st.entity_id) + '">Close</button>' +
        '</div>' +
      '</div>'
    );
  }

  function buildLockCardHtml(st, focusPrefix) {
    var isUnlocked = st.state === 'unlocked';
    return (
      '<div class="security-card ' + (isUnlocked ? 'is-open' : 'is-closed') + '">' +
        '<div class="security-top">' +
          '<div class="security-title-row">' +
            '<div class="security-icon">' + getEntityIconHtml(st, isUnlocked ? 'lock-open-variant' : 'lock') + '</div>' +
            '<div class="media-info">' +
              '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
              '<div class="tile-area">' + escapeHtml(st.state.toUpperCase()) + '</div>' +
            '</div>' +
          '</div>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
        '<div class="security-actions">' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-lock-' + escapeHtml(st.entity_id) + '" data-sec-dom="lock" data-sec-svc="lock" data-entity-id="' + escapeHtml(st.entity_id) + '">Lock</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-unlock-' + escapeHtml(st.entity_id) + '" data-sec-dom="lock" data-sec-svc="unlock" data-entity-id="' + escapeHtml(st.entity_id) + '">Unlock</button>' +
        '</div>' +
      '</div>'
    );
  }

  function buildAlarmCardHtml(st, focusPrefix) {
    var isAlert = st.state === 'triggered' || st.state === 'pending';
    return (
      '<div class="security-card ' + (isAlert ? 'is-open' : 'is-closed') + '">' +
        '<div class="security-top">' +
          '<div class="security-title-row">' +
            '<div class="security-icon">' + getEntityIconHtml(st, 'shield-home') + '</div>' +
            '<div class="media-info">' +
              '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
              '<div class="tile-area">' + escapeHtml(st.state.replace(/_/g, ' ').toUpperCase()) + '</div>' +
            '</div>' +
          '</div>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
        '<div class="security-actions">' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-ahome-' + escapeHtml(st.entity_id) + '" data-sec-dom="alarm_control_panel" data-sec-svc="alarm_arm_home" data-entity-id="' + escapeHtml(st.entity_id) + '">Arm Home</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-aaway-' + escapeHtml(st.entity_id) + '" data-sec-dom="alarm_control_panel" data-sec-svc="alarm_arm_away" data-entity-id="' + escapeHtml(st.entity_id) + '">Arm Away</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-adis-' + escapeHtml(st.entity_id) + '" data-sec-dom="alarm_control_panel" data-sec-svc="alarm_disarm" data-entity-id="' + escapeHtml(st.entity_id) + '">Disarm</button>' +
        '</div>' +
      '</div>'
    );
  }

  function buildRoutineCardHtml(st, focusPrefix) {
    var dom = getDomain(st.entity_id);
    var fallbackIcon = dom === 'scene' ? 'palette' : 'script-text-play';
    var pickedCls = (reorderMode && reorderPickedId === st.entity_id) ? ' reorder-picked' : '';
    return (
      '<div class="routine-card reorderable-card' + pickedCls + '" data-order-id="' + escapeHtml(st.entity_id) + '">' +
        getReorderOverlayHtml(st.entity_id, 'routines', focusPrefix) +
        '<button class="tile-main-btn focusable" data-focus-id="' + focusPrefix + '-' + escapeHtml(st.entity_id) + '" data-routine-id="' + escapeHtml(st.entity_id) + '" data-routine-dom="' + dom + '">' +
          '<div class="tile-top">' +
            '<div class="tile-icon">' + getEntityIconHtml(st, fallbackIcon) + '</div>' +
            '<div class="tile-state-pill">' + (dom === 'scene' ? 'SCENE' : 'RUN') + '</div>' +
          '</div>' +
          '<div class="tile-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
        '</button>' +
        '<div class="tile-footer">' +
          '<span class="tile-area">' + (dom === 'scene' ? 'Tap to activate' : 'Tap to run') + '</span>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
      '</div>'
    );
  }

  function buildVacuumCardHtml(st, focusPrefix) {
    var attrs = st.attributes || {};
    var isCleaning = st.state === 'cleaning';
    var bat = attrs.battery_level !== undefined && attrs.battery_level !== null ? (Math.round(attrs.battery_level) + '%') : '--';
    var fanSpd = attrs.fan_speed || '--';
    return (
      '<div class="vacuum-card' + (isCleaning ? ' is-cleaning' : '') + '">' +
        '<div class="security-top">' +
          '<div class="security-title-row">' +
            '<div class="security-icon" style="background-color:rgba(56,189,248,0.18);color:#38bdf8;">' + getEntityIconHtml(st, 'robot-vacuum') + '</div>' +
            '<div class="media-info">' +
              '<div class="climate-name">' + escapeHtml(getFriendlyName(st)) + '</div>' +
              '<div class="tile-area">' + escapeHtml((st.state || 'unknown').toUpperCase()) + '</div>' +
            '</div>' +
          '</div>' +
          renderFavButton(st.entity_id, focusPrefix) +
        '</div>' +
        '<div class="vacuum-meta-row">' +
          '<div class="vacuum-stat"><div class="temp-label">Battery</div><div style="font-size:30px;font-weight:700;margin-top:2px;"><i class="mdi mdi-battery"></i> ' + escapeHtml(bat) + '</div></div>' +
          '<div class="vacuum-stat"><div class="temp-label">Suction</div><div style="font-size:26px;font-weight:600;color:#cbd5e1;margin-top:4px;text-transform:capitalize;">' + escapeHtml(fanSpd) + '</div></div>' +
        '</div>' +
        '<div class="security-actions">' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-vstart-' + escapeHtml(st.entity_id) + '" data-sec-dom="vacuum" data-sec-svc="start" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-play"></i> Start</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-vpause-' + escapeHtml(st.entity_id) + '" data-sec-dom="vacuum" data-sec-svc="pause" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-pause"></i> Pause</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-vloc-' + escapeHtml(st.entity_id) + '" data-sec-dom="vacuum" data-sec-svc="locate" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-map-marker"></i> Locate</button>' +
          '<button class="security-action-btn focusable" data-focus-id="' + focusPrefix + '-vdock-' + escapeHtml(st.entity_id) + '" data-sec-dom="vacuum" data-sec-svc="return_to_base" data-entity-id="' + escapeHtml(st.entity_id) + '"><i class="mdi mdi-home-import-outline"></i> Dock</button>' +
        '</div>' +
      '</div>'
    );
  }

  function bindTileAndClimateControls(container) {
    var mainBtns = container.querySelectorAll('.tile-main-btn');
    for (var m = 0; m < mainBtns.length; m++) {
      mainBtns[m].onclick = function () {
        if (reorderMode) { return; }
        var eid = this.getAttribute('data-entity-id');
        if (!eid) { return; }
        var dom = this.getAttribute('data-domain') || getDomain(eid) || 'light';
        client.callService(dom, 'toggle', { entity_id: eid }, function (err) {
          if (err) { showToast('Toggle failed: ' + (err.message || eid)); }
        });
      };
    }

    var adjBtns = container.querySelectorAll('.tile-adjust-btn');
    for (var x = 0; x < adjBtns.length; x++) {
      adjBtns[x].onclick = function () {
        if (reorderMode) { return; }
        openDetailModal(this.getAttribute('data-adjust-type') || 'light', this.getAttribute('data-adjust-id'));
      };
    }

    var climBtns = container.querySelectorAll('.climate-btn');
    for (var b = 0; b < climBtns.length; b++) {
      climBtns[b].onclick = function () {
        var eid = this.getAttribute('data-entity-id');
        var act = this.getAttribute('data-clim-action');
        var st = client.states[eid];
        if (!st) { return; }
        var attrs = st.attributes || {};
        var info = getClimateTargetInfo(st);

        if (act === 'up' || act === 'down') {
          if (info.kind === 'off' || info.kind === 'none') {
            showToast('Select Heat, Cool, or Auto to adjust temperature');
            return;
          }
          var delta = (act === 'up' ? 1 : -1) * info.step;
          if (info.kind === 'range') {
            var nextLow = Math.max(info.min, Math.min(info.max, info.low + delta));
            var nextHigh = Math.max(info.min, Math.min(info.max, info.high + delta));
            attrs.target_temp_low = nextLow;
            attrs.target_temp_high = nextHigh;
            client.callService('climate', 'set_temperature', {
              entity_id: eid,
              target_temp_low: nextLow,
              target_temp_high: nextHigh
            }, function (err) {
              if (err) { showToast('Failed to set temperature'); }
            });
            showToast(getFriendlyName(st) + ' set to ' + nextLow + '\u00B0\u2013' + nextHigh + '\u00B0');
            renderCurrentTab(true);
          } else {
            var nextTemp = Math.max(info.min, Math.min(info.max, info.value + delta));
            if (info.kind === 'heat_low') {
              attrs.target_temp_low = nextTemp;
            } else if (info.kind === 'cool_high') {
              attrs.target_temp_high = nextTemp;
              attrs.temperature = nextTemp;
            } else {
              attrs.temperature = nextTemp;
            }
            client.callService('climate', 'set_temperature', {
              entity_id: eid,
              temperature: nextTemp
            }, function (err) {
              if (err) { showToast('Failed to set temperature'); }
            });
            showToast(getFriendlyName(st) + ' set to ' + nextTemp + '\u00B0');
            renderCurrentTab(true);
          }
        }
      };
    }

    var modeBtns = container.querySelectorAll('.climate-mode-btn');
    for (var mb = 0; mb < modeBtns.length; mb++) {
      modeBtns[mb].onclick = function () {
        var eid = this.getAttribute('data-entity-id');
        var mode = this.getAttribute('data-hvac-mode');
        var st = client.states[eid];
        client.callService('climate', 'set_hvac_mode', {
          entity_id: eid,
          hvac_mode: mode
        });
        showToast((st ? getFriendlyName(st) : eid) + ' mode: ' + mode.replace('_', '/'));
      };
    }

    var camBtns = container.querySelectorAll('.camera-thumb-btn');
    for (var c = 0; c < camBtns.length; c++) {
      camBtns[c].onclick = function () {
        if (reorderMode) { return; }
        var idx = parseInt(this.getAttribute('data-cam-index'), 10);
        openCameraModal(idx);
      };
    }

    var mediaBtns = container.querySelectorAll('[data-media-act]');
    for (var mbi = 0; mbi < mediaBtns.length; mbi++) {
      mediaBtns[mbi].onclick = function () {
        if (reorderMode) { return; }
        var eid = this.getAttribute('data-entity-id');
        var act = this.getAttribute('data-media-act');
        var st = client.states[eid];
        var attrs = st ? (st.attributes || {}) : {};
        var name = st ? getFriendlyName(st) : eid;
        var feats = attrs.supported_features || 0;
        var hasVolSet = (feats & 4) !== 0;
        var hasVolStep = (feats & 1024) !== 0;
        var hasPlay = (feats & 16384) !== 0;
        var hasPause = (feats & 1) !== 0;
        var soundOut = (attrs.sound_output || '').toLowerCase();
        var useStepForExternal = hasVolStep && (soundOut.indexOf('external') !== -1 || soundOut.indexOf('optical') !== -1 || soundOut.indexOf('arc') !== -1);

        function onMediaErr(label) {
          return function (err) {
            if (err) { showToast(name + ': ' + (err.message || (label + ' failed')), 4000); }
          };
        }

        if (act === 'power') {
          var pSvc = (st && (st.state === 'off' || st.state === 'standby')) ? 'turn_on' : 'turn_off';
          if ((pSvc === 'turn_on' && (feats & 128) === 0) || (pSvc === 'turn_off' && (feats & 256) === 0)) {
            pSvc = 'toggle';
          }
          client.callService('media_player', pSvc, { entity_id: eid }, onMediaErr('Power'));
          showToast(name + ': ' + (pSvc === 'turn_on' ? 'Turning on' : (pSvc === 'turn_off' ? 'Turning off' : 'Power toggle')));
        } else if (act === 'play_pause') {
          var ppSvc = 'media_play_pause';
          if (st && st.state === 'playing' && hasPause) {
            ppSvc = 'media_pause';
          } else if ((!st || st.state !== 'playing') && hasPlay) {
            ppSvc = 'media_play';
          }
          client.callService('media_player', ppSvc, { entity_id: eid }, onMediaErr('Play/Pause'));
          showToast(name + ': ' + (ppSvc === 'media_pause' ? 'Pause' : 'Play'));
        } else if (act === 'prev') {
          client.callService('media_player', 'media_previous_track', { entity_id: eid }, onMediaErr('Previous'));
          showToast(name + ': Previous track');
        } else if (act === 'next') {
          client.callService('media_player', 'media_next_track', { entity_id: eid }, onMediaErr('Next'));
          showToast(name + ': Next track');
        } else if (act === 'mute') {
          var nextMuted = !attrs.is_volume_muted;
          client.callService('media_player', 'volume_mute', { entity_id: eid, is_volume_muted: nextMuted }, onMediaErr('Mute'));
          showToast(name + ': ' + (nextMuted ? 'Muted' : 'Unmuted'));
        } else if (act === 'vol_up' || act === 'vol_down') {
          var step = act === 'vol_up' ? 0.05 : -0.05;
          var curVol = (attrs.volume_level !== undefined && attrs.volume_level !== null)
            ? attrs.volume_level
            : (mediaVolCache.hasOwnProperty(eid) ? mediaVolCache[eid] : null);

          if (!useStepForExternal && hasVolSet && (curVol !== null || !hasVolStep)) {
            var baseVol = curVol !== null ? curVol : (act === 'vol_up' ? 0.30 : 0.30);
            var nextVol = Math.max(0, Math.min(1, Math.round((baseVol + step) * 100) / 100));
            mediaVolCache[eid] = nextVol;
            attrs.volume_level = nextVol;
            client.callService('media_player', 'volume_set', { entity_id: eid, volume_level: nextVol }, onMediaErr('Volume'));
            showToast(name + ' volume: ' + Math.round(nextVol * 100) + '%');
            renderCurrentTab(true);
          } else if (hasVolStep) {
            var vSvc = act === 'vol_up' ? 'volume_up' : 'volume_down';
            client.callService('media_player', vSvc, { entity_id: eid }, onMediaErr('Volume'));
            showToast(name + ': ' + (act === 'vol_up' ? 'Volume +' : 'Volume -'));
          } else {
            showToast(name + ' does not support volume control');
          }
        }
      };
    }

    var secBtns = container.querySelectorAll('[data-sec-svc]');
    for (var sbi = 0; sbi < secBtns.length; sbi++) {
      secBtns[sbi].onclick = function () {
        var dom = this.getAttribute('data-sec-dom');
        var svc = this.getAttribute('data-sec-svc');
        var eid = this.getAttribute('data-entity-id');
        var st = client.states[eid];
        client.callService(dom, svc, { entity_id: eid }, function (err) {
          if (err) { showToast('Action failed: ' + (err.message || svc)); }
        });
        showToast((st ? getFriendlyName(st) : eid) + ': ' + svc.replace(/_/g, ' '));
      };
    }

    var routBtns = container.querySelectorAll('[data-routine-id]');
    for (var rbi = 0; rbi < routBtns.length; rbi++) {
      routBtns[rbi].onclick = function () {
        if (reorderMode) { return; }
        var eid = this.getAttribute('data-routine-id');
        var dom = this.getAttribute('data-routine-dom');
        var st = client.states[eid];
        client.callService(dom, 'turn_on', { entity_id: eid }, function (err) {
          if (err) { showToast('Failed to run: ' + (err.message || eid)); }
        });
        showToast('Running: ' + (st ? getFriendlyName(st) : eid));
      };
    }

    // Allow clicking anywhere on the card body (outside sub-buttons) to activate the card's main button
    var tileCards = container.querySelectorAll('.tile-card, .routine-card');
    for (var tc = 0; tc < tileCards.length; tc++) {
      tileCards[tc].onclick = function (e) {
        if (reorderMode) { return; }
        var t = e && e.target;
        while (t && t !== this) {
          if (t.tagName === 'BUTTON') { return; }
          t = t.parentNode;
        }
        var mainBtn = this.querySelector('.tile-main-btn');
        if (mainBtn && mainBtn.onclick) {
          mainBtn.onclick.call(mainBtn, e);
        }
      };
    }

    bindFavButtons(container);
  }

  /* ==================== HOME COCKPIT DASHBOARD (v2.0.0) ==================== */
  function ensure24hSparklineStats(cfg, onDone) {
    if (!client || !client.connected || typeof client.get24hStats !== 'function') {
      if (onDone) { onDone(); }
      return;
    }
    var now = new Date().getTime();
    if (stats24hFetchedAt && (now - stats24hFetchedAt) < 300000) {
      if (onDone) { onDone(); }
      return;
    }
    if (stats24hFetching) {
      if (onDone) { onDone(); }
      return;
    }

    var ids = [];
    if (cfg.loadPowerId) { ids.push(cfg.loadPowerId); }
    if (cfg.solarPowerId) { ids.push(cfg.solarPowerId); }
    if (cfg.batterySocId) { ids.push(cfg.batterySocId); }
    for (var cs in climateSensorSet) {
      if (climateSensorSet.hasOwnProperty(cs)) { ids.push(cs); break; }
    }
    if (ids.length === 0) {
      if (onDone) { onDone(); }
      return;
    }

    stats24hFetching = true;
    client.get24hStats(ids, function (err, res) {
      stats24hFetching = false;
      if (!err && res) {
        stats24hCache = res;
        stats24hFetchedAt = new Date().getTime();
        if (initialBootDone && activeTab === 'home') { renderCurrentTab(true); }
      }
      if (onDone) { onDone(); }
    });
  }

  function ensureCalendarMonthEvents(onDone) {
    if (!client || !client.connected || typeof client.getCalendarEvents !== 'function') {
      if (onDone) { onDone(); }
      return;
    }
    var now = new Date();
    var mKey = now.getFullYear() + '-' + now.getMonth();
    var nowMs = now.getTime();
    if (calendarMonthCache.monthKey === mKey && calendarMonthCache.fetchedAt && (nowMs - calendarMonthCache.fetchedAt) < 900000) {
      if (onDone) { onDone(); }
      return;
    }
    if (calendarFetching) {
      if (onDone) { onDone(); }
      return;
    }

    var calIds = [];
    for (var id in client.states) {
      if (client.states.hasOwnProperty(id) && getDomain(id) === 'calendar') {
        calIds.push(id);
      }
    }
    if (calIds.length === 0) {
      if (onDone) { onDone(); }
      return;
    }

    var start = new Date(now.getFullYear(), now.getMonth(), 1);
    start.setDate(start.getDate() - 7);
    var end = new Date(now.getFullYear(), now.getMonth() + 1, 14);

    calendarFetching = true;
    client.getCalendarEvents(calIds, start.toISOString(), end.toISOString(), function (err, resp) {
      calendarFetching = false;
      if (!err && resp) {
        var byDate = {};
        var upcoming = [];
        var allRaw = [];
        var todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
        for (var cid in resp) {
          if (!resp.hasOwnProperty(cid) || !resp[cid] || !resp[cid].events) { continue; }
          var evs = resp[cid].events;
          var calState = client && client.states ? client.states[cid] : null;
          var calName = calState ? getFriendlyName(calState) : cid.replace(/^calendar\./, '').replace(/_/g, ' ');
          var kind = /birthday/i.test(cid) ? 'birthday' : (/holiday/i.test(cid) ? 'holiday' : 'family');
          for (var i = 0; i < evs.length; i++) {
            var ev = evs[i];
            if (!ev || !ev.start) { continue; }
            var startRaw = String(ev.start);
            var dk = startRaw.slice(0, 10);
            if (!byDate[dk]) { byDate[dk] = { birthday: false, holiday: false, family: false, titles: [] }; }
            byDate[dk][kind] = true;
            if (ev.summary && byDate[dk].titles.indexOf(ev.summary) === -1) {
              byDate[dk].titles.push(ev.summary);
            }
            var parts = dk.split('-');
            if (parts.length === 3) {
              var evMs = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10)).getTime();
              if (!isNaN(evMs)) {
                var timeLbl = startRaw.length > 10 ? formatShortTime(startRaw) : 'All Day';
                var evObj = { ms: evMs, dk: dk, summary: ev.summary || 'Event', kind: kind, calName: calName, timeLbl: timeLbl };
                allRaw.push(evObj);
                if (evMs >= todayMidnight) {
                  upcoming.push(evObj);
                }
              }
            }
          }
        }
        upcoming.sort(function (a, b) { return a.ms - b.ms; });
        allRaw.sort(function (a, b) { return a.ms - b.ms; });
        var dedup = [];
        var seen = {};
        for (var u = 0; u < upcoming.length; u++) {
          var uk = upcoming[u].dk + '|' + upcoming[u].summary;
          if (!seen[uk]) { seen[uk] = true; dedup.push(upcoming[u]); }
        }
        var dedupAll = [];
        var seenAll = {};
        for (var a = 0; a < allRaw.length; a++) {
          var ak = allRaw[a].dk + '|' + allRaw[a].summary;
          if (!seenAll[ak]) { seenAll[ak] = true; dedupAll.push(allRaw[a]); }
        }
        calendarMonthCache = { monthKey: mKey, byDate: byDate, upcoming: dedup, allEvents: dedupAll, fetchedAt: new Date().getTime() };
        if (initialBootDone) {
          if (ambientActive) { renderAmbientMode(); }
          else if (activeTab === 'home') { renderCurrentTab(true); }
        }
      }
      if (onDone) { onDone(); }
    });
  }

  function extractSeriesValues(entityId, fallbackVal) {
    var arr = entityId ? stats24hCache[entityId] : null;
    var vals = [];
    if (arr && arr.length > 1) {
      for (var i = 0; i < arr.length; i++) {
        var v = arr[i].mean !== undefined && arr[i].mean !== null ? arr[i].mean : arr[i].state;
        if (v !== undefined && v !== null && !isNaN(parseFloat(v))) {
          vals.push(parseFloat(v));
        }
      }
    }
    if (vals.length < 2) {
      var fv = (fallbackVal !== null && fallbackVal !== undefined && !isNaN(fallbackVal)) ? fallbackVal : 0;
      vals = [fv, fv, fv, fv];
    }
    return vals;
  }

  function buildSparklineSvg(values, color, gradId, forceZeroBase) {
    var w = 260;
    var h = 50;
    var padTop = 6;
    var padBot = 4;
    var minV = values[0];
    var maxV = values[0];
    for (var i = 1; i < values.length; i++) {
      if (values[i] < minV) { minV = values[i]; }
      if (values[i] > maxV) { maxV = values[i]; }
    }
    if (forceZeroBase && minV > 0) { minV = 0; }
    var flat = (maxV - minV) < 0.01;
    var span = flat ? 1 : (maxV - minV);

    var pts = [];
    var stepX = values.length > 1 ? (w / (values.length - 1)) : w;
    for (var k = 0; k < values.length; k++) {
      var x = k * stepX;
      var y = flat ? (h * 0.45) : (padTop + (1 - ((values[k] - minV) / span)) * (h - padTop - padBot));
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));
    }
    var linePath = 'M ' + pts.join(' L ');
    var areaPath = linePath + ' L ' + w + ',' + h + ' L 0,' + h + ' Z';

    return (
      '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="50" preserveAspectRatio="none">' +
        '<defs>' +
          '<linearGradient id="' + gradId + '" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0%" stop-color="' + color + '" stop-opacity="0.34"/>' +
            '<stop offset="100%" stop-color="' + color + '" stop-opacity="0.01"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<path d="' + areaPath + '" fill="url(#' + gradId + ')"/>' +
        '<path d="' + linePath + '" fill="none" stroke="' + color + '" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/>' +
      '</svg>'
    );
  }

  function formatShortMonthDay(now) {
    var sm = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return sm[now.getMonth()] + ' ' + now.getDate();
  }

  function formatSignedKwhInt(v) {
    var r = Math.round(v);
    var sign = r > 0 ? '+' : (r < 0 ? '-' : '');
    var absStr = String(Math.abs(r)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return sign + absStr;
  }

  function getYearCurveColor(idx, isCurrent) {
    if (isCurrent) { return '#38bdf8'; }
    var palette = ['#fb923c', '#4ade80', '#fb7185', '#a78bfa', '#2dd4bf', '#facc15'];
    return palette[idx % palette.length];
  }

  function computeYtdRank(curves) {
    if (!curves || curves.length === 0) { return null; }
    var cur = null;
    for (var i = 0; i < curves.length; i++) {
      if (curves[i].isCurrent) { cur = curves[i]; break; }
    }
    if (!cur) { return null; }
    var better = 0;
    for (var j = 0; j < curves.length; j++) {
      if (!curves[j].isCurrent && curves[j].ytdNet > cur.ytdNet + 0.5) {
        better++;
      }
    }
    return { rank: better + 1, total: curves.length, cur: cur };
  }

  function buildYearlyNetComparisonSvg(curves, now, opts) {
    opts = opts || {};
    if (!curves || curves.length === 0) { return ''; }
    var W = opts.width || 1180;
    var H = opts.height || 276;
    var uid = opts.uid || 'yrNet';

    var padL = 62;
    var padR = 114;
    var padT = 20;
    var padB = 30;
    var plotW = W - padL - padR;
    var plotH = H - padT - padB;

    var minV = 0;
    var maxV = 0;
    for (var i = 0; i < curves.length; i++) {
      var pts = curves[i].points;
      for (var j = 0; j < pts.length; j++) {
        if (pts[j].cumNet < minV) { minV = pts[j].cumNet; }
        if (pts[j].cumNet > maxV) { maxV = pts[j].cumNet; }
      }
    }
    var rawSpan = Math.max(500, maxV - minV);
    maxV += rawSpan * 0.12;
    minV -= (minV < 0 ? rawSpan * 0.12 : rawSpan * 0.06);
    var span = Math.max(1, maxV - minV);

    // X-axis spans 0 (Jan 1) -> 12 (Dec 31) so every year starts at (0, 0) and Dec 14 sits at exact fractional day
    function mapX(mVal) {
      return padL + (mVal / 12) * plotW;
    }
    function mapY(val) {
      return padT + ((maxV - val) / span) * plotH;
    }

    var yZero = mapY(0);
    var gridHtml = '';

    // Soft shaded Export (above 0) & Import (below 0) zones
    var expH = Math.max(0, yZero - padT);
    var impH = Math.max(0, (padT + plotH) - yZero);
    if (expH > 2) {
      gridHtml += '<rect x="' + padL + '" y="' + padT + '" width="' + plotW + '" height="' + expH.toFixed(1) + '" fill="rgba(34,197,94,0.04)"/>';
    }
    if (impH > 2) {
      gridHtml += '<rect x="' + padL + '" y="' + yZero.toFixed(1) + '" width="' + plotW + '" height="' + impH.toFixed(1) + '" fill="rgba(251,113,133,0.04)"/>';
    }

    // Horizontal kWh gridlines
    var step = 1000;
    if (span <= 1600) { step = 250; }
    else if (span <= 3500) { step = 500; }
    else if (span > 8000) { step = 2000; }

    var startTick = Math.ceil(minV / step) * step;
    for (var tv = startTick; tv <= maxV; tv += step) {
      if (tv === 0) { continue; }
      var ty = mapY(tv);
      if (ty < padT + 4 || ty > padT + plotH - 4) { continue; }
      gridHtml +=
        '<line x1="' + padL + '" y1="' + ty.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + ty.toFixed(1) + '" stroke="rgba(148,163,184,0.11)" stroke-width="1"/>' +
        '<text x="' + (padL - 9) + '" y="' + (ty + 4).toFixed(1) + '" text-anchor="end" fill="#64748b" font-size="11.5" font-weight="600">' + escapeHtml(formatSignedKwhInt(tv)) + '</text>';
    }

    // Zero break-even line
    gridHtml +=
      '<line x1="' + padL + '" y1="' + yZero.toFixed(1) + '" x2="' + (W - padR) + '" y2="' + yZero.toFixed(1) + '" stroke="rgba(226,232,240,0.42)" stroke-width="1.5" stroke-dasharray="5 4"/>' +
      '<text x="' + (padL - 9) + '" y="' + (yZero + 4).toFixed(1) + '" text-anchor="end" fill="#e2e8f0" font-size="12" font-weight="700">0</text>';

    // Month vertical guides & X-axis labels
    var mNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var curMonth = now.getMonth();
    var daysInCurM = new Date(now.getFullYear(), curMonth + 1, 0).getDate();
    var todayXVal = curMonth + (now.getDate() / daysInCurM);
    var todayX = mapX(todayXVal);

    for (var m = 0; m < 12; m++) {
      var mx = mapX(m + 0.5);
      var mEdge = mapX(m + 1);
      gridHtml +=
        '<line x1="' + mEdge.toFixed(1) + '" y1="' + padT + '" x2="' + mEdge.toFixed(1) + '" y2="' + (padT + plotH) + '" stroke="rgba(148,163,184,0.06)" stroke-width="1"/>' +
        '<text x="' + mx.toFixed(1) + '" y="' + (H - 7) + '" text-anchor="middle" fill="' + (m === curMonth ? '#7dd3fc' : '#94a3b8') + '" font-size="12" font-weight="' + (m === curMonth ? '800' : '600') + '">' + mNames[m] + '</text>';
    }

    // Vertical "As of Dec 14" today reference line
    gridHtml +=
      '<line x1="' + todayX.toFixed(1) + '" y1="' + padT + '" x2="' + todayX.toFixed(1) + '" y2="' + (padT + plotH) + '" stroke="rgba(56,189,248,0.45)" stroke-width="1.5" stroke-dasharray="3 3"/>' +
      '<text x="' + Math.min(W - padR - 4, todayX).toFixed(1) + '" y="' + (padT - 5) + '" text-anchor="middle" fill="#7dd3fc" font-size="11" font-weight="700">' + escapeHtml(formatShortMonthDay(now)) + '</text>';

    // Assign colors (past years first so current year draws cleanly ON TOP!)
    var drawOrder = [];
    var pastIdx = 0;
    for (var ci = 0; ci < curves.length; ci++) {
      var c = curves[ci];
      var col = c.isCurrent ? getYearCurveColor(0, true) : getYearCurveColor(pastIdx++, false);
      drawOrder.push({ curve: c, color: col });
    }
    drawOrder.reverse();

    var linesHtml = '';
    var endLabels = [];

    for (var d = 0; d < drawOrder.length; d++) {
      var item = drawOrder[d];
      var cv = item.curve;
      var col = item.color;
      var pList = cv.points;
      if (!pList || pList.length === 0) { continue; }

      var polyPts = '';
      var areaPath = '';
      for (var pi = 0; pi < pList.length; pi++) {
        var px = mapX(pList[pi].x);
        var py = mapY(pList[pi].cumNet);
        polyPts += (pi === 0 ? '' : ' ') + px.toFixed(1) + ',' + py.toFixed(1);
        if (cv.isCurrent) {
          if (pi === 0) {
            areaPath = 'M ' + px.toFixed(1) + ' ' + yZero.toFixed(1) + ' L ' + px.toFixed(1) + ' ' + py.toFixed(1);
          } else {
            areaPath += ' L ' + px.toFixed(1) + ' ' + py.toFixed(1);
          }
        }
      }

      var lastPt = pList[pList.length - 1];
      var lx = mapX(lastPt.x);
      var ly = mapY(lastPt.cumNet);
      var ytdY = mapY(cv.ytdNet);

      if (cv.isCurrent) {
        areaPath += ' L ' + lx.toFixed(1) + ' ' + yZero.toFixed(1) + ' Z';
        linesHtml += '<path d="' + areaPath + '" fill="url(#' + uid + 'CurFill)"/>';
        linesHtml += '<polyline points="' + polyPts + '" fill="none" stroke="' + col + '" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"/>';
        for (var cd = 1; cd < pList.length - 1; cd++) {
          linesHtml += '<circle cx="' + mapX(pList[cd].x).toFixed(1) + '" cy="' + mapY(pList[cd].cumNet).toFixed(1) + '" r="3" fill="' + col + '" stroke="#0b1222" stroke-width="1.2"/>';
        }
        linesHtml +=
          '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="10.5" fill="rgba(56,189,248,0.28)"/>' +
          '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="5.5" fill="' + col + '" stroke="#ffffff" stroke-width="2.2"/>';
      } else {
        linesHtml += '<polyline points="' + polyPts + '" fill="none" stroke="' + col + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.80"/>';
        // Subtle marker on the exact "As of Dec 14" date for each past year
        linesHtml += '<circle cx="' + todayX.toFixed(1) + '" cy="' + ytdY.toFixed(1) + '" r="3.4" fill="' + col + '" stroke="#0b1222" stroke-width="1.2"/>';
        linesHtml += '<circle cx="' + lx.toFixed(1) + '" cy="' + ly.toFixed(1) + '" r="3" fill="' + col + '" opacity="0.85"/>';
      }

      endLabels.push({
        year: cv.year,
        isCurrent: cv.isCurrent,
        finalNet: lastPt.cumNet,
        color: col,
        x: lx,
        y: ly,
        drawY: ly
      });
    }

    // Resolve vertical overlaps on right-margin end labels
    endLabels.sort(function (a, b) { return a.y - b.y; });
    var minGap = 17;
    for (var li = 1; li < endLabels.length; li++) {
      if (endLabels[li].drawY - endLabels[li - 1].drawY < minGap) {
        endLabels[li].drawY = endLabels[li - 1].drawY + minGap;
      }
    }
    var maxLblY = padT + plotH + 2;
    if (endLabels.length > 0 && endLabels[endLabels.length - 1].drawY > maxLblY) {
      var shift = endLabels[endLabels.length - 1].drawY - maxLblY;
      for (var ls = 0; ls < endLabels.length; ls++) { endLabels[ls].drawY -= shift; }
      for (var ls2 = 1; ls2 < endLabels.length; ls2++) {
        if (endLabels[ls2].drawY - endLabels[ls2 - 1].drawY < minGap) {
          endLabels[ls2].drawY = endLabels[ls2 - 1].drawY + minGap;
        }
      }
    }

    var labelsHtml = '';
    var labelX = W - padR + 10;
    for (var lb = 0; lb < endLabels.length; lb++) {
      var el = endLabels[lb];
      var lblTxt = el.year + '  ' + formatSignedKwhInt(el.finalNet);
      if (Math.abs(el.drawY - el.y) > 4 || (labelX - el.x) > 16) {
        labelsHtml += '<line x1="' + (el.x + 6).toFixed(1) + '" y1="' + el.y.toFixed(1) + '" x2="' + (labelX - 3).toFixed(1) + '" y2="' + el.drawY.toFixed(1) + '" stroke="' + el.color + '" stroke-width="1" opacity="0.45"/>';
      }
      labelsHtml +=
        '<text x="' + labelX.toFixed(1) + '" y="' + (el.drawY + 4).toFixed(1) + '" text-anchor="start" fill="' + (el.isCurrent ? '#ffffff' : el.color) + '" font-size="' + (el.isCurrent ? '13' : '11.5') + '" font-weight="' + (el.isCurrent ? '800' : '700') + '">' + escapeHtml(lblTxt) + '</text>';
    }

    return (
      '<svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" height="' + H + '" preserveAspectRatio="xMidYMid meet">' +
        '<defs>' +
          '<linearGradient id="' + uid + 'CurFill" x1="0" y1="0" x2="0" y2="1">' +
            '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.22"/>' +
            '<stop offset="100%" stop-color="#38bdf8" stop-opacity="0.02"/>' +
          '</linearGradient>' +
        '</defs>' +
        gridHtml +
        linesHtml +
        labelsHtml +
      '</svg>'
    );
  }

  function buildYearlyNetPanelHtml(now, compact) {
    var curves = yearlyNetCurvesCache || [];
    if (curves.length < 2) { return ''; }

    var rk = computeYtdRank(curves);
    var curNet = rk ? rk.cur.ytdNet : null;
    var rankTxt = rk ? ('#' + rk.rank + ' of ' + rk.total + ' yrs') : (curves.length + ' Years');
    var badgeTxt = curNet !== null
      ? (now.getFullYear() + ' YTD: ' + formatSignedKwhInt(curNet) + ' kWh \u00B7 ' + rankTxt)
      : rankTxt;

    var legHtml = '<div class="eyoy-yr-legend">';
    var pastIdx = 0;
    for (var j = 0; j < curves.length; j++) {
      var cv = curves[j];
      var col = cv.isCurrent ? getYearCurveColor(0, true) : getYearCurveColor(pastIdx++, false);
      legHtml +=
        '<div class="eyoy-legend-pill' + (cv.isCurrent ? ' is-current' : '') + '">' +
          '<span class="eyoy-leg-swatch" style="background-color:' + col + ';"></span>' +
          '<span class="eyoy-leg-yr">' + cv.year + '</span>' +
          '<strong class="eyoy-leg-val ' + (cv.ytdNet >= 0 ? 'is-export' : 'is-import') + '">' + escapeHtml(formatSignedKwhInt(cv.ytdNet)) + ' kWh</strong>' +
        '</div>';
    }
    legHtml += '<div class="eyoy-leg-note">Totals as of ' + escapeHtml(formatShortMonthDay(now)) + '</div></div>';

    return (
      '<div class="energy-panel energy-yearly-panel' + (compact ? ' is-compact' : '') + '">' +
        '<div class="energy-panel-head" style="margin-bottom:' + (compact ? '8px' : '12px') + ';">' +
          '<div class="energy-panel-title"><i class="mdi mdi-chart-line" style="color:#38bdf8;margin-right:8px;"></i>Full-Year Cumulative Net Grid (Jan \u2013 Dec)</div>' +
          '<div class="energy-panel-badge' + (curNet !== null && curNet < 0 ? ' is-imp' : '') + '">' + escapeHtml(badgeTxt) + '</div>' +
        '</div>' +
        legHtml +
        '<div class="eyoy-chart-box">' +
          buildYearlyNetComparisonSvg(curves, now, {
            width: compact ? 840 : 1380,
            height: compact ? 350 : 290,
            uid: compact ? 'ambYrNet' : 'engYrNet'
          }) +
        '</div>' +
      '</div>'
    );
  }

  function buildHomePastYearsCardHtml(eSnap, now) {
    var curves = yearlyNetCurvesCache || [];
    if (curves.length === 0) { return ''; }

    var rk = computeYtdRank(curves);
    var badgeTxt = curves.length + '-Yr YTD';
    var badgeCls = '';
    if (rk) {
      badgeTxt = rk.rank === 1 ? ('Best of ' + rk.total + ' yrs') : ('#' + rk.rank + ' of ' + rk.total + ' yrs');
      badgeCls = rk.cur.ytdNet >= 0 ? '' : ' high';
    }

    var maxAbs = 250;
    var limit = Math.min(6, curves.length);
    for (var i = 0; i < limit; i++) {
      if (Math.abs(curves[i].ytdNet) > maxAbs) { maxAbs = Math.abs(curves[i].ytdNet); }
    }

    var listHtml = '<div class="ckpi-yoy-list">';
    for (var r = 0; r < limit; r++) {
      var row = curves[r];
      var isExp = row.ytdNet > 0.5;
      var isImp = row.ytdNet < -0.5;
      var pct = Math.min(100, Math.max(6, Math.round((Math.abs(row.ytdNet) / maxAbs) * 100)));
      var netStr = formatSignedKwhInt(row.ytdNet) + ' kWh';
      var cls = isExp ? 'is-export' : (isImp ? 'is-import' : '');
      listHtml +=
        '<div class="ckpi-yoy-row' + (row.isCurrent ? ' is-today' : '') + '">' +
          '<span class="ckpi-yoy-yr">' + row.year + '</span>' +
          '<div class="ckpi-yoy-bar">' +
            '<div class="ckpi-yoy-half left">' + (isImp ? '<div class="ckpi-yoy-fill imp" style="width:' + pct + '%;"></div>' : '') + '</div>' +
            '<div class="ckpi-yoy-zero"></div>' +
            '<div class="ckpi-yoy-half right">' + (isExp ? '<div class="ckpi-yoy-fill exp" style="width:' + pct + '%;"></div>' : '') + '</div>' +
          '</div>' +
          '<span class="ckpi-yoy-net-wide ' + cls + '">' + escapeHtml(netStr) + '</span>' +
        '</div>';
    }
    listHtml += '</div>';

    return (
      '<div class="cockpit-kpi-card is-yoy focusable" data-focus-id="ckpi-yoy" data-jump="energy">' +
        '<div class="ckpi-gauge-head">' +
          '<div class="cockpit-kpi-label">YTD Net \u00B7 ' + escapeHtml(formatShortMonthDay(now)) + '</div>' +
          '<div class="cockpit-kpi-badge' + badgeCls + '">' + escapeHtml(badgeTxt) + '</div>' +
        '</div>' +
        listHtml +
      '</div>'
    );
  }

  function buildEnergyPastYearsSectionHtml(snap, now, compact) {
    var curves = yearlyNetCurvesCache || [];
    if (curves.length === 0) { return ''; }

    var fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var dateLbl = fullMonths[now.getMonth()] + ' ' + now.getDate();

    var maxAbs = 250;
    var sumPast = 0;
    var pastCnt = 0;
    for (var m = 0; m < curves.length; m++) {
      if (Math.abs(curves[m].ytdNet) > maxAbs) { maxAbs = Math.abs(curves[m].ytdNet); }
      if (!curves[m].isCurrent) {
        sumPast += curves[m].ytdNet;
        pastCnt++;
      }
    }
    var avgPast = pastCnt > 0 ? (sumPast / pastCnt) : 0;

    var rowsHtml = '';
    for (var r = 0; r < curves.length; r++) {
      var item = curves[r];
      var isExp = item.ytdNet > 0.5;
      var isImp = item.ytdNet < -0.5;
      var pct = Math.min(100, Math.max(5, Math.round((Math.abs(item.ytdNet) / maxAbs) * 100)));
      var netCls = isExp ? 'is-export' : (isImp ? 'is-import' : '');
      var netStr = formatSignedKwhInt(item.ytdNet) + ' kWh';
      var endStr = item.isCurrent ? 'In Progress' : (formatSignedKwhInt(item.finalNet) + ' kWh');
      var endCls = item.isCurrent ? '' : (item.finalNet >= 0 ? 'is-export' : 'is-import');
      rowsHtml +=
        '<div class="eyoy-row' + (item.isCurrent ? ' is-today' : '') + '">' +
          '<div class="eyoy-yr">' +
            '<span>' + item.year + '</span>' +
            (item.isCurrent ? '<span class="eyoy-today-tag">YTD</span>' : '') +
          '</div>' +
          '<div class="eyoy-metric exp"><i class="mdi mdi-arrow-up"></i>' + escapeHtml(formatSignedKwhInt(item.ytdExp).replace(/^\+/, '')) + ' kWh</div>' +
          '<div class="eyoy-metric imp"><i class="mdi mdi-arrow-down"></i>' + escapeHtml(formatSignedKwhInt(item.ytdImp).replace(/^\+/, '')) + ' kWh</div>' +
          '<div class="eyoy-bar-wrap">' +
            '<div class="ckpi-yoy-half left">' + (isImp ? '<div class="ckpi-yoy-fill imp" style="width:' + pct + '%;"></div>' : '') + '</div>' +
            '<div class="ckpi-yoy-zero"></div>' +
            '<div class="ckpi-yoy-half right">' + (isExp ? '<div class="ckpi-yoy-fill exp" style="width:' + pct + '%;"></div>' : '') + '</div>' +
          '</div>' +
          '<div class="eyoy-net ' + netCls + '">' + escapeHtml(netStr) + '</div>' +
          '<div class="eyoy-yearend ' + endCls + '">' + escapeHtml(endStr) + '</div>' +
        '</div>';
    }

    var badgeText = pastCnt > 0 ? (pastCnt + '-Yr Avg as of ' + formatShortMonthDay(now) + ': ' + formatSignedKwhInt(avgPast) + ' kWh') : '';
    return (
      '<div class="energy-panel energy-yoy-panel' + (compact ? ' is-compact' : '') + '">' +
        '<div class="energy-panel-head">' +
          '<div class="energy-panel-title"><i class="mdi mdi-history" style="color:#38bdf8;margin-right:8px;"></i>Net Grid Standing as of ' + escapeHtml(dateLbl) + ' (Jan 1 \u2013 ' + escapeHtml(formatShortMonthDay(now)) + ')</div>' +
          (badgeText ? '<div class="energy-panel-badge">' + escapeHtml(badgeText) + '</div>' : '') +
        '</div>' +
        '<div class="eyoy-head-row">' +
          '<div class="eyoy-yr">Year</div>' +
          '<div class="eyoy-metric">YTD Export</div>' +
          '<div class="eyoy-metric">YTD Import</div>' +
          '<div class="eyoy-bar-wrap eyoy-bar-legend"><span>\u2190 Net Import</span><span>Net Export \u2192</span></div>' +
          '<div class="eyoy-net" style="color:#94a3b8;">As of ' + escapeHtml(formatShortMonthDay(now)) + '</div>' +
          '<div class="eyoy-yearend" style="color:#64748b;">Full Year</div>' +
        '</div>' +
        '<div class="eyoy-list">' + rowsHtml + '</div>' +
      '</div>'
    );
  }

  function buildNetGridGaugeCardHtml(eSnap, wideMode) {
    var hasDay = eSnap.gridInKwh !== null || eSnap.gridOutKwh !== null;
    var imp = hasDay ? (eSnap.gridInKwh || 0) : (eSnap.gridKw !== null && eSnap.gridKw > 0 ? eSnap.gridKw : 0);
    var exp = hasDay ? (eSnap.gridOutKwh || 0) : (eSnap.gridKw !== null && eSnap.gridKw < 0 ? -eSnap.gridKw : 0);
    var unit = hasDay ? 'kWh' : 'kW';
    var titleTxt = hasDay ? 'Net Grid (Today)' : 'Net Grid (Live)';

    // Positive = net exported (right, green); Negative = net imported (left, coral/blue)
    var net = exp - imp;
    var maxScale = 20;
    if (hasDay) {
      var refMag = Math.max(Math.abs(net) * 1.15, Math.max(exp, imp) * 0.85, 10);
      var scales = [10, 20, 30, 40, 50, 60, 80, 100, 120, 150, 200];
      maxScale = scales[scales.length - 1];
      for (var si = 0; si < scales.length; si++) {
        if (scales[si] >= refMag) { maxScale = scales[si]; break; }
      }
    } else {
      var kwMag = Math.max(Math.abs(net) * 1.15, 4);
      var kwScales = [4, 6, 8, 10, 12, 16, 20];
      maxScale = kwScales[kwScales.length - 1];
      for (var ki = 0; ki < kwScales.length; ki++) {
        if (kwScales[ki] >= kwMag) { maxScale = kwScales[ki]; break; }
      }
    }
    var ratio = net / maxScale;
    if (ratio < -0.97) { ratio = -0.97; }
    if (ratio > 0.97) { ratio = 0.97; }

    var isExp = net > 0.05;
    var isImp = net < -0.05;
    var badgeTxt = isExp ? 'Net Exported' : (isImp ? 'Net Imported' : 'Balanced');
    var badgeCls = isExp ? '' : (isImp ? ' high' : ' warn');
    var activeColor = isExp ? '#22c55e' : (isImp ? '#fb7185' : '#38bdf8');
    var glowRgba = isExp ? 'rgba(34,197,94,0.20)' : (isImp ? 'rgba(251,113,133,0.20)' : 'rgba(56,189,248,0.18)');
    var netCls = isExp ? ' is-export' : (isImp ? ' is-import' : '');
    var netAbs = Math.abs(net);
    var netStr = (isExp ? '+' : (isImp ? '-' : '')) + netAbs.toFixed(1) + ' ' + unit;
    var splitStr = '\u2191 ' + exp.toFixed(1) + ' \u00B7 \u2193 ' + imp.toFixed(1) + ' ' + unit;

    // Semi-circular analog dial SVG with outer calibrated scale numerals (-max, -half, 0, +half, +max)
    var uid = wideMode ? 'ngW' : 'ngH';
    var cx = wideMode ? 170 : 120;
    var cy = wideMode ? 148 : 104;
    var r = wideMode ? 94 : 64;
    var sw = wideMode ? 15 : 11;
    var rad = (1 - ratio) * (Math.PI / 2);

    function pt(radius, angleRad) {
      return {
        x: cx + Math.cos(angleRad) * radius,
        y: cy - Math.sin(angleRad) * radius
      };
    }

    var pLeft = pt(r, Math.PI);
    var pTop = pt(r, Math.PI / 2);
    var pRight = pt(r, 0);
    var pCur = pt(r, rad);

    var activeArc = '';
    if (Math.abs(ratio) > 0.02) {
      var sweepFlag = ratio > 0 ? 1 : 0;
      activeArc =
        '<path d="M ' + pTop.x.toFixed(1) + ' ' + pTop.y.toFixed(1) +
        ' A ' + r + ' ' + r + ' 0 0 ' + sweepFlag + ' ' + pCur.x.toFixed(1) + ' ' + pCur.y.toFixed(1) +
        '" fill="none" stroke="' + glowRgba + '" stroke-width="' + (sw + 10) + '" stroke-linecap="round"/>' +
        '<path d="M ' + pTop.x.toFixed(1) + ' ' + pTop.y.toFixed(1) +
        ' A ' + r + ' ' + r + ' 0 0 ' + sweepFlag + ' ' + pCur.x.toFixed(1) + ' ' + pCur.y.toFixed(1) +
        '" fill="none" stroke="' + activeColor + '" stroke-width="' + sw + '" stroke-linecap="round"/>';
    }

    var ticksHtml = '';
    for (var deg = 0; deg <= 180; deg += 15) {
      var aRad = (deg * Math.PI) / 180;
      var isMajor = (deg % 45 === 0);
      var isCenter = (deg === 90);
      var rIn = isCenter ? (r - (wideMode ? 21 : 15)) : (isMajor ? (r - (wideMode ? 18 : 13)) : (r - (wideMode ? 13 : 10)));
      var rOut = r - (wideMode ? 8.5 : 6.5);
      var t1 = pt(rIn, aRad);
      var t2 = pt(rOut, aRad);
      var tCol = isCenter ? '#ffffff' : (isMajor ? 'rgba(226,232,240,0.82)' : 'rgba(148,163,184,0.36)');
      var tW = isCenter ? (wideMode ? '2.8' : '2.2') : (isMajor ? (wideMode ? '2.1' : '1.6') : '1.1');
      ticksHtml += '<line x1="' + t1.x.toFixed(1) + '" y1="' + t1.y.toFixed(1) + '" x2="' + t2.x.toFixed(1) + '" y2="' + t2.y.toFixed(1) + '" stroke="' + tCol + '" stroke-width="' + tW + '" stroke-linecap="round"/>';
    }

    // Calibrated numeric scale labels cleanly outside the arc so the needle never overlaps any number
    var halfScale = maxScale / 2;
    var numTicks = [
      { deg: 180, txt: '-' + maxScale, col: '#fda4af', anchor: 'end' },
      { deg: 135, txt: '-' + halfScale, col: '#cbd5e1', anchor: 'middle' },
      { deg: 90,  txt: '0',            col: '#ffffff', anchor: 'middle' },
      { deg: 45,  txt: '+' + halfScale, col: '#cbd5e1', anchor: 'middle' },
      { deg: 0,   txt: '+' + maxScale, col: '#86efac', anchor: 'start' }
    ];
    var numsHtml = '';
    var numFs = wideMode ? '14' : '11';
    var rNum = r + (wideMode ? 23 : 17);
    for (var ni = 0; ni < numTicks.length; ni++) {
      var nt = numTicks[ni];
      var nr = (nt.deg * Math.PI) / 180;
      var np = pt(rNum, nr);
      var nx = np.x;
      var ny = np.y;
      if (nt.deg === 180) {
        nx = cx - r - (wideMode ? 13 : 10);
        ny = cy + (wideMode ? 4 : 3.5);
      } else if (nt.deg === 0) {
        nx = cx + r + (wideMode ? 13 : 10);
        ny = cy + (wideMode ? 4 : 3.5);
      } else if (nt.deg === 90) {
        ny = cy - r - (wideMode ? 19 : 14);
      } else {
        ny = np.y + (wideMode ? 4 : 3);
      }
      numsHtml += '<text x="' + nx.toFixed(1) + '" y="' + ny.toFixed(1) + '" text-anchor="' + nt.anchor + '" fill="' + nt.col + '" font-size="' + numFs + '" font-weight="700">' + nt.txt + '</text>';
    }

    var tip = pt(r - (wideMode ? 10 : 7.5), rad);
    var tail = pt(wideMode ? 15 : 10, rad + Math.PI);
    var sideL = pt(wideMode ? 4.8 : 3.8, rad + (Math.PI / 2));
    var sideR = pt(wideMode ? 4.8 : 3.8, rad - (Math.PI / 2));
    var needlePts =
      tip.x.toFixed(1) + ',' + tip.y.toFixed(1) + ' ' +
      sideL.x.toFixed(1) + ',' + sideL.y.toFixed(1) + ' ' +
      tail.x.toFixed(1) + ',' + tail.y.toFixed(1) + ' ' +
      sideR.x.toFixed(1) + ',' + sideR.y.toFixed(1);

    var vb = wideMode ? '22 14 296 168' : '12 10 216 122';
    var svgH = wideMode ? '174' : '116';
    var lblY = wideMode ? '175' : '126';
    var lblFs = wideMode ? '12' : '10';

    var svgHtml =
      '<svg viewBox="' + vb + '" width="100%" height="' + svgH + '" preserveAspectRatio="xMidYMid meet">' +
        '<defs>' +
          '<linearGradient id="' + uid + 'Imp" x1="0" y1="1" x2="1" y2="0">' +
            '<stop offset="0%" stop-color="#f43f5e"/>' +
            '<stop offset="100%" stop-color="#38bdf8"/>' +
          '</linearGradient>' +
          '<linearGradient id="' + uid + 'Exp" x1="0" y1="0" x2="1" y2="1">' +
            '<stop offset="0%" stop-color="#2dd4bf"/>' +
            '<stop offset="100%" stop-color="#22c55e"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + pRight.x.toFixed(1) + ' ' + pRight.y.toFixed(1) + '" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="' + sw + '" stroke-linecap="round"/>' +
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + pTop.x.toFixed(1) + ' ' + pTop.y.toFixed(1) + '" fill="none" stroke="url(#' + uid + 'Imp)" stroke-width="' + sw + '" stroke-linecap="round" opacity="0.34"/>' +
        '<path d="M ' + pTop.x.toFixed(1) + ' ' + pTop.y.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + pRight.x.toFixed(1) + ' ' + pRight.y.toFixed(1) + '" fill="none" stroke="url(#' + uid + 'Exp)" stroke-width="' + sw + '" stroke-linecap="round" opacity="0.34"/>' +
        activeArc +
        ticksHtml +
        numsHtml +
        '<text x="' + (cx - r + (wideMode ? 2 : 0)) + '" y="' + lblY + '" text-anchor="middle" fill="#fda4af" font-size="' + lblFs + '" font-weight="700" letter-spacing="0.7">IMPORT</text>' +
        '<text x="' + cx + '" y="' + lblY + '" text-anchor="middle" fill="#64748b" font-size="' + (wideMode ? '11.5' : '9.5') + '" font-weight="700">' + escapeHtml(unit) + '</text>' +
        '<text x="' + (cx + r - (wideMode ? 2 : 0)) + '" y="' + lblY + '" text-anchor="middle" fill="#86efac" font-size="' + lblFs + '" font-weight="700" letter-spacing="0.7">EXPORT</text>' +
        '<polygon points="' + needlePts + '" fill="#ffffff"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (wideMode ? '10' : '7.5') + '" fill="#0f172a" stroke="' + activeColor + '" stroke-width="' + (wideMode ? '3.4' : '2.6') + '"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (wideMode ? '3.6' : '2.8') + '" fill="#ffffff"/>' +
      '</svg>';

    if (wideMode) {
      var spPct = eSnap.selfPoweredPct !== null ? Math.max(0, Math.min(100, Math.round(eSnap.selfPoweredPct))) : null;
      var spColHtml = spPct !== null
        ? ('<div class="amb-net-sp-block">' +
             '<div class="amb-net-sp-val">' + spPct + '<span>%</span></div>' +
             '<div class="amb-net-sp-lbl">Self-Powered</div>' +
             '<div class="amb-net-sp-bar"><div class="amb-net-sp-fill" style="width:' + spPct + '%;"></div></div>' +
           '</div>' +
           '<div class="amb-net-divider"></div>')
        : '';
      return (
        '<div class="amb-net-hero">' +
          '<div class="amb-net-hero-left">' +
            '<div class="amb-net-hero-head">' +
              '<span class="amb-net-hero-kicker">' + escapeHtml(titleTxt) + '</span>' +
              '<span class="cockpit-kpi-badge' + badgeCls + '">' + escapeHtml(badgeTxt) + '</span>' +
            '</div>' +
            '<div class="amb-net-metrics-pair">' +
              spColHtml +
              '<div class="amb-net-main-block">' +
                '<div class="amb-net-hero-val' + netCls + '">' + escapeHtml(netStr) + '</div>' +
                '<div class="amb-net-split-line">' +
                  '<span class="exp">\u2191 ' + exp.toFixed(1) + '</span>' +
                  '<span class="sep">\u00B7</span>' +
                  '<span class="imp">\u2193 ' + imp.toFixed(1) + ' ' + unit + '</span>' +
                '</div>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="amb-net-hero-dial">' + svgHtml + '</div>' +
        '</div>'
      );
    }

    return (
      '<div class="cockpit-kpi-card is-gauge focusable" data-focus-id="ckpi-grid" data-jump="energy">' +
        '<div class="ckpi-gauge-head">' +
          '<div class="cockpit-kpi-label">' + escapeHtml(titleTxt) + '</div>' +
          '<div class="cockpit-kpi-badge' + badgeCls + '">' + escapeHtml(badgeTxt) + '</div>' +
        '</div>' +
        '<div class="ckpi-gauge-wrap">' + svgHtml + '</div>' +
        '<div class="ckpi-gauge-foot">' +
          '<div class="ckpi-gauge-net' + netCls + '">' + escapeHtml(netStr) + '</div>' +
          '<div class="ckpi-gauge-split">' + escapeHtml(splitStr) + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildSelfPoweredGaugeCardHtml(eSnap) {
    var pct = eSnap.selfPoweredPct !== null ? Math.max(0, Math.min(100, Math.round(eSnap.selfPoweredPct))) : 0;
    var hasData = eSnap.selfPoweredPct !== null;
    var badgeTxt = !hasData ? 'Standby' : (pct >= 80 ? 'Solar Strong' : (pct >= 50 ? 'Mostly Solar' : (pct >= 25 ? 'Hybrid' : 'Grid Heavy')));
    var badgeCls = !hasData ? ' warn' : (pct >= 50 ? '' : (pct >= 25 ? ' warn' : ' high'));
    var activeColor = pct >= 50 ? '#22c55e' : (pct >= 25 ? '#f59e0b' : '#fb7185');
    var glowRgba = pct >= 50 ? 'rgba(34,197,94,0.22)' : (pct >= 25 ? 'rgba(245,158,11,0.22)' : 'rgba(251,113,133,0.22)');
    var valCls = pct >= 50 ? ' is-export' : (pct < 25 ? ' is-import' : '');

    var cx = 170;
    var cy = 138;
    var r = 110;
    var sw = 17;
    var frac = pct / 100;
    var rad = (1 - frac) * Math.PI; // 0% -> PI (left), 50% -> PI/2 (top), 100% -> 0 (right)

    function pt(radius, angleRad) {
      return {
        x: cx + Math.cos(angleRad) * radius,
        y: cy - Math.sin(angleRad) * radius
      };
    }

    var pLeft = pt(r, Math.PI);
    var pRight = pt(r, 0);
    var pCur = pt(r, rad);

    var activeArc = '';
    if (pct > 1) {
      activeArc =
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + pCur.x.toFixed(1) + ' ' + pCur.y.toFixed(1) +
        '" fill="none" stroke="' + glowRgba + '" stroke-width="' + (sw + 10) + '" stroke-linecap="round"/>' +
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) +
        ' A ' + r + ' ' + r + ' 0 0 1 ' + pCur.x.toFixed(1) + ' ' + pCur.y.toFixed(1) +
        '" fill="none" stroke="url(#spGaugeGrad)" stroke-width="' + sw + '" stroke-linecap="round"/>';
    }

    // Precision ticks every 10% (18 deg)
    var ticksHtml = '';
    for (var step = 0; step <= 10; step++) {
      var aRad = Math.PI - (step / 10) * Math.PI;
      var isMajor = (step === 0 || step === 5 || step === 10);
      var rIn = isMajor ? (r - 22) : (r - 16);
      var rOut = r - 10;
      var t1 = pt(rIn, aRad);
      var t2 = pt(rOut, aRad);
      var tCol = isMajor ? '#ffffff' : 'rgba(148,163,184,0.45)';
      ticksHtml += '<line x1="' + t1.x.toFixed(1) + '" y1="' + t1.y.toFixed(1) + '" x2="' + t2.x.toFixed(1) + '" y2="' + t2.y.toFixed(1) + '" stroke="' + tCol + '" stroke-width="' + (isMajor ? '2.6' : '1.4') + '" stroke-linecap="round"/>';
    }

    var tip = pt(r - 11, rad);
    var tail = pt(18, rad + Math.PI);
    var sideL = pt(5.6, rad + (Math.PI / 2));
    var sideR = pt(5.6, rad - (Math.PI / 2));
    var needlePts =
      tip.x.toFixed(1) + ',' + tip.y.toFixed(1) + ' ' +
      sideL.x.toFixed(1) + ',' + sideL.y.toFixed(1) + ' ' +
      tail.x.toFixed(1) + ',' + tail.y.toFixed(1) + ' ' +
      sideR.x.toFixed(1) + ',' + sideR.y.toFixed(1);

    var svgHtml =
      '<svg viewBox="26 4 288 162" width="100%" height="148" preserveAspectRatio="xMidYMid meet">' +
        '<defs>' +
          '<linearGradient id="spGaugeGrad" x1="0" y1="0.5" x2="1" y2="0.5">' +
            '<stop offset="0%" stop-color="#f59e0b"/>' +
            '<stop offset="50%" stop-color="#2dd4bf"/>' +
            '<stop offset="100%" stop-color="#22c55e"/>' +
          '</linearGradient>' +
        '</defs>' +
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + pRight.x.toFixed(1) + ' ' + pRight.y.toFixed(1) + '" fill="none" stroke="rgba(148,163,184,0.14)" stroke-width="' + sw + '" stroke-linecap="round"/>' +
        '<path d="M ' + pLeft.x.toFixed(1) + ' ' + pLeft.y.toFixed(1) + ' A ' + r + ' ' + r + ' 0 0 1 ' + pRight.x.toFixed(1) + ' ' + pRight.y.toFixed(1) + '" fill="none" stroke="url(#spGaugeGrad)" stroke-width="' + sw + '" stroke-linecap="round" opacity="0.22"/>' +
        activeArc +
        ticksHtml +
        '<text x="' + (cx - r + 4) + '" y="159" text-anchor="middle" fill="#94a3b8" font-size="12.5" font-weight="700">0%</text>' +
        '<text x="' + cx + '" y="17" text-anchor="middle" fill="#cbd5e1" font-size="13" font-weight="700">50%</text>' +
        '<text x="' + (cx + r - 6) + '" y="159" text-anchor="middle" fill="#86efac" font-size="12.5" font-weight="700">100%</text>' +
        '<polygon points="' + needlePts + '" fill="#ffffff"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="11.5" fill="#0f172a" stroke="' + activeColor + '" stroke-width="3.8"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="4.2" fill="#ffffff"/>' +
      '</svg>';

    var subStr = (eSnap.solarKwh !== null && eSnap.houseKwh !== null)
      ? ('Solar ' + eSnap.solarKwh.toFixed(1) + ' \u00B7 Home ' + eSnap.houseKwh.toFixed(1) + ' kWh')
      : 'Clean energy share today';

    return (
      '<div class="amb-twin-gauge-card">' +
        '<div class="ckpi-gauge-head">' +
          '<div class="amb-tg-title">Self-Powered</div>' +
          '<div class="cockpit-kpi-badge' + badgeCls + '">' + escapeHtml(badgeTxt) + '</div>' +
        '</div>' +
        '<div class="amb-tg-dial">' + svgHtml + '</div>' +
        '<div class="amb-tg-foot">' +
          '<span class="amb-tg-val' + valCls + '">' + (hasData ? (pct + '%') : '--') + '</span>' +
          '<span class="amb-tg-sub">' + escapeHtml(subStr) + '</span>' +
        '</div>' +
      '</div>'
    );
  }

  function buildVerticalPowerBarsHtml(snap) {
    var solar = snap.solarKw !== null ? snap.solarKw : 0;
    var grid = snap.gridKw !== null ? snap.gridKw : 0;   // + importing, - exporting
    var bat = snap.batKw !== null ? snap.batKw : 0;      // + discharging, - charging
    var house = snap.houseKw !== null ? snap.houseKw : 0;
    var maxKw = Math.max(4, Math.abs(solar), Math.abs(grid), Math.abs(bat), Math.abs(house));

    function fmtSignedKw(v, negDisplay) {
      var num = negDisplay ? -Math.abs(v) : v;
      if (Math.abs(num) < 0.05) { return '0.0 kW'; }
      return num.toFixed(1) + ' kW';
    }

    var cols = [
      {
        cls: 'solar', name: 'Solar', icon: 'mdi-solar-power-variant',
        topVal: solar.toFixed(1) + ' kW',
        pct: Math.min(82, Math.round((Math.abs(solar) / maxKw) * 78)),
        soc: null
      },
      {
        cls: 'grid', name: 'Grid', icon: 'mdi-transmission-tower',
        topVal: fmtSignedKw(grid, false),
        pct: Math.min(82, Math.round((Math.abs(grid) / maxKw) * 78)),
        soc: null
      },
      {
        cls: 'battery', name: 'Battery', icon: 'mdi-battery',
        topVal: fmtSignedKw(bat, false),
        pct: snap.batSoc !== null ? Math.min(72, Math.round((Math.abs(bat) / maxKw) * 70)) : 0,
        soc: snap.batSoc !== null ? (Math.round(snap.batSoc) + '%') : null
      },
      {
        cls: 'home', name: 'Home', icon: 'mdi-home-lightning-bolt',
        topVal: fmtSignedKw(house, true),
        pct: Math.min(82, Math.round((Math.abs(house) / maxKw) * 78)),
        soc: null
      }
    ];

    var html = '<div class="ce-bars-pane">';
    for (var i = 0; i < cols.length; i++) {
      var c = cols[i];
      html +=
        '<div class="ce-vbar-col">' +
          '<div class="ce-vbar-val">' + escapeHtml(c.topVal) + '</div>' +
          '<div class="ce-vbar-track ' + c.cls + '">' +
            (c.soc ? '<div class="ce-vbar-soc">' + escapeHtml(c.soc) + '</div>' : '') +
            '<div class="ce-vbar-head"><i class="mdi ' + c.icon + '"></i><div class="ce-vbar-name">' + c.name + '</div></div>' +
            (c.pct > 2 ? '<div class="ce-vbar-fill ' + c.cls + '" style="height:' + c.pct + '%;"></div>' : '') +
          '</div>' +
        '</div>';
    }
    html += '</div>';
    return html;
  }

  function buildWeatherIconSvg(cond, size) {
    var c = (cond || 'partlycloudy').toLowerCase();
    var s = size || 28;
    if (c === 'sunny') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<circle cx="32" cy="32" r="13" fill="none" stroke="#f59e0b" stroke-width="3.6"/>' +
        '<g stroke="#f59e0b" stroke-width="3.4" stroke-linecap="round">' +
          '<line x1="32" y1="6" x2="32" y2="13"/>' +
          '<line x1="32" y1="51" x2="32" y2="58"/>' +
          '<line x1="6" y1="32" x2="13" y2="32"/>' +
          '<line x1="51" y1="32" x2="58" y2="32"/>' +
          '<line x1="13.6" y1="13.6" x2="18.6" y2="18.6"/>' +
          '<line x1="45.4" y1="45.4" x2="50.4" y2="50.4"/>' +
          '<line x1="50.4" y1="13.6" x2="45.4" y2="18.6"/>' +
          '<line x1="18.6" y1="45.4" x2="13.6" y2="50.4"/>' +
        '</g></svg>';
    }
    if (c === 'clear-night') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<path d="M41 12 C28 14 20 26 22 39 C24 50 35 56 46 53 C36 50 32 41 33 31 C34 22 38 16 41 12 Z" fill="none" stroke="#7dd3fc" stroke-width="3.4" stroke-linejoin="round"/>' +
        '</svg>';
    }
    if (c === 'rainy' || c === 'pouring') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<path d="M32 12 C32 12 18 30 18 40 C18 48 24.3 54 32 54 C39.7 54 46 48 46 40 C46 30 32 12 32 12 Z" fill="none" stroke="#38bdf8" stroke-width="3.6" stroke-linejoin="round"/>' +
        '</svg>';
    }
    if (c === 'partlycloudy') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<circle cx="24" cy="24" r="8" fill="none" stroke="#f59e0b" stroke-width="3"/>' +
        '<g stroke="#f59e0b" stroke-width="2.6" stroke-linecap="round">' +
          '<line x1="24" y1="9" x2="24" y2="12"/><line x1="9" y1="24" x2="12" y2="24"/><line x1="13.5" y1="13.5" x2="16" y2="16"/>' +
        '</g>' +
        '<path d="M22 46 H46 C51 46 54 42.5 54 38 C54 33.8 50.8 30.5 46.6 30.2 C45.4 24.6 40.5 20.5 34.6 20.5 C28.2 20.5 23 25.4 22.4 31.6 C18.2 32.2 15 35.6 15 39.8 C15 43.3 18.1 46 22 46 Z" fill="#0e1628" stroke="#cbd5e1" stroke-width="3.2" stroke-linejoin="round"/>' +
        '</svg>';
    }
    if (c === 'lightning' || c === 'lightning-rainy') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<path d="M18 36 H46 C50.5 36 54 32.6 54 28 C54 23.8 50.8 20.5 46.6 20.2 C45.4 14.6 40.5 10.5 34.6 10.5 C28.2 10.5 23 15.4 22.4 21.6 C18.2 22.2 15 25.6 15 29.8 C15 33.3 15.5 36 18 36 Z" fill="none" stroke="#94a3b8" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<polygon points="34,34 25,47 32,47 29,58 41,43 34,43" fill="#fbbf24"/>' +
        '</svg>';
    }
    if (c === 'snowy' || c === 'snowy-rainy' || c === 'hail') {
      return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
        '<path d="M18 38 H46 C50.5 38 54 34.6 54 30 C54 25.8 50.8 22.5 46.6 22.2 C45.4 16.6 40.5 12.5 34.6 12.5 C28.2 12.5 23 17.4 22.4 23.6 C18.2 24.2 15 27.6 15 31.8 C15 35.3 15.5 38 18 38 Z" fill="none" stroke="#cbd5e1" stroke-width="3.2" stroke-linejoin="round"/>' +
        '<circle cx="24" cy="48" r="2.8" fill="#bae6fd"/><circle cx="34" cy="52" r="2.8" fill="#bae6fd"/><circle cx="44" cy="48" r="2.8" fill="#bae6fd"/>' +
        '</svg>';
    }
    // Cloudy / fog / windy fallback
    return '<svg viewBox="0 0 64 64" width="' + s + '" height="' + s + '">' +
      '<path d="M18 45 H46 C51 45 54 41.4 54 36.8 C54 32.4 50.8 29 46.6 28.6 C45.4 22.8 40.4 18.5 34.2 18.5 C27.6 18.5 22.2 23.6 21.6 30 C17.2 30.6 14 34.2 14 38.6 C14 42.2 15.8 45 18 45 Z" fill="none" stroke="#94a3b8" stroke-width="3.4" stroke-linejoin="round"/>' +
      '</svg>';
  }

  function buildCockpitWeatherHtml(now, w, timeStr, fullDateStr) {
    var attrs = w ? (w.attributes || {}) : {};
    var cond = w ? (w.state || '').toLowerCase() : 'partlycloudy';
    var condLbl = w ? formatWeatherCondLabel(cond) : 'Weather';
    var tempUnit = attrs.temperature_unit || '\u00B0F';
    var curNum = attrs.temperature !== undefined ? Math.round(attrs.temperature) : null;
    var curStr = curNum !== null ? (curNum + tempUnit) : '--';

    var sunSt = client && client.states ? client.states['sun.sun'] : null;
    var sunAttrs = sunSt ? (sunSt.attributes || {}) : {};
    var riseDate = sunAttrs.next_rising ? new Date(sunAttrs.next_rising) : null;
    var setDate = sunAttrs.next_setting ? new Date(sunAttrs.next_setting) : null;
    var riseHour = riseDate && !isNaN(riseDate.getTime()) ? riseDate.getHours() + (riseDate.getMinutes() / 60) : 6.8;
    var setHour = setDate && !isNaN(setDate.getTime()) ? setDate.getHours() + (setDate.getMinutes() / 60) : 17.5;

    function nightAdjustedCond(rawCond, isoStr) {
      var lc = (rawCond || '').toLowerCase();
      if (lc !== 'sunny') { return lc; }
      var dt = isoStr ? new Date(isoStr) : now;
      if (isNaN(dt.getTime())) { return lc; }
      var hDec = dt.getHours() + (dt.getMinutes() / 60);
      return (hDec < riseHour || hDec >= setHour) ? 'clear-night' : 'sunny';
    }

    var daily = (w && weatherForecastCache.entityId === w.entity_id) ? weatherForecastCache.daily : [];
    var hourly = (w && weatherForecastCache.entityId === w.entity_id) ? weatherForecastCache.hourly : [];

    // Compact details strip (Humidity · Wind · Sunset/Sunrise)
    var detItems = [];
    if (attrs.humidity !== undefined) {
      detItems.push('<span class="cw-det-item"><i class="mdi mdi-water-percent"></i>' + Math.round(attrs.humidity) + '%</span>');
    }
    if (attrs.wind_speed !== undefined) {
      detItems.push('<span class="cw-det-item"><i class="mdi mdi-weather-windy"></i>' + Math.round(attrs.wind_speed) + ' ' + escapeHtml(attrs.wind_speed_unit || 'mph') + '</span>');
    }
    if (sunAttrs.next_setting) {
      var sunIcon = (sunSt && sunSt.state === 'above_horizon') ? 'mdi-weather-sunset-down' : 'mdi-weather-sunset-up';
      var sunVal = (sunSt && sunSt.state === 'above_horizon') ? formatShortTime(sunAttrs.next_setting) : formatShortTime(sunAttrs.next_rising);
      detItems.push('<span class="cw-det-item"><i class="mdi ' + sunIcon + '"></i>' + escapeHtml(sunVal) + '</span>');
    }
    var detailsHtml = detItems.length > 0 ? '<div class="cw-details-strip">' + detItems.join('') + '</div>' : '';

    // 6-hour strip: Now + next 5 FUTURE hours (skip current/past hour duplicate!)
    var futureHours = [];
    var nowMs = now.getTime();
    for (var fi = 0; fi < hourly.length && futureHours.length < 5; fi++) {
      var hDt = new Date(hourly[fi].datetime);
      if (isNaN(hDt.getTime()) || hDt.getTime() > (nowMs + 900000)) {
        futureHours.push(hourly[fi]);
      }
    }
    if (futureHours.length === 0 && hourly.length > 0) {
      futureHours = hourly.slice(0, 5);
    }

    var hHtml = '<div class="cw-hourly-row">';
    hHtml +=
      '<div class="cw-hour-item">' +
        '<div class="cw-hour-t">Now</div>' +
        '<div class="cw-hour-ic">' + buildWeatherIconSvg(cond, 28) + '</div>' +
        '<div class="cw-hour-v">' + escapeHtml(curStr) + '</div>' +
      '</div>';
    for (var hi = 0; hi < futureHours.length; hi++) {
      var hrItem = futureHours[hi];
      var hCond = nightAdjustedCond(hrItem.condition, hrItem.datetime);
      hHtml +=
        '<div class="cw-hour-item">' +
          '<div class="cw-hour-t">' + escapeHtml(formatHourLabel(hrItem.datetime)) + '</div>' +
          '<div class="cw-hour-ic">' + buildWeatherIconSvg(hCond, 28) + '</div>' +
          '<div class="cw-hour-v">' + (hrItem.temperature !== undefined ? (Math.round(hrItem.temperature) + tempUnit) : '--') + '</div>' +
        '</div>';
    }
    hHtml += '</div>';

    // 6-day forecast with teal-to-yellow gradient bar & current temp dot on Today
    var dHtml = '<div class="cw-daily-list">';
    var dLim = Math.min(6, daily.length);
    if (dLim > 0) {
      var minAll = 999;
      var maxAll = -999;
      for (var di = 0; di < dLim; di++) {
        var lo0 = daily[di].templow !== undefined ? daily[di].templow : daily[di].temperature;
        var hi0 = daily[di].temperature;
        if (lo0 !== undefined && lo0 < minAll) { minAll = lo0; }
        if (hi0 !== undefined && hi0 > maxAll) { maxAll = hi0; }
      }
      var span = Math.max(1, maxAll - minAll);
      var dNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      for (var dj = 0; dj < dLim; dj++) {
        var dy = daily[dj];
        var dt = new Date(dy.datetime);
        var dLbl = isNaN(dt.getTime()) ? ('D' + (dj + 1)) : dNames[dt.getDay()];
        var dCond = (dy.condition || '').toLowerCase();
        if (dCond === 'clear-night') { dCond = 'sunny'; }
        var loV = dy.templow !== undefined ? dy.templow : dy.temperature;
        var hiV = dy.temperature;
        var lPct = loV !== undefined ? Math.round(((loV - minAll) / span) * 100) : 0;
        var wPct = (loV !== undefined && hiV !== undefined) ? Math.max(14, Math.round(((hiV - loV) / span) * 100)) : 50;
        var dotHtml = '';
        if (dj === 0 && curNum !== null) {
          var cPct = Math.max(lPct, Math.min(lPct + wPct, Math.round(((curNum - minAll) / span) * 100)));
          dotHtml = '<div class="cw-d-dot" style="left:' + cPct + '%;"></div>';
        }
        dHtml +=
          '<div class="cw-daily-row">' +
            '<div class="cw-d-day">' + escapeHtml(dLbl) + '</div>' +
            '<div class="cw-d-ic">' + buildWeatherIconSvg(dCond, 23) + '</div>' +
            '<div class="cw-d-lo">' + (loV !== undefined ? (Math.round(loV) + tempUnit) : '--') + '</div>' +
            '<div class="cw-d-track"><div class="cw-d-fill" style="left:' + lPct + '%;width:' + wPct + '%;"></div>' + dotHtml + '</div>' +
            '<div class="cw-d-hi">' + (hiV !== undefined ? (Math.round(hiV) + tempUnit) : '--') + '</div>' +
          '</div>';
      }
    } else {
      dHtml += '<div style="color:#64748b;font-size:15px;padding:18px 0;text-align:center;">Loading forecast...</div>';
    }
    dHtml += '</div>';

    return (
      '<div class="cockpit-col-weather focusable" data-focus-id="home-cockpit-weather" data-jump="' + (w ? 'weather' : 'thermostats') + '">' +
        '<div class="cw-top">' +
          '<div class="cw-big-icon">' + buildWeatherIconSvg(cond, 78) + '</div>' +
          '<div class="cw-top-right">' +
            '<div class="cw-hero-row">' +
              '<span class="cw-temp-big">' + escapeHtml(curStr) + '</span>' +
              '<span id="cw-clock" class="cw-clock">' + escapeHtml(timeStr) + '</span>' +
            '</div>' +
            '<div class="cw-sub-row">' +
              '<span class="cw-cond-lbl">' + escapeHtml(condLbl) + '</span>' +
              '<span class="cw-date"><i class="mdi mdi-calendar-blank"></i>' + escapeHtml(fullDateStr) + '</span>' +
            '</div>' +
          '</div>' +
        '</div>' +
        detailsHtml +
        hHtml +
        dHtml +
      '</div>'
    );
  }

  function buildCockpitCalendarHtml(now, fullDateStr) {
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var y = now.getFullYear();
    var m = now.getMonth();
    var todayDate = now.getDate();

    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var daysInPrev = new Date(y, m, 0).getDate();

    function makeKey(yr, mo, dy) {
      var mm = mo + 1;
      return yr + '-' + (mm < 10 ? '0' + mm : '' + mm) + '-' + (dy < 10 ? '0' + dy : '' + dy);
    }

    var byDate = calendarMonthCache.byDate || {};
    var cells = [];
    for (var p = firstDay - 1; p >= 0; p--) {
      var pd = daysInPrev - p;
      var pm = m === 0 ? 11 : m - 1;
      var py = m === 0 ? y - 1 : y;
      cells.push({ num: pd, other: true, today: false, dk: makeKey(py, pm, pd) });
    }
    for (var d = 1; d <= daysInMonth; d++) {
      cells.push({ num: d, other: false, today: d === todayDate, dk: makeKey(y, m, d) });
    }
    var nextDay = 1;
    var nm = m === 11 ? 0 : m + 1;
    var ny = m === 11 ? y + 1 : y;
    while (cells.length < 42) {
      cells.push({ num: nextDay, other: true, today: false, dk: makeKey(ny, nm, nextDay) });
      nextDay++;
    }

    var gridHtml =
      '<div class="ccal-grid-row">' +
        '<div class="ccal-dow">Su</div><div class="ccal-dow">Mo</div><div class="ccal-dow">Tu</div>' +
        '<div class="ccal-dow">We</div><div class="ccal-dow">Th</div><div class="ccal-dow">Fr</div><div class="ccal-dow">Sa</div>' +
      '</div>';

    for (var r = 0; r < 6; r++) {
      gridHtml += '<div class="ccal-grid-row">';
      for (var c = 0; c < 7; c++) {
        var cell = cells[r * 7 + c];
        var evInfo = byDate[cell.dk];
        var cls = 'ccal-cell' + (cell.other ? ' is-other' : '') + (cell.today ? ' is-today' : '') + (evInfo && evInfo.holiday && !cell.other ? ' is-holiday' : '');
        var icoHtml = '';
        if (evInfo) {
          if (evInfo.birthday) { icoHtml += '<i class="mdi mdi-gift-outline ccal-ic-bday"></i>'; }
          if (evInfo.family) { icoHtml += '<i class="mdi mdi-home-heart ccal-ic-fam"></i>'; }
        }
        gridHtml +=
          '<div class="' + cls + '">' +
            '<div class="ccal-num">' + cell.num + '</div>' +
            (icoHtml ? '<div class="ccal-icons">' + icoHtml + '</div>' : '') +
          '</div>';
      }
      gridHtml += '</div>';
    }

    var upHtml = '';
    var up = calendarMonthCache.upcoming || [];
    if (up.length > 0) {
      upHtml = '<div class="ccal-upcoming">';
      for (var u = 0; u < up.length && u < 2; u++) {
        var uParts = up[u].dk.split('-');
        var uLbl = shortMonths[parseInt(uParts[1], 10) - 1] + ' ' + parseInt(uParts[2], 10);
        upHtml += '<div class="ccal-up-item"><span class="ccal-up-date">' + escapeHtml(uLbl) + '</span>' + escapeHtml(up[u].summary) + '</div>';
      }
      upHtml += '</div>';
    }

    return (
      '<div class="cockpit-col-cal">' +
        '<div>' +
          '<div class="ccal-head"><div class="ccal-title">Calendar</div><div class="ccal-today-str">' + escapeHtml(fullDateStr) + '</div></div>' +
          '<div class="ccal-month-lbl">' + escapeHtml(months[m] + ' ' + y) + '</div>' +
          gridHtml +
        '</div>' +
        upHtml +
      '</div>'
    );
  }

  function renderHomeTab(titleEl, subEl, actionsEl, bodyEl) {
    ensureEnergyDayStats(false);
    ensureEnergyHistoryStats(false);
    ensureCalendarMonthEvents();
    cameraEntityIds = [];

    var now = new Date();
    var hr = now.getHours();
    var mm = now.getMinutes();
    var ampm = hr >= 12 ? 'PM' : 'AM';
    var h12 = hr % 12;
    if (h12 === 0) { h12 = 12; }
    var timeStr = h12 + ':' + (mm < 10 ? '0' + mm : '' + mm) + ' ' + ampm;
    var fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var fullDateStr = fullMonths[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();
    var greet = hr < 12 ? 'Good Morning' : (hr < 18 ? 'Good Afternoon' : 'Good Evening');

    var w = getPrimaryWeatherEntity();
    if (w) { ensureWeatherForecast(w.entity_id, false); }

    var eSnap = getEnergySnapshot();
    var roomClimates = getRoomClimateSummaries();
    ensure24hSparklineStats(eSnap.cfg);

    // Indoor mean temp (precise 1-decimal like 67.0°F)
    var indoorSum = 0;
    var indoorCnt = 0;
    for (var rc = 0; rc < roomClimates.length; rc++) {
      if (roomClimates[rc].temp !== null) { indoorSum += roomClimates[rc].temp; indoorCnt++; }
    }
    var indoorMean = indoorCnt > 0 ? (indoorSum / indoorCnt) : null;
    var tempUnit = (w && w.attributes && w.attributes.temperature_unit) ? w.attributes.temperature_unit : '\u00B0F';

    // Lights ON, Fans ON, Thermostats ON/Active, Open Doors/Garages, Residents Home
    var allLights = getLightEntities();
    var lightsOn = 0;
    for (var i = 0; i < allLights.length; i++) { if (allLights[i].state === 'on') { lightsOn++; } }

    var allFans = getFanEntities();
    var fansOn = 0;
    for (var fi = 0; fi < allFans.length; fi++) { if (allFans[fi].state === 'on') { fansOn++; } }

    var allClimates = getClimateEntities();
    var hvacOn = 0;
    var hvacHeating = 0;
    var hvacCooling = 0;
    for (var ci = 0; ci < allClimates.length; ci++) {
      var cst = allClimates[ci];
      if (cst.state && cst.state !== 'off' && cst.state !== 'unavailable' && cst.state !== 'unknown') {
        hvacOn++;
      }
      var cTi = getClimateTargetInfo(cst);
      var cAct = getEffectiveHvacAction(cst, cTi);
      if (cAct === 'heating') { hvacHeating++; }
      else if (cAct === 'cooling') { hvacCooling++; }
    }
    var hvacPillCls = '';
    var hvacPillIcon = 'mdi-thermometer';
    var hvacPillLabel = 'HVAC Off';
    if (hvacHeating > 0 && hvacCooling > 0) {
      hvacPillCls = 'hvac-heat';
      hvacPillIcon = 'mdi-thermostat';
      hvacPillLabel = (hvacHeating + hvacCooling) + ' HVAC Active';
    } else if (hvacHeating > 0) {
      hvacPillCls = 'hvac-heat';
      hvacPillIcon = 'mdi-fire';
      hvacPillLabel = hvacHeating + ' Heating';
    } else if (hvacCooling > 0) {
      hvacPillCls = 'hvac-cool';
      hvacPillIcon = 'mdi-snowflake';
      hvacPillLabel = hvacCooling + ' Cooling';
    } else if (hvacOn > 0) {
      hvacPillCls = 'hvac-on';
      hvacPillIcon = 'mdi-thermostat';
      hvacPillLabel = hvacOn + ' HVAC On';
    }

    var allCovers = getCoverEntities();
    var allLocks = getLockEntities();
    var allSensors = getDoorWindowSensors();
    var openCount = 0;
    for (var cv = 0; cv < allCovers.length; cv++) { if (allCovers[cv].state === 'open' || allCovers[cv].state === 'opening') { openCount++; } }
    for (var lk = 0; lk < allLocks.length; lk++) { if (allLocks[lk].state === 'unlocked') { openCount++; } }
    for (var ds = 0; ds < allSensors.length; ds++) { if (allSensors[ds].state === 'on') { openCount++; } }

    var homeResidents = 0;
    var totalPeople = 0;
    if (client && client.states) {
      for (var pid in client.states) {
        if (!client.states.hasOwnProperty(pid) || getDomain(pid) !== 'person') { continue; }
        var pst = client.states[pid];
        if (!pst || pst.state === 'unavailable' || pst.state === 'unknown') { continue; }
        totalPeople++;
        if (pst.state === 'home') { homeResidents++; }
      }
    }

    var wOutStr = w && w.attributes && w.attributes.temperature !== undefined
      ? (formatWeatherCondLabel(w.state) + ' ' + Math.round(w.attributes.temperature) + tempUnit + ' Outdoors')
      : '';
    var subItems = ['<span id="cockpit-sub-time">' + escapeHtml(timeStr) + '</span>'];
    if (wOutStr) { subItems.push(escapeHtml(wOutStr)); }
    if (totalPeople > 0) { subItems.push(homeResidents + ' Resident' + (homeResidents === 1 ? '' : 's') + ' Home'); }

    // 1. TOP COCKPIT BANNER
    var bannerHtml =
      '<div class="cockpit-banner">' +
        '<div class="cockpit-banner-glow"></div>' +
        '<div>' +
          '<div class="cockpit-kicker"><span class="cockpit-kicker-dot"></span>HOME COCKPIT \u00B7 LIVE TELEMETRY</div>' +
          '<div class="cockpit-title">' + escapeHtml(greet) + (indoorMean !== null ? (' \u00B7 ' + Math.round(indoorMean) + tempUnit + ' Inside') : '') + '</div>' +
          '<div class="cockpit-sub">' + subItems.join(' \u00B7 ') + '</div>' +
        '</div>' +
        '<div class="cockpit-pills">' +
          (openCount > 0 ? ('<button class="cockpit-pill open-alert focusable" data-focus-id="cockpit-open" data-jump="security" data-jump-filter="__open__"><i class="mdi mdi-door-open"></i>' + openCount + ' Open</button>') : '') +
          (lightsOn > 0 ? ('<button class="cockpit-pill lights-on focusable" data-focus-id="cockpit-lights" data-jump="lights" data-jump-filter="__on__"><i class="mdi mdi-lightbulb-on"></i>' + lightsOn + ' Light' + (lightsOn === 1 ? '' : 's') + '</button>') : '') +
          (fansOn > 0 ? ('<button class="cockpit-pill fans-on focusable" data-focus-id="cockpit-fans" data-jump="fans" data-jump-filter="__on__"><i class="mdi mdi-fan"></i>' + fansOn + ' Fan' + (fansOn === 1 ? '' : 's') + '</button>') : '') +
          ((hvacHeating > 0 || hvacCooling > 0 || hvacOn > 0) ? ('<button class="cockpit-pill ' + hvacPillCls + ' focusable" data-focus-id="cockpit-hvac" data-jump="thermostats" data-jump-filter="__on__"><i class="mdi ' + hvacPillIcon + '"></i>' + escapeHtml(hvacPillLabel) + '</button>') : '') +
          (homeResidents > 0 ? ('<button id="cockpit-people-btn" class="cockpit-pill home-ppl focusable" data-focus-id="cockpit-people" data-jump="people" data-jump-filter="__home__"><i class="mdi mdi-account-group"></i>' + homeResidents + ' Home</button>') : '') +
          (demoMode ? '<button id="cockpit-exit-demo" class="cockpit-pill focusable" data-focus-id="cockpit-exit-demo">Exit Demo</button>' : '') +
        '</div>' +
      '</div>';

    // 2. ADAPTIVE TELEMETRY KPI ROW (100% generic: shows Solar/Battery/Grid when present, or Lights/Security/Climate otherwise)
    var loadKw = eSnap.houseKw !== null ? eSnap.houseKw : 0;
    var loadBadge = loadKw < 2.5 ? 'Baseload Calm' : (loadKw < 5 ? 'Moderate Load' : 'Peak Load');
    var loadBadgeCls = loadKw < 2.5 ? '' : (loadKw < 5 ? ' warn' : ' high');
    var loadVals = extractSeriesValues(eSnap.cfg.loadPowerId, loadKw);

    var hasSolarKpi = eSnap.solarKwh !== null || eSnap.solarKw !== null;
    var solarActive = eSnap.solarKw !== null && eSnap.solarKw >= 0.05;
    var solarVals = extractSeriesValues(eSnap.cfg.solarPowerId, eSnap.solarKw || 0);

    var hasGridKpi = eSnap.gridInKwh !== null || eSnap.gridOutKwh !== null || eSnap.gridKw !== null;
    var batSoc = eSnap.batSoc !== null ? Math.round(eSnap.batSoc) : null;
    var hasBatteryKpi = batSoc !== null || eSnap.batKw !== null;
    var batVals = extractSeriesValues(eSnap.cfg.batterySocId, batSoc !== null ? batSoc : 0);

    var isHomeC = (tempUnit && tempUnit.indexOf('C') !== -1) || (indoorMean !== null && indoorMean < 42);
    var cLo = isHomeC ? 18.5 : 65;
    var cHi = isHomeC ? 24 : 75;
    var firstClimId = null;
    for (var cid in climateSensorSet) { if (climateSensorSet.hasOwnProperty(cid)) { firstClimId = cid; break; } }
    var tempVals = extractSeriesValues(firstClimId, indoorMean !== null ? indoorMean : (isHomeC ? 21 : 70));
    var climBand = (indoorMean !== null && indoorMean >= cLo && indoorMean <= cHi) ? 'Optimal Band' : (indoorMean !== null && indoorMean < cLo ? 'Cool' : 'Warm');
    var climBandCls = climBand === 'Optimal Band' ? '' : ' warn';
    var climSub = (indoorCnt > 0 ? (indoorCnt + '-zone mean') : 'Indoor climate') +
      (eSnap.hasWater ? (' \u00B7 Water ' + formatUtilityAmount(eSnap.waterVal, eSnap.waterUnit) + ' today') : '');

    var kpiCards = [];

    // KPI 1: Live House Load (if energy exists) or Lights Overview
    if (eSnap.hasEnergy) {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-load" data-jump="energy">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Live House Load (24h)</div>' +
            '<div class="cockpit-kpi-val">' + escapeHtml(eSnap.houseKw !== null ? formatPower(eSnap.houseKw) : formatKwh(eSnap.houseKwh)) + '</div>' +
            '<div class="cockpit-kpi-badge' + loadBadgeCls + '">' + escapeHtml(loadBadge) + '</div>' +
            '<div class="cockpit-kpi-sub">' + escapeHtml(batSoc !== null ? ('Battery ' + batSoc + '%') : (eSnap.houseKwh !== null ? ('Today ' + formatKwh(eSnap.houseKwh)) : 'Live electrical load')) + '</div>' +
          '</div>' +
          '<div class="cockpit-spark-wrap">' + buildSparklineSvg(loadVals, '#38bdf8', 'spLoad', true) + '</div>' +
        '</div>'
      );
    } else {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-lights" data-jump="lights">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Lighting</div>' +
            '<div class="cockpit-kpi-val">' + lightsOn + ' On</div>' +
            '<div class="cockpit-kpi-badge' + (lightsOn > 0 ? ' solar' : '') + '">' + (lightsOn > 0 ? 'Active Now' : 'All Off') + '</div>' +
            '<div class="cockpit-kpi-sub">' + allLights.length + ' lights' + (allFans.length > 0 ? (' \u00B7 ' + fansOn + ' fan' + (fansOn === 1 ? '' : 's') + ' on') : '') + '</div>' +
          '</div>' +
        '</div>'
      );
    }

    // KPI 2: Solar Generation (when solar exists) or Lighting / Security fallback
    if (hasSolarKpi) {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-solar" data-jump="energy">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Solar Generation (24h)</div>' +
            '<div class="cockpit-kpi-val">' + escapeHtml(eSnap.solarKwh !== null ? formatKwh(eSnap.solarKwh) : formatPower(eSnap.solarKw)) + '</div>' +
            '<div class="cockpit-kpi-badge solar">' + (solarActive ? ('\u2600 ' + escapeHtml(formatPower(eSnap.solarKw)) + ' live') : 'Standby') + '</div>' +
            '<div class="cockpit-kpi-sub">' + escapeHtml(eSnap.forecastTomorrow !== null ? ('Tomorrow forecast ' + formatKwh(eSnap.forecastTomorrow)) : (eSnap.selfPoweredPct !== null ? (eSnap.selfPoweredPct + '% self-powered today') : 'Daily solar production')) + '</div>' +
          '</div>' +
          '<div class="cockpit-spark-wrap">' + buildSparklineSvg(solarVals, '#a3e635', 'spSolar', true) + '</div>' +
        '</div>'
      );
    } else if (eSnap.hasEnergy) {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-lights" data-jump="lights">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Lighting &amp; Fans</div>' +
            '<div class="cockpit-kpi-val">' + lightsOn + ' On</div>' +
            '<div class="cockpit-kpi-badge' + (lightsOn > 0 ? ' solar' : '') + '">' + (lightsOn > 0 ? 'Lights Active' : 'All Off') + '</div>' +
            '<div class="cockpit-kpi-sub">' + allLights.length + ' total lights' + (allFans.length > 0 ? (' \u00B7 ' + fansOn + ' fan' + (fansOn === 1 ? '' : 's')) : '') + '</div>' +
          '</div>' +
        '</div>'
      );
    }

    // KPI 3: Net Grid Analog Gauge (only when grid data exists)
    if (hasGridKpi) {
      kpiCards.push(buildNetGridGaugeCardHtml(eSnap));
    }

    // KPI 4: Home Battery (when battery exists) or Doors & Security fallback
    if (hasBatteryKpi) {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-bat" data-jump="energy">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Home Battery (24h)</div>' +
            '<div class="cockpit-kpi-val">' + escapeHtml(batSoc !== null ? (batSoc + '%') : formatPower(eSnap.batKw)) + '</div>' +
            '<div class="cockpit-kpi-badge">' + escapeHtml(batSoc !== null ? (eSnap.batKw !== null && eSnap.batKw < -0.02 ? ('Charging ' + formatPower(-eSnap.batKw)) : (eSnap.batKw !== null && eSnap.batKw > 0.02 ? ('Discharging ' + formatPower(eSnap.batKw)) : (batSoc + '%'))) : 'Battery') + '</div>' +
            '<div class="cockpit-kpi-sub">' + escapeHtml(eSnap.batReserve !== null ? ('Backup reserve ' + Math.round(eSnap.batReserve) + '% \u00B7 TOU buffer') : 'Backup storage &amp; TOU buffer') + '</div>' +
          '</div>' +
          '<div class="cockpit-spark-wrap">' + buildSparklineSvg(batVals, '#10b981', 'spBat', true) + '</div>' +
        '</div>'
      );
    } else {
      var secCount = allCovers.length + allLocks.length + allSensors.length;
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-sec" data-jump="security">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Doors &amp; Security</div>' +
            '<div class="cockpit-kpi-val">' + (openCount > 0 ? (openCount + ' Open') : 'Secure') + '</div>' +
            '<div class="cockpit-kpi-badge' + (openCount > 0 ? ' high' : '') + '">' + (openCount > 0 ? 'Attention' : 'All Closed') + '</div>' +
            '<div class="cockpit-kpi-sub">' + (secCount > 0 ? (secCount + ' monitored sensors &amp; locks') : (homeResidents + ' resident' + (homeResidents === 1 ? '' : 's') + ' home')) + '</div>' +
          '</div>' +
        '</div>'
      );
    }

    // KPI 5: YTD Net Grid as of Today across Past Years (or Indoor Climate fallback)
    if (yearlyNetCurvesCache.length > 0) {
      kpiCards.push(buildHomePastYearsCardHtml(eSnap, now));
    } else {
      kpiCards.push(
        '<div class="cockpit-kpi-card focusable" data-focus-id="ckpi-climate" data-jump="thermostats">' +
          '<div>' +
            '<div class="cockpit-kpi-label">Indoor Climate (24h)</div>' +
            '<div class="cockpit-kpi-val">' + escapeHtml(indoorMean !== null ? (indoorMean.toFixed(1) + tempUnit) : '--') + '</div>' +
            '<div class="cockpit-kpi-badge' + climBandCls + '">' + escapeHtml(climBand) + '</div>' +
            '<div class="cockpit-kpi-sub">' + escapeHtml(climSub) + '</div>' +
          '</div>' +
          '<div class="cockpit-spark-wrap">' + buildSparklineSvg(tempVals, '#06b6d4', 'spClim', false) + '</div>' +
        '</div>'
      );
    }

    var kpiRowHtml = '<div class="cockpit-kpi-row">' + kpiCards.join('') + '</div>';

    // 3. BOTTOM 3-COLUMN BENTO ROW: Weather/Clock | Energy Distribution + 4 Vertical Bars | Monthly Calendar
    var centerColHtml = '';
    if (eSnap.hasEnergy) {
      centerColHtml =
        '<div class="cockpit-col-energy focusable" data-focus-id="home-cockpit-energy" data-jump="energy">' +
          '<div class="ce-flow-pane">' + buildEnergyFlowSvg(eSnap, 'today') + '</div>' +
          buildVerticalPowerBarsHtml(eSnap) +
        '</div>';
    } else {
      centerColHtml =
        '<div class="cockpit-col-energy focusable" data-focus-id="home-cockpit-energy" data-jump="rooms" style="flex-direction:column;justify-content:center;">' +
          '<div style="font-size:20px;font-weight:700;margin-bottom:14px;">Room Climate &amp; Devices</div>' +
          buildRoomClimateStripHtml(roomClimates) +
        '</div>';
    }

    var mainRowHtml =
      '<div class="cockpit-main-row">' +
        buildCockpitWeatherHtml(now, w, timeStr, fullDateStr) +
        centerColHtml +
        buildCockpitCalendarHtml(now, fullDateStr) +
      '</div>';

    bodyEl.innerHTML = bannerHtml + kpiRowHtml + mainRowHtml;
    bodyEl.className = 'content-body';

    var exBtn = document.getElementById('cockpit-exit-demo');
    if (exBtn) { exBtn.onclick = function () { exitDemoMode(); }; }

    var jumpBtns = bodyEl.querySelectorAll('[data-jump]');
    for (var jb = 0; jb < jumpBtns.length; jb++) {
      jumpBtns[jb].onclick = function () {
        switchTab(this.getAttribute('data-jump'), this.getAttribute('data-jump-filter'));
      };
    }
  }

  /* ==================== LIGHTS ==================== */
  function renderLightsTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allLights = getLightEntities();
    var onCount = 0;
    var areaMap = {};
    var areaNames = [];

    for (var i = 0; i < allLights.length; i++) {
      if (allLights[i].state === 'on') { onCount++; }
      var area = client.getAreaName(allLights[i].entity_id);
      if (!areaMap[area]) {
        areaMap[area] = 0;
        areaNames.push(area);
      }
      areaMap[area]++;
    }

    areaNames.sort(function (a, b) {
      var al = a.toLowerCase();
      var bl = b.toLowerCase();
      if (al === config.defaultArea) { return -1; }
      if (bl === config.defaultArea) { return 1; }
      if (a === 'Other') { return 1; }
      if (b === 'Other') { return -1; }
      return al < bl ? -1 : (al > bl ? 1 : 0);
    });

    var favCount = countFavoritesIn(allLights);
    if (selectedLightFilter === null) {
      if (favCount > 0) {
        selectedLightFilter = '__fav__';
      } else {
        var foundDefault = null;
        for (var d = 0; d < areaNames.length; d++) {
          if (areaNames[d].toLowerCase() === config.defaultArea) {
            foundDefault = areaNames[d];
            break;
          }
        }
        selectedLightFilter = foundDefault || (onCount > 0 ? '__on__' : '__all__');
      }
    } else if (selectedLightFilter === '__fav__' && favCount === 0) {
      selectedLightFilter = '__all__';
    }

    titleEl.textContent = 'Lights';
    subEl.textContent = onCount + ' of ' + allLights.length + ' lights currently on';

    var pills = [
      { id: '__fav__', label: '\u2605 Favorites (' + favCount + ')', isFav: true },
      { id: '__on__', label: 'On Now (' + onCount + ')' },
      { id: '__all__', label: 'All (' + allLights.length + ')' }
    ];
    for (var a = 0; a < areaNames.length; a++) {
      pills.push({ id: areaNames[a], label: areaNames[a] + ' (' + areaMap[areaNames[a]] + ')' });
    }

    var pillHtml = '';
    for (var p = 0; p < pills.length; p++) {
      var isAct = selectedLightFilter === pills[p].id;
      var pCls = 'filter-pill focusable' + (pills[p].isFav ? ' fav-pill' : '') + (isAct ? ' active' : '');
      pillHtml += '<button class="' + pCls + '" data-focus-id="lfilter-' + p + '" data-filter="' + escapeHtml(pills[p].id) + '">' + escapeHtml(pills[p].label) + '</button>';
    }
    filterEl.innerHTML = pillHtml;
    filterEl.className = 'filter-bar';

    var pillBtns = filterEl.querySelectorAll('.filter-pill');
    for (var pb = 0; pb < pillBtns.length; pb++) {
      pillBtns[pb].onclick = function () {
        selectedLightFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var shown = [];
    var shownOnIds = [];
    for (var j = 0; j < allLights.length; j++) {
      var l = allLights[j];
      var lArea = client.getAreaName(l.entity_id);
      if (selectedLightFilter === '__all__' ||
          (selectedLightFilter === '__fav__' && isFavorite(l.entity_id)) ||
          (selectedLightFilter === '__on__' && l.state === 'on') ||
          selectedLightFilter === lArea) {
        shown.push(l);
        if (l.state === 'on' && (getDomain(l.entity_id) === 'light' || isLightNamedSwitch(l.entity_id, l))) {
          shownOnIds.push(l.entity_id);
        }
      }
    }

    if (shownOnIds.length > 0 && !reorderMode) {
      actionsEl.innerHTML = '<button id="lights-off-btn" class="btn btn-danger focusable" data-focus-id="lights-all-off">Turn Off Shown (' + shownOnIds.length + ')</button>';
      document.getElementById('lights-off-btn').onclick = function () {
        client.callService('homeassistant', 'turn_off', { entity_id: shownOnIds });
        showToast('Turning off ' + shownOnIds.length + ' light(s)');
      };
    }
    addReorderButtonsToHeader(actionsEl, 'lights', shown.length);

    if (shown.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No lights in this view</div><div class="empty-state-desc">Tap the star icon on any light to add it to Favorites, or select another room above.</div></div>';
      return;
    }

    var shownIds = [];
    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += '<div class="card-grid">';
    for (var k = 0; k < shown.length; k++) {
      shownIds.push(shown[k].entity_id);
      html += buildLightCardHtml(shown[k], 'light');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'lights', shownIds);
  }

  /* ==================== FANS ==================== */
  function renderFansTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allFans = getFanEntities();
    var onCount = 0;
    for (var i = 0; i < allFans.length; i++) {
      if (allFans[i].state === 'on') { onCount++; }
    }
    var favCount = countFavoritesIn(allFans);
    if (selectedFanFilter === null) {
      selectedFanFilter = favCount > 0 ? '__fav__' : '__all__';
    } else if (selectedFanFilter === '__fav__' && favCount === 0) {
      selectedFanFilter = '__all__';
    }

    titleEl.textContent = 'Fans';
    subEl.textContent = onCount + ' of ' + allFans.length + ' fans running';

    filterEl.innerHTML =
      '<button class="filter-pill fav-pill focusable' + (selectedFanFilter === '__fav__' ? ' active' : '') + '" data-focus-id="ffilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedFanFilter === '__on__' ? ' active' : '') + '" data-focus-id="ffilter-1" data-filter="__on__">On Now (' + onCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedFanFilter === '__all__' ? ' active' : '') + '" data-focus-id="ffilter-2" data-filter="__all__">All (' + allFans.length + ')</button>';
    filterEl.className = 'filter-bar';
    var fPills = filterEl.querySelectorAll('.filter-pill');
    for (var fp = 0; fp < fPills.length; fp++) {
      fPills[fp].onclick = function () {
        selectedFanFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var fans = [];
    for (var fi = 0; fi < allFans.length; fi++) {
      if (selectedFanFilter === '__all__' ||
          (selectedFanFilter === '__fav__' && isFavorite(allFans[fi].entity_id)) ||
          (selectedFanFilter === '__on__' && allFans[fi].state === 'on')) {
        fans.push(allFans[fi]);
      }
    }
    addReorderButtonsToHeader(actionsEl, 'fans', fans.length);

    if (fans.length === 0) {
      var fanEmptyTitle = selectedFanFilter === '__on__' ? 'No fans currently running' : 'No fans in this view';
      var fanEmptyDesc = selectedFanFilter === '__on__' ? 'Switch to All above to turn a fan on.' : 'Tap the star icon on any fan to add it to Favorites, or switch to All above.';
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">' + fanEmptyTitle + '</div><div class="empty-state-desc">' + fanEmptyDesc + '</div></div>';
      return;
    }

    var fanIds = [];
    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += '<div class="card-grid">';
    for (var k = 0; k < fans.length; k++) {
      fanIds.push(fans[k].entity_id);
      html += buildFanCardHtml(fans[k], 'fan');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'fans', fanIds);
  }

  /* ==================== ROOM CLIMATE OVERVIEW (FEATURE #8) ==================== */
  function isCleanIndoorClimateSensor(id, st) {
    if (!st || st.state === 'unavailable' || st.state === 'unknown') { return false; }
    var v = parseFloat(st.state);
    if (isNaN(v)) { return false; }
    var attrs = st.attributes || {};
    var dc = attrs.device_class;
    if (dc !== 'temperature' && dc !== 'humidity') { return false; }
    var reg = client && client.entities ? client.entities[id] : null;
    if (reg && (reg.entity_category === 'diagnostic' || reg.entity_category === 'config' || reg.disabled_by || reg.hidden_by)) {
      return false;
    }
    if (/core_\d|cpu|gpu|system_temp|nas|disk|hdd|ssd|nvme|exhaust|dew_point|apparent|feels_like|openweathermap|weather|outdoor|outside|fridge|freezer|water|battery|inverter|charger|processor|board|chip|_air_9/i.test(id)) {
      return false;
    }
    var fname = (attrs.friendly_name || '').toLowerCase();
    if (/core \d|cpu|gpu|system temp|nas|exhaust|dew point|apparent|feels like|openweathermap|outdoor|outside|fridge|freezer|water temp|battery/i.test(fname)) {
      return false;
    }
    var unit = attrs.unit_of_measurement || '';
    if (dc === 'temperature') {
      if (unit === '\u00B0C' || unit === 'C') { return v >= 0 && v <= 46; }
      return v >= 32 && v <= 115;
    }
    return v >= 5 && v <= 99;
  }

  function getRoomClimateSummaries() {
    var byRoom = {};
    var order = [];
    climateSensorSet = {};
    if (!client || !client.states) { return []; }

    function ensureRoom(name) {
      var key = name.toLowerCase();
      if (!byRoom[key]) {
        byRoom[key] = { name: name, temp: null, tempUnit: '\u00B0', hum: null, action: 'idle' };
        order.push(byRoom[key]);
      }
      return byRoom[key];
    }

    // 1. Primary source: climate.* thermostats (calibrated indoor ambient readings)
    var climates = getClimateEntities();
    for (var i = 0; i < climates.length; i++) {
      var cl = climates[i];
      var cArea = client.getAreaName(cl.entity_id);
      if (!cArea || cArea === 'Other' || cArea.toLowerCase() === 'home') {
        var derived = getFriendlyName(cl)
          .replace(/\b(thermostat|hvac|climate|air\s*conditioner|heater|ac)\b/gi, '')
          .replace(/\s+/g, ' ').trim();
        if (!derived || derived.toLowerCase() === 'home' || derived.toLowerCase() === 'thermostat') { continue; }
        cArea = derived;
      }
      var attrs = cl.attributes || {};
      var rec = ensureRoom(cArea);
      if (attrs.current_temperature !== undefined && attrs.current_temperature !== null && !isNaN(parseFloat(attrs.current_temperature))) {
        rec.temp = parseFloat(attrs.current_temperature);
      }
      if (attrs.current_humidity !== undefined && attrs.current_humidity !== null && !isNaN(parseFloat(attrs.current_humidity))) {
        rec.hum = parseFloat(attrs.current_humidity);
      }
      var ti = getClimateTargetInfo(cl);
      var act = getEffectiveHvacAction(cl, ti);
      if (act === 'heating' || act === 'cooling') { rec.action = act; }
    }

    // 2. Secondary source: clean indoor room temperature & humidity sensors
    for (var id in client.states) {
      if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'sensor') { continue; }
      var st = client.states[id];
      if (!isCleanIndoorClimateSensor(id, st)) { continue; }
      var sArea = client.getAreaName(id);
      if (!sArea || sArea === 'Other' || sArea.toLowerCase() === 'home') {
        var sDerived = getFriendlyName(st)
          .replace(/\b(thermostat|humidity|temperature|temp|sensor|air\s*\d+)\b/gi, '')
          .replace(/\s+/g, ' ').trim();
        if (sDerived && byRoom[sDerived.toLowerCase()]) {
          sArea = byRoom[sDerived.toLowerCase()].name;
        } else {
          continue;
        }
      }
      var sAttrs = st.attributes || {};
      var sRec = ensureRoom(sArea);
      var val = parseFloat(st.state);
      if (sAttrs.device_class === 'temperature' && sRec.temp === null) {
        sRec.temp = val;
        climateSensorSet[id] = true;
      } else if (sAttrs.device_class === 'humidity' && sRec.hum === null) {
        sRec.hum = val;
        climateSensorSet[id] = true;
      }
    }

    var filtered = [];
    for (var k = 0; k < order.length; k++) {
      if (order[k].temp !== null || order[k].hum !== null) {
        filtered.push(order[k]);
      }
    }
    filtered.sort(function (a, b) {
      var al = a.name.toLowerCase();
      var bl = b.name.toLowerCase();
      if (al === config.defaultArea && bl !== config.defaultArea) { return -1; }
      if (bl === config.defaultArea && al !== config.defaultArea) { return 1; }
      return al < bl ? -1 : (al > bl ? 1 : 0);
    });
    return filtered;
  }

  function buildRoomClimateStripHtml(summaries) {
    if (!summaries || summaries.length === 0) { return ''; }
    var html = '<div class="room-climate-section"><div class="room-climate-heading">Room Temperature &amp; Humidity</div><div class="room-climate-strip">';
    for (var i = 0; i < summaries.length; i++) {
      var r = summaries[i];
      var cls = 'room-climate-chip focusable' + (r.action === 'heating' ? ' is-heating' : (r.action === 'cooling' ? ' is-cooling' : ''));
      html +=
        '<button class="' + cls + '" data-focus-id="rclim-' + i + '" data-jump-room="' + escapeHtml(r.name) + '">' +
          '<span class="room-climate-name">' + escapeHtml(r.name) + '</span>' +
          '<span class="room-climate-vals">' +
            (r.temp !== null ? '<span class="room-climate-temp">' + Math.round(r.temp) + '\u00B0</span>' : '') +
            (r.hum !== null ? '<span class="room-climate-hum"><i class="mdi mdi-water-percent"></i>' + Math.round(r.hum) + '%</span>' : '') +
          '</span>' +
        '</button>';
    }
    html += '</div></div>';
    return html;
  }

  function bindRoomJumpButtons(container) {
    var btns = container.querySelectorAll('[data-jump-room]');
    for (var i = 0; i < btns.length; i++) {
      btns[i].onclick = function () {
        selectedRoomName = this.getAttribute('data-jump-room');
        switchTab('rooms');
      };
    }
  }

  /* ==================== ROOMS (AREA VIEW) TAB (FEATURE #1) ==================== */
  function getRoomsList() {
    var roomMap = {};
    var names = [];

    function addToRoom(st, bucket) {
      var area = client.getAreaName(st.entity_id);
      if (!area || area === 'Other') { return; }
      var key = area.toLowerCase();
      if (!roomMap[key]) {
        roomMap[key] = { name: area, lights: [], fans: [], climates: [], media: [], covers: [], locks: [], sensors: [], cameras: [], count: 0 };
        names.push(roomMap[key]);
      }
      roomMap[key][bucket].push(st);
      roomMap[key].count++;
    }

    var allLights = getLightEntities();
    for (var i = 0; i < allLights.length; i++) { addToRoom(allLights[i], 'lights'); }
    var allFans = getFanEntities();
    for (var f = 0; f < allFans.length; f++) { addToRoom(allFans[f], 'fans'); }
    var allClim = getClimateEntities();
    for (var c = 0; c < allClim.length; c++) { addToRoom(allClim[c], 'climates'); }
    var allMedia = getMediaEntities();
    for (var m = 0; m < allMedia.length; m++) { addToRoom(allMedia[m], 'media'); }
    var allCovers = getCoverEntities();
    for (var cv = 0; cv < allCovers.length; cv++) { addToRoom(allCovers[cv], 'covers'); }
    var allLocks = getLockEntities();
    for (var lk = 0; lk < allLocks.length; lk++) { addToRoom(allLocks[lk], 'locks'); }
    var allSens = getDoorWindowSensors();
    for (var ds = 0; ds < allSens.length; ds++) { addToRoom(allSens[ds], 'sensors'); }
    var allCams = getCameraEntities();
    for (var cm = 0; cm < allCams.length; cm++) { addToRoom(allCams[cm], 'cameras'); }

    names.sort(function (a, b) {
      var al = a.name.toLowerCase();
      var bl = b.name.toLowerCase();
      if (al === config.defaultArea && bl !== config.defaultArea) { return -1; }
      if (bl === config.defaultArea && al !== config.defaultArea) { return 1; }
      return al < bl ? -1 : (al > bl ? 1 : 0);
    });

    if (customOrders.rooms && customOrders.rooms.length && names.length > 1) {
      var rRank = {};
      for (var ri = 0; ri < customOrders.rooms.length; ri++) {
        rRank[String(customOrders.rooms[ri]).toLowerCase()] = ri;
      }
      names.sort(function (a, b) {
        var ak = a.name.toLowerCase();
        var bk = b.name.toLowerCase();
        var ra = rRank.hasOwnProperty(ak) ? rRank[ak] : 999999;
        var rb = rRank.hasOwnProperty(bk) ? rRank[bk] : 999999;
        if (ra !== rb) { return ra - rb; }
        return 0;
      });
    }
    return names;
  }

  function moveRoomInOrder(currentKeys, fromKey, toKey) {
    if (!fromKey || !toKey || fromKey === toKey) { return; }
    var base = (customOrders.rooms && customOrders.rooms.length) ? customOrders.rooms.slice() : [];
    for (var i = 0; i < currentKeys.length; i++) {
      if (base.indexOf(currentKeys[i]) === -1) { base.push(currentKeys[i]); }
    }
    var fromIdx = base.indexOf(fromKey);
    var toIdx = base.indexOf(toKey);
    if (fromIdx === -1 || toIdx === -1) { return; }
    base.splice(fromIdx, 1);
    base.splice(toIdx, 0, fromKey);
    customOrders.rooms = base;
    saveCustomOrders();
    roomPickedName = null;
    roomDragName = null;
    renderCurrentTab(true);
  }

  function stepRoomInOrder(currentKeys, key, delta) {
    var idx = currentKeys.indexOf(key);
    var targetIdx = idx + delta;
    if (idx === -1 || targetIdx < 0 || targetIdx >= currentKeys.length) { return; }
    moveRoomInOrder(currentKeys, key, currentKeys[targetIdx]);
  }

  function renderRoomsTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var rooms = getRoomsList();
    titleEl.textContent = 'Rooms';

    if (rooms.length === 0) {
      subEl.textContent = 'Assign devices to Areas in Home Assistant to control your home room by room';
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No Rooms Configured</div><div class="empty-state-desc">Assign entities to Areas in Home Assistant Settings &rarr; Areas to unlock Room View.</div></div>';
      return;
    }

    var activeRoom = null;
    for (var r = 0; r < rooms.length; r++) {
      if (selectedRoomName && rooms[r].name.toLowerCase() === selectedRoomName.toLowerCase()) {
        activeRoom = rooms[r];
        break;
      }
    }
    if (!activeRoom) {
      activeRoom = rooms[0];
      selectedRoomName = activeRoom.name;
    }

    subEl.textContent = activeRoom.name + ' \u00B7 ' + activeRoom.count + ' device' + (activeRoom.count === 1 ? '' : 's');
    filterEl.innerHTML = '';
    filterEl.className = 'filter-bar hidden';

    // Room climate summary lookup for both vertical rail and detail hero bar
    var climSummaries = getRoomClimateSummaries();
    var climByRoom = {};
    for (var cs = 0; cs < climSummaries.length; cs++) {
      climByRoom[climSummaries[cs].name.toLowerCase()] = climSummaries[cs];
    }
    var roomClim = climByRoom[activeRoom.name.toLowerCase()] || null;

    // Build vertical Rooms list bar (left rail)
    var roomKeys = [];
    var railHtml = '<div id="rooms-rail" class="rooms-rail' + (roomReorderMode ? ' rooms-reordering' : '') + '">';
    for (var p = 0; p < rooms.length; p++) {
      var rm = rooms[p];
      var rmKey = rm.name.toLowerCase();
      roomKeys.push(rmKey);
      var isAct = rmKey === activeRoom.name.toLowerCase();
      var isPicked = roomReorderMode && roomPickedName === rmKey;
      var rmLightsOn = 0;
      for (var rl2 = 0; rl2 < rm.lights.length; rl2++) { if (rm.lights[rl2].state === 'on') { rmLightsOn++; } }
      var rmClim = climByRoom[rmKey];
      var rmSub = rmLightsOn > 0
        ? (rmLightsOn + ' on \u00B7 ' + rm.count + ' total')
        : (rm.count + ' device' + (rm.count === 1 ? '' : 's'));
      var rightHtml = roomReorderMode
        ? ('<span class="nav-move-group">' +
            '<button class="nav-move-btn focusable" data-focus-id="rm-u-' + p + '" data-room-step="-1" data-room-key="' + escapeHtml(rmKey) + '" title="Move Up">&#9650;</button>' +
            '<button class="nav-move-btn focusable" data-focus-id="rm-d-' + p + '" data-room-step="1" data-room-key="' + escapeHtml(rmKey) + '" title="Move Down">&#9660;</button>' +
          '</span>')
        : ('<div class="room-rail-meta">' +
            (rmClim && rmClim.temp !== null ? '<span class="room-rail-temp">' + Math.round(rmClim.temp) + '\u00B0</span>' : '') +
            (rmLightsOn > 0 ? '<span class="room-rail-dot"></span>' : '') +
          '</div>');
      railHtml +=
        '<div class="room-rail-item focusable' + (isAct ? ' active' : '') + (isPicked ? ' reorder-picked' : '') + '" data-focus-id="rfilter-' + p + '" data-room-name="' + escapeHtml(rm.name) + '" data-room-key="' + escapeHtml(rmKey) + '">' +
          '<div class="room-rail-left">' +
            '<div class="room-rail-name">' + escapeHtml(rm.name) + '</div>' +
            '<div class="room-rail-sub">' + escapeHtml(rmSub) + '</div>' +
          '</div>' +
          rightHtml +
        '</div>';
    }
    railHtml += '</div>';

    // Room lights-on list for quick Turn Room Lights Off action
    var roomLightsOnIds = [];
    for (var rl = 0; rl < activeRoom.lights.length; rl++) {
      if (activeRoom.lights[rl].state === 'on') {
        var rlid = activeRoom.lights[rl].entity_id;
        if (getDomain(rlid) === 'light' || isLightNamedSwitch(rlid, activeRoom.lights[rl])) {
          roomLightsOnIds.push(rlid);
        }
      }
    }
    if (roomReorderMode) {
      actionsEl.innerHTML =
        '<button id="room-reorder-reset" class="btn btn-ghost focusable" data-focus-id="room-reorder-reset">Reset Order</button>' +
        '<button id="room-reorder-done" class="btn btn-primary focusable" data-focus-id="room-reorder-done">Done</button>';
      document.getElementById('room-reorder-reset').onclick = function () {
        delete customOrders.rooms;
        saveCustomOrders();
        roomPickedName = null;
        roomDragName = null;
        showToast('Room order reset');
        renderCurrentTab(true);
      };
      document.getElementById('room-reorder-done').onclick = function () {
        roomReorderMode = false;
        roomPickedName = null;
        roomDragName = null;
        renderCurrentTab(true);
      };
    } else if (roomLightsOnIds.length > 0) {
      actionsEl.innerHTML = '<button id="room-lights-off-btn" class="btn btn-danger focusable" data-focus-id="room-lights-off">Room Lights Off (' + roomLightsOnIds.length + ')</button>';
      document.getElementById('room-lights-off-btn').onclick = function () {
        client.callService('homeassistant', 'turn_off', { entity_id: roomLightsOnIds });
        showToast('Turning off ' + roomLightsOnIds.length + ' light(s) in ' + activeRoom.name);
      };
    }

    var roomFansOn = 0;
    for (var rf = 0; rf < activeRoom.fans.length; rf++) { if (activeRoom.fans[rf].state === 'on') { roomFansOn++; } }
    var roomOpen = 0;
    for (var ro = 0; ro < activeRoom.covers.length; ro++) { if (activeRoom.covers[ro].state === 'open' || activeRoom.covers[ro].state === 'opening') { roomOpen++; } }
    for (var rs = 0; rs < activeRoom.sensors.length; rs++) { if (activeRoom.sensors[rs].state === 'on') { roomOpen++; } }

    var heroPills = '';
    if (roomClim && roomClim.temp !== null) {
      heroPills += '<span class="room-hero-pill"><i class="mdi mdi-thermometer"></i>' + Math.round(roomClim.temp) + '\u00B0</span>';
    }
    if (roomClim && roomClim.hum !== null) {
      heroPills += '<span class="room-hero-pill"><i class="mdi mdi-water-percent"></i>' + Math.round(roomClim.hum) + '% Humidity</span>';
    }
    if (activeRoom.lights.length > 0) {
      heroPills += '<span class="room-hero-pill' + (roomLightsOnIds.length > 0 ? ' warm' : '') + '"><i class="mdi mdi-lightbulb-on"></i>' + roomLightsOnIds.length + ' / ' + activeRoom.lights.length + ' Lights On</span>';
    }
    if (activeRoom.fans.length > 0) {
      heroPills += '<span class="room-hero-pill"><i class="mdi mdi-fan"></i>' + roomFansOn + ' Fan' + (roomFansOn === 1 ? '' : 's') + ' On</span>';
    }
    if (roomOpen > 0) {
      heroPills += '<span class="room-hero-pill alert"><i class="mdi mdi-door-open"></i>' + roomOpen + ' Open</span>';
    }

    var detailHtml = '<div id="rooms-detail-pane" class="rooms-detail-pane">';
    if (heroPills) {
      detailHtml += '<div class="room-hero-bar"><div class="room-hero-stats">' + heroPills + '</div></div>';
    }

    if (activeRoom.lights.length > 0 || activeRoom.fans.length > 0) {
      detailHtml += '<div class="home-section-head"><div class="home-section-title">Lights &amp; Fans</div></div><div class="card-grid">';
      for (var li = 0; li < activeRoom.lights.length; li++) { detailHtml += buildLightCardHtml(activeRoom.lights[li], 'room'); }
      for (var fi = 0; fi < activeRoom.fans.length; fi++) { detailHtml += buildFanCardHtml(activeRoom.fans[fi], 'room'); }
      detailHtml += '</div>';
    }
    if (activeRoom.climates.length > 0) {
      detailHtml += '<div class="home-section-head"><div class="home-section-title">Climate</div></div><div class="card-grid">';
      for (var ci = 0; ci < activeRoom.climates.length; ci++) { detailHtml += buildClimateCardHtml(activeRoom.climates[ci], 'room'); }
      detailHtml += '</div>';
    }
    if (activeRoom.media.length > 0) {
      detailHtml += '<div class="home-section-head"><div class="home-section-title">Media</div></div><div class="card-grid">';
      for (var mi = 0; mi < activeRoom.media.length; mi++) { detailHtml += buildMediaCardHtml(activeRoom.media[mi], 'room'); }
      detailHtml += '</div>';
    }
    if (activeRoom.covers.length > 0 || activeRoom.locks.length > 0 || activeRoom.sensors.length > 0) {
      detailHtml += '<div class="home-section-head"><div class="home-section-title">Doors &amp; Security</div></div><div class="card-grid">';
      for (var cvi = 0; cvi < activeRoom.covers.length; cvi++) { detailHtml += buildCoverCardHtml(activeRoom.covers[cvi], 'room'); }
      for (var lki = 0; lki < activeRoom.locks.length; lki++) { detailHtml += buildLockCardHtml(activeRoom.locks[lki], 'room'); }
      for (var sni = 0; sni < activeRoom.sensors.length; sni++) {
        var rst = activeRoom.sensors[sni];
        var rOpen = rst.state === 'on';
        var rdc = rst.attributes ? rst.attributes.device_class : 'door';
        var rico = rdc === 'window' ? (rOpen ? 'window-open-variant' : 'window-closed-variant') : (rOpen ? 'door-open' : 'door-closed');
        detailHtml += '<div class="sensor-chip' + (rOpen ? ' is-open' : '') + '"><div class="sensor-chip-left"><i class="mdi mdi-' + rico + ' sensor-chip-icon"></i><span class="sensor-chip-name">' + escapeHtml(getFriendlyName(rst)) + '</span></div><span class="sensor-chip-state">' + (rOpen ? 'OPEN' : 'CLOSED') + '</span></div>';
      }
      detailHtml += '</div>';
    }

    cameraEntityIds = [];
    if (activeRoom.cameras.length > 0) {
      detailHtml += '<div class="home-section-head"><div class="home-section-title">Cameras</div></div><div class="card-grid">';
      for (var cmi = 0; cmi < activeRoom.cameras.length; cmi++) {
        cameraEntityIds.push(activeRoom.cameras[cmi].entity_id);
        detailHtml += buildCameraCardHtml(activeRoom.cameras[cmi], cmi, 'roomcam');
      }
      detailHtml += '</div>';
    }
    detailHtml += '</div>';

    bodyEl.innerHTML = '<div class="rooms-split">' + railHtml + detailHtml + '</div>';

    var railBtns = bodyEl.querySelectorAll('.room-rail-item');
    for (var rp = 0; rp < railBtns.length; rp++) {
      railBtns[rp].onclick = function () {
        if (roomReorderMode) {
          var rk = this.getAttribute('data-room-key');
          if (!roomPickedName) {
            roomPickedName = rk;
            showToast('Click another room to place it there');
            renderCurrentTab(true);
          } else if (roomPickedName === rk) {
            roomPickedName = null;
            renderCurrentTab(true);
          } else {
            moveRoomInOrder(roomKeys, roomPickedName, rk);
            showToast('Room moved');
          }
          return;
        }
        selectedRoomName = this.getAttribute('data-room-name');
        stopCameraPolling();
        renderCurrentTab(true);
      };
      if (roomReorderMode) {
        railBtns[rp].onmousedown = function (e) {
          if (e && e.target && e.target.className && e.target.className.indexOf('nav-move-btn') !== -1) { return; }
          roomDragName = this.getAttribute('data-room-key');
          if (this.className.indexOf('reorder-picked') === -1) { this.className += ' reorder-picked'; }
        };
        railBtns[rp].onmouseenter = function () {
          if (!roomDragName) { return; }
          var rk = this.getAttribute('data-room-key');
          if (rk && rk !== roomDragName && this.className.indexOf('reorder-drop-over') === -1) {
            this.className += ' reorder-drop-over';
          }
        };
        railBtns[rp].onmouseleave = function () {
          this.className = this.className.replace(/\breorder-drop-over\b/g, '').replace(/\s+/g, ' ').trim();
        };
        railBtns[rp].onmouseup = function () {
          if (!roomDragName) { return; }
          var src = roomDragName;
          var dst = this.getAttribute('data-room-key');
          roomDragName = null;
          if (dst && dst !== src) {
            moveRoomInOrder(roomKeys, src, dst);
            showToast('Room moved');
          } else {
            renderCurrentTab(true);
          }
        };
      }
    }
    var stepBtns = bodyEl.querySelectorAll('[data-room-step]');
    for (var rsBtn = 0; rsBtn < stepBtns.length; rsBtn++) {
      stepBtns[rsBtn].onclick = function (e) {
        if (e && e.stopPropagation) { e.stopPropagation(); }
        stepRoomInOrder(roomKeys, this.getAttribute('data-room-key'), parseInt(this.getAttribute('data-room-step'), 10));
      };
    }

    bindTileAndClimateControls(bodyEl);
    if (cameraEntityIds.length > 0) {
      hydrateCachedCameraCanvases();
      var roomsPane = document.getElementById('rooms-detail-pane');
      if (roomsPane) {
        roomsPane.addEventListener('scroll', function () {
          markUserInteraction();
          scheduleVisibleCameraRecalc();
        }, false);
      }
      startCameraGridLoop(false);
    }
  }

  /* ==================== WEATHER & FORECAST TAB (FEATURE #3) ==================== */
  function getPrimaryWeatherEntity() {
    if (!client || !client.states) { return null; }
    for (var id in client.states) {
      if (client.states.hasOwnProperty(id) && id.indexOf('weather.') === 0) {
        var st = client.states[id];
        if (st && st.state !== 'unavailable' && st.state !== 'unknown') {
          return st;
        }
      }
    }
    return null;
  }

  function getWeatherMdiIcon(cond) {
    var map = {
      'sunny': 'weather-sunny',
      'clear-night': 'weather-night',
      'partlycloudy': 'weather-partly-cloudy',
      'cloudy': 'weather-cloudy',
      'rainy': 'weather-rainy',
      'pouring': 'weather-pouring',
      'snowy': 'weather-snowy',
      'snowy-rainy': 'weather-snowy-rainy',
      'lightning': 'weather-lightning',
      'lightning-rainy': 'weather-lightning-rainy',
      'windy': 'weather-windy',
      'windy-variant': 'weather-windy-variant',
      'fog': 'weather-fog',
      'hail': 'weather-hail'
    };
    return map[(cond || '').toLowerCase()] || 'weather-partly-cloudy';
  }

  function formatWeatherCondLabel(cond) {
    var s = (cond || 'unknown').toLowerCase().replace(/-/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
    if (s === 'Partlycloudy') { s = 'Partly Cloudy'; }
    return s;
  }

  function formatShortTime(isoStr) {
    if (!isoStr) { return '--'; }
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) { return '--'; }
    var h = d.getHours();
    var m = d.getMinutes();
    var ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) { h = 12; }
    return h + ':' + (m < 10 ? '0' + m : '' + m) + ' ' + ap;
  }

  function formatHourLabel(isoStr) {
    if (!isoStr) { return '--'; }
    var d = new Date(isoStr);
    if (isNaN(d.getTime())) { return '--'; }
    var h = d.getHours();
    var ap = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) { h = 12; }
    return h + ' ' + ap;
  }

  function formatCompassBearing(deg) {
    if (deg === undefined || deg === null || isNaN(parseFloat(deg))) { return ''; }
    var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    return ' ' + dirs[Math.round(((parseFloat(deg) % 360) / 45)) % 8];
  }

  function ensureWeatherForecast(entityId, force, onDone) {
    if (!entityId || !client || !client.connected || typeof client.getWeatherForecasts !== 'function') {
      if (onDone) { onDone(); }
      return;
    }
    var now = new Date().getTime();
    if (!force && weatherForecastCache.entityId === entityId && weatherForecastCache.fetchedAt && (now - weatherForecastCache.fetchedAt) < 900000) {
      if (onDone) { onDone(); }
      return;
    }
    if (weatherForecastFetching) {
      if (onDone) { onDone(); }
      return;
    }
    weatherForecastFetching = true;
    client.getWeatherForecasts(entityId, function (err, data) {
      weatherForecastFetching = false;
      if (!err && data) {
        weatherForecastCache = {
          entityId: entityId,
          daily: data.daily || [],
          hourly: data.hourly || [],
          todayHistory: data.todayHistory || [],
          fetchedAt: new Date().getTime()
        };
        if (initialBootDone && (activeTab === 'weather' || activeTab === 'home')) { renderCurrentTab(true); }
        if (ambientActive) { renderAmbientMode(); }
      }
      if (onDone) { onDone(); }
    });
  }

  function getIndoorAvgTemp() {
    var rooms = getRoomClimateSummaries();
    var sum = 0;
    var count = 0;
    for (var i = 0; i < rooms.length; i++) {
      if (rooms[i].temp !== null) { sum += rooms[i].temp; count++; }
    }
    return count > 0 ? Math.round(sum / count) : null;
  }

  function findUvIndexValue(attrs, hourly) {
    if (attrs && attrs.uv_index !== undefined && attrs.uv_index !== null && !isNaN(parseFloat(attrs.uv_index))) {
      return parseFloat(attrs.uv_index);
    }
    if (client && client.states) {
      for (var id in client.states) {
        if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'sensor') { continue; }
        if (/uv_index|uv$/i.test(id)) {
          var v = parseFloat(client.states[id].state);
          if (!isNaN(v)) { return v; }
        }
      }
    }
    if (hourly && hourly.length > 0 && hourly[0].uv_index !== undefined) {
      return parseFloat(hourly[0].uv_index);
    }
    return null;
  }

  function buildWeatherHourlyChartSvg(items, tempUnit, opts) {
    if (!items || items.length < 2) { return ''; }
    opts = opts || {};
    var isAmb = !!opts.ambient;
    var w = opts.width || (isAmb ? 780 : 1280);
    var h = opts.height || (isAmb ? 235 : 84);
    var padL = isAmb ? 44 : 44;
    var padR = isAmb ? 50 : 46;
    var padTop = isAmb ? (opts.nowMs ? 44 : 34) : 22;
    var padBot = isAmb ? 28 : 19;
    var plotW = w - padL - padR;
    var plotH = h - padTop - padBot;

    var minT = 999;
    var maxT = -999;
    for (var i = 0; i < items.length; i++) {
      var t = items[i].temperature;
      if (t !== undefined && t !== null) {
        if (t < minT) { minT = t; }
        if (t > maxT) { maxT = t; }
      }
    }
    if (opts.nowTemp !== undefined && opts.nowTemp !== null && !isNaN(opts.nowTemp)) {
      if (opts.nowTemp < minT) { minT = opts.nowTemp; }
      if (opts.nowTemp > maxT) { maxT = opts.nowTemp; }
    }
    if (minT === 999) { return ''; }
    var span = Math.max(4, maxT - minT);
    var stepX = plotW / (items.length - 1);

    // Optional live "Now" vertical pointer position across the plotted timestamps
    var nowX = null;
    var nowY = null;
    var nowDispTemp = null;
    if (opts.nowMs && items.length >= 2) {
      var firstMs = new Date(items[0].datetime).getTime();
      var lastMs = new Date(items[items.length - 1].datetime).getTime();
      if (!isNaN(firstMs) && !isNaN(lastMs) && lastMs > firstMs && opts.nowMs >= firstMs - 1800000 && opts.nowMs <= lastMs + 3600000) {
        var clampedMs = Math.max(firstMs, Math.min(lastMs, opts.nowMs));
        var segIdx = 0;
        var segFrac = 0;
        for (var si = 0; si < items.length - 1; si++) {
          var t0 = new Date(items[si].datetime).getTime();
          var t1 = new Date(items[si + 1].datetime).getTime();
          if (clampedMs >= t0 && clampedMs <= t1 && t1 > t0) {
            segIdx = si;
            segFrac = (clampedMs - t0) / (t1 - t0);
            break;
          }
          if (si === items.length - 2 && clampedMs > t1) {
            segIdx = si;
            segFrac = 1;
          }
        }
        nowX = padL + (segIdx + segFrac) * stepX;
        var tv0 = items[segIdx].temperature !== undefined ? items[segIdx].temperature : minT;
        var tv1 = items[segIdx + 1].temperature !== undefined ? items[segIdx + 1].temperature : tv0;
        var interpT = tv0 + (tv1 - tv0) * segFrac;
        var ptTemp = (opts.nowTemp !== undefined && opts.nowTemp !== null && !isNaN(opts.nowTemp)) ? opts.nowTemp : interpT;
        nowDispTemp = Math.round(ptTemp);
        nowY = padTop + (1 - ((interpT - minT) / span)) * plotH;
      }
    }

    var pts = [];
    var barsHtml = '';
    var labelsHtml = '';
    var labelStep = items.length <= 12 ? 2 : (items.length <= 24 ? 3 : 6);
    var barW = Math.max(8, Math.min(isAmb ? 34 : 34, stepX * 0.54));
    var baseLineY = h - padBot;

    for (var k = 0; k < items.length; k++) {
      var x = padL + k * stepX;
      var tv = items[k].temperature !== undefined ? items[k].temperature : minT;
      var y = padTop + (1 - ((tv - minT) / span)) * plotH;
      pts.push(x.toFixed(1) + ',' + y.toFixed(1));

      var rainPct = items[k].precipitation_probability ? Math.min(100, Math.max(0, Math.round(items[k].precipitation_probability))) : 0;
      var isPastBar = (nowX !== null && x < nowX - 2);
      if (rainPct > 0) {
        var bh = Math.max(8, (rainPct / 100) * plotH);
        var by = baseLineY - bh;
        barsHtml += '<rect x="' + (x - barW / 2).toFixed(1) + '" y="' + by.toFixed(1) + '" width="' + barW.toFixed(1) + '" height="' + bh.toFixed(1) + '" rx="3.5" fill="url(#wRainBarGrad)" stroke="rgba(125,211,252,0.65)" stroke-width="1"' + (isPastBar ? ' opacity="0.55"' : '') + '/>';
        if (rainPct >= 15 && bh >= 16 && (items.length <= 14 || k % 2 === 0)) {
          barsHtml += '<text x="' + x.toFixed(1) + '" y="' + (baseLineY - 4).toFixed(1) + '" text-anchor="middle" fill="#e0f2fe" font-size="' + (isAmb ? '11' : '9.5') + '" font-weight="700">' + rainPct + '%</text>';
        }
      } else {
        barsHtml += '<rect x="' + (x - barW / 2).toFixed(1) + '" y="' + (baseLineY - 3).toFixed(1) + '" width="' + barW.toFixed(1) + '" height="3" rx="1.5" fill="rgba(56,189,248,' + (isPastBar ? '0.14' : '0.24') + ')"/>';
      }

      if (k === 0 || k === items.length - 1 || (k % labelStep === 0 && (items.length - 1 - k) >= Math.ceil(labelStep / 2))) {
        var nearNow = (nowX !== null && Math.abs(x - nowX) < 34);
        labelsHtml +=
          '<text x="' + x.toFixed(1) + '" y="' + (h - (isAmb ? 6 : 5)) + '" text-anchor="middle" fill="' + (isPastBar ? '#64748b' : '#94a3b8') + '" font-size="' + (isAmb ? '12.5' : '10.5') + '" font-weight="600">' + escapeHtml(formatHourLabel(items[k].datetime)) + '</text>';
        if (!nearNow) {
          labelsHtml +=
            '<circle cx="' + x.toFixed(1) + '" cy="' + y.toFixed(1) + '" r="' + (isAmb ? '4.5' : '3.8') + '" fill="#0b1120" stroke="' + (isPastBar ? 'rgba(253,224,71,0.58)' : '#fde047') + '" stroke-width="' + (isAmb ? '2.4' : '2.2') + '"/>' +
            '<text x="' + x.toFixed(1) + '" y="' + (y - (isAmb ? 11 : 8)).toFixed(1) + '" text-anchor="middle" fill="' + (isPastBar ? '#cbd5e1' : '#f8fafc') + '" font-size="' + (isAmb ? '13.5' : '11.5') + '" font-weight="700">' + Math.round(tv) + '\u00B0</text>';
        }
      }
    }

    var linePath = 'M ' + pts.join(' L ');
    var areaPath = '';
    if (isAmb) {
      var firstX = padL.toFixed(1);
      var lastX = (padL + (items.length - 1) * stepX).toFixed(1);
      areaPath = '<path d="' + linePath + ' L ' + lastX + ' ' + baseLineY + ' L ' + firstX + ' ' + baseLineY + ' Z" fill="url(#wTempAreaAmb)"/>';
    }

    var nowOverlayHtml = '';
    var pastShadeHtml = '';
    if (nowX !== null && nowY !== null) {
      if (nowX > padL + 2) {
        pastShadeHtml = '<rect x="' + padL + '" y="' + padTop + '" width="' + (nowX - padL).toFixed(1) + '" height="' + plotH + '" fill="rgba(7, 13, 28, 0.30)"/>';
      }
      var pillW = 78;
      var pillH = 22;
      var pillCx = Math.max(padL + pillW / 2 + 2, Math.min(w - padR - pillW / 2 - 2, nowX));
      // Keep clear of the top-right legend when late in the evening
      var pillY = 14;
      if (pillCx + pillW / 2 > w - 235) { pillY = padTop - 24; }
      var triTipY = pillY + pillH + 5;
      nowOverlayHtml =
        '<line x1="' + nowX.toFixed(1) + '" y1="' + (pillY + pillH).toFixed(1) + '" x2="' + nowX.toFixed(1) + '" y2="' + baseLineY + '" stroke="rgba(56,189,248,0.85)" stroke-width="2" stroke-dasharray="4 4"/>' +
        '<rect x="' + (pillCx - pillW / 2).toFixed(1) + '" y="' + pillY.toFixed(1) + '" width="' + pillW + '" height="' + pillH + '" rx="11" fill="#0ea5e9" stroke="#e0f2fe" stroke-width="1.2"/>' +
        '<text x="' + pillCx.toFixed(1) + '" y="' + (pillY + 15).toFixed(1) + '" text-anchor="middle" fill="#ffffff" font-size="11.5" font-weight="800" letter-spacing="0.4">NOW ' + nowDispTemp + '\u00B0</text>' +
        '<polygon points="' + (nowX - 5).toFixed(1) + ',' + (pillY + pillH).toFixed(1) + ' ' + (nowX + 5).toFixed(1) + ',' + (pillY + pillH).toFixed(1) + ' ' + nowX.toFixed(1) + ',' + triTipY.toFixed(1) + '" fill="#0ea5e9"/>' +
        '<circle cx="' + nowX.toFixed(1) + '" cy="' + nowY.toFixed(1) + '" r="11" fill="rgba(56,189,248,0.26)"/>' +
        '<circle cx="' + nowX.toFixed(1) + '" cy="' + nowY.toFixed(1) + '" r="6" fill="#38bdf8" stroke="#ffffff" stroke-width="2.5"/>';
    }
    var midY = (padTop + baseLineY) / 2;
    var axisFs = isAmb ? '12.5' : '10';
    var legFs = isAmb ? '12.5' : '10.5';

    return (
      '<div class="weather-chart-wrap">' +
        '<svg viewBox="0 0 ' + w + ' ' + h + '" width="100%" height="' + (isAmb ? h : 82) + '">' +
          '<defs>' +
            '<linearGradient id="wTempLine" x1="0" y1="0" x2="1" y2="0">' +
              '<stop offset="0%" stop-color="#fde047"/>' +
              '<stop offset="55%" stop-color="#86efac"/>' +
              '<stop offset="100%" stop-color="#fbbf24"/>' +
            '</linearGradient>' +
            '<linearGradient id="wTempAreaAmb" x1="0" y1="0" x2="0" y2="1">' +
              '<stop offset="0%" stop-color="#fde047" stop-opacity="0.20"/>' +
              '<stop offset="100%" stop-color="#fde047" stop-opacity="0.01"/>' +
            '</linearGradient>' +
            '<linearGradient id="wRainBarGrad" x1="0" y1="0" x2="0" y2="1">' +
              '<stop offset="0%" stop-color="#38bdf8" stop-opacity="0.72"/>' +
              '<stop offset="100%" stop-color="#0284c7" stop-opacity="0.22"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<line x1="' + padL + '" y1="' + padTop + '" x2="' + (w - padR) + '" y2="' + padTop + '" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="3 4"/>' +
          '<line x1="' + padL + '" y1="' + midY.toFixed(1) + '" x2="' + (w - padR) + '" y2="' + midY.toFixed(1) + '" stroke="rgba(255,255,255,0.06)" stroke-width="1" stroke-dasharray="3 4"/>' +
          '<line x1="' + padL + '" y1="' + baseLineY + '" x2="' + (w - padR) + '" y2="' + baseLineY + '" stroke="rgba(255,255,255,0.14)" stroke-width="1"/>' +
          '<text x="' + (padL - 9) + '" y="' + (padTop + 4) + '" text-anchor="end" fill="#fde68a" font-size="' + axisFs + '" font-weight="600">' + Math.round(maxT) + '\u00B0</text>' +
          '<text x="' + (padL - 9) + '" y="' + (baseLineY + 2) + '" text-anchor="end" fill="#94a3b8" font-size="' + axisFs + '" font-weight="600">' + Math.round(minT) + '\u00B0</text>' +
          '<text x="' + (w - padR + 8) + '" y="' + (padTop + 4) + '" text-anchor="start" fill="#7dd3fc" font-size="' + axisFs + '" font-weight="600">100%</text>' +
          '<text x="' + (w - padR + 8) + '" y="' + (midY + 4).toFixed(1) + '" text-anchor="start" fill="rgba(125,211,252,0.65)" font-size="' + (isAmb ? '11.5' : '9.5') + '" font-weight="600">50%</text>' +
          '<text x="' + (w - padR + 8) + '" y="' + (baseLineY + 2) + '" text-anchor="start" fill="#64748b" font-size="' + axisFs + '" font-weight="600">0%</text>' +
          '<line x1="' + (w - 220) + '" y1="12" x2="' + (w - 200) + '" y2="12" stroke="#fde047" stroke-width="3.2" stroke-linecap="round"/>' +
          '<text x="' + (w - 194) + '" y="16" fill="#fde68a" font-size="' + legFs + '" font-weight="700">Temp</text>' +
          '<rect x="' + (w - 134) + '" y="6" width="12" height="10" rx="2" fill="url(#wRainBarGrad)" stroke="rgba(125,211,252,0.7)" stroke-width="1"/>' +
          '<text x="' + (w - 117) + '" y="16" fill="#7dd3fc" font-size="' + legFs + '" font-weight="700">Rain %</text>' +
          areaPath +
          barsHtml +
          '<path d="' + linePath + '" fill="none" stroke="url(#wTempLine)" stroke-width="' + (isAmb ? '3.5' : '3') + '" stroke-linecap="round" stroke-linejoin="round"/>' +
          pastShadeHtml +
          labelsHtml +
          nowOverlayHtml +
        '</svg>' +
      '</div>'
    );
  }

  function buildSunArcSvg(sunSt, now) {
    var attrs = sunSt && sunSt.attributes ? sunSt.attributes : {};
    var riseDate = attrs.next_rising ? new Date(attrs.next_rising) : null;
    var setDate = attrs.next_setting ? new Date(attrs.next_setting) : null;
    var riseH = riseDate && !isNaN(riseDate.getTime()) ? (riseDate.getHours() + riseDate.getMinutes() / 60) : 6.8;
    var setH = setDate && !isNaN(setDate.getTime()) ? (setDate.getHours() + setDate.getMinutes() / 60) : 17.5;
    if (setH <= riseH) { setH = riseH + 10; }
    var nowH = now.getHours() + now.getMinutes() / 60;
    var isDay = sunSt ? (sunSt.state === 'above_horizon') : (nowH >= riseH && nowH < setH);
    var prog = (nowH - riseH) / (setH - riseH);
    if (prog < 0) { prog = 0; }
    if (prog > 1) { prog = 1; }

    var x0 = 36;
    var x1 = 364;
    var horizonY = 58;
    var peakY = 12;
    var midX = (x0 + x1) / 2;
    // Quadratic Bezier: B(t) = (1-t)^2 P0 + 2(1-t)t P1 + t^2 P2 with ctrlY chosen so peak at t=0.5 hits peakY
    var ctrlY = 2 * peakY - horizonY;
    var mt = 1 - prog;
    var sunX = mt * mt * x0 + 2 * mt * prog * midX + prog * prog * x1;
    var sunY = mt * mt * horizonY + 2 * mt * prog * ctrlY + prog * prog * horizonY;

    var dayMins = Math.round((setH - riseH) * 60);
    var dayLenStr = Math.floor(dayMins / 60) + 'h ' + (dayMins % 60) + 'm daylight';
    var statusStr = '';
    if (isDay) {
      var remMin = Math.max(0, Math.round((setH - nowH) * 60));
      statusStr = remMin >= 60 ? (Math.floor(remMin / 60) + 'h ' + (remMin % 60) + 'm until sunset') : (remMin + 'm until sunset');
    } else {
      statusStr = 'Below horizon' + (attrs.next_rising ? (' \u00B7 Sunrise ' + formatShortTime(attrs.next_rising)) : '');
    }

    var orbHtml = isDay
      ? ('<circle cx="' + sunX.toFixed(1) + '" cy="' + sunY.toFixed(1) + '" r="13" fill="rgba(251,191,36,0.22)"/>' +
         '<circle cx="' + sunX.toFixed(1) + '" cy="' + sunY.toFixed(1) + '" r="7" fill="#fbbf24" stroke="#ffffff" stroke-width="2"/>')
      : ('<circle cx="' + (nowH >= setH ? (x1 - 10) : (x0 + 10)) + '" cy="' + (horizonY + 8) + '" r="6" fill="#7dd3fc" opacity="0.85"/>');

    return (
      '<div class="weather-sun-top-card">' +
        '<div class="wsun-top-head">' +
          '<div class="wsun-top-kicker"><i class="mdi mdi-weather-sunset"></i>Sun Path</div>' +
          '<div class="wsun-status-pill">' + escapeHtml(statusStr) + '</div>' +
        '</div>' +
        '<svg viewBox="0 0 400 74" width="100%" height="84">' +
          '<defs>' +
            '<linearGradient id="sunArcGrad" x1="0" y1="0" x2="1" y2="0">' +
              '<stop offset="0%" stop-color="#fb923c"/>' +
              '<stop offset="50%" stop-color="#fde047"/>' +
              '<stop offset="100%" stop-color="#f97316"/>' +
            '</linearGradient>' +
          '</defs>' +
          '<line x1="14" y1="' + horizonY + '" x2="386" y2="' + horizonY + '" stroke="rgba(148,163,184,0.28)" stroke-width="1.5" stroke-dasharray="4 4"/>' +
          '<path d="M ' + x0 + ' ' + horizonY + ' Q ' + midX + ' ' + ctrlY + ' ' + x1 + ' ' + horizonY + '" fill="none" stroke="url(#sunArcGrad)" stroke-width="2.8" opacity="' + (isDay ? '0.9' : '0.35') + '"/>' +
          '<circle cx="' + x0 + '" cy="' + horizonY + '" r="3.2" fill="#fb923c"/>' +
          '<circle cx="' + x1 + '" cy="' + horizonY + '" r="3.2" fill="#f97316"/>' +
          orbHtml +
          '<text x="' + midX + '" y="71" text-anchor="middle" fill="#94a3b8" font-size="11.5" font-weight="600">' + escapeHtml(dayLenStr) + '</text>' +
        '</svg>' +
        '<div class="weather-sun-times">' +
          '<span>Sunrise <strong>' + escapeHtml(attrs.next_rising ? formatShortTime(attrs.next_rising) : '--') + '</strong></span>' +
          '<span>Solar Noon <strong>' + escapeHtml(attrs.next_noon ? formatShortTime(attrs.next_noon) : '--') + '</strong></span>' +
          '<span>Sunset <strong>' + escapeHtml(attrs.next_setting ? formatShortTime(attrs.next_setting) : '--') + '</strong></span>' +
        '</div>' +
      '</div>'
    );
  }

  function buildMoonPhaseCardHtml(now, twinMode) {
    // Pure ES5 synodic lunar cycle calculation (J2000 reference New Moon: 2000-01-06 18:14 UTC)
    var SYNODIC = 29.53058867;
    var REF_NEW_MS = Date.UTC(2000, 0, 6, 18, 14, 0);
    var diffDays = (now.getTime() - REF_NEW_MS) / 86400000;
    var age = ((diffDays % SYNODIC) + SYNODIC) % SYNODIC;
    var frac = age / SYNODIC; // 0 = New Moon, 0.25 = First Quarter, 0.5 = Full Moon, 0.75 = Last Quarter
    var illum = Math.round(((1 - Math.cos(2 * Math.PI * frac)) / 2) * 100);

    var phaseName = 'New Moon';
    if (frac < 0.03 || frac >= 0.97) { phaseName = 'New Moon'; }
    else if (frac < 0.22) { phaseName = 'Waxing Crescent'; }
    else if (frac < 0.28) { phaseName = 'First Quarter'; }
    else if (frac < 0.47) { phaseName = 'Waxing Gibbous'; }
    else if (frac < 0.53) { phaseName = 'Full Moon'; }
    else if (frac < 0.72) { phaseName = 'Waning Gibbous'; }
    else if (frac < 0.78) { phaseName = 'Last Quarter'; }
    else { phaseName = 'Waning Crescent'; }

    // If Home Assistant has a moon sensor, prefer its friendly phase name
    if (client && client.states && client.states['sensor.moon_phase']) {
      var mSt = client.states['sensor.moon_phase'].state;
      if (mSt && mSt !== 'unknown' && mSt !== 'unavailable') {
        phaseName = mSt.replace(/_/g, ' ').replace(/\b\w/g, function (c) { return c.toUpperCase(); });
      }
    }

    var daysToFull = ((0.5 - frac + 1) % 1) * SYNODIC;
    if (frac >= 0.48 && frac <= 0.52) { daysToFull = 0; }
    var daysToNew = ((1 - frac) % 1) * SYNODIC;
    if (frac <= 0.02 || frac >= 0.98) { daysToNew = 0; }

    var fullDate = new Date(now.getTime() + daysToFull * 86400000);
    var newDate = new Date(now.getTime() + daysToNew * 86400000);
    var shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var fullDateStr = dayNames[fullDate.getDay()] + ', ' + shortMonths[fullDate.getMonth()] + ' ' + fullDate.getDate();
    var newDateStr = shortMonths[newDate.getMonth()] + ' ' + newDate.getDate();
    var fullDaysRound = Math.round(daysToFull);
    var fullCountdown = fullDaysRound === 0 ? 'Tonight!' : (fullDaysRound === 1 ? 'Tomorrow' : ('in ' + fullDaysRound + ' days'));

    // Render exact illuminated lunar disc SVG
    var cx = 34;
    var cy = 34;
    var r = 24;
    var litHtml = '';
    if (illum >= 98) {
      litHtml = '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="url(#moonLitGrad)"/>';
    } else if (illum > 2) {
      var rx = Math.max(0.5, Math.abs(Math.cos(2 * Math.PI * frac)) * r);
      var isWaxing = frac < 0.5;
      var outerSweep = isWaxing ? 1 : 0;
      var innerSweep = isWaxing ? (frac < 0.25 ? 0 : 1) : (frac < 0.75 ? 0 : 1);
      var topY = cy - r;
      var botY = cy + r;
      var dPath = 'M ' + cx + ' ' + topY +
        ' A ' + r + ' ' + r + ' 0 0 ' + outerSweep + ' ' + cx + ' ' + botY +
        ' A ' + rx.toFixed(1) + ' ' + r + ' 0 0 ' + innerSweep + ' ' + cx + ' ' + topY + ' Z';
      litHtml = '<path d="' + dPath + '" fill="url(#moonLitGrad)"/>';
    }

    var moonSvg =
      '<svg viewBox="0 0 68 68" width="66" height="66">' +
        '<defs>' +
          '<radialGradient id="moonLitGrad" cx="42%" cy="38%" r="65%">' +
            '<stop offset="0%" stop-color="#fef9c3"/>' +
            '<stop offset="65%" stop-color="#e2e8f0"/>' +
            '<stop offset="100%" stop-color="#cbd5e1"/>' +
          '</radialGradient>' +
        '</defs>' +
        '<circle cx="10" cy="14" r="1.1" fill="#bae6fd" opacity="0.65"/>' +
        '<circle cx="58" cy="12" r="1.3" fill="#fef08a" opacity="0.7"/>' +
        '<circle cx="60" cy="54" r="1" fill="#bae6fd" opacity="0.5"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r + 5) + '" fill="rgba(254,240,138,0.08)"/>' +
        '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#0f172a" stroke="rgba(148,163,184,0.34)" stroke-width="1.5"/>' +
        litHtml +
        '<circle cx="27" cy="27" r="3.5" fill="rgba(15,23,42,0.12)"/>' +
        '<circle cx="40" cy="39" r="4.5" fill="rgba(15,23,42,0.10)"/>' +
        '<circle cx="38" cy="24" r="2.3" fill="rgba(15,23,42,0.12)"/>' +
      '</svg>';

    if (twinMode) {
      var shortFullDate = shortMonths[fullDate.getMonth()] + ' ' + fullDate.getDate();
      var bigMoonSvg =
        '<svg viewBox="0 0 68 68" width="82" height="82">' +
          '<defs>' +
            '<radialGradient id="moonLitGradAmb" cx="42%" cy="38%" r="65%">' +
              '<stop offset="0%" stop-color="#fef9c3"/>' +
              '<stop offset="65%" stop-color="#e2e8f0"/>' +
              '<stop offset="100%" stop-color="#cbd5e1"/>' +
            '</radialGradient>' +
          '</defs>' +
          '<circle cx="9" cy="13" r="1.2" fill="#bae6fd" opacity="0.72"/>' +
          '<circle cx="59" cy="11" r="1.4" fill="#fef08a" opacity="0.78"/>' +
          '<circle cx="61" cy="55" r="1.1" fill="#bae6fd" opacity="0.58"/>' +
          '<circle cx="12" cy="56" r="1.0" fill="#fef08a" opacity="0.50"/>' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="' + (r + 6) + '" fill="rgba(254,240,138,0.11)"/>' +
          '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#0f172a" stroke="rgba(148,163,184,0.40)" stroke-width="1.5"/>' +
          litHtml.replace('url(#moonLitGrad)', 'url(#moonLitGradAmb)') +
          '<circle cx="27" cy="27" r="3.5" fill="rgba(15,23,42,0.13)"/>' +
          '<circle cx="40" cy="39" r="4.5" fill="rgba(15,23,42,0.11)"/>' +
          '<circle cx="38" cy="24" r="2.3" fill="rgba(15,23,42,0.13)"/>' +
        '</svg>';

      return (
        '<div class="weather-sun-top-card is-moon-twin">' +
          '<div class="wsun-top-head">' +
            '<div class="wsun-top-kicker is-moon"><i class="mdi mdi-moon-waning-crescent"></i>Moon Phase</div>' +
          '</div>' +
          '<div class="amb-moon-main">' +
            '<div class="amb-moon-disc">' + bigMoonSvg + '</div>' +
            '<div class="amb-moon-body">' +
              '<div class="wmoon-phase">' + escapeHtml(phaseName) + '</div>' +
              '<div class="wmoon-sub">' + illum + '% illuminated \u00B7 Day ' + Math.max(1, Math.round(age)) + ' of 29</div>' +
            '</div>' +
          '</div>' +
          '<div class="weather-sun-times">' +
            '<span>Full Moon - <strong>' + escapeHtml(shortFullDate) + '</strong></span>' +
            '<span>New Moon - <strong>' + escapeHtml(newDateStr) + '</strong></span>' +
          '</div>' +
        '</div>'
      );
    }

    return (
      '<div class="weather-moon-card">' +
        '<div class="wmoon-left">' +
          '<div class="wmoon-svg">' + moonSvg + '</div>' +
          '<div>' +
            '<div class="weather-metric-label" style="margin-bottom:2px;"><i class="mdi mdi-moon-waning-crescent" style="color:#fef08a;"></i>Moon Phase</div>' +
            '<div class="wmoon-phase">' + escapeHtml(phaseName) + '</div>' +
            '<div class="wmoon-sub">' + illum + '% illuminated \u00B7 Day ' + Math.max(1, Math.round(age)) + ' of 29</div>' +
          '</div>' +
        '</div>' +
        '<div class="wmoon-right">' +
          '<div class="wmoon-full-pill"><i class="mdi mdi-moon-full"></i>Full Moon \u00B7 ' + escapeHtml(fullCountdown) + '</div>' +
          '<div class="wmoon-next-meta">Next Full: <strong>' + escapeHtml(fullDateStr) + '</strong></div>' +
          '<div class="wmoon-next-meta">New Moon: <strong>' + escapeHtml(newDateStr) + '</strong></div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildWindCompassSvg(bearingDeg) {
    var hasBearing = bearingDeg !== undefined && bearingDeg !== null && !isNaN(parseFloat(bearingDeg));
    var cx = 26;
    var cy = 26;
    var arrowHtml = '';
    if (hasBearing) {
      // Compass bearing: 0=N (up), 90=E (right), 180=S (down), 270=W (left)
      var rad = ((parseFloat(bearingDeg) - 90) * Math.PI) / 180;
      var tipX = cx + Math.cos(rad) * 15;
      var tipY = cy + Math.sin(rad) * 15;
      var tailX = cx - Math.cos(rad) * 10;
      var tailY = cy - Math.sin(rad) * 10;
      var leftX = cx + Math.cos(rad + 2.4) * 7;
      var leftY = cy + Math.sin(rad + 2.4) * 7;
      var rightX = cx + Math.cos(rad - 2.4) * 7;
      var rightY = cy + Math.sin(rad - 2.4) * 7;
      arrowHtml = '<polygon points="' + tipX.toFixed(1) + ',' + tipY.toFixed(1) + ' ' + leftX.toFixed(1) + ',' + leftY.toFixed(1) + ' ' + tailX.toFixed(1) + ',' + tailY.toFixed(1) + ' ' + rightX.toFixed(1) + ',' + rightY.toFixed(1) + '" fill="#38bdf8"/>';
    }
    return (
      '<svg viewBox="0 0 52 52" width="42" height="42">' +
        '<circle cx="26" cy="26" r="22" fill="rgba(15,23,42,0.7)" stroke="rgba(148,163,184,0.28)" stroke-width="1.8"/>' +
        '<text x="26" y="10" text-anchor="middle" fill="#94a3b8" font-size="8" font-weight="700">N</text>' +
        '<text x="44" y="29" text-anchor="middle" fill="#64748b" font-size="7.5" font-weight="700">E</text>' +
        '<text x="26" y="47" text-anchor="middle" fill="#64748b" font-size="7.5" font-weight="700">S</text>' +
        '<text x="8" y="29" text-anchor="middle" fill="#64748b" font-size="7.5" font-weight="700">W</text>' +
        arrowHtml +
        '<circle cx="26" cy="26" r="2.5" fill="#ffffff"/>' +
      '</svg>'
    );
  }

  function renderWeatherTab(titleEl, subEl, actionsEl, bodyEl) {
    var w = getPrimaryWeatherEntity();
    titleEl.textContent = 'Weather & Forecast';

    if (!w) {
      subEl.textContent = 'No weather integration found in Home Assistant';
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No Weather Entity</div><div class="empty-state-desc">Add a Weather integration (such as Met.no or OpenWeatherMap) in Home Assistant to see forecasts here.</div></div>';
      return;
    }

    ensureWeatherForecast(w.entity_id, false);
    var now = new Date();
    var attrs = w.attributes || {};
    var tempUnit = attrs.temperature_unit || '\u00B0';
    var windUnit = attrs.wind_speed_unit || 'mph';
    var precipUnit = attrs.precipitation_unit || 'in';
    var sunSt = client.states['sun.sun'];
    var sunAttrs = sunSt ? (sunSt.attributes || {}) : {};
    var riseDate = sunAttrs.next_rising ? new Date(sunAttrs.next_rising) : null;
    var setDate = sunAttrs.next_setting ? new Date(sunAttrs.next_setting) : null;
    var riseHour = riseDate && !isNaN(riseDate.getTime()) ? (riseDate.getHours() + riseDate.getMinutes() / 60) : 6.8;
    var setHour = setDate && !isNaN(setDate.getTime()) ? (setDate.getHours() + setDate.getMinutes() / 60) : 17.5;

    function nightAdjust(rawCond, isoStr) {
      var lc = (rawCond || 'partlycloudy').toLowerCase();
      if (lc !== 'sunny') { return lc; }
      var dt = isoStr ? new Date(isoStr) : now;
      if (isNaN(dt.getTime())) { return lc; }
      var hDec = dt.getHours() + dt.getMinutes() / 60;
      return (hDec < riseHour || hDec >= setHour) ? 'clear-night' : 'sunny';
    }

    var rawCond = (w.state || '').toLowerCase();
    var cond = (sunSt && sunSt.state === 'below_horizon' && rawCond === 'sunny') ? 'clear-night' : rawCond;
    var condLabel = formatWeatherCondLabel(cond);
    var curNum = attrs.temperature !== undefined && attrs.temperature !== null ? parseFloat(attrs.temperature) : null;
    var curTemp = curNum !== null ? (Math.round(curNum) + tempUnit) : '--';
    var feelsLike = attrs.apparent_temperature !== undefined ? ('Feels like ' + Math.round(attrs.apparent_temperature) + tempUnit) : '';
    var indoorAvg = getIndoorAvgTemp();

    subEl.textContent = getFriendlyName(w) + (attrs.attribution ? (' \u00B7 ' + attrs.attribution) : '');

    actionsEl.innerHTML = '<button id="weather-refresh-btn" class="btn btn-dark focusable" data-focus-id="weather-refresh">Refresh Forecast</button>';
    document.getElementById('weather-refresh-btn').onclick = function () {
      ensureWeatherForecast(w.entity_id, true);
      showToast('Refreshing weather forecast...');
    };

    var daily = (weatherForecastCache.entityId === w.entity_id) ? weatherForecastCache.daily : [];
    var hourly = (weatherForecastCache.entityId === w.entity_id) ? weatherForecastCache.hourly : [];
    var todayHL = '';
    if (daily.length > 0 && daily[0].temperature !== undefined) {
      todayHL = 'H: ' + Math.round(daily[0].temperature) + '\u00B0' +
        (daily[0].templow !== undefined ? ('  \u00B7  L: ' + Math.round(daily[0].templow) + '\u00B0') : '');
    }

    // Smart natural-language outlook summary from live hourly & daily data
    var maxRain24 = 0;
    var firstRainHour = '';
    var nowMs = now.getTime();
    var futureHourly = [];
    for (var fh = 0; fh < hourly.length; fh++) {
      var hDt0 = new Date(hourly[fh].datetime);
      if (isNaN(hDt0.getTime()) || hDt0.getTime() >= (nowMs - 1800000)) {
        futureHourly.push(hourly[fh]);
        if (futureHourly.length <= 24) {
          var rp = hourly[fh].precipitation_probability || 0;
          if (rp > maxRain24) { maxRain24 = rp; }
          if (!firstRainHour && rp >= 30) { firstRainHour = formatHourLabel(hourly[fh].datetime); }
        }
      }
    }
    var summaryBits = [];
    if (maxRain24 >= 30) {
      summaryBits.push('Rain possible around ' + firstRainHour + ' (up to ' + Math.round(maxRain24) + '%)');
    } else if (attrs.cloud_coverage !== undefined) {
      var clearPctNow = Math.max(0, Math.min(100, Math.round(100 - parseFloat(attrs.cloud_coverage))));
      summaryBits.push(clearPctNow >= 75 ? (clearPctNow + '% clear sky') : (Math.round(attrs.cloud_coverage) + '% cloud cover'));
      summaryBits.push('0% rain next 24h');
    } else {
      summaryBits.push(condLabel + ' conditions');
      summaryBits.push(Math.round(maxRain24) + '% max rain chance next 24h');
    }
    if (daily.length > 0 && daily[0].templow !== undefined) {
      summaryBits.push('Low ' + Math.round(daily[0].templow) + tempUnit + ' tonight');
    }
    if (attrs.wind_gust_speed !== undefined && parseFloat(attrs.wind_gust_speed) >= 15) {
      summaryBits.push('Gusts up to ' + Math.round(attrs.wind_gust_speed) + ' ' + windUnit);
    }

    var heroTint = cond === 'sunny' ? ' is-sunny' : (cond === 'clear-night' ? ' is-night' : ((cond === 'rainy' || cond === 'pouring' || cond === 'lightning-rainy') ? ' is-rain' : ''));
    var indoorChipHtml = '';
    if (indoorAvg !== null) {
      var deltaStr = '';
      if (curNum !== null) {
        var diff = Math.round(indoorAvg - curNum);
        if (diff > 0) { deltaStr = ' \u00B7 +' + diff + '\u00B0 warmer'; }
        else if (diff < 0) { deltaStr = ' \u00B7 ' + diff + '\u00B0 cooler'; }
      }
      indoorChipHtml = '<div class="weather-indoor-chip"><i class="mdi mdi-home-thermometer"></i>Inside ' + indoorAvg + tempUnit + escapeHtml(deltaStr) + '</div>';
    }

    var dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    var shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

    var html =
      '<div class="weather-top-row">' +
        '<div class="weather-hero-card' + heroTint + '">' +
          '<div class="weather-hero-main">' +
            '<div class="weather-hero-left">' +
              '<div class="weather-hero-svg">' + buildWeatherIconSvg(cond, 74) + '</div>' +
              '<div>' +
                '<div class="weather-hero-temp">' + escapeHtml(curTemp) + '</div>' +
                '<div class="weather-hero-cond">' + escapeHtml(condLabel) + '</div>' +
                (feelsLike ? '<div class="weather-hero-meta">' + escapeHtml(feelsLike) + '</div>' : '') +
              '</div>' +
            '</div>' +
            '<div class="weather-hero-right">' +
              (todayHL ? '<div class="weather-hl-badge">' + escapeHtml(todayHL) + '</div>' : '') +
              indoorChipHtml +
            '</div>' +
          '</div>' +
          '<div class="weather-hero-summary"><i class="mdi mdi-weather-partly-cloudy"></i><span>' + escapeHtml(summaryBits.join(' \u00B7 ')) + '</span></div>' +
        '</div>' +
        buildSunArcSvg(sunSt, now) +
      '</div>';

    // Hourly Forecast Slice based on selectedWeatherRange ('12h' | '24h' | 'tomorrow' | '48h')
    var chartItems = [];
    var cardItems = [];
    var tomorrowDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
    var tomY = tomorrowDate.getFullYear();
    var tomM = tomorrowDate.getMonth();
    var tomD = tomorrowDate.getDate();

    if (selectedWeatherRange === '12h') {
      chartItems = futureHourly.slice(0, 12);
      cardItems = chartItems.slice(0, 12);
    } else if (selectedWeatherRange === '24h') {
      chartItems = futureHourly.slice(0, 24);
      for (var h24 = 0; h24 < chartItems.length && cardItems.length < 12; h24 += 2) { cardItems.push(chartItems[h24]); }
    } else if (selectedWeatherRange === 'tomorrow') {
      for (var ht = 0; ht < hourly.length; ht++) {
        var tdt = new Date(hourly[ht].datetime);
        if (!isNaN(tdt.getTime()) && tdt.getFullYear() === tomY && tdt.getMonth() === tomM && tdt.getDate() === tomD) {
          chartItems.push(hourly[ht]);
        }
      }
      if (chartItems.length === 0) { chartItems = futureHourly.slice(12, 36); }
      var tStep = chartItems.length > 12 ? Math.ceil(chartItems.length / 12) : 1;
      for (var tc = 0; tc < chartItems.length && cardItems.length < 12; tc += tStep) { cardItems.push(chartItems[tc]); }
    } else {
      chartItems = futureHourly.slice(0, 48);
      var fStep = chartItems.length > 12 ? Math.ceil(chartItems.length / 12) : 1;
      for (var h48 = 0; h48 < chartItems.length && cardItems.length < 12; h48 += fStep) { cardItems.push(chartItems[h48]); }
    }

    var hourlyBodyHtml = '';
    if (cardItems.length > 0) {
      hourlyBodyHtml += buildWeatherHourlyChartSvg(chartItems, tempUnit);
      hourlyBodyHtml += '<div class="weather-hourly-grid">';
      var todayDateNum = now.getDate();
      for (var hi = 0; hi < cardItems.length; hi++) {
        var hr = cardItems[hi];
        var hDt = new Date(hr.datetime);
        var hDayTag = (!isNaN(hDt.getTime()) && hDt.getDate() !== todayDateNum && selectedWeatherRange !== 'tomorrow')
          ? ('<span class="weather-hour-day">' + dayNames[hDt.getDay()] + '</span>')
          : '';
        var hCond = nightAdjust(hr.condition, hr.datetime);
        var hRainPct = hr.precipitation_probability !== undefined ? Math.round(hr.precipitation_probability) : 0;
        var hMetaHtml = '';
        if (hRainPct > 0) {
          hMetaHtml = '<div class="weather-hour-meta rain"><i class="mdi mdi-water"></i>' + hRainPct + '%</div>';
        } else if (hr.cloud_coverage !== undefined) {
          var hSun = Math.max(0, 100 - Math.round(hr.cloud_coverage));
          var hDecNow = !isNaN(hDt.getTime()) ? (hDt.getHours() + hDt.getMinutes() / 60) : 12;
          var hIsNight = (hDecNow < riseHour || hDecNow >= setHour);
          hMetaHtml = hSun >= 70
            ? (hIsNight
                ? '<div class="weather-hour-meta"><i class="mdi mdi-weather-night" style="color:#7dd3fc;"></i>' + hSun + '% clear</div>'
                : '<div class="weather-hour-meta sun"><i class="mdi mdi-white-balance-sunny"></i>' + hSun + '% sun</div>')
            : '<div class="weather-hour-meta"><i class="mdi mdi-cloud-outline"></i>' + Math.round(hr.cloud_coverage) + '% cloud</div>';
        } else if (hr.wind_speed !== undefined) {
          hMetaHtml = '<div class="weather-hour-meta"><i class="mdi mdi-weather-windy"></i>' + Math.round(hr.wind_speed) + ' ' + escapeHtml(windUnit) + '</div>';
        } else {
          hMetaHtml = '<div class="weather-hour-meta">0% rain</div>';
        }
        hourlyBodyHtml +=
          '<div class="weather-hour-card' + (hRainPct >= 30 ? ' is-rain' : '') + '">' +
            '<div class="weather-hour-time">' + escapeHtml(formatHourLabel(hr.datetime)) + hDayTag + '</div>' +
            '<div class="weather-hour-icon">' + buildWeatherIconSvg(hCond, 26) + '</div>' +
            '<div class="weather-hour-temp">' + (hr.temperature !== undefined ? Math.round(hr.temperature) + '\u00B0' : '--') + '</div>' +
            hMetaHtml +
          '</div>';
      }
      hourlyBodyHtml += '</div>';
    } else {
      hourlyBodyHtml = '<div style="color:#94a3b8;font-size:17px;padding:18px 0;">' + (weatherForecastFetching ? 'Loading hourly forecast...' : 'Hourly forecast not provided by this weather service.') + '</div>';
    }

    html +=
      '<div class="weather-panel">' +
        '<div class="weather-panel-head">' +
          '<div class="energy-panel-title">Hourly Temperature &amp; Rain Outlook</div>' +
          '<div class="weather-range-group">' +
            '<button class="weather-range-btn focusable' + (selectedWeatherRange === '12h' ? ' active' : '') + '" data-focus-id="wrange-12h" data-wrange="12h">Next 12h</button>' +
            '<button class="weather-range-btn focusable' + (selectedWeatherRange === '24h' ? ' active' : '') + '" data-focus-id="wrange-24h" data-wrange="24h">Next 24h</button>' +
            '<button class="weather-range-btn focusable' + (selectedWeatherRange === 'tomorrow' ? ' active' : '') + '" data-focus-id="wrange-tom" data-wrange="tomorrow">Tomorrow</button>' +
            (futureHourly.length > 26 ? ('<button class="weather-range-btn focusable' + (selectedWeatherRange === '48h' ? ' active' : '') + '" data-focus-id="wrange-48h" data-wrange="48h">48 Hours</button>') : '') +
          '</div>' +
        '</div>' +
        hourlyBodyHtml +
      '</div>';

    // Extended 8-Day Forecast with Current Temp Dot on Today + Clickable Day Detail Strip
    var dailyHtml = '';
    if (daily.length > 0) {
      var dLim = Math.min(8, daily.length);
      if (selectedWeatherDayIdx >= dLim) { selectedWeatherDayIdx = 0; }
      var minAll = 999;
      var maxAll = -999;
      for (var di = 0; di < dLim; di++) {
        var dlo = daily[di].templow !== undefined ? daily[di].templow : daily[di].temperature;
        var dhi = daily[di].temperature;
        if (dlo !== undefined && dlo < minAll) { minAll = dlo; }
        if (dhi !== undefined && dhi > maxAll) { maxAll = dhi; }
      }
      var span = Math.max(1, maxAll - minAll);
      for (var dj = 0; dj < dLim; dj++) {
        var dy = daily[dj];
        var dt = new Date(dy.datetime);
        var dayLbl = dj === 0 ? 'Today' : (isNaN(dt.getTime()) ? ('Day ' + (dj + 1)) : dayNames[dt.getDay()]);
        var dateTag = !isNaN(dt.getTime()) ? (shortMonths[dt.getMonth()] + ' ' + dt.getDate()) : '';
        var dCond = (dy.condition || 'partlycloudy').toLowerCase();
        if (dCond === 'clear-night') { dCond = 'sunny'; }
        var dRain = dy.precipitation_probability !== undefined ? Math.round(dy.precipitation_probability) : 0;
        var skyCellHtml = '';
        if (dRain > 0) {
          skyCellHtml = '<div class="weather-daily-sky rain"><i class="mdi mdi-water"></i>' + dRain + '%</div>';
        } else if (dy.cloud_coverage !== undefined) {
          var sunP = Math.max(0, 100 - Math.round(dy.cloud_coverage));
          skyCellHtml = sunP >= 65
            ? '<div class="weather-daily-sky sun"><i class="mdi mdi-white-balance-sunny"></i>' + sunP + '%</div>'
            : '<div class="weather-daily-sky"><i class="mdi mdi-cloud-outline"></i>' + Math.round(dy.cloud_coverage) + '%</div>';
        } else {
          skyCellHtml = '<div class="weather-daily-sky">0%</div>';
        }
        var loVal = dy.templow !== undefined ? dy.templow : dy.temperature;
        var hiVal = dy.temperature;
        var leftPct = loVal !== undefined ? Math.round(((loVal - minAll) / span) * 100) : 0;
        var widthPct = (loVal !== undefined && hiVal !== undefined) ? Math.max(12, Math.round(((hiVal - loVal) / span) * 100)) : 50;

        // Current temperature dot on the Today bar (matching the Home screen!)
        var dotHtml = '';
        if (dj === 0 && curNum !== null) {
          var cPct = Math.max(leftPct, Math.min(leftPct + widthPct, Math.round(((curNum - minAll) / span) * 100)));
          dotHtml = '<div class="weather-temp-dot" style="left:' + cPct + '%;" title="Current: ' + Math.round(curNum) + tempUnit + '"></div>';
        }
        var dWindStr = dy.wind_speed !== undefined ? (Math.round(dy.wind_speed) + ' ' + windUnit) : '';
        dailyHtml +=
          '<div class="weather-daily-row focusable' + (selectedWeatherDayIdx === dj ? ' active' : '') + '" data-focus-id="wday-' + dj + '" data-wday="' + dj + '">' +
            '<div class="weather-daily-day">' + escapeHtml(dayLbl) + '<span class="weather-daily-date">' + escapeHtml(dateTag) + '</span></div>' +
            '<div class="weather-daily-icon">' + buildWeatherIconSvg(dCond, 26) + '</div>' +
            skyCellHtml +
            '<div class="weather-daily-lo">' + (loVal !== undefined ? Math.round(loVal) + '\u00B0' : '--') + '</div>' +
            '<div class="weather-temp-track"><div class="weather-temp-fill" style="left:' + leftPct + '%;width:' + widthPct + '%;"></div>' + dotHtml + '</div>' +
            '<div class="weather-daily-hi">' + (hiVal !== undefined ? Math.round(hiVal) + '\u00B0' : '--') + '</div>' +
            '<div class="weather-daily-wind">' + escapeHtml(dWindStr) + '</div>' +
          '</div>';
      }

      // Selected Day Detailed Breakdown Strip
      var selDay = daily[selectedWeatherDayIdx];
      if (selDay) {
        var sDt = new Date(selDay.datetime);
        var sTitle = selectedWeatherDayIdx === 0 ? 'Today\u2019s Breakdown' : ((!isNaN(sDt.getTime()) ? (dayNames[sDt.getDay()] + ', ' + shortMonths[sDt.getMonth()] + ' ' + sDt.getDate()) : 'Day Details') + ' Breakdown');
        var sRain = selDay.precipitation_probability !== undefined ? (Math.round(selDay.precipitation_probability) + '%') : '0%';
        if (selDay.precipitation && selDay.precipitation > 0) { sRain += ' (' + selDay.precipitation + ' ' + precipUnit + ')'; }
        var sSky = selDay.cloud_coverage !== undefined ? ((100 - Math.round(selDay.cloud_coverage)) + '% Sun \u00B7 ' + Math.round(selDay.cloud_coverage) + '% Cloud') : formatWeatherCondLabel(selDay.condition);
        var sWind = selDay.wind_speed !== undefined ? (Math.round(selDay.wind_speed) + ' ' + windUnit + (selDay.wind_gust_speed ? (' (gust ' + Math.round(selDay.wind_gust_speed) + ')') : '')) : '--';
        var sHum = selDay.humidity !== undefined ? (Math.round(selDay.humidity) + '%' + (selDay.dew_point !== undefined ? (' \u00B7 Dew ' + Math.round(selDay.dew_point) + '\u00B0') : '')) : '--';
        var sUv = selDay.uv_index !== undefined ? ('' + (Math.round(selDay.uv_index * 10) / 10)) : '--';
        dailyHtml +=
          '<div class="weather-day-detail">' +
            '<div class="wdd-head"><span>' + escapeHtml(sTitle) + '</span><span>' + escapeHtml(formatWeatherCondLabel(selDay.condition)) + '</span></div>' +
            '<div class="wdd-grid">' +
              '<div class="wdd-item"><div class="wdd-k">Rain Chance</div><div class="wdd-v">' + escapeHtml(sRain) + '</div></div>' +
              '<div class="wdd-item"><div class="wdd-k">Sun vs Cloud</div><div class="wdd-v">' + escapeHtml(sSky) + '</div></div>' +
              '<div class="wdd-item"><div class="wdd-k">Wind</div><div class="wdd-v">' + escapeHtml(sWind) + '</div></div>' +
              '<div class="wdd-item"><div class="wdd-k">Humidity / UV</div><div class="wdd-v">' + escapeHtml(sHum + (sUv !== '--' ? (' \u00B7 UV ' + sUv) : '')) + '</div></div>' +
            '</div>' +
          '</div>';
      }
    } else {
      dailyHtml = '<div style="color:#94a3b8;font-size:17px;padding:18px 0;">' + (weatherForecastFetching ? 'Loading daily forecast...' : 'Daily forecast unavailable.') + '</div>';
    }

    // Atmospheric Telemetry Tiles (Sun Path + Wind Compass + UV Scale + Humidity/Dew + Cloud Cover + Pressure + Visibility)
    var windVal = attrs.wind_speed !== undefined ? (Math.round(attrs.wind_speed) + ' ' + windUnit + formatCompassBearing(attrs.wind_bearing)) : '--';
    var windSub = attrs.wind_gust_speed !== undefined ? ('Gusts up to ' + Math.round(attrs.wind_gust_speed) + ' ' + windUnit) : 'Current surface wind';

    var uvVal = findUvIndexValue(attrs, hourly);
    var uvDisp = uvVal !== null ? ('' + (Math.round(uvVal * 10) / 10)) : '--';
    var uvRating = uvVal === null ? 'Unavailable' : (uvVal < 3 ? 'Low' : (uvVal < 6 ? 'Moderate' : (uvVal < 8 ? 'High' : (uvVal < 11 ? 'Very High' : 'Extreme'))));
    var uvPct = uvVal !== null ? Math.max(2, Math.min(98, Math.round((uvVal / 11) * 100))) : 0;
    var peakUv = (daily.length > 0 && daily[0].uv_index !== undefined) ? (' \u00B7 Peak ' + (Math.round(daily[0].uv_index * 10) / 10)) : '';

    var humVal = attrs.humidity !== undefined ? (Math.round(attrs.humidity) + '%') : '--';
    var dewSub = attrs.dew_point !== undefined ? ('Dew point ' + Math.round(attrs.dew_point) + tempUnit) : 'Relative humidity';

    var cloudNum = attrs.cloud_coverage !== undefined ? Math.round(attrs.cloud_coverage) : null;
    var cloudVal = cloudNum !== null ? (cloudNum + '%') : '--';
    var cloudSub = cloudNum !== null ? (cloudNum <= 15 ? 'Clear sky (' + (100 - cloudNum) + '% sunny)' : (cloudNum <= 55 ? 'Partly cloudy' : 'Mostly overcast')) : 'Sky coverage';

    // Everyday Comfort / Feels Like cue
    var feelsNum = attrs.apparent_temperature !== undefined ? parseFloat(attrs.apparent_temperature) : curNum;
    var feelsVal = feelsNum !== null ? (Math.round(feelsNum) + tempUnit) : '--';
    var feelsF = feelsNum !== null ? ((tempUnit.indexOf('C') !== -1) ? (feelsNum * 9 / 5 + 32) : feelsNum) : null;
    var comfortCue = 'Comfortable';
    if (feelsF !== null) {
      if (feelsF < 40) { comfortCue = 'Cold \u00B7 Heavy coat'; }
      else if (feelsF < 52) { comfortCue = 'Chilly \u00B7 Warm jacket'; }
      else if (feelsF < 64) { comfortCue = 'Cool \u00B7 Light jacket'; }
      else if (feelsF < 76) { comfortCue = 'Mild \u00B7 Comfortable'; }
      else if (feelsF < 86) { comfortCue = 'Warm \u00B7 T-shirt weather'; }
      else { comfortCue = 'Hot \u00B7 Stay hydrated'; }
    }

    // Everyday Rain Outlook (scans next 48h + 8-day forecast for the next meaningful rain window)
    var rainTileVal = Math.round(maxRain24) + '%';
    var rainTileSub = 'Dry next 24h';
    if (maxRain24 >= 20 && firstRainHour) {
      rainTileSub = 'Likely around ' + firstRainHour;
    } else {
      var nextRainDay = '';
      var nextRainPct = 0;
      for (var nr = 1; nr < daily.length; nr++) {
        var nrp = daily[nr].precipitation_probability !== undefined ? Math.round(daily[nr].precipitation_probability) : 0;
        if (nrp >= 25) {
          var nDt = new Date(daily[nr].datetime);
          nextRainDay = !isNaN(nDt.getTime()) ? dayNames[nDt.getDay()] : ('Day ' + (nr + 1));
          nextRainPct = nrp;
          break;
        }
      }
      if (nextRainDay) {
        rainTileSub = 'Next rain: ' + nextRainDay + ' (' + nextRainPct + '%)';
      } else if (daily.length > 1) {
        rainTileSub = 'Dry next ' + Math.min(8, daily.length) + ' days';
      }
    }

    var atmoHtml =
      buildMoonPhaseCardHtml(now) +
      '<div class="weather-atmo-grid">' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-atmo-head">' +
            '<div>' +
              '<div class="weather-metric-label"><i class="mdi mdi-weather-windy"></i>Wind</div>' +
              '<div class="weather-metric-val">' + escapeHtml(windVal) + '</div>' +
              '<div class="weather-metric-sub">' + escapeHtml(windSub) + '</div>' +
            '</div>' +
            buildWindCompassSvg(attrs.wind_bearing) +
          '</div>' +
        '</div>' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-metric-label"><i class="mdi mdi-white-balance-sunny"></i>UV Index</div>' +
          '<div class="weather-metric-val">' + escapeHtml(uvDisp) + ' <span style="font-size:15px;font-weight:600;color:#94a3b8;">' + escapeHtml(uvRating) + '</span></div>' +
          '<div class="weather-uv-bar"><div class="weather-uv-marker" style="left:' + uvPct + '%;"></div></div>' +
          '<div class="weather-metric-sub">' + escapeHtml(uvRating + peakUv) + '</div>' +
        '</div>' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-metric-label"><i class="mdi mdi-water-percent"></i>Humidity</div>' +
          '<div class="weather-metric-val">' + escapeHtml(humVal) + '</div>' +
          '<div class="weather-metric-sub">' + escapeHtml(dewSub) + '</div>' +
        '</div>' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-metric-label"><i class="mdi mdi-cloud-outline"></i>Cloud Cover</div>' +
          '<div class="weather-metric-val">' + escapeHtml(cloudVal) + '</div>' +
          '<div class="weather-metric-sub">' + escapeHtml(cloudSub) + '</div>' +
        '</div>' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-metric-label"><i class="mdi mdi-umbrella-outline"></i>Rain Outlook</div>' +
          '<div class="weather-metric-val">' + escapeHtml(rainTileVal) + '</div>' +
          '<div class="weather-metric-sub">' + escapeHtml(rainTileSub) + '</div>' +
        '</div>' +
        '<div class="weather-atmo-tile">' +
          '<div class="weather-metric-label"><i class="mdi mdi-thermometer-lines"></i>Feels Like</div>' +
          '<div class="weather-metric-val">' + escapeHtml(feelsVal) + '</div>' +
          '<div class="weather-metric-sub">' + escapeHtml(comfortCue) + '</div>' +
        '</div>' +
      '</div>';

    html +=
      '<div class="weather-lower-row">' +
        '<div class="weather-panel weather-lower-left">' +
          '<div class="weather-panel-head"><div class="energy-panel-title">' + Math.min(8, daily.length || 8) + '-Day Forecast</div><span style="font-size:13px;color:#94a3b8;">Select any day for details</span></div>' +
          dailyHtml +
        '</div>' +
        '<div class="weather-panel weather-lower-right">' +
          '<div class="weather-panel-head"><div class="energy-panel-title">Moon &amp; Atmosphere</div></div>' +
          atmoHtml +
        '</div>' +
      '</div>';

    bodyEl.innerHTML = html;

    var rangeBtns = bodyEl.querySelectorAll('[data-wrange]');
    for (var rb = 0; rb < rangeBtns.length; rb++) {
      rangeBtns[rb].onclick = function () {
        selectedWeatherRange = this.getAttribute('data-wrange');
        renderCurrentTab(true);
      };
    }
    var dayRows = bodyEl.querySelectorAll('[data-wday]');
    for (var dr = 0; dr < dayRows.length; dr++) {
      dayRows[dr].onclick = function () {
        selectedWeatherDayIdx = parseInt(this.getAttribute('data-wday'), 10) || 0;
        renderCurrentTab(true);
      };
    }
  }

  /* ==================== AMBIENT / WALL-DISPLAY MODE (FEATURE #5) ==================== */
  function getNextCalendarSummary() {
    if (!client || !client.states) { return null; }
    var best = null;
    var bestMs = 0;
    var nowMs = new Date().getTime();
    for (var id in client.states) {
      if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'calendar') { continue; }
      var st = client.states[id];
      var attrs = st && st.attributes ? st.attributes : null;
      if (!attrs || !attrs.message || !attrs.start_time) { continue; }
      var t = new Date(String(attrs.start_time).replace(' ', 'T')).getTime();
      if (isNaN(t) || t < (nowMs - 3600000)) { continue; }
      if (!best || t < bestMs) {
        best = { title: attrs.message, start: attrs.start_time, calendar: getFriendlyName(st) };
        bestMs = t;
      }
    }
    return best;
  }

  function getAmbientSlides(eSnap, w) {
    var slides = ['clock'];
    if (eSnap && eSnap.hasEnergy) { slides.push('energy'); }
    if (w) { slides.push('weather'); }
    slides.push('home');
    return slides;
  }

  function buildAmbientWeatherSlideHtml(now, w, indoorAvg) {
    var attrs = (w && w.attributes) ? w.attributes : {};
    var cond = (w && w.state) ? w.state : 'sunny';
    var tempUnit = attrs.temperature_unit || '\u00B0F';
    var curNum = attrs.temperature !== undefined ? parseFloat(attrs.temperature) : null;
    var curStr = (curNum !== null && !isNaN(curNum)) ? (Math.round(curNum) + tempUnit) : '--';
    var condLbl = formatWeatherCondLabel(cond);

    var hourly = (weatherForecastCache.entityId === (w && w.entity_id) && weatherForecastCache.hourly.length > 0)
      ? weatherForecastCache.hourly : [];
    var daily = (weatherForecastCache.entityId === (w && w.entity_id) && weatherForecastCache.daily.length > 0)
      ? weatherForecastCache.daily : (attrs.forecast || []);

    var todayHi = (daily.length > 0 && daily[0].temperature !== undefined) ? Math.round(daily[0].temperature) : null;
    var todayLo = (daily.length > 0 && daily[0].templow !== undefined) ? Math.round(daily[0].templow) : null;
    var hiLoStr = (todayHi !== null && todayLo !== null) ? ('H: ' + todayHi + tempUnit + ' \u00B7 L: ' + todayLo + tempUnit) : '';

    var indoorDeltaStr = '';
    if (indoorAvg !== null && curNum !== null && !isNaN(curNum)) {
      var diff = Math.round(indoorAvg - curNum);
      indoorDeltaStr = 'Indoors ' + indoorAvg + tempUnit + (diff === 0 ? ' (Same)' : (diff > 0 ? (' (+' + diff + '\u00B0)') : (' (' + diff + '\u00B0)')));
    } else if (indoorAvg !== null) {
      indoorDeltaStr = 'Indoors ' + indoorAvg + tempUnit;
    }

    // Wind compass helper
    var windDirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    var windBear = attrs.wind_bearing !== undefined ? windDirs[Math.round(((parseFloat(attrs.wind_bearing) % 360) + 360) % 360 / 45) % 8] : '';
    var feels = attrs.apparent_temperature !== undefined ? Math.round(attrs.apparent_temperature) + tempUnit : null;
    var hum = attrs.humidity !== undefined ? Math.round(attrs.humidity) + '%' : null;
    var dew = attrs.dew_point !== undefined ? Math.round(attrs.dew_point) + tempUnit : null;
    var wind = attrs.wind_speed !== undefined ? (Math.round(attrs.wind_speed) + ' ' + (attrs.wind_speed_unit || 'mph') + (windBear ? (' ' + windBear) : '')) : null;
    var cloud = attrs.cloud_coverage !== undefined ? Math.round(attrs.cloud_coverage) + '%' : null;
    var uv = attrs.uv_index !== undefined ? parseFloat(attrs.uv_index).toFixed(1) : null;

    var sunSt = (client && client.states) ? client.states['sun.sun'] : null;
    var sunAttrs = sunSt ? (sunSt.attributes || {}) : {};
    var riseDt = sunAttrs.next_rising ? new Date(sunAttrs.next_rising) : null;
    var setDt = sunAttrs.next_setting ? new Date(sunAttrs.next_setting) : null;
    var riseH = riseDt && !isNaN(riseDt.getTime()) ? (riseDt.getHours() + riseDt.getMinutes() / 60) : 6.8;
    var setH = setDt && !isNaN(setDt.getTime()) ? (setDt.getHours() + setDt.getMinutes() / 60) : 17.5;
    function ambNightCond(rawCond, isoStr) {
      var lc = (rawCond || '').toLowerCase();
      if (lc !== 'sunny') { return lc; }
      var dt = isoStr ? new Date(isoStr) : now;
      if (isNaN(dt.getTime())) { return lc; }
      var hDec = dt.getHours() + (dt.getMinutes() / 60);
      return (hDec < riseH || hDec >= setH) ? 'clear-night' : 'sunny';
    }

    // Full current day (12 AM - 11 PM) by combining today's observed HA history + today's remaining hourly forecast
    var todayHist = (weatherForecastCache.entityId === (w && w.entity_id) && weatherForecastCache.todayHistory && weatherForecastCache.todayHistory.length > 0)
      ? weatherForecastCache.todayHistory : [];
    var futureHoursAll = [];
    var nowMs = now.getTime();
    var todayY = now.getFullYear();
    var todayM = now.getMonth();
    var todayD = now.getDate();
    var curHour = now.getHours();
    var maxRain24 = 0;
    var maxRainTime = '';
    var futureByHour = {};
    for (var fi = 0; fi < hourly.length; fi++) {
      var hDt = new Date(hourly[fi].datetime);
      if (isNaN(hDt.getTime()) || hDt.getTime() > (nowMs + 900000)) {
        if (futureHoursAll.length < 12) { futureHoursAll.push(hourly[fi]); }
        if (futureHoursAll.length <= 24) {
          var rp = hourly[fi].precipitation_probability !== undefined ? Math.round(hourly[fi].precipitation_probability) : 0;
          if (rp > maxRain24) { maxRain24 = rp; maxRainTime = formatHourLabel(hourly[fi].datetime); }
        }
      }
      if (!isNaN(hDt.getTime()) && hDt.getFullYear() === todayY && hDt.getMonth() === todayM && hDt.getDate() === todayD) {
        futureByHour[hDt.getHours()] = hourly[fi];
      }
    }
    var rainOutlookStr = maxRain24 >= 15 ? (maxRain24 + '% ' + maxRainTime) : 'Dry (' + maxRain24 + '%)';

    var histByHour = {};
    for (var thi = 0; thi < todayHist.length; thi++) {
      var thDt = new Date(todayHist[thi].datetime);
      if (!isNaN(thDt.getTime()) && thDt.getFullYear() === todayY && thDt.getMonth() === todayM && thDt.getDate() === todayD) {
        histByHour[thDt.getHours()] = todayHist[thi];
      }
    }

    var fullDayItems = [];
    var hasFullDay = false;
    var lastValidTemp = (curNum !== null && !isNaN(curNum)) ? curNum : null;
    for (var dh = 0; dh < 24; dh++) {
      var slotDt = new Date(todayY, todayM, todayD, dh, 0, 0, 0);
      if (dh < curHour) {
        if (histByHour[dh]) {
          hasFullDay = true;
          lastValidTemp = histByHour[dh].temperature;
          fullDayItems.push({
            datetime: slotDt.toISOString(),
            condition: histByHour[dh].condition || cond,
            temperature: histByHour[dh].temperature,
            precipitation_probability: histByHour[dh].precipitation_probability || 0
          });
        }
      } else if (dh === curHour) {
        var curSlotTemp = (curNum !== null && !isNaN(curNum)) ? curNum : (histByHour[dh] ? histByHour[dh].temperature : (futureByHour[dh] ? futureByHour[dh].temperature : lastValidTemp));
        if (curSlotTemp !== null) {
          lastValidTemp = curSlotTemp;
          fullDayItems.push({
            datetime: slotDt.toISOString(),
            condition: cond,
            temperature: curSlotTemp,
            precipitation_probability: (futureByHour[dh] && futureByHour[dh].precipitation_probability) ? futureByHour[dh].precipitation_probability : 0
          });
        }
      } else {
        if (futureByHour[dh]) {
          lastValidTemp = futureByHour[dh].temperature;
          fullDayItems.push({
            datetime: slotDt.toISOString(),
            condition: futureByHour[dh].condition || cond,
            temperature: futureByHour[dh].temperature,
            precipitation_probability: futureByHour[dh].precipitation_probability || 0
          });
        } else if (lastValidTemp !== null && fullDayItems.length > 0) {
          fullDayItems.push({
            datetime: slotDt.toISOString(),
            condition: cond,
            temperature: lastValidTemp,
            precipitation_probability: 0
          });
        }
      }
    }

    var chartSeries = (fullDayItems.length >= 6 && (hasFullDay || curHour <= 1)) ? fullDayItems : futureHoursAll;
    var chartTitle = (chartSeries === fullDayItems)
      ? 'Today \u00B7 Full-Day Temperature & Rain Chance'
      : 'Next 12 Hours \u00B7 Temperature & Rain Chance';

    var pills = [];
    if (feels) { pills.push('<div class="amb-stat-chip"><span>Feels Like</span><strong>' + escapeHtml(feels) + '</strong></div>'); }
    if (hum) { pills.push('<div class="amb-stat-chip"><span>Humidity</span><strong>' + escapeHtml(hum) + '</strong></div>'); }
    if (dew) { pills.push('<div class="amb-stat-chip"><span>Dew Point</span><strong>' + escapeHtml(dew) + '</strong></div>'); }
    if (wind) { pills.push('<div class="amb-stat-chip"><span>Wind</span><strong>' + escapeHtml(wind) + '</strong></div>'); }
    if (cloud) { pills.push('<div class="amb-stat-chip"><span>Cloud Cover</span><strong>' + escapeHtml(cloud) + '</strong></div>'); }
    else if (uv !== null) { pills.push('<div class="amb-stat-chip"><span>UV Index</span><strong>' + escapeHtml(uv) + '</strong></div>'); }
    pills.push('<div class="amb-stat-chip"><span>Next 24h Rain</span><strong>' + escapeHtml(rainOutlookStr) + '</strong></div>');

    var chartHtml = chartSeries.length >= 4
      ? '<div class="amb-w-chart-box">' + buildWeatherHourlyChartSvg(chartSeries, tempUnit, {
          ambient: true,
          width: 780,
          height: 345,
          nowMs: nowMs,
          nowTemp: curNum
        }) + '</div>'
      : '';

    var stripHours = futureHoursAll.slice(0, 7);
    var hrHtml = '<div class="amb-hourly-strip">';
    hrHtml +=
      '<div class="amb-hr-col is-now">' +
        '<div class="amb-hr-t">Now</div>' +
        '<div>' + buildWeatherIconSvg(cond, 34) + '</div>' +
        '<div class="amb-hr-v">' + escapeHtml(curStr) + '</div>' +
        '<div class="amb-hr-rain">&nbsp;</div>' +
      '</div>';
    for (var hi = 0; hi < stripHours.length; hi++) {
      var hItem = stripHours[hi];
      var hCond = ambNightCond(hItem.condition, hItem.datetime);
      var pop = hItem.precipitation_probability !== undefined ? Math.round(hItem.precipitation_probability) : 0;
      hrHtml +=
        '<div class="amb-hr-col">' +
          '<div class="amb-hr-t">' + escapeHtml(formatHourLabel(hItem.datetime)) + '</div>' +
          '<div>' + buildWeatherIconSvg(hCond, 32) + '</div>' +
          '<div class="amb-hr-v">' + (hItem.temperature !== undefined ? (Math.round(hItem.temperature) + tempUnit) : '--') + '</div>' +
          (pop >= 15 ? '<div class="amb-hr-rain"><i class="mdi mdi-water"></i>' + pop + '%</div>' : '<div class="amb-hr-rain">&nbsp;</div>') +
        '</div>';
    }
    hrHtml += '</div>';

    // 5-day forecast bars (compact so Sun/Moon + 5-Day + Indoor Room Climates breathe cleanly!)
    var dHtml = '<div class="amb-daily-list">';
    var dLim = Math.min(5, daily.length);
    if (dLim > 0) {
      var minAll = 999;
      var maxAll = -999;
      for (var di = 0; di < dLim; di++) {
        var lo0 = daily[di].templow !== undefined ? daily[di].templow : daily[di].temperature;
        var hi0 = daily[di].temperature;
        if (lo0 !== undefined && lo0 < minAll) { minAll = lo0; }
        if (hi0 !== undefined && hi0 > maxAll) { maxAll = hi0; }
      }
      var span = Math.max(1, maxAll - minAll);
      var dNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
      for (var dj = 0; dj < dLim; dj++) {
        var dy = daily[dj];
        var dt = new Date(dy.datetime);
        var dLbl = dj === 0 ? 'Today' : (isNaN(dt.getTime()) ? ('D' + (dj + 1)) : dNames[dt.getDay()]);
        var dCond = (dy.condition || '').toLowerCase();
        if (dCond === 'clear-night') { dCond = 'sunny'; }
        var loV = dy.templow !== undefined ? dy.templow : dy.temperature;
        var hiV = dy.temperature;
        var dPop = dy.precipitation_probability !== undefined ? Math.round(dy.precipitation_probability) : 0;
        var lPct = loV !== undefined ? Math.round(((loV - minAll) / span) * 100) : 0;
        var wPct = (loV !== undefined && hiV !== undefined) ? Math.max(14, Math.round(((hiV - loV) / span) * 100)) : 50;
        var dotHtml = '';
        if (dj === 0 && curNum !== null) {
          var cPct = Math.max(lPct, Math.min(lPct + wPct, Math.round(((curNum - minAll) / span) * 100)));
          dotHtml = '<div class="cw-d-dot" style="left:' + cPct + '%;"></div>';
        }
        dHtml +=
          '<div class="cw-daily-row amb-d-row">' +
            '<div class="cw-d-day" style="width:58px;">' + escapeHtml(dLbl) + '</div>' +
            '<div class="cw-d-ic">' + buildWeatherIconSvg(dCond, 24) + '</div>' +
            '<div class="amb-d-pop">' + (dPop >= 15 ? ('<i class="mdi mdi-water"></i>' + dPop + '%') : '') + '</div>' +
            '<div class="cw-d-lo">' + (loV !== undefined ? (Math.round(loV) + tempUnit) : '--') + '</div>' +
            '<div class="cw-d-track"><div class="cw-d-fill" style="left:' + lPct + '%;width:' + wPct + '%;"></div>' + dotHtml + '</div>' +
            '<div class="cw-d-hi">' + (hiV !== undefined ? (Math.round(hiV) + tempUnit) : '--') + '</div>' +
          '</div>';
      }
    }
    dHtml += '</div>';

    var roomClimatesPanelHtml = buildAmbientRoomClimatesPanelHtml();

    return (
      '<div class="ambient-split-2">' +
        '<div class="ambient-panel amb-weather-hero-panel">' +
          '<div class="amb-w-hero-top">' +
            '<div>' + buildWeatherIconSvg(cond, 104) + '</div>' +
            '<div class="amb-w-hero-txt">' +
              '<div class="amb-w-big-temp">' + escapeHtml(curStr) + '</div>' +
              '<div class="amb-w-big-cond">' + escapeHtml(condLbl) + (hiLoStr ? (' <span class="amb-w-hilo">' + escapeHtml(hiLoStr) + '</span>') : '') + '</div>' +
            '</div>' +
            (indoorDeltaStr ? '<div class="amb-w-indoor-pill"><i class="mdi mdi-home-thermometer"></i><span>' + escapeHtml(indoorDeltaStr) + '</span></div>' : '') +
          '</div>' +
          '<div class="amb-stat-row amb-w-metrics">' + pills.join('') + '</div>' +
          '<div class="amb-sub-title" style="margin:12px 0 6px 0;">' + chartTitle + '</div>' +
          chartHtml +
          hrHtml +
        '</div>' +
        '<div class="ambient-col-stack">' +
          '<div class="ambient-panel amb-astro-pair">' +
            '<div class="amb-astro-half">' + buildSunArcSvg(sunSt, now) + '</div>' +
            '<div class="amb-astro-half">' + buildMoonPhaseCardHtml(now, true) + '</div>' +
          '</div>' +
          '<div class="ambient-panel amb-outlook-compact">' +
            '<div class="amb-sub-title" style="margin:0 0 6px 0;">' + dLim + '-Day Outlook</div>' +
            dHtml +
          '</div>' +
          roomClimatesPanelHtml +
        '</div>' +
      '</div>'
    );
  }

  function buildAmbientEnergySlideHtml(now, eSnap) {
    var rightBottomHtml = yearlyNetCurvesCache.length >= 2
      ? buildYearlyNetPanelHtml(now, true)
      : (energyHistoryCache.length > 0
        ? buildEnergyPastYearsSectionHtml(eSnap, now, true)
        : '<div class="ambient-panel">' +
            '<div class="amb-sub-title" style="margin-top:0;">Today\u2019s Totals</div>' +
            '<div class="amb-stat-row">' +
              '<div class="amb-stat-chip solar"><span>Solar</span><strong>' + escapeHtml(formatKwh(eSnap.solarKwh)) + '</strong></div>' +
              '<div class="amb-stat-chip"><span>Home</span><strong>' + escapeHtml(formatKwh(eSnap.houseKwh)) + '</strong></div>' +
              '<div class="amb-stat-chip"><span>Grid In</span><strong>' + escapeHtml(formatKwh(eSnap.gridInKwh)) + '</strong></div>' +
              '<div class="amb-stat-chip bat"><span>Grid Out</span><strong>' + escapeHtml(formatKwh(eSnap.gridOutKwh)) + '</strong></div>' +
            '</div>' +
          '</div>');

    return (
      '<div class="ambient-split-2">' +
        '<div class="ambient-panel amb-energy-left">' +
          '<div class="amb-sub-title" style="margin-top:0;">Today\u2019s Energy Distribution &amp; Live Power</div>' +
          '<div class="amb-flow-wrap">' + buildEnergyFlowSvg(eSnap, 'today') + '</div>' +
          '<div class="amb-vbars-wrap">' + buildVerticalPowerBarsHtml(eSnap) + '</div>' +
        '</div>' +
        '<div class="ambient-col-stack">' +
          '<div class="amb-gauge-box">' + buildNetGridGaugeCardHtml(eSnap, true) + '</div>' +
          '<div style="flex:1;display:-webkit-flex;display:flex;flex-direction:column;">' + rightBottomHtml + '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildRoomClimateRingSvg(temp, color, compact) {
    var size = compact ? 74 : 112;
    var cx = compact ? 37 : 56;
    var cy = compact ? 38 : 56;
    var r = compact ? 28 : 42;
    var sw = compact ? 6 : 8;
    var startDeg = 225;
    var sweepTotal = 270;

    function polar(deg) {
      var rad = (deg * Math.PI) / 180;
      return {
        x: cx + Math.cos(rad) * r,
        y: cy - Math.sin(rad) * r
      };
    }

    function arcPath(dStart, dEnd, sweepLen) {
      var p1 = polar(dStart);
      var p2 = polar(dEnd);
      var largeArc = sweepLen > 180 ? 1 : 0;
      return 'M ' + p1.x.toFixed(1) + ' ' + p1.y.toFixed(1) +
        ' A ' + r + ' ' + r + ' 0 ' + largeArc + ' 1 ' + p2.x.toFixed(1) + ' ' + p2.y.toFixed(1);
    }

    var trackD = arcPath(startDeg, -45, sweepTotal);
    var activeHtml = '';
    var valTxt = '--';
    if (temp !== null && !isNaN(temp)) {
      valTxt = Math.round(temp) + '\u00B0';
      var frac = (temp - 50) / 35;
      if (frac < 0.04) { frac = 0.04; }
      if (frac > 1) { frac = 1; }
      var curSweep = frac * sweepTotal;
      var endDeg = startDeg - curSweep;
      var activeD = arcPath(startDeg, endDeg, curSweep);
      var dotP = polar(endDeg);
      activeHtml =
        '<path d="' + activeD + '" fill="none" stroke="' + color + '" stroke-width="' + (sw + 5) + '" stroke-linecap="round" opacity="0.22"/>' +
        '<path d="' + activeD + '" fill="none" stroke="' + color + '" stroke-width="' + sw + '" stroke-linecap="round"/>' +
        '<circle cx="' + dotP.x.toFixed(1) + '" cy="' + dotP.y.toFixed(1) + '" r="' + (compact ? '3.4' : '4.6') + '" fill="#ffffff" stroke="' + color + '" stroke-width="1.8"/>';
    }

    return (
      '<svg viewBox="0 0 ' + size + ' ' + (compact ? 68 : 106) + '" width="' + size + '" height="' + (compact ? 68 : 106) + '">' +
        '<path d="' + trackD + '" fill="none" stroke="rgba(148,163,184,0.16)" stroke-width="' + sw + '" stroke-linecap="round"/>' +
        activeHtml +
        '<text x="' + cx + '" y="' + (compact ? 45 : 64) + '" text-anchor="middle" fill="#ffffff" font-size="' + (compact ? 20 : 28) + '" font-weight="700">' + escapeHtml(valTxt) + '</text>' +
      '</svg>'
    );
  }

  function buildAmbientRoomClimatesPanelHtml() {
    var rooms = getRoomClimateSummaries();
    if (!rooms || rooms.length === 0) { return ''; }
    var maxRooms = Math.min(8, rooms.length);
    var shown = rooms.slice(0, maxRooms);

    // Detect Fahrenheit vs Celsius dynamically (100% generic across any HA locale)
    var validTemps = [];
    var sumT = 0;
    for (var vi = 0; vi < shown.length; vi++) {
      if (shown[vi].temp !== null && !isNaN(shown[vi].temp)) {
        validTemps.push(shown[vi].temp);
        sumT += shown[vi].temp;
      }
    }
    var avgT = validTemps.length > 0 ? Math.round(sumT / validTemps.length) : null;
    var isC = avgT !== null && avgT < 42;
    var comfLo = isC ? 19 : 66;
    var comfHi = isC ? 22.5 : 72;
    var minS = isC ? 14 : 56;
    var maxS = isC ? 28 : 80;
    for (var ti = 0; ti < validTemps.length; ti++) {
      if (validTemps[ti] - 2 < minS) { minS = Math.floor(validTemps[ti] - 2); }
      if (validTemps[ti] + 2 > maxS) { maxS = Math.ceil(validTemps[ti] + 2); }
    }
    var span = Math.max(1, maxS - minS);
    var pctOf = function (v) {
      var p = ((v - minS) / span) * 100;
      if (p < 0) { p = 0; }
      if (p > 100) { p = 100; }
      return p;
    };

    var comfLeftPct = pctOf(comfLo);
    var comfWidthPct = Math.max(8, pctOf(comfHi) - comfLeftPct);

    // Sort warmest to coolest for effortless at-a-glance comparison across all rooms
    var sorted = shown.slice().sort(function (a, b) {
      var ta = a.temp !== null ? a.temp : -999;
      var tb = b.temp !== null ? b.temp : -999;
      return tb - ta;
    });

    var rowsHtml = '';
    for (var ri = 0; ri < sorted.length; ri++) {
      var rm = sorted[ri];
      var tVal = rm.temp;
      var tColor = '#38bdf8';
      var tCls = 'cool';
      var deltaStr = '--';
      var deltaCls = 'opt';
      var barFillHtml = '';
      var dotHtml = '';

      if (tVal !== null && !isNaN(tVal)) {
        var tCmp = isC ? (Math.round(tVal * 10) / 10) : Math.round(tVal);
        var pVal = pctOf(tCmp);
        if (tCmp >= (isC ? 24.5 : 76)) {
          tColor = '#fb7185';
          tCls = 'hot';
          var dHot = Math.round(tCmp - comfHi);
          deltaStr = '+' + Math.max(1, dHot) + '\u00B0';
          deltaCls = 'hot';
        } else if (tCmp > comfHi) {
          tColor = '#f59e0b';
          tCls = 'warm';
          var dWarm = Math.round(tCmp - comfHi);
          deltaStr = '+' + Math.max(1, dWarm) + '\u00B0';
          deltaCls = 'warm';
        } else if (tCmp >= comfLo) {
          tColor = '#22c55e';
          tCls = 'opt';
          deltaStr = 'Ideal';
          deltaCls = 'opt';
        } else {
          tColor = '#38bdf8';
          tCls = 'cool';
          var dCool = Math.round(comfLo - tCmp);
          deltaStr = '-' + Math.max(1, dCool) + '\u00B0';
          deltaCls = 'cool';
        }

        // Visual deviation bar connecting the room temp to the Comfort Zone edge when outside comfort
        if (tCmp < comfLo) {
          barFillHtml = '<div class="amb-rc-dev is-cool" style="left:' + pVal.toFixed(1) + '%;width:' + Math.max(1.5, comfLeftPct - pVal).toFixed(1) + '%;"></div>';
        } else if (tCmp > comfHi) {
          var comfRightPct = comfLeftPct + comfWidthPct;
          barFillHtml = '<div class="amb-rc-dev is-' + tCls + '" style="left:' + comfRightPct.toFixed(1) + '%;width:' + Math.max(1.5, pVal - comfRightPct).toFixed(1) + '%;"></div>';
        }
        dotHtml = '<div class="amb-rc-dot is-' + tCls + '" style="left:' + pVal.toFixed(1) + '%;"></div>';
      }

      var humHtml = '';
      if (rm.hum !== null && !isNaN(rm.hum)) {
        var hPct = Math.max(0, Math.min(100, Math.round(rm.hum)));
        var hCol = hPct < 35 ? '#fbbf24' : (hPct <= 55 ? '#38bdf8' : '#818cf8');
        humHtml = '<span class="amb-rc-hum"><i class="mdi mdi-water-percent" style="color:' + hCol + ';"></i>' + hPct + '%</span>';
      }

      rowsHtml +=
        '<div class="amb-rc-row">' +
          '<div class="amb-rc-name">' + escapeHtml(rm.name) + '</div>' +
          '<div class="amb-rc-bar-col">' +
            '<div class="amb-rc-track">' +
              barFillHtml +
              dotHtml +
            '</div>' +
          '</div>' +
          '<div class="amb-rc-vals">' +
            '<span class="amb-rc-temp is-' + tCls + '">' + (tVal !== null ? (Math.round(tVal) + '\u00B0') : '--') + '</span>' +
            '<span class="amb-rc-delta is-' + deltaCls + '">' + escapeHtml(deltaStr) + '</span>' +
            humHtml +
          '</div>' +
        '</div>';
    }

    var scaleTicks = isC ? [14, 17, 19, 22.5, 25, 28] : [56, 61, 66, 72, 76, 80];
    var ticksHtml = '';
    for (var si = 0; si < scaleTicks.length; si++) {
      var sv = scaleTicks[si];
      if (sv < minS || sv > maxS) { continue; }
      var isEdge = (sv === comfLo || sv === comfHi);
      ticksHtml += '<span class="amb-rc-tick' + (isEdge ? ' is-comf' : '') + '" style="left:' + pctOf(sv).toFixed(1) + '%;">' + Math.round(sv) + '\u00B0</span>';
    }

    return (
      '<div class="ambient-panel amb-weather-rooms-panel">' +
        '<div class="amb-rc-header">' +
          '<div class="amb-sub-title" style="margin:0;">Indoor Room Climates</div>' +
          '<div class="amb-rc-legend">' +
            '<span class="amb-rc-comf-pill"><span class="amb-rc-comf-swatch"></span>Comfort ' + Math.round(comfLo) + '\u00B0\u2013' + Math.round(comfHi) + '\u00B0</span>' +
            (avgT !== null ? '<span class="amb-rc-avg">Avg <strong>' + avgT + '\u00B0</strong></span>' : '') +
          '</div>' +
        '</div>' +
        '<div class="amb-rc-chart">' +
          '<div class="amb-rc-band-layer">' +
            '<div class="amb-rc-name-spacer"></div>' +
            '<div class="amb-rc-band-track">' +
              '<div class="amb-rc-comf-zone" style="left:' + comfLeftPct.toFixed(1) + '%;width:' + comfWidthPct.toFixed(1) + '%;"></div>' +
            '</div>' +
            '<div class="amb-rc-vals-spacer"></div>' +
          '</div>' +
          '<div class="amb-rc-rows">' + rowsHtml + '</div>' +
        '</div>' +
        '<div class="amb-rc-axis-row">' +
          '<div class="amb-rc-name-spacer"></div>' +
          '<div class="amb-rc-axis-track">' + ticksHtml + '</div>' +
          '<div class="amb-rc-vals-spacer"></div>' +
        '</div>' +
      '</div>'
    );
  }

  function buildAmbientHomeSlideHtml(now, fullDateStr, timeStr, peopleHtml) {
    var months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var shortMonths = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    var y = now.getFullYear();
    var m = now.getMonth();
    var todayDate = now.getDate();

    function makeKey(yr, mo, dy) {
      var mm = mo + 1;
      return yr + '-' + (mm < 10 ? '0' + mm : '' + mm) + '-' + (dy < 10 ? '0' + dy : '' + dy);
    }

    var firstDay = new Date(y, m, 1).getDay();
    var daysInMonth = new Date(y, m + 1, 0).getDate();
    var daysInPrev = new Date(y, m, 0).getDate();
    var totalRows = (firstDay + daysInMonth) <= 35 ? 5 : 6;
    var totalCells = totalRows * 7;
    var cells = [];

    for (var p = firstDay - 1; p >= 0; p--) {
      var pd = daysInPrev - p;
      var pm = m === 0 ? 11 : m - 1;
      var py = m === 0 ? y - 1 : y;
      cells.push({ num: pd, mo: pm, other: true, today: false, dk: makeKey(py, pm, pd) });
    }
    for (var d = 1; d <= daysInMonth; d++) {
      cells.push({ num: d, mo: m, other: false, today: d === todayDate, dk: makeKey(y, m, d) });
    }
    var nextDay = 1;
    var nm = m === 11 ? 0 : m + 1;
    var ny = m === 11 ? y + 1 : y;
    while (cells.length < totalCells) {
      cells.push({ num: nextDay, mo: nm, other: true, today: false, dk: makeKey(ny, nm, nextDay) });
      nextDay++;
    }

    var todayDk = makeKey(y, m, todayDate);

    // Group all cached calendar events by YYYY-MM-DD so each day box renders its events directly inside
    var allEvs = calendarMonthCache.allEvents || [];
    var eventsByDk = {};
    for (var ei = 0; ei < allEvs.length; ei++) {
      var ev = allEvs[ei];
      if (!ev || !ev.dk) { continue; }
      if (!eventsByDk[ev.dk]) { eventsByDk[ev.dk] = []; }
      eventsByDk[ev.dk].push(ev);
    }

    var maxChipsPerCell = totalRows === 5 ? 4 : 3;
    var gridHtml =
      '<div class="amb-cal-dow-row">' +
        '<div class="is-wknd">Sunday</div><div>Monday</div><div>Tuesday</div><div>Wednesday</div><div>Thursday</div><div>Friday</div><div class="is-wknd">Saturday</div>' +
      '</div>';

    for (var r = 0; r < totalRows; r++) {
      gridHtml += '<div class="amb-cal-week-row">';
      for (var c = 0; c < 7; c++) {
        var cell = cells[r * 7 + c];
        var dayEvs = eventsByDk[cell.dk] || [];
        var isPast = cell.dk < todayDk && !cell.other;
        var isWknd = (c === 0 || c === 6);
        var cls = 'amb-cal-cell' +
          (cell.other ? ' is-other' : '') +
          (cell.today ? ' is-today' : '') +
          (isPast ? ' is-past' : '') +
          (isWknd ? ' is-wknd' : '') +
          (dayEvs.length > 0 ? ' has-evs' : '');

        var numLabel = (cell.other && cell.num === 1) ? (shortMonths[cell.mo] + ' 1') : ('' + cell.num);

        var chipsHtml = '';
        var showCount = Math.min(dayEvs.length, maxChipsPerCell);
        for (var ci = 0; ci < showCount; ci++) {
          var item = dayEvs[ci];
          var kCls = item.kind || 'family';
          var kIcon = kCls === 'birthday' ? 'mdi-gift-outline' : (kCls === 'holiday' ? 'mdi-star-four-points' : 'mdi-calendar-blank');
          var tPrefix = (item.timeLbl && item.timeLbl !== 'All Day') ? ('<span class="amb-cal-ev-t">' + escapeHtml(item.timeLbl) + '</span>') : '';
          chipsHtml +=
            '<div class="amb-cal-ev-chip ' + kCls + '">' +
              '<i class="mdi ' + kIcon + '"></i>' +
              tPrefix +
              '<span class="amb-cal-ev-txt">' + escapeHtml(item.summary) + '</span>' +
            '</div>';
        }
        if (dayEvs.length > maxChipsPerCell) {
          chipsHtml += '<div class="amb-cal-ev-more">+' + (dayEvs.length - maxChipsPerCell) + ' more</div>';
        }

        gridHtml +=
          '<div class="' + cls + '">' +
            '<div class="amb-cal-cell-head">' +
              '<span class="amb-cal-num">' + escapeHtml(numLabel) + '</span>' +
              (cell.today ? '<span class="amb-cal-today-tag">TODAY</span>' : '') +
            '</div>' +
            '<div class="amb-cal-cell-evs">' + chipsHtml + '</div>' +
          '</div>';
      }
      gridHtml += '</div>';
    }

    return (
      '<div class="amb-cal-full">' +
        '<div class="amb-cal-header">' +
          '<div class="amb-cal-month-title">' +
            '<i class="mdi mdi-calendar-month" style="color:#38bdf8;margin-right:12px;"></i>' +
            escapeHtml(months[m] + ' ' + y) +
          '</div>' +
          '<div class="amb-cal-head-right">' +
            '<div class="amb-cal-legend">' +
              '<span><i class="amb-cal-leg-dot family"></i>Family</span>' +
              '<span><i class="amb-cal-leg-dot birthday"></i>Birthdays</span>' +
              '<span><i class="amb-cal-leg-dot holiday"></i>Holidays</span>' +
            '</div>' +
            (peopleHtml ? ('<div class="ambient-people" style="margin-right:12px;">' + peopleHtml + '</div>') : '') +
            '<div class="ambient-top-clock" style="margin-left:0;"><strong>' + escapeHtml(timeStr || '') + '</strong><span>' + escapeHtml(fullDateStr) + '</span></div>' +
          '</div>' +
        '</div>' +
        '<div class="amb-cal-grid-wrap rows-' + totalRows + '">' + gridHtml + '</div>' +
      '</div>'
    );
  }

  function renderAmbientMode() {
    var stage = document.getElementById('ambient-stage');
    if (!stage) { return; }

    var now = new Date();
    var h = now.getHours();
    var m = now.getMinutes();
    var ampm = h >= 12 ? 'PM' : 'AM';
    h = h % 12;
    if (h === 0) { h = 12; }
    var timeStr = h + ':' + (m < 10 ? '0' + m : '' + m) + ' ' + ampm;
    var fullDays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    var fullMonths = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
    var dateStr = fullDays[now.getDay()] + ', ' + fullMonths[now.getMonth()] + ' ' + now.getDate();
    var fullDateStr = fullMonths[now.getMonth()] + ' ' + now.getDate() + ', ' + now.getFullYear();

    var w = getPrimaryWeatherEntity();
    var eSnap = getEnergySnapshot();
    var indoorAvg = getIndoorAvgTemp();
    var slides = getAmbientSlides(eSnap, w);
    var safeIdx = ((ambientSlideIdx % slides.length) + slides.length) % slides.length;
    ambientSlideIdx = safeIdx;
    var slideId = slides[safeIdx];

    var ov = document.getElementById('ambient-overlay');
    if (ov && ambientActive) {
      ov.className = 'ambient-overlay slide-' + (safeIdx % 4) + (slideId === 'home' ? ' is-cal-fullscreen' : '');
    }

    // Presence pills (person.*)
    var peopleHtml = '';
    if (client && client.states) {
      for (var pid in client.states) {
        if (!client.states.hasOwnProperty(pid) || getDomain(pid) !== 'person') { continue; }
        var pst = client.states[pid];
        if (!pst || pst.state === 'unavailable' || pst.state === 'unknown') { continue; }
        var isHome = pst.state === 'home';
        var pLbl = isHome ? 'Home' : (pst.state === 'not_home' ? 'Away' : pst.state);
        peopleHtml += '<div class="ambient-person-pill' + (isHome ? ' is-home' : '') + '"><span class="ambient-person-dot"></span>' + escapeHtml(getFriendlyName(pst)) + ' \u00B7 ' + escapeHtml(pLbl) + '</div>';
      }
    }

    var slideNames = {
      clock: 'Clock & Pulse',
      energy: 'Energy & Past Years',
      weather: 'Weather & Sky',
      home: 'Calendar & Events'
    };

    var bodyHtml = '';
    if (slideId === 'clock') {
      var weatherParts = [];
      if (w) {
        var wa = w.attributes || {};
        var wMdi = getWeatherMdiIcon(w.state);
        var wTemp = wa.temperature !== undefined ? (Math.round(wa.temperature) + (wa.temperature_unit || '\u00B0')) : '';
        weatherParts.push('<i class="mdi mdi-' + wMdi + '"></i><span>' + escapeHtml(wTemp + ' ' + formatWeatherCondLabel(w.state)) + '</span>');
      }
      if (indoorAvg !== null) {
        weatherParts.push('<i class="mdi mdi-home-thermometer" style="color:#4ade80;"></i><span>Indoor ' + indoorAvg + '\u00B0</span>');
      }
      var weatherRowHtml = weatherParts.length > 0
        ? '<div class="ambient-weather-row">' + weatherParts.join('<span class="ambient-weather-sep">|</span>') + '</div>'
        : '';

      var dockHtml = '';
      if (eSnap.hasEnergy) {
        if (eSnap.solarKw !== null) {
          dockHtml +=
            '<div class="ambient-dock-card">' +
              '<div class="ambient-dock-icon solar"><i class="mdi mdi-solar-power-variant"></i></div>' +
              '<div><div class="ambient-dock-label">Solar</div><div class="ambient-dock-val">' + escapeHtml(formatPower(eSnap.solarKw)) + '</div>' +
              (eSnap.solarKwh !== null ? '<div class="ambient-dock-sub">Today ' + escapeHtml(formatKwh(eSnap.solarKwh)) + '</div>' : '') + '</div>' +
            '</div>';
        }
        if (eSnap.batSoc !== null) {
          dockHtml +=
            '<div class="ambient-dock-card">' +
              '<div class="ambient-dock-icon battery"><i class="mdi mdi-battery-charging-80"></i></div>' +
              '<div><div class="ambient-dock-label">Battery</div><div class="ambient-dock-val">' + Math.round(eSnap.batSoc) + '%</div>' +
              '<div class="ambient-dock-sub">' + escapeHtml(eSnap.batKw !== null && eSnap.batKw < -0.02 ? 'Charging' : (eSnap.batKw !== null && eSnap.batKw > 0.02 ? 'Discharging' : 'Standby')) + '</div></div>' +
            '</div>';
        }
        if (eSnap.houseKw !== null) {
          dockHtml +=
            '<div class="ambient-dock-card">' +
              '<div class="ambient-dock-icon house"><i class="mdi mdi-home-lightning-bolt"></i></div>' +
              '<div><div class="ambient-dock-label">House Load</div><div class="ambient-dock-val">' + escapeHtml(formatPower(eSnap.houseKw)) + '</div>' +
              (eSnap.houseKwh !== null ? '<div class="ambient-dock-sub">Today ' + escapeHtml(formatKwh(eSnap.houseKwh)) + '</div>' : '') + '</div>' +
            '</div>';
        }
      }

      var allLights = getLightEntities();
      var lOn = 0;
      for (var li = 0; li < allLights.length; li++) { if (allLights[li].state === 'on') { lOn++; } }

      var allFans = getFanEntities();
      var fansOn = 0;
      for (var fi = 0; fi < allFans.length; fi++) { if (allFans[fi].state === 'on') { fansOn++; } }

      var allClimates = getClimateEntities();
      var hvacOn = 0, hvacHeat = 0, hvacCool = 0;
      for (var hi = 0; hi < allClimates.length; hi++) {
        var cst = allClimates[hi];
        if (cst.state && cst.state !== 'off' && cst.state !== 'unavailable' && cst.state !== 'unknown') { hvacOn++; }
        var cTi = getClimateTargetInfo(cst);
        var cAct = getEffectiveHvacAction(cst, cTi);
        if (cAct === 'heating') { hvacHeat++; }
        else if (cAct === 'cooling') { hvacCool++; }
      }
      var hvacCls = '', hvacIc = 'mdi-thermometer', hvacLbl = '';
      if (hvacHeat > 0 && hvacCool > 0) { hvacCls = 'hvac-heat'; hvacIc = 'mdi-thermostat'; hvacLbl = (hvacHeat + hvacCool) + ' HVAC Active'; }
      else if (hvacHeat > 0) { hvacCls = 'hvac-heat'; hvacIc = 'mdi-fire'; hvacLbl = hvacHeat + ' Heating'; }
      else if (hvacCool > 0) { hvacCls = 'hvac-cool'; hvacIc = 'mdi-snowflake'; hvacLbl = hvacCool + ' Cooling'; }
      else if (hvacOn > 0) { hvacCls = 'hvac-on'; hvacIc = 'mdi-thermostat'; hvacLbl = hvacOn + ' HVAC On'; }

      var allCovers = getCoverEntities();
      var allLocks = getLockEntities();
      var allSensors = getDoorWindowSensors();
      var openCovers = 0;
      var openTotal = 0;
      for (var ci = 0; ci < allCovers.length; ci++) {
        if (allCovers[ci].state === 'open' || allCovers[ci].state === 'opening') { openCovers++; openTotal++; }
      }
      for (var lk = 0; lk < allLocks.length; lk++) { if (allLocks[lk].state === 'unlocked') { openTotal++; } }
      for (var ds = 0; ds < allSensors.length; ds++) { if (allSensors[ds].state === 'on') { openTotal++; } }

      var homeRes = 0;
      if (client && client.states) {
        for (var hpid in client.states) {
          if (client.states.hasOwnProperty(hpid) && getDomain(hpid) === 'person' && client.states[hpid].state === 'home') {
            homeRes++;
          }
        }
      }

      var statusPillsHtml = '';
      if (openTotal > 0) { statusPillsHtml += '<div class="cockpit-pill open-alert amb-status-pill"><i class="mdi mdi-door-open"></i>' + openTotal + ' Open</div>'; }
      if (lOn > 0) { statusPillsHtml += '<div class="cockpit-pill lights-on amb-status-pill"><i class="mdi mdi-lightbulb-on"></i>' + lOn + ' Light' + (lOn === 1 ? '' : 's') + '</div>'; }
      if (fansOn > 0) { statusPillsHtml += '<div class="cockpit-pill fans-on amb-status-pill"><i class="mdi mdi-fan"></i>' + fansOn + ' Fan' + (fansOn === 1 ? '' : 's') + '</div>'; }
      if (hvacLbl) { statusPillsHtml += '<div class="cockpit-pill ' + hvacCls + ' amb-status-pill"><i class="mdi ' + hvacIc + '"></i>' + escapeHtml(hvacLbl) + '</div>'; }
      if (homeRes > 0) { statusPillsHtml += '<div class="cockpit-pill home-ppl amb-status-pill"><i class="mdi mdi-account-group"></i>' + homeRes + ' Home</div>'; }
      var statusRowHtml = statusPillsHtml ? ('<div class="ambient-status-pills">' + statusPillsHtml + '</div>') : '';

      if (openCovers > 0) {
        dockHtml +=
          '<div class="ambient-dock-card alert">' +
            '<div class="ambient-dock-icon alert"><i class="mdi mdi-garage-alert"></i></div>' +
            '<div><div class="ambient-dock-label">Alert</div><div class="ambient-dock-val">' + openCovers + ' Open</div><div class="ambient-dock-sub">Garage / Cover</div></div>' +
          '</div>';
      } else {
        var nextEv = getNextCalendarSummary();
        if (nextEv) {
          dockHtml +=
            '<div class="ambient-dock-card">' +
              '<div class="ambient-dock-icon"><i class="mdi mdi-calendar-clock"></i></div>' +
              '<div><div class="ambient-dock-label">Up Next</div><div class="ambient-dock-val" style="font-size:20px;max-width:260px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">' + escapeHtml(nextEv.title) + '</div><div class="ambient-dock-sub">' + escapeHtml(nextEv.calendar) + '</div></div>' +
            '</div>';
        }
      }

      bodyHtml =
        '<div class="ambient-center">' +
          '<div class="ambient-clock">' + escapeHtml(timeStr) + '</div>' +
          '<div class="ambient-date">' + escapeHtml(dateStr) + '</div>' +
          weatherRowHtml +
          statusRowHtml +
        '</div>' +
        '<div class="ambient-dock">' + dockHtml + '</div>';
    } else if (slideId === 'energy') {
      bodyHtml = '<div class="ambient-slide-body">' + buildAmbientEnergySlideHtml(now, eSnap) + '</div>';
    } else if (slideId === 'weather') {
      bodyHtml = '<div class="ambient-slide-body">' + buildAmbientWeatherSlideHtml(now, w, indoorAvg) + '</div>';
    } else {
      bodyHtml = '<div class="ambient-slide-body is-cal-full-body">' + buildAmbientHomeSlideHtml(now, fullDateStr, timeStr, peopleHtml) + '</div>';
    }

    var dotsHtml = '<div class="ambient-dots">';
    for (var s = 0; s < slides.length; s++) {
      dotsHtml += '<span class="ambient-dot' + (s === safeIdx ? ' active' : '') + '" data-amb-slide="' + s + '" title="' + escapeHtml(slideNames[slides[s]] || '') + '"></span>';
    }
    dotsHtml += '</div>';

    var topBarHtml = slideId === 'home' ? '' : (
      '<div class="ambient-top">' +
        '<div class="ambient-brand">' +
          '<i class="mdi mdi-home-assistant"></i><span>Home Assistant</span>' +
          (slideId !== 'clock' ? '<span class="ambient-slide-pill">' + escapeHtml(slideNames[slideId] || '') + '</span>' : '') +
        '</div>' +
        '<div class="ambient-top-right">' +
          '<div class="ambient-people">' + peopleHtml + '</div>' +
          (slideId !== 'clock' ? '<div class="ambient-top-clock"><strong>' + escapeHtml(timeStr) + '</strong><span>' + escapeHtml(formatShortMonthDay(now)) + '</span></div>' : '') +
        '</div>' +
      '</div>'
    );

    stage.innerHTML =
      topBarHtml +
      bodyHtml +
      '<div class="ambient-footer">' +
        dotsHtml +
      '</div>';

    var dotEls = stage.querySelectorAll('.ambient-dot');
    for (var di = 0; di < dotEls.length; di++) {
      dotEls[di].onclick = function (ev) {
        if (ev && ev.stopPropagation) { ev.stopPropagation(); }
        ambientSlideIdx = parseInt(this.getAttribute('data-amb-slide'), 10) || 0;
        renderAmbientMode();
        applyAmbientPixelShift();
        startAmbientRotateTimer();
      };
    }
  }

  function applyAmbientPixelShift() {
    var stage = document.getElementById('ambient-stage');
    if (!stage || !ambientActive) { return; }
    var offsets = [[0, 0], [10, -8], [-12, 6], [8, 10], [-10, -6], [6, -10]];
    var xy = offsets[ambientShiftStep % offsets.length];
    ambientShiftStep++;
    stage.style.webkitTransform = 'translate3d(' + xy[0] + 'px, ' + xy[1] + 'px, 0)';
    stage.style.transform = 'translate3d(' + xy[0] + 'px, ' + xy[1] + 'px, 0)';
  }

  function startAmbientRotateTimer() {
    if (ambientRotateTimer) {
      clearInterval(ambientRotateTimer);
      ambientRotateTimer = null;
    }
    var sec = config.ambientSlideSec || 0;
    if (!ambientActive || sec <= 0) { return; }
    ambientRotateTimer = setInterval(function () {
      if (!ambientActive) { return; }
      ambientSlideIdx++;
      renderAmbientMode();
      applyAmbientPixelShift();
    }, sec * 1000);
  }

  function stepAmbientSlide(delta) {
    if (!ambientActive) { return; }
    var eSnap = getEnergySnapshot();
    var w = getPrimaryWeatherEntity();
    var slides = getAmbientSlides(eSnap, w);
    ambientSlideIdx = ((ambientSlideIdx + delta) % slides.length + slides.length) % slides.length;
    renderAmbientMode();
    applyAmbientPixelShift();
    startAmbientRotateTimer();
  }

  function openAmbientMode() {
    if (ambientActive) { return; }
    if (activeCameraIndex !== -1 || exitModalOpen || showConnectWizard) { return; }
    ambientPrevFocusId = TVNav.getCurrentFocusId();
    ambientActive = true;
    ambientOpenedAt = new Date().getTime();
    ambientSlideIdx = 0;
    stopCameraPolling();
    ensureEnergyDayStats(false);
    ensureEnergyHistoryStats(false);
    ensureCalendarMonthEvents();
    var w = getPrimaryWeatherEntity();
    if (w) { ensureWeatherForecast(w.entity_id, false); }
    var ov = document.getElementById('ambient-overlay');
    if (ov) { ov.className = 'ambient-overlay slide-0'; }
    renderAmbientMode();
    applyAmbientPixelShift();
    if (ambientShiftTimer) { clearInterval(ambientShiftTimer); }
    ambientShiftTimer = setInterval(applyAmbientPixelShift, 60000);
    startAmbientRotateTimer();
  }

  function closeAmbientMode() {
    if (!ambientActive) { return; }
    ambientActive = false;
    if (ambientShiftTimer) {
      clearInterval(ambientShiftTimer);
      ambientShiftTimer = null;
    }
    if (ambientRotateTimer) {
      clearInterval(ambientRotateTimer);
      ambientRotateTimer = null;
    }
    var ov = document.getElementById('ambient-overlay');
    if (ov) { ov.className = 'ambient-overlay hidden'; }
    var stage = document.getElementById('ambient-stage');
    if (stage) {
      stage.style.webkitTransform = 'none';
      stage.style.transform = 'none';
    }
    resetAmbientIdleTimer();
    if ((activeTab === 'cameras' || activeTab === 'home' || activeTab === 'rooms') && !reorderMode && cameraEntityIds.length > 0) {
      startCameraGridLoop();
    }
    if (ambientPrevFocusId) {
      if (!TVNav.focusById(ambientPrevFocusId)) { TVNav.ensureFocus(); }
    }
  }

  function resetAmbientIdleTimer() {
    if (ambientIdleTimer) {
      clearTimeout(ambientIdleTimer);
      ambientIdleTimer = null;
    }
    if (!config.ambientIdleEnabled || !config.ambientIdleMin || config.ambientIdleMin <= 0 || ambientActive) { return; }
    ambientIdleTimer = setTimeout(function () {
      ambientIdleTimer = null;
      if (!config.ambientIdleEnabled || ambientActive) { return; }
      if (!document.hidden && activeCameraIndex === -1 && !activeModalEntityId && !exitModalOpen && !reorderMode && !sidebarReorderMode && !roomReorderMode && activeTab !== 'settings') {
        openAmbientMode();
      } else {
        // Defer cleanly while a modal, camera stream, reorder mode, or Settings tab is open
        resetAmbientIdleTimer();
      }
    }, config.ambientIdleMin * 60000);
  }

  /* ==================== THERMOSTATS ==================== */
  function renderThermostatsTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allClimates = getClimateEntities();
    var onCount = 0;
    for (var oc = 0; oc < allClimates.length; oc++) {
      var ost = allClimates[oc];
      if (ost.state && ost.state !== 'off' && ost.state !== 'unavailable' && ost.state !== 'unknown') {
        onCount++;
      }
    }
    var favCount = countFavoritesIn(allClimates);
    if (selectedThermostatFilter === null) {
      selectedThermostatFilter = favCount > 0 ? '__fav__' : '__all__';
    } else if (selectedThermostatFilter === '__fav__' && favCount === 0) {
      selectedThermostatFilter = '__all__';
    }

    titleEl.textContent = 'Thermostats';
    subEl.textContent = onCount + ' of ' + allClimates.length + ' climate zones on';

    filterEl.innerHTML =
      '<button class="filter-pill fav-pill focusable' + (selectedThermostatFilter === '__fav__' ? ' active' : '') + '" data-focus-id="tfilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedThermostatFilter === '__on__' ? ' active' : '') + '" data-focus-id="tfilter-1" data-filter="__on__">On Now (' + onCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedThermostatFilter === '__all__' ? ' active' : '') + '" data-focus-id="tfilter-2" data-filter="__all__">All (' + allClimates.length + ')</button>';
    filterEl.className = 'filter-bar';
    var tPills = filterEl.querySelectorAll('.filter-pill');
    for (var tp = 0; tp < tPills.length; tp++) {
      tPills[tp].onclick = function () {
        selectedThermostatFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var climates = [];
    for (var ci = 0; ci < allClimates.length; ci++) {
      var cst = allClimates[ci];
      var isOn = cst.state && cst.state !== 'off' && cst.state !== 'unavailable' && cst.state !== 'unknown';
      if (selectedThermostatFilter === '__all__' ||
          (selectedThermostatFilter === '__fav__' && isFavorite(cst.entity_id)) ||
          (selectedThermostatFilter === '__on__' && isOn)) {
        climates.push(cst);
      }
    }
    addReorderButtonsToHeader(actionsEl, 'thermostats', climates.length);

    var roomClimateHtml = reorderMode ? '' : buildRoomClimateStripHtml(getRoomClimateSummaries());

    if (climates.length === 0) {
      var tEmptyTitle = selectedThermostatFilter === '__on__' ? 'All thermostats are currently off' : 'No thermostats in this view';
      var tEmptyDesc = selectedThermostatFilter === '__on__' ? 'Switch to All above to turn a thermostat on.' : 'Tap the star icon on any thermostat to add it to Favorites, or switch to All above.';
      bodyEl.innerHTML = roomClimateHtml + '<div class="empty-state"><div class="empty-state-title">' + tEmptyTitle + '</div><div class="empty-state-desc">' + tEmptyDesc + '</div></div>';
      bindRoomJumpButtons(bodyEl);
      return;
    }

    var climIds = [];
    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += roomClimateHtml;
    html += '<div class="card-grid">';
    for (var i = 0; i < climates.length; i++) {
      climIds.push(climates[i].entity_id);
      html += buildClimateCardHtml(climates[i], 'clim');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
    bindRoomJumpButtons(bodyEl);
    bindReorderInteractions(bodyEl, 'thermostats', climIds);
  }

  /* ==================== ENERGY DASHBOARD ==================== */
  function parseSensorNumber(st) {
    if (!st || st.state === undefined || st.state === null) { return null; }
    if (st.state === 'unavailable' || st.state === 'unknown') { return null; }
    var n = parseFloat(st.state);
    return isNaN(n) ? null : n;
  }

  function parsePowerKw(st) {
    var v = parseSensorNumber(st);
    if (v === null) { return null; }
    var u = (st.attributes && st.attributes.unit_of_measurement) ? String(st.attributes.unit_of_measurement).trim() : 'kW';
    if (u === 'W') { return v / 1000; }
    if (u === 'MW') { return v * 1000; }
    return v;
  }

  function parseEnergyKwh(st) {
    var v = parseSensorNumber(st);
    if (v === null) { return null; }
    var u = (st.attributes && st.attributes.unit_of_measurement) ? String(st.attributes.unit_of_measurement).trim() : 'kWh';
    if (u === 'Wh') { return v / 1000; }
    if (u === 'MWh') { return v * 1000; }
    return v;
  }

  function formatPower(kw) {
    if (kw === null || kw === undefined || isNaN(kw)) { return '--'; }
    var abs = Math.abs(kw);
    if (abs < 0.01) { return '0.00 kW'; }
    if (abs < 1) { return Math.round(abs * 1000) + ' W'; }
    return abs.toFixed(2) + ' kW';
  }

  function formatKwh(kwh) {
    if (kwh === null || kwh === undefined || isNaN(kwh)) { return '--'; }
    return (kwh < 0 ? 0 : kwh).toFixed(1) + ' kWh';
  }

  function discoverEnergyConfig() {
    var cfg = {
      solarStats: [],
      gridInStats: [],
      gridOutStats: [],
      batInStats: [],
      batOutStats: [],
      waterStats: [],
      gasStats: [],
      solarPowerId: null,
      batteryPowerId: null,
      batterySocId: null,
      batteryReserveId: null,
      gridPowerId: null,
      loadPowerId: null,
      forecastTomorrowId: null
    };
    if (!client || !client.states) { return cfg; }

    var energyDeviceIds = {};
    var prefs = client.energyPrefs;
    if (prefs && prefs.energy_sources && prefs.energy_sources.length) {
      for (var i = 0; i < prefs.energy_sources.length; i++) {
        var src = prefs.energy_sources[i];
        if (!src || !src.type) { continue; }
        var ids = [];
        if (src.type === 'solar') {
          if (src.stat_energy_from) { cfg.solarStats.push(src.stat_energy_from); ids.push(src.stat_energy_from); }
        } else if (src.type === 'grid') {
          if (src.stat_energy_from) { cfg.gridInStats.push(src.stat_energy_from); ids.push(src.stat_energy_from); }
          if (src.stat_energy_to) { cfg.gridOutStats.push(src.stat_energy_to); ids.push(src.stat_energy_to); }
          if (src.flow_from && src.flow_from.length) {
            for (var gf = 0; gf < src.flow_from.length; gf++) {
              if (src.flow_from[gf].stat_energy_from) { cfg.gridInStats.push(src.flow_from[gf].stat_energy_from); ids.push(src.flow_from[gf].stat_energy_from); }
            }
          }
          if (src.flow_to && src.flow_to.length) {
            for (var gt = 0; gt < src.flow_to.length; gt++) {
              if (src.flow_to[gt].stat_energy_to) { cfg.gridOutStats.push(src.flow_to[gt].stat_energy_to); ids.push(src.flow_to[gt].stat_energy_to); }
            }
          }
        } else if (src.type === 'battery') {
          if (src.stat_energy_from) { cfg.batOutStats.push(src.stat_energy_from); ids.push(src.stat_energy_from); }
          if (src.stat_energy_to) { cfg.batInStats.push(src.stat_energy_to); ids.push(src.stat_energy_to); }
        } else if (src.type === 'water') {
          if (src.stat_energy_from) { cfg.waterStats.push(src.stat_energy_from); ids.push(src.stat_energy_from); }
        } else if (src.type === 'gas') {
          if (src.stat_energy_from) { cfg.gasStats.push(src.stat_energy_from); ids.push(src.stat_energy_from); }
        }
        for (var j = 0; j < ids.length; j++) {
          var reg = client.entities ? client.entities[ids[j]] : null;
          if (reg && reg.device_id) { energyDeviceIds[reg.device_id] = true; }
        }
      }
    }

    // Generic fallback: if water or gas isn't configured in energy_prefs yet, detect active water/gas metering sensors
    if (cfg.waterStats.length === 0 || cfg.gasStats.length === 0) {
      for (var uid in client.states) {
        if (!client.states.hasOwnProperty(uid) || getDomain(uid) !== 'sensor') { continue; }
        var ust = client.states[uid];
        if (!ust || ust.state === 'unavailable' || ust.state === 'unknown' || isNaN(parseFloat(ust.state))) { continue; }
        var udc = ust.attributes ? ust.attributes.device_class : '';
        var usc = ust.attributes ? ust.attributes.state_class : '';
        if (cfg.waterStats.length === 0 && udc === 'water' && (usc === 'total_increasing' || usc === 'total')) {
          cfg.waterStats.push(uid);
        }
        if (cfg.gasStats.length === 0 && udc === 'gas' && (usc === 'total_increasing' || usc === 'total')) {
          cfg.gasStats.push(uid);
        }
      }
    }

    function pickBestSensor(re, wantDeviceClass, preferSameDevice) {
      var bestId = null;
      var bestScore = -1;
      for (var id in client.states) {
        if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'sensor') { continue; }
        var st = client.states[id];
        if (!st || st.state === 'unavailable' || st.state === 'unknown') { continue; }
        if (isNaN(parseFloat(st.state))) { continue; }
        var attrs = st.attributes || {};
        if (wantDeviceClass && attrs.device_class && attrs.device_class !== wantDeviceClass) { continue; }
        if (wantDeviceClass === 'power' && attrs.device_class !== 'power') {
          var u = attrs.unit_of_measurement || '';
          if (u !== 'W' && u !== 'kW' && u !== 'MW') { continue; }
        }
        if (wantDeviceClass === 'battery' && attrs.device_class !== 'battery') {
          if (attrs.unit_of_measurement !== '%') { continue; }
        }
        if (/forecast|production_now|remaining|tomorrow|target|signed/i.test(id)) { continue; }
        if (!re.test(id)) { continue; }
        var score = 10;
        var sreg = client.entities ? client.entities[id] : null;
        if (preferSameDevice && sreg && sreg.device_id && energyDeviceIds[sreg.device_id]) {
          score += 50;
        }
        if (wantDeviceClass && attrs.device_class === wantDeviceClass) {
          score += 15;
        }
        if (score > bestScore) {
          bestScore = score;
          bestId = id;
        }
      }
      return bestId;
    }

    cfg.solarPowerId = pickBestSensor(/(solar|pv|photovoltaic).*(power|prod|gen|export)|^sensor\.(solar|pv)_power$/i, 'power', true);
    cfg.batteryPowerId = pickBestSensor(/(battery|powerwall|bess|storage).*power/i, 'power', true);
    cfg.gridPowerId = pickBestSensor(/(site|grid|utility|meter).*power/i, 'power', true);
    cfg.loadPowerId = pickBestSensor(/(load|house|home_consumption|home_load).*power|^sensor\.(house_load|home_load)$/i, 'power', true);
    cfg.batterySocId = pickBestSensor(/(gateway|powerwall|solar|home_energy|demo_energy|energy_battery|inverter|bess|enphase|solaredge|fronius|sungrow|victron|battery_soc|state_of_charge).*(charge|soc|level|percent)|^sensor\.(battery_soc|battery_charge|battery_level)$/i, 'battery', true);
    cfg.batteryReserveId = pickBestSensor(/backup_reserve|battery_reserve/i, null, true);

    for (var fid in client.states) {
      if (client.states.hasOwnProperty(fid) && getDomain(fid) === 'sensor' && /energy_production_tomorrow|solar.*forecast.*tomorrow/i.test(fid)) {
        cfg.forecastTomorrowId = fid;
        break;
      }
    }

    // Track only the discovered energy sensors for live state_changed updates
    energyEntitySet = {};
    var tracked = [cfg.solarPowerId, cfg.batteryPowerId, cfg.batterySocId, cfg.batteryReserveId, cfg.gridPowerId, cfg.loadPowerId]
      .concat(cfg.solarStats, cfg.gridInStats, cfg.gridOutStats, cfg.batInStats, cfg.batOutStats, cfg.waterStats, cfg.gasStats);
    for (var t = 0; t < tracked.length; t++) {
      if (tracked[t]) { energyEntitySet[tracked[t]] = true; }
    }

    return cfg;
  }

  function sumUtilityToday(statIds, defaultUnit) {
    if (!statIds || !statIds.length) { return { has: false, val: 0, unit: defaultUnit }; }
    var sum = 0;
    var unit = defaultUnit;
    for (var i = 0; i < statIds.length; i++) {
      var sid = statIds[i];
      var st = client && client.states ? client.states[sid] : null;
      if (st && st.attributes && st.attributes.unit_of_measurement) {
        unit = String(st.attributes.unit_of_measurement).trim();
      }
      var arr = energyDayStatsCache[sid];
      if (arr && arr.length > 0) {
        var lastEntry = arr[arr.length - 1];
        var dayChange = 0;
        for (var k = 0; k < arr.length; k++) {
          if (arr[k].change !== undefined && arr[k].change !== null) {
            dayChange += arr[k].change;
          }
        }
        var liveVal = parseSensorNumber(st);
        if (liveVal !== null && lastEntry && lastEntry.state !== undefined && lastEntry.state !== null && liveVal >= lastEntry.state) {
          dayChange += (liveVal - lastEntry.state);
        }
        sum += Math.max(0, dayChange);
      } else if (st && /current_day|today|daily/i.test(sid)) {
        var direct = parseSensorNumber(st);
        if (direct !== null && direct >= 0) { sum += direct; }
      }
    }
    return { has: true, val: sum, unit: unit };
  }

  function formatUtilityAmount(val, unit) {
    if (val === null || val === undefined || isNaN(val)) { return '0 ' + (unit || ''); }
    var v = val < 0 ? 0 : val;
    var numStr = v === 0 ? '0' : (v >= 10 ? ('' + Math.round(v)) : (v.toFixed(1).replace(/\.0$/, '')));
    return numStr + (unit ? (' ' + unit) : '');
  }

  function sumStatIdsToday(statIds) {
    if (!statIds || !statIds.length) { return null; }
    var sum = 0;
    var hasAny = false;
    for (var i = 0; i < statIds.length; i++) {
      var sid = statIds[i];
      var arr = energyDayStatsCache[sid];
      if (arr && arr.length > 0) {
        hasAny = true;
        var lastEntry = arr[arr.length - 1];
        var dayChange = 0;
        for (var k = 0; k < arr.length; k++) {
          if (arr[k].change !== undefined && arr[k].change !== null) {
            dayChange += arr[k].change;
          }
        }
        // Add live intra-hour increment since the last hourly statistics point
        var liveVal = client && client.states ? parseEnergyKwh(client.states[sid]) : null;
        if (liveVal !== null && lastEntry && lastEntry.state !== undefined && lastEntry.state !== null && liveVal >= lastEntry.state) {
          dayChange += (liveVal - lastEntry.state);
        }
        sum += Math.max(0, dayChange);
      }
    }
    return hasAny ? sum : null;
  }

  function getEnergySnapshot() {
    var cfg = discoverEnergyConfig();
    var hasStats = (cfg.solarStats.length + cfg.gridInStats.length + cfg.gridOutStats.length + cfg.batInStats.length + cfg.batOutStats.length + cfg.waterStats.length + cfg.gasStats.length) > 0;
    var hasPower = !!(cfg.solarPowerId || cfg.batteryPowerId || cfg.gridPowerId || cfg.loadPowerId);
    var hasEnergy = hasStats || hasPower;

    var rawSolar = cfg.solarPowerId ? parsePowerKw(client.states[cfg.solarPowerId]) : null;
    var solarKw = rawSolar !== null ? (rawSolar < 0.01 ? 0 : rawSolar) : null;
    var batKw = cfg.batteryPowerId ? parsePowerKw(client.states[cfg.batteryPowerId]) : null;
    var gridKw = cfg.gridPowerId ? parsePowerKw(client.states[cfg.gridPowerId]) : null;
    var loadRaw = cfg.loadPowerId ? parsePowerKw(client.states[cfg.loadPowerId]) : null;
    var houseKw = loadRaw !== null
      ? Math.max(0, loadRaw)
      : ((solarKw !== null || gridKw !== null || batKw !== null)
          ? Math.max(0, (solarKw || 0) + (gridKw || 0) + (batKw || 0))
          : null);

    var batSoc = cfg.batterySocId ? parseSensorNumber(client.states[cfg.batterySocId]) : null;
    var batReserve = cfg.batteryReserveId ? parseSensorNumber(client.states[cfg.batteryReserveId]) : null;
    var forecastTomorrow = cfg.forecastTomorrowId ? parseEnergyKwh(client.states[cfg.forecastTomorrowId]) : null;

    var solarKwh = sumStatIdsToday(cfg.solarStats);
    var gridInKwh = sumStatIdsToday(cfg.gridInStats);
    var gridOutKwh = sumStatIdsToday(cfg.gridOutStats);
    var batInKwh = sumStatIdsToday(cfg.batInStats);
    var batOutKwh = sumStatIdsToday(cfg.batOutStats);
    var waterToday = sumUtilityToday(cfg.waterStats, 'gal');
    var gasToday = sumUtilityToday(cfg.gasStats, 'CCF');
    var houseKwh = null;
    if (solarKwh !== null || gridInKwh !== null || batOutKwh !== null) {
      houseKwh = Math.max(0, (solarKwh || 0) + (gridInKwh || 0) + (batOutKwh || 0) - (gridOutKwh || 0) - (batInKwh || 0));
    }
    var selfPoweredPct = null;
    if (houseKwh !== null && houseKwh > 0.05 && gridInKwh !== null) {
      selfPoweredPct = Math.max(0, Math.min(100, Math.round(((houseKwh - gridInKwh) / houseKwh) * 100)));
    }

    return {
      cfg: cfg,
      hasEnergy: hasEnergy,
      solarKw: solarKw,
      batKw: batKw,
      gridKw: gridKw,
      houseKw: houseKw,
      batSoc: batSoc,
      batReserve: batReserve,
      forecastTomorrow: forecastTomorrow,
      solarKwh: solarKwh,
      gridInKwh: gridInKwh,
      gridOutKwh: gridOutKwh,
      batInKwh: batInKwh,
      batOutKwh: batOutKwh,
      houseKwh: houseKwh,
      selfPoweredPct: selfPoweredPct,
      hasWater: waterToday.has,
      waterVal: waterToday.val,
      waterUnit: waterToday.unit,
      hasGas: gasToday.has,
      gasVal: gasToday.val,
      gasUnit: gasToday.unit
    };
  }

  function ensureEnergyDayStats(force, onDone) {
    if (!client || !client.connected || typeof client.getEnergyDayStats !== 'function') {
      if (onDone) { onDone(); }
      return;
    }
    var now = new Date().getTime();
    if (!force && energyStatsFetchedAt && (now - energyStatsFetchedAt) < 60000) {
      if (onDone) { onDone(); }
      return;
    }
    if (energyStatsFetching) {
      if (onDone) { onDone(); }
      return;
    }

    var cfg = discoverEnergyConfig();
    var allStatIds = [].concat(cfg.solarStats, cfg.gridInStats, cfg.gridOutStats, cfg.batInStats, cfg.batOutStats, cfg.waterStats, cfg.gasStats);
    if (allStatIds.length === 0) {
      if (onDone) { onDone(); }
      return;
    }

    energyStatsFetching = true;
    client.getEnergyDayStats(allStatIds, function (err, res) {
      energyStatsFetching = false;
      if (!err && res) {
        energyDayStatsCache = res;
        energyStatsFetchedAt = new Date().getTime();
        if (initialBootDone && (activeTab === 'energy' || activeTab === 'home')) {
          renderCurrentTab(true);
        }
      }
      if (onDone) { onDone(); }
    });
  }

  function buildEnergyFlowSvg(snap, forcedMode) {
    var isToday = (forcedMode ? forcedMode === 'today' : energyFlowMode === 'today');
    var thresh = isToday ? 0.05 : 0.02;

    var solar, gridIn, gridOut, batIn, batOut, house;
    if (isToday) {
      solar = snap.solarKwh || 0;
      gridIn = snap.gridInKwh || 0;
      gridOut = snap.gridOutKwh || 0;
      batIn = snap.batInKwh || 0;
      batOut = snap.batOutKwh || 0;
      house = snap.houseKwh !== null ? snap.houseKwh : Math.max(0, solar + gridIn + batOut - gridOut - batIn);
    } else {
      solar = snap.solarKw || 0;
      var g = snap.gridKw || 0;
      var b = snap.batKw || 0;
      gridIn = g > thresh ? g : 0;
      gridOut = g < -thresh ? -g : 0;
      batOut = b > thresh ? b : 0;
      batIn = b < -thresh ? -b : 0;
      house = snap.houseKw || 0;
    }

    // Flow distribution matching HA's Energy Distribution diagram
    var solarToGrid = Math.min(solar, gridOut);
    var solarAfterGrid = Math.max(0, solar - solarToGrid);
    var solarToBat = Math.min(solarAfterGrid, batIn);
    var solarToHouse = Math.max(0, solarAfterGrid - solarToBat);
    var gridToBat = Math.max(0, batIn - solarToBat);
    var gridToHouse = Math.max(0, gridIn - gridToBat);
    var batToHouse = batOut;

    // Proportional multi-color Home ring segments (Amber=Solar, Emerald=Battery, Sky=Grid)
    var homeTotal = Math.max(0.001, solarToHouse + batToHouse + gridToHouse);
    var homeR = 46;
    var homeCirc = 2 * Math.PI * homeR;
    var segSolar = (solarToHouse / homeTotal) * homeCirc;
    var segBat = (batToHouse / homeTotal) * homeCirc;
    var segGrid = Math.max(0, homeCirc - segSolar - segBat);

    // Classic HA Energy Distribution paths (viewBox 0 0 624 358)
    var pSolarGrid = 'M 284 110 C 284 166 250 166 136 166';
    var pSolarBat = 'M 300 112 L 300 240';
    var pSolarHome = 'M 316 110 C 316 166 350 166 466 166';
    var pGridHome = 'M 136 178 L 466 178';
    var pGridBat = 'M 136 190 C 250 190 284 190 284 242';
    var pBatHome = 'M 316 242 C 316 190 350 190 466 190';
    var pWaterHome = 'M 512 100 L 512 132';
    var pGasHome = 'M 512 256 L 512 224';

    function drawFlowPath(d, active, color, dur) {
      var stroke = active ? color : 'rgba(148,163,184,0.16)';
      var sw = active ? '2.4' : '1.5';
      var out = '<path d="' + d + '" fill="none" stroke="' + stroke + '" stroke-width="' + sw + '" stroke-linecap="round"/>';
      if (active) {
        out +=
          '<circle r="4.8" fill="' + color + '">' +
            '<animateMotion dur="' + (dur || '2.8s') + '" repeatCount="indefinite" path="' + d + '"/>' +
          '</circle>';
      }
      return out;
    }

    function fmtVal(v) {
      if (isToday) {
        return (v < 0.05 ? '0' : v.toFixed(1).replace(/\.0$/, '')) + ' kWh';
      }
      return formatPower(v);
    }

    var solarText = isToday ? fmtVal(solar) : formatPower(solar);
    var homeText = isToday ? fmtVal(house) : formatPower(house);
    var gridOutText = '\u2190 ' + fmtVal(gridOut);
    var gridInText = '\u2192 ' + fmtVal(gridIn);
    var batLine1 = isToday ? ('\u2193 ' + fmtVal(batIn)) : (snap.batSoc !== null ? (Math.round(snap.batSoc) + '%') : ('\u2193 ' + fmtVal(batIn)));
    var batLine2 = isToday ? ('\u2191 ' + fmtVal(batOut)) : (batIn > thresh ? ('\u2193 ' + formatPower(batIn)) : (batOut > thresh ? ('\u2191 ' + formatPower(batOut)) : 'Standby'));

    var waterNodeHtml = '';
    if (snap.hasWater) {
      var waterActive = snap.waterVal > 0.01;
      waterNodeHtml =
        drawFlowPath(pWaterHome, waterActive, '#22d3ee', '2.0s') +
        '<text x="512" y="13" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Water</text>' +
        '<circle cx="512" cy="60" r="40" fill="#0e1628" stroke="#22d3ee" stroke-width="3"/>' +
        '<path d="M512 35 C512 35 504 45 504 51 C504 55.5 507.6 59 512 59 C516.4 59 520 55.5 520 51 C520 45 512 35 512 35 Z" fill="#ffffff"/>' +
        '<text x="512" y="79" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">' + escapeHtml(formatUtilityAmount(snap.waterVal, snap.waterUnit)) + '</text>';
    }

    var gasNodeHtml = '';
    if (snap.hasGas) {
      var gasActive = snap.gasVal > 0.01;
      gasNodeHtml =
        drawFlowPath(pGasHome, gasActive, '#fb923c', '2.0s') +
        '<circle cx="512" cy="296" r="40" fill="#0e1628" stroke="#fb923c" stroke-width="3"/>' +
        '<path d="M512 269 C516 274 520 279 520 285 C520 290 516.4 294 512 294 C507.6 294 504 290 504 285 C504 282 505.5 278.5 507.5 276.5 C507.5 279.5 509.2 281 511 281 C510 277.5 511 273 512 269 Z" fill="#ffffff"/>' +
        '<text x="512" y="314" text-anchor="middle" fill="#ffffff" font-size="14" font-weight="700">' + escapeHtml(formatUtilityAmount(snap.gasVal, snap.gasUnit)) + '</text>' +
        '<text x="512" y="352" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Gas</text>';
    }

    var homeLabelHtml = snap.hasGas
      ? '<text x="568" y="182" text-anchor="start" fill="#94a3b8" font-size="13" font-weight="600">Home</text>'
      : '<text x="512" y="246" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Home</text>';

    var svgVb = snap.hasGas ? '34 0 584 358' : '34 0 538 358';
    return (
      '<svg viewBox="' + svgVb + '" width="100%" height="' + (forcedMode ? '336' : '328') + '" style="max-width:600px;">' +
        // Electric flow curves + animated dots
        drawFlowPath(pSolarGrid, solarToGrid >= thresh, '#818cf8', '2.7s') +
        drawFlowPath(pSolarBat, solarToBat >= thresh, '#34d399', '2.5s') +
        drawFlowPath(pSolarHome, solarToHouse >= thresh, '#fbbf24', '2.7s') +
        drawFlowPath(pGridHome, gridToHouse >= thresh, '#38bdf8', '3.0s') +
        drawFlowPath(pGridBat, gridToBat >= thresh, '#e2e8f0', '2.8s') +
        drawFlowPath(pBatHome, batToHouse >= thresh, '#34d399', '2.7s') +

        // Solar Node (top center)
        '<text x="300" y="15" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Solar</text>' +
        '<circle cx="300" cy="68" r="44" fill="#0e1628" stroke="#fbbf24" stroke-width="3"/>' +
        '<g transform="translate(286,39)">' +
          '<circle cx="9" cy="10" r="4.5" fill="#ffffff"/>' +
          '<line x1="9" y1="2" x2="9" y2="4" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>' +
          '<line x1="9" y1="16" x2="9" y2="18" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>' +
          '<line x1="1" y1="10" x2="3" y2="10" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>' +
          '<line x1="15" y1="10" x2="17" y2="10" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"/>' +
          '<polygon points="22,4 16,13 21,13 18,22 27,11 22,11" fill="#ffffff"/>' +
        '</g>' +
        '<text x="300" y="88" text-anchor="middle" fill="#ffffff" font-size="15" font-weight="700">' + escapeHtml(solarText) + '</text>' +

        // Grid Node (middle left)
        '<circle cx="88" cy="178" r="48" fill="#0e1628" stroke="#38bdf8" stroke-width="3"/>' +
        '<g transform="translate(76,141)">' +
          '<path d="M12 2 L7 22 M12 2 L17 22 M4 8 L20 8 M6 13 L18 13 M8 18 L16 18" stroke="#ffffff" stroke-width="1.8" stroke-linecap="round" fill="none"/>' +
        '</g>' +
        '<text x="88" y="184" text-anchor="middle" fill="#818cf8" font-size="13" font-weight="700">' + escapeHtml(gridOutText) + '</text>' +
        '<text x="88" y="203" text-anchor="middle" fill="#38bdf8" font-size="13" font-weight="700">' + escapeHtml(gridInText) + '</text>' +
        '<text x="88" y="246" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Grid</text>' +

        // Home Node (middle right) with proportional Solar/Battery/Grid segmented ring
        '<circle cx="512" cy="178" r="' + homeR + '" fill="#0e1628" stroke="rgba(148,163,184,0.22)" stroke-width="3.5"/>' +
        '<g transform="rotate(-90 512 178)">' +
          (segSolar > 1 ? '<circle cx="512" cy="178" r="' + homeR + '" fill="none" stroke="#fbbf24" stroke-width="3.8" stroke-dasharray="' + segSolar.toFixed(1) + ' ' + homeCirc.toFixed(1) + '" stroke-dashoffset="0"/>' : '') +
          (segBat > 1 ? '<circle cx="512" cy="178" r="' + homeR + '" fill="none" stroke="#34d399" stroke-width="3.8" stroke-dasharray="' + segBat.toFixed(1) + ' ' + homeCirc.toFixed(1) + '" stroke-dashoffset="' + (-segSolar).toFixed(1) + '"/>' : '') +
          (segGrid > 1 ? '<circle cx="512" cy="178" r="' + homeR + '" fill="none" stroke="#38bdf8" stroke-width="3.8" stroke-dasharray="' + segGrid.toFixed(1) + ' ' + homeCirc.toFixed(1) + '" stroke-dashoffset="' + (-(segSolar + segBat)).toFixed(1) + '"/>' : '') +
        '</g>' +
        '<path d="M512 148 L498 160 L501 160 L501 172 L509 172 L509 165 L515 165 L515 172 L523 172 L523 160 L526 160 Z" fill="#ffffff"/>' +
        '<text x="512" y="196" text-anchor="middle" fill="#ffffff" font-size="15" font-weight="700">' + escapeHtml(homeText) + '</text>' +
        homeLabelHtml +

        // Battery Node (bottom center)
        '<circle cx="300" cy="288" r="46" fill="#0e1628" stroke="#34d399" stroke-width="3"/>' +
        '<g transform="translate(291,252)">' +
          '<rect x="6" y="0" width="6" height="2.5" rx="1" fill="#ffffff"/>' +
          '<rect x="3" y="2.5" width="12" height="19" rx="2" fill="none" stroke="#ffffff" stroke-width="1.8"/>' +
          '<rect x="5.5" y="6" width="7" height="3" fill="#ffffff"/>' +
          '<rect x="5.5" y="11" width="7" height="3" fill="#ffffff"/>' +
          '<rect x="5.5" y="16" width="7" height="3" fill="#ffffff"/>' +
        '</g>' +
        '<text x="300" y="294" text-anchor="middle" fill="' + (isToday ? '#34d399' : '#ffffff') + '" font-size="13" font-weight="700">' + escapeHtml(batLine1) + '</text>' +
        '<text x="300" y="313" text-anchor="middle" fill="#2dd4bf" font-size="13" font-weight="700">' + escapeHtml(batLine2) + '</text>' +
        '<text x="300" y="352" text-anchor="middle" fill="#94a3b8" font-size="13" font-weight="600">Battery</text>' +

        // Optional Water (top-right) & Gas (bottom-right) utility nodes
        waterNodeHtml +
        gasNodeHtml +
      '</svg>'
    );
  }

  function ensureEnergyHistoryStats(force, onDone) {
    if (!client || !client.connected || typeof client.getEnergySameDayHistory !== 'function') {
      if (onDone) { onDone(); }
      return;
    }
    var nowMs = new Date().getTime();
    if (!force && energyHistoryFetchedAt && (nowMs - energyHistoryFetchedAt) < 3600000) {
      if (onDone) { onDone(); }
      return;
    }
    if (energyHistoryFetching) {
      if (onDone) { onDone(); }
      return;
    }

    var cfg = discoverEnergyConfig();
    var rawIds = [].concat(cfg.solarStats || [], cfg.gridInStats || [], cfg.gridOutStats || []);
    var seen = {};
    var uniqueIds = [];
    for (var i = 0; i < rawIds.length; i++) {
      if (rawIds[i] && !seen[rawIds[i]]) {
        seen[rawIds[i]] = true;
        uniqueIds.push(rawIds[i]);
      }
    }
    if (uniqueIds.length === 0) {
      if (onDone) { onDone(); }
      return;
    }

    function sumFromStats(statsObj, ids) {
      var total = 0;
      if (!statsObj || !ids) { return 0; }
      for (var k = 0; k < ids.length; k++) {
        var arr = statsObj[ids[k]];
        if (!arr || !arr.length) { continue; }
        for (var j = 0; j < arr.length; j++) {
          var v = parseFloat(arr[j].change);
          if (!isNaN(v) && v > 0) { total += v; }
        }
      }
      return total;
    }

    energyHistoryFetching = true;
    var mtdByYear = {};
    var monthlyRaw = null;
    var partsLeft = (typeof client.getYearlyMonthlyNetGrid === 'function') ? 2 : 1;

    var finalizeCombined = function () {
      partsLeft--;
      if (partsLeft > 0) { return; }
      energyHistoryFetching = false;
      energyHistoryFetchedAt = new Date().getTime();

      if (monthlyRaw) {
        var nowDt = new Date();
        var curY = nowDt.getFullYear();
        var curM = nowDt.getMonth();
        var curD = nowDt.getDate();
        var daysInCurM = new Date(curY, curM + 1, 0).getDate();
        var todayFracX = curM + (curD / daysInCurM);
        var byYear = {};

        var accumMonthly = function (ids, field) {
          for (var ii = 0; ii < ids.length; ii++) {
            var arr = monthlyRaw[ids[ii]];
            if (!arr || !arr.length) { continue; }
            for (var jj = 0; jj < arr.length; jj++) {
              var row = arr[jj];
              var dt = new Date(row.start);
              if (isNaN(dt.getTime())) { continue; }
              var yr = dt.getFullYear();
              var mo = dt.getMonth();
              if (yr > curY || (yr === curY && mo > curM)) { continue; }
              if (!byYear[yr]) {
                byYear[yr] = [];
                for (var z = 0; z < 12; z++) { byYear[yr].push({ exp: 0, imp: 0, has: false }); }
              }
              var val = parseFloat(row.change);
              if (!isNaN(val) && val >= 0) {
                byYear[yr][mo][field] += val;
                byYear[yr][mo].has = true;
              }
            }
          }
        };
        accumMonthly(cfg.gridOutStats || [], 'exp');
        accumMonthly(cfg.gridInStats || [], 'imp');

        var curves = [];
        for (var yKey in byYear) {
          if (!byYear.hasOwnProperty(yKey)) { continue; }
          var yNum = parseInt(yKey, 10);
          var monthsArr = byYear[yKey];
          if (!monthsArr[0].has && !monthsArr[1].has) { continue; }

          var isCur = (yNum === curY);
          var cumExp = 0;
          var cumImp = 0;
          var ytdExp = 0;
          var ytdImp = 0;
          var ytdRecorded = false;
          var pts = [{ x: 0, cumNet: 0 }];

          for (var mm = 0; mm < 12; mm++) {
            if (isCur && mm > curM) { break; }
            if (!monthsArr[mm].has) { continue; }

            if (mm === curM) {
              if (isCur) {
                cumExp += monthsArr[mm].exp;
                cumImp += monthsArr[mm].imp;
                ytdExp = cumExp;
                ytdImp = cumImp;
                ytdRecorded = true;
                pts.push({ x: todayFracX, cumNet: cumExp - cumImp });
              } else {
                var part = mtdByYear[yNum];
                if (part) {
                  ytdExp = cumExp + part.exp;
                  ytdImp = cumImp + part.imp;
                  ytdRecorded = true;
                  pts.push({ x: todayFracX, cumNet: ytdExp - ytdImp });
                }
                cumExp += monthsArr[mm].exp;
                cumImp += monthsArr[mm].imp;
                if (!ytdRecorded) {
                  ytdExp = cumExp;
                  ytdImp = cumImp;
                  ytdRecorded = true;
                }
                pts.push({ x: mm + 1, cumNet: cumExp - cumImp });
              }
            } else {
              cumExp += monthsArr[mm].exp;
              cumImp += monthsArr[mm].imp;
              pts.push({ x: mm + 1, cumNet: cumExp - cumImp });
            }
          }

          if (!ytdRecorded) {
            ytdExp = cumExp;
            ytdImp = cumImp;
          }

          if (pts.length >= 2) {
            curves.push({
              year: yNum,
              isCurrent: isCur,
              points: pts,
              ytdExp: ytdExp,
              ytdImp: ytdImp,
              ytdNet: ytdExp - ytdImp,
              finalNet: cumExp - cumImp
            });
          }
        }
        curves.sort(function (a, b) { return b.year - a.year; });
        yearlyNetCurvesCache = curves;
        energyHistoryCache = curves;
      }

      if (initialBootDone) {
        if (ambientActive) {
          renderAmbientMode();
        } else if (activeTab === 'home' || activeTab === 'energy') {
          renderCurrentTab(true);
        }
      }
      if (onDone) { onDone(); }
    };

    client.getEnergySameDayHistory(uniqueIds, 5, function (err, list) {
      if (!err && list && list.length) {
        for (var r = 0; r < list.length; r++) {
          var gi = sumFromStats(list[r].stats, cfg.gridInStats);
          var go = sumFromStats(list[r].stats, cfg.gridOutStats);
          if ((gi + go) > 0.05) {
            mtdByYear[list[r].year] = { exp: go, imp: gi };
          }
        }
      }
      finalizeCombined();
    });

    if (typeof client.getYearlyMonthlyNetGrid === 'function') {
      client.getYearlyMonthlyNetGrid(cfg.gridOutStats, cfg.gridInStats, 5, function (yErr, yRes) {
        if (!yErr && yRes) { monthlyRaw = yRes; }
        finalizeCombined();
      });
    }
  }

  function renderEnergyTab(titleEl, subEl, actionsEl, bodyEl) {
    ensureEnergyDayStats(false);
    ensureEnergyHistoryStats(false);
    var snap = getEnergySnapshot();

    titleEl.textContent = 'Energy';
    subEl.textContent = snap.selfPoweredPct !== null
      ? ('Live power & today\u2019s totals \u00B7 ' + snap.selfPoweredPct + '% self-powered today')
      : 'Live power flow & daily totals for solar, battery, grid, and home load';

    actionsEl.innerHTML = '<button id="energy-refresh-btn" class="btn btn-dark focusable" data-focus-id="energy-refresh">Refresh Totals</button>';
    document.getElementById('energy-refresh-btn').onclick = function () {
      ensureEnergyDayStats(true);
      ensureEnergyHistoryStats(true);
      showToast('Refreshing energy totals & past years...');
    };

    if (!snap.hasEnergy) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No Energy Sensors Found</div><div class="empty-state-desc">Configure Home Assistant\u2019s Energy Dashboard or add solar, battery, grid, or power sensors to see live energy flow here.</div></div>';
      return;
    }

    var solarActive = snap.solarKw !== null && snap.solarKw >= 0.02;
    var batState = (snap.batKw !== null && snap.batKw < -0.02) ? 'CHARGING' : ((snap.batKw !== null && snap.batKw > 0.02) ? 'DISCHARGING' : 'STANDBY');
    var gridImporting = snap.gridKw !== null && snap.gridKw > 0.02;
    var gridExporting = snap.gridKw !== null && snap.gridKw < -0.02;
    var gridState = gridImporting ? 'IMPORTING' : (gridExporting ? 'EXPORTING' : 'NEUTRAL');
    var houseMode = !gridImporting ? 'SELF-POWERED' : (solarActive || batState === 'DISCHARGING' ? 'HYBRID' : 'ON GRID');
    var socPct = snap.batSoc !== null ? Math.max(0, Math.min(100, Math.round(snap.batSoc))) : null;

    var html = '<div class="energy-kpi-row">';

    // 1. Solar Card
    html +=
      '<button class="energy-kpi-card focusable' + (solarActive ? ' is-solar' : '') + '" data-focus-id="energy-solar">' +
        '<div>' +
          '<div class="energy-kpi-top">' +
            '<div class="energy-kpi-icon solar"><i class="mdi mdi-solar-power-variant"></i></div>' +
            '<div class="tile-state-pill">' + (solarActive ? 'GENERATING' : 'IDLE') + '</div>' +
          '</div>' +
          '<div class="energy-kpi-label">Solar</div>' +
          '<div class="energy-kpi-now">' + escapeHtml(formatPower(snap.solarKw)) + '</div>' +
          (snap.forecastTomorrow !== null ? '<div class="energy-kpi-sub">Tomorrow est: ' + escapeHtml(formatKwh(snap.forecastTomorrow)) + '</div>' : '') +
        '</div>' +
        '<div class="energy-kpi-day"><span>Today</span><strong>' + escapeHtml(formatKwh(snap.solarKwh)) + '</strong></div>' +
      '</button>';

    // 2. Battery Card
    html +=
      '<button class="energy-kpi-card focusable' + (socPct !== null ? ' is-battery' : '') + '" data-focus-id="energy-battery">' +
        '<div>' +
          '<div class="energy-kpi-top">' +
            '<div class="energy-kpi-icon battery"><i class="mdi mdi-battery-charging-80"></i></div>' +
            '<div class="tile-state-pill">' + batState + '</div>' +
          '</div>' +
          '<div class="energy-kpi-label">Battery' + (socPct !== null ? (' \u00B7 ' + socPct + '%') : '') + '</div>' +
          '<div class="energy-kpi-now">' + escapeHtml(formatPower(snap.batKw)) + '</div>' +
          (socPct !== null ? '<div class="energy-soc-track"><div class="energy-soc-fill" style="width:' + socPct + '%;"></div></div>' : '') +
          (snap.batReserve !== null ? '<div class="energy-kpi-sub">Reserve: ' + Math.round(snap.batReserve) + '%</div>' : '') +
        '</div>' +
        '<div class="energy-kpi-day"><span>In <strong>' + escapeHtml(formatKwh(snap.batInKwh)) + '</strong></span><span>Out <strong>' + escapeHtml(formatKwh(snap.batOutKwh)) + '</strong></span></div>' +
      '</button>';

    // 3. Grid Card
    html +=
      '<button class="energy-kpi-card focusable' + (gridImporting ? ' is-grid-import' : (gridExporting ? ' is-grid-export' : '')) + '" data-focus-id="energy-grid">' +
        '<div>' +
          '<div class="energy-kpi-top">' +
            '<div class="energy-kpi-icon ' + (gridImporting ? 'grid-in' : 'grid-out') + '"><i class="mdi mdi-transmission-tower"></i></div>' +
            '<div class="tile-state-pill">' + gridState + '</div>' +
          '</div>' +
          '<div class="energy-kpi-label">Grid</div>' +
          '<div class="energy-kpi-now">' + escapeHtml(formatPower(snap.gridKw)) + '</div>' +
          ((snap.gridInKwh !== null && snap.gridOutKwh !== null)
            ? '<div class="energy-kpi-sub">Net today: ' + ((snap.gridInKwh - snap.gridOutKwh) >= 0 ? '+' : '') + (snap.gridInKwh - snap.gridOutKwh).toFixed(1) + ' kWh</div>'
            : '') +
        '</div>' +
        '<div class="energy-kpi-day"><span>In <strong>' + escapeHtml(formatKwh(snap.gridInKwh)) + '</strong></span><span>Out <strong>' + escapeHtml(formatKwh(snap.gridOutKwh)) + '</strong></span></div>' +
      '</button>';

    // 4. House Load Card
    html +=
      '<button class="energy-kpi-card focusable is-house" data-focus-id="energy-house">' +
        '<div>' +
          '<div class="energy-kpi-top">' +
            '<div class="energy-kpi-icon house"><i class="mdi mdi-home-lightning-bolt"></i></div>' +
            '<div class="tile-state-pill">' + houseMode + '</div>' +
          '</div>' +
          '<div class="energy-kpi-label">House Load</div>' +
          '<div class="energy-kpi-now">' + escapeHtml(formatPower(snap.houseKw)) + '</div>' +
          (snap.selfPoweredPct !== null ? '<div class="energy-kpi-sub">Self-powered today: ' + snap.selfPoweredPct + '%</div>' : '') +
        '</div>' +
        '<div class="energy-kpi-day"><span>Today</span><strong>' + escapeHtml(formatKwh(snap.houseKwh)) + '</strong></div>' +
      '</button>';

    html += '</div>';

    // Bottom 2-column panel: Live Power Flow SVG + Today's Breakdown Bars
    var barRows = [
      { label: 'Solar Generated', val: snap.solarKwh, cls: 'solar' },
      { label: 'House Consumed', val: snap.houseKwh, cls: 'house' },
      { label: 'Grid Imported', val: snap.gridInKwh, cls: 'grid-in' },
      { label: 'Grid Exported', val: snap.gridOutKwh, cls: 'grid-out' },
      { label: 'Battery Charged', val: snap.batInKwh, cls: 'bat-in' },
      { label: 'Battery Discharged', val: snap.batOutKwh, cls: 'bat-out' }
    ];
    var maxKwh = 1;
    for (var b = 0; b < barRows.length; b++) {
      if (barRows[b].val !== null && barRows[b].val > maxKwh) { maxKwh = barRows[b].val; }
    }
    var barsHtml = '<div class="energy-bar-list">';
    for (var bi = 0; bi < barRows.length; bi++) {
      var row = barRows[bi];
      var pct = row.val !== null ? Math.min(100, Math.round((row.val / maxKwh) * 100)) : 0;
      barsHtml +=
        '<div class="energy-bar-item">' +
          '<div class="energy-bar-head"><span class="energy-bar-name">' + row.label + '</span><span class="energy-bar-val">' + escapeHtml(formatKwh(row.val)) + '</span></div>' +
          '<div class="energy-bar-track"><div class="energy-bar-fill ' + row.cls + '" style="width:' + pct + '%;"></div></div>' +
        '</div>';
    }
    barsHtml += '</div>';

    var utilHtml = '';
    if (snap.hasWater || snap.hasGas) {
      utilHtml = '<div class="energy-utilities-row">';
      if (snap.hasWater) {
        utilHtml += '<div class="energy-util-chip"><span class="energy-util-left water"><i class="mdi mdi-water"></i>Water Today</span><span class="energy-util-val">' + escapeHtml(formatUtilityAmount(snap.waterVal, snap.waterUnit)) + '</span></div>';
      }
      if (snap.hasGas) {
        utilHtml += '<div class="energy-util-chip"><span class="energy-util-left gas"><i class="mdi mdi-fire"></i>Gas Today</span><span class="energy-util-val">' + escapeHtml(formatUtilityAmount(snap.gasVal, snap.gasUnit)) + '</span></div>';
      }
      utilHtml += '</div>';
    }

    html +=
      '<div class="energy-lower-row">' +
        '<div class="energy-panel">' +
          '<div class="energy-panel-head">' +
            '<div class="energy-panel-title">Energy Distribution</div>' +
            '<div class="energy-mode-toggle">' +
              '<button id="energy-mode-live" class="energy-mode-btn focusable' + (energyFlowMode === 'live' ? ' active' : '') + '" data-focus-id="energy-mode-live" data-em="live">Live</button>' +
              '<button id="energy-mode-today" class="energy-mode-btn focusable' + (energyFlowMode === 'today' ? ' active' : '') + '" data-focus-id="energy-mode-today" data-em="today">Today</button>' +
            '</div>' +
          '</div>' +
          '<div class="energy-flow-svg-wrap">' + buildEnergyFlowSvg(snap) + '</div>' +
        '</div>' +
        '<div class="energy-panel">' +
          '<div class="energy-panel-head">' +
            '<div class="energy-panel-title">Today\u2019s Totals (kWh)</div>' +
            (snap.selfPoweredPct !== null ? '<div class="energy-panel-badge">' + snap.selfPoweredPct + '% SELF-POWERED</div>' : '') +
          '</div>' +
          barsHtml +
          utilHtml +
        '</div>' +
      '</div>' +
      buildYearlyNetPanelHtml(new Date(), false) +
      buildEnergyPastYearsSectionHtml(snap, new Date(), false);

    bodyEl.innerHTML = html;

    var modeBtns = bodyEl.querySelectorAll('.energy-mode-btn');
    for (var emi = 0; emi < modeBtns.length; emi++) {
      modeBtns[emi].onclick = function () {
        energyFlowMode = this.getAttribute('data-em') || 'live';
        renderCurrentTab(true);
      };
    }
  }

  /* ==================== CAMERAS ==================== */
  function formatCameraAgeShort(ts, now) {
    if (!ts) { return ''; }
    var sec = Math.max(0, Math.round((now - ts) / 1000));
    if (sec < 6) { return 'LIVE'; }
    if (sec < 60) { return sec + 's'; }
    var min = Math.floor(sec / 60);
    if (min < 60) { return min + 'm'; }
    return Math.floor(min / 60) + 'h';
  }

  function updateCameraCardStatusPill(idx, eid) {
    var pill = document.getElementById('cam-pill-' + idx);
    if (!pill) { return; }
    var now = new Date().getTime();
    var entry = cameraThumbCache[eid];
    var fails = cameraFailCount[eid] || 0;
    var hasFrame = !!(entry && entry.canvas);

    if (!hasFrame && fails >= 1) {
      pill.className = 'camera-status-pill is-offline';
      pill.innerHTML = '<span class="cam-live-dot"></span>OFFLINE';
      return;
    }
    if (hasFrame) {
      var ageLabel = formatCameraAgeShort(entry.ts, now);
      if (fails >= 2) {
        pill.className = 'camera-status-pill is-offline';
        pill.innerHTML = '<span class="cam-live-dot"></span>' + escapeHtml(ageLabel || 'OFFLINE');
      } else if (cameraRefreshPaused || config.cameraRefreshMs === 0) {
        pill.className = 'camera-status-pill is-paused';
        pill.innerHTML = '<span class="cam-live-dot"></span>' + escapeHtml(ageLabel === 'LIVE' ? 'PAUSED' : ageLabel);
      } else {
        pill.className = 'camera-status-pill is-live';
        pill.innerHTML = '<span class="cam-live-dot"></span>' + escapeHtml(ageLabel || 'LIVE');
      }
      return;
    }
    var st = client && client.states ? client.states[eid] : null;
    pill.className = 'camera-status-pill';
    pill.textContent = st && st.state ? st.state : 'idle';
  }

  function updateVisibleCameraAgeBadges() {
    if (activeCameraIndex !== -1 || reorderMode || document.hidden) { return; }
    if (activeTab !== 'cameras' && activeTab !== 'rooms') { return; }
    if ((new Date().getTime() - lastUserInteractionAt) < 400) { return; }
    for (var i = 0; i < cachedVisibleCamIndices.length; i++) {
      var idx = cachedVisibleCamIndices[i];
      var eid = cameraEntityIds[idx];
      if (eid) { updateCameraCardStatusPill(idx, eid); }
    }
  }

  function drawImageCover(ctx, src, dstW, dstH) {
    var sw = src.naturalWidth || src.width || 0;
    var sh = src.naturalHeight || src.height || 0;
    if (sw <= 0 || sh <= 0) { return false; }
    var srcRatio = sw / sh;
    var dstRatio = dstW / dstH;
    var sx = 0;
    var sy = 0;
    var sW = sw;
    var sH = sh;
    if (srcRatio > dstRatio) {
      sW = Math.round(sh * dstRatio);
      sx = Math.round((sw - sW) / 2);
    } else if (srcRatio < dstRatio) {
      sH = Math.round(sw / dstRatio);
      sy = Math.round((sh - sH) / 2);
    }
    try {
      ctx.drawImage(src, sx, sy, sW, sH, 0, 0, dstW, dstH);
      return true;
    } catch (e) {
      return false;
    }
  }

  function putCameraThumbCache(eid, imgEl, nowTs) {
    var entry = cameraThumbCache[eid];
    var offCanvas = (entry && entry.canvas) ? entry.canvas : null;
    if (!offCanvas) {
      offCanvas = document.createElement('canvas');
      offCanvas.width = CAM_THUMB_W;
      offCanvas.height = CAM_THUMB_H;
    }
    var octx = offCanvas.getContext('2d');
    if (!octx || !drawImageCover(octx, imgEl, CAM_THUMB_W, CAM_THUMB_H)) {
      return null;
    }
    cameraThumbCache[eid] = { canvas: offCanvas, ts: nowTs };

    // Keep LRU order bounded so even 50+ cameras stay under ~14 MB total RAM
    var pos = cameraThumbCacheOrder.indexOf(eid);
    if (pos !== -1) { cameraThumbCacheOrder.splice(pos, 1); }
    cameraThumbCacheOrder.push(eid);
    while (cameraThumbCacheOrder.length > MAX_CAM_THUMB_CACHE) {
      var evictId = cameraThumbCacheOrder.shift();
      if (evictId !== eid && cameraThumbCache[evictId]) {
        try {
          cameraThumbCache[evictId].canvas.width = 1;
          cameraThumbCache[evictId].canvas.height = 1;
        } catch (e) {}
        delete cameraThumbCache[evictId];
      }
    }
    return cameraThumbCache[eid];
  }

  function paintCameraCardFromCache(idx, eid) {
    var entry = cameraThumbCache[eid];
    if (!entry || !entry.canvas) { return false; }
    var canvas = document.getElementById('cam-canvas-' + idx);
    if (!canvas) { return false; }
    var ctx = canvas.getContext('2d');
    if (!ctx) { return false; }
    try {
      ctx.drawImage(entry.canvas, 0, 0, CAM_THUMB_W, CAM_THUMB_H);
    } catch (e) {
      return false;
    }
    canvas.style.visibility = 'visible';
    var ph = document.getElementById('cam-ph-' + idx);
    if (ph) { ph.style.display = 'none'; }
    updateCameraCardStatusPill(idx, eid);
    return true;
  }

  function hydrateCachedCameraCanvases() {
    for (var i = 0; i < cameraEntityIds.length; i++) {
      var eid = cameraEntityIds[i];
      if (cameraThumbCache[eid]) {
        paintCameraCardFromCache(i, eid);
      } else {
        updateCameraCardStatusPill(i, eid);
      }
    }
  }

  function probeGo2rtcStreamsUrl(baseUrl, cb) {
    try {
      var xhr = new XMLHttpRequest();
      var finished = false;
      var guard = setTimeout(function () {
        if (!finished) {
          finished = true;
          try { xhr.abort(); } catch (e) {}
          cb(false, null);
        }
      }, 2500);
      xhr.open('GET', baseUrl + '/api/streams', true);
      xhr.onreadystatechange = function () {
        if (xhr.readyState !== 4 || finished) { return; }
        finished = true;
        clearTimeout(guard);
        if (xhr.status >= 200 && xhr.status < 300 && xhr.responseText) {
          try {
            var parsed = JSON.parse(xhr.responseText);
            if (parsed && typeof parsed === 'object') {
              var map = {};
              for (var sName in parsed) {
                if (parsed.hasOwnProperty(sName)) { map[sName] = true; }
              }
              cb(true, map);
              return;
            }
          } catch (e) {}
        }
        cb(false, null);
      };
      xhr.send();
    } catch (e) {
      cb(false, null);
    }
  }

  function ensureGo2rtcStreamCatalog(onDone) {
    if (demoMode || !config.go2rtcUrl || !isSafeUrl(config.go2rtcUrl)) {
      if (onDone) { onDone(); }
      return;
    }
    var now = new Date().getTime();
    if (go2rtcCatalogUrl !== config.go2rtcUrl) {
      go2rtcCatalogUrl = config.go2rtcUrl;
      go2rtcKnownStreams = null;
      go2rtcStreamsFetchedAt = 0;
      go2rtcConsecFailCount = 0;
      go2rtcSnapDisabledUntil = 0;
      cameraGo2rtcBackoff = {};
      cameraFastGo2rtc = {};
    }
    if (go2rtcStreamsFetchedAt && (now - go2rtcStreamsFetchedAt) < 300000) {
      if (onDone) { onDone(); }
      return;
    }
    if (go2rtcStreamsFetching) {
      if (onDone) { onDone(); }
      return;
    }
    go2rtcStreamsFetching = true;
    var activeUrl = config.go2rtcUrl;
    probeGo2rtcStreamsUrl(activeUrl, function (ok, map) {
      if (ok && map) {
        go2rtcStreamsFetching = false;
        go2rtcStreamsFetchedAt = new Date().getTime();
        go2rtcKnownStreams = map;
        if (onDone) { onDone(); }
        return;
      }
      // Self-heal: if saved go2rtcUrl is unreachable, test baked-in default go2rtcUrl (non-store builds)
      var defG2 = normalizeBaseUrl((global.HA_DEFAULT_CONFIG || {}).go2rtcUrl);
      if (defG2 && isSafeUrl(defG2) && defG2 !== activeUrl) {
        probeGo2rtcStreamsUrl(defG2, function (okDef, defMap) {
          go2rtcStreamsFetching = false;
          go2rtcStreamsFetchedAt = new Date().getTime();
          if (okDef && defMap) {
            config.go2rtcUrl = defG2;
            config.userSetGo2rtc = false;
            saveConfig(config);
            go2rtcCatalogUrl = defG2;
            go2rtcKnownStreams = defMap;
            go2rtcConsecFailCount = 0;
            go2rtcSnapDisabledUntil = 0;
            cameraGo2rtcBackoff = {};
            cameraFastGo2rtc = {};
            if (cameraStreamMode === 'fullres') {
              saveCameraMode('hls');
            }
            showToast('Updated go2rtc server URL', 3500);
          }
          if (onDone) { onDone(); }
        });
        return;
      }
      go2rtcStreamsFetching = false;
      go2rtcStreamsFetchedAt = new Date().getTime();
      if (onDone) { onDone(); }
    });
  }

  function canUseGo2rtcForStream(streamName) {
    if (demoMode || !config.go2rtcUrl || !isSafeUrl(config.go2rtcUrl)) { return false; }
    if (go2rtcKnownStreams !== null) {
      return !!go2rtcKnownStreams[streamName];
    }
    return true;
  }

  function canUseGo2rtcForSnapshot(eid) {
    if (demoMode || !config.go2rtcUrl || !isSafeUrl(config.go2rtcUrl)) { return false; }
    var now = new Date().getTime();
    if (now < go2rtcSnapDisabledUntil) { return false; }
    var slug = eid.replace(/^camera\./, '');
    if (!canUseGo2rtcForStream(slug)) { return false; }
    if (cameraGo2rtcBackoff[eid] && now < cameraGo2rtcBackoff[eid]) { return false; }
    return true;
  }

  // Computes visible card indices ONCE (single scrollEl rect read) and caches the result
  // so the refresh scheduler never forces synchronous layout reads on every worker tick.
  function refreshVisibleCameraCache(nudgeLoop) {
    var vis = [];
    var scrollEl = document.getElementById('rooms-detail-pane') || document.getElementById('content-scroll');
    if (!scrollEl || cameraEntityIds.length === 0) {
      for (var a = 0; a < cameraEntityIds.length; a++) { vis.push(a); }
      cachedVisibleCamIndices = vis;
      return vis;
    }
    var sRect = scrollEl.getBoundingClientRect();
    var topBound = sRect.top - 120;
    var botBound = sRect.bottom + 120;
    for (var i = 0; i < cameraEntityIds.length; i++) {
      var cardEl = document.getElementById('cam-card-' + i);
      if (!cardEl) { continue; }
      var cRect = cardEl.getBoundingClientRect();
      if (cRect.bottom >= topBound && cRect.top <= botBound) {
        vis.push(i);
      }
    }
    cachedVisibleCamIndices = vis;
    if (nudgeLoop && activeCameraIndex === -1 && !reorderMode && !document.hidden &&
        (activeTab === 'cameras' || activeTab === 'rooms')) {
      scheduleCameraTick(120);
    }
    return vis;
  }

  function scheduleVisibleCameraRecalc() {
    if ((activeTab !== 'cameras' && activeTab !== 'home' && activeTab !== 'rooms') || activeCameraIndex !== -1 || reorderMode) {
      return;
    }
    if (cameraScrollDebounce) { clearTimeout(cameraScrollDebounce); }
    cameraScrollDebounce = setTimeout(function () {
      cameraScrollDebounce = null;
      refreshVisibleCameraCache(true);
    }, 260);
  }

  function renderCamerasTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allCams = getCameraEntities();
    var areaMap = {};
    var areaNames = [];
    var hasNamedAreas = false;
    for (var ai = 0; ai < allCams.length; ai++) {
      var cArea = client.getAreaName(allCams[ai].entity_id);
      if (cArea && cArea !== 'Other') { hasNamedAreas = true; }
      if (!areaMap[cArea]) {
        areaMap[cArea] = 0;
        areaNames.push(cArea);
      }
      areaMap[cArea]++;
    }
    areaNames.sort(function (a, b) {
      if (a === 'Other') { return 1; }
      if (b === 'Other') { return -1; }
      var al = a.toLowerCase();
      var bl = b.toLowerCase();
      return al < bl ? -1 : (al > bl ? 1 : 0);
    });

    var favCount = countFavoritesIn(allCams);
    if (selectedCameraFilter === null) {
      selectedCameraFilter = favCount > 0 ? '__fav__' : '__all__';
    } else if (selectedCameraFilter === '__fav__' && favCount === 0) {
      selectedCameraFilter = '__all__';
    } else if (selectedCameraFilter !== '__fav__' && selectedCameraFilter !== '__all__' && !areaMap[selectedCameraFilter]) {
      selectedCameraFilter = '__all__';
    }

    var cams = [];
    cameraEntityIds = [];
    for (var i = 0; i < allCams.length; i++) {
      var camArea = client.getAreaName(allCams[i].entity_id);
      if (selectedCameraFilter === '__all__' ||
          (selectedCameraFilter === '__fav__' && isFavorite(allCams[i].entity_id)) ||
          (selectedCameraFilter === camArea)) {
        cams.push(allCams[i]);
        cameraEntityIds.push(allCams[i].entity_id);
      }
    }

    var effCols = getEffectiveCameraCols(allCams.length);
    var layoutLabel = effCols === 4 ? '4\u00D73 Wall' : (effCols === 2 ? '2\u00D72 Large' : '3\u00D72 Grid');
    var cadLabel = cameraRefreshPaused
      ? 'Paused'
      : (config.cameraRefreshMs === 0 ? 'Manual refresh' : ('Auto every ' + Math.round(config.cameraRefreshMs / 1000) + 's'));

    titleEl.textContent = 'Cameras';
    subEl.textContent = (cams.length === allCams.length ? (allCams.length + ' cameras') : (cams.length + ' of ' + allCams.length + ' cameras')) +
      ' \u00B7 ' + layoutLabel + ' \u00B7 ' + cadLabel;

    var pillsHtml =
      '<button class="filter-pill fav-pill focusable' + (selectedCameraFilter === '__fav__' ? ' active' : '') + '" data-focus-id="cfilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedCameraFilter === '__all__' ? ' active' : '') + '" data-focus-id="cfilter-1" data-filter="__all__">All (' + allCams.length + ')</button>';
    if (hasNamedAreas) {
      for (var ap = 0; ap < areaNames.length; ap++) {
        var an = areaNames[ap];
        pillsHtml += '<button class="filter-pill focusable' + (selectedCameraFilter === an ? ' active' : '') + '" data-focus-id="cfilter-' + (ap + 2) + '" data-filter="' + escapeHtml(an) + '">' + escapeHtml(an) + ' (' + areaMap[an] + ')</button>';
      }
    }
    filterEl.innerHTML = pillsHtml;
    filterEl.className = 'filter-bar';
    var cPills = filterEl.querySelectorAll('.filter-pill');
    for (var cp = 0; cp < cPills.length; cp++) {
      cPills[cp].onclick = function () {
        selectedCameraFilter = this.getAttribute('data-filter');
        stopCameraPolling();
        renderCurrentTab(true);
      };
    }

    if (!reorderMode) {
      actionsEl.innerHTML =
        '<div class="cam-density-group">' +
          '<button class="cam-density-btn focusable' + (effCols === 2 ? ' active' : '') + '" data-focus-id="cams-cols-2" data-cam-cols="2" title="2 Columns (Large)">2\u00D72</button>' +
          '<button class="cam-density-btn focusable' + (effCols === 3 ? ' active' : '') + '" data-focus-id="cams-cols-3" data-cam-cols="3" title="3 Columns (Standard)">3\u00D72</button>' +
          '<button class="cam-density-btn focusable' + (effCols === 4 ? ' active' : '') + '" data-focus-id="cams-cols-4" data-cam-cols="4" title="4 Columns (Multi-Cam Wall)">4\u00D73</button>' +
        '</div>' +
        '<button id="cams-pause-btn" class="btn btn-dark btn-cam-live focusable' + (cameraRefreshPaused ? ' is-paused' : '') + '" data-focus-id="cams-pause">' +
          '<i class="mdi ' + (cameraRefreshPaused ? 'mdi-play' : 'mdi-pause') + '"></i>' + (cameraRefreshPaused ? 'Paused' : 'Live') +
        '</button>' +
        '<button id="cams-refresh-btn" class="btn btn-dark focusable" data-focus-id="cams-refresh">Refresh</button>';

      var colBtns = actionsEl.querySelectorAll('[data-cam-cols]');
      for (var cb = 0; cb < colBtns.length; cb++) {
        colBtns[cb].onclick = function () {
          var nextCols = parseInt(this.getAttribute('data-cam-cols'), 10);
          saveCameraLayout(nextCols);
          stopCameraPolling();
          renderCurrentTab(true);
        };
      }
      var pauseBtn = document.getElementById('cams-pause-btn');
      if (pauseBtn) {
        pauseBtn.onclick = function () {
          cameraRefreshPaused = !cameraRefreshPaused;
          showToast(cameraRefreshPaused ? 'Camera wall auto-refresh paused' : 'Camera wall live refresh resumed');
          stopCameraPolling();
          renderCurrentTab(true);
        };
      }
      var refBtn = document.getElementById('cams-refresh-btn');
      if (refBtn) {
        refBtn.onclick = function () {
          startCameraGridLoop(true);
          showToast('Refreshing visible cameras...');
        };
      }
    }
    addReorderButtonsToHeader(actionsEl, 'cameras', cams.length);

    if (cams.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No cameras in this view</div><div class="empty-state-desc">Tap the star icon on any camera to add it to Favorites, or switch to All above.</div></div>';
      return;
    }

    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cameras with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += '<div class="card-grid camera-grid cam-grid-' + effCols + '">';
    for (var k = 0; k < cams.length; k++) {
      html += buildCameraCardHtml(cams[k], k, 'cam');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    hydrateCachedCameraCanvases();
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'cameras', cameraEntityIds);

    startCameraGridLoop(false);
  }

  function loadSingleCameraSnapshot(idx, eid, mySeq, onComplete) {
    var canvas = document.getElementById('cam-canvas-' + idx);
    var ph = document.getElementById('cam-ph-' + idx);
    if (!canvas) { onComplete(false); return; }
    var nowTs = new Date().getTime();

    function markFinalFailure() {
      var prevFails = (cameraFailCount[eid] || 0) + 1;
      cameraFailCount[eid] = prevFails;
      var backoffMs = prevFails >= 3 ? 60000 : (prevFails === 2 ? 45000 : 30000);
      cameraFailCooldown[eid] = new Date().getTime() + backoffMs;
      delete cameraForceOnceMap[eid];
      if (mySeq === cameraRefreshSeq && document.body.contains(canvas)) {
        if (ph && !cameraThumbCache[eid]) {
          ph.style.display = 'flex';
          ph.innerHTML = '<i class="mdi mdi-video-off-outline"></i><span>Unavailable</span>';
        }
        updateCameraCardStatusPill(idx, eid);
      }
      onComplete(false);
    }

    function loadUrl(finalUrl, timeoutMs, isGo2rtc, onFail) {
      var loader = new Image();
      activeThumbLoaders.push(loader);
      var doneFlag = false;
      var startedAt = new Date().getTime();

      function detachLoader() {
        var idxL = activeThumbLoaders.indexOf(loader);
        if (idxL !== -1) { activeThumbLoaders.splice(idxL, 1); }
        loader.onload = null;
        loader.onerror = null;
        try { loader.src = ''; } catch (e) {}
      }

      var guard = setTimeout(function () {
        if (!doneFlag) {
          doneFlag = true;
          detachLoader();
          if (onFail) { onFail(); } else { markFinalFailure(); }
        }
      }, timeoutMs);

      loader.onload = function () {
        if (doneFlag) { return; }
        doneFlag = true;
        clearTimeout(guard);

        var elapsed = new Date().getTime() - startedAt;
        if (isGo2rtc) {
          go2rtcConsecFailCount = 0;
          delete cameraGo2rtcBackoff[eid];
          cameraFastGo2rtc[eid] = (elapsed < 1200);
        }

        function commitDecodedFrame() {
          var commitNow = new Date().getTime();
          if (mySeq !== cameraRefreshSeq || !document.body.contains(canvas)) {
            detachLoader();
            onComplete(false);
            return;
          }
          // Downscale 4K snapshot into a tiny 512x288 cached canvas (590 KB vs 33 MB RGBA!),
          // then immediately release the full-res Image buffer.
          var cachedEntry = putCameraThumbCache(eid, loader, commitNow);
          detachLoader();
          if (!cachedEntry) {
            if (onFail) { onFail(); } else { markFinalFailure(); }
            return;
          }
          lastCamPaintAt = commitNow;
          delete cameraFailCooldown[eid];
          delete cameraFailCount[eid];
          delete cameraForceOnceMap[eid];
          cameraLastLoadedAt[eid] = commitNow;
          paintCameraCardFromCache(idx, eid);
          flashCameraRefreshRing(idx);
          onComplete(true);
        }

        // Yield if user is actively navigating/scrolling OR another camera just painted within 180ms
        var readyNow = new Date().getTime();
        var inputWait = (readyNow - lastUserInteractionAt) < 220 ? 160 : 0;
        var paintGap = (readyNow - lastCamPaintAt) < 180 ? (190 - (readyNow - lastCamPaintAt)) : 0;
        var deferMs = Math.max(inputWait, paintGap);
        if (deferMs > 0) {
          setTimeout(commitDecodedFrame, deferMs);
        } else {
          commitDecodedFrame();
        }
      };

      loader.onerror = function () {
        if (doneFlag) { return; }
        doneFlag = true;
        clearTimeout(guard);
        detachLoader();
        if (onFail) { onFail(); } else { markFinalFailure(); }
      };

      loader.src = finalUrl;
    }

    function loadViaSignedPath() {
      if (mySeq !== cameraRefreshSeq) { onComplete(false); return; }
      client.signPath('/api/camera_proxy/' + eid, 60, function (err, url) {
        if (mySeq !== cameraRefreshSeq) { onComplete(false); return; }
        if (err || !url) {
          markFinalFailure();
          return;
        }
        loadUrl(url, 6500, false, null);
      });
    }

    function loadFromHa() {
      if (mySeq !== cameraRefreshSeq) { onComplete(false); return; }
      var st = client.states[eid];
      var ep = st && st.attributes ? st.attributes.entity_picture : null;
      if (ep && ep.indexOf('/') === 0) {
        var sep = ep.indexOf('?') === -1 ? '?' : '&';
        // If HA entity_picture fails (e.g. rotated access_token 403), retry once via signed URL
        loadUrl(client.haUrl + ep + sep + 'time=' + nowTs, 6500, false, loadViaSignedPath);
      } else {
        loadViaSignedPath();
      }
    }

    if (canUseGo2rtcForSnapshot(eid)) {
      var slug = eid.replace(/^camera\./, '');
      var g2Url = config.go2rtcUrl + '/api/frame.jpeg?src=' + encodeURIComponent(slug) + '&t=' + nowTs;
      loadUrl(g2Url, 2500, true, function () {
        // Put failing go2rtc snapshot stream on 5-min backoff so future cycles hit HA in 0ms
        var failNow = new Date().getTime();
        cameraGo2rtcBackoff[eid] = failNow + 300000;
        delete cameraFastGo2rtc[eid];
        go2rtcConsecFailCount++;
        if (go2rtcConsecFailCount >= 3) {
          go2rtcSnapDisabledUntil = failNow + 180000;
        }
        loadFromHa();
      });
    } else {
      loadFromHa();
    }
  }

  function getFocusedCameraIndex() {
    var cur = TVNav.getCurrent();
    if (!cur || !cur.getAttribute) { return -1; }
    var attr = cur.getAttribute('data-cam-index');
    if (attr === null || attr === '') { return -1; }
    var n = parseInt(attr, 10);
    return isNaN(n) ? -1 : n;
  }

  // Picks the highest-priority visible camera needing a snapshot without any DOM/layout reads:
  // 1) Visible cameras with no cached frame yet (focused first)
  // 2) Forced one-shot refresh (Refresh button)
  // 3) Currently focused camera (slightly fresher cadence)
  // 4) Stalest visible camera overdue past config.cameraRefreshMs
  function pickNextCameraCandidate(now, refreshInterval) {
    var vis = cachedVisibleCamIndices;
    if (!vis || vis.length === 0) { return { idx: -1, cold: false, nextDueIn: 1500 }; }
    var focusedIdx = getFocusedCameraIndex();

    // Pass 1: Cold visible cameras (no cached thumbnail yet) or explicit Refresh click
    var coldCandidate = -1;
    for (var i = 0; i < vis.length; i++) {
      var idx = vis[i];
      var eid = cameraEntityIds[idx];
      if (!eid || cameraInFlightMap[idx]) { continue; }
      if (cameraFailCooldown[eid] && now < cameraFailCooldown[eid]) { continue; }
      if (!cameraThumbCache[eid] || cameraForceOnceMap[eid]) {
        if (idx === focusedIdx) { return { idx: idx, cold: true, nextDueIn: 0 }; }
        if (coldCandidate === -1) { coldCandidate = idx; }
      }
    }
    if (coldCandidate !== -1) {
      return { idx: coldCandidate, cold: true, nextDueIn: 0 };
    }

    // If paused or manual mode, stay completely idle once all visible cards have a frame
    if (cameraRefreshPaused || refreshInterval <= 0) {
      return { idx: -1, cold: false, nextDueIn: 0 };
    }

    // Pass 2: Steady-state refresh respecting refreshInterval (focused camera gets 65% cadence)
    var bestIdx = -1;
    var bestOverdue = -1;
    var minWait = 2000;
    for (var j = 0; j < vis.length; j++) {
      var jIdx = vis[j];
      var jEid = cameraEntityIds[jIdx];
      if (!jEid || cameraInFlightMap[jIdx]) { continue; }
      if (cameraFailCooldown[jEid] && now < cameraFailCooldown[jEid]) {
        var cdWait = cameraFailCooldown[jEid] - now;
        if (cdWait < minWait) { minWait = cdWait; }
        continue;
      }
      var lastTs = cameraLastLoadedAt[jEid] || (cameraThumbCache[jEid] ? cameraThumbCache[jEid].ts : 0);
      var targetAge = (jIdx === focusedIdx) ? Math.max(3000, Math.round(refreshInterval * 0.65)) : refreshInterval;
      var age = now - lastTs;
      if (age >= targetAge) {
        var overdue = age - targetAge + (jIdx === focusedIdx ? 100000 : 0);
        if (overdue > bestOverdue) {
          bestOverdue = overdue;
          bestIdx = jIdx;
        }
      } else {
        var rem = targetAge - age;
        if (rem < minWait) { minWait = rem; }
      }
    }

    if (bestIdx !== -1) {
      return { idx: bestIdx, cold: false, nextDueIn: 0 };
    }
    return { idx: -1, cold: false, nextDueIn: Math.max(400, Math.min(2000, minWait)) };
  }

  function scheduleCameraTick(delayMs) {
    if (cameraRefreshTimer) {
      clearTimeout(cameraRefreshTimer);
      cameraRefreshTimer = null;
    }
    var mySeq = cameraRefreshSeq;
    cameraRefreshTimer = setTimeout(function () {
      cameraRefreshTimer = null;
      runSmartCameraTick(mySeq);
    }, delayMs);
  }

  function runSmartCameraTick(mySeq) {
    if (mySeq !== cameraRefreshSeq || !client || !client.connected || reorderMode || document.hidden || activeCameraIndex !== -1) {
      return;
    }
    if (activeTab !== 'cameras' && activeTab !== 'home' && activeTab !== 'rooms') {
      return;
    }

    var now = new Date().getTime();
    var refreshInterval = (config.cameraRefreshMs && config.cameraRefreshMs > 0)
      ? Math.max(3000, config.cameraRefreshMs)
      : 0;

    var pick = pickNextCameraCandidate(now, refreshInterval);
    if (pick.idx === -1) {
      if (pick.nextDueIn > 0) {
        scheduleCameraTick(pick.nextDueIn);
      }
      return;
    }

    // Always yield to active remote / Magic Remote / scroll input so navigation stays instant!
    // Cold-load (blank card) uses a short 180ms yield so opening the Cameras tab populates promptly;
    // steady-state refreshes yield a full 650ms so scrolling and D-Pad browsing never hitch.
    var sinceInput = now - lastUserInteractionAt;
    var yieldWindow = pick.cold ? 180 : 650;
    if (sinceInput < yieldWindow) {
      scheduleCameraTick(Math.max(100, yieldWindow + 30 - sinceInput));
      return;
    }

    var eid = cameraEntityIds[pick.idx];
    // Concurrency budget: cap at 2 overlapping network fetches (leaving 4 of 6 HTTP/1.1 sockets free
    // for instant fullscreen video and HA commands), while lastCamPaintAt serializes canvas blits!
    var maxConcurrent = 2;
    if (cameraActiveWorkers >= maxConcurrent) {
      return;
    }

    cameraActiveWorkers++;
    cameraInFlightMap[pick.idx] = true;

    loadSingleCameraSnapshot(pick.idx, eid, mySeq, function (ok) {
      delete cameraInFlightMap[pick.idx];
      cameraActiveWorkers = Math.max(0, cameraActiveWorkers - 1);
      if (mySeq !== cameraRefreshSeq || reorderMode || document.hidden || activeCameraIndex !== -1) {
        return;
      }
      if (activeTab !== 'cameras' && activeTab !== 'home' && activeTab !== 'rooms') {
        return;
      }
      // Give the browser main thread / GC generous breathing room between full-res JPEG decodes
      var cooldownMs = cameraFastGo2rtc[eid] ? 160 : (ok ? 240 : 180);
      scheduleCameraTick(cooldownMs);
    });

    // Stagger launching the 2nd worker by 220ms so completions arrive smoothly one at a time
    if (cameraActiveWorkers < maxConcurrent) {
      scheduleCameraTick(220);
    }
  }

  function startSmartCameraScheduler() {
    if (!client || !client.connected || reorderMode || document.hidden || activeCameraIndex !== -1) { return; }
    var mySeq = ++cameraRefreshSeq;
    cameraActiveWorkers = 0;
    cameraInFlightMap = {};
    if (cameraAgeTimer) { clearInterval(cameraAgeTimer); }
    cameraAgeTimer = setInterval(updateVisibleCameraAgeBadges, 3000);
    scheduleCameraTick(60);
    // Keep reference to mySeq via cameraRefreshSeq (already incremented above)
    void mySeq;
  }

  function openCameraModal(index) {
    if (index < 0 || index >= cameraEntityIds.length) { return; }
    stopCameraPolling();
    activeCameraIndex = index;
    var modal = document.getElementById('camera-modal');
    modal.className = 'camera-modal';
    TVNav.setScope(modal);
    TVNav.focusById('cam-close');
    loadActiveCameraStream();
  }

  function stopActiveCameraMedia() {
    if (cameraFullSnapTimer) {
      clearInterval(cameraFullSnapTimer);
      cameraFullSnapTimer = null;
    }
    if (activeHls) {
      try { activeHls.destroy(); } catch (e) {}
      activeHls = null;
    }
    var videoEl = document.getElementById('camera-full-video');
    var imgEl = document.getElementById('camera-full-img');
    if (videoEl) {
      videoEl.onplaying = null;
      videoEl.oncanplay = null;
      videoEl.ontimeupdate = null;
      videoEl.onerror = null;
      try {
        videoEl.pause();
        videoEl.innerHTML = '';
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch (e) {}
      videoEl.className = 'camera-full-video hidden';
    }
    if (imgEl) {
      imgEl.onload = null;
      imgEl.onerror = null;
      imgEl.src = '';
      imgEl.className = 'camera-full-img hidden';
    }
  }

  function updateCameraMuteButton() {
    var btn = document.getElementById('cam-mute-btn');
    var videoEl = document.getElementById('camera-full-video');
    if (videoEl) { videoEl.muted = cameraMuted; }
    if (btn) {
      btn.innerHTML = '<i class="mdi ' + (cameraMuted ? 'mdi-volume-off' : 'mdi-volume-high') + '"></i>';
    }
  }

  function updateCameraModeButtons() {
    updateCameraMuteButton();
    var btns = document.querySelectorAll('.cam-mode-pill');
    for (var i = 0; i < btns.length; i++) {
      var m = btns[i].getAttribute('data-cam-mode');
      var cls = btns[i].className.replace(/\bactive\b/g, '').replace(/\s+/g, ' ').trim();
      if (m === cameraStreamMode) { cls += ' active'; }
      btns[i].className = cls;
    }
  }

  function loadActiveCameraStream() {
    if (activeCameraIndex < 0 || activeCameraIndex >= cameraEntityIds.length) { return; }
    var mySeq = ++cameraLoadSeq;
    stopActiveCameraMedia();
    updateCameraModeButtons();

    var eid = cameraEntityIds[activeCameraIndex];
    var st = client.states[eid];
    var titleEl = document.getElementById('camera-full-title');
    var counterEl = document.getElementById('camera-full-counter');
    var livePill = document.getElementById('camera-live-pill');
    var videoEl = document.getElementById('camera-full-video');
    var imgEl = document.getElementById('camera-full-img');
    var loadEl = document.getElementById('camera-full-loading');

    titleEl.textContent = st ? getFriendlyName(st) : eid;
    counterEl.textContent = (activeCameraIndex + 1) + ' / ' + cameraEntityIds.length;
    loadEl.textContent = cameraStreamMode === 'fullres'
      ? 'Loading full-res feed...'
      : (cameraStreamMode === 'mjpeg' ? 'Loading low-res stream...' : 'Requesting HLS stream...');
    loadEl.style.display = 'block';

    function startFullResSnapshotLoop() {
      if (mySeq !== cameraLoadSeq) { return; }
      stopActiveCameraMedia();
      if (livePill) { livePill.textContent = 'FULL-RES'; }
      imgEl.className = 'camera-full-img';

      function fetchFrame() {
        if (mySeq !== cameraLoadSeq || activeCameraIndex === -1) { return; }
        var curSt = client.states[eid];
        var ep = curSt && curSt.attributes ? curSt.attributes.entity_picture : null;
        if (ep) {
          var sep = ep.indexOf('?') === -1 ? '?' : '&';
          var url = client.haUrl + ep + sep + 'time=' + (new Date().getTime());
          var pre = new Image();
          pre.onload = function () {
            if (mySeq !== cameraLoadSeq) { return; }
            imgEl.src = url;
            loadEl.style.display = 'none';
          };
          pre.onerror = function () {
            if (mySeq !== cameraLoadSeq) { return; }
            if (loadEl.style.display !== 'none') { loadEl.textContent = 'Camera feed unavailable'; }
          };
          pre.src = url;
        } else {
          client.signPath('/api/camera_proxy/' + eid, 60, function (err, url) {
            if (mySeq !== cameraLoadSeq || err || !url) { return; }
            imgEl.onload = function () { loadEl.style.display = 'none'; };
            imgEl.src = url;
          });
        }
      }

      fetchFrame();
      cameraFullSnapTimer = setInterval(fetchFrame, 1500);
    }

    function startLowResMjpegStream() {
      if (mySeq !== cameraLoadSeq) { return; }
      stopActiveCameraMedia();
      if (livePill) { livePill.textContent = 'LOW-RES'; }
      imgEl.className = 'camera-full-img';
      client.signPath('/api/camera_proxy_stream/' + eid, 600, function (err, url) {
        if (mySeq !== cameraLoadSeq) { return; }
        if (err || !url) {
          startFullResSnapshotLoop();
          return;
        }
        imgEl.onload = function () {
          if (mySeq !== cameraLoadSeq) { return; }
          loadEl.style.display = 'none';
        };
        imgEl.onerror = function () {
          if (mySeq !== cameraLoadSeq) { return; }
          startFullResSnapshotLoop();
        };
        imgEl.src = url;
      });
    }

    function playDirectMp4(mp4Url, label, onFail) {
      if (mySeq !== cameraLoadSeq) { return; }
      stopActiveCameraMedia();
      if (livePill) { livePill.textContent = label || 'LIVE'; }
      videoEl.className = 'camera-full-video';
      loadEl.textContent = label + ': Connecting...';
      loadEl.style.display = 'block';

      var started = false;
      var lastStage = 'mp4:connect';
      var fallbackTimeout = setTimeout(function () {
        if (mySeq === cameraLoadSeq && !started) {
          onFail('timeout (' + lastStage + ', rs=' + videoEl.readyState + ')');
        }
      }, 6000);

      function markStarted() {
        if (mySeq !== cameraLoadSeq || started) { return; }
        started = true;
        clearTimeout(fallbackTimeout);
        loadEl.style.display = 'none';
      }

      videoEl.onplaying = markStarted;
      videoEl.oncanplay = function () {
        if (mySeq !== cameraLoadSeq) { return; }
        lastStage = 'mp4:canplay';
        try {
          var p = videoEl.play();
          if (p && typeof p.catch === 'function') { p.catch(function () {}); }
        } catch (e) {}
      };
      videoEl.ontimeupdate = function () {
        if (videoEl.currentTime > 0) { markStarted(); }
      };
      videoEl.onerror = function () {
        if (mySeq !== cameraLoadSeq || started) { return; }
        clearTimeout(fallbackTimeout);
        var errCode = videoEl.error ? videoEl.error.code : '?';
        onFail('mp4 error code ' + errCode);
      };

      videoEl.muted = cameraMuted;
      videoEl.src = mp4Url;
      try {
        videoEl.load();
        var playRes = videoEl.play();
        if (playRes && typeof playRes.catch === 'function') {
          playRes.catch(function () {
            if (!cameraMuted) {
              cameraMuted = true;
              updateCameraMuteButton();
              try { videoEl.play(); } catch (e2) {}
            }
          });
        }
      } catch (e) {
        clearTimeout(fallbackTimeout);
        onFail(e.message);
      }
    }

    function playHlsUrl(hlsUrl, label, preferNative, onFail) {
      if (mySeq !== cameraLoadSeq) { return; }
      stopActiveCameraMedia();
      if (livePill) { livePill.textContent = label || 'HLS LIVE'; }
      videoEl.className = 'camera-full-video';

      var started = false;
      var recoveredOnce = false;
      var lastStage = 'init';
      var fallbackTimeout = setTimeout(function () {
        if (mySeq === cameraLoadSeq && !started) {
          onFail('timeout (' + lastStage + ')');
        }
      }, 10000);

      function markStarted() {
        if (mySeq !== cameraLoadSeq || started) { return; }
        started = true;
        clearTimeout(fallbackTimeout);
        loadEl.style.display = 'none';
      }

      function nudgePlayFromBuffer() {
        if (mySeq !== cameraLoadSeq || started) { return; }
        try {
          if (videoEl.buffered && videoEl.buffered.length > 0) {
            var bStart = videoEl.buffered.start(0);
            var bEnd = videoEl.buffered.end(videoEl.buffered.length - 1);
            lastStage = 'buf ' + bStart.toFixed(1) + '-' + bEnd.toFixed(1) + 's';
            loadEl.textContent = label + ': ' + lastStage;
            if (videoEl.currentTime < bStart + 0.02) {
              videoEl.currentTime = bStart + 0.05;
            }
          }
          var p = videoEl.play();
          if (p && typeof p.catch === 'function') { p.catch(function () {}); }
        } catch (e) {}
      }

      videoEl.onplaying = markStarted;
      videoEl.oncanplay = nudgePlayFromBuffer;
      videoEl.ontimeupdate = function () {
        if (videoEl.currentTime > 0) { markStarted(); }
      };

      // Use hls.js MSE for H.264 MPEG-TS streams unless preferNative is set (e.g. 4K HEVC/H.265 on LG TV hardware)
      if (!preferNative && global.Hls && global.Hls.isSupported()) {
        lastStage = 'manifest';
        loadEl.textContent = label + ': Loading stream...';
        try {
          activeHls = new global.Hls({
            enableWorker: false,
            lowLatencyMode: false,
            startPosition: -1,
            backBufferLength: 6,
            liveSyncDurationCount: 1,
            liveMaxLatencyDurationCount: 4,
            maxBufferLength: 4,
            maxMaxBufferLength: 10,
            maxBufferHole: 2.5,
            manifestLoadingTimeOut: 8000,
            fragLoadingTimeOut: 8000
          });
          activeHls.on(global.Hls.Events.MANIFEST_PARSED, function () {
            if (mySeq !== cameraLoadSeq) { return; }
            lastStage = 'buffering';
            loadEl.textContent = label + ': Starting video...';
            nudgePlayFromBuffer();
          });
          activeHls.on(global.Hls.Events.BUFFER_APPENDED, nudgePlayFromBuffer);
          activeHls.on(global.Hls.Events.FRAG_BUFFERED, nudgePlayFromBuffer);
          activeHls.on(global.Hls.Events.ERROR, function (event, data) {
            if (mySeq !== cameraLoadSeq || !data) { return; }
            var code = data.response && data.response.code !== undefined ? (' HTTP ' + data.response.code) : '';
            lastStage = (data.details || data.type) + code;
            if (!data.fatal) { return; }
            if (!recoveredOnce && data.type === global.Hls.ErrorTypes.MEDIA_ERROR) {
              recoveredOnce = true;
              activeHls.recoverMediaError();
              return;
            }
            clearTimeout(fallbackTimeout);
            onFail(lastStage);
          });
          activeHls.loadSource(hlsUrl);
          activeHls.attachMedia(videoEl);
          return;
        } catch (e) {
          if (activeHls) {
            try { activeHls.destroy(); } catch (e2) {}
            activeHls = null;
          }
        }
      }

      // Native LG webOS hardware <video> HLS player (supports both H.264 and 4K HEVC/H.265 MPEG-TS!)
      lastStage = 'native';
      loadEl.textContent = label + ': Connecting hardware player...';
      videoEl.onerror = function () {
        if (mySeq !== cameraLoadSeq) { return; }
        clearTimeout(fallbackTimeout);
        onFail('native video error');
      };
      videoEl.innerHTML = '<source src="' + escapeHtml(hlsUrl) + '" type="application/vnd.apple.mpegurl">';
      try {
        videoEl.load();
        var playRes = videoEl.play();
        if (playRes && typeof playRes.catch === 'function') { playRes.catch(function () {}); }
      } catch (e) {
        clearTimeout(fallbackTimeout);
        onFail(e.message);
      }
    }

    if (demoMode || cameraStreamMode === 'fullres') {
      startFullResSnapshotLoop();
      return;
    }

    var camSlug = eid.replace(/^camera\./, '');
    var hasSdInGo2rtc = canUseGo2rtcForStream(camSlug);
    var hasHdInGo2rtc = canUseGo2rtcForStream(camSlug + '_hd');

    if (cameraStreamMode === 'mjpeg') {
      // Live SD: use go2rtc MP4 only if this camera exists in go2rtc, otherwise jump straight to HA stream
      if (hasSdInGo2rtc) {
        var sdMp4Url = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug);
        var sdVideoOnlyUrl = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug) + '&video=h264';
        playDirectMp4(sdMp4Url, 'LIVE SD', function (r1) {
          playDirectMp4(sdVideoOnlyUrl, 'LIVE SD', function (r2) {
            showToast('Live SD (' + r1 + ' / ' + r2 + ') \u2014 using HA stream', 4500);
            startLowResMjpegStream();
          });
        });
        return;
      }
      startLowResMjpegStream();
      return;
    }

    // Live HD: prefer go2rtc HD MP4 only if stream exists in go2rtc; skip dead retries for unconfigured cameras
    if (hasHdInGo2rtc) {
      var hdMp4Url = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug + '_hd');
      var hdVideoOnlyUrl = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug + '_hd') + '&video=h264&video=h265';
      var sdFallbackUrl = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug) + '&video=h264';
      playDirectMp4(hdMp4Url, 'LIVE HD', function (r1) {
        playDirectMp4(hdVideoOnlyUrl, 'LIVE HD', function (r2) {
          if (hasSdInGo2rtc) {
            playDirectMp4(sdFallbackUrl, 'LIVE SD', function () {
              showToast('Live HD (' + r1 + ') \u2014 using HA stream', 5000);
              startLowResMjpegStream();
            });
          } else {
            showToast('Live HD (' + r1 + ') \u2014 using HA stream', 5000);
            startLowResMjpegStream();
          }
        });
      });
      return;
    } else if (hasSdInGo2rtc) {
      var sdOnlyUrl = config.go2rtcUrl + '/api/stream.mp4?src=' + encodeURIComponent(camSlug);
      playDirectMp4(sdOnlyUrl, 'LIVE SD', function () {
        startLowResMjpegStream();
      });
      return;
    }

    // Standard Home Assistant HLS fallback when go2rtc is not configured
    var features = st && st.attributes ? (st.attributes.supported_features || 0) : 0;
    if ((features & 2) === 0) {
      startLowResMjpegStream();
      return;
    }

    client.getCameraStream(eid, function (err, hlsUrl) {
      if (mySeq !== cameraLoadSeq) { return; }
      if (err || !hlsUrl) {
        startLowResMjpegStream();
        return;
      }
      playHlsUrl(hlsUrl, 'HLS LIVE', false, function (reason) {
        showToast('HLS (' + reason + ') \u2014 using Low-Res', 5000);
        startLowResMjpegStream();
      });
    });
  }

  function closeCameraModal() {
    var modal = document.getElementById('camera-modal');
    var prevIdx = activeCameraIndex;
    cameraLoadSeq++;
    activeCameraIndex = -1;
    stopActiveCameraMedia();
    modal.className = 'camera-modal hidden';
    TVNav.setScope(document);
    var prefix = activeTab === 'home' ? 'homecam' : 'cam';
    if (prevIdx >= 0 && cameraEntityIds[prevIdx]) {
      if (!TVNav.focusById(prefix + '-' + cameraEntityIds[prevIdx])) {
        TVNav.ensureFocus();
      }
    } else {
      TVNav.ensureFocus();
    }
    if ((activeTab === 'cameras' || activeTab === 'home' || activeTab === 'rooms') && !reorderMode && cameraEntityIds.length > 0) {
      startCameraGridLoop(false);
    }
  }

  /* ==================== MEDIA ==================== */
  function renderMediaTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allMedia = getMediaEntities();
    var playingCount = 0;
    for (var i = 0; i < allMedia.length; i++) {
      if (allMedia[i].state === 'playing' || allMedia[i].state === 'on') { playingCount++; }
    }
    var favCount = countFavoritesIn(allMedia);
    if (selectedMediaFilter === null) {
      selectedMediaFilter = favCount > 0 ? '__fav__' : '__all__';
    } else if (selectedMediaFilter === '__fav__' && favCount === 0) {
      selectedMediaFilter = '__all__';
    }

    titleEl.textContent = 'Media';
    subEl.textContent = playingCount + ' active \u00B7 ' + allMedia.length + ' media players';

    filterEl.innerHTML =
      '<button class="filter-pill fav-pill focusable' + (selectedMediaFilter === '__fav__' ? ' active' : '') + '" data-focus-id="mfilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedMediaFilter === '__active__' ? ' active' : '') + '" data-focus-id="mfilter-1" data-filter="__active__">Active (' + playingCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedMediaFilter === '__all__' ? ' active' : '') + '" data-focus-id="mfilter-2" data-filter="__all__">All (' + allMedia.length + ')</button>';
    filterEl.className = 'filter-bar';
    var pills = filterEl.querySelectorAll('.filter-pill');
    for (var p = 0; p < pills.length; p++) {
      pills[p].onclick = function () {
        selectedMediaFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var shown = [];
    for (var k = 0; k < allMedia.length; k++) {
      var st = allMedia[k];
      if (selectedMediaFilter === '__all__' ||
          (selectedMediaFilter === '__fav__' && isFavorite(st.entity_id)) ||
          (selectedMediaFilter === '__active__' && (st.state === 'playing' || st.state === 'on'))) {
        shown.push(st);
      }
    }

    if (shown.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No media players in this view</div><div class="empty-state-desc">Tap the star icon on any player to add it to Favorites, or switch to All above.</div></div>';
      return;
    }

    addReorderButtonsToHeader(actionsEl, 'media', shown.length);
    var mediaIds = [];
    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += '<div class="card-grid">';
    for (var j = 0; j < shown.length; j++) {
      mediaIds.push(shown[j].entity_id);
      html += buildMediaCardHtml(shown[j], 'media');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'media', mediaIds);
  }

  /* ==================== DOORS & SECURITY ==================== */
  function renderSecurityTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var covers = getCoverEntities();
    var locks = getLockEntities();
    var alarms = getAlarmEntities();
    var sensors = getDoorWindowSensors();

    var controllable = covers.concat(locks).concat(alarms);
    var openCovers = [];
    for (var oc = 0; oc < covers.length; oc++) {
      if (covers[oc].state === 'open' || covers[oc].state === 'opening') { openCovers.push(covers[oc]); }
    }
    var unlockedLocks = [];
    for (var ul = 0; ul < locks.length; ul++) {
      if (locks[ul].state === 'unlocked') { unlockedLocks.push(locks[ul]); }
    }
    var openSensors = [];
    for (var s = 0; s < sensors.length; s++) {
      if (sensors[s].state === 'on') { openSensors.push(sensors[s]); }
    }
    var openNowCount = openCovers.length + unlockedLocks.length + openSensors.length;
    var favCount = countFavoritesIn(controllable);

    if (selectedSecurityFilter === null) {
      selectedSecurityFilter = favCount > 0 ? '__fav__' : '__overview__';
    } else if (selectedSecurityFilter === '__fav__' && favCount === 0) {
      selectedSecurityFilter = '__overview__';
    }

    titleEl.textContent = 'Doors & Security';
    subEl.textContent = covers.length + ' garage/cover(s) \u00B7 ' + openNowCount + ' currently open/unlocked';

    filterEl.innerHTML =
      '<button class="filter-pill fav-pill focusable' + (selectedSecurityFilter === '__fav__' ? ' active' : '') + '" data-focus-id="sfilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedSecurityFilter === '__open__' ? ' active' : '') + '" data-focus-id="sfilter-1" data-filter="__open__">Open Now (' + openNowCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedSecurityFilter === '__overview__' ? ' active' : '') + '" data-focus-id="sfilter-2" data-filter="__overview__">Garages &amp; Open (' + (controllable.length + openSensors.length) + ')</button>' +
      '<button class="filter-pill focusable' + (selectedSecurityFilter === '__sensors__' ? ' active' : '') + '" data-focus-id="sfilter-3" data-filter="__sensors__">All Sensors (' + sensors.length + ')</button>';
    filterEl.className = 'filter-bar';
    var pills = filterEl.querySelectorAll('.filter-pill');
    for (var p = 0; p < pills.length; p++) {
      pills[p].onclick = function () {
        selectedSecurityFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var controllableIds = [];
    for (var cid = 0; cid < controllable.length; cid++) { controllableIds.push(controllable[cid].entity_id); }
    if (selectedSecurityFilter !== '__sensors__' && selectedSecurityFilter !== '__open__') {
      addReorderButtonsToHeader(actionsEl, 'security', controllable.length);
    }

    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    if (selectedSecurityFilter === '__open__') {
      if (openNowCount === 0) {
        html += '<div class="sensor-chip" style="width:100%;max-width:640px;"><div class="sensor-chip-left"><i class="mdi mdi-shield-check sensor-chip-icon"></i><span class="sensor-chip-name">All garages, locks, doors, and windows are closed and secure</span></div><span class="sensor-chip-state">SECURE</span></div>';
      } else {
        if (openCovers.length > 0 || unlockedLocks.length > 0) {
          html += '<div class="home-section-head"><div class="home-section-title">Open Garages &amp; Unlocked Locks</div></div><div class="card-grid">';
          for (var oci = 0; oci < openCovers.length; oci++) { html += buildCoverCardHtml(openCovers[oci], 'sec'); }
          for (var uli = 0; uli < unlockedLocks.length; uli++) { html += buildLockCardHtml(unlockedLocks[uli], 'sec'); }
          html += '</div>';
        }
        if (openSensors.length > 0) {
          html += '<div class="home-section-head"><div class="home-section-title">Open Doors &amp; Windows (' + openSensors.length + ')</div></div><div class="card-grid">';
          for (var osi = 0; osi < openSensors.length; osi++) {
            var oSt = openSensors[osi];
            var oDc = oSt.attributes ? oSt.attributes.device_class : 'door';
            var oIco = oDc === 'window' ? 'window-open-variant' : 'door-open';
            html += '<div class="sensor-chip is-open"><div class="sensor-chip-left"><i class="mdi mdi-' + oIco + ' sensor-chip-icon"></i><span class="sensor-chip-name">' + escapeHtml(getFriendlyName(oSt)) + '</span></div><span class="sensor-chip-state">OPEN</span></div>';
          }
          html += '</div>';
        }
      }
    } else if (selectedSecurityFilter === '__fav__' || selectedSecurityFilter === '__overview__') {
      var shownCovers = [];
      var shownLocks = [];
      var shownAlarms = [];
      for (var c = 0; c < covers.length; c++) {
        if (selectedSecurityFilter === '__overview__' || isFavorite(covers[c].entity_id)) { shownCovers.push(covers[c]); }
      }
      for (var l = 0; l < locks.length; l++) {
        if (selectedSecurityFilter === '__overview__' || isFavorite(locks[l].entity_id)) { shownLocks.push(locks[l]); }
      }
      for (var a = 0; a < alarms.length; a++) {
        if (selectedSecurityFilter === '__overview__' || isFavorite(alarms[a].entity_id)) { shownAlarms.push(alarms[a]); }
      }

      if (shownCovers.length > 0 || shownLocks.length > 0 || shownAlarms.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">Garages, Locks &amp; Alarm</div></div><div class="card-grid">';
        for (var ci = 0; ci < shownCovers.length; ci++) { html += buildCoverCardHtml(shownCovers[ci], 'sec'); }
        for (var li = 0; li < shownLocks.length; li++) { html += buildLockCardHtml(shownLocks[li], 'sec'); }
        for (var ai = 0; ai < shownAlarms.length; ai++) { html += buildAlarmCardHtml(shownAlarms[ai], 'sec'); }
        html += '</div>';
      }

      if (selectedSecurityFilter === '__overview__') {
        html += '<div class="home-section-head"><div class="home-section-title">Open Doors &amp; Windows (' + openSensors.length + ')</div></div>';
        if (openSensors.length === 0) {
          html += '<div class="sensor-chip" style="width:100%;max-width:600px;"><div class="sensor-chip-left"><i class="mdi mdi-shield-check sensor-chip-icon"></i><span class="sensor-chip-name">All ' + sensors.length + ' doors and windows are closed</span></div><span class="sensor-chip-state">SECURE</span></div>';
        } else {
          html += '<div class="card-grid">';
          for (var os = 0; os < openSensors.length; os++) {
            var ost = openSensors[os];
            var dc = ost.attributes ? ost.attributes.device_class : 'door';
            var ico = dc === 'window' ? 'window-open-variant' : 'door-open';
            html += '<div class="sensor-chip is-open"><div class="sensor-chip-left"><i class="mdi mdi-' + ico + ' sensor-chip-icon"></i><span class="sensor-chip-name">' + escapeHtml(getFriendlyName(ost)) + '</span></div><span class="sensor-chip-state">OPEN</span></div>';
          }
          html += '</div>';
        }
      }
    } else if (selectedSecurityFilter === '__sensors__') {
      html += '<div class="card-grid">';
      for (var si = 0; si < sensors.length; si++) {
        var sst = sensors[si];
        var isO = sst.state === 'on';
        var sdc = sst.attributes ? sst.attributes.device_class : 'door';
        var sico = sdc === 'window' ? (isO ? 'window-open-variant' : 'window-closed-variant') : (isO ? 'door-open' : 'door-closed');
        html += '<div class="sensor-chip' + (isO ? ' is-open' : '') + '"><div class="sensor-chip-left"><i class="mdi mdi-' + sico + ' sensor-chip-icon"></i><span class="sensor-chip-name">' + escapeHtml(getFriendlyName(sst)) + '</span></div><span class="sensor-chip-state">' + (isO ? 'OPEN' : 'CLOSED') + '</span></div>';
      }
      html += '</div>';
    }

    bodyEl.innerHTML = html || '<div class="empty-state"><div class="empty-state-title">Nothing in this view</div></div>';
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'security', controllableIds);
  }

  /* ==================== PEOPLE & DEVICES BLADE (v2.1.0) ==================== */
  function getPersonEntities() {
    var list = [];
    if (!client || !client.states) { return list; }
    for (var id in client.states) {
      if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'person') { continue; }
      var st = client.states[id];
      if (!st || st.state === 'unavailable') { continue; }
      var reg = client.entities ? client.entities[id] : null;
      if (reg && (reg.disabled_by || reg.hidden_by)) { continue; }
      list.push(st);
    }
    list.sort(function (a, b) {
      var rankA = a.state === 'home' ? 0 : (a.state === 'unknown' ? 2 : 1);
      var rankB = b.state === 'home' ? 0 : (b.state === 'unknown' ? 2 : 1);
      if (rankA !== rankB) { return rankA - rankB; }
      var an = getFriendlyName(a).toLowerCase();
      var bn = getFriendlyName(b).toLowerCase();
      return an < bn ? -1 : (an > bn ? 1 : 0);
    });
    return list;
  }

  function getTrackedDeviceEntities() {
    var list = [];
    if (!client || !client.states) { return list; }

    // Collect tracker IDs referenced by any person entity so they are always included
    var personReferenced = {};
    var people = getPersonEntities();
    for (var p = 0; p < people.length; p++) {
      var pa = people[p].attributes || {};
      if (pa.source) { personReferenced[pa.source] = true; }
      if (pa.device_trackers && pa.device_trackers.length) {
        for (var t = 0; t < pa.device_trackers.length; t++) {
          personReferenced[pa.device_trackers[t]] = true;
        }
      }
    }

    for (var id in client.states) {
      if (!client.states.hasOwnProperty(id) || getDomain(id) !== 'device_tracker') { continue; }
      var st = client.states[id];
      if (!st || st.state === 'unavailable') { continue; }
      var reg = client.entities ? client.entities[id] : null;
      if (reg && (reg.disabled_by || reg.hidden_by)) { continue; }
      var attrs = st.attributes || {};
      var isGps = attrs.source_type === 'gps';
      var hasCoords = typeof attrs.latitude === 'number' && typeof attrs.longitude === 'number';
      var hasBat = attrs.battery_level !== undefined && attrs.battery_level !== null;
      if (!isGps && !hasCoords && !hasBat && !personReferenced[id]) { continue; }
      list.push(st);
    }

    list.sort(function (a, b) {
      var rankA = a.state === 'home' ? 0 : (a.state === 'unknown' ? 2 : 1);
      var rankB = b.state === 'home' ? 0 : (b.state === 'unknown' ? 2 : 1);
      if (rankA !== rankB) { return rankA - rankB; }
      var an = getFriendlyName(a).toLowerCase();
      var bn = getFriendlyName(b).toLowerCase();
      return an < bn ? -1 : (an > bn ? 1 : 0);
    });
    return list;
  }

  function formatRelativeTime(isoStr) {
    if (!isoStr) { return ''; }
    var ts = new Date(isoStr).getTime();
    if (isNaN(ts)) { return ''; }
    var diffSec = Math.max(0, Math.round((new Date().getTime() - ts) / 1000));
    if (diffSec < 90) { return 'Just now'; }
    var diffMin = Math.round(diffSec / 60);
    if (diffMin < 60) { return diffMin + 'm ago'; }
    var hrs = Math.floor(diffMin / 60);
    var remMin = diffMin % 60;
    if (hrs < 24) { return remMin > 0 ? (hrs + 'h ' + remMin + 'm ago') : (hrs + 'h ago'); }
    var days = Math.floor(hrs / 24);
    return days + 'd ago';
  }

  function calcDistanceFromHome(lat, lon) {
    if (typeof lat !== 'number' || typeof lon !== 'number' || !client || !client.states) { return null; }
    var homeZone = client.states['zone.home'];
    if (!homeZone || !homeZone.attributes) { return null; }
    var hLat = homeZone.attributes.latitude;
    var hLon = homeZone.attributes.longitude;
    if (typeof hLat !== 'number' || typeof hLon !== 'number') { return null; }
    var toRad = Math.PI / 180;
    var dLat = (lat - hLat) * toRad;
    var dLon = (lon - hLon) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(hLat * toRad) * Math.cos(lat * toRad) *
            Math.sin(dLon / 2) * Math.sin(dLon / 2);
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return 3958.8 * c; // miles
  }

  function formatDistanceLabel(miles, isHome) {
    if (miles === null || isNaN(miles)) { return isHome ? 'At Home' : ''; }
    if (isHome && miles < 0.15) { return 'At Home'; }
    if (miles < 0.2) {
      var ft = Math.round(miles * 5280);
      return ft < 60 ? 'At Home' : (ft + ' ft away');
    }
    return (miles < 10 ? miles.toFixed(1) : Math.round(miles)) + ' mi away';
  }

  function formatPresenceState(stateStr) {
    if (!stateStr || stateStr === 'unknown') { return 'Unknown'; }
    if (stateStr === 'home') { return 'Home'; }
    if (stateStr === 'not_home') { return 'Away'; }
    return stateStr.charAt(0).toUpperCase() + stateStr.slice(1);
  }

  function getTrackerDeviceTelemetry(trackerId) {
    var info = {
      trackerId: trackerId || '',
      deviceName: '',
      modelLabel: '',
      battery: null,
      batteryState: '',
      isCharging: false,
      connectionType: '',
      ssid: '',
      geocodedLocation: '',
      activity: '',
      focusActive: false,
      focusName: '',
      steps: null,
      lat: null,
      lon: null,
      gpsAccuracy: null,
      lastUpdated: ''
    };
    if (!trackerId || !client || !client.states) { return info; }

    var st = client.states[trackerId];
    var attrs = st && st.attributes ? st.attributes : {};
    if (st) {
      info.deviceName = getFriendlyName(st);
      info.lastUpdated = st.last_updated || st.last_changed || '';
    }
    if (attrs.battery_level !== undefined && attrs.battery_level !== null && !isNaN(parseFloat(attrs.battery_level))) {
      info.battery = Math.round(parseFloat(attrs.battery_level));
    }
    if (typeof attrs.latitude === 'number' && typeof attrs.longitude === 'number') {
      info.lat = attrs.latitude;
      info.lon = attrs.longitude;
    }
    if (typeof attrs.gps_accuracy === 'number' && !isNaN(attrs.gps_accuracy)) {
      info.gpsAccuracy = Math.round(attrs.gps_accuracy);
    }

    var reg = client.entities ? client.entities[trackerId] : null;
    var did = reg ? reg.device_id : null;
    if (did && client.devices && client.devices[did]) {
      var dev = client.devices[did];
      if (dev.name_by_user || dev.name) {
        info.deviceName = dev.name_by_user || dev.name;
      }
      var mfg = dev.manufacturer || '';
      var mdl = dev.model || '';
      if (mfg && mdl) {
        info.modelLabel = mdl.toLowerCase().indexOf(mfg.toLowerCase()) === 0 ? mdl : (mfg + ' ' + mdl);
      } else {
        info.modelLabel = mdl || mfg;
      }
    }

    if (did && client.entities) {
      for (var sid in client.entities) {
        if (!client.entities.hasOwnProperty(sid)) { continue; }
        var sReg = client.entities[sid];
        if (!sReg || sReg.device_id !== did || sReg.disabled_by || sReg.hidden_by) { continue; }
        var sSt = client.states[sid];
        if (!sSt || sSt.state === 'unavailable' || sSt.state === 'unknown') { continue; }
        var sDom = getDomain(sid);
        if (sDom !== 'sensor' && sDom !== 'binary_sensor') { continue; }
        var sAttrs = sSt.attributes || {};
        var sVal = String(sSt.state).trim();

        if (sDom === 'sensor') {
          if (sAttrs.device_class === 'battery' || /battery_level$/i.test(sid)) {
            var bNum = parseFloat(sVal);
            if (!isNaN(bNum)) {
              info.battery = Math.round(bNum);
              peopleSensorSet[sid] = true;
            }
          } else if (/battery_state$|charger_type$/i.test(sid)) {
            info.batteryState = sVal;
            if (/charg|full/i.test(sVal) && !/not\s*charg|discharg|none/i.test(sVal)) {
              info.isCharging = true;
            }
            peopleSensorSet[sid] = true;
          } else if (/connection_type$/i.test(sid)) {
            info.connectionType = sVal;
            peopleSensorSet[sid] = true;
          } else if (/ssid$/i.test(sid) && !/bssid$/i.test(sid)) {
            if (sVal && !/not\s*connected|<not\s*connected>/i.test(sVal)) {
              info.ssid = sVal;
            }
            peopleSensorSet[sid] = true;
          } else if (/geocoded_location$/i.test(sid)) {
            var geoClean = sVal.replace(/\r?\n+/g, ', ').replace(/\s*,\s*,/g, ',').replace(/\s+/g, ' ').trim();
            if (geoClean) { info.geocodedLocation = geoClean; }
            peopleSensorSet[sid] = true;
          } else if (/activity$/i.test(sid)) {
            if (sVal && sVal.toLowerCase() !== 'unknown') { info.activity = sVal; }
            peopleSensorSet[sid] = true;
          } else if (/focus_name$/i.test(sid)) {
            if (sVal && sVal.toLowerCase() !== 'none') { info.focusName = sVal; }
            peopleSensorSet[sid] = true;
          } else if (/steps$/i.test(sid)) {
            var stNum = parseInt(sVal, 10);
            if (!isNaN(stNum) && stNum > 0) { info.steps = stNum; }
            peopleSensorSet[sid] = true;
          }
        } else if (sDom === 'binary_sensor') {
          if (/focus$/i.test(sid)) {
            info.focusActive = sSt.state === 'on';
            peopleSensorSet[sid] = true;
          }
        }
      }
    }

    return info;
  }

  function buildPersonOrDeviceCardHtml(opts, focusId) {
    var isHome = opts.state === 'home';
    var isUnknown = !opts.state || opts.state === 'unknown';
    var cardCls = 'person-card focusable' + (isHome ? ' is-home' : (!isUnknown ? ' is-away' : ''));
    var statusLabel = formatPresenceState(opts.state);

    // Avatar (photo or initial or device icon)
    var avatarHtml = '';
    if (opts.avatarUrl && isSafeUrl(opts.avatarUrl)) {
      avatarHtml = '<img src="' + escapeHtml(opts.avatarUrl) + '" alt="" onerror="this.style.display=\'none\'">';
    } else if (opts.isDeviceOnly) {
      avatarHtml = '<i class="mdi mdi-cellphone"></i>';
    } else {
      avatarHtml = escapeHtml((opts.name || '?').charAt(0).toUpperCase());
    }

    var tel = opts.telemetry || {};
    var subParts = [];
    if (opts.isDeviceOnly) {
      if (tel.modelLabel) { subParts.push(tel.modelLabel); }
      if (opts.ownerName) { subParts.push('Linked to ' + opts.ownerName); }
    } else {
      if (tel.deviceName) { subParts.push(tel.deviceName); }
      if (tel.modelLabel && (!tel.deviceName || tel.deviceName.toLowerCase().indexOf(tel.modelLabel.toLowerCase()) === -1)) {
        subParts.push(tel.modelLabel);
      }
      if (subParts.length === 0) {
        subParts.push(opts.linkedTrackers && opts.linkedTrackers.length > 0 ? 'Tracker offline or stale' : 'No device tracker linked');
      }
    }
    var subLine = subParts.join(' \u00B7 ');

    // Battery bar row
    var batHtml = '';
    if (tel.battery !== null && tel.battery !== undefined && !isNaN(tel.battery)) {
      var batPct = Math.max(0, Math.min(100, Math.round(tel.battery)));
      var batCls = batPct <= 20 ? ' low' : (batPct <= 45 ? ' mid' : '');
      var batIcon = tel.isCharging ? 'mdi-battery-charging' : (batPct <= 20 ? 'mdi-battery-alert' : (batPct <= 50 ? 'mdi-battery-50' : 'mdi-battery'));
      var batLbl = tel.isCharging ? 'Charging' : (tel.batteryState && tel.batteryState.toLowerCase() !== 'unknown' ? tel.batteryState : 'Battery');
      batHtml =
        '<div class="person-bat-row">' +
          '<div class="person-bat-label' + batCls + '"><i class="mdi ' + batIcon + '"></i>' + escapeHtml(batLbl) + '</div>' +
          '<div class="person-bat-track"><div class="person-bat-fill' + batCls + '" style="width:' + batPct + '%;"></div></div>' +
          '<div class="person-bat-pct">' + batPct + '%</div>' +
        '</div>';
    }

    // Telemetry boxes
    var boxes = [];
    var lat = opts.lat !== null && opts.lat !== undefined ? opts.lat : tel.lat;
    var lon = opts.lon !== null && opts.lon !== undefined ? opts.lon : tel.lon;
    var miles = calcDistanceFromHome(lat, lon);
    var distLabel = formatDistanceLabel(miles, isHome);

    if (tel.geocodedLocation) {
      boxes.push({ full: true, icon: 'mdi-map-marker', k: 'Location', v: tel.geocodedLocation });
      if (distLabel) {
        boxes.push({ full: false, icon: 'mdi-home-map-marker', k: 'Distance', v: distLabel });
      }
    } else if (distLabel || !isUnknown) {
      boxes.push({ full: false, icon: 'mdi-map-marker', k: 'Location', v: distLabel || statusLabel });
    }

    if (tel.connectionType || tel.ssid) {
      var isWifi = (tel.connectionType && tel.connectionType.toLowerCase().indexOf('wi') !== -1) || !!tel.ssid;
      var connVal = tel.connectionType || 'Wi-Fi';
      if (tel.ssid) {
        connVal = (tel.connectionType && tel.connectionType.toLowerCase().indexOf('wi') !== -1)
          ? ('Wi-Fi \u00B7 ' + tel.ssid)
          : tel.ssid;
      }
      boxes.push({ full: false, icon: isWifi ? 'mdi-wifi' : 'mdi-signal-cellular-3', k: 'Connection', v: connVal });
    }

    if (tel.focusActive || tel.activity) {
      var actVal = tel.focusActive
        ? (tel.focusName ? ('Focus: ' + tel.focusName) : 'Do Not Disturb')
        : tel.activity;
      boxes.push({ full: false, icon: tel.focusActive ? 'mdi-moon-waning-crescent' : 'mdi-walk', k: tel.focusActive ? 'Focus' : 'Activity', v: actVal });
    } else if (tel.steps !== null && tel.steps !== undefined) {
      boxes.push({ full: false, icon: 'mdi-shoe-print', k: 'Steps Today', v: tel.steps.toLocaleString ? tel.steps.toLocaleString() : ('' + tel.steps) });
    }

    var updTime = formatRelativeTime(opts.lastUpdated || tel.lastUpdated);
    var gpsAcc = opts.gpsAccuracy !== null && opts.gpsAccuracy !== undefined ? opts.gpsAccuracy : tel.gpsAccuracy;
    if (updTime || gpsAcc !== null) {
      var updVal = updTime || 'Active';
      if (gpsAcc !== null && gpsAcc !== undefined) { updVal += ' \u00B7 \u00B1' + gpsAcc + 'm'; }
      boxes.push({ full: false, icon: 'mdi-clock-outline', k: 'Last Updated', v: updVal });
    }

    var statsHtml = '';
    if (boxes.length > 0) {
      statsHtml = '<div class="person-stats-grid">';
      for (var bi = 0; bi < boxes.length; bi++) {
        var bx = boxes[bi];
        statsHtml +=
          '<div class="person-stat-box' + (bx.full ? ' full' : '') + '">' +
            '<div class="person-stat-k"><i class="mdi ' + bx.icon + '"></i>' + escapeHtml(bx.k) + '</div>' +
            '<div class="person-stat-v">' + escapeHtml(bx.v) + '</div>' +
          '</div>';
      }
      statsHtml += '</div>';
    }

    // Linked trackers footer (for person cards)
    var footHtml = '';
    if (opts.linkedTrackers && opts.linkedTrackers.length > 0) {
      footHtml = '<div class="person-trackers-foot">';
      for (var ti = 0; ti < opts.linkedTrackers.length; ti++) {
        var tid = opts.linkedTrackers[ti];
        var tst = client && client.states ? client.states[tid] : null;
        var tHome = tst && tst.state === 'home';
        var tName = tst ? getFriendlyName(tst) : tid.replace(/^device_tracker\./, '').replace(/_/g, ' ');
        var tState = tst ? formatPresenceState(tst.state) : 'Offline';
        footHtml +=
          '<span class="person-tracker-chip' + (tHome ? ' is-home' : '') + '">' +
            '<i class="mdi mdi-cellphone-wireless"></i>' +
            escapeHtml(tName + ' \u00B7 ' + tState) +
          '</span>';
      }
      footHtml += '</div>';
    }

    return (
      '<div class="' + cardCls + '" data-focus-id="' + escapeHtml(focusId) + '">' +
        '<div class="person-card-head">' +
          '<div class="person-card-id">' +
            '<div class="person-avatar-lg">' + avatarHtml + '</div>' +
            '<div style="min-width:0;">' +
              '<div class="person-card-name">' + escapeHtml(opts.name) + '</div>' +
              '<div class="person-card-device-sub">' + escapeHtml(subLine) + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="person-status-pill">' + escapeHtml(statusLabel) + '</div>' +
        '</div>' +
        batHtml +
        statsHtml +
        footHtml +
      '</div>'
    );
  }

  function buildPersonCardHtml(personSt, idx) {
    var attrs = personSt.attributes || {};
    var name = getFriendlyName(personSt);
    var pic = attrs.entity_picture;
    var avatarUrl = '';
    if (pic && typeof pic === 'string') {
      avatarUrl = (pic.indexOf('http://') === 0 || pic.indexOf('https://') === 0) ? pic : (pic.indexOf('/') === 0 ? (client.haUrl + pic) : '');
    }
    var trackers = (attrs.device_trackers && attrs.device_trackers.length) ? attrs.device_trackers : [];
    var primaryTracker = attrs.source || '';
    if (!primaryTracker || !client.states[primaryTracker]) {
      for (var t = 0; t < trackers.length; t++) {
        if (client.states[trackers[t]] && client.states[trackers[t]].state !== 'unavailable') {
          primaryTracker = trackers[t];
          break;
        }
      }
    }
    var tel = primaryTracker ? getTrackerDeviceTelemetry(primaryTracker) : {};
    return buildPersonOrDeviceCardHtml({
      name: name,
      state: personSt.state,
      avatarUrl: avatarUrl,
      isDeviceOnly: false,
      telemetry: tel,
      lat: typeof attrs.latitude === 'number' ? attrs.latitude : tel.lat,
      lon: typeof attrs.longitude === 'number' ? attrs.longitude : tel.lon,
      gpsAccuracy: typeof attrs.gps_accuracy === 'number' ? Math.round(attrs.gps_accuracy) : tel.gpsAccuracy,
      lastUpdated: tel.lastUpdated || personSt.last_updated || personSt.last_changed,
      linkedTrackers: trackers
    }, 'ppl-' + idx);
  }

  function buildTrackerCardHtml(trackerSt, ownerMap, idx) {
    var tel = getTrackerDeviceTelemetry(trackerSt.entity_id);
    return buildPersonOrDeviceCardHtml({
      name: tel.deviceName || getFriendlyName(trackerSt),
      state: trackerSt.state,
      avatarUrl: '',
      isDeviceOnly: true,
      ownerName: ownerMap[trackerSt.entity_id] || '',
      telemetry: tel,
      lat: tel.lat,
      lon: tel.lon,
      gpsAccuracy: tel.gpsAccuracy,
      lastUpdated: tel.lastUpdated || trackerSt.last_updated || trackerSt.last_changed,
      linkedTrackers: []
    }, 'pdev-' + idx);
  }

  function renderPeopleTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    peopleSensorSet = {};
    var people = getPersonEntities();
    var trackers = getTrackedDeviceEntities();

    var homePeople = [];
    var awayPeople = [];
    var primaryUsedTrackers = {};
    var ownerByTracker = {};
    for (var i = 0; i < people.length; i++) {
      var pr = people[i];
      var pName = getFriendlyName(pr);
      var pa = pr.attributes || {};
      if (pr.state === 'home') { homePeople.push(pr); }
      else { awayPeople.push(pr); }
      if (pa.source) {
        primaryUsedTrackers[pa.source] = true;
        ownerByTracker[pa.source] = pName;
      }
      if (pa.device_trackers && pa.device_trackers.length) {
        for (var t = 0; t < pa.device_trackers.length; t++) {
          if (!ownerByTracker[pa.device_trackers[t]]) {
            ownerByTracker[pa.device_trackers[t]] = pName;
          }
        }
      }
    }

    var otherTrackers = [];
    for (var ti = 0; ti < trackers.length; ti++) {
      if (!primaryUsedTrackers[trackers[ti].entity_id]) {
        otherTrackers.push(trackers[ti]);
      }
    }

    if (selectedPeopleFilter === null) {
      selectedPeopleFilter = '__all__';
    }

    titleEl.textContent = 'People & Devices';
    var subBits = [];
    if (people.length > 0) {
      subBits.push(homePeople.length + ' of ' + people.length + ' resident' + (people.length === 1 ? '' : 's') + ' home');
    }
    if (trackers.length > 0) {
      subBits.push(trackers.length + ' tracked device' + (trackers.length === 1 ? '' : 's'));
    }
    subEl.textContent = subBits.length > 0 ? subBits.join(' \u00B7 ') : 'Presence & mobile device telemetry';

    filterEl.innerHTML =
      '<button class="filter-pill focusable' + (selectedPeopleFilter === '__all__' ? ' active' : '') + '" data-focus-id="pfilter-0" data-filter="__all__">All (' + (people.length + otherTrackers.length) + ')</button>' +
      '<button class="filter-pill focusable' + (selectedPeopleFilter === '__home__' ? ' active' : '') + '" data-focus-id="pfilter-1" data-filter="__home__">Home (' + homePeople.length + ')</button>' +
      '<button class="filter-pill focusable' + (selectedPeopleFilter === '__away__' ? ' active' : '') + '" data-focus-id="pfilter-2" data-filter="__away__">Away (' + awayPeople.length + ')</button>' +
      '<button class="filter-pill focusable' + (selectedPeopleFilter === '__devices__' ? ' active' : '') + '" data-focus-id="pfilter-3" data-filter="__devices__">Devices (' + trackers.length + ')</button>';
    filterEl.className = 'filter-bar';

    var pPills = filterEl.querySelectorAll('.filter-pill');
    for (var pp = 0; pp < pPills.length; pp++) {
      pPills[pp].onclick = function () {
        selectedPeopleFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var html = '';
    if (selectedPeopleFilter === '__all__') {
      if (people.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">Residents (' + people.length + ')</div></div>';
        html += '<div class="people-grid">';
        for (var a = 0; a < people.length; a++) {
          html += buildPersonCardHtml(people[a], a);
        }
        html += '</div>';
      }
      if (otherTrackers.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">Tracked Devices (' + otherTrackers.length + ')</div></div>';
        html += '<div class="people-grid">';
        for (var o = 0; o < otherTrackers.length; o++) {
          html += buildTrackerCardHtml(otherTrackers[o], ownerByTracker, o);
        }
        html += '</div>';
      }
    } else if (selectedPeopleFilter === '__home__') {
      if (homePeople.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">Currently Home (' + homePeople.length + ')</div></div>';
        html += '<div class="people-grid">';
        for (var h = 0; h < homePeople.length; h++) {
          html += buildPersonCardHtml(homePeople[h], h);
        }
        html += '</div>';
      } else {
        html = '<div class="empty-state"><div class="empty-state-title">No residents currently home</div><div class="empty-state-desc">Switch to All or Devices above to view away residents and tracked phones.</div></div>';
      }
    } else if (selectedPeopleFilter === '__away__') {
      if (awayPeople.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">Away / Other (' + awayPeople.length + ')</div></div>';
        html += '<div class="people-grid">';
        for (var aw = 0; aw < awayPeople.length; aw++) {
          html += buildPersonCardHtml(awayPeople[aw], aw);
        }
        html += '</div>';
      } else {
        html = '<div class="empty-state"><div class="empty-state-title">Everyone is home</div><div class="empty-state-desc">All configured residents are currently marked as Home.</div></div>';
      }
    } else if (selectedPeopleFilter === '__devices__') {
      if (trackers.length > 0) {
        html += '<div class="home-section-head"><div class="home-section-title">All Tracked Devices (' + trackers.length + ')</div></div>';
        html += '<div class="people-grid">';
        for (var d = 0; d < trackers.length; d++) {
          html += buildTrackerCardHtml(trackers[d], ownerByTracker, d);
        }
        html += '</div>';
      } else {
        html = '<div class="empty-state"><div class="empty-state-title">No tracked devices found</div><div class="empty-state-desc">Install the Home Assistant Companion app on your phone to see battery, location, and network telemetry here.</div></div>';
      }
    }

    bodyEl.innerHTML = html || '<div class="empty-state"><div class="empty-state-title">No people or tracked devices</div><div class="empty-state-desc">Configure People or the Home Assistant Companion App to see presence cards here.</div></div>';
  }

  /* ==================== ROUTINES (SCENES & SCRIPTS) ==================== */
  function renderRoutinesTab(titleEl, subEl, actionsEl, filterEl, bodyEl) {
    var allRoutines = getRoutineEntities();
    var scenesCount = 0;
    var scriptsCount = 0;
    for (var i = 0; i < allRoutines.length; i++) {
      if (getDomain(allRoutines[i].entity_id) === 'scene') { scenesCount++; }
      else { scriptsCount++; }
    }
    var favCount = countFavoritesIn(allRoutines);
    if (selectedRoutineFilter === null) {
      selectedRoutineFilter = favCount > 0 ? '__fav__' : '__all__';
    } else if (selectedRoutineFilter === '__fav__' && favCount === 0) {
      selectedRoutineFilter = '__all__';
    }

    titleEl.textContent = 'Routines';
    subEl.textContent = allRoutines.length + ' one-click scenes & scripts';

    var pHtml =
      '<button class="filter-pill fav-pill focusable' + (selectedRoutineFilter === '__fav__' ? ' active' : '') + '" data-focus-id="rfilter-0" data-filter="__fav__">\u2605 Favorites (' + favCount + ')</button>' +
      '<button class="filter-pill focusable' + (selectedRoutineFilter === '__all__' ? ' active' : '') + '" data-focus-id="rfilter-1" data-filter="__all__">All (' + allRoutines.length + ')</button>';
    if (scenesCount > 0) {
      pHtml += '<button class="filter-pill focusable' + (selectedRoutineFilter === 'scene' ? ' active' : '') + '" data-focus-id="rfilter-2" data-filter="scene">Scenes (' + scenesCount + ')</button>';
    }
    if (scriptsCount > 0) {
      pHtml += '<button class="filter-pill focusable' + (selectedRoutineFilter === 'script' ? ' active' : '') + '" data-focus-id="rfilter-3" data-filter="script">Scripts (' + scriptsCount + ')</button>';
    }
    filterEl.innerHTML = pHtml;
    filterEl.className = 'filter-bar';
    var pills = filterEl.querySelectorAll('.filter-pill');
    for (var p = 0; p < pills.length; p++) {
      pills[p].onclick = function () {
        selectedRoutineFilter = this.getAttribute('data-filter');
        renderCurrentTab(true);
      };
    }

    var shown = [];
    for (var k = 0; k < allRoutines.length; k++) {
      var st = allRoutines[k];
      if (selectedRoutineFilter === '__all__' ||
          (selectedRoutineFilter === '__fav__' && isFavorite(st.entity_id)) ||
          selectedRoutineFilter === getDomain(st.entity_id)) {
        shown.push(st);
      }
    }

    if (shown.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No routines in this view</div></div>';
      return;
    }

    addReorderButtonsToHeader(actionsEl, 'routines', shown.length);
    var routIds = [];
    var html = reorderMode ? '<div class="reorder-banner"><span>Reorder Mode: Drag cards with Air Mouse, click Move &rarr; Place Here, or use &#9664; &#9654; buttons.</span></div>' : '';
    html += '<div class="card-grid">';
    for (var j = 0; j < shown.length; j++) {
      routIds.push(shown[j].entity_id);
      html += buildRoutineCardHtml(shown[j], 'rout');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
    bindReorderInteractions(bodyEl, 'routines', routIds);
  }

  /* ==================== VACUUM ==================== */
  function renderVacuumTab(titleEl, subEl, actionsEl, bodyEl) {
    var vacs = getVacuumEntities();
    titleEl.textContent = 'Vacuum';
    subEl.textContent = vacs.length + ' robot vacuum(s)';

    if (vacs.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No vacuums found</div></div>';
      return;
    }

    var html = '<div class="card-grid">';
    for (var i = 0; i < vacs.length; i++) {
      html += buildVacuumCardHtml(vacs[i], 'vac');
    }
    html += '</div>';
    bodyEl.innerHTML = html;
    bindTileAndClimateControls(bodyEl);
  }

  /* ==================== NOTIFICATIONS ==================== */
  function renderNotificationsTab(titleEl, subEl, actionsEl, bodyEl) {
    titleEl.textContent = 'Notifications';
    subEl.textContent = notificationsList.length === 0
      ? 'All caught up'
      : notificationsList.length + ' active Home Assistant notification(s)';

    if (notificationsList.length > 0) {
      actionsEl.innerHTML = '<button id="notif-dismiss-all" class="btn btn-danger focusable" data-focus-id="notif-dismiss-all">Dismiss All</button>';
      document.getElementById('notif-dismiss-all').onclick = function () {
        client.dismissAllNotifications();
        showToast('Dismissed all notifications');
      };
    }

    if (notificationsList.length === 0) {
      bodyEl.innerHTML = '<div class="empty-state"><div class="empty-state-title">No active notifications</div><div class="empty-state-desc">Persistent notifications from Home Assistant will appear here in real time.</div></div>';
      return;
    }

    var html = '<div class="notif-list">';
    for (var i = 0; i < notificationsList.length; i++) {
      var n = notificationsList[i];
      var timeStr = '';
      if (n.created_at) {
        try { timeStr = new Date(n.created_at).toLocaleString(); } catch (e) { timeStr = n.created_at; }
      }
      html +=
        '<div class="notif-card">' +
          '<div class="notif-content">' +
            '<div class="notif-title">' + escapeHtml(n.title || 'Home Assistant') + '</div>' +
            '<div class="notif-message">' + escapeHtml(n.message || '') + '</div>' +
            (timeStr ? '<div class="notif-time">' + escapeHtml(timeStr) + '</div>' : '') +
          '</div>' +
          '<button class="btn btn-dark focusable notif-dismiss-btn" data-focus-id="notif-dis-' + i + '" data-notif-id="' + escapeHtml(n.notification_id) + '">Dismiss</button>' +
        '</div>';
    }
    html += '</div>';
    bodyEl.innerHTML = html;

    var btns = bodyEl.querySelectorAll('.notif-dismiss-btn');
    for (var b = 0; b < btns.length; b++) {
      btns[b].onclick = function () {
        client.dismissNotification(this.getAttribute('data-notif-id'));
        showToast('Notification dismissed');
      };
    }
  }

  /* ==================== SETTINGS & OAUTH2 CONNECT ==================== */
  function completeOAuthSignIn(result) {
    demoMode = false;
    stopPairingSession();
    var expSec = result.expiresIn || 1800;
    var nextCfg = {
      haUrl: (result.haUrl || config.haUrl || 'http://homeassistant.local:8123').replace(/\/+$/, ''),
      haToken: result.accessToken || '',
      refreshToken: result.refreshToken || '',
      clientId: result.clientId || 'http://lg-ha-control.local/',
      tokenExpiresAt: new Date().getTime() + (expSec * 1000),
      authMethod: 'oauth',
      go2rtcUrl: (result.go2rtcUrl !== undefined && result.go2rtcUrl !== '') ? result.go2rtcUrl.replace(/\/+$/, '') : config.go2rtcUrl,
      defaultArea: config.defaultArea,
      cameraRefreshMs: config.cameraRefreshMs,
      ambientIdleEnabled: config.ambientIdleEnabled !== false,
      ambientIdleMin: config.ambientIdleMin || 5,
      ambientSlideSec: config.ambientSlideSec !== undefined ? config.ambientSlideSec : 10
    };
    saveConfig(nextCfg);
    showConnectWizard = false;
    tvLoginState = { haUrl: nextCfg.haUrl, go2rtcUrl: nextCfg.go2rtcUrl, username: '', flowId: '', clientId: '', step: 'creds', busy: false, error: '' };
    showToast('Signed into Home Assistant!');
    startClient();
    switchTab('home');
  }

  function renderQrInto(containerEl, text) {
    if (!containerEl) { return; }
    if (!text) {
      containerEl.innerHTML = '<span style="color:#64748b;font-size:15px;">Starting...</span>';
      return;
    }
    if (typeof global.qrcode === 'function') {
      try {
        var qr = global.qrcode(0, 'M');
        qr.addData(text);
        qr.make();
        containerEl.innerHTML = qr.createImgTag(5, 2);
        return;
      } catch (e) {}
    }
    containerEl.innerHTML = '<span style="color:#0f172a;font-size:14px;word-break:break-all;">' + escapeHtml(text) + '</span>';
  }

  function startQrPairingForWizard() {
    stopPairingSession();
    if (!global.WebOSAuth || !global.WebOSAuth.isAvailable()) {
      pairingUrl = '';
      pairingStatusText = 'QR phone pairing requires the LG TV app (use Username/Password or Token in desktop preview).';
      var stEl = document.getElementById('qr-status-text');
      if (stEl) { stEl.textContent = pairingStatusText; }
      return;
    }

    var draftHa = tvLoginState.haUrl || config.haUrl || '';
    var draftG2 = tvLoginState.go2rtcUrl || config.go2rtcUrl || '';
    pairingStatusText = 'Starting local pairing server on TV...';
    var stEl0 = document.getElementById('qr-status-text');
    if (stEl0) { stEl0.textContent = pairingStatusText; }

    global.WebOSAuth.pairingStart(draftHa, draftG2, function (err, res) {
      if (activeTab !== 'settings' || !showConnectWizard) {
        stopPairingSession();
        return;
      }
      if (err || !res || !res.url) {
        pairingUrl = '';
        pairingStatusText = 'QR server unavailable: ' + ((err && err.errorText) || 'use TV sign-in on the right');
        var stErr = document.getElementById('qr-status-text');
        if (stErr) { stErr.textContent = pairingStatusText; }
        return;
      }
      pairingUrl = res.url;
      pairingStatusText = 'Scan with your phone camera, then sign in to Home Assistant';
      renderQrInto(document.getElementById('qr-code-box'), pairingUrl);
      var urlEl = document.getElementById('qr-url-text');
      if (urlEl) {
        urlEl.textContent = 'http://' + res.lanIp + ':' + res.port;
        urlEl.className = 'qr-url';
      }
      var stOk = document.getElementById('qr-status-text');
      if (stOk) { stOk.textContent = pairingStatusText; }

      pairingPollTimer = setInterval(function () {
        if (activeTab !== 'settings' || !showConnectWizard) {
          stopPairingSession();
          return;
        }
        global.WebOSAuth.pairingPoll(function (pErr, pRes) {
          if (pErr || !pRes) { return; }
          if (pRes.status === 'authenticated' && pRes.result) {
            completeOAuthSignIn(pRes.result);
          } else if (pRes.status === 'error' && pRes.errorText) {
            var sEl = document.getElementById('qr-status-text');
            if (sEl) { sEl.textContent = 'Phone sign-in error: ' + pRes.errorText; }
          }
        });
      }, 1500);
    });
  }

  function updateDiscoverBarInPlace() {
    var listEl = document.getElementById('discover-list');
    if (!listEl) { return; }
    var discHtml = '';
    if (discoveredServers.length > 0) {
      for (var ds = 0; ds < discoveredServers.length; ds++) {
        var srv = discoveredServers[ds];
        var tag = srv.host + ':8123' + (srv.go2rtcUrl ? ' \u00B7 go2rtc' : '');
        discHtml += '<button class="server-pill focusable" data-focus-id="srv-pick-' + ds + '" data-srv-url="' + escapeHtml(srv.url) + '" data-srv-g2="' + escapeHtml(srv.go2rtcUrl || '') + '"><i class="mdi mdi-home-assistant"></i> ' + escapeHtml(tag) + '</button>';
      }
    } else {
      discHtml = '<span id="discover-status-lbl" class="discover-label">' +
        (discoverBusy ? 'Scanning local network for Home Assistant...' : 'No servers auto-detected \u2014 enter URL below or scan again') +
        '</span>';
    }
    listEl.innerHTML = discHtml;
    var srvPills = listEl.querySelectorAll('.server-pill');
    for (var sp = 0; sp < srvPills.length; sp++) {
      srvPills[sp].onclick = function () {
        tvLoginState.haUrl = this.getAttribute('data-srv-url') || '';
        var g2Found = this.getAttribute('data-srv-g2') || '';
        if (g2Found) { tvLoginState.go2rtcUrl = g2Found; }
        var urlInp = document.getElementById('tv-ha-url');
        if (urlInp) { urlInp.value = tvLoginState.haUrl; }
        var g2Inp = document.getElementById('cfg-go2rtc');
        if (g2Inp && g2Found) { g2Inp.value = g2Found; }
        showToast('Selected ' + tvLoginState.haUrl);
        startQrPairingForWizard();
      };
    }
  }

  function runLanDiscovery(autoRestartQr) {
    if (discoverBusy || !global.WebOSAuth || !global.WebOSAuth.isAvailable()) { return; }
    discoverBusy = true;
    var lbl = document.getElementById('discover-status-lbl');
    if (lbl) { lbl.textContent = 'Scanning local network for Home Assistant...'; }

    global.WebOSAuth.discover(function (err, res) {
      discoverBusy = false;
      if (!err && res && res.servers) {
        discoveredServers = res.servers;
        if (discoveredServers.length > 0 && !tvLoginState.haUrl) {
          tvLoginState.haUrl = discoveredServers[0].url;
          var urlInp = document.getElementById('tv-ha-url');
          if (urlInp && !urlInp.value) { urlInp.value = tvLoginState.haUrl; }
          if (!tvLoginState.go2rtcUrl && discoveredServers[0].go2rtcUrl) {
            tvLoginState.go2rtcUrl = discoveredServers[0].go2rtcUrl;
          }
        }
      }
      if (activeTab === 'settings' && showConnectWizard) {
        // Update only the discovery strip in place so we NEVER destroy focused inputs or dismiss the TV keyboard!
        updateDiscoverBarInPlace();
        if (autoRestartQr) { startQrPairingForWizard(); }
      }
    });
  }

  function renderSettingsTab(titleEl, subEl, actionsEl, bodyEl) {
    titleEl.textContent = 'Settings';
    subEl.textContent = 'Home Assistant sign-in & TV preferences';

    var isSignedIn = !!(config.haToken || config.refreshToken);
    if (!isSignedIn) {
      showConnectWizard = true;
    }
    if (!tvLoginState.haUrl) {
      tvLoginState.haUrl = config.haUrl || '';
      tvLoginState.go2rtcUrl = config.go2rtcUrl || '';
    }

    var html = '<div class="settings-wrap">';

    // 1. Connected Account Status Card
    if (isSignedIn) {
      var methodLabel = config.authMethod === 'oauth' && config.refreshToken
        ? 'OAuth2 Sign-In (auto-refreshing session)'
        : 'Long-Lived Access Token';
      html +=
        '<div class="account-card">' +
          '<div class="account-card-left">' +
            '<div class="account-status-icon"><i class="mdi mdi-check-circle-outline"></i></div>' +
            '<div>' +
              '<div class="account-title">' + escapeHtml(config.haUrl || 'Home Assistant') + '</div>' +
              '<div class="account-meta">' + methodLabel + '</div>' +
            '</div>' +
          '</div>' +
          '<div class="account-actions">' +
            '<button id="toggle-wizard-btn" class="btn btn-primary focusable" data-focus-id="cfg-toggle-wiz">' + (showConnectWizard ? 'Hide Sign-In' : 'Pair / Switch Account') + '</button>' +
            '<button id="sign-out-btn" class="btn btn-danger focusable" data-focus-id="cfg-signout">Sign Out</button>' +
          '</div>' +
        '</div>';
    }

    // 2. Easy OAuth2 Connect Wizard (LAN Auto-Discovery + QR Code + TV Username/Password/2FA)
    if (showConnectWizard) {
      var discHtml = '';
      if (discoveredServers.length > 0) {
        for (var ds = 0; ds < discoveredServers.length; ds++) {
          var srv = discoveredServers[ds];
          var tag = srv.host + ':8123' + (srv.go2rtcUrl ? ' \u00B7 go2rtc' : '');
          discHtml += '<button class="server-pill focusable" data-focus-id="srv-pick-' + ds + '" data-srv-url="' + escapeHtml(srv.url) + '" data-srv-g2="' + escapeHtml(srv.go2rtcUrl || '') + '"><i class="mdi mdi-home-assistant"></i> ' + escapeHtml(tag) + '</button>';
        }
      } else {
        discHtml = '<span id="discover-status-lbl" class="discover-label">' +
          (discoverBusy ? 'Scanning local network for Home Assistant...' : 'Click Scan Network to auto-detect Home Assistant on your LAN') +
          '</span>';
      }

      html +=
        '<div class="discover-bar">' +
          '<div id="discover-list" class="discover-list">' + discHtml + '</div>' +
          '<button id="try-demo-btn" class="btn btn-ghost focusable" data-focus-id="cfg-demo" style="margin-right:10px;"><i class="mdi mdi-play-circle-outline"></i> Try Demo Mode</button>' +
          '<button id="scan-lan-btn" class="btn btn-dark focusable" data-focus-id="cfg-scan"><i class="mdi mdi-radar"></i> Scan Network</button>' +
        '</div>';

      var loginFormHtml = '';
      if (tvLoginState.error) {
        loginFormHtml += '<div class="auth-err-box">' + escapeHtml(tvLoginState.error) + '</div>';
      }
      if (tvLoginState.step === 'mfa') {
        loginFormHtml +=
          '<div class="form-group">' +
            '<label class="form-label" for="tv-mfa-code">Two-Factor Authentication Code</label>' +
            '<input id="tv-mfa-code" class="form-input focusable" data-focus-id="tv-mfa-code" type="text" placeholder="6-digit code">' +
            '<div class="form-help">Enter the 6-digit code from your authenticator app.</div>' +
          '</div>' +
          '<div class="form-actions">' +
            '<button id="tv-mfa-submit" class="btn btn-primary focusable" data-focus-id="tv-mfa-submit">' + (tvLoginState.busy ? 'Verifying...' : 'Verify Code') + '</button>' +
            '<button id="tv-login-back" class="btn btn-ghost focusable" data-focus-id="tv-login-back">Back</button>' +
          '</div>';
      } else {
        loginFormHtml +=
          '<div class="form-group">' +
            '<label class="form-label" for="tv-ha-url">Home Assistant URL</label>' +
            '<input id="tv-ha-url" class="form-input focusable" data-focus-id="tv-ha-url" type="text" value="' + escapeHtml(tvLoginState.haUrl) + '" placeholder="http://homeassistant.local:8123">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="tv-ha-user">Username</label>' +
            '<input id="tv-ha-user" class="form-input focusable" data-focus-id="tv-ha-user" type="text" value="' + escapeHtml(tvLoginState.username) + '" placeholder="Home Assistant username">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="tv-ha-pass">Password</label>' +
            '<input id="tv-ha-pass" class="form-input focusable" data-focus-id="tv-ha-pass" type="password" placeholder="Home Assistant password">' +
          '</div>' +
          '<div class="form-actions">' +
            '<button id="tv-login-submit" class="btn btn-primary focusable" data-focus-id="tv-login-submit">' + (tvLoginState.busy ? 'Signing in...' : 'Sign In with Home Assistant') + '</button>' +
          '</div>';
      }

      html +=
        '<div class="connect-grid">' +
          '<div class="connect-card">' +
            '<div class="connect-card-title"><i class="mdi mdi-qrcode-scan" style="color:#38bdf8;margin-right:8px;"></i>Option 1: Scan with Your Phone</div>' +
            '<div class="connect-card-sub">Easiest! Sign in using FaceID, Password Manager &amp; 2FA on your phone\u2014no typing on the TV remote.</div>' +
            '<div class="qr-stage">' +
              '<div id="qr-code-box" class="qr-box"><span style="color:#64748b;font-size:15px;">Starting...</span></div>' +
              '<div id="qr-url-text" class="qr-url hidden"></div>' +
              '<div id="qr-status-text" class="qr-status">' + escapeHtml(pairingStatusText || 'Starting local pairing server...') + '</div>' +
              '<button id="qr-restart-btn" class="btn btn-ghost focusable" data-focus-id="qr-restart">Refresh QR Code</button>' +
            '</div>' +
          '</div>' +
          '<div class="connect-card">' +
            '<div class="connect-card-title"><i class="mdi mdi-account-key-outline" style="color:#38bdf8;margin-right:8px;"></i>Option 2: Sign In on TV</div>' +
            '<div class="connect-card-sub">Enter your normal Home Assistant username &amp; password (supports 2FA). No token needed.</div>' +
            loginFormHtml +
          '</div>' +
        '</div>';
    }

    // 3. Preferences Card (go2rtc, Refresh, Advanced Token)
    html +=
      '<div class="settings-panel">' +
        '<div class="form-group">' +
          '<label class="form-label" for="cfg-go2rtc">go2rtc URL (Optional \u2014 Smooth 30 FPS Video &amp; Audio)</label>' +
          '<input id="cfg-go2rtc" class="form-input focusable" data-focus-id="cfg-go2rtc" type="text" value="' + escapeHtml(config.go2rtcUrl) + '" placeholder="http://homeassistant.local:1984">' +
          '<div class="form-help">Leave blank to stream directly from Home Assistant with automatic fallback.</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Camera Grid Auto-Refresh Interval</label>' +
          '<div class="level-row">' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 3000 ? ' active' : '') + '" data-focus-id="cfg-ref-3000" data-cam-ref="3000">3 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 5000 ? ' active' : '') + '" data-focus-id="cfg-ref-5000" data-cam-ref="5000">5 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 8000 ? ' active' : '') + '" data-focus-id="cfg-ref-8000" data-cam-ref="8000">8 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 12000 ? ' active' : '') + '" data-focus-id="cfg-ref-12000" data-cam-ref="12000">12 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 20000 ? ' active' : '') + '" data-focus-id="cfg-ref-20000" data-cam-ref="20000">20 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 30000 ? ' active' : '') + '" data-focus-id="cfg-ref-30000" data-cam-ref="30000">30 sec</button>' +
            '<button class="level-btn cam-ref-opt focusable' + (config.cameraRefreshMs === 0 ? ' active' : '') + '" data-focus-id="cfg-ref-0" data-cam-ref="0">Manual</button>' +
          '</div>' +
          '<div class="form-help">Controls how often each visible camera updates in the wall view (8–12s recommended for 10+ cameras).</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Auto-Ambient Mode on Idle</label>' +
          '<div class="level-row">' +
            '<button class="level-btn ambient-idle-toggle focusable' + (config.ambientIdleEnabled ? ' active' : '') + '" data-focus-id="cfg-amb-on" data-amb-en="1">On</button>' +
            '<button class="level-btn ambient-idle-toggle focusable' + (!config.ambientIdleEnabled ? ' active' : '') + '" data-focus-id="cfg-amb-off" data-amb-en="0">Off</button>' +
          '</div>' +
          '<div class="form-help">Automatically switch to the Ambient wall display when the app is idle (default: On, 5 minutes).</div>' +
        '</div>' +
        '<div class="form-group"' + (config.ambientIdleEnabled ? '' : ' style="opacity:0.48;"') + '>' +
          '<label class="form-label">Idle Timeout Interval</label>' +
          '<div class="level-row">' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 1 ? ' active' : '') + '" data-focus-id="cfg-amb-1" data-amb-min="1">1 min</button>' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 2 ? ' active' : '') + '" data-focus-id="cfg-amb-2" data-amb-min="2">2 min</button>' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 5 ? ' active' : '') + '" data-focus-id="cfg-amb-5" data-amb-min="5">5 min</button>' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 10 ? ' active' : '') + '" data-focus-id="cfg-amb-10" data-amb-min="10">10 min</button>' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 15 ? ' active' : '') + '" data-focus-id="cfg-amb-15" data-amb-min="15">15 min</button>' +
            '<button class="level-btn ambient-idle-opt focusable' + (config.ambientIdleMin === 30 ? ' active' : '') + '" data-focus-id="cfg-amb-30" data-amb-min="30">30 min</button>' +
          '</div>' +
          '<div class="form-help">Minutes of inactivity before Ambient Mode starts automatically.</div>' +
        '</div>' +
        '<div class="form-group">' +
          '<label class="form-label">Ambient Slide Rotation (Burn-In Protection)</label>' +
          '<div class="level-row">' +
            '<button class="level-btn ambient-rot-opt focusable' + (config.ambientSlideSec === 0 ? ' active' : '') + '" data-focus-id="cfg-rot-0" data-amb-sec="0">Off</button>' +
            '<button class="level-btn ambient-rot-opt focusable' + (config.ambientSlideSec === 7 ? ' active' : '') + '" data-focus-id="cfg-rot-7" data-amb-sec="7">7 sec</button>' +
            '<button class="level-btn ambient-rot-opt focusable' + (config.ambientSlideSec === 10 ? ' active' : '') + '" data-focus-id="cfg-rot-10" data-amb-sec="10">10 sec</button>' +
            '<button class="level-btn ambient-rot-opt focusable' + (config.ambientSlideSec === 15 ? ' active' : '') + '" data-focus-id="cfg-rot-15" data-amb-sec="15">15 sec</button>' +
          '</div>' +
          '<div class="form-help">Cycles Ambient Mode across Clock, Energy &amp; Past Years, Weather &amp; Sky, and Calendar to protect OLED screens and show more info at a glance.</div>' +
        '</div>' +
        '<div class="form-actions" style="margin-bottom:18px;">' +
          '<button id="cfg-save-btn" class="btn btn-primary focusable" data-focus-id="cfg-save">Save Preferences</button>' +
          '<button id="cfg-adv-btn" class="btn btn-ghost focusable" data-focus-id="cfg-adv">' + (showAdvancedToken ? 'Hide Advanced Token' : 'Advanced: Access Token') + '</button>' +
          '<button id="cfg-clear-btn" class="btn btn-ghost focusable" data-focus-id="cfg-clear">Reset Defaults</button>' +
        '</div>';

    if (showAdvancedToken) {
      html +=
        '<div style="border-top:1px solid rgba(255,255,255,0.09);padding-top:18px;margin-top:8px;">' +
          '<div class="form-group">' +
            '<label class="form-label" for="cfg-url">Home Assistant URL</label>' +
            '<input id="cfg-url" class="form-input focusable" data-focus-id="cfg-url" type="text" value="' + escapeHtml(config.haUrl) + '" placeholder="http://homeassistant.local:8123">' +
          '</div>' +
          '<div class="form-group">' +
            '<label class="form-label" for="cfg-token">Long-Lived Access Token (Manual Override)</label>' +
            '<input id="cfg-token" class="form-input focusable" data-focus-id="cfg-token" type="password" value="' + escapeHtml(config.authMethod === 'token' ? config.haToken : '') + '" placeholder="Paste Long-Lived Access Token">' +
          '</div>' +
          '<div class="form-actions">' +
            '<button id="cfg-token-save" class="btn btn-primary focusable" data-focus-id="cfg-token-save">Connect with Token</button>' +
          '</div>' +
        '</div>';
    }

    html += '</div></div>';
    bodyEl.innerHTML = html;

    // Bind Account buttons
    var toggleWiz = document.getElementById('toggle-wizard-btn');
    if (toggleWiz) {
      toggleWiz.onclick = function () {
        showConnectWizard = !showConnectWizard;
        if (!showConnectWizard) { stopPairingSession(); }
        renderCurrentTab(true);
      };
    }

    var signOutBtn = document.getElementById('sign-out-btn');
    if (signOutBtn) {
      signOutBtn.onclick = function () {
        stopPairingSession();
        if (client) { client.disconnect(); }
        saveConfig({
          haUrl: config.haUrl,
          haToken: '',
          refreshToken: '',
          clientId: 'http://lg-ha-control.local/',
          tokenExpiresAt: 0,
          authMethod: 'oauth',
          go2rtcUrl: config.go2rtcUrl,
          defaultArea: config.defaultArea,
          cameraRefreshMs: config.cameraRefreshMs,
          ambientIdleEnabled: config.ambientIdleEnabled !== false,
          ambientIdleMin: config.ambientIdleMin || 5,
          ambientSlideSec: config.ambientSlideSec !== undefined ? config.ambientSlideSec : 10
        });
        showConnectWizard = true;
        setConnStatus('unconfigured', 'Signed out');
        showToast('Signed out');
        renderCurrentTab(false);
      };
    }

    // Bind Wizard controls
    if (showConnectWizard) {
      var demoStartBtn = document.getElementById('try-demo-btn');
      if (demoStartBtn) {
        demoStartBtn.onclick = function () { enterDemoMode(); };
      }

      var scanBtn = document.getElementById('scan-lan-btn');
      if (scanBtn) {
        scanBtn.onclick = function () { runLanDiscovery(true); };
      }

      var srvPills = bodyEl.querySelectorAll('.server-pill');
      for (var sp = 0; sp < srvPills.length; sp++) {
        srvPills[sp].onclick = function () {
          tvLoginState.haUrl = this.getAttribute('data-srv-url') || '';
          var g2Found = this.getAttribute('data-srv-g2') || '';
          if (g2Found) { tvLoginState.go2rtcUrl = g2Found; }
          var urlInp = document.getElementById('tv-ha-url');
          if (urlInp) { urlInp.value = tvLoginState.haUrl; }
          var g2Inp = document.getElementById('cfg-go2rtc');
          if (g2Inp && g2Found) { g2Inp.value = g2Found; }
          showToast('Selected ' + tvLoginState.haUrl);
          startQrPairingForWizard();
        };
      }

      var qrRestart = document.getElementById('qr-restart-btn');
      if (qrRestart) {
        qrRestart.onclick = function () {
          var urlInp = document.getElementById('tv-ha-url');
          if (urlInp && urlInp.value.trim()) { tvLoginState.haUrl = urlInp.value.trim(); }
          startQrPairingForWizard();
        };
      }

      var loginBtn = document.getElementById('tv-login-submit');
      if (loginBtn) {
        loginBtn.onclick = function () {
          if (tvLoginState.busy) { return; }
          var uUrl = (document.getElementById('tv-ha-url').value || '').trim().replace(/\/+$/, '');
          var uUser = (document.getElementById('tv-ha-user').value || '').trim();
          var uPass = (document.getElementById('tv-ha-pass').value || '');
          if (!uUrl || !isSafeUrl(uUrl)) {
            tvLoginState.error = 'Enter a valid Home Assistant URL starting with http:// or https://';
            renderCurrentTab(true);
            return;
          }
          if (!uUser || !uPass) {
            tvLoginState.error = 'Please enter both username and password.';
            renderCurrentTab(true);
            return;
          }
          if (!global.WebOSAuth || !global.WebOSAuth.isAvailable()) {
            tvLoginState.error = 'Direct TV sign-in runs via the LG webOS service on your TV.';
            renderCurrentTab(true);
            return;
          }
          tvLoginState.haUrl = uUrl;
          tvLoginState.username = uUser;
          tvLoginState.error = '';
          tvLoginState.busy = true;
          renderCurrentTab(true);

          global.WebOSAuth.authStart(uUrl, function (sErr, sRes) {
            if (sErr || !sRes || !sRes.flowId) {
              tvLoginState.busy = false;
              tvLoginState.error = (sErr && sErr.errorText) || 'Could not reach Home Assistant';
              renderCurrentTab(true);
              return;
            }
            tvLoginState.flowId = sRes.flowId;
            tvLoginState.clientId = sRes.clientId;
            global.WebOSAuth.authSubmit(uUrl, sRes.flowId, sRes.clientId, { username: uUser, password: uPass }, function (aErr, aRes) {
              tvLoginState.busy = false;
              if (aErr || !aRes) {
                tvLoginState.error = (aErr && aErr.errorText) || 'Sign-in failed';
                renderCurrentTab(true);
                return;
              }
              if (aRes.status === 'authenticated') {
                completeOAuthSignIn({
                  haUrl: aRes.haUrl || uUrl,
                  go2rtcUrl: tvLoginState.go2rtcUrl,
                  clientId: aRes.clientId,
                  accessToken: aRes.accessToken,
                  refreshToken: aRes.refreshToken,
                  expiresIn: aRes.expiresIn
                });
              } else if (aRes.status === 'mfa_required') {
                tvLoginState.flowId = aRes.flowId || sRes.flowId;
                tvLoginState.step = 'mfa';
                tvLoginState.error = aRes.errorText || '';
                renderCurrentTab(true);
              } else {
                tvLoginState.error = aRes.errorText || 'Invalid username or password';
                renderCurrentTab(true);
              }
            });
          });
        };
      }

      var mfaBtn = document.getElementById('tv-mfa-submit');
      if (mfaBtn) {
        mfaBtn.onclick = function () {
          if (tvLoginState.busy) { return; }
          var codeVal = (document.getElementById('tv-mfa-code').value || '').trim();
          if (!codeVal) {
            tvLoginState.error = 'Please enter your 2FA code.';
            renderCurrentTab(true);
            return;
          }
          tvLoginState.busy = true;
          tvLoginState.error = '';
          renderCurrentTab(true);
          global.WebOSAuth.authSubmit(tvLoginState.haUrl, tvLoginState.flowId, tvLoginState.clientId, { code: codeVal }, function (aErr, aRes) {
            tvLoginState.busy = false;
            if (aErr || !aRes) {
              tvLoginState.error = (aErr && aErr.errorText) || '2FA verification failed';
              renderCurrentTab(true);
              return;
            }
            if (aRes.status === 'authenticated') {
              completeOAuthSignIn({
                haUrl: aRes.haUrl || tvLoginState.haUrl,
                go2rtcUrl: tvLoginState.go2rtcUrl,
                clientId: aRes.clientId,
                accessToken: aRes.accessToken,
                refreshToken: aRes.refreshToken,
                expiresIn: aRes.expiresIn
              });
            } else {
              tvLoginState.error = aRes.errorText || 'Invalid 2FA code — try again';
              renderCurrentTab(true);
            }
          });
        };
      }

      var backBtn = document.getElementById('tv-login-back');
      if (backBtn) {
        backBtn.onclick = function () {
          tvLoginState.step = 'creds';
          tvLoginState.error = '';
          renderCurrentTab(true);
        };
      }

      // Kick off QR pairing & LAN discovery automatically
      if (pairingUrl && pairingPollTimer) {
        renderQrInto(document.getElementById('qr-code-box'), pairingUrl);
        var uEl = document.getElementById('qr-url-text');
        if (uEl) {
          uEl.textContent = pairingUrl.split('/pair')[0];
          uEl.className = 'qr-url';
        }
      } else {
        startQrPairingForWizard();
      }
      if (discoveredServers.length === 0 && !discoverBusy) {
        runLanDiscovery(false);
      }
    } else {
      stopPairingSession();
    }

    var ambToggles = bodyEl.querySelectorAll('.ambient-idle-toggle');
    for (var at = 0; at < ambToggles.length; at++) {
      ambToggles[at].onclick = function () {
        var enabled = this.getAttribute('data-amb-en') === '1';
        config.ambientIdleEnabled = enabled;
        if (enabled && (!config.ambientIdleMin || config.ambientIdleMin <= 0)) {
          config.ambientIdleMin = 5;
        }
        saveConfig(config);
        resetAmbientIdleTimer();
        showToast(enabled ? ('Auto-Ambient on idle: On (' + config.ambientIdleMin + ' min)') : 'Auto-Ambient on idle: Off');
        renderCurrentTab(true);
      };
    }

    var ambOpts = bodyEl.querySelectorAll('.ambient-idle-opt');
    for (var ao = 0; ao < ambOpts.length; ao++) {
      ambOpts[ao].onclick = function () {
        var mins = parseInt(this.getAttribute('data-amb-min'), 10) || 5;
        config.ambientIdleMin = mins;
        config.ambientIdleEnabled = true;
        saveConfig(config);
        resetAmbientIdleTimer();
        showToast('Ambient idle timeout: ' + mins + ' min');
        renderCurrentTab(true);
      };
    }

    var rotOpts = bodyEl.querySelectorAll('.ambient-rot-opt');
    for (var ro = 0; ro < rotOpts.length; ro++) {
      rotOpts[ro].onclick = function () {
        var secs = parseInt(this.getAttribute('data-amb-sec'), 10) || 0;
        config.ambientSlideSec = secs;
        saveConfig(config);
        showToast(secs > 0 ? ('Ambient slide rotation: every ' + secs + 's') : 'Ambient slide rotation off');
        renderCurrentTab(true);
      };
    }

    var camRefOpts = bodyEl.querySelectorAll('.cam-ref-opt');
    for (var cro = 0; cro < camRefOpts.length; cro++) {
      camRefOpts[cro].onclick = function () {
        var ms = parseInt(this.getAttribute('data-cam-ref'), 10);
        if (isNaN(ms) || ms < 0) { ms = 8000; }
        config.cameraRefreshMs = ms;
        saveConfig(config);
        showToast(ms === 0 ? 'Camera grid refresh: Manual' : ('Camera grid refresh: every ' + Math.round(ms / 1000) + 's'));
        renderCurrentTab(true);
      };
    }

    document.getElementById('cfg-save-btn').onclick = function () {
      var g2 = document.getElementById('cfg-go2rtc').value.trim().replace(/\/+$/, '');
      if (g2 && !isSafeUrl(g2)) {
        showToast('go2rtc URL must start with http:// or https://');
        return;
      }
      if (g2 !== config.go2rtcUrl) {
        go2rtcCatalogUrl = '';
        go2rtcKnownStreams = null;
        go2rtcStreamsFetchedAt = 0;
        go2rtcSnapDisabledUntil = 0;
        go2rtcConsecFailCount = 0;
        cameraGo2rtcBackoff = {};
        cameraFastGo2rtc = {};
      }
      var defG2Norm = normalizeBaseUrl((global.HA_DEFAULT_CONFIG || {}).go2rtcUrl);
      saveConfig({
        haUrl: config.haUrl,
        haToken: config.haToken,
        refreshToken: config.refreshToken,
        clientId: config.clientId,
        tokenExpiresAt: config.tokenExpiresAt,
        authMethod: config.authMethod,
        go2rtcUrl: g2,
        defaultArea: config.defaultArea,
        cameraRefreshMs: config.cameraRefreshMs,
        ambientIdleEnabled: config.ambientIdleEnabled !== false,
        ambientIdleMin: config.ambientIdleMin || 5,
        ambientSlideSec: config.ambientSlideSec !== undefined ? config.ambientSlideSec : 10,
        userSetGo2rtc: !!(g2 && g2 !== defG2Norm)
      });
      showToast('Preferences saved');
    };

    document.getElementById('cfg-adv-btn').onclick = function () {
      showAdvancedToken = !showAdvancedToken;
      renderCurrentTab(true);
    };

    var tokSaveBtn = document.getElementById('cfg-token-save');
    if (tokSaveBtn) {
      tokSaveBtn.onclick = function () {
        var url = document.getElementById('cfg-url').value.trim().replace(/\/+$/, '');
        var token = document.getElementById('cfg-token').value.trim();
        var g2 = document.getElementById('cfg-go2rtc').value.trim().replace(/\/+$/, '');
        if (!url || !isSafeUrl(url)) {
          showToast('Home Assistant URL must start with http:// or https://');
          return;
        }
        if (g2 && !isSafeUrl(g2)) {
          showToast('go2rtc URL must start with http:// or https://');
          return;
        }
        stopPairingSession();
        showConnectWizard = false;
        clearCameraCaches();
        var defCfgNorm = global.HA_DEFAULT_CONFIG || {};
        saveConfig({
          haUrl: url,
          haToken: token,
          refreshToken: '',
          clientId: 'http://lg-ha-control.local/',
          tokenExpiresAt: 0,
          authMethod: 'token',
          go2rtcUrl: g2,
          defaultArea: config.defaultArea,
          cameraRefreshMs: config.cameraRefreshMs,
          ambientIdleEnabled: config.ambientIdleEnabled !== false,
          ambientIdleMin: config.ambientIdleMin || 5,
          ambientSlideSec: config.ambientSlideSec !== undefined ? config.ambientSlideSec : 10,
          userSetHa: !!(url && url !== normalizeBaseUrl(defCfgNorm.haUrl)),
          userSetGo2rtc: !!(g2 && g2 !== normalizeBaseUrl(defCfgNorm.go2rtcUrl))
        });
        showToast('Connected with access token');
        startClient();
        switchTab('home');
      };
    }

    document.getElementById('cfg-clear-btn').onclick = function () {
      stopPairingSession();
      clearCameraCaches();
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
      config = loadConfig();
      showConnectWizard = !config.haToken && !config.refreshToken;
      showToast('Reset to defaults');
      renderCurrentTab(true);
      startClient();
    };
  }

  /* ==================== DETAIL MODAL (LIGHT / FAN) ==================== */
  function openDetailModal(type, entityId) {
    activeModalType = type;
    activeModalEntityId = entityId;
    var modal = document.getElementById('detail-modal');
    modal.className = 'modal-backdrop';
    TVNav.setScope(modal);
    renderDetailModal();
    TVNav.ensureFocus();
  }

  function closeDetailModal() {
    var prevId = activeModalEntityId;
    var prevType = activeModalType;
    activeModalEntityId = null;
    activeModalType = null;
    var modal = document.getElementById('detail-modal');
    modal.className = 'modal-backdrop hidden';
    TVNav.setScope(document);
    var prefix = activeTab === 'home' ? 'home' : (activeTab === 'rooms' ? 'room' : (prevType === 'fan' ? 'fan' : 'light'));
    if (prevId) {
      if (!TVNav.focusById(prefix + '-adj-' + prevId)) { TVNav.ensureFocus(); }
    }
  }

  function renderDetailModal() {
    if (!activeModalEntityId || !client || !client.states[activeModalEntityId]) { return; }
    var prevFocusId = TVNav.getCurrentFocusId();
    var body = document.getElementById('modal-body');
    var st = client.states[activeModalEntityId];
    var attrs = st.attributes || {};
    var isOn = st.state === 'on';

    document.getElementById('modal-title').textContent = getFriendlyName(st);
    document.getElementById('modal-subtitle').textContent = client.getAreaName(st.entity_id) + ' \u00B7 ' + st.state.toUpperCase();

    if (activeModalType === 'light') {
      var curBri = isOn && attrs.brightness !== undefined && attrs.brightness !== null
        ? Math.round((attrs.brightness / 255) * 100)
        : 0;
      var levels = [0, 15, 30, 50, 75, 100];
      var lvlHtml = '<div class="modal-section"><div class="modal-section-label">Brightness (' + curBri + '%)</div><div class="level-row">';
      for (var i = 0; i < levels.length; i++) {
        var lv = levels[i];
        var isClosest = (lv === 0 && !isOn) || (isOn && Math.abs(curBri - lv) <= 10);
        lvlHtml += '<button class="level-btn focusable' + (isClosest ? ' active' : '') + '" data-focus-id="mlvl-' + lv + '" data-level="' + lv + '">' + (lv === 0 ? 'OFF' : lv + '%') + '</button>';
      }
      lvlHtml += '</div></div>';

      var colorHtml = '';
      var modes = attrs.supported_color_modes || [];
      var supportsColor = modes.indexOf('hs') !== -1 || modes.indexOf('rgb') !== -1 || modes.indexOf('xy') !== -1;
      if (supportsColor) {
        var presets = [
          { name: 'Warm', rgb: [255, 214, 140], hex: '#ffd68c' },
          { name: 'White', rgb: [255, 255, 255], hex: '#ffffff' },
          { name: 'Sky', rgb: [56, 189, 248], hex: '#38bdf8' },
          { name: 'Indigo', rgb: [99, 102, 241], hex: '#6366f1' },
          { name: 'Rose', rgb: [251, 113, 133], hex: '#fb7185' },
          { name: 'Emerald', rgb: [52, 211, 153], hex: '#34d399' }
        ];
        colorHtml += '<div class="modal-section"><div class="modal-section-label">Color Presets</div><div class="swatch-row">';
        for (var c = 0; c < presets.length; c++) {
          colorHtml += '<button class="swatch-btn focusable" data-focus-id="mcol-' + c + '" data-rgb="' + presets[c].rgb.join(',') + '" style="background-color:' + presets[c].hex + ';" title="' + presets[c].name + '"></button>';
        }
        colorHtml += '</div></div>';
      }

      body.innerHTML = lvlHtml + colorHtml;

      var lBtns = body.querySelectorAll('.level-btn');
      for (var lb = 0; lb < lBtns.length; lb++) {
        lBtns[lb].onclick = function () {
          var pct = parseInt(this.getAttribute('data-level'), 10);
          if (pct === 0) {
            client.callService('light', 'turn_off', { entity_id: activeModalEntityId });
          } else {
            client.callService('light', 'turn_on', { entity_id: activeModalEntityId, brightness_pct: pct });
          }
        };
      }

      var cBtns = body.querySelectorAll('.swatch-btn');
      for (var cb = 0; cb < cBtns.length; cb++) {
        cBtns[cb].onclick = function () {
          var parts = this.getAttribute('data-rgb').split(',');
          client.callService('light', 'turn_on', {
            entity_id: activeModalEntityId,
            rgb_color: [parseInt(parts[0], 10), parseInt(parts[1], 10), parseInt(parts[2], 10)]
          });
        };
      }
    } else if (activeModalType === 'fan') {
      var curPct = isOn && attrs.percentage !== undefined && attrs.percentage !== null ? attrs.percentage : 0;
      var speeds = [0, 25, 50, 75, 100];
      var sHtml = '<div class="modal-section"><div class="modal-section-label">Fan Speed (' + curPct + '%)</div><div class="level-row">';
      for (var s = 0; s < speeds.length; s++) {
        var sp = speeds[s];
        var isAct = (sp === 0 && !isOn) || (isOn && Math.abs(curPct - sp) <= 12);
        sHtml += '<button class="level-btn focusable' + (isAct ? ' active' : '') + '" data-focus-id="fspd-' + sp + '" data-speed="' + sp + '">' + (sp === 0 ? 'OFF' : sp + '%') + '</button>';
      }
      sHtml += '</div></div>';
      body.innerHTML = sHtml;

      var sBtns = body.querySelectorAll('.level-btn');
      for (var sb = 0; sb < sBtns.length; sb++) {
        sBtns[sb].onclick = function () {
          var pct = parseInt(this.getAttribute('data-speed'), 10);
          if (pct === 0) {
            client.callService('fan', 'turn_off', { entity_id: activeModalEntityId });
          } else {
            client.callService('fan', 'set_percentage', { entity_id: activeModalEntityId, percentage: pct });
          }
        };
      }
    }

    if (prevFocusId) { TVNav.focusById(prevFocusId); }
  }

  /* ==================== DEMO MODE & EXIT MODAL (LG QA) ==================== */
  function enterDemoMode() {
    stopPairingSession();
    demoMode = true;
    showConnectWizard = false;
    clearCameraCaches();
    showToast('Demo Mode active \u2014 all controls are interactive');
    startClient();
    switchTab('home');
  }

  function exitDemoMode() {
    demoMode = false;
    clearCameraCaches();
    showConnectWizard = !config.haToken && !config.refreshToken;
    showToast('Exited Demo Mode');
    startClient();
    switchTab((config.haToken || config.refreshToken) ? 'home' : 'settings');
  }

  function openExitModal() {
    if (exitModalOpen) { return; }
    exitModalOpen = true;
    var modal = document.getElementById('exit-modal');
    if (modal) {
      modal.className = 'modal-backdrop';
      TVNav.setScope(modal);
      TVNav.focusById('exit-stay');
    }
  }

  function closeExitModal() {
    if (!exitModalOpen) { return; }
    exitModalOpen = false;
    var modal = document.getElementById('exit-modal');
    if (modal) { modal.className = 'modal-backdrop hidden'; }
    TVNav.setScope(document);
    TVNav.focusById('nav-' + activeTab);
  }

  function confirmExitApp() {
    stopCameraPolling();
    stopPairingSession();
    if (client) { client.disconnect(); }
    if (global.webOS && typeof global.webOS.platformBack === 'function') {
      global.webOS.platformBack();
    } else {
      try { global.close(); } catch (e) {}
    }
  }

  function updateOfflineBanner() {
    var el = document.getElementById('offline-banner');
    if (!el) { return; }
    var isOffline = (typeof navigator !== 'undefined' && navigator.onLine === false && !demoMode);
    el.className = isOffline ? 'offline-banner' : 'offline-banner hidden';
  }

  /* ==================== HA CLIENT BOOTSTRAP ==================== */
  function preloadHomeAndReveal() {
    if (initialBootDone || activeTab !== 'home') {
      updateSidebarBadges();
      renderCurrentTab(true);
      dismissBootSplash(false);
      return;
    }

    setBootStatus('Loading live dashboard...');
    // Populate climateSensorSet & energy config before parallel stats fetch
    getRoomClimateSummaries();
    var eSnap = getEnergySnapshot();
    var w = getPrimaryWeatherEntity();

    var revealed = false;
    var remaining = 5;
    var maxTimer = setTimeout(finishReveal, 1400);

    function finishReveal() {
      if (revealed) { return; }
      revealed = true;
      clearTimeout(maxTimer);
      updateSidebarBadges();
      renderCurrentTab(false);
      TVNav.focusById('nav-' + activeTab);
      dismissBootSplash(false);
    }

    function tick() {
      remaining--;
      if (remaining <= 0) { finishReveal(); }
    }

    ensureEnergyDayStats(false, tick);
    ensureEnergyHistoryStats(false, tick);
    ensure24hSparklineStats(eSnap.cfg, tick);
    if (w) { ensureWeatherForecast(w.entity_id, false, tick); } else { tick(); }
    ensureCalendarMonthEvents(tick);
  }

  function startClient() {
    if (client) { client.disconnect(); }
    energyDayStatsCache = {};
    energyStatsFetchedAt = 0;
    energyStatsFetching = false;
    energyHistoryCache = [];
    yearlyNetCurvesCache = [];
    energyHistoryFetchedAt = 0;
    energyHistoryFetching = false;
    var ClientCtor = (demoMode && global.DemoHAClient) ? global.DemoHAClient : HAClient;
    client = new ClientCtor({
      haUrl: config.haUrl,
      haToken: config.haToken,
      refreshToken: config.refreshToken,
      clientId: config.clientId,
      tokenExpiresAt: config.tokenExpiresAt,
      onTokenRefreshed: function (newAccessToken, newExpiresAt) {
        config.haToken = newAccessToken;
        config.tokenExpiresAt = newExpiresAt;
        saveConfig(config);
      },
      onStatus: function (state, text) {
        setConnStatus(state, text);
        if (!initialBootDone) {
          if (state === 'error' || state === 'auth_error') {
            renderCurrentTab(false);
            TVNav.focusById('nav-' + activeTab);
            dismissBootSplash(false);
          } else if (text) {
            setBootStatus(text);
          }
        }
      },
      onReady: function () {
        if (!initialBootDone) {
          preloadHomeAndReveal();
        } else {
          updateSidebarBadges();
          renderCurrentTab(true);
        }
      },
      onStateChanged: function (entityId, newState, oldState) {
        handleEntityStateChange(entityId, newState, oldState);
      },
      onNotifications: function (list, isNew) {
        notificationsList = list || [];
        updateSidebarBadges();
        if (isNew && notificationsList.length > 0) {
          showToast('Notification: ' + (notificationsList[0].title || notificationsList[0].message), 5000);
        }
        if (initialBootDone && (activeTab === 'notifications' || activeTab === 'home')) {
          renderCurrentTab(true);
        }
      },
      onError: function (msg) { showToast(msg, 4500); }
    });
    client.connect();
  }

  /* ==================== INIT & EVENTS ==================== */
  function initApp() {
    updateClock();
    setInterval(updateClock, 15000);

    applySidebarOrder();

    var navItems = document.querySelectorAll('.nav-item');
    for (var i = 0; i < navItems.length; i++) {
      navItems[i].onclick = function () {
        var tab = this.getAttribute('data-tab');
        if (sidebarReorderMode) {
          if (!sidebarPickedTab) {
            sidebarPickedTab = tab;
            showToast('Click another menu item to place it there');
            renderSidebarReorderControls();
          } else if (sidebarPickedTab === tab) {
            sidebarPickedTab = null;
            renderSidebarReorderControls();
          } else {
            moveSidebarTab(sidebarPickedTab, tab);
          }
          return;
        }
        switchTab(tab);
      };
    }

    var cwBtn = document.getElementById('clock-weather-btn');
    if (cwBtn) {
      cwBtn.onclick = function () {
        switchTab('weather');
      };
    }

    var sbAmbBtn = document.getElementById('sidebar-ambient-btn');
    if (sbAmbBtn) {
      sbAmbBtn.onclick = function (e) {
        if (e) {
          if (e.preventDefault) { e.preventDefault(); }
          if (e.stopPropagation) { e.stopPropagation(); }
        }
        openAmbientMode();
      };
    }

    var ambOverlay = document.getElementById('ambient-overlay');
    if (ambOverlay) {
      ambOverlay.onclick = function (e) {
        if ((new Date().getTime() - ambientOpenedAt) < 650) { return; }
        closeAmbientMode();
      };
    }

    document.addEventListener('keydown', function (e) {
      if (ambientActive) {
        var kc = e.keyCode || e.which;
        // Ignore LG webOS Magic Remote pointer show/hide (1536/1537), unknown (0/229), and TV volume keys
        if (kc === 1536 || kc === 1537 || kc === 0 || kc === 229) {
          return;
        }
        if (kc === 37) {
          e.preventDefault();
          e.stopPropagation();
          stepAmbientSlide(-1);
          return;
        }
        if (kc === 39) {
          e.preventDefault();
          e.stopPropagation();
          stepAmbientSlide(1);
          return;
        }
        // Only exit Ambient Mode on intentional remote keys (and after brief launch grace window)
        var isExitKey = (kc === 13 || kc === 461 || kc === 27 || kc === 8 || kc === 38 || kc === 40 || kc === 32 || (kc >= 403 && kc <= 406));
        if (isExitKey) {
          e.preventDefault();
          e.stopPropagation();
          if ((new Date().getTime() - ambientOpenedAt) < 650) { return; }
          closeAmbientMode();
        }
        return;
      }
      if (kc === 1536 || kc === 1537 || kc === 0 || kc === 229) {
        return;
      }
      markUserInteraction();
      resetAmbientIdleTimer();
    }, true);

    var lastIdleMouseX = -1;
    var lastIdleMouseY = -1;
    document.addEventListener('mousemove', function (e) {
      if (ambientActive) { return; }
      if (Math.abs(e.clientX - lastIdleMouseX) > 4 || Math.abs(e.clientY - lastIdleMouseY) > 4) {
        lastIdleMouseX = e.clientX;
        lastIdleMouseY = e.clientY;
        resetAmbientIdleTimer();
      }
    }, false);
    document.addEventListener('mousedown', function () {
      markUserInteraction();
      if (!ambientActive) { resetAmbientIdleTimer(); }
    }, true);
    document.addEventListener('wheel', function () {
      markUserInteraction();
      if (!ambientActive) { resetAmbientIdleTimer(); }
    }, true);
    document.addEventListener('touchstart', function () {
      markUserInteraction();
      if (!ambientActive) { resetAmbientIdleTimer(); }
    }, true);

    resetAmbientIdleTimer();

    var sbDoneBtn = document.getElementById('sidebar-done-btn');
    if (sbDoneBtn) {
      sbDoneBtn.onclick = function () {
        sidebarReorderMode = false;
        sidebarPickedTab = null;
        sidebarDragTab = null;
        renderSidebarReorderControls();
      };
    }

    var sbResetBtn = document.getElementById('sidebar-reset-btn');
    if (sbResetBtn) {
      sbResetBtn.onclick = function () {
        delete customOrders.sidebar;
        saveCustomOrders();
        sidebarPickedTab = null;
        applySidebarOrder();
        renderSidebarReorderControls();
        showToast('Sidebar order reset');
      };
    }

    // iPhone-style Long-Press anywhere on a sidebar menu item or reorderable card!
    function findAncestorWithAttr(el, attrName) {
      while (el && el !== document) {
        if (el.getAttribute && el.getAttribute(attrName)) { return el; }
        el = el.parentNode;
      }
      return null;
    }

    function triggerLongPressOn(targetEl) {
      if (!targetEl || activeCameraIndex !== -1 || activeModalEntityId) { return; }

      // 1. Long-press on a Sidebar Nav item -> enter Sidebar Reorder Mode
      var navItem = findAncestorWithAttr(targetEl, 'data-tab');
      if (navItem && navItem.className.indexOf('nav-item') !== -1) {
        var tab = navItem.getAttribute('data-tab');
        reorderMode = false;
        reorderPickedId = null;
        sidebarReorderMode = true;
        sidebarPickedTab = tab;
        sidebarDragTab = tab;
        renderSidebarReorderControls();
        showToast('Reordering menu \u2014 drag, click destination, or tap Done');
        return;
      }

      // 1b. Long-press on a Room item in the Rooms rail -> enter Room Reorder Mode
      var roomItem = findAncestorWithAttr(targetEl, 'data-room-key');
      if (roomItem && activeTab === 'rooms') {
        var rKey = roomItem.getAttribute('data-room-key');
        reorderMode = false;
        reorderPickedId = null;
        sidebarReorderMode = false;
        sidebarPickedTab = null;
        renderSidebarReorderControls();
        roomReorderMode = true;
        roomPickedName = rKey;
        roomDragName = rKey;
        renderCurrentTab(true);
        showToast('Reordering rooms \u2014 drag, click destination, use \u25B2 \u25BC, or tap Done');
        return;
      }

      // 2. Long-press on any reorderable card (works on Home AND every category tab!)
      if (activeTab !== 'home' && activeTab !== 'lights' && activeTab !== 'fans' &&
          activeTab !== 'thermostats' && activeTab !== 'cameras' && activeTab !== 'media' &&
          activeTab !== 'security' && activeTab !== 'routines') {
        return;
      }
      var cardEl = findAncestorWithAttr(targetEl, 'data-order-id');
      if (cardEl) {
        var oid = cardEl.getAttribute('data-order-id');
        sidebarReorderMode = false;
        sidebarPickedTab = null;
        renderSidebarReorderControls();
        reorderMode = true;
        reorderPickedId = oid;
        dragSourceId = oid;
        renderCurrentTab(true);
        showToast('Reordering \u2014 drag, click Place Here, or press Back/Done');
      }
    }

    function cancelLongPress() {
      if (longPressTimer) {
        clearTimeout(longPressTimer);
        longPressTimer = null;
      }
    }

    document.addEventListener('mousedown', function (e) {
      if (e.button !== undefined && e.button !== 0) { return; }
      if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) { return; }
      if (reorderMode || sidebarReorderMode || roomReorderMode) { return; }
      cancelLongPress();
      var startTarget = e.target;
      var startX = e.clientX;
      var startY = e.clientY;
      longPressTimer = setTimeout(function () {
        longPressTimer = null;
        suppressNextClick = true;
        setTimeout(function () { suppressNextClick = false; }, 500);
        triggerLongPressOn(startTarget);
      }, 480);

      function onMoveCheck(me) {
        // Generous 48px wobble allowance for Magic Remote air mouse hand movement
        if (Math.abs(me.clientX - startX) > 48 || Math.abs(me.clientY - startY) > 48) {
          cancelLongPress();
          cleanup();
        }
      }
      function cleanup() {
        cancelLongPress();
        document.removeEventListener('mousemove', onMoveCheck, false);
        document.removeEventListener('mouseup', cleanup, false);
      }
      document.addEventListener('mousemove', onMoveCheck, false);
      document.addEventListener('mouseup', cleanup, false);
    }, false);

    // Swallow the trailing click right after a long-press so it doesn't toggle a light or open a camera
    document.addEventListener('click', function (e) {
      if (suppressNextClick) {
        suppressNextClick = false;
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    document.getElementById('modal-close-btn').onclick = closeDetailModal;
    document.getElementById('detail-modal').onclick = function (e) {
      if (e.target === this) { closeDetailModal(); }
    };
    document.getElementById('exit-cancel-btn').onclick = closeExitModal;
    document.getElementById('exit-confirm-btn').onclick = confirmExitApp;
    document.getElementById('exit-modal').onclick = function (e) {
      if (e.target === this) { closeExitModal(); }
    };
    global.addEventListener('offline', function () {
      updateOfflineBanner();
      setConnStatus('error', 'Network disconnected');
    }, false);
    global.addEventListener('online', function () {
      updateOfflineBanner();
      showToast('Network restored \u2014 reconnecting...');
      if (client) { client.checkHealth(); }
    }, false);
    updateOfflineBanner();
    document.getElementById('cam-close-btn').onclick = closeCameraModal;
    document.getElementById('cam-refresh-btn').onclick = loadActiveCameraStream;
    document.getElementById('cam-mute-btn').onclick = function () {
      cameraMuted = !cameraMuted;
      updateCameraMuteButton();
      showToast(cameraMuted ? 'Camera audio muted' : 'Camera audio unmuted');
    };
    var camModeBtns = document.querySelectorAll('.cam-mode-pill');
    for (var cm = 0; cm < camModeBtns.length; cm++) {
      camModeBtns[cm].onclick = function () {
        saveCameraMode(this.getAttribute('data-cam-mode'));
        loadActiveCameraStream();
      };
    }
    document.getElementById('cam-prev-btn').onclick = function () {
      if (cameraEntityIds.length === 0) { return; }
      activeCameraIndex = (activeCameraIndex - 1 + cameraEntityIds.length) % cameraEntityIds.length;
      loadActiveCameraStream();
    };
    document.getElementById('cam-next-btn').onclick = function () {
      if (cameraEntityIds.length === 0) { return; }
      activeCameraIndex = (activeCameraIndex + 1) % cameraEntityIds.length;
      loadActiveCameraStream();
    };

    // Lightweight scroll listener: updates visible camera index cache after scroll settles
    // WITHOUT aborting or restarting in-flight workers during scroll.
    var scrollEl = document.getElementById('content-scroll');
    if (scrollEl) {
      scrollEl.addEventListener('scroll', function () {
        markUserInteraction();
        scheduleVisibleCameraRecalc();
      }, false);
    }

    // Operational lifecycle: pause media/polling on TV sleep or app switch; reconnect cleanly on wake
    document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        stopCameraPolling();
        stopPairingSession();
        if (activeCameraIndex !== -1) {
          closeCameraModal();
        }
      } else {
        if (client) { client.checkHealth(); }
        if ((activeTab === 'cameras' || activeTab === 'home' || activeTab === 'rooms') && !reorderMode && cameraEntityIds.length > 0) {
          startCameraGridLoop();
        }
      }
    }, false);

    document.addEventListener('webOSRelaunch', function () {
      if (client) { client.checkHealth(); }
    }, false);

    TVNav.init({
      onLongOk: function (focusedEl) {
        if (!reorderMode && !sidebarReorderMode && !roomReorderMode) {
          triggerLongPressOn(focusedEl);
        }
      },
      onBack: function () {
        if (ambientActive) { closeAmbientMode(); return; }
        if (exitModalOpen) { closeExitModal(); return; }
        if (activeCameraIndex !== -1) { closeCameraModal(); return; }
        if (activeModalEntityId) { closeDetailModal(); return; }
        if (roomReorderMode) {
          roomReorderMode = false;
          roomPickedName = null;
          roomDragName = null;
          renderCurrentTab(true);
          return;
        }
        if (reorderMode) {
          reorderMode = false;
          reorderPickedId = null;
          renderCurrentTab(true);
          return;
        }
        if (sidebarReorderMode) {
          sidebarReorderMode = false;
          sidebarPickedTab = null;
          sidebarDragTab = null;
          renderSidebarReorderControls();
          return;
        }
        var cur = TVNav.getCurrent();
        var sidebar = document.getElementById('sidebar');
        if (cur && sidebar && !sidebar.contains(cur)) {
          TVNav.focusById(activeTab === 'weather' ? 'nav-weather-card' : ('nav-' + activeTab));
          return;
        }
        openExitModal();
      },
      onColorKey: function (code) {
        if (code === 403) { switchTab('lights'); }
        else if (code === 404) { switchTab('thermostats'); }
        else if (code === 405) { switchTab('cameras'); }
        else if (code === 406) { switchTab('notifications'); }
      }
    });

    if (!config.haToken && !config.refreshToken) {
      activeTab = 'settings';
      showConnectWizard = true;
      updateNavActiveClass();
      renderCurrentTab(false);
      TVNav.focusById('nav-' + activeTab);
      dismissBootSplash(true);
    } else {
      updateNavActiveClass();
      // Safety net: always reveal UI promptly if HA server is slow or unreachable during boot
      bootFallbackTimer = setTimeout(function () {
        if (!initialBootDone) {
          updateSidebarBadges();
          renderCurrentTab(false);
          TVNav.focusById('nav-' + activeTab);
          dismissBootSplash(false);
        }
      }, 4000);
    }

    startClient();
  }

  document.addEventListener('DOMContentLoaded', initApp, false);
})(window);
