/**
 * The Sessions window, in Claude desktop's style: "New session" on top, then the sessions as two
 * lines (title; when · where), the one open in the editor filled.
 */
import { useEffect, useState } from "react";
import type { EditorInput } from "@/workbench/contributions";
import { maybeEditorService } from "@/workbench/contributions";
import { SESSION_KIND } from "@/features/agents/model";
import { archiveTask, openTask, useAgents } from "@/features/agents/store";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Icon } from "@/ui";
import { ago, listSessions, placeOf, stateOf } from "./model";
import styles from "./SessionsView.module.css";

function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

const sessionOf = (input: EditorInput | null | undefined) =>
  input?.kind === SESSION_KIND ? ((input.data as { task?: string } | undefined)?.task ?? null) : null;

/** The session open in the editor, followed as tabs change. */
function useOpenSession(): string | null {
  const [task, setTask] = useState(() => sessionOf(maybeEditorService()?.activeInput?.()));
  useEffect(
    () =>
      maybeEditorService()?.onActiveInputChange?.((input) => {
        const t = sessionOf(input);
        if (t) setTask(t);
      }),
    [],
  );
  return task;
}

export function SessionsView() {
  const tasks = useAgents((s) => s.tasks);
  const unread = useAgents((s) => s.unread);
  const current = useOpenSession();
  const now = useNow();
  const [query, setQuery] = useState("");
  const sessions = listSessions(tasks.values(), query);

  return (
    <div className={styles.view}>
      <button type="button" className={styles.newSession} onClick={() => void executeAction("agents.newTask")}>
        <span className={styles.plus}>
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M6 1.5v9M1.5 6h9" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" />
          </svg>
        </span>
        {tx("New Session")}
      </button>
      <label className={styles.search}>
        <Icon name="search" size={14} />
        <input
          placeholder={tx("Filter sessions")}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setQuery("");
          }}
        />
      </label>
      <ul className={styles.list} aria-label={tx("Sessions")}>
        {sessions.map((t) => {
          const state = stateOf(t, unread.has(t.id));
          return (
            <li key={t.id} className={styles.item}>
              <button
                type="button"
                className={styles.session}
                aria-current={t.id === current || undefined}
                onClick={() => openTask(t.id)}
              >
                <span className={styles.title}>{t.title}</span>
                <span className={styles.meta}>
                  {state && <span className={styles.dot} data-state={state} />}
                  {ago(t.updatedMs ?? t.createdMs, now)}
                  <span className={styles.sep}>·</span>
                  <span className={styles.place}>{placeOf(t)}</span>
                </span>
              </button>
              <button
                type="button"
                className={styles.archive}
                aria-label={tx`Archive ${t.title}`}
                data-tooltip={tx("Archive")}
                onClick={() => void archiveTask(t.id)}
              >
                <Icon name="archive" size={14} />
              </button>
            </li>
          );
        })}
        {!sessions.length && (
          <li className={styles.empty}>{query ? tx("No session matches") : tx("No session yet")}</li>
        )}
      </ul>
    </div>
  );
}
