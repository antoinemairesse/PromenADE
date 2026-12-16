/**
 * GitLab (gitlab.com or a self-hosted instance): the project's merge requests and issues listed
 * in a window of their own, each opened in an editor tab with its pipeline, approvals and
 * threads, through glab (`glab auth login --hostname …`).
 */
import { registerActions } from "@/platform/actions";
import { lazyComponent } from "@/ui";
import { registerEditorKind, registerToolWindow } from "@/workbench/contributions";
import { GITLAB_ITEM_KIND, itemPageTitle, type ItemPageData } from "./itemTab";
import { refreshGitLab } from "./store";

export const GITLAB_TOOL_WINDOW = "promenade.gitlab";

/** GitLab's tanuki in its orange, for the window's button (the dock shows integrations in their colours). */
const TANUKI =
  "m23.6 9.59-.03-.09L20.3.98a.85.85 0 0 0-.34-.4.87.87 0 0 0-1 .05.87.87 0 0 0-.29.44l-2.2 6.75H7.54L5.33 1.07a.86.86 0 0 0-.29-.44.87.87 0 0 0-1-.05.86.86 0 0 0-.34.4L.43 9.5l-.03.09a6.07 6.07 0 0 0 2.01 7.01l.01.01.03.02 4.98 3.73 2.46 1.86 1.5 1.13a1.01 1.01 0 0 0 1.22 0l1.5-1.13 2.46-1.86 5.01-3.75.01-.01a6.07 6.07 0 0 0 2.01-7z";

export const tanukiCss = () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#FC6D26" d="${TANUKI}"/></svg>`;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  return `[data-stripe-button="${GITLAB_TOOL_WINDOW}"] svg { background: ${url} center / 88% no-repeat; }
[data-stripe-button="${GITLAB_TOOL_WINDOW}"] svg > * { visibility: hidden; }`;
};

export function activate(): () => void {
  const style = document.createElement("style");
  style.dataset.adeGitlab = "";
  style.textContent = tanukiCss();
  document.head.append(style);
  const offWindow = registerToolWindow({
    id: GITLAB_TOOL_WINDOW,
    title: "GitLab",
    // Drawn as GitLab's tanuki (tanukiCss); an icon of its own all the same, as every tool window has.
    icon: "git-merge",
    anchor: "left",
    order: 6,
    component: lazyComponent(() => import("./GitLabView").then((m) => m.GitLabView)),
  });
  const offPage = registerEditorKind({
    kind: GITLAB_ITEM_KIND,
    component: lazyComponent(() => import("./ItemPage").then((m) => m.ItemPage)),
    title: (input) => itemPageTitle(input.data as Partial<ItemPageData>),
    icon: (input) => ((input.data as Partial<ItemPageData>)?.kind === "issue" ? "issue-open" : "github-pr-open"),
  });
  const offAction = registerActions([
    {
      id: "promenade.gitlab.refresh",
      title: "Refresh GitLab",
      description: "Reloads the project's open merge requests and issues from its GitLab instance.",
      category: "Git",
      icon: "refresh",
      keywords: ["gitlab", "merge request", "issue", "glab"],
      run: () => void refreshGitLab(),
    },
  ]);
  return () => {
    offWindow();
    offPage();
    offAction();
    style.remove();
  };
}
