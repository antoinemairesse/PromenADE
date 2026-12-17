/**
 * Test mode (feature 5): finds the tests of a file and what each one checks, to show every test
 * body as one line. Pytest and Django (`def test_…`, in `test_*.py` or an app's `tests.py`), JUnit / Quarkus (`@Test` methods) and Jest / Vitest
 * (`it(…)`, `test(…)`) are recognised from the text alone, line by line: no language server
 * needed, and a file that does not parse still shows its tests.
 */

export interface FoundTest {
  /** What the test checks, in words. */
  summary: string;
  /** 1-based line of the test's header (`def …`, the method signature, `it(…`). */
  header: number;
  /** 1-based first and last lines of its body, folded in test mode. */
  bodyFrom: number;
  bodyTo: number;
}

const TEST_FILE = [
  /(^|\/)test_[^/]*\.py$/,
  // Django's own layout: an app's `tests.py` (or `tests_views.py` beside it).
  /(^|\/)tests?(_[^/]*)?\.py$/,
  /_test\.py$/,
  /(^|\/)tests?\/.*\.py$/,
  /(Test|Tests|IT)\.(java|kt)$/,
  /\.(test|spec)\.[cm]?[jt]sx?$/,
];

/**
 * Whether `path` names a test file. Inside the project `root`, only its own folders count: a
 * project checked out under `~/test/` does not make every Python file a test.
 */
export function isTestFile(path: string, root?: string | null): boolean {
  let p = path.replace(/\\/g, "/");
  const r = root?.replace(/\\/g, "/").replace(/\/+$/, "");
  if (r && p.startsWith(`${r}/`)) p = p.slice(r.length + 1);
  return TEST_FILE.some((re) => re.test(p));
}

/** `test_five_failures_lock` / `shouldLockAfterFiveFailures` → "five failures lock" / "should lock after five failures". */
export function humanize(name: string): string {
  const words = name
    .replace(/^test_?/i, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_$]+/g, " ")
    .trim()
    .toLowerCase();
  return words || name;
}

const indentOf = (line: string) => line.length - line.trimStart().length;
const blank = (line: string) => !line.trim();

/** The first line of a Python docstring opening the body at `lines[i]`, if any. */
function docstring(lines: readonly string[], i: number): string | null {
  const m = lines[i]?.trim().match(/^[rRuU]?("""|''')(.*)$/);
  if (!m) return null;
  const rest = m[2]!.replace(/("""|''')\s*$/, "").trim();
  if (rest) return rest;
  const next = lines[i + 1]?.trim();
  return next && !/^("""|''')/.test(next) ? next : null;
}

function pythonTests(lines: readonly string[]): FoundTest[] {
  const found: FoundTest[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/);
    if (!m) continue;
    const indent = m[1]!.length;
    // The signature may span lines: the body starts after the line ending with `:`.
    let start = i;
    while (start < lines.length && !/:\s*(#.*)?$/.test(lines[start]!)) start++;
    let end = start;
    for (let j = start + 1; j < lines.length; j++) {
      if (blank(lines[j]!)) continue;
      if (indentOf(lines[j]!) <= indent) break;
      end = j;
    }
    if (end === start) continue;
    found.push({
      summary: docstring(lines, start + 1) ?? humanize(m[2]!),
      header: i + 1,
      bodyFrom: start + 2,
      bodyTo: end + 1,
    });
    i = end;
  }
  return found;
}

/** The line closing the brace block opened on line `from` (strings and comments roughly skipped). */
function closingLine(lines: readonly string[], from: number): number | null {
  let depth = 0;
  let opened = false;
  for (let i = from; i < lines.length; i++) {
    const code = lines[i]!.replace(/\/\/.*$/, "").replace(
      /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`/g,
      '""',
    );
    for (const c of code) {
      if (c === "{") {
        depth++;
        opened = true;
      } else if (c === "}") {
        depth--;
        if (opened && depth === 0) return i;
      }
    }
  }
  return null;
}

function braceTest(lines: readonly string[], header: number, summary: string): FoundTest | null {
  let open = header;
  while (open < lines.length && !lines[open]!.includes("{")) open++;
  const close = closingLine(lines, open);
  // A one-line body has nothing to fold.
  if (close === null || close - open < 2) return null;
  return { summary, header: header + 1, bodyFrom: open + 2, bodyTo: close };
}

function jvmTests(lines: readonly string[]): FoundTest[] {
  const found: FoundTest[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!/^\s*@(Test|ParameterizedTest|RepeatedTest|QuarkusTest\w*)\b/.test(lines[i]!)) continue;
    let display: string | null = null;
    let j = i;
    // Annotations up to the method signature.
    while (j < lines.length && (/^\s*@/.test(lines[j]!) || blank(lines[j]!))) {
      display ??= lines[j]!.match(/@DisplayName\(\s*"((?:\\.|[^"\\])*)"/)?.[1] ?? null;
      j++;
    }
    const name = lines[j]?.match(/(\w+)\s*\(/)?.[1];
    if (!name) continue;
    const test = braceTest(lines, j, display ?? humanize(name));
    if (test) {
      found.push(test);
      i = test.bodyTo;
    }
  }
  return found;
}

function jsTests(lines: readonly string[]): FoundTest[] {
  const found: FoundTest[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i]!.match(/^\s*(?:it|test)(?:\.\w+(?:\([^)]*\))?)*\(\s*(["'`])((?:\\.|(?!\1).)*)\1\s*,/);
    if (!m) continue;
    const test = braceTest(lines, i, m[2]!);
    if (test) {
      found.push(test);
      i = test.bodyTo;
    }
  }
  return found;
}

/** The tests of the file at `path` with text `text`; none when it is not a test file. */
export function findTests(path: string, text: string): FoundTest[] {
  if (!isTestFile(path)) return [];
  const lines = text.split(/\r?\n/);
  const p = path.toLowerCase();
  if (p.endsWith(".py")) return pythonTests(lines);
  if (p.endsWith(".java") || p.endsWith(".kt")) return jvmTests(lines);
  return jsTests(lines);
}
