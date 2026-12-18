"use strict";

function bindMethod(target, name) {
  return typeof target?.[name] === "function" ? target[name].bind(target) : null;
}

function defineAlias(api, name, fn) {
  if (typeof api[name] === "function") return;
  Object.defineProperty(api, name, {
    configurable: true,
    enumerable: false,
    writable: true,
    value: fn
  });
}

function createFcaNxCompat(api) {
  if (!api || typeof api !== "object") {
    throw new TypeError("fca-nx did not return a valid API object.");
  }

  // fca-nx releases expose the legacy flat API. These aliases cover the
  // alternate naming used by its newer namespaced API without changing the
  // command handlers' expected argument order.
  const getUserID = bindMethod(api, "getUserID") || bindMethod(api.users, "getID");
  if (typeof api.getUID !== "function" && getUserID) {
    defineAlias(api, "getUID", value => getUserID(value));
  }

  const getCurrentUserID = bindMethod(api, "getCurrentUserID") ||
    bindMethod(api.account, "getCurrentUserID");
  if (typeof api.getCurrentUserID !== "function" && getCurrentUserID) {
    defineAlias(api, "getCurrentUserID", () => getCurrentUserID());
  }

  const getAppState = bindMethod(api, "getAppState") || bindMethod(api.account, "getAppState");
  if (typeof api.getAppState !== "function" && getAppState) {
    defineAlias(api, "getAppState", () => getAppState());
  }

  const setTitle = bindMethod(api, "setTitle") || bindMethod(api.threads, "setTitle");
  for (const name of ["gcname", "setGroupName", "setThreadName", "changeThreadName"]) {
    if (typeof api[name] !== "function" && setTitle) {
      defineAlias(api, name, (title, threadID, callback) => setTitle(title, String(threadID), callback));
    }
  }

  // Existing JIBRIL code passes threadID as the third argument. FCA-style
  // reaction APIs use that position for an optional callback, so discard the
  // legacy-only threadID and forward an actual callback when supplied.
  const rawReaction = bindMethod(api, "setMessageReaction") || bindMethod(api.messages, "react");
  if (rawReaction) {
    api.setMessageReaction = (reaction, messageID, threadIDOrCallback, callback) => {
      const done = typeof threadIDOrCallback === "function" ? threadIDOrCallback : callback;
      return rawReaction(reaction, String(messageID), done);
    };
  }

  const required = ["sendMessage", "listenMqtt", "getCurrentUserID", "getAppState"];
  const missing = required.filter(name => typeof api[name] !== "function");
  if (missing.length) {
    throw new Error(`fca-nx API is missing required methods: ${missing.join(", ")}`);
  }

  return api;
}

module.exports = { createFcaNxCompat };
