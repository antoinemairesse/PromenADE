import { act, cleanup, render, screen } from "@testing-library/react";

const progress = () => document.querySelector("[data-job=review]");
import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ agentPrompt: vi.fn(), openTask: vi.fn() }));
vi.mock("@/features/agents/store", async (original) => ({
  ...(await original<typeof import("@/features/agents/store")>()),
  openTask: mocks.openTask,
}));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, agentPrompt: mocks.agentPrompt } };
});

import type { AgentEntry, AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { elapsed, JobProgress } from "./JobProgress";
import { activityOf, ask, nextJob, useJobs, withMode, type Job } from "./session";

const task = (status: AgentTask["status"]) => ({ id: "t", title: "Fix login", status, cwd: "/r" }) as AgentTask;
const job: Job = { kind: "review", task: "t", startedMs: 0 };

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  useJobs.setState({ jobs: {} });
  useAgents.setState({ tasks: new Map(), entries: new Map() });
});

describe("jobs", () => {
  it("end when the session's turn is over, not before it began", () => {
    // The session still shows its last turn's status: the job waits.
    expect(nextJob(job, task("ready"))).toBe(job);
    const began = nextJob(job, task("running"))!;
    expect(began.began).toBe(true);
    expect(nextJob(began, task("running"))).toBe(began);
    expect(nextJob(began, task("needsInput"))).toBe(began);
    expect(nextJob(began, task("ready"))).toBeNull();
    expect(nextJob(job, task("failed"))).toBeNull();
    expect(nextJob(job, undefined)).toBeNull();
  });

  it("say what the session is doing", () => {
    const entries = (...types: AgentEntry[]) => types;
    expect(activityOf(undefined)).toBeNull();
    expect(activityOf(entries({ type: "user", text: "go" } as AgentEntry))).toBeNull();
    expect(
      activityOf(
        entries(
          { type: "user", text: "go" } as AgentEntry,
          { type: "tool", id: "1", title: "Read auth.py" } as AgentEntry,
        ),
      ),
    ).toBe("Read auth.py");
    expect(activityOf(entries({ type: "thought", text: "hm" } as AgentEntry))).toBe("Thinking");
    expect([elapsed(12_400), elapsed(185_000)]).toEqual(["12s", "3m 05s"]);
  });

  it("show their progress where the user is, until the session is done", async () => {
    mocks.agentPrompt.mockResolvedValue({ status: "ok", data: null });
    useAgents.setState({ tasks: new Map([["t", task("ready")]]) });
    await ask(task("ready"), "review", "review");
    render(<JobProgress kind="review" label="Reviewing the changes" />);
    expect(progress()?.textContent).toContain("Reviewing the changes");

    act(() =>
      useAgents.setState({
        tasks: new Map([["t", task("running")]]),
        entries: new Map([["t", [{ type: "tool", id: "1", title: "Read auth.py" } as AgentEntry]]]),
      }),
    );
    expect(progress()?.textContent).toContain("Read auth.py");

    act(() => useAgents.setState({ tasks: new Map([["t", task("needsInput")]]) }));
    expect(progress()?.textContent).toContain("Fix login needs your answer");
    act(() => screen.getByText("Answer").click());
    expect(mocks.openTask).toHaveBeenCalledWith("t");

    act(() => useAgents.setState({ tasks: new Map([["t", task("ready")]]) }));
    expect(progress()).toBeNull();
    expect(useJobs.getState().jobs).toEqual({});
  });

  it("set the permission mode a new session starts in, when the agent offers it", () => {
    const options = [{ id: "mode", category: "mode", values: [{ value: "default" }, { value: "auto" }] }] as never;
    const config = [
      { id: "model", value: "opus" },
      { id: "mode", value: "default" },
    ];
    expect(withMode(config, options, "auto")).toEqual([
      { id: "model", value: "opus" },
      { id: "mode", value: "auto" },
    ]);
    expect(withMode(config, options, "yolo")).toEqual(config);
    expect(withMode(config, options, undefined)).toEqual(config);
  });
});
