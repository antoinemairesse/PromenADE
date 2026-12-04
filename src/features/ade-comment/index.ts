/**
 * Comment for Agent (feature 6): select code, write a comment, and it goes to the agent session
 * working in the file's folder (one session per worktree), queued if the agent is busy.
 */
import { registerActions } from "@/platform/actions";
import { registerMenuGroup } from "@/workbench/contributions";
import { commentForAgent, sessionForActiveEditor } from "./send";

export const COMMENT_ACTION = "promenade.commentForAgent";

export function activate(): () => void {
  const disposers = [
    registerActions([
      {
        id: COMMENT_ACTION,
        title: "Comment for Agent…",
        description: "Sends a comment on the selected code to the agent session working on this file.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "claude", "comment", "review", "feedback"],
        enabled: () => sessionForActiveEditor() !== null,
        run: async () => {
          await commentForAgent();
        },
      },
    ]),
    registerMenuGroup({
      id: "promenade.comment",
      menus: ["editor"],
      order: 79,
      items: () => (sessionForActiveEditor() ? [{ kind: "action", action: COMMENT_ACTION }] : []),
    }),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
