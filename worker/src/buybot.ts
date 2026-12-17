import type { SupabaseClient } from "@supabase/supabase-js";

// $RIVALY buy bot: posts every buy of the token into the Telegram group's
// Buys topic as Ref, in the same plain shape as Gloam's (founder, 2026-12-17):
// amount, rough dollars, short buyer, price, market cap, tx and chart links.
//
// Reads Montra's own trade feed (api.montramarkets.xyz), which already decodes
// the Uniswap v4 pool and prices each trade, so nothing here touches the chain.
//
// Kept apart from everything else in the worker: every failure is caught here,
// so a Montra or Telegram outage can never stop the match feed. Off unless
// BUYBOT_TOKEN, BUYBOT_CHAT_ID and TELEGRAM_BOT_TOKEN are all set, and
// BUYBOT_OFF=1 stops it without removing them.

const API = "https://api.montramarkets.xyz/api";
const POLL_MS = 6_000;
const CARD_EVERY_MS = 30_000;
/** One Telegram message per poll at most, so a busy launch stays far under the group limit (~20/min). */
const MAX_IN_ONE_POST = 8;
/** After a restart, catch up on buys this recent; older ones are history, not news. */
const CATCH_UP_MS = 30 * 60_000;
const JOB = "buybot";

export type Trade = {
  id: number;
  txHash: string;
  t: number;
  sender: string;
  isBuy: boolean;
  quoteAmount: string;
  tokenAmount: string;
  price: string;
  passThrough: boolean;
};

export type Card = {
  address: string;
  symbol: string;
  supply: string;
  burned: string;
  quote: { symbol: string; decimals: number; usd: number | null };
  dexscreener?: { url?: string } | null;
};

export type BuybotConfig = {
  token: string;
  chatId: string;
  threadId: number | null;
  botToken: string;
};

export const buybotState = {
  on: false,
  token: null as string | null,
  lastId: null as number | null,
  posted: 0,
  lastPostAt: null as string | null,
  lastPollAt: null as string | null,
  lastError: null as string | null,
};

export function buybotConfigFromEnv(env: NodeJS.ProcessEnv = process.env): BuybotConfig | null {
  if (env.BUYBOT_OFF === "1") return null;
  const token = env.BUYBOT_TOKEN?.trim().toLowerCase();
  const chatId = env.BUYBOT_CHAT_ID?.trim();
  const botToken = env.TELEGRAM_BOT_TOKEN?.trim();
  if (!token || !/^0x[0-9a-f]{40}$/.test(token) || !chatId || !botToken) return null;
  const thread = Number(env.BUYBOT_THREAD_ID);
  return { token, chatId, botToken, threadId: Number.isInteger(thread) && thread > 0 ? thread : null };
}

/** A base-unit amount as a plain number. Display only: precision past ~15 digits doesn't matter here. */
function units(raw: string, decimals: number): number {
  const big = BigInt(raw);
  const scale = 10n ** BigInt(decimals);
  return Number(big / scale) + Number(big % scale) / Number(scale);
}

/** 34 · 1,250 · 1.09M · 2.3B */
export function amount(n: number): string {
  if (n >= 1e9) return `${trim(n / 1e9)}B`;
  if (n >= 1e6) return `${trim(n / 1e6)}M`;
  if (n >= 1) return Math.round(n).toLocaleString("en-US");
  return trim(n, 4);
}

/** $9.78 · $143.2K · $1.75M */
export function usd(n: number): string {
  if (n >= 1e9) return `$${trim(n / 1e9)}B`;
  if (n >= 1e6) return `$${trim(n / 1e6)}M`;
  if (n >= 1e3) return `$${trim(n / 1e3, 1)}K`;
  if (n >= 0.01) return `$${n.toFixed(2)}`;
  return `$${n.toPrecision(2)}`;
}

/** A price as Gloam shows it: four significant figures, $0.2876 · $0.0001748 */
export function price(n: number): string {
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (!(n > 0)) return "$0";
  return `$${n.toFixed(Math.min(20, 3 - Math.floor(Math.log10(n))))}`;
}

function trim(n: number, places = 2): string {
  return n.toFixed(places).replace(/\.?0+$/, "");
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const shortAddr = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

export function formatBuy(trade: Trade, card: Card): string {
  const sym = card.symbol.replace(/^\$/, "");
  const tokens = units(trade.tokenAmount, 18);
  const paid = units(trade.quoteAmount, card.quote.decimals);
  const quoteUsd = card.quote.usd ?? null;
  const priceQuote = Number(trade.price);
  const priceUsd = quoteUsd != null ? priceQuote * quoteUsd : null;
  const circulating = units(card.supply, 18) - units(card.burned, 18);

  const spent = quoteUsd != null ? `about ${usd(paid * quoteUsd)}` : `${amount(paid)} ${card.quote.symbol}`;
  const lines = [
    `<b>New $${esc(sym)} buy</b>`,
    "",
    `${amount(tokens)} ${esc(sym)}, ${spent}`,
    `Buyer ${shortAddr(trade.sender)}`,
  ];
  if (priceUsd != null) {
    lines.push("", `Price ${price(priceUsd)}`, `Market cap ${usd(priceUsd * circulating)}`);
  }
  lines.push("", `Tx: <a href="https://elysium.kinetiq.xyz/tx/${trade.txHash}">${shortAddr(trade.txHash)}</a>`);
  return lines.join("\n");
}

export function formatPost(buys: Trade[], card: Card): string {
  // DEX Screener only once it has picked the token up (Montra's card says so);
  // until then Montra's own page is the chart.
  const montra = `https://montramarkets.xyz/token/${card.address}`;
  const dex = card.dexscreener?.url;
  const links = dex
    ? `\nChart: <a href="${dex}">DEX Screener</a> · <a href="${montra}">Buy on Montra</a>`
    : `\nChart: <a href="${montra}">Montra</a>`;
  const shown = buys.slice(-MAX_IN_ONE_POST);
  const body = shown.map((b) => formatBuy(b, card)).join("\n\n— — —\n\n");
  const more = buys.length > shown.length ? `\n\n+ ${buys.length - shown.length} more buys` : "";
  return body + more + links;
}

/** New buys of the token, oldest first, after lastId. Sales and routed pass-throughs are left out. */
export function newBuys(trades: Trade[], lastId: number | null, now = Date.now()): Trade[] {
  return trades
    .filter((t) => t.isBuy && !t.passThrough && (lastId == null ? now - t.t <= CATCH_UP_MS : t.id > lastId))
    .sort((a, b) => a.id - b.id);
}

async function getJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(10_000) });
  if (!res.ok) throw new Error(`${url.replace(API, "")} → ${res.status}`);
  return (await res.json()) as T;
}

async function send(cfg: BuybotConfig, text: string): Promise<void> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await fetch(`https://api.telegram.org/bot${cfg.botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: cfg.chatId,
        ...(cfg.threadId ? { message_thread_id: cfg.threadId } : {}),
        text,
        parse_mode: "HTML",
        link_preview_options: { is_disabled: true },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (res.ok) return;
    const body = (await res.json().catch(() => ({}))) as { description?: string; parameters?: { retry_after?: number } };
    if (res.status === 429 && body.parameters?.retry_after) {
      await new Promise((r) => setTimeout(r, (body.parameters!.retry_after! + 1) * 1000));
      continue;
    }
    throw new Error(`telegram ${res.status}: ${body.description ?? "unknown"}`);
  }
  throw new Error("telegram: still rate-limited after 3 tries");
}

/** Last posted trade id, kept in job_runs so a restart resumes instead of replaying or skipping. */
async function loadCheckpoint(supabase: SupabaseClient, token: string): Promise<number | null> {
  const { data } = await supabase
    .from("job_runs")
    .select("detail")
    .eq("job", JOB)
    .order("started_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const d = data?.detail as { token?: string; lastId?: number } | undefined;
  return d && d.token === token && typeof d.lastId === "number" ? d.lastId : null;
}

async function saveCheckpoint(supabase: SupabaseClient, token: string, lastId: number, posted: number): Promise<void> {
  const now = new Date().toISOString();
  await supabase
    .from("job_runs")
    .insert({ job: JOB, started_at: now, finished_at: now, ok: true, detail: { token, lastId, posted } })
    .then(() => undefined, () => undefined);
}

export function startBuybot(supabase: SupabaseClient): void {
  const cfg = buybotConfigFromEnv();
  if (!cfg) return;
  const s = buybotState;
  s.on = true;
  s.token = cfg.token;

  let card: Card | null = null;
  let cardAt = 0;
  let ready = false;

  const tick = async () => {
    try {
      if (!ready) {
        s.lastId = await loadCheckpoint(supabase, cfg.token);
        ready = true;
      }
      if (!card || Date.now() - cardAt > CARD_EVERY_MS) {
        card = await getJson<Card>(`${API}/tokens/${cfg.token}`);
        cardAt = Date.now();
      }
      const { trades } = await getJson<{ trades: Trade[] }>(`${API}/tokens/${cfg.token}/trades?limit=50`);
      s.lastPollAt = new Date().toISOString();
      const buys = newBuys(trades, s.lastId);
      const newest = trades.reduce((m, t) => Math.max(m, t.id), s.lastId ?? 0);
      if (buys.length > 0) {
        await send(cfg, formatPost(buys, card));
        s.posted += buys.length;
        s.lastPostAt = new Date().toISOString();
      }
      if (newest !== (s.lastId ?? 0)) {
        s.lastId = newest;
        if (buys.length > 0) await saveCheckpoint(supabase, cfg.token, newest, s.posted);
      }
      s.lastError = null;
    } catch (e) {
      // A token not launched yet answers 404: that's waiting, not an error worth shouting about.
      s.lastError = (e as Error).message;
      if (!/→ 404$/.test(s.lastError)) console.error("[buybot]", s.lastError);
    } finally {
      setTimeout(tick, POLL_MS);
    }
  };
  setTimeout(tick, 5_000);
  console.log(`[buybot] on — ${cfg.token}, every ${POLL_MS / 1000}s, chat ${cfg.chatId}${cfg.threadId ? ` topic ${cfg.threadId}` : ""}`);
}
