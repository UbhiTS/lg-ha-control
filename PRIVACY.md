# Privacy Policy — Home Assistant TV Controller (`com.ubhits.hacontrol`)

**Last updated:** December 15, 2026

## Data Collection
This application does **not** collect, transmit, sell, or share any personal data with the developer or any third-party servers. There is no analytics, telemetry, crash reporting, or advertising SDK in this app.

## Network Communication
The app only connects to endpoints you configure or discover yourself:
- **Your Home Assistant server** — at whatever URL you enter, which may be on your local network (LAN) or a remote address (e.g. Nabu Casa or your own reverse proxy).
- **An optional `go2rtc` server** — only if you enter its URL, for camera streaming.
- **QR code sign-in** — the TV's bundled service hosts a temporary pairing page on your LAN; your phone opens that page to sign in to your Home Assistant server and hand the session back to the TV.

No traffic is sent to the developer or any other third party.

## Local Storage on Your TV
The following preferences and credentials are stored locally in your TV's sandboxed `localStorage` and never leave your device except to authenticate directly with your own Home Assistant server:
- Your Home Assistant server URL and optional `go2rtc` URL
- Your Home Assistant OAuth2 access/refresh tokens (or optional manual access token)
- Your UI preferences (Favorites, custom card/sidebar ordering, camera display preferences)

You can clear all stored credentials at any time via **Settings → Sign Out** or **Settings → Reset Defaults**, or by uninstalling the app from your TV. You can also revoke the TV's OAuth2 session at any time from your Home Assistant user profile.

## Contact
For questions or support, please open an issue in the project repository.
