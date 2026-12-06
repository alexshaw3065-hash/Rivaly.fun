import { test } from "node:test";
import assert from "node:assert/strict";
import { forwardText, targetFromForward } from "./forward.ts";

test("a group forward finds its way back, topic included", () => {
  const text = forwardText("question", { chatId: -1001234567890, messageId: 77, threadId: 5, isPrivate: false, sender: "@ada" }, "who made the logo?");
  assert.match(text, /t\.me\/c\/1234567890\/5\/77/);
  assert.deepEqual(targetFromForward(text), { chatId: -1001234567890, threadId: 5, messageId: 77 });
});

test("a group forward without topics", () => {
  const text = forwardText("bug", { chatId: -1009, messageId: 3, isPrivate: false, sender: "Ada" }, "[Bug] x");
  assert.deepEqual(targetFromForward(text), { chatId: -1009, threadId: undefined, messageId: 3 });
});

test("a DM forward finds its way back", () => {
  const text = forwardText("question", { chatId: 42, messageId: 9, isPrivate: true, sender: "Ada" }, "hi");
  assert.deepEqual(targetFromForward(text), { chatId: 42, messageId: 9 });
});

test("a message link typed inside the user's text can't redirect the reply", () => {
  const text = forwardText("question", { chatId: -1001, messageId: 2, isPrivate: false, sender: "x" }, "see https://t.me/c/999/888\nthanks");
  assert.deepEqual(targetFromForward(text), { chatId: -1001, threadId: undefined, messageId: 2 });
});

test("unrelated admin messages have no target", () => {
  assert.equal(targetFromForward("just chatting"), null);
});
