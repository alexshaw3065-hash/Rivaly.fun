// How a forward to the admin chat is written, and how a reply to it finds
// its way back. The target is carried in the forward itself (a message link,
// or the DM's user and message id), so no database is needed.

import type { ForwardKind } from "./decide.ts";

export const FORWARD_LABEL: Record<ForwardKind, string> = {
  lostFunds: "Lost funds: needs a reply",
  opportunity: "Opportunity",
  scam: "Possible scam",
  bug: "Bug report",
  idea: "Idea",
  question: "Question for the team",
  complaint: "Complaint",
  mention: "Mention",
  removed: "Removed: unofficial address",
  removedLink: "Removed: link",
};

export type Origin = {
  chatId: number;
  messageId: number;
  /** Forum topic the message was in, if any. */
  threadId?: number;
  isPrivate: boolean;
  sender: string;
};

/** t.me link to a message in a supergroup: t.me/c/<id>/<topic>/<message>. */
export function messageLink(o: Origin): string | null {
  const raw = String(o.chatId);
  if (!raw.startsWith("-100")) return null;
  const topic = o.threadId ? `${o.threadId}/` : "";
  return `https://t.me/c/${raw.slice(4)}/${topic}${o.messageId}`;
}

export function forwardText(kind: ForwardKind, o: Origin, text: string): string {
  const body = text.length > 1500 ? `${text.slice(0, 1500)}…` : text;
  const where = o.isPrivate
    ? `Private message · user ${o.chatId} · message ${o.messageId}`
    : messageLink(o) ?? `Chat ${o.chatId} · message ${o.messageId}`;
  const how = kind === "removed" ? "" : "\nReply to this message to answer.";
  return `${FORWARD_LABEL[kind]} · ${o.sender}\n\n${body}\n\n${where}${how}`;
}

export type Target = { chatId: number; messageId: number; threadId?: number };

/**
 * Reads the target back out of a forward the bot wrote. Only the location
 * line the bot itself added counts — the last one that parses — so a link
 * typed inside the forwarded message can't redirect the reply.
 */
export function targetFromForward(text: string): Target | null {
  const lines = text.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    const link = line.match(/^https:\/\/t\.me\/c\/(\d+)\/(?:(\d+)\/)?(\d+)$/);
    if (link) {
      return {
        chatId: Number(`-100${link[1]}`),
        threadId: link[2] ? Number(link[2]) : undefined,
        messageId: Number(link[3]),
      };
    }
    const dm = line.match(/^Private message · user (\d+) · message (\d+)$/);
    if (dm) return { chatId: Number(dm[1]), messageId: Number(dm[2]) };
    const plain = line.match(/^Chat (-?\d+) · message (\d+)$/);
    if (plain) return { chatId: Number(plain[1]), messageId: Number(plain[2]) };
    // Stop at the first line that isn't the bot's footer.
    if (line && line !== "Reply to this message to answer.") return null;
  }
  return null;
}
