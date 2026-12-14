/*
 * Pure ES5 Offline Demo Client for Home Assistant TV App
 * Allows LG Content Store QA testers and first-time users to explore every screen
 * and interactive control without requiring a live Home Assistant server.
 */
(function (global) {
  'use strict';

  function makeDemoCamSvg(title, accent, sceneType) {
    var now = new Date();
    var h = now.getHours();
    var m = now.getMinutes();
    var s = now.getSeconds();
    var ts = (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m + ':' + (s < 10 ? '0' : '') + s;
    var bg2 = sceneType === 'night' ? '#091124' : '#10223b';
    var shape = '';
    if (sceneType === 'front') {
      shape = '<rect x="0" y="250" width="640" height="110" fill="#1e293b"/>' +
        '<polygon points="180,250 460,250 560,360 80,360" fill="#334155"/>' +
        '<rect x="60" y="130" width="120" height="120" fill="#1e3a5f" opacity="0.7"/>' +
        '<circle cx="520" cy="85" r="28" fill="#fbbf24" opacity="0.22"/>';
    } else if (sceneType === 'backyard') {
      shape = '<rect x="0" y="245" width="640" height="115" fill="#143326"/>' +
        '<rect x="0" y="210" width="640" height="35" fill="#1f2937"/>' +
        '<circle cx="140" cy="180" r="55" fill="#166534" opacity="0.65"/>' +
        '<circle cx="510" cy="170" r="65" fill="#15803d" opacity="0.55"/>';
    } else if (sceneType === 'garage') {
      shape = '<rect x="0" y="255" width="640" height="105" fill="#27272a"/>' +
        '<rect x="90" y="95" width="210" height="160" rx="6" fill="#334155" stroke="#475569" stroke-width="3"/>' +
        '<rect x="340" y="95" width="210" height="160" rx="6" fill="#334155" stroke="#475569" stroke-width="3"/>';
    } else {
      shape = '<rect x="0" y="250" width="640" height="110" fill="#1e293b"/>' +
        '<rect x="160" y="170" width="320" height="85" rx="14" fill="#334155"/>' +
        '<rect x="220" y="85" width="200" height="65" rx="6" fill="#0f172a" stroke="#38bdf8" stroke-width="2" opacity="0.7"/>';
    }
    var svg =
      '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360" viewBox="0 0 640 360">' +
        '<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1">' +
          '<stop offset="0%" stop-color="#0b1326"/>' +
          '<stop offset="100%" stop-color="' + bg2 + '"/>' +
        '</linearGradient></defs>' +
        '<rect width="640" height="360" fill="url(#g)"/>' +
        shape +
        '<rect x="20" y="18" width="144" height="30" rx="8" fill="rgba(15,23,42,0.78)" stroke="' + accent + '" stroke-width="1.5"/>' +
        '<circle cx="38" cy="33" r="5" fill="#22c55e"/>' +
        '<text x="52" y="38" fill="#f8fafc" font-family="sans-serif" font-size="14" font-weight="700">DEMO CAM</text>' +
        '<text x="616" y="38" text-anchor="end" fill="#cbd5e1" font-family="monospace" font-size="15">' + ts + '</text>' +
        '<text x="320" y="334" text-anchor="middle" fill="#94a3b8" font-family="sans-serif" font-size="15">' + title + ' \u00B7 Live Preview Sample</text>' +
      '</svg>';
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function DemoHAClient(options) {
    options = options || {};
    this.haUrl = 'http://demo.local';
    this.haToken = 'demo';
    this.isDemo = true;
    this.onStatus = options.onStatus || function () {};
    this.onReady = options.onReady || function () {};
    this.onStateChanged = options.onStateChanged || function () {};
    this.onNotifications = options.onNotifications || function () {};
    this.onError = options.onError || function () {};

    this.connected = false;
    this.areas = {
      living_room: { area_id: 'living_room', name: 'Living Room' },
      kitchen: { area_id: 'kitchen', name: 'Kitchen' },
      master_bedroom: { area_id: 'master_bedroom', name: 'Master Bedroom' },
      patio: { area_id: 'patio', name: 'Patio' },
      garage: { area_id: 'garage', name: 'Garage' }
    };
    this.devices = {};
    this.entities = {};
    this.dashboardIcons = {
      'light.demo_living_room': 'mdi:sofa',
      'light.demo_kitchen': 'mdi:silverware-fork-knife',
      'light.demo_tv_accent': 'mdi:led-strip-variant',
      'light.demo_master_bed': 'mdi:bed-king',
      'light.demo_patio': 'mdi:string-lights',
      'switch.demo_entry_light': 'mdi:door',
      'fan.demo_living_fan': 'mdi:ceiling-fan',
      'fan.demo_bedroom_fan': 'mdi:fan',
      'cover.demo_garage_big': 'mdi:garage-variant',
      'cover.demo_garage_small': 'mdi:garage'
    };
    this.states = {};
    this.energyPrefs = {
      energy_sources: [
        {
          type: 'solar',
          stat_energy_from: 'sensor.demo_energy_solar_export'
        },
        {
          type: 'grid',
          stat_energy_from: 'sensor.demo_energy_grid_import',
          stat_energy_to: 'sensor.demo_energy_grid_export'
        },
        {
          type: 'battery',
          stat_energy_from: 'sensor.demo_energy_battery_export',
          stat_energy_to: 'sensor.demo_energy_battery_import'
        },
        {
          type: 'water',
          stat_energy_from: 'sensor.demo_water_today'
        },
        {
          type: 'gas',
          stat_energy_from: 'sensor.demo_gas_today'
        }
      ]
    };
    this.notifications = {
      demo_welcome: {
        notification_id: 'demo_welcome',
        title: 'Demo Mode Active',
        message: 'All controls are interactive! Toggle lights, adjust thermostats, test media, or long-press any tile to reorder.',
        created_at: new Date().toISOString()
      },
      demo_pkg: {
        notification_id: 'demo_pkg',
        title: 'Front Porch Motion',
        message: 'Sample notification from Home Assistant. Click Dismiss to clear it.',
        created_at: new Date().toISOString()
      }
    };
    this._seedData();
  }

  DemoHAClient.prototype._addEntity = function (id, state, attrs, areaId) {
    this.states[id] = { entity_id: id, state: state, attributes: attrs || {} };
    this.entities[id] = { entity_id: id, area_id: areaId || null, disabled_by: null, hidden_by: null };
  };

  DemoHAClient.prototype._seedData = function () {
    // Weather & Sun
    this._addEntity('weather.demo_home', 'sunny', {
      friendly_name: 'Home Weather',
      temperature: 72,
      apparent_temperature: 71,
      dew_point: 48,
      temperature_unit: '\u00B0F',
      humidity: 46,
      cloud_coverage: 12,
      wind_speed: 6.4,
      wind_gust_speed: 12.2,
      wind_bearing: 235,
      wind_speed_unit: 'mph',
      pressure: 30.14,
      pressure_unit: 'inHg',
      visibility: 10,
      visibility_unit: 'mi',
      uv_index: 4.8
    }, null);
    var nowMs = new Date().getTime();
    var riseDate = new Date(nowMs);
    riseDate.setHours(6, 48, 0, 0);
    var noonDate = new Date(nowMs);
    noonDate.setHours(13, 6, 0, 0);
    var setDate = new Date(nowMs);
    setDate.setHours(19, 24, 0, 0);
    this._addEntity('sun.sun', 'above_horizon', {
      friendly_name: 'Sun',
      next_rising: riseDate.toISOString(),
      next_noon: noonDate.toISOString(),
      next_setting: setDate.toISOString()
    }, null);

    // Room Climate Sensors & People
    this._addEntity('sensor.demo_living_humidity', '45', { friendly_name: 'Living Room Humidity', device_class: 'humidity', unit_of_measurement: '%' }, 'living_room');
    this._addEntity('sensor.demo_kitchen_temp', '72', { friendly_name: 'Kitchen Temperature', device_class: 'temperature', unit_of_measurement: '\u00B0F' }, 'kitchen');
    this._addEntity('sensor.demo_kitchen_humidity', '48', { friendly_name: 'Kitchen Humidity', device_class: 'humidity', unit_of_measurement: '%' }, 'kitchen');
    this._addEntity('sensor.demo_bedroom_humidity', '44', { friendly_name: 'Master Bedroom Humidity', device_class: 'humidity', unit_of_measurement: '%' }, 'master_bedroom');
    this._addEntity('sensor.demo_garage_temp', '66', { friendly_name: 'Garage Temperature', device_class: 'temperature', unit_of_measurement: '\u00B0F' }, 'garage');
    this._addEntity('zone.home', 'zoning', { friendly_name: 'Home', latitude: 37.3346, longitude: -122.0090 }, null);
    this.devices.demo_alex_phone_dev = { id: 'demo_alex_phone_dev', name: 'Alex\u2019s iPhone', manufacturer: 'Apple', model: 'iPhone 16 Pro' };
    this.devices.demo_sam_phone_dev = { id: 'demo_sam_phone_dev', name: 'Sam\u2019s Pixel', manufacturer: 'Google', model: 'Pixel 9 Pro' };
    this._addEntity('person.demo_alex', 'home', {
      friendly_name: 'Alex',
      source: 'device_tracker.demo_alex_phone',
      device_trackers: ['device_tracker.demo_alex_phone'],
      latitude: 37.3346,
      longitude: -122.0090,
      gps_accuracy: 8
    }, null);
    this._addEntity('person.demo_sam', 'not_home', {
      friendly_name: 'Sam',
      source: 'device_tracker.demo_sam_phone',
      device_trackers: ['device_tracker.demo_sam_phone'],
      latitude: 37.3620,
      longitude: -122.0310,
      gps_accuracy: 15
    }, null);
    var demoTrackerDefs = [
      ['device_tracker.demo_alex_phone', 'home', { friendly_name: 'Alex\u2019s iPhone', source_type: 'gps', battery_level: 88, latitude: 37.3346, longitude: -122.0090, gps_accuracy: 8 }, 'demo_alex_phone_dev'],
      ['sensor.demo_alex_phone_battery_level', '88', { friendly_name: 'Battery Level', unit_of_measurement: '%', device_class: 'battery' }, 'demo_alex_phone_dev'],
      ['sensor.demo_alex_phone_battery_state', 'Charging', { friendly_name: 'Battery State' }, 'demo_alex_phone_dev'],
      ['sensor.demo_alex_phone_connection_type', 'Wi-Fi', { friendly_name: 'Connection Type' }, 'demo_alex_phone_dev'],
      ['sensor.demo_alex_phone_ssid', 'HomeMesh-5G', { friendly_name: 'SSID' }, 'demo_alex_phone_dev'],
      ['sensor.demo_alex_phone_activity', 'Stationary', { friendly_name: 'Activity' }, 'demo_alex_phone_dev'],
      ['device_tracker.demo_sam_phone', 'not_home', { friendly_name: 'Sam\u2019s Pixel', source_type: 'gps', battery_level: 62, latitude: 37.3620, longitude: -122.0310, gps_accuracy: 15 }, 'demo_sam_phone_dev'],
      ['sensor.demo_sam_phone_battery_level', '62', { friendly_name: 'Battery Level', unit_of_measurement: '%', device_class: 'battery' }, 'demo_sam_phone_dev'],
      ['sensor.demo_sam_phone_battery_state', 'Not Charging', { friendly_name: 'Battery State' }, 'demo_sam_phone_dev'],
      ['sensor.demo_sam_phone_connection_type', 'Cellular', { friendly_name: 'Connection Type' }, 'demo_sam_phone_dev'],
      ['sensor.demo_sam_phone_geocoded_location', '10400 De Anza Blvd\nCupertino CA 95014', { friendly_name: 'Geocoded Location' }, 'demo_sam_phone_dev'],
      ['sensor.demo_sam_phone_activity', 'Automotive', { friendly_name: 'Activity' }, 'demo_sam_phone_dev']
    ];
    for (var ti = 0; ti < demoTrackerDefs.length; ti++) {
      var td = demoTrackerDefs[ti];
      this.states[td[0]] = { entity_id: td[0], state: td[1], attributes: td[2], last_changed: new Date(nowMs - (ti * 180000)).toISOString() };
      this.entities[td[0]] = { entity_id: td[0], area_id: null, device_id: td[3], disabled_by: null, hidden_by: null };
    }
    this._addEntity('calendar.demo_family', 'off', { friendly_name: 'Family' }, null);
    this._addEntity('calendar.demo_birthdays', 'off', { friendly_name: 'Birthdays' }, null);
    this._addEntity('calendar.demo_holidays', 'off', { friendly_name: 'Holidays' }, null);

    // Lights
    this._addEntity('light.demo_living_room', 'on', {
      friendly_name: 'Living Room Ceiling',
      brightness: 215,
      supported_color_modes: ['brightness']
    }, 'living_room');
    this._addEntity('light.demo_tv_accent', 'on', {
      friendly_name: 'TV Ambient Strip',
      brightness: 190,
      rgb_color: [56, 189, 248],
      supported_color_modes: ['rgb']
    }, 'living_room');
    this._addEntity('light.demo_kitchen', 'on', {
      friendly_name: 'Kitchen Island',
      brightness: 255,
      supported_color_modes: ['brightness']
    }, 'kitchen');
    this._addEntity('light.demo_master_bed', 'off', {
      friendly_name: 'Master Bedroom Lamp',
      brightness: 0,
      supported_color_modes: ['color_temp', 'rgb']
    }, 'master_bedroom');
    this._addEntity('light.demo_patio', 'off', {
      friendly_name: 'Patio String Lights',
      supported_color_modes: ['onoff']
    }, 'patio');
    this._addEntity('switch.demo_entry_light', 'off', {
      friendly_name: 'Entryway Light'
    }, 'living_room');

    // Fans
    this._addEntity('fan.demo_living_fan', 'on', {
      friendly_name: 'Living Room Fan',
      percentage: 50
    }, 'living_room');
    this._addEntity('fan.demo_bedroom_fan', 'off', {
      friendly_name: 'Bedroom Ceiling Fan',
      percentage: 0
    }, 'master_bedroom');

    // Thermostats
    this._addEntity('climate.demo_living_room', 'heat', {
      friendly_name: 'Living Room Thermostat',
      current_temperature: 68,
      temperature: 71,
      current_humidity: 44,
      hvac_action: 'heating',
      hvac_modes: ['off', 'heat', 'cool', 'heat_cool'],
      min_temp: 50,
      max_temp: 85,
      target_temp_step: 1
    }, 'living_room');
    this._addEntity('climate.demo_upstairs', 'cool', {
      friendly_name: 'Upstairs Thermostat',
      current_temperature: 70,
      temperature: 72,
      current_humidity: 42,
      hvac_action: 'idle',
      hvac_modes: ['off', 'heat', 'cool', 'heat_cool'],
      min_temp: 50,
      max_temp: 85,
      target_temp_step: 1
    }, 'master_bedroom');

    // Cameras
    this._addEntity('camera.demo_front_door', 'idle', {
      friendly_name: 'Front Driveway',
      demo_scene: 'front',
      demo_accent: '#38bdf8'
    }, 'patio');
    this._addEntity('camera.demo_backyard', 'idle', {
      friendly_name: 'Backyard Patio',
      demo_scene: 'backyard',
      demo_accent: '#4ade80'
    }, 'patio');
    this._addEntity('camera.demo_garage', 'idle', {
      friendly_name: 'Garage Bays',
      demo_scene: 'garage',
      demo_accent: '#fbbf24'
    }, 'garage');
    this._addEntity('camera.demo_living', 'idle', {
      friendly_name: 'Living Room',
      demo_scene: 'indoor',
      demo_accent: '#a78bfa'
    }, 'living_room');

    // Media Players
    this._addEntity('media_player.demo_living_tv', 'playing', {
      friendly_name: 'Living Room Soundbar',
      device_class: 'tv',
      media_title: 'Ambient Chill Radio',
      media_artist: 'Home Audio',
      volume_level: 0.35,
      is_volume_muted: false,
      supported_features: 24381
    }, 'living_room');
    this._addEntity('media_player.demo_kitchen_speaker', 'paused', {
      friendly_name: 'Kitchen Speaker',
      device_class: 'speaker',
      media_title: 'Morning Jazz',
      media_artist: 'Kitchen Group',
      volume_level: 0.45,
      is_volume_muted: false,
      supported_features: 24381
    }, 'kitchen');

    // Security (Covers, Lock, Alarm, Door/Window sensors)
    this._addEntity('cover.demo_garage_big', 'closed', { friendly_name: 'Garage Door Big', device_class: 'garage' }, 'garage');
    this._addEntity('cover.demo_garage_small', 'closed', { friendly_name: 'Garage Door Small', device_class: 'garage' }, 'garage');
    this._addEntity('lock.demo_front_door', 'locked', { friendly_name: 'Front Door Lock' }, 'living_room');
    this._addEntity('alarm_control_panel.demo_alarm', 'armed_home', { friendly_name: 'Home Security' }, null);
    this._addEntity('binary_sensor.demo_front_door', 'off', { friendly_name: 'Front Door', device_class: 'door' }, 'living_room');
    this._addEntity('binary_sensor.demo_patio_door', 'off', { friendly_name: 'Patio Sliding Door', device_class: 'door' }, 'patio');
    this._addEntity('binary_sensor.demo_kitchen_window', 'on', { friendly_name: 'Kitchen Window', device_class: 'window' }, 'kitchen');
    this._addEntity('binary_sensor.demo_living_window', 'off', { friendly_name: 'Living Room Window', device_class: 'window' }, 'living_room');

    // Routines
    this._addEntity('scene.demo_movie_night', 'scening', { friendly_name: 'Movie Night' }, 'living_room');
    this._addEntity('scene.demo_bright_day', 'scening', { friendly_name: 'Bright Day' }, 'living_room');
    this._addEntity('script.demo_good_night', 'off', { friendly_name: 'Good Night' }, null);

    // Vacuum
    this._addEntity('vacuum.demo_roborock', 'docked', {
      friendly_name: 'Downstairs Vacuum',
      battery_level: 94,
      fan_speed: 'Balanced'
    }, 'living_room');

    // Energy (Solar, Battery, Grid, House Load)
    this.devices.demo_gateway = { id: 'demo_gateway', name: 'Home Energy Gateway', area_id: 'garage' };
    var energyDefs = [
      ['sensor.demo_energy_solar_power', '4.62', { friendly_name: 'Solar Power', unit_of_measurement: 'kW', device_class: 'power' }],
      ['sensor.demo_energy_battery_power', '-1.42', { friendly_name: 'Battery Power', unit_of_measurement: 'kW', device_class: 'power' }],
      ['sensor.demo_energy_grid_power', '-0.85', { friendly_name: 'Grid Power', unit_of_measurement: 'kW', device_class: 'power' }],
      ['sensor.demo_energy_load_power', '2.35', { friendly_name: 'House Load Power', unit_of_measurement: 'kW', device_class: 'power' }],
      ['sensor.demo_energy_battery_charge', '86', { friendly_name: 'Home Battery Charge', unit_of_measurement: '%', device_class: 'battery' }],
      ['sensor.demo_energy_backup_reserve', '20', { friendly_name: 'Backup Reserve', unit_of_measurement: '%' }],
      ['sensor.demo_energy_solar_export', '12424.8', { friendly_name: 'Solar Total', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }],
      ['sensor.demo_energy_grid_import', '4104.2', { friendly_name: 'Grid Import', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }],
      ['sensor.demo_energy_grid_export', '6209.5', { friendly_name: 'Grid Export', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }],
      ['sensor.demo_energy_battery_import', '2106.2', { friendly_name: 'Battery Charged', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }],
      ['sensor.demo_energy_battery_export', '1903.1', { friendly_name: 'Battery Discharged', unit_of_measurement: 'kWh', device_class: 'energy', state_class: 'total_increasing' }],
      ['sensor.demo_water_today', '42', { friendly_name: 'Home Water Today', unit_of_measurement: 'gal', device_class: 'water', state_class: 'total_increasing' }],
      ['sensor.demo_gas_today', '1.4', { friendly_name: 'Home Gas Today', unit_of_measurement: 'CCF', device_class: 'gas', state_class: 'total_increasing' }]
    ];
    for (var ei = 0; ei < energyDefs.length; ei++) {
      var ed = energyDefs[ei];
      this.states[ed[0]] = { entity_id: ed[0], state: ed[1], attributes: ed[2] };
      this.entities[ed[0]] = { entity_id: ed[0], area_id: 'garage', device_id: 'demo_gateway', disabled_by: null, hidden_by: null };
    }
  };

  DemoHAClient.prototype.connect = function () {
    var self = this;
    this.connected = true;
    this.onStatus('connected', 'Demo Mode');
    setTimeout(function () {
      self._emitNotifications(false);
      self.onReady();
    }, 80);
  };

  DemoHAClient.prototype.disconnect = function () {
    this.connected = false;
  };

  DemoHAClient.prototype.checkHealth = function () {};

  DemoHAClient.prototype.getAreaName = function (entityId) {
    var reg = this.entities[entityId];
    if (reg && reg.area_id && this.areas[reg.area_id]) {
      return this.areas[reg.area_id].name;
    }
    return 'Other';
  };

  DemoHAClient.prototype.isEntityVisible = function () {
    return true;
  };

  DemoHAClient.prototype._emitNotifications = function (isNew) {
    var list = [];
    for (var id in this.notifications) {
      if (this.notifications.hasOwnProperty(id)) { list.push(this.notifications[id]); }
    }
    this.onNotifications(list, !!isNew);
  };

  DemoHAClient.prototype.dismissNotification = function (id) {
    delete this.notifications[id];
    this._emitNotifications(false);
  };

  DemoHAClient.prototype.dismissAllNotifications = function () {
    this.notifications = {};
    this._emitNotifications(false);
  };

  DemoHAClient.prototype.signPath = function (path, expires, cb) {
    var m = /camera\.[a-z0-9_]+/i.exec(path || '');
    var eid = m ? m[0] : 'camera.demo_front_door';
    var st = this.states[eid];
    var attrs = st ? (st.attributes || {}) : {};
    var dataUrl = makeDemoCamSvg(attrs.friendly_name || eid, attrs.demo_accent || '#38bdf8', attrs.demo_scene || 'front');
    if (cb) { cb(null, dataUrl); }
  };

  DemoHAClient.prototype.getEnergyDayStats = function (statIds, cb) {
    var mock = {
      'sensor.demo_energy_solar_export': [{ state: 12424.8, change: 24.8 }],
      'sensor.demo_energy_grid_import': [{ state: 4104.2, change: 4.2 }],
      'sensor.demo_energy_grid_export': [{ state: 6209.5, change: 9.5 }],
      'sensor.demo_energy_battery_import': [{ state: 2106.2, change: 6.2 }],
      'sensor.demo_energy_battery_export': [{ state: 1903.1, change: 3.1 }],
      'sensor.demo_water_today': [{ state: 42, change: 42 }],
      'sensor.demo_gas_today': [{ state: 1.4, change: 1.4 }]
    };
    if (cb) { cb(null, mock); }
  };

  DemoHAClient.prototype.getEnergySameDayHistory = function (statIds, yearsBack, cb) {
    var curY = new Date().getFullYear();
    var rows = [
      { year: curY - 1, solar: 280, exp: 95, imp: 310 },
      { year: curY - 2, solar: 310, exp: 140, imp: 260 },
      { year: curY - 3, solar: 240, exp: 80, imp: 360 },
      { year: curY - 4, solar: 330, exp: 155, imp: 250 }
    ];
    var out = [];
    for (var i = 0; i < rows.length; i++) {
      var r = rows[i];
      out.push({
        year: r.year,
        stats: {
          'sensor.demo_energy_solar_export': [{ change: r.solar }],
          'sensor.demo_energy_grid_export': [{ change: r.exp }],
          'sensor.demo_energy_grid_import': [{ change: r.imp }]
        }
      });
    }
    if (cb) { cb(null, out); }
  };

  DemoHAClient.prototype.getYearlyMonthlyNetGrid = function (gridOutIds, gridInIds, yearsBack, cb) {
    var curY = new Date().getFullYear();
    var curM = new Date().getMonth();
    var profiles = [
      { y: curY, deltas: [-320, -140, 180, 420, 560, 490, 410, 290, 180, 40, -210, -140] },
      { y: curY - 1, deltas: [-480, -290, 90, 310, 440, 380, 290, 190, 80, -60, -340, -490] },
      { y: curY - 2, deltas: [-280, -90, 240, 510, 620, 540, 480, 350, 210, 90, -240, -390] },
      { y: curY - 3, deltas: [-620, -410, -120, 180, 260, 120, -80, -140, 40, -110, -390, -520] },
      { y: curY - 4, deltas: [-240, -80, 260, 480, 590, 460, 370, 310, 160, 70, -270, -440] }
    ];
    var expArr = [];
    var impArr = [];
    for (var i = 0; i < profiles.length; i++) {
      var pr = profiles[i];
      var maxM = pr.y === curY ? curM : 11;
      for (var m = 0; m <= maxM; m++) {
        var st = new Date(pr.y, m, 1, 8, 0, 0, 0).getTime();
        var d = pr.deltas[m];
        expArr.push({ start: st, change: d >= 0 ? (320 + d) : 220 });
        impArr.push({ start: st, change: d >= 0 ? 320 : (220 - d) });
      }
    }
    var res = {
      'sensor.demo_energy_grid_export': expArr,
      'sensor.demo_energy_grid_import': impArr
    };
    if (cb) { cb(null, res); }
  };

  DemoHAClient.prototype.getWeatherForecasts = function (entityId, cb) {
    var now = new Date();
    var hourly = [];
    var hConds = [
      'sunny', 'sunny', 'partlycloudy', 'partlycloudy', 'cloudy', 'rainy',
      'rainy', 'cloudy', 'clear-night', 'clear-night', 'clear-night', 'partlycloudy',
      'sunny', 'sunny', 'sunny', 'partlycloudy', 'partlycloudy', 'cloudy',
      'partlycloudy', 'sunny', 'sunny', 'clear-night', 'clear-night', 'clear-night',
      'partlycloudy', 'sunny', 'sunny', 'partlycloudy'
    ];
    var hTemps = [
      72, 74, 73, 70, 67, 64,
      62, 60, 58, 57, 56, 58,
      62, 66, 70, 73, 74, 72,
      69, 66, 63, 60, 58, 57,
      59, 64, 69, 71
    ];
    var hRain = [
      0, 0, 15, 30, 55, 70,
      60, 25, 10, 0, 0, 0,
      0, 0, 5, 10, 15, 20,
      10, 0, 0, 0, 0, 0,
      0, 5, 10, 15
    ];
    var hCloud = [
      10, 12, 32, 48, 72, 88,
      82, 60, 20, 12, 8, 28,
      15, 10, 12, 26, 35, 50,
      30, 14, 10, 8, 6, 10,
      24, 15, 12, 28
    ];
    for (var h = 0; h < hTemps.length; h++) {
      var hd = new Date(now.getTime() + (h + 1) * 3600000);
      hourly.push({
        datetime: hd.toISOString(),
        condition: hConds[h],
        temperature: hTemps[h],
        precipitation_probability: hRain[h],
        cloud_coverage: hCloud[h],
        wind_speed: 5 + (h % 6),
        uv_index: h < 4 ? (5 - h) : 1
      });
    }
    var daily = [];
    var dSpecs = [
      { cond: 'sunny', hi: 75, lo: 56, rain: 15, cloud: 18, wind: 6, gust: 12, hum: 46, dew: 48, uv: 5.4 },
      { cond: 'partlycloudy', hi: 73, lo: 54, rain: 20, cloud: 34, wind: 7, gust: 14, hum: 52, dew: 50, uv: 4.9 },
      { cond: 'rainy', hi: 66, lo: 51, rain: 75, cloud: 86, wind: 11, gust: 19, hum: 74, dew: 54, uv: 2.3 },
      { cond: 'partlycloudy', hi: 70, lo: 52, rain: 25, cloud: 40, wind: 8, gust: 13, hum: 58, dew: 50, uv: 4.6 },
      { cond: 'sunny', hi: 76, lo: 55, rain: 0, cloud: 8, wind: 5, gust: 9, hum: 44, dew: 47, uv: 5.8 },
      { cond: 'sunny', hi: 78, lo: 57, rain: 0, cloud: 6, wind: 5, gust: 8, hum: 42, dew: 48, uv: 6.1 },
      { cond: 'partlycloudy', hi: 74, lo: 55, rain: 10, cloud: 28, wind: 6, gust: 11, hum: 49, dew: 49, uv: 5.2 },
      { cond: 'sunny', hi: 77, lo: 56, rain: 0, cloud: 10, wind: 5, gust: 10, hum: 45, dew: 48, uv: 5.7 }
    ];
    for (var d = 0; d < dSpecs.length; d++) {
      var dd = new Date(now.getTime() + d * 86400000);
      daily.push({
        datetime: dd.toISOString(),
        condition: dSpecs[d].cond,
        temperature: dSpecs[d].hi,
        templow: dSpecs[d].lo,
        precipitation_probability: dSpecs[d].rain,
        cloud_coverage: dSpecs[d].cloud,
        wind_speed: dSpecs[d].wind,
        wind_gust_speed: dSpecs[d].gust,
        humidity: dSpecs[d].hum,
        dew_point: dSpecs[d].dew,
        uv_index: dSpecs[d].uv
      });
    }
    var todayHistory = [];
    var curH = now.getHours();
    var diurnal = [58, 57, 56, 55, 54, 54, 55, 57, 60, 63, 66, 69, 71, 73, 74, 74, 72, 69, 66, 63, 61, 60, 59, 58];
    for (var th = 0; th <= curH; th++) {
      var td = new Date(now.getFullYear(), now.getMonth(), now.getDate(), th, 0, 0, 0);
      todayHistory.push({
        datetime: td.toISOString(),
        condition: (th < 6 || th >= 19) ? 'clear-night' : 'sunny',
        temperature: diurnal[th % 24],
        precipitation_probability: 0,
        isObserved: true
      });
    }
    if (cb) { cb(null, { daily: daily, hourly: hourly, todayHistory: todayHistory }); }
  };

  DemoHAClient.prototype.get24hStats = function (statIds, cb) {
    var loadSeries = [1.8, 1.4, 1.1, 0.9, 0.9, 1.0, 1.2, 1.6, 2.2, 2.5, 2.1, 1.9, 2.3, 2.6, 2.4, 2.0, 1.8, 2.2, 2.9, 3.1, 2.7, 2.5, 2.35];
    var solarSeries = [0, 0, 0, 0, 0, 0, 0.1, 0.6, 1.8, 3.2, 4.4, 5.1, 5.4, 5.2, 4.8, 4.1, 2.9, 1.4, 0.3, 0, 0, 0, 4.62];
    var batSeries = [92, 86, 80, 74, 69, 64, 60, 58, 62, 70, 82, 94, 100, 100, 100, 98, 95, 92, 88, 86, 86, 86, 86];
    var tempSeries = [68, 68, 67.5, 67.5, 67, 67, 67.5, 68, 68.5, 69, 69.5, 70, 70, 70, 69.5, 69.5, 69, 69, 69, 69, 69, 69, 69];
    function toPts(arr) {
      var out = [];
      for (var i = 0; i < arr.length; i++) { out.push({ mean: arr[i], state: arr[i] }); }
      return out;
    }
    var res = {
      'sensor.demo_energy_load_power': toPts(loadSeries),
      'sensor.demo_energy_solar_power': toPts(solarSeries),
      'sensor.demo_energy_battery_charge': toPts(batSeries),
      'sensor.demo_kitchen_temp': toPts(tempSeries)
    };
    if (cb) { cb(null, res); }
  };

  DemoHAClient.prototype.getCalendarEvents = function (calendarIds, startIso, endIso, cb) {
    var now = new Date();
    var y = now.getFullYear();
    var m = now.getMonth() + 1;
    var mm = m < 10 ? ('0' + m) : ('' + m);
    var d1 = Math.min(28, now.getDate() + 2);
    var d2 = Math.min(28, now.getDate() + 6);
    var d3 = Math.min(28, now.getDate() + 12);
    function pad(n) { return n < 10 ? ('0' + n) : ('' + n); }
    var res = {
      'calendar.demo_family': {
        events: [
          { start: y + '-' + mm + '-' + pad(d1) + 'T18:00:00', summary: 'Family Dinner' }
        ]
      },
      'calendar.demo_birthdays': {
        events: [
          { start: y + '-' + mm + '-' + pad(d2), summary: 'Sam\u2019s Birthday' }
        ]
      },
      'calendar.demo_holidays': {
        events: [
          { start: y + '-' + mm + '-' + pad(d3), summary: 'Holiday Eve' },
          { start: y + '-' + mm + '-25', summary: 'Christmas Day' }
        ]
      }
    };
    if (cb) { cb(null, res); }
  };

  DemoHAClient.prototype.getCameraStreamUrl = function (entityId, cb) {
    if (cb) { cb({ message: 'Demo mode uses live preview snapshots' }, null); }
  };

  DemoHAClient.prototype.callService = function (domain, service, data, cb) {
    data = data || {};
    var ids = data.entity_id ? (Array.isArray(data.entity_id) ? data.entity_id : [data.entity_id]) : [];
    for (var i = 0; i < ids.length; i++) {
      var id = ids[i];
      var st = this.states[id];
      if (!st) { continue; }
      var oldCopy = { entity_id: id, state: st.state, attributes: st.attributes };
      var attrs = st.attributes || {};

      if (domain === 'light' || domain === 'switch' || domain === 'homeassistant') {
        if (service === 'toggle') {
          st.state = st.state === 'on' ? 'off' : 'on';
          if (st.state === 'on' && !attrs.brightness) { attrs.brightness = 220; }
        } else if (service === 'turn_on') {
          st.state = 'on';
          if (data.brightness_pct !== undefined) { attrs.brightness = Math.round((data.brightness_pct / 100) * 255); }
          if (data.rgb_color) { attrs.rgb_color = data.rgb_color; }
        } else if (service === 'turn_off') {
          st.state = 'off';
        }
      } else if (domain === 'fan') {
        if (service === 'toggle') {
          st.state = st.state === 'on' ? 'off' : 'on';
          attrs.percentage = st.state === 'on' ? (attrs.percentage || 50) : 0;
        } else if (service === 'turn_off') {
          st.state = 'off';
          attrs.percentage = 0;
        } else if (service === 'set_percentage') {
          attrs.percentage = data.percentage || 50;
          st.state = attrs.percentage > 0 ? 'on' : 'off';
        }
      } else if (domain === 'climate') {
        if (service === 'set_temperature') {
          if (data.temperature !== undefined) { attrs.temperature = data.temperature; }
          if (data.target_temp_low !== undefined) { attrs.target_temp_low = data.target_temp_low; }
          if (data.target_temp_high !== undefined) { attrs.target_temp_high = data.target_temp_high; }
        } else if (service === 'set_hvac_mode' && data.hvac_mode) {
          st.state = data.hvac_mode;
        }
        if (st.state === 'off') { attrs.hvac_action = 'off'; }
        else if (st.state === 'heat' && attrs.current_temperature < attrs.temperature) { attrs.hvac_action = 'heating'; }
        else if (st.state === 'cool' && attrs.current_temperature > attrs.temperature) { attrs.hvac_action = 'cooling'; }
        else { attrs.hvac_action = 'idle'; }
      } else if (domain === 'media_player') {
        if (service === 'media_play') { st.state = 'playing'; }
        else if (service === 'media_pause') { st.state = 'paused'; }
        else if (service === 'media_play_pause') { st.state = st.state === 'playing' ? 'paused' : 'playing'; }
        else if (service === 'volume_set' && data.volume_level !== undefined) { attrs.volume_level = data.volume_level; }
        else if (service === 'volume_up') { attrs.volume_level = Math.min(1, (attrs.volume_level || 0.3) + 0.05); }
        else if (service === 'volume_down') { attrs.volume_level = Math.max(0, (attrs.volume_level || 0.3) - 0.05); }
        else if (service === 'volume_mute') { attrs.is_volume_muted = !!data.is_volume_muted; }
        else if (service === 'turn_off' || service === 'toggle') { st.state = st.state === 'off' ? 'playing' : 'off'; }
        else if (service === 'turn_on') { st.state = 'playing'; }
      } else if (domain === 'cover') {
        if (service === 'open_cover') { st.state = 'open'; }
        else if (service === 'close_cover') { st.state = 'closed'; }
      } else if (domain === 'lock') {
        if (service === 'lock') { st.state = 'locked'; }
        else if (service === 'unlock') { st.state = 'unlocked'; }
      } else if (domain === 'alarm_control_panel') {
        if (service === 'alarm_arm_home') { st.state = 'armed_home'; }
        else if (service === 'alarm_arm_away') { st.state = 'armed_away'; }
        else if (service === 'alarm_disarm') { st.state = 'disarmed'; }
      } else if (domain === 'vacuum') {
        if (service === 'start') { st.state = 'cleaning'; }
        else if (service === 'pause') { st.state = 'paused'; }
        else if (service === 'return_to_base') { st.state = 'docked'; }
      } else if (domain === 'scene' || domain === 'script') {
        if (id === 'scene.demo_movie_night') {
          this.states['light.demo_living_room'].state = 'off';
          this.states['light.demo_tv_accent'].state = 'on';
          this.states['light.demo_tv_accent'].attributes.rgb_color = [99, 102, 241];
          this.onStateChanged('light.demo_living_room', this.states['light.demo_living_room'], oldCopy);
        } else if (id === 'scene.demo_bright_day') {
          this.states['light.demo_living_room'].state = 'on';
          this.states['light.demo_living_room'].attributes.brightness = 255;
          this.onStateChanged('light.demo_living_room', this.states['light.demo_living_room'], oldCopy);
        } else if (id === 'script.demo_good_night') {
          this.states['light.demo_living_room'].state = 'off';
          this.states['light.demo_kitchen'].state = 'off';
          this.onStateChanged('light.demo_living_room', this.states['light.demo_living_room'], oldCopy);
        }
      }

      this.onStateChanged(id, st, oldCopy);
    }
    if (cb) { cb(null, {}); }
  };

  global.DemoHAClient = DemoHAClient;
})(window);
