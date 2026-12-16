/**
 * Architecture boundary tests (VQC-010).
 *
 * File lists are DERIVED, not hand-written: platform ids come from the
 * registry imports, manifest content-script paths, and PLATFORM_IDS in
 * shared/constants.js; conventional per-platform files are probed with
 * fetch; the worker import graph is built from the service worker root.
 * A file with an unconventional name that nothing imports or lists in
 * the manifest cannot be discovered from a browser page — import it or
 * list it (see platforms/README.md).
 *
 * Loaded by the quality-engine runner like the other suites. Tests read
 * repo sources via fetch relative to this module; test code is exempt
 * from the no-network grep that applies to shipped code.
 */

import { createRegistry } from '../platforms/registry.js';
import {
  stripComments,
  specifiersOf,
  resolveSpecifier,
  platformOf,
  isServiceModule,
  hasModuleSyntax,
  buildImportGraph,
  reachableFiles,
} from './support/architecture-analysis.js';

const CONVENTIONAL_CORE_SHARED = Object.freeze([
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
  const sourceCache = new Map();
  let discoveryPromise = null;

  async function fetchText(relPath) {
    const response = await fetch(new URL(`../${relPath}`, import.meta.url));
    if (!response.ok) {
      throw new Error(`HTTP ${response.status} for ${relPath}`);
    }
    return response.text();
  }

  async function readCached(relPath) {
    if (!sourceCache.has(relPath)) {
      sourceCache.set(relPath, await fetchText(relPath));
    }
    return sourceCache.get(relPath);
  }

  async function fetchExists(relPath) {
    try {
      const response = await fetch(new URL(`../${relPath}`, import.meta.url));
      return response.ok;
    } catch {
      return false;
    }
  }

  function resolvedSpecifiers(fromPath, source) {
    return specifiersOf(source).map((specifier) => ({
      specifier,
      resolved: resolveSpecifier(fromPath, specifier),
    }));
  }

  async function getDiscovery() {
    if (!discoveryPromise) {
      discoveryPromise = (async () => {
        const manifest = JSON.parse(await readCached('manifest.json'));
        const manifestJs = (manifest.content_scripts ?? []).flatMap((entry) => entry.js ?? []);
        const registrySource = await readCached('platforms/registry.js');
        const constantsSource = await readCached('shared/constants.js');

        const ids = new Set();
        for (const { resolved } of resolvedSpecifiers('platforms/registry.js', registrySource)) {
          const id = platformOf(resolved);
          if (id) ids.add(id);
        }
        for (const jsPath of manifestJs) {
          const id = platformOf(jsPath);
          if (id) ids.add(id);
        }
        const idsMatch = /PLATFORM_IDS\s*=\s*Object\.freeze\(\[([^\]]*)\]\)/.exec(constantsSource);
        if (idsMatch) {
          for (const quoted of idsMatch[1].matchAll(/'([^']+)'/g)) {
            ids.add(quoted[1]);
          }
        }

        const conventionalById = new Map();
        for (const id of ids) {
          const candidates = [
            `platforms/${id}/adapter.js`,
            `platforms/${id}/main-world.js`,
            `platforms/${id}/content.js`,
            `platforms/${id}/service.js`,
            `platforms/${id}/${id}-logic.js`,
          ];
          const existing = [];
          for (const candidate of candidates) {
            if (await fetchExists(candidate)) {
              existing.push(candidate);
            }
          }
          conventionalById.set(id, existing);
        }

        const roots = [
          'background/service-worker.js',
          'platforms/registry.js',
          'popup/popup.js',
          ...manifestJs,
        ];
        const { graph, errors } = await buildImportGraph(roots, readCached);

        const platformFiles = new Set(manifestJs);
        for (const files of conventionalById.values()) {
          for (const file of files) platformFiles.add(file);
        }
        for (const file of graph.keys()) {
          if (platformOf(file) !== null) {
            platformFiles.add(file);
          }
        }

        const coreSharedFiles = new Set();
        for (const file of graph.keys()) {
          if (file.startsWith('core/') || file.startsWith('shared/')) {
            coreSharedFiles.add(file);
          }
        }
        for (const candidate of CONVENTIONAL_CORE_SHARED) {
          if (await fetchExists(candidate)) {
            coreSharedFiles.add(candidate);
          }
        }

        return {
          manifest,
          manifestJs,
          platformIds: [...ids].sort(),
          conventionalById,
          graph,
          graphErrors: errors,
          workerReachable: reachableFiles(graph, 'background/service-worker.js'),
          registryReachable: reachableFiles(graph, 'platforms/registry.js'),
          platformFiles: [...platformFiles].sort(),
          coreSharedFiles: [...coreSharedFiles].sort(),
        };
      })();
    }
    return discoveryPromise;
  }

  function assertDeepEqualSafe(actual, expected, label) {
    assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
  }

  async function violationsFor(files, predicate) {
    const violations = [];
    for (const relPath of files) {
      const entries = resolvedSpecifiers(relPath, await readCached(relPath));
      for (const entry of entries) {
        const violation = predicate(relPath, entry);
        if (violation) {
          violations.push(violation);
        }
      }
    }
    return violations;
  }

  test('architecture: no platform file imports from another platform', async () => {
    const { platformFiles } = await getDiscovery();
    const violations = await violationsFor(platformFiles, (relPath, { specifier, resolved }) => {
      const own = platformOf(relPath);
      const target = platformOf(resolved);
      if (target !== null && target !== own) {
        return `${relPath} -> ${specifier} (${target})`;
      }
      if (isServiceModule(resolved)) {
        return `${relPath} -> ${specifier} (only registry.js may import service modules)`;
      }
      return null;
    });
    assertDeepEqualSafe(violations, [], 'cross-platform import violations');
  });

  test('architecture: only registry.js imports platform services', async () => {
    const { platformFiles, coreSharedFiles } = await getDiscovery();
    const registryEntries = resolvedSpecifiers(
      'platforms/registry.js',
      await readCached('platforms/registry.js'),
    );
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
      ...platformFiles,
      ...coreSharedFiles,
      'background/service-worker.js',
      'popup/popup.js',
    ];
    const violations = await violationsFor(others, (relPath, { specifier, resolved }) =>
      isServiceModule(resolved) ? `${relPath} -> ${specifier}` : null,
    );
    assertDeepEqualSafe(violations, [], 'non-registry service imports');
  });

  test('architecture: core and shared import nothing from platforms', async () => {
    const { coreSharedFiles } = await getDiscovery();
    const violations = await violationsFor(coreSharedFiles, (relPath, { specifier, resolved }) =>
      platformOf(resolved) !== null ? `${relPath} -> ${specifier}` : null,
    );
    assertDeepEqualSafe(violations, [], 'core/shared platform import violations');
  });

  test('architecture: service worker imports only the platform registry', async () => {
    const entries = resolvedSpecifiers(
      'background/service-worker.js',
      await readCached('background/service-worker.js'),
    );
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
    const { manifest, manifestJs } = await getDiscovery();
    assert(
      Array.isArray(manifest.content_scripts) && manifest.content_scripts.length > 0,
      'manifest must declare content_scripts',
    );
    const seen = new Set();
    for (const jsPath of manifestJs) {
      assert(
        /^platforms\/[^/]+\/[^/]+$/.test(jsPath),
        `content script ${jsPath} must live in exactly one platforms/<id>/ folder`,
      );
      assert(!seen.has(jsPath), `content script ${jsPath} is shared between entries`);
      seen.add(jsPath);
      const response = await fetch(new URL(`../${jsPath}`, import.meta.url));
      assert(response.ok, `content script ${jsPath} must exist (HTTP ${response.status})`);
    }
  });

  test('architecture: every registered platform service loads with handleMessage', async () => {
    const { platformIds } = await getDiscovery();
    const registryEntries = resolvedSpecifiers(
      'platforms/registry.js',
      await readCached('platforms/registry.js'),
    );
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
    assert(platformIds.length > 0, 'platform discovery must find at least one platform');
  });

  test('architecture R1: no dynamic import() or importScripts() in worker-reachable files', async () => {
    const { workerReachable } = await getDiscovery();
    const violations = [];
    for (const relPath of workerReachable) {
      const stripped = stripComments(await readCached(relPath));
      if (/\bimport\s*\(/.test(stripped) || /\bimportScripts\s*\(/.test(stripped)) {
        violations.push(relPath);
      }
    }
    assertDeepEqualSafe(
      violations,
      [],
      'dynamic import()/importScripts() in worker-reachable files — MV3 service workers do not support import()',
    );
  });

  test('architecture R2: no worker-incompatible APIs in worker-reachable files', async () => {
    const { workerReachable } = await getDiscovery();
    const patterns = [
      /\bdocument\./,
      /\bwindow\./,
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bXMLHttpRequest\b/,
    ];
    const violations = [];
    for (const relPath of workerReachable) {
      const stripped = stripComments(await readCached(relPath));
      for (const pattern of patterns) {
        if (pattern.test(stripped)) {
          violations.push(`${relPath} matches ${pattern}`);
        }
      }
    }
    assertDeepEqualSafe(violations, [], 'worker-incompatible API use');
  });

  test('architecture R3: pure files do not reference chrome/document/window', async () => {
    const { platformFiles, coreSharedFiles } = await getDiscovery();
    const pureFiles = [
      ...coreSharedFiles,
      ...platformFiles.filter(
        (file) => file.endsWith('-logic.js') || isServiceModule(file),
      ),
    ];
    const patterns = [/\bchrome\./, /\bdocument\./, /\bwindow\./];
    const violations = [];
    for (const relPath of pureFiles) {
      const stripped = stripComments(await readCached(relPath));
      for (const pattern of patterns) {
        if (pattern.test(stripped)) {
          violations.push(`${relPath} matches ${pattern}`);
        }
      }
    }
    assertDeepEqualSafe(violations, [], 'impure references in pure files');
  });

  test('architecture R4: manifest content scripts are classic scripts', async () => {
    const { manifestJs } = await getDiscovery();
    const violations = [];
    for (const relPath of manifestJs) {
      if (hasModuleSyntax(await readCached(relPath))) {
        violations.push(relPath);
      }
    }
    assertDeepEqualSafe(violations, [], 'content scripts using module syntax');
  });

  test('architecture R5: discovered platform files are registered, manifested, or scaffolds', async () => {
    const discovery = await getDiscovery();
    const manifestSet = new Set(discovery.manifestJs);
    const violations = [];
    for (const [platformId, files] of discovery.conventionalById) {
      for (const relPath of files) {
        if (manifestSet.has(relPath) || discovery.registryReachable.has(relPath)) {
          continue;
        }
        const stripped = stripComments(await readCached(relPath)).trim();
        if (/^export\s*\{\s*\};?$/.test(stripped)) {
          continue;
        }
        violations.push(`${platformId}: ${relPath}`);
      }
    }
    assertDeepEqualSafe(violations, [], 'undisposed discovered platform files');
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
