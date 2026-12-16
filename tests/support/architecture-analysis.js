/**
 * Architecture analysis helpers (test support only — NOT shipped code).
 *
 * Pure functions over source text and an injected async readFile(relPath),
 * so the architecture rules can be unit-tested with in-memory fake file
 * maps (see tests/architecture-analysis.test.js) instead of only against
 * the real repository tree.
 *
 * Limits (documented, deliberate): stripComments is a simple scanner, not
 * a parser. It does not understand string/template/regex literals, so a
 * `//` or `/*` sequence inside a string literal would be treated as a
 * comment start. The shipped sources scanned by the architecture suite
 * contain no such sequences in code positions that matter; keep it that
 * way. Specifier extraction is likewise regex-based (no AST).
 */

/**
 * Remove block and line comments from source text.
 * Block comments become a single space; line comments are cut to EOL.
 *
 * @param {string} source
 * @returns {string}
 */
export function stripComments(source) {
  return String(source)
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/\/\/.*$/gm, '');
}

const SPECIFIER_PATTERN =
  /(?:\bimport\s+(?:[^'"]*?\s+from\s+)?|\bexport\s+[^'"]*?\s+from\s+|\bimport\s*\()\s*['"]([^'"]+)['"]/g;

const STATIC_SPECIFIER_PATTERN =
  /(?:\bimport\s+(?:[^'"]*?\s+from\s+)?|\bexport\s+[^'"]*?\s+from\s+)\s*['"]([^'"]+)['"]|\bimport\s*['"]([^'"]+)['"]/g;

/**
 * All module specifiers in source (static import, side-effect import,
 * export-from, and dynamic import()), from comment-stripped source.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function specifiersOf(source) {
  const stripped = stripComments(source);
  const found = [];
  let match;
  SPECIFIER_PATTERN.lastIndex = 0;
  while ((match = SPECIFIER_PATTERN.exec(stripped)) !== null) {
    found.push(match[1]);
  }
  return found;
}

/**
 * Only statically followed specifiers (static import, side-effect
 * import, export-from) — the edges of the worker import graph.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function staticSpecifiersOf(source) {
  const stripped = stripComments(source);
  const found = [];
  let match;
  STATIC_SPECIFIER_PATTERN.lastIndex = 0;
  while ((match = STATIC_SPECIFIER_PATTERN.exec(stripped)) !== null) {
    found.push(match[1] ?? match[2]);
  }
  return found;
}

/**
 * Resolve a relative specifier against the importing file's repo-relative
 * path. Returns null for non-relative (bare) specifiers.
 *
 * @param {string} fromPath e.g. 'platforms/youtube/service.js'
 * @param {string} specifier e.g. './youtube-logic.js'
 * @returns {string|null} Normalized repo-relative path.
 */
export function resolveSpecifier(fromPath, specifier) {
  if (typeof specifier !== 'string' || !specifier.startsWith('.')) {
    return null;
  }
  const parts = String(fromPath).split('/').slice(0, -1);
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

/**
 * @param {string|null} path
 * @returns {string|null} Platform id for paths under platforms/<id>/.
 */
export function platformOf(path) {
  if (typeof path !== 'string') {
    return null;
  }
  const match = /^platforms\/([^/]+)\//.exec(path);
  return match ? match[1] : null;
}

/**
 * @param {string|null} path
 * @returns {boolean} True for platforms/<id>/service.js paths.
 */
export function isServiceModule(path) {
  return typeof path === 'string' && /^platforms\/[^/]+\/service\.js$/.test(path);
}

/**
 * @param {string} source
 * @returns {boolean} True when the (stripped) source uses import/export
 * module syntax — forbidden in classic content scripts.
 */
export function hasModuleSyntax(source) {
  return /(?:^|\n)[ \t]*(?:import|export)\s/.test(stripComments(source));
}

/**
 * Build the static import graph reachable from the given roots.
 * Follows static imports and re-exports recursively; ignores bare
 * specifiers; tolerates cycles and missing files (recorded in errors).
 *
 * @param {string[]} roots Repo-relative entry paths.
 * @param {(relPath: string) => Promise<string>} readFile Throws/rejects
 *   (or returns null/undefined) for missing files.
 * @returns {Promise<{graph: Map<string, string[]>, errors: Array<{path: string, message: string}>}>}
 */
export async function buildImportGraph(roots, readFile) {
  const graph = new Map();
  const errors = [];
  const queue = [...roots];
  const queued = new Set(queue);

  while (queue.length > 0) {
    const relPath = queue.shift();
    if (graph.has(relPath)) {
      continue;
    }
    let source;
    try {
      source = await readFile(relPath);
    } catch (error) {
      errors.push({ path: relPath, message: error && error.message ? error.message : String(error) });
      graph.set(relPath, []);
      continue;
    }
    if (typeof source !== 'string') {
      errors.push({ path: relPath, message: 'readFile returned no source' });
      graph.set(relPath, []);
      continue;
    }
    const resolved = [];
    for (const specifier of staticSpecifiersOf(source)) {
      const target = resolveSpecifier(relPath, specifier);
      if (target !== null) {
        resolved.push(target);
        if (!queued.has(target)) {
          queued.add(target);
          queue.push(target);
        }
      }
    }
    graph.set(relPath, resolved);
  }

  return { graph, errors };
}

/**
 * All files reachable from a root through graph edges (including root).
 *
 * @param {Map<string, string[]>} graph
 * @param {string} root
 * @returns {Set<string>}
 */
export function reachableFiles(graph, root) {
  const seen = new Set();
  const stack = [root];
  while (stack.length > 0) {
    const current = stack.pop();
    if (seen.has(current)) {
      continue;
    }
    seen.add(current);
    for (const next of graph.get(current) ?? []) {
      stack.push(next);
    }
  }
  return seen;
}
