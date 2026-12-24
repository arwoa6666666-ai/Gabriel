"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-addlock-test-"));
process.env.JIBRIL_DATA_DIR = dataDir;
process.env.JIBRIL_SESSION_ID = "1";
const addlock = require("../commands/addlock");
const configFile = addlock._internals.CONFIG_FILE;
const threadID = "55555555555";
const botID = "12345678901";
const accountID = "11111111111";

function resetConfig(room = {}) {
  addlock._internals.writeConfig({
    version: 1,
    groups: {
      [threadID]: {
        enabled: true,
        accounts: [{ uid: accountID, source: "test" }],
        cursor: 0,
        ...room
      }
    }
  });
}

function event(messageID = "leave-event-1", type = "log:unsubscribe", leftUID = "99999999999") {
  return {
    threadID,
    messageID,
    logMessageType: type,
    logMessageData: { leftParticipantFbId: leftUID }
  };
}

function apiFixture({ failAdd = false, delayMs = 0 } = {}) {
  const members = new Set();
  const calls = [];
  return {
    calls,
    api: {
      getThreadInfo(tid, callback) {
        calls.push(["getThreadInfo", tid]);
        const value = { participantIDs: [...members] };
        if (delayMs) setTimeout(() => callback(null, value), delayMs);
        else callback(null, value);
      },
      addUserToGroup(uid, tid, callback) {
        calls.push(["addUserToGroup", uid, tid]);
        if (failAdd) return callback(new Error("temporary failure"));
        members.add(String(uid));
        if (delayMs) setTimeout(() => callback(null, { ok: true }), delayMs);
        else callback(null, { ok: true });
      }
    }
  };
}

test.after(() => {
  for (const timer of addlock._internals.roomRetryTimers.values()) clearTimeout(timer);
  fs.rmSync(dataDir, { recursive: true, force: true });
});

test("Addlock adds one saved account and consumes it only after membership verification", async () => {
  resetConfig();
  const fixture = apiFixture();

  await addlock.handleEvent(fixture.api, event(), () => ({}), () => {}, botID);

  const room = addlock._internals.readConfig().groups[threadID];
  assert.deepEqual(fixture.calls.map(call => call[0]), ["getThreadInfo", "addUserToGroup", "getThreadInfo"]);
  assert.equal(room.accounts.length, 0);
  assert.equal(room.lastStatus, "added_verified");
  assert.equal(room.lastAccount, accountID);
});

test("Addlock coalesces duplicate leave events while a room operation is in flight", async () => {
  resetConfig();
  const fixture = apiFixture({ delayMs: 15 });
  const sameEvent = event("same-event-id");

  await Promise.all([
    addlock.handleEvent(fixture.api, sameEvent, () => ({}), () => {}, botID),
    addlock.handleEvent(fixture.api, sameEvent, () => ({}), () => {}, botID)
  ]);

  assert.equal(fixture.calls.filter(call => call[0] === "addUserToGroup").length, 1);
  assert.equal(addlock._internals.readConfig().groups[threadID].lastStatus, "added_verified");
});

test("Addlock ignores a stale legacy busy flag and keeps the account after API failure", async () => {
  resetConfig({ busy: true, cursor: 2 });
  const fixture = apiFixture({ failAdd: true });

  await addlock.handleEvent(fixture.api, event("failed-event"), () => ({}), () => {}, botID);

  const room = addlock._internals.readConfig().groups[threadID];
  assert.equal(room.cursor, 2);
  assert.equal(room.accounts.length, 1);
  assert.equal(room.lastStatus, "failed");
  assert.match(room.lastError, /temporary failure/);
  for (const timer of addlock._internals.roomRetryTimers.values()) clearTimeout(timer);
  addlock._internals.roomRetryTimers.clear();
  addlock._internals.roomQueues.delete(threadID);
});

test("Addlock ignores non-leave events, bot departures and disabled rooms", async () => {
  resetConfig({ enabled: false });
  const fixture = apiFixture();

  await addlock.handleEvent(fixture.api, event("message-event", "message"), () => ({}), () => {}, botID);
  await addlock.handleEvent(fixture.api, event("bot-left", "log:unsubscribe", botID), () => ({}), () => {}, botID);
  await addlock.handleEvent(fixture.api, event("disabled-room"), () => ({}), () => {}, botID);

  assert.equal(fixture.calls.length, 0);
});
