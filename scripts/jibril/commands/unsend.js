"use strict";

const commandCard = require("../command-card");

module.exports = async (
  api,
  event,
  args,
  startTime,
  loadData,
  saveData,
  automicTimers,
  config,
  hostingInfo,
  botSentMessages,
  BOT_ID,
  builtInCommandNames,
  customCommandNames,
  commands,
  access = {}
) => {
  const threadID = event && event.threadID;
  const reply = event && event.messageReply;

  const botID =
    BOT_ID ||
    (typeof api.getCurrentUserID === "function"
      ? api.getCurrentUserID()
      : null);

  if (access.isDeveloper !== true) return false;

  if (!threadID || !reply || !reply.messageID) {
    if (threadID && typeof api?.sendMessage === "function") {
      const prefix = String(((await loadData()) || {}).prefix || "/");
      const help = commandCard({
        title: "UNSEND SYSTEM",
        description: "حذف رسالة أرسلها بوت JIBRIL من المحادثة.",
        usage: [
          "ردّ على رسالة البوت التي تريد حذفها.",
          `${prefix}unsend — حذف الرسالة التي رددت عليها`,
          `${prefix}delete — الاسم البديل للأمر`
        ],
        notes: ["لا يمكن حذف رسائل الأعضاء أو الرسائل التي لا تخص البوت."]
      });
      try {
        const result = api.sendMessage(help, String(threadID),
          error => { if (error) console.error("[UNSEND HELP]", error.message || error); },
          event?.messageID);
        if (result && typeof result.catch === "function") result.catch(error => console.error("[UNSEND HELP]", error.message || error));
      } catch (error) { console.error("[UNSEND HELP]", error.message || error); }
    }
    console.log("[UNSEND] Reply to a bot message first.");
    return false;
  }

  if (
    !botID ||
    !reply.senderID ||
    String(reply.senderID) !== String(botID)
  ) {
    console.log("[UNSEND] The replied message was not sent by this bot.");
    return false;
  }

  const replyThreadID = reply.threadID || reply.thread_id;

  if (
    replyThreadID &&
    String(replyThreadID) !== String(threadID)
  ) {
    console.log("[UNSEND] The replied message does not belong to this chat.");
    return false;
  }

  try {
    await new Promise((resolve, reject) => {
      let settled = false;
      const finish = error => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        error ? reject(error) : resolve();
      };
      const timer = setTimeout(() => finish(new Error("انتهت مهلة حذف الرسالة")), 15000);
      try {
        const result = api.unsendMessage(String(reply.messageID), finish);
        if (result && typeof result.then === "function") result.then(() => finish(), finish);
      } catch (error) { finish(error); }
    });

    if (Array.isArray(botSentMessages?.[threadID])) {
      botSentMessages[threadID] = botSentMessages[threadID].filter(
        id => String(id) !== String(reply.messageID)
      );
    }

    console.log("[UNSEND] Deleted target message:", reply.messageID);
    return true;
  } catch (error) {
    console.error("[UNSEND] Message deletion failed:", error);
    return false;
  }
};

module.exports.aliases = ["delete"];
