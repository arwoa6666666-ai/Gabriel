"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("../../commands/admin");
const devil = require("../../commands/devil");

test("Messenger admin accepts 14-digit thread IDs and displays all six sections", () => {
  assert.equal(admin.validId("61597643345330"), true);
  assert.equal(admin.validId("61597643345330x"), false);
  for (const n of ["[ 1 ]", "[ 2 ]", "[ 3 ]", "[ 4 ]", "[ 5 ]", "[ 6 ]"]) {
    assert.ok(admin.buildMenu().includes(n));
  }
});

test("minute timer aliases always use random seconds starting at 12 seconds", () => {
  const oneC = devil._internals.parseTimer(["1c"]);
  assert.deepEqual(oneC, { mode: "window", min: 12000, max: 60000 });
  const oneD = devil._internals.parseTimer(["1d"]);
  assert.deepEqual(oneD, { mode: "window", min: 12000, max: 60000 });
  const twoMinutes = devil._internals.parseTimer(["2d"]);
  assert.deepEqual(twoMinutes, { mode: "window", min: 12000, max: 120000 });
  const forcedFixedMinute = devil._internals.parseTimer(["ثابت", "1c"]);
  assert.deepEqual(forcedFixedMinute, { mode: "window", min: 12000, max: 60000 });
});
