/**
 * The Review tool window: the files that changed against the target branch, as the Changes
 * tab of a GitLab merge request lists them. Choosing one opens it in the editor, where its
 * changes are marked. Each file can be marked viewed, as in GitLab. Once an agent has sent its
 * review plan, the files come riskiest first with its summary, the trivial ones folded away.
 */
import type { ChangeKind } from "@/bindings";
import { useEffect, useState } from "react";
import { useEditorRegistry } from "@/editor/api";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Button, Checkbox, EmptyState, Icon, IconButton, Spinner, T, fileIconName } from "@/ui";
import { editorService, useToolWindowShown } from "@/workbench/contributions";
import { samePath, type ReviewFile } from "./model";
import { chooseTarget } from "./target";
import { startReview, useReview } from "./store";
import { setViewed, useViewed } from "./viewed";
import { annotationsOf, useAnnotations } from "./annotations";
import { JobProgress } from "@/features/ade-agent/JobProgress";
import { enableIdeMcp, useIdeMcp } from "@/features/ade-agent/ideMcp";
import { useJobs } from "@/features/ade-agent/session";
import { projectDrafts, sendDrafts, useDrafts } from "@/features/ade-comment/drafts";
import { languageName, useReviewLanguage } from "./aiReview";
import { useLineStats, type LineStats } from "./stats";
import { clearPlan, plannedFiles, usePlan, type PlanFile, type PlannedFile, type Risk } from "./plan";
import styles from "./ReviewView.module.css";

const KIND_COLOR: Record<ChangeKind, string> = {
  added: "var(--vcs-added)",
  untracked: "var(--vcs-added)",
  modified: "var(--vcs-modified)",
  renamed: "var(--vcs-modified)",
  deleted: "var(--vcs-deleted)",
  conflicted: "var(--vcs-conflict)",
  ignored: "var(--vcs-ignored)",
};

export function openReviewFile(file: ReviewFile): void {
  if (file.kind === "deleted") return;
  void editorService().openFile(file.path);
}

const RISK_LABEL: Record<Risk, () => string> = {
  high: () => tx("High risk"),
  medium: () => tx("Medium risk"),
  low: () => tx("Low risk"),
  trivial: () => tx("Trivial"),
};

function FileRow({
  file,
  entry,
  notes,
  comments,
  stats,
  current,
  viewed,
  root,
}: {
  file: ReviewFile;
  entry: PlanFile | null;
  notes: number;
  comments: number;
  stats: LineStats | undefined;
  current: boolean;
  viewed: boolean;
  root: string;
}) {
  const slash = file.rel.lastIndexOf("/");
  const name = file.rel.slice(slash + 1);
  const dir = slash < 0 ? "" : file.rel.slice(0, slash);
  return (
    <li className={styles.item} data-viewed={viewed || undefined}>
      <button
        type="button"
        className={styles.row}
        aria-current={current || undefined}
        disabled={file.kind === "deleted"}
        onClick={() => openReviewFile(file)}
        data-tooltip={file.rel}
      >
        <span className={styles.line}>
          <Icon name={fileIconName(name, file.path)} size={16} />
          <span className={styles.name} style={{ color: KIND_COLOR[file.kind] }}>
            {name}
          </span>
          {dir && <span className={styles.dir}>{dir}</span>}
          {comments > 0 && (
            <span
              className={styles.comments}
              aria-label={comments === 1 ? tx("1 comment") : tx`${comments} comments`}
              data-tooltip={comments === 1 ? tx("1 comment not sent") : tx`${comments} comments not sent`}
            >
              <Icon name="review-comment" size={12} />
              {comments}
            </span>
          )}
          {stats && (stats.added > 0 || stats.removed > 0) && (
            <span className={styles.stats} aria-label={tx`${stats.added} lines added, ${stats.removed} removed`}>
              {stats.added > 0 && <span className={styles.added}>+{stats.added}</span>}
              {stats.removed > 0 && <span className={styles.removed}>−{stats.removed}</span>}
            </span>
          )}
          {notes > 0 && (
            <span className={styles.notes} aria-label={tx`${notes} notes`}>
              {notes}
            </span>
          )}
          {entry && entry.risk !== "trivial" && (
            <span className={styles.risk} data-risk={entry.risk}>
              {RISK_LABEL[entry.risk]()}
            </span>
          )}
        </span>
        {entry && <span className={styles.fileSummary}>{entry.summary}</span>}
        {entry?.focus && <span className={styles.focus}>{tx`Check: ${entry.focus}`}</span>}
      </button>
      <Checkbox
        className={styles.viewed}
        checked={viewed}
        onChange={(on) => void setViewed(root, file, on)}
        aria-label={tx`Viewed: ${file.rel}`}
      />
    </li>
  );
}

export function ReviewView() {
  const project = useProject((s) => s.project);
  const { active, status, target, files, error, root } = useReview();
  const marks = useViewed((s) => (s.root === root ? s.marks : null));
  const viewedCount = marks ? files.filter((f) => f.rel in marks).length : 0;
  const current = useEditorRegistry((s) => s.active?.ctx.path ?? null);
  const plan = usePlan((s) => s.plan);
  const notes = useAnnotations((s) => s.items);
  const drafts = useDrafts((s) => s.drafts);
  const sending = useDrafts((s) => s.sending);
  const unsent = projectDrafts(drafts);
  const lineStats = useLineStats((s) => s.stats);
  const reviewing = useJobs((s) => !!s.jobs.review);
  const commenting = useJobs((s) => !!s.jobs.comments);
  const language = useReviewLanguage((s) => s.language);
  const ideMcp = useIdeMcp();
  const shown = useToolWindowShown();
  const isGit = !!project?.isGit;
  useEffect(() => {
    if (shown && isGit && !active) void startReview();
  }, [shown, isGit, active]);
  const [showTrivial, setShowTrivial] = useState(false);
  const planned = plannedFiles(files, plan);
  const trivial = planned.filter((p) => p.entry?.risk === "trivial");
  const row = (p: PlannedFile) => (
    <FileRow
      key={p.file.rel}
      file={p.file}
      entry={p.entry}
      notes={annotationsOf(p.file.path, notes).length}
      comments={drafts.filter((d) => samePath(d.path, p.file.path)).length}
      stats={lineStats[p.file.path]}
      root={root!}
      viewed={!!marks && p.file.rel in marks}
      current={current !== null && samePath(p.file.path, current)}
    />
  );

  if (!project?.isGit) return <EmptyState title={tx("No Git repository in this project")} />;
  // Opening the window is asking for the review: it starts on its own.
  if (!active) return <Spinner size={16} />;

  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <span className={styles.summary}>
          {target ? tx`${files.length} files changed against ${target}` : tx("Looking for the target branch…")}
        </span>
        {files.length > 0 && (
          <span className={styles.progress} data-done={viewedCount === files.length || undefined}>
            {tx`${viewedCount}/${files.length} viewed`}
          </span>
        )}
        {status === "loading" && <Spinner size={14} />}
        <IconButton icon="toolwindow-agents" action="promenade.review.ai" />
        <IconButton icon="refresh" action="promenade.review.refresh" />
        <IconButton icon="branch" action="promenade.review.setTarget" />
        <IconButton icon="close" action="promenade.review.stop" />
      </div>
      {status === "error" ? (
        <EmptyState
          title={error === "noTarget" ? tx("No target branch found") : tx("The review could not be loaded")}
          actions={<Button onClick={() => void chooseTarget()}>{tx("Choose Target Branch…")}</Button>}
        >
          {error === "noTarget" ? <T>Choose the branch this one will be merged into.</T> : error}
        </EmptyState>
      ) : status === "ready" && !files.length ? (
        <EmptyState title={tx("No changes against the target branch")} />
      ) : (
        <div className={styles.body}>
          {!ideMcp && status === "ready" && (
            <div className={styles.mcpOff} role="note">
              <Icon name="warning" size={14} />
              <span className={styles.mcpOffText}>
                {tx("The IDE's MCP server is off: the AI review can't show up here.")}
              </span>
              <button type="button" className={styles.mcpOn} onClick={() => void enableIdeMcp()}>
                {tx("Turn On")}
              </button>
            </div>
          )}
          {reviewing ? (
            <JobProgress kind="review" label={tx("Reviewing the changes")} />
          ) : (
            !plan &&
            status === "ready" && (
              <div className={styles.askRow}>
                <button
                  type="button"
                  className={styles.askAi}
                  onClick={() => void executeAction("promenade.review.ai")}
                >
                  <Icon name="toolwindow-agents" size={14} />
                  {tx("Review with AI")}
                </button>
                <button
                  type="button"
                  className={styles.language}
                  onClick={() => void executeAction("promenade.review.language")}
                  data-tooltip={tx("Review Language")}
                >
                  {tx`Review in ${languageName(language)}`}
                </button>
              </div>
            )
          )}
          {plan && (
            <section className={styles.plan} aria-label={tx("AI review")}>
              <div className={styles.planHead}>
                <span className={styles.planTitle}>{tx("AI review")}</span>
                <IconButton icon="close" title="Clear AI Review" onClick={clearPlan} />
              </div>
              {plan.summary && <p className={styles.planSummary}>{plan.summary}</p>}
            </section>
          )}
          <ul className={styles.list} aria-label={tx("Changed files")}>
            {planned.filter((p) => p.entry?.risk !== "trivial").map(row)}
          </ul>
          {trivial.length > 0 && (
            <>
              <button
                type="button"
                className={styles.fold}
                aria-expanded={showTrivial}
                onClick={() => setShowTrivial((v) => !v)}
              >
                <Icon name={showTrivial ? "chevron-down" : "chevron-right"} size={14} />
                {tx`Trivial changes (${trivial.length})`}
              </button>
              {showTrivial && (
                <ul className={styles.list} aria-label={tx("Trivial changes")}>
                  {trivial.map(row)}
                </ul>
              )}
            </>
          )}
        </div>
      )}
      {commenting && <JobProgress kind="comments" label={tx("Addressing the comments")} />}
      {unsent.length > 0 && (
        <div className={styles.sendBar}>
          <span className={styles.sendLabel}>
            {unsent.length === 1 ? tx("1 comment not sent") : tx`${unsent.length} comments not sent`}
          </span>
          <Button variant="primary" disabled={sending} onClick={() => void sendDrafts()}>
            {tx("Send to Agent")}
          </Button>
        </div>
      )}
    </div>
  );
}
