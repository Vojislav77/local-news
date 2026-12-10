<p align="center">
  <img src="public/assets/icon-128.png" width="96" height="96" alt="Local News logo">
</p>

<h1 align="center">Local News</h1>

<p align="center">
  <strong>A calm, private, zero-dependency personal news reader with a Windows 11-inspired interface.</strong>
</p>

<p align="center">
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-0f6cbd.svg" alt="MIT License"></a>
  <img src="https://img.shields.io/badge/node-%3E%3D18.17-339933.svg" alt="Node.js 18.17+">
  <img src="https://img.shields.io/badge/dependencies-0-blue.svg" alt="Zero Dependencies">
  <img src="https://img.shields.io/badge/PWA-installable-ffb900.svg" alt="Installable PWA">
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="Local News light theme screenshot" width="100%">
</p>

<details>
  <summary>View Dark Theme &amp; Serbian Latin (SR) screenshot</summary>
  <p align="center">
    <img src="docs/screenshot-dark.png" alt="Local News dark theme and Serbian Latin screenshot" width="100%">
  </p>
</details>

---

## About

**Local News** gathers stories from the websites and feeds you already trust into one clean, distraction-free newsroom. It runs with **zero npm dependencies** on Node.js, stores your data locally in a single readable JSON file, and has no accounts, no cloud sync, and no tracking.

## Features

- **Smart feed & page ingestion**: Reads RSS 2.0, Atom, and RDF feeds; auto-discovers `<link rel="alternate">` and common feed paths (`/feed`, `/rss`, `/rss.xml`, `/atom.xml`); falls back to HTML + JSON-LD article extraction when a site has no feed.
- **Balanced provider mixing**: Displays **15 stories** on the start page, mixed **3 per source** so no single busy publisher drowns out smaller sites (with a one-click toggle to **Newest first**).
- **Unread tracking & PWA badging**: Tracks newly discovered stories with a **New** badge (including middle-click read tracking and **Mark all read**), shows live unread counts on the **pinned taskbar icon** (via the Web App Badging API when installed as a PWA) and on the **browser tab favicon**.
- **Search, filters & bookmarks**: Instant headline search, **All / Unread / Saved** filter tabs, and one-click story bookmarking.
- **Themes, languages & layout density**: **Light / Dark** theme switcher (defaults to Light), **English / Serbian Latin (`EN` / `SR`)** interface toggle (defaults to English), and **Card grid / Compact list** views.
- **Source organization & portability**: Rename sources, add custom categories/tags, refresh individual sources, and **Import / Export** your source list as **OPML** or **JSON**.
- **Efficient & respectful fetching**: Reuses discovered feed URLs, supports conditional HTTP caching (`ETag` / `If-Modified-Since` → `304 Not Modified`), strips tracking parameters (`utm_*`, `fbclid`, etc.), and enforces a fair per-source article cap.

## Requirements

- [Node.js](https://nodejs.org/) **18.17 or newer**
- No `npm install` required — zero third-party runtime dependencies.

## Quick Start

```bash
git clone https://github.com/<your-username>/local-news.git
cd local-news
npm start
```

Open **http://127.0.0.1:4317** in your browser (or run `npm run start:open` to open it automatically).

To use a custom port:

```bash
# PowerShell
$env:PORT = 4400; npm start

# Bash / macOS / Linux
PORT=4400 npm start
```

## Install as a Desktop Web App (PWA)

1. Start the app (locally with `npm start`, or hosted on a Node.js server such as Render, Railway, or Fly.io).
2. Open the app URL in **Microsoft Edge** or **Google Chrome**.
3. Click the **Install Local News** icon in the browser's address bar.
4. Pin it to your **taskbar** to see live unread story counts on the app icon.

> **Note about GitHub Pages & Free Cloud Hosts:** GitHub Pages only hosts static files and cannot run `server.js` (which fetches RSS feeds and stores `data/store.json`). To install Local News from a public URL, deploy this repository to a Node.js host (e.g., Render, Railway, Fly.io, or a VPS), or run `npm start` locally and install the PWA from `http://127.0.0.1:4317`. On free tiers with ephemeral disks (such as Render Free), Local News automatically backs up your sources and saved bookmarks in your browser's `localStorage` and restores them whenever the server wakes up empty after a sleep or redeploy.

## Scripts

| Command | Description |
| --- | --- |
| `npm start` | Starts the HTTP server on `127.0.0.1:4317` (or `$PORT`). |
| `npm run start:open` | Starts the server and opens it in your default browser. |
| `npm run dev` | Starts the server in watch mode (`node --watch`). |
| `npm test` | Runs the Node.js unit and API test suite. |
| `npm run icons` | Regenerates transparent PNG and ICO assets (requires Python + Pillow). |

## Project Structure

```text
local-news/
├── server.js              HTTP server, JSON API, and static file hosting
├── package.json           Project metadata and npm scripts
├── LICENSE                MIT License
├── README.md              Documentation
├── docs/
│   ├── screenshot.png     App screenshot (Light theme)
│   └── screenshot-dark.png App screenshot (Dark theme & Serbian Latin)
├── data/
│   └── .gitkeep           Local runtime data directory (store.json is gitignored)
├── lib/
│   ├── news.js            Feed discovery, probing, conditional fetch, and HTML fallback
│   ├── feed-parser.js     Dependency-free RSS 2.0, Atom, and RDF parser
│   ├── html-parser.js     HTML & JSON-LD article extractor
│   ├── store.js           Atomic JSON store, bookmarks, OPML/JSON import & export
│   ├── refresh.js         Concurrent refresh queue
│   └── util.js            URL normalization, tracking stripper, date & text helpers
├── public/
│   ├── index.html         App shell and SVG symbols
│   ├── styles.css         Windows 11-inspired light & dark themes
│   ├── i18n.js            English & Serbian Latin translations
│   ├── app.js             UI, balanced mixing, search, filters, and PWA badging
│   ├── sw.js              Service Worker for PWA installability & app badging
│   ├── site.webmanifest   Web App Manifest
│   ├── favicon.svg        Transparent SVG icon
│   ├── favicon.ico        Transparent multi-size ICO
│   └── assets/            PNG icons & Windows tile assets
├── test/                  Node test suite and HTML/XML fixtures
└── tools/
    └── make-icons.py      Pure-Pillow transparent icon generator
```

## Privacy

Local News binds to `127.0.0.1` by default and only makes outbound requests to the news sources you add. Article images are loaded directly by your browser with `referrerpolicy="no-referrer"`.

## License

This project is licensed under the [MIT License](LICENSE).
