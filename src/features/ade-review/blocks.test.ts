import { describe, expect, it } from "vitest";
import { blocksOf, describeBlocks, unexplained, wholeFile } from "./blocks";

describe("blocks of changes", () => {
  it("are the hunks' lines, a deletion the line it sits above", () => {
    expect(
      blocksOf([
        { start: 6, lines: 3 },
        { start: 20, lines: 0 },
        { start: 0, lines: 0 },
      ]),
    ).toEqual([
      { start: 7, end: 9 },
      { start: 20, end: 20 },
      { start: 1, end: 1 },
    ]);
    expect(wholeFile(12)).toEqual([{ start: 1, end: 12 }]);
    expect(wholeFile(0)).toEqual([]);
  });

  it("are explained by a note whose lines meet them", () => {
    const blocks = [
      { start: 7, end: 9 },
      { start: 16, end: 22 },
      { start: 29, end: 29 },
    ];
    expect(unexplained(blocks, [{ line: 8, endLine: 8 }])).toEqual(blocks.slice(1));
    expect(unexplained(blocks, [{ line: 23, endLine: 23 }])).toEqual([blocks[0], blocks[2]]);
    expect(describeBlocks(blocks)).toBe("7-9, 16-22, 29");
    expect(
      unexplained(blocks, [
        { line: 7, endLine: 9 },
        { line: 16, endLine: 16 },
        { line: 29, endLine: 30 },
      ]),
    ).toEqual([]);
  });
});
