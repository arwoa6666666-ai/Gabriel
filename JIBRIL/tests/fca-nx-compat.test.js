"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createFcaNxCompat } = require("../fca-nx-compat");

function baseApi(extra = {}) {
  return {
    sendMessage() {},
    listenMqtt() {},
    getCurrentUserID: () => "123456789",
    getAppState: () => [{ key: "c_user", value: "123456789" }],
    ...extra
  };
}

test("fca-nx compatibility keeps required API and adds getUID alias", () => {
  const api = createFcaNxCompat(baseApi({ getUserID: value => `uid:${value}` }));
  assert.equal(api.getUID("example"), "uid:example");
  assert.equal(api.getCurrentUserID(), "123456789");
  assert.deepEqual(api.getAppState(), [{ key: "c_user", value: "123456789" }]);
});

test("fca-nx compatibility maps nested account/user functions", () => {
  const api = createFcaNxCompat(baseApi({
    getCurrentUserID: undefined,
    getAppState: undefined,
    account: {
      getCurrentUserID: () => "987654321",
      getAppState: () => []
    },
    users: { getID: value => `found:${value}` }
  }));
  assert.equal(api.getCurrentUserID(), "987654321");
  assert.deepEqual(api.getAppState(), []);
  assert.equal(api.getUID("name"), "found:name");
});

test("legacy group-name aliases use fca-nx setTitle", async () => {
  const calls = [];
  const api = createFcaNxCompat(baseApi({
    setTitle: async (...args) => { calls.push(args); return true; }
  }));
  await api.gcname("New title", "12345");
  assert.deepEqual(calls, [["New title", "12345", undefined]]);
});

test("reaction wrapper does not mistake the legacy threadID for a callback", async () => {
  const calls = [];
  const api = createFcaNxCompat(baseApi({
    setMessageReaction: async (...args) => { calls.push(args); return "ok"; }
  }));
  const callback = () => {};
  const result = await api.setMessageReaction("❤️", "message-1", "thread-1", callback);
  assert.equal(result, "ok");
  assert.equal(calls.length, 1);
  assert.deepEqual(calls[0].slice(0, 2), ["❤️", "message-1"]);
  assert.equal(calls[0][2], callback);
});

test("fca-nx compatibility rejects incomplete login APIs", () => {
  assert.throws(() => createFcaNxCompat({ sendMessage() {} }), /missing required methods/);
});
