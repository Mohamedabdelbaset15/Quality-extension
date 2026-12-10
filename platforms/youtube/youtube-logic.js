/**
 * YouTube decision logic — pure module (VQC-006).
 *
 * Responsibility:
 * - Map YouTube quality tokens to heights (unknown tokens are ignored).
 * - Derive the playable, deduplicated, auto-free quality list from a raw
 *   player snapshot.
 * - Classify quality-change events as extension / user / platform.
 * - Interpret quality-menu clicks and resolve the resulting user choice.
 * - Orchestrate one stateless step: evaluate(state, input, settings).
 *
 * Boundaries:
 * - No DOM, no chrome.* APIs, no timers, no storage, no network.
 * - Time is always passed in as a number (`now`); this module never reads
 *   a clock itself.
 * - Inputs are never mutated; returned state objects are new objects.
 *
 * The current playback quality is deliberately never used to skip a global
 * apply: callers omit `currentHeight`, so an already-equal target still
 * yields `apply: true`.
 */

import { isPlainObject } from '../../shared/utils.js';
import {
  getManualChoice,
  handleQualityChange,
  handleVideoChange,
  resolveOverrideDecision,
} from '../../core/manual-override.js';

/** Milliseconds after our own apply or a menu click during which an event is attributed. */
export const CLASSIFY_WINDOW_MS = 5000;

/** Milliseconds a non-last menu click waits for the first following quality event. */
export const USER_CHOICE_WINDOW_MS = 5000;

/** YouTube token to pixel height. Labels are never used; tokens only. */
export const TOKEN_TO_HEIGHT = Object.freeze({
  hd1080: 1080,
  hd720: 720,
  large: 480,
  medium: 360,
  small: 240,
  tiny: 144,
});

const HEIGHT_TO_TOKEN = new Map(
  Object.entries(TOKEN_TO_HEIGHT).map(([token, height]) => [height, token]),
);

/**
 * Normalise a raw token to its canonical lowercase form.
 * @param {unknown} token
 * @returns {string|null}
 */
function normalizeToken(token) {
  if (typeof token !== 'string') {
    return null;
  }
  const normalized = token.trim().toLowerCase();
  return normalized === '' ? null : normalized;
}

/**
 * Height for a known token, or null for unknown / non-string tokens.
 * @param {unknown} token
 * @returns {number|null}
 */
export function heightForToken(token) {
  const normalized = normalizeToken(token);
  if (normalized === null) {
    return null;
  }
  return Object.prototype.hasOwnProperty.call(TOKEN_TO_HEIGHT, normalized)
    ? TOKEN_TO_HEIGHT[normalized]
    : null;
}

/**
 * Token for a known height, or null when the height has no token.
 * @param {unknown} height
 * @returns {string|null}
 */
export function tokenForHeight(height) {
  return HEIGHT_TO_TOKEN.get(height) ?? null;
}

/**
 * @param {unknown} value
 * @returns {string|null}
 */
function normalizeVideoKey(value) {
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/**
 * @param {unknown} value
 * @returns {number|null}
 */
function finiteTime(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Normalise per-video YouTube state without throwing on malformed input.
 *
 * @param {unknown} state
 * @returns {{
 *   videoKey: string|null,
 *   manualChoice: {kind: 'height', height: number}|{kind: 'auto'}|null,
 *   lastApplyAt: number|null,
 *   lastApplyToken: string|null,
 *   lastClickAt: number|null,
 *   userChoiceWindow: {startedAt: number, deadline: number}|null,
 * }}
 */
function normalizeYoutubeState(state) {
  const source = isPlainObject(state) ? state : {};
  let userChoiceWindow = null;
  if (isPlainObject(source.userChoiceWindow)) {
    const startedAt = finiteTime(source.userChoiceWindow.startedAt);
    const deadline = finiteTime(source.userChoiceWindow.deadline);
    if (startedAt !== null && deadline !== null && deadline >= startedAt) {
      userChoiceWindow = { startedAt, deadline };
    }
  }
  return {
    videoKey: normalizeVideoKey(source.videoKey),
    manualChoice: getManualChoice(source),
    lastApplyAt: finiteTime(source.lastApplyAt),
    lastApplyToken: normalizeToken(source.lastApplyToken),
    lastClickAt: finiteTime(source.lastClickAt),
    userChoiceWindow,
  };
}

/**
 * Create a fresh per-video state.
 * @param {unknown} [videoKey=null]
 */
export function createYoutubeState(videoKey = null) {
  return {
    videoKey: normalizeVideoKey(videoKey),
    manualChoice: null,
    lastApplyAt: null,
    lastApplyToken: null,
    lastClickAt: null,
    userChoiceWindow: null,
  };
}

/**
 * Reset all per-video state when the video identity changes.
 *
 * The manual-choice part follows core/manual-override.js: it is preserved
 * only when both keys are known and equal. In every other case (different
 * key, or either key unknown) all per-video fields are cleared.
 *
 * @param {unknown} state
 * @param {unknown} videoKey
 */
export function resetStateForVideo(state, videoKey) {
  const current = normalizeYoutubeState(state);
  const nextKey = normalizeVideoKey(videoKey);
  const sameKnownVideo =
    current.videoKey !== null && nextKey !== null && current.videoKey === nextKey;

  if (!sameKnownVideo) {
    return createYoutubeState(nextKey);
  }

  const overridePart = handleVideoChange(
    { videoKey: current.videoKey, manualChoice: current.manualChoice },
    nextKey,
  );
  return {
    videoKey: nextKey,
    manualChoice: overridePart.manualChoice,
    lastApplyAt: current.lastApplyAt,
    lastApplyToken: current.lastApplyToken,
    lastClickAt: current.lastClickAt,
    userChoiceWindow: current.userChoiceWindow,
  };
}

/**
 * Record one extension apply in state (used by tests and documented for the
 * isolated-world script, which stamps these two fields after an apply).
 *
 * @param {unknown} state
 * @param {unknown} token
 * @param {unknown} now
 */
export function recordApply(state, token, now) {
  const current = normalizeYoutubeState(state);
  const normalized = normalizeToken(token);
  const at = finiteTime(now);
  if (normalized === null || at === null) {
    return current;
  }
  return { ...current, lastApplyAt: at, lastApplyToken: normalized };
}

/**
 * Derive the playable, deduplicated, auto-free quality list from a snapshot.
 *
 * When `data` is a non-empty array it is authoritative: only entries with
 * `isPlayable === true` and a known token are kept. When `data` is missing
 * (not an array, or empty), the `levels` list minus "auto" is used instead.
 * Unknown tokens are ignored, never guessed. Duplicates keep the first
 * occurrence. The result is sorted by height ascending.
 *
 * @param {{levels?: unknown, data?: unknown}|null|undefined} snapshot
 * @returns {Array<{height: number, token: string}>}
 */
export function deriveAvailableQualities(snapshot) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {};
  const byHeight = new Map();

  const addToken = (rawToken) => {
    const token = normalizeToken(rawToken);
    if (token === null || token === 'auto') {
      return;
    }
    const height = heightForToken(token);
    if (height === null || byHeight.has(height)) {
      return;
    }
    byHeight.set(height, { height, token });
  };

  if (Array.isArray(source.data) && source.data.length > 0) {
    for (const entry of source.data) {
      if (!entry || typeof entry !== 'object' || entry.isPlayable !== true) {
        continue;
      }
      addToken(entry.quality);
    }
  } else if (Array.isArray(source.levels)) {
    for (const level of source.levels) {
      addToken(level);
    }
  }

  return Array.from(byHeight.values()).sort((a, b) => a.height - b.height);
}

/**
 * Classify one quality-change event.
 *
 * An event matching our last applied token within CLASSIFY_WINDOW_MS after
 * that apply is 'extension'. Otherwise an event within the same window
 * after a quality-menu click is 'user'. Everything else is 'platform'.
 *
 * @param {unknown} state
 * @param {{token?: unknown}|string} event
 * @param {unknown} now
 * @returns {'extension'|'user'|'platform'}
 */
export function classifyQualityEvent(state, event, now) {
  const current = normalizeYoutubeState(state);
  const at = finiteTime(now);
  if (at === null) {
    return 'platform';
  }
  const eventToken = normalizeToken(
    typeof event === 'string' ? event : event && typeof event === 'object' ? event.token : null,
  );

  if (
    eventToken !== null &&
    current.lastApplyToken !== null &&
    eventToken === current.lastApplyToken &&
    current.lastApplyAt !== null
  ) {
    const gap = at - current.lastApplyAt;
    if (gap >= 0 && gap <= CLASSIFY_WINDOW_MS) {
      return 'extension';
    }
  }

  if (current.lastClickAt !== null) {
    const gap = at - current.lastClickAt;
    if (gap >= 0 && gap <= CLASSIFY_WINDOW_MS) {
      return 'user';
    }
  }

  return 'platform';
}

/**
 * Whether a user-choice window is currently open.
 * @param {unknown} state
 * @returns {boolean}
 */
export function hasPendingUserChoice(state) {
  return normalizeYoutubeState(state).userChoiceWindow !== null;
}

/**
 * Set the manual choice through core/manual-override.js.
 * @param {ReturnType<typeof normalizeYoutubeState>} current
 * @param {{kind: 'height', height: number}|{kind: 'auto'}} choice
 */
function applyManualChoice(current, choice) {
  const next = handleQualityChange(
    { videoKey: current.videoKey, manualChoice: current.manualChoice },
    { videoKey: current.videoKey, source: 'user', quality: choice },
  );
  return { ...current, manualChoice: next.manualChoice };
}

/**
 * Interpret one quality-menu click.
 *
 * Clicking the last item selects Auto immediately. Any other item opens a
 * user-choice window ending USER_CHOICE_WINDOW_MS later; the choice is then
 * resolved by resolveUserChoice(). Either way the click time is recorded
 * for event classification.
 *
 * @param {unknown} state
 * @param {{itemIndex?: unknown, itemCount?: unknown, isLast?: unknown, videoKey?: unknown, ts?: unknown}} click
 * @param {unknown} now
 * @returns {{
 *   state: ReturnType<typeof normalizeYoutubeState>,
 *   kind: 'auto'|'pending',
 *   choice: {kind: 'auto'}|null,
 * }}
 */
export function interpretMenuClick(state, click, now) {
  const info = click && typeof click === 'object' ? click : {};
  let current = normalizeYoutubeState(state);
  if (Object.prototype.hasOwnProperty.call(info, 'videoKey')) {
    current = resetStateForVideo(current, info.videoKey);
  }

  const at = finiteTime(now) ?? finiteTime(info.ts) ?? current.lastClickAt;

  let isLast = false;
  if (typeof info.isLast === 'boolean') {
    isLast = info.isLast;
  } else if (
    Number.isInteger(info.itemIndex) &&
    Number.isInteger(info.itemCount) &&
    info.itemCount > 0 &&
    info.itemIndex >= 0
  ) {
    isLast = info.itemIndex === info.itemCount - 1;
  }

  if (isLast) {
    const next = applyManualChoice(current, { kind: 'auto' });
    return {
      state: { ...next, lastClickAt: at, userChoiceWindow: null },
      kind: 'auto',
      choice: { kind: 'auto' },
    };
  }

  return {
    state: {
      ...current,
      lastClickAt: at,
      userChoiceWindow:
        at === null ? null : { startedAt: at, deadline: at + USER_CHOICE_WINDOW_MS },
    },
    kind: 'pending',
    choice: null,
  };
}

/**
 * Resolve an open user-choice window.
 *
 * With `eventToken`, the choice is that token's height when the token is
 * known and the event is inside the window; an unknown token leaves the
 * window pending. With `atWindowEnd`, the choice comes from
 * `currentQuality` when it is a known token, otherwise the user is treated
 * as having chosen Auto ("hold": apply nothing for this video).
 *
 * @param {unknown} state
 * @param {{eventToken?: unknown, currentQuality?: unknown, atWindowEnd?: unknown}} [resolution]
 * @param {unknown} now
 * @returns {{
 *   state: ReturnType<typeof normalizeYoutubeState>,
 *   choice: {kind: 'height', height: number}|{kind: 'auto'}|null,
 * }}
 */
export function resolveUserChoice(state, resolution = {}, now) {
  const current = normalizeYoutubeState(state);
  if (current.userChoiceWindow === null) {
    return { state: current, choice: null };
  }

  const info = resolution && typeof resolution === 'object' ? resolution : {};
  const at = finiteTime(now);
  const hasEventToken =
    Object.prototype.hasOwnProperty.call(info, 'eventToken') &&
    info.eventToken !== null &&
    info.eventToken !== undefined;

  if (hasEventToken) {
    if (at !== null && at > current.userChoiceWindow.deadline) {
      return { state: current, choice: null };
    }
    const height = heightForToken(info.eventToken);
    if (height === null) {
      return { state: current, choice: null };
    }
    const next = applyManualChoice(current, { kind: 'height', height });
    return {
      state: { ...next, userChoiceWindow: null },
      choice: { kind: 'height', height },
    };
  }

  if (info.atWindowEnd === true) {
    const height = heightForToken(info.currentQuality);
    if (height !== null) {
      const next = applyManualChoice(current, { kind: 'height', height });
      return {
        state: { ...next, userChoiceWindow: null },
        choice: { kind: 'height', height },
      };
    }
    const next = applyManualChoice(current, { kind: 'auto' });
    return { state: { ...next, userChoiceWindow: null }, choice: { kind: 'auto' } };
  }

  return { state: current, choice: null };
}

/**
 * Normalise settings to the three fields the decision needs.
 * Only an explicit `enabled: false` disables; display defaults apply otherwise.
 *
 * @param {unknown} settings
 */
function normalizeSettings(settings) {
  const source = settings && typeof settings === 'object' ? settings : {};
  return {
    enabled: source.enabled !== false,
    preferredQuality: source.preferredQuality === undefined ? null : source.preferredQuality,
    dataSaverEnabled:
      typeof source.dataSaver === 'boolean'
        ? source.dataSaver
        : typeof source.dataSaverEnabled === 'boolean'
          ? source.dataSaverEnabled
          : true,
  };
}

function isAutoPreferred(value) {
  return (
    value === null ||
    value === undefined ||
    (typeof value === 'string' && value.trim().toLowerCase() === 'auto')
  );
}

/**
 * Decide from a snapshot under the global policy.
 * `currentHeight` is intentionally omitted, so the decision is `apply: true`
 * whenever a quality is selected — even if the player already reports it.
 */
function decideFromSnapshot(current, snapshot, settings, now) {
  const base = {
    apply: false,
    token: null,
    height: null,
    overrideActive: current.manualChoice !== null,
    userChoiceDeadline: current.userChoiceWindow ? current.userChoiceWindow.deadline : null,
  };

  if (!settings.enabled) {
    return { ...base, reason: 'disabled' };
  }
  if (current.userChoiceWindow !== null) {
    return { ...base, reason: 'user-choice-pending' };
  }
  if (current.manualChoice !== null) {
    return {
      ...base,
      reason: current.manualChoice.kind === 'auto' ? 'manual-auto' : 'manual-override',
    };
  }

  const derived = deriveAvailableQualities(snapshot);
  if (derived.length === 0) {
    return {
      ...base,
      reason: isAutoPreferred(settings.preferredQuality)
        ? 'global-auto'
        : 'no-available-quality',
    };
  }

  const availableQualities = derived.map((quality) => ({
    height: quality.height,
    label: `${quality.height}p`,
    id: quality.token,
  }));

  const result = resolveOverrideDecision(
    { videoKey: current.videoKey, manualChoice: null },
    {
      requestedHeight: settings.preferredQuality,
      availableQualities,
      dataSaverEnabled: settings.dataSaverEnabled,
    },
  );

  if (
    result.apply &&
    result.globalResult !== null &&
    result.globalResult.selectedQuality !== null
  ) {
    const token = result.globalResult.selectedQuality.id;
    const height = result.height ?? result.globalResult.selectedHeight;
    const known = derived.some((quality) => quality.token === token && quality.height === height);
    if (known) {
      return {
        ...base,
        apply: true,
        token,
        height,
        reason: result.reason,
      };
    }
  }

  return { ...base, reason: result.reason };
}

/**
 * One stateless orchestration step for the service worker.
 *
 * @param {unknown} state  Per-tab state carried by the isolated script.
 * @param {{type?: unknown, videoKey?: unknown, now?: unknown, ts?: unknown,
 *          snapshot?: unknown, token?: unknown, currentQuality?: unknown,
 *          itemIndex?: unknown, itemCount?: unknown, isLast?: unknown}} input
 * @param {unknown} settings Current settings (read by the service worker).
 * @returns {{state: object, decision: {
 *   apply: boolean, token: string|null, height: number|null, reason: string,
 *   overrideActive: boolean, userChoiceDeadline: number|null,
 * }}}
 */
export function evaluate(state, input, settings) {
  const info = input && typeof input === 'object' ? input : {};
  const normalized = normalizeSettings(settings);
  const now = finiteTime(info.now) ?? finiteTime(info.ts);
  const videoKey = normalizeVideoKey(info.videoKey);
  let current = resetStateForVideo(state, videoKey);

  const done = (decision) => ({ state: current, decision });
  const idle = (reason) => ({
    apply: false,
    token: null,
    height: null,
    reason,
    overrideActive: current.manualChoice !== null,
    userChoiceDeadline: current.userChoiceWindow ? current.userChoiceWindow.deadline : null,
  });

  switch (info.type) {
    case 'snapshot':
      return done(decideFromSnapshot(current, info.snapshot, normalized, now));

    case 'settingsChanged': {
      current = { ...current, manualChoice: null, userChoiceWindow: null };
      return done(decideFromSnapshot(current, info.snapshot, normalized, now));
    }

    case 'menuClick': {
      const interpreted = interpretMenuClick(
        current,
        {
          itemIndex: info.itemIndex,
          itemCount: info.itemCount,
          isLast: info.isLast,
          videoKey: current.videoKey,
          ts: info.ts,
        },
        now,
      );
      current = interpreted.state;
      return done(
        interpreted.kind === 'auto'
          ? idle('user-auto')
          : {
              apply: false,
              token: null,
              height: null,
              reason: 'user-choice-pending',
              overrideActive: current.manualChoice !== null,
              userChoiceDeadline: current.userChoiceWindow
                ? current.userChoiceWindow.deadline
                : null,
            },
      );
    }

    case 'qualityEvent': {
      const classification = classifyQualityEvent(current, { token: info.token }, now);
      if (current.userChoiceWindow !== null && classification === 'user') {
        const resolved = resolveUserChoice(current, { eventToken: info.token }, now);
        if (resolved.choice !== null) {
          current = resolved.state;
          return done(idle('user-choice-resolved'));
        }
        return done(idle('user-choice-pending'));
      }
      return done(idle('quality-event-observed'));
    }

    case 'userChoiceTimeout': {
      const resolved = resolveUserChoice(
        current,
        { currentQuality: info.currentQuality, atWindowEnd: true },
        now,
      );
      if (resolved.choice !== null) {
        current = resolved.state;
        return done(idle('user-choice-resolved'));
      }
      return done(decideFromSnapshot(current, info.snapshot, normalized, now));
    }

    default:
      return done(idle('unknown-input'));
  }
}
