import { describe, expect, it } from "vitest";
import type { ReviewFile } from "./model";
import { plannedFiles, type PlanFile } from "./plan";

const file = (rel: string): ReviewFile => ({ path: `C:\\r\\${rel}`, rel, kind: "modified", oldRel: null });
const entry = (rel: string, risk: PlanFile["risk"]): PlanFile => ({
  path: `c:/r/${rel}`,
  risk,
  summary: rel,
  focus: null,
});

describe("plannedFiles", () => {
  const files = ["a", "b", "c", "d", "e"].map(file);

  it("keeps the review's order without a plan", () => {
    expect(plannedFiles(files, null).map((p) => [p.file.rel, p.entry])).toEqual(files.map((f) => [f.rel, null]));
  });

  it("puts the riskiest first, then the files the plan left out, then the trivial ones", () => {
    const plan = {
      summary: null,
      files: [entry("a", "trivial"), entry("b", "low"), entry("d", "high"), entry("e", "medium")],
    };
    expect(plannedFiles(files, plan).map((p) => `${p.file.rel}:${p.entry?.risk ?? "-"}`)).toEqual([
      "d:high",
      "e:medium",
      "b:low",
      "c:-",
      "a:trivial",
    ]);
  });
});
