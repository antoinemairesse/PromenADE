/**
 * The blocks of changes of a reviewed file (its diff hunks against the review base), and which
 * of them the agent explained. The agent notes the blocks worth explaining and leaves out the
 * trivial ones (imports, docstrings, formatting). A note explains the blocks its lines touch.
 */
import type { LineHunk } from "@/bindings";

/** 1-based lines of the current file; a pure deletion is the line it sits above. */
export interface Block {
  start: number;
  end: number;
}

export function blocksOf(hunks: readonly Pick<LineHunk, "start" | "lines">[]): Block[] {
  return hunks.map((h) =>
    h.lines > 0
      ? { start: h.start + 1, end: h.start + h.lines }
      : { start: Math.max(1, h.start), end: Math.max(1, h.start) },
  );
}

/** A whole new file is one block. */
export const wholeFile = (lines: number): Block[] => (lines > 0 ? [{ start: 1, end: lines }] : []);

interface Lines {
  line: number;
  endLine: number;
}

/** Whether a note covers the block: their lines meet (a deletion also counts the line below it). */
export const explains = (note: Lines, block: Block) => note.line <= block.end + 1 && note.endLine >= block.start;

export const unexplained = (blocks: readonly Block[], notes: readonly Lines[]) =>
  blocks.filter((b) => !notes.some((n) => explains(n, b)));

/** `7–9, 16–22, 29`. */
export const describeBlocks = (blocks: readonly Block[]) =>
  blocks.map((b) => (b.start === b.end ? `${b.start}` : `${b.start}-${b.end}`)).join(", ");
