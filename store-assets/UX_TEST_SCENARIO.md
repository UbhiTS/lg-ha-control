# UX Test Scenario — Home Assistant (`com.ubhits.hacontrol`)

## 1. App Overview
**Home Assistant** (`com.ubhits.hacontrol`) is a standalone LG webOS TV controller for local Home Assistant smart-home servers. It supports full D-Pad navigation, LG Magic Remote Air Mouse + scroll wheel, OAuth2 QR-code/on-TV authentication, and a built-in **Demo Mode** so QA testers can evaluate every screen without a live Home Assistant server.

## 2. Quick QA Walkthrough (No Server Required — Demo Mode)
1. **Launch App:** App opens directly to the **Settings / Sign In** screen.
2. **Enter Demo Mode:** Focus and press **OK** on **Try Demo Mode** (top discovery bar).
   - App connects to the offline interactive simulator and navigates to **Home**.
3. **Home Overview:**
   - Displays live clock, date, weather pill (`72° · Sunny`), 4 glance summary chips (Lights, Climate, Fans, Notifications), favorite lights, thermostats, and cameras.
   - Click any glance chip to jump directly to that category.
4. **Lights & Fans:**
   - Click any light/fan tile to toggle ON/OFF (live state & glow update).
   - Click **Adjust** / **Speed** to open the Brightness/Color/Speed modal; press **BACK** or **Close** to dismiss.
   - Click **★** to add/remove Favorites.
5. **Thermostats:**
   - Press **−** / **+** to adjust target temperature; select **Off / Heat / Cool / Heat-Cool** mode buttons.
6. **Cameras:**
   - Grid displays continuously refreshing camera previews with a brief yellow refresh indicator.
   - Select any camera card to open the fullscreen viewer (`Prev`, `Next`, `Live SD`, `Live HD`, `Full-Res`, `Mute`, `Refresh`, `Close`). Press **BACK** to return to the grid.
7. **Media, Doors & Security, Routines, Vacuum, Notifications:**
   - Test Play/Pause, Volume, Mute on Media cards.
   - Test Garage Open/Close, Lock/Unlock, Alarm Arm/Disarm, and Door/Window sensor views.
   - Run Scenes/Scripts in Routines; Start/Pause/Dock in Vacuum; Dismiss notifications in Notifications.
8. **iPhone-Style Long-Press Reordering:**
   - Hold **OK** (or hold Magic Remote click) for ~0.5s on any sidebar menu item or entity card to enter Reorder Mode.
   - Drag with Magic Remote or use **◀ / Move → Place Here / ▶** controls; press **Done** or **BACK** to exit Reorder Mode.
9. **Exit Demo Mode & Test Sign-In Screen:**
   - Click **Exit Demo** (top-right) to return to the Sign-In screen.
   - Verify **Scan Network** (LAN auto-discovery), **Option 1: QR Code Phone Pairing**, and **Option 2: Sign In on TV** (Username/Password + 2FA) on-screen keyboard works cleanly without dismissing.
10. **Network Disconnect Handling:**
    - Disconnect Ethernet/Wi-Fi while connected (or on Sign-In): verify the red **Network disconnected** banner appears and clears automatically when network is restored.
11. **App Exit Flow:**
    - Press **BACK** from any content view → focus returns to the left sidebar.
    - Press **BACK** again from the sidebar → **Exit Home Assistant?** confirmation dialog appears (**Stay** / **Exit App**).
    - Select **Exit App** to exit cleanly to webOS Home.

## 3. Remote Control Key Mapping
| Remote Key | Behavior |
|---|---|
| **▲ ▼ ◀ ▶ (D-Pad)** | Spatial navigation across sidebar, filters, cards, modals, and inputs |
| **OK / Enter (Short Press)** | Activate focused button, toggle entity, open modal, or focus input |
| **OK / Enter (Long Press 0.55s)** | Enter Reorder Mode on focused sidebar tab or reorderable card |
| **BACK** | Close fullscreen camera / detail modal / exit modal / reorder mode → focus sidebar → open Exit confirmation dialog |
| **Magic Remote Pointer & Wheel** | Hover highlight (full-card highlight, isolated sub-buttons), click, drag-to-reorder, wheel scroll |
| **Red / Green / Yellow / Blue** | Quick jump to Lights / Thermostats / Cameras / Notifications |
