<div align="center">
  <a href="https://github.com/agnogad/tooner">
    <img src="assets/branding/tooner-banner.svg" alt="Tooner — Modern Webtoon Reader & Automatic Library Tracker" width="820" />
  </a>

  <br /><br />

  <p>
    <strong>One monorepo, two native ways to read:</strong> a standalone <strong>Pure-Go Desktop App</strong> (powered by <a href="https://github.com/egoist/mygo">MyGo</a>) and a <strong>Cross-Browser Manifest V3 Extension</strong> for Firefox &amp; Chromium — both sharing automatic library tracking, offline cover caching, and a distraction-free vertical-strip reader.
  </p>

  <p>
    <img src="https://img.shields.io/badge/Desktop%20App-MyGo%20(Pure%20Go)-111110?style=for-the-badge&logo=go&logoColor=white" alt="MyGo Desktop App" />
    <img src="https://img.shields.io/badge/Extension-Manifest%20V3-E85936?style=for-the-badge" alt="Manifest V3" />
    <img src="https://img.shields.io/badge/Firefox-109%2B-FF7139?style=for-the-badge&logo=firefox&logoColor=white" alt="Firefox 109+" />
    <img src="https://img.shields.io/badge/Chrome%20%2F%20Chromium-Compatible-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Chrome Compatible" />
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-MIT-4CC38A?style=for-the-badge" alt="MIT License" />
    </a>
  </p>

  <p>
    <a href="#two-ways-to-use-tooner">Editions</a> •
    <a href="#desktop-app-showcase">Desktop App</a> •
    <a href="#browser-extension-showcase">Browser Extension</a> •
    <a href="#supported-sites">Supported Sites</a> •
    <a href="#installation">Installation</a> •
    <a href="#keyboard-shortcuts">Shortcuts</a> •
    <a href="#architecture">Architecture</a>
  </p>
</div>

---

## Two Ways to Use Tooner

| Edition | Folder | Best For | Tech Stack |
| :--- | :--- | :--- | :--- |
| **PC Desktop App** | [`app/`](app/) | Standalone app experience — browse live catalogs, search, read full chapters, and track your library in one window | Pure Go (`CGO_ENABLED=0`) + [`github.com/egoist/mygo`](https://github.com/egoist/mygo) + local HTTP image cache |
| **Browser Extension** | [`extension/`](extension/) | Reading directly inside Firefox, Chrome, Brave, or Edge with an automatic Shadow DOM reader overlay | WebExtension Manifest V3 + Shadow DOM + `storage.local` |

---

## Desktop App Showcase (`app/`)

Built with [`github.com/egoist/mygo`](https://github.com/egoist/mygo) (`v0.10.0`), the PC desktop app compiles into a single pure-Go binary with zero `cgo` and zero Node bundler. It features a quiet warm-graphite interface (designed with the [unslop](https://github.com/heydamir/unslop) craft workflow), hardware-accelerated GPU rendering, momentum smooth scrolling, windowed reader virtualization for 150+ page chapters, and a local HTTP image proxy with downscaled JPEG cover caching.

### Live Catalog Discovery

<p align="center">
  <img src="assets/screenshots/app-discover.png" alt="Tooner Desktop App Discover catalog view displaying live scraped manhwa and webtoon covers" width="100%" />
</p>

### Desktop Library & Series Chapter Index

<table>
  <tr>
    <td width="50%" align="center">
      <img src="assets/screenshots/app-library.png" alt="Tooner Desktop App Library view with Tracked Series stats, Continue Reading desk, and unread chapter badges" />
      <br />
      <sub><strong>Desktop Library</strong> — Quiet tabular stats, Continue Reading bookmark desk, and <code>Ch. X / Y</code> unread indicators.</sub>
    </td>
    <td width="50%" align="center">
      <img src="assets/screenshots/app-detail.png" alt="Tooner Desktop App Series Detail modal showing full 183-chapter index and read checkmarks" />
      <br />
      <sub><strong>Series Detail &amp; Full Chapter Index</strong> — Complete chapter listing (all paginated &amp; RSC chapters), instant chapter filter, and read markers.</sub>
    </td>
  </tr>
</table>

---

## Browser Extension Showcase (`extension/`)

Prefer reading directly inside your browser? Install the **Manifest V3** extension from [`extension/`](extension/) to inject Tooner's isolated **Shadow DOM** reader over supported chapter pages and automatically sync read progress and cached covers into your browser library.

### Extension Library Dashboard

<p align="center">
  <img src="assets/screenshots/library.png" alt="Tooner Browser Extension Library Dashboard displaying Continue Reading spotlight, Tracked Series KPI cards, unread update badges, and cached cover artwork" width="100%" />
</p>

### Shadow DOM Reader & Live Settings Drawer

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
      <sub><strong>Reader Settings Drawer</strong> — Switch between Webtoon, Spaced, or Single Page modes, Obsidian/Slate/Paper themes, brightness, night tint, and per-host rules.</sub>
    </td>
  </tr>
</table>

---

## Features

### Shared Across Desktop App & Browser Extension
- **Three Reading Modes** — Seamless **Webtoon** vertical strip (`0px` gap), **Spaced** vertical pages with customizable gap, and **Single Page** mode with arrow-key pagination.
- **Smart Auto-Scroll (`0.5x – 6.0x`)** — Smooth `requestAnimationFrame` scrolling with adjustable speed slider and optional **Auto-Advance Next Chapter**.
- **Visual Comfort Controls** — Adjustable strip width (`420px – 1400px` or `100%`), **Obsidian / Slate / Paper** canvas tones, Brightness (`50% – 120%`), and Night Warmth tint (`0% – 40%`).
- **Automatic Progress & Latest Chapter Tracking (`Ch. X / Y`)** — Logs current series, read chapters, scroll percentage, and latest chapter count locally with zero external servers or accounts.

### Desktop App Highlights (`app/`)
- **Live Multi-Source Scraping** — Direct Go scrapers for **BaeToon** and **WebtoonClub** (including full paginated chapter lists and 100+ page chapters) plus verified WebView session extraction for **MangaFire**, **Atsumaru**, **ManhwaTop**, and **Kagane**.
- **Interactive Verification Support** — When a site requests Cloudflare/human verification, Tooner never automates or bypasses it; click **Open site window** to verify directly in a visible native window, then click **Sync session** to reuse your verified session cleanly.
- **60–144 FPS Performance** — Local `127.0.0.1` HTTP image server off the GTK main loop, `260px` resized JPEG cover thumbnails with RAM + disk cache, windowed `IntersectionObserver` reader virtualization with background Go prefetching, momentum wheel scrolling, and automatic Mesa GPU DMA-BUF detection on hybrid Linux Wayland laptops.

### Browser Extension Highlights (`extension/`)
- **Shadow DOM Isolation** — Renders inside `#tooner-shadow-host` so site stylesheets never break the reader HUD and Tooner never mutates host page styles.
- **Local JPEG Cover Caching** — Background service worker compresses covers into `storage.local` for instant offline rendering.
- **Smart Page Guard** — Separates active chapter views from homepages, catalogs, and series info pages so the reader never hijacks non-chapter URLs.

---

## Supported Sites

| Platform | Desktop App (`app/`) | Browser Extension (`extension/`) | Full Chapter List | Notes |
| :--- | :---: | :---: | :---: | :--- |
| **BaeToon** (`baetoon.com`) | Direct Go Scraper | Dedicated Adapter | Yes | Full Next.js RSC chapter & panel extraction |
| **WebtoonClub** (`webtoonclub.com`) | Direct Go Scraper | Dedicated Adapter | Yes | Full `/api/comics/<id>/chapters` & ordered RSC pages |
| **MangaFire** (`mangafire.to`) | Verified WebView Session | Dedicated Adapter | Yes | Multi-page chapter index + full `/api/chapters/<id>` pages |
| **Atsumaru** (`atsu.moe`) | Verified WebView Session | Dedicated Adapter | Yes | SPA route listener + paginated chapters & pages API |
| **ManhwaTop** (`manhwatop.com`) | Verified WebView Session | Dedicated Adapter | Yes | Madara `ajax/chapters/` full list + chapter page guard |
| **Kagane** (`kagane.moe`) | Verified WebView Session | Dedicated Adapter | Yes | SPA + `<canvas>` / `blob:` page extraction |
| **Universal Webtoon / Manga Sites** | — | Heuristic Adapter | — | Opt-in manual toggle via extension popup on any site |

---

## Installation

### Option A — PC Desktop App (`app/`, Go 1.27+)

1. Clone the repository:
   ```bash
   git clone https://github.com/agnogad/tooner.git
   cd tooner/app
   ```
2. Run directly (on Linux, GTK 3 + WebKitGTK 4.1 + `glib-networking` are required; NixOS users can use the included `shell.nix`):
   ```bash
   # NixOS (auto-configures WebKitGTK 4.1, TLS modules & Mesa GPU acceleration)
   nix-shell --run "go run ."

   # Standard Linux / macOS / Windows
   go run .
   ```
3. Build a standalone pure-Go binary:
   ```bash
   go build -o tooner .
   ```

### Option B — Browser Extension (`extension/`, Firefox 109+)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/agnogad/tooner.git
   ```
2. Open `about:debugging#/runtime/this-firefox` in Firefox.
3. Click **Load Temporary Add-on…** and select `extension/manifest.json` (or `extension/manifest.firefox.json`).
4. *(Optional)* Pin the **Tooner** toolbar icon for quick access to **Library**, site toggles, and **Reader Settings**.

### Option C — Browser Extension (`extension/`, Chrome / Chromium / Brave / Edge)

1. Clone or download this repository:
   ```bash
   git clone https://github.com/agnogad/tooner.git
   ```
2. Open `chrome://extensions` and enable **Developer mode** (top-right toggle).
3. Click **Load unpacked** and select the `extension/` folder.
   > **Note:** `extension/manifest.json` includes both `"service_worker"` and `"scripts"` for cross-browser compatibility. If targeting a strict Chrome Web Store packaging workflow without SVG icons, copy `extension/manifest.chrome.json` over `extension/manifest.json`.

---

## Keyboard Shortcuts

### Reader (Desktop App & Browser Extension)

| Key | Action |
| :--- | :--- |
| `Space` | Play / Pause Auto-Scroll |
| `←` / `→` | Previous / Next Chapter *(or Previous / Next Page in Single mode)* |
| `+` / `=` / `-` | Increase / Decrease Strip Width (`±60px`) |
| `H` | Toggle Floating Reader Controls |
| `F` | Toggle Browser Fullscreen *(Extension)* |
| `Esc` | Close Display Drawer *(or exit Reader)* |

### Library & Discover

| Key | Action |
| :--- | :--- |
| `/` | Focus Search input |
| `Esc` | Close Series Detail or Settings modal |

---

## Architecture

```text
tooner/
├── app/                                # Pure-Go PC Desktop App (github.com/egoist/mygo)
│   ├── go.mod / go.sum                 # Go 1.27+ module dependencies
│   ├── main.go                         # MyGo window, embedded frontend & local HTTP image proxy
│   ├── dpi_linux.go / dpi_other.go     # Wayland/Niri DPI guard & Mesa GPU DMA-BUF auto-config
│   ├── shell.nix                       # NixOS WebKitGTK 4.1, TLS & Mesa OpenGL runtime shell
│   ├── frontend/                       # Embedded warm-graphite Desktop UI & Fullscreen Reader
│   └── internal/
│       ├── api/api.go                  # Bound MyGo RPC service (ToonerAPI)
│       ├── imgproxy/proxy.go           # Local 127.0.0.1 HTTP image server, JPEG resizer & prefetch
│       ├── models/models.go            # Shared series, chapter, library & reader settings types
│       ├── scraper/                    # Live scrapers (BaeToon, WebtoonClub, ManhwaTop, Atsu, MangaFire, Kagane)
│       ├── storage/store.go            # Atomic JSON persistence for library, settings & cookies
│       └── webviewsession/             # Verified WebView session manager & SPA DOM extractors
├── extension/                          # Cross-Browser WebExtension (MV3)
│   ├── manifest.json                   # Unified MV3 manifest (Chrome + Firefox)
│   ├── manifest.chrome.json            # Chrome-only MV3 manifest variant
│   ├── manifest.firefox.json           # Firefox-only MV3 manifest variant
│   ├── assets/icons/icon.svg           # Extension icon
│   └── src/
│       ├── background/service-worker.js
│       ├── content/content-bundle.js
│       ├── reader/reader.css
│       ├── library/library.{html,css,js}
│       ├── popup/popup.{html,css,js}
│       └── shared/{browser-api,storage}.js
└── assets/
    ├── branding/tooner-banner.svg      # README hero banner
    └── screenshots/                    # Live Desktop App & Browser Extension screenshots
```

---

## Contributing & License

Pull requests, new site scrapers/adapters, and bug reports are always welcome.

1. Fork the repository and create your branch (`git checkout -b feat/your-source`).
2. Keep desktop scrapers modular under `app/internal/scraper/` and extension styles strictly scoped inside `extension/src/reader/reader.css` (Shadow DOM).
3. Run `cd app && go test ./...` and open a Pull Request describing your change.

Distributed under the **MIT License**. See [`LICENSE`](LICENSE) for more information.
