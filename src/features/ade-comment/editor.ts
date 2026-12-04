/**
 * Comments on code in the real editor, as in a merge request: selecting code shows a Comment
 * button above it, which opens a field to write the comment. Comments are kept as drafts and
 * shown under the code they are about, where they can be edited or deleted; a bar under the
 * editor sends them all to the agent at once.
 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  showPanel,
  showTooltip,
  type DecorationSet,
  type Panel,
  type Tooltip,
} from "@codemirror/view";
import type { EditorDocContext } from "@/editor/api";
import { useAgents } from "@/features/agents/store";
import { tx } from "@/platform/i18n";
import { addDraft, deleteDraft, editDraft, moveDrafts, sendDrafts, updateDraft, useDrafts } from "./drafts";
import { sessionFor, type Draft } from "./model";

/** The lines a comment on `state`'s selection is about: the selected ones, else the caret's. */
export function selectedLines(state: EditorState): { from: number; to: number; code: string } {
  const sel = state.selection.main;
  // A selection ending at a line start does not include that line.
  const end = sel.to > sel.from && state.doc.lineAt(sel.to).from === sel.to ? sel.to - 1 : sel.to;
  const first = state.doc.lineAt(sel.from);
  const last = state.doc.lineAt(end);
  return { from: first.number, to: last.number, code: state.sliceDoc(first.from, last.to) };
}

const linesLabel = (from: number, to: number) => (from === to ? tx`Line ${from}` : tx`Lines ${from}–${to}`);

function button(label: string, className: string, onClick: () => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = `ade-comment-button ${className}`;
  b.textContent = label;
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** A field to write a comment: Ctrl/Cmd+Enter submits, Escape cancels. */
export function commentForm(options: {
  initial?: string;
  submitLabel: string;
  onSubmit: (text: string) => void;
  onCancel: () => void;
}): HTMLElement {
  const form = document.createElement("div");
  form.className = "ade-comment-form";
  const field = document.createElement("textarea");
  field.className = "ade-comment-field";
  field.rows = 3;
  field.value = options.initial ?? "";
  field.placeholder = tx("What should the agent change here?");
  field.setAttribute("aria-label", tx("Comment"));
  const submit = () => {
    const text = field.value.trim();
    if (text) options.onSubmit(text);
  };
  // Keys typed here belong to the field, not to the editor or the IDE's shortcuts.
  field.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      submit();
    } else if (e.key === "Escape") {
      e.preventDefault();
      options.onCancel();
    }
  });
  const actions = document.createElement("div");
  actions.className = "ade-comment-actions";
  const hint = document.createElement("span");
  hint.className = "ade-comment-hint";
  hint.textContent = tx("Ctrl+Enter to save");
  actions.append(
    hint,
    button(tx("Cancel"), "", options.onCancel),
    button(options.submitLabel, "ade-comment-primary", submit),
  );
  form.append(field, actions);
  requestAnimationFrame(() => {
    field.focus();
    field.setSelectionRange(field.value.length, field.value.length);
  });
  return form;
}

// ── Composer: the Comment button and field above the selection ────────────

type ComposerMode = "button" | "form" | null;
/** Shows the composer (`button` only when code is selected), or hides it until the selection changes. */
const setComposer = StateEffect.define<ComposerMode>();

function composerField(path: string, enabled: () => boolean) {
  const tooltip = (state: EditorState, mode: ComposerMode): Tooltip | null => {
    if (!mode || !enabled()) return null;
    const sel = state.selection.main;
    if (mode === "button" && sel.empty) return null;
    return {
      pos: state.doc.lineAt(sel.from).from,
      above: true,
      strictSide: false,
      arrow: false,
      create: (view) => ({ dom: mode === "form" ? composerForm(view, path) : composerButton(view) }),
    };
  };
  return StateField.define<{ mode: ComposerMode; tooltip: Tooltip | null }>({
    create: () => ({ mode: null, tooltip: null }),
    update(value, tr) {
      for (const e of tr.effects) if (e.is(setComposer)) return { mode: e.value, tooltip: tooltip(tr.state, e.value) };
      if (tr.docChanged && value.mode === "form") return value;
      if (!tr.selection && !tr.docChanged) return value;
      // While the mouse selects, nothing shows; the button comes when it is released.
      if (tr.isUserEvent("select.pointer")) return { mode: null, tooltip: null };
      const mode = tr.state.selection.main.empty ? null : "button";
      return { mode, tooltip: tooltip(tr.state, mode) };
    },
    provide: (f) => showTooltip.from(f, (v) => v.tooltip),
  });
}

function composerButton(view: EditorView): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "ade-comment-composer";
  dom.append(button(tx("Comment"), "ade-comment-primary", () => view.dispatch({ effects: setComposer.of("form") })));
  return dom;
}

function composerForm(view: EditorView, path: string): HTMLElement {
  const dom = document.createElement("div");
  dom.className = "ade-comment-composer ade-comment-composer-open";
  const close = () => {
    view.dispatch({ effects: setComposer.of(null), selection: { anchor: view.state.selection.main.head } });
    view.focus();
  };
  dom.append(
    commentForm({
      submitLabel: tx("Add Comment"),
      onSubmit: (text) => {
        addDraft({ path, ...selectedLines(view.state), text });
        close();
      },
      onCancel: close,
    }),
  );
  return dom;
}

/** Opens the comment field on the selection (or the caret line) of `view`. */
export const openComposer = (view: EditorView) => view.dispatch({ effects: setComposer.of("form") });

/** Shows the Comment button once the mouse has finished selecting. */
const pointerRelease = ViewPlugin.define((view) => {
  const onDown = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const onUp = () => {
      document.removeEventListener("mouseup", onUp, true);
      setTimeout(() => {
        if (!view.state.selection.main.empty) view.dispatch({ effects: setComposer.of("button") });
      });
    };
    document.addEventListener("mouseup", onUp, true);
  };
  view.contentDOM.addEventListener("mousedown", onDown);
  return { destroy: () => view.contentDOM.removeEventListener("mousedown", onDown) };
});

// ── The comments under their code ────────────────────────────────────────

class CommentCard extends WidgetType {
  constructor(
    readonly draft: Draft,
    readonly editing: boolean,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof CommentCard &&
      other.editing === this.editing &&
      other.draft.id === this.draft.id &&
      other.draft.text === this.draft.text &&
      other.draft.from === this.draft.from &&
      other.draft.to === this.draft.to
    );
  }
  override toDOM(): HTMLElement {
    const { draft } = this;
    const card = document.createElement("div");
    card.className = "ade-comment-card";
    card.setAttribute("role", "note");
    card.setAttribute("aria-label", `${tx("Comment")}: ${linesLabel(draft.from, draft.to)}`);
    const head = document.createElement("div");
    head.className = "ade-comment-head";
    const where = document.createElement("span");
    where.className = "ade-comment-where";
    where.textContent = linesLabel(draft.from, draft.to);
    head.append(where);
    if (this.editing) {
      card.append(
        head,
        commentForm({
          initial: draft.text,
          submitLabel: tx("Save"),
          onSubmit: (text) => updateDraft(draft.id, text),
          onCancel: () => editDraft(null),
        }),
      );
      return card;
    }
    head.append(
      button(tx("Edit"), "", () => editDraft(draft.id)),
      button(tx("Delete"), "ade-comment-danger", () => deleteDraft(draft.id)),
    );
    const text = document.createElement("div");
    text.className = "ade-comment-text";
    text.textContent = draft.text;
    text.addEventListener("dblclick", () => editDraft(draft.id));
    card.append(head, text);
    return card;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const setDrafts = StateEffect.define<{ drafts: Draft[]; editing: string | null }>();
const commentedLine = Decoration.line({ class: "ade-comment-line" });

/** The decorations of `drafts` in `state`: the commented lines marked, the comment under them. */
export function draftDecorations(state: EditorState, drafts: readonly Draft[], editing: string | null): DecorationSet {
  const count = state.doc.lines;
  const ranges: Range<Decoration>[] = [];
  for (const draft of drafts) {
    const from = Math.min(Math.max(draft.from, 1), count);
    const to = Math.min(Math.max(draft.to, from), count);
    for (let n = from; n <= to; n++) ranges.push(commentedLine.range(state.doc.line(n).from));
    const widget = new CommentCard(draft, editing === draft.id);
    ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(state.doc.line(to).to));
  }
  return Decoration.set(ranges, true);
}

const draftsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setDrafts)) deco = draftDecorations(tr.state, e.value.drafts, e.value.editing);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ── The bar that sends the comments ──────────────────────────────────────

const setBar = StateEffect.define<boolean>();

function sendBar(): Panel {
  const dom = document.createElement("div");
  dom.className = "ade-comment-bar";
  const label = document.createElement("span");
  label.className = "ade-comment-bar-label";
  const send = button(tx("Send to Agent"), "ade-comment-primary", () => void sendDrafts());
  dom.append(label, send);
  const render = () => {
    const { drafts, sending } = useDrafts.getState();
    label.textContent = drafts.length === 1 ? tx("1 comment not sent") : tx`${drafts.length} comments not sent`;
    send.disabled = sending;
  };
  render();
  const unsubscribe = useDrafts.subscribe(render);
  return { dom, top: false, destroy: unsubscribe };
}

const barField = StateField.define<boolean>({
  create: () => useDrafts.getState().drafts.length > 0,
  update(on, tr) {
    for (const e of tr.effects) if (e.is(setBar)) on = e.value;
    return on;
  },
  provide: (f) => showPanel.from(f, (on) => (on ? sendBar : null)),
});

// ── Keeping the editor and the drafts in step ─────────────────────────────

const draftsOf = (path: string) => useDrafts.getState().drafts.filter((d) => d.path === path);

function sync(path: string) {
  return ViewPlugin.define((view) => {
    let shown: Draft[] = [];
    let editing: string | null = null;
    let bar = view.state.field(barField);
    const refresh = () => {
      const state = useDrafts.getState();
      const mine = draftsOf(path);
      const effects: StateEffect<unknown>[] = [];
      const editingMine = mine.some((d) => d.id === state.editing) ? state.editing : null;
      if (mine.length !== shown.length || mine.some((d, i) => d !== shown[i]) || editingMine !== editing)
        effects.push(setDrafts.of({ drafts: mine, editing: editingMine }));
      shown = mine;
      editing = editingMine;
      const wantBar = state.drafts.length > 0;
      if (wantBar !== bar) effects.push(setBar.of(wantBar));
      bar = wantBar;
      if (effects.length) view.dispatch({ effects });
    };
    // Effects cannot be dispatched while the view is being built.
    queueMicrotask(refresh);
    const unsubscribe = useDrafts.subscribe(refresh);
    return {
      update(u) {
        if (!u.docChanged || !shown.length) return;
        // Follow the commented code as the file is edited.
        const old = u.startState.doc;
        const moved = new Map<string, readonly [number, number]>();
        for (const d of shown) {
          if (d.from > old.lines) continue;
          const from = u.changes.mapPos(old.line(d.from).from, 1);
          const to = u.changes.mapPos(old.line(Math.min(d.to, old.lines)).to, -1);
          const lines = [u.state.doc.lineAt(from).number, u.state.doc.lineAt(Math.max(from, to)).number] as const;
          if (lines[0] !== d.from || lines[1] !== d.to) moved.set(d.id, lines);
        }
        if (moved.size) queueMicrotask(() => moveDrafts(moved));
      },
      destroy: unsubscribe,
    };
  });
}

export function commentEditorExtension(ctx: EditorDocContext): Extension {
  if (ctx.virtual) return [];
  const path = ctx.path;
  const enabled = () => sessionFor(useAgents.getState().tasks.values(), path) !== null;
  return [composerField(path, enabled), pointerRelease, draftsField, barField, sync(path)];
}
