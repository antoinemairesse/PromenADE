import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorView } from "@codemirror/view";
import type { EditorDocContext } from "@/editor/api";
import { RESCAN_DELAY, setTestMode, testModeExtension } from "./editor";

const TEXT = [
  "from shop.cart import Cart",
  "",
  "def test_total_sums_every_item():",
  "    cart = Cart()",
  "    cart.add('apple', 2)",
  "    assert cart.total({'apple': 3}) == 6",
  "",
  "def test_remove_drops_the_item():",
  '    """Removing an item empties the cart."""',
  "    cart = Cart()",
  "    assert cart.items == {}",
].join("\n");

const ctx = (path: string, large = false) =>
  ({ doc: 1, path, language: "python", uiMode: null, readOnly: false, large }) as EditorDocContext;
let view: EditorView;
const open = (path = "/r/tests/test_cart.py", large = false) => {
  view = new EditorView({ doc: TEXT, extensions: testModeExtension(ctx(path, large)), parent: document.body });
};
const summaries = () => [...view.dom.querySelectorAll(".ade-test-summary-text")].map((e) => e.textContent);
const shownLines = () => [...view.dom.querySelectorAll(".cm-line")].map((e) => e.textContent);

beforeEach(() => {
  localStorage.clear();
  setTestMode(true);
});
afterEach(() => {
  vi.useRealTimers();
  view?.destroy();
  document.body.replaceChildren();
  setTestMode(false);
});

describe("test mode in the editor", () => {
  it("shows each test body as what the test checks", () => {
    open();
    expect(summaries()).toEqual(["total sums every item", "Removing an item empties the cart."]);
    expect(shownLines()).not.toContain("    cart = Cart()");
    expect(shownLines()).toContain("def test_total_sums_every_item():");
    expect(view.dom.querySelector(".ade-test-summary-size")?.textContent).toBe("3 lines");
    // The text itself is unchanged.
    expect(view.state.doc.toString()).toBe(TEXT);
  });

  it("shows a test's code when its line is clicked", () => {
    open();
    view.dom.querySelector<HTMLElement>(".ade-test-summary")!.click();
    expect(summaries()).toEqual(["Removing an item empties the cart."]);
    expect(shownLines()).toContain("    cart.add('apple', 2)");
  });

  it("follows the mode as it is turned off and on", () => {
    open();
    view.dom.querySelector<HTMLElement>(".ade-test-summary")!.click();
    setTestMode(false);
    expect(summaries()).toEqual([]);
    setTestMode(true);
    expect(summaries()).toHaveLength(2);
    expect(localStorage.getItem("promenade.testMode")).toBe("on");
  });

  it("keeps the summaries up to date as the file is edited, once typing pauses", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    open();
    view.dispatch({
      changes: { from: TEXT.indexOf("test_total_sums"), to: TEXT.indexOf("_every_item"), insert: "test_sum" },
    });
    // Not read again on each keystroke: the folds follow the edit meanwhile.
    expect(summaries()[0]).toBe("total sums every item");
    expect(shownLines()).not.toContain("    cart = Cart()");
    vi.advanceTimersByTime(RESCAN_DELAY);
    expect(summaries()[0]).toBe("sum every item");
  });

  it("leaves files past the code insight limit alone", () => {
    open(undefined, true);
    expect(summaries()).toEqual([]);
  });

  it("leaves other files alone", () => {
    open("/r/shop/cart.py");
    expect(summaries()).toEqual([]);
  });
});
