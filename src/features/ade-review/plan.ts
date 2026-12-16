/**
 * The AI review plan (feature 4): what an agent made of the changes, set with its
 * `show_review_plan` MCP tool, as a merge request page would show it: an overview, the risks
 * and the questions for the author, and the files in the order the agent recommends reviewing
 * them. The Review window lists the code first in that order, the trivial files folded away,
 * then the tests apart at the end (tests go last even without a plan).
 */
import { create } from "zustand";
import { pathKey, type ReviewFile } from "./model";

export const RISKS = ["high", "medium", "low", "trivial"] as const;
export type Risk = (typeof RISKS)[number];

export interface PlanFile {
  /** Absolute path, as the window names files. */
  path: string;
  risk: Risk;
  summary: string;
  /** What the reviewer should check closely. */
  focus: string | null;
  /** A test file: listed apart, after the code. */
  test: boolean;
}

/** A risk or a question about the merge request, optionally tied to a place in the code. */
export interface PlanPoint {
  text: string;
  /** Absolute path. */
  path: string | null;
  /** 1-based line in `path`. */
  line: number | null;
}

export interface ReviewPlan {
  summary: string | null;
  /** The merge request page's body: Markdown, Mermaid diagrams included. */
  overview: string | null;
  risks: PlanPoint[];
  questions: PlanPoint[];
  /** In the order to review them. */
  files: PlanFile[];
}

export const usePlan = create<{ plan: ReviewPlan | null }>(() => ({ plan: null }));

export const setPlan = (plan: ReviewPlan) => usePlan.setState({ plan });
export const clearPlan = () => usePlan.setState({ plan: null });

/** Adds a risk or a question to the plan (an agent may still send them as code notes). */
export function addPlanPoint(kind: "risk" | "question", point: PlanPoint): void {
  usePlan.setState(({ plan }) => {
    const base: ReviewPlan = plan ?? { summary: null, overview: null, risks: [], questions: [], files: [] };
    return kind === "risk"
      ? { plan: { ...base, risks: [...base.risks, point] } }
      : { plan: { ...base, questions: [...base.questions, point] } };
  });
}

/** Test files by their usual places and names (pytest, JUnit, Jest/Vitest, Go, RSpec). */
const TEST_PATH =
  /(^|\/)(tests?|__tests__|specs?|src\/test)\/|(^|\/)test_[^/]+\.py$|_test\.(py|go|rb)$|\.(test|spec)\.[cm]?[jt]sx?$|(Test|Tests|IT|Spec)\.(java|kt|scala|groovy)$/;

export const isTestPath = (rel: string) => TEST_PATH.test(rel.replace(/\\/g, "/"));

export interface PlannedFile {
  file: ReviewFile;
  entry: PlanFile | null;
  /** 1-based place in the recommended order (code then tests); null without a plan entry. */
  step: number | null;
}

export interface ReviewGroups {
  /** Code to review, in the recommended order, then the files the plan left out. */
  code: PlannedFile[];
  /** Trivial code changes, folded away. */
  trivial: PlannedFile[];
  /** Tests, apart and last. */
  tests: PlannedFile[];
}

/** The review's files in the plan's order, grouped: code, trivial changes, tests. */
export function groupFiles(files: readonly ReviewFile[], plan: ReviewPlan | null): ReviewGroups {
  const entries = plan?.files ?? [];
  // By path, once: a merge request of thousands of files compared every file with every entry,
  // in each comparison of the sort.
  const index = new Map<string, number>();
  entries.forEach((e, i) => {
    const key = pathKey(e.path);
    if (!index.has(key)) index.set(key, i);
  });
  const all = files
    .map((file, i) => {
      const at = index.get(pathKey(file.path));
      return { file, entry: at === undefined ? null : entries[at]!, i, order: at ?? Number.MAX_SAFE_INTEGER };
    })
    .sort((a, b) => a.order - b.order || a.i - b.i);
  const isTest = (p: { file: ReviewFile; entry: PlanFile | null }) => p.entry?.test || isTestPath(p.file.rel);
  const code = all.filter((p) => !isTest(p) && p.entry?.risk !== "trivial");
  const trivial = all.filter((p) => !isTest(p) && p.entry?.risk === "trivial");
  const tests = all.filter(isTest);
  let step = 0;
  const number = (list: typeof all): PlannedFile[] =>
    list.map(({ file, entry }) => ({ file, entry, step: entry ? ++step : null }));
  // Steps count the code to read, then the tests: the trivial files are not part of the order.
  const numberedCode = number(code);
  const numberedTests = number(tests);
  return {
    code: numberedCode,
    trivial: trivial.map(({ file, entry }) => ({ file, entry, step: null })),
    tests: numberedTests,
  };
}
