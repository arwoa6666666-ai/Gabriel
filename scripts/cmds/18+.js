"use strict";

const warningMessages = [
  "تنبيه: خلّونا نحافظ على احترام المجموعة ونتجنب الألفاظ غير اللائقة.",
  "رجاءً أوقفوا الكلام غير المناسب. خلّوا المحادثة محترمة للجميع.",
  "تذكير لطيف: يُرجى الابتعاد عن الكلمات والمحتوى غير اللائق."
];

module.exports = {
  config: {
    name: "18+",
    version: "2.1.0",
    author: "Sifat / adapted for JIBRIL",
    role: 1,
    description: { en: "Detects inappropriate language and warns the group (toggleable)." },
    category: "protection",
    guide: { en: "Use +18+ on / off to toggle detection; use +18+ to check status." }
  },

  onStart: async function ({ message, args, globalData }) {
    const key = "anti18_enabled";
    const subCmd = String(args?.[0] || "").toLowerCase();

    if (!subCmd) {
      const status = globalData[key] === true ? "🟢 ON" : "🔴 OFF";
      return message.reply(`🔐 Anti-18+ Mode is currently: ${status}`);
    }
    if (subCmd === "on") {
      globalData[key] = true;
      return message.reply("✅ Anti-18+ detection is now ON.");
    }
    if (subCmd === "off") {
      globalData[key] = false;
      return message.reply("❌ Anti-18+ detection is now OFF.");
    }
    return message.reply("⚠️ Usage: +18+ on / off");
  },

  onChat: async function ({ event, message, globalData }) {
    if (globalData["anti18_enabled"] !== true || !event?.body) return;

    const badWords = [
      "fuck", "fuk", "f*ck", "phuck", "phuk", "fawk",
      "sex", "s3x", "seggs", "dick", "dik", "boobs", "boob",
      "pussy", "pusy", "chod", "chud", "choda", "chudi",
      "চোদ", "চুদ", "চুদা", "চুদি", "ভোদা", "ভোদ", "ফাক",
      "ধন", "বাইনচোদ", "সেক্স", "বাল"
    ];

    const normalize = value => String(value).toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    const body = normalize(event.body);
    const matched = badWords.some(word => body.includes(normalize(word)));
    if (!matched) return;

    const warning = warningMessages[Math.floor(Math.random() * warningMessages.length)];
    return message.reply(warning);
  }
};
