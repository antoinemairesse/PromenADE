import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { reviewDecorations } from "./editor";
import type { ReviewDiff } from "./diffLines";

const doc = EditorState.create({ doc: "one\ntwo\nthree\nfour" });

function describeDecorations(diff: ReviewDiff) {
  const out: string[] = [];
  reviewDecorations(doc, diff).between(0, doc.doc.length, (from, to, deco) => {
    const line = doc.doc.lineAt(from).number - 1;
    const spec = deco.spec as { class?: string; block?: boolean; side?: number; widget?: unknown };
    const col = from - doc.doc.lineAt(from).from;
    if (spec.block) out.push(`removed@${line}${spec.side! > 0 ? ":after" : ""}`);
    else if (to > from) out.push(`${spec.class}@${line}:${col}-${to - doc.doc.lineAt(from).from}`);
    else out.push(`${spec.class}@${line}`);
  });
  return out;
}

const row = (text: string, oldLine = 1) => ({ text, oldLine, words: [] });

describe("reviewDecorations", () => {
  it("shows changed lines green and the removed ones above the line they preceded", () => {
    expect(
      describeDecorations({
        added: [
          { line: 0, words: [] },
          { line: 2, words: [] },
        ],
        removed: [{ line: 2, rows: [row("old three")] }],
      }),
    ).toEqual(["cm-openidea-lineBg ade-review-added@0", "removed@2", "cm-openidea-lineBg ade-review-added@2"]);
  });

  it("shows lines removed at the end of the file after the last line", () => {
    expect(describeDecorations({ added: [], removed: [{ line: 4, rows: [row("tail")] }] })).toEqual([
      "removed@3:after",
    ]);
  });

  it("ignores lines past the end of the document", () => {
    expect(describeDecorations({ added: [{ line: 7, words: [] }], removed: [] })).toEqual([]);
  });

  it("marks the words that changed in a line", () => {
    expect(describeDecorations({ added: [{ line: 1, words: [[0, 3]] }], removed: [] })).toEqual([
      "cm-openidea-lineBg ade-review-added@1",
      "ade-review-added-word@1:0-3",
    ]);
  });
});
