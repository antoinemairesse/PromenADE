import { describe, expect, it } from "vitest";
import type { LineHunk } from "@/bindings";
import { changedLines, pairLines, reviewDiff } from "./diffLines";

const hunk = (h: Partial<LineHunk> & Pick<LineHunk, "kind" | "start" | "lines">): LineHunk => ({
  oldStart: 0,
  oldLines: 0,
  oldText: "",
  ...h,
});

describe("reviewDiff", () => {
  const now = ["const a = 1;", "const b = 20;", "return a + b;", "}"];
  const lineText = (n: number) => now[n] ?? "";

  it("shows a modified line as the removed old line above the added new one, with the words that changed", () => {
    const diff = reviewDiff(
      [hunk({ kind: "modified", start: 1, lines: 1, oldStart: 1, oldLines: 1, oldText: "const b = 2;\n" })],
      lineText,
    );
    expect(diff.removed).toEqual([{ line: 1, rows: [{ text: "const b = 2;", oldLine: 2, words: [[10, 11]] }] }]);
    expect(diff.added).toEqual([{ line: 1, words: [[10, 12]] }]);
  });

  it("marks no words in lines too different to compare, nor in pure additions and deletions", () => {
    const diff = reviewDiff(
      [
        hunk({ kind: "added", start: 0, lines: 1 }),
        hunk({ kind: "modified", start: 2, lines: 2, oldStart: 1, oldLines: 1, oldText: "throw new Error();\n" }),
        hunk({ kind: "deleted", start: 4, lines: 0, oldStart: 3, oldLines: 2, oldText: "x\r\ny\r\n" }),
      ],
      lineText,
    );
    expect(diff.added).toEqual([
      { line: 0, words: [] },
      { line: 2, words: [] },
      { line: 3, words: [] },
    ]);
    expect(diff.removed).toEqual([
      { line: 2, rows: [{ text: "throw new Error();", oldLine: 2, words: [] }] },
      {
        line: 4,
        rows: [
          { text: "x", oldLine: 4, words: [] },
          { text: "y", oldLine: 5, words: [] },
        ],
      },
    ]);
  });
});

describe("pairLines", () => {
  it("pairs a removed line with the new line it became, past lines inserted between", () => {
    const old = ["  const response = await fetch(url);", "  return response.status;"];
    const now = [
      "  for (;;) {",
      "    const response = await fetch(url);",
      "    if (response.ok) break;",
      "  }",
      "  return response.status;",
    ];
    expect([...pairLines(old, now)]).toEqual([
      [0, 1],
      [1, 4],
    ]);
    expect([...pairLines(["  });"], ["    });", "  }"])]).toEqual([[0, 0]]);
  });

  it("does not mark a change of indentation alone", () => {
    const diff = reviewDiff(
      [hunk({ kind: "modified", start: 0, lines: 1, oldStart: 0, oldLines: 1, oldText: "  body,\n" })],
      () => "    body,",
    );
    expect(diff.added[0]!.words).toEqual([]);
    expect(diff.removed[0]!.rows[0]!.words).toEqual([]);
  });
});

describe("changedLines", () => {
  it("lists added lines and the lines around removed ones, 1-based", () => {
    expect(
      changedLines(
        {
          added: [{ line: 4, words: [] }],
          removed: [
            { line: 9, rows: [] },
            { line: 20, rows: [] },
          ],
        },
        20,
      ),
    ).toEqual([5, 9, 10, 20]);
  });
});
