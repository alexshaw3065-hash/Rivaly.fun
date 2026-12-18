// What the Rivaly Telegram assistant does with one message. Pure: no network,
// no env, so every case is unit-tested (decide.test.ts). No AI — keyword rules
// pick a written reply from replies.ts, and anything important is forwarded
// to the private admin chat for a human.

import { replies, statusReply, tokenReply, type ReplyFlags } from "./replies.ts";

export type ForwardKind =
  | "lostFunds"
  | "opportunity"
  | "scam"
  | "bug"
  | "idea"
  | "question"
  | "complaint"
  | "mention"
  | "removed"
  | "removedLink";

export type Decision = {
  /** Text to post as a reply to the message. */
  reply?: string;
  /** Send a copy to the admin chat, labelled with this kind. */
  forward?: ForwardKind;
  /** Has a contract address that isn't official: delete it if the sender isn't an admin. */
  guard?: boolean;
  /** Why it's guarded, when it isn't an address: a link during the link guard's window. */
  guardReason?: "link";
  /** Admin-chat command the route carries out itself. */
  special?: "whoami" | "setup";
  /**
   * Set when the bot answered on its own (nobody tagged it). The route
   * rate-limits these per chat so one topic can't make it repeat itself.
   */
  autoTopic?: string;
};

export type Incoming = {
  text: string;
  isPrivate: boolean;
  isAdminChat: boolean;
  /** Bot username, lowercase, without "@". */
  botUsername: string;
  repliedToBot: boolean;
  /** Extra names that should be forwarded when mentioned (lowercase), e.g. the founder's handle. */
  watchNames: string[];
  flags: ReplyFlags;
  /** The link guard's window is open: links from members (not ours) get removed. */
  linkGuard?: boolean;
  /** Hidden link targets (text links) in the message, which the text itself doesn't show. */
  linkTargets?: string[];
};

const ADDRESS_RE = /0x[a-f0-9]{40}/gi;

// Anything that reads as a link: a scheme, www., t.me/, or a bare domain with a common ending.
const LINK_RE =
  /(?:https?:\/\/|www\.)[^\s]+|\bt\.me\/[^\s]+|\b[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|io|xyz|fun|app|net|org|co|me|gg|link|finance|exchange|site|online|top|vip|live|pro|club|info|to|ly|ai|dev|cc|bet|tech|market|money|trade|cash|space|world|lol)\b[^\s]*/gi;

// Our own links stay: the site and app, and our X and Telegram.
const OURS_RE = /^(?:https?:\/\/)?(?:[a-z0-9-]+\.)*rivaly\.fun(?:[\/?#].*)?$|^(?:https?:\/\/)?(?:www\.)?(?:x\.com|twitter\.com|t\.me)\/rivaly_fun\b/i;

export function foreignLinks(text: string, targets: string[] = []): string[] {
  const found = [...(text.match(LINK_RE) ?? []), ...targets];
  return found.map((l) => l.replace(/[).,!?'"]+$/, "")).filter((l) => !OURS_RE.test(l));
}

// A message "looks like a question" when it has a question mark or opens
// with a question word. Only those get an unprompted answer in the group, so
// ordinary chat that happens to say "fees" or "token" is left alone.
const QUESTION_RE =
  /\?|^\s*(wen|when|how|what|whats|what's|is|are|can|could|does|do|did|where|why|who|which|will|any|anyone|pls|please)\b/i;

type Topic = {
  id: string;
  match: RegExp;
  reply: (f: ReplyFlags) => string | undefined;
  forward?: ForwardKind;
  /** Answer in the group even when nobody tagged the bot. */
  auto: "always" | "question" | "never";
};

const w = (words: string) => new RegExp(`\\b(?:${words})\\b`, "i");

// First match wins, so safety comes before everything else.
const TOPICS: Topic[] = [
  {
    // Someone offering a claim or a wallet check, not asking about one.
    id: "scamOffer",
    match:
      /\b(claim|airdrop|verify|validate|sync|connect)\b[^\n]{0,80}(https?:\/\/|t\.me\/|www\.|\bdm me\b|\binbox me\b|\bclick\b)|\b(claim your|claim now|verify your wallet|connect your wallet|validate your wallet|wallet sync)\b/i,
    reply: () => replies.scamOffer,
    forward: "scam",
    auto: "always",
  },
  {
    id: "lostFunds",
    match:
      /\b(lost (my|all|the) (money|funds|usdc|stake|balance)|(funds|money|balance|usdc) (is |are )?(gone|missing|disappeared)|got scammed|been scammed|was scammed|i was hacked|got hacked|wallet (was |got )?drained|stole my|stolen)\b/i,
    reply: () => replies.lostFunds,
    forward: "lostFunds",
    auto: "always",
  },
  {
    id: "seed",
    match: w("seed phrase|private key|recovery phrase|secret phrase|mnemonic"),
    reply: () => replies.seed,
    auto: "always",
  },
  {
    id: "dmWarning",
    match: w("dm me|inbox me|pm me|message me privately|check (your|ur) dm|check dm|sent you a dm|admin dm"),
    reply: () => replies.dmWarning,
    auto: "always",
  },
  {
    id: "opportunity",
    match: w(
      "partnership|partner with|partnering|collab|collaboration|listing|list (your|the) token|cex|exchange listing|press release|journalist|media coverage|interview|podcast|kol|ambassador|marketing|promote|promotion|investor|invest in|venture|vc|sponsor|sponsorship|integration|integrate",
    ),
    reply: () => replies.opportunity,
    forward: "opportunity",
    auto: "always",
  },
  {
    id: "airdropAsk",
    match: w("airdrop|airdrops|claim|whitelist|wl|presale|pre-sale|free tokens|giveaway"),
    reply: () => replies.airdropAsk,
    auto: "question",
  },
  {
    id: "price",
    match: w("price|moon|pump|pumping|dump|100x|10x|1000x|should i buy|worth buying|chart|market cap|mcap|fdv|ath|bullish|bearish"),
    reply: () => replies.price,
    auto: "question",
  },
  {
    id: "token",
    match: w("token|ca|contract|contract address|ticker|\\$rivaly|coin|tge"),
    reply: (f) => tokenReply(f),
    auto: "question",
  },
  {
    id: "status",
    match: w("mainnet|testnet|real money|go live|going live|launch|launching|release|beta|elysium|hyperliquid|roadmap"),
    reply: (f) => statusReply(f),
    auto: "question",
  },
  {
    id: "fees",
    match: w("fee|fees|cut|commission|rake|charge|charges|house edge"),
    reply: () => replies.fees,
    auto: "question",
  },
  {
    id: "results",
    match: w("who decides|results?|settle|settled|settlement|refund|refunds|refunded|fair|rigged|payout|paid out|get paid|winners? paid"),
    reply: () => replies.results,
    auto: "question",
  },
  {
    id: "howto",
    match: w(
      "how (do|does|can) (i|you|we|it|this|rivaly) (play|work|start|join|bet|predict|create)|how to (play|start|join|use)|get started|sign up|signup|create a room|join a room|make a prediction|new here",
    ),
    reply: () => replies.howto,
    auto: "question",
  },
  {
    id: "about",
    match: w("what is rivaly|what's rivaly|whats rivaly|what is this|what does rivaly do|what's this project|what is the project|explain rivaly"),
    reply: () => replies.about,
    auto: "question",
  },
  {
    id: "wallet",
    match: w("deposit|withdraw|withdrawal|wallet|usdc|top up|cash out|cashout"),
    reply: () => replies.wallet,
    auto: "question",
  },
  {
    id: "sports",
    match: w("which sports|what sports|leagues|nfl|premier league|epl|champions league|ucl|la liga|serie a|bundesliga|ligue 1|mls|basketball|nba|tennis|cricket"),
    reply: () => replies.sports,
    auto: "question",
  },
  {
    id: "links",
    match: w("website|official link|official links|links|twitter|x account|docs|site"),
    reply: () => replies.links,
    auto: "question",
  },
  {
    id: "safety",
    match: w("18\\+|age limit|how old|addict|addiction|addicted|take a break|self exclude|self-exclude|responsible|gambling problem"),
    reply: () => replies.safety,
    auto: "question",
  },
  {
    id: "support",
    match: w("support|contact|email|not working|doesn't work|doesnt work|broken|error|bug|can't log in|cant log in|can't login|cant login|stuck|help me"),
    reply: () => replies.support,
    forward: "question",
    auto: "question",
  },
  {
    // Anger is for a human. The bot never argues; it just makes sure you see it.
    id: "complaint",
    match: w("scam project|this is a scam|rug|rugged|rug pull|worst|trash|garbage|useless|fake project|ponzi|waste of time"),
    reply: () => undefined,
    forward: "complaint",
    auto: "always",
  },
];

const COMMANDS: Record<string, (f: ReplyFlags) => string> = {
  start: () => replies.start,
  help: () => replies.help,
  about: () => replies.about,
  howto: () => replies.howto,
  fees: () => replies.fees,
  status: (f) => statusReply(f),
  token: (f) => tokenReply(f),
  ca: (f) => tokenReply(f),
  links: () => replies.links,
  bug: () => replies.bug,
  support: () => replies.support,
  safety: () => replies.safety,
};

/** "/fees@RivalyBot extra" -> { name: "fees", target: "rivalybot" } */
function parseCommand(text: string): { name: string; target?: string } | null {
  const m = text.match(/^\/([a-z0-9_]+)(?:@([a-z0-9_]+))?/i);
  if (!m) return null;
  return { name: m[1].toLowerCase(), target: m[2]?.toLowerCase() };
}

export function unofficialAddresses(text: string, officialCa: string): string[] {
  const official = officialCa.toLowerCase();
  return (text.match(ADDRESS_RE) ?? []).filter((a) => !official || a.toLowerCase() !== official);
}

export function decide(m: Incoming): Decision {
  const text = m.text.trim();
  if (!text) return {};

  // 1. Commands.
  const cmd = parseCommand(text);
  if (cmd) {
    if (cmd.target && cmd.target !== m.botUsername) return {}; // meant for another bot (e.g. Rose)
    if (m.isAdminChat) {
      if (cmd.name === "whoami") return { special: "whoami" };
      if (cmd.name === "setup") return { special: "setup" };
      if (cmd.name === "help" || cmd.name === "start") return { reply: replies.adminHelp };
    }
    if (cmd.name === "whoami") return { special: "whoami" };
    const fn = COMMANDS[cmd.name];
    if (fn) return { reply: fn(m.flags) };
    return m.isPrivate ? { reply: replies.help } : {};
  }

  // The admin chat is for the team; only commands and replies to forwards
  // (handled by the route) mean anything there.
  if (m.isAdminChat) return {};

  // 2. Scam guard: unofficial contract addresses in the group.
  if (!m.isPrivate && unofficialAddresses(text, m.flags.officialCa).length > 0) {
    return { guard: true };
  }
  if (!m.isPrivate && m.linkGuard && foreignLinks(text, m.linkTargets).length > 0) {
    return { guard: true, guardReason: "link" };
  }

  // 3. Bug reports and ideas.
  const tag = text.match(/^\s*\[(bug|idea)\]/i)?.[1]?.toLowerCase();
  if (tag === "bug") return { reply: replies.bugThanks, forward: "bug" };
  if (tag === "idea") return { reply: replies.ideaThanks, forward: "idea" };

  const lower = text.toLowerCase();
  const mention = `@${m.botUsername}`;
  const tagged = !!m.botUsername && lower.includes(mention);
  const directed = m.isPrivate || tagged || m.repliedToBot;
  const body = tagged ? lower.split(mention).join(" ").trim() : lower;
  const isQuestion = QUESTION_RE.test(body);

  // 4. Topics.
  for (const t of TOPICS) {
    if (!t.match.test(body)) continue;
    const answer = t.reply(m.flags);
    if (directed) return { reply: answer, forward: t.forward };
    if (t.auto === "always" || (t.auto === "question" && isQuestion)) {
      return { reply: answer, forward: t.forward, autoTopic: answer ? t.id : undefined };
    }
    // Matched, but it's just chat. Still forward the things you'd want to see.
    return t.forward && t.forward !== "question" ? { forward: t.forward } : {};
  }

  // 5. Someone mentioned the team or the official account.
  if (!m.isPrivate) {
    const names = ["rivaly_fun", ...m.watchNames].filter(Boolean);
    if (names.some((n) => lower.includes(n))) return { forward: "mention" };
  }

  // 6. Asked the bot something it has no answer for: a human takes it.
  if (directed) {
    if (!body.replace(/[^a-z0-9]/g, "")) return { reply: replies.help }; // just "@bot"
    if (/^(hi|hey|hello|gm|gn|yo|sup|thanks|thank you|thx|ty|ok|okay|cool|nice)\b[!. ]*$/i.test(body)) {
      return m.isPrivate ? { reply: replies.start } : {};
    }
    return { reply: replies.fallback, forward: "question" };
  }
  return {};
}
