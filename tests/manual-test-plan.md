# Manual Test Plan — v0.2.1

Scope: verify the unpacked extension, its popup and service worker, and the
quality/fallback engine through the browser test page. Player integration is
not implemented and is not covered.

Record each run with: browser name and version, OS, date, tester, result.

## 1. Preconditions

- Project folder exists at `C:\dev\projects\video_quality_controller` and
  contains `manifest.json` at its root.
- The branch under test is `feature/VQC-005-manual-override-v0.3.0`.
- No other copy of the extension is loaded with the same name.
- Browser developer mode is available.

## 2. Manifest validation

| # | Check | Expected |
| --- | --- | --- |
| 2.1 | Open `manifest.json` in an editor or JSON validator | Valid JSON, no trailing commas or comments |
| 2.2 | Confirm `manifest_version` | `3` |
| 2.3 | Confirm `name` and `version` | `Video Quality Controller`, `0.2.1` |
| 2.4 | Confirm `permissions` | Exactly `["storage"]` |
| 2.5 | Confirm there is no `host_permissions`, `content_scripts`, or `<all_urls>` | Absent |
| 2.6 | Confirm `action.default_popup` and `background.service_worker` paths exist on disk | `popup/popup.html`, `background/service-worker.js` |
| 2.7 | Confirm the manifest references no icons or other missing files | No `icons` / `default_icon` entries |

## 3. Load unpacked — Chrome

| # | Step | Expected |
| --- | --- | --- |
| 3.1 | Open `chrome://extensions`, enable Developer mode | Toggle is on |
| 3.2 | Click **Load unpacked** and select the project root | Extension card appears |
| 3.3 | Inspect the card | No red "Errors" button, no missing-file warnings |
| 3.4 | Confirm the name and version | "Video Quality Controller", 0.2.1 |
| 3.5 | Note the extension **ID** | A 32-character ID; needed for section 5 |
| 3.6 | Open the service worker console via **Inspect views: service worker** | Log line `[Video Quality Controller] service worker loaded` |
| 3.7 | Reload the extension and reopen the worker console | Install log appears with reason `install` (first run) or `update` |

## 4. Load unpacked — Microsoft Edge

| # | Step | Expected |
| --- | --- | --- |
| 4.1 | Open `edge://extensions`, enable Developer mode | Toggle is on |
| 4.2 | Click **Load unpacked** and select the project root | Extension card appears |
| 4.3 | Inspect the card | No errors or missing-file warnings |
| 4.4 | Note the extension **ID** | Same ID as Chrome when the folder path is identical |
| 4.5 | Pin the extension and open it | Popup renders as in section 6 |

## 5. Quality engine automated tests

Run this section once in Chrome and once in Edge.

| # | Step | Expected |
| --- | --- | --- |
| 5.1 | Open `chrome-extension://EXTENSION_ID/tests/quality-engine.test.html` (the same scheme in Edge, using the Edge card's ID) | Page titled "Quality Engine Tests — Video Quality Controller" |
| 5.2 | Read the three summary cards | Tests = 68, Passed = 68, Failed = 0 |
| 5.3 | Read the status banner | "All 68 tests passed." |
| 5.4 | Inspect the results list | 68 rows, each marked PASS |
| 5.5 | Confirm the failure section | Hidden; no failure details shown |
| 5.6 | Open DevTools → Console | Log `[VQC tests] 68/68 passed`; no errors |
| 5.7 | In the console run `window.__VQC_TEST_RESULTS__` | Object with `total: 68`, `passed: 68`, `failed: 0` |
| 5.8 | DevTools → Network while reloading the page | Only local extension files; no external requests |
| 5.9 | Reload the page | Same 68/68 result |
| 5.10 | Repeat 5.1–5.9 in the other browser | Identical 68/68 result |

If the suite grows later, expect the displayed total to match the number of
registered tests; the pass/fail rule stays "0 failed". Do not edit the expected
count without adding or removing tests.

## 6. Popup checks

| # | Check | Expected |
| --- | --- | --- |
| 6.1 | Toolbar icon opens the popup | 340px panel, no layout overflow |
| 6.2 | Header | Title "Video Quality Controller", version badge `v0.2.1` |
| 6.3 | Extension row | Green dot, "Loaded" |
| 6.4 | Service worker row | Green dot, "Active" (allow a moment after reload) |
| 6.5 | Settings storage row | Green dot, "Ready" after the install handler has run |
| 6.6 | Quality control section | States that the engine is a pure module not connected to any site; no controls, sliders, or toggles |
| 6.7 | Platform chips | YouTube, Facebook, X (Twitter) |
| 6.8 | Footer | Privacy line present |
| 6.9 | Switch OS theme to dark, reopen popup | Dark palette applied, text readable |
| 6.10 | Open DevTools on the popup | No console errors |

## 7. Service worker and storage checks

| # | Step | Expected |
| --- | --- | --- |
| 7.1 | In the worker console run `chrome.storage.local.get(null)` | Object contains the `vqc:settings` key |
| 7.2 | Inspect `vqc:settings` | `{ preferredQuality: null, dataSaver: true }` |
| 7.3 | Change a stored value, then reload the extension | Custom value is preserved (defaults are only seeded when missing) |
| 7.4 | In the worker console run `chrome.runtime.getManifest().version` | `"0.2.1"` |
| 7.5 | Stop the worker (or wait for idle) and reopen the popup | Worker row shows "Active"; ping wakes the worker |

## 8. Engine behaviour spot checks (optional, read-only)

These are already covered by the automated suite; use them only to sanity-check
the documented API by importing the module from the DevTools console on the test
page (module scope is not global, so prefer adding a test case instead).

| Requested | Available | Data Saver | Expected height | Strategy |
| --- | --- | --- | --- | --- |
| 360 | 240, 480 | ON | 240 | `nearest-lower` |
| 360 | 240, 480 | OFF | 480 | `nearest-higher` |
| 360 | 144, 240, 360, 480 | ON | 360 | `exact` |
| 360 | 480, 720 | ON | 480 | `lowest-available` |
| 360 | 144, 240 | OFF | 240 | `highest-available` |
| 360 | 144, 240, 480, 720 | OFF | 480 | `nearest-higher` |
| 720 | 720, 1080 | ON | 720 | `exact` |
| 1080 | 720, 1080, 1440 | OFF | 1080 | `exact` |

## 9. Negative / boundary checks

| # | Check | Expected |
| --- | --- | --- |
| 9.1 | Open YouTube, Facebook, or X | Extension does not inject, modify, or log on the page |
| 9.2 | DevTools → Network while using the popup | No outbound requests from the extension |
| 9.3 | `chrome://extensions` → Details | Site access shows no host permissions granted |
| 9.4 | Load the parent folder `C:\dev\projects` by mistake | Browser rejects it: no manifest at that level |
| 9.5 | Search the project for `video_quality_controller\video_quality_controller` | No nested duplicate folder |
| 9.6 | Open the test page while the extension is unloaded | Browser blocks the URL; this is expected, not a test failure |

## 10. Known limitations (expected, not defects)

- No quality switching on any website; player integration is not implemented.
- No manual override, settings UI, or Data Saver toggle.
- `manifest.json` reports version 0.2.1 for this release.
- No icons, so the default toolbar icon is used.
- Popup shows "Defaults not seeded yet" only if opened before the install
  handler finishes; reopening resolves it.

## 11. Sign-off checklist

- [ ] Manifest valid and complete; permissions unchanged (`storage` only)
- [ ] Loads unpacked in Chrome
- [ ] Loads unpacked in Edge
- [ ] Automated engine suite: 68/68 in Chrome
- [ ] Automated engine suite: 68/68 in Edge
- [ ] Popup renders correctly in light and dark mode
- [ ] Service worker loads and responds
- [ ] Default settings seeded once
- [ ] No host permissions, no page injection, no network requests
