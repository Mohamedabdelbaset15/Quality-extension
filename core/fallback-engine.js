/**
 * Fallback Engine — scaffold only, intentionally not implemented.
 *
 * Responsibility (future):
 * - Given a preferred quality and the levels actually available, choose the
 *   closest match using a deterministic policy.
 * - Data Saver enabled: prefer the nearest *lower* quality.
 * - Data Saver disabled: prefer the nearest *higher* quality.
 * - Stay stable: never re-apply a level the player has already rejected.
 *
 * Planned public surface (to be added in the integration phase):
 * - resolveLevel({ preferred, available, dataSaver })
 * - sortLevels(levels)
 *
 * Boundaries:
 * - Pure decision logic only: no DOM, no storage, no network.
 * - Used by quality-engine; it does not call platform adapters itself.
 *
 * Status: NOT IMPLEMENTED.
 */

export {};
