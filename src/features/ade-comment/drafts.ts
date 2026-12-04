/**
 * The comments written on code and not sent yet: kept per window (and across restarts) until
 * "Send to Agent" sends them, one message per agent session.
 */
import { create } from "zustand";
import { useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { call, commands } from "@/platform/ipc";
import { pickItems } from "@/workbench/inputDialogs";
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

/** The open sessions, the most recently active first. */
const openSessions = () =>
  [...useAgents.getState().tasks.values()]
    .filter((t) => t.status !== "archived")
    .sort((a, b) => (b.updatedMs ?? 0) - (a.updatedMs ?? 0));

/**
 * Sends every comment to its session, one message each, and keeps those that could not go.
 * Comments on files no session works on go to a session the user picks.
 */
export async function sendDrafts(): Promise<number> {
  const { sending } = useDrafts.getState();
  const drafts = projectDrafts();
  if (sending || !drafts.length) return 0;
  const groups = draftsBySession(drafts);
  const orphans = groups.get(null);
  if (orphans) {
    groups.delete(null);
    const sessions = openSessions();
    if (!sessions.length) {
      notify({
        level: "info",
        title: tx("No agent session to send the comments to"),
        body: tx("Start a session in the Agents window, then send them again."),
      });
    } else {
      const [chosen] =
        (await pickItems({
          title: tx("Send the Comments to Which Session?"),
          items: sessions.map((t) => ({ key: t.id, label: t.title, description: t.cwd })),
          multiple: false,
        })) ?? [];
      if (chosen) groups.set(chosen, [...(groups.get(chosen) ?? []), ...orphans]);
    }
  }
  useDrafts.setState({ sending: true, editing: null });
  const sent = new Set<string>();
  try {
    for (const [taskId, group] of groups) {
      const task = taskId ? useAgents.getState().tasks.get(taskId) : undefined;
      if (!task) continue;
      const text = draftsMessage(group.map((d) => ({ ...d, rel: relativeTo(task.cwd, d.path) ?? d.path })));
      try {
        // Sequential on purpose: one failure must not hide which sessions got their comments.
        // oxlint-disable-next-line no-await-in-loop
        await call(commands.agentPrompt(task.id, { text, files: [], images: [] }, false));
        for (const d of group) sent.add(d.id);
        notify({
          level: "info",
          title:
            group.length === 1 ? tx`Comment sent to ${task.title}` : tx`${group.length} comments sent to ${task.title}`,
        });
      } catch (e) {
        notify({
          level: "error",
          title: tx`The comments could not be sent to ${task.title}`,
          body: e instanceof Error ? e.message : String(e),
        });
      }
    }
  } finally {
    useDrafts.setState((s) => ({ drafts: s.drafts.filter((d) => !sent.has(d.id)), sending: false }));
  }
  return sent.size;
}
