/**
 * PromenADE: the product's name wherever upstream UI text says "OpenIDEA". The i18n layer passes
 * every text it returns through {@link brand}, so upstream strings and their translations stay
 * untouched and rebases don't conflict. Names that are identifiers rather than the product's
 * name (the `X-OpenIDEA-Project` header, `OpenIDEA.app`) are left as they are.
 *
 * Upstream tests assert upstream's text, so branding is off under Vitest unless a test turns
 * it on, and in a vanilla build (`VITE_PROMENADE_VANILLA=1`, upstream's e2e suite).
 */
export const PRODUCT_NAME = "PromenADE";

// No lookbehind: the regex must run on WebKit (webkitCompatibility.test.ts).
const UPSTREAM_NAME = /(^|[^\w-])OpenIDEA(?![\w-]|\.app)/g;

let enabled = import.meta.env.MODE !== "test" && import.meta.env.VITE_PROMENADE_VANILLA !== "1";

/** Turns branding on or off; for tests. */
export function setBranding(on: boolean): void {
  enabled = on;
}

/** `text` with the upstream product name replaced by PromenADE's. */
export function rebrand(text: string): string {
  return text.includes("OpenIDEA") ? text.replace(UPSTREAM_NAME, `$1${PRODUCT_NAME}`) : text;
}

/** {@link rebrand} while branding is on. */
export function brand(text: string): string {
  return enabled ? rebrand(text) : text;
}
