/** The report with what the IDE knows about itself and about PromenADE's state now. */
import { useGitLab } from "@/features/ade-gitlab/store";
import { useReview } from "@/features/ade-review/store";
import { useLineStats } from "@/features/ade-review/stats";
import { useAnnotations } from "@/features/ade-review/annotations";
import { commands, isTauri } from "@/platform/ipc";
import { usePlatform } from "@/platform/platformInfo";
import { useDebug } from "./recorder";
import { debugReport } from "./report";

export async function buildReport(): Promise<string> {
  const build = isTauri() ? await commands.appBuildInfo().catch(() => null) : null;
  const platform = usePlatform.getState();
  const review = useReview.getState();
  const gitlab = useGitLab.getState();
  const facts: Array<[string, string]> = [
    [
      "Review",
      review.active
        ? `${review.status}, ${review.files.length} files against ${review.target ?? "?"}, ${Object.keys(useLineStats.getState().stats).length} counted, ${useAnnotations.getState().items.length} notes`
        : "not running",
    ],
    [
      "GitLab",
      `${gitlab.status}${gitlab.project ? ` (${gitlab.project.host})` : ""}, ${gitlab.items.mr.length} MRs and ${gitlab.items.issue.length} issues listed`,
    ],
    ["Open editors", String(document.querySelectorAll(".cm-editor").length)],
  ];
  return debugReport(useDebug.getState(), {
    version: build?.version ?? null,
    userAgent: navigator.userAgent,
    platform: `${platform.os}${platform.version ? ` ${platform.version}` : ""}${platform.wayland ? " (Wayland)" : ""}`,
    facts,
  });
}
