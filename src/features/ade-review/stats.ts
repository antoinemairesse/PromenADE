/**
 * Lines added and removed in each file of the review, against the review base, as a merge
 * request shows them beside each file. The working copy counts, uncommitted changes included.
 */
import { create } from "zustand";
import { call, commands } from "@/platform/ipc";
import type { ReviewFile } from "./model";
import { baseText, useReview, type ReviewState } from "./store";

export interface LineStats {
  added: number;
  removed: number;
}

/** Stats by file path, for the review base they were counted against. */
export const useLineStats = create<{ base: string | null; stats: Record<string, LineStats> }>(() => ({
  base: null,
  stats: {},
}));

const lineCount = (text: string) => (text ? text.split("\n").length - (text.endsWith("\n") ? 1 : 0) : 0);

/** Counts the lines `files` add and remove; files that cannot be read are left out. */
export async function countLines(files: readonly ReviewFile[], s: ReviewState): Promise<Record<string, LineStats>> {
  const present = files.filter((f) => f.kind !== "deleted");
  const texts = present.length ? await call(commands.fsReadTexts(present.map((f) => f.path))).catch(() => []) : [];
  const current = new Map(present.map((f, i) => [f.path, texts[i] ?? null]));
  const counted = await Promise.all(
    files.map(async (f): Promise<[string, LineStats] | null> => {
      try {
        const before = await baseText(f, s);
        if (f.kind === "deleted") return [f.path, { added: 0, removed: lineCount(before) }];
        const after = current.get(f.path);
        if (after == null) return null;
        if (!before) return [f.path, { added: lineCount(after), removed: 0 }];
        const hunks = await commands.vcsDiffHunks(before, after);
        return [
          f.path,
          {
            added: hunks.reduce((n, h) => n + h.lines, 0),
            removed: hunks.reduce((n, h) => n + h.oldLines, 0),
          },
        ];
      } catch {
        return null;
      }
    }),
  );
  return Object.fromEntries(counted.filter((c) => c !== null));
}

let counting = 0;

/** Recounts the review's lines; a newer count wins over an older one still running. */
export async function refreshLineStats(s: ReviewState = useReview.getState()): Promise<void> {
  if (s.status !== "ready" || !s.base) return;
  const run = ++counting;
  const stats = await countLines(s.files, s);
  if (run === counting) useLineStats.setState({ base: s.base, stats });
}

/** Keeps the counts in step with the review: recounted each time it loads. */
export function followLineStats(): () => void {
  return useReview.subscribe((s, prev) => {
    if (s.status === "ready" && (s.files !== prev.files || s.base !== prev.base || prev.status !== "ready"))
      void refreshLineStats(s);
  });
}
