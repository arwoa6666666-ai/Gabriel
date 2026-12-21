"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { getMessengerThreadId } = require("../messenger-id");
test("Messenger thread ID normalizer reads numeric IDs from FCA thread-key variants", () => {
  const id = "61597643345330";
  for (const item of [
    { threadID: id }, { threadId: id }, { threadFbId: id },
    { otherUserFbId: id }, { threadKey: { threadFbId: id } },
    { threadKey: { otherUserFbId: id } }, { threadKey: { otherUserID: id } }
  ]) assert.equal(getMessengerThreadId(item), id);
  assert.equal(getMessengerThreadId({ threadID: "not-an-id" }), "");
});
