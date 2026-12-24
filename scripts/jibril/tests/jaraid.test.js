"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const jarayed = require("../../../commands/jaraid");
const { normalizeData } = require("../../../JIBRIL/data-store");
const { canonicalCommand, canExecuteCommand } = require("../../../JIBRIL/command-access");

test("Jarayed is a developer-only Arabic command", () => {
  assert.equal(canonicalCommand("جرائد"), "jaraid");
  assert.equal(canExecuteCommand({ cmd: "جرائد", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "جرائد", isDeveloper: false }), false);
});

test("Jarayed random interval stays between three and seven minutes", () => {
  for (let i = 0; i < 100; i++) {
    const delay = jarayed._internals.randomDelay();
    assert.ok(delay >= 180000 && delay <= 420000);
  }
});

test("data store retains Jarayed room state and caps logs at 100", () => {
  const logs = Array.from({ length: 105 }, (_, i) => ({
    threadID: "123456",
    at: new Date(i).toISOString(),
    ok: true,
    message: "message " + i
  }));
  const data = normalizeData({
    jarayed: {
      rooms: { "123456": { enabled: true, message: "رسالة", startedAt: "2026-12-25T00:00:00.000Z" } },
      logs
    }
  });
  assert.equal(data.jarayed.rooms["123456"].enabled, true);
  assert.equal(data.jarayed.rooms["123456"].message, "رسالة");
  assert.equal(data.jarayed.logs.length, 100);
  assert.equal(data.jarayed.logs[0].message, "message 5");
});

test("Jarayed starts, records, and stops in the current group", async () => {
  let saved = {};
  const sent = [];
  const api = {
    sendMessage(message, threadID, callback) {
      sent.push({ message, threadID: String(threadID) });
      if (typeof callback === "function") callback(null, { messageID: "m1" });
    }
  };
  const loadData = async () => saved;
  const saveData = async value => { saved = normalizeData(value); };
  const event = { threadID: "123456", messageID: "cmd1" };

  await jarayed(api, event, ["جرائد", "رسالة", "تجريبية"], Date.now(),
    loadData, saveData, {}, {}, {}, [], "999999", [], [], {}, { isDeveloper: true });

  assert.equal(sent[0].message, "رسالة تجريبية");
  assert.equal(saved.jarayed.rooms["123456"].enabled, true);
  assert.equal(saved.jarayed.logs.length, 1);

  await jarayed(api, event, ["جرائد", "ايقاف"], Date.now(),
    loadData, saveData, {}, {}, {}, [], "999999", [], [], {}, { isDeveloper: true });

  assert.equal(saved.jarayed.rooms["123456"].enabled, false);
});
