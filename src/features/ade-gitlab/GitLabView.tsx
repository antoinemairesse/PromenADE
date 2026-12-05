/**
 * The GitLab window: the project's open merge requests and issues, one opened with its
 * description and comments, and a box to comment. Talks to the instance through glab.
 */
import { useEffect, useState } from "react";
import { useMarkupHtml } from "@/editor/lsp/markdown";
import { tx } from "@/platform/i18n";
import { openExternalUrl } from "@/platform/openUrl";
import { Icon } from "@/ui";
import { comments, reference, type GLKind, type GLMergeRequest, type GLNote } from "./model";
import { closeItem, openedItem, openItem, postComment, refreshGitLab, showKind, useGitLab, type GLItem } from "./store";
import styles from "./GitLabView.module.css";

/** "3h ago" from an ISO date. */
export function since(iso: string, now: number): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const m = Math.floor(Math.max(0, now - t) / 60_000);
  if (m < 1) return tx("now");
  if (m < 60) return tx`${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return tx`${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 7) return tx`${d}d ago`;
  const w = Math.floor(d / 7);
  return tx`${w}w ago`;
}

/** The time, refreshed every 30 s for the "3h ago" labels. */
function useNow(every = 30_000) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(id);
  }, [every]);
  return now;
}

const isMr = (kind: GLKind, _item: GLItem): _item is GLMergeRequest => kind === "mr";

/** What is worth checking again without the user asking. */
const STALE = new Set(["idle", "noRemote", "noGlab"]);

export function GitLabView() {
  const status = useGitLab((s) => s.status);
  const open = useGitLab((s) => s.open);
  useEffect(() => {
    // Checked again each time the window shows and when the IDE gets the focus back: the
    // repository may not be open yet at startup, and a remote or glab may be added meanwhile.
    const check = () => {
      if (STALE.has(useGitLab.getState().status)) void refreshGitLab();
    };
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  return <div className={styles.view}>{open && status === "ready" ? <Detail /> : <Lists />}</div>;
}

function Lists() {
  const { status, error, project, kind, items } = useGitLab();
  const now = useNow();
  const list = items[kind];
  return (
    <>
      <div className={styles.top}>
        <div className={styles.switch} role="tablist">
          {(["mr", "issue"] as const).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              className={styles.switchItem}
              onClick={() => showKind(k)}
            >
              {k === "mr" ? tx("Merge requests") : tx("Issues")}
              {status === "ready" && <span className={styles.count}>{items[k].length}</span>}
            </button>
          ))}
        </div>
      </div>
      <div className={styles.projectLine}>
        <span className={styles.project}>{project ? `${project.host}/${project.path}` : ""}</span>
        <button
          type="button"
          className={styles.iconButton}
          aria-label={tx("Refresh")}
          data-tooltip={tx("Refresh")}
          onClick={() => void refreshGitLab()}
        >
          <Icon name="refresh" size={15} />
        </button>
      </div>
      {status === "loading" && <p className={styles.note}>{tx("Loading…")}</p>}
      {status === "noRemote" && <p className={styles.note}>{tx("This project has no GitLab remote.")}</p>}
      {status === "noGlab" && <SetUp host={project?.host ?? "gitlab.example.com"} />}
      {status === "error" && (
        <div className={styles.note}>
          <p className={styles.error}>{error}</p>
          <p>{tx`Sign in with glab auth login --hostname ${project?.host ?? ""}, then refresh.`}</p>
        </div>
      )}
      {status === "ready" &&
        (list.length === 0 ? (
          <p className={styles.note}>{kind === "mr" ? tx("No open merge request") : tx("No open issue")}</p>
        ) : (
          <ul className={styles.list}>
            {list.map((item) => (
              <li key={item.iid}>
                <button type="button" className={styles.row} onClick={() => void openItem(kind, item.iid)}>
                  <Icon name={kind === "mr" ? "github-pr-open" : "issue-open"} size={16} />
                  <span className={styles.rowText}>
                    <span className={styles.title}>{item.title}</span>
                    <span className={styles.meta}>
                      {reference(kind, item.iid)} · {item.author.name} · {since(item.updated_at, now)}
                      {isMr(kind, item) && item.draft ? ` · ${tx("Draft")}` : ""}
                    </span>
                  </span>
                  {item.user_notes_count > 0 && (
                    <span className={styles.notes}>
                      <Icon name="review-comment" size={14} />
                      {item.user_notes_count}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        ))}
    </>
  );
}

function SetUp({ host }: { host: string }) {
  return (
    <div className={styles.note}>
      <p>{tx("PromenADE talks to GitLab through glab, the GitLab CLI. Install it, then sign in:")}</p>
      <code className={styles.command}>{`glab auth login --hostname ${host}`}</code>
    </div>
  );
}

function Detail() {
  const state = useGitLab();
  const item = openedItem(state);
  const kind = state.open!.kind;
  const now = useNow();
  if (!item) return null;
  const notes = state.notes === null ? null : comments(state.notes);
  return (
    <>
      <div className={styles.top}>
        <button type="button" className={styles.iconButton} aria-label={tx("Back")} onClick={closeItem}>
          <Icon name="arrow-left" size={16} />
        </button>
        <span className={styles.ref}>{reference(kind, item.iid)}</span>
        <span className={styles.spacer} />
        <button
          type="button"
          className={styles.iconButton}
          aria-label={tx("Open in Browser")}
          data-tooltip={tx("Open in Browser")}
          onClick={() => void openExternalUrl(item.web_url)}
        >
          <Icon name="external-link" size={16} />
        </button>
      </div>
      <div className={styles.scroll}>
        <h2 className={styles.heading}>{item.title}</h2>
        <div className={styles.meta}>
          {item.author.name} · {since(item.updated_at, now)}
        </div>
        {isMr(kind, item) && <div className={styles.branches}>{`${item.source_branch} → ${item.target_branch}`}</div>}
        <Body text={item.description ?? ""} empty={tx("No description")} />
        <div className={styles.thread}>
          {notes === null && <p className={styles.note}>{tx("Loading…")}</p>}
          {notes?.length === 0 && !state.notesError && <p className={styles.note}>{tx("No comment yet")}</p>}
          {notes?.map((n) => (
            <Comment key={n.id} note={n} now={now} />
          ))}
          {state.notesError && <p className={styles.error}>{state.notesError}</p>}
        </div>
      </div>
      <CommentBox />
    </>
  );
}

function Comment({ note, now }: { note: GLNote; now: number }) {
  return (
    <div className={styles.comment}>
      <div className={styles.commentHead}>
        <span className={styles.author}>{note.author.name}</span>
        <span className={styles.meta}>{since(note.created_at, now)}</span>
      </div>
      <Body text={note.body} />
    </div>
  );
}

function Body({ text, empty }: { text: string; empty?: string }) {
  const html = useMarkupHtml({ kind: "markdown", value: text });
  if (!text.trim()) return empty ? <p className={styles.empty}>{empty}</p> : null;
  return (
    <div
      className={styles.body}
      onClick={(e) => {
        const a = (e.target as HTMLElement).closest("a");
        if (!a) return;
        e.preventDefault();
        const href = a.getAttribute("href") ?? "";
        if (/^https?:/i.test(href)) void openExternalUrl(href);
      }}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

function CommentBox() {
  const [text, setText] = useState("");
  const posting = useGitLab((s) => s.posting);
  const send = async () => {
    if (await postComment(text)) setText("");
  };
  return (
    <div className={styles.box}>
      <textarea
        className={styles.input}
        value={text}
        rows={2}
        placeholder={tx("Comment…")}
        aria-label={tx("Comment")}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void send();
          }
        }}
      />
      <button
        type="button"
        className={styles.send}
        aria-label={tx("Comment")}
        data-tooltip={tx("Comment (Ctrl+Enter)")}
        disabled={posting || !text.trim()}
        onClick={() => void send()}
      >
        <Icon name="arrow-up" size={16} />
      </button>
    </div>
  );
}
