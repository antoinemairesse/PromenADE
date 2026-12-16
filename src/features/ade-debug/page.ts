import { maybeEditorService } from "@/workbench/contributions";

export const DEBUG_PAGE_KIND = "promenade.debug";

/** Opens (or shows) the debug page. */
export async function openDebugPage(): Promise<void> {
  await maybeEditorService()?.openInput({ kind: DEBUG_PAGE_KIND, key: DEBUG_PAGE_KIND, data: {} }, { focus: true });
}
