"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { startCooldownError } = require("../session-start-guard");

test("restart cooldown is checked before a running session can be stopped", () => {
  const starts = new Map([["1", 1_000_000]]);
  const blocked = startCooldownError("1", 1_060_000, starts, 300_000, 90_000);
  assert.match(blocked, /انتظر 240 ثانية/);
  assert.equal(starts.get("1"), 1_000_000);
});

test("inter-session delay remains enforced independently of per-session cooldown", () => {
  const starts = new Map([["1", 1_000_000], ["2", 1_050_000]]);
  const blocked = startCooldownError("1", 1_400_000, starts, 300_000, 90_000);
  assert.match(blocked, /انتظر 40 ثانية/);
});

test("a restart is allowed after both cooldowns have elapsed", () => {
  const starts = new Map([["1", 1_000_000], ["2", 1_050_000]]);
  assert.equal(startCooldownError("1", 1_500_000, starts, 300_000, 90_000), null);
});
