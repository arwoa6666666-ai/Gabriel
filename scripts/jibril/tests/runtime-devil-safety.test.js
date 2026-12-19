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
const panel = fs.readFileSync(path.join(root, "panel.js"), "utf8");
const panelUi = fs.readFileSync(path.join(root, "public/app.js"), "utf8");
const secondary = require("../secondary-libraries");

test("Atomic is fully removed from the JIBRIL runtime registry", () => {
  assert.doesNotMatch(runtime, /\batomic\b/i);
  assert.equal(fs.existsSync(path.join(root, "scripts/cmds/atomic.js")), false);
  assert.equal(fs.existsSync(path.join(root, "scripts/jibril/commands/atomic.js")), false);
  assert.doesNotMatch(access, /atomic|اتوميك|اتومك/i);
  assert.doesNotMatch(help, /atomic|اتوميك|اتومك/i);
  assert.doesNotMatch(dataStore, /cleanAtomic|atomic:/i);
});

test("Devil parses the requested seconds, minutes, ranges and random shorthand", () => {
  const devilCommand = require("../commands/devil");
  const parse = devilCommand._internals.parseTimer;
  assert.deepEqual(parse(["18s"]), { mode: "fixed", min: 18000, max: 18000 });
  assert.deepEqual(parse(["17c"]), { mode: "fixed", min: 1020000, max: 1020000 });
  assert.deepEqual(parse(["47s-67s"]), { mode: "range", min: 47000, max: 67000 });
  assert.deepEqual(parse(["67c-88c"]), { mode: "range", min: 4020000, max: 5280000 });
  assert.deepEqual(parse(["1c"]), { mode: "window", min: 12000, max: 60000 });
  const branded = devilCommand._internals.formatDevilMessage("hello");
  assert.match(branded, /^𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆\nhello\n⟡ [A-Za-z]{12} ⟡$/);
});

test("Nexus rejection disables JIBRIL command and event handlers", () => {
  assert.ok(runtime.includes("sessionIntegritySafe = !(guard.available && guard.safe !== true);"));
  assert.ok(runtime.includes("if (sessionIntegrityChecked && !sessionIntegritySafe) return;"));
  assert.ok(runtime.includes('sessionGuard: "rejected"'));
});

test("Secondary FCA libraries expose Nexus session guard and Mostakim E2EE provider", () => {
  const capabilities = secondary.getCapabilities();
  assert.equal(capabilities.nexusGuard, true);
  assert.equal(capabilities.mostakimE2EEProvider, true);
  assert.equal(capabilities.secondaryLoginStarted, false);
});

test("Devil retains its original timer and idle configuration", () => {
  assert.match(devil, /minDelayMs:\s*1000/);
  assert.match(devil, /windowMinMs:\s*12\s*\*\s*1000/);
  assert.match(devil, /burstCount:\s*3/);
});

test("Devil supports global prompt timers, six-hour rotation and nickname restore toggle", () => {
  assert.match(devil, /timerPrompt/);
  assert.match(devil, /AUTO_TIMER_MS = 6 \* 60 \* 60 \* 1000/);
  assert.match(devil, /changeNickname/);
  assert.match(devil, /16000/);
  assert.match(panel, /nicknameEnabled/);
  assert.match(panelUi, /cfgNicknameEnabled/);
  assert.match(runtime, /secondaryLibraries\.inspectPrimarySession/);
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
