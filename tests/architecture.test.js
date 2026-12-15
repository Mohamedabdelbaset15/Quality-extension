/**
 * Architecture boundary tests (VQC-009, updated for VQC-009b).
 *
 * Enforces platform isolation by reading repo source files (via fetch
 * relative to this module; tests are exempt from the no-network grep
 * that applies to shipped code) and by exercising createRegistry with
 * injected module objects. Loaded by the quality-engine runner like the
 * other suites. MV3 service workers do not support dynamic import(),
 * so the registry is statically imported — rule (f) guards that and
 * rule (g) load-tests every registered platform module in this page.
 */

import { createRegistry } from '../platforms/registry.js';

const PLATFORM_FILES = Object.freeze({
  youtube: Object.freeze([
    'platforms/youtube/adapter.js',
    'platforms/youtube/content.js',
    'platforms/youtube/main-world.js',
    'platforms/youtube/service.js',
    'platforms/youtube/youtube-logic.js',
  ]),
  facebook: Object.freeze(['platforms/facebook/adapter.js']),
  x: Object.freeze(['platforms/x/adapter.js']),
});

const CORE_SHARED_FILES = Object.freeze([
  'core/fallback-engine.js',
  'core/manual-override.js',
  'core/quality-engine.js',
  'core/settings-manager.js',
  'shared/constants.js',
  'shared/utils.js',
]);

/**
 * Register the architecture tests.
 *
 * @param {{
 *   test: (name: string, fn: () => void | Promise<void>) => void,
 *   assert: (condition: unknown, message: string) => void,
 *   assertEqual: (actual: unknown, expected: unknown, label?: string) => void,
 *   assertDeepEqual: (actual: unknown, expected: unknown, label?: string) => void,
 * }} helpers
 */
export function registerArchitectureTests({ test, assert, assertEqual }) {
  async function readRepoFile(relPath) {
    const response = await fetch(new URL(`../${relPath}`, import.meta.url));
    assert(response.ok, `expected to read ${relPath}, got HTTP ${response.status}`);
    return response.text();
  }

  function specifiersOf(source) {
    const pattern =
      /(?:\bimport\s+(?:[^'"]*?\s+from\s+)?|\bexport\s+[^'"]*?\s+from\s+|\bimport\s*\()\s*['"]([^'"]+)['"]/g;
    const found = [];
    let match;
    while ((match = pattern.exec(source)) !== null) {
      found.push(match[1]);
    }
    return found;
  }

  function resolveSpecifier(fromRelPath, specifier) {
    if (!specifier.startsWith('.')) {
      return null;
    }
    const parts = fromRelPath.split('/').slice(0, -1);
    for (const segment of specifier.split('/')) {
      if (segment === '' || segment === '.') {
        continue;
      }
      if (segment === '..') {
        parts.pop();
      } else {
        parts.push(segment);
      }
    }
    return parts.join('/');
  }

  function platformOf(resolvedPath) {
    if (resolvedPath === null) {
      return null;
    }
    const match = /^platforms\/([^/]+)\//.exec(resolvedPath);
    return match ? match[1] : null;
  }

  function isServiceModule(resolvedPath) {
    return resolvedPath !== null && /^platforms\/[^/]+\/service\.js$/.test(resolvedPath);
  }

  async function allSpecifiers(relPath) {
    const source = await readRepoFile(relPath);
    return specifiersOf(source).map((specifier) => ({
      specifier,
      resolved: resolveSpecifier(relPath, specifier),
    }));
  }

  function assertDeepEqualSafe(actual, expected, label) {
    assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
  }

  test('architecture: no platform file imports from another platform', async () => {
    const violations = [];
    for (const [platformId, files] of Object.entries(PLATFORM_FILES)) {
      for (const relPath of files) {
        for (const { specifier, resolved } of await allSpecifiers(relPath)) {
          const target = platformOf(resolved);
          if (target !== null && target !== platformId) {
            violations.push(`${relPath} -> ${specifier} (${target})`);
          }
          if (isServiceModule(resolved)) {
            violations.push(`${relPath} -> ${specifier} (only registry.js may import service modules)`);
          }
        }
      }
    }
    assertDeepEqualSafe(violations, [], 'cross-platform import violations');
  });

  test('architecture: only registry.js imports platform services', async () => {
    const registryEntries = await allSpecifiers('platforms/registry.js');
    const registryResolved = registryEntries.map((entry) => entry.resolved);
    assert(
      registryResolved.length > 0,
      'registry.js must statically import at least one platform service',
    );
    assertDeepEqualSafe(
      registryResolved.filter((resolved) => !isServiceModule(resolved)),
      [],
      'registry.js imports that are not platform services',
    );

    const others = [
      ...Object.values(PLATFORM_FILES).flat(),
      ...CORE_SHARED_FILES,
      'background/service-worker.js',
    ];
    const violations = [];
    for (const relPath of others) {
      for (const { specifier, resolved } of await allSpecifiers(relPath)) {
        if (isServiceModule(resolved)) {
          violations.push(`${relPath} -> ${specifier}`);
        }
      }
    }
    assertDeepEqualSafe(violations, [], 'non-registry service imports');
  });

  test('architecture: core and shared import nothing from platforms', async () => {
    const violations = [];
    for (const relPath of CORE_SHARED_FILES) {
      for (const { specifier, resolved } of await allSpecifiers(relPath)) {
        if (platformOf(resolved) !== null) {
          violations.push(`${relPath} -> ${specifier}`);
        }
      }
    }
    assertDeepEqualSafe(violations, [], 'core/shared platform import violations');
  });

  test('architecture: service worker imports only the platform registry', async () => {
    const entries = await allSpecifiers('background/service-worker.js');
    const platformImports = entries
      .map((entry) => entry.resolved)
      .filter((resolved) => resolved !== null && resolved.startsWith('platforms/'));
    assert(
      platformImports.includes('platforms/registry.js'),
      'service worker must statically import platforms/registry.js',
    );
    assertDeepEqualSafe(
      platformImports.filter((resolved) => resolved !== 'platforms/registry.js'),
      [],
      'service worker direct platform imports',
    );
  });

  test('architecture: manifest content scripts stay inside single platforms', async () => {
    const manifest = JSON.parse(await readRepoFile('manifest.json'));
    assert(
      Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0,
      'manifest must declare content_scripts',
    );
    const seen = new Set();
    for (const entry of manifest.content_scripts) {
      for (const jsPath of entry.js ?? []) {
        assert(
          /^platforms\/[^/]+\/[^/]+$/.test(jsPath),
          `content script ${jsPath} must live in exactly one platforms/<id>/ folder`,
        );
        assert(!seen.has(jsPath), `content script ${jsPath} is shared between entries`);
        seen.add(jsPath);
        const response = await fetch(new URL(`../${jsPath}`, import.meta.url));
        assert(response.ok, `content script ${jsPath} must exist (HTTP ${response.status})`);
      }
    }
  });

  test('architecture: no dynamic import() in worker or registry (MV3)', async () => {
    const files = ['background/service-worker.js', 'platforms/registry.js'];
    for (const relPath of files) {
      const source = await readRepoFile(relPath);
      const stripped = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      assert(
        !/\bimport\s*\(/.test(stripped),
        `${relPath} must not use dynamic import( — MV3 service workers do not support import()`,
      );
    }
  });

  test('architecture: every registered platform service loads with handleMessage', async () => {
    const registryEntries = await allSpecifiers('platforms/registry.js');
    const servicePaths = registryEntries
      .map((entry) => entry.resolved)
      .filter((resolved) => isServiceModule(resolved));
    assert(servicePaths.length > 0, 'registry.js must register at least one platform');
    for (const servicePath of servicePaths) {
      const mod = await import(new URL(`../${servicePath}`, import.meta.url));
      assertEqual(
        typeof mod.handleMessage,
        'function',
        `${servicePath} must export handleMessage when loaded`,
      );
    }
  });

  test('architecture: invalid module returns null with exactly one warning', () => {
    let warns = 0;
    const registry = createRegistry({ bad: {} }, () => {
      warns += 1;
    });
    assertEqual(registry.getHandler('bad'), null, 'first invalid result');
    assertEqual(registry.getHandler('bad'), null, 'second invalid result');
    assertEqual(warns, 1, 'warning count');
  });

  test('architecture: valid module is returned', () => {
    const good = { handleMessage: () => ({ state: {}, decision: {} }) };
    const registry = createRegistry({ good }, () => {});
    assert(registry.getHandler('good') === good, 'valid module returned as-is');
  });

  test('architecture: one invalid platform does not block another', () => {
    const good = { handleMessage: () => ({ state: {}, decision: {} }) };
    const registry = createRegistry({ bad: {}, good }, () => {});
    assertEqual(registry.getHandler('bad'), null, 'bad platform result');
    assert(registry.getHandler('good') === good, 'good platform still returned');
  });

  test('architecture: unknown platform id returns null', () => {
    let warns = 0;
    const registry = createRegistry({}, () => {
      warns += 1;
    });
    assertEqual(registry.getHandler('nope'), null, 'unknown platform result');
    assertEqual(registry.getHandler(undefined), null, 'missing platform result');
    assert(warns >= 1, 'unknown platform warned');
  });
}
