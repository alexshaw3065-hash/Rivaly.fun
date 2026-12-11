import { createHash } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";

// The landing page's testers list (testnet only). The database does the
// counting (join_testers, supabase/migrations/20261211150000_testers.sql):
// the first 20 emails get in, then it answers "full". The private group's
// link (TESTERS_GROUP_URL) only ever goes to someone who got in.

const PLACES = 20;
const EMAIL = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

/** Whether there's still a place, so a full list says so before anyone types. */
export async function GET() {
  try {
    const { count, error } = await createAdminClient().from("testers").select("id", { count: "exact", head: true });
    if (error) throw error;
    // counting a table that isn't there answers null, without an error
    if (count === null) throw new Error("no count");
    return Response.json({ open: count < PLACES }, { headers: { "cache-control": "public, s-maxage=30" } });
  } catch {
    return Response.json({}, { status: 503 });
  }
}

export async function POST(request: Request) {
  // Only from our own page: another site can't sign people up in their name.
  const origin = request.headers.get("origin");
  if (origin && origin.split("//")[1] !== request.headers.get("host")) return Response.json({ status: "error" }, { status: 403 });

  let body: { email?: unknown; website?: unknown };
  try {
    body = request.headers.get("content-type")?.includes("json") ? await request.json() : Object.fromEntries(await request.formData());
  } catch {
    return Response.json({ status: "email" }, { status: 400 });
  }
  // A field people never see: only a bot fills it in.
  if (body.website) return Response.json({ status: "error" }, { status: 400 });
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL.test(email)) return Response.json({ status: "email" }, { status: 400 });

  const ip = (request.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const ipHash = ip ? createHash("sha256").update(`testers:${ip}:${process.env.ADMIN_SESSION_SECRET ?? process.env.SUPABASE_SERVICE_ROLE_KEY}`).digest("hex").slice(0, 32) : null;
  try {
    const { data, error } = await createAdminClient().rpc("join_testers", { p_email: email, p_ip_hash: ipHash });
    if (error) throw error;
    const group = process.env.TESTERS_GROUP_URL?.trim();
    return Response.json(data === "in" && group ? { status: data, group } : { status: data });
  } catch (e) {
    console.error("testers: couldn't save a sign-up", e instanceof Error ? e.message : (e as { message?: string })?.message);
    return Response.json({ status: "error" }, { status: 503 });
  }
}
