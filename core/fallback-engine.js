/**
 * Fallback Engine — deterministic quality resolution.
 *
 * Responsibility:
 * - Normalise quality lists from platform adapters (numbers, strings, objects).
 * - Drop invalid entries, remove duplicate heights, and sort ascending.
 * - Pick the closest alternative to a requested height according to the
 *   Data Saver policy.
 * - Return one structured result that quality-engine can consume unchanged.
 *
 * This module is pure logic: no DOM, no storage, no network, no platform
 * knowledge. It does not decide when fallback should run; quality-engine owns
 * exact-match handling and calls resolveFallback() only when needed.
 */

import { isPlainObject, parseQualityHeight } from '../shared/utils.js';
import { DEFAULT_SETTINGS } from '../shared/constants.js';

/** Strategies that explain how a level was chosen. */
export const FALLBACK_STRATEGIES = Object.freeze({
  EXACT: 'exact',
  NEAREST_LOWER: 'nearest-lower',
  NEAREST_HIGHER: 'nearest-higher',
  LOWEST_AVAILABLE: 'lowest-available',
  HIGHEST_AVAILABLE: 'highest-available',
  NO_AVAILABLE_QUALITY: 'no-available-quality',
  INVALID_REQUEST: 'invalid-request',
});

/** Result statuses produced by this module. */
export const FALLBACK_STATUS = Object.freeze({
  SELECTED: 'selected',
  NO_AVAILABLE_QUALITY: 'no-available-quality',
  INVALID_REQUEST: 'invalid-request',
});

/**
 * Copy one enumerable own property without invoking inherited setters.
 *
 * A normal assignment such as `target["__proto__"] = value` would invoke
 * Object.prototype's __proto__ setter and change the target's prototype. This
 * helper defines a real own data property instead.
 *
 * @param {Record<string, unknown>} target
 * @param {Record<string, unknown>} source
 * @param {string} key
 */
function copyOwnEnumerableProperty(target, source, key) {
  const descriptor = Object.getOwnPropertyDescriptor(source, key);

  if (!descriptor || !descriptor.enumerable) {
    return;
  }

  Object.defineProperty(target, key, {
    value: source[key],
    writable: true,
    enumerable: true,
    configurable: true,
  });
}

/**
 * Normalise a single quality entry.
 *
 * Accepted forms:
 * - positive integer height: 360
 * - numeric string: "360"
 * - quality label: "360p" or "720p60"
 * - object: { height: 360, label: "360p", id: "medium", ...metadata }
 *
 * Objects keep their original label, id, and additional metadata so adapters
 * can map the decision back to a platform-specific representation. Invalid
 * entries return null.
 *
 * Metadata contract:
 * - `height`, `label`, and `id` are normalized independently.
 * - Every other enumerable own property of an object entry is shallow-copied
 *   into `metadata`.
 * - The metadata object itself is new; nested values are shared by reference
 *   and are never mutated by this engine.
 * - Primitive entries receive an empty metadata object.
 *
 * Label contract:
 * - If label is missing or empty, a canonical label is generated.
 * - If label contains a parseable quality height that conflicts with height,
 *   the canonical label is used instead of the misleading label.
 * - If label is consistent or has no parseable height, it is preserved after
 *   trimming.
 * - Frame-rate labels such as "720p60" are preserved when their height matches.
 *
 * @param {unknown} entry
 * @returns {{height: number, label: string, id: string|number|null, metadata: Record<string, unknown>}|null}
 */
function normalizeQuality(entry) {
  let height = null;
  let label = null;
  let id = null;
  const metadata = {};

  if (isPlainObject(entry)) {
    height = parseQualityHeight(entry.height);

    if (height === null) {
      return null;
    }

    if (typeof entry.label === 'string' && entry.label.trim() !== '') {
      const candidateLabel = entry.label.trim();
      const labelHeight = parseQualityHeight(candidateLabel);

      if (labelHeight !== null && labelHeight !== height) {
        label = null;
      } else {
        label = candidateLabel;
      }
    }

    if (
      (typeof entry.id === 'string' && entry.id !== '') ||
      (typeof entry.id === 'number' && Number.isFinite(entry.id))
    ) {
      id = entry.id;
    }

    if (isPlainObject(entry.metadata)) {
      for (const key of Object.keys(entry.metadata)) {
        copyOwnEnumerableProperty(metadata, entry.metadata, key);
      }
    }

    for (const key of Object.keys(entry)) {
      if (
        key !== 'height' &&
        key !== 'label' &&
        key !== 'id' &&
        key !== 'metadata'
      ) {
        copyOwnEnumerableProperty(metadata, entry, key);
      }
    }
  } else {
    height = parseQualityHeight(entry);

    if (height === null) {
      return null;
    }
  }

  return {
    height,
    label: label ?? `${height}p`,
    id,
    metadata,
  };
}

/**
 * Normalise a platform quality list.
 *
 * Invalid entries are ignored. When the same height appears more than once,
 * the first valid occurrence wins; later duplicates are dropped. The result is
 * sorted by height ascending and never contains duplicates.
 *
 * @param {unknown} availableQualities
 * @returns {Array<{height: number, label: string, id: string|number|null, metadata: Record<string, unknown>}>}
 */
export function normalizeQualities(availableQualities) {
  if (!Array.isArray(availableQualities)) {
    return [];
  }

  const byHeight = new Map();

  for (const entry of availableQualities) {
    const quality = normalizeQuality(entry);

    if (quality !== null && !byHeight.has(quality.height)) {
      byHeight.set(quality.height, quality);
    }
  }

  return Array.from(byHeight.values()).sort((a, b) => a.height - b.height);
}

/**
 * Resolve the best available level for a requested height.
 *
 * Policy:
 * - Exact height present: return it (defensive guard for direct callers).
 * - Data Saver ON: nearest lower, else the lowest available.
 * - Data Saver OFF: nearest higher, else the highest available.
 * - No valid levels: status "no-available-quality".
 *
 * @param {{
 *   requestedHeight?: unknown,
 *   availableQualities?: unknown,
 *   dataSaverEnabled?: boolean,
 * }} [options]
 * @returns {{
 *   status: string,
 *   requestedHeight: number|null,
 *   selectedHeight: number|null,
 *   selectedQuality: {height: number, label: string, id: string|number|null, metadata: Record<string, unknown>}|null,
 *   strategy: string,
 *   usedFallback: boolean,
 *   dataSaverEnabled: boolean,
 *   availableQualities: Array<{height: number, label: string, id: string|number|null, metadata: Record<string, unknown>}>,
 *   reason: string|null,
 * }}
 */
export function resolveFallback(options = {}) {
  const source = isPlainObject(options) ? options : {};
  const requestedHeight = parseQualityHeight(source.requestedHeight);
  const available = normalizeQualities(source.availableQualities);

  let dataSaverEnabled;

  if (source.dataSaverEnabled === undefined) {
    dataSaverEnabled = DEFAULT_SETTINGS.dataSaver;
  } else if (source.dataSaverEnabled === true) {
    dataSaverEnabled = true;
  } else if (source.dataSaverEnabled === false) {
    dataSaverEnabled = false;
  } else if (requestedHeight !== null) {
    return {
      status: FALLBACK_STATUS.INVALID_REQUEST,
      requestedHeight,
      selectedHeight: null,
      selectedQuality: null,
      strategy: FALLBACK_STRATEGIES.INVALID_REQUEST,
      usedFallback: false,
      dataSaverEnabled: false,
      availableQualities: available,
      reason: 'dataSaverEnabled must be a boolean or omitted.',
    };
  } else {
    dataSaverEnabled = false;
  }

  if (requestedHeight === null) {
    return {
      status: FALLBACK_STATUS.INVALID_REQUEST,
      requestedHeight: null,
      selectedHeight: null,
      selectedQuality: null,
      strategy: FALLBACK_STRATEGIES.INVALID_REQUEST,
      usedFallback: false,
      dataSaverEnabled,
      availableQualities: available,
      reason:
        'requestedHeight must be a positive integer height (for example 360, "360", or "360p").',
    };
  }

  if (available.length === 0) {
    return {
      status: FALLBACK_STATUS.NO_AVAILABLE_QUALITY,
      requestedHeight,
      selectedHeight: null,
      selectedQuality: null,
      strategy: FALLBACK_STRATEGIES.NO_AVAILABLE_QUALITY,
      usedFallback: false,
      dataSaverEnabled,
      availableQualities: available,
      reason: 'availableQualities did not contain any valid positive height.',
    };
  }

  const exact = available.find((quality) => quality.height === requestedHeight);

  if (exact) {
    return {
      status: FALLBACK_STATUS.SELECTED,
      requestedHeight,
      selectedHeight: exact.height,
      selectedQuality: exact,
      strategy: FALLBACK_STRATEGIES.EXACT,
      usedFallback: false,
      dataSaverEnabled,
      availableQualities: available,
      reason: null,
    };
  }

  const lower = available.filter((quality) => quality.height < requestedHeight);
  const higher = available.filter((quality) => quality.height > requestedHeight);

  let selected;
  let strategy;

  if (dataSaverEnabled) {
    if (lower.length > 0) {
      selected = lower[lower.length - 1];
      strategy = FALLBACK_STRATEGIES.NEAREST_LOWER;
    } else {
      selected = available[0];
      strategy = FALLBACK_STRATEGIES.LOWEST_AVAILABLE;
    }
  } else if (higher.length > 0) {
    selected = higher[0];
    strategy = FALLBACK_STRATEGIES.NEAREST_HIGHER;
  } else {
    selected = available[available.length - 1];
    strategy = FALLBACK_STRATEGIES.HIGHEST_AVAILABLE;
  }

  return {
    status: FALLBACK_STATUS.SELECTED,
    requestedHeight,
    selectedHeight: selected.height,
    selectedQuality: selected,
    strategy,
    usedFallback: true,
    dataSaverEnabled,
    availableQualities: available,
    reason: null,
  };
}
