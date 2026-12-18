"use strict";

const fs = require("fs-extra");
const login = require("@vangbanlanhat/fca-unofficial");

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
    .map(c => ({ ...c, key: nameOf(c), domain: c.domain || ".facebook.com", path: c.path || "/" }));
  return new Promise((resolve, reject) => {
    login({ appState }, { listenEvents: true, selfListen: false, ...options, autoReconnect: true }, (error, api) => {
      if (error) return reject(error);
      try { fs.writeFileSync(file, JSON.stringify(api.getAppState(), null, 2), { mode: 0o600 }); }
      catch (saveError) { console.warn("Could not save updated session:", saveError.message); }
      resolve(api);
    });
  });
}

module.exports = { loginWithAccountTxt, getUserIdFromAppState, validateAccountTxt };
