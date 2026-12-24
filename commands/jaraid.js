"use strict";

const active = new Map();
const MIN_DELAY_MS = 3 * 60 * 1000;
const MAX_DELAY_MS = 7 * 60 * 1000;
const MAX_LOGS = 100;

function randomDelay() {
  return MIN_DELAY_MS + Math.floor(Math.random() * (MAX_DELAY_MS - MIN_DELAY_MS + 1));
}

async function send(api, threadID, message) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (error, info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ ok: !error, info: info || null, error: error || null });
    };
    const timeout = setTimeout(() => finish(new Error("انتهت مهلة الإرسال")), 15000);
    try {
      const result = api.sendMessage(message, String(threadID), finish);
      if (result && typeof result.then === "function") {
        result.then(info => finish(null, info), error => finish(error));
      }
    } catch (error) {
      finish(error);
    }
  });
}

async function updateData(loadData, saveData, updater) {
  const data = (await loadData()) || {};
  data.jarayed ||= { rooms: {}, logs: [] };
  data.jarayed.rooms ||= {};
  data.jarayed.logs = Array.isArray(data.jarayed.logs) ? data.jarayed.logs : [];
  updater(data.jarayed, data);
  await saveData(data);
  return data.jarayed;
}

function stop(threadID) {
  const key = String(threadID);
  const entry = active.get(key);
  if (!entry) return false;
  entry.stopped = true;
  clearTimeout(entry.timer);
  active.delete(key);
  return true;
}

function schedule(api, threadID, message, loadData, saveData, state) {
  if (state.stopped || active.get(threadID) !== state) return;
  state.timer = setTimeout(async () => {
    if (state.stopped || active.get(threadID) !== state) return;
    const result = await send(api, threadID, message);
    const at = new Date().toISOString();
    try {
      await updateData(loadData, saveData, jarayed => {
        jarayed.logs.push({
          threadID,
          at,
          ok: result.ok,
          message: message.slice(0, 180),
          error: result.ok ? "" : String(result.error?.message || "تعذر الإرسال").slice(0, 180)
        });
        jarayed.logs = jarayed.logs.slice(-MAX_LOGS);
      });
    } catch (error) {
      console.error("[JARAYED] تعذر حفظ السجل:", error?.message || error);
    }
    if (!result.ok) console.error("[JARAYED] تعذر الإرسال:", result.error?.message || result.error);
    schedule(api, threadID, message, loadData, saveData, state);
  }, randomDelay());
  state.timer.unref?.();
}

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;
  const reply = message => api.sendMessage(message, threadID, () => {}, event?.messageID);
  const raw = String(args?.rawText || args?.slice?.(1)?.join(" ") || "").trim();
  const action = raw.toLowerCase();

  if (["ايقاف", "إيقاف", "stop", "off"].includes(action)) {
    const stopped = stop(threadID);
    await updateData(loadData, saveData, jarayed => {
      if (jarayed.rooms[threadID]) jarayed.rooms[threadID].enabled = false;
    });
    return reply(stopped ? "⏹️ تم إيقاف جرائد في هذه المجموعة." : "ℹ️ لا يوجد إرسال جرائد نشط في هذه المجموعة.");
  }

  if (["سجل", "log", "logs"].includes(action)) {
    const jarayed = await updateData(loadData, saveData, () => {});
    const rows = jarayed.logs.filter(item => item.threadID === threadID).slice(-10);
    if (!rows.length) return reply("📜 لا يوجد سجل إرسال لهذه المجموعة.");
    const lines = ["📜 سجل جرائد — آخر 10 عمليات", "----------"];
    for (const item of rows) {
      lines.push(`${item.ok ? "✓" : "✗"} ${new Date(item.at).toLocaleString("ar")}${item.error ? " — " + item.error : ""}`);
    }
    lines.push("----------", `المحفوظ: ${jarayed.logs.filter(item => item.threadID === threadID).length} / ${MAX_LOGS} كحد أقصى عام`);
    return reply(lines.join("\n"));
  }

  if (!raw) {
    const jarayed = await updateData(loadData, saveData, () => {});
    const room = jarayed.rooms[threadID];
    return reply([
      "📰 JARAYED — إرسال متكرر بإدارة المطور",
      "----------",
      "جرائد <النص> — بدء الإرسال",
      "جرائد ايقاف — إيقاف الإرسال",
      "جرائد سجل — عرض سجل آخر العمليات",
      "----------",
      `الحالة: ${active.has(threadID) ? "يعمل" : "متوقف"}`,
      `النص المحفوظ: ${room?.message ? "نعم" : "لا"}`,
      "الفاصل: عشوائي من 3 إلى 7 دقائق."
    ].join("\n"));
  }

  if (raw.length > 1200) return reply("⚠️ النص طويل. الحد الأقصى 1200 حرف.");
  stop(threadID);
  const state = { stopped: false, timer: null };
  active.set(threadID, state);
  await updateData(loadData, saveData, jarayed => {
    jarayed.rooms[threadID] = {
      enabled: true,
      message: raw,
      startedAt: new Date().toISOString(),
      intervalMinMs: MIN_DELAY_MS,
      intervalMaxMs: MAX_DELAY_MS
    };
  });
  const first = await send(api, threadID, raw);
  await updateData(loadData, saveData, jarayed => {
    jarayed.logs.push({
      threadID,
      at: new Date().toISOString(),
      ok: first.ok,
      message: raw.slice(0, 180),
      error: first.ok ? "" : String(first.error?.message || "تعذر الإرسال").slice(0, 180)
    });
    jarayed.logs = jarayed.logs.slice(-MAX_LOGS);
  });
  schedule(api, threadID, raw, loadData, saveData, state);
  return reply(first.ok
    ? "✅ بدأ إرسال جرائد في هذه المجموعة. الفاصل عشوائي من 3 إلى 7 دقائق. استخدم «جرائد ايقاف» للإيقاف."
    : "⚠️ تم تشغيل الجدولة لكن تعذر إرسال الرسالة الأولى؛ راجع «جرائد سجل».");
};

module.exports.aliases = ["جرائد", "jarayed", "jaraid"];
module.exports.stopAll = () => {
  for (const threadID of active.keys()) stop(threadID);
};
module.exports._internals = { randomDelay, MIN_DELAY_MS, MAX_DELAY_MS, MAX_LOGS };
