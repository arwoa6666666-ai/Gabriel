"use strict";

module.exports = function commandCard({ title, description, usage = [], notes = [] } = {}) {
  const lines = [
    "╭━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╮",
    "         𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆",
    `          ${String(title || "JIBRIL COMMAND").trim()}`,
    "╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯",
    "",
    `〔 ${String(description || "أداة من أدوات جبريل").trim()} 〕`,
    "",
    "〔 طريقة الاستخدام 〕",
    ...(usage.length ? usage.map(item => "✦ " + item) : ["✦ لا توجد خيارات إضافية."])
  ];
  if (notes.length) lines.push("", "〔 ملاحظات 〕", ...notes.map(item => "• " + item));
  lines.push("", "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━", "𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆");
  return lines.join("\n");
};
