"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { normalizeData } = require("../JIBRIL/data-store");
const { canonicalCommand, canExecuteCommand, ALLOWED_COMMANDS } = require("../JIBRIL/command-access");
const nm = require("../commands/nm");
const info = require("../commands/info");
const prefixCommand = require("../commands/prefix");
const unsendCommand = require("../commands/unsend");

function fakeApi() {
  const sent = [];
  return {
    sent,
    sendMessage(body, threadID, callback) {
      sent.push({ body, threadID: String(threadID) });
      if (typeof callback === "function") callback(null, { messageID: "sent-1" });
      return undefined;
    },
    getCurrentUserID() { return "12345678901"; }
  };
}

test("data store normalizes IDs, prefix, nickname guards and addlok entries", () => {
  const value = normalizeData({
    prefix: "!",
    owners: ["123456", "invalid", "123456"],
    nmGuard: {
      "123456": { title: "  فريق جبريل  ", intervalMs: 500 },
      bad: { title: "ignored", intervalMs: 1000 }
    },
    addlok: { rooms: { "123456": { enabled: true } }, list: [
      { uid: "987654", name: "User" },
      { uid: "not-an-id", name: "Bad" },
      { uid: "987654", name: "Duplicate" }
    ] }
  });

  assert.equal(value.prefix, "!");
  assert.deepEqual(value.owners, ["123456"]);
  assert.deepEqual(Object.keys(value.nmGuard), ["123456"]);
  assert.equal(value.nmGuard["123456"].intervalMs, 1000);
  assert.deepEqual(value.addlok.list, [{ uid: "987654", name: "User" }]);
  assert.equal(value.addlok.rooms["123456"].enabled, true);
});

test("command access resolves Arabic and English aliases and rejects non-developers", () => {
  assert.equal(canonicalCommand("delete"), "unsend");
  assert.equal(canonicalCommand("الأوامر"), "commands");
  assert.equal(canonicalCommand("بادئة"), "prefix");
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: false }), false);
  assert.equal(canExecuteCommand({ cmd: "unknown", isDeveloper: true }), false);
  assert.deepEqual([...ALLOWED_COMMANDS].sort(), ["commands", "prefix", "nik", "nm", "info", "unsend", "song", "addlock", "devil", "admin", "groupinfo", "botinfo"].sort());
});

test("nm interval parser handles seconds and minutes and rejects invalid values", () => {
  assert.equal(nm._internals.parseInterval("30s"), 30000);
  assert.equal(nm._internals.parseInterval("2m"), 120000);
  assert.equal(nm._internals.parseInterval("5d"), 300000);
  assert.equal(nm._internals.parseInterval("0s"), null);
  assert.equal(nm._internals.parseInterval("hello"), null);
});

test("info formatter displays day and clock values", () => {
  assert.equal(info._internals.formatDuration(90061000), "1 يوم، 01:01:01");
  assert.equal(info._internals.formatBytes(1024 * 1024), "1.0 MB");
});

test("prefix command persists the new prefix and updates GoatBot's live prefix", async () => {
  const api = fakeApi();
  const previous = global.GoatBot;
  global.GoatBot = { config: { prefix: "/" } };
  let saved = { prefix: "/" };

  await prefixCommand(api, { senderID: "12345678901", threadID: "55555", messageID: "m1" }, ["prefix", "!"], Date.now(),
    async () => saved,
    async value => { saved = value; }, {}, { DEV_IDS: ["12345678901"] }, {}, [], "12345678901", [], [], {}, { isDeveloper: true });

  assert.equal(saved.prefix, "!");
  assert.equal(global.GoatBot.config.prefix, "!");
  assert.match(api.sent[0].body, /!/);
  global.GoatBot = previous;
});

test("unsend calls the FCA callback signature and only accepts a bot-authored reply", async () => {
  let deleted = null;
  const api = {
    getCurrentUserID() { return "12345678901"; },
    unsendMessage(messageID, callback) {
      assert.equal(typeof callback, "function");
      deleted = messageID;
      callback(null);
    }
  };

  const result = await unsendCommand(api, {
    threadID: "77777",
    messageReply: { messageID: "bot-message", senderID: "12345678901", threadID: "77777" }
  }, ["unsend"], Date.now(), null, null, {}, {}, {}, [], "12345678901", [], [], {}, { isDeveloper: true });
  assert.equal(result, true);
  assert.equal(deleted, "bot-message");
});

test("all shipped Jibril command adapters are present", () => {
  const directory = path.resolve(__dirname, "../../cmds");
  const fs = require("node:fs");
  const files = fs.readdirSync(directory).filter(file => file.endsWith(".js")).sort();
  assert.deepEqual(files, ["addlock.js", "admin.js", "botinfo.js", "commands.js", "devil.js", "groupinfo.js", "info.js", "nik.js", "nm.js", "prefix.js", "song.js", "unsend.js"]);
  for (const file of files) {
    const command = require(path.join(directory, file));
    assert.equal(typeof command.onStart, "function", `${file} must export onStart`);
    assert.equal(command.config.category, "جبريل");
    assert.equal(command.config.role, 0);
  }
});

test("current JIBRIL commands are developer-only and expose required hooks", () => {
  const addlock = require("../commands/addlock");
  const admin = require("../commands/admin");
  const devil = require("../commands/devil");
  const groupinfo = require("../commands/groupinfo");
  const botinfo = require("../commands/botinfo");
  for (const command of [addlock, admin, devil, groupinfo, botinfo]) assert.equal(typeof command, "function");
  assert.equal(typeof addlock.handleGroupLeave, "function");
  assert.equal(typeof devil.handleMessage, "function");
  assert.equal(canExecuteCommand({ cmd: "ديفل", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "addlock", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "admin", isDeveloper: false }), false);
});
