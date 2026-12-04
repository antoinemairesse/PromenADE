import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";

const mocks = vi.hoisted(() => ({
  editor: vi.fn(),
  prompt: vi.fn(),
  agentPrompt: vi.fn(),
  notify: vi.fn(),
}));
vi.mock("@/editor/api", async (original) => ({
  ...(await original<typeof import("@/editor/api")>()),
  activeEditor: mocks.editor,
}));
vi.mock("@/workbench/inputDialogs", () => ({ promptInput: mocks.prompt }));
vi.mock("@/workbench/notificationStore", () => ({ notify: mocks.notify }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  return { ...real, commands: { ...real.commands, agentPrompt: mocks.agentPrompt } };
});

import type { AgentTask } from "@/bindings";
import { useAgents } from "@/features/agents/store";
import { commentForAgent } from "./send";

function openEditor(path: string, doc: string, from: number, to = from) {
  const state = EditorState.create({ doc, selection: { anchor: from, head: to } });
  mocks.editor.mockReturnValue({ ctx: { path }, view: { state } });
}

beforeEach(() => {
  const task = { id: "t1", title: "Fix login", status: "ready", cwd: "/repo", updatedMs: 1 } as AgentTask;
  useAgents.setState({ tasks: new Map([["t1", task]]) });
  mocks.agentPrompt.mockResolvedValue({ status: "ok", data: null });
  mocks.prompt.mockResolvedValue("Use a constant");
});
afterEach(() => {
  vi.clearAllMocks();
  useAgents.setState({ tasks: new Map() });
});

describe("commentForAgent", () => {
  it("sends the comment on the selected lines to the session working on the file, queued", async () => {
    const doc = "one\ntwo\nthree\nfour";
    openEditor("/repo/src/a.ts", doc, doc.indexOf("two"), doc.indexOf("four"));
    expect(await commentForAgent()).toBe(true);
    expect(mocks.prompt).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Comment for Fix login", multiline: true }),
    );
    expect(mocks.agentPrompt).toHaveBeenCalledWith(
      "t1",
      {
        text: "Review comment on `src/a.ts` lines 2-3:\n\n```\ntwo\nthree\n```\n\nUse a constant",
        files: [],
        images: [],
      },
      false,
    );
  });

  it("comments the caret line when nothing is selected", async () => {
    openEditor("/repo/a.ts", "one\ntwo", 5);
    await commentForAgent();
    expect(mocks.agentPrompt.mock.calls[0]![1].text).toContain("`a.ts` line 2:\n\n```\ntwo\n```");
  });

  it("sends nothing when cancelled, or when no session works on the file", async () => {
    mocks.prompt.mockResolvedValue(null);
    openEditor("/repo/a.ts", "x", 0);
    expect(await commentForAgent()).toBe(false);

    openEditor("/elsewhere/a.ts", "x", 0);
    expect(await commentForAgent()).toBe(false);
    expect(mocks.notify).toHaveBeenCalledWith(
      expect.objectContaining({ title: "No agent session works on this file" }),
    );
    expect(mocks.agentPrompt).not.toHaveBeenCalled();
  });
});
