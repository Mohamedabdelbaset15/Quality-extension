/**
 * Browser test runner for the v0.2.1 quality selection logic.
 *
 * Runs entirely inside the extension origin:
 * chrome-extension://EXTENSION_ID/tests/quality-engine.test.html
 *
 * No dependencies, no network, no storage. Open the page and read the summary;
 * results are also exposed as window.__VQC_TEST_RESULTS__ for inspection.
 */

const tests = [];

let selectQuality;
let normalizeQualities;
let resolveFallback;
let isPlainObject;
let DEFAULT_SETTINGS;
let registerManualOverrideTests;
let registerYoutubeLogicTests;
let registerArchitectureTests;
let registerArchitectureAnalysisTests;
let initializationError = null;

try {
  ({ selectQuality } = await import('../core/quality-engine.js'));
  ({ normalizeQualities, resolveFallback } = await import('../core/fallback-engine.js'));
  ({ isPlainObject } = await import('../shared/utils.js'));
  ({ DEFAULT_SETTINGS } = await import('../shared/constants.js'));
  ({ registerManualOverrideTests } = await import('./manual-override.test.js'));
  ({ registerYoutubeLogicTests } = await import('./youtube-logic.test.js'));
  ({ registerArchitectureTests } = await import('./architecture.test.js'));
  ({ registerArchitectureAnalysisTests } = await import('./architecture-analysis.test.js'));
} catch (error) {
  initializationError = error;
}

/**
 * Register a synchronous test.
 * @param {string} name
 * @param {() => void} fn
 */
function test(name, fn) {
  tests.push({ name, fn });
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function format(value) {
  if (typeof value === 'undefined') {
    return 'undefined';
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * @param {unknown} condition
 * @param {string} message
 */
function assert(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

/**
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} label
 */
function assertEqual(actual, expected, label = 'value') {
  if (!Object.is(actual, expected)) {
    throw new Error(`${label}: expected ${format(expected)}, received ${format(actual)}`);
  }
}

/**
 * @param {unknown} actual
 * @param {unknown} expected
 * @param {string} label
 */
function assertDeepEqual(actual, expected, label = 'value') {
  if (!deepEqual(actual, expected)) {
    throw new Error(`${label}: expected ${format(expected)}, received ${format(actual)}`);
  }
}

/**
 * @param {unknown} a
 * @param {unknown} b
 * @returns {boolean}
 */
function deepEqual(a, b) {
  if (Object.is(a, b)) {
    return true;
  }

  if (typeof a !== 'object' || a === null || typeof b !== 'object' || b === null) {
    return false;
  }

  if (Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }

  const keysA = Object.keys(a);
  const keysB = Object.keys(b);

  if (keysA.length !== keysB.length) {
    return false;
  }

  return keysA.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(b, key) &&
      deepEqual(a[key], b[key]),
  );
}

/**
 * Assert the common shape of a successful selection.
 * @param {Record<string, any>} result
 * @param {{
 *   height: number,
 *   strategy: string,
 *   usedFallback: boolean,
 *   label?: string,
 *   id?: string|number|null,
 * }} expected
 */
function expectSelected(result, expected) {
  assertEqual(result.status, 'selected', 'status');
  assertEqual(result.selectedHeight, expected.height, 'selectedHeight');
  assertEqual(result.strategy, expected.strategy, 'strategy');
  assertEqual(result.usedFallback, expected.usedFallback, 'usedFallback');
  assert(result.selectedQuality !== null, 'selectedQuality must not be null');
  assertEqual(result.selectedQuality.height, expected.height, 'selectedQuality.height');

  if (expected.label !== undefined) {
    assertEqual(result.selectedQuality.label, expected.label, 'selectedQuality.label');
  }

  if (expected.id !== undefined) {
    assertEqual(result.selectedQuality.id, expected.id, 'selectedQuality.id');
  }

  const heights = result.availableQualities.map((quality) => quality.height);
  assert(
    heights.includes(expected.height),
    `selected height ${expected.height} must exist in availableQualities [${heights.join(', ')}]`,
  );
}

/* ------------------------------------------------------------------ */
/* Required matrix                                                     */
/* ------------------------------------------------------------------ */

test('360 vs [240,480], Data Saver ON → 240 nearest-lower', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
  });
  assertEqual(result.requestedHeight, 360, 'requestedHeight');
});

test('360 vs [240,480], Data Saver OFF → 480 nearest-higher', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: false,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'nearest-higher',
    usedFallback: true,
  });
});

test('360 vs [144,240,360,480], Data Saver ON → 360 exact', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [144, 240, 360, 480],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 360,
    strategy: 'exact',
    usedFallback: false,
  });
});

test('360 vs [144,240,480,720], Data Saver OFF → 480 nearest-higher', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [144, 240, 480, 720],
    dataSaverEnabled: false,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'nearest-higher',
    usedFallback: true,
  });
});

test('360 vs [480,720], Data Saver ON → 480 lowest-available', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [480, 720],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'lowest-available',
    usedFallback: true,
  });
});

test('360 vs [144,240], Data Saver OFF → 240 highest-available', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [144, 240],
    dataSaverEnabled: false,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'highest-available',
    usedFallback: true,
  });
});

test('720 vs [720,1080], Data Saver ON → 720 exact', () => {
  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: [720, 1080],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 720,
    strategy: 'exact',
    usedFallback: false,
  });
});

test('1080 vs [720,1080,1440], Data Saver OFF → 1080 exact', () => {
  const result = selectQuality({
    requestedHeight: 1080,
    availableQualities: [720, 1080, 1440],
    dataSaverEnabled: false,
  });

  expectSelected(result, {
    height: 1080,
    strategy: 'exact',
    usedFallback: false,
  });
});

/* ------------------------------------------------------------------ */
/* Input forms and metadata                                            */
/* ------------------------------------------------------------------ */

test('object qualities keep label and id on exact match', () => {
  const result = selectQuality({
    requestedHeight: 480,
    availableQualities: [
      { height: 240, label: '240p', id: 'small' },
      { height: 480, label: '480p', id: 'medium' },
      { height: 720, label: '720p', id: 'large' },
    ],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'exact',
    usedFallback: false,
    label: '480p',
    id: 'medium',
  });
});

test('object qualities keep id when fallback picks a lower level', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [
      { height: 240, label: '240p', id: 'small' },
      { height: 480, label: '480p', id: 'medium' },
    ],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
    label: '240p',
    id: 'small',
  });
});

test('accepts numeric strings, labels, and surrounding whitespace', () => {
  const numeric = selectQuality({
    requestedHeight: '360',
    availableQualities: ['144p', '240p'],
    dataSaverEnabled: true,
  });
  expectSelected(numeric, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
  });

  const labelled = selectQuality({
    requestedHeight: ' 1080P ',
    availableQualities: [720, 1080],
    dataSaverEnabled: false,
  });
  expectSelected(labelled, {
    height: 1080,
    strategy: 'exact',
    usedFallback: false,
  });

  const frameRateLabel = selectQuality({
    requestedHeight: '720p60',
    availableQualities: [720],
    dataSaverEnabled: true,
  });
  expectSelected(frameRateLabel, {
    height: 720,
    strategy: 'exact',
    usedFallback: false,
  });
});

test('supports 8K heights and non-standard positive heights', () => {
  const eightK = selectQuality({
    requestedHeight: 4320,
    availableQualities: [2160, 4320],
    dataSaverEnabled: true,
  });
  expectSelected(eightK, {
    height: 4320,
    strategy: 'exact',
    usedFallback: false,
  });

  const nonStandard = selectQuality({
    requestedHeight: 1000,
    availableQualities: [900, 1200],
    dataSaverEnabled: false,
  });
  expectSelected(nonStandard, {
    height: 1200,
    strategy: 'nearest-higher',
    usedFallback: true,
  });
});

test('generates a label when an object omits one', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [{ height: 240, id: 'only' }],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
    label: '240p',
    id: 'only',
  });
});

/* ------------------------------------------------------------------ */
/* Normalisation and edge cases                                        */
/* ------------------------------------------------------------------ */

test('remove duplicate heights and sort ascending', () => {
  const normalized = normalizeQualities([
    720,
    '480p',
    { height: 240, label: '240p', id: 'small' },
    480,
    { height: '720p', label: '720p', id: 'large' },
  ]);

  assertDeepEqual(
    normalized,
    [
      { height: 240, label: '240p', id: 'small', metadata: {} },
      { height: 480, label: '480p', id: null, metadata: {} },
      { height: 720, label: '720p', id: null, metadata: {} },
    ],
    'normalised qualities',
  );
});

test('duplicate heights keep the first valid entry', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [
      { height: 240, label: '240p', id: 'first' },
      { height: 240, label: '240p', id: 'second' },
    ],
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
    label: '240p',
    id: 'first',
  });
  assertEqual(result.availableQualities.length, 1, 'availableQualities.length');
});

test('unsorted quality list resolves correctly', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [720, 144, 480, 240],
    dataSaverEnabled: false,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'nearest-higher',
    usedFallback: true,
  });
});

test('ignores invalid entries mixed with valid qualities', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [
      null,
      undefined,
      {},
      { height: 0 },
      { height: -5 },
      { height: 'abc' },
      NaN,
      Infinity,
      240,
      '480p',
      720,
    ],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
  });
  assertEqual(result.availableQualities.length, 3, 'availableQualities.length');
});

test('returns no-available-quality for an empty list', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [],
    dataSaverEnabled: true,
  });

  assertEqual(result.status, 'no-available-quality', 'status');
  assertEqual(result.strategy, 'no-available-quality', 'strategy');
  assertEqual(result.selectedHeight, null, 'selectedHeight');
  assertEqual(result.selectedQuality, null, 'selectedQuality');
  assertEqual(result.usedFallback, false, 'usedFallback');
  assertEqual(result.availableQualities.length, 0, 'availableQualities.length');
});

test('returns no-available-quality when availableQualities is not an array', () => {
  const inputs = [null, undefined, '360p', { height: 360 }];

  for (const availableQualities of inputs) {
    const result = selectQuality({
      requestedHeight: 360,
      availableQualities,
      dataSaverEnabled: true,
    });

    assertEqual(result.status, 'no-available-quality', `status for ${format(availableQualities)}`);
    assertEqual(result.selectedQuality, null, 'selectedQuality');
  }
});

test('single available quality lower than request', () => {
  const saver = selectQuality({
    requestedHeight: 360,
    availableQualities: [240],
    dataSaverEnabled: true,
  });
  expectSelected(saver, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
  });

  const noSaver = selectQuality({
    requestedHeight: 360,
    availableQualities: [240],
    dataSaverEnabled: false,
  });
  expectSelected(noSaver, {
    height: 240,
    strategy: 'highest-available',
    usedFallback: true,
  });
});

test('single available quality higher than request', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [480],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 480,
    strategy: 'lowest-available',
    usedFallback: true,
  });
});

test('Data Saver defaults to the project default when the flag is omitted', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
  });

  assertEqual(
    result.dataSaverEnabled,
    DEFAULT_SETTINGS.dataSaver,
    'dataSaverEnabled',
  );

  if (DEFAULT_SETTINGS.dataSaver) {
    expectSelected(result, {
      height: 240,
      strategy: 'nearest-lower',
      usedFallback: true,
    });
  } else {
    expectSelected(result, {
      height: 480,
      strategy: 'nearest-higher',
      usedFallback: true,
    });
  }
});

/* ------------------------------------------------------------------ */
/* Auto mode                                                           */
/* ------------------------------------------------------------------ */

test('Auto mode is recognised in all supported forms', () => {
  const inputs = ['auto', 'AUTO', '  Auto  ', null, undefined];

  for (const requestedHeight of inputs) {
    const result = selectQuality({
      requestedHeight,
      availableQualities: [240, 480],
      dataSaverEnabled: true,
    });

    assertEqual(result.status, 'auto', `status for ${String(requestedHeight)}`);
    assertEqual(result.strategy, 'platform-auto', 'strategy');
    assertEqual(result.requestedHeight, null, 'requestedHeight');
    assertEqual(result.selectedHeight, null, 'selectedHeight');
    assertEqual(result.selectedQuality, null, 'selectedQuality');
    assertEqual(result.usedFallback, false, 'usedFallback');
  }
});

test('Auto mode succeeds even when no qualities are available', () => {
  const result = selectQuality({
    requestedHeight: 'auto',
    availableQualities: [],
  });

  assertEqual(result.status, 'auto', 'status');
  assertEqual(result.strategy, 'platform-auto', 'strategy');
  assertEqual(result.selectedQuality, null, 'selectedQuality');
});

test('omitting all options falls back to Auto mode', () => {
  const result = selectQuality();

  assertEqual(result.status, 'auto', 'status');
  assertEqual(result.strategy, 'platform-auto', 'strategy');
});

/* ------------------------------------------------------------------ */
/* Invalid requests                                                    */
/* ------------------------------------------------------------------ */

test('rejects invalid requested heights', () => {
  const inputs = [0, -360, 'abc', '360.5', 360.5, '', {}, true, false, NaN];

  for (const requestedHeight of inputs) {
    const result = selectQuality({
      requestedHeight,
      availableQualities: [240, 360, 480],
      dataSaverEnabled: true,
    });

    assertEqual(
      result.status,
      'invalid-request',
      `status for ${format(requestedHeight)}`,
    );
    assertEqual(result.strategy, 'invalid-request', 'strategy');
    assertEqual(result.selectedQuality, null, 'selectedQuality');
    assertEqual(result.usedFallback, false, 'usedFallback');
  }
});

test('rejects a non-object options argument', () => {
  const result = selectQuality('360p');

  assertEqual(result.status, 'invalid-request', 'status');
  assertEqual(result.selectedQuality, null, 'selectedQuality');
});

/* ------------------------------------------------------------------ */
/* Fallback engine API                                                 */
/* ------------------------------------------------------------------ */

test('resolveFallback returns an exact match as a defensive guard', () => {
  const result = resolveFallback({
    requestedHeight: 360,
    availableQualities: [240, 360, 480],
    dataSaverEnabled: true,
  });

  assertEqual(result.status, 'selected', 'status');
  assertEqual(result.selectedHeight, 360, 'selectedHeight');
  assertEqual(result.strategy, 'exact', 'strategy');
  assertEqual(result.usedFallback, false, 'usedFallback');
});

test('resolveFallback reports an empty list clearly', () => {
  const result = resolveFallback({
    requestedHeight: 360,
    availableQualities: [],
    dataSaverEnabled: false,
  });

  assertEqual(result.status, 'no-available-quality', 'status');
  assertEqual(result.selectedQuality, null, 'selectedQuality');
});

/* ------------------------------------------------------------------ */
/* Metadata preservation                                               */
/* ------------------------------------------------------------------ */

test('preserves all additional metadata on exact match', () => {
  const input = [
    {
      height: 720,
      label: '720p60',
      id: 'itag-22',
      bitrate: 2500000,
      frameRate: 60,
      platformToken: 'example-level',
      extraData: { codec: 'avc1' },
    },
  ];
  const before = [
    {
      height: 720,
      label: '720p60',
      id: 'itag-22',
      bitrate: 2500000,
      frameRate: 60,
      platformToken: 'example-level',
      extraData: { codec: 'avc1' },
    },
  ];

  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: input,
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 720,
    strategy: 'exact',
    usedFallback: false,
    label: '720p60',
    id: 'itag-22',
  });
  assertDeepEqual(
    result.selectedQuality.metadata,
    {
      bitrate: 2500000,
      frameRate: 60,
      platformToken: 'example-level',
      extraData: { codec: 'avc1' },
    },
    'metadata',
  );
  assertDeepEqual(input, before, 'input unchanged');
});

test('preserves metadata through fallback selection', () => {
  const input = [
    {
      height: 240,
      label: '240p',
      id: 'small',
      bitrate: 400000,
      extraData: { codec: 'avc1' },
    },
    { height: 480, label: '480p', id: 'medium', bitrate: 1200000 },
  ];

  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: input,
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
    id: 'small',
  });
  assertEqual(result.selectedQuality.metadata.bitrate, 400000, 'metadata.bitrate');
  assertEqual(
    result.selectedQuality.metadata.extraData.codec,
    'avc1',
    'metadata.extraData.codec',
  );
});

test('primitive qualities receive an empty metadata object', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [240, '480p'],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
  });
  assertDeepEqual(result.selectedQuality.metadata, {}, 'selected metadata');
  const fallbackEntry = result.availableQualities.find((quality) => quality.height === 480);
  assertDeepEqual(fallbackEntry.metadata, {}, 'fallback metadata');
});

test('duplicate heights keep metadata from the first valid entry', () => {
  const input = [
    { height: 720, label: '720p', id: 'first', bitrate: 1000 },
    { height: 720, label: '720p', id: 'second', bitrate: 2000 },
  ];

  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: input,
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 720,
    strategy: 'exact',
    usedFallback: false,
    id: 'first',
  });
  assertEqual(result.selectedQuality.metadata.bitrate, 1000, 'metadata.bitrate');
  assertEqual(result.availableQualities.length, 1, 'availableQualities.length');
});

/* ------------------------------------------------------------------ */
/* Immutability                                                        */
/* ------------------------------------------------------------------ */

test('does not mutate the input quality array', () => {
  const input = [360, { height: 240, label: '240p', id: 'x' }];
  const before = [360, { height: 240, label: '240p', id: 'x' }];

  selectQuality({
    requestedHeight: 360,
    availableQualities: input,
    dataSaverEnabled: true,
  });

  assertDeepEqual(input, before, 'input array');
});

test('does not mutate input quality objects', () => {
  const entry = { height: 240, label: '240p', id: 'x', metadata: { a: 1 } };
  const before = { height: 240, label: '240p', id: 'x', metadata: { a: 1 } };

  selectQuality({
    requestedHeight: 240,
    availableQualities: [entry],
    dataSaverEnabled: true,
  });

  assertDeepEqual(entry, before, 'input object');
});

test('does not mutate the options object', () => {
  const options = {
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: true,
  };
  const before = {
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: true,
  };

  selectQuality(options);
  assertDeepEqual(options, before, 'options');
});

/* ------------------------------------------------------------------ */
/* Strict Data Saver validation                                        */
/* ------------------------------------------------------------------ */

test('rejects invalid dataSaverEnabled values', () => {
  const invalidValues = ['false', '0', 0, null, {}, [], 'true'];

  for (const value of invalidValues) {
    const result = selectQuality({
      requestedHeight: 360,
      availableQualities: [240, 360, 480],
      dataSaverEnabled: value,
    });

    assertEqual(
      result.status,
      'invalid-request',
      `status for ${format(value)}`,
    );
    assertEqual(result.strategy, 'invalid-request', 'strategy');
    assertEqual(result.dataSaverEnabled, false, 'dataSaverEnabled');
  }
});

test('treats omitted dataSaverEnabled as the project default', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
  });

  assertEqual(
    result.dataSaverEnabled,
    DEFAULT_SETTINGS.dataSaver,
    'dataSaverEnabled',
  );
});

test('explicit true and false control Data Saver', () => {
  const on = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: true,
  });
  assertEqual(on.dataSaverEnabled, true, 'dataSaverEnabled');
  expectSelected(on, {
    height: 240,
    strategy: 'nearest-lower',
    usedFallback: true,
  });

  const off = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 480],
    dataSaverEnabled: false,
  });
  assertEqual(off.dataSaverEnabled, false, 'dataSaverEnabled');
  expectSelected(off, {
    height: 480,
    strategy: 'nearest-higher',
    usedFallback: true,
  });
});

test('resolveFallback rejects invalid dataSaverEnabled', () => {
  const result = resolveFallback({
    requestedHeight: 360,
    availableQualities: [240, 360, 480],
    dataSaverEnabled: 'false',
  });

  assertEqual(result.status, 'invalid-request', 'status');
  assertEqual(result.strategy, 'invalid-request', 'strategy');
});

/* ------------------------------------------------------------------ */
/* Label and height consistency                                        */
/* ------------------------------------------------------------------ */

test('uses canonical label when label conflicts with height', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [{ height: 240, label: '1080p', id: 'x' }],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
    label: '240p',
    id: 'x',
  });
});

test('preserves consistent frame-rate labels', () => {
  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: [{ height: 720, label: '720p60', id: 'x' }],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 720,
    strategy: 'exact',
    usedFallback: false,
    label: '720p60',
    id: 'x',
  });
});

test('preserves non-height labels', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [{ height: 240, label: 'High', id: 'x' }],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
    label: 'High',
    id: 'x',
  });
});

test('generates canonical label for an empty label', () => {
  const result = selectQuality({
    requestedHeight: 240,
    availableQualities: [{ height: 240, label: '   ', id: 'x' }],
    dataSaverEnabled: true,
  });

  expectSelected(result, {
    height: 240,
    strategy: 'exact',
    usedFallback: false,
    label: '240p',
    id: 'x',
  });
});

/* ------------------------------------------------------------------ */
/* Object validation                                                   */
/* ------------------------------------------------------------------ */

test('isPlainObject accepts plain objects and rejects others', () => {
  assert(isPlainObject({}) === true, 'plain object');
  assert(isPlainObject(Object.create(null)) === true, 'null-prototype object');
  assert(isPlainObject([]) === false, 'array');
  assert(isPlainObject(new Date()) === false, 'Date');
  assert(isPlainObject(new Map()) === false, 'Map');
  assert(isPlainObject(null) === false, 'null');
  assert(isPlainObject(42) === false, 'number');
});

/* ------------------------------------------------------------------ */
/* Result shape and reference behavior                                  */
/* ------------------------------------------------------------------ */

test('result shape is consistent across statuses', () => {
  const expectedKeys = [
    'status',
    'requestedHeight',
    'selectedHeight',
    'selectedQuality',
    'strategy',
    'usedFallback',
    'dataSaverEnabled',
    'availableQualities',
    'reason',
  ].sort();

  const cases = [
    selectQuality(),
    selectQuality({
      requestedHeight: 'bad',
      availableQualities: [240],
      dataSaverEnabled: true,
    }),
    selectQuality({
      requestedHeight: 360,
      availableQualities: [],
      dataSaverEnabled: true,
    }),
    selectQuality({
      requestedHeight: 360,
      availableQualities: [240, 360],
      dataSaverEnabled: true,
    }),
  ];

  for (const result of cases) {
    assertDeepEqual(
      Object.keys(result).sort(),
      expectedKeys,
      'result keys',
    );
  }
});

test('selectedQuality references the normalized available entry', () => {
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [240, 360],
    dataSaverEnabled: true,
  });
  const entry = result.availableQualities.find((quality) => quality.height === 360);

  assert(result.selectedQuality === entry, 'selectedQuality should reference available entry');
});

test('selectedQuality is not the original input object', () => {
  const input = { height: 360, label: '360p', id: 'x' };
  const result = selectQuality({
    requestedHeight: 360,
    availableQualities: [input],
    dataSaverEnabled: true,
  });

  assert(result.selectedQuality !== input, 'selectedQuality should be normalized');
});

test('rejects invalid options object types', () => {
  for (const options of [null, '360p', 42, true, []]) {
    const result = selectQuality(options);

    assertEqual(result.status, 'invalid-request', `status for ${format(options)}`);
    assertEqual(result.selectedQuality, null, 'selectedQuality');
  }
});

/* ------------------------------------------------------------------ */
/* Safe metadata property copying                                      */
/* ------------------------------------------------------------------ */

test('preserves an own __proto__ key supplied through metadata', () => {
  const protoValue = { marker: 'test-prototype' };
  const sourceMetadata = {};
  Object.defineProperty(sourceMetadata, '__proto__', {
    value: protoValue,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: [
      {
        height: 720,
        label: '720p',
        id: 'x',
        metadata: sourceMetadata,
      },
    ],
    dataSaverEnabled: true,
  });

  assert(
    Object.hasOwn(result.selectedQuality.metadata, '__proto__'),
    'metadata must own __proto__',
  );
  assert(
    result.selectedQuality.metadata.__proto__ === protoValue,
    'metadata.__proto__ value',
  );
  assert(
    Object.getPrototypeOf(result.selectedQuality.metadata) === Object.prototype,
    'metadata prototype must remain Object.prototype',
  );
  assert(
    Object.hasOwn(sourceMetadata, '__proto__'),
    'source metadata must remain unchanged',
  );
  assertEqual(
    sourceMetadata.__proto__,
    protoValue,
    'source metadata.__proto__ value',
  );
  assert(
    Object.getPrototypeOf(sourceMetadata) === Object.prototype,
    'source metadata prototype must remain unchanged',
  );
});

test('preserves an own __proto__ key supplied as an additional property', () => {
  const protoValue = { marker: 'test-prototype' };
  const entry = { height: 720, label: '720p', id: 'x' };
  Object.defineProperty(entry, '__proto__', {
    value: protoValue,
    writable: true,
    enumerable: true,
    configurable: true,
  });

  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: [entry],
    dataSaverEnabled: true,
  });

  assert(
    Object.hasOwn(result.selectedQuality.metadata, '__proto__'),
    'metadata must own __proto__',
  );
  assert(
    result.selectedQuality.metadata.__proto__ === protoValue,
    'metadata.__proto__ value',
  );
  assert(
    Object.getPrototypeOf(result.selectedQuality.metadata) === Object.prototype,
    'metadata prototype must remain Object.prototype',
  );
  assert(
    Object.hasOwn(entry, '__proto__'),
    'source entry must remain unchanged',
  );
  assertEqual(
    entry.__proto__,
    protoValue,
    'source entry.__proto__ value',
  );
  assert(
    Object.getPrototypeOf(entry) === Object.prototype,
    'source entry prototype must remain unchanged',
  );
});

test('metadata merge keeps direct properties ahead of nested metadata', () => {
  const result = selectQuality({
    requestedHeight: 720,
    availableQualities: [
      {
        height: 720,
        label: '720p',
        id: 'x',
        metadata: { shared: 'from-metadata', onlyMetadata: true },
        shared: 'from-entry',
      },
    ],
    dataSaverEnabled: true,
  });

  assertEqual(result.selectedQuality.metadata.shared, 'from-entry', 'merge precedence');
  assertEqual(
    result.selectedQuality.metadata.onlyMetadata,
    true,
    'nested metadata preserved',
  );
});

/* ------------------------------------------------------------------ */
/* Runner and DOM rendering                                            */
/* ------------------------------------------------------------------ */

if (!initializationError) {
  registerManualOverrideTests({
    test,
    assert,
    assertEqual,
    assertDeepEqual,
  });
  registerYoutubeLogicTests({
    test,
    assert,
    assertEqual,
    assertDeepEqual,
  });
  registerArchitectureTests({
    test,
    assert,
    assertEqual,
    assertDeepEqual,
  });
  registerArchitectureAnalysisTests({
    test,
    assert,
    assertEqual,
    assertDeepEqual,
  });
}

// Tests may be async (architecture suite awaits lazy registry loads and
// file reads); await each in registration order.
const results = [];
if (!initializationError) {
  for (const { name, fn } of tests) {
    try {
      await fn();
      results.push({ name, passed: true, error: null });
    } catch (error) {
      results.push({
        name,
        passed: false,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}

const passed = results.filter((result) => result.passed).length;
const failed = results.length - passed;

const elements = {
  total: document.getElementById('total-count'),
  passed: document.getElementById('passed-count'),
  failed: document.getElementById('failed-count'),
  banner: document.getElementById('banner'),
  results: document.getElementById('results'),
  failuresSection: document.getElementById('failures-section'),
  failureList: document.getElementById('failure-list'),
};

elements.total.textContent = String(results.length);
elements.passed.textContent = String(passed);
elements.failed.textContent = String(failed);

elements.banner.dataset.status = initializationError
  ? 'failed'
  : failed === 0
    ? 'passed'
    : 'failed';
elements.banner.textContent = initializationError
  ? 'Test runner failed to initialize.'
  : failed === 0
    ? `All ${results.length} tests passed.`
    : `${failed} of ${results.length} tests failed.`;

const resultItems = initializationError
  ? []
  : results.map((result) => {
      const item = document.createElement('li');
      item.className = 'result';

      const badge = document.createElement('span');
      badge.className = `badge ${result.passed ? 'badge-pass' : 'badge-fail'}`;
      badge.textContent = result.passed ? 'PASS' : 'FAIL';

      const name = document.createElement('span');
      name.className = 'result-name';
      name.textContent = result.name;

      item.append(badge, name);
      return item;
    });

elements.results.replaceChildren(...resultItems);

if (initializationError) {
  elements.failuresSection.hidden = false;

  const item = document.createElement('li');
  item.className = 'failure';

  const name = document.createElement('p');
  name.className = 'failure-name';
  name.textContent = 'Test runner initialization';

  const message = document.createElement('p');
  message.className = 'failure-message';
  message.textContent =
    initializationError instanceof Error
      ? initializationError.stack || initializationError.message
      : String(initializationError);

  item.append(name, message);
  elements.failureList.replaceChildren(item);
} else {
  const failureItems = results
    .filter((result) => !result.passed)
    .map((failure) => {
      const item = document.createElement('li');
      item.className = 'failure';

      const name = document.createElement('p');
      name.className = 'failure-name';
      name.textContent = failure.name;

      const message = document.createElement('p');
      message.className = 'failure-message';
      message.textContent = failure.error;

      item.append(name, message);
      return item;
    });

  if (failureItems.length > 0) {
    elements.failuresSection.hidden = false;
    elements.failureList.replaceChildren(...failureItems);
  }
}

document.body.dataset.testStatus = initializationError
  ? 'failed'
  : failed === 0
    ? 'passed'
    : 'failed';

window.__VQC_TEST_RESULTS__ = initializationError
  ? {
      total: 0,
      passed: 0,
      failed: 0,
      initializationError:
        initializationError instanceof Error
          ? initializationError.message
          : String(initializationError),
      results: [],
    }
  : {
      total: results.length,
      passed,
      failed,
      results,
    };

if (initializationError) {
  console.error('[VQC tests] runner failed to initialize', initializationError);
} else if (failed === 0) {
  console.log(`[VQC tests] ${passed}/${results.length} passed`);
} else {
  console.error(`[VQC tests] ${failed} of ${results.length} tests failed`, results.filter((result) => !result.passed));
}
