# Manual Test Plan — v0.4.1

Scope: verify the unpacked extension, its popup and service worker, the
quality/fallback/manual-override engines through the browser test page, and
the YouTube watch-page adapter (section 12). YouTube behaviour depends on the
page and account; record what you actually observe.

Record each run with: browser name and version, OS, date, tester, result.

## 1. Preconditions

- Project folder exists at `C:\dev\projects\video_quality_controller` and
  contains `manifest.json` at its root.
- The branch under test is `feature/VQC-006-youtube-adapter`.
- No other copy of the extension is loaded with the same name.
- Browser developer mode is available.

## 2. Manifest validation

| # | Check | Expected |
| --- | --- | --- |
| 2.1 | Open `manifest.json` in an editor or JSON validator | Valid JSON, no trailing commas or comments |
| 2.2 | Confirm `manifest_version` | `3` |
| 2.3 | Confirm `name` and `version` | `Video Quality Controller`, `0.4.1` |
| 2.4 | Confirm `permissions` | Exactly `["storage"]` |
| 2.5 | Confirm `content_scripts` | Two entries, both matching only `https://www.youtube.com/*`; MAIN-world entry has `"world": "MAIN"` and `run_at: document_start`. No `host_permissions`, no `web_accessible_resources`, no `<all_urls>` |
| 2.6 | Confirm `action.default_popup` and `background.service_worker` paths exist on disk | `popup/popup.html`, `background/service-worker.js` |
| 2.7 | Confirm the manifest references no icons or other missing files | No `icons` / `default_icon` entries |

## 3. Load unpacked — Chrome

| # | Step | Expected |
| --- | --- | --- |
| 3.1 | Open `chrome://extensions`, enable Developer mode | Toggle is on |
| 3.2 | Click **Load unpacked** and select the project root | Extension card appears |
| 3.3 | Inspect the card | No red "Errors" button, no missing-file warnings |
| 3.4 | Confirm the name and version | "Video Quality Controller", 0.4.1 |
| 3.5 | Note the extension **ID** | A 32-character ID; needed for section 5 |
| 3.6 | Open the service worker console via **Inspect views: service worker** | No startup log (warnings only, on failure) |
| 3.7 | Reload the extension and reopen the worker console | No errors; ping from the popup still works |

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
| 5.2 | Read the three summary cards | Tests = 129, Passed = 129, Failed = 0 |
| 5.3 | Read the status banner | "All 129 tests passed." |
| 5.4 | Inspect the results list | 129 rows, each marked PASS |
| 5.5 | Confirm the failure section | Hidden; no failure details shown |
| 5.6 | Open DevTools → Console | Log `[VQC tests] 129/129 passed`; no errors |
| 5.7 | In the console run `window.__VQC_TEST_RESULTS__` | Object with `total: 129`, `passed: 129`, `failed: 0` |
| 5.8 | DevTools → Network while reloading the page | Only local extension files; no external requests |
| 5.9 | Reload the page | Same 129/129 result |
| 5.10 | Repeat 5.1–5.9 in the other browser | Identical 129/129 result |

If the suite grows later, expect the displayed total to match the number of
registered tests; the pass/fail rule stays "0 failed". Do not edit the expected
count without adding or removing tests.

## 6. Popup checks

| # | Check | Expected |
| --- | --- | --- |
| 6.1 | Toolbar icon opens the popup | 340px panel, no layout overflow |
| 6.2 | Header | Title "Video Quality Controller", version badge `v0.4.1` |
| 6.3 | Enabled checkbox | Checked by default; unchecking disables the quality controls and saves |
| 6.4 | Preferred quality select | Options Auto, 144p, 240p, 360p, 480p, 720p, 1080p; Auto by default; changing it saves |
| 6.5 | Data saver checkbox | Checked by default; changing it saves |
| 6.6 | Quality control section | The three controls above; no platform chips or status rows |
| 6.7 | Footer | YouTube-only note plus privacy line present |
| 6.8 | Footer | Privacy line present |
| 6.9 | Switch OS theme to dark, reopen popup | Dark palette applied, text readable |
| 6.10 | Open DevTools on the popup | No console errors |

## 7. Service worker and storage checks

| # | Step | Expected |
| --- | --- | --- |
| 7.1 | In the worker console run `chrome.storage.local.get(null)` | Object contains the `vqc:settings` key |
| 7.2 | Inspect `vqc:settings` | `{ enabled: true, preferredQuality: null, dataSaver: true }` |
| 7.3 | Change a stored value, then reload the extension | Custom value is preserved (defaults are only seeded/backfilled when missing) |
| 7.4 | In the worker console run `chrome.runtime.getManifest().version` | `"0.4.1"` |
| 7.5 | Stop the worker (or wait for idle) and reopen the popup | Popup loads controls; ping wakes the worker |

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
| 9.1 | Open Facebook or X, and YouTube non-watch pages (Shorts, home, channel) | Extension does nothing there; on `watch?v=...` pages it may apply the popup setting (section 12) |
| 9.2 | DevTools → Network while using the popup | No outbound requests from the extension |
| 9.3 | `chrome://extensions` → Details | Site access shows no host permissions granted (content-script matches are not host permissions) |
| 9.4 | Load the parent folder `C:\dev\projects` by mistake | Browser rejects it: no manifest at that level |
| 9.5 | Search the project for `video_quality_controller\video_quality_controller` | No nested duplicate folder |
| 9.6 | Open the test page while the extension is unloaded | Browser blocks the URL; this is expected, not a test failure |

## 10. Known limitations (expected, not defects)

- YouTube support covers `watch?v=...` pages only. Shorts, home, channel, and
  live-specific UIs are out of scope and untested. Facebook and X are not
  implemented.
- `manifest.json` reports version 0.4.1 for this release.
- No icons, so the default toolbar icon is used.

## 11. Sign-off checklist

- [ ] Manifest valid and complete; permissions unchanged (`storage` only)
- [ ] Loads unpacked in Chrome
- [ ] Loads unpacked in Edge
- [ ] Automated engine suite: 129/129 in Chrome
- [ ] Automated engine suite: 129/129 in Edge
- [ ] Popup renders correctly in light and dark mode
- [ ] Service worker loads and responds
- [ ] Default settings seeded once
- [ ] No host permissions, no network requests
- [ ] YouTube manual checks (section 12) recorded with observations

## 12. YouTube manual checks (VQC-006)

Prerequisites: extension loaded unpacked and enabled, popup set to Enabled
with data saver on, DevTools open on the service worker to spot warnings.
Record what you actually observe, including browser version and whether any
rebuffering or stall was visible. Quality may take several seconds to apply;
waiting is expected.

| # | Step | Expected observation |
| --- | --- | --- |
| 12.1 | Set preferred quality to 720 in the popup while a video that offers 720p plays | Within seconds the video switches and the gear menu shows 720 fixed (not Auto) |
| 12.2 | Click another video (with 720p) without reloading the page | 720 is applied again for the new video |
| 12.3 | Pick 480 in the player gear menu on that video | Extension does not fight it; the video stays at the manually chosen quality |
| 12.4 | Click the next video | 720 is applied again (manual choice was per-video only) |
| 12.5 | On a video where you made a manual choice, change the popup quality to 360 | 360 is applied (explicit settings change clears the manual override) |
| 12.6 | Set preferred quality to 1080 on a video that has no 1080 (data saver on) | Nearest lower available quality is applied |

Notes:

- Choosing Auto in the player gear menu (last menu item) should also stop the
  extension from applying to that video until the next video or a settings
  change.
- Shorts, home, channel, and live-specific pages are out of scope: the
  extension should do nothing there.
- If a check fails, note the video, the steps, and any service-worker
  warnings before retrying.

## 13. Debug mode (opt-in diagnostics)

Debug mode only adds console logging; it does not change any decision. It is
off by default (storage key absent) and has no popup control.

- **Enable** from the service worker console
  (`chrome://extensions` → Inspect views: service worker):

  ```js
  chrome.storage.local.set({'vqc:debug': true})
  ```

- **Disable** the same way with `false`:

  ```js
  chrome.storage.local.set({'vqc:debug': false})
  ```

- **Find the logs:** DevTools Console on the YouTube tab (isolated + main
  lines) and in the service worker console (`sw` lines); filter by `VQC-YT`.
  Lines look like `[VQC-YT] +1234 iso decision reason=...`. The `sw` offset
  is relative to worker start.
- **Save them:** right-click in the Console → Save as… (or copy the filtered
  lines into a text file) for the page console and the service worker
  console separately.
- After each apply, `probe +1000ms/+3000ms/+8000ms` lines report MATCH or
  DIFFERENT for the applied token; probes are read-only and never trigger
  another apply.
- Logs contain video ids (and quality tokens/settings values only). Nothing
  is stored or sent anywhere; logs stay in the local console.

## 14. Coordinator harness (synthetic, no YouTube)

`tests/youtube-coordinator-harness.html` exercises the real content scripts
and decision logic against a fake player (not referenced by the manifest).

1. Serve the repo root, e.g. `python -m http.server 8133` in the project folder.
2. Open `http://127.0.0.1:8133/tests/youtube-coordinator-harness.html?s=N`
   for `N` in 1..8 (one scenario per load).
3. Read the JSON verdict in the page (`pass`, checks, setter-pair times).
   Scenarios cover first-signal races (S1–S4), disabled/Auto bounds (S5–S6),
   manual-choice-then-next-video (S7), and apply/confirm timing (S8).

## 15. Platform isolation manual check (VQC-009)

After reloading the unpacked extension:

1. The extension card shows no errors.
2. The service worker console shows no import errors (a syntax/import error
   in any registered platform module prevents the worker from starting, so
   this step is load-bearing).
3. The popup opens and shows the version.
4. With debug on (`vqc:debug` true, section 13), pick a quality in the popup
   while a YouTube video plays; it applies and the service worker console
   shows a `sw decision ... apply=true` line.
5. Open the next video; it applies again.
