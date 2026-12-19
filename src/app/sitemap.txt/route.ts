import sitemap from "../sitemap";

// The same pages as /sitemap.xml, one address per line. Google's sitemap
// reader has never managed to read the XML file from our host, although its
// own live test opens it fine (2026-12-16); another Vercel site with the same
// trouble got through with a plain text file, a format Google supports.
export const revalidate = 3600;

export async function GET() {
  const pages = await sitemap();
  return new Response(pages.map((p) => p.url).join("\n") + "\n", {
    headers: { "Content-Type": "text/plain; charset=utf-8" },
  });
}
