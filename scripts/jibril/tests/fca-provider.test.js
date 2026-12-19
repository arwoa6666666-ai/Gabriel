"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

test("GoatBot FCA provider exposes the classic callback login function", () => {
  const login = require("@eryxenxdev/fca-v2");
  assert.equal(typeof login, "function");
});

test("GoatBot login adapter uses the migrated FCA provider", () => {
  const source = require("node:fs").readFileSync(
    require("node:path").join(__dirname, "../../../bot/login/aminulLogin.js"),
    "utf8"
  );
  assert.match(source, /require\(["']@eryxenxdev\/fca-v2["']\)/);
  assert.doesNotMatch(source, /@vangbanlanhat\/fca-unofficial/);
});
