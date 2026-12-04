/**
 * Review with AI (feature 4): asks an agent session to review the branch's changes and show
 * its review in the IDE with PromenADE's MCP tools: a plan of the files sorted by risk
 * (`show_review_plan`) and notes between the lines (`annotate_code`).
 */
import type { AgentTask } from "@/bindings";
import { sessionFor } from "@/features/ade-comment/model";
import { openTask, useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { pickItems } from "@/workbench/inputDialogs";
import { notify } from "@/workbench/notificationStore";
import type { ReviewFile } from "./model";
import { useReview } from "./store";

const KIND: Partial<Record<ReviewFile["kind"], string>> = {
  added: "added",
  untracked: "new, not committed",
  deleted: "deleted",
  renamed: "renamed",
};

/** The message asking a session to review `files`, changed against `target`. */
export function reviewPrompt(target: string, files: readonly ReviewFile[]): string {
  const list = files.map((f) => {
    const kind = KIND[f.kind];
    const from = f.oldRel ? ` (from ${f.oldRel})` : "";
    return `- ${f.rel}${from}${kind ? ` [${kind}]` : ""}`;
  });
  return [
    `Review the changes of this branch against \`${target}\` as a reviewer would review a merge request: the committed changes since the merge base and the uncommitted ones. Do not change any file.`,
    "",
    "Changed files:",
    ...list,
    "",
    "Show your review in the IDE with the tools of the `openidea` MCP server:",
    "1. Read every change (`git diff $(git merge-base HEAD " + target + ")` and the new files).",
    "2. Call `clear_annotations`, then `show_review_plan` with every file: its risk (high: logic, security or data that can break; trivial: renames, formatting, generated code), what changed in one line, and what to check closely when it matters; plus what the changes do overall.",
    "3. Call `annotate_code` on the changes that need explaining: why they were made, what can break (kind `risk`), what you want me to confirm (kind `question`). A few sentences each, on the riskiest files first, 10 notes at most.",
    "4. Answer here with the 3 most important points.",
  ].join("\n");
}

const openSessions = () =>
  [...useAgents.getState().tasks.values()]
    .filter((t) => t.status !== "archived")
    .sort((a, b) => (b.updatedMs ?? 0) - (a.updatedMs ?? 0));

/**
 * The session that reviews: the one working on most of the changed files (the innermost folder,
 * so a worktree's own session), else one the user picks.
 */
async function reviewer(files: readonly ReviewFile[]): Promise<AgentTask | null> {
  const sessions = openSessions();
  const votes = new Map<AgentTask, number>();
  for (const f of files) {
    const t = sessionFor(sessions, f.path);
    if (t) votes.set(t, (votes.get(t) ?? 0) + 1);
  }
  const own = [...votes].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (own) return own;
  if (!sessions.length) {
    notify({
      level: "info",
      title: tx("No agent session to review the changes"),
      body: tx("Start a session in the Agents window, then ask again."),
    });
    return null;
  }
  const [chosen] =
    (await pickItems({
      title: tx("Review with Which Session?"),
      items: sessions.map((t) => ({ key: t.id, label: t.title, description: t.cwd })),
      multiple: false,
    })) ?? [];
  return sessions.find((t) => t.id === chosen) ?? null;
}

/** Asks an agent session to review the running review's changes; false when nothing was sent. */
export async function reviewWithAi(): Promise<boolean> {
  const { root, target, files, status } = useReview.getState();
  if (!root || !target || status !== "ready" || !files.length) return false;
  const task = await reviewer(files);
  if (!task) return false;
  try {
    await call(commands.agentPrompt(task.id, { text: reviewPrompt(target, files), files: [], images: [] }, false));
  } catch (e) {
    notify({
      level: "error",
      title: tx`The review could not be asked to ${task.title}`,
      body: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
  openTask(task.id, { focus: false });
  notify({ level: "info", title: tx`${task.title} is reviewing the changes` });
  return true;
}
