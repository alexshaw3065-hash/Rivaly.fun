import { test } from "node:test";
import assert from "node:assert/strict";
import { afterClaimPath } from "./after-claim.ts";

const OLD = "user_47d45e7b1d";

test("the way back to your own old profile becomes your new one", () => {
  assert.equal(afterClaimPath(`/profile/${OLD}`, OLD, "vee"), "/profile/vee");
  assert.equal(afterClaimPath(`/profile/${OLD}?tab=activity`, OLD, "vee"), "/profile/vee?tab=activity");
  assert.equal(afterClaimPath(`/profile/${OLD}/card`, OLD, "vee"), "/profile/vee/card");
});

test("every other page is kept", () => {
  assert.equal(afterClaimPath("/rooms/abc?invite=x", OLD, "vee"), "/rooms/abc?invite=x");
  assert.equal(afterClaimPath("/profile/bennybear", OLD, "vee"), "/profile/bennybear");
  assert.equal(afterClaimPath(`/profile/${OLD}9`, OLD, "vee"), `/profile/${OLD}9`);
  assert.equal(afterClaimPath("/feedback", null, "vee"), "/feedback");
});

test("nothing, or anything off the site, goes Home", () => {
  for (const next of [null, "", "https://example.com", "//example.com", "/\\example.com", "javascript:alert(1)"]) {
    assert.equal(afterClaimPath(next, OLD, "vee"), "/home");
  }
});
