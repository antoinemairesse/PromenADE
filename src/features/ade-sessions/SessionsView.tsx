/**
 * The Sessions window, as Claude desktop's sidebar: "New session" and "Search" on top, then the
 * sessions, the one open in the editor filled, "⋯" for the session's menu. Each session's card
 * has its title, its model, what it has cost and how full its context is. Sessions can be put in
 * folders (the Agents window's groups): by their menu's "Group" or by dragging them.
 */
import { useEffect, useRef, useState, type DragEvent } from "react";
import type { AgentTask } from "@/bindings";
import { SESSION_KIND } from "@/features/agents/model";
import { moveTasksToGroup, openTask, useAgents } from "@/features/agents/store";
import { groupMenu, taskMenu } from "@/features/agents/taskActions";
import { executeAction } from "@/platform/actions";
import { tx } from "@/platform/i18n";
import { Icon, Menu, type MenuItem } from "@/ui";
import { contextOf, dollars, modelName, sessionCost, shortTokens } from "./cost";
import { useCostLedger } from "./costLedger";
import type { EditorInput } from "@/workbench/contributions";
import { maybeEditorService } from "@/workbench/contributions";
import {
  ago,
  foldersOf,
  listSessions,
  placeOf,
  saveCollapsed,
  savedCollapsed,
  stateOf,
  type Folder,
  type SessionState,
} from "./model";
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

/**
 * A closed menu's items: the session and folder menus are only built when opened, not on each
 * render of every row (the list renders again whenever a session changes).
 */
const NO_ITEMS: MenuItem[] = [];

/** Drag type of a session row; its data is the session's id. */
const DRAG_TYPE = "application/x-promenade-session";

/**
 * Upstream's Import Sessions dialog: the project's Claude Code conversations (the CLI's and the
 * Claude app's Code tab, kept in ~/.claude/projects), Codex's and Copilot's; importing one opens
 * a session that resumes it.
 */
const IMPORT_ACTION = "agents.importSessions";
const IMPORT_HELP = () =>
  tx(
    "Open a past Claude Code conversation of this project (terminal or the Claude app's Code tab), or a Codex or Copilot one. Chats of the Claude app stay on Anthropic's servers and can't be imported.",
  );

const STATE_LABELS: Record<NonNullable<SessionState>, () => string> = {
  working: () => tx("Working"),
  waiting: () => tx("Needs input"),
  failed: () => tx("Failed"),
  unread: () => tx("Unread"),
};

/** The card's second line and context bar: the model, the cost, how full the context window is. */
function SessionFacts({ task, now }: { task: AgentTask; now: number }) {
  const entries = useAgents((s) => s.entries.get(task.id));
  const record = useCostLedger((s) => s.records[task.id]);
  const model = modelName(task);
  const cost = sessionCost(task, entries, record);
  const context = contextOf(task);
  const when = ago(task.updatedMs ?? task.createdMs, now);
  return (
    <>
      <span className={styles.facts}>
        {model && <span className={styles.model}>{model}</span>}
        {cost && (
          <span
            className={styles.cost}
            data-tooltip={
              cost.estimated
                ? tx("Estimated at the model's API prices")
                : record?.carried
                  ? tx("Cost reported by the agent, with its earlier runs")
                  : tx("Cost reported by the agent")
            }
          >
            {cost.estimated ? `≈ ${dollars(cost.amount)}` : dollars(cost.amount)}
          </span>
        )}
        <span className={styles.when}>{when}</span>
      </span>
      {context && (
        <span
          className={styles.context}
          data-tone={context.tone}
          data-tooltip={tx`Context window: ${context.percent}% used`}
        >
          <span className={styles.contextBar}>
            <span className={styles.contextFill} style={{ width: `${Math.max(context.percent, 2)}%` }} />
          </span>
          <span className={styles.contextText}>
            {shortTokens(context.used)} / {shortTokens(context.size)}
          </span>
        </span>
      )}
    </>
  );
}

function SessionRow({ task, open, unread, now }: { task: AgentTask; open: boolean; unread: boolean; now: number }) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const state = stateOf(task, unread);
  return (
    <li className={styles.item} data-menu={menu || undefined}>
      <button
        type="button"
        className={styles.card}
        aria-current={open || undefined}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, task.id);
          e.dataTransfer.effectAllowed = "move";
        }}
        data-tooltip={`${task.title} · ${placeOf(task)}`}
        onClick={() => openTask(task.id)}
        onContextMenu={(e) => {
          e.preventDefault();
          setMenu(true);
        }}
      >
        <span className={styles.cardHead}>
          <span className={styles.cardTitle}>{task.title}</span>
          {state && <span className={styles.dot} data-state={state} aria-label={STATE_LABELS[state]()} />}
        </span>
        <SessionFacts task={task} now={now} />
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
        items={menu ? taskMenu([task]) : NO_ITEMS}
      />
    </li>
  );
}

/** Drop target props: a dragged session lands in `folder` (`null`: out of every folder). */
function useDrop(folder: string | null) {
  const [over, setOver] = useState(false);
  return {
    over,
    props: {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
        e.preventDefault();
        e.stopPropagation();
        setOver(true);
      },
      onDragLeave: (e: DragEvent) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
      },
      onDrop: (e: DragEvent) => {
        const id = e.dataTransfer.getData(DRAG_TYPE);
        setOver(false);
        if (!id) return;
        e.preventDefault();
        e.stopPropagation();
        moveTasksToGroup([id], folder);
      },
    },
  };
}

interface RowProps {
  current: string | null;
  unread: ReadonlySet<string>;
  now: number;
}

function FolderItem({
  folder,
  open,
  onToggle,
  rows,
}: {
  folder: Folder;
  open: boolean;
  onToggle: () => void;
  rows: RowProps;
}) {
  const [menu, setMenu] = useState(false);
  const more = useRef<HTMLButtonElement>(null);
  const drop = useDrop(folder.id);
  return (
    <li className={styles.folder} data-over={drop.over || undefined} {...drop.props}>
      <div className={styles.item} data-menu={menu || undefined}>
        <button
          type="button"
          className={styles.session}
          aria-expanded={open}
          onClick={onToggle}
          onContextMenu={(e) => {
            e.preventDefault();
            setMenu(true);
          }}
        >
          <Icon name={open ? "folder-open" : "folder"} size={16} />
          <span className={styles.title}>{folder.name}</span>
          <span className={styles.folderCount}>{folder.sessions.length}</span>
        </button>
        <button
          ref={more}
          type="button"
          className={styles.more}
          aria-label={tx`More actions for ${folder.name}`}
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
          aria-label={folder.name}
          items={menu ? groupMenu(folder) : NO_ITEMS}
        />
      </div>
      {open && (
        <ul className={styles.inFolder} aria-label={folder.name}>
          {folder.sessions.map((t) => (
            <SessionRow
              key={t.id}
              task={t}
              open={t.id === rows.current}
              unread={rows.unread.has(t.id)}
              now={rows.now}
            />
          ))}
          {!folder.sessions.length && <li className={styles.folderEmpty}>{tx("Drag sessions here")}</li>}
        </ul>
      )}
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
  const organize = useAgents((s) => s.organize);
  const sessions = listSessions(tasks.values(), query);
  const { folders, loose } = foldersOf(sessions, organize, query);
  const [collapsed, setCollapsed] = useState(savedCollapsed);
  const toggle = (id: string) => {
    const next = new Set(collapsed);
    if (!next.delete(id)) next.add(id);
    setCollapsed(next);
    saveCollapsed(next);
  };
  const rows: RowProps = { current, unread, now };
  const drop = useDrop(null);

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
        <button
          type="button"
          className={styles.navItem}
          data-tooltip={IMPORT_HELP()}
          onClick={() => void executeAction(IMPORT_ACTION)}
        >
          <Icon name="download" size={16} />
          {tx("Import Sessions…")}
        </button>
      </nav>
      <div className={styles.heading}>
        {tx("Sessions")}
        <button
          type="button"
          className={styles.newFolder}
          aria-label={tx("New Folder")}
          data-tooltip={tx("New Folder")}
          onClick={() => void executeAction("agents.newTaskGroup")}
        >
          <Icon name="folder" size={14} />
          <Icon name="plus" size={10} />
        </button>
      </div>
      <ul className={styles.list} aria-label={tx("Sessions")} data-over={drop.over || undefined} {...drop.props}>
        {folders.map((f) => (
          <FolderItem
            key={f.id}
            folder={f}
            open={!!query.trim() || !collapsed.has(f.id)}
            onToggle={() => toggle(f.id)}
            rows={rows}
          />
        ))}
        {loose.map((t) => (
          <SessionRow key={t.id} task={t} open={t.id === current} unread={unread.has(t.id)} now={now} />
        ))}
        {!sessions.length && (
          <li className={styles.empty}>
            {query ? tx("No session matches") : tx("No session yet")}
            {!query && (
              <p className={styles.emptyHint}>
                {tx("Conversations you had with Claude Code in this project can be opened here with Import Sessions…")}
              </p>
            )}
          </li>
        )}
      </ul>
    </div>
  );
}
