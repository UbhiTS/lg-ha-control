/*
 * Example configuration template (safe to commit to Git).
 * Copy to app/config.js and optionally fill in your own HA URL & token.
 */
window.HA_DEFAULT_CONFIG = {
  configVersion: 1,
  haUrl: 'http://homeassistant.local:8123',
  haToken: '',
  go2rtcUrl: '',
  migrateGo2rtcUrls: [],
  migrateHaUrls: [],
  entityRenames: {},
  defaultArea: 'living room',
  cameraRefreshMs: 5000
};
