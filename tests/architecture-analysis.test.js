/**
 * Architecture-analysis unit tests (VQC-010).
 *
 * Feeds in-memory fake file maps through tests/support/
 * architecture-analysis.js to prove each architecture rule fires on a
 * violation and stays quiet on clean input — including in files a
 * hardcoded list would never have scanned. Loaded through the runner
 * with the same guarded dynamic-import pattern as the other suites.
 */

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

/**
 * Register the analysis tests.
 *
 * @param {{
 *   test: (name: string, fn: () => void | Promise<void>) => void,
 *   assert: (condition: unknown, message: string) => void,
 *   assertEqual: (actual: unknown, expected: unknown, label?: string) => void,
 *   assertDeepEqual: (actual: unknown, expected: unknown, label?: string) => void,
 * }} helpers
 */
export function registerArchitectureAnalysisTests({ test, assert, assertEqual, assertDeepEqual }) {
  function fakeReadFile(files) {
    return async (relPath) => {
      if (Object.prototype.hasOwnProperty.call(files, relPath)) {
        return files[relPath];
      }
      throw new Error(`HTTP 404 for ${relPath}`);
    };
  }

  function crossPlatformViolations(files, graph) {
    const violations = [];
    for (const [relPath, targets] of graph) {
      const own = platformOf(relPath);
      for (const target of targets) {
        const other = platformOf(target);
        if (own !== null && other !== null && other !== own) {
          violations.push(`${relPath} -> ${target}`);
        }
        void files;
      }
    }
    return violations;
  }

  test('architecture analysis: cross-platform import in a new helper file is found', async () => {
    const files = {
      'platforms/youtube/service.js': "import './helper.js';",
      'platforms/youtube/helper.js': "import '../facebook/adapter.js';",
      'platforms/facebook/adapter.js': 'export {};',
    };
    const { graph, errors } = await buildImportGraph(
      ['platforms/youtube/service.js'],
      fakeReadFile(files),
    );
    assertDeepEqualSafe(errors, [], 'graph errors');
    assert(graph.has('platforms/youtube/helper.js'), 'helper reached through the graph');
    assertDeepEqualSafe(
      crossPlatformViolations(files, graph),
      ['platforms/youtube/helper.js -> platforms/facebook/adapter.js'],
      'cross-platform violations',
    );
  });

  test('architecture analysis: dynamic import() in a worker-reachable core file is found', async () => {
    const files = {
      'background/service-worker.js': "import '../core/engine.js';",
      'core/engine.js': "export const load = () => import('./lazy.js');",
    };
    const { graph } = await buildImportGraph(
      ['background/service-worker.js'],
      fakeReadFile(files),
    );
    const reachable = reachableFiles(graph, 'background/service-worker.js');
    assert(reachable.has('core/engine.js'), 'core file reachable from worker');
    const stripped = stripComments(files['core/engine.js']);
    assert(/\bimport\s*\(/.test(stripped), 'dynamic import() detected in core file');
  });

  test('architecture analysis: chrome. reference in a logic file is found', () => {
    const source = "export const x = chrome.storage.local.get('k');";
    const stripped = stripComments(source);
    assert(/\bchrome\./.test(stripped), 'chrome. detected');
    assertEqual(platformOf('platforms/youtube/youtube-logic.js'), 'youtube', 'logic platform');
    assert(isServiceModule('platforms/youtube/service.js'), 'service module recognised');
    assert(!isServiceModule('platforms/youtube/youtube-logic.js'), 'logic is not a service');
  });

  test('architecture analysis: static import in a fake content script is found', () => {
    assert(hasModuleSyntax("import helper from './helper.js';"), 'static import detected');
    assert(hasModuleSyntax("export const x = 1;"), 'export detected');
    assert(!hasModuleSyntax("(() => { 'use strict'; })();"), 'classic script stays quiet');
  });

  test('architecture analysis: import cycles terminate', async () => {
    const files = {
      'core/a.js': "import './b.js';",
      'core/b.js': "import './a.js';",
    };
    const { graph, errors } = await buildImportGraph(['core/a.js'], fakeReadFile(files));
    assertDeepEqualSafe(errors, [], 'cycle errors');
    assertDeepEqualSafe([...graph.keys()].sort(), ['core/a.js', 'core/b.js'], 'cycle graph keys');
    assertDeepEqualSafe(
      [...reachableFiles(graph, 'core/a.js')].sort(),
      ['core/a.js', 'core/b.js'],
      'cycle reachable set',
    );
  });

  test('architecture analysis: missing files are recorded, not fatal', async () => {
    const files = {
      'background/service-worker.js': "import '../core/gone.js';",
    };
    const { graph, errors } = await buildImportGraph(
      ['background/service-worker.js'],
      fakeReadFile(files),
    );
    assertEqual(errors.length, 1, 'one recorded error');
    assertEqual(errors[0].path, 'core/gone.js', 'missing file recorded');
    assertDeepEqualSafe(graph.get('core/gone.js'), [], 'missing file has no outgoing edges');
  });

  test('architecture analysis: import() inside comments does not fire', () => {
    const source = [
      "/* import('./blocked.js') */",
      "// import('./also-blocked.js')",
      'export const ok = 1;',
    ].join('\n');
    const stripped = stripComments(source);
    assert(!/\bimport\s*\(/.test(stripped), 'commented import() ignored');
    assertDeepEqualSafe(specifiersOf(source), [], 'no specifiers from comments');
  });

  test('architecture analysis: clean mini-graph stays quiet', async () => {
    const files = {
      'background/service-worker.js': "import '../platforms/registry.js';",
      'platforms/registry.js': "import * as youtubeService from './youtube/service.js';",
      'platforms/youtube/service.js':
        "import { evaluate } from './youtube-logic.js';\nexport function handleMessage() {}",
      'platforms/youtube/youtube-logic.js': "import { helper } from '../../core/helper.js';",
      'core/helper.js': 'export const helper = 1;',
    };
    const { graph, errors } = await buildImportGraph(
      ['background/service-worker.js'],
      fakeReadFile(files),
    );
    assertDeepEqualSafe(errors, [], 'clean graph errors');
    assertDeepEqualSafe(crossPlatformViolations(files, graph), [], 'clean cross-platform check');
    for (const relPath of reachableFiles(graph, 'background/service-worker.js')) {
      const stripped = stripComments(files[relPath]);
      assert(!/\bimport\s*\(/.test(stripped), `no dynamic import in ${relPath}`);
      assert(!/\bdocument\./.test(stripped), `no document. in ${relPath}`);
      assert(!/\bwindow\./.test(stripped), `no window. in ${relPath}`);
    }
  });

  test('architecture analysis: specifier extraction covers all forms', () => {
    const source = [
      "import def from './a.js';",
      "import './side.js';",
      "export { x } from './re.js';",
      "const lazy = import('./dyn.js');",
      "import bare from 'some-package';",
    ].join('\n');
    assertDeepEqualSafe(
      specifiersOf(source),
      ['./a.js', './side.js', './re.js', './dyn.js', 'some-package'],
      'all specifier forms',
    );
    assertEqual(resolveSpecifier('platforms/youtube/service.js', './helper.js'), 'platforms/youtube/helper.js', 'same-dir resolution');
    assertEqual(resolveSpecifier('platforms/youtube/service.js', '../facebook/adapter.js'), 'platforms/facebook/adapter.js', 'parent resolution');
    assertEqual(resolveSpecifier('core/engine.js', 'some-package'), null, 'bare specifiers ignored');
  });

  test('architecture analysis: worker-incompatible API in a reachable file is found', async () => {
    const files = {
      'background/service-worker.js': "import '../core/bad.js';",
      'core/bad.js': "export const t = document.title;",
    };
    const { graph } = await buildImportGraph(
      ['background/service-worker.js'],
      fakeReadFile(files),
    );
    const reachable = reachableFiles(graph, 'background/service-worker.js');
    assert(reachable.has('core/bad.js'), 'bad file reachable');
    assert(/\bdocument\./.test(stripComments(files['core/bad.js'])), 'document. detected');
  });

  function assertDeepEqualSafe(actual, expected, label) {
    assertEqual(JSON.stringify(actual), JSON.stringify(expected), label);
  }
}
