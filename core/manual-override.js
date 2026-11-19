/**
 * Manual Override — scaffold only, intentionally not implemented.
 *
 * Responsibility (future):
 * - Detect that the user changed quality manually inside the current video.
 * - Remember that choice for the current video session only.
 * - Signal quality-engine to stop automatic control for that session.
 * - Clear the override automatically when a new video starts.
 *
 * Planned public surface (to be added in the integration phase):
 * - registerManualChange(level)
 * - isOverridden()
 * - clearForNewVideo()
 *
 * Boundaries:
 * - Session state only; nothing here is persisted across videos.
 * - Detection of manual changes comes from a platform adapter event.
 *
 * Status: NOT IMPLEMENTED.
 */

export {};
