/**
 * Popup controller.
 *
 * Reads real runtime information only:
 * - version from the manifest;
 * - service worker liveness through a ping message;
 * - settings storage accessibility and the seeded default settings.
 *
 * It exposes no quality controls, because the quality engine does not exist yet.
 */

import {
  EXTENSION_NAME,
  PLATFORM_IDS,
  STORAGE_KEYS,
  MESSAGE_TYPES,
} from '../shared/constants.js';

const PLATFORM_LABELS = Object.freeze({
  youtube: 'YouTube',
  facebook: 'Facebook',
  x: 'X (Twitter)',
});

const elements = {
  version: document.getElementById('version'),
  workerStatus: document.getElementById('worker-status'),
  storageStatus: document.getElementById('storage-status'),
  platformList: document.getElementById('platform-list'),
};

/**
 * Replace a status row's content with a coloured dot and a label.
 * @param {HTMLElement} container
 * @param {'ok'|'pending'|'error'} state
 * @param {string} text
 */
function setStatus(container, state, text) {
  const dot = document.createElement('span');
  dot.className = `dot dot-${state}`;
  dot.setAttribute('aria-hidden', 'true');

  container.replaceChildren(dot, document.createTextNode(text));
}

/** Render the planned platform list from shared constants. */
function renderPlatforms() {
  const items = PLATFORM_IDS.map((id) => {
    const item = document.createElement('li');
    item.textContent = PLATFORM_LABELS[id] ?? id;
    return item;
  });

  elements.platformList.replaceChildren(...items);
}

/** Ask the service worker whether it is alive. */
async function checkServiceWorker() {
  try {
    const response = await chrome.runtime.sendMessage({ type: MESSAGE_TYPES.PING });

    if (response?.ok && response.worker === 'active') {
      setStatus(elements.workerStatus, 'ok', 'Active');
      return;
    }

    setStatus(elements.workerStatus, 'error', 'Unexpected response');
  } catch {
    setStatus(elements.workerStatus, 'error', 'Not reachable');
  }
}

/** Confirm storage works and default settings were seeded on install. */
async function checkStorage() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const settings = stored[STORAGE_KEYS.SETTINGS];

    if (settings === undefined) {
      setStatus(elements.storageStatus, 'pending', 'Defaults not seeded yet');
      return;
    }

    setStatus(elements.storageStatus, 'ok', 'Ready');
  } catch {
    setStatus(elements.storageStatus, 'error', 'Unavailable');
  }
}

function init() {
  const manifest = chrome.runtime.getManifest();

  document.title = EXTENSION_NAME;
  elements.version.textContent = `v${manifest.version}`;

  renderPlatforms();
  void checkServiceWorker();
  void checkStorage();
}

init();
