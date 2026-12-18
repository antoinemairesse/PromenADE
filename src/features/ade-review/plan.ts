/**
 * The AI review plan (feature 4): what an agent made of the changes, set with its
 * `show_review_plan` MCP tool, as a merge request page would show it: an overview, the risks,
 * and the files in the order the agent recommends reviewing them, each with its mark. The Review window lists the code first in that order, the trivial files folded away,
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
  /** The reviewer's mark for the change's quality, out of 10. */
  score?: number;
  /**
   * Set once the reviewer is done with the file (its notes sent, or nothing worth a note): the
   * file's text then (`LineStats.hash`, "" when it was not counted), to tell when it changed
   * since and its notes may be out of date.
   */
  reviewed?: string;
}

/** A risk of the merge request, optionally tied to a place in the code. */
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
  /** In the order to review them. */
  files: PlanFile[];
}

/** How a mark out of 10 reads: poor up to 4, fair up to 7, good above. */
export const scoreLevel = (score: number): "low" | "mid" | "high" => (score <= 4 ? "low" : score <= 7 ? "mid" : "high");

export const usePlan = create<{ plan: ReviewPlan | null }>(() => ({ plan: null }));

export const setPlan = (plan: ReviewPlan) => usePlan.setState({ plan });

/** Marks the files of `hashes` (path → `LineStats.hash`) as done by the reviewer, with their text then. */
export function markReviewed(hashes: ReadonlyMap<string, string>): void {
  const plan = usePlan.getState().plan;
  if (!plan || !hashes.size) return;
  const byKey = new Map([...hashes].map(([path, hash]) => [pathKey(path), hash]));
  let changed = false;
  const files = plan.files.map((f) => {
    const hash = byKey.get(pathKey(f.path));
    if (hash === undefined || f.reviewed === hash) return f;
    changed = true;
    return { ...f, reviewed: hash };
  });
  if (changed) usePlan.setState({ plan: { ...plan, files } });
}

/**
 * The plan's files the reviewer was done with whose text has changed since, by the current
 * `hash` of each file (absolute path → `LineStats.hash`).
 */
export function changedSinceReview(plan: ReviewPlan | null, hashOf: (path: string) => string | undefined): PlanFile[] {
  if (!plan) return [];
  return plan.files.filter((f) => {
    if (!f.reviewed) return false;
    const now = hashOf(f.path);
    return now !== undefined && now !== f.reviewed;
  });
}
export const clearPlan = () => usePlan.setState({ plan: null });

const EMPTY_PLAN: ReviewPlan = { summary: null, overview: null, risks: [], files: [] };

/** Adds a risk to the plan (an agent may still send one as a code note). */
export function addPlanRisk(point: PlanPoint): void {
  usePlan.setState(({ plan }) => {
    const base = plan ?? EMPTY_PLAN;
    return { plan: { ...base, risks: [...base.risks, point] } };
  });
}

/** What a later `show_review_plan` call of the same review changes: only what it gives. */
export interface PlanUpdate {
  summary?: string | null;
  overview?: string | null;
  risks?: PlanPoint[];
  /** Merged by path: new fields win, missing ones keep their value; the given order comes first. */
  files?: Array<Partial<PlanFile> & { path: string }>;
}

/**
 * `plan` updated with `update`. The files given come first in their order, each merged with its
 * previous entry; the files the update leaves out keep their place after them. A file new to the
 * plan needs its risk and its summary.
 */
export function mergePlan(plan: ReviewPlan | null, update: PlanUpdate): ReviewPlan {
  const base = plan ?? EMPTY_PLAN;
  let files = base.files;
  if (update.files?.length) {
    const previous = new Map(base.files.map((f) => [pathKey(f.path), f]));
    const given = new Set<string>();
    const merged: PlanFile[] = [];
    for (const f of update.files) {
      const key = pathKey(f.path);
      if (given.has(key)) continue;
      const before = previous.get(key);
      const defined = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== undefined)) as Partial<PlanFile>;
      const entry = { ...before, ...defined } as Partial<PlanFile>;
      if (!entry.risk || !entry.summary)
        throw new Error(`${f.path}: a file new to the plan needs a risk and a summary`);
      given.add(key);
      merged.push({ focus: null, test: false, ...entry, path: before?.path ?? f.path } as PlanFile);
    }
    files = [...merged, ...base.files.filter((f) => !given.has(pathKey(f.path)))];
  }
  return {
    summary: update.summary !== undefined ? update.summary : base.summary,
    overview: update.overview !== undefined ? update.overview : base.overview,
    risks: update.risks ?? base.risks,
    files,
  };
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
