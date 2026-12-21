"use strict";

function createSessionStabilityGuard(options = {}) {
  const now = typeof options.now === "function" ? options.now : Date.now;
  const baseCooldownMs = Math.max(1000, Number(options.baseCooldownMs) || 15 * 60 * 1000);
  const maxCooldownMs = Math.max(baseCooldownMs, Number(options.maxCooldownMs) || 60 * 60 * 1000);
  const strikeWindowMs = Math.max(baseCooldownMs, Number(options.strikeWindowMs) || 60 * 60 * 1000);
  const initialState = options.initialState && typeof options.initialState === "object" ? options.initialState : {};
  const restoredUntil = Date.parse(initialState.pausedUntil || "");
  let pausedUntil = Number.isFinite(restoredUntil) && restoredUntil > now() ? restoredUntil : 0;
  let lastTriggerAt = pausedUntil ? now() : 0;
  let strikes = pausedUntil ? Math.max(1, Number(initialState.strikes) || 1) : 0;
  let reason = pausedUntil ? String(initialState.reason || "restored-cooldown").slice(0, 80) : "";

  function pause(nextReason = "rate-limit") {
    const currentTime = now();
    if (currentTime < pausedUntil) return snapshot();
    strikes = lastTriggerAt && currentTime - lastTriggerAt <= strikeWindowMs ? strikes + 1 : 1;
    lastTriggerAt = currentTime;
    const duration = Math.min(maxCooldownMs, baseCooldownMs * (2 ** Math.min(strikes - 1, 10)));
    pausedUntil = currentTime + duration;
    reason = String(nextReason || "rate-limit").slice(0, 80);
    return snapshot();
  }

  function snapshot() {
    const currentTime = now();
    const remainingMs = Math.max(0, pausedUntil - currentTime);
    return {
      paused: remainingMs > 0,
      pausedUntil: remainingMs ? new Date(pausedUntil).toISOString() : null,
      remainingMs,
      strikes,
      reason: remainingMs ? reason : ""
    };
  }

  return {
    pause,
    canRun: () => now() >= pausedUntil,
    snapshot
  };
}

const SAFE_DURING_COOLDOWN = new Set([
  "getCurrentUserID", "getAppState", "getThreadInfo", "getThreadList",
  "getThreadHistory", "getUserInfo", "getUserID", "getUserName",
  "getFriendsList", "getMessage", "getMessageById", "listenMqtt",
  "on", "once", "off", "removeListener", "removeAllListeners"
]);

function createGuardedApi(api, guard) {
  return new Proxy(api, {
    get(target, property) {
      const value = Reflect.get(target, property, target);
      if (typeof value !== "function") return value;
      return (...args) => {
        if (guard.canRun() || SAFE_DURING_COOLDOWN.has(String(property))) {
          return value.apply(target, args);
        }
        const error = Object.assign(new Error("JIBRIL session cooldown is active"), {
          code: "JIBRIL_SESSION_COOLDOWN"
        });
        const callbackIndex = args.findLastIndex(argument => typeof argument === "function");
        if (callbackIndex >= 0) {
          queueMicrotask(() => {
            try { args[callbackIndex](error); } catch {}
          });
          return undefined;
        }
        const rejected = Promise.reject(error);
        rejected.catch(() => {});
        return rejected;
      };
    }
  });
}

module.exports = { createSessionStabilityGuard, createGuardedApi };
