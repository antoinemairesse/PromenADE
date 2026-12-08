/**
 * Notes an agent leaves on the code with its `annotate_code` MCP tool, as a reviewer's
 * explanations in Markdown. Folded by default: an icon in the gutter at the note's first line;
 * the icon, or a click on the lines the note is about, opens it under those lines (so the code
 * clicked does not move) and closes it again. Notes follow their code as the file is edited,
 * until the agent clears them or the user dismisses one.
 */
import { RangeSet, StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, GutterMarker, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { create } from "zustand";
import { iconAreaSource, type EditorDocContext } from "@/editor/api";
import { languageForPath, loadMarkdown, renderMarkup } from "@/editor/lsp/markdown";
import { tx } from "@/platform/i18n";
import { gutterIconMarkup } from "@/ui/icons";
import { samePath } from "./model";

export const ANNOTATION_KINDS = ["note", "risk", "question"] as const;
export type AnnotationKind = (typeof ANNOTATION_KINDS)[number];

export interface Annotation {
  id: string;
  /** Absolute path, as the window names files. */
  path: string;
  /** 1-based lines the note is about. */
  line: number;
  endLine: number;
  text: string;
  kind: AnnotationKind;
}

/** The notes, and the ids of those open in the editor (the others show as a gutter icon). */
export const useAnnotations = create<{ items: Annotation[]; open: readonly string[] }>(() => ({ items: [], open: [] }));

let seq = 0;

export function addAnnotation(a: Omit<Annotation, "id">): Annotation {
  const added = { ...a, id: `n${++seq}` };
  // Ready by the time the reviewer opens the note.
  void loadMarkdown().catch(() => {});
  useAnnotations.setState((s) => ({ items: [...s.items, added] }));
  return added;
}

export const removeAnnotation = (id: string) =>
  useAnnotations.setState((s) => ({ items: s.items.filter((a) => a.id !== id), open: s.open.filter((o) => o !== id) }));

export const isAnnotationOpen = (id: string) => useAnnotations.getState().open.includes(id);

/** Opens the notes of `ids`, or closes them when they are all open already. */
export function toggleAnnotations(ids: readonly string[]): void {
  if (!ids.length) return;
  useAnnotations.setState((s) => {
    const rest = s.open.filter((o) => !ids.includes(o));
    return { open: ids.every((id) => s.open.includes(id)) ? rest : [...rest, ...ids] };
  });
}

/** The notes of `path` about `line` (1-based). */
export const annotationsAt = (path: string, line: number) =>
  annotationsOf(path).filter((a) => a.line <= line && line <= a.endLine);

/** Opens or closes the notes of `path` about `line`; false when there are none. */
export function toggleAnnotationsAt(path: string, line: number): boolean {
  const ids = annotationsAt(path, line).map((a) => a.id);
  toggleAnnotations(ids);
  return ids.length > 0;
}

/** Removes the notes of `path`, or all; returns how many. */
export function clearAnnotations(path?: string | null): number {
  const before = useAnnotations.getState().items;
  const items = path ? before.filter((a) => !samePath(a.path, path)) : [];
  useAnnotations.setState((s) => ({ items, open: s.open.filter((id) => items.some((a) => a.id === id)) }));
  return before.length - items.length;
}

export const annotationsOf = (path: string, items = useAnnotations.getState().items) =>
  items.filter((a) => samePath(a.path, path));

function moveAnnotations(lines: ReadonlyMap<string, readonly [number, number]>): void {
  useAnnotations.setState((s) => ({
    items: s.items.map((a) => {
      const at = lines.get(a.id);
      return at && (at[0] !== a.line || at[1] !== a.endLine) ? { ...a, line: at[0], endLine: at[1] } : a;
    }),
  }));
}

/** For tests. */
export const resetAnnotations = () => useAnnotations.setState({ items: [], open: [] });

const kindLabel = (kind: AnnotationKind) =>
  kind === "risk" ? tx("Risk") : kind === "question" ? tx("Question") : tx("Explanation");

class AnnotationBlock extends WidgetType {
  constructor(
    readonly annotation: Annotation,
    readonly language: string | null,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    const a = this.annotation;
    const b = other instanceof AnnotationBlock ? other.annotation : null;
    return (
      !!b && b.id === a.id && b.text === a.text && b.kind === a.kind && b.line === a.line && b.endLine === a.endLine
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const { annotation } = this;
    const block = document.createElement("div");
    block.className = "ade-annotation";
    block.dataset.kind = annotation.kind;
    block.setAttribute("role", "note");
    const head = document.createElement("div");
    head.className = "ade-annotation-head";
    const label = document.createElement("span");
    label.className = "ade-annotation-kind";
    label.textContent = kindLabel(annotation.kind);
    const lines = document.createElement("span");
    lines.className = "ade-annotation-lines";
    lines.textContent =
      annotation.line === annotation.endLine
        ? tx`Line ${annotation.line}`
        : tx`Lines ${annotation.line}–${annotation.endLine}`;
    const dismiss = document.createElement("button");
    dismiss.type = "button";
    dismiss.className = "ade-annotation-dismiss";
    dismiss.textContent = "×";
    dismiss.title = tx("Dismiss");
    dismiss.setAttribute("aria-label", tx("Dismiss"));
    dismiss.addEventListener("mousedown", (e) => e.preventDefault());
    dismiss.addEventListener("click", () => removeAnnotation(annotation.id));
    head.append(label, lines, dismiss);
    const text = renderMarkup({ kind: "markdown", value: annotation.text }, this.language);
    text.classList.add("ade-annotation-text");
    // Rendered again once the Markdown parser has loaded: the editor must measure the new height.
    void loadMarkdown()
      .then(() => view.requestMeasure())
      .catch(() => {});
    // The editor does not measure a block widget's margins: the room around the card is padding.
    const card = document.createElement("div");
    card.className = "ade-annotation-card";
    card.append(head, text);
    block.append(card);
    return block;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

const kindTitle = (kind: AnnotationKind) =>
  kind === "risk" ? tx("Show Risk") : kind === "question" ? tx("Show Question") : tx("Show Explanation");

/** The gutter icon of a note at its first line: opens and closes it. */
class AnnotationMarker extends GutterMarker {
  constructor(
    readonly id: string,
    readonly kind: AnnotationKind,
    readonly open: boolean,
  ) {
    super();
  }
  override eq(other: GutterMarker): boolean {
    return (
      other instanceof AnnotationMarker && other.id === this.id && other.kind === this.kind && other.open === this.open
    );
  }
  override toDOM(): Node {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.className = "ade-annotation-toggle";
    button.dataset.kind = this.kind;
    button.dataset.note = this.id;
    const label = this.open ? tx("Hide Note") : kindTitle(this.kind);
    button.title = label;
    button.setAttribute("aria-label", label);
    button.setAttribute("aria-pressed", String(this.open));
    button.innerHTML = gutterIconMarkup("review-comment") ?? "";
    return button;
  }
}

interface Shown {
  decorations: DecorationSet;
  markers: RangeSet<GutterMarker>;
}

const lineOf = (state: EditorState, n: number) => state.doc.line(Math.min(Math.max(n, 1), state.doc.lines));

/**
 * The notes of `annotations` in `state`: an icon at each one's first line, and the open ones
 * as a block under their last line.
 */
export function annotationDecorations(
  state: EditorState,
  annotations: readonly Annotation[],
  open: readonly string[] = [],
  language: string | null = null,
): Shown {
  const blocks: Range<Decoration>[] = [];
  const icons: Range<GutterMarker>[] = [];
  for (const a of annotations) {
    const isOpen = open.includes(a.id);
    icons.push(new AnnotationMarker(a.id, a.kind, isOpen).range(lineOf(state, a.line).from));
    if (isOpen) {
      const widget = new AnnotationBlock(a, language);
      blocks.push(Decoration.widget({ widget, block: true, side: 1 }).range(lineOf(state, a.endLine).to));
    }
  }
  return { decorations: Decoration.set(blocks, true), markers: RangeSet.of(icons, true) };
}

const setAnnotations = StateEffect.define<Shown>();

const annotationsField = StateField.define<Shown>({
  create: () => ({ decorations: Decoration.none, markers: RangeSet.empty }),
  update(shown, tr) {
    for (const e of tr.effects) if (e.is(setAnnotations)) return e.value;
    if (!tr.docChanged) return shown;
    return { decorations: shown.decorations.map(tr.changes), markers: shown.markers.map(tr.changes) };
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.decorations),
});

const annotationIcons = iconAreaSource.of({
  order: 95,
  markers: (view) => view.state.field(annotationsField, false)?.markers ?? RangeSet.empty,
  mousedown(_view, _block, event) {
    const button = event.target instanceof Element ? event.target.closest<HTMLElement>(".ade-annotation-toggle") : null;
    if (event.button !== 0 || !button?.dataset.note) return false;
    event.preventDefault();
    toggleAnnotations([button.dataset.note]);
    return true;
  },
});

/** A plain click on the lines of notes (not a selection, a double click or a modified click) opens or closes them. */
function clickToToggle(path: string): Extension {
  return EditorView.domEventHandlers({
    click(event, view) {
      if (event.button !== 0 || event.detail > 1 || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey)
        return false;
      if (!view.state.selection.main.empty) return false;
      if (!(event.target instanceof Element) || !event.target.closest(".cm-line")) return false;
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      if (pos === null) return false;
      toggleAnnotationsAt(path, view.state.doc.lineAt(pos).number);
      return false;
    },
  });
}

function sync(path: string) {
  const language = languageForPath(path);
  return ViewPlugin.define((view) => {
    let shown: Annotation[] = [];
    let open: readonly string[] = [];
    const refresh = () => {
      const mine = annotationsOf(path);
      const mineOpen = useAnnotations.getState().open.filter((id) => mine.some((a) => a.id === id));
      if (
        mine.length === shown.length &&
        mine.every((a, i) => a === shown[i]) &&
        mineOpen.length === open.length &&
        mineOpen.every((id) => open.includes(id))
      )
        return;
      shown = mine;
      open = mineOpen;
      view.dispatch({ effects: setAnnotations.of(annotationDecorations(view.state, mine, mineOpen, language)) });
    };
    // Effects cannot be dispatched while the view is being built.
    queueMicrotask(refresh);
    const unsubscribe = useAnnotations.subscribe(refresh);
    return {
      update(u) {
        if (!u.docChanged || !shown.length) return;
        // Follow the annotated code as the file is edited.
        const old = u.startState.doc;
        const moved = new Map<string, readonly [number, number]>();
        for (const a of shown) {
          if (a.line > old.lines) continue;
          const from = u.changes.mapPos(old.line(a.line).from, 1);
          const to = u.changes.mapPos(old.line(Math.min(a.endLine, old.lines)).to, -1);
          const lines = [u.state.doc.lineAt(from).number, u.state.doc.lineAt(Math.max(from, to)).number] as const;
          if (lines[0] !== a.line || lines[1] !== a.endLine) moved.set(a.id, lines);
        }
        if (moved.size) queueMicrotask(() => moveAnnotations(moved));
      },
      destroy: unsubscribe,
    };
  });
}

export function annotationEditorExtension(ctx: EditorDocContext): Extension {
  if (ctx.virtual) return [];
  return [annotationsField, annotationIcons, clickToToggle(ctx.path), sync(ctx.path)];
}
