"use strict";

function createSessionStabilityGuard(options = {}) {
  const now = typeof options.now === "function" ? options.now : Date.now;
  const baseCooldownMs = Math.max(1000, Number(options.baseCooldownMs) || 15 * 60 * 1000);
  const maxCooldownMs = Math.max(baseCooldownMs, Number(options.maxCooldownMs) || 60 * 60 * 1000);
  const strikeWindowMs = Math.max(baseCooldownMs, Number(options.strikeWindowMs) || 60 * 60 * 1000);
  let pausedUntil = 0;
  let lastTriggerAt = 0;
  let strikes = 0;
  let reason = "";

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

module.exports = { createSessionStabilityGuard };
