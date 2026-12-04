/**
 * Comments for the agent (feature 6): select code, write a comment above it; comments stay as
 * drafts under their code, editable, until "Send to Agent" sends them all to the agent session
 * working on their files (one session per worktree), queued if the agent is busy.
 */
import "./comments.css";
import { activeEditor, registerEditorContribution } from "@/editor/api";
import { registerActions } from "@/platform/actions";
import { isVirtualUri } from "@/platform/virtualDocs";
import { registerMenuGroup } from "@/workbench/contributions";
import { projectDrafts, sendDrafts, useDrafts } from "./drafts";
import { commentEditorExtension, openComposer } from "./editor";

export const COMMENT_ACTION = "promenade.commentForAgent";

/** Whether the active editor shows a file that can be commented. */
function canComment(): boolean {
  const handle = activeEditor();
  return !!handle && !isVirtualUri(handle.ctx.path);
}

export function activate(): () => void {
  const disposers = [
    registerEditorContribution({ id: "promenade.comments", order: 131, extensions: commentEditorExtension }),
    registerActions([
      {
        id: COMMENT_ACTION,
        title: "Comment for Agent…",
        description: "Writes a comment on the selected code, to send to an agent session.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "claude", "comment", "review", "feedback"],
        enabled: canComment,
        run: () => {
          const handle = activeEditor();
          if (handle) openComposer(handle.view);
        },
      },
      {
        id: "promenade.sendComments",
        title: "Send Comments to Agent",
        description: "Sends every comment of this project not sent yet to the agent sessions working on its files.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "claude", "comment", "review", "send"],
        enabled: () => projectDrafts().length > 0 && !useDrafts.getState().sending,
        run: async () => {
          await sendDrafts();
        },
      },
    ]),
    registerMenuGroup({
      id: "promenade.comment",
      menus: ["editor"],
      order: 79,
      items: () => (canComment() ? [{ kind: "action", action: COMMENT_ACTION }] : []),
    }),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
