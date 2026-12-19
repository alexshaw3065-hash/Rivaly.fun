import { test } from "node:test";
import assert from "node:assert/strict";
import { isStuckMatch } from "./stuck-match.ts";

const now = Date.parse("2026-12-14T20:00:00Z");
const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

test("a live match being followed stays listed", () => {
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(70), liveCheckedAt: ago(4) }, now), false);
});

test("a live match just kicked off, not stamped yet, stays listed", () => {
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(2), liveCheckedAt: null }, now), false);
});

test("a live match nobody has checked for 20 minutes goes (room refunded, or worker asleep)", () => {
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(62), liveCheckedAt: ago(21) }, now), true);
});

test("a match can't be live longer than it can last, stamped or not", () => {
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(13 * 60), liveCheckedAt: null }, now), true);
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(6 * 60), liveCheckedAt: ago(1) }, now), true);
});

test("extra time, penalties and a long NFL game are not cut off", () => {
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(185), sportId: 1, liveCheckedAt: ago(3) }, now), false);
  assert.equal(isStuckMatch({ status: "live", kickoffAt: ago(280), sportId: 6, liveCheckedAt: ago(3) }, now), false);
});

test("upcoming and finished matches are untouched; a late feed still goes", () => {
  assert.equal(isStuckMatch({ status: "scheduled", kickoffAt: ago(-60) }, now), false);
  assert.equal(isStuckMatch({ status: "finished", kickoffAt: ago(13 * 60), liveCheckedAt: ago(700) }, now), false);
  assert.equal(isStuckMatch({ status: "scheduled", kickoffAt: ago(181) }, now), true);
});
