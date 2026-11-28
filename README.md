# Tooner — Modern Webtoon Reader & Automatic Library Tracker

A Manifest V3 browser extension for **Firefox** and **Chrome** (Chromium) that replaces cluttered manga/webtoon site interfaces with a distraction-free Shadow DOM reader and automatically tracks everything you read into a local library dashboard.

## Supported Sites

Dedicated site adapters + universal heuristic detection for any webtoon/manga site:

- **mangafire.to** (`MangaFireAdapter`)
- **atsu.moe** (`AtsumaruAdapter`)
- **kagane.moe** (`KaganeAdapter`)
- **webtoonclub.com** (`WebtoonClubAdapter`)
- **manhwatop.com** (`ManhwaTopAdapter`)
- **baetoon.com** (`BaeToonAdapter`)
- **Universal Adapter** — detects chapter reader pages on other sites while ignoring home, browse, and series info pages.

## Features

- **Isolated Shadow DOM Reader**: Clean reading canvas with floating glass capsule top bar, interactive progress scrubber, and auto-hiding controls.
- **Auto-Scroll**: Smooth `requestAnimationFrame` scrolling (`0.5x – 6.0x`), `Space` to play/pause, automatic pause on manual wheel, and optional **Auto-Advance Next Chapter**.
- **Display & Sizing Controls**: Adjustable page width (`420px – 1400px` or `100%`), reading modes (`Webtoon`, `Spaced` with configurable gap, `Single`), themes (`Obsidian`, `Slate`, `Paper`), brightness, and warmth/night tint.
- **Resume Reading**: Prompts to jump back to your last saved scroll percentage when reopening a partially read chapter.
- **Automatic Library & Local Cover Cache**:
  - Tracks current and latest chapter (`Ch. 3/129`), unread `+N` badges, reading status, notes, and chapter history.
  - Compresses and caches series cover thumbnails locally in `storage.local` (`OffscreenCanvas` / `data:image/jpeg`) so the library loads instantaneously without extra requests.
  - Supports JSON library export and import.

## Installation

### Firefox (Default `manifest.json`)
1. Open `about:debugging#/runtime/this-firefox`.
2. Click **Load Temporary Add-on...** and select `manifest.json` from the repository root (or `manifest.firefox.json`).
3. In `about:addons` → **Tooner** → **Permissions**, enable **Access your data for all websites** so auto-reader and tracking work across all supported sites.

### Chrome / Edge / Brave
1. Copy `manifest.chrome.json` over `manifest.json` (in a separate copy or locally before loading):
   ```bash
   cp manifest.chrome.json manifest.json
   ```
2. Open `chrome://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and select the project directory.

## Keyboard Shortcuts (Reader)

- `Space` — Play / Pause auto-scroll
- `←` / `→` — Previous / Next chapter (or page in Single mode)
- `H` — Toggle HUD visibility
- `F` — Toggle fullscreen
- `+` / `-` — Increase / decrease page width
- `Esc` — Exit reader back to original site (keeps floating launcher pill)

## Keyboard Shortcuts (Library)

- `/` — Focus search bar
- `Esc` — Close open modal

## License

[MIT](LICENSE)
