/**
 * Manual Override — minimal pure-logic implementation (VQC-005).
 *
 * Responsibility:
 * - Remember a manual quality choice for the current video only.
 * - Ignore quality-change events that were not caused by the user.
 * - Suppress the global quality policy while an override is active.
 * - Keep an unavailable manual height until it becomes available again.
 * - Clear the override when the video cannot be proven to be the same one.
 *
 * Boundaries:
 * - No DOM, chrome.* APIs, timers, storage, network, or adapter contract.
 * - Inputs are never mutated; state and decision objects are new objects.
 * - This module does not decide where an event came from. The caller/adapter
 *   supplies `source`, and only `'user'` creates an override.
 */

import { isPlainObject, parseQualityHeight } from '../shared/utils.js';
import { normalizeQualities } from './fallback-engine.js';
import { selectQuality } from './quality-engine.js';

const SOURCE_USER = 'user';
const KIND_HEIGHT = 'height';
const KIND_AUTO = 'auto';

/**
 * Normalise a video key. Only a non-empty string identifies a video; anything
 * else is treated as unknown (`null`).
 *
 * @param {unknown} value
 * @returns {string|null}
 */
function normalizeVideoKey(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * Normalise a manual choice into a new plain object.
 *
 * Accepted forms:
 * - `{ kind: 'height', height: 720 }`
 * - `{ kind: 'auto' }`
 *
 * @param {unknown} choice
 * @returns {{kind: 'height', height: number}|{kind: 'auto'}|null}
 */
function normalizeChoice(choice) {
  if (!isPlainObject(choice)) {
    return null;
  }

  if (choice.kind === KIND_AUTO) {
    return { kind: KIND_AUTO };
  }

  if (choice.kind === KIND_HEIGHT) {
    const height = parseQualityHeight(choice.height);
    return height === null ? null : { kind: KIND_HEIGHT, height };
  }

  return null;
}

/**
 * Copy a choice so callers cannot mutate internal state through a reference.
 *
 * @param {{kind: 'height', height: number}|{kind: 'auto'}|null} choice
 * @returns {{kind: 'height', height: number}|{kind: 'auto'}|null}
 */
function copyChoice(choice) {
  if (choice === null) {
    return null;
  }

  return choice.kind === KIND_AUTO
    ? { kind: KIND_AUTO }
    : { kind: KIND_HEIGHT, height: choice.height };
}

/**
 * Normalise override state without throwing on malformed input.
 *
 * State shape:
 * `{ videoKey: string|null, manualChoice: {kind:'height',height}|{kind:'auto'}|null }`
 *
 * @param {unknown} state
 * @returns {{videoKey: string|null, manualChoice: {kind: 'height', height: number}|{kind: 'auto'}|null}}
 */
function normalizeState(state) {
  if (!isPlainObject(state)) {
    return { videoKey: null, manualChoice: null };
  }

  return {
    videoKey: normalizeVideoKey(state.videoKey),
    manualChoice: normalizeChoice(state.manualChoice),
  };
}

/**
 * Build a fresh decision object.
 *
 * @param {boolean} apply
 * @param {number|null} height
 * @param {string} reason
 * @param {'manual'|'global'} source
 * @param {{videoKey: string|null, manualChoice: object|null}} state
 * @param {object|null} globalResult
 * @returns {{
 *   apply: boolean,
 *   height: number|null,
 *   reason: string,
 *   source: 'manual'|'global',
 *   overrideActive: boolean,
 *   globalResult: object|null,
 * }}
 */
function createDecision(apply, height, reason, source, state, globalResult) {
  return {
    apply,
    height,
    reason,
    source,
    overrideActive: state.manualChoice !== null,
    globalResult,
  };
}

/**
 * Create an empty override state for a video.
 *
 * @param {unknown} [videoKey=null]
 * @returns {{videoKey: string|null, manualChoice: null}}
 */
export function createOverrideState(videoKey = null) {
  return {
    videoKey: normalizeVideoKey(videoKey),
    manualChoice: null,
  };
}

/**
 * Handle a video change.
 *
 * The current override is preserved only when both keys are known and equal.
 * If either key is null/unknown, the video is treated as different.
 *
 * @param {unknown} state
 * @param {unknown} videoKey
 * @returns {{videoKey: string|null, manualChoice: {kind: 'height', height: number}|{kind: 'auto'}|null}}
 */
export function handleVideoChange(state, videoKey) {
  const current = normalizeState(state);
  const nextKey = normalizeVideoKey(videoKey);
  const sameKnownVideo =
    current.videoKey !== null &&
    nextKey !== null &&
    current.videoKey === nextKey;

  return {
    videoKey: nextKey,
    manualChoice: sameKnownVideo ? copyChoice(current.manualChoice) : null,
  };
}

/**
 * Handle one quality-change event.
 *
 * Only `source: 'user'` creates or replaces a manual choice. Events from
 * `'extension'` or `'platform'` never create an override. A malformed or
 * unrelated event leaves the override unchanged (except for a supplied video
 * key change, which follows the reset rule).
 *
 * @param {unknown} state
 * @param {unknown} event
 * @returns {{videoKey: string|null, manualChoice: {kind: 'height', height: number}|{kind: 'auto'}|null}}
 */
export function handleQualityChange(state, event) {
  const current = normalizeState(state);

  if (!isPlainObject(event)) {
    return { videoKey: current.videoKey, manualChoice: copyChoice(current.manualChoice) };
  }

  const next =
    Object.prototype.hasOwnProperty.call(event, 'videoKey')
      ? handleVideoChange(current, event.videoKey)
      : { videoKey: current.videoKey, manualChoice: copyChoice(current.manualChoice) };

  const choice = normalizeChoice(event.quality);

  if (event.source === SOURCE_USER && choice !== null) {
    return {
      videoKey: next.videoKey,
      manualChoice: choice,
    };
  }

  return {
    videoKey: next.videoKey,
    manualChoice: copyChoice(next.manualChoice),
  };
}

/**
 * Return whether an override exists for the current state.
 *
 * @param {unknown} state
 * @returns {boolean}
 */
export function isOverrideActive(state) {
  return normalizeState(state).manualChoice !== null;
}

/**
 * Return a copy of the current manual choice, or null.
 *
 * @param {unknown} state
 * @returns {{kind: 'height', height: number}|{kind: 'auto'}|null}
 */
export function getManualChoice(state) {
  return copyChoice(normalizeState(state).manualChoice);
}

/**
 * Resolve what the caller should do for the current state.
 *
 * An active override never falls back to the global policy. An unavailable
 * manual height keeps the override and returns `apply: false`; when it becomes
 * available again, `apply: true` is returned unless the player is already at
 * that height.
 *
 * "Restore once" relies on the caller passing `currentHeight` after applying
 * the decision. If `currentHeight` is omitted or invalid, an available manual
 * height returns `apply: true` on every call.
 *
 * Without an override, `selectQuality()` supplies the global-policy result.
 *
 * @param {unknown} state
 * @param {{
 *   requestedHeight?: unknown,
 *   availableQualities?: unknown,
 *   dataSaverEnabled?: unknown,
 *   currentHeight?: unknown,
 * }} [options]
 * @returns {{
 *   apply: boolean,
 *   height: number|null,
 *   reason: string,
 *   source: 'manual'|'global',
 *   overrideActive: boolean,
 *   globalResult: object|null,
 * }}
 */
export function resolveOverrideDecision(state, options = {}) {
  const current = normalizeState(state);
  const input = isPlainObject(options) ? options : {};
  const currentHeight = parseQualityHeight(input.currentHeight);
  const manual = current.manualChoice;

  if (manual !== null) {
    if (manual.kind === KIND_AUTO) {
      return createDecision(false, null, 'manual-auto', 'manual', current, null);
    }

    const available = normalizeQualities(input.availableQualities);
    const isAvailable = available.some(
      (quality) => quality.height === manual.height,
    );

    if (!isAvailable) {
      return createDecision(
        false,
        null,
        'manual-unavailable',
        'manual',
        current,
        null,
      );
    }

    if (currentHeight === manual.height) {
      return createDecision(
        false,
        manual.height,
        'already-at-target',
        'manual',
        current,
        null,
      );
    }

    return createDecision(
      true,
      manual.height,
      'manual-height',
      'manual',
      current,
      null,
    );
  }

  const globalResult = selectQuality({
    requestedHeight: input.requestedHeight,
    availableQualities: input.availableQualities,
    dataSaverEnabled: input.dataSaverEnabled,
  });

  if (globalResult.status === 'selected') {
    if (globalResult.selectedHeight === currentHeight) {
      return createDecision(
        false,
        globalResult.selectedHeight,
        'already-at-target',
        'global',
        current,
        globalResult,
      );
    }

    return createDecision(
      true,
      globalResult.selectedHeight,
      'global-policy',
      'global',
      current,
      globalResult,
    );
  }

  return createDecision(
    false,
    null,
    `global-${globalResult.status}`,
    'global',
    current,
    globalResult,
  );
}
