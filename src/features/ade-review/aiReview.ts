/**
 * Review with AI (feature 4): asks an agent session to review the branch's changes and show
 * its review in the IDE with PromenADE's MCP tools. The agent skims the changes, shows the merge
 * request page early with the files in review order (`show_review_plan`), then goes file by
 * file: it reads the file's changes (and other files when it lacks context) and sends the notes
 * of the blocks worth explaining at once (`annotate_code_batch`), so they appear as it goes, and
 * names the files it is done with. When files change after their review, "Update Notes" asks the
 * agent to review just those again. At the end it completes
 * the page (overview, risks, a mark per file). The session working on the changes reviews them,
 * else one the user picks or a new one; "Review with AI…" also lets the user pick the session and
 * give the reviewer context. The review is written in the language and the note style the user
 * chose (English and "What / Why / Watch" by default).
 */
import { create } from "zustand";
import type { AgentTask } from "@/bindings";
import { ensureIdeMcp } from "@/features/ade-agent/ideMcp";
import { ask, chooseSession, NEW_SESSION, openSessions } from "@/features/ade-agent/session";
import { sessionFor } from "@/features/ade-comment/model";
import { tx } from "@/platform/i18n";
import { chooseItem } from "@/workbench/inputDialogs";
import { pathKey, type ReviewFile } from "./model";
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

export const NOTE_STYLES = ["structured", "headline", "reviewer"] as const;
export type NoteStyle = (typeof NOTE_STYLES)[number];
const STYLE_KEY = "promenade.review.noteStyle";

/** How each note style is named in the UI, and what the agent is told. */
export const NOTE_STYLE_INFO: Record<NoteStyle, { name: () => string; detail: () => string; prompt: string }> = {
  structured: {
    name: () => tx("What / Why / Watch"),
    detail: () => tx("Short bullets: what the block does, why, what to watch"),
    prompt:
      "Write each note as up to three short Markdown bullets: `- **What:**` what the block does, concretely (name the functions, values and conditions); `- **Why:**` the reason, or the effect on users; `- **Watch:**` only when something deserves a careful look (a bug, an edge case, a missing test), with the case that breaks it.",
  },
  headline: {
    name: () => tx("Headline and paragraph"),
    detail: () => tx("A bold takeaway, then a few sentences"),
    prompt:
      "Write each note as a bold headline of at most 10 words that gives the takeaway, then a short paragraph of 2 to 4 sentences: what the block does, concretely (name the functions, values and conditions), and why; end with what to watch when something deserves a careful look, with the case that breaks it.",
  },
  reviewer: {
    name: () => tx("Reviewer comment"),
    detail: () => tx("Written to the author, as on a merge request"),
    prompt:
      "Write each note as a reviewer's comment on a merge request, addressed to the author: one sentence on what the block does, then say plainly whether it is right, and what is wrong or risky, with the case that breaks it and a concrete suggestion when you have one. Be direct and specific, without praise for its own sake.",
  },
};

function saved<T extends string>(key: string, fallback: T, allowed?: readonly T[]): T {
  try {
    const value = localStorage.getItem(key) as T | null;
    return value !== null && (!allowed || allowed.includes(value)) ? value : fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice holds for this session.
  }
}

export const useReviewLanguage = create<{ language: string }>(() => ({ language: saved(LANGUAGE_KEY, "English") }));

export function setReviewLanguage(language: string): void {
  useReviewLanguage.setState({ language });
  store(LANGUAGE_KEY, language);
}

export const useNoteStyle = create<{ style: NoteStyle }>(() => ({
  style: saved<NoteStyle>(STYLE_KEY, "structured", NOTE_STYLES),
}));

export function setNoteStyle(style: NoteStyle): void {
  useNoteStyle.setState({ style });
  store(STYLE_KEY, style);
}

/** Asks the user which language reviews are written in. */
export async function chooseReviewLanguage(): Promise<void> {
  const names = Object.entries(REVIEW_LANGUAGES).map(([language, name]) => [name(), language] as const);
  const chosen = await chooseItem({ title: tx("Review Language"), items: names.map(([name]) => name) });
  const language = names.find(([name]) => name === chosen)?.[1];
  if (language) setReviewLanguage(language);
}

/** Asks the user how the review's notes are written. */
export async function chooseNoteStyle(): Promise<void> {
  const names = NOTE_STYLES.map((style) => [NOTE_STYLE_INFO[style].name(), style] as const);
  const chosen = await chooseItem({ title: tx("Review Note Style"), items: names.map(([name]) => name) });
  const style = names.find(([name]) => name === chosen)?.[1];
  if (style) setNoteStyle(style);
}

const KIND: Partial<Record<ReviewFile["kind"], string>> = {
  added: "added",
  untracked: "new, not committed",
  deleted: "deleted",
  renamed: "renamed",
};

export interface ReviewPromptOptions {
  language?: string;
  style?: NoteStyle;
  /** Changed files not to review, and the patterns they match. */
  skipped?: { count: number; patterns: readonly string[] };
  /** What the user tells the reviewer: the ticket, what to focus on. */
  context?: string;
}

/** What deserves a note, its level and how it is written: the same for a review and an update. */
function noteRules(style: NoteStyle): string[] {
  return [
    "   What deserves a note: a block whose meaning, effect or reason is not obvious from the code. Leave out imports, docstrings and comments, formatting, renames, version bumps, plain getters and other changes with nothing to explain: a reader skims them in a second. A large new block (a new function, class or file) gets several notes, one per part that does one thing (its own `line`–`endLine`), rather than one note for all of it.",
    `   Give each note its \`level\`: high when you can name the input or situation that breaks behaviour, security or data; medium when it deserves a careful look for a reason you can state; low otherwise, which is most blocks. Only report real risks: no far-fetched scenarios, no "could be a problem if…" without a concrete case, no generic advice (add logging, add tests) unless something specific is missing. ${NOTE_STYLE_INFO[style].prompt} Use \`code\` for identifiers; no headings, no filler, do not repeat the code. Risks of the merge request as a whole go in the plan, not in the notes.`,
  ];
}

/** The message asking a session to review `files`, changed against `target`. */
export function reviewPrompt(target: string, files: readonly ReviewFile[], options: ReviewPromptOptions = {}): string {
  const { language = "English", style = "structured", skipped = { count: 0, patterns: [] } } = options;
  const context = options.context?.trim();
  const list = files.map((f) => {
    const kind = KIND[f.kind];
    const from = f.oldRel ? ` (from ${f.oldRel})` : "";
    return `- ${f.rel}${from}${kind ? ` [${kind}]` : ""}`;
  });
  const base = `$(git merge-base HEAD ${target})`;
  const exclude = skipped.count ? ` -- . ${excludePathspecs(skipped.patterns).join(" ")}` : "";
  const notReviewed = skipped.count
    ? [
        "",
        `${skipped.count} other changed files are not to review (lockfiles, generated code, build output): leave them out, the diff commands below already do. They match: ${skipped.patterns.join(", ")}.`,
      ]
    : [];
  const fromUser = context
    ? [
        "",
        "What I want you to know for this review (take it into account):",
        ...context.split("\n").map((l) => `> ${l}`),
      ]
    : [];
  return [
    `Review the changes of this branch against \`${target}\` as a reviewer would review a merge request: the committed changes since the merge base and the uncommitted ones. Do not change any file.`,
    "",
    "Changed files:",
    ...list,
    ...notReviewed,
    ...fromUser,
    "",
    "Show your review in the IDE with the tools of the `openidea` MCP server, annotating as you go rather than at the end:",
    `1. Get the shape of the changes quickly: \`git diff --stat ${base}${exclude}\`, the list above and a skim of what you need to order the files. Do not read every change in full yet.`,
    "2. Call `clear_annotations`, then `show_review_plan` right away, so the merge request page shows up:",
    "   - `files`: every changed file in the order to review them (what the others depend on first), with its risk (high: logic, security or data that can break; trivial: renames, formatting, generated code), what changed in one line and what to check closely when it matters; the test files last, with `test: true`;",
    "   - `summary`: what the merge request does, in one or two sentences (a first take, refined at the end).",
    `3. Then go file by file, in that order: read the file's changes (\`git diff ${base} -- <file>\`, or the whole file when it is new), read other files when the diff lacks context (callers, definitions, tests), and send that file's notes at once with one \`annotate_code_batch\` call, before moving on to the next file. Several small files may share a call; never one call per block. A file with nothing worth a note goes in the call's \`done\` instead. \`show_review_plan\` answers with the changed lines of each file, and each \`annotate_code_batch\` with the next file.`,
    ...noteRules(style),
    "4. Once every file is reviewed, call `show_review_plan` again with `update: true` to complete the page:",
    "   - `summary`, final, and `overview`: Markdown explaining what changes, why and how the pieces fit together, with a ```mermaid diagram when a flow, a sequence or a data model makes it clearer;",
    "   - `risks`: what can really break (behaviour, security, data, performance), each with the case that breaks it and its `filePath` and `line` when it is about one place; none when nothing can (an empty list is a fine answer);",
    "   - `files`: each file's `path` with its `score`, an integer from 1 to 10 for the quality of its changes (correctness, clarity, tests; 10: nothing to improve), and its `risk` or `focus` when reading it changed your mind.",
    "5. Answer here with the 3 most important points.",
    "",
    `Write the summaries, the notes and your answer in ${language}.`,
  ].join("\n");
}

/**
 * The session working on most of the changed files (the innermost folder, so a worktree's own
 * session), if any.
 */
export function workingSession(files: readonly ReviewFile[]): AgentTask | null {
  const sessions = openSessions();
  const votes = new Map<AgentTask, number>();
  for (const f of files) {
    const t = sessionFor(sessions, f.path);
    if (t) votes.set(t, (votes.get(t) ?? 0) + 1);
  }
  return [...votes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
}

export interface ReviewWithAiOptions {
  /** The session to ask: one of the open ones or a new one; by default, the working one, else asked. */
  session?: AgentTask | typeof NEW_SESSION;
  /** What the user tells the reviewer. */
  context?: string;
}

/** Asks an agent session to review the running review's changes; false when nothing was sent. */
export async function reviewWithAi(options: ReviewWithAiOptions = {}): Promise<boolean> {
  const { root, target, files, status } = useReview.getState();
  if (!root || !target || status !== "ready" || !files.length) return false;
  // Without the IDE's MCP server the agent can still review, but only answers in its session.
  await ensureIdeMcp();
  const to = options.session ?? workingSession(files) ?? (await chooseSession(tx("Review with Which Session?")));
  if (!to) return false;
  const { skipped } = useReview.getState();
  const prompt = reviewPrompt(target, files, {
    language: useReviewLanguage.getState().language,
    style: useNoteStyle.getState().style,
    skipped: { count: skipped.length, patterns: skippedPatterns(root) },
    context: options.context,
  });
  // A review only reads: a session started for it runs in auto mode, so it is not stopped for
  // every command it runs to read the changes.
  return (await ask(to, prompt, "review", { mode: "auto" })) !== null;
}

/** The message asking the reviewer to review again `files`, changed since it reviewed them. */
export function updatePrompt(target: string, files: readonly ReviewFile[], options: ReviewPromptOptions = {}): string {
  const { language = "English", style = "structured" } = options;
  const base = `$(git merge-base HEAD ${target})`;
  return [
    `These files changed since you reviewed them (this branch against \`${target}\`), so their notes may be out of date:`,
    ...files.map((f) => `- ${f.rel}`),
    "",
    "Update their review in the IDE with the tools of the `openidea` MCP server, file by file in this order. Do not change any file.",
    `1. For each file: call \`clear_annotations\` with its \`filePath\`, read its current changes (\`git diff ${base} -- <file>\`, or the whole file when it is new), then send its new notes with one \`annotate_code_batch\` call (or list it in \`done\` when nothing is worth a note), before moving on to the next file.`,
    ...noteRules(style),
    "2. Then call `show_review_plan` with `update: true`: each of these files with its new `score` (and its `risk` or `focus` when they changed), and the `risks`, `summary` or `overview` only when these changes affect them.",
    "3. Answer here in one or two sentences with what changed in the review.",
    "",
    `Write the notes and your answer in ${language}.`,
  ].join("\n");
}

/** Asks a session to review again the review's `paths` (changed since); false when nothing was sent. */
export async function updateNotes(paths: readonly string[]): Promise<boolean> {
  const { root, target, files, status } = useReview.getState();
  if (!root || !target || status !== "ready") return false;
  const wanted = new Set(paths.map(pathKey));
  const changed = files.filter((f) => wanted.has(pathKey(f.path)));
  if (!changed.length) return false;
  await ensureIdeMcp();
  const to = workingSession(changed) ?? (await chooseSession(tx("Update Notes with Which Session?")));
  if (!to) return false;
  const prompt = updatePrompt(target, changed, {
    language: useReviewLanguage.getState().language,
    style: useNoteStyle.getState().style,
  });
  return (await ask(to, prompt, "review", { mode: "auto" })) !== null;
}

/** The review language's name in the UI. */
export const languageName = (language: string) => REVIEW_LANGUAGES[language]?.() ?? language;

/** "Review with AI…": the dialog that picks the session and takes the reviewer's context. */
export const useReviewDialog = create<{ open: boolean }>(() => ({ open: false }));
export const openReviewDialog = () => useReviewDialog.setState({ open: true });
export const closeReviewDialog = () => useReviewDialog.setState({ open: false });
