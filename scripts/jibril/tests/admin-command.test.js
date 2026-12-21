"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const admin = require("../commands/admin");

test("admin menu exposes six numbered sections and return option", () => {
  const menu = admin.buildMenu();
  for (const number of ["[ 1 ]", "[ 2 ]", "[ 3 ]", "[ 4 ]", "[ 5 ]", "[ 6 ]"]) assert.ok(menu.includes(number));
  assert.ok(menu.includes("[ 0 ] BACK TO MAIN MENU"));
});

test("ID scanner accepts only numeric IDs between 5 and 30 digits", () => {
  assert.equal(admin.validId("61597876610881"), true);
  assert.equal(admin.validId("100001704472413"), true);
  assert.equal(admin.validId("1234"), false);
  assert.equal(admin.validId("12345abc"), false);
  assert.equal(admin.validId("1".repeat(31)), false);
});
