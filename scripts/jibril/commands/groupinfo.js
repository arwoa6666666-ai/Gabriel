"use strict";

function send(api, text, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error, info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(info || null);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة إرسال معلومات المجموعة")), 20000);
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
  try {
    const info = await api.getThreadInfo(threadID);
    if (!info || typeof info !== "object") throw new Error("لم تُرجع مكتبة Messenger معلومات المجموعة.");
    const participants = Array.isArray(info.participantIDs) ? info.participantIDs : [];
    const admins = Array.isArray(info.adminIDs) ? info.adminIDs : [];
    const name = String(info.threadName || info.name || "مجموعة بدون اسم").slice(0, 100);
    const emoji = String(info.emoji || "غير محدد");
    const approval = info.approvalMode === true ? "مفعّل" : info.approvalMode === false ? "معطّل" : "غير معروف";
    const lines = [
      "╭━━〔 🛡️ معلومات المجموعة | Sifat 〕━━╮",
      "",
      "الاسم: " + name,
      "المعرّف: " + threadID,
      "الأعضاء: " + participants.length,
      "المشرفون: " + admins.length,
      "رمز المجموعة: " + emoji,
      "موافقة الانضمام: " + approval,
      "",
      "ℹ️ أمر قراءة فقط؛ لا يغيّر إعدادات المجموعة."
    ];
    return await send(api, lines.join("\n"), threadID, event?.messageID);
  } catch (error) {
    return send(api, "تعذر جلب معلومات المجموعة: " + String(error?.message || error).slice(0, 180), threadID, event?.messageID);
  }
};

module.exports.aliases = ["boxinfo", "مجموعة"];
