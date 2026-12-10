/**
 * YouTube logic tests (VQC-006).
 *
 * Loaded by the existing quality-engine test runner so the original
 * engine + manual-override tests and these tests execute together.
 */

import {
  CLASSIFY_WINDOW_MS,
  USER_CHOICE_WINDOW_MS,
  TOKEN_TO_HEIGHT,
  heightForToken,
  tokenForHeight,
  createYoutubeState,
  resetStateForVideo,
  recordApply,
  deriveAvailableQualities,
  classifyQualityEvent,
  interpretMenuClick,
  resolveUserChoice,
  evaluate,
} from '../platforms/youtube/youtube-logic.js';

/**
 * Register the YouTube logic tests.
 *
 * @param {{
 *   test: (name: string, fn: () => void) => void,
 *   assert: (condition: unknown, message: string) => void,
 *   assertEqual: (actual: unknown, expected: unknown, label?: string) => void,
 *   assertDeepEqual: (actual: unknown, expected: unknown, label?: string) => void,
 * }} helpers
 */
export function registerYoutubeLogicTests({
  test,
  assert,
  assertEqual,
  assertDeepEqual,
}) {
  const playable = (quality) => ({ quality, qualityLabel: quality, isPlayable: true });
  const settings = (overrides = {}) => ({
    enabled: true,
    preferredQuality: 720,
    dataSaver: true,
    ...overrides,
  });
  const snapshot720 = (currentQuality = 'unknown') => ({
    levels: ['hd720', 'medium', 'auto'],
    data: [playable('hd720'), playable('medium')],
    currentQuality,
  });

  /* ---------------------------------------------------------------- */
  /* Token mapping and derivation                                      */
  /* ---------------------------------------------------------------- */

  test('youtube logic: every known token maps to its height', () => {
    const snapshot = {
      levels: ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny', 'auto'],
      data: ['hd1080', 'hd720', 'large', 'medium', 'small', 'tiny'].map(playable),
      currentQuality: 'unknown',
    };
    assertDeepEqual(
      deriveAvailableQualities(snapshot),
      [
        { height: 144, token: 'tiny' },
        { height: 240, token: 'small' },
        { height: 360, token: 'medium' },
        { height: 480, token: 'large' },
        { height: 720, token: 'hd720' },
        { height: 1080, token: 'hd1080' },
      ],
      'derived qualities',
    );
    for (const [token, height] of Object.entries(TOKEN_TO_HEIGHT)) {
      assertEqual(heightForToken(token), height, `heightForToken(${token})`);
      assertEqual(tokenForHeight(height), token, `tokenForHeight(${height})`);
    }
  });

  test('youtube logic: unknown tokens are ignored, never guessed', () => {
    assertEqual(heightForToken('hd2160'), null, 'unknown token height');
    assertEqual(heightForToken('auto'), null, 'auto height');
    assertEqual(heightForToken(''), null, 'empty token height');
    assertEqual(heightForToken(null), null, 'null token height');
    assertEqual(tokenForHeight(2160), null, 'unknown height token');
    assertDeepEqual(
      deriveAvailableQualities({
        levels: ['hd9999', 'weird', 'medium'],
        data: [playable('hd9999'), playable('medium')],
        currentQuality: 'unknown',
      }),
      [{ height: 360, token: 'medium' }],
      'derived with unknown token',
    );
  });

  test('youtube logic: duplicates are removed keeping the first entry', () => {
    assertDeepEqual(
      deriveAvailableQualities({
        levels: [],
        data: [playable('hd720'), playable('hd720'), playable('medium'), playable('medium')],
        currentQuality: 'unknown',
      }),
      [
        { height: 360, token: 'medium' },
        { height: 720, token: 'hd720' },
      ],
      'deduplicated qualities',
    );
  });

  test('youtube logic: non-playable entries are removed', () => {
    assertDeepEqual(
      deriveAvailableQualities({
        levels: [],
        data: [
          { quality: 'hd1080', qualityLabel: '1080p Premium', isPlayable: false },
          playable('hd720'),
          { quality: 'medium', qualityLabel: '360p', isPlayable: 1 },
        ],
        currentQuality: 'unknown',
      }),
      [{ height: 720, token: 'hd720' }],
      'playable-only qualities',
    );
  });

  test('youtube logic: the auto token is always removed', () => {
    assertDeepEqual(
      deriveAvailableQualities({
        levels: ['hd720', 'auto'],
        data: [playable('auto'), playable('hd720')],
        currentQuality: 'unknown',
      }),
      [{ height: 720, token: 'hd720' }],
      'qualities without auto (data)',
    );
    assertDeepEqual(
      deriveAvailableQualities({ levels: ['auto', 'medium'], data: null, currentQuality: null }),
      [{ height: 360, token: 'medium' }],
      'qualities without auto (levels fallback)',
    );
  });

  test('youtube logic: missing data falls back to levels minus auto', () => {
    assertDeepEqual(
      deriveAvailableQualities({
        levels: ['hd720', 'large', 'auto', 'hd720'],
        data: null,
        currentQuality: 'unknown',
      }),
      [
        { height: 480, token: 'large' },
        { height: 720, token: 'hd720' },
      ],
      'levels fallback qualities',
    );
  });

  test('youtube logic: empty data falls back to levels', () => {
    assertDeepEqual(
      deriveAvailableQualities({ levels: ['small'], data: [], currentQuality: null }),
      [{ height: 240, token: 'small' }],
      'empty-data fallback qualities',
    );
  });

  test('youtube logic: present data with nothing playable yields an empty list', () => {
    assertDeepEqual(
      deriveAvailableQualities({
        levels: ['hd720'],
        data: [{ quality: 'hd720', qualityLabel: '720p', isPlayable: false }],
        currentQuality: 'unknown',
      }),
      [],
      'no fallback when data is present',
    );
    assertDeepEqual(deriveAvailableQualities(null), [], 'null snapshot');
    assertDeepEqual(deriveAvailableQualities({}), [], 'empty snapshot');
  });

  test('youtube logic: derivation does not mutate the snapshot', () => {
    const snapshot = {
      levels: ['hd720', 'auto'],
      data: [playable('hd720'), { quality: 'medium', qualityLabel: '360p', isPlayable: false }],
      currentQuality: 'hd720',
    };
    const before = JSON.parse(JSON.stringify(snapshot));
    deriveAvailableQualities(snapshot);
    assertDeepEqual(snapshot, before, 'snapshot unchanged');
  });

  /* ---------------------------------------------------------------- */
  /* Event classification                                              */
  /* ---------------------------------------------------------------- */

  test('youtube logic: matching event shortly after our apply is extension', () => {
    const state = recordApply(createYoutubeState('video-a'), 'hd720', 1000);
    assertEqual(
      classifyQualityEvent(state, { token: 'hd720' }, 1150),
      'extension',
      'classification',
    );
  });

  test('youtube logic: extension window includes 5000 ms and excludes 5001 ms', () => {
    assertEqual(CLASSIFY_WINDOW_MS, 5000, 'classification window constant');
    const state = recordApply(createYoutubeState('video-a'), 'hd720', 1000);
    assertEqual(
      classifyQualityEvent(state, { token: 'hd720' }, 6000),
      'extension',
      'at boundary',
    );
    assertEqual(
      classifyQualityEvent(state, { token: 'hd720' }, 6001),
      'platform',
      'past boundary',
    );
  });

  test('youtube logic: different token after our apply is not extension', () => {
    const state = recordApply(createYoutubeState('video-a'), 'hd720', 1000);
    assertEqual(
      classifyQualityEvent(state, { token: 'medium' }, 1100),
      'platform',
      'non-matching token',
    );
  });

  test('youtube logic: event shortly after a menu click is user', () => {
    const { state } = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 1, itemCount: 3, isLast: false },
      2000,
    );
    assertEqual(classifyQualityEvent(state, { token: 'large' }, 2150), 'user', 'after click');
    assertEqual(classifyQualityEvent(state, { token: null }, 2200), 'user', 'unknown token after click');
  });

  test('youtube logic: user window includes 5000 ms and excludes 5001 ms', () => {
    const { state } = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 0, itemCount: 3, isLast: false },
      2000,
    );
    assertEqual(classifyQualityEvent(state, { token: 'large' }, 7000), 'user', 'at boundary');
    assertEqual(
      classifyQualityEvent(state, { token: 'large' }, 7001),
      'platform',
      'past boundary',
    );
  });

  test('youtube logic: unrelated events are platform', () => {
    assertEqual(
      classifyQualityEvent(createYoutubeState('video-a'), { token: 'hd720' }, 5000),
      'platform',
      'no apply, no click',
    );
    const applied = recordApply(createYoutubeState('video-a'), 'hd720', 1000);
    assertEqual(
      classifyQualityEvent(applied, { token: 'hd720' }, 500),
      'platform',
      'event before the apply',
    );
    assertEqual(classifyQualityEvent(null, null, null), 'platform', 'malformed inputs');
  });

  /* ---------------------------------------------------------------- */
  /* Menu clicks and user-choice resolution                            */
  /* ---------------------------------------------------------------- */

  test('youtube logic: clicking the last item chooses Auto', () => {
    const result = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 2, itemCount: 3, isLast: true },
      3000,
    );
    assertEqual(result.kind, 'auto', 'kind');
    assertDeepEqual(result.choice, { kind: 'auto' }, 'choice');
    assertDeepEqual(result.state.manualChoice, { kind: 'auto' }, 'state choice');
    assertEqual(result.state.userChoiceWindow, null, 'no pending window');
    assertEqual(result.state.lastClickAt, 3000, 'click time recorded');
  });

  test('youtube logic: last index without isLast still chooses Auto', () => {
    const result = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 4, itemCount: 5 },
      3000,
    );
    assertEqual(result.kind, 'auto', 'kind');
    assertDeepEqual(result.choice, { kind: 'auto' }, 'choice');
  });

  test('youtube logic: a non-last click opens a user-choice window', () => {
    assertEqual(USER_CHOICE_WINDOW_MS, 5000, 'user-choice window constant');
    const result = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 1, itemCount: 5, isLast: false },
      3000,
    );
    assertEqual(result.kind, 'pending', 'kind');
    assertEqual(result.choice, null, 'no immediate choice');
    assertDeepEqual(
      result.state.userChoiceWindow,
      { startedAt: 3000, deadline: 8000 },
      'window',
    );
  });

  test('youtube logic: first known event in the window resolves the choice', () => {
    const clicked = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 1, itemCount: 5, isLast: false },
      3000,
    );
    const resolved = resolveUserChoice(clicked.state, { eventToken: 'large' }, 3400);
    assertDeepEqual(resolved.choice, { kind: 'height', height: 480 }, 'choice');
    assertDeepEqual(resolved.state.manualChoice, { kind: 'height', height: 480 }, 'state choice');
    assertEqual(resolved.state.userChoiceWindow, null, 'window closed');
  });

  test('youtube logic: unknown event token leaves the window pending', () => {
    const clicked = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 1, itemCount: 5, isLast: false },
      3000,
    );
    const resolved = resolveUserChoice(clicked.state, { eventToken: 'unknown' }, 3400);
    assertEqual(resolved.choice, null, 'no choice yet');
    assert(resolved.state.userChoiceWindow !== null, 'window still open');
    const late = resolveUserChoice(clicked.state, { eventToken: 'large' }, 8001);
    assertEqual(late.choice, null, 'event after deadline does not resolve');
  });

  test('youtube logic: window end resolves from a known current quality', () => {
    const clicked = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 0, itemCount: 5, isLast: false },
      3000,
    );
    const resolved = resolveUserChoice(
      clicked.state,
      { currentQuality: 'medium', atWindowEnd: true },
      8000,
    );
    assertDeepEqual(resolved.choice, { kind: 'height', height: 360 }, 'choice');
    assertDeepEqual(resolved.state.manualChoice, { kind: 'height', height: 360 }, 'state choice');
  });

  test('youtube logic: window end without a known quality holds Auto', () => {
    const clicked = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 0, itemCount: 5, isLast: false },
      3000,
    );
    for (const currentQuality of ['unknown', 'auto', null]) {
      const resolved = resolveUserChoice(
        clicked.state,
        { currentQuality, atWindowEnd: true },
        8000,
      );
      assertDeepEqual(resolved.choice, { kind: 'auto' }, `hold for ${String(currentQuality)}`);
      assertDeepEqual(resolved.state.manualChoice, { kind: 'auto' }, 'state choice');
    }
  });

  /* ---------------------------------------------------------------- */
  /* Per-video reset                                                   */
  /* ---------------------------------------------------------------- */

  test('youtube logic: changing the video resets all per-video state', () => {
    let state = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 2, itemCount: 3, isLast: true },
      1000,
    ).state;
    state = recordApply(state, 'hd720', 1100);
    const reset = resetStateForVideo(state, 'video-b');
    assertEqual(reset.videoKey, 'video-b', 'new key');
    assertEqual(reset.manualChoice, null, 'override cleared');
    assertEqual(reset.userChoiceWindow, null, 'window cleared');
    assertEqual(reset.lastApplyAt, null, 'apply time cleared');
    assertEqual(reset.lastApplyToken, null, 'apply token cleared');
    assertEqual(reset.lastClickAt, null, 'click time cleared');
  });

  test('youtube logic: the same video keeps its state', () => {
    const clicked = interpretMenuClick(
      createYoutubeState('video-a'),
      { itemIndex: 2, itemCount: 3, isLast: true },
      1000,
    ).state;
    const applied = recordApply(clicked, 'hd720', 1100);
    const kept = resetStateForVideo(applied, 'video-a');
    assertDeepEqual(kept.manualChoice, { kind: 'auto' }, 'override kept');
    assertEqual(kept.lastApplyToken, 'hd720', 'apply kept');
    const nulled = resetStateForVideo(applied, null);
    assertEqual(nulled.videoKey, null, 'unknown key state');
    assertEqual(nulled.manualChoice, null, 'override cleared for unknown key');
  });

  /* ---------------------------------------------------------------- */
  /* Stateless orchestration                                           */
  /* ---------------------------------------------------------------- */

  test('youtube logic: global policy applies even when current equals target', () => {
    const result = evaluate(
      createYoutubeState('video-a'),
      { type: 'snapshot', videoKey: 'video-a', now: 1000, snapshot: snapshot720('hd720') },
      settings(),
    );
    assertEqual(result.decision.apply, true, 'apply');
    assertEqual(result.decision.token, 'hd720', 'token');
    assertEqual(result.decision.height, 720, 'height');
  });

  test('youtube logic: unavailable preferred height falls back using data saver', () => {
    const on = evaluate(
      createYoutubeState('video-a'),
      { type: 'snapshot', videoKey: 'video-a', now: 1000, snapshot: snapshot720() },
      settings({ preferredQuality: 1080, dataSaver: true }),
    );
    assertEqual(on.decision.apply, true, 'apply (saver on)');
    assertEqual(on.decision.token, 'hd720', 'nearest lower token');

    const off = evaluate(
      createYoutubeState('video-a'),
      { type: 'snapshot', videoKey: 'video-a', now: 1000, snapshot: snapshot720() },
      settings({ preferredQuality: 144, dataSaver: false }),
    );
    assertEqual(off.decision.apply, true, 'apply (saver off)');
    assertEqual(off.decision.token, 'medium', 'nearest higher token');
  });

  test('youtube logic: disabled and Auto settings apply nothing', () => {
    const disabled = evaluate(
      createYoutubeState('video-a'),
      { type: 'snapshot', videoKey: 'video-a', now: 1000, snapshot: snapshot720() },
      settings({ enabled: false }),
    );
    assertEqual(disabled.decision.apply, false, 'disabled apply');
    assertEqual(disabled.decision.reason, 'disabled', 'disabled reason');

    for (const preferredQuality of [null, 'auto']) {
      const auto = evaluate(
        createYoutubeState('video-a'),
        { type: 'snapshot', videoKey: 'video-a', now: 1000, snapshot: snapshot720() },
        settings({ preferredQuality }),
      );
      assertEqual(auto.decision.apply, false, `auto apply for ${String(preferredQuality)}`);
    }
  });

  test('youtube logic: empty derived list applies nothing', () => {
    const result = evaluate(
      createYoutubeState('video-a'),
      {
        type: 'snapshot',
        videoKey: 'video-a',
        now: 1000,
        snapshot: { levels: ['auto'], data: null, currentQuality: 'unknown' },
      },
      settings(),
    );
    assertEqual(result.decision.apply, false, 'apply');
    assertEqual(result.decision.reason, 'no-available-quality', 'reason');
  });

  test('youtube logic: platform events never create an override', () => {
    const observed = evaluate(
      createYoutubeState('video-a'),
      { type: 'qualityEvent', videoKey: 'video-a', now: 10000, token: 'medium', snapshot: snapshot720() },
      settings(),
    );
    assertEqual(observed.decision.apply, false, 'event itself applies nothing');
    assertEqual(observed.state.manualChoice, null, 'no override created');

    const after = evaluate(
      observed.state,
      { type: 'snapshot', videoKey: 'video-a', now: 10100, snapshot: snapshot720() },
      settings(),
    );
    assertEqual(after.decision.apply, true, 'global policy still applies');
  });

  test('youtube logic: extension events never create an override', () => {
    const state = recordApply(createYoutubeState('video-a'), 'hd720', 1000);
    const observed = evaluate(
      state,
      { type: 'qualityEvent', videoKey: 'video-a', now: 1200, token: 'hd720', snapshot: snapshot720() },
      settings(),
    );
    assertEqual(observed.state.manualChoice, null, 'no override created');
    assertEqual(observed.decision.overrideActive, false, 'override inactive');
  });

  test('youtube logic: a new video id resets the override in orchestration', () => {
    const overridden = { ...createYoutubeState('video-a'), manualChoice: { kind: 'auto' } };
    const result = evaluate(
      overridden,
      { type: 'snapshot', videoKey: 'video-b', now: 5000, snapshot: snapshot720() },
      settings(),
    );
    assertEqual(result.state.videoKey, 'video-b', 'new key');
    assertEqual(result.state.manualChoice, null, 'override cleared');
    assertEqual(result.decision.apply, true, 'global policy applies to the new video');
  });

  test('youtube logic: a settings change clears the override then applies', () => {
    const overridden = {
      ...createYoutubeState('video-a'),
      manualChoice: { kind: 'height', height: 360 },
    };
    const result = evaluate(
      overridden,
      { type: 'settingsChanged', videoKey: 'video-a', now: 5000, snapshot: snapshot720() },
      settings({ preferredQuality: 720 }),
    );
    assertEqual(result.state.manualChoice, null, 'override cleared');
    assertEqual(result.decision.apply, true, 'apply after settings change');
    assertEqual(result.decision.token, 'hd720', 'token after settings change');
  });

  test('youtube logic: last-item click blocks later applies for the video', () => {
    const clicked = evaluate(
      createYoutubeState('video-a'),
      { type: 'menuClick', videoKey: 'video-a', now: 1000, itemIndex: 2, itemCount: 3, isLast: true },
      settings(),
    );
    assertEqual(clicked.decision.apply, false, 'click applies nothing');
    assertDeepEqual(clicked.state.manualChoice, { kind: 'auto' }, 'auto override');

    const after = evaluate(
      clicked.state,
      { type: 'snapshot', videoKey: 'video-a', now: 2000, snapshot: snapshot720() },
      settings(),
    );
    assertEqual(after.decision.apply, false, 'snapshot blocked');
    assertEqual(after.decision.reason, 'manual-auto', 'blocked reason');
  });

  test('youtube logic: menu choice resolves from the first user event', () => {
    const clicked = evaluate(
      createYoutubeState('video-a'),
      { type: 'menuClick', videoKey: 'video-a', now: 1000, itemIndex: 1, itemCount: 3, isLast: false },
      settings(),
    );
    assertEqual(clicked.decision.userChoiceDeadline, 6000, 'deadline exposed');

    const resolved = evaluate(
      clicked.state,
      { type: 'qualityEvent', videoKey: 'video-a', now: 1400, token: 'large', snapshot: snapshot720() },
      settings(),
    );
    assertEqual(resolved.decision.reason, 'user-choice-resolved', 'resolved reason');
    assertDeepEqual(resolved.state.manualChoice, { kind: 'height', height: 480 }, 'choice');

    const after = evaluate(
      resolved.state,
      { type: 'snapshot', videoKey: 'video-a', now: 2000, snapshot: snapshot720() },
      settings(),
    );
    assertEqual(after.decision.apply, false, 'override blocks the global policy');
  });

  test('youtube logic: choice timeout resolves or holds without applying', () => {
    const clicked = evaluate(
      createYoutubeState('video-a'),
      { type: 'menuClick', videoKey: 'video-a', now: 1000, itemIndex: 1, itemCount: 3, isLast: false },
      settings(),
    );
    const timedOut = evaluate(
      clicked.state,
      {
        type: 'userChoiceTimeout',
        videoKey: 'video-a',
        now: 6000,
        currentQuality: 'medium',
        snapshot: snapshot720(),
      },
      settings(),
    );
    assertDeepEqual(timedOut.state.manualChoice, { kind: 'height', height: 360 }, 'timeout choice');

    const held = evaluate(
      clicked.state,
      {
        type: 'userChoiceTimeout',
        videoKey: 'video-a',
        now: 6000,
        currentQuality: 'unknown',
        snapshot: snapshot720(),
      },
      settings(),
    );
    assertDeepEqual(held.state.manualChoice, { kind: 'auto' }, 'timeout hold');
    assertEqual(held.decision.apply, false, 'hold applies nothing');
  });

  test('youtube logic: malformed orchestration inputs do not throw', () => {
    const empty = evaluate(null, null, null);
    assertEqual(empty.decision.apply, false, 'empty apply');
    const unknown = evaluate(createYoutubeState('video-a'), { type: 'nope', videoKey: 'video-a', now: 1 }, settings());
    assertEqual(unknown.decision.reason, 'unknown-input', 'unknown input reason');
    const pending = interpretMenuClick(null, null, null);
    assertEqual(pending.kind, 'pending', 'malformed click kind');
  });
}
