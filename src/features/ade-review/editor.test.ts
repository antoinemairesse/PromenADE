import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { reviewDecorations } from "./editor";

const doc = EditorState.create({ doc: "one\ntwo\nthree\nfour" });

function describeDecorations(marks: Parameters<typeof reviewDecorations>[1]) {
  const out: string[] = [];
  reviewDecorations(doc, marks).between(0, doc.doc.length, (from, _to, deco) => {
    const line = doc.doc.lineAt(from).number - 1;
    const spec = deco.spec as { class?: string; block?: boolean; side?: number };
    out.push(spec.block ? `removed@${line}${spec.side! > 0 ? ":after" : ""}` : `${spec.class}@${line}`);
  });
  return out;
}

describe("reviewDecorations", () => {
  it("highlights changed lines and shows removed text above the line it preceded", () => {
    expect(describeDecorations({ added: [0], modified: [2], removals: [{ line: 2, lines: ["old three"] }] })).toEqual([
      "ade-review-added@0",
      "removed@2",
      "ade-review-modified@2",
    ]);
  });

  it("shows text removed at the end of the file after the last line", () => {
    expect(describeDecorations({ added: [], modified: [], removals: [{ line: 4, lines: ["tail"] }] })).toEqual([
      "removed@3:after",
    ]);
  });

  it("ignores lines past the end of the document", () => {
    expect(describeDecorations({ added: [7], modified: [9], removals: [] })).toEqual([]);
  });
});
