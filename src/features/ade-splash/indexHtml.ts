/**
 * PromenADE's start-up splash in index.html. index.html keeps upstream's splash content (logo and
 * wordmark) between `<!-- promenade:splash -->` markers, so upstream merges apply as they are;
 * vite.config.ts runs this on the page before Vite processes it. PromenADE's build swaps in
 * `splash.html` and links `splash.css`; a vanilla build (upstream's e2e suite) keeps upstream's.
 * Runs in Node (the Vite config), not in the app.
 */
const REGION = /[ \t]*<!-- promenade:splash\b[^>]*-->[\s\S]*?<!-- \/promenade:splash -->[ \t]*\r?\n?/;
const STYLESHEET = "/src/features/ade-splash/splash.css";

/** `html` (index.html) with PromenADE's splash `fragment` (splash.html), or upstream's when `vanilla`. */
export function promenadeIndexHtml(html: string, fragment: string, vanilla: boolean): string {
  const region = REGION.exec(html);
  if (!region) throw new Error("index.html: the <!-- promenade:splash --> markers around #splash's logo are missing");
  const indent = /^[ \t]*/.exec(region[0])![0];
  const inner = region[0]
    .replace(/^[ \t]*<!--[^>]*-->\r?\n?/, "")
    .replace(/[ \t]*<!-- \/promenade:splash -->[ \t]*\r?\n?$/, "");
  if (vanilla) return html.replace(region[0], () => inner);
  const content = fragment
    .replace(/<!--[\s\S]*?-->\s*/g, "")
    .trim()
    .split(/\r?\n/)
    .map((line) => indent + line)
    .join("\n");
  // After upstream's public/splash.css, which it builds on.
  const link = `<link rel="stylesheet" href="${STYLESHEET}" />`;
  const withSplash = html.replace(region[0], () => `${content}\n`);
  const at = withSplash.indexOf("</head>");
  if (at < 0) throw new Error("index.html: no </head>");
  return `${withSplash.slice(0, at)}  ${link}\n  ${withSplash.slice(at)}`;
}
