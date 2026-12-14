import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SITE_GRAPH } from "@/components/seo/json-ld";
import { SITE_NAME, SITE_URL, siteUrl } from "@/lib/site";
import { TWITTER_BASE } from "@/lib/seo";
import { SOCIALS } from "@/lib/socials";

// The community group anyone can join, from the one list of Rivaly's accounts.
const TELEGRAM = SOCIALS.find((s) => s.key === "telegram")!.href;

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

// The deck's controls. Each bar takes the ground of the slide under it, and the match clock shows where you are, from
// kick-off (0′) to full time (90′). Arrow keys, Page Up/Down and Space move a slide at a time. Without the script the
// slides are simply a page you scroll, and the clock stays hidden.
const SCRIPT = `(() => {
  const $ = s => document.querySelector(s), slides = [...document.querySelectorAll('.slide')], n = slides.length;
  const top = $('.chrome.top'), clock = $('.chrome.clock'), ticks = clock.querySelector('.ticks');
  const minute = i => Math.round(i * 90 / (n - 1)) + '\u2032';
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const ground = s => s.classList.contains('g-paper') ? 'paper' : s.classList.contains('g-night') ? 'night' : 'blue';
  slides.forEach((s, i) => {
    const li = document.createElement('li'), b = document.createElement('button');
    b.type = 'button'; b.title = minute(i) + ' ' + s.dataset.label; b.setAttribute('aria-label', 'Slide ' + (i + 1) + ', ' + s.dataset.label);
    b.onclick = () => go(i); li.append(b); ticks.append(li);
  });
  const marks = [...ticks.querySelectorAll('button')];
  clock.querySelector('.t').textContent = n;
  clock.hidden = false;
  const at = y => { for (let i = n - 1; i >= 0; i--) if (slides[i].getBoundingClientRect().top <= y) return i; return 0; };
  let cur = -1, ticking = false;
  function paint() {
    ticking = false;
    top.dataset.g = ground(slides[at(top.offsetHeight / 2)]);
    clock.dataset.g = ground(slides[at(innerHeight - clock.offsetHeight / 2)]);
    const i = at(innerHeight * .45);
    if (i === cur) return;
    cur = i;
    clock.querySelector('.min').textContent = minute(i);
    clock.querySelector('.lab').textContent = slides[i].dataset.label;
    clock.querySelector('.n').textContent = i + 1;
    clock.style.setProperty('--p', (i + 1) / n);
    clock.querySelector('.prev').disabled = i === 0; clock.querySelector('.next').disabled = i === n - 1;
    marks.forEach((m, j) => { m.classList.toggle('on', j === i); m.classList.toggle('past', j < i); m.toggleAttribute('aria-current', j === i); });
  }
  function go(i) { i = Math.max(0, Math.min(n - 1, i)); slides[i].scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'start' }); }
  clock.querySelector('.prev').onclick = () => go(cur - 1);
  clock.querySelector('.next').onclick = () => go(cur + 1);
  $('.pdf').onclick = () => print();
  addEventListener('keydown', e => {
    if (e.metaKey || e.ctrlKey || e.altKey || /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName)) return;
    const k = e.key, next = ['ArrowDown', 'ArrowRight', 'PageDown'].includes(k) || (k === ' ' && !e.shiftKey), prev = ['ArrowUp', 'ArrowLeft', 'PageUp'].includes(k) || (k === ' ' && e.shiftKey);
    if (next || prev || k === 'Home' || k === 'End') { e.preventDefault(); go(k === 'Home' ? 0 : k === 'End' ? n - 1 : cur + (next ? 1 : -1)); }
  });
  addEventListener('scroll', () => { if (!ticking) { ticking = true; requestAnimationFrame(paint); } }, { passive: true });
  addEventListener('resize', () => { cur = -1; paint(); });
  paint();
})();`;

export function GET() {
  const landing = file("src", "landing", "landing.html");
  // The wordmark and its gradients come from the landing page, so the two never drift apart.
  const logo = landing.match(/<svg id="navlogo"[\s\S]*?<\/svg>/)?.[0] ?? SITE_NAME;
  const body = file("src", "pitch", "pitch.html").replace("{{LOGO}}", logo).replaceAll("{{TELEGRAM}}", TELEGRAM);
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
