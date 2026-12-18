"use strict";

const REPLY_DELAY_MS = 3000;

function installTypingDelay(api, delayMs = REPLY_DELAY_MS) {
  if (!delayMs || typeof api?.sendMessage !== "function" || api.__jibrilTypingDelay) return false;
  const originalSend = api.sendMessage;
  const safeDelay = Math.min(30000, Math.max(0, Number(delayMs) || 0));
  if (!safeDelay) return false;
  const delayed = function (...args) {
    return new Promise((resolve, reject) => {
      setTimeout(() => {
        try {
          const result = originalSend.apply(this, args);
          if (result && typeof result.then === "function") result.then(resolve, reject);
          else resolve(result);
        } catch (error) { reject(error); }
      }, safeDelay);
    });
  };
  Object.defineProperty(api, "sendMessage", { configurable: true, writable: true, value: delayed });
  Object.defineProperty(api, "__jibrilTypingDelay", { value: true, configurable: false });
  return true;
}

module.exports = { installTypingDelay, REPLY_DELAY_MS };
