/**
 * The unchanged code of a reviewed file, folded as GitLab and GitHub fold it: when the review
 * first marks a file, the lines further than `CONTEXT_LINES` from every change collapse into a
 * bar that expands on click. Only a view decoration: the text stays whole and editable. A fold
 * the user reaches (caret, search, an edit inside it) opens; nothing folds again until the
 * review stops, so the user's choice holds.
 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  GutterMarker,
  WidgetType,
  gutterWidgetClass,
  type DecorationSet,
} from "@codemirror/view";
import { tx } from "@/platform/i18n";
import { iconNode } from "@/ui/iconNode";

/** Unchanged lines kept around each change. */
export const CONTEXT_LINES = 10;
/** Fewer unchanged lines than this stay shown: a bar would not save room. */
export const MIN_FOLDED = 4;

/** 1-based line ranges (inclusive) of `lineCount` lines further than `context` from every changed line. */
export function unchangedRanges(
  changed: readonly number[],
  lineCount: number,
  context = CONTEXT_LINES,
  minimum = MIN_FOLDED,
): Array<[number, number]> {
  if (!changed.length || lineCount < 1) return [];
  const sorted = [...new Set(changed)].filter((n) => n >= 1 && n <= lineCount).sort((a, b) => a - b);
  if (!sorted.length) return [];
  const out: Array<[number, number]> = [];
  const keep = (from: number, to: number) => {
    if (to - from + 1 >= minimum) out.push([from, to]);
  };
  keep(1, sorted[0]! - context - 1);
  for (let i = 1; i < sorted.length; i++) keep(sorted[i - 1]! + context + 1, sorted[i]! - context - 1);
  keep(sorted[sorted.length - 1]! + context + 1, lineCount);
  return out;
}

class FoldBar extends WidgetType {
  constructor(readonly lines: number) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return other instanceof FoldBar && other.lines === this.lines;
  }
  override toDOM(view: EditorView): HTMLElement {
    const bar = document.createElement("div");
    bar.className = "ade-review-fold";
    const expand = document.createElement("button");
    expand.type = "button";
    expand.className = "ade-review-fold-expand";
    expand.title = tx("Expand unchanged lines");
    expand.setAttribute("aria-expanded", "false");
    const label = document.createElement("span");
    label.className = "ade-review-fold-label";
    const count = this.lines;
    label.textContent = tx`${count} unchanged lines`;
    expand.append(iconNode("expand-all", 14), label);
    const all = document.createElement("button");
    all.type = "button";
    all.className = "ade-review-fold-all";
    all.textContent = tx("Expand All");
    all.title = tx("Expand all unchanged lines");
    for (const b of [expand, all]) b.addEventListener("mousedown", (e) => e.preventDefault());
    expand.addEventListener("click", () => {
      const pos = view.posAtDOM(bar);
      view.dispatch({ effects: unfoldAt.of(pos) });
    });
    all.addEventListener("click", () => {
      expandUnchanged(view);
    });
    bar.append(expand, all);
    return bar;
  }
  override ignoreEvent(): boolean {
    return true;
  }
  override get estimatedHeight(): number {
    return 27;
  }
}

/** Folds these 1-based line ranges, as the review first marks the file. */
export const foldLines = StateEffect.define<ReadonlyArray<readonly [number, number]>>();
/** Opens the fold at this position. */
const unfoldAt = StateEffect.define<number>();
/** Opens every fold; with `forget`, the next marks of the file fold it again (the review stopped). */
const unfoldAll = StateEffect.define<{ forget: boolean }>();

interface Folds {
  decorations: DecorationSet;
  /** The file was folded once in this review: it does not fold again. */
  done: boolean;
}

function foldDecorations(state: EditorState, ranges: ReadonlyArray<readonly [number, number]>): DecorationSet {
  const { doc } = state;
  const out: Range<Decoration>[] = [];
  for (const [first, last] of ranges) {
    if (first < 1 || last > doc.lines || first > last) continue;
    out.push(
      Decoration.replace({ widget: new FoldBar(last - first + 1), block: true }).range(
        doc.line(first).from,
        doc.line(last).to,
      ),
    );
  }
  return Decoration.set(out, true);
}

/** Drops the folds a selection reaches into. */
function openAtSelection(deco: DecorationSet, state: EditorState): DecorationSet {
  const heads = state.selection.ranges.map((r) => r.head);
  return deco.update({ filter: (from, to) => !heads.some((h) => h >= from && h <= to) });
}

export const foldsField = StateField.define<Folds>({
  create: () => ({ decorations: Decoration.none, done: false }),
  update(folds, tr) {
    let { decorations, done } = folds;
    if (tr.docChanged) {
      // An edit inside a fold opens it: the user is working there.
      decorations = decorations.update({ filter: (from, to) => !tr.changes.touchesRange(from, to) }).map(tr.changes);
    }
    for (const e of tr.effects) {
      if (e.is(foldLines)) {
        if (done) continue;
        decorations = foldDecorations(tr.state, e.value);
        done = true;
      } else if (e.is(unfoldAt)) {
        decorations = decorations.update({ filter: (from, to) => !(e.value >= from && e.value <= to) });
      } else if (e.is(unfoldAll)) {
        decorations = Decoration.none;
        if (e.value.forget) done = false;
      }
    }
    if (tr.selection && decorations.size) decorations = openAtSelection(decorations, tr.state);
    return decorations === folds.decorations && done === folds.done ? folds : { decorations, done };
  },
  provide: (f) => EditorView.decorations.from(f, (s) => s.decorations),
});

/** Whether the file was folded once in this review. */
export const foldedOnce = (state: EditorState) => state.field(foldsField, false)?.done ?? false;

/** The effect that opens every fold; `forget` when the review stopped marking the file. */
export const unfoldAllEffect = (forget: boolean) => unfoldAll.of({ forget });

/** Opens every fold of `view`; false when it had none. */
export function expandUnchanged(view: EditorView): boolean {
  const folds = view.state.field(foldsField, false);
  if (!folds?.decorations.size) return false;
  view.dispatch({ effects: unfoldAll.of({ forget: false }) });
  return true;
}

/** Whether `view` has folded unchanged code. */
export const hasUnchangedFolds = (state: EditorState) => (state.field(foldsField, false)?.decorations.size ?? 0) > 0;

const foldGutter = new (class extends GutterMarker {
  override elementClass = "ade-review-fold-gutter";
})();

export const foldUnchanged: Extension = [
  foldsField,
  gutterWidgetClass.of((_view, widget) => (widget instanceof FoldBar ? foldGutter : null)),
];
