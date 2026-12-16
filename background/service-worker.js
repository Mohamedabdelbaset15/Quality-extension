/**
 * Background service worker (Manifest V3).
 *
 * - Seeds default settings on first install (existing values preserved;
 *   a missing `enabled` key is backfilled for older stored objects).
 * - Answers a lightweight ping from the popup.
 * - Hosts the stateless platform decision step: each evaluate message
 *   carries { platform, state, input }; current settings are read from
 *   storage here and the platform handler (statically imported through
 *   platforms/registry.js, the only platform import allowed here)
 *   returns { state, decision }. Unknown platforms get a safe failure
 *   response; runtime handler throws are caught below. Note: because
 *   MV3 workers load static imports together, a syntax/import error in
 *   a registered platform module prevents this worker from starting —
 *   see platforms/README.md.
 *
 * The message listener is registered synchronously at top level.
 * Nothing is logged except one-line warnings on failure, unless the
 * opt-in `vqc:debug` storage key is true (diagnostics only; the key is
 * read per evaluate message and never seeded).
 */

import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MESSAGE_TYPES,
} from '../shared/constants.js';

import { platformRegistry } from '../platforms/registry.js';

const LOG_PREFIX = '[Video Quality Controller]';
const DEBUG_KEY = 'vqc:debug';

function warn(message) {
  try {
    console.warn(`${LOG_PREFIX} ${message}`);
  } catch {
    // Console unavailable; nothing else can be done.
  }
}

/**
 * Read the opt-in debug flag for this message (absent = off).
 * The millisecond offset is relative to worker start; a worker has no
 * page-load time of its own.
 * @returns {Promise<boolean>}
 */
async function isDebugOn() {
  try {
    const stored = await chrome.storage.local.get(DEBUG_KEY);
    return Boolean(stored && stored[DEBUG_KEY] === true);
  } catch (error) {
    warn(`debug read failed: ${error && error.message ? error.message : String(error)}`);
    return false;
  }
}

/**
 * Read current settings, falling back to defaults for anything malformed.
 * @returns {Promise<{enabled: boolean, preferredQuality: unknown, dataSaver: boolean}>}
 */
async function readSettings() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const value = stored ? stored[STORAGE_KEYS.SETTINGS] : undefined;
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ...DEFAULT_SETTINGS };
    }
    return {
      enabled: value.enabled !== false,
      preferredQuality:
        value.preferredQuality === undefined ? null : value.preferredQuality,
      dataSaver: typeof value.dataSaver === 'boolean' ? value.dataSaver : true,
    };
  } catch (error) {
    warn(`settings read failed: ${error && error.message ? error.message : String(error)}`);
    return { ...DEFAULT_SETTINGS };
  }
}

/**
 * Write default settings only when no settings object exists yet.
 * Existing user values are never overwritten, except that a missing
 * `enabled` key (settings written before it existed) is backfilled.
 */
async function seedDefaultSettings() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const existing = stored ? stored[STORAGE_KEYS.SETTINGS] : undefined;

    if (existing === undefined) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_SETTINGS },
      });
      return;
    }

    if (
      existing &&
      typeof existing === 'object' &&
      !Array.isArray(existing) &&
      existing.enabled === undefined
    ) {
      await chrome.storage.local.set({
        [STORAGE_KEYS.SETTINGS]: { ...existing, enabled: true },
      });
    }
  } catch (error) {
    warn(`settings seed failed: ${error && error.message ? error.message : String(error)}`);
  }
}

chrome.runtime.onInstalled.addListener(async () => {
  await seedDefaultSettings();
});

// Registered synchronously at top level, as required for service workers.
chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === MESSAGE_TYPES.PING) {
    sendResponse({
      ok: true,
      worker: 'active',
      version: chrome.runtime.getManifest().version,
    });
    return false;
  }

  if (message?.type === MESSAGE_TYPES.PLATFORM_EVALUATE) {
    (async () => {
      try {
        const settings = await readSettings();
        const debugOn = await isDebugOn();
        const handler = platformRegistry.getHandler(message.platform);
        if (!handler) {
          try {
            sendResponse({
              state: message.state ?? null,
              decision: {
                apply: false,
                token: null,
                height: null,
                reason: 'evaluate-error',
                overrideActive: false,
                userChoiceDeadline: null,
              },
            });
          } catch {
            // Channel already closed; the caller handles a missing response.
          }
          return;
        }
        const result = handler.handleMessage(message, settings);
        if (debugOn) {
          const decision = result.decision ?? {};
          const input = message.input ?? {};
          const videoId =
            (typeof input.videoKey === 'string' && input.videoKey) ||
            (result.state && result.state.videoKey) ||
            null;
          try {
            console.log(
              `[VQC-YT] +${Math.floor(performance.now())} sw decision` +
                ` reason=${decision.reason} apply=${decision.apply}` +
                ` token=${decision.token} height=${decision.height}` +
                ` overrideActive=${decision.overrideActive}` +
                ` userChoiceDeadline=${decision.userChoiceDeadline}` +
                ` input=${typeof input.type === 'string' ? input.type : 'null'}` +
                ` videoId=${videoId}`,
            );
          } catch {
            // Console unavailable; nothing else can be done.
          }
        }
        sendResponse({ state: result.state, decision: result.decision });
      } catch (error) {
        warn(`evaluate failed: ${error && error.message ? error.message : String(error)}`);
        try {
          sendResponse({
            state: message.state ?? null,
            decision: {
              apply: false,
              token: null,
              height: null,
              reason: 'evaluate-error',
              overrideActive: false,
              userChoiceDeadline: null,
            },
          });
        } catch {
          // Channel already closed; the caller handles a missing response.
        }
      }
    })();
    return true;
  }

  return false;
});
