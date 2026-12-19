"use strict";

function startCooldownError(id, now, lastStartAt, restartCooldownMs, sessionGapMs) {
  const key = String(id);
  const previous = lastStartAt.get(key);
  if (previous !== undefined) {
    const elapsed = Math.max(0, now - previous);
    if (elapsed < restartCooldownMs) {
      return `انتظر ${Math.ceil((restartCooldownMs - elapsed) / 1000)} ثانية قبل تشغيل الجلسة ${key} مرة أخرى؛ تكرار تسجيل الدخول السريع قد يقيّد الحساب.`;
    }
  }

  let lastAny = 0;
  for (const value of lastStartAt.values()) lastAny = Math.max(lastAny, Number(value) || 0);
  if (lastAny) {
    const elapsed = Math.max(0, now - lastAny);
    if (elapsed < sessionGapMs) {
      return `انتظر ${Math.ceil((sessionGapMs - elapsed) / 1000)} ثانية بين تشغيل جلسة وأخرى.`;
    }
  }

  return null;
}

module.exports = { startCooldownError };
