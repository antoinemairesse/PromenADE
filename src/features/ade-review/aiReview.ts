/**
 * Review with AI (feature 4): asks an agent session to review the branch's changes and show
 * its review in the IDE with PromenADE's MCP tools: the merge request page with an overview,
 * the risks, the questions and the files in review order (`show_review_plan`), then an
 * explanation above every block of changes (`annotate_code`). The session working on
 * the changes reviews them, else one the user picks or a new one; the user stays where they
 * are while the Review window shows the progress. The review is written in the language the
 * user chose (English by default).
 */
import { create } from "zustand";
import type { AgentTask } from "@/bindings";
import { ensureIdeMcp } from "@/features/ade-agent/ideMcp";
import { ask, chooseSession, NEW_SESSION, openSessions } from "@/features/ade-agent/session";
import { sessionFor } from "@/features/ade-comment/model";
import { tx } from "@/platform/i18n";
import { chooseItem } from "@/workbench/inputDialogs";
import type { ReviewFile } from "./model";
import { excludePathspecs, skippedPatterns } from "./skipped";
import { useReview } from "./store";

/** The languages offered for reviews, by the name the agent is told, with their names in the UI. */
export const REVIEW_LANGUAGES: Record<string, () => string> = {
  English: () => tx("English"),
  French: () => tx("French"),
  German: () => tx("German"),
  Spanish: () => tx("Spanish"),
  Italian: () => tx("Italian"),
  Portuguese: () => tx("Portuguese"),
  Chinese: () => tx("Chinese"),
  Japanese: () => tx("Japanese"),
};
const LANGUAGE_KEY = "promenade.review.language";

function savedLanguage(): string {
  try {
    return localStorage.getItem(LANGUAGE_KEY) ?? "English";
  } catch {
    return "English";
  }
}

export const useReviewLanguage = create<{ language: string }>(() => ({ language: savedLanguage() }));

export function setReviewLanguage(language: string): void {
  useReviewLanguage.setState({ language });
  try {
    localStorage.setItem(LANGUAGE_KEY, language);
  } catch {
    // Storage unavailable: the language holds for this session.
  }
}

/** Asks the user which language reviews are written in. */
export async function chooseReviewLanguage(): Promise<void> {
  const names = Object.entries(REVIEW_LANGUAGES).map(([language, name]) => [name(), language] as const);
  const chosen = await chooseItem({ title: tx("Review Language"), items: names.map(([name]) => name) });
  const language = names.find(([name]) => name === chosen)?.[1];
  if (language) setReviewLanguage(language);
}

const KIND: Partial<Record<ReviewFile["kind"], string>> = {
  added: "added",
  untracked: "new, not committed",
  deleted: "deleted",
  renamed: "renamed",
};

/** The message asking a session to review `files`, changed against `target`. */
export function reviewPrompt(
  target: string,
  files: readonly ReviewFile[],
  language = "English",
  skipped: { count: number; patterns: readonly string[] } = { count: 0, patterns: [] },
): string {
  const list = files.map((f) => {
    const kind = KIND[f.kind];
    const from = f.oldRel ? ` (from ${f.oldRel})` : "";
    return `- ${f.rel}${from}${kind ? ` [${kind}]` : ""}`;
  });
  const exclude = skipped.count ? ` -- . ${excludePathspecs(skipped.patterns).join(" ")}` : "";
  const notReviewed = skipped.count
    ? [
        "",
        `${skipped.count} other changed files are not to review (lockfiles, generated code, build output): leave them out, the diff command below already does. They match: ${skipped.patterns.join(", ")}.`,
      ]
    : [];
  return [
    `Review the changes of this branch against \`${target}\` as a reviewer would review a merge request: the committed changes since the merge base and the uncommitted ones. Do not change any file.`,
    "",
    "Changed files:",
    ...list,
    ...notReviewed,
    "",
    "Show your review in the IDE with the tools of the `openidea` MCP server:",
    "1. Read every change (`git diff $(git merge-base HEAD " + target + ")" + exclude + "` and the new files).",
    "2. Call `clear_annotations`, then `show_review_plan` as the merge request's page:",
    "   - `summary`: what the merge request does, in one or two sentences;",
    "   - `overview`: Markdown explaining what changes, why and how the pieces fit together, with a ```mermaid diagram when a flow, a sequence or a data model makes it clearer;",
    "   - `risks`: what can break (behaviour, security, data, performance), each with its `filePath` and `line` when it is about one place;",
    "   - `questions`: what you want me to confirm, with their place the same way;",
    "   - `files`: every changed file in the order to review them (what the others depend on first), with its risk (high: logic, security or data that can break; trivial: renames, formatting, generated code), what changed in one line and what to check closely when it matters; the test files last, with `test: true`.",
    "3. Explain every block of changes, without exception, with `annotate_code_batch`: the notes of a whole file (or of several small files) in one call, never one call per block. `show_review_plan` answers with the list of blocks, and each `annotate_code_batch` answers with the blocks still left. One note per block, saying what it does and why in a few sentences of Markdown (`code`, **bold**, short lists). Risks and questions go in `show_review_plan`, not in these notes.",
    "4. Answer here with the 3 most important points.",
    "",
    `Write the summaries, the notes and your answer in ${language}.`,
  ].join("\n");
}

/**
 * The session that reviews: the one working on most of the changed files (the innermost folder,
 * so a worktree's own session), else one the user picks or a new one.
 */
async function reviewer(files: readonly ReviewFile[]): Promise<AgentTask | typeof NEW_SESSION | null> {
  const sessions = openSessions();
  const votes = new Map<AgentTask, number>();
  for (const f of files) {
    const t = sessionFor(sessions, f.path);
    if (t) votes.set(t, (votes.get(t) ?? 0) + 1);
  }
  const own = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  return own ?? chooseSession(tx("Review with Which Session?"));
}

/** Asks an agent session to review the running review's changes; false when nothing was sent. */
export async function reviewWithAi(): Promise<boolean> {
  const { root, target, files, status } = useReview.getState();
  if (!root || !target || status !== "ready" || !files.length) return false;
  // Without the IDE's MCP server the agent can still review, but only answers in its session.
  await ensureIdeMcp();
  const to = await reviewer(files);
  if (!to) return false;
  const { skipped } = useReview.getState();
  const prompt = reviewPrompt(target, files, useReviewLanguage.getState().language, {
    count: skipped.length,
    patterns: skippedPatterns(root),
  });
  // A review only reads: a session started for it runs in auto mode, so it is not stopped for
  // every command it runs to read the changes.
  return (await ask(to, prompt, "review", { mode: "auto" })) !== null;
}

/** The review language's name in the UI. */
export const languageName = (language: string) => REVIEW_LANGUAGES[language]?.() ?? language;
