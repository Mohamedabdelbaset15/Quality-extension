/**
 * Platform registry — statically imported platform handlers.
 *
 * MV3 service workers do not support dynamic imports: every registered
 * platform module is statically imported here so it loads (or fails)
 * together with the worker. getHandler() therefore only validates the
 * already-loaded module objects: it returns the module only when it has
 * a handleMessage function, otherwise null after one warning per
 * platform id. It never throws, so an unknown platform or a module
 * without the export cannot break message handling. Runtime exceptions
 * inside a handler remain isolated by the worker's try/catch.
 *
 * Honest limitation: a syntax or import error in ANY statically imported
 * registered platform module prevents the worker from starting at all.
 * Protection comes from the per-platform load test (architecture suite),
 * the boundary tests, and the manual check — see platforms/README.md.
 */

import * as youtubeService from './youtube/service.js';

const LOG_PREFIX = '[Video Quality Controller]';

function defaultWarn(message) {
  try {
    console.warn(`${LOG_PREFIX} ${message}`);
  } catch {
    // Console unavailable; nothing else can be done.
  }
}

/**
 * Create a registry from already-loaded module objects (used by tests
 * and the default registry below).
 *
 * @param {Record<string, unknown>} modules Map of platform id to module.
 * @param {(message: string) => void} [warn]
 * @returns {{getHandler: (platformId: unknown) => object|null}}
 */
export function createRegistry(modules, warn) {
  const moduleMap =
    modules && typeof modules === 'object' && !Array.isArray(modules) ? modules : {};
  const warnFn = typeof warn === 'function' ? warn : defaultWarn;
  const warnedFor = new Set();

  function warnOnce(key, message) {
    if (warnedFor.has(key)) {
      return;
    }
    warnedFor.add(key);
    warnFn(message);
  }

  return {
    /**
     * Return the handler module for a platform, or null (with one
     * warning per platform id) when unknown or missing handleMessage.
     * Never throws.
     */
    getHandler(platformId) {
      const id = typeof platformId === 'string' ? platformId : null;
      const loaded = id !== null ? moduleMap[id] : undefined;

      if (!loaded || typeof loaded.handleMessage !== 'function') {
        warnOnce(
          String(id),
          `platform handler unavailable: ${String(platformId)} not registered or missing handleMessage`,
        );
        return null;
      }

      return loaded;
    },
  };
}

/** Default registry built from statically imported modules. Only YouTube so far. */
export const platformRegistry = createRegistry(
  {
    youtube: youtubeService,
  },
  defaultWarn,
);
