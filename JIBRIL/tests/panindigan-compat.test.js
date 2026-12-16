"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { createCompat } = require("../panindigan-compat");

test("compatibility bridge translates legacy message, reply, and reaction calls", async () => {
  const calls = [];
  const client = {
    sendMessage: async (...args) => { calls.push(["send", ...args]); return { messageId: "m1", threadId: "t1" }; },
    sendReply: async (...args) => { calls.push(["reply", ...args]); return { messageId: "m2", threadId: "t1" }; },
    addReaction: async (...args) => calls.push(["react", ...args]),
    on() {},
    getCurrentUserId: () => "12345"
  };
  const api = createCompat(client);
  const sent = await api.sendMessage("hello", "t1");
  assert.equal(sent.messageID, "m1");
  await api.sendMessage("answer", "t1", null, "quoted");
  await api.setMessageReaction("❤️", "m1", "t1");
  assert.deepEqual(calls.map(call => call[0]), ["send", "reply", "react"]);
  assert.equal(api.getCurrentUserID(), "12345");
});

test("compatibility bridge converts message and participant-leave events", async () => {
  const listeners = new Map();
  const client = { on(name, handler) { listeners.set(name, handler); } };
  const api = createCompat(client);
  const events = [];
  api.listenMqtt((error, event) => events.push({ error, event }));
  listeners.get("message")({ senderId: "10", threadId: "20", messageId: "30", body: "hi", isGroup: true });
  listeners.get("participant_leave")({ senderId: "10", threadId: "20", removedIds: ["10"] });
  assert.equal(events[0].event.type, "message");
  assert.equal(events[0].event.threadID, "20");
  assert.equal(events[1].event.logMessageType, "log:unsubscribe");
  assert.equal(events[1].event.logMessageData.leftParticipantFbId, "10");
});
