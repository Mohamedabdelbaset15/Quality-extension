/**
 * YouTube isolated-world coordinator (classic script).
 *
 * Owns the per-tab state object and all timers. It:
 * - talks to the MAIN-world bridge with window.postMessage (source and
 *   nonce checked);
 * - relays raw inputs to the service worker and applies returned
 *   decisions through the MAIN-world bridge;
 * - polls snapshots every 500 ms for up to 15 s until the derived list
 *   exists, then confirms once more after 1500 ms;
 * - resets everything when the URL video id changes, from any signal;
 * - follows settings changes (an explicit change clears the manual
 *   override in the service worker first, then applies immediately).
 *
 * Only https://www.youtube.com/watch?v=... pages are handled. Every
 * sendMessage call is wrapped so an extension reload never crash-loops.
 * Nothing is logged except one-line warnings on failure.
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
  const EVALUATE_TYPE = 'vqc:youtube-evaluate';
  const SETTINGS_KEY = 'vqc:settings';

  const POLL_INTERVAL_MS = 500;
  const POLL_WINDOW_MS = 15000;
  const CONFIRM_DELAY_MS = 1500;

  let nonce = null;
  let swState = null;
  let lastSnapshot = null;
  let lastHandledVideoId = null;
  let polling = false;
  let pollDeadline = 0;
  let pollTimer = null;
  let confirmTimer = null;
  let confirmPending = false;
  let userChoiceTimer = null;
  let swChain = Promise.resolve();
  let swWarned = false;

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

  function warnSwFailure(error) {
    if (swWarned) {
      return;
    }
    swWarned = true;
    warn('service worker contact failed: ' + errorText(error));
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

  function freshState() {
    return {
      videoKey: null,
      manualChoice: null,
      lastApplyAt: null,
      lastApplyToken: null,
      lastClickAt: null,
      userChoiceWindow: null,
    };
  }

  function postToMain(message) {
    try {
      window.postMessage(message, '*');
    } catch (error) {
      warn('postMessage to main world failed: ' + errorText(error));
    }
  }

  function clearTimer(timer) {
    if (timer !== null) {
      window.clearTimeout(timer);
    }
  }

  function stopPolling() {
    polling = false;
    clearTimer(pollTimer);
    pollTimer = null;
  }

  function stopConfirm() {
    confirmPending = false;
    clearTimer(confirmTimer);
    confirmTimer = null;
  }

  function stopUserChoiceTimer() {
    clearTimer(userChoiceTimer);
    userChoiceTimer = null;
  }

  function resetForVideo(videoId) {
    stopPolling();
    stopConfirm();
    stopUserChoiceTimer();
    swState = freshState();
    lastSnapshot = null;
    lastHandledVideoId = videoId;
  }

  function leaveWatchPage() {
    stopPolling();
    stopConfirm();
    stopUserChoiceTimer();
    swState = null;
    lastSnapshot = null;
    lastHandledVideoId = null;
  }

  // Serialise every service worker round trip so state updates never race.
  function enqueue(task) {
    swChain = swChain.then(task).catch((error) => {
      warn('coordinator task failed: ' + errorText(error));
    });
    return swChain;
  }

  async function sendToWorker(input) {
    try {
      if (!chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
        warnSwFailure(new Error('runtime messaging unavailable'));
        return null;
      }
      const response = await chrome.runtime.sendMessage({
        type: EVALUATE_TYPE,
        state: swState,
        input,
      });
      swWarned = false;
      if (response && typeof response === 'object' && response.state) {
        swState = response.state;
      }
      return response && response.decision ? response.decision : null;
    } catch (error) {
      warnSwFailure(error);
      return null;
    }
  }

  function handleDecision(decision) {
    if (!decision || typeof decision !== 'object') {
      return;
    }
    if (typeof decision.userChoiceDeadline === 'number') {
      stopUserChoiceTimer();
      const delay = Math.max(0, decision.userChoiceDeadline - Date.now());
      userChoiceTimer = window.setTimeout(() => {
        userChoiceTimer = null;
        enqueue(async () => {
          const timeoutDecision = await sendToWorker({
            type: 'userChoiceTimeout',
            videoKey: currentVideoId(),
            now: Date.now(),
            currentQuality: lastSnapshot ? lastSnapshot.currentQuality : null,
            snapshot: lastSnapshot,
          });
          handleDecision(timeoutDecision);
        });
      }, delay);
    } else if (decision.userChoiceDeadline === null) {
      stopUserChoiceTimer();
    }

    if (decision.apply === true && typeof decision.token === 'string' && decision.token !== '') {
      if (swState && typeof swState === 'object') {
        swState.lastApplyAt = Date.now();
        swState.lastApplyToken = decision.token;
      }
      postToMain({
        type: APPLY_TYPE,
        nonce,
        token: decision.token,
        videoId: currentVideoId(),
      });
      debug('apply requested: ' + decision.token);
    }
  }

  function requestSnapshot(reason) {
    postToMain({ type: REQUEST_SNAPSHOT_TYPE, nonce, reason });
  }

  function scheduleConfirm() {
    stopConfirm();
    confirmPending = true;
    confirmTimer = window.setTimeout(() => {
      confirmTimer = null;
      requestSnapshot('confirm');
    }, CONFIRM_DELAY_MS);
  }

  function startPolling() {
    if (currentVideoId() === null) {
      return;
    }
    stopPolling();
    polling = true;
    pollDeadline = Date.now() + POLL_WINDOW_MS;
    requestSnapshot('poll');
  }

  function pollingShouldContinue(decision) {
    if (!decision || typeof decision !== 'object') {
      return true;
    }
    if (decision.apply === true) {
      return false;
    }
    if (decision.userChoiceDeadline !== null && decision.userChoiceDeadline !== undefined) {
      return false;
    }
    if (decision.overrideActive === true) {
      return false;
    }
    return decision.reason === 'no-available-quality';
  }

  // Returns true when a video change was handled (caller should re-read URL).
  function noticeVideoId(observedId) {
    const urlId = currentVideoId();
    const effective = urlId !== null ? urlId : observedId;
    if (effective === null) {
      if (lastHandledVideoId !== null) {
        leaveWatchPage();
      }
      return false;
    }
    if (effective !== lastHandledVideoId) {
      resetForVideo(effective);
      return true;
    }
    return false;
  }

  function onSnapshotMessage(data) {
    const changed = noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
    lastSnapshot = {
      videoId: typeof data.videoId === 'string' ? data.videoId : null,
      levels: Array.isArray(data.levels) ? data.levels : [],
      data: Array.isArray(data.data) ? data.data : null,
      currentQuality: typeof data.currentQuality === 'string' ? data.currentQuality : null,
    };
    const wasConfirm = data.reason === 'confirm';
    enqueue(async () => {
      const decision = await sendToWorker({
        type: 'snapshot',
        videoKey: currentVideoId(),
        now: Date.now(),
        snapshot: lastSnapshot,
      });
      handleDecision(decision);
      if (wasConfirm) {
        confirmPending = false;
      }
      if (polling) {
        if (pollingShouldContinue(decision) && Date.now() < pollDeadline) {
          pollTimer = window.setTimeout(() => {
            pollTimer = null;
            requestSnapshot('poll');
          }, POLL_INTERVAL_MS);
        } else {
          const applied = decision && decision.apply === true;
          stopPolling();
          if (applied) {
            scheduleConfirm();
          }
        }
      }
    });
    if (changed) {
      startPolling();
    }
  }

  function onQualityEventMessage(data) {
    noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
    if (currentVideoId() === null) {
      return;
    }
    enqueue(async () => {
      const decision = await sendToWorker({
        type: 'qualityEvent',
        videoKey: currentVideoId(),
        now: Date.now(),
        token: typeof data.token === 'string' ? data.token : null,
        snapshot: lastSnapshot,
      });
      handleDecision(decision);
    });
  }

  function onMenuClickMessage(data) {
    noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
    if (currentVideoId() === null) {
      return;
    }
    enqueue(async () => {
      const decision = await sendToWorker({
        type: 'menuClick',
        videoKey: currentVideoId(),
        now: Date.now(),
        ts: typeof data.ts === 'number' ? data.ts : Date.now(),
        itemIndex: data.itemIndex,
        itemCount: data.itemCount,
        isLast: data.isLast === true,
        snapshot: lastSnapshot,
      });
      handleDecision(decision);
    });
  }

  function onNavigateMessage(data) {
    if (data.kind === 'start') {
      stopPolling();
      stopConfirm();
      stopUserChoiceTimer();
      return;
    }
    const changed = noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
    if (changed && currentVideoId() !== null) {
      startPolling();
    }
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
      if (data.type === READY_TYPE) {
        if (typeof data.nonce === 'string' && data.nonce !== '') {
          nonce = data.nonce;
        }
        // Requests sent before the nonce was known are dropped by the main
        // world, so (re)start polling now that requests can be accepted.
        if (currentVideoId() !== null && lastSnapshot === null) {
          startPolling();
        }
        return;
      }
      if (nonce === null || data.nonce !== nonce) {
        return;
      }
      if (data.type === SNAPSHOT_TYPE) {
        onSnapshotMessage(data);
      } else if (data.type === QUALITY_EVENT_TYPE) {
        onQualityEventMessage(data);
      } else if (data.type === MENU_CLICK_TYPE) {
        onMenuClickMessage(data);
      } else if (data.type === NAVIGATE_TYPE) {
        onNavigateMessage(data);
      }
    } catch (error) {
      warn('message handler failed: ' + errorText(error));
    }
  });

  function checkUrlWatchdog() {
    try {
      const urlId = currentVideoId();
      if (urlId === null) {
        if (lastHandledVideoId !== null) {
          leaveWatchPage();
        }
      } else if (urlId !== lastHandledVideoId) {
        resetForVideo(urlId);
        startPolling();
      }
    } catch (error) {
      warn('url watchdog failed: ' + errorText(error));
    }
    window.setTimeout(checkUrlWatchdog, 1000);
  }

  async function readSettingsQuietly() {
    try {
      if (chrome.storage && chrome.storage.local) {
        await chrome.storage.local.get(SETTINGS_KEY);
      }
    } catch (error) {
      warn('settings read failed: ' + errorText(error));
    }
  }

  function onSettingsChanged() {
    if (currentVideoId() === null) {
      return;
    }
    stopUserChoiceTimer();
    enqueue(async () => {
      const decision = await sendToWorker({
        type: 'settingsChanged',
        videoKey: currentVideoId(),
        now: Date.now(),
        snapshot: lastSnapshot,
      });
      handleDecision(decision);
      if (decision && decision.apply === true) {
        scheduleConfirm();
      } else if (
        decision &&
        decision.reason === 'no-available-quality' &&
        !polling &&
        currentVideoId() !== null
      ) {
        startPolling();
      }
    });
  }

  try {
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') {
          return;
        }
        if (changes && Object.prototype.hasOwnProperty.call(changes, SETTINGS_KEY)) {
          onSettingsChanged();
        }
      });
    }
  } catch (error) {
    warn('settings listener failed: ' + errorText(error));
  }

  void readSettingsQuietly();

  const initialVideoId = currentVideoId();
  if (initialVideoId !== null) {
    resetForVideo(initialVideoId);
  }
  postToMain({ type: REQUEST_READY_TYPE });
  if (initialVideoId !== null) {
    startPolling();
  }
  checkUrlWatchdog();
})();
