/** The Tasks tool window: the checklist the agent showed, with each step's progress. */
import { tx } from "@/platform/i18n";
import { EmptyState, Icon, IconButton, Spinner, T } from "@/ui";
import { clearTasks, useTaskList, type TaskStatus } from "./tasks";
import styles from "./TasksView.module.css";

const STATUS_LABEL: Record<TaskStatus, () => string> = {
  pending: () => tx("To do"),
  in_progress: () => tx("In progress"),
  done: () => tx("Done"),
  blocked: () => tx("Blocked"),
};

function StatusMark({ status }: { status: TaskStatus }) {
  if (status === "in_progress") return <Spinner size={14} />;
  if (status === "done") return <Icon name="success" size={14} />;
  if (status === "blocked") return <Icon name="warning" size={14} />;
  return <span className={styles.pending} />;
}

export function TasksView() {
  const list = useTaskList((s) => s.list);
  if (!list)
    return (
      <EmptyState title={tx("No task list")}>
        <T>When an agent works on a task of several steps, its plan and progress show here.</T>
      </EmptyState>
    );
  const done = list.items.filter((t) => t.status === "done").length;
  return (
    <div className={styles.view}>
      <div className={styles.header}>
        <span className={styles.title}>{list.title ?? tx("Agent tasks")}</span>
        <span className={styles.progress}>{tx`${done}/${list.items.length} done`}</span>
        <IconButton icon="close" title="Clear Tasks" onClick={clearTasks} />
      </div>
      <ol className={styles.list} aria-label={tx("Agent tasks")}>
        {list.items.map((t) => (
          <li
            key={t.id}
            className={styles.item}
            data-status={t.status}
            aria-label={`${t.text}: ${STATUS_LABEL[t.status]()}`}
          >
            <span className={styles.mark}>
              <StatusMark status={t.status} />
            </span>
            <span className={styles.text}>
              {t.text}
              {t.note && <span className={styles.note}>{t.note}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
