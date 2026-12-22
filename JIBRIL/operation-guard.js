"use strict";

const GUARD = Symbol.for("jibril.operationGuard");
const GUARDED_METHODS = [
  "addUserToGroup",
  "getThreadInfo",
  "getThreadList",
  "changeNickname",
  "setTitle",
  "setGroupName",
  "setThreadName",
  "changeThreadName",
  "gcname"
];
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const messageOf = error => String(error?.message || error?.error || error || "");
const isRateLimited = error => /rate.?limit|too many|spam|temporarily blocked|facebook blocked the login|try again later|HTTP.?429|\b429\b/i.test(messageOf(error));

function installOperationGuard(api, options = {}) {
  if (!api || typeof api !== "object") throw new TypeError("A Messenger API object is required.");
  if (api[GUARD]) return api;

  const minGapMs = Math.max(0, Number(options.minGapMs ?? 1000));
  const baseBackoffMs = Math.max(1000, Number(options.baseBackoffMs ?? 60000));
  const maxBackoffMs = Math.max(baseBackoffMs, Number(options.maxBackoffMs ?? 15 * 60 * 1000));
  const timeoutMs = Math.max(1000, Number(options.timeoutMs ?? 45000));
  const inFlight = new Map();
  const state = { tail: Promise.resolve(), nextAt: 0, pauseUntil: 0, failures: 0 };

  function invoke(original, args) {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => finish(new Error("Messenger operation timed out.")), timeoutMs);
      function finish(error, value) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value);
      }
      try {
        const result = original.apply(api, [...args, finish]);
        if (result && typeof result.then === "function") {
          result.then(value => finish(null, value), error => finish(error));
        } else if (result !== undefined && original.length <= args.length) {
          finish(null, result);
        }
      } catch (error) {
        finish(error);
      }
    });
  }

  function enqueue(name, original, args) {
    const key = name === "getThreadInfo"
      ? "getThreadInfo:" + String(args[0] || "")
      : name === "getThreadList" ? "getThreadList:" + JSON.stringify(args) : null;
    if (key && inFlight.has(key)) return inFlight.get(key);

    const task = state.tail.then(async () => {
      const waitUntil = Math.max(state.nextAt, state.pauseUntil);
      if (waitUntil > Date.now()) await sleep(waitUntil - Date.now());
      try {
        const result = await invoke(original, args);
        state.failures = 0;
        state.nextAt = Date.now() + minGapMs;
        return result;
      } catch (error) {
        state.nextAt = Date.now() + minGapMs;
        if (isRateLimited(error)) {
          state.failures = Math.min(10, state.failures + 1);
          const delayMs = Math.min(maxBackoffMs, baseBackoffMs * (2 ** Math.min(4, state.failures - 1)));
          state.pauseUntil = Date.now() + delayMs;
          state.nextAt = state.pauseUntil;
          console.warn("[JIBRIL OP-GUARD] Rate-limit/auth pause for " + Math.round(delayMs / 1000) + "s.");
        }
        throw error;
      }
    });
    state.tail = task.catch(() => {});
    if (key) {
      inFlight.set(key, task);
      task.finally(() => {
        if (inFlight.get(key) === task) inFlight.delete(key);
      }).catch(() => {});
    }
    return task;
  }

  for (const name of GUARDED_METHODS) {
    const original = api[name];
    if (typeof original !== "function") continue;
    try {
      Object.defineProperty(api, name, {
        configurable: true,
        enumerable: Object.prototype.propertyIsEnumerable.call(api, name),
        writable: true,
        value: function (...input) {
          const args = input.slice();
          const callback = typeof args[args.length - 1] === "function" ? args.pop() : null;
          const promise = enqueue(name, original, args);
          if (callback) {
            promise.then(value => callback(null, value), error => callback(error));
            return undefined;
          }
          return promise;
        }
      });
    } catch (error) {
      console.warn("[JIBRIL OP-GUARD] Could not wrap " + name + ": " + messageOf(error));
    }
  }

  Object.defineProperty(api, GUARD, {
    configurable: false,
    enumerable: false,
    value: {
      snapshot: () => ({
        queued: inFlight.size,
        pauseRemainingMs: Math.max(0, state.pauseUntil - Date.now()),
        failures: state.failures
      })
    }
  });
  console.log("[JIBRIL OP-GUARD] Group reads and nickname/name updates are serialized; duplicate reads are coalesced.");
  return api;
}

module.exports = { installOperationGuard, isRateLimited };
