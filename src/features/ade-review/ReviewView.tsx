/**
 * The Review tool window: the files that changed against the target branch, as the Changes
 * tab of a GitLab merge request lists them. Choosing one opens it in the editor, where its
 * changes are marked. Each file can be marked viewed, as in GitLab.
 */
import type { ChangeKind } from "@/bindings";
import { useEditorRegistry } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Button, Checkbox, EmptyState, Icon, IconButton, Spinner, T, fileIconName } from "@/ui";
import { editorService } from "@/workbench/contributions";
import { samePath, type ReviewFile } from "./model";
import { chooseTarget } from "./target";
import { startReview, useReview } from "./store";
import { setViewed, useViewed } from "./viewed";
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

function FileRow({
  file,
  current,
  viewed,
  root,
}: {
  file: ReviewFile;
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
        <Icon name={fileIconName(name, file.path)} size={16} />
        <span className={styles.name} style={{ color: KIND_COLOR[file.kind] }}>
          {name}
        </span>
        {dir && <span className={styles.dir}>{dir}</span>}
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

  if (!project?.isGit) return <EmptyState title={tx("No Git repository in this project")} />;
  if (!active)
    return (
      <EmptyState
        title={tx("Review the changes of this branch")}
        actions={<Button onClick={() => void startReview()}>{tx("Start Review")}</Button>}
      >
        <T>Every file that changed against the target branch, highlighted in the code.</T>
      </EmptyState>
    );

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
        <ul className={styles.list} aria-label={tx("Changed files")}>
          {files.map((f) => (
            <FileRow
              key={f.rel}
              file={f}
              root={root!}
              viewed={!!marks && f.rel in marks}
              current={current !== null && samePath(f.path, current)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
