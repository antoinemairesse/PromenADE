/**
 * The merge request page: the AI review as a whole, in an editor tab of its own. What the
 * changes do (the agent's overview, with diagrams), the risks and the questions for the author
 * with links to their place in the code, and the files in the recommended order with how many
 * of their blocks of changes are explained.
 */
import { editorService, maybeEditorService } from "@/workbench/contributions";

export const MERGE_REQUEST_KIND = "promenade.mergeRequest";
const KEY = "promenade.mergeRequest";

/** Opens (or shows) the page; `focus` false leaves the user's tab active. */
export async function openMergeRequestPage(focus = true): Promise<void> {
  if (!maybeEditorService()) return;
  await editorService().openInput({ kind: MERGE_REQUEST_KIND, key: KEY, data: {} }, { focus });
}

/** Opens a file at a 1-based line. */
export async function openAt(path: string, line: number | null): Promise<void> {
  await editorService().openFile(
    path,
    line ? { selection: { line: Math.max(0, line - 1), col: 0 }, scroll: "center" } : undefined,
  );
}
