"use strict";

const rooms = new Map();
const pendingTimers = new Map();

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
const CALL_TIMEOUT = 30000;

const REPEAT_HEADER = "𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆";
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
function randomLetter() { return LETTERS[Math.floor(Math.random() * LETTERS.length)]; }
const AUTO_ROTATE_MS = 6 * 60 * 60 * 1000;
let autoRotationTimer = null;
let autoRotationContext = null;
const FOOTER_GLYPHS = Array.from("𝑨𝑩𝑪𝑫𝑬𝑭𝑮𝑯𝑰𝑱𝑲𝑳𝑴𝑵𝑶𝑷𝑸𝑹𝑺𝑻𝑼𝑽𝑾𝑿𝒀𝒁");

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
  const cfg = data.devil || {};
  const timer = cfg.timer;
  // ترحيل المؤقتات القديمة الثابتة بالدقائق إلى نافذة عشوائية تبدأ من 12 ثانية.
  if (timer && timer.mode === "fixed" && Number(timer.min) >= 60000) {
    const max = Math.min(86400000, Math.max(tuning.windowMinMs, Number(timer.min)));
    cfg.timer = { mode: "window", min: Math.min(tuning.windowMinMs, max), max };
    data.devil = cfg;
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
  if (!enabled) {
    data.devil.roomStates ||= {};
    delete data.devil.roomStates[String(tid)];
  }
  await ctx.saveData(data);
}

async function persistRoomCheckpoint(room) {
  if (!room || room.stopped) return;
  const data = (await room.ctx.loadData()) || {};
  data.devil ||= {};
  data.devil.roomStates ||= {};
  data.devil.roomStates[String(room.tid)] = {
    state: room.state,
    lastHuman: Number(room.lastHuman) || Date.now(),
    pausedAt: Number(room.pausedAt) || 0,
    nextSendAt: Number(room.nextSendAt) || 0
  };
  await room.ctx.saveData(data);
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
  // كل قيمة بالدقائق (c) تحدد الحد الأعلى لنافذة عشوائية تبدأ من 12 ثانية.
  // قيم الثواني المفردة تبقى ثابتة، وصيغ المدى تبقى عشوائية كما هي.
  const mode = value.unit === "c" ? "window" : (force || "fixed");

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
  const chars = [...FOOTER_GLYPHS];
  const picked = [];
  while (picked.length < 5 && chars.length) {
    const index = Math.floor(Math.random() * chars.length);
    picked.push(chars.splice(index, 1)[0]);
  }
  return `⌁ ${picked.join(" ")} ⌁`;
}

function randomAutoTimer() {
  const min = (12 + Math.floor(Math.random() * 19)) * 1000;
  const max = (31 + Math.floor(Math.random() * 30)) * 1000;
  return { mode: "window", min, max };
}

async function rotateAutoTimer(ctx) {
  const data = (await ctx.loadData()) || {};
  data.devil ||= {};
  const cfg = data.devil;
  if (cfg.timerManual === true) return false;
  const now = Date.now();
  if (cfg.timer && !Number.isFinite(Number(cfg.nextAutoRotationAt))) {
    cfg.timerManual = true;
    await ctx.saveData(data);
    return false;
  }
  if (!cfg.timer || !Number.isFinite(Number(cfg.nextAutoRotationAt))) {
    cfg.timer = randomAutoTimer();
    cfg.timerManual = false;
    cfg.nextAutoRotationAt = now + AUTO_ROTATE_MS;
    await ctx.saveData(data);
    return true;
  }
  if (now < Number(cfg.nextAutoRotationAt)) return false;
  cfg.timer = randomAutoTimer();
  cfg.timerManual = false;
  cfg.autoTimerChangedAt = now;
  cfg.nextAutoRotationAt = now + AUTO_ROTATE_MS;
  await ctx.saveData(data);
  console.log("[DEVIL] تم تدوير المؤقت التلقائي بعد 6 ساعات");
  return true;
}

function ensureAutoRotation(ctx) {
  autoRotationContext = ctx;
  if (autoRotationTimer) return;
  autoRotationTimer = setInterval(() => {
    if (autoRotationContext) rotateAutoTimer(autoRotationContext).catch(error =>
      console.error("[DEVIL] تعذر تحديث المؤقت التلقائي:", errText(error))
    );
  }, 60 * 1000);
  autoRotationTimer.unref?.();
  rotateAutoTimer(ctx).catch(error => console.error("[DEVIL] تعذر تهيئة المؤقت التلقائي:", errText(error)));
}

async function post(room, message) {
  const repeatedMessage = `${REPEAT_HEADER}\n${String(message ?? "")}\n${randomLetter()}\n\n${randomFooter()}`;
  const info = await sendMsg(room.api, repeatedMessage, room.tid);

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
  let sendFailed = false;
  try {
    const sent = await post(room, String(cfg.message));
    sendFailed = !sent;
  } catch (error) {
    sendFailed = true;
    console.error(`[DEVIL] تعذر الإرسال في ${room.tid}:`, errText(error));
  } finally {
    room.sending = false;
  }

  if (room.stopped || room.state !== "active") return;
  const delay = sendFailed ? tuning.idleRetryMs : nextDelay(cfg.timer);
  room.nextSendAt = Date.now() + delay;
  await persistRoomCheckpoint(room).catch(error =>
    console.error("[DEVIL] تعذر حفظ حالة الإرسال:", errText(error))
  );
  room.timer = setTimeout(() => sendLoop(room), delay);
}

async function enterPause(room) {
  if (room.stopped || room.state !== "active") return;

  clearTimeout(room.timer);
  room.state = "paused";
  room.pausedAt = Date.now();
  room.nextSendAt = 0;
  await persistRoomCheckpoint(room);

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

function startRoom(ctx, tid, restoredState = {}) {
  tid = String(tid);
  stopRoom(tid);

  const restoredPhase = restoredState.state === "paused" ? "paused" : "active";
  const room = {
    ctx,
    api: ctx.api,
    tid,
    state: restoredPhase,
    stopped: false,
    sending: false,
    timer: null,
    watch: null,
    lastHuman: Number(restoredState.lastHuman) > 0 ? Number(restoredState.lastHuman) : Date.now(),
    pausedAt: restoredPhase === "paused" && Number(restoredState.pausedAt) > 0 ? Number(restoredState.pausedAt) : 0,
    nextSendAt: Number(restoredState.nextSendAt) > 0 ? Number(restoredState.nextSendAt) : 0,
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

  if (room.state === "active" && room.nextSendAt > Date.now()) {
    room.timer = setTimeout(() => sendLoop(room), room.nextSendAt - Date.now());
  } else if (room.state === "active") {
    sendLoop(room);
  }
  room.watch = setTimeout(tick, tuning.pollMs);
  return room;
}

async function resumeAll(ctx) {
  ensureAutoRotation(ctx);
  const data = (await ctx.loadData()) || {};
  const cfg = data.devil || {};
  const savedRooms = cfg.rooms || {};
  const roomStates = cfg.roomStates || {};
  let restored = 0;

  for (const [tid, entry] of Object.entries(savedRooms)) {
    const enabled = entry === true || (entry && typeof entry === "object" && entry.enabled !== false);
    if (!enabled || !/^\d{5,25}$/.test(tid)) continue;
    if (rooms.has(tid)) continue;

    const checkpoint = roomStates[tid] || (entry && typeof entry === "object" ? entry : {});
    startRoom(ctx, tid, checkpoint);
    restored++;
    console.log(`[DEVIL] restored room ${tid} (${checkpoint.state || "active"})`);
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

  ensureAutoRotation(ctx);
  const data = (await loadData()) || {};
  data.devil ||= {};
  const d = data.devil;
  const prefix = String(data.prefix || "/");
  const rest = args.slice(1);
  const key = norm(rest[0]);

  if (!rest.length && !event?.messageReply?.body) {
    return reply(
      "😈 Devil — تكرار رسائل ذكي\n\n" +
      `• ${prefix}devil <الرسالة> — حفظ الرسالة\n` +
      `• ${prefix}devil مؤقت <الفاصل> — ضبط المؤقت\n` +
      `• ${prefix}devil room — تشغيل في المجموعة\n` +
      `• ${prefix}devil off — إيقاف هنا\n` +
      `• ${prefix}devil off all — إيقاف الكل\n` +
      `• ${prefix}devil info — المعلومات\n` +
      `• ${prefix}devil تحديث — مسح الإعدادات\n\n` +
      "18s: كل 18 ثانية\n" +
      "17c: كل 17 دقيقة\n" +
      "12s-1m: فاصل عشوائي تختاره بين 12 ثانية ودقيقة\n" +
      "47s-67s أو 67c-88c: فاصل عشوائي ضمن النطاق\n" +
      "1c: فاصل عشوائي يتغير بعد كل إرسال بين 12 ثانية ودقيقة\n\n" +
      "بعد 3 دقائق صمت يرسل 3 رسائل، ثم يتوقف 16 دقيقة، وبعدها يخرج إن لم يعد النشاط."
    );
  }

  if (["مؤقت", "موقت", "timer"].includes(key)) {
    const tokens = rest.slice(1);
    if (!tokens.length) {
      const prompt = await reply(
        "⏱ أرسل المؤقت بالرد على هذه الرسالة.\n" +
        "الثواني: 18s أو 47s-67s\n" +
        "مثال: 12s-1m لاختيار فاصل عشوائي بين 12 ثانية ودقيقة\n" +
        "الدقائق: 17c أو 67c-88c\n" +
        "1c: فاصل عشوائي يتغير بعد كل إرسال بين 12 ثانية ودقيقة"
      );
      if (prompt?.messageID) {
        pendingTimers.set(tid, {
          messageID: String(prompt.messageID),
          senderID: String(event?.senderID || event?.userID || ""),
          loadData, saveData,
          expiresAt: Date.now() + 5 * 60 * 1000
        });
      }
      return prompt;
    }

    const timer = parseTimer(tokens);
    if (!timer) {
      return reply(
        "⚠️ صيغة غير صحيحة.\n" +
        "أمثلة: 18s | 17c | 12s-1m | 47s-67s | 67c-88c | 1c"
      );
    }

    d.timer = timer;
    d.timerManual = true;
    d.nextAutoRotationAt = null;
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
        : `📝 الرسالة: ${cfg.message}\n🔤 حرف إنجليزي عشوائي يُضاف لكل إرسال\n⏱ المؤقت: ${describeTimer(cfg.timer)}`) +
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
      "🔤 حرف إنجليزي عشوائي يُضاف لكل إرسال\n" +
      `⏱ المؤقت: ${describeTimer(d.timer)}\n` +
      `🏠 هذه المجموعة: ${status}\n` +
      `📡 المجموعات النشطة: ${rooms.size}`
    );
  }

  if (["تحديث", "update", "reset"].includes(key)) {
    d.message = "";
    d.timer = null;
    d.timerManual = false;
    d.nextAutoRotationAt = null;
    await saveData(data);
    await rotateAutoTimer(ctx);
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
    return reply(`⚠️ اكتب الرسالة: ${prefix}devil <النص> — وسيُضاف حرف عشوائي لكل إرسال`);
  }

  d.message = message;
  await saveData(data);
  return reply(`✅ تم حفظ الرسالة الأصلية، وسيُضاف إليها حرف إنجليزي عشوائي بكل إرسال:\n${message}`);
};

module.exports.handleMessage = async (event, botID, runtime = {}) => {
  const tid = String(event?.threadID || "");
  const room = rooms.get(tid);

  const pending = pendingTimers.get(tid);
  if (pending && pending.expiresAt > Date.now() &&
      runtime.isDeveloper === true &&
      String(event?.senderID || event?.userID || "") === pending.senderID &&
      String(event?.messageReply?.messageID || "") === pending.messageID) {
    const timer = parseTimer([String(event?.body || "").trim()]);
    if (!timer) {
      await sendMsg(runtime.api, "⚠️ صيغة غير صحيحة. أرسل مثل 47s-67s للثواني أو 67c-88c للدقائق، بالرد على رسالة الطلب. ما زال الطلب مفتوحًا.", tid);
    } else {
      pendingTimers.delete(tid);
      const data = (await pending.loadData()) || {};
      data.devil ||= {};
      data.devil.timer = timer;
      data.devil.timerManual = true;
      data.devil.nextAutoRotationAt = null;
      await pending.saveData(data);
      await sendMsg(runtime.api, `✅ تم حفظ المؤقت: ${describeTimer(timer)}`, tid);
    }
  } else if (pending && (pending.expiresAt <= Date.now() || String(event?.senderID || event?.userID || "") !== pending.senderID)) {
    if (pending.expiresAt <= Date.now()) pendingTimers.delete(tid);
  }

  if (
    !room ||
    !event?.messageID ||
    String(event?.senderID || event?.userID || "") === String(botID || "")
  ) return;

  room.lastHuman = Date.now();
  persistRoomCheckpoint(room).catch(error =>
    console.error("[DEVIL] تعذر حفظ نشاط المجموعة:", errText(error))
  );

  if (room.state === "paused") {
    room.state = "active";
    room.pausedAt = 0;
    room.nextSendAt = 0;
    clearTimeout(room.timer);
    persistRoomCheckpoint(room).catch(error =>
      console.error("[DEVIL] تعذر حفظ استئناف المجموعة:", errText(error))
    );
    console.log(`[DEVIL] ${tid}: استئناف بعد نشاط بشري`);
    sendLoop(room);
  }
};

module.exports.resumeAll = resumeAll;

module.exports.stopAll = () => {
  for (const tid of [...rooms.keys()]) stopRoom(tid);
};

module.exports.tuning = tuning;
module.exports._internals = {
  parseDur,
  parseTimer,
  nextDelay,
  describeTimer,
  randomFooter,
  randomAutoTimer,
  rotateAutoTimer,
  rooms
};
module.exports._parseInterval = token => {
  const parsed = parseDur(token);
  return parsed?.ms || 0;
};
module.exports.aliases = ["devil"];
