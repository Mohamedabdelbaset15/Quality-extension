# Platforms

Each platform is independent at runtime: editing one must not change another,
and runtime exceptions inside one platform's handler are isolated by the
service worker's try/catch. Platform handlers are statically imported through
`platforms/registry.js` (MV3 service workers do not support dynamic
`import()`); the service worker statically imports only the registry.

Honest limitation: because MV3 service workers load statically imported ES
modules together, a syntax or import error in ANY registered platform module
prevents the worker from starting. Protection comes from the per-platform
load test in `tests/architecture.test.js` (every registered `service.js` must
load and export `handleMessage`), the boundary tests, and the manual check —
not from runtime isolation of load failures.

## Adding a platform

1. Create `platforms/<id>/` with:
   - `main-world.js` — MAIN-world bridge (classic script, no imports, no
     `chrome.*`; player access + raw event forwarding only);
   - `content.js` — isolated-world coordinator (classic script; owns state
     and timers, relays to the worker, applies decisions via the bridge);
   - `<id>-logic.js` — pure decision logic (ES module; no DOM, no `chrome.*`,
     no timers; may import `core/` and `shared/` only);
   - `service.js` — `handleMessage(message, settings)` adapter exposing the
     pure logic to the registry;
   - `adapter.js` — may remain as an untouched scaffold.
2. Add tests as `tests/<id>-*.test.js` and register them in
   `tests/quality-engine.test.js` with the guarded dynamic-import pattern.
   No edits to the architecture test file lists are needed: discovery derives
   platform ids from the registry imports, manifest content-script paths,
   and `PLATFORM_IDS` in `shared/constants.js`, probes the conventional
   filenames above, and follows the static import graph from the service
   worker. A file with an unconventional name that nothing imports and the
   manifest does not list cannot be discovered from a browser page — import
   it or list it in the manifest.
3. Add one manifest `content_scripts` entry per script, each `js` path inside
   exactly this `platforms/<id>/` folder and matching only this platform's
   host. Do not share a `js` file with another platform. Keep
   `permissions` exactly `["storage"]` unless a reviewed need arises.
4. Statically import the service module in `platforms/registry.js` and
   register it in the default registry map: `<id>: <id>Service`. Never use
   dynamic `import()` there or anywhere under `background/` — MV3 service
   workers do not support it.
5. Obey the boundary rules enforced by `tests/architecture.test.js`:
   - no file under `platforms/<a>/` imports (statically, re-exports, or
     dynamically) from `platforms/<b>/`;
   - `platforms/registry.js` is the ONLY file allowed to import
     `platforms/<id>/service.js`;
   - nothing under `core/` or `shared/` imports from `platforms/`;
   - `background/service-worker.js` statically imports no `platforms/<id>/`
     file — only `platforms/registry.js`;
   - no dynamic `import(` or `importScripts(` in any file reachable from the
     service worker, and no `document.`/`window.`/web-storage/`XMLHttpRequest`
     there either (the worker has no DOM);
   - pure files (`core/**`, `shared/**`, `<id>-logic.js`, `service.js`) stay
     free of `chrome.`/`document.`/`window.` references;
   - manifest content scripts are classic scripts (no import/export syntax);
   - every discovered platform file is registry-imported, manifest-listed,
     or a documented `export {};` scaffold.
6. Update the privacy section in the top-level `README.md` (what the new
   content scripts read on the platform's pages; nothing leaves the device).
