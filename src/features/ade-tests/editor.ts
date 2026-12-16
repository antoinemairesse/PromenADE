/**
 * Test mode in the editor: in a test file, each test's body is replaced by one line saying what
 * the test checks; clicking that line shows the body again. The text is unchanged: the bodies
 * are only hidden.
 */
import { StateEffect, StateField, type EditorState, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type DecorationSet } from "@codemirror/view";
import { create } from "zustand";
import type { EditorDocContext } from "@/editor/api";
import { tx } from "@/platform/i18n";
import { useProject } from "@/platform/project";
import { findTests, isTestFile, type FoundTest } from "./model";

const STORAGE_KEY = "promenade.testMode";

function savedOn(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === "on";
  } catch {
    return false;
  }
}

export const useTestMode = create<{ on: boolean }>(() => ({ on: savedOn() }));

export function setTestMode(on: boolean): void {
  useTestMode.setState({ on });
  try {
    localStorage.setItem(STORAGE_KEY, on ? "on" : "off");
  } catch {
    // Storage unavailable: the mode holds for this session.
  }
}

class TestSummary extends WidgetType {
  constructor(
    readonly test: FoundTest,
    readonly indent: string,
  ) {
    super();
  }
  override eq(other: WidgetType): boolean {
    return (
      other instanceof TestSummary &&
      other.indent === this.indent &&
      other.test.summary === this.test.summary &&
      other.test.header === this.test.header &&
      other.test.bodyTo - other.test.bodyFrom === this.test.bodyTo - this.test.bodyFrom
    );
  }
  override toDOM(view: EditorView): HTMLElement {
    const line = document.createElement("div");
    line.className = "ade-test-summary";
    line.style.paddingInlineStart = `${this.indent.length}ch`;
    line.setAttribute("role", "button");
    line.setAttribute("tabindex", "-1");
    line.title = tx("Show the test's code");
    const mark = document.createElement("span");
    mark.className = "ade-test-summary-mark";
    mark.textContent = "▸";
    const text = document.createElement("span");
    text.className = "ade-test-summary-text";
    text.textContent = this.test.summary;
    const size = document.createElement("span");
    size.className = "ade-test-summary-size";
    const count = this.test.bodyTo - this.test.bodyFrom + 1;
    size.textContent = count === 1 ? tx("1 line") : tx`${count} lines`;
    line.append(mark, text, size);
    line.addEventListener("mousedown", (e) => e.preventDefault());
    line.addEventListener("click", () => view.dispatch({ effects: expand.of(this.test.header) }));
    return line;
  }
  override ignoreEvent(): boolean {
    return true;
  }
}

/** Shows the body of the test whose header is on this line. */
const expand = StateEffect.define<number>();
/** Test mode turned on or off. */
const setOn = StateEffect.define<boolean>();
/** Finds the tests of the file again, once it has been left alone a moment. */
const rescan = StateEffect.define<null>();

/** How long the file must be left alone before its tests are found again. */
export const RESCAN_DELAY = 300;

interface Folds {
  on: boolean;
  /** Header line texts of the tests shown in full. */
  expanded: ReadonlySet<string>;
  deco: DecorationSet;
}

/** The decorations hiding the bodies of `tests` in `state`, but those `expanded`. */
export function testDecorations(
  state: EditorState,
  tests: readonly FoundTest[],
  expanded: ReadonlySet<string> = new Set(),
): DecorationSet {
  const { doc } = state;
  const ranges: Range<Decoration>[] = [];
  for (const test of tests) {
    if (test.bodyTo > doc.lines || expanded.has(doc.line(test.header).text)) continue;
    const first = doc.line(test.bodyFrom);
    const indent = first.text.match(/^\s*/)![0];
    const widget = new TestSummary(test, indent);
    ranges.push(Decoration.replace({ widget, block: true }).range(first.from, doc.line(test.bodyTo).to));
  }
  return Decoration.set(ranges, true);
}

function foldsField(path: string) {
  const build = (state: EditorState, on: boolean, expanded: ReadonlySet<string>): Folds => ({
    on,
    expanded,
    deco: on ? testDecorations(state, findTests(path, state.doc.toString()), expanded) : Decoration.none,
  });
  return StateField.define<Folds>({
    create: (state) => build(state, useTestMode.getState().on, new Set()),
    update(folds, tr) {
      let { on, expanded } = folds;
      let changed = false;
      for (const e of tr.effects) {
        if (e.is(setOn)) {
          on = e.value;
          // Turning the mode on folds every test again.
          expanded = new Set();
          changed = true;
        } else if (e.is(expand)) {
          if (e.value <= tr.state.doc.lines) expanded = new Set([...expanded, tr.state.doc.line(e.value).text]);
          changed = true;
        } else if (e.is(rescan)) {
          changed = true;
        }
      }
      if (changed && (on || folds.on)) return build(tr.state, on, expanded);
      // Reading the whole file on every keystroke costs too much in a long test file: the folds
      // follow the edit, and the tests are found again once typing pauses (`follow`).
      return tr.docChanged && folds.on ? { ...folds, deco: folds.deco.map(tr.changes) } : folds;
    },
    provide: (f) => EditorView.decorations.from(f, (folds) => folds.deco),
  });
}

/** Follows the mode as it is turned on and off, and the file's tests as it is edited. */
function follow(field: StateField<Folds>) {
  return ViewPlugin.define((view) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = useTestMode.subscribe((s, prev) => {
      if (s.on !== prev.on) view.dispatch({ effects: setOn.of(s.on) });
    });
    return {
      update(u) {
        if (!u.docChanged || !u.state.field(field).on) return;
        clearTimeout(timer);
        timer = setTimeout(() => view.dispatch({ effects: rescan.of(null) }), RESCAN_DELAY);
      },
      destroy() {
        clearTimeout(timer);
        unsubscribe();
      },
    };
  });
}

export function testModeExtension(ctx: EditorDocContext): Extension {
  // A file past the code insight limit is not read for its tests either.
  if (ctx.virtual || ctx.large || !isTestFile(ctx.path, useProject.getState().project?.root)) return [];
  const field = foldsField(ctx.path);
  return [field, follow(field)];
}
