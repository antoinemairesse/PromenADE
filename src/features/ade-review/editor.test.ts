import { describe, expect, it } from "vitest";
import { EditorState } from "@codemirror/state";
import { reviewDecorations } from "./editor";

const doc = EditorState.create({ doc: "one\ntwo\nthree\nfour" });

function describeDecorations(marks: Parameters<typeof reviewDecorations>[1]) {
  const out: string[] = [];
  reviewDecorations(doc, marks).between(0, doc.doc.length, (from, _to, deco) => {
    const line = doc.doc.lineAt(from).number - 1;
    const spec = deco.spec as { class?: string; block?: boolean; side?: number; widget?: { text?: string } };
    const col = from - doc.doc.lineAt(from).from;
    if (spec.block) out.push(`removed@${line}${spec.side! > 0 ? ":after" : ""}`);
    else if (spec.widget) out.push(`struck "${spec.widget.text}"@${line}:${col}`);
    else if (deco.spec.attributes === undefined && _to > from)
      out.push(`${spec.class}@${line}:${col}-${_to - doc.doc.lineAt(from).from}`);
    else out.push(`${spec.class}@${line}`);
  });
  return out;
}

describe("reviewDecorations", () => {
  it("highlights changed lines and shows removed text above the line it preceded", () => {
    expect(
      describeDecorations({ added: [0], modified: [2], inline: [], removals: [{ line: 2, lines: ["old three"] }] }),
    ).toEqual(["ade-review-added@0", "removed@2", "ade-review-modified@2"]);
  });

  it("shows text removed at the end of the file after the last line", () => {
    expect(
      describeDecorations({ added: [], modified: [], inline: [], removals: [{ line: 4, lines: ["tail"] }] }),
    ).toEqual(["removed@3:after"]);
  });

  it("ignores lines past the end of the document", () => {
    expect(describeDecorations({ added: [7], modified: [9], inline: [], removals: [] })).toEqual([]);
  });

  it("shows a change within its line: new text highlighted, removed text struck through", () => {
    expect(
      describeDecorations({
        added: [],
        modified: [1],
        inline: [{ line: 1, inserted: [[0, 3]], removed: [{ at: 0, text: "old" }] }],
        removals: [],
      }),
    ).toEqual(["ade-review-modified@1", 'struck "old"@1:0', "ade-review-inserted-text@1:0-3"]);
  });
});
