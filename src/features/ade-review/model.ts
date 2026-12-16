/**
 * Simple review, the model: which files a review shows and how a file's changes against the
 * review base mark its lines. The review compares the working tree (uncommitted changes
 * included) with the merge base of HEAD and the target branch, as a GitLab merge request does.
 */
import type { ChangeKind, ChangedFile, FileStatus, LineHunk } from "@/bindings";

/** Branches tried, in order, when no target branch was chosen for the project. */
export const TARGET_CANDIDATES = ["origin/HEAD", "origin/main", "origin/master", "origin/develop", "main", "master"];

export interface ReviewFile {
  /** Absolute path. */
  path: string;
  /** Path relative to the repository root, with `/`. */
  rel: string;
  kind: ChangeKind;
  /** Repository-relative path at the base, for a renamed file. */
  oldRel: string | null;
}

/** `rel` (with `/`) under `root`, with the root's separator. */
export function joinPath(root: string, rel: string): string {
  const sep = root.includes("\\") && !root.includes("/") ? "\\" : "/";
  return root.replace(/[\\/]+$/, "") + sep + rel.split("/").join(sep);
}

/**
 * The files of a review: those that differ from the base in the working tree, plus untracked
 * files (an agent's new files are part of what is reviewed). Sorted by path.
 */
/** The IDE's own files in the project (`.openidea/`), not part of the changes to review. */
const isIdeData = (rel: string) => rel === ".openidea" || rel.startsWith(".openidea/");

export function reviewFiles(
  root: string,
  changed: readonly ChangedFile[],
  status: readonly FileStatus[],
): ReviewFile[] {
  const byRel = new Map<string, ReviewFile>();
  for (const c of changed) {
    if (c.kind === "ignored" || isIdeData(c.path)) continue;
    byRel.set(c.path, { path: joinPath(root, c.path), rel: c.path, kind: c.kind, oldRel: c.oldPath });
  }
  for (const s of status) {
    const rel = s.relPath.replace(/\\/g, "/");
    if (s.unstaged !== "untracked" || byRel.has(rel) || isIdeData(rel)) continue;
    byRel.set(rel, { path: s.path, rel, kind: "untracked", oldRel: null });
  }
  return [...byRel.values()].sort((a, b) => a.rel.localeCompare(b.rel));
}

/** The file of `files` after (or before, `step` −1) `path`, wrapping around; the first one without `path`. */
export function adjacentFile(files: readonly ReviewFile[], path: string | null, step: 1 | -1): ReviewFile | null {
  if (!files.length) return null;
  const i = path === null ? -1 : files.findIndex((f) => samePath(f.path, path));
  if (i < 0) return step === 1 ? files[0]! : files[files.length - 1]!;
  return files[(i + step + files.length) % files.length]!;
}

/** A path as `samePath` compares it: a key for maps of paths. */
export function pathKey(p: string): string {
  const s = p.replace(/\\/g, "/");
  return /^[a-zA-Z]:\//.test(s) ? s.toLowerCase() : s;
}

/** Paths are compared without regard to the separator or, on Windows drives, letter case. */
export function samePath(a: string, b: string): boolean {
  return pathKey(a) === pathKey(b);
}

/** Text removed at a point of the file, shown above the line it was removed before. */
export interface Removal {
  /** 0-based line the removed text was above; the line count when it was at the end. */
  line: number;
  lines: string[];
}

/** A changed line shown inline: what it gained highlighted, what it lost struck through. */
export interface InlineChange {
  /** 0-based line. */
  line: number;
  /** Ranges of new text, as UTF-16 offsets in the line. */
  inserted: Array<[number, number]>;
  /** Removed text, shown at offset `at` of the line. */
  removed: Array<{ at: number; text: string }>;
}

export interface LineMarks {
  /** 0-based lines that are new. */
  added: number[];
  /** 0-based lines that replace other text. */
  modified: number[];
  /** Modified lines whose change shows within the line. */
  inline: InlineChange[];
  /** Removed text shown in a block above a line: pure deletions, and lines changed too much to show inline. */
  removals: Removal[];
}

const splitLines = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/);

/** Below this share of unchanged text, a line is shown as removed and added rather than inline. */
export const INLINE_SIMILARITY = 0.4;
/** Lines with more tokens than this are compared as a whole. */
const MAX_TOKENS = 400;

const tokens = (line: string) => line.match(/\w+|\s+|[^\w\s]/g) ?? [];

/**
 * The change from `before` to `after` within one line, by words, spaces and punctuation; null
 * when they have too little in common to read inline.
 */
export function inlineDiff(before: string, after: string, line = 0): InlineChange | null {
  const a = tokens(before);
  const b = tokens(after);
  if (a.length > MAX_TOKENS || b.length > MAX_TOKENS) return null;
  // Longest common subsequence of tokens, filled from the end.
  const lcs = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  const change: InlineChange = { line, inserted: [], removed: [] };
  let common = 0;
  let at = 0;
  let i = 0;
  let j = 0;
  const remove = (text: string) => {
    const last = change.removed[change.removed.length - 1];
    if (last && last.at === at) last.text += text;
    else change.removed.push({ at, text });
  };
  const insert = (text: string) => {
    const last = change.inserted[change.inserted.length - 1];
    if (last && last[1] === at) last[1] += text.length;
    else change.inserted.push([at, at + text.length]);
    at += text.length;
  };
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      common += a[i]!.length;
      at += a[i]!.length;
      i++;
      j++;
    } else if (i < a.length && (j === b.length || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) {
      // Removed text first, so it reads before what replaced it.
      remove(a[i++]!);
    } else {
      insert(b[j++]!);
    }
  }
  const longest = Math.max(before.length, after.length);
  if (longest > 0 && common / longest < INLINE_SIMILARITY) return null;
  return change;
}

/**
 * How the hunks of a file against the review base mark its lines. `lineText` reads a line of
 * the current text, to show a modified line's change within it.
 */
export function lineMarks(hunks: readonly LineHunk[], lineText: (line: number) => string): LineMarks {
  const marks: LineMarks = { added: [], modified: [], inline: [], removals: [] };
  for (const h of hunks) {
    const lines = Array.from({ length: h.lines }, (_, i) => h.start + i);
    if (h.kind === "added") {
      marks.added.push(...lines);
      continue;
    }
    const old = h.oldText ? splitLines(h.oldText) : [];
    if (h.kind === "deleted") {
      if (old.length) marks.removals.push({ line: h.start, lines: old });
      continue;
    }
    // Modified: pair old and new lines in order; a pair alike enough shows inline.
    const shownAbove: string[] = [];
    lines.forEach((line, k) => {
      const before = old[k];
      const change = before === undefined ? null : inlineDiff(before, lineText(line), line);
      if (change) marks.inline.push(change);
      else if (before !== undefined) shownAbove.push(before);
      if (before === undefined) marks.added.push(line);
      else marks.modified.push(line);
    });
    shownAbove.push(...old.slice(lines.length));
    if (shownAbove.length) marks.removals.push({ line: h.start, lines: shownAbove });
  }
  return marks;
}
