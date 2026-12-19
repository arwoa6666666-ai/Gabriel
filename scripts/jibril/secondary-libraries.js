"use strict";

// Secondary FCA integrations: no secondary login and no competing MQTT listener.
let nexusUtils = null;
try {
  nexusUtils = require("nexus-fca/utils");
} catch (error) {
  console.warn("[NEXUS GUARD] utility module unavailable:", error.message);
}

let mostakimAvailable = false;
try {
  require.resolve("@mostakim-fca/v2");
  mostakimAvailable = true;
} catch (error) {
  console.warn("[MOSTAKIM E2EE] provider unavailable:", error.message);
}

function inspectPrimarySession(api) {
  if (!nexusUtils) {
    return { available: false, safe: null, reason: "Nexus utility module is unavailable" };
  }

  try {
    const appState = typeof api?.getAppState === "function" ? api.getAppState() : null;
    let safe;
    if (typeof nexusUtils.isSafeAppState === "function") {
      safe = nexusUtils.isSafeAppState(appState) === true;
    } else {
      const cookies = Array.isArray(appState) ? appState : [];
      const keys = new Set(cookies.map(cookie => String(cookie?.key || cookie?.name || "")));
      safe = keys.has("c_user") && keys.has("xs") &&
        cookies.every(cookie => cookie && typeof cookie.value === "string" && cookie.value.length > 0);
    }
    return {
      available: true,
      safe,
      reason: safe ? "Nexus session integrity check passed" : "AppState is incomplete or missing required session cookies"
    };
  } catch (error) {
    return { available: true, safe: false, reason: error.message || "session validation failed" };
  }
}

function getCapabilities() {
  return {
    nexusGuard: Boolean(nexusUtils),
    mostakimE2EEProvider: mostakimAvailable,
    secondaryLoginStarted: false
  };
}

module.exports = { inspectPrimarySession, getCapabilities };
