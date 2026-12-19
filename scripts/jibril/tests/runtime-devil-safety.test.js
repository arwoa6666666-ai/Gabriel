"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "../../..");
const runtime = fs.readFileSync(path.join(root, "scripts/jibril/runtime.js"), "utf8");
const devil = fs.readFileSync(path.join(root, "scripts/jibril/commands/devil.js"), "utf8");
const access = fs.readFileSync(path.join(root, "scripts/jibril/JIBRIL/command-access.js"), "utf8");
const help = fs.readFileSync(path.join(root, "scripts/jibril/commands/commands.js"), "utf8");
const dataStore = fs.readFileSync(path.join(root, "scripts/jibril/JIBRIL/data-store.js"), "utf8");

test("Atomic is fully removed from the JIBRIL runtime registry", () => {
  assert.doesNotMatch(runtime, /\batomic\b/i);
  assert.equal(fs.existsSync(path.join(root, "scripts/cmds/atomic.js")), false);
  assert.equal(fs.existsSync(path.join(root, "scripts/jibril/commands/atomic.js")), false);
  assert.doesNotMatch(access, /atomic|اتوميك|اتومك/i);
  assert.doesNotMatch(help, /atomic|اتوميك|اتومك/i);
  assert.doesNotMatch(dataStore, /cleanAtomic|atomic:/i);
});

test("Devil retains its original timer and idle configuration", () => {
  assert.match(devil, /minDelayMs:\s*1000/);
  assert.match(devil, /windowMinMs:\s*12\s*\*\s*1000/);
  assert.match(devil, /burstCount:\s*3/);
});

test("Devil retains its original idle burst, group-exit, and resume behavior", () => {
  assert.match(devil, /burstCount|burstGapMs/);
  assert.match(devil, /removeUserFromGroup/);
  assert.match(devil, /resumeAll/);
  assert.match(runtime, /for \(const name of \["nik", "nm", "devil"\]\)/);
});

test("Devil bounds FCA API callbacks with its original timeout", () => {
  assert.match(devil, /const CALL_TIMEOUT = 30000/);
  assert.match(devil, /انتهت مهلة الطلب/);
});
