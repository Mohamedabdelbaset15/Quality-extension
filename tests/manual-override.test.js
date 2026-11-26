/**
 * Manual Override tests (VQC-005).
 *
 * This module is loaded by the existing quality-engine test runner so the
 * original 52 engine tests and the new manual-override tests execute together.
 */

import {
  createOverrideState,
  getManualChoice,
  handleQualityChange,
  handleVideoChange,
  isOverrideActive,
  resolveOverrideDecision,
} from '../core/manual-override.js';

/**
 * Register the manual-override tests.
 *
 * @param {{
 *   test: (name: string, fn: () => void) => void,
 *   assert: (condition: unknown, message: string) => void,
 *   assertEqual: (actual: unknown, expected: unknown, label?: string) => void,
 *   assertDeepEqual: (actual: unknown, expected: unknown, label?: string) => void,
 * }} helpers
 */
export function registerManualOverrideTests({
  test,
  assert,
  assertEqual,
  assertDeepEqual,
}) {
  /**
   * @param {Record<string, any>} actual
   * @param {{apply: boolean, height: number|null, reason: string, source: string, overrideActive: boolean, globalResult: object|null}} expected
   */
  function expectDecision(actual, expected) {
    assertEqual(actual.apply, expected.apply, 'apply');
    assertEqual(actual.height, expected.height, 'height');
    assertEqual(actual.reason, expected.reason, 'reason');
    assertEqual(actual.source, expected.source, 'source');
    assertEqual(actual.overrideActive, expected.overrideActive, 'overrideActive');
    assertEqual(actual.globalResult, expected.globalResult, 'globalResult');
  }

  test('manual override: user height creates a per-video override', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    assertEqual(state.videoKey, 'video-a', 'videoKey');
    assert(isOverrideActive(state), 'override should be active');
    assertDeepEqual(
      getManualChoice(state),
      { kind: 'height', height: 720 },
      'manual choice',
    );
  });

  test('manual override: extension and platform events never create overrides', () => {
    for (const source of ['extension', 'platform']) {
      const state = handleQualityChange(createOverrideState('video-a'), {
        videoKey: 'video-a',
        source,
        quality: { kind: 'height', height: 720 },
      });

      assertEqual(isOverrideActive(state), false, `override for ${source}`);
      assertEqual(getManualChoice(state), null, `choice for ${source}`);
    }
  });

  test('manual override: user Auto creates an Auto override', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'auto' },
    });

    assert(isOverrideActive(state), 'override should be active');
    assertDeepEqual(getManualChoice(state), { kind: 'auto' }, 'manual choice');
  });

  test('manual override: manual height bypasses the global policy', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const decision = resolveOverrideDecision(state, {
      requestedHeight: 360,
      availableQualities: [240, 480, 720],
      dataSaverEnabled: true,
      currentHeight: 480,
    });

    expectDecision(decision, {
      apply: true,
      height: 720,
      reason: 'manual-height',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });
  });

  test('manual override: manual Auto applies nothing', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'auto' },
    });

    const decision = resolveOverrideDecision(state, {
      requestedHeight: 360,
      availableQualities: [240, 480],
      dataSaverEnabled: true,
      currentHeight: 480,
    });

    expectDecision(decision, {
      apply: false,
      height: null,
      reason: 'manual-auto',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });
  });

  test('manual override: unavailable manual height keeps the override and applies nothing', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const decision = resolveOverrideDecision(state, {
      requestedHeight: 360,
      availableQualities: [240, 480],
      dataSaverEnabled: false,
      currentHeight: 480,
    });

    expectDecision(decision, {
      apply: false,
      height: null,
      reason: 'manual-unavailable',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });
  });

  test('manual override: manual height is restored once it becomes available again', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const unavailable = resolveOverrideDecision(state, {
      availableQualities: [240, 480],
      currentHeight: 480,
    });
    expectDecision(unavailable, {
      apply: false,
      height: null,
      reason: 'manual-unavailable',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });

    const restored = resolveOverrideDecision(state, {
      availableQualities: [240, 480, 720],
      currentHeight: 480,
    });
    expectDecision(restored, {
      apply: true,
      height: 720,
      reason: 'manual-height',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });

    const alreadyAtTarget = resolveOverrideDecision(state, {
      availableQualities: [240, 480, 720],
      currentHeight: 720,
    });
    expectDecision(alreadyAtTarget, {
      apply: false,
      height: 720,
      reason: 'already-at-target',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });
  });

  test('manual override: already-at-target manual height is not re-applied', () => {
    const state = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const decision = resolveOverrideDecision(state, {
      availableQualities: [720],
      currentHeight: 720,
    });

    expectDecision(decision, {
      apply: false,
      height: 720,
      reason: 'already-at-target',
      source: 'manual',
      overrideActive: true,
      globalResult: null,
    });
  });

  test('manual override: different non-null video resets and resumes the global policy', () => {
    const overridden = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });
    const nextVideo = handleVideoChange(overridden, 'video-b');

    assertEqual(isOverrideActive(nextVideo), false, 'override after video change');

    const decision = resolveOverrideDecision(nextVideo, {
      requestedHeight: 360,
      availableQualities: [240, 480],
      dataSaverEnabled: true,
      currentHeight: 480,
    });

    expectDecision(decision, {
      apply: true,
      height: 240,
      reason: 'global-policy',
      source: 'global',
      overrideActive: false,
      globalResult: decision.globalResult,
    });
    assertEqual(decision.globalResult.status, 'selected', 'global status');
    assertEqual(decision.globalResult.strategy, 'nearest-lower', 'global strategy');
  });

  test('manual override: null video key resets the override', () => {
    const knownVideo = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const lostIdentity = handleVideoChange(knownVideo, null);
    assertEqual(isOverrideActive(lostIdentity), false, 'override after null key');

    const unknownVideo = handleQualityChange(createOverrideState(null), {
      videoKey: null,
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });
    assertEqual(isOverrideActive(unknownVideo), true, 'override with null key');

    const resetUnknown = handleVideoChange(unknownVideo, null);
    assertEqual(
      isOverrideActive(resetUnknown),
      false,
      'override after null -> null',
    );
  });

  test('manual override: same non-null video key keeps the override', () => {
    const overridden = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });

    const sameVideo = handleVideoChange(overridden, 'video-a');

    assertEqual(isOverrideActive(sameVideo), true, 'override should remain active');
    assertDeepEqual(
      getManualChoice(sameVideo),
      { kind: 'height', height: 720 },
      'manual choice',
    );
  });

  test('manual override: state and event inputs are not mutated', () => {
    const state = createOverrideState('video-a');
    const stateBefore = { videoKey: 'video-a', manualChoice: null };
    const event = {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    };
    const eventBefore = {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    };
    const availableQualities = [
      { height: 480, label: '480p', id: 'medium' },
      { height: 720, label: '720p', id: 'large' },
    ];
    const availableBefore = [
      { height: 480, label: '480p', id: 'medium' },
      { height: 720, label: '720p', id: 'large' },
    ];

    const next = handleQualityChange(state, event);
    resolveOverrideDecision(next, {
      availableQualities,
      currentHeight: 480,
    });

    assertDeepEqual(state, stateBefore, 'state');
    assertDeepEqual(event, eventBefore, 'event');
    assertDeepEqual(availableQualities, availableBefore, 'availableQualities');
  });

  test('manual override: invalid inputs do not throw', () => {
    const emptyState = createOverrideState({});
    assertEqual(emptyState.videoKey, null, 'invalid video key');

    const badVideo = handleVideoChange(null, 'video-a');
    assertEqual(badVideo.videoKey, 'video-a', 'bad state video key');

    const badEvent = handleQualityChange(undefined, null);
    assertEqual(isOverrideActive(badEvent), false, 'bad event override');

    const badQuality = handleQualityChange({}, {
      source: 'user',
      quality: { kind: 'height', height: -1 },
    });
    assertEqual(isOverrideActive(badQuality), false, 'bad quality override');

    const decision = resolveOverrideDecision(null, null);
    assertEqual(decision.apply, false, 'bad resolve apply');
    assertEqual(decision.reason, 'global-auto', 'bad resolve reason');
  });

  test('manual override: global policy reuses selectQuality when no override exists', () => {
    const decision = resolveOverrideDecision(createOverrideState('video-a'), {
      requestedHeight: 360,
      availableQualities: [240, 480],
      dataSaverEnabled: true,
      currentHeight: 480,
    });

    expectDecision(decision, {
      apply: true,
      height: 240,
      reason: 'global-policy',
      source: 'global',
      overrideActive: false,
      globalResult: decision.globalResult,
    });
    assertEqual(decision.globalResult.status, 'selected', 'global status');
    assertEqual(decision.globalResult.strategy, 'nearest-lower', 'global strategy');
  });

  test('manual override: a later user event replaces the current manual choice', () => {
    const heightState = handleQualityChange(createOverrideState('video-a'), {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 720 },
    });
    const autoState = handleQualityChange(heightState, {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'auto' },
    });

    assertDeepEqual(getManualChoice(autoState), { kind: 'auto' }, 'auto choice');

    const replacement = handleQualityChange(autoState, {
      videoKey: 'video-a',
      source: 'user',
      quality: { kind: 'height', height: 480 },
    });

    assertDeepEqual(
      getManualChoice(replacement),
      { kind: 'height', height: 480 },
      'replacement choice',
    );
  });

  test('manual override: global policy does not re-apply when already at target', () => {
    const decision = resolveOverrideDecision(createOverrideState('video-a'), {
      requestedHeight: 360,
      availableQualities: [240, 480],
      dataSaverEnabled: true,
      currentHeight: 240,
    });

    expectDecision(decision, {
      apply: false,
      height: 240,
      reason: 'already-at-target',
      source: 'global',
      overrideActive: false,
      globalResult: decision.globalResult,
    });
  });
}
