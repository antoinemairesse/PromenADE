import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  agentPrompt: vi.fn(),
  agentCreate: vi.fn(),
  pickAgent: vi.fn(),
  notify: vi.fn(),
  pick: vi.fn(),
}));
vi.mock("@/workbench/notificationStore", () => ({ notify: mocks.notify }));
vi.mock("@/workbench/inputDialogs", () => ({ pickItems: mocks.pick }));
vi.mock("@/features/agents/commitMessage", () => ({ pickAgent: mocks.pickAgent }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return {
    ...real,
    commands: { ...real.commands, agentPrompt: mocks.agentPrompt, agentCreate: mocks.agentCreate },
  };
});

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import type { ProjectInfo } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { NEW_SESSION, useJobs } from "@/features/ade-agent/session";
import {
  addDraft,
  deleteDraft,
  editDraft,
  moveDrafts,
  resetDrafts,
  sendDrafts,
  updateDraft,
  useDrafts,
} from "./drafts";

const task = (id: string, cwd: string) => ({ id, title: id, status: "ready", cwd, updatedMs: 1 }) as AgentTask;
const draft = (path: string, from: number, text: string) => ({ path, from, to: from, code: `line ${from}`, text });

beforeEach(() => {
  resetDrafts();
  useProject.setState({ project: { root: "/repo" } as ProjectInfo });
  useAgents.setState({
    tasks: new Map([
      ["root", task("root", "/repo/app")],
      ["wt", task("wt", "/repo/.wt/feat")],
    ]),
  });
  mocks.agentPrompt.mockResolvedValue({ status: "ok", data: null });
});
afterEach(() => {
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map() });
  useProject.setState({ project: null });
});

describe("drafts", () => {
  it("adds, edits, moves and deletes comments, and keeps them across restarts", () => {
    const a = addDraft(draft("/repo/app/a.ts", 3, "first"));
    editDraft(a.id);
    updateDraft(a.id, "changed");
    expect(useDrafts.getState()).toMatchObject({ editing: null, drafts: [{ id: a.id, text: "changed" }] });

    moveDrafts(new Map([[a.id, [5, 6] as const]]));
    expect(useDrafts.getState().drafts[0]).toMatchObject({ from: 5, to: 6 });
    expect(JSON.parse(localStorage.getItem("promenade.comments")!)).toEqual(useDrafts.getState().drafts);

    deleteDraft(a.id);
    expect(useDrafts.getState().drafts).toEqual([]);
  });
});

describe("sendDrafts", () => {
  it("sends all comments in one message per session, then forgets them", async () => {
    addDraft(draft("/repo/app/a.ts", 3, "one"));
    addDraft(draft("/repo/.wt/feat/b.ts", 1, "two"));
    addDraft(draft("/repo/app/a.ts", 1, "three"));
    expect(await sendDrafts()).toBe(3);
    expect(mocks.agentPrompt).toHaveBeenCalledTimes(2);
    const [rootCall, wtCall] = mocks.agentPrompt.mock.calls;
    expect(rootCall![0]).toBe("root");
    expect(rootCall![1].text).toMatch(
      /^Review comments \(2\)[\s\S]*## 1\. .*`a\.ts` line 1:[\s\S]*three[\s\S]*## 2\. .*line 3:[\s\S]*one$/,
    );
    expect(rootCall![2]).toBe(false);
    expect(wtCall![0]).toBe("wt");
    expect(wtCall![1].text).toBe("Review comment on `b.ts` line 1:\n\n```\nline 1\n```\n\ntwo");
    expect(useDrafts.getState().drafts).toEqual([]);
  });

  it("keeps the comments that could not be sent", async () => {
    addDraft(draft("/repo/app/a.ts", 1, "sent"));
    addDraft(draft("/repo/.wt/feat/b.ts", 1, "failed"));
    mocks.agentPrompt.mockImplementation((id: string) =>
      Promise.resolve(
        id === "wt" ? { status: "error", error: { kind: "io", message: "down" } } : { status: "ok", data: null },
      ),
    );
    expect(await sendDrafts()).toBe(1);
    expect(useDrafts.getState().drafts.map((d) => d.text)).toEqual(["failed"]);
    expect(useDrafts.getState().sending).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith(expect.objectContaining({ level: "error" }));
  });

  it("asks which session gets the comments on files no session works on", async () => {
    addDraft(draft("/repo/app/a.ts", 1, "root file"));
    addDraft(draft("/repo/c.ts", 2, "orphan"));
    mocks.pick.mockResolvedValue(["root"]);
    expect(await sendDrafts()).toBe(2);
    expect(mocks.pick).toHaveBeenCalledWith(
      expect.objectContaining({
        items: [
          expect.objectContaining({ key: NEW_SESSION }),
          expect.objectContaining({ key: "root" }),
          expect.objectContaining({ key: "wt" }),
        ],
      }),
    );
    expect(mocks.agentPrompt).toHaveBeenCalledTimes(1);
    expect(mocks.agentPrompt.mock.calls[0]![1].text).toContain("`/repo/c.ts` line 2:");
  });

  it("keeps those comments when no session is picked", async () => {
    addDraft(draft("/repo/c.ts", 1, "orphan"));
    mocks.pick.mockResolvedValue(null);
    expect(await sendDrafts()).toBe(0);
    expect(mocks.agentPrompt).not.toHaveBeenCalled();
    expect(useDrafts.getState().drafts).toHaveLength(1);
  });

  it("starts a session for them when none is open, and follows its work", async () => {
    useAgents.setState({ tasks: new Map() });
    addDraft(draft("/repo/c.ts", 1, "orphan"));
    mocks.pickAgent.mockReturnValue({ provider: "claude", config: [] });
    mocks.agentCreate.mockResolvedValue({ status: "ok", data: task("new", "/repo") });
    expect(await sendDrafts()).toBe(1);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(mocks.agentCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: "claude",
        isolation: "local",
        prompt: expect.objectContaining({ text: expect.stringContaining("`c.ts` line 1:") }),
      }),
    );
    expect(useAgents.getState().tasks.has("new")).toBe(true);
    expect(useJobs.getState().jobs.comments?.task).toBe("new");
    useJobs.setState({ jobs: {} });
  });

  it("leaves the comments of other projects for them", async () => {
    addDraft(draft("/repo/app/a.ts", 1, "here"));
    addDraft(draft("/other/b.ts", 1, "there"));
    expect(await sendDrafts()).toBe(1);
    expect(mocks.pick).not.toHaveBeenCalled();
    expect(useDrafts.getState().drafts.map((d) => d.text)).toEqual(["there"]);
  });
});
