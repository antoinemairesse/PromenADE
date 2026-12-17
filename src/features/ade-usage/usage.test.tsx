import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openTask: vi.fn() }));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));

import type { AgentLimit, AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { claudeSessions, heat, level, savedLimits, shownLimits, tightest } from "./model";
import { UsageStatus } from "./UsageStatus";

const NOW = 1_000_000_000_000;
const HOUR = 3_600_000;
const limit = (window: string, usedPercent: number, resetsMs: number | null = NOW + 2 * HOUR): AgentLimit => ({
  window,
  usedPercent,
  resetsMs,
});
const task = (id: string, status: AgentTask["status"], updatedMs = 1, provider = "claude") =>
  ({ id, title: `Task ${id}`, status, updatedMs, provider, cwd: "/r" }) as AgentTask;

beforeEach(() => {
  localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map(), limits: new Map() });
});

describe("usage model", () => {
  it("keeps the 5-hour and weekly windows, 5-hour first, and empties the ones that reset", () => {
    const shown = shownLimits(
      [limit("seven_day", 30), limit("chat", 10), limit("five_hour", 80, NOW - 1), limit("seven_day_opus", 5)],
      NOW,
    );
    expect(shown.map((l) => [l.window, l.usedPercent])).toEqual([
      ["five_hour", 0],
      ["seven_day", 30],
      ["seven_day_opus", 5],
    ]);
    expect(tightest(shown)?.window).toBe("seven_day");
    expect(tightest([])).toBeNull();
    expect([level(10), level(75), level(95)]).toEqual(["ok", "warning", "critical"]);
    expect([heat(10), heat(60), heat(80), heat(95)]).toEqual(["blue", "yellow", "orange", "red"]);
  });

  it("lists the open Claude sessions, those waiting for the user first", () => {
    const sessions = claudeSessions([
      task("a", "ready", 9),
      task("b", "running", 1),
      task("c", "needsInput", 1),
      task("d", "archived", 99),
      task("e", "ready", 1, "codex"),
      task("f", "ready", 20),
    ]);
    expect(sessions.map((t) => t.id)).toEqual(["c", "b", "f", "a"]);
  });
});

describe("UsageStatus", () => {
  it("shows nothing before Claude reported anything or a session opened", () => {
    const { container } = render(<UsageStatus />);
    expect(container).toBeEmptyDOMElement();
  });

  it("shows a donut of the 5-hour window, the tightest window, and every window and session in its popover", () => {
    useAgents.setState({
      limits: new Map([["claude", [limit("five_hour", 42), limit("seven_day", 91, NOW + 50 * HOUR)]]]),
      tasks: new Map([["t1", task("t1", "running")]]),
    });
    render(<UsageStatus />);
    const button = screen.getByRole("button", { name: /Claude/ });
    expect(button.textContent).toBe("Claude7d 91%");
    expect(button.dataset.level).toBe("critical");
    // The donut is the 5-hour window's, not the tightest one's.
    expect(button.querySelector("svg")?.dataset.heat).toBe("blue");
    fireEvent.click(button);
    expect(screen.getByText("5-hour limit")).toBeTruthy();
    expect(screen.getByText("42% · resets in 2h 00m")).toBeTruthy();
    expect(screen.getByText("Weekly limit")).toBeTruthy();
    fireEvent.click(screen.getByText("Task t1"));
    expect(mocks.openTask).toHaveBeenCalledWith("t1");
    // Kept for the next run, when Claude has not reported yet.
    expect(savedLimits().map((l) => l.window)).toEqual(["five_hour", "seven_day"]);
  });

  it("shows the limits saved by an earlier run", () => {
    localStorage.setItem("promenade.usage.claude", JSON.stringify([limit("five_hour", 12)]));
    render(<UsageStatus />);
    expect(screen.getByRole("button").textContent).toBe("Claude5h 12%");
    act(() => useAgents.setState({ limits: new Map([["claude", [limit("five_hour", 15)]]]) }));
    expect(screen.getByRole("button").textContent).toBe("Claude5h 15%");
  });

  it("as a ring, fills it to the 5-hour window, and opens the windows without the sessions", () => {
    useAgents.setState({
      limits: new Map([["claude", [limit("five_hour", 80), limit("seven_day", 10)]]]),
      tasks: new Map([["t1", task("t1", "running")]]),
    });
    render(<UsageStatus variant="ring" />);
    const button = screen.getByRole("button", { name: "Claude Usage" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")?.dataset.heat).toBe("orange");
    fireEvent.click(button);
    expect(screen.getByText("Weekly limit")).toBeTruthy();
    expect(screen.queryByText("Task t1")).toBeNull();
  });
});
