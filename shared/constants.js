/**
 * Shared constants.
 *
 * This file is intentionally dependency-free so it can be imported by the
 * service worker, the popup, and (in a later phase) content scripts.
 *
 * Nothing in this file performs platform integration or quality control.
 */

/** Extension identity. Keep in sync with manifest.json. */
export const EXTENSION_NAME = 'Video Quality Controller';
export const EXTENSION_VERSION = '0.2.1';

/** Platforms planned for integration. Adapters live under /platforms. */
export const PLATFORM_IDS = Object.freeze(['youtube', 'facebook', 'x']);

/**
 * chrome.storage.local keys.
 * Namespaced to avoid collisions with other data stored by the extension.
 */
export const STORAGE_KEYS = Object.freeze({
  SETTINGS: 'vqc:settings',
  MANUAL_OVERRIDE: 'vqc:manual-override',
});

/**
 * Settings schema placeholder.
 *
 * These are the defaults written on first install. They describe the intended
 * shape of user settings only; no engine consumes them yet.
 *
 * - preferredQuality: a quality label from quality-engine, or null for "auto".
 * - dataSaver: prefer the nearest lower quality when the preferred one is
 *   unavailable (higher quality when disabled). The engine treats an omitted
 *   value as this default; invalid non-boolean values are rejected.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  preferredQuality: null,
  dataSaver: true,
});

/** Runtime message types exchanged between popup and service worker. */
export const MESSAGE_TYPES = Object.freeze({
  PING: 'vqc:ping',
});

/** Quality engine lifecycle states (used once the engine is implemented). */
export const ENGINE_STATUS = Object.freeze({
  NOT_IMPLEMENTED: 'not-implemented',
  IDLE: 'idle',
  ACTIVE: 'active',
  ERROR: 'error',
});
