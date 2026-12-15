import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_GRAPH } from "@/components/seo/json-ld";
import { SITE_DESCRIPTION, SITE_NAME, SITE_TITLE, siteUrl } from "@/lib/site";
import { TWITTER_BASE } from "@/lib/seo";

// rivaly.fun itself: the landing page. The app starts at /home.
//
// A route handler that answers with one finished HTML document, not a page
// inside the app's layout: the app's shell (navigation, wallet, sign-in kit)
// would be loaded for nothing by everyone who only came to find out what
// Rivaly is. Built once at deploy and served as a static file. The words are
// all in the HTML, so search engines and AI assistants read the whole page.
//
//   src/landing/landing.html   the markup
//   src/landing/landing.css    the styles (inlined: one less trip before anything shows)
//   public/landing/            the script, pictures, clips and fonts
export const dynamic = "force-static";

// Each path is written out in full so the build packs the file with the server
// code: a request that skips the ready-made page (one with Next's RSC header)
// runs this on the server, and used to fail because the files weren't there.
const readCss = () => readFileSync(join(process.cwd(), "src/landing/landing.css"), "utf8");
const readMarkup = () => readFileSync(join(process.cwd(), "src/landing/landing.html"), "utf8");
const readScript = () => readFileSync(join(process.cwd(), "public/landing/landing.js"), "utf8");

// The files the app's sign-in and wallet kit is built into (about 1.5 MB, its
// biggest download), read from the build so the landing page can fetch them
// into the browser's cache ahead of "Open app" (landing.js, "Open app, warmed").
// Not there in development, where nothing is warmed.
function appFiles(): string {
  try {
    const manifest = JSON.parse(readFileSync(join(process.cwd(), ".next/react-loadable-manifest.json"), "utf8")) as Record<string, { files?: string[] }>;
    const kit = Object.entries(manifest).find(([k]) => /dynamic-provider\.tsx -> \.\/dynamic-runtime$/.test(k));
    return (kit?.[1].files ?? []).filter((f) => /^static\/[\w./~-]+$/.test(f)).join(",");
  } catch {
    return "";
  }
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

export function GET() {
  const css = readCss();
  const body = readMarkup();
  const script = `/landing/landing.js?v=${createHash("sha256").update(readScript()).digest("hex").slice(0, 10)}`;
  const title = esc(SITE_TITLE);
  const description = esc(SITE_DESCRIPTION);
  const image = siteUrl("/opengraph-image.jpg");
  const owner = [
    process.env.GOOGLE_SITE_VERIFICATION && `<meta name="google-site-verification" content="${esc(process.env.GOOGLE_SITE_VERIFICATION)}">`,
    process.env.BING_SITE_VERIFICATION && `<meta name="msvalidate.01" content="${esc(process.env.BING_SITE_VERIFICATION)}">`,
  ].filter(Boolean);

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${siteUrl("/")}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#0f6cd8">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:locale" content="en_GB">
<meta property="og:url" content="${siteUrl("/")}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${image}">
<meta name="twitter:card" content="${TWITTER_BASE.card}">
<meta name="twitter:site" content="${TWITTER_BASE.site}">
${owner.join("\n")}
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-icon.png">
<link rel="manifest" href="/manifest.webmanifest">
<meta name="rivaly-app-files" content="${appFiles()}">
<link rel="preload" href="/landing/fonts/mona-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/landing/fonts/caveat-brush.woff2" as="font" type="font/woff2" crossorigin>
<style>${css}</style>
<script type="application/ld+json">${JSON.stringify(SITE_GRAPH).replace(/</g, "\\u003c")}</script>
<script src="${script}" defer></script>
</head>
<body>
${body}</body>
</html>
`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
