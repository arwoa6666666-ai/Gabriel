"use strict";
const SECTIONS = [
  { title: "〔 الإدارة والتشغيل 〕", items: [
    ["commands", "اوامر", "عرض قائمة الأوامر"],
    ["info", ["uptime", "ابتايم"], "بطاقة مدة التشغيل ومعلومات الجهاز"],
    ["prefix", "بادئة", "تغيير بادئة الأوامر"]
  ]},
  { title: "〔 حماية المجموعة 〕", items: [
    ["nik", "كنيات", "إدارة كنيات أعضاء المجموعة"],
    ["nm", "اسم", "حماية اسم المجموعة"]
  ]},
  { title: "〔 أدوات المطور 〕", items: [
    ["atomic", "اتوميك", "رسالة ومؤقت وقائمة إضافة وحذف الأعضاء"],
    ["addlok", "addlock", "إدارة الحسابات المحفوظة"],
    ["devil", "ديفل", "نظام الرسائل والمؤقت"],
    ["unsend", "delete", "حذف رسالة البوت بالرد عليها"],
    ["song", "اغنية", "البحث عن أغنية وإرسالها"]
  ]}
];
module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const tid = String(event?.threadID || "");
  if (!tid) return;
  const prefix = String((await loadData())?.prefix || "/");
  const lines = [
    "╭━━━━━━━━━━━━━━━━━━━━━━━━━━╮", "       ✦  J I B R I L  ✦",
    "          مركز الأوامر", "╰━━━━━━━━━━━━━━━━━━━━━━━━━━╯", ""
  ];
  for (const section of SECTIONS) {
    const entries = section.items.filter(([name]) => name === "commands" || typeof commands?.[name] === "function");
    if (!entries.length) continue;
    lines.push(section.title, "────────────────────────");
    for (const [name, alias, description] of entries) {
      const aliases = Array.isArray(alias) ? alias : (alias ? [alias] : []);
      lines.push("✧ " + [prefix + name, ...aliases.map(value => prefix + value)].join("  •  "), "   " + description);
    }
    lines.push("");
  }
  lines.push("━━━━━━━━━━━━━━━━━━━━━━━━━━", "البادئة الحالية: " + prefix, "🔒 الوصول للمطورين المصرّح لهم فقط.");
  return api.sendMessage(lines.join("\n"), tid,
    error => { if (error) console.error("[جبريل COMMANDS]", error.message || error); }, event?.messageID);
};
module.exports.aliases = ["help", "اوامر", "الأوامر", "الاوامر", "مساعدة"];
