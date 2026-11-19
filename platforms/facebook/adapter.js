/**
 * Facebook Platform Adapter — scaffold only, integration not started.
 *
 * Responsibility (future):
 * - Detect the active video and its player instance.
 * - Report available quality levels to core/quality-engine.
 * - Apply a requested level through the player controls.
 * - Emit events for: new video, quality menu change, manual user change.
 *
 * Planned adapter contract (to be implemented consistently for every platform):
 * - getVideoId()
 * - getAvailableLevels()
 * - getCurrentLevel()
 * - applyLevel(level)
 * - subscribe(listener)
 *
 * Status: NOT IMPLEMENTED. No host permissions or content scripts are declared
 * for Facebook in this phase, so this module is never injected.
 */

export {};
