"use strict";

const commandCard = require("../command-card");

function send(api, text, threadID, replyTo) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (error, info) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(error ? null : info || null);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة الإرسال")), 15000);
    try {
      const result = api.sendMessage(text, String(threadID), finish, replyTo);
      if (result && typeof result.then === "function") result.then(info => finish(null, info), error => finish(error));
    } catch (error) { finish(error); }
  });
}

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;
  const reply = text => send(api, text, threadID, event?.messageID);
  const data = (await loadData()) || {};
  const current = String(data.prefix || global.GoatBot?.config?.prefix || "/");
  const value = String((Array.isArray(args) ? args.slice(1) : []).join(" ") || "").trim();

  if (!value || ["حالة", "status"].includes(value.toLowerCase())) {
    return reply(commandCard({
      title: "PREFIX SYSTEM",
      description: "إدارة الرمز الذي تبدأ به أوامر JIBRIL.",
      usage: [
        `${current}prefix <الرمز> — تعيين بادئة جديدة`,
        `${current}prefix reset — إعادة البادئة إلى /`,
        `${current}prefix حالة — عرض البادئة الحالية`
      ],
      notes: [
        `البادئة الحالية: ${current}`,
        "يجب أن تكون البادئة من 1 إلى 5 محارف دون مسافات."
      ]
    }));
  }
  const next = ["reset", "إعادة", "افتراضي"].includes(value.toLowerCase()) ? "/" : value;
  if (next.length > 5 || /\s/.test(next) || /[\u0000-\u001f]/.test(next)) {
    return reply("⚠️ البادئة يجب أن تكون من 1 إلى 5 محارف بدون مسافات.");
  }
  data.prefix = next;
  await saveData(data);
  if (global.GoatBot?.config) global.GoatBot.config.prefix = next;
  return reply(`✅ تم تغيير بادئة أوامر جبريل إلى: ${next}`);
};

module.exports.aliases = ["بادئة", "بادئه"];
