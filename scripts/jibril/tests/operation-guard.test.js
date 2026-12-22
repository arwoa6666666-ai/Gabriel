"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const { installOperationGuard } = require("../../../JIBRIL/operation-guard");

test("operation guard coalesces concurrent getThreadInfo calls", async () => {
  let calls = 0;
  const api = {
    getThreadInfo(id, callback) {
      calls++;
      setTimeout(() => callback(null, { threadID: id }), 15);
    }
  };
  installOperationGuard(api, { minGapMs: 0 });
  const [first, second] = await Promise.all([
    api.getThreadInfo("123456789"),
    api.getThreadInfo("123456789")
  ]);
  assert.equal(calls, 1);
  assert.deepEqual(first, second);
});

test("operation guard serializes group reads and nickname changes", async () => {
  let active = 0;
  let maxActive = 0;
  const api = {
    getThreadInfo(id, callback) {
      active++;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => { active--; callback(null, { threadID: id }); }, 10);
    },
    changeNickname(name, tid, uid, callback) {
      active++;
      maxActive = Math.max(maxActive, active);
      setTimeout(() => { active--; callback(null, true); }, 10);
    }
  };
  installOperationGuard(api, { minGapMs: 0 });
  await Promise.all([
    api.getThreadInfo("123456789"),
    api.changeNickname("JIBRIL", "123456789", "987654321")
  ]);
  assert.equal(maxActive, 1);
});

test("operation guard keeps callback and promise call styles", async () => {
  const api = {
    getThreadInfo(id, callback) { callback(null, { threadID: id }); }
  };
  installOperationGuard(api, { minGapMs: 0 });
  const promiseResult = await api.getThreadInfo("111111111");
  assert.equal(promiseResult.threadID, "111111111");
  const callbackResult = await new Promise((resolve, reject) => {
    api.getThreadInfo("222222222", (error, value) => error ? reject(error) : resolve(value));
  });
  assert.equal(callbackResult.threadID, "222222222");
});


test("operation guard serializes addUserToGroup with group reads", async () => {
  let active = 0;
  let maxActive = 0;
  const calls = [];
  const api = {
    getThreadInfo(id, callback) {
      active++;
      maxActive = Math.max(maxActive, active);
      calls.push("read");
      setTimeout(() => { active--; callback(null, { threadID: id }); }, 10);
    },
    addUserToGroup(uid, tid, callback) {
      active++;
      maxActive = Math.max(maxActive, active);
      calls.push("add");
      setTimeout(() => { active--; callback(null, true); }, 10);
    }
  };
  installOperationGuard(api, { minGapMs: 0 });
  await Promise.all([
    api.getThreadInfo("123456789"),
    api.addUserToGroup("987654321", "123456789")
  ]);
  assert.equal(maxActive, 1);
  assert.deepEqual(calls.sort(), ["add", "read"]);
});
