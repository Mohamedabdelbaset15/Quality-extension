/**
 * Background service worker (Manifest V3).
 *
 * - Seeds default settings on first install (existing values preserved;
 *   a missing `enabled` key is backfilled for older stored objects).
 * - Answers a lightweight ping from the popup.
 * - Hosts the stateless YouTube decision step: each evaluate message
 *   carries { state, input }; current settings are read from storage here
 *   and the pure evaluate() function returns { state, decision }.
 *
 * The message listener is registered synchronously at top level.
 * Nothing is logged except one-line warnings on failure.
 */

import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MESSAGE_TYPES,
} from '../shared/constants.js';

import { evaluate } from '../platforms/youtube/youtube-logic.js';

const LOG_PREFIX = '[Video Quality Controller]';
const DEBUG = false;

function warn(message) {
  try {
    console.warn(`${LOG_PREFIX} ${message}`);
  } catch {
    // Console unavailable; nothing else can be done.
  }
}

function debug(message) {
  if (DEBUG) {
    warn(message);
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

  if (message?.type === MESSAGE_TYPES.YOUTUBE_EVALUATE) {
    (async () => {
      try {
        const settings = await readSettings();
        const result = evaluate(message.state ?? null, message.input ?? {}, settings);
        debug(`evaluate decision: ${JSON.stringify(result.decision)}`);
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
