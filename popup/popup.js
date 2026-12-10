/**
 * Popup controller.
 *
 * Exposes the three settings controls (enabled, preferred quality,
 * data saver) backed by the existing `vqc:settings` storage object.
 * The version shown is EXTENSION_VERSION from shared constants.
 */

import {
  EXTENSION_NAME,
  EXTENSION_VERSION,
  DEFAULT_SETTINGS,
  STORAGE_KEYS,
} from '../shared/constants.js';

const elements = {
  version: document.getElementById('version'),
  enabled: document.getElementById('enabled'),
  quality: document.getElementById('quality'),
  dataSaver: document.getElementById('data-saver'),
  saveStatus: document.getElementById('save-status'),
};

/** @type {{enabled: boolean, preferredQuality: unknown, dataSaver: boolean}} */
let currentSettings = { ...DEFAULT_SETTINGS };

function preferredToSelectValue(preferredQuality) {
  if (preferredQuality === null || preferredQuality === undefined) {
    return 'auto';
  }
  if (typeof preferredQuality === 'string' && preferredQuality.trim().toLowerCase() === 'auto') {
    return 'auto';
  }
  const text = String(preferredQuality).trim().toLowerCase().replace(/p(\d+)?$/, '');
  return ['', 'auto'].includes(text) ? 'auto' : text;
}

function renderControls() {
  elements.enabled.checked = currentSettings.enabled !== false;
  elements.dataSaver.checked = typeof currentSettings.dataSaver === 'boolean'
    ? currentSettings.dataSaver
    : true;
  elements.quality.value = preferredToSelectValue(currentSettings.preferredQuality);
  const disabled = !elements.enabled.checked;
  elements.quality.disabled = disabled;
  elements.dataSaver.disabled = disabled;
}

async function saveSettings() {
  const preferred = elements.quality.value;
  currentSettings = {
    enabled: elements.enabled.checked,
    preferredQuality: preferred === 'auto' ? null : Number(preferred),
    dataSaver: elements.dataSaver.checked,
  };
  renderControls();
  try {
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: { ...currentSettings } });
    elements.saveStatus.textContent = 'Saved.';
  } catch {
    elements.saveStatus.textContent = 'Could not save settings.';
  }
}

async function loadSettings() {
  try {
    const stored = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    const value = stored ? stored[STORAGE_KEYS.SETTINGS] : undefined;
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      currentSettings = {
        enabled: value.enabled !== false,
        preferredQuality:
          value.preferredQuality === undefined ? null : value.preferredQuality,
        dataSaver: typeof value.dataSaver === 'boolean' ? value.dataSaver : true,
      };
    }
  } catch {
    elements.saveStatus.textContent = 'Could not load settings; defaults shown.';
  }
  renderControls();
}

function init() {
  document.title = EXTENSION_NAME;
  elements.version.textContent = `v${EXTENSION_VERSION}`;

  renderControls();
  elements.enabled.addEventListener('change', () => { void saveSettings(); });
  elements.quality.addEventListener('change', () => { void saveSettings(); });
  elements.dataSaver.addEventListener('change', () => { void saveSettings(); });
  void loadSettings();
}

init();
