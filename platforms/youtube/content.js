/**
 * YouTube isolated-world coordinator (classic script).
 *
 * Owns the per-tab state object and all timers. It:
 * - talks to the MAIN-world bridge with window.postMessage (source and
 *   nonce checked);
 * - relays raw inputs to the service worker and applies returned
 *   decisions through the MAIN-world bridge;
 * - polls snapshots every 500 ms for up to 15 s until the derived list
 *   exists, then confirms once more after 1500 ms and again after 5000 ms;
 * - resets everything when the URL video id changes, from any signal;
 * - follows settings changes (an explicit change clears the manual
 *   override in the service worker first, then applies immediately).
 *
 * Only https://www.youtube.com/watch?v=... pages are handled. Every
 * sendMessage call is wrapped so an extension reload never crash-loops.
 * Nothing is logged except one-line warnings on failure, unless the
 * opt-in `vqc:debug` storage key is true (diagnostics only; see the
 * manual test plan). Probe results are logged locally and are never
 * sent to the service worker.
 */
(() => {
  'use strict';

  const PREFIX = '[VQC-YT]';
  const READY_TYPE = 'vqc-yt-main-ready';
  const REQUEST_READY_TYPE = 'vqc-yt-request-ready';
  const REQUEST_SNAPSHOT_TYPE = 'vqc-yt-request-snapshot';
  const SNAPSHOT_TYPE = 'vqc-yt-snapshot';
  const APPLY_TYPE = 'vqc-yt-apply';
  const QUALITY_EVENT_TYPE = 'vqc-yt-quality-event';
  const MENU_CLICK_TYPE = 'vqc-yt-menu-click';
  const NAVIGATE_TYPE = 'vqc-yt-navigate';
  const DEBUG_STATE_TYPE = 'vqc-yt-debug-state';
  const REQUEST_PROBE_TYPE = 'vqc-yt-request-probe';
  const PROBE_TYPE = 'vqc-yt-probe';
  const PLATFORM_EVALUATE_TYPE = 'vqc:platform-evaluate';
  const SETTINGS_KEY = 'vqc:settings';
  const DEBUG_KEY = 'vqc:debug';

  const POLL_INTERVAL_MS = 500;
  const POLL_WINDOW_MS = 15000;
  const CONFIRM_DELAY_MS = 1500;
  const SECOND_CONFIRM_DELAY_MS = 5000;
  const PROBE_DELAYS_MS = [1000, 3000, 8000];
  const SW_SLOW_MS = 3000;

  let nonce = null;
  let swState = null;
  let lastSnapshot = null;
  let lastHandledVideoId = null;
  let polling = false;
  let pollDeadline = 0;
  let pollTimer = null;
  let pollCompletedForVideoId = null;
  let confirmTimer = null;
  let secondConfirmTimer = null;
  let confirmPending = false;
  let userChoiceTimer = null;
  let swChain = Promise.resolve();
  let swWarned = false;

  let debugOn = false;
  let debugReadDone = false;
  const debugQueue = [];
  let probeTimers = [];
  let probeSeq = 0;

  function warn(message) {
    try {
      console.warn(PREFIX + ' ' + message);
    } catch (error) {
      // Console unavailable; nothing else can be done.
    }
  }

  // Opt-in debug logging (diagnostics only). Lines queued before the
  // startup storage read completes are flushed only if debug is on.
  function dbg(message) {
    if (debugOn) {
      try {
        console.log(PREFIX + ' +' + Math.floor(performance.now()) + ' iso ' + message);
      } catch (error) {
        // Console unavailable; nothing else can be done.
      }
    } else if (!debugReadDone && debugQueue.length < 50) {
      debugQueue.push(message);
    }
  }

  function flushDebugQueue() {
    if (!debugOn) {
      debugQueue.length = 0;
      return;
    }
    while (debugQueue.length > 0) {
      const message = debugQueue.shift();
      try {
        console.log(PREFIX + ' +' + Math.floor(performance.now()) + ' iso ' + message);
      } catch (error) {
        // Console unavailable; nothing else can be done.
      }
    }
  }

  function clearProbes() {
    for (let i = 0; i < probeTimers.length; i += 1) {
      window.clearTimeout(probeTimers[i]);
    }
    probeTimers = [];
  }

  function pushDebugStateToMain() {
    if (nonce !== null) {
      postToMain({ type: DEBUG_STATE_TYPE, nonce, enabled: debugOn === true });
    }
  }

  function setDebugEnabled(on) {
    const next = on === true;
    if (!next && debugOn) {
      dbg('debug mode off');
    }
    debugOn = next;
    if (!debugOn) {
      clearProbes();
      debugQueue.length = 0;
    }
    pushDebugStateToMain();
    if (debugOn) {
      dbg('debug mode on');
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

  function stopPolling(reason) {
    const wasPolling = polling;
    polling = false;
    clearTimer(pollTimer);
    pollTimer = null;
    if (wasPolling && typeof reason === 'string') {
      dbg('polling stop reason=' + reason + ' videoId=' + (currentVideoId() || 'null'));
    }
  }

  function stopConfirm() {
    confirmPending = false;
    clearTimer(confirmTimer);
    confirmTimer = null;
    clearTimer(secondConfirmTimer);
    secondConfirmTimer = null;
  }

  function stopUserChoiceTimer() {
    clearTimer(userChoiceTimer);
    userChoiceTimer = null;
  }

  function resetForVideo(videoId) {
    const previous = lastHandledVideoId;
    stopPolling('video-reset');
    stopConfirm();
    stopUserChoiceTimer();
    clearProbes();
    pollCompletedForVideoId = null;
    swState = freshState();
    lastSnapshot = null;
    lastHandledVideoId = videoId;
    if (previous !== videoId) {
      dbg('video changed ' + (previous || 'null') + ' -> ' + (videoId || 'null'));
    }
  }

  function leaveWatchPage() {
    stopPolling('left-watch');
    stopConfirm();
    stopUserChoiceTimer();
    clearProbes();
    pollCompletedForVideoId = null;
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
    let slowTimer = window.setTimeout(() => {
      slowTimer = null;
      dbg(
        'sw contact timeout pending >' + SW_SLOW_MS + 'ms input=' +
          (input && typeof input.type === 'string' ? input.type : 'null'),
      );
    }, SW_SLOW_MS);
    try {
      if (!chrome.runtime || typeof chrome.runtime.sendMessage !== 'function') {
        warnSwFailure(new Error('runtime messaging unavailable'));
        dbg('sw contact failed: runtime messaging unavailable');
        return null;
      }
      const response = await chrome.runtime.sendMessage({
        type: PLATFORM_EVALUATE_TYPE,
        platform: 'youtube',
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
      dbg('sw contact failed: ' + errorText(error));
      return null;
    } finally {
      if (slowTimer !== null) {
        window.clearTimeout(slowTimer);
      }
    }
  }

  // Read-only post-apply probes (debug only): ask the main world for the
  // current quality later and log MATCH/DIFFERENT. Results are never sent
  // to the service worker and never trigger an apply.
  function scheduleProbes(token) {
    const videoId = currentVideoId();
    for (let i = 0; i < PROBE_DELAYS_MS.length; i += 1) {
      const delayMs = PROBE_DELAYS_MS[i];
      const probeId = ++probeSeq;
      const timer = window.setTimeout(() => {
        if (!debugOn || currentVideoId() !== videoId) {
          return;
        }
        postToMain({
          type: REQUEST_PROBE_TYPE,
          nonce,
          probeId,
          appliedToken: token,
          delayMs,
          videoId,
        });
      }, delayMs);
      probeTimers.push(timer);
    }
  }

  function onProbeMessage(data) {
    if (!debugOn) {
      return;
    }
    if (typeof data.videoId !== 'string' || data.videoId !== currentVideoId()) {
      return;
    }
    const levels = Array.isArray(data.levels) ? data.levels : [];
    const mark =
      typeof data.currentQuality === 'string' && data.currentQuality === data.appliedToken
        ? 'MATCH'
        : 'DIFFERENT';
    dbg(
      'probe +' + String(data.delayMs) + 'ms applied=' + String(data.appliedToken) +
        ' currentQuality=' + String(data.currentQuality) +
        ' levels=' + levels.length + ' ' + mark,
    );
  }

  function handleDecision(decision) {
    if (!decision || typeof decision !== 'object') {
      return;
    }
    dbg(
      'decision reason=' + decision.reason +
        ' apply=' + decision.apply +
        ' token=' + decision.token +
        ' height=' + decision.height +
        ' overrideActive=' + decision.overrideActive +
        ' userChoiceDeadline=' + decision.userChoiceDeadline,
    );
    if (decision.overrideActive === true || typeof decision.userChoiceDeadline === 'number') {
      stopConfirm();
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
      dbg('apply request token=' + decision.token + ' videoId=' + (currentVideoId() || 'null'));
      if (debugOn) {
        scheduleProbes(decision.token);
      }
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
    secondConfirmTimer = window.setTimeout(() => {
      secondConfirmTimer = null;
      requestSnapshot('confirm');
    }, SECOND_CONFIRM_DELAY_MS);
  }

  function startPolling(reason) {
    if (currentVideoId() === null) {
      return;
    }
    stopPolling();
    polling = true;
    pollDeadline = Date.now() + POLL_WINDOW_MS;
    dbg(
      'polling start reason=' + (typeof reason === 'string' ? reason : 'unspecified') +
        ' videoId=' + currentVideoId(),
    );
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
      if (currentVideoId() !== null) {
        startPolling('video-change');
      }
      return true;
    }
    return false;
  }

  // Logging-only playable token list (mirrors the derived filter closely
  // enough for diagnostics; the service worker remains authoritative).
  function playableTokensForLog(snapshot) {
    const tokens = [];
    const seen = new Set();
    const add = (raw) => {
      if (typeof raw !== 'string') {
        return;
      }
      const token = raw.trim();
      if (token === '' || token.toLowerCase() === 'auto' || seen.has(token)) {
        return;
      }
      seen.add(token);
      tokens.push(token);
    };
    if (Array.isArray(snapshot.data) && snapshot.data.length > 0) {
      for (let i = 0; i < snapshot.data.length; i += 1) {
        const entry = snapshot.data[i];
        if (entry && typeof entry === 'object' && entry.isPlayable === true) {
          add(entry.quality);
        }
      }
    } else if (Array.isArray(snapshot.levels)) {
      for (let i = 0; i < snapshot.levels.length; i += 1) {
        add(snapshot.levels[i]);
      }
    }
    return tokens;
  }

  function onSnapshotMessage(data) {
    noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
    lastSnapshot = {
      videoId: typeof data.videoId === 'string' ? data.videoId : null,
      levels: Array.isArray(data.levels) ? data.levels : [],
      data: Array.isArray(data.data) ? data.data : null,
      currentQuality: typeof data.currentQuality === 'string' ? data.currentQuality : null,
    };
    dbg(
      'snapshot videoId=' + (lastSnapshot.videoId || 'null') +
        ' levels=' + lastSnapshot.levels.length +
        ' playableTokens=' + JSON.stringify(playableTokensForLog(lastSnapshot)) +
        ' currentQuality=' + lastSnapshot.currentQuality,
    );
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
          pollCompletedForVideoId = currentVideoId();
          stopPolling(applied ? 'applied' : 'poll-complete');
          if (applied) {
            scheduleConfirm();
          }
        }
      }
    });
  }

  function onQualityEventMessage(data) {
    dbg(
      'quality event token=' + String(data.token) +
        ' videoId=' + (typeof data.videoId === 'string' ? data.videoId : 'null'),
    );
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
    dbg(
      'menu click itemIndex=' + data.itemIndex +
        ' itemCount=' + data.itemCount +
        ' isLast=' + data.isLast +
        ' videoId=' + (typeof data.videoId === 'string' ? data.videoId : 'null'),
    );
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
    dbg(
      'navigate ' + String(data.kind) +
        ' videoId=' + (typeof data.videoId === 'string' ? data.videoId : 'null'),
    );
    if (data.kind === 'start') {
      stopPolling('navigate-start');
      stopConfirm();
      stopUserChoiceTimer();
      clearProbes();
      return;
    }
    noticeVideoId(typeof data.videoId === 'string' ? data.videoId : null);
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
        pushDebugStateToMain();
        // Requests sent before the nonce was known are dropped by the main
        // world, so (re)start polling now that requests can be accepted.
        if (currentVideoId() !== null && lastSnapshot === null) {
          startPolling('main-ready');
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
      } else if (data.type === PROBE_TYPE) {
        onProbeMessage(data);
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
        startPolling('watchdog');
      } else if (
        urlId !== null &&
        !polling &&
        pollCompletedForVideoId !== urlId
      ) {
        startPolling('watchdog-safety-net');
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

  async function readDebugAtStartup() {
    try {
      if (chrome.storage && chrome.storage.local) {
        const stored = await chrome.storage.local.get(DEBUG_KEY);
        debugOn = Boolean(stored && stored[DEBUG_KEY] === true);
      }
    } catch (error) {
      warn('debug read failed: ' + errorText(error));
      debugOn = false;
    } finally {
      debugReadDone = true;
      flushDebugQueue();
      pushDebugStateToMain();
    }
  }

  function formatSettingValue(value) {
    if (value === undefined) {
      return 'undefined';
    }
    try {
      return JSON.stringify(value);
    } catch (error) {
      return String(value);
    }
  }

  function onSettingsChanged(changes) {
    const change =
      changes && typeof changes === 'object' ? changes[SETTINGS_KEY] : undefined;
    const newValue =
      change && typeof change === 'object' && !Array.isArray(change) ? change.newValue : undefined;
    const settings =
      newValue && typeof newValue === 'object' && !Array.isArray(newValue) ? newValue : {};
    dbg(
      'settings changed enabled=' + formatSettingValue(settings.enabled) +
        ' preferredQuality=' + formatSettingValue(settings.preferredQuality) +
        ' dataSaver=' + formatSettingValue(settings.dataSaver),
    );
    if (currentVideoId() === null) {
      return;
    }
    stopUserChoiceTimer();
    stopConfirm();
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
        startPolling('settings-retry');
      }
    });
  }

  try {
    if (chrome.storage && chrome.storage.onChanged) {
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') {
          return;
        }
        if (!changes) {
          return;
        }
        if (Object.prototype.hasOwnProperty.call(changes, DEBUG_KEY)) {
          const change = changes[DEBUG_KEY];
          setDebugEnabled(Boolean(change && change.newValue === true));
        }
        if (Object.prototype.hasOwnProperty.call(changes, SETTINGS_KEY)) {
          onSettingsChanged(changes);
        }
      });
    }
  } catch (error) {
    warn('settings listener failed: ' + errorText(error));
  }

  void readSettingsQuietly();
  void readDebugAtStartup();

  const initialVideoId = currentVideoId();
  if (initialVideoId !== null) {
    resetForVideo(initialVideoId);
  }
  dbg(
    'page start readyState=' + document.readyState +
      ' videoId=' + (initialVideoId || 'null') +
      ' hasPlayer=' + (document.querySelector('#movie_player') !== null),
  );
  postToMain({ type: REQUEST_READY_TYPE });
  if (initialVideoId !== null) {
    startPolling('init');
  }
  checkUrlWatchdog();
})();
