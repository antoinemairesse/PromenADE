import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ openTask: vi.fn() }));
vi.mock("@/workbench/contributions", async (original) => ({
  ...(await original<typeof import("@/workbench/contributions")>()),
  maybeEditorService: () => ({
    activeInput: () => ({ kind: "agent-session", data: { task: "b" } }),
    onActiveInputChange: () => () => {},
  }),
}));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { ago, listSessions, placeOf, stateOf } from "./model";
import { SessionsView } from "./SessionsView";

const MIN = 60_000;
const task = (id: string, over: Partial<AgentTask> = {}) =>
  ({
    id,
    title: id,
    status: "ready",
    cwd: "/home/me/shop",
    isolation: "local",
    branch: null,
    updatedMs: 0,
    ...over,
  }) as AgentTask;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map(), unread: new Set() });
});

describe("sessions", () => {
  it("list the open sessions, most recent first, filtered by title or branch", () => {
    const tasks = [
      task("old", { updatedMs: 1 }),
      task("new", { updatedMs: 5 }),
      task("gone", { status: "archived", updatedMs: 9 }),
      task("fix", { updatedMs: 3, branch: "agent/login" }),
    ];
    expect(listSessions(tasks).map((t) => t.id)).toEqual(["new", "fix", "old"]);
    expect(listSessions(tasks, "LOGIN").map((t) => t.id)).toEqual(["fix"]);
  });

  it("say when and where they ran, and what they are doing", () => {
    expect([0, 5, 180, 2 * 1440, 15 * 1440].map((m) => ago(0, m * MIN))).toEqual([
      "now",
      "5m ago",
      "3h ago",
      "2d ago",
      "2w ago",
    ]);
    expect(placeOf(task("a"))).toBe("shop");
    expect(placeOf(task("a", { isolation: "worktree", branch: "agent/login" }))).toBe("login");
    expect(stateOf(task("a", { status: "running" }), false)).toBe("working");
    expect(stateOf(task("a", { status: "needsInput" }), false)).toBe("waiting");
    expect(stateOf(task("a"), true)).toBe("unread");
    expect(stateOf(task("a"), false)).toBeNull();
  });

  it("open the one clicked, the one open in the editor marked", () => {
    useAgents.setState({
      tasks: new Map([
        ["a", task("a", { title: "Fix login" })],
        ["b", task("b", { title: "Add cart" })],
      ]),
    });
    render(<SessionsView />);
    expect(screen.getByText("Add cart").closest("button")?.getAttribute("aria-current")).toBe("true");
    screen.getByText("Fix login").click();
    expect(mocks.openTask).toHaveBeenCalledWith("a");
  });
});
