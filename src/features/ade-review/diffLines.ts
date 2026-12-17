/**
 * A reviewed file's changes as GitLab's inline diff shows them: every line of the current text
 * that changed is an added (green) line, and the lines it replaced or that were removed show as
 * removed (red) lines right above. A line changed a little marks the words that changed, on both
 * sides.
 */
import type { LineHunk } from "@/bindings";
import { inlineDiff } from "./model";

/** UTF-16 offsets in a line. */
export type Words = Array<[number, number]>;

export interface RemovedLine {
  text: string;
  /** 1-based line at the base. */
  oldLine: number;
  words: Words;
}

/** Removed lines shown above a line of the current text. */
export interface RemovedRows {
  /** 0-based line they were above; the line count when they were at the end. */
  line: number;
  rows: RemovedLine[];
}

export interface AddedLine {
  /** 0-based line. */
  line: number;
  words: Words;
}

export interface ReviewDiff {
  added: AddedLine[];
  removed: RemovedRows[];
}

const splitLines = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/);

const solid = (text: string) => text.replace(/\s+/g, "").length;

/**
 * The words of `line` that are not in `other`, when the two are alike enough to compare; a change
 * of spacing alone (a block indented further) is not marked.
 */
function changedWords(line: string, other: string): Words {
  const words: Words = [];
  for (let [from, to] of inlineDiff(other, line)?.inserted ?? []) {
    while (from < to && /\s/.test(line[from]!)) from++;
    while (to > from && /\s/.test(line[to - 1]!)) to--;
    if (from < to) words.push([from, to]);
  }
  return words;
}

/** Old and new lines of a hunk compared word by word up to this size; a larger one pairs them in order. */
const MAX_PAIRED = 60;
/** How far ahead a removed line looks for the new line it became. */
const LOOKAHEAD = 6;

/**
 * Which removed line became which new line (indexes in the hunk, in order): each takes the most
 * alike of the next few new lines, so a line inserted between two edited ones does not shift the
 * pairs.
 */
export function pairLines(old: readonly string[], now: readonly string[]): Map<number, number> {
  const pairs = new Map<number, number>();
  if (old.length > MAX_PAIRED || now.length > MAX_PAIRED) {
    for (let k = 0; k < Math.min(old.length, now.length); k++) pairs.set(k, k);
    return pairs;
  }
  let next = 0;
  for (let k = 0; k < old.length && next < now.length; k++) {
    let best = -1;
    let bestScore = 0;
    for (let j = next; j < Math.min(now.length, next + LOOKAHEAD); j++) {
      const score = likeness(old[k]!, now[j]!);
      if (score > bestScore) {
        best = j;
        bestScore = score;
      }
    }
    if (best < 0) continue;
    pairs.set(k, best);
    next = best + 1;
  }
  return pairs;
}

/** The share of `after`'s text (spacing aside) kept from `before`, 0 when they are too different to compare. */
function likeness(before: string, after: string): number {
  const change = inlineDiff(before, after);
  if (!change) return 0;
  const inserted = change.inserted.reduce((sum, [from, to]) => sum + solid(after.slice(from, to)), 0);
  const longest = Math.max(solid(before), solid(after));
  return longest ? (solid(after) - inserted) / longest : 1;
}

/** The hunks of a file against the review base, as lines; `lineText` reads a 0-based line of the current text. */
export function reviewDiff(hunks: readonly LineHunk[], lineText: (line: number) => string): ReviewDiff {
  const diff: ReviewDiff = { added: [], removed: [] };
  for (const h of hunks) {
    const old = h.kind !== "added" && h.oldText ? splitLines(h.oldText) : [];
    const now = Array.from({ length: h.lines }, (_, k) => lineText(h.start + k));
    const pairs = h.kind === "modified" ? pairLines(old, now) : new Map<number, number>();
    const pairOf = new Map([...pairs].map(([k, j]) => [j, k]));
    const rows = old.map((text, k): RemovedLine => {
      const j = pairs.get(k);
      return { text, oldLine: h.oldStart + k + 1, words: j === undefined ? [] : changedWords(text, now[j]!) };
    });
    if (rows.length) diff.removed.push({ line: h.start, rows });
    now.forEach((text, j) => {
      const k = pairOf.get(j);
      diff.added.push({ line: h.start + j, words: k === undefined ? [] : changedWords(text, old[k]!) });
    });
  }
  return diff;
}

/** 1-based lines of the current text where something changed: added lines, and the line under removed ones. */
export function changedLines(diff: ReviewDiff, lineCount: number): number[] {
  const lines = new Set<number>();
  for (const a of diff.added) if (a.line < lineCount) lines.add(a.line + 1);
  for (const r of diff.removed) {
    // Rows at the end of the file sit under the last line; others above their line.
    lines.add(Math.min(r.line, lineCount - 1) + 1);
    if (r.line > 0 && r.line < lineCount) lines.add(r.line);
  }
  return [...lines].filter((n) => n >= 1).sort((a, b) => a - b);
}
