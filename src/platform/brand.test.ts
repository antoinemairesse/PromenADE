import { afterEach, describe, expect, it } from "vitest";
import { brand, PRODUCT_NAME, rebrand, setBranding } from "./brand";
import { t, tx, txTemplate } from "./i18n";

afterEach(() => setBranding(false));

describe("rebrand", () => {
  it("names the product PromenADE wherever upstream text names it", () => {
    expect(PRODUCT_NAME).toBe("PromenADE");
    expect(rebrand("Welcome to OpenIDEA")).toBe("Welcome to PromenADE");
    expect(rebrand("OpenIDEA's built-in IDE MCP server")).toBe("PromenADE's built-in IDE MCP server");
    expect(rebrand("Keep running when OpenIDEA is closed. Restart OpenIDEA.")).toBe(
      "Keep running when PromenADE is closed. Restart PromenADE.",
    );
    expect(rebrand("(OpenIDEA)")).toBe("(PromenADE)");
  });

  it("leaves identifiers and unrelated text alone", () => {
    expect(rebrand("the X-OpenIDEA-Project header")).toBe("the X-OpenIDEA-Project header");
    expect(rebrand("/Applications/OpenIDEA.app")).toBe("/Applications/OpenIDEA.app");
    expect(rebrand("openidea-server")).toBe("openidea-server");
    expect(rebrand("No product name here")).toBe("No product name here");
  });

  it("is off under Vitest until a test turns it on", () => {
    expect(brand("About OpenIDEA")).toBe("About OpenIDEA");
    setBranding(true);
    expect(brand("About OpenIDEA")).toBe("About PromenADE");
  });
});

describe("i18n output", () => {
  it("is branded for source text, templates and keyed messages", () => {
    setBranding(true);
    expect(tx("Welcome to OpenIDEA")).toBe("Welcome to PromenADE");
    const n = 3;
    expect(tx`Not available in OpenIDEA (${n}): a, b, c.`).toBe("Not available in PromenADE (3): a, b, c.");
    expect(txTemplate("Update OpenIDEA to install it.")).toBe("Update PromenADE to install it.");
    expect(t("menu.app.about")).toBe("About PromenADE");
  });
});
