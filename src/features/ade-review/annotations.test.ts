import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import { iconAreaExtension } from "@/editor/core/cm/iconArea";
import type { EditorDocContext } from "@/editor/api";
import { loadMarkdown } from "@/editor/lsp/markdown";
import {
  addAnnotation,
  annotationEditorExtension,
  clearAnnotations,
  resetAnnotations,
  toggleAnnotations,
  toggleAnnotationsAt,
  useAnnotations,
} from "./annotations";

const PATH = "/repo/a.ts";
const ctx = { doc: 1, path: PATH, language: "ts", uiMode: null, readOnly: false } as EditorDocContext;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
let view: EditorView;

beforeEach(() => {
  resetAnnotations();
  view = new EditorView({
    doc: "one\ntwo\nthree",
    extensions: [iconAreaExtension, annotationEditorExtension(ctx)],
    parent: document.body,
  });
});
afterEach(() => {
  view.destroy();
  document.body.replaceChildren();
});

const blocks = () => [...view.dom.querySelectorAll<HTMLElement>(".ade-annotation")];
const icons = () => [...view.dom.querySelectorAll<HTMLElement>(".ade-annotation-toggle")];
const press = (el: Element) => el.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
const lineEl = (n: number) => view.contentDOM.querySelectorAll(".cm-line")[n - 1]!;

describe("annotations in the editor", () => {
  it("shows a file's notes folded, as an icon in the gutter at their first line", async () => {
    addAnnotation({ path: PATH, line: 2, endLine: 3, text: "Why this", kind: "risk" });
    addAnnotation({ path: "/repo/other.ts", line: 1, endLine: 1, text: "elsewhere", kind: "note" });
    await flush();
    expect(blocks()).toEqual([]);
    expect(icons().map((i) => [i.dataset.kind, i.getAttribute("aria-pressed"), i.title])).toEqual([
      ["risk", "false", "Show Risk"],
    ]);
  });

  it("opens a note under its lines from its icon, and folds it again", async () => {
    addAnnotation({ path: PATH, line: 2, endLine: 3, text: "Why this", kind: "risk" });
    await flush();
    press(icons()[0]!);
    await flush();
    expect(blocks().map((b) => [b.dataset.kind, b.querySelector(".ade-annotation-text")?.textContent])).toEqual([
      ["risk", "Why this"],
    ]);
    expect(blocks()[0]!.textContent).toContain("Lines 2–3");
    // Under line 3, so the code clicked stays where it is.
    expect(blocks()[0]!.previousElementSibling?.textContent).toBe("three");
    expect(icons()[0]!.getAttribute("aria-pressed")).toBe("true");
    press(icons()[0]!);
    await flush();
    expect(blocks()).toEqual([]);
  });

  it("opens and closes the notes of a line clicked, not on a selection", async () => {
    addAnnotation({ path: PATH, line: 2, endLine: 3, text: "a", kind: "note" });
    addAnnotation({ path: PATH, line: 1, endLine: 1, text: "b", kind: "note" });
    await flush();
    expect(toggleAnnotationsAt(PATH, 3)).toBe(true);
    await flush();
    expect(blocks().map((b) => b.querySelector(".ade-annotation-text")?.textContent?.trim())).toEqual(["a"]);
    expect(toggleAnnotationsAt(PATH, 2)).toBe(true);
    await flush();
    expect(blocks()).toEqual([]);
    expect(toggleAnnotationsAt("/repo/other.ts", 2)).toBe(false);

    view.posAtCoords = () => view.state.doc.line(1).from;
    view.dispatch({ selection: { anchor: 0, head: 2 } });
    lineEl(1).dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
    await flush();
    expect(blocks()).toEqual([]);
    view.dispatch({ selection: { anchor: 0 } });
    lineEl(1).dispatchEvent(new MouseEvent("click", { bubbles: true, button: 0, detail: 1 }));
    await flush();
    expect(blocks().map((b) => b.querySelector(".ade-annotation-text")?.textContent?.trim())).toEqual(["b"]);
  });

  it("renders its text as Markdown, sanitized", async () => {
    await loadMarkdown();
    const a = addAnnotation({
      path: PATH,
      line: 1,
      endLine: 1,
      text: ["Uses `compare_digest`:", "", "- **constant** time", "", "<img src=x onerror=alert(1)>"].join("\n"),
      kind: "note",
    });
    toggleAnnotations([a.id]);
    await flush();
    const text = blocks()[0]!.querySelector(".ade-annotation-text")!;
    expect(text.querySelector("code")?.textContent).toBe("compare_digest");
    expect(text.querySelector("li strong")?.textContent).toBe("constant");
    expect(text.querySelector("img")?.getAttribute("onerror")).toBeFalsy();
  });

  it("is dismissed by the user, or cleared by the agent", async () => {
    const a = addAnnotation({ path: PATH, line: 1, endLine: 1, text: "a", kind: "note" });
    addAnnotation({ path: PATH, line: 3, endLine: 3, text: "b", kind: "question" });
    toggleAnnotations([a.id]);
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
