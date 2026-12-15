/**
 * YouTube platform service adapter.
 *
 * Adapts the existing pure evaluate() step to the generic platform
 * handler contract used by platforms/registry.js. No logic lives here:
 * the coordinator already sends { state, input } and expects
 * { state, decision } back, exactly as evaluate() provides.
 */

import { evaluate } from './youtube-logic.js';

/**
 * Handle one platform evaluate message for YouTube.
 *
 * @param {{state?: unknown, input?: unknown}} message
 * @param {unknown} settings Current settings (read by the service worker).
 * @returns {{state: object, decision: object}}
 */
export function handleMessage(message, settings) {
  const source = message && typeof message === 'object' ? message : {};
  return evaluate(source.state ?? null, source.input ?? {}, settings);
}
