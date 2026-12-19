"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");

const { normalizeData } = require("../JIBRIL/data-store");
const { canonicalCommand, canExecuteCommand, ALLOWED_COMMANDS } = require("../JIBRIL/command-access");
const nm = require("../commands/nm");
const info = require("../commands/info");
const atomicCommand = require("../commands/atomic");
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
  assert.equal(canonicalCommand("uptime"), "info");
  assert.equal(canonicalCommand("ابتايم"), "info");
  assert.equal(canExecuteCommand({ cmd: "uptime", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: false }), false);
  assert.equal(canExecuteCommand({ cmd: "unknown", isDeveloper: true }), false);
  assert.deepEqual([...ALLOWED_COMMANDS].sort(), ["commands", "nm", "nik", "prefix", "song", "unsend", "info", "addlok", "atomic", "devil"].sort());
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

test("all ten Jibril command adapters are shipped", () => {
  const directory = path.resolve(__dirname, "../../cmds");
  const fs = require("node:fs");
  const files = fs.readdirSync(directory).filter(file => file.endsWith(".js")).sort();
  assert.deepEqual(files, ["addlok.js", "atomic.js", "commands.js", "devil.js", "info.js", "nik.js", "nm.js", "prefix.js", "song.js", "unsend.js"]);
  for (const file of files) {
    const command = require(path.join(directory, file));
    assert.equal(typeof command.onStart, "function", `${file} must export onStart`);
    assert.equal(command.config.category, "جبريل");
    assert.equal(command.config.role, 0);
  }
});

test("new legacy Jibril commands are developer-only and expose event hooks where needed", () => {
  const addlok = require("../commands/addlok");
  const atomic = require("../commands/atomic");
  const devil = require("../commands/devil");
  assert.equal(typeof addlok, "function");
  assert.equal(typeof addlok.handleEvent, "function");
  assert.equal(typeof atomic, "function");
  assert.equal(typeof devil, "function");
  assert.equal(typeof devil.handleMessage, "function");
  assert.equal(canExecuteCommand({ cmd: "ديفل", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "addlock", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "atomic", isDeveloper: false }), false);
});

test("YouTube song command exposes yt-dlp helpers and parses durations", () => {
  const song = require("../commands/song");
  const api = song._internals;

  assert.equal(typeof api.search, "function");
  assert.equal(typeof api.download, "function");
  assert.equal(api.parseDuration("1:02:03"), 3723);
  assert.equal(api.parseDuration("3:42"), 222);
  assert.equal(api.parseDuration(222), 222);
  assert.equal(api.parseDuration("invalid"), 0);
  assert.equal(api.formatDuration(222), "3:42");
});

test("data store migrates legacy Atomic intervals and keeps saved IDs", () => {
  const data = normalizeData({
    atomic: {
      rooms: {
        "123456": {
          message: "رسالة جبريل", interval: 60000,
          savedIds: ["987654", "bad", "987654"], enabled: true
        },
        "654321": {
          message: "رسالة أخرى", timer: { minMs: 10000, maxMs: 30000 },
          savedIds: ["111111"], enabled: false
        },
        invalid: { message: "تجاهل", interval: 60000, enabled: true }
      }
    }
  });
  assert.equal(data.atomic.rooms["123456"].message, "رسالة جبريل");
  assert.deepEqual(data.atomic.rooms["123456"].timer, { minMs: 60000, maxMs: 60000 });
  assert.deepEqual(data.atomic.rooms["123456"].savedIds, ["987654"]);
  assert.equal(data.atomic.rooms["123456"].enabled, true);
  assert.deepEqual(data.atomic.rooms["654321"].timer, { minMs: 10000, maxMs: 30000 });
  assert.equal(data.atomic.rooms.invalid, undefined);
});

test("Atomic can add a replied-to member and remove the saved ID", async () => {
  const api = fakeApi();
  let saved = normalizeData({});
  const loadData = async () => saved;
  const saveData = async value => { saved = normalizeData(value); };

  await atomicCommand(api, {
    threadID: "55555", messageReply: { senderID: "123456" }, messageID: "atomic-add"
  }, ["atomic", "add"], Date.now(), loadData, saveData, {}, {}, {}, [], "999999",
  [], [], {}, { isDeveloper: true });
  assert.deepEqual(saved.atomic.rooms["55555"].savedIds, ["123456"]);

  await atomicCommand(api, {
    threadID: "55555", messageID: "atomic-remove"
  }, ["atomic", "remove", "123456"], Date.now(), loadData, saveData, {}, {}, {}, [], "999999",
  [], [], {}, { isDeveloper: true });
  assert.deepEqual(saved.atomic.rooms["55555"].savedIds, []);
  assert.match(api.sent[0].body, /إضافة/);
  assert.match(api.sent[1].body, /حذف/);
});

test("Atomic timer parser accepts fixed intervals and bounded ranges", () => {
  assert.deepEqual(atomicCommand._internals.parseTimer(["30s"]), { minMs: 30000, maxMs: 30000 });
  assert.deepEqual(atomicCommand._internals.parseTimer(["20s", "40s"]), { minMs: 20000, maxMs: 40000 });
  assert.equal(atomicCommand._internals.parseTimer(["40s", "20s"]), null);
});

test("Addlok performs the real addUserToGroup call after only a 1ms local delay", async () => {
  const addlok = require("../commands/addlok");
  assert.equal(addlok._internals.ADD_DELAY_MS, 1);
  const calls = [];
  let saved = normalizeData({
    addlok: {
      list: [{ uid: "987654321", name: "Saved account" }],
      rooms: { "55555": { enabled: true, cursor: 0 } }
    }
  });
  const api = {
    addUserToGroup(uid, tid, callback) {
      calls.push({ uid, tid, at: Date.now() });
      callback(null, { success: true });
    }
  };
  const started = Date.now();
  await addlok.handleEvent(api, {
    threadID: "55555",
    logMessageType: "log:unsubscribe",
    logMessageData: { leftParticipantFbId: "123456789" }
  }, async () => saved, async value => { saved = normalizeData(value); }, "111111111");
  assert.equal(calls.length, 1);
  assert.deepEqual({ uid: calls[0].uid, tid: calls[0].tid }, { uid: "987654321", tid: "55555" });
  assert.equal(saved.addlok.rooms["55555"].cursor, 0);
  assert.equal(saved.addlok.rooms["55555"].lastAddedAt > 0, true);
  assert.equal(saved.addlok.rooms["55555"].busy, false);
  assert.ok(Date.now() - started < 1000, "local delay and mocked add call should complete without the former 2.5s wait");
});
