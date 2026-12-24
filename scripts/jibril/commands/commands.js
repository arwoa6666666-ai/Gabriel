"use strict";

const DETAILS = [
  ["commands", "اوامر", "عرض قائمة الأوامر"],
  ["prefix", "بادئة", "تغيير بادئة الأوامر"],
  ["nik", "كنيات", "إدارة كنيات أعضاء المجموعة"],
  ["nm", "اسم", "حماية اسم المجموعة"],
  ["info", "معلومات", "عرض معلومات جبريل ومدة التشغيل والموارد"],
  ["unsend", "delete", "حذف رسالة البوت بالرد عليها"],
  ["song", "اغنية", "إرسال أغنية mp3 من يوتيوب"],
  ["addlock", "اضافة", "إدارة حسابات الإضافة عند مغادرة عضو"],
  ["devil", "ديفل", "نظام الرسائل والمؤقت دون مغادرة المجموعة"],
  ["angel", "ang", "رسائل تلقائية ذكية مع التوقف بعد 3 رسائل والمغادرة بعد 16 دقيقة صمت"],
  ["admin", "ادارة", "قائمة إدارة Messenger ذات الخيارات الستة"],
  ["groupinfo", "boxinfo", "عرض معلومات المجموعة — أمر Sifat آمن للقراءة فقط"],
  ["botinfo", "binfo", "عرض حالة البوت والموارد — أمر Sifat آمن للقراءة فقط"],
];

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;
  const data = await loadData();
  const prefix = String(data?.prefix || "/");
  const lines = ["╭━━〔 🕊️ أوامر جبريل 〕━━╮", ""];
  for (const [name, alias, description] of DETAILS) {
    if (name !== "commands" && typeof commands?.[name] !== "function") continue;
    lines.push(`• ${prefix}${name}  (${prefix}${alias})`, `  ${description}`);
  }
  lines.push("", `ℹ️ البادئة الحالية: ${prefix}`, "🔒 جميع الأوامر للمطور المسجل فقط.");
  return api.sendMessage(lines.join("\n"), threadID, (err) => { if (err) console.error("[جبريل COMMANDS]", err.message || err); }, event?.messageID);
};
module.exports.aliases = ["help", "اوامر", "الأوامر", "الاوامر", "مساعدة"];
