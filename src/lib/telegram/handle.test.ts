import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { handleUpdate, type BotConfig, type TgUpdate } from "./handle.ts";
import { replies } from "./replies.ts";

// Fake Telegram: record every call, answer like the real API.
let calls: { method: string; body: Record<string, unknown> }[] = [];
let memberStatus = "member";
beforeEach(() => {
  calls = [];
  memberStatus = "member";
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const method = String(url).split("/").pop()!;
    calls.push({ method, body: JSON.parse(init.body) });
    const result = method === "getChatMember" ? { status: memberStatus } : true;
    return new Response(JSON.stringify({ ok: true, result }));
  }) as typeof fetch;
});

const cfg: BotConfig = {
  token: "TEST",
  username: "rivalyassistantbot",
  adminChatId: "-100555",
  officialCa: "",
  mainnetLive: false,
  watchNames: [],
};
const GROUP = { id: -100777, type: "supergroup" as const };
const ada = { id: 1, is_bot: false, first_name: "Ada", username: "ada" };
let n = 0;
const msg = (text: string, over: Record<string, unknown> = {}): TgUpdate => ({
  update_id: ++n,
  message: { message_id: n, chat: GROUP, from: ada, text, is_topic_message: true, message_thread_id: 4, ...over },
});

test("a question in a topic is answered in that topic", async () => {
  await handleUpdate(cfg, msg("how do fees work?"));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, "sendMessage");
  assert.equal(calls[0].body.text, replies.fees);
  assert.equal(calls[0].body.message_thread_id, 4);
});

test("the same unprompted answer isn't repeated within minutes", async () => {
  await handleUpdate(cfg, msg("wen mainnet?", { chat: { id: -100888, type: "supergroup" } }));
  await handleUpdate(cfg, msg("when mainnet??", { chat: { id: -100888, type: "supergroup" } }));
  assert.equal(calls.filter((c) => c.method === "sendMessage").length, 1);
});

test("an unofficial address from a member is deleted, noticed and forwarded", async () => {
  await handleUpdate(cfg, msg("ape 0x1234567890123456789012345678901234567890"));
  assert.deepEqual(calls.map((c) => c.method), ["getChatMember", "deleteMessage", "sendMessage", "sendMessage"]);
  assert.equal(calls[3].body.chat_id, "-100555");
  assert.match(String(calls[3].body.text), /^Removed: unofficial address · @ada/);
});

test("an admin's address is left alone", async () => {
  memberStatus = "administrator";
  await handleUpdate(cfg, msg("0x1234567890123456789012345678901234567890"));
  assert.deepEqual(calls.map((c) => c.method), ["getChatMember"]);
});

test("lost funds: reply in the group and an urgent forward", async () => {
  await handleUpdate(cfg, msg("I lost my money, help"));
  const forward = calls.find((c) => c.body.chat_id === "-100555");
  assert.match(String(forward?.body.text), /^Lost funds: needs a reply · @ada/);
  assert.match(String(forward?.body.text), /t\.me\/c\/777\/4\/\d+/);
});

test("an admin's reply to a forward is posted under the original message", async () => {
  const forwardText = "Question for the team · @ada\n\nwho made the logo?\n\nhttps://t.me/c/777/4/42\nReply to this message to answer.";
  await handleUpdate(cfg, {
    update_id: 999,
    message: {
      message_id: 500,
      chat: { id: -100555, type: "supergroup" },
      from: { id: 9, is_bot: false, first_name: "Founder" },
      text: "Our designer did!",
      reply_to_message: { message_id: 400, chat: { id: -100555, type: "supergroup" }, from: { id: 2, is_bot: true, first_name: "Rivaly", username: "RivalyAssistantBot" }, text: forwardText },
    },
  });
  assert.equal(calls[0].method, "copyMessage");
  assert.deepEqual(
    { chat: calls[0].body.chat_id, thread: calls[0].body.message_thread_id, reply: (calls[0].body.reply_parameters as { message_id: number }).message_id },
    { chat: -100777, thread: 4, reply: 42 },
  );
});

test("other bots and channels are ignored", async () => {
  await handleUpdate(cfg, msg("wen token?", { from: { id: 3, is_bot: true, first_name: "Rose" } }));
  assert.equal(calls.length, 0);
});

test("/whoami isn't answered in the public group once the admin chat is set", async () => {
  await handleUpdate(cfg, msg("/whoami"));
  assert.equal(calls.length, 0);
});
