/**
 * Shared, generic helpers.
 *
 * Only small pure functions belong here. Platform-specific behaviour must stay
 * in /platforms, and quality/fallback decisions must stay in /core.
 */

/**
 * Clamp a number into the inclusive [min, max] range.
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * True when the value is a plain object.
 *
 * A plain object is an object whose prototype is Object.prototype or null.
 * Arrays, Date, Map, Set, RegExp, class instances, and all primitives are
 * rejected. This matches the function name and keeps the engine free of
 * platform-specific or class-based inputs.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPlainObject(value) {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * Parse a quality height from a number or label.
 *
 * Accepted forms:
 * - positive safe integer: 360
 * - numeric string: "360"
 * - quality label: "360p", "720p60", "1080P"
 *
 * Returns null for anything else, including zero, negative numbers, decimals,
 * NaN, Infinity, "auto", and empty strings. This is a parsing helper only; it
 * makes no quality-selection decision.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function parseQualityHeight(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0 ? value : null;
  }

  if (typeof value !== 'string') {
    return null;
  }

  const trimmed = value.trim();
  const match = trimmed.match(/^(\d+)p(?:\d+)?$/i) ?? trimmed.match(/^(\d+)$/);

  if (!match) {
    return null;
  }

  const height = Number(match[1]);
  return Number.isSafeInteger(height) && height > 0 ? height : null;
}
