# Home Assistant for LG webOS TV (`com.ubhits.hacontrol`)

A fast, standalone, 100% generic LG webOS TV app (compatible from **webOS 3.5 / Chromium 38** through the latest webOS TVs) for controlling any Home Assistant instance with either the **D-Pad** or **LG Magic Remote Air Mouse + Scroll Wheel**.

## Screenshots

| Home Overview | Lights & Smart Plugs |
|---|---|
| ![Home Overview](store-assets/screenshot-1-home.png) | ![Lights](store-assets/screenshot-2-lights.png) |

| Thermostats | Cameras |
|---|---|
| ![Thermostats](store-assets/screenshot-3-thermostats.png) | ![Cameras](store-assets/screenshot-4-cameras.png) |

| Easy QR Code & TV OAuth2 Sign-In |
|---|
| ![Sign In](store-assets/screenshot-5-signin.png) |

## Features

- **Zero-Token OAuth2 Sign-In** (via bundled webOS JS service `com.ubhits.hacontrol.service`):
  - Automatic LAN discovery of Home Assistant (and optional `go2rtc`) servers
  - **QR Code Phone Pairing** (sign in with FaceID / Password Manager / 2FA on your phone)
  - **Direct TV Sign-In** (Home Assistant username & password + 2FA)
  - Auto-refreshing OAuth2 `refresh_token` sessions (manual Long-Lived Access Token still available under Advanced)
- **Auto-Discovered Smart Home Controls:**
  - **Home Overview** with live clock, date, weather pill, glance chips, and favorites
  - **Lights & Smart Plugs** with dimming, RGB presets, smart-plug LED-ring auto-replacement, and room filters
  - **Fans**, **Thermostats** (single & dual-setpoint Heat/Cool/Auto), **Media Players**, **Doors & Security** (garages, locks, alarm, real contact sensors), **Routines** (scenes & scripts), **Vacuum**, and live **Notifications**
  - Auto-discovers custom Material Design Icons (`@mdi/font`) from your Home Assistant Lovelace dashboards
  - Auto-hides empty sidebar categories
- **High-Performance Cameras:**
  - Continuous bounded-parallel viewport snapshot refresh with a subtle 0.5s yellow refresh flash outline
  - Sub-second fullscreen **Live SD**, **Live HD**, and **Full-Res** modes with audio + mute toggle via optional `go2rtc` (automatically falls back to Home Assistant streams/snapshots without `go2rtc`)
- **iPhone-Style Long-Press Reordering:**
  - Hold any sidebar tab or entity card to drag-and-drop or step-reorder your layout (persisted locally on the TV)

## Development & Packaging

### Prerequisites
- Node.js
- LG webOS TV CLI (`@webos-tools/cli`)

### Local Setup
1. Copy `app/config.example.js` to `app/config.js` (gitignored; leave `haToken` blank for clean store builds).
2. Validate pure ES5 compatibility (required for webOS 3.5 / Chromium 38 and Node 0.12 TV JS services):
   ```bash
   node scripts/check-es5.js
   ```
3. Package the app and bundled JS service into a `.ipk`:
   ```bash
   ares-package app service -o dist
   ```
4. Install and launch on a developer-mode TV:
   ```bash
   ares-install -d <device-name> dist/com.ubhits.hacontrol_<version>_all.ipk
   ares-launch -d <device-name> com.ubhits.hacontrol
   ```

## Privacy

See [PRIVACY.md](PRIVACY.md). All traffic stays strictly on your local network between your LG TV and your own Home Assistant server—no third-party cloud servers, analytics, or tracking.
