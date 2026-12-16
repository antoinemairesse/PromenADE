/**
 * The GitLab window: the project's open merge requests and issues, searched and filtered by
 * the instance and loaded a page at a time; a click opens one in an editor tab (ItemPage).
 * Talks to the instance through glab.
 */
import { memo, useEffect, useRef, useState } from "react";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { Icon } from "@/ui";
import { openItemPage } from "./itemTab";
import { FILTERS, reference, type GLFilter, type GLKind, type GLMergeRequest } from "./model";
import {
  loadList,
  loadMore,
  refreshGitLab,
  refreshIfStale,
  setFilter,
  setSearch,
  showKind,
  useGitLab,
  type GLItem,
} from "./store";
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

const FILTER_LABEL: Record<GLFilter, () => string> = {
  all: () => tx("All"),
  author: () => tx("Mine"),
  assignee: () => tx("Assigned to me"),
  reviewer: () => tx("Review requested"),
};

export function GitLabView() {
  const root = useProject((s) => s.project?.root ?? null);
  const firstRoot = useRef(root);
  useEffect(() => {
    // Checked again when the window shows and when the IDE gets the focus back (throttled):
    // the repository may not be open yet at startup, and a remote or glab may be added meanwhile.
    const check = () => refreshIfStale();
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, []);
  useEffect(() => {
    // Another project in this window: another remote.
    if (root === firstRoot.current) return;
    firstRoot.current = root;
    void refreshGitLab();
  }, [root]);
  return (
    <div className={styles.view}>
      <Lists />
    </div>
  );
}

function Lists() {
  const status = useGitLab((s) => s.status);
  const error = useGitLab((s) => s.error);
  const project = useGitLab((s) => s.project);
  const kind = useGitLab((s) => s.kind);
  const items = useGitLab((s) => s.items);
  const more = useGitLab((s) => s.more);
  const searched = useGitLab((s) => s.search.trim() !== "" || s.filter[s.kind] !== "all");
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
              {status === "ready" && (
                <span className={styles.count}>
                  {items[k].length}
                  {more[k] ? "+" : ""}
                </span>
              )}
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
      {status === "ready" && <Search kind={kind} />}
      {status === "loading" && <p className={styles.note}>{tx("Loading…")}</p>}
      {status === "noRemote" && <p className={styles.note}>{tx("This project has no GitLab remote.")}</p>}
      {status === "noGlab" && <SetUp host={project?.host ?? "gitlab.example.com"} />}
      {status === "error" && (
        <div className={styles.note}>
          <p className={styles.error}>{error}</p>
          <p>{tx`Sign in with glab auth login --hostname ${project?.host ?? ""}, then refresh.`}</p>
        </div>
      )}
      {status === "ready" && <List kind={kind} searched={searched} />}
    </>
  );
}

/** The search box (asked to the instance once the typing pauses) and the quick filters. */
function Search({ kind }: { kind: GLKind }) {
  const search = useGitLab((s) => s.search);
  const filter = useGitLab((s) => s.filter[kind]);
  return (
    <div className={styles.searchArea}>
      <label className={styles.search}>
        <Icon name="search" size={14} />
        <input
          type="search"
          value={search}
          placeholder={kind === "mr" ? tx("Search merge requests") : tx("Search issues")}
          aria-label={kind === "mr" ? tx("Search merge requests") : tx("Search issues")}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") setSearch(search, 0);
            else if (e.key === "Escape" && search) {
              e.stopPropagation();
              setSearch("", 0);
            }
          }}
        />
      </label>
      <div className={styles.filters} role="radiogroup" aria-label={tx("Show")}>
        {FILTERS[kind].map((f) => (
          <button
            key={f}
            type="button"
            role="radio"
            aria-checked={filter === f}
            className={styles.filter}
            onClick={() => setFilter(kind, f)}
          >
            {FILTER_LABEL[f]()}
          </button>
        ))}
      </div>
    </div>
  );
}

function List({ kind, searched }: { kind: GLKind; searched: boolean }) {
  const list = useGitLab((s) => s.items[kind]);
  const more = useGitLab((s) => s.more[kind]);
  const loading = useGitLab((s) => s.listLoading[kind]);
  const error = useGitLab((s) => s.listError[kind]);
  const now = useNow();
  return (
    <div className={styles.listArea} aria-busy={loading || undefined}>
      {error && (
        <div className={styles.note}>
          <p className={styles.error}>{error}</p>
          <button type="button" className={styles.more} onClick={() => void loadList(kind)}>
            {tx("Retry")}
          </button>
        </div>
      )}
      {list.length === 0 ? (
        !error && (
          <p className={styles.note}>
            {loading
              ? tx("Loading…")
              : searched
                ? kind === "mr"
                  ? tx("No merge request matches")
                  : tx("No issue matches")
                : kind === "mr"
                  ? tx("No open merge request")
                  : tx("No open issue")}
          </p>
        )
      ) : (
        <ul className={styles.list} data-loading={loading || undefined}>
          {list.map((item) => (
            <Row key={item.iid} kind={kind} item={item} now={now} />
          ))}
          {more && (
            <li className={styles.moreRow}>
              <button type="button" className={styles.more} disabled={loading} onClick={() => void loadMore(kind)}>
                {loading ? tx("Loading…") : tx("Load more")}
              </button>
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** One row; unchanged rows don't render again when a page is added. */
const Row = memo(function Row({ kind, item, now }: { kind: GLKind; item: GLItem; now: number }) {
  return (
    <li className={styles.item}>
      <button type="button" className={styles.row} onClick={() => void openItemPage(kind, item.iid, item.title)}>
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
  );
});

function SetUp({ host }: { host: string }) {
  return (
    <div className={styles.note}>
      <p>{tx("PromenADE talks to GitLab through glab, the GitLab CLI. Install it, then sign in:")}</p>
      <code className={styles.command}>{`glab auth login --hostname ${host}`}</code>
    </div>
  );
}
