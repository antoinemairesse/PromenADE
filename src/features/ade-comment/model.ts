/**
 * Review comments sent to an agent: which session gets a comment on a file, and the message
 * it receives. Pure, so it is tested without the IDE.
 */
import type { AgentTask } from "@/bindings";

/** `path` with `/` separators, no trailing separator and a lower-case Windows drive letter. */
const normalize = (path: string) =>
  path
    .replace(/\\/g, "/")
    .replace(/\/+$/, "")
    .replace(/^([A-Za-z]):/, (_m, d: string) => `${d.toLowerCase()}:`);

/** `path` relative to `dir`, or null when it is not inside it. */
export function relativeTo(dir: string, path: string): string | null {
  const d = normalize(dir);
  const p = normalize(path);
  return p.startsWith(`${d}/`) ? p.slice(d.length + 1) : null;
}

type Session = Pick<AgentTask, "id" | "title" | "status" | "cwd" | "updatedMs">;

/**
 * The session a comment on `path` goes to: one working in the folder that holds the file (the
 * innermost, so a worktree's own session wins over one at the project root), the most recently
 * active first. Archived sessions are left out.
 */
export function sessionFor<T extends Session>(tasks: Iterable<T>, path: string): T | null {
  let best: T | null = null;
  let bestDepth = -1;
  for (const task of tasks) {
    if (task.status === "archived") continue;
    const rel = relativeTo(task.cwd, path);
    if (rel === null) continue;
    const depth = normalize(task.cwd).length;
    if (depth > bestDepth || (depth === bestDepth && (task.updatedMs ?? 0) > (best?.updatedMs ?? 0))) {
      best = task;
      bestDepth = depth;
    }
  }
  return best;
}

export interface CommentTarget {
  /** The file, relative to the session's folder. */
  rel: string;
  /** 1-based first and last lines. */
  from: number;
  to: number;
  /** The commented code. */
  code: string;
}

export const MAX_CODE_LINES = 40;

const MORE_LINES = /^… \(\d+ more lines\)$/;

/** `code` cut to its first lines, with how many more there were; code already cut stays as it is. */
export function clipCode(code: string): string {
  const lines = code.split(/\r?\n/);
  if (lines.length <= MAX_CODE_LINES) return code;
  if (lines.length === MAX_CODE_LINES + 1 && MORE_LINES.test(lines[MAX_CODE_LINES]!)) return code;
  return [...lines.slice(0, MAX_CODE_LINES), `… (${lines.length - MAX_CODE_LINES} more lines)`].join("\n");
}

/** The message a session receives for a review comment. */
export function commentMessage(target: CommentTarget, comment: string): string {
  const where = target.from === target.to ? `line ${target.from}` : `lines ${target.from}-${target.to}`;
  const code = clipCode(target.code);
  const fence = code.includes("```") ? "````" : "```";
  return [`Review comment on \`${target.rel}\` ${where}:`, "", fence, code, fence, "", comment.trim()].join("\n");
}

/** A comment written on code, kept until it is sent to the agent. */
export interface Draft {
  id: string;
  /** Absolute path of the file. */
  path: string;
  /** 1-based first and last commented lines, kept in step with edits of the file. */
  from: number;
  to: number;
  /** The commented code, as it was when the comment was written. */
  code: string;
  text: string;
}

/** One message holding every comment for a session, in file and line order. */
export function draftsMessage(drafts: ReadonlyArray<CommentTarget & { text: string }>): string {
  if (drafts.length === 1) return commentMessage(drafts[0]!, drafts[0]!.text);
  const sorted = [...drafts].sort((a, b) => a.rel.localeCompare(b.rel) || a.from - b.from);
  return [
    `Review comments (${sorted.length}). Address each one:`,
    ...sorted.map((d, i) => `## ${i + 1}. ${commentMessage(d, d.text)}`),
  ].join("\n\n");
}
