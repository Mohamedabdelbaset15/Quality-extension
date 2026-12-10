/**
 * YouTube MAIN-world bridge (classic script, no decision logic).
 *
 * Runs in the page world so it can reach the player on #movie_player.
 * It only:
 * - finds the player and subscribes to onPlaybackQualityChange;
 * - answers snapshot requests with raw player values;
 * - applies tokens it is asked to apply (range first, then single);
 * - forwards quality events, quality-menu clicks, and navigation signals
 *   to the isolated-world script with window.postMessage.
 *
 * Every incoming message is checked for source === window and, once the
 * per-page nonce is known, for the nonce. Nothing is logged except
 * one-line warnings on failure.
 */
(() => {
  'use strict';

  const DEBUG = false;
  const PREFIX = '[VQC-YT]';
  const READY_TYPE = 'vqc-yt-main-ready';
  const REQUEST_READY_TYPE = 'vqc-yt-request-ready';
  const REQUEST_SNAPSHOT_TYPE = 'vqc-yt-request-snapshot';
  const SNAPSHOT_TYPE = 'vqc-yt-snapshot';
  const APPLY_TYPE = 'vqc-yt-apply';
  const QUALITY_EVENT_TYPE = 'vqc-yt-quality-event';
  const MENU_CLICK_TYPE = 'vqc-yt-menu-click';
  const NAVIGATE_TYPE = 'vqc-yt-navigate';

  const nonce = String(Date.now()) + '-' + String(Math.random()).slice(2);

  let player = null;
  let boundPlayer = null;
  let warnedSubscribe = false;

  function warn(message) {
    try {
      console.warn(PREFIX + ' ' + message);
    } catch (error) {
      // Console unavailable; nothing else can be done.
    }
  }

  function debug(message) {
    if (DEBUG) {
      warn(message);
    }
  }

  function errorText(error) {
    return error && error.message ? error.message : String(error);
  }

  function currentVideoId() {
    try {
      const url = new URL(window.location.href);
      if (url.pathname !== '/watch') {
        return null;
      }
      const id = url.searchParams.get('v');
      return id && id.trim() !== '' ? id : null;
    } catch (error) {
      return null;
    }
  }

  function isWatchPage() {
    return currentVideoId() !== null;
  }

  function post(message) {
    try {
      window.postMessage(message, '*');
    } catch (error) {
      warn('postMessage failed: ' + errorText(error));
    }
  }

  function findPlayer() {
    try {
      return (
        document.querySelector('#movie_player') ||
        document.querySelector('.html5-video-player')
      );
    } catch (error) {
      return null;
    }
  }

  function ensurePlayer() {
    if (player && player.isConnected) {
      return player;
    }
    const found = findPlayer();
    if (found) {
      player = found;
    }
    return player;
  }

  function callPlayer(method, args) {
    const target = ensurePlayer();
    if (!target || typeof target[method] !== 'function') {
      return null;
    }
    try {
      return { value: target[method].apply(target, args || []), ok: true };
    } catch (error) {
      warn('player call ' + method + ' failed: ' + errorText(error));
      return null;
    }
  }

  function eventToken(value) {
    if (typeof value === 'string') {
      return value;
    }
    if (value && typeof value === 'object') {
      const keys = ['data', 'quality', 'qualityLevel', 'playbackQuality'];
      for (let i = 0; i < keys.length; i += 1) {
        if (typeof value[keys[i]] === 'string') {
          return value[keys[i]];
        }
      }
    }
    return null;
  }

  function onQualityChange(value) {
    post({
      type: QUALITY_EVENT_TYPE,
      nonce,
      token: eventToken(value),
      ts: Date.now(),
      videoId: currentVideoId(),
    });
  }

  function bindPlayerEvents() {
    const target = ensurePlayer();
    if (!target || target === boundPlayer) {
      return;
    }
    boundPlayer = target;
    if (typeof target.addEventListener !== 'function') {
      if (!warnedSubscribe) {
        warnedSubscribe = true;
        warn('player addEventListener is not a function');
      }
      return;
    }
    try {
      target.addEventListener('onPlaybackQualityChange', onQualityChange);
      debug('subscribed onPlaybackQualityChange');
    } catch (error) {
      warn('subscribe onPlaybackQualityChange failed: ' + errorText(error));
    }
  }

  function pollForPlayer() {
    try {
      if (isWatchPage()) {
        bindPlayerEvents();
      }
    } catch (error) {
      warn('player poll failed: ' + errorText(error));
    }
    window.setTimeout(pollForPlayer, 250);
  }

  function readSnapshot(reason) {
    let levels = [];
    let data = null;
    let currentQuality = null;
    const target = ensurePlayer();
    if (target && isWatchPage()) {
      const levelsResult = callPlayer('getAvailableQualityLevels', []);
      if (levelsResult && Array.isArray(levelsResult.value)) {
        levels = levelsResult.value.slice();
      }
      const dataResult = callPlayer('getAvailableQualityData', []);
      if (dataResult && Array.isArray(dataResult.value)) {
        data = dataResult.value;
      }
      const qualityResult = callPlayer('getPlaybackQuality', []);
      if (qualityResult && typeof qualityResult.value === 'string') {
        currentQuality = qualityResult.value;
      }
      bindPlayerEvents();
    }
    post({
      type: SNAPSHOT_TYPE,
      nonce,
      reason: typeof reason === 'string' ? reason : null,
      videoId: currentVideoId(),
      levels,
      data,
      currentQuality,
      ts: Date.now(),
    });
  }

  function applyToken(token, videoId) {
    if (typeof token !== 'string' || token.trim() === '') {
      return;
    }
    if (videoId !== null && videoId !== undefined && videoId !== currentVideoId()) {
      debug('apply skipped for stale video ' + String(videoId));
      return;
    }
    const target = ensurePlayer();
    if (!target) {
      warn('apply skipped: player not found');
      return;
    }
    try {
      if (typeof target.setPlaybackQualityRange === 'function') {
        target.setPlaybackQualityRange(token, token);
      }
      if (typeof target.setPlaybackQuality === 'function') {
        target.setPlaybackQuality(token);
      }
      debug('applied ' + token);
    } catch (error) {
      warn('apply ' + token + ' failed: ' + errorText(error));
    }
  }

  function onMenuClick(event) {
    try {
      const target = event.target;
      if (!(target instanceof Element)) {
        return;
      }
      const menu = target.closest('.ytp-quality-menu');
      if (!menu) {
        return;
      }
      const item = target.closest('.ytp-menuitem');
      if (!item) {
        return;
      }
      const items = Array.from(menu.querySelectorAll('.ytp-menuitem'));
      const itemIndex = items.indexOf(item);
      if (itemIndex < 0) {
        return;
      }
      post({
        type: MENU_CLICK_TYPE,
        nonce,
        itemIndex,
        itemCount: items.length,
        isLast: itemIndex === items.length - 1,
        ts: Date.now(),
        videoId: currentVideoId(),
      });
    } catch (error) {
      warn('menu click handler failed: ' + errorText(error));
    }
  }

  function forwardNavigate(kind) {
    post({
      type: NAVIGATE_TYPE,
      nonce,
      kind,
      ts: Date.now(),
      videoId: currentVideoId(),
    });
  }

  window.addEventListener('message', (event) => {
    try {
      if (event.source !== window) {
        return;
      }
      const data = event.data;
      if (!data || typeof data !== 'object' || typeof data.type !== 'string') {
        return;
      }
      if (data.type === REQUEST_READY_TYPE) {
        post({ type: READY_TYPE, nonce });
        return;
      }
      if (data.nonce !== nonce) {
        return;
      }
      if (data.type === REQUEST_SNAPSHOT_TYPE) {
        readSnapshot(data.reason);
      } else if (data.type === APPLY_TYPE) {
        applyToken(data.token, data.videoId);
      }
    } catch (error) {
      warn('message handler failed: ' + errorText(error));
    }
  });

  document.addEventListener('click', onMenuClick, true);
  window.addEventListener('yt-navigate-start', () => forwardNavigate('start'), true);
  window.addEventListener('yt-navigate-finish', () => forwardNavigate('finish'), true);
  window.addEventListener('yt-page-data-updated', () => forwardNavigate('page-data'), true);

  post({ type: READY_TYPE, nonce });
  pollForPlayer();
})();
