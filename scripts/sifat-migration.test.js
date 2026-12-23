"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = file => fs.readFileSync(path.join(root, file), "utf8");

test("loader selects the pinned Sifat command and event tree", () => {
  const loader = read("bot/login/loadScripts.js");
  assert.match(loader, /\/opt\/sifat-goat-bot\/scripts/);
  assert.match(loader, /sourceRoots\.find/);
  assert.doesNotMatch(loader, /jibrilCommandFiles/);
});

test("Docker build fetches only the pinned source code paths", () => {
  const docker = read("Dockerfile");
  assert.match(docker, /git checkout 1b8c799814424cd2b6fdfb8416a1273565a89216/);
  assert.match(docker, /git sparse-checkout set --no-cone/);
  assert.match(docker, /ln -s \/app\/utils\.js \/opt\/sifat-goat-bot\/utils\.js/);
  assert.doesNotMatch(docker, /account\.txt|config\.json/);
});

test("unsafe and adult command files are unloaded", () => {
  const config = JSON.parse(read("configCommands.json"));
  for (const file of ["eval.js", "shell.js", "18+.js", "nude.js", "sex2.js", "sexvid.js", "hitler.js", "nigga.js"]) {
    assert.ok(config.commandUnload.includes(file), file + " must be unloaded");
  }
});

test("panel displays the Sifat command catalog, not JIBRIL controls", () => {
  const panel = read("panel.js");
  const app = read("public/app.js");
  const html = read("public/index.html");
  assert.match(panel, /\/api\/commands\/catalog/);
  assert.match(app, /\/api\/commands\/catalog/);
  assert.match(html, /أوامر Sifat Goat Bot|مكتبة/);
  assert.doesNotMatch(app, /\/devil|\/atomic|\/addlok/);
  assert.doesNotMatch(html, /commandControlSession|command-control-card/);
});
