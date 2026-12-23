"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const {
  DEFAULT_ENGINE,
  MOSTAKIM_ENGINE,
  parseEngineMap,
  resolveFcaEngine,
  loginOptionsFor,
  invokeLogin,
  normalizeFcaApi,
  configureFcaEngine,
  readFcaEngineMetrics,
  loginWithFcaEngine
} = require("../../../JIBRIL/fca-engine");

test("Nexus-FCA is the default primary engine", () => {
  assert.equal(DEFAULT_ENGINE, "nexus-fca");
  assert.equal(resolveFcaEngine({}), "nexus-fca");
});

test("per-session engine map can retain FCA-NX as a fallback", () => {
  const env = {
    JIBRIL_SESSION_ID: "2",
    JIBRIL_FCA_ENGINE_MAP: JSON.stringify({ "1": "nexus-fca", "2": "fca-nx" })
  };
  assert.equal(resolveFcaEngine(env), "fca-nx");
  assert.equal(resolveFcaEngine({
    JIBRIL_SESSION_ID: "1",
    JIBRIL_FCA_ENGINE_MAP: env.JIBRIL_FCA_ENGINE_MAP
  }), "nexus-fca");
});

test("per-process engine override is honored when session map has no entry", () => {
  assert.equal(resolveFcaEngine({
    JIBRIL_SESSION_ID: "2",
    JIBRIL_FCA_ENGINE: "fca-nx",
    JIBRIL_FCA_ENGINE_MAP: JSON.stringify({ "1": "nexus-fca" })
  }), "fca-nx");
});

test("invalid engine maps fail closed", () => {
  assert.throws(() => parseEngineMap("{bad"), /valid JSON/);
  assert.throws(() => parseEngineMap("[]"), /JSON object/);
  assert.throws(() => parseEngineMap(JSON.stringify({ "2": "unknown-fca" })), /Unsupported/);
});

test("Nexus receives balanced concurrent-send settings by default", () => {
  const calls = [];
  const api = {
    setParallelSend: value => calls.push(["parallel", value]),
    setFastSend: value => calls.push(["fast", value]),
    enableGroupQueue: value => calls.push(["queue", value])
  };
  const result = configureFcaEngine(api, "nexus-fca", {});
  assert.deepEqual(calls, [["parallel", 3], ["queue", true], ["fast", false]]);
  assert.deepEqual(result, { engine: "nexus-fca", parallelSends: 3, fastSend: false });
});

test("Nexus send concurrency is clamped to the supported 1..5 range", () => {
  const calls = [];
  const api = { setParallelSend: value => calls.push(value) };
  configureFcaEngine(api, "nexus-fca", { JIBRIL_NEXUS_PARALLEL_SEND: "99" });
  assert.deepEqual(calls, [5]);
});

test("Nexus API listen alias is normalized for GoatBot", () => {
  const api = {
    sendMessage() {},
    listen() {},
    getCurrentUserID: () => "123",
    getAppState: () => []
  };
  const normalized = normalizeFcaApi(api, "nexus-fca");
  assert.equal(typeof normalized.listenMqtt, "function");
  assert.equal(normalized.getCurrentUserID(), "123");
});

test("FCA login adapter accepts callback and promise login styles", async () => {
  const callbackApi = {};
  const callbackResult = await invokeLogin(
    (_credentials, _options, callback) => callback(null, callbackApi),
    "fca-nx",
    [],
    {}
  );
  assert.equal(callbackResult, callbackApi);

  const promiseApi = {};
  const promiseResult = await invokeLogin(
    async () => promiseApi,
    "nexus-fca",
    [],
    {}
  );
  assert.equal(promiseResult, promiseApi);
});

test("Nexus login options keep reconnect and stable fingerprint defaults", () => {
  const options = loginOptionsFor("nexus-fca", { selfListen: true, proxy: "socks5://127.0.0.1:9050" });
  assert.equal(options.autoReconnect, true);
  assert.equal(options.fingerprintLock, true);
  assert.equal(options.randomUserAgent, false);
  assert.equal(options.selfListen, true);
  assert.equal(options.proxy, "socks5://127.0.0.1:9050");
});

test("Mostakim cannot load until its package-managed auto-updater is explicitly acknowledged", async () => {
  let loaded = false;
  await assert.rejects(
    loginWithFcaEngine(MOSTAKIM_ENGINE, [], {}, {}, () => {
      loaded = true;
      return () => {};
    }),
    /JIBRIL_ALLOW_MOSTAKIM_AUTO_UPDATE/
  );
  assert.equal(loaded, false);
});

test("Nexus metrics are read through the API object without extra logins", () => {
  const api = {
    getHealthMetrics: () => ({ status: "ok" }),
    getMemoryMetrics: () => ({ queue: 0 })
  };
  assert.deepEqual(readFcaEngineMetrics(api, "nexus-fca"), {
    engine: "nexus-fca",
    health: { status: "ok" },
    memory: { queue: 0 }
  });
});
