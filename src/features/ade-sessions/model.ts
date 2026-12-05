/**
 * The Sessions window (Claude desktop's session list): every open agent session, most recent
 * first, as two lines, what it is about and when / where it ran.
 */
import type { AgentTask } from "@/bindings";
import { tx } from "@/platform/i18n";

/** The open sessions matching `query`, most recently active first. */
export function listSessions(tasks: Iterable<AgentTask>, query = ""): AgentTask[] {
  const q = query.trim().toLowerCase();
  return [...tasks]
    .filter((t) => t.status !== "archived")
    .filter((t) => !q || t.title.toLowerCase().includes(q) || (t.branch ?? "").toLowerCase().includes(q))
    .sort((a, b) => (b.updatedMs ?? b.createdMs ?? 0) - (a.updatedMs ?? a.createdMs ?? 0));
}

/** "now", "5m ago", "3h ago", "2d ago", "1w ago". */
export function ago(ms: number | null | undefined, now: number): string {
  if (ms == null) return "";
  const m = Math.floor(Math.max(0, now - ms) / 60_000);
  if (m < 1) return tx("now");
  if (m < 60) return tx`${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return tx`${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return tx`${d}d ago`;
  const w = Math.floor(d / 7);
  return tx`${w}w ago`;
}

/** Where a session runs: its worktree branch, else its folder's name. */
export function placeOf(task: Pick<AgentTask, "cwd" | "branch" | "isolation">): string {
  if (task.isolation === "worktree" && task.branch) return task.branch.replace(/^agent\//, "");
  const parts = String(task.cwd).split(/[\\/]/).filter(Boolean);
  return parts[parts.length - 1] ?? "";
}

/** What the session's dot says: working, waiting for the user, failed, or unread. */
export type SessionState = "working" | "waiting" | "failed" | "unread" | null;

export function stateOf(task: AgentTask, unread: boolean): SessionState {
  if (task.status === "running" || task.status === "starting") return "working";
  if (task.status === "needsInput") return "waiting";
  if (task.status === "failed" || task.status === "limited") return "failed";
  return unread ? "unread" : null;
}

/** A folder of sessions: one of the user's groups (upstream's task groups, shared with the Agents window). */
export interface Folder {
  id: string;
  name: string;
  sessions: AgentTask[];
}

/**
 * The sessions in their folders, in the folders' order, and those in none. While searching
 * (`query`), folders without a match are left out.
 */
export function foldersOf(
  sessions: readonly AgentTask[],
  organize: { groups: readonly { id: string; name: string }[]; groupOf: Readonly<Record<string, string>> },
  query = "",
): { folders: Folder[]; loose: AgentTask[] } {
  const known = new Set(organize.groups.map((g) => g.id));
  const folders = organize.groups.map((g) => ({
    id: g.id,
    name: g.name,
    sessions: sessions.filter((t) => organize.groupOf[t.id] === g.id),
  }));
  const loose = sessions.filter((t) => !known.has(organize.groupOf[t.id] ?? ""));
  return { folders: query.trim() ? folders.filter((f) => f.sessions.length) : folders, loose };
}

const COLLAPSED_KEY = "promenade.sessions.collapsed";

/** The folders the user closed. */
export function savedCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(collapsed: ReadonlySet<string>): void {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...collapsed]));
  } catch {
    // Storage unavailable: the folders stay as they are for this session.
  }
}
