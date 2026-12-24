"use strict";

const { createFcaNxCompat } = require("./fca-nx-compat");

const DEFAULT_ENGINE = "fca-nx";
const MOSTAKIM_ENGINE = "@mostakim-fca/v2";
const ENGINE_PACKAGES = new Set(["fca-nx", "nexus-fca", DEFAULT_ENGINE, MOSTAKIM_ENGINE]);
const ENGINE_ALIASES = new Map([
  ["fca-nx", "fca-nx"],
  ["fcanx", "fca-nx"],
  ["nexus-fca", "nexus-fca"],
  ["nexus", "nexus-fca"],
  ["@mostakim-fca/v2", MOSTAKIM_ENGINE],
  ["mostakim", MOSTAKIM_ENGINE],
  ["mostakim-fca", MOSTAKIM_ENGINE]
]);

function normalizeEngineName(value) {
  const key = String(value || DEFAULT_ENGINE).trim().toLowerCase();
  const engine = ENGINE_ALIASES.get(key);
  if (!engine || !ENGINE_PACKAGES.has(engine)) {
    throw new Error(`Unsupported JIBRIL FCA engine "${String(value)}". Allowed: nexus-fca, fca-nx, mostakim.`);
  }
  return engine;
}

function parseEngineMap(raw) {
  if (!raw) return {};
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new Error(`JIBRIL_FCA_ENGINE_MAP must be valid JSON: ${error.message}`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new TypeError("JIBRIL_FCA_ENGINE_MAP must be a JSON object keyed by session ID.");
  }

  const result = {};
  for (const [sessionId, engineName] of Object.entries(parsed)) {
    if (!/^[a-zA-Z0-9_-]{1,32}$/.test(sessionId)) {
      throw new Error(`Invalid session ID in JIBRIL_FCA_ENGINE_MAP: ${sessionId}`);
    }
    result[sessionId] = normalizeEngineName(engineName);
  }
  return result;
}

function resolveFcaEngine(env = process.env) {
  const sessionId = String(env.JIBRIL_SESSION_ID || "1");
  const engineMap = parseEngineMap(env.JIBRIL_FCA_ENGINE_MAP);
  const selected = engineMap[sessionId] || env.JIBRIL_FCA_ENGINE || DEFAULT_ENGINE;
  return normalizeEngineName(selected);
}

function getLoginFunction(engineModule, engineName) {
  const candidates = [
    engineModule,
    engineModule && engineModule.login,
    engineModule && engineModule.default,
    engineModule && engineModule.default && engineModule.default.login
  ];
  const login = candidates.find(candidate => typeof candidate === "function");
  if (!login) throw new TypeError(`${engineName} did not expose a compatible login() function.`);
  return login;
}

function loginOptionsFor(engineName, options = {}) {
  const common = {
    listenEvents: true,
    selfListen: false,
    autoReconnect: true
  };
  const supplied = options && typeof options === "object" ? options : {};

  if (engineName === "fca-nx") {
    const supported = new Set([
      "forceLogin", "listenEvents", "updatePresence", "listenTyping",
      "selfListen", "selfListenEvent", "autoReconnect"
    ]);
    return {
      ...common,
      ...Object.fromEntries(Object.entries(supplied).filter(([key]) => supported.has(key))),
      autoReconnect: true
    };
  }

  if (engineName === "nexus-fca") {
    const supported = new Set([
      "forceLogin", "listenEvents", "updatePresence", "listenTyping",
      "selfListen", "selfListenEvent", "autoReconnect", "randomUserAgent",
      "fingerprintLock", "proxy", "autoMarkRead", "autoMarkDelivery", "emitReady",
      "online", "userAgent", "logLevel", "disablePreflight"
    ]);
    return {
      ...common,
      fingerprintLock: true,
      randomUserAgent: false,
      ...Object.fromEntries(Object.entries(supplied).filter(([key]) => supported.has(key))),
      autoReconnect: true
    };
  }

  const supported = new Set([
    "listenEvents", "selfListen", "selfListenEvent", "autoReconnect",
    "updatePresence", "listenTyping", "autoMarkRead", "autoMarkDelivery",
    "logLevel", "proxy", "enableTypingIndicator", "typingDuration",
    "e2eeMemoryOnly"
  ]);
  return {
    ...common,
    ...Object.fromEntries(Object.entries(supplied).filter(([key]) => supported.has(key))),
    autoReconnect: true,
    enableE2EE: true
  };
}

async function invokeLogin(login, engineName, appState, options) {
  // Nexus-FCA's AppState path is Promise-first. Supplying a callback switches
  // its wrapper into callback-only mode and returns undefined, so use its
  // documented two-argument Promise contract.
  if (engineName === "nexus-fca") {
    let result;
    try {
      result = login({ appState }, options);
    } catch (error) {
      throw error;
    }
    if (result && typeof result.then === "function") {
      const api = await result;
      if (!api || typeof api !== "object") {
        throw new TypeError(`${engineName} login completed without an API object.`);
      }
      return api;
    }
    if (result && typeof result === "object") return result;
    throw new TypeError(`${engineName} login did not return a Promise or API object.`);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, api) => {
      if (settled) return;
      settled = true;
      if (error) return reject(error);
      if (!api || typeof api !== "object") {
        return reject(new TypeError(`${engineName} login completed without an API object.`));
      }
      resolve(api);
    };

    let result;
    try {
      result = login({ appState }, options, finish);
    } catch (error) {
      finish(error);
      return;
    }

    if (result && typeof result.then === "function") {
      result.then(api => finish(null, api), error => finish(error));
    } else if (result && typeof result === "object") {
      finish(null, result);
    }
  });
}

function addAlias(api, alias, target) {
  if (typeof api[alias] === "function" || typeof api[target] !== "function") return;
  Object.defineProperty(api, alias, {
    configurable: true,
    enumerable: false,
    writable: true,
    value: api[target].bind(api)
  });
}

function normalizeFcaApi(api, engineName) {
  if (!api || typeof api !== "object") throw new TypeError(`${engineName} returned an invalid API object.`);
  if (engineName === "nexus-fca") addAlias(api, "listenMqtt", "listen");
  return createFcaNxCompat(api);
}

function configureFcaEngine(api, engineName, env = process.env) {
  if (engineName !== "nexus-fca") return { engine: engineName };

  const requested = Number.parseInt(env.JIBRIL_NEXUS_PARALLEL_SEND || "3", 10);
  const parallelSends = Number.isFinite(requested) ? Math.max(1, Math.min(5, requested)) : 3;

  if (typeof api.setParallelSend === "function") {
    api.setParallelSend(parallelSends);
  } else {
    throw new Error("nexus-fca API is missing setParallelSend(); refusing to claim performance mode is active.");
  }

  // Keep the bounded group queue. Fast-send bypasses queue protection and is opt-in only.
  if (typeof api.enableGroupQueue === "function") api.enableGroupQueue(true);
  if (typeof api.setFastSend === "function") {
    api.setFastSend(String(env.JIBRIL_NEXUS_FAST_SEND || "0") === "1");
  }

  return {
    engine: engineName,
    parallelSends,
    fastSend: String(env.JIBRIL_NEXUS_FAST_SEND || "0") === "1"
  };
}

function readFcaEngineMetrics(api, engineName) {
  if (engineName !== "nexus-fca") return { engine: engineName };
  const safeRead = method => {
    try {
      return typeof api[method] === "function" ? api[method]() : null;
    } catch (error) {
      return { error: error.message };
    }
  };
  return {
    engine: engineName,
    health: safeRead("getHealthMetrics"),
    memory: safeRead("getMemoryMetrics")
  };
}

async function connectMostakimE2EE(api) {
  if (typeof api.connectE2EE !== "function") {
    throw new Error("Mostakim FCA was selected for E2EE but did not expose connectE2EE().");
  }
  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = error => {
      if (settled) return;
      settled = true;
      if (error) reject(error);
      else resolve();
    };
    try {
      const result = api.connectE2EE(finish);
      if (result && typeof result.then === "function") result.then(() => finish(), finish);
    } catch (error) {
      finish(error);
    }
  });
}

async function loginWithFcaEngine(engineName, appState, options = {}, env = process.env, moduleLoader = require) {
  const selected = normalizeEngineName(engineName);
  if (selected === MOSTAKIM_ENGINE && env.JIBRIL_ALLOW_MOSTAKIM_AUTO_UPDATE !== "1") {
    throw new Error(
      "Mostakim FCA is not enabled: its published startup flow automatically runs npm install @mostakim-fca/v2@latest. " +
      "Set JIBRIL_ALLOW_MOSTAKIM_AUTO_UPDATE=1 only if you explicitly accept that package-managed update behavior. " +
      "FCA-NX is JIBRIL's primary engine; Nexus-FCA remains available as a fallback."
    );
  }

  const engineModule = moduleLoader(selected);
  const login = getLoginFunction(engineModule, selected);
  const loginOptions = loginOptionsFor(selected, options);
  const rawApi = await invokeLogin(login, selected, appState, loginOptions);
  const api = normalizeFcaApi(rawApi, selected);

  if (selected === MOSTAKIM_ENGINE) await connectMostakimE2EE(api);

  const engineConfig = configureFcaEngine(api, selected, env);
  Object.defineProperty(api, "__jibrilFcaEngine", {
    configurable: true,
    enumerable: false,
    value: selected
  });
  Object.defineProperty(api, "__jibrilFcaEngineConfig", {
    configurable: true,
    enumerable: false,
    value: engineConfig
  });

  return api;
}

module.exports = {
  DEFAULT_ENGINE,
  MOSTAKIM_ENGINE,
  normalizeEngineName,
  parseEngineMap,
  resolveFcaEngine,
  loginOptionsFor,
  invokeLogin,
  normalizeFcaApi,
  configureFcaEngine,
  readFcaEngineMetrics,
  loginWithFcaEngine
};
