/**
 * GitLab (gitlab.com or a self-hosted instance): the project's merge requests and issues with
 * their comments, in a window of its own, through glab (`glab auth login --hostname …`).
 */
import { registerActions } from "@/platform/actions";
import { lazyComponent } from "@/ui";
import { registerToolWindow } from "@/workbench/contributions";
import { refreshGitLab } from "./store";

export const GITLAB_TOOL_WINDOW = "promenade.gitlab";

export function activate(): () => void {
  const offWindow = registerToolWindow({
    id: GITLAB_TOOL_WINDOW,
    title: "GitLab",
    icon: "toolwindow-pull-requests",
    anchor: "left",
    order: 6,
    component: lazyComponent(() => import("./GitLabView").then((m) => m.GitLabView)),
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
    offAction();
  };
}
