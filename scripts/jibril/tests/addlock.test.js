"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-addlock-"));
process.env.JIBRIL_DATA_DIR = dataDir;
process.env.JIBRIL_SESSION_ID = "1";
const addlock = require("../commands/addlock");
const { canExecuteCommand, canonicalCommand } = require("../JIBRIL/command-access");

function apiMock() {
  const sent = [];
  let infoCalls = 0;
  let addCalls = 0;
  return {
    sent,
    get addCalls() { return addCalls; },
    sendMessage(message, threadID, callback) { sent.push({ message, threadID }); callback?.(null, { messageID: "sent" }); },
    addUserToGroup(uid, tid, callback) { addCalls++; callback(null, true); },
    getThreadInfo(tid, callback) { infoCalls++; callback(null, { participantIDs: infoCalls === 1 ? [] : ["123456789"] }); }
  };
}
async function runCommand(api, args, threadID = "222222222") {
  await addlock(api, { threadID, senderID: "999999999", messageID: "m1" },
    ["addlock", ...args], Date.now(), async () => ({}), async () => {}, {}, {}, {}, [], "888888888", [], [], {}, { isDeveloper: true });
}

test("Addlock exposes JIBRIL command and event interfaces", () => {
  assert.equal(typeof addlock, "function");
  assert.equal(typeof addlock.handleEvent, "function");
  assert.equal(typeof addlock.reconcile, "function");
});

test("Addlock saves direct UIDs and supports per-group configuration", async () => {
  const api = apiMock();
  await runCommand(api, ["123456789"]);
  let data = addlock._internals.readConfig();
  assert.equal(data.groups["222222222"].accounts[0].uid, "123456789");
  assert.equal(data.groups["222222222"].enabled, true);

  await runCommand(api, ["Group:333333333", "link", "987654321"]);
  data = addlock._internals.readConfig();
  assert.equal(data.groups["333333333"].accounts[0].uid, "987654321");
  assert.equal(data.groups["333333333"].enabled, true);
});


test("Addlock splits multiple UIDs supplied in one argument", async () => {
  const api = apiMock();
  await runCommand(api, ["123456789 987654321, 555555555"]);
  const accounts = addlock._internals.readConfig().groups["222222222"].accounts;
  assert.deepEqual(accounts.map(item => item.uid), ["123456789", "987654321", "555555555"]);
});

test("Addlock reacts to a member-leave event and verifies the API addition", async () => {
  const api = apiMock();
  const threadID = "444444444";
  await runCommand(api, ["123456789"], threadID);
  await addlock.handleEvent(api, {
    threadID,
    logMessageType: "log:unsubscribe",
    logMessageData: { leftParticipantFbId: "777777777" }
  }, () => ({}), () => {}, "888888888");
  const data = addlock._internals.readConfig();
  assert.equal(data.groups[threadID].lastStatus, "added_verified");
  assert.equal(data.groups[threadID].accounts.length, 0);
  assert.equal(api.addCalls, 1);
});

test("Addlock ignores a leave event when the bot itself leaves", async () => {
  const api = apiMock();
  await addlock.handleEvent(api, {
    threadID: "222222222",
    logMessageType: "log:unsubscribe",
    logMessageData: { leftParticipantFbId: "888888888" }
  }, () => ({}), () => {}, "888888888");
  assert.equal(api.addCalls, 0);
});

test("Addlock is developer-only and the old Addlok name is no longer registered", () => {
  assert.equal(canonicalCommand("addlock"), "addlock");
  assert.equal(canExecuteCommand({ cmd: "addlock", isDeveloper: true }), true);
  assert.equal(canExecuteCommand({ cmd: "addlock", isDeveloper: false }), false);
  assert.equal(canExecuteCommand({ cmd: "addlok", isDeveloper: true }), false);
});
