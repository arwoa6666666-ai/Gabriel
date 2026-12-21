"use strict";

const fs = require("fs-extra");
const fcaNx = require("fca-nx");
const login = typeof fcaNx.login === "function"
  ? fcaNx.login
  : (typeof fcaNx.default === "function" ? fcaNx.default : fcaNx);

if (typeof login !== "function") {
  throw new TypeError("fca-nx did not expose a compatible login() function.");
}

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

function loginWithAccountTxt(file, options = {}) {
  const check = validateAccountTxt(file);
  if (!check.valid) return Promise.reject(new Error(check.error));

  const appState = JSON.parse(fs.readFileSync(file, "utf8"))
    .map(cookie => ({
      ...cookie,
      key: nameOf(cookie),
      domain: cookie.domain || ".facebook.com",
      path: cookie.path || "/"
    }));

  // Pass only options supported by fca-nx. GoatBot config files may contain
  // legacy/comment fields that fca-nx warns about (logLevel, autoMarkDelivery,
  // notes); those must never be forwarded to setOptions().
  const supportedOptions = new Set([
    "forceLogin", "listenEvents", "updatePresence", "listenTyping",
    "selfListen", "selfListenEvent", "autoReconnect"
  ]);
  const cleanOptions = Object.fromEntries(
    Object.entries(options || {}).filter(([key]) => supportedOptions.has(key))
  );
  const loginOptions = {
    listenEvents: true,
    selfListen: false,
    ...cleanOptions,
    autoReconnect: true
  };

  return new Promise((resolve, reject) => {
    login({ appState }, loginOptions, (error, api) => {
      if (error) return reject(error);
      if (!api || typeof api.listenMqtt !== "function" || typeof api.getCurrentUserID !== "function") {
        return reject(new Error("fca-nx login returned an API object missing required Messenger methods."));
      }

      try {
        if (typeof api.getAppState === "function") {
          fs.writeFileSync(file, JSON.stringify(api.getAppState(), null, 2), { mode: 0o600 });
        }
      } catch (saveError) {
        console.warn("Could not save updated session:", saveError.message);
      }

      // fca-nx starts its own SessionGuard and writes appstate/cookie backups.
      // Do not call autoSaveSession here: that initializes a second guard for
      // the same session and produces a harmless but noisy duplicate-init log.

      resolve(api);
    });
  });
}

module.exports = { loginWithAccountTxt, getUserIdFromAppState, validateAccountTxt };
