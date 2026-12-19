"use strict";

const commandCard = require("../command-card");

const rooms = new Map();

const tuning = {
  pollMs: 3000,
  silenceMs: 3 * 60 * 1000,
  burstCount: 3,
  burstGapMs: 1000,
  pauseMs: 16 * 60 * 1000,
  minDelayMs: 1000,
  idleRetryMs: 5000,
  windowMinMs: 12 * 1000
};

const UNIT_MS = { s: 1000, c: 60000, d: 60000, m: 60000 };
const AUTO_TIMER_MS = 6 * 60 * 60 * 1000;
const RANDOM_TIMER = { mode: "window", min: 12000, max: 60000 };
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz";
const CALL_TIMEOUT = 30000;

const norm = s => String(s || "").trim().toLowerCase()
  .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");

const errText = e => e?.message || e?.error ||
  (typeof e === "string" ? e : "خطأ غير معروف");

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function callApi(api, name, args) {
  return new Promise((resolve, reject) => {
    const fn = api?.[name];
    if (typeof fn !== "function") {
      reject(new Error(`المكتبة لا توفر الدالة ${name}`));
      return;
    }

    let done = false;
    const finish = (err, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      err ? reject(err) : resolve(value);
    };

    const timer = setTimeout(
      () => finish(new Error("انتهت مهلة الطلب")),
      CALL_TIMEOUT
    );

    try {
      const result = fn.call(api, ...args, (err, value) =>
        finish(err, value)
      );
      if (result && typeof result.then === "function") {
        result.then(value => finish(null, value), finish);
      }
    } catch (error) {
      finish(error);
    }
  });
}

function sendMsg(api, text, threadID, replyTo) {
  return new Promise(resolve => {
    let done = false;
    const finish = info => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(info || null);
    };

    const timer = setTimeout(() => finish(null), 15000);

    try {
      const result = api.sendMessage(
        text,
        String(threadID),
        (err, info) => finish(err ? null : info),
        replyTo
      );

      if (result && typeof result.then === "function") {
        result.then(finish, () => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

async function getCfg(ctx) {
  const data = (await ctx.loadData()) || {};
  data.devil ||= {};
  const cfg = data.devil;
  const changedAt = Number(cfg.timerChangedAt) || 0;
  if (!validTimer(cfg.timer) || !changedAt || Date.now() - changedAt >= AUTO_TIMER_MS) {
    cfg.timer = { ...RANDOM_TIMER };
    cfg.timerChangedAt = Date.now();
    cfg.timerAutoChangedAt = cfg.timerChangedAt;
    await ctx.saveData(data);
  }
  return cfg;
}

async function persistRoom(ctx, tid, enabled) {
  const data = (await ctx.loadData()) || {};
  data.devil ||= {};
  const saved = { ...(data.devil.rooms || {}) };

  if (enabled) saved[String(tid)] = true;
  else delete saved[String(tid)];

  data.devil.rooms = saved;
  await ctx.saveData(data);
}

function parseDur(token) {
  const match = /^(\d+(?:\.\d+)?)([scdm])$/i.exec(String(token).trim());
  if (!match) return null;

  const unit = match[2].toLowerCase();
  const ms = Math.round(Number(match[1]) * UNIT_MS[unit]);

  return Number.isFinite(ms) && ms > 0 ? { ms, unit } : null;
}

function parseTimer(tokens) {
  const list = tokens.slice();
  let force = null;

  const first = norm(list[0]);
  if (["ثابت", "fixed"].includes(first)) {
    force = "fixed";
    list.shift();
  } else if (["عشوائي", "rand", "random"].includes(first)) {
    force = "window";
    list.shift();
  }

  const parts = list.flatMap(token => String(token).split("-")).filter(Boolean);
  if (!parts.length || parts.length > 2) return null;

  const values = parts.map(parseDur);
  if (values.some(value => !value)) return null;

  if (values.length === 2) {
    if (force) return null;
    const a = Math.max(tuning.minDelayMs, values[0].ms);
    const b = Math.max(tuning.minDelayMs, values[1].ms);
    return { mode: "range", min: Math.min(a, b), max: Math.max(a, b) };
  }

  const value = values[0];
  const mode = force || (value.unit === "s" || (value.unit === "c" && value.ms > 60000) ? "fixed" : "window");

  if (mode === "fixed") {
    const ms = Math.max(tuning.minDelayMs, value.ms);
    return { mode: "fixed", min: ms, max: ms };
  }

  const max = Math.max(tuning.minDelayMs, value.ms);
  const min = Math.min(Math.max(tuning.minDelayMs, tuning.windowMinMs), max);
  return { mode: "window", min, max };
}

function validTimer(timer) {
  if (!timer || typeof timer !== "object") return false;
  const min = Number(timer.min);
  const max = Number(timer.max);

  return ["fixed", "range", "window"].includes(timer.mode) &&
    Number.isFinite(min) && Number.isFinite(max) &&
    min >= tuning.minDelayMs && max >= min && max <= 86400000;
}

function describeTimer(timer) {
  if (!validTimer(timer)) return "غير مضبوط";
  const fmt = ms => ms % 60000 === 0
    ? `${ms / 60000}c`
    : `${Math.round(ms / 100) / 10}s`;

  if (timer.mode === "fixed") return `ثابت كل ${fmt(timer.min)}`;
  return `عشوائي بين ${fmt(timer.min)} و${fmt(timer.max)}`;
}

function nextDelay(timer) {
  if (!validTimer(timer)) return tuning.idleRetryMs;

  const raw = timer.min + Math.random() * (timer.max - timer.min);
  const rounded = Math.round(raw / 1000) * 1000;
  return Math.min(timer.max, Math.max(timer.min, rounded));
}

function randomFooter() {
  let value = "";
  for (let i = 0; i < 12; i++) value += LETTERS[Math.floor(Math.random() * LETTERS.length)];
  return "⟡ " + value + " ⟡";
}

function formatDevilMessage(message) {
  return "𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆\n" + String(message) + "\n" + randomFooter();
}

async function post(room, message) {
  const info = await sendMsg(room.api, formatDevilMessage(message), room.tid);

  if (info?.messageID && Array.isArray(room.botSentMessages)) {
    room.botSentMessages.push(info.messageID);
  }

  return info;
}

function stopRoom(tid) {
  const key = String(tid);
  const room = rooms.get(key);
  if (!room) return false;

  room.stopped = true;
  clearTimeout(room.timer);
  clearTimeout(room.watch);
  clearInterval(room.nicknameTimer);
  rooms.delete(key);
  return true;
}

async function sendLoop(room) {
  clearTimeout(room.timer);
  if (room.stopped || room.state !== "active" || room.sending) return;

  const cfg = await getCfg(room.ctx);
  if (room.stopped || room.state !== "active") return;

  if (!cfg.message || !validTimer(cfg.timer)) {
    room.timer = setTimeout(() => sendLoop(room), tuning.idleRetryMs);
    return;
  }

  room.sending = true;
  try {
    await post(room, String(cfg.message));
  } finally {
    room.sending = false;
  }

  if (room.stopped || room.state !== "active") return;
  room.timer = setTimeout(() => sendLoop(room), nextDelay(cfg.timer));
}

async function enterPause(room) {
  if (room.stopped || room.state !== "active") return;

  clearTimeout(room.timer);
  room.state = "paused";
  room.pausedAt = Date.now();

  const cfg = await getCfg(room.ctx);
  if (cfg.message) {
    for (let i = 0; i < tuning.burstCount; i++) {
      if (room.stopped || room.state !== "paused") return;
      await post(room, String(cfg.message));
      if (i < tuning.burstCount - 1) await sleep(tuning.burstGapMs);
    }
  }

  console.log(`[DEVIL] ${room.tid}: توقف مؤقت بعد الصمت`);
}

async function leaveRoom(room) {
  if (room.stopped) return;

  const { ctx, tid } = room;
  stopRoom(tid);

  try {
    await persistRoom(ctx, tid, false);
  } catch (error) {
    console.error(`[DEVIL] تعذر حفظ خروج ${tid}:`, errText(error));
  }

  try {
    await callApi(ctx.api, "removeUserFromGroup", [
      String(ctx.BOT_ID),
      String(tid)
    ]);
    console.log(`[DEVIL] ${tid}: خرج البوت بعد استمرار الصمت`);
  } catch (error) {
    console.error(`[DEVIL] تعذر الخروج من ${tid}:`, errText(error));
  }
}

async function restoreNickname(room) {
  if (room.stopped || room.nicknameBusy) return;
  room.nicknameBusy = true;
  try {
    const cfg = await getCfg(room.ctx);
    if (cfg.nicknameEnabled === true && !room.nicknameUnsupported) {
      if (typeof room.api?.changeNickname !== "function") {
        room.nicknameUnsupported = true;
        console.warn("[DEVIL NICKNAME] changeNickname is not supported by the active FCA provider");
        return;
      }
      await callApi(room.api, "changeNickname", ["｢🏴‍☠️｣ Ꭻ꯭i֮҈bິr︩︪", room.tid, String(room.ctx.BOT_ID)]);
    }
  } catch (error) {
    console.error("[DEVIL NICKNAME] " + room.tid + ": " + errText(error));
  } finally {
    room.nicknameBusy = false;
  }
}

function startRoom(ctx, tid) {
  tid = String(tid);
  stopRoom(tid);

  const room = {
    ctx,
    api: ctx.api,
    tid,
    state: "active",
    stopped: false,
    sending: false,
    timer: null,
    watch: null,
    nicknameTimer: null,
    nicknameBusy: false,
    nicknameUnsupported: false,
    lastHuman: Date.now(),
    pausedAt: 0,
    botSentMessages: ctx.botSentMessages || []
  };

  rooms.set(tid, room);

  const tick = async () => {
    if (room.stopped) return;

    try {
      const now = Date.now();

      if (
        room.state === "active" &&
        now - room.lastHuman >= tuning.silenceMs
      ) {
        await enterPause(room);
      } else if (
        room.state === "paused" &&
        room.pausedAt &&
        now - room.pausedAt >= tuning.pauseMs
      ) {
        await leaveRoom(room);
        return;
      }
    } catch (error) {
      console.error("[DEVIL] خطأ في المراقبة:", errText(error));
    }

    if (!room.stopped) {
      room.watch = setTimeout(tick, tuning.pollMs);
    }
  };

  sendLoop(room);
  restoreNickname(room);
  room.nicknameTimer = setInterval(() => restoreNickname(room), 16000);
  room.nicknameTimer.unref?.();
  room.watch = setTimeout(tick, tuning.pollMs);
  return room;
}

async function resumeAll(ctx) {
  const data = (await ctx.loadData()) || {};
  const cfg = data.devil || {};
  const savedRooms = cfg.rooms || {};
  let restored = 0;

  for (const [tid, enabled] of Object.entries(savedRooms)) {
    if (enabled !== true || !/^\d{5,25}$/.test(tid)) continue;
    if (rooms.has(tid)) continue;

    startRoom(ctx, tid);
    restored++;
    console.log(`[DEVIL] restored room ${tid}`);
  }

  return restored;
}

module.exports = async (
  api, event, args, startTime, loadData, saveData, timers,
  config, host, sent, botID, builtins, customs, commands, access = {}
) => {
  // runtime.js يتحقق من هوية المطور قبل استدعاء الأمر.
  if (access.isDeveloper !== true) return;

  const tid = String(event?.threadID || "");
  if (!tid) return;

  const reply = message => sendMsg(api, message, tid, event?.messageID);
  const ctx = {
    api, loadData, saveData, config,
    BOT_ID: String(botID || api.getCurrentUserID()),
    botSentMessages: sent || []
  };

  const data = (await loadData()) || {};
  data.devil ||= {};
  const d = data.devil;
  const prefix = String(data.prefix || "/");
  const rest = args.slice(1);
  const key = norm(rest[0]);

  if (!rest.length && !event?.messageReply?.body) {
    return reply(commandCard({
      title: "DEVIL SYSTEM",
      description: "نظام رسائل ذكي مع مؤقت عام للغرف المفعّلة.",
      usage: [
        `${prefix}devil <الرسالة> — حفظ الرسالة`,
        `${prefix}devil مؤقت — ضبط المؤقت العام`,
        `${prefix}devil room — تشغيل DEVIL في المجموعة الحالية`,
        `${prefix}devil off — إيقاف المجموعة الحالية`,
        `${prefix}devil off all — إيقاف جميع المجموعات`,
        `${prefix}devil info — عرض الإعدادات`,
        `${prefix}devil تحديث — مسح إعدادات الرسائل`
      ],
      notes: [
        "18s = 18 ثانية ثابتة، و17c = 17 دقيقة ثابتة.",
        "47s-67s أو 67c-88c = اختيار عشوائي بين الحدين.",
        "1c = المؤقت العشوائي الافتراضي من 12 إلى 60 ثانية.",
        "يُحفظ المؤقت لجميع الغرف، لكن كل مجموعة تحتاج إلى تفعيل مستقل بأمر room.",
        "يتغيّر المؤقت تلقائيًا كل 6 ساعات إذا لم يحدّثه المطوّر.",
        "بعد 3 دقائق صمت يرسل 3 رسائل، ثم يتوقف 16 دقيقة، وبعدها يخرج إن استمر الخمول."
      ]
    }));
  }

  if (["مؤقت", "موقت", "timer"].includes(key)) {
    const tokens = rest.slice(1);
    if (!tokens.length) {
      d.timerPrompt = { developerId: String(event?.senderID || event?.userID || ""), requestedAt: Date.now() };
      await saveData(data);
      return reply("⏱ اكتب الفاصل الآن وسأحفظه مباشرة. أمثلة: 18s | 17c | 47s-67s | 67c-88c | 1c");
    }

    const timer = parseTimer(tokens);
    if (!timer) {
      return reply(
        "⚠️ صيغة غير صحيحة.\n" +
        "أمثلة: 18s | 17c | 47s-67s | 67c-88c | 1c"
      );
    }

    d.timer = timer;
    d.timerChangedAt = Date.now();
    delete d.timerPrompt;
    await saveData(data);
    return reply(`✅ تم حفظ المؤقت: ${describeTimer(timer)}`);
  }

  if (["room", "غرفه", "روم", "تشغيل"].includes(key) && rest.length === 1) {
    await resumeAll(ctx);
    startRoom(ctx, tid);
    await persistRoom(ctx, tid, true);

    const cfg = await getCfg(ctx);
    const missing = [];
    if (!cfg.message) missing.push("الرسالة");
    if (!validTimer(cfg.timer)) missing.push("المؤقت");

    return reply(
      "😈 تم تفعيل Devil في هذه المجموعة.\n" +
      (missing.length
        ? `⚠️ ينقص إعداد: ${missing.join(" و")}. سيبدأ عند اكتماله.`
        : `📝 الرسالة: ${cfg.message}\n⏱ المؤقت: ${describeTimer(cfg.timer)}`) +
      "\n\nيراقب نشاط الأعضاء: 3 دقائق صمت ثم 3 رسائل، وبعدها توقف 16 دقيقة."
    );
  }

  if (key === "off" || key === "ايقاف") {
    const sub = norm(rest[1]);

    if (["all", "الكل"].includes(sub)) {
      const ids = [...rooms.keys()];
      for (const id of ids) stopRoom(id);

      d.rooms = {};
      await saveData(data);
      return reply(`🛑 تم إيقاف ${ids.length} مجموعة.`);
    }

    const wasActive = stopRoom(tid);
    await persistRoom(ctx, tid, false);
    return reply(wasActive
      ? "🛑 تم إيقاف Devil في هذه المجموعة."
      : "ℹ️ Devil غير مفعّل هنا.");
  }

  if (["info", "معلومات", "حاله", "🌐"].includes(key)) {
    const room = rooms.get(tid);
    let status = "⏹ متوقف";

    if (room?.state === "active") {
      const left = Math.max(
        0,
        tuning.silenceMs - (Date.now() - room.lastHuman)
      );
      status = `✅ يعمل — الإيقاف بعد ${Math.ceil(left / 1000)} ثانية صمت`;
    } else if (room?.state === "paused") {
      const left = Math.max(
        0,
        tuning.pauseMs - (Date.now() - room.pausedAt)
      );
      status = `⏸ توقف مؤقت — الخروج بعد ${Math.ceil(left / 1000)} ثانية إن لم يعد النشاط`;
    }

    return reply(
      "🌐 معلومات Devil\n\n" +
      `📝 الرسالة: ${d.message || "—"}\n` +
      `⏱ المؤقت: ${describeTimer(d.timer)}\n` +
      `🏠 هذه المجموعة: ${status}\n` +
      `📡 المجموعات النشطة: ${rooms.size}`
    );
  }

  if (["تحديث", "update", "reset"].includes(key)) {
    d.message = "";
    d.timer = null;
    await saveData(data);
    return reply(
      "🔄 تم مسح الرسالة والمؤقت.\n" +
      `1) ${prefix}devil <النص>\n` +
      `2) ${prefix}devil مؤقت 30s\n` +
      "المجموعات النشطة ستنتظر الإعدادات الجديدة."
    );
  }

  let message = String(event?.body || "")
    .replace(/^\s*\S+\s*/, "")
    .trim();

  if (["رساله", "رسالة", "msg", "message"].includes(key)) {
    message = rest.slice(1).join(" ").trim();
  }

  if (!message && event?.messageReply?.body) {
    message = String(event.messageReply.body).trim();
  }

  if (!message) {
    return reply(`⚠️ اكتب الرسالة: ${prefix}devil <النص>`);
  }

  d.message = message;
  await saveData(data);
  return reply(`✅ تم حفظ الرسالة:\n${message}`);
};

module.exports.handleMessage = async (event, botID, loadData, saveData, api) => {
  const senderID = String(event?.senderID || event?.userID || "");
  if (!event?.messageID || !senderID || senderID === String(botID || "")) return;

  if (typeof loadData === "function" && typeof saveData === "function") {
    const data = (await loadData()) || {};
    const prompt = data.devil?.timerPrompt;
    if (prompt && prompt.developerId === senderID) {
      if (Date.now() - Number(prompt.requestedAt || 0) > 10 * 60 * 1000) {
        delete data.devil.timerPrompt;
        await saveData(data);
      } else {
        const timer = parseTimer([String(event?.body || "").trim()]);
        if (timer) {
          data.devil.timer = timer;
          data.devil.timerChangedAt = Date.now();
          delete data.devil.timerPrompt;
          await saveData(data);
          await sendMsg(api, "✅ تم حفظ المؤقت العام لكل مجموعات Devil: " + describeTimer(timer), String(event.threadID), event.messageID);
          return;
        }
        await sendMsg(api, "⚠️ صيغة غير صحيحة. أمثلة: 18s | 17c | 47s-67s | 67c-88c | 1c", String(event.threadID), event.messageID);
        return;
      }
    }
  }

  const tid = String(event?.threadID || "");
  const room = rooms.get(tid);
  if (!room) return;
  room.lastHuman = Date.now();
  if (room.state === "paused") {
    room.state = "active";
    room.pausedAt = 0;
    clearTimeout(room.timer);
    console.log("[DEVIL] " + tid + ": استئناف بعد نشاط بشري");
    sendLoop(room);
  }
};

module.exports.resumeAll = resumeAll;

module.exports.stopAll = () => {
  for (const tid of [...rooms.keys()]) stopRoom(tid);
};

module.exports.tuning = tuning;
module.exports._internals = {
  parseTimer,
  nextDelay,
  describeTimer,
  formatDevilMessage,
  rooms
};
module.exports._parseInterval = token => {
  const parsed = parseDur(token);
  return parsed?.ms || 0;
};
module.exports.aliases = ["devil"];
