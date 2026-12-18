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
import { lazyComponent } from "@/ui";
import { registerEditorKind, registerOverlay, registerToolWindow, toolWindowService } from "@/workbench/contributions";
import { chooseNoteStyle, chooseReviewLanguage, openReviewDialog, reviewWithAi, updateNotes } from "./aiReview";
import { followReviewPersistence } from "./persist";
import { ReviewAiDialog } from "./ReviewAiDialog";
import { followLineStats, useLineStats } from "./stats";
import {
  annotationEditorExtension,
  annotationsAt,
  toggleAllAnnotations,
  toggleAnnotationsAt,
  useAnnotations,
} from "./annotations";
import { reviewEditorExtension } from "./editor";
import { expandUnchanged, hasUnchangedFolds } from "./foldUnchanged";
import { MERGE_REQUEST_KIND, openMergeRequestPage } from "./mergeRequest";
import { adjacentFile, pathKey } from "./model";
import { changedSinceReview, groupFiles, usePlan } from "./plan";
import { openReviewFile, ReviewView } from "./ReviewView";
import { loadReview, reviewFileAt, startReview, stopReview, useReview } from "./store";
import { isViewed, setViewed } from "./viewed";
import { chooseTarget } from "./target";
import { editSkipped, useSkipped } from "./skipped";

export const REVIEW_TOOL_WINDOW = "review";

// An agent at work changes the repository many times a second: one reload once it pauses.
const RELOAD_DELAY_MS = 1000;

function step(direction: 1 | -1) {
  // The recommended order: the code, the trivial changes, then the tests.
  const groups = groupFiles(useReview.getState().files, usePlan.getState().plan);
  const ordered = [...groups.code, ...groups.trivial, ...groups.tests].map((p) => p.file);
  const file = adjacentFile(
    ordered.filter((f) => f.kind !== "deleted"),
    activeEditor()?.ctx.path ?? null,
    direction,
  );
  if (file) openReviewFile(file);
}

/** The line of the caret in the active editor, and its file. */
function caretLine(): { path: string; line: number } | null {
  const handle = activeEditor();
  if (!handle) return null;
  const { state } = handle.view;
  return { path: handle.ctx.path, line: state.doc.lineAt(state.selection.main.head).number };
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
  const offSkipped = useSkipped.subscribe(reload);
  return () => {
    if (timer) clearTimeout(timer);
    offVcs();
    offProject();
    offSkipped();
  };
}

/** The files changed since the AI review explained them. */
function changedFiles(): string[] {
  const hashes = new Map(Object.entries(useLineStats.getState().stats).map(([path, s]) => [pathKey(path), s.hash]));
  return changedSinceReview(usePlan.getState().plan, (path) => hashes.get(pathKey(path))).map((f) => f.path);
}

export function activate(): () => void {
  const disposers = [
    followLineStats(),
    followReviewPersistence(),
    registerOverlay({ id: "promenade.review.aiDialog", component: ReviewAiDialog }),
    registerToolWindow({
      id: REVIEW_TOOL_WINDOW,
      title: "Review",
      // Each tool window has its own icon (GitHub's window has the pull requests one).
      icon: "diff",
      anchor: "left",
      order: 5,
      component: ReviewView,
    }),
    registerEditorKind({
      kind: MERGE_REQUEST_KIND,
      component: lazyComponent(() => import("./MergeRequestPage").then((m) => m.MergeRequestPage)),
      title: () => "Merge Request",
      icon: () => "toolwindow-pull-requests",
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
        id: "promenade.review.skipped",
        title: "Files Not to Review…",
        description: "Lockfiles, generated code and build output left out of the review and of the AI review.",
        category: "Review",
        icon: "filter",
        when: "projectOpen",
        run: () => void editSkipped(useReview.getState().root ?? useProject.getState().project?.root ?? null),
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
        id: "promenade.review.mergeRequest",
        title: "Open Merge Request Page",
        description: "The AI review as a whole: what the changes do, the risks and the review order.",
        category: "Review",
        icon: "toolwindow-pull-requests",
        when: "projectOpen",
        keywords: ["merge request", "overview", "risks", "review"],
        run: () => void openMergeRequestPage(),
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
        id: "promenade.review.updateNotes",
        title: "Update Review Notes",
        description:
          "Asks the reviewer to review again the files changed since the AI review explained them, so their notes are up to date.",
        category: "Review",
        when: "projectOpen",
        keywords: ["ai", "agent", "review", "notes", "annotations", "stale", "changed", "update", "refresh"],
        enabled: () => changedFiles().length > 0,
        run: () => void updateNotes(changedFiles()),
      },
      {
        id: "promenade.review.aiWithOptions",
        title: "Review with AI…",
        description:
          "Chooses the session that reviews the changes and tells the reviewer what to know or focus on before it starts.",
        category: "Review",
        icon: "more-horizontal",
        when: "projectOpen",
        keywords: ["ai", "agent", "claude", "review", "context", "prompt", "session"],
        enabled: () => {
          const s = useReview.getState();
          return s.active && s.status === "ready" && s.files.length > 0;
        },
        run: () => openReviewDialog(),
      },
      {
        id: "promenade.review.noteStyle",
        title: "Review Note Style…",
        description: "Chooses how the AI review writes its notes on the code.",
        category: "Review",
        when: "projectOpen",
        keywords: ["ai", "review", "note", "style", "format", "annotation"],
        run: async () => {
          await chooseNoteStyle();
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
        id: "promenade.review.toggleNote",
        title: "Show or Hide Review Note",
        description: "Opens the agent's note on the code at the caret, or folds it back into its gutter icon.",
        category: "Review",
        when: "projectOpen",
        keywords: ["note", "explanation", "annotation", "ai", "review"],
        enabled: () => {
          const at = caretLine();
          return !!at && annotationsAt(at.path, at.line).length > 0;
        },
        run: () => {
          const at = caretLine();
          if (at) toggleAnnotationsAt(at.path, at.line);
        },
      },
      {
        id: "promenade.review.annotations.expandAll",
        title: "Expand All Notes",
        description: "Keeps every note of the review open in the editor, those the agent adds later too.",
        category: "Review",
        icon: "expand-all",
        when: "projectOpen",
        keywords: ["notes", "annotations", "explanations", "unfold", "expand", "ai", "review"],
        toggled: () => useAnnotations.getState().all,
        run: () => toggleAllAnnotations(),
      },
      {
        id: "promenade.review.expandUnchanged",
        title: "Expand Unchanged Lines",
        description: "Shows the unchanged code the review folded in the file in the editor.",
        category: "Review",
        when: "projectOpen",
        keywords: ["unfold", "expand", "unchanged", "context", "diff"],
        enabled: () => {
          const view = activeEditor()?.view;
          return !!view && hasUnchangedFolds(view.state);
        },
        run: () => {
          const view = activeEditor()?.view;
          if (view) expandUnchanged(view);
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
