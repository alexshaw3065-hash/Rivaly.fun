import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_GRAPH } from "@/components/seo/json-ld";
import { COMPANY } from "@/lib/company";
import { SITE_NAME, SITE_URL, siteUrl } from "@/lib/site";
import { TWITTER_BASE } from "@/lib/seo";

// rivaly.fun/pitch: what Rivaly is, the problem, who it's for, why now, how it
// works, the fee, traction and the roadmap, on one page. Served like the
// landing page (app/route.ts): one finished HTML document, outside the app's
// layout, built once at deploy, so search engines and AI assistants read every
// word without running a script.
//
//   src/pitch/pitch.html   the markup (every fact sits beside its source)
//   src/pitch/pitch.css    the styles (inlined)
//   public/landing/        the fonts and pictures it shares with the landing page
export const dynamic = "force-static";

const file = (...path: string[]) => readFileSync(join(process.cwd(), ...path), "utf8");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const TITLE = "Rivaly pitch: social prediction for sport";
const DESCRIPTION =
  "Why we're building Rivaly: predicting sport has always been social, and the apps split it apart. The problem, who it's for, why now, how a room works, the fee, traction on the testnet and what comes next.";

// The bar's colour follows the sky: light while the idea is told, dark from the dusk on.
const SCRIPT = `(() => {
  const b = document.body, nav = document.querySelector('.nav'), cover = document.querySelector('.cover'), dusk = document.querySelector('.dusk'), night = document.querySelector('.night');
  const mix = (a, c, t) => '#' + [0, 2, 4].map(i => Math.round(parseInt(a.substr(i, 2), 16) * (1 - t) + parseInt(c.substr(i, 2), 16) * t).toString(16).padStart(2, '0')).join('');
  const bar = nav.offsetHeight;
  let ticking = false;
  function paint() {
    ticking = false;
    const past = cover.querySelector('h1').getBoundingClientRect().bottom < bar, d = dusk.getBoundingClientRect(), dark = d.top + d.height * .45 < bar;
    b.classList.toggle('past', past); b.classList.toggle('dark', dark);
    if (past && !dark) nav.style.setProperty('--bar', mix('b9dcfb', '8fb8f1', Math.min(1, Math.max(0, scrollY / (scrollY + d.top)))));
  }
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } }, { passive: true });
  addEventListener('resize', paint); paint();
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches && 'IntersectionObserver' in window) {
    night.style.setProperty('--lit', 0);
    new IntersectionObserver((es, io) => es.forEach(e => { if (e.isIntersecting) { io.disconnect(); night.classList.add('strike'); } }), { threshold: .45 }).observe(night);
  }
})();`;

export function GET() {
  const landing = file("src", "landing", "landing.html");
  // The wordmark and its gradients come from the landing page, so the two never drift apart.
  const logo = landing.match(/<svg id="navlogo"[\s\S]*?<\/svg>/)?.[0] ?? SITE_NAME;
  const body = file("src", "pitch", "pitch.html").replace("{{LOGO}}", logo).replaceAll("{{EMAIL}}", COMPANY.email);
  const css = file("src", "pitch", "pitch.css");
  const url = siteUrl("/pitch");
  const title = esc(TITLE);
  const description = esc(DESCRIPTION);
  const graph = {
    ...SITE_GRAPH,
    "@graph": [
      ...SITE_GRAPH["@graph"],
      { "@type": "WebPage", "@id": `${url}#page`, url, name: TITLE, description: DESCRIPTION, isPartOf: { "@id": `${SITE_URL}/#website` }, about: { "@id": `${SITE_URL}/#organization` }, inLanguage: "en" },
    ],
  };

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>${title}</title>
<meta name="description" content="${description}">
<link rel="canonical" href="${url}">
<meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#0f6cd8">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${SITE_NAME}">
<meta property="og:locale" content="en_GB">
<meta property="og:url" content="${url}">
<meta property="og:title" content="${title}">
<meta property="og:description" content="${description}">
<meta property="og:image" content="${siteUrl("/opengraph-image.jpg")}">
<meta name="twitter:card" content="${TWITTER_BASE.card}">
<meta name="twitter:site" content="${TWITTER_BASE.site}">
<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-icon.png">
<link rel="preload" href="/landing/fonts/mona-sans.woff2" as="font" type="font/woff2" crossorigin>
<link rel="preload" href="/landing/fonts/caveat-brush.woff2" as="font" type="font/woff2" crossorigin>
<style>${css}</style>
<script type="application/ld+json">${JSON.stringify(graph).replace(/</g, "\\u003c")}</script>
</head>
<body>
${body}<script>${SCRIPT}</script>
</body>
</html>
`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}
