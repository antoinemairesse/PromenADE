/**
 * The AI review plan (feature 4): what an agent made of the changes, set with its
 * `show_review_plan` MCP tool. The Review window lists the files riskiest first with the agent's
 * one-line summary, and folds the trivial ones away.
 */
import { create } from "zustand";
import { samePath, type ReviewFile } from "./model";

export const RISKS = ["high", "medium", "low", "trivial"] as const;
export type Risk = (typeof RISKS)[number];

export interface PlanFile {
  /** Absolute path, as the window names files. */
  path: string;
  risk: Risk;
  summary: string;
  /** What the reviewer should check closely. */
  focus: string | null;
}

export interface ReviewPlan {
  summary: string | null;
  files: PlanFile[];
}

export const usePlan = create<{ plan: ReviewPlan | null }>(() => ({ plan: null }));

export const setPlan = (plan: ReviewPlan) => usePlan.setState({ plan });
export const clearPlan = () => usePlan.setState({ plan: null });

export interface PlannedFile {
  file: ReviewFile;
  entry: PlanFile | null;
}

/** Files the plan leaves out come after the low-risk ones, before the trivial ones. */
const rank = (entry: PlanFile | null) => (entry ? RISKS.indexOf(entry.risk) + (entry.risk === "trivial" ? 1 : 0) : 3);

/** The review's files with their plan entries, riskiest first (else in the review's order). */
export function plannedFiles(files: readonly ReviewFile[], plan: ReviewPlan | null): PlannedFile[] {
  const planned = files.map((file) => ({
    file,
    entry: plan?.files.find((e) => samePath(e.path, file.path)) ?? null,
  }));
  if (!plan) return planned;
  return planned
    .map((p, i) => ({ p, i }))
    .sort((a, b) => rank(a.p.entry) - rank(b.p.entry) || a.i - b.i)
    .map(({ p }) => p);
}
