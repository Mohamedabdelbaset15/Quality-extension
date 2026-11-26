# Video Quality Controller

A browser extension for unified video quality control across **YouTube**,
**Facebook**, and **X (Twitter)**.

> **Development status: v0.2.1 — quality engine hardened.**
> The quality selection and fallback logic is implemented as pure JavaScript and
> covered by browser tests. Platform integration is **not** implemented, so the
> extension still does not change video quality on any website.
>
> `manifest.json` and `EXTENSION_VERSION` now report `0.2.1`, matching this
> release.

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

The selection, fallback, and pure manual-override logic exist now. Platform
detection, injection, player control, settings UI, and manual-override
integration do not.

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
│   ├── quality-engine.js      # Implemented: selection entry point
│   ├── fallback-engine.js     # Implemented: normalise + fallback policy
│   ├── settings-manager.js    # Planned: settings read/write/validation
│   └── manual-override.js     # Implemented: pure per-video override logic
│
├── platforms/
│   ├── youtube/adapter.js     # Planned: YouTube integration
│   ├── facebook/adapter.js    # Planned: Facebook integration
│   └── x/adapter.js           # Planned: X integration
│
├── shared/
│   ├── constants.js           # Platform IDs, storage keys, defaults
│   └── utils.js               # Small pure helpers (height parsing)
│
├── assets/
│   └── icons/
│       └── README.md          # Icon requirements (no icons yet)
│
└── tests/
    ├── manual-test-plan.md    # Manual verification plan
    ├── manual-override.test.js   # Manual override test cases
    ├── quality-engine.test.html  # Browser test runner UI
    └── quality-engine.test.js    # Engine + override test runner
```

`core/settings-manager.js` and all platform adapters are JavaScript scaffold
modules. `core/manual-override.js` is a pure-logic module with no runtime
integration yet. Nothing is referenced by the manifest and nothing is injected
into pages.

## Quality engine (v0.2.1)

`core/quality-engine.js` exposes one function:

```js
import { selectQuality } from './core/quality-engine.js';

const decision = selectQuality({
  requestedHeight: 360,
  availableQualities: [
    { height: 240, label: '240p', id: 'small' },
    { height: 480, label: '480p', id: 'medium' },
  ],
  dataSaverEnabled: true,
});
```

The engine is pure logic: no DOM, no storage, no network, and no platform
selectors. A future adapter can call
`applyQuality(decision.selectedQuality.id)` without changing the engine.

### Accepted input

`requestedHeight`:

- positive integer: `360`
- numeric string: `"360"`
- quality label: `"360p"`, `"1080P"`, `"720p60"`
- Auto: `"auto"` in any case, `null`, or omitted

Values such as `0`, `-360`, `"abc"`, `360.5`, `NaN`, `""`, `{}`, and booleans
are rejected.

`availableQualities` may mix:

- numbers: `[240, 480]`
- strings: `["240p", "480p"]`
- objects: `[{ height: 240, label: "240p", id: "small" }]`
- any combination of the above

Objects keep their original `label` and `id`; numbers and strings get a
canonical label (`240` → `"240p"`) and `id: null`.

### Result shape

```json
{
  "status": "selected",
  "requestedHeight": 360,
  "selectedHeight": 240,
  "selectedQuality": { "height": 240, "label": "240p", "id": "small" },
  "strategy": "nearest-lower",
  "usedFallback": true,
  "dataSaverEnabled": true,
  "availableQualities": [
    { "height": 240, "label": "240p", "id": "small" },
    { "height": 480, "label": "480p", "id": "medium" }
  ],
  "reason": null
}
```

`selectedQuality` is always an entry from the normalised available list — the
engine never returns a height that the platform did not offer.

### Status values

| Status | Meaning |
| --- | --- |
| `selected` | A level was chosen (exact or fallback). |
| `auto` | No fixed height imposed; the platform decides. |
| `no-available-quality` | The list contained no valid positive height. |
| `invalid-request` | `requestedHeight` or the options argument is invalid. |

### Strategy values

| Strategy | When it is used |
| --- | --- |
| `exact` | The requested height is available. |
| `nearest-lower` | Data Saver ON and a lower level exists. |
| `nearest-higher` | Data Saver OFF and a higher level exists. |
| `lowest-available` | Data Saver ON and no lower level exists. |
| `highest-available` | Data Saver OFF and no higher level exists. |
| `platform-auto` | Auto mode. |
| `no-available-quality` | No valid level was provided. |
| `invalid-request` | The request was invalid. |

### Data Saver and fallback policy

The requested quality always wins when it is available, regardless of Data
Saver.

**Data Saver ON** (prefer lower when the requested quality is unavailable):

1. Nearest lower level.
2. Otherwise the lowest available level.

**Data Saver OFF** (prefer higher when the requested quality is unavailable):

1. Nearest higher level.
2. Otherwise the highest available level.

| Requested | Available | Data Saver | Result | Strategy |
| --- | --- | --- | --- | --- |
| 360 | 240, 480 | ON | 240 | `nearest-lower` |
| 360 | 240, 480 | OFF | 480 | `nearest-higher` |
| 360 | 144, 240, 360, 480 | ON | 360 | `exact` |
| 360 | 144, 240, 480, 720 | OFF | 480 | `nearest-higher` |
| 360 | 480, 720 | ON | 480 | `lowest-available` |
| 360 | 144, 240 | OFF | 240 | `highest-available` |
| 720 | 720, 1080 | ON | 720 | `exact` |
| 1080 | 720, 1080, 1440 | OFF | 1080 | `exact` |
| 4320 | 2160, 4320 | ON | 4320 | `exact` |

`dataSaverEnabled` defaults to `DEFAULT_SETTINGS.dataSaver` (`true`) when omitted.

### Normalisation rules

`core/fallback-engine.js` normalises every list before any decision:

- invalid entries are ignored safely (`null`, `undefined`, `{}`, `0`, negative
  values, non-numeric strings, `NaN`, `Infinity`);
- duplicate heights are removed; the first valid occurrence wins and its
  metadata is kept;
- levels are sorted by height ascending;
- arbitrary positive integer heights are supported, not only the common
  144–4320 ladder.

### Metadata contract

`selectedQuality` and every entry in `availableQualities` contain:

```json
{
  "height": 720,
  "label": "720p60",
  "id": "itag-22",
  "metadata": {
    "bitrate": 2500000,
    "frameRate": 60,
    "platformToken": "example-level",
    "extraData": { "codec": "avc1" }
  }
}
```

- `height`, `label`, and `id` are normalized independently.
- Every other enumerable own property of an object input entry is shallow-copied
  into `metadata`.
- The `metadata` object itself is new. Nested values are shared by reference and
  are never mutated by the engine.
- Primitive entries receive an empty `metadata` object.
- Additional metadata is never serialized or discarded by normalization.

### Duplicate resolution

Normalization deduplicates by `height`. The first valid occurrence wins,
including its metadata. Platform adapters must resolve same-height variants
such as 720p30 and 720p60 before calling the engine; the engine does not
select between same-height variants.

### Label normalization

`height` is authoritative. Label handling:

- missing or empty label → canonical label such as `"240p"`;
- label with a parseable height that conflicts with `height` → canonical label;
- consistent label → preserved after trimming;
- frame-rate labels such as `"720p60"` are preserved when their height matches.

### Strict Data Saver behavior

- `DEFAULT_SETTINGS.dataSaver` is `true`.
- An omitted `dataSaverEnabled` argument uses that default.
- Explicit `true` means ON; explicit `false` means OFF.
- Invalid values such as `"false"`, `"0"`, `null`, objects, or arrays are
  rejected with `status: "invalid-request"`; they do not silently activate
  Data Saver.

### Immutability and result references

- The engine does not mutate the input array, input objects, or options.
- Normalized results are new objects.
- `selectedQuality` references the same normalized object that appears in
  `availableQualities` for the selected height.
- Results are mutable objects; the engine does not deep-freeze platform
  metadata.

### Auto mode

Auto is not a fallback. `selectQuality({ requestedHeight: 'auto' })` returns
`status: "auto"`, `strategy: "platform-auto"`, and no selected quality, even if
the available list is empty. The platform adapter remains responsible for its
own automatic behaviour.

## Running the tests

The tests are dependency-free and run inside the extension origin:

```text
chrome-extension://EXTENSION_ID/tests/quality-engine.test.html
```

1. Load the unpacked extension (steps below).
2. Find `EXTENSION_ID` on `chrome://extensions` or `edge://extensions` in the
   extension card's **ID** field.
3. Open the URL above in a new tab.
4. The page shows total, passed, and failed counts, plus failure details.

Expected result for the current suite: **68 tests, 68 passed, 0 failed**, with
the banner “All 68 tests passed.” Results are also available in the console and
in `window.__VQC_TEST_RESULTS__`.

The suite was executed in headless Chrome and Edge and produced 68/68 in both.
Re-run it locally after any engine change; that is the authoritative check.

Tests make no network requests and do not read or write extension storage.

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
- Core engine changes: reload the test page; no extension reload required.

## What works today

- Manifest V3 loads cleanly in Chrome and Edge.
- Popup displays the name, version, and live status of the service worker and
  settings storage.
- Service worker logs on install/startup, seeds the default settings object
  once, and responds to a ping.
- Quality engine selects exact matches, applies the Data Saver fallback policy,
  handles Auto, and returns adapter-ready results.
- Fallback engine normalises mixed input, removes duplicates, sorts levels, and
  resolves nearest levels.
- 68 browser-based engine and manual-override tests pass in Chrome and Edge.

## What does not work yet

- No platform detection, content scripts, or host permissions.
- No YouTube, Facebook, or X integration.
- No player control, so no video quality is changed on any site.
- No platform manual-override detection or integration.
- No settings UI or Data Saver toggle; the popup remains informational.
- No options page, no icons, no store package.
- The engine is not yet wired to the popup or service worker.

## Privacy

- Only the `storage` permission is requested.
- No page content is read; the extension does not run on any website.
- No network requests, telemetry, or third-party services.
- Settings stay in the browser's local extension storage.
- The quality engine is deterministic local logic and performs no I/O.

## Roadmap

1. ~~Quality engine plus deterministic fallback engine.~~ Done in v0.2.1.
2. Settings schema validation and an options UI.
3. Platform detection with narrowly scoped host permissions.
4. One adapter per platform behind a shared contract.
5. Manual override handling and per-video session reset.
6. Automated integration tests and store packaging.

## License

Not specified yet.
