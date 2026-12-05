/**
 * The Sessions window, as Claude desktop's sidebar: "New session" and "Search" on top, then the
 * sessions one line each, the one open in the editor filled, "⋯" for the session's menu.
 */
import { useEffect, useRef, useState } from "react";
import type { AgentTask } from "@/bindings";
import { SESSION_KIND } from "@/features/agents/model";
import { openTask, useAgents } from "@/features/agents/store";
import { taskMenu } from "@/features/agents/taskActions";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Icon, Menu } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { maybeEditorService } from "@/workbench/contributions";
import { ago, listSessions, placeOf, stateOf, type SessionState } from "./model";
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

const STATE_LABELS: Record<NonNullable<SessionState>, () => string> = {
  working: () => tx("Working"),
  waiting: () => tx("Needs input"),
  failed: () => tx("Failed"),
  unread: () => tx("Unread"),
};

function SessionRow({ task, open, unread, now }: { task: AgentTask; open: boolean; unread: boolean; now: number }) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const state = stateOf(task, unread);
  return (
    <li className={styles.item} data-menu={menu || undefined}>
      <button
        type="button"
        className={styles.session}
        aria-current={open || undefined}
        data-tooltip={`${ago(task.updatedMs ?? task.createdMs, now)} · ${placeOf(task)}`}
        onClick={() => openTask(task.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
      >
        <span className={styles.title}>{task.title}</span>
        {state && <span className={styles.dot} data-state={state} aria-label={STATE_LABELS[state]()} />}
      </button>
      <button
        ref={more}
        type="button"
        className={styles.more}
        aria-label={tx`More actions for ${task.title}`}
        aria-haspopup="menu"
        aria-expanded={menu}
        onClick={() => setMenu((m) => !m)}
      >
        <Icon name="more-horizontal" size={16} />
      </button>
      <Menu
        open={menu}
        anchor={more}
        placement="bottom-end"
        onClose={() => setMenu(false)}
        aria-label={task.title}
        items={taskMenu([task])}
      />
    </li>
  );
}

export function SessionsView() {
  const tasks = useAgents((s) => s.tasks);
  const unread = useAgents((s) => s.unread);
  const current = useOpenSession();
  const now = useNow();
  const [query, setQuery] = useState("");
  const [searching, setSearching] = useState(false);
  const sessions = listSessions(tasks.values(), query);

  return (
    <div className={styles.view}>
      <nav className={styles.nav}>
        <button type="button" className={styles.navItem} onClick={() => void executeAction("agents.newTask")}>
          <Icon name="plus" size={16} />
          {tx("New Session")}
        </button>
        {searching ? (
          <label className={styles.search}>
            <Icon name="search" size={16} />
            <input
              // oxlint-disable-next-line jsx-a11y/no-autofocus -- opened by a click on Search, to type at once
              autoFocus
              placeholder={tx("Search sessions")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onBlur={() => {
                if (!query) setSearching(false);
              }}
              onKeyDown={(e) => {
                if (e.key !== "Escape") return;
                setQuery("");
                setSearching(false);
              }}
            />
          </label>
        ) : (
          <button type="button" className={styles.navItem} onClick={() => setSearching(true)}>
            <Icon name="search" size={16} />
            {tx("Search")}
          </button>
        )}
      </nav>
      <div className={styles.heading}>{tx("Sessions")}</div>
      <ul className={styles.list} aria-label={tx("Sessions")}>
        {sessions.map((t) => (
          <SessionRow key={t.id} task={t} open={t.id === current} unread={unread.has(t.id)} now={now} />
        ))}
        {!sessions.length && (
          <li className={styles.empty}>{query ? tx("No session matches") : tx("No session yet")}</li>
        )}
      </ul>
    </div>
  );
}
