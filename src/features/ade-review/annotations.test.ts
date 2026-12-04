import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import type { EditorDocContext } from "@/editor/api";
import {
  addAnnotation,
  annotationEditorExtension,
  clearAnnotations,
  resetAnnotations,
  useAnnotations,
} from "./annotations";

const PATH = "/repo/a.ts";
const ctx = { doc: 1, path: PATH, language: "ts", uiMode: null, readOnly: false } as EditorDocContext;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let view: EditorView;

beforeEach(() => {
  resetAnnotations();
  view = new EditorView({ doc: "one\ntwo\nthree", extensions: annotationEditorExtension(ctx), parent: document.body });
});
afterEach(() => {
  view.destroy();
  document.body.replaceChildren();
});

const blocks = () => [...view.dom.querySelectorAll<HTMLElement>(".ade-annotation")];

describe("annotations in the editor", () => {
  it("shows a file's notes above their lines, by kind", async () => {
    addAnnotation({ path: PATH, line: 2, endLine: 3, text: "Why this", kind: "risk" });
    addAnnotation({ path: "/repo/other.ts", line: 1, endLine: 1, text: "elsewhere", kind: "note" });
    await flush();
    expect(blocks().map((b) => [b.dataset.kind, b.querySelector(".ade-annotation-text")?.textContent])).toEqual([
      ["risk", "Why this"],
    ]);
    expect(blocks()[0]!.textContent).toContain("Lines 2–3");
    // Above line 2: right after line 1's text in the document flow.
    expect(blocks()[0]!.previousElementSibling?.textContent).toBe("one");
  });

  it("is dismissed by the user, or cleared by the agent", async () => {
    addAnnotation({ path: PATH, line: 1, endLine: 1, text: "a", kind: "note" });
    addAnnotation({ path: PATH, line: 3, endLine: 3, text: "b", kind: "question" });
    await flush();
    blocks()[0]!.querySelector<HTMLButtonElement>(".ade-annotation-dismiss")!.click();
    await flush();
    expect(useAnnotations.getState().items.map((a) => a.text)).toEqual(["b"]);
    expect(clearAnnotations("\\repo\\a.ts")).toBe(1);
    await flush();
    expect(blocks()).toEqual([]);
  });

  it("follows its code when lines are added above", async () => {
    addAnnotation({ path: PATH, line: 2, endLine: 2, text: "a", kind: "note" });
    await flush();
    view.dispatch({ changes: { from: 0, insert: "zero\n" } });
    await flush();
    expect(useAnnotations.getState().items[0]).toMatchObject({ line: 3, endLine: 3 });
  });
});
