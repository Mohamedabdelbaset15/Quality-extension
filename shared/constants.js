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
export const EXTENSION_VERSION = '0.4.1';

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
 * Settings schema.
 *
 * These are the defaults written on first install.
 *
 * - enabled: master switch. Only an explicit `false` disables the extension;
 *   older stored objects without this key are treated as enabled.
 * - preferredQuality: a quality height (for example 720), a label such as
 *   "720p" accepted by quality-engine, or null for "auto" (do nothing).
 * - dataSaver: prefer the nearest lower quality when the preferred one is
 *   unavailable (higher quality when disabled). The engine treats an omitted
 *   value as this default; invalid non-boolean values are rejected.
 */
export const DEFAULT_SETTINGS = Object.freeze({
  enabled: true,
  preferredQuality: null,
  dataSaver: true,
});

/** Runtime message types exchanged between popup, content scripts, and service worker. */
export const MESSAGE_TYPES = Object.freeze({
  PING: 'vqc:ping',
  PLATFORM_EVALUATE: 'vqc:platform-evaluate',
});

/** Quality engine lifecycle states (used once the engine is implemented). */
export const ENGINE_STATUS = Object.freeze({
  NOT_IMPLEMENTED: 'not-implemented',
  IDLE: 'idle',
  ACTIVE: 'active',
  ERROR: 'error',
});
