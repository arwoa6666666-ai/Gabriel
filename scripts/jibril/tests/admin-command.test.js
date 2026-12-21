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
  assert.equal(admin.validId("61597643345330"), true);
  assert.equal(admin.validId("100001704472413"), true);
  assert.equal(admin.validId("1234"), false);
  assert.equal(admin.validId("12345abc"), false);
  assert.equal(admin.validId("1".repeat(31)), false);
});
test("database lists paginate and provide search controls", () => {
  const state = { managedThreads: [] };
  const items = Array.from({ length: 18 }, (_, i) => ({ threadID: String(100000 + i), name: "Group " + i }));
  const first = admin.listText("GROUP DATABASE", items, state, "groups", 0, "");
  const second = admin.listText("GROUP DATABASE", items, state, "groups", 1, "");
  assert.ok(first.includes("PAGE : 1 / 3"));
  assert.ok(second.includes("PAGE : 2 / 3"));
  assert.ok(first.includes("[ S ] SEARCH"));
});
test("thread details expose command toggle and scanner actions", () => {
  const item = { threadID: "123456789", name: "Test group", participantIDs: ["1", "2", "3"] };
  const result = admin.detailText(item, { managedThreads: ["123456789"] }, "groups");
  assert.ok(result.includes("COMMANDS : ENABLED"));
  assert.ok(result.includes("[ 1 ] TOGGLE COMMANDS"));
  assert.ok(result.includes("[ 2 ] SCAN THREAD / HISTORY"));
});
test("database search filters by name and ID", () => {
  const items = [{ threadID: "123456789", name: "Alpha Group" }, { threadID: "987654321", name: "Beta Group" }];
  const result = admin.listText("GROUP DATABASE", items, { managedThreads: [] }, "groups", 0, "Alpha");
  assert.ok(result.includes("Alpha Group"));
  assert.ok(!result.includes("Beta Group"));
});
