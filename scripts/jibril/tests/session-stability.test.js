"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { createSessionStabilityGuard } = require("../../../JIBRIL/session-stability");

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
