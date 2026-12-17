import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EditorView } from "@codemirror/view";
import {
  expandUnchanged,
  foldLines,
  foldUnchanged,
  foldedOnce,
  hasUnchangedFolds,
  unchangedRanges,
  unfoldAllEffect,
} from "./foldUnchanged";

describe("unchangedRanges", () => {
  it("folds what is further than the context from every change, and only runs worth a bar", () => {
    expect(unchangedRanges([30, 33, 80], 100, 10, 4)).toEqual([
      [1, 19],
      [44, 69],
      [91, 100],
    ]);
    // 3 lines between the contexts: they stay shown.
    expect(unchangedRanges([10, 34], 40, 10, 4)).toEqual([]);
    expect(unchangedRanges([], 100)).toEqual([]);
  });
});

describe("folded unchanged code", () => {
  let view: EditorView;
  const doc = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`).join("\n");
  const bars = () => [...view.contentDOM.querySelectorAll<HTMLElement>(".ade-review-fold")];

  beforeEach(() => {
    view = new EditorView({ doc, extensions: foldUnchanged, parent: document.body });
    view.dispatch({ selection: { anchor: view.state.doc.length } });
  });
  afterEach(() => {
    view.destroy();
    document.body.replaceChildren();
  });

  it("collapses ranges into a bar that expands on click, once per review", () => {
    view.dispatch({ effects: foldLines.of([[5, 20]]) });
    expect(bars().map((b) => b.querySelector(".ade-review-fold-label")?.textContent)).toEqual(["16 unchanged lines"]);
    expect(view.state.doc.toString()).toBe(doc);
    bars()[0]!.querySelector<HTMLButtonElement>(".ade-review-fold-expand")!.click();
    expect(bars()).toEqual([]);
    // The user's choice holds while the review runs.
    view.dispatch({ effects: foldLines.of([[5, 20]]) });
    expect(bars()).toEqual([]);
    expect(foldedOnce(view.state)).toBe(true);
    view.dispatch({ effects: unfoldAllEffect(true) });
    view.dispatch({ effects: foldLines.of([[5, 20]]) });
    expect(bars()).toHaveLength(1);
  });

  it("opens a fold the caret or an edit reaches", () => {
    view.dispatch({
      effects: foldLines.of([
        [2, 10],
        [20, 30],
      ]),
    });
    expect(bars()).toHaveLength(2);
    view.dispatch({ selection: { anchor: view.state.doc.line(5).from } });
    expect(bars()).toHaveLength(1);
    view.dispatch({ changes: { from: view.state.doc.line(25).from, insert: "x" } });
    expect(bars()).toHaveLength(0);
    expect(view.state.doc.line(25).text).toBe("xline 25");
  });

  it("expands every fold at once", () => {
    view.dispatch({
      effects: foldLines.of([
        [2, 10],
        [20, 30],
      ]),
    });
    expect(hasUnchangedFolds(view.state)).toBe(true);
    expect(expandUnchanged(view)).toBe(true);
    expect(bars()).toEqual([]);
    expect(expandUnchanged(view)).toBe(false);
  });
});
