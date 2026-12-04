/**
 * Claude usage (feature 7): the 5-hour and weekly limits Claude Code last reported, kept across
 * restarts (the agent only reports them while it works), and the sessions to show beside them.
 */
import type { AgentLimit, AgentTask } from "@/bindings";

export const CLAUDE = "claude";
const STORAGE_KEY = "promenade.usage.claude";

/** The windows shown, in order: the 5-hour one first, then the weekly ones. */
const ORDER = ["five_hour", "seven_day", "seven_day_opus", "seven_day_sonnet"];

/** The limits worth showing, 5-hour first; a window whose reset has passed is used at 0%. */
export function shownLimits(limits: readonly AgentLimit[], now: number): AgentLimit[] {
  return limits
    .filter((l) => ORDER.includes(l.window))
    .map((l) => (l.resetsMs != null && l.resetsMs <= now ? { ...l, usedPercent: 0, resetsMs: null } : l))
    .sort((a, b) => ORDER.indexOf(a.window) - ORDER.indexOf(b.window));
}

/** The most used of `limits`, the one the status bar shows. */
export function tightest(limits: readonly AgentLimit[]): AgentLimit | null {
  return limits.reduce<AgentLimit | null>((m, l) => ((l.usedPercent ?? 0) > (m?.usedPercent ?? -1) ? l : m), null);
}

/** How full a window is: ok below 70%, warning below 90%, then critical. */
export const level = (percent: number) => (percent >= 90 ? "critical" : percent >= 70 ? "warning" : "ok");

/** The colour of a window's use: blue below 50%, yellow below 75%, orange below 90%, then red. */
export const heat = (percent: number) =>
  percent >= 90 ? "red" : percent >= 75 ? "orange" : percent >= 50 ? "yellow" : "blue";

export function savedLimits(): AgentLimit[] {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? (raw as AgentLimit[]) : [];
  } catch {
    return [];
  }
}

export function saveLimits(limits: readonly AgentLimit[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(limits));
  } catch {
    // Storage unavailable: the limits show until the IDE closes.
  }
}

const STATUS_ORDER: Record<AgentTask["status"], number> = {
  needsInput: 0,
  running: 1,
  starting: 1,
  limited: 2,
  failed: 3,
  ready: 4,
  archived: 5,
};

/** The open Claude sessions: those waiting for the user first, then running, then by last activity. */
export function claudeSessions(tasks: Iterable<AgentTask>): AgentTask[] {
  return [...tasks]
    .filter((t) => t.provider === CLAUDE && t.status !== "archived")
    .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || (b.updatedMs ?? 0) - (a.updatedMs ?? 0));
}
