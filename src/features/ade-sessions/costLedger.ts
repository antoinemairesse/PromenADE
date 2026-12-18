/**
 * What each session has cost across restarts of its agent, so its card's cost never goes down.
 *
 * Claude Code reports the cost of its own process (`total_cost_usd` of each `result`), and a
 * session gets a new process whenever it is loaded again: after an app restart, once the IDE
 * released an idle session, after an undo, a crash or a resume. The new process counts from
 * zero, so the reported cost drops (8 → 1). When it drops, the value it had is carried: the
 * session's cost is what was carried plus what its current process reports. Kept in
 * localStorage by task id, so it survives an app restart; a project's entries for tasks it no
 * longer has are dropped.
 */
import { create } from "zustand";
import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";

const KEY = "promenade.sessions.cost";
/** The values one run of the agent reported, newest last, at most this many. */
const RUN_VALUES = 32;

export interface CostRecord {
  /** The task's project root: its entries are cleaned up with that project's task list. */
  root: string | null;
  /** US dollars spent by the agent's earlier processes. */
  carried: number;
  /** What its current process reported last. */
  last: number;
  /**
   * The current process's earlier reports. Seeing one again is a stale copy (the task file was
   * saved before the last report), not a new process.
   */
  run: number[];
}

/** `record` with `reported` folded in; the same object when nothing changed. */
export function foldCost(record: CostRecord | undefined, reported: number, root: string | null): CostRecord {
  if (!record) return { root, carried: 0, last: reported, run: [] };
  if (reported === record.last || record.run.includes(reported)) return record;
  if (reported > record.last) {
    return { ...record, root, last: reported, run: [...record.run, record.last].slice(-RUN_VALUES) };
  }
  // The agent counts from zero again: what its previous process spent is carried.
  return { root, carried: record.carried + record.last, last: reported, run: [] };
}

/** The session's cost so far: what was carried plus what the current process reports. */
export function costTotal(record: CostRecord | undefined, reported: number | null): number | null {
  if (reported == null) return record ? record.carried + record.last : null;
  const r = foldCost(record, reported, record?.root ?? null);
  return r.carried + r.last;
}

/** The reported USD cost of `task`, if any. */
export function reportedCost(task: Pick<AgentTask, "usage">): number | null {
  const cost = task.usage?.cost;
  return cost?.amount != null && cost.currency.toUpperCase() === "USD" ? cost.amount : null;
}

/** The records saved by an earlier run of the app. */
export function loadCostRecords(): Record<string, CostRecord> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return parsed && typeof parsed === "object" ? (parsed as Record<string, CostRecord>) : {};
  } catch {
    return {};
  }
}

function save(records: Record<string, CostRecord>): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(records));
  } catch {
    // Storage unavailable: the carried costs last until the app closes.
  }
}

export const useCostLedger = create<{ records: Record<string, CostRecord> }>(() => ({ records: loadCostRecords() }));

/**
 * The records after `tasks` reported their costs. Records of a project whose tasks are listed
 * (one of their roots) but whose task is gone are dropped.
 */
export function reconcile(
  records: Readonly<Record<string, CostRecord>>,
  tasks: Iterable<AgentTask>,
): Record<string, CostRecord> {
  let next: Record<string, CostRecord> | null = null;
  const ids = new Set<string>();
  const roots = new Set<string>();
  for (const task of tasks) {
    ids.add(task.id);
    const root = task.projectRoot ?? null;
    if (root) roots.add(root);
    const reported = reportedCost(task);
    if (reported == null) continue;
    const before = (next ?? records)[task.id];
    const after = foldCost(before, reported, root ?? before?.root ?? null);
    if (after !== before) (next ??= { ...records })[task.id] = after;
  }
  for (const [id, r] of Object.entries(next ?? records)) {
    if (!ids.has(id) && r.root && roots.has(r.root)) {
      next ??= { ...records };
      delete next[id];
    }
  }
  return next ?? (records as Record<string, CostRecord>);
}

/** Follows every task's reported cost while the app runs (the Sessions window may be closed). */
export function trackCosts(): () => void {
  const update = (tasks: ReadonlyMap<string, AgentTask>) => {
    const { records } = useCostLedger.getState();
    const next = reconcile(records, tasks.values());
    if (next === records) return;
    useCostLedger.setState({ records: next });
    save(next);
  };
  update(useAgents.getState().tasks);
  return useAgents.subscribe((s, prev) => {
    if (s.tasks !== prev.tasks) update(s.tasks);
  });
}
