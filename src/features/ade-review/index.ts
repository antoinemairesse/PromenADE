/**
 * Simple review: every file that changed against the target branch (the merge request's),
 * uncommitted changes included, listed in the Review tool window and marked in the real
 * editor. See `model.ts` for what is compared and `editor.ts` for how it shows.
 */
import "./review.css";
import { activeEditor, registerEditorContribution } from "@/editor/api";
import { registerActions } from "@/platform/actions";
import { onIdeEvent } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { registerToolWindow, toolWindowService } from "@/workbench/contributions";
import { chooseReviewLanguage, reviewWithAi } from "./aiReview";
import { followLineStats } from "./stats";
import { annotationEditorExtension } from "./annotations";
import { reviewEditorExtension } from "./editor";
import { adjacentFile } from "./model";
import { openReviewFile, ReviewView } from "./ReviewView";
import { loadReview, reviewFileAt, startReview, stopReview, useReview } from "./store";
import { isViewed, setViewed } from "./viewed";
import { chooseTarget } from "./target";

export const REVIEW_TOOL_WINDOW = "review";

const RELOAD_DELAY_MS = 400;

function step(direction: 1 | -1) {
  const { files } = useReview.getState();
  const file = adjacentFile(
    files.filter((f) => f.kind !== "deleted"),
    activeEditor()?.ctx.path ?? null,
    direction,
  );
  if (file) openReviewFile(file);
}

const activeReviewFile = () => {
  const path = activeEditor()?.ctx.path;
  return path ? reviewFileAt(path) : null;
};

/** Reloads the running review when the repository or the project changes. */
function followRepository(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const reload = () => {
    if (!useReview.getState().active) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void loadReview(), RELOAD_DELAY_MS);
  };
  const offVcs = onIdeEvent("vcsChanged", reload);
  const offProject = useProject.subscribe((s, prev) => {
    if (s.project?.root !== prev.project?.root) reload();
  });
  return () => {
    if (timer) clearTimeout(timer);
    offVcs();
    offProject();
  };
}

export function activate(): () => void {
  const disposers = [
    followLineStats(),
    registerToolWindow({
      id: REVIEW_TOOL_WINDOW,
      title: "Review",
      icon: "toolwindow-pull-requests",
      anchor: "left",
      order: 5,
      component: ReviewView,
    }),
    registerEditorContribution({ id: "promenade.review", order: 130, extensions: reviewEditorExtension }),
    registerEditorContribution({ id: "promenade.annotations", order: 132, extensions: annotationEditorExtension }),
    followRepository(),
    registerActions([
      {
        id: "promenade.review.start",
        title: "Start Review",
        description: "Lists every file that changed against the target branch and highlights its changes in the code.",
        category: "Review",
        icon: "toolwindow-pull-requests",
        when: "projectOpen",
        keywords: ["review", "merge request", "diff", "changes"],
        run: () => {
          toolWindowService().show(REVIEW_TOOL_WINDOW, true);
          void startReview();
        },
      },
      {
        id: "promenade.review.refresh",
        title: "Refresh Review",
        category: "Review",
        icon: "refresh",
        when: "projectOpen",
        run: () => void loadReview(),
      },
      {
        id: "promenade.review.setTarget",
        title: "Choose Review Target Branch…",
        category: "Review",
        icon: "branch",
        when: "projectOpen",
        run: () => void chooseTarget(),
      },
      {
        id: "promenade.review.stop",
        title: "Stop Review",
        category: "Review",
        icon: "close",
        when: "projectOpen",
        // The window would start it again: closing the review closes it.
        run: () => {
          stopReview();
          toolWindowService().hide(REVIEW_TOOL_WINDOW);
        },
      },
      {
        id: "promenade.review.nextFile",
        title: "Next File in Review",
        category: "Review",
        when: "projectOpen",
        run: () => step(1),
      },
      {
        id: "promenade.review.previousFile",
        title: "Previous File in Review",
        category: "Review",
        when: "projectOpen",
        run: () => step(-1),
      },
      {
        id: "promenade.review.ai",
        title: "Review with AI",
        description:
          "Asks the agent session working on the changes to review them: a plan of the files sorted by risk, and notes between the lines of code.",
        category: "Review",
        icon: "toolwindow-agents",
        when: "projectOpen",
        keywords: ["ai", "agent", "claude", "review", "risk"],
        enabled: () => {
          const s = useReview.getState();
          return s.active && s.status === "ready" && s.files.length > 0;
        },
        run: async () => {
          await reviewWithAi();
        },
      },
      {
        id: "promenade.review.language",
        title: "Review Language…",
        description: "Chooses the language the AI review is written in.",
        category: "Review",
        when: "projectOpen",
        keywords: ["ai", "review", "language", "english", "french"],
        run: async () => {
          await chooseReviewLanguage();
        },
      },
      {
        id: "promenade.review.toggleViewed",
        title: "Mark File as Viewed",
        description:
          "Marks the file in the editor viewed in the review, or not viewed again; it stays viewed until a new commit changes it.",
        category: "Review",
        when: "projectOpen",
        keywords: ["viewed", "seen", "reviewed", "done"],
        enabled: () => activeReviewFile() !== null,
        run: async () => {
          const file = activeReviewFile();
          const { root } = useReview.getState();
          if (file && root) await setViewed(root, file, !isViewed(file.rel));
        },
      },
    ]),
  ];
  return () => disposers.reverse().forEach((d) => d());
}
