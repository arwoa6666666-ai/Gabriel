"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const info = require("../commands/info");

test("JIBRIL info exposes the expected aliases and compact uptime formatting", () => {
  assert.deepEqual(info.aliases, ["info", "معلومات", "معلوماتي"]);
  assert.equal(info._internals.formatDuration(65000), "00h 01m 05s");
  assert.equal(info._internals.formatDuration(90061000), "1d 01h 01m");
});

test("JIBRIL info formats memory and includes all runtime sections in fallback mode", () => {
  assert.equal(info._internals.formatBytes(1024 * 1024), "1.0 MB");
  const message = info._internals.fallbackMessage({
    rss: 1048576, heapUsed: 512000, heapTotal: 1024000, cpu: [0.1, 0.2, 0.3], cores: 4
  }, Date.now() - 5000, "2");
  assert.match(message, /ANGEL CORE/);
  assert.match(message, /الجلسة: 2/);
  assert.match(message, /الذاكرة/);
  assert.match(message, /Node.js/);
});

test("JIBRIL info image renderer produces a PNG when canvas is installed", t => {
  try { require.resolve("canvas"); } catch { t.skip("canvas native module is unavailable in this test environment"); return; }
  const png = info._internals.drawInfoCard({
    rss: 12 * 1024 * 1024, heapUsed: 4 * 1024 * 1024, heapTotal: 8 * 1024 * 1024,
    cpu: [0.1, 0.2, 0.3], cores: 4
  }, Date.now() - 60000, "1");
  assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
});
