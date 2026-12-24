"use strict";

function duration(ms) {
  let seconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(seconds / 86400); seconds %= 86400;
  const hours = Math.floor(seconds / 3600); seconds %= 3600;
  const minutes = Math.floor(seconds / 60); seconds %= 60;
  return [days + "d", hours + "h", minutes + "m", seconds + "s"].join(" ");
}

function send(api, text, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(info || null);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة إرسال معلومات البوت")), 20000);
    try {
      const result = api.sendMessage(text, String(threadID), finish, replyTo);
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;
  const memory = process.memoryUsage();
  const mib = value => (value / 1024 / 1024).toFixed(1) + " MB";
  const engine = String(process.env.JIBRIL_FCA_ENGINE || "nexus-fca");
  const session = String(process.env.JIBRIL_SESSION_ID || "1");
  const commandCount = Number(global.GoatBot?.commands?.size || 0);
  const lines = [
    "╭━━〔 🤖 Sifat Bot Status 〕━━╮",
    "",
    "الاسم: جبريل",
    "المحرك: " + engine,
    "الجلسة: " + session,
    "المعرّف: " + String(botID || api.getCurrentUserID?.() || "غير متاح"),
    "مدة التشغيل: " + duration(process.uptime() * 1000),
    "Node.js: " + process.version,
    "الأوامر المحمّلة: " + commandCount,
    "RAM: " + mib(memory.rss) + " (Heap " + mib(memory.heapUsed) + ")",
    "",
    "🔒 معلومات تشخيصية فقط؛ لا تنفّذ أوامر نظام ولا تتصل بخدمات خارجية."
  ];
  return send(api, lines.join("\n"), threadID, event?.messageID);
};

module.exports.aliases = ["binfo", "معلومات"];
