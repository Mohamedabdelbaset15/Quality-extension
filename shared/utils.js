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
 * True when the value is a non-null, non-array object.
 * @param {unknown} value
 * @returns {boolean}
 */
export function isPlainObject(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse a quality label such as "1080p", "720p60" or "144p" into its height.
 * Returns null when the label does not start with a pixel height.
 * This is a parsing helper only; it makes no quality-selection decision.
 * @param {string} label
 * @returns {number|null}
 */
export function parseQualityHeight(label) {
  if (typeof label !== 'string') {
    return null;
  }

  const match = label.trim().match(/^(\d{3,4})p(?:\d+)?$/i);
  return match ? Number(match[1]) : null;
}
