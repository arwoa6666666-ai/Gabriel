"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { canExecuteCommand, canonicalCommand } = require("../../../JIBRIL/command-access");
const groupInfo = require("../commands/groupinfo");
const botInfo = require("../commands/botinfo");

test("Sifat read-only commands are registered as developer-only aliases", () => {
  for (const name of ["groupinfo", "boxinfo", "مجموعة", "botinfo", "binfo", "معلومات"]) {
    assert.equal(canExecuteCommand({ cmd: name, isDeveloper: true }), true, name);
    assert.equal(canExecuteCommand({ cmd: name, isDeveloper: false }), false, name);
  }
  assert.equal(canonicalCommand("boxinfo"), "groupinfo");
});

test("Sifat groupinfo reads metadata and sends a reply without mutating the group", async () => {
  let sent = "";
  let mutations = 0;
  const api = {
    async getThreadInfo(threadID) {
      return { threadID, threadName: "Test Group", participantIDs: ["1", "2", "3"], adminIDs: [{ id: "1" }], emoji: "🕊️", approvalMode: true };
    },
    sendMessage(body, threadID, callback) {
      sent = body;
      callback(null, { messageID: "reply-1" });
    },
    removeUserFromGroup() { mutations++; },
    changeNickname() { mutations++; },
    setTitle() { mutations++; }
  };
  await groupInfo(api, { threadID: "12345", messageID: "m1" }, [], 0, async () => ({}), async () => {}, {}, {}, {}, [], "1", [], [], {}, { isDeveloper: true });
  assert.match(sent, /Test Group/);
  assert.match(sent, /الأعضاء: 3/);
  assert.equal(mutations, 0);
});

test("Sifat botinfo reports local process diagnostics without shell or network access", async () => {
  let sent = "";
  const api = {
    getCurrentUserID: () => "12345",
    sendMessage(body, threadID, callback) {
      sent = body;
      callback(null, { messageID: "reply-2" });
    }
  };
  await botInfo(api, { threadID: "12345", messageID: "m2" }, [], 0, async () => ({}), async () => {}, {}, {}, {}, [], "12345", [], [], {}, { isDeveloper: true });
  assert.match(sent, /nexus-fca/);
  assert.match(sent, /Node.js/);
  assert.match(sent, /RAM/);
});
