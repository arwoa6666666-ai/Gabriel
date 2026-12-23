"use strict";

const fs = require("fs-extra");
const {
  resolveFcaEngine,
  loginWithFcaEngine,
  readFcaEngineMetrics
} = require("../../JIBRIL/fca-engine");

const nameOf = cookie => cookie.key || cookie.name;

function validateAccountTxt(file) {
  try {
    const appState = JSON.parse(fs.readFileSync(file, "utf8"));
    if (!Array.isArray(appState)) return { valid: false, error: "Not a valid array format" };
    const missing = ["c_user", "xs", "datr"].filter(name => !appState.some(c => nameOf(c) === name));
    if (missing.length) return { valid: false, error: `Missing required cookies: ${missing.join(", ")}` };
    return { valid: true, userId: appState.find(c => nameOf(c) === "c_user").value, cookieCount: appState.length };
  } catch (error) {
    return { valid: false, error: `Parse error: ${error.message}` };
  }
}

const getUserIdFromAppState = appState => appState.find(c => nameOf(c) === "c_user")?.value || null;

async function loginWithAccountTxt(file, options = {}) {
  const check = validateAccountTxt(file);
  if (!check.valid) throw new Error(check.error);

  const appState = JSON.parse(fs.readFileSync(file, "utf8"))
    .map(cookie => ({
      ...cookie,
      key: nameOf(cookie),
      domain: cookie.domain || ".facebook.com",
      path: cookie.path || "/"
    }));

  const engineName = resolveFcaEngine();
  const api = await loginWithFcaEngine(engineName, appState, options);

  try {
    const currentState = api.getAppState();
    if (Array.isArray(currentState)) {
      fs.writeFileSync(file, JSON.stringify(currentState, null, 2), { mode: 0o600 });
    }
  } catch (saveError) {
    console.warn("Could not save updated session:", saveError.message);
  }

  if (global.GoatBot) {
    global.GoatBot.fcaEngine = engineName;
    global.GoatBot.fcaEngineConfig = api.__jibrilFcaEngineConfig || { engine: engineName };
    global.GoatBot.getFcaEngineMetrics = () => readFcaEngineMetrics(api, engineName);
  }

  const engineConfig = api.__jibrilFcaEngineConfig || {};
  console.info(
    `[JIBRIL FCA] Engine active: ${engineName}` +
    (engineConfig.parallelSends ? ` | parallel sends: ${engineConfig.parallelSends}` : "")
  );

  resolve;
  return api;
}

module.exports = { loginWithAccountTxt, getUserIdFromAppState, validateAccountTxt };
