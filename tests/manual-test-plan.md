# Manual Test Plan — v0.1.0 (Scaffold)

Scope: verify that the unpacked extension loads, that `manifest.json` is valid,
and that the popup and service worker behave as described. These tests do not
cover quality control, because it is not implemented.

Record each run with: browser name and version, OS, date, tester, result.

## 1. Preconditions

- Project folder exists at `C:\dev\projects\video_quality_controller` and
  contains `manifest.json` at its root.
- No other copy of the extension is loaded with the same name.
- Browser developer mode is available.

## 2. Manifest validation

| # | Check | Expected |
| --- | --- | --- |
| 2.1 | Open `manifest.json` in an editor or JSON validator | Valid JSON, no trailing commas or comments |
| 2.2 | Confirm `manifest_version` | `3` |
| 2.3 | Confirm `name` and `version` | `Video Quality Controller`, `0.1.0` |
| 2.4 | Confirm `permissions` | Exactly `["storage"]` |
| 2.5 | Confirm there is no `host_permissions`, `content_scripts`, or `<all_urls>` | Absent |
| 2.6 | Confirm `action.default_popup` and `background.service_worker` paths exist on disk | `popup/popup.html`, `background/service-worker.js` |
| 2.7 | Confirm the manifest references no icons or other missing files | No `icons` / `default_icon` entries |

## 3. Load unpacked — Chrome

| # | Step | Expected |
| --- | --- | --- |
| 3.1 | Open `chrome://extensions`, enable Developer mode | Toggle is on |
| 3.2 | Click **Load unpacked** and select the project root | Extension card appears |
| 3.3 | Inspect the card | No red "Errors" button, no warnings about missing files |
| 3.4 | Confirm the name and version | "Video Quality Controller", 0.1.0 |
| 3.5 | Open the service worker console via **Inspect views: service worker** | Log line `[Video Quality Controller] service worker loaded` |
| 3.6 | Reload the extension and reopen the worker console | Install log appears with reason `install` (first run) or `update` |

## 4. Load unpacked — Microsoft Edge

| # | Step | Expected |
| --- | --- | --- |
| 4.1 | Open `edge://extensions`, enable Developer mode | Toggle is on |
| 4.2 | Click **Load unpacked** and select the project root | Extension card appears |
| 4.3 | Inspect the card | No errors or missing-file warnings |
| 4.4 | Pin the extension and open it | Popup renders as in section 5 |

## 5. Popup checks

| # | Check | Expected |
| --- | --- | --- |
| 5.1 | Toolbar icon opens the popup | 340px panel, no layout overflow |
| 5.2 | Header | Title "Video Quality Controller", version badge `v0.1.0` |
| 5.3 | Extension row | Green dot, "Loaded" |
| 5.4 | Service worker row | Green dot, "Active" (allow a moment after reload) |
| 5.5 | Settings storage row | Green dot, "Ready" after the install handler has run |
| 5.6 | Quality control section | Text states the engine is not implemented; no controls, sliders, or toggles |
| 5.7 | Platform chips | YouTube, Facebook, X (Twitter) |
| 5.8 | Footer | Privacy line present |
| 5.9 | Switch OS theme to dark, reopen popup | Dark palette applied, text readable |
| 5.10 | Open DevTools on the popup | No console errors |

## 6. Service worker and storage checks

| # | Step | Expected |
| --- | --- | --- |
| 6.1 | In the worker console run `chrome.storage.local.get(null)` | Object contains the `vqc:settings` key |
| 6.2 | Inspect `vqc:settings` | `{ preferredQuality: null, dataSaver: true }` |
| 6.3 | Change a stored value, then reload the extension | Custom value is preserved (defaults are only seeded when missing) |
| 6.4 | In the worker console run `chrome.runtime.getManifest().version` | `"0.1.0"` |
| 6.5 | Stop the worker (or wait for idle) and reopen the popup | Worker row shows "Active"; ping wakes the worker |

## 7. Negative / boundary checks

| # | Check | Expected |
| --- | --- | --- |
| 7.1 | Open YouTube, Facebook, or X | Extension does not inject, modify, or log on the page |
| 7.2 | DevTools → Network while using the popup | No outbound requests from the extension |
| 7.3 | `chrome://extensions` → Details | Site access shows no host permissions granted |
| 7.4 | Load the parent folder `C:\dev\projects` by mistake | Browser rejects it: no manifest at that level |
| 7.5 | Search the project for `video_quality_controller\video_quality_controller` | No nested duplicate folder |

## 8. Known limitations (expected, not defects)

- No quality switching of any kind.
- No icons, so the default puzzle-piece/toolbar icon is used.
- No options page.
- Popup shows "Defaults not seeded yet" only if opened before the install
  handler finishes; reopening resolves it.

## 9. Sign-off checklist

- [ ] Manifest valid and complete
- [ ] Loads unpacked in Chrome
- [ ] Loads unpacked in Edge
- [ ] Popup renders correctly in light and dark mode
- [ ] Service worker loads and responds
- [ ] Default settings seeded once
- [ ] No host permissions, no page injection, no network requests
