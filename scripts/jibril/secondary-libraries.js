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
  if (!nexusUtils || typeof nexusUtils.isSafeAppState !== "function") {
    return { available: false, safe: null, reason: "Nexus appState validator is unavailable" };
  }

  try {
    const appState = typeof api?.getAppState === "function" ? api.getAppState() : null;
    const safe = nexusUtils.isSafeAppState(appState) === true;
    return {
      available: true,
      safe,
      reason: safe ? "required session cookies are present" : "appState is incomplete or missing required session cookies"
    };
  } catch (error) {
    return { available: true, safe: false, reason: error.message || "session validation failed" };
  }
}

function getCapabilities() {
  return {
    nexusGuard: Boolean(nexusUtils && typeof nexusUtils.isSafeAppState === "function"),
    mostakimE2EEProvider: mostakimAvailable,
    secondaryLoginStarted: false
  };
}

module.exports = { inspectPrimarySession, getCapabilities };
