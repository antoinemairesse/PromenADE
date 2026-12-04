import { afterEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { commentForm, draftDecorations, selectedLines } from "./editor";

const doc = "one\ntwo\nthree\nfour";
const at = (text: string) => doc.indexOf(text);

describe("selectedLines", () => {
  it("takes the selected lines, without the line a selection ends at the start of", () => {
    const state = EditorState.create({ doc, selection: { anchor: at("two") + 1, head: at("four") } });
    expect(selectedLines(state)).toEqual({ from: 2, to: 3, code: "two\nthree" });
  });

  it("takes the caret line when nothing is selected", () => {
    expect(selectedLines(EditorState.create({ doc, selection: { anchor: at("four") } }))).toEqual({
      from: 4,
      to: 4,
      code: "four",
    });
  });
});

describe("draftDecorations", () => {
  it("marks the commented lines and shows the comment under the last one", () => {
    const state = EditorState.create({ doc });
    const draft = { id: "d", path: "/a", from: 2, to: 3, code: "", text: "why?" };
    const out: string[] = [];
    draftDecorations(state, [draft, { ...draft, id: "e", from: 9, to: 12 }], null).between(
      0,
      doc.length,
      (from, _to, deco) => {
        const line = state.doc.lineAt(from).number;
        out.push(deco.spec.block ? `comment@${line}` : `${deco.spec.class as string}@${line}`);
      },
    );
    // A comment on lines past the end (the file got shorter) shows on the last line.
    expect(out).toEqual(["ade-comment-line@2", "ade-comment-line@3", "comment@3", "ade-comment-line@4", "comment@4"]);
  });
});

describe("commentForm", () => {
  afterEach(() => document.body.replaceChildren());

  const open = (initial = "") => {
    const onSubmit = vi.fn();
    const onCancel = vi.fn();
    const form = commentForm({ initial, submitLabel: "Add Comment", onSubmit, onCancel });
    document.body.append(form);
    const field = form.querySelector("textarea")!;
    const key = (key: string, init: KeyboardEventInit = {}) =>
      field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, ...init }));
    return { form, field, key, onSubmit, onCancel };
  };

  it("submits the trimmed text with Ctrl+Enter, and not an empty comment", () => {
    const { field, key, onSubmit } = open();
    key("Enter", { ctrlKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    field.value = "  rename this  ";
    key("Enter");
    expect(onSubmit).not.toHaveBeenCalled();
    key("Enter", { ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledWith("rename this");
  });

  it("cancels with Escape, and keeps its keys from the IDE's shortcuts", () => {
    const { form, key, onCancel } = open("draft");
    const outside = vi.fn();
    document.body.addEventListener("keydown", outside);
    key("Escape");
    key("a");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(outside).not.toHaveBeenCalled();
    expect(form.querySelector("textarea")!.value).toBe("draft");
  });

  it("has Cancel and submit buttons", () => {
    const { form, field, onSubmit, onCancel } = open();
    const [cancel, submit] = [...form.querySelectorAll("button")];
    field.value = "ok";
    submit!.click();
    cancel!.click();
    expect(onSubmit).toHaveBeenCalledWith("ok");
    expect(onCancel).toHaveBeenCalled();
  });
});
