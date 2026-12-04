/**
 * Agent sessions for PromenADE's features (review with AI, comments): find the session to ask,
 * or start one, and send it a message without leaving the editor. The work that follows is
 * tracked as a job, so the features can show its progress where the user is.
 */
import { create } from "zustand";
import type { AgentConfigChoice, AgentConfigOption, AgentEntry, AgentTask } from "@/bindings";
import { pickAgent } from "@/features/agents/commitMessage";
import { useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { pickItems } from "@/workbench/inputDialogs";
import { notify } from "@/workbench/notificationStore";

/** The key of the "new session" choice. */
export const NEW_SESSION = "promenade.newSession";

/** The open sessions, most recently active first. */
export const openSessions = (): AgentTask[] =>
  [...useAgents.getState().tasks.values()]
    .filter((t) => t.status !== "archived")
    .sort((a, b) => (b.updatedMs ?? 0) - (a.updatedMs ?? 0));

/** A session the user picks among the open ones, or a new one; null when cancelled. */
export async function chooseSession(title: string): Promise<AgentTask | typeof NEW_SESSION | null> {
  const sessions = openSessions();
  if (!sessions.length) return NEW_SESSION;
  const [chosen] =
    (await pickItems({
      title,
      items: [
        { key: NEW_SESSION, label: tx("New Session"), description: tx("Start an agent session in this project") },
        ...sessions.map((t) => ({ key: t.id, label: t.title, description: t.cwd })),
      ],
      multiple: false,
    })) ?? [];
  if (chosen === NEW_SESSION) return NEW_SESSION;
  return sessions.find((t) => t.id === chosen) ?? null;
}

/** `config` with its permission mode set to `mode`, when the agent offers that mode. */
export function withMode(
  config: readonly AgentConfigChoice[],
  options: readonly AgentConfigOption[],
  mode: string | undefined,
): AgentConfigChoice[] {
  const option = mode && options.find((o) => o.category === "mode" && o.values.some((v) => v.value === mode));
  return option ? [...config.filter((c) => c.id !== option.id), { id: option.id, value: mode }] : [...config];
}

/**
 * Starts a session in the project with `text` as its first message, in permission `mode` when
 * given and offered; null (and says why) when it can't.
 */
async function startSession(text: string, mode?: string): Promise<AgentTask | null> {
  const { tasks, providers, draft, modelCatalogs } = useAgents.getState();
  const agent = pickAgent(tasks.values(), providers, draft, undefined, modelCatalogs);
  if (!agent) {
    notify({
      level: "warning",
      title: tx("No coding agent available"),
      body: tx("Set one up in Settings › Agents. Agents don't run in projects you haven't trusted."),
    });
    return null;
  }
  const task = await call(
    commands.agentCreate({
      projectRoot: null,
      prompt: { text, files: [], images: [] },
      provider: agent.provider,
      config: withMode(
        agent.config,
        modelCatalogs.get(agent.provider)?.config ?? providers.find((p) => p.id === agent.provider)?.config ?? [],
        mode,
      ),
      isolation: "local",
      base: null,
    }),
  );
  // Its events can arrive before this reply: keep the newer state they carried.
  useAgents.setState((s) => ({
    tasks: s.tasks.has(task.id) ? s.tasks : new Map(s.tasks).set(task.id, task),
    entries: s.entries.has(task.id) ? s.entries : new Map(s.entries).set(task.id, []),
  }));
  return task;
}

export type JobKind = "review" | "comments";

export interface Job {
  kind: JobKind;
  task: string;
  startedMs: number;
  /** The session has started working on it (its status may still be the last turn's before). */
  began?: boolean;
}

/** The work PromenADE asked of agents, by kind: one job of each kind at a time. */
export const useJobs = create<{ jobs: Partial<Record<JobKind, Job>> }>(() => ({ jobs: {} }));

export function endJob(kind: JobKind): void {
  useJobs.setState((s) => {
    const { [kind]: _, ...jobs } = s.jobs;
    return { jobs };
  });
}

/** A job's next state as its session's status changes: null once its turn is over. */
export function nextJob(job: Job, task: AgentTask | undefined): Job | null {
  if (!task || task.status === "failed" || task.status === "limited" || task.status === "archived") return null;
  if (isWorking(task) || task.status === "needsInput") return job.began ? job : { ...job, began: true };
  return job.began ? null : job;
}

let following: (() => void) | null = null;

/** Ends the jobs whose sessions are done, as the sessions change. */
function followJobs(): void {
  if (following) return;
  following = useAgents.subscribe((s, prev) => {
    if (s.tasks === prev.tasks) return;
    const { jobs } = useJobs.getState();
    let changed = false;
    const next: Partial<Record<JobKind, Job>> = {};
    for (const job of Object.values(jobs)) {
      const after = nextJob(job, s.tasks.get(job.task));
      if (after !== job) changed = true;
      if (after) next[job.kind] = after;
    }
    if (changed) useJobs.setState({ jobs: next });
  });
}

/**
 * Sends `text` to `to` (a new session when NEW_SESSION) and tracks the work as a `kind` job;
 * the session answering, or null (and says why) when the message could not go.
 */
export async function ask(
  to: AgentTask | typeof NEW_SESSION,
  text: string,
  kind: JobKind,
  options: { mode?: string } = {},
): Promise<AgentTask | null> {
  try {
    let task: AgentTask | null;
    if (to === NEW_SESSION) task = await startSession(text, options.mode);
    else {
      await call(commands.agentPrompt(to.id, { text, files: [], images: [] }, false));
      task = to;
    }
    if (!task) return null;
    followJobs();
    useJobs.setState((s) => ({ jobs: { ...s.jobs, [kind]: { kind, task: task.id, startedMs: Date.now() } } }));
    return task;
  } catch (e) {
    notify({
      level: "error",
      title: tx("The message could not be sent to the agent"),
      body: e instanceof Error ? e.message : String(e),
    });
    return null;
  }
}

/** What a session is doing now, in a few words, from its last entries. */
export function activityOf(entries: readonly AgentEntry[] | undefined): string | null {
  for (let i = (entries?.length ?? 0) - 1; i >= 0; i--) {
    const e = entries![i]!;
    if (e.type === "tool") return e.title;
    if (e.type === "thought") return tx("Thinking");
    if (e.type === "agent") return tx("Writing");
    if (e.type === "user") return null;
  }
  return null;
}

/** Whether a session is still working on what it was asked. */
export const isWorking = (task: AgentTask | undefined) =>
  !!task && (task.status === "running" || task.status === "starting");
