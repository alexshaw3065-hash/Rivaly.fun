// rivaly.fun/testers: the link to post for the testers' sign-up. It opens the
// landing page at the testers' section (src/landing/landing.html, #testers).
// Testnet only: remove it with that section on launch day.
export function GET() {
  return new Response(null, { status: 307, headers: { location: "/#testers", "cache-control": "public, max-age=300" } });
}
