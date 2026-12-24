"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const addlok = require("../commands/addlock");

function fixture({ busy = false, cursor = 0 } = {}) {
  const data = {
    addlok: {
      list: [{ uid: "11111111111", name: "one" }, { uid: "22222222222", name: "two" }],
      rooms: { "55555555555": { enabled: true, busy, cursor } }
    }
  };
  let saves = 0;
  return {
    data,
    get saves() { return saves; },
    loadData: () => data,
    saveData: value => { saves++; assert.equal(value, data); }
  };
}

function leaveEvent() {
  return {
    threadID: "55555555555",
    logMessageType: "log:unsubscribe",
    logMessageData: { leftParticipantFbId: "99999999999" }
  };
}

test("Addlok starts the API before any disk save and persists timing after completion", async () => {
  const state = fixture();
  const calls = [];
  const api = {
    addUserToGroup(uid, tid, callback) {
      calls.push({ uid, tid });
      assert.equal(state.saves, 0, "must not write the busy flag before the API request");
      callback(null, { ok: true });
    }
  };

  await addlok.handleEvent(api, leaveEvent(), state.loadData, state.saveData, "12345678901");

  assert.deepEqual(calls, [{ uid: "11111111111", tid: "55555555555" }]);
  assert.equal(state.data.addlok.rooms["55555555555"].cursor, 1);
  assert.equal(state.data.addlok.rooms["55555555555"].busy, false);
  assert.equal(state.data.addlok.rooms["55555555555"].lastApiStatus, "completed");
  assert.equal(typeof state.data.addlok.rooms["55555555555"].lastApiResponseMs, "number");
  assert.equal(typeof state.data.addlok.rooms["55555555555"].lastEventToApiMs, "number");
  assert.equal(typeof state.data.addlok.rooms["55555555555"].lastHandlerMs, "number");
  assert.equal(state.saves, 1);
});

test("Addlok coalesces simultaneous leave events in the same room", async () => {
  const state = fixture();
  let calls = 0;
  let finish;
  const api = {
    addUserToGroup(uid, tid, callback) {
      calls++;
      finish = callback;
    }
  };

  const first = addlok.handleEvent(api, leaveEvent(), state.loadData, state.saveData, "12345678901");
  const second = addlok.handleEvent(api, leaveEvent(), state.loadData, state.saveData, "12345678901");
  assert.equal(calls, 1);
  finish(null, { ok: true });
  await Promise.all([first, second]);
  assert.equal(state.data.addlok.rooms["55555555555"].cursor, 1);
});

test("Addlok ignores a stale persisted busy flag and does not advance cursor on API failure", async () => {
  const state = fixture({ busy: true, cursor: 0 });
  const api = {
    addUserToGroup(uid, tid, callback) {
      callback(new Error("temporary failure"));
    }
  };

  await addlok.handleEvent(api, leaveEvent(), state.loadData, state.saveData, "12345678901");

  const room = state.data.addlok.rooms["55555555555"];
  assert.equal(room.cursor, 0);
  assert.equal(room.busy, false);
  assert.equal(room.lastApiStatus, "failed");
  assert.match(room.lastApiError, /temporary failure/);
});

test("Addlok ignores non-leave events, bot departures and disabled rooms", async () => {
  const state = fixture();
  let calls = 0;
  const api = { addUserToGroup() { calls++; } };

  await addlok.handleEvent(api, { ...leaveEvent(), logMessageType: "message" }, state.loadData, state.saveData, "12345678901");
  await addlok.handleEvent(api, { ...leaveEvent(), logMessageData: { leftParticipantFbId: "12345678901" } }, state.loadData, state.saveData, "12345678901");
  state.data.addlok.rooms["55555555555"].enabled = false;
  await addlok.handleEvent(api, leaveEvent(), state.loadData, state.saveData, "12345678901");

  assert.equal(calls, 0);
  assert.equal(state.saves, 0);
});
