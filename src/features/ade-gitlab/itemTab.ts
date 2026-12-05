/** Merge requests and issues open in editor tabs of their own, like files. */
import { editorService, maybeEditorService } from "@/workbench/contributions";
import { reference, type GLKind } from "./model";

export const GITLAB_ITEM_KIND = "promenade.gitlab.item";

export interface ItemPageData {
  kind: GLKind;
  iid: number;
  title: string;
}

/** Opens (or shows) the merge request's or issue's tab. */
export async function openItemPage(kind: GLKind, iid: number, title: string, focus = true): Promise<void> {
  if (!maybeEditorService()) return;
  const data: ItemPageData = { kind, iid, title };
  await editorService().openInput(
    { kind: GITLAB_ITEM_KIND, key: `${GITLAB_ITEM_KIND}:${kind}:${iid}`, data },
    { focus },
  );
}

/** The tab's title: `!3 Retry failed webhooks`. */
export const itemPageTitle = (data: Partial<ItemPageData> | undefined) =>
  data?.kind && data.iid ? `${reference(data.kind, data.iid)} ${data.title ?? ""}`.trim() : "GitLab";
