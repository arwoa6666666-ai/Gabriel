"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSessionStabilityGuard, createGuardedApi } = require("../../../JIBRIL/session-stability");

test("rate-limit activates a cooldown and blocks work until it expires", () => {
  let time = 1000;
  const guard = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 5000, maxCooldownMs: 20000 });
  assert.equal(guard.canRun(), true);
  const state = guard.pause("rateLimit");
  assert.equal(state.paused, true);
  assert.equal(state.remainingMs, 5000);
  assert.equal(guard.canRun(), false);
  time += 5000;
  assert.equal(guard.canRun(), true);
  assert.equal(guard.snapshot().paused, false);
});

test("repeated rate limits increase cooldown with a hard maximum", () => {
  let time = 10000;
  const guard = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 5000, maxCooldownMs: 12000 });
  assert.equal(guard.pause("first").remainingMs, 5000);
  time += 5000;
  assert.equal(guard.pause("second").remainingMs, 10000);
  time += 10000;
  assert.equal(guard.pause("third").remainingMs, 12000);
});

test("repeated signals during one cooldown do not keep extending it", () => {
  let time = 20000;
  const guard = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 5000 });
  guard.pause("rateLimit");
  time += 1000;
  assert.equal(guard.pause("rateLimit").remainingMs, 4000);
});

test("guard blocks outgoing API calls during cooldown but allows read-only session checks", async () => {
  const guard = createSessionStabilityGuard({ baseCooldownMs: 5000 });
  const calls = [];
  const api = createGuardedApi({
    sendMessage: (...args) => { calls.push(args); },
    getAppState: () => [{ key: "c_user" }]
  }, guard);
  guard.pause("rateLimit");
  assert.deepEqual(api.getAppState(), [{ key: "c_user" }]);
  let callbackError;
  api.sendMessage("hello", "thread", error => { callbackError = error; });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(callbackError.code, "JIBRIL_SESSION_COOLDOWN");
  assert.equal(calls.length, 0);
});

test("guarded API resumes outgoing calls when cooldown expires", () => {
  let time = 1000;
  const guard = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 1000 });
  let sent = false;
  const api = createGuardedApi({ sendMessage: () => { sent = true; } }, guard);
  guard.pause("rateLimit");
  time += 1000;
  api.sendMessage("hello", "thread");
  assert.equal(sent, true);
});

test("active cooldown is restored after a process restart", () => {
  let time = 30000;
  const first = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 10000 });
  const saved = first.pause("rateLimit");
  time += 2000;
  const restarted = createSessionStabilityGuard({ now: () => time, baseCooldownMs: 10000, initialState: saved });
  assert.equal(restarted.canRun(), false);
  assert.equal(restarted.snapshot().remainingMs, 8000);
  time += 8000;
  assert.equal(restarted.canRun(), true);
});
