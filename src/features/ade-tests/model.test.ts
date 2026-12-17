import { describe, expect, it } from "vitest";
import { findTests, humanize, isTestFile } from "./model";

describe("isTestFile", () => {
  it("knows pytest, JUnit and Jest / Vitest files", () => {
    for (const path of [
      "/r/tests/test_auth.py",
      "/r/app/auth_test.py",
      "/r/shop/orders/tests.py",
      "/r/shop/orders/tests_views.py",
      "C:\\r\\tests\\conftest.py",
      "/r/src/test/java/shop/CartTest.java",
      "/r/src/test/kotlin/CartIT.kt",
      "/r/src/cart.test.ts",
      "/r/src/cart.spec.jsx",
    ])
      expect(isTestFile(path), path).toBe(true);
    for (const path of [
      "/r/shop/auth.py",
      "/r/shop/contests.py",
      "/r/src/Cart.java",
      "/r/src/cart.ts",
      "/r/testing.md",
    ])
      expect(isTestFile(path), path).toBe(false);
  });

  it("only looks at the project's own folders inside it", () => {
    expect(isTestFile("/home/me/test/shop/app/models.py")).toBe(true);
    expect(isTestFile("/home/me/test/shop/app/models.py", "/home/me/test/shop")).toBe(false);
    expect(isTestFile("/home/me/test/shop/app/tests/test_models.py", "/home/me/test/shop/")).toBe(true);
    expect(isTestFile("C:\\me\\test\\shop\\app\\models.py", "C:\\me\\test\\shop")).toBe(false);
  });
});

describe("Django tests", () => {
  it("finds the test methods of an app's tests.py, with their docstrings", () => {
    const text = [
      "class OrderTests(TestCase):",
      "    def setUp(self):",
      "        self.order = Order.objects.create()",
      "",
      "    def test_creates_an_order(self):",
      '        """An order starts without lines."""',
      "        self.assertEqual(self.order.lines.count(), 0)",
    ].join("\n");
    expect(findTests("/r/shop/orders/tests.py", text).map((t) => t.summary)).toEqual([
      "An order starts without lines.",
    ]);
  });
});

describe("humanize", () => {
  it("turns a test name into words", () => {
    expect(humanize("test_five_failures_lock_the_account")).toBe("five failures lock the account");
    expect(humanize("shouldLockAfterFiveFailures")).toBe("should lock after five failures");
    expect(humanize("testTotal2Items")).toBe("total2 items");
    expect(humanize("test")).toBe("test");
  });
});

describe("findTests", () => {
  it("finds pytest tests, with their docstring or name", () => {
    const text = [
      "import pytest",
      "",
      "def test_total_sums_every_item():",
      '    """The total adds every item times its price."""',
      "    cart = Cart()",
      "",
      "    assert cart.total() == 11",
      "",
      "class TestCart:",
      "    async def test_remove(",
      "        self,",
      "    ):",
      "        cart.remove('a')",
      "        assert cart.items == {}",
      "",
      "def helper():",
      "    return 1",
      "def test_one_liner(): assert True",
    ].join("\n");
    expect(findTests("/r/tests/test_cart.py", text)).toEqual([
      { summary: "The total adds every item times its price.", header: 3, bodyFrom: 4, bodyTo: 7 },
      { summary: "remove", header: 10, bodyFrom: 13, bodyTo: 14 },
    ]);
  });

  it("finds JUnit tests, with their display name or method name", () => {
    const text = [
      "class CartTest {",
      "    @Test",
      '    @DisplayName("Total adds every item")',
      "    void total() {",
      '        var s = "{";',
      "        assertEquals(11, cart.total());",
      "    }",
      "",
      "    @ParameterizedTest",
      "    @ValueSource(ints = {1, 2})",
      "    void removesTheItem(int n)",
      "    {",
      "        cart.remove(n);",
      "        assertTrue(cart.isEmpty());",
      "    }",
      "}",
    ].join("\n");
    expect(findTests("/r/src/test/java/CartTest.java", text)).toEqual([
      { summary: "Total adds every item", header: 4, bodyFrom: 5, bodyTo: 6 },
      { summary: "removes the item", header: 11, bodyFrom: 13, bodyTo: 14 },
    ]);
  });

  it("finds Jest / Vitest tests by their title", () => {
    const text = [
      'describe("cart", () => {',
      '  it("sums every item", () => {',
      "    const cart = new Cart();",
      "    expect(cart.total()).toBe(11);",
      "  });",
      "",
      "  test.each([1, 2])('removes %i', async (n) => {",
      "    cart.remove(n);",
      "    expect(cart.items).toEqual({});",
      "  });",
      '  it("is short", () => expect(1).toBe(1));',
      "});",
    ].join("\n");
    expect(findTests("/r/src/cart.test.ts", text)).toEqual([
      { summary: "sums every item", header: 2, bodyFrom: 3, bodyTo: 4 },
      { summary: "removes %i", header: 7, bodyFrom: 8, bodyTo: 9 },
    ]);
  });

  it("finds nothing outside test files", () => {
    expect(findTests("/r/shop/auth.py", "def test_x():\n    assert True\n")).toEqual([]);
  });
});
