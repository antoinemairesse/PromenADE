/**
 * The comments written on code and not sent yet: kept per window (and across restarts) until
 * "Send to Agent" sends them, one message per agent session.
 */
import { create } from "zustand";
import type { AgentTask } from "@/bindings";
import { ask, chooseSession, NEW_SESSION } from "@/features/ade-agent/session";
import { useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { notify } from "@/workbench/notificationStore";
import { draftsMessage, relativeTo, sessionFor, type Draft } from "./model";

const STORAGE_KEY = "promenade.comments";

interface DraftsState {
  drafts: Draft[];
  /** The comment being edited, if any. */
  editing: string | null;
  sending: boolean;
}

function saved(): Draft[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]");
    return Array.isArray(value) ? (value as Draft[]) : [];
  } catch {
    return [];
  }
}

export const useDrafts = create<DraftsState>(() => ({ drafts: saved(), editing: null, sending: false }));

useDrafts.subscribe((s, prev) => {
  if (s.drafts === prev.drafts) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s.drafts));
  } catch {
    // Storage full or unavailable: the comments stay for this session.
  }
});

let seq = 0;
const newId = () => `${Date.now().toString(36)}-${(++seq).toString(36)}`;

export function addDraft(draft: Omit<Draft, "id">): Draft {
  const added = { ...draft, id: newId() };
  useDrafts.setState((s) => ({ drafts: [...s.drafts, added] }));
  return added;
}

export function updateDraft(id: string, text: string): void {
  useDrafts.setState((s) => ({
    drafts: s.drafts.map((d) => (d.id === id ? { ...d, text } : d)),
    editing: s.editing === id ? null : s.editing,
  }));
}

export function deleteDraft(id: string): void {
  useDrafts.setState((s) => ({
    drafts: s.drafts.filter((d) => d.id !== id),
    editing: s.editing === id ? null : s.editing,
  }));
}

export const editDraft = (id: string | null) => useDrafts.setState({ editing: id });

/** Moves comments to the lines their code moved to; `lines` maps id → [from, to]. */
export function moveDrafts(lines: ReadonlyMap<string, readonly [number, number]>): void {
  useDrafts.setState((s) => ({
    drafts: s.drafts.map((d) => {
      const at = lines.get(d.id);
      return at && (at[0] !== d.from || at[1] !== d.to) ? { ...d, from: at[0], to: at[1] } : d;
    }),
  }));
}

/** The comments on files of the open project: those of other projects wait for theirs. */
export function projectDrafts(drafts: readonly Draft[] = useDrafts.getState().drafts): Draft[] {
  const root = useProject.getState().project?.root;
  return root ? drafts.filter((d) => relativeTo(root, d.path) !== null) : [];
}

export const resetDrafts = () => useDrafts.setState({ drafts: [], editing: null, sending: false });

/** The comments grouped by the session they go to; those of files no session works on under `null`. */
export function draftsBySession(drafts: readonly Draft[] = useDrafts.getState().drafts) {
  const tasks = [...useAgents.getState().tasks.values()];
  const groups = new Map<string | null, Draft[]>();
  for (const d of drafts) {
    const id = sessionFor(tasks, d.path)?.id ?? null;
    groups.set(id, [...(groups.get(id) ?? []), d]);
  }
  return groups;
}

/**
 * Sends every comment to its session, one message each, and keeps those that could not go.
 * Comments on files no session works on go to a session the user picks, or a new one. The
 * user stays where they are: the Review window shows the sessions' progress.
 */
export async function sendDrafts(): Promise<number> {
  const { sending } = useDrafts.getState();
  const drafts = projectDrafts();
  if (sending || !drafts.length) return 0;
  const groups = new Map<AgentTask | typeof NEW_SESSION, Draft[]>();
  const tasks = useAgents.getState().tasks;
  for (const [taskId, group] of draftsBySession(drafts)) {
    const task = taskId ? tasks.get(taskId) : undefined;
    if (task) groups.set(task, group);
  }
  const orphans = draftsBySession(drafts).get(null);
  if (orphans) {
    const to = await chooseSession(tx("Send the Comments to Which Session?"));
    if (to) groups.set(to, [...(groups.get(to) ?? []), ...orphans]);
  }
  useDrafts.setState({ sending: true, editing: null });
  const sent = new Set<string>();
  try {
    for (const [to, group] of groups) {
      const root = to === NEW_SESSION ? (useProject.getState().project?.root ?? null) : to.cwd;
      const text = draftsMessage(group.map((d) => ({ ...d, rel: (root && relativeTo(root, d.path)) ?? d.path })));
      // Sequential on purpose: one failure must not hide which sessions got their comments.
      // oxlint-disable-next-line no-await-in-loop
      const task = await ask(to, text, "comments");
      if (!task) continue;
      for (const d of group) sent.add(d.id);
      notify({
        level: "info",
        title:
          group.length === 1 ? tx`Comment sent to ${task.title}` : tx`${group.length} comments sent to ${task.title}`,
      });
    }
  } finally {
    useDrafts.setState((s) => ({ drafts: s.drafts.filter((d) => !sent.has(d.id)), sending: false }));
  }
  return sent.size;
}
