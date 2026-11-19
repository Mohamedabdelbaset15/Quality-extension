/**
 * Quality Engine — public entry point for quality selection.
 *
 * Responsibility:
 * - Validate the selection request.
 * - Handle Auto mode (no fixed quality imposed).
 * - Return an exact match when the requested height is available.
 * - Delegate all nearest-level decisions to fallback-engine.
 * - Return one normalised result that any platform adapter can consume.
 *
 * This module is pure logic: no DOM, no storage, no network, and no
 * platform-specific selectors. It never invents a quality that is absent from
 * the normalised available list.
 */

import { isPlainObject, parseQualityHeight } from '../shared/utils.js';
import { DEFAULT_SETTINGS } from '../shared/constants.js';
import {
  FALLBACK_STRATEGIES,
  normalizeQualities,
  resolveFallback,
} from './fallback-engine.js';

/** Result statuses returned by selectQuality(). */
export const QUALITY_STATUS = Object.freeze({
  SELECTED: 'selected',
  AUTO: 'auto',
  NO_AVAILABLE_QUALITY: 'no-available-quality',
  INVALID_REQUEST: 'invalid-request',
});

/**
 * Auto means "do not impose a fixed height".
 *
 * `null` is accepted because the settings schema uses null as its default, and
 * `undefined` is accepted so callers can omit the field. The string "auto" is
 * matched case-insensitively.
 *
 * @param {unknown} requestedHeight
 * @returns {boolean}
 */
function isAutoRequest(requestedHeight) {
  if (requestedHeight === null || requestedHeight === undefined) {
    return true;
  }

  return (
    typeof requestedHeight === 'string' &&
    requestedHeight.trim().toLowerCase() === 'auto'
  );
}

/**
 * Build a result skeleton so every response has the same shape.
 * @param {{
 *   status: string,
 *   requestedHeight: number|null,
 *   dataSaverEnabled: boolean,
 *   availableQualities: Array<object>,
 *   strategy: string,
 *   usedFallback?: boolean,
 *   reason?: string|null,
 * }} base
 */
function createResult(base) {
  return {
    status: base.status,
    requestedHeight: base.requestedHeight,
    selectedHeight: null,
    selectedQuality: null,
    strategy: base.strategy,
    usedFallback: base.usedFallback ?? false,
    dataSaverEnabled: base.dataSaverEnabled,
    availableQualities: base.availableQualities,
    reason: base.reason ?? null,
  };
}

/**
 * Choose a quality level for the given request.
 *
 * Accepted requestedHeight forms:
 * - positive integer: 360
 * - numeric string: "360"
 * - quality label: "360p"
 * - Auto: "auto" (any case), null, or undefined
 *
 * Accepted availableQualities forms:
 * - array of numbers: [240, 480]
 * - array of strings: ["240p", "480p"]
 * - array of objects: [{ height: 240, label: "240p", id: "small" }]
 * - any mix of the above
 *
 * The returned selectedQuality is always an entry from the normalised
 * available list, including its original label and id.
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
 *   availableQualities: Array<{height: number, label: string, id: string|number|null}>,
 *   reason: string|null,
 * }}
 */
export function selectQuality(options = {}) {
  if (!isPlainObject(options)) {
    return createResult({
      status: QUALITY_STATUS.INVALID_REQUEST,
      requestedHeight: null,
      dataSaverEnabled: false,
      availableQualities: [],
      strategy: FALLBACK_STRATEGIES.INVALID_REQUEST,
      reason: 'selectQuality() expects an options object.',
    });
  }

  const { requestedHeight, availableQualities } = options;
  const available = normalizeQualities(availableQualities);

  let dataSaverEnabled;

  if (options.dataSaverEnabled === undefined) {
    dataSaverEnabled = DEFAULT_SETTINGS.dataSaver;
  } else if (options.dataSaverEnabled === true) {
    dataSaverEnabled = true;
  } else if (options.dataSaverEnabled === false) {
    dataSaverEnabled = false;
  } else {
    return createResult({
      status: QUALITY_STATUS.INVALID_REQUEST,
      requestedHeight: null,
      dataSaverEnabled: false,
      availableQualities: available,
      strategy: FALLBACK_STRATEGIES.INVALID_REQUEST,
      reason: 'dataSaverEnabled must be a boolean or omitted.',
    });
  }

  if (isAutoRequest(requestedHeight)) {
    return createResult({
      status: QUALITY_STATUS.AUTO,
      requestedHeight: null,
      dataSaverEnabled,
      availableQualities: available,
      strategy: 'platform-auto',
    });
  }

  const height = parseQualityHeight(requestedHeight);

  if (height === null) {
    return createResult({
      status: QUALITY_STATUS.INVALID_REQUEST,
      requestedHeight: null,
      dataSaverEnabled,
      availableQualities: available,
      strategy: FALLBACK_STRATEGIES.INVALID_REQUEST,
      reason:
        'requestedHeight must be "auto", null, or a positive integer height (for example 360, "360", or "360p").',
    });
  }

  if (available.length === 0) {
    return createResult({
      status: QUALITY_STATUS.NO_AVAILABLE_QUALITY,
      requestedHeight: height,
      dataSaverEnabled,
      availableQualities: available,
      strategy: FALLBACK_STRATEGIES.NO_AVAILABLE_QUALITY,
      reason: 'availableQualities did not contain any valid positive height.',
    });
  }

  const exact = available.find((quality) => quality.height === height);

  if (exact) {
    return {
      ...createResult({
        status: QUALITY_STATUS.SELECTED,
        requestedHeight: height,
        dataSaverEnabled,
        availableQualities: available,
        strategy: FALLBACK_STRATEGIES.EXACT,
      }),
      selectedHeight: exact.height,
      selectedQuality: exact,
    };
  }

  const fallback = resolveFallback({
    requestedHeight: height,
    availableQualities: available,
    dataSaverEnabled,
  });

  return {
    status: fallback.status,
    requestedHeight: height,
    selectedHeight: fallback.selectedHeight,
    selectedQuality: fallback.selectedQuality,
    strategy: fallback.strategy,
    usedFallback: fallback.usedFallback,
    dataSaverEnabled,
    availableQualities: fallback.availableQualities,
    reason: fallback.reason,
  };
}
