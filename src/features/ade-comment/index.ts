/**
 * Comments for the agent (feature 6): select code, write a comment above it; comments stay as
 * drafts under their code, editable, until "Send to Agent" sends them all to the agent session
 * working on their files (one session per worktree), queued if the agent is busy.
 */
import "./comments.css";
import { activeEditor, registerEditorContribution } from "@/editor/api";
import { useAgents } from "@/features/agents/store";
import { registerActions } from "@/platform/actions";
import { isVirtualUri } from "@/platform/virtualDocs";
import { registerMenuGroup } from "@/workbench/contributions";
import { useDrafts, sendDrafts } from "./drafts";
import { commentEditorExtension, openComposer } from "./editor";
import { sessionFor } from "./model";

export const COMMENT_ACTION = "promenade.commentForAgent";

/** Whether an agent session works on the active editor's file. */
function canComment(): boolean {
  const handle = activeEditor();
  if (!handle || isVirtualUri(handle.ctx.path)) return false;
  return sessionFor(useAgents.getState().tasks.values(), handle.ctx.path) !== null;
}

export function activate(): () => void {
  const disposers = [
    registerEditorContribution({ id: "promenade.comments", order: 131, extensions: commentEditorExtension }),
    registerActions([
      {
        id: COMMENT_ACTION,
        title: "Comment for Agent…",
        description: "Writes a comment on the selected code, to send to the agent session working on this file.",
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
        description: "Sends every comment not sent yet to the agent sessions working on their files.",
        category: "Agents",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["agent", "claude", "comment", "review", "send"],
        enabled: () => useDrafts.getState().drafts.length > 0 && !useDrafts.getState().sending,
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
