/**
 * PromenADE's debug mode: while it is on, the IDE records what makes it slow or heavy, so a
 * report can be sent to whoever fixes it. Off by default, and nothing is recorded while off.
 *
 * - every call to the backend (`invoke`): how long it took, how many ran at the same time, how
 *   large the answer was (command names only, never their arguments);
 * - the moments the window froze (its main thread blocked), with the calls running then;
 * - the memory of the backend, the web view and the language servers, every few seconds;
 * - PromenADE's own steps (the review's loads, GitLab calls) through {@link debugEvent} and
 *   {@link debugSpan};
 * - the errors the page reports.
 *
 * What is kept is bounded: a few hundred entries of each kind, the oldest dropped first.
 */
import { create } from "zustand";
import { call, commands, isTauri } from "@/platform/ipc";

const STORAGE_KEY = "promenade.debug";

/** A call slower than this is kept in the list of slow calls. */
export const SLOW_CALL_MS = 300;
/** A pause of the main thread longer than this is a freeze. */
export const FREEZE_MS = 250;
const LAG_TICK_MS = 200;
export const MEMORY_EVERY_MS = 10_000;

const KEEP = { slow: 200, freezes: 100, memory: 360, events: 300, errors: 100 } as const;

export interface CommandStats {
  count: number;
  totalMs: number;
  maxMs: number;
  errors: number;
  /** Characters of the largest answer, when it was text. */
  maxChars: number;
}

export interface SlowCall {
  at: number;
  command: string;
  ms: number;
  error: string | null;
  chars: number | null;
  /** Calls running at the same time, this one included. */
  concurrent: number;
}

export interface Freeze {
  at: number;
  ms: number;
  /** Calls still running when the window froze. */
  running: string[];
  /** The last PromenADE steps before it. */
  recent: string[];
}

export interface MemorySample {
  at: number;
  /** Bytes by process group ("Backend", "Web view", each language server…). */
  groups: Array<{ label: string; bytes: number }>;
  total: number;
  domNodes: number;
  /** JS heap, where the web view tells it (Chromium only). */
  jsHeap: number | null;
}

export interface DebugEvent {
  /** Unique within a recording. */
  id: number;
  at: number;
  source: string;
  message: string;
  ms: number | null;
}

export interface DebugError {
  at: number;
  message: string;
}

export interface DebugState {
  on: boolean;
  startedAt: number | null;
  commands: Record<string, CommandStats>;
  slow: SlowCall[];
  freezes: Freeze[];
  memory: MemorySample[];
  events: DebugEvent[];
  errors: DebugError[];
  running: number;
  maxRunning: number;
}

const EMPTY: Omit<DebugState, "on"> = {
  startedAt: null,
  commands: {},
  slow: [],
  freezes: [],
  memory: [],
  events: [],
  errors: [],
  running: 0,
  maxRunning: 0,
};

function savedOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export const useDebug = create<DebugState>(() => ({ on: false, ...EMPTY }));

const push = <T>(list: readonly T[], item: T, keep: number): T[] => {
  const next = list.length >= keep ? list.slice(list.length - keep + 1) : list.slice();
  next.push(item);
  return next;
};

let nextEvent = 0;

/** Records a PromenADE step; nothing while debug mode is off. */
export function debugEvent(source: string, message: string, ms: number | null = null): void {
  const s = useDebug.getState();
  if (!s.on) return;
  useDebug.setState({ events: push(s.events, { id: nextEvent++, at: Date.now(), source, message, ms }, KEEP.events) });
}

/** Times a step: call the returned function when it ends, with what to say about it. */
export function debugSpan(source: string, name: string): (message?: string) => void {
  if (!useDebug.getState().on) return () => {};
  const start = performance.now();
  return (message) => debugEvent(source, message ? `${name}: ${message}` : name, Math.round(performance.now() - start));
}

// ---- Calls to the backend

/** Commands the recorder itself sends, left out of what it records. */
const OWN = new Set(["app_metrics"]);
/** Running calls, by number. */
const running = new Map<number, { command: string; start: number }>();
let nextCall = 0;

/** The size of an answer in characters, when it is text or a list of texts (cheap to tell). */
function charsOf(value: unknown): number | null {
  if (typeof value === "string") return value.length;
  if (Array.isArray(value) && value.length && value.every((v) => typeof v === "string" || v === null))
    return value.reduce((n: number, v) => n + (v?.length ?? 0), 0);
  return null;
}

/** Pending updates of the call counters, applied once per frame: a store update per call is too many. */
let pendingStats: Array<{
  command: string;
  ms: number;
  error: string | null;
  chars: number | null;
  concurrent: number;
}> = [];
let flushScheduled = false;

function flushStats() {
  flushScheduled = false;
  const done = pendingStats;
  pendingStats = [];
  const s = useDebug.getState();
  if (!s.on) return;
  const commandsNow = { ...s.commands };
  let slow = s.slow;
  for (const d of done) {
    const c = commandsNow[d.command] ?? { count: 0, totalMs: 0, maxMs: 0, errors: 0, maxChars: 0 };
    commandsNow[d.command] = {
      count: c.count + 1,
      totalMs: c.totalMs + d.ms,
      maxMs: Math.max(c.maxMs, d.ms),
      errors: c.errors + (d.error ? 1 : 0),
      maxChars: Math.max(c.maxChars, d.chars ?? 0),
    };
    if (d.ms >= SLOW_CALL_MS) slow = push(slow, { at: Date.now(), ...d }, KEEP.slow);
  }
  useDebug.setState({ commands: commandsNow, slow, running: running.size });
}

function recordCall(command: string, start: number, result: unknown, error: unknown, concurrent: number) {
  const ms = Math.round(performance.now() - start);
  const message = error === undefined ? null : error instanceof Error ? error.message : JSON.stringify(error);
  pendingStats.push({ command, ms, error: message?.slice(0, 300) ?? null, chars: charsOf(result), concurrent });
  if (!flushScheduled) {
    flushScheduled = true;
    setTimeout(flushStats, 250);
  }
}

type Invoke = (command: string, args?: unknown, options?: unknown) => Promise<unknown>;

function watchCalls(): () => void {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Invoke } }).__TAURI_INTERNALS__;
  const original = internals?.invoke;
  if (!internals || !original) return () => {};
  internals.invoke = function (this: unknown, command: string, args?: unknown, options?: unknown) {
    const promise = original.call(this, command, args, options);
    if (OWN.has(command) || !useDebug.getState().on) return promise;
    const id = nextCall++;
    const start = performance.now();
    running.set(id, { command, start });
    const concurrent = running.size;
    const s = useDebug.getState();
    if (concurrent > s.maxRunning) useDebug.setState({ maxRunning: concurrent });
    promise.then(
      (r) => {
        running.delete(id);
        recordCall(command, start, r, undefined, concurrent);
      },
      (e: unknown) => {
        running.delete(id);
        recordCall(command, start, null, e ?? "error", concurrent);
      },
    );
    return promise;
  } as Invoke;
  return () => {
    if (internals.invoke !== original) internals.invoke = original;
    running.clear();
  };
}

// ---- Freezes

function watchFreezes(): () => void {
  let last = performance.now();
  const timer = setInterval(() => {
    const now = performance.now();
    const late = now - last - LAG_TICK_MS;
    last = now;
    // A hidden window's timers are slowed down on purpose: that is no freeze.
    if (late < FREEZE_MS || document.hidden) return;
    const s = useDebug.getState();
    const freeze: Freeze = {
      at: Date.now(),
      ms: Math.round(late),
      running: [...running.values()].map((r) => `${r.command} (${Math.round(now - r.start)} ms)`).slice(0, 20),
      recent: s.events.slice(-5).map((e) => `${e.source}: ${e.message}`),
    };
    useDebug.setState({ freezes: push(s.freezes, freeze, KEEP.freezes) });
  }, LAG_TICK_MS);
  return () => clearInterval(timer);
}

// ---- Memory

async function sampleMemory(): Promise<void> {
  if (!useDebug.getState().on) return;
  let groups: MemorySample["groups"] = [];
  if (isTauri()) {
    const metrics = await call(commands.appMetrics()).catch(() => null);
    groups = (metrics?.memory ?? [])
      .filter((m) => m.bytes != null)
      .map((m) => ({ label: m.detail ? `${m.label} (${m.detail})` : m.label, bytes: m.bytes! }))
      .sort((a, b) => b.bytes - a.bytes);
  }
  const heap = (performance as unknown as { memory?: { usedJSHeapSize: number } }).memory?.usedJSHeapSize ?? null;
  const sample: MemorySample = {
    at: Date.now(),
    groups: groups.slice(0, 12),
    total: groups.reduce((n, g) => n + g.bytes, 0),
    domNodes: document.getElementsByTagName("*").length,
    jsHeap: heap,
  };
  const s = useDebug.getState();
  if (s.on) useDebug.setState({ memory: push(s.memory, sample, KEEP.memory) });
}

function watchMemory(): () => void {
  void sampleMemory();
  const timer = setInterval(() => void sampleMemory(), MEMORY_EVERY_MS);
  return () => clearInterval(timer);
}

// ---- Errors

function watchErrors(): () => void {
  const add = (message: string) => {
    const s = useDebug.getState();
    useDebug.setState({ errors: push(s.errors, { at: Date.now(), message: message.slice(0, 500) }, KEEP.errors) });
  };
  const onError = (e: ErrorEvent) => add(e.error instanceof Error ? (e.error.stack ?? e.message) : e.message);
  const onRejection = (e: PromiseRejectionEvent) =>
    add(`Unhandled: ${e.reason instanceof Error ? (e.reason.stack ?? e.reason.message) : String(e.reason)}`);
  const consoleError = console.error;
  console.error = (...args: unknown[]) => {
    add(
      args
        .map((a) => (a instanceof Error ? (a.stack ?? a.message) : typeof a === "string" ? a : safeJson(a)))
        .join(" "),
    );
    consoleError.apply(console, args);
  };
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
    if (console.error !== consoleError) console.error = consoleError;
  };
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value)?.slice(0, 300) ?? String(value);
  } catch {
    return String(value);
  }
}

// ---- On and off

let stopWatching: (() => void) | null = null;

/** Turns debug mode on or off; it stays so across restarts. Turning it on starts a new recording. */
export function setDebugMode(on: boolean): void {
  try {
    if (on) localStorage.setItem(STORAGE_KEY, "1");
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Storage unavailable: the mode lasts until the IDE closes.
  }
  if (on === useDebug.getState().on) return;
  stopWatching?.();
  stopWatching = null;
  running.clear();
  pendingStats = [];
  if (!on) {
    useDebug.setState({ on: false, ...EMPTY });
    return;
  }
  useDebug.setState({ on: true, ...EMPTY, startedAt: Date.now() });
  const stops = [watchCalls(), watchFreezes(), watchMemory(), watchErrors()];
  stopWatching = () => stops.reverse().forEach((s) => s());
}

/** Starts again with empty records, debug mode staying on. */
export function clearDebugRecords(): void {
  if (!useDebug.getState().on) return;
  setDebugMode(false);
  setDebugMode(true);
}

/** Turns debug mode on at start when it was on when the IDE closed. */
export function restoreDebugMode(): () => void {
  if (savedOn()) setDebugMode(true);
  return () => {
    stopWatching?.();
    stopWatching = null;
  };
}
