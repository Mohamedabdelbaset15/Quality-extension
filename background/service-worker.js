/**
 * Background service worker (Manifest V3).
 *
 * Scope in this scaffold:
 * - confirm the worker loads and starts;
 * - seed the default settings object on first install;
 * - answer a lightweight ping from the popup.
 *
 * It does not attach to tabs, intercept media requests, or control video
 * quality. Those responsibilities belong to future content scripts and the
 * core engines.
 */

import {
  STORAGE_KEYS,
  DEFAULT_SETTINGS,
  MESSAGE_TYPES,
  EXTENSION_VERSION,
} from '../shared/constants.js';

const LOG_PREFIX = '[Video Quality Controller]';

/**
 * Write default settings only when no settings object exists yet.
 * Existing user values are never overwritten.
 */
async function seedDefaultSettings() {
  const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);

  if (stored[STORAGE_KEYS.SETTINGS] === undefined) {
    await chrome.storage.local.set({
      [STORAGE_KEYS.SETTINGS]: { ...DEFAULT_SETTINGS },
    });
  }
}

chrome.runtime.onInstalled.addListener(async (details) => {
  console.info(`${LOG_PREFIX} installed (${details.reason}), version ${EXTENSION_VERSION}`);
  await seedDefaultSettings();
});

chrome.runtime.onStartup.addListener(() => {
  console.info(`${LOG_PREFIX} service worker started`);
});

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type !== MESSAGE_TYPES.PING) {
    return false;
  }

  sendResponse({
    ok: true,
    worker: 'active',
    version: chrome.runtime.getManifest().version,
  });

  return false;
});

console.info(`${LOG_PREFIX} service worker loaded`);
