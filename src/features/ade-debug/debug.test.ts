import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { debugReport } from "./report";
import { debugEvent, debugSpan, setDebugMode, useDebug } from "./recorder";

type Internals = { invoke: (command: string, args?: unknown) => Promise<unknown> };
const win = window as unknown as { __TAURI_INTERNALS__?: Internals };

beforeEach(() => {
  vi.useFakeTimers();
  win.__TAURI_INTERNALS__ = {
    invoke: (command) =>
      new Promise((resolve, reject) =>
        setTimeout(() => (command === "bad" ? reject(new Error("nope")) : resolve(["ab", "cde"])), 500),
      ),
  };
});

afterEach(() => {
  setDebugMode(false);
  vi.useRealTimers();
  delete win.__TAURI_INTERNALS__;
  localStorage.clear();
});

describe("debug mode", () => {
  it("records nothing while off", () => {
    debugEvent("review", "load");
    debugSpan("review", "x")("done");
    expect(useDebug.getState().events).toEqual([]);
  });

  it("times the backend calls, keeps the slow ones and how many ran at once", async () => {
    setDebugMode(true);
    const calls = [win.__TAURI_INTERNALS__!.invoke("fs_read_texts"), win.__TAURI_INTERNALS__!.invoke("bad")];
    await vi.advanceTimersByTimeAsync(800);
    await Promise.allSettled(calls);
    await vi.advanceTimersByTimeAsync(300);
    const s = useDebug.getState();
    expect(s.commands.fs_read_texts).toMatchObject({ count: 1, errors: 0, maxChars: 5 });
    expect(s.commands.bad).toMatchObject({ count: 1, errors: 1 });
    expect(s.slow.map((c) => c.command).sort()).toEqual(["bad", "fs_read_texts"]);
    expect(s.maxRunning).toBe(2);
  });

  it("gives the backend back its own invoke when turned off", () => {
    const original = win.__TAURI_INTERNALS__!.invoke;
    setDebugMode(true);
    expect(win.__TAURI_INTERNALS__!.invoke).not.toBe(original);
    setDebugMode(false);
    expect(win.__TAURI_INTERNALS__!.invoke).toBe(original);
  });

  it("stays on across restarts", () => {
    setDebugMode(true);
    expect(localStorage.getItem("promenade.debug")).toBe("1");
    setDebugMode(false);
    expect(localStorage.getItem("promenade.debug")).toBeNull();
  });

  it("writes a report of what it recorded", () => {
    setDebugMode(true);
    debugEvent("review", "load: ready, 12 files", 830);
    useDebug.setState({
      freezes: [{ at: Date.now(), ms: 1200, running: ["vcs_status (900 ms)"], recent: ["review: load"] }],
      memory: [
        {
          at: Date.now(),
          groups: [{ label: "Web view", bytes: 2 * 1048576 }],
          total: 2 * 1048576,
          domNodes: 5,
          jsHeap: null,
        },
      ],
    });
    const text = debugReport(useDebug.getState(), { version: "0.1.60", userAgent: "UA", platform: "linux", facts: [] });
    expect(text).toContain("# PromenADE debug report");
    expect(text).toContain("**1200 ms** · running: vcs_status (900 ms)");
    expect(text).toContain("| Web view | 2 MB |");
    expect(text).toContain("[review] load: ready, 12 files (830 ms)");
  });
});
