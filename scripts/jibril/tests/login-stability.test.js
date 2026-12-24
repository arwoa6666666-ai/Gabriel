"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { classifyError, retryDelay } = require("../../../bot/login/session-stability.js");

test("login stability distinguishes authentication failures from transient network faults", () => {
  assert.equal(classifyError(new Error("ECONNRESET: socket hang up")), "network");
  assert.equal(classifyError(new Error("Connection timed out")), "network");
  assert.equal(classifyError(new Error("Not logged in. Checkpoint required")), "auth");
  assert.equal(classifyError(new Error("Invalid cookie session")), "auth");
  assert.equal(classifyError(new Error("Unexpected response shape")), "unknown");
});

test("login and listener backoff grows gradually and is capped", () => {
  assert.equal(retryDelay(0, 30_000, 900_000), 30_000);
  assert.equal(retryDelay(1, 30_000, 900_000), 60_000);
  assert.equal(retryDelay(5, 30_000, 900_000), 900_000);
  assert.equal(retryDelay(10, 5_000, 120_000), 120_000);
});

test("shipped configs do not force periodic MQTT restarts or automatic cookie renewals", () => {
  const fs = require("node:fs");
  const path = require("node:path");
  const root = path.resolve(__dirname, "../../..");
  for (const name of ["config.example.json", ...(fs.existsSync(path.join(root, "config.json")) ? ["config.json"] : [])]) {
    const config = JSON.parse(fs.readFileSync(path.join(root, name), "utf8"));
    assert.notEqual(config.restartListenMqtt?.enable, true, `${name}: periodic listener restart must not be forced on`);
    assert.notEqual(config.autoRefreshFbstate, true, `${name}: automatic cookie refresh must not be forced on`);
    assert.ok(config.autoRestart?.time == null, `${name}: periodic process restart must be disabled`);
  }
});

test("a live FCA API is reused instead of authenticating again after listener connection errors", () => {
  const { spawnSync } = require("node:child_process");
  const path = require("node:path");
  const modulePath = path.resolve(__dirname, "../../../bot/login/aminulCompleteLogin.js");
  const script = `
    const Module = require('node:module');
    const originalLoad = Module._load;
    let loginCalls = 0;
    let listenCalls = 0;
    let listener;
    global.GoatBot = { config: { optionsFca: {} }, Listening: null };
    global.client = { dirAccount: '/not-used' };
    global.db = {};
    global.utils = { log: { info() {}, warn() {}, err() {} } };
    Module._load = function(request, parent, isMain) {
      if (parent && parent.filename === ${JSON.stringify(modulePath)}) {
        if (request === './aminulLogin.js') return { loginWithAccountTxt: async () => {
          loginCalls++;
          return { getCurrentUserID: () => '123456789', listenMqtt: callback => { listenCalls++; listener = callback; return { stopListening: done => done && done() }; } };
        } };
        if (request === './loadData.js') return async () => ({});
        if (request === './loadScripts.js') return async () => {};
        if (request === '../handler/handlerAction.js') return () => async () => {};
      }
      return originalLoad.call(this, request, parent, isMain);
    };
    (async () => {
      const login = require(${JSON.stringify(modulePath)});
      await login.startBotWithAminul();
      listener(new Error('ECONNRESET: socket hang up'));
      await login.startBotWithAminul();
      if (loginCalls !== 1 || listenCalls !== 1) throw new Error(JSON.stringify({ loginCalls, listenCalls }));
      process.stdout.write('ok');
    })().catch(error => { console.error(error); process.exitCode = 1; });
  `;
  const result = spawnSync(process.execPath, ["-e", script], { encoding: "utf8", timeout: 10_000 });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.equal(result.stdout, "ok");
});
