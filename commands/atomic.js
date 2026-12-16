"use strict";

const rooms = new Map();
const ID_RE = /^\d{5,25}$/;
const IDLE_MS = 10000;

function norm(value) {
  return String(value || "").trim().toLowerCase()
    .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");
}

function parseTimer(tokens) {
  const parse = value => {
    const m = /^(\d+(?:\.\d+)?)(s|d|m)$/i.exec(String(value));
    if (!m) return null;
    return Math.round(Number(m[1]) * (m[2].toLowerCase() === "s" ? 1000 : 60000));
  };

  if (!tokens.length) return null;

  if (tokens.length === 1) {
    const ms = parse(tokens[0]);
    return ms && ms >= 1000 && ms <= 86400000
      ? { minMs: ms, maxMs: ms } : null;
  }

  if (tokens.length === 2) {
    const a = parse(tokens[0]);
    const b = parse(tokens[1]);
    if (!a || !b || a > b || a < 1000 || b > 86400000) return null;
    return { minMs: a, maxMs: b };
  }

  return null;
}

function describeTimer(timer) {
  if (!timer) return "غير مضبوط";
  const fmt = ms => ms % 60000 === 0
    ? `${ms / 60000}d`
    : `${Math.round(ms / 100) / 10}s`;

  return timer.minMs === timer.maxMs
    ? fmt(timer.minMs)
    : `${fmt(timer.minMs)} - ${fmt(timer.maxMs)}`;
}

function nextDelay(timer) {
  return Math.floor(
    timer.minMs + Math.random() * (timer.maxMs - timer.minMs + 1)
  );
}

function send(api, text, tid) {
  return new Promise(resolve => {
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      resolve(value);
    };

    const timeout = setTimeout(() => finish(null), 15000);

    try {
      const result = api.sendMessage(text, String(tid), (err, info) => {
        finish(err ? null : info);
      });
      if (result && typeof result.then === "function") {
        result.then(finish, () => finish(null));
      }
    } catch {
      finish(null);
    }
  });
}

async function getConfig(loadData, tid) {
  const data = (await loadData()) || {};
  data.atomic = data.atomic || {};
  data.atomic.rooms = data.atomic.rooms || {};

  if (!data.atomic.rooms[tid]) {
    data.atomic.rooms[tid] = {
      message: "",
      timer: null,
      savedIds: [],
      enabled: false
    };
  }

  return { data, cfg: data.atomic.rooms[tid] };
}

async function saveRoom(loadData, saveData, tid, patch) {
  const { data, cfg } = await getConfig(loadData, tid);
  Object.assign(cfg, patch);
  await saveData(data);
  return cfg;
}

function isAwake(room, now = Date.now()) {
  if (now - room.lastOtherActivity > IDLE_MS) return false;

  if (room.savedIds.size > 0 &&
      now - room.lastSavedActivity > IDLE_MS) return false;

  return true;
}

function stopRoom(tid) {
  const room = rooms.get(String(tid));
  if (!room) return false;

  clearInterval(room.watch);
  rooms.delete(String(tid));
  return true;
}

function startRoom(api, tid, cfg, loadData, saveData, botID) {
  tid = String(tid);
  stopRoom(tid);

  const savedIds = new Set(
    (Array.isArray(cfg.savedIds) ? cfg.savedIds : [])
      .map(String).filter(id => ID_RE.test(id))
  );

  const room = {
    tid,
    api,
    botID: String(botID || ""),
    message: String(cfg.message || ""),
    timer: cfg.timer,
    savedIds,
    lastSavedActivity: Date.now(),
    lastOtherActivity: Date.now(),
    nextSendAt: Date.now() + nextDelay(cfg.timer),
    watch: null,
    sending: false,
    loadData,
    saveData
  };

  rooms.set(tid, room);

  room.watch = setInterval(async () => {
    if (rooms.get(tid) !== room || room.sending) return;

    const now = Date.now();
    if (!isAwake(room, now)) return;
    if (!room.message || !room.timer || now < room.nextSendAt) return;

    room.sending = true;
    try {
      await send(api, room.message, tid);
    } finally {
      room.nextSendAt = Date.now() + nextDelay(room.timer);
      room.sending = false;
    }
  }, 500);

  room.watch.unref?.();
  return room;
}

// يستقبل نشاط الأعضاء قبل فلتر المطورين في index.js.
function handleMessage(api, event, loadData, saveData, botID) {
  if (!event || !["message", "message_reply"].includes(event.type)) return;

  const tid = String(event.threadID || "");
  const sender = String(event.senderID || "");
  if (!tid || !sender || sender === String(botID || "")) return;

  const room = rooms.get(tid);
  if (!room) return;

  if (room.savedIds.has(sender)) {
    room.lastSavedActivity = Date.now();
  } else {
    room.lastOtherActivity = Date.now();
  }
}

async function restoreRooms(api, loadData, saveData, config, botID) {
  const data = (await loadData()) || {};
  const saved = data.atomic?.rooms || {};
  let count = 0;

  for (const [tid, cfg] of Object.entries(saved)) {
    if (!ID_RE.test(tid) || cfg?.enabled !== true) continue;
    if (!cfg.message || !cfg.timer) continue;

    startRoom(api, tid, cfg, loadData, saveData, botID);
    count++;
  }

  return count;
}

module.exports = async (
  api, event, args, startTime, loadData, saveData,
  automicTimers, config, hostingInfo, botSentMessages,
  BOT_ID, builtInCommandNames, customCommandNames, commands, access = {}
) => {
  const tid = String(event?.threadID || "");
  if (!tid || access.isDeveloper !== true) return;

  const prefix = String(((await loadData()) || {}).prefix || "/");
  const reply = text => send(api, text, tid);
  const rest = args.slice(1);
  const key = norm(rest[0]);
  const { cfg } = await getConfig(loadData, tid);

  const rawText = () => String(event.body || "")
    .replace(/^\s*\S+\s*/, "").trim();

  if (!rest.length) {
    return reply(
      "⚛️ ATOMIC — نظام التكرار المستقل\n\n" +
      `${prefix}atomic <النص> — حفظ الرسالة\n` +
      `${prefix}atomic timer 30s — ضبط المؤقت\n` +
      `${prefix}atomic on — تشغيل في هذه المجموعة\n` +
      `${prefix}atomic off — إيقاف\n` +
      `${prefix}atomic add — حفظ صاحب الرسالة المردود عليها\n` +
      `${prefix}atomic add ID — حفظ عضو بالمعرف\n` +
      `${prefix}atomic remove ID — حذف عضو\n` +
      `${prefix}atomic list — عرض المحفوظين\n` +
      `${prefix}atomic info — معلومات الحالة\n\n` +
      "⏱ s = ثوانٍ، d/m = دقائق.\n" +
      "الخمول 10 ثوانٍ في أي فئة يوقف الإرسال حتى يعود النشاط."
    );
  }

  if (["timer", "مؤقت", "موقت"].includes(key)) {
    const timer = parseTimer(rest.slice(1));
    if (!timer) {
      return reply("⚠️ مثال: atomic timer 30s أو atomic timer 20s 40s");
    }

    await saveRoom(loadData, saveData, tid, { timer });
    const room = rooms.get(tid);
    if (room) {
      room.timer = timer;
      room.nextSendAt = Date.now() + nextDelay(timer);
    }
    return reply(`✅ تم حفظ مؤقت Atomic: ${describeTimer(timer)}`);
  }

  if (["on", "تشغيل"].includes(key)) {
    const latest = (await getConfig(loadData, tid)).cfg;
    if (!latest.message) return reply("⚠️ احفظ الرسالة أولاً.");
    if (!latest.timer) return reply("⚠️ اضبط المؤقت أولاً.");

    latest.enabled = true;
    await saveRoom(loadData, saveData, tid, latest);
    startRoom(api, tid, latest, loadData, saveData, BOT_ID);

    return reply(
      "⚛️ تم تشغيل Atomic في هذه المجموعة.\n" +
      `📝 الرسالة: ${latest.message}\n` +
      `⏱ المؤقت: ${describeTimer(latest.timer)}\n` +
      `👥 الأعضاء المحفوظون: ${latest.savedIds.length}\n` +
      "🔎 مراقبة النشاط مستقلة لكل فئة."
    );
  }

  if (["off", "ايقاف", "إيقاف"].includes(key)) {
    stopRoom(tid);
    await saveRoom(loadData, saveData, tid, { enabled: false });
    return reply("🛑 تم إيقاف Atomic في هذه المجموعة.");
  }

  if (["add", "اضافه", "إضافة"].includes(key)) {
    const repliedID = String(
      event.messageReply?.senderID ||
      event.messageReply?.participantID || ""
    );
    const manualID = String(rest[1] || "").trim();
    const id = manualID || repliedID;

    if (!ID_RE.test(id)) {
      return reply("⚠️ استخدم atomic add ID أو رد على رسالة العضو واكتب atomic add");
    }

    const ids = new Set(cfg.savedIds || []);
    if (ids.has(id)) return reply("ℹ️ هذا العضو محفوظ مسبقاً.");

    ids.add(id);
    await saveRoom(loadData, saveData, tid, { savedIds: [...ids] });

    const room = rooms.get(tid);
    if (room) {
      room.savedIds.add(id);
      if (room.savedIds.size === 1) room.lastSavedActivity = Date.now();
    }

    return reply(`✅ تمت إضافة العضو إلى قائمة Atomic:\n${id}`);
  }

  if (["remove", "حذف", "ازاله", "إزالة"].includes(key)) {
    const id = String(rest[1] || "").trim();
    if (!ID_RE.test(id)) return reply("⚠️ اكتب المعرف: atomic remove ID");

    const ids = new Set(cfg.savedIds || []);
    if (!ids.delete(id)) return reply("ℹ️ هذا المعرف غير موجود.");

    await saveRoom(loadData, saveData, tid, { savedIds: [...ids] });

    const room = rooms.get(tid);
    if (room) {
      room.savedIds.delete(id);
      if (!room.savedIds.size) room.lastSavedActivity = Date.now();
    }

    return reply(`✅ تم حذف العضو من قائمة Atomic:\n${id}`);
  }

  if (["list", "قائمه", "قائمة"].includes(key)) {
    const ids = cfg.savedIds || [];
    return reply(
      "⚛️ قائمة أعضاء Atomic المحفوظين\n\n" +
      (ids.length ? ids.map((id, i) => `${i + 1}. ${id}`).join("\n") : "لا يوجد أعضاء محفوظون.")
    );
  }

  if (["info", "معلومات", "حاله", "حالة"].includes(key)) {
    const room = rooms.get(tid);
    const status = !room ? "⏹ متوقف" :
      isAwake(room) ? "✅ نشط ويرسل حسب المؤقت" : "⏸ متوقف مؤقتاً بسبب الخمول";

    return reply(
      "⚛️ معلومات Atomic\n\n" +
      `الحالة: ${status}\n` +
      `الرسالة: ${cfg.message || "—"}\n` +
      `المؤقت: ${describeTimer(cfg.timer)}\n` +
      `المحفوظون: ${(cfg.savedIds || []).length}\n` +
      `المجموعات النشطة: ${rooms.size}`
    );
  }

  const message = rawText();
  if (!message) return reply(`⚠️ اكتب الرسالة: ${prefix}atomic <النص>`);

  await saveRoom(loadData, saveData, tid, { message });
  const room = rooms.get(tid);
  if (room) room.message = message;

  return reply(`✅ تم حفظ رسالة Atomic:\n${message}`);
};

module.exports.handleMessage = handleMessage;
module.exports.restoreRooms = restoreRooms;
module.exports._internals = { rooms, parseTimer, isAwake, startRoom, stopRoom };
module.exports.aliases = ["اتوميك", "اتومك"];
