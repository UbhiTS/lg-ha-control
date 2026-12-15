# Home Assistant for LG webOS TV (`com.ubhits.hacontrol`)

[![Build & Release webOS IPK](https://github.com/UbhiTS/lg-ha-control/actions/workflows/release.yml/badge.svg)](https://github.com/UbhiTS/lg-ha-control/actions/workflows/release.yml)

A fast, standalone, **100% generic** LG webOS TV app (compatible from **webOS 3.5 / Chromium 38** through the latest webOS TVs) for monitoring and controlling any Home Assistant instance with either the **D-Pad** or **LG Magic Remote Air Mouse + Scroll Wheel**.

## Screenshots

| Home Cockpit (Telemetry, Net Grid Gauge, Weather, Energy & Calendar) | Weather & Forecast Pro (Sun Path, 48h Temp/Rain Graph, 8-Day & Moon Phase) |
|---|---|
| ![Home Cockpit](store-assets/screenshot-1-home.png) | ![Weather & Forecast](store-assets/screenshot-2-weather.png) |

| Energy Dashboard (Live/Today Flow, Solar, Battery, Grid, Water & Gas) | Rooms Split-View (Reorderable Rooms Rail & Per-Room Controls) |
|---|---|
| ![Energy Dashboard](store-assets/screenshot-3-energy.png) | ![Rooms](store-assets/screenshot-4-rooms.png) |

| People & Devices (Presence, Battery, Location & Telemetry Cards) | Lights & Smart Plugs (Dimming, RGB Presets & Room Filters) |
|---|---|
| ![People & Devices](store-assets/screenshot-5-people.png) | ![Lights](store-assets/screenshot-6-lights.png) |

| Thermostats & Room Climate Overview | Live Camera Grid & Sub-Second Streaming |
|---|---|
| ![Thermostats](store-assets/screenshot-7-thermostats.png) | ![Cameras](store-assets/screenshot-8-cameras.png) |

| Zero-Token QR Code & Direct TV OAuth2 Sign-In |
|---|
| ![Sign In](store-assets/screenshot-9-signin.png) |

## Features

- **Flagship Home Cockpit (Zero-Scroll 1080p):**
  - Live greeting & indoor climate banner with clickable active status pills (`Open`, `Lights`, `Fans`, `HVAC`, `People Home`) that deep-link straight into filtered views
  - **5 Live Telemetry KPI Cards**: 24h area sparklines for **House Load**, **Solar Generation**, **Home Battery**, and **Indoor Climate**, plus an **Analog Net Grid Gauge** (`IMPORT ← 0 → EXPORT`)
  - Symmetrical 3-column bento: **Clock & 6-Day Weather Card**, **Energy Distribution Flow + 4 Vertical Power Bars**, and **Monthly Calendar** with birthday/family/holiday event markers
  - Branded boot splash that preloads all Home feeds in parallel before first paint (zero empty-card flicker)
- **Weather & Forecast Pro (Zero-Scroll 1080p):**
  - Dynamic condition-tinted current weather hero with **Inside vs. Outside** delta and live outlook summary
  - **Live Sun Path Arc** (`sun.sun` sunrise, solar noon, sunset, remaining daylight)
  - Interactive **`Next 12h` | `Next 24h` | `Tomorrow` | `48 Hours`** forecast with dual-axis **Temperature Line + Rain % Bar Graph** and 12-hour strip
  - **8-Day Extended Forecast** with gradient range bars, **current-temperature dot on Today**, and clickable per-day breakdown
  - **Moon Phase & Next Full Moon** card (accurate lunar disc SVG + countdown) alongside **Wind Compass**, **UV Index Scale**, **Humidity/Dew Point**, **Cloud Cover**, **Rain Outlook**, and **Feels Like** comfort cue
- **Energy Dashboard:**
  - Auto-discovers Home Assistant Energy preferences (`energy/get_prefs`) and recorder statistics (`kWh`)
  - Interactive **Live | Today** diamond flow diagram with animated flow particles, proportional multi-color Home ring, and automatic **Water** & **Gas** utility nodes
- **Rooms & Whole-Home Controls:**
  - **Rooms Split-View** with an independently scrollable vertical Rooms rail (showing room temp & active lights indicator) and iPhone-style long-press room sequencing
  - **People & Devices** blade with rich resident & mobile device cards (battery bar, charging, Wi-Fi/Cellular/SSID, geocoded address, Haversine distance from home, activity/focus, GPS accuracy)
  - **Lights & Smart Plugs** (dimming, RGB presets, smart-plug LED-ring auto-replacement), **Fans**, **Thermostats** (single & dual-setpoint Heat/Cool/Auto + Room Temperature & Humidity overview strip), **Media Players**, **Doors & Security** (garages, locks, alarm, real contact sensors), **Routines** (scenes & scripts), **Vacuum**, and live **Notifications**
  - **Fullscreen Ambient / Wall-Display Mode** with 60-second OLED burn-in pixel shift and optional idle auto-start timer
  - Auto-discovers custom Material Design Icons (`@mdi/font`) and auto-hides empty sidebar categories
- **High-Performance Cameras:**
  - Continuous bounded-parallel viewport snapshot refresh with a subtle 0.5s yellow refresh flash outline
  - Sub-second fullscreen **Live SD**, **Live HD**, and **Full-Res** modes with audio + mute toggle via optional `go2rtc` (automatically falls back to Home Assistant streams/snapshots without `go2rtc`)
- **Zero-Token OAuth2 Sign-In & Demo Mode:**
  - Bundled webOS JS service (`com.ubhits.hacontrol.service`) provides automatic LAN discovery, **QR Code Phone Pairing** (FaceID / Password Manager / 2FA), **Direct TV Sign-In**, and auto-refreshing OAuth2 `refresh_token` sessions (manual Long-Lived Access Token remains under Advanced)
  - Built-in interactive **Demo Mode** to explore every screen without connecting a server
- **iPhone-Style Long-Press Reordering:**
  - Hold any sidebar tab, room, or entity card to drag-and-drop or step-reorder your layout (persisted locally on the TV)

## Download & Install

Pre-built, ES5-verified `.ipk` packages (with SHA-256 checksums) are built automatically on every push to `main` via GitHub Actions and published on the **[Releases](https://github.com/UbhiTS/lg-ha-control/releases)** page.

```bash
ares-install -d <tv-device-name> com.ubhits.hacontrol_<version>_all.ipk
ares-launch  -d <tv-device-name> com.ubhits.hacontrol
```

## Development & Packaging

### Prerequisites
- Node.js
- LG webOS TV CLI (`@webos-tools/cli`)

### Local Setup
1. Copy `app/config.example.js` to `app/config.js` (gitignored; leave `haToken` blank for clean store builds).
2. Preview locally in a desktop browser:
   ```bash
   node scripts/dev-server.js
   # Open http://127.0.0.1:8090
   ```
3. Validate pure ES5 compatibility (required for webOS 3.5 / Chromium 38 and Node 0.12 TV JS services):
   ```bash
   node scripts/check-es5.js
   ```
4. Build a clean generic LG Content Store `.ipk` (zero personal config):
   ```bash
   node scripts/build-store-ipk.js
   ```
5. Or package with your local `app/config.js` for personal TV deployment:
   ```bash
   ares-package app service -o dist
   ```

## Privacy

See [PRIVACY.md](PRIVACY.md). No analytics, tracking, or developer servers. The app only connects to the endpoints you configure: your Home Assistant URL (local or remote), an optional `go2rtc` stream URL, and, during QR sign-in, your phone talking to a pairing page served by the TV on your LAN.
