<div align="center">
  <a href="https://github.com/agnogad/tooner">
    <img src="assets/branding/tooner-banner.svg" alt="Tooner — Modern Webtoon Reader & Automatic Library Tracker" width="820" />
  </a>

  <br /><br />

  <p>
    <strong>Distraction-free Shadow DOM webtoon reader, smart auto-scroll controller, and automatic offline-cached library tracker for Firefox and Chromium browsers.</strong>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Manifest-V3-FF5C35?style=for-the-badge" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Firefox-109%2B-FF7139?style=for-the-badge&logo=firefox&logoColor=white" alt="Firefox 109+" />
    <img src="https://img.shields.io/badge/Chrome%20%2F%20Chromium-Compatible-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome Compatible" />
    <img src="https://img.shields.io/badge/Build-Zero%20Bundler-10B981?style=for-the-badge" alt="Zero Bundler" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-A855F7?style=for-the-badge" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#showcase">Showcase</a> •
    <a href="#features">Features</a> •
    <a href="#supported-sites">Supported Sites</a> •
    <a href="#installation">Installation</a> •
    <a href="#keyboard-shortcuts">Shortcuts</a> •
    <a href="#architecture">Architecture</a>
  </p>
</div>

---

## Why Tooner?

Most webtoon and manga sites wrap chapters in cluttered sidebars, heavy overlays, and inconsistent pagination. **Tooner** injects a self-contained **Shadow DOM** reading canvas right on top of supported chapter pages—preserving clean CSS isolation, remembering your exact scroll position, and quietly syncing titles, covers, read chapters, and **latest chapter numbers (`Ch. X/Y`)** into your local Library dashboard with zero external servers or accounts.

---

## Showcase

### Library Dashboard — *Continue Reading, Unread Badges & Offline-Cached Covers*

<p align="center">
  <img src="assets/screenshots/library.png" alt="Tooner Library Dashboard displaying Continue Reading spotlight, Tracked Series KPI cards, unread update badges, and cached cover artwork" width="100%" />
</p>

### Distraction-Free Reader & Live Settings Drawer

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/reader.png" alt="Tooner Shadow DOM Webtoon Reader with floating top HUD and auto-scroll pill" />
      <br />
      <sub><strong>Shadow DOM Reader</strong> — Auto-hiding top/bottom HUD, live scroll scrubber, variable-speed Auto-Scroll (<code>0.5x–6.0x</code>), and custom page width.</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/reader-settings.png" alt="Tooner Reader Settings drawer with reading modes, themes, brightness, warmth, and site toggles" />
      <br />
      <sub><strong>Reader Settings Drawer</strong> — Switch between Webtoon, Spaced, or Single Page modes, Obsidian/Slate/Paper themes, brightness, night tint, and per-host auto-open rules.</sub>
    </td>
  </tr>
</table>

---

## Features

### Immersion-First Reader
- **Shadow DOM Isolation** — Renders inside `#tooner-shadow-host` so site stylesheets never break the reader HUD, and Tooner never mutates host page styling.
- **Three Reading Modes** — Seamless **Webtoon** vertical strip (`0px` gap), **Spaced** vertical pages with customizable gap, and **Single Page** mode with arrow-key pagination.
- **Smart Auto-Scroll (`0.5x – 6.0x`)** — Smooth `requestAnimationFrame` scrolling with adjustable speed slider and optional **Auto-Advance Next Chapter** when reaching the bottom.
- **Visual Comfort Controls** — Adjustable reader width (`420px – 1400px` or `100%`), **Obsidian / Slate / Paper** themes, Brightness (`50% – 120%`), and Warmth / Night Tint overlay (`0% – 40%`).
- **Auto-Hiding Floating HUD** — Top chapter navigation bar + bottom progress scrubber fade out automatically while reading and reveal cleanly on hover or key press.

### Automatic Library & Progress Tracking
- **Zero-Click Chapter Tracking** — Automatically logs current series metadata, read chapters, scroll percentage, and site origin the moment a chapter loads.
- **Latest Chapter Awareness (`Ch. X / Y`)** — Extracts the latest available chapter count on supported platforms, highlights **Behind Latest** counts, and surfaces `+N` unread badges on cover cards.
- **Local JPEG Cover Caching** — Background service worker fetches and compresses series covers (`OffscreenCanvas` -> compact JPEG data URLs) into `storage.local` for instant offline rendering with zero repeat network requests.
- **Smart Page Guard** — Distinguishes active chapter views from homepages, browse catalogs, and series info/detail pages so the reader never hijacks non-chapter URLs.
- **Library Management** — Search (`/`), filter by reading status (*Reading*, *Completed*, *Plan to Read*, *Paused*) or unread updates, sort by *Recently Read* or title, and **Export / Import** full JSON backups.

---

## Supported Sites

| Platform | Site Adapter | Auto-Open Reader | Series & Cover Extraction | Latest Chapter (`X/Y`) | Notes |
| :--- | :---: | :---: | :---: | :---: | :--- |
| **MangaFire** (`mangafire.to`) | Dedicated | Yes | Yes | Yes | Full chapter list & reader DOM extraction |
| **Atsumaru** (`atsu.moe`) | Dedicated | Yes | Yes | Yes | SPA route listener + API/DOM cover fallback |
| **Kagane** (`kagane.moe`) | Dedicated | Yes | Yes | Yes | SPA-aware panel loader & full image sync |
| **WebtoonClub** (`webtoonclub.com`) | Dedicated | Yes | Yes | Yes | Chapter-only guard (skips `/webtoon/<slug>` overview) |
| **ManhwaTop** (`manhwatop.com`) | Dedicated | Yes | Yes | Yes | Dedicated chapter selector (skips home/info pages) |
| **BaeToon** (`baetoon.com`) | Dedicated | Yes | Yes | Yes | Fast `/chapter-detail/*` detection & panel loader |
| **Universal Webtoon / Manga Sites** | Heuristic | Opt-in / Manual | Best-effort | — | Toggle via popup/settings on any compatible site |

---

## Installation

Tooner is built with vanilla ES modules and WebExtension **Manifest V3**—no Node build step required.

### Option A — Firefox (109+)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/agnogad/tooner.git
   ```
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and select `manifest.json` (or `manifest.firefox.json`) inside the `tooner` folder.
4. *(Optional)* Pin the **Tooner** toolbar icon to access **Library**, quick site toggles, and **Reader Settings**.

### Option B — Chrome / Chromium / Brave / Edge

1. Clone or download this repository:
   ```bash
   git clone https://github.com/agnogad/tooner.git
   ```
2. Open `chrome://extensions` and enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `tooner` folder.
   > **Note:** The default `manifest.json` includes both `"service_worker"` and `"scripts"` for cross-browser compatibility. If targeting a strict Chrome Web Store packaging workflow without SVG icons, copy `manifest.chrome.json` over `manifest.json`.

---

## Keyboard Shortcuts

### Reader (`Shadow DOM Overlay`)

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause Auto-Scroll |
| `←` / `→` | Previous / Next Chapter *(or Previous / Next Page in Single mode)* |
| `+` / `=` / `-` | Increase / Decrease Reader Width (`±60px`) |
| `H` | Toggle Floating HUD visibility |
| `F` | Toggle Browser Fullscreen |
| `Esc` | Close Settings Drawer *(or exit Reader back to site)* |

### Library Dashboard (`library.html`)

| Key | Action |
| :--- | :--- |
| `/` | Focus Series Search input |
| `Esc` | Close Series Detail or Settings modal |

---

## Architecture

```text
tooner/
├── manifest.json                 # Unified MV3 manifest (Chrome + Firefox)
├── manifest.chrome.json          # Chrome-only MV3 manifest variant
├── manifest.firefox.json         # Firefox-only MV3 manifest variant
├── assets/
│   ├── branding/
│   │   └── tooner-banner.svg     # README hero banner
│   ├── icons/
│   │   └── icon.svg              # Extension icon
│   └── screenshots/              # Live Firefox & Chromium captures
└── src/
    ├── background/
    │   └── service-worker.js     # Tab messaging, SPA URL updates & JPEG cover cache pipeline
    ├── content/
    │   └── content-bundle.js     # Site adapters, page guards & Shadow DOM reader engine
    ├── reader/
    │   └── reader.css            # Scoped reader HUD, theme tokens & drawer styles
    ├── library/
    │   ├── library.html          # Full-page Library & Continue Reading dashboard
    │   ├── library.css           # Dashboard layout & card design system
    │   └── library.js            # Filtering, unread calculation, detail modal & JSON backup
    ├── popup/
    │   ├── popup.html / .css / .js  # Toolbar quick actions, per-site toggle & recent series
    └── shared/
        ├── browser-api.js        # Unified chrome.* / browser.* Promise wrapper
        └── storage.js            # Persistent settings, series upsert & progress helpers
```

---

## Contributing & License

Pull requests, new site adapters, and bug reports are always welcome!

1. Fork the repository and create your branch (`git checkout -b feat/your-adapter`).
2. Keep reader DOM styles strictly scoped inside `src/reader/reader.css` (Shadow DOM) and ensure homepage/series-info URLs are excluded by site adapters.
3. Open a Pull Request describing the target site or improvement.

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.
