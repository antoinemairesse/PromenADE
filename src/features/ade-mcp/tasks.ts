/**
 * The checklist an agent shows with its `show_tasks` MCP tool and moves forward with
 * `update_task`, shown in the Tasks tool window.
 */
import { create } from "zustand";

export const TASK_STATUSES = ["pending", "in_progress", "done", "blocked"] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export interface AgentTaskItem {
  id: string;
  text: string;
  status: TaskStatus;
  note: string | null;
}

export interface TaskList {
  title: string | null;
  items: AgentTaskItem[];
}

export const useTaskList = create<{ list: TaskList | null }>(() => ({ list: null }));

let lists = 0;

export function showTasks(title: string | null, texts: readonly string[]): TaskList {
  const n = ++lists;
  const items = texts.map((text, i) => ({ id: `${n}.${i + 1}`, text, status: "pending" as const, note: null }));
  const list = { title, items };
  useTaskList.setState({ list });
  return list;
}

/** Updates step `n` (1-based); throws when there is no such step. */
export function updateTask(n: number, status: TaskStatus, note: string | null): AgentTaskItem {
  const { list } = useTaskList.getState();
  if (!list) throw new Error("No task list: call show_tasks first");
  const item = list.items[n - 1];
  if (!item) throw new Error(`No step ${n}: the list has ${list.items.length}`);
  const updated = { ...item, status, note };
  useTaskList.setState({ list: { ...list, items: list.items.map((it, i) => (i === n - 1 ? updated : it)) } });
  return updated;
}

export const clearTasks = () => useTaskList.setState({ list: null });

/** What an agent reads back after a change: the list with each step's status. */
export function describeTasks(list: TaskList): string {
  const mark: Record<TaskStatus, string> = { pending: "[ ]", in_progress: "[~]", done: "[x]", blocked: "[!]" };
  return list.items.map((t, i) => `${mark[t.status]} ${i + 1}. ${t.text}${t.note ? ` (${t.note})` : ""}`).join("\n");
}
