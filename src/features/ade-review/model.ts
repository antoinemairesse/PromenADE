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
export function reviewFiles(
  root: string,
  changed: readonly ChangedFile[],
  status: readonly FileStatus[],
): ReviewFile[] {
  const byRel = new Map<string, ReviewFile>();
  for (const c of changed) {
    if (c.kind === "ignored") continue;
    byRel.set(c.path, { path: joinPath(root, c.path), rel: c.path, kind: c.kind, oldRel: c.oldPath });
  }
  for (const s of status) {
    const rel = s.relPath.replace(/\\/g, "/");
    if (s.unstaged !== "untracked" || byRel.has(rel)) continue;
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

/** Paths are compared without regard to the separator or, on Windows drives, letter case. */
export function samePath(a: string, b: string): boolean {
  const norm = (p: string) => {
    const s = p.replace(/\\/g, "/");
    return /^[a-zA-Z]:\//.test(s) ? s.toLowerCase() : s;
  };
  return norm(a) === norm(b);
}

/** Text removed at a point of the file, shown above the line it was removed before. */
export interface Removal {
  /** 0-based line the removed text was above; the line count when it was at the end. */
  line: number;
  lines: string[];
}

export interface LineMarks {
  /** 0-based lines that are new. */
  added: number[];
  /** 0-based lines that replace other text. */
  modified: number[];
  removals: Removal[];
}

const splitLines = (text: string) => text.replace(/\r?\n$/, "").split(/\r?\n/);

/** How the hunks of a file against the review base mark its lines. */
export function lineMarks(hunks: readonly LineHunk[]): LineMarks {
  const marks: LineMarks = { added: [], modified: [], removals: [] };
  for (const h of hunks) {
    const lines = Array.from({ length: h.lines }, (_, i) => h.start + i);
    if (h.kind === "added") marks.added.push(...lines);
    else marks.modified.push(...lines);
    if (h.kind !== "added" && h.oldText) marks.removals.push({ line: h.start, lines: splitLines(h.oldText) });
  }
  return marks;
}
