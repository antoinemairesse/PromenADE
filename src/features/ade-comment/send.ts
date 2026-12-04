/** Comment for Agent: a comment on the editor's selection, sent to the session working on the file. */
import { activeEditor } from "@/editor/api";
import { useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { isVirtualUri } from "@/platform/virtualDocs";
import { notify } from "@/workbench/notificationStore";
import { promptInput } from "@/workbench/inputDialogs";
import { commentMessage, relativeTo, sessionFor } from "./model";

/** The session a comment on the active editor would go to, if any. */
export function sessionForActiveEditor() {
  const handle = activeEditor();
  if (!handle || isVirtualUri(handle.ctx.path)) return null;
  return sessionFor(useAgents.getState().tasks.values(), handle.ctx.path);
}

/** Asks for a comment on the active editor's selection (or caret line) and sends it. */
export async function commentForAgent(): Promise<boolean> {
  const handle = activeEditor();
  if (!handle || isVirtualUri(handle.ctx.path)) return false;
  const path = handle.ctx.path;
  const task = sessionFor(useAgents.getState().tasks.values(), path);
  if (!task) {
    notify({
      level: "info",
      title: tx("No agent session works on this file"),
      body: tx("Start an agent task in this folder to send it comments."),
    });
    return false;
  }
  const { state } = handle.view;
  const sel = state.selection.main;
  // A selection ending at a line start does not include that line.
  const end = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  const first = state.doc.lineAt(sel.from);
  const last = state.doc.lineAt(end);
  const target = {
    rel: relativeTo(task.cwd, path) ?? path,
    from: first.number,
    to: last.number,
    code: state.sliceDoc(first.from, last.to),
  };
  const comment = await promptInput({
    title: tx`Comment for ${task.title}`,
    label: target.from === target.to ? tx`Line ${target.from}` : tx`Lines ${target.from}–${target.to}`,
    placeholder: tx("What should the agent change here?"),
    okLabel: tx("Send"),
    multiline: true,
  });
  if (!comment) return false;
  try {
    await call(commands.agentPrompt(task.id, { text: commentMessage(target, comment), files: [], images: [] }, false));
  } catch (e) {
    notify({
      level: "error",
      title: tx("The comment could not be sent"),
      body: e instanceof Error ? e.message : String(e),
    });
    return false;
  }
  notify({ level: "info", title: tx`Comment sent to ${task.title}` });
  return true;
}
