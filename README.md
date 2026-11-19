# Video Quality Controller

A browser extension scaffold for unified video quality control across
**YouTube**, **Facebook**, and **X (Twitter)**.

> **Development status: scaffold only (v0.1.0).**
> The quality engine, fallback logic, and platform adapters are **not
> implemented**. The extension currently loads, shows a status popup, seeds
> default settings, and does nothing else. It does not change video quality on
> any website.

## Why

Each platform keeps its own quality picker and often ignores a user's preferred
level on the next video. The long-term goal is one consistent, privacy-first
experience:

- choose a default quality for all supported platforms;
- detect the quality levels a video actually offers;
- apply the preferred level automatically;
- fall back deterministically when that level is unavailable;
- with **Data Saver** on, choose the nearest lower quality;
- with **Data Saver** off, choose the nearest higher quality;
- respect a manual change made by the user for the current video;
- resume automatic control when a new video starts.

These behaviours are the project roadmap. None of them run yet.

## Technology

| Area | Choice |
| --- | --- |
| Markup / styling | HTML5, CSS3 |
| Logic | Vanilla JavaScript (ES modules) |
| Extension platform | Chrome Extensions **Manifest V3** |
| Persistence | `chrome.storage.local` |
| Tooling | None — no Node.js, npm, bundler, or framework |
| Targets | Chrome and Microsoft Edge (Chromium) |

No external libraries, no backend, no analytics, no tracking, no remote code.
The only declared permission is `storage`; there are no host permissions and
no content scripts yet.

## File structure

```text
video_quality_controller/
│
├── manifest.json              # MV3 manifest (storage permission only)
├── README.md
├── .gitignore
│
├── popup/
│   ├── popup.html             # Extension popup markup
│   ├── popup.css              # Popup styling (light/dark aware)
│   └── popup.js               # Version, worker, storage status
│
├── background/
│   └── service-worker.js      # Loads, seeds defaults, answers a ping
│
├── core/
│   ├── quality-engine.js      # Planned: per-video quality decision
│   ├── fallback-engine.js     # Planned: nearest-level resolution
│   ├── settings-manager.js    # Planned: settings read/write/validation
│   └── manual-override.js     # Planned: per-video manual override
│
├── platforms/
│   ├── youtube/adapter.js     # Planned: YouTube integration
│   ├── facebook/adapter.js    # Planned: Facebook integration
│   └── x/adapter.js           # Planned: X integration
│
├── shared/
│   ├── constants.js           # Platform IDs, storage keys, defaults
│   └── utils.js               # Small pure helpers
│
├── assets/
│   └── icons/
│       └── README.md          # Icon requirements (no icons yet)
│
└── tests/
    └── manual-test-plan.md    # Initial manual verification plan
```

`core/*` and `platforms/*` currently contain documentation-only modules. They
are not referenced by the manifest and are never injected into pages.

## Load the extension manually

### Chrome

1. Open `chrome://extensions`.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked**.
4. Select the project folder:
   `C:\dev\projects\video_quality_controller`
   (the folder that contains `manifest.json`, not its parent).
5. The card should appear without errors and the toolbar icon should open the
   status popup.

### Microsoft Edge

1. Open `edge://extensions`.
2. Enable **Developer mode** (left sidebar).
3. Click **Load unpacked**.
4. Select the same folder, `C:\dev\projects\video_quality_controller`.
5. Confirm the extension card shows no errors and the popup opens.

### After changing files

- Popup changes: close and reopen the popup.
- Service worker changes: click the reload button on the extension card.
- Manifest changes: reload the extension from the extensions page.

## What works today

- Manifest V3 loads cleanly in Chrome and Edge.
- Popup displays the name, version, and live status of the service worker and
  settings storage.
- Service worker logs on install/startup, seeds the default settings object
  once, and responds to a ping.
- Planned platforms are listed in the popup as informational chips only.

## What does not work yet

- No video quality detection or selection.
- No fallback or Data Saver behaviour.
- No manual-override detection.
- No content scripts, host permissions, or site injection.
- No options page, no icons, no store package.
- The popup intentionally contains no quality controls.

## Privacy

- Only the `storage` permission is requested.
- No page content is read; the extension does not run on any website.
- No network requests, telemetry, or third-party services.
- Settings stay in the browser's local extension storage.

## Roadmap

1. Settings schema validation and an options UI.
2. Platform detection with narrowly scoped host permissions.
3. One adapter per platform behind a shared contract.
4. Quality engine plus deterministic fallback engine.
5. Manual override handling and per-video session reset.
6. Automated tests and store packaging.

## License

Not specified yet.
