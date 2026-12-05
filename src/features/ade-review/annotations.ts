/**
 * Notes an agent shows between the lines of code with its `annotate_code` MCP tool, as a
 * reviewer's explanations: a block above the lines they are about, which follows them as the
 * file is edited, until the agent clears them or the user dismisses one.
 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { create } from "zustand";
import type { EditorDocContext } from "@/editor/api";
import { tx } from "@/platform/i18n";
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

export const useAnnotations = create<{ items: Annotation[] }>(() => ({ items: [] }));

let seq = 0;

export function addAnnotation(a: Omit<Annotation, "id">): Annotation {
  const added = { ...a, id: `n${++seq}` };
  useAnnotations.setState((s) => ({ items: [...s.items, added] }));
  return added;
}

export const removeAnnotation = (id: string) =>
  useAnnotations.setState((s) => ({ items: s.items.filter((a) => a.id !== id) }));

/** Removes the notes of `path`, or all; returns how many. */
export function clearAnnotations(path?: string | null): number {
  const before = useAnnotations.getState().items;
  const items = path ? before.filter((a) => !samePath(a.path, path)) : [];
  useAnnotations.setState({ items });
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
export const resetAnnotations = () => useAnnotations.setState({ items: [] });

const kindLabel = (kind: AnnotationKind) =>
  kind === "risk" ? tx("Risk") : kind === "question" ? tx("Question") : tx("Explanation");

class AnnotationBlock extends WidgetType {
  constructor(readonly annotation: Annotation) {
    super();
  }
  override eq(other: WidgetType): boolean {
    const a = this.annotation;
    const b = other instanceof AnnotationBlock ? other.annotation : null;
    return (
      !!b && b.id === a.id && b.text === a.text && b.kind === a.kind && b.line === a.line && b.endLine === a.endLine
    );
  }
  override toDOM(): HTMLElement {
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
    const text = document.createElement("div");
    text.className = "ade-annotation-text";
    text.textContent = annotation.text;
    block.append(head, text);
    return block;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** The notes of `annotations` in `state`, each above its first line (the last one past the end). */
export function annotationDecorations(state: EditorState, annotations: readonly Annotation[]): DecorationSet {
  const count = state.doc.lines;
  const ranges: Range<Decoration>[] = annotations.map((a) => {
    const line = state.doc.line(Math.min(Math.max(a.line, 1), count));
    return Decoration.widget({ widget: new AnnotationBlock(a), block: true, side: -1 }).range(line.from);
  });
  return Decoration.set(ranges, true);
}

const setAnnotations = StateEffect.define<Annotation[]>();

const annotationsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) if (e.is(setAnnotations)) deco = annotationDecorations(tr.state, e.value);
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

function sync(path: string) {
  return ViewPlugin.define((view) => {
    let shown: Annotation[] = [];
    const refresh = () => {
      const mine = annotationsOf(path);
      if (mine.length === shown.length && mine.every((a, i) => a === shown[i])) return;
      shown = mine;
      view.dispatch({ effects: setAnnotations.of(mine) });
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
  return [annotationsField, sync(ctx.path)];
}
