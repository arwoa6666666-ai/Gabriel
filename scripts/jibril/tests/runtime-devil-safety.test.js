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

test("Devil enforces a conservative minimum interval", () => {
  assert.match(devil, /minDelayMs:\s*60000/);
  assert.match(devil, /windowMinMs:\s*60\s*\*\s*1000/);
  assert.match(devil, /min\s*>=\s*tuning\.minDelayMs/);
});

test("Devil does not burst-send on idle or leave Messenger groups automatically", () => {
  assert.doesNotMatch(devil, /burstCount|burstGapMs/);
  assert.doesNotMatch(devil, /removeUserFromGroup/);
  assert.match(devil, /توقف الإرسال بعد فترة الصمت/);
  assert.doesNotMatch(devil, /resumeAll/);
  assert.match(runtime, /for \(const name of \["nik", "nm"\]\)/);
});

test("Devil stops its room after a failed send instead of retrying indefinitely", () => {
  assert.match(devil, /if\s*\(!sent\)\s*\{/);
  assert.match(devil, /تم إيقاف الإرسال بعد فشل الطلب/);
});
