import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import type { AgentTask } from "@/bindings";
import type { EditorDocContext } from "@/editor/api";
import { useAgents } from "@/features/agents/store";
import type { ProjectInfo } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { addDraft, resetDrafts, useDrafts } from "./drafts";
import { commentEditorExtension, openComposer } from "./editor";

const PATH = "/repo/a.ts";
let view: EditorView;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const ctx = { doc: 1, path: PATH, language: "ts", uiMode: null, readOnly: false } as EditorDocContext;

beforeEach(() => {
  resetDrafts();
  useProject.setState({ project: { root: "/repo" } as ProjectInfo });
  useAgents.setState({
    tasks: new Map([["t", { id: "t", title: "t", status: "ready", cwd: "/repo", updatedMs: 1 } as AgentTask]]),
  });
  view = new EditorView({ doc: "one\ntwo\nthree", extensions: commentEditorExtension(ctx), parent: document.body });
});
afterEach(() => {
  view.destroy();
  document.body.replaceChildren();
  useAgents.setState({ tasks: new Map() });
});

const cards = () => [...view.dom.querySelectorAll(".ade-comment-card")];

describe("comments in the editor", () => {
  it("shows a comment under its code, and deletes it", async () => {
    addDraft({ path: PATH, from: 2, to: 2, code: "two", text: "rename" });
    addDraft({ path: "/repo/other.ts", from: 1, to: 1, code: "x", text: "elsewhere" });
    addDraft({ path: "/another-project/x.ts", from: 1, to: 1, code: "x", text: "not counted" });
    await flush();
    expect(cards().map((c) => c.querySelector(".ade-comment-text")?.textContent)).toEqual(["rename"]);
    // The comments are sent from the Review window, not from under the editor.
    expect(view.dom.querySelector(".cm-panels")).toBeNull();

    const del = [...cards()[0]!.querySelectorAll("button")].find((b) => b.textContent === "Delete")!;
    del.click();
    await flush();
    expect(cards()).toEqual([]);
    expect(useDrafts.getState().drafts.map((d) => d.text)).toEqual(["elsewhere", "not counted"]);
  });

  it("edits a comment in place", async () => {
    addDraft({ path: PATH, from: 1, to: 1, code: "one", text: "old" });
    await flush();
    [...cards()[0]!.querySelectorAll("button")].find((b) => b.textContent === "Edit")!.click();
    await flush();
    const field = cards()[0]!.querySelector("textarea")!;
    expect(field.value).toBe("old");
    field.value = "new";
    field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    await flush();
    expect(useDrafts.getState().drafts[0]!.text).toBe("new");
    expect(cards()[0]!.querySelector(".ade-comment-text")?.textContent).toBe("new");
  });

  it("follows its code when lines are added above", async () => {
    addDraft({ path: PATH, from: 2, to: 3, code: "two\nthree", text: "c" });
    await flush();
    view.dispatch({ changes: { from: 0, insert: "zero\n" } });
    await flush();
    expect(useDrafts.getState().drafts[0]).toMatchObject({ from: 3, to: 4 });
  });

  it("adds a comment on the selected lines from the field above them", async () => {
    view.dispatch({ selection: { anchor: 4, head: 9 } });
    openComposer(view);
    await flush();
    const field = view.dom.querySelector<HTMLTextAreaElement>(".ade-comment-composer textarea");
    expect(field).not.toBeNull();
    field!.value = "split this";
    field!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true }));
    expect(useDrafts.getState().drafts).toMatchObject([
      { path: PATH, from: 2, to: 3, code: "two\nthree", text: "split this" },
    ]);
  });
});
