"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const commandsDir = path.resolve(__dirname, "../../commands");

test("only the approved maintenance commands are present", () => {
  const files = fs.readdirSync(commandsDir).filter(name => name.endsWith(".js")).sort();
  assert.deepEqual(files, ["addlock.js", "atomic.js", "commands.js", "devil.js", "nik.js", "nm.js", "prefix.js", "unsend.js", "uptime.js",
    "yt.js"]);
});


test("Atomic is an independent developer-only command", () => {
  const { canonicalCommand, canExecuteCommand, ALLOWED_COMMANDS } = require("../command-access");
  const atomic = require("../../commands/atomic");

  assert.equal(typeof atomic, "function");
  assert.equal(typeof atomic.handleMessage, "function");
  assert.equal(typeof atomic.restoreRooms, "function");
  assert.equal(ALLOWED_COMMANDS.has("atomic"), true);
  assert.equal(canonicalCommand("اتوميك"), "atomic");
  assert.equal(canonicalCommand("اتومك"), "atomic");
  assert.equal(canExecuteCommand({ cmd: "atomic", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "atomic", isDeveloper: false }), false);
  assert.equal(atomic._internals.isAwake({
    savedIds: new Set(["123456"]),
    lastSavedActivity: Date.now(),
    lastOtherActivity: Date.now()
  }), true);
});

test("Unsend and delete aliases are developer-only", () => {
  const { canonicalCommand, canExecuteCommand, ALLOWED_COMMANDS } = require("../command-access");
  const unsend = require("../../commands/unsend");

  assert.equal(typeof unsend, "function");
  assert.deepEqual(unsend.aliases, ["delete"]);
  assert.equal(ALLOWED_COMMANDS.has("unsend"), true);
  assert.equal(canonicalCommand("delete"), "unsend");
  assert.equal(canExecuteCommand({ cmd: "unsend", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "unsend", isDeveloper: false }), false);
  assert.equal(canExecuteCommand({ cmd: "delete", isDeveloper: false }), false);
});

test("Devil exposes its timer parser and aliases", () => {
  const devil = require("../../commands/devil");
  assert.deepEqual(devil.aliases, ["devil"]);
  assert.deepEqual(devil._internals.parseTimer(["56s"]), { mode: "fixed", min: 56000, max: 56000 });
  assert.deepEqual(devil._internals.parseTimer(["25s", "48s"]), { mode: "range", min: 25000, max: 48000 });
  assert.deepEqual(devil._internals.parseTimer(["1d"]), { mode: "window", min: 12000, max: 60000 });
  assert.equal(devil.tuning.silenceMs, 960000);
  assert.equal(devil.tuning.pauseMs, 0);
});

test("Nik command exposes developer-only group nickname protection", () => {
  const nik = require("../../commands/nik");
  assert.deepEqual(nik.aliases, ["nik", "كنيات"]);
  assert.equal(nik.tuning.CHANGE_GAP, 1000);
  assert.equal(nik.tuning.PROTECT_INTERVAL, 30000);
  assert.equal(typeof nik.resumeAll, "function");
});


test("Nm exposes developer-only group-name protection", () => {
  const nm = require("../../commands/nm");
  assert.deepEqual(nm.aliases, ["nm", "اسم"]);
  assert.equal(typeof nm.resumeAll, "function");
  assert.equal(nm._internals.parseInterval("30s"), 30000);
});


test("Prefix and Uptime commands expose the requested aliases and helpers", () => {
  const prefix = require("../../commands/prefix");
  const uptime = require("../../commands/uptime");
  assert.deepEqual(prefix.aliases, ["prefix", "بادئة", "بادئه"]);
  assert.deepEqual(uptime.aliases, ["uptime", "ابتايم", "تشغيل"]);
  assert.equal(uptime._internals.formatDuration(90061000), "1 يوم، 01:01:01");
  assert.equal(uptime._internals.formatDuration(65000), "0 يوم، 00:01:05");
  assert.equal(uptime._internals.formatBytes(1024 * 1024), "1.0 MB");
  assert.equal(typeof uptime._internals.getMetrics, "function");
});

test("Prefix changes and persists the prefix only for developers", async () => {
  const prefix = require("../../commands/prefix");
  const saved = { prefix: "/" };
  const messages = [];
  const api = { sendMessage(body, threadID, callback) { messages.push(String(body)); callback?.(null, { messageID: "reply" }); } };
  await prefix(api, { threadID: "thread", senderID: "dev-1", messageID: "m1" }, ["prefix", "#####"], 0,
    async () => saved, value => Object.assign(saved, value), {}, { DEV_IDS: ["dev-1"] }, {}, [], "bot", [], [], {}, { isDeveloper: true });
  assert.equal(saved.prefix, "#####");
  assert.match(messages.join("\n"), /تم تغيير البادئة/);

  const before = saved.prefix;
  await prefix(api, { threadID: "thread", senderID: "other", messageID: "m2" }, ["prefix", "!"], 0,
    async () => saved, value => Object.assign(saved, value), {}, { DEV_IDS: ["dev-1"] }, {}, [], "bot", [], [], {}, { isDeveloper: false });
  assert.equal(saved.prefix, before);
  assert.match(messages.join("\n"), /للمطورين فقط/);
});

test("Uptime sends a readable text report and never generates or sends an image", async () => {
  const uptime = require("../../commands/uptime");
  const sent = [];
  const api = {
    sendMessage(body, threadID, callback, replyTo) {
      sent.push({ body: String(body), threadID: String(threadID), replyTo });
      callback?.(null, { messageID: "uptime-reply" });
    }
  };
  await uptime(api, { threadID: "group-1", messageID: "source-1" }, ["uptime"], Date.now() - 65000);
  assert.equal(sent.length, 1);
  assert.match(sent[0].body, /جبريل · UPTIME/);
  assert.match(sent[0].body, /مدة تشغيل البوت/);
  assert.match(sent[0].body, /Node\.js/);
  assert.doesNotMatch(sent[0].body, /data:image|https?:\/\//);
  assert.equal(sent[0].threadID, "group-1");
  assert.equal(sent[0].replyTo, "source-1");
});


test("Arabic command-list aliases resolve to the registered commands handler", () => {
  const { canonicalCommand, canExecuteCommand } = require("../command-access");
  const commands = require("../../commands/commands");
  assert.equal(commands.aliases.includes("help"), true);
  assert.equal(canonicalCommand("help"), "commands");
  assert.equal(canonicalCommand("اوامر"), "commands");
  assert.equal(canonicalCommand("الأوامر"), "commands");
  assert.equal(canExecuteCommand({ cmd: "اوامر", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "اوامر", isDeveloper: false }), false);
  assert.equal(canExecuteCommand({ cmd: "help", isDeveloper: false }), false);
});

test("Devilpv private command and all aliases are completely retired", () => {
  assert.equal(fs.existsSync(path.join(commandsDir, "devilpv.js")), false);
  const { ALLOWED_COMMANDS, DEVELOPER_COMMANDS, COMMAND_ALIASES, canonicalCommand } = require("../command-access");

  for (const name of ["devilpv", "dpv", "ديفل خاص"]) {
    assert.equal(ALLOWED_COMMANDS.has(name), false);
    assert.equal(DEVELOPER_COMMANDS.has(name), false);
    assert.equal(COMMAND_ALIASES.has(name), false);
    assert.equal(canonicalCommand(name), name);
  }
});
