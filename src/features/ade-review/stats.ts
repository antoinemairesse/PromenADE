/**
 * Lines added and removed in each file of the review, against the review base, as a merge
 * request shows them beside each file. The working copy counts, uncommitted changes included.
 *
 * A merge request of a large repository can change thousands of files, and the review reloads
 * each time the repository changes: files are counted a few at a time (never all at once, which
 * would fill the backend's thread pool and freeze the whole IDE), a count that a newer one
 * replaced stops, and a file whose text has not changed since it was last counted against the
 * same base keeps its count without being read against the base again.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import { blocksOf, wholeFile, type Block } from "./blocks";
import type { ReviewFile } from "./model";
import { baseText, useReview, type ReviewState } from "./store";
import { contentHash } from "./viewed";
import { debugSpan } from "@/features/ade-debug/recorder";

export interface LineStats {
  added: number;
  removed: number;
  /** The blocks of changes, each to be explained (none for a deleted file). */
  blocks: Block[];
  /** The file's text when counted (`contentHash`; "deleted" for a deleted file): tells whether
   * it changed since the AI review explained it. */
  hash?: string;
}

/** Stats by file path, for the review base they were counted against. */
export const useLineStats = create<{ base: string | null; stats: Record<string, LineStats> }>(() => ({
  base: null,
  stats: {},
}));

/** Files counted at the same time. */
export const COUNT_CONCURRENCY = 4;
/** Files read in one call while counting. */
const READ_BATCH = 16;
/** Past this many characters, a file is too large to diff here: it is shown without counts. */
export const MAX_COUNTED_CHARS = 1_500_000;
/** Past this many files, the rest are shown without counts (the target branch is likely wrong). */
export const MAX_COUNTED_FILES = 3000;

const lineCount = (text: string) => (text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0);

/** What a count was made from, to keep it while neither the base nor the file changed. */
interface Counted {
  base: string;
  hash: string;
  stats: LineStats;
}
const counted = new Map<string, Counted>();

/** Whether a newer count replaced the one running. */
type Stale = () => boolean;

async function countOne(
  f: ReviewFile,
  after: string | null | undefined,
  s: ReviewState,
): Promise<[string, LineStats] | null> {
  try {
    if (f.kind === "deleted") {
      const before = await baseText(f, s, { keep: false });
      return [f.path, { added: 0, removed: lineCount(before), blocks: [], hash: "deleted" }];
    }
    if (after == null || after.length > MAX_COUNTED_CHARS) return null;
    const hash = contentHash(after);
    const known = counted.get(f.path);
    if (known && known.base === s.base && known.hash === hash) return [f.path, known.stats];
    const before = await baseText(f, s, { keep: false });
    let stats: LineStats;
    if (!before) stats = { added: lineCount(after), removed: 0, blocks: wholeFile(lineCount(after)), hash };
    else if (before.length > MAX_COUNTED_CHARS) return null;
    else {
      const hunks = await commands.vcsDiffHunks(before, after);
      stats = {
        added: hunks.reduce((n, h) => n + h.lines, 0),
        removed: hunks.reduce((n, h) => n + h.oldLines, 0),
        blocks: blocksOf(hunks),
        hash,
      };
    }
    counted.set(f.path, { base: s.base!, hash, stats });
    return [f.path, stats];
  } catch {
    return null;
  }
}

/**
 * Counts the lines `files` add and remove; files that cannot be read (or are too large) are left
 * out. `progress` receives the counts so far; `stale` stops the count early.
 */
export async function countLines(
  files: readonly ReviewFile[],
  s: ReviewState,
  { stale = () => false, progress }: { stale?: Stale; progress?: (stats: Record<string, LineStats>) => void } = {},
): Promise<Record<string, LineStats>> {
  const out: Record<string, LineStats> = {};
  const todo = files.slice(0, MAX_COUNTED_FILES);
  let next = 0;
  const worker = async () => {
    while (next < todo.length && !stale()) {
      const batch = todo.slice(next, next + READ_BATCH);
      next += batch.length;
      const present = batch.filter((f) => f.kind !== "deleted");
      const texts = present.length
        ? // oxlint-disable-next-line no-await-in-loop -- a few workers, each reading one batch at a time: the point is to bound the work
          await call(commands.fsReadTexts(present.map((f) => f.path))).catch(() => [] as (string | null)[])
        : [];
      const current = new Map(present.map((f, i) => [f.path, texts[i] ?? null]));
      for (const f of batch) {
        if (stale()) return;
        // oxlint-disable-next-line no-await-in-loop -- one file at a time per worker, so a stale count stops at once
        const result = await countOne(f, current.get(f.path), s);
        if (result) out[result[0]] = result[1];
      }
      progress?.({ ...out });
    }
  };
  await Promise.all(Array.from({ length: Math.min(COUNT_CONCURRENCY, Math.ceil(todo.length / READ_BATCH)) }, worker));
  return out;
}

let counting = 0;

let pending: Promise<void> | null = null;

/** Recounts the review's lines; a newer count stops an older one still running. */
export async function refreshLineStats(s: ReviewState = useReview.getState()): Promise<void> {
  if (s.status !== "ready" || !s.base) return;
  const run = ++counting;
  const stale = () => run !== counting;
  // Forget the counts of another base, and of files no longer in the review.
  const paths = new Set(s.files.map((f) => f.path));
  for (const [path, c] of counted) if (c.base !== s.base || !paths.has(path)) counted.delete(path);
  const sameBase = useLineStats.getState().base === s.base;
  if (!sameBase) useLineStats.setState({ base: s.base, stats: {} });
  const count = (async () => {
    const end = debugSpan("review", "line counts");
    const stats = await countLines(s.files, s, {
      stale,
      // While a new base is counted, the counts show as they come; on the same base the old
      // counts stay until the new ones are all there.
      progress: sameBase ? undefined : (so) => !stale() && useLineStats.setState({ base: s.base, stats: so }),
    });
    end(stale() ? "replaced by a newer count" : `${Object.keys(stats).length} of ${s.files.length} files counted`);
    if (!stale()) useLineStats.setState({ base: s.base, stats });
  })();
  pending = count;
  await count;
}

/** The counts of the loaded review, once counted (waits for a count running). */
export async function currentLineStats(): Promise<Record<string, LineStats>> {
  const s = useReview.getState();
  if (pending) await pending.catch(() => {});
  if (useLineStats.getState().base !== s.base || !Object.keys(useLineStats.getState().stats).length) {
    if (useLineStats.getState().base !== s.base) await refreshLineStats(s);
  }
  return useLineStats.getState().stats;
}

/** Keeps the counts in step with the review: recounted each time it loads. */
export function followLineStats(): () => void {
  return useReview.subscribe((s, prev) => {
    if (
      s.status === "ready" &&
      (s.loads !== prev.loads || s.files !== prev.files || s.base !== prev.base || prev.status !== "ready")
    )
      void refreshLineStats(s);
  });
}

/** For tests. */
export function resetLineStats(): void {
  counting++;
  counted.clear();
  pending = null;
  useLineStats.setState({ base: null, stats: {} });
}
