# LG Content Store Submission Guide (`com.ubhits.hacontrol`)

## Ready-to-Upload Artifacts
1. **Clean Store Package (`.ipk`):** `dist/store/com.ubhits.hacontrol_1.4.0_all.ipk`
   - Built via `node scripts/build-store-ipk.js` (blank `config.js`, zero personal tokens/IPs, pure ES5 verified).
2. **Store Icon (400 × 400 PNG):** `store-assets/store-icon-400x400.png`
3. **Store Background (1920 × 1080 PNG):** `store-assets/store-bg-1920x1080.png`
4. **UX Test Scenario:** `store-assets/UX_TEST_SCENARIO.md`
5. **Privacy Policy:** `PRIVACY.md` (host on GitHub / `https://ubhits.github.io/...` for a public URL)

## Step-by-Step Upload on LG Seller Lounge
1. Sign in to **https://seller.lgappstv.com** with your LG Developer / Seller account.
2. Go to **Apps → Create New App**:
   - **App ID:** `com.ubhits.hacontrol`
   - **App Title:** `Home Assistant`
   - **Category:** Lifestyle / Smart Home / Utilities
   - **Target webOS Versions:** webOS TV 3.5+ (1920×1080, pure ES5 + Node 0.12 compatible JS service)
3. **Upload Package:** Upload `dist/store/com.ubhits.hacontrol_1.4.0_all.ipk` (unsigned `.ipk` — LG signs it during publishing).
4. **Upload Visual Assets:**
   - App Icon: `store-assets/store-icon-400x400.png`
   - Background Image: `store-assets/store-bg-1920x1080.png`
   - Screenshots (2–5 × 1920×1080): Capture from your TV or local preview (`node scripts/dev-server.js` in Demo Mode at 1920×1080!) showing Home, Lights, Thermostats, Cameras, and Sign-In screen.
5. **Upload QA Documents:**
   - Download LG's latest **App Self-Checklist** directly from the Seller Lounge submission page and complete it.
   - Upload `store-assets/UX_TEST_SCENARIO.md` (or export as PDF/DOCX) as the **UX Scenario**, highlighting that **Try Demo Mode** works offline with zero server setup.
   - Enter your public **Privacy Policy URL**.
6. **Submit for QA Review:** LG QA typically reviews within 3–7 business days.
   - *Note on Title/Logo:* If LG QA requests trademark authorization for the exact name `"Home Assistant"` or official logo, you can either attach permission or switch the store title/icon to a descriptive third-party name (e.g. *"Control Center for Home Assistant"*).
