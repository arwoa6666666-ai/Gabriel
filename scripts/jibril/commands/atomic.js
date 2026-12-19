"use strict";
const rooms = new Map();
const ID_RE = /^\d{5,25}$/;
const IDLE_MS = 10000;
const normalize = value => String(value || "").trim().toLowerCase().replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");
function parseDuration(value) {
  const m = /^(\d+(?:\.\d+)?)(s|m|d)$/i.exec(String(value || "").trim());
  if (!m) return null;
  const ms = Math.round(Number(m[1]) * (m[2].toLowerCase() === "s" ? 1000 : 60000));
  return Number.isFinite(ms) && ms >= 1000 && ms <= 86400000 ? ms : null;
}
function parseTimer(tokens) {
  if (!Array.isArray(tokens) || tokens.length < 1 || tokens.length > 2) return null;
  const minMs = parseDuration(tokens[0]);
  const maxMs = tokens.length === 1 ? minMs : parseDuration(tokens[1]);
  return minMs && maxMs && minMs <= maxMs ? { minMs, maxMs } : null;
}
function describeTimer(timer) {
  if (!timer) return "غير مضبوط";
  const fmt = ms => ms % 60000 === 0 ? (ms / 60000) + " دقيقة" : (Math.round(ms / 100) / 10) + " ثانية";
  return timer.minMs === timer.maxMs ? fmt(timer.minMs) : fmt(timer.minMs) + " إلى " + fmt(timer.maxMs);
}
const nextDelay = timer => Math.floor(timer.minMs + Math.random() * (timer.maxMs - timer.minMs + 1));
function send(api, tid, body, replyTo) {
  return new Promise(resolve => {
    let done = false;
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timeout); resolve(err ? null : value); };
    const timeout = setTimeout(() => finish(new Error("timeout")), 15000);
    try {
      const result = api.sendMessage(body, String(tid), (err, info) => finish(err, info), replyTo);
      if (result && typeof result.then === "function") result.then(v => finish(null, v), e => finish(e));
    } catch (error) { finish(error); }
  });
}
async function getConfig(loadData, tid) {
  const data = (await loadData()) || {};
  data.atomic = data.atomic && typeof data.atomic === "object" ? data.atomic : {};
  data.atomic.rooms = data.atomic.rooms && typeof data.atomic.rooms === "object" ? data.atomic.rooms : {};
  if (!data.atomic.rooms[tid]) data.atomic.rooms[tid] = { message: "", timer: null, savedIds: [], enabled: false };
  const cfg = data.atomic.rooms[tid];
  cfg.savedIds = Array.isArray(cfg.savedIds) ? cfg.savedIds.map(String).filter(id => ID_RE.test(id)) : [];
  return { data, cfg };
}
async function saveRoom(loadData, saveData, tid, patch) {
  const state = await getConfig(loadData, tid);
  Object.assign(state.cfg, patch);
  await saveData(state.data);
  return state.cfg;
}
function isAwake(room, now = Date.now()) {
  if (now - room.lastOtherActivity > IDLE_MS) return false;
  if (room.savedIds.size && now - room.lastSavedActivity > IDLE_MS) return false;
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
  if (!cfg?.message || !cfg?.timer || cfg.timer.minMs < 1000 || cfg.timer.maxMs < cfg.timer.minMs || cfg.timer.maxMs > 86400000) return null;
  stopRoom(tid);
  const room = {
    tid, api, botID: String(botID || ""), message: String(cfg.message),
    timer: { minMs: Number(cfg.timer.minMs), maxMs: Number(cfg.timer.maxMs) },
    savedIds: new Set((cfg.savedIds || []).map(String).filter(id => ID_RE.test(id))),
    lastSavedActivity: Date.now(), lastOtherActivity: Date.now(),
    nextSendAt: Date.now() + nextDelay(cfg.timer), watch: null, sending: false,
    loadData, saveData
  };
  rooms.set(tid, room);
  room.watch = setInterval(async () => {
    if (rooms.get(tid) !== room || room.sending) return;
    const now = Date.now();
    if (!isAwake(room, now) || !room.message || now < room.nextSendAt) return;
    room.sending = true;
    try { await send(api, tid, room.message); }
    finally { room.nextSendAt = Date.now() + nextDelay(room.timer); room.sending = false; }
  }, 500);
  room.watch.unref?.();
  return room;
}
function handleMessage(api, event, loadData, saveData, botID) {
  if (!event || !["message", "message_reply"].includes(event.type)) return;
  const tid = String(event.threadID || ""), sender = String(event.senderID || "");
  if (!tid || !sender || sender === String(botID || "")) return;
  const room = rooms.get(tid);
  if (!room) return;
  if (room.savedIds.has(sender)) room.lastSavedActivity = Date.now();
  else room.lastOtherActivity = Date.now();
}
async function restoreRooms(api, loadData, saveData, botID) {
  const data = (await loadData()) || {}, saved = data.atomic?.rooms || {};
  let count = 0;
  for (const [tid, cfg] of Object.entries(saved)) {
    if (!ID_RE.test(tid) || cfg?.enabled !== true || !cfg.message || !cfg.timer) continue;
    if (startRoom(api, tid, cfg, loadData, saveData, botID)) count++;
  }
  return count;
}
module.exports = async function atomicCommand(api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) {
  const tid = String(event?.threadID || "");
  if (!tid || access.isDeveloper !== true) return;
  const prefix = String((await loadData()).prefix || "/");
  const reply = message => send(api, tid, message, event?.messageID);
  const rest = Array.isArray(args) ? args.slice(1) : [];
  const key = normalize(rest[0]);
  const { cfg } = await getConfig(loadData, tid);
  if (!rest.length) return reply(
    "╭━━〔 ⚛️ ATOMIC • جبريل 〕━━╮\n│ نظام الرسائل المستقلة\n╰━━━━━━━━━━━━━━━━━━━━━━╯\n\n" +
    prefix + "atomic <النص> — حفظ الرسالة\n" +
    prefix + "atomic timer 30s — ضبط المؤقت\n" +
    prefix + "atomic on / off — تشغيل أو إيقاف\n" +
    prefix + "atomic add — إضافة صاحب الرسالة المردود عليها\n" +
    prefix + "atomic add ID — إضافة معرّف\n" +
    prefix + "atomic remove ID — حذف معرّف\n" +
    prefix + "atomic list — عرض القائمة\n" +
    prefix + "atomic info — الحالة\n\nيدعم المؤقت مدى مثل 20s 40s.");
  if (["timer", "مؤقت", "موقت"].includes(key)) {
    const timer = parseTimer(rest.slice(1));
    if (!timer) return reply("مثال: " + prefix + "atomic timer 30s أو " + prefix + "atomic timer 20s 40s");
    await saveRoom(loadData, saveData, tid, { timer });
    const active = rooms.get(tid);
    if (active) { active.timer = timer; active.nextSendAt = Date.now() + nextDelay(timer); }
    return reply("✅ تم ضبط مؤقت Atomic: " + describeTimer(timer));
  }
  if (["on", "تشغيل"].includes(key)) {
    const latest = (await getConfig(loadData, tid)).cfg;
    if (!latest.message) return reply("احفظ الرسالة أولاً: " + prefix + "atomic <النص>");
    if (!latest.timer) return reply("اضبط المؤقت أولاً: " + prefix + "atomic timer 30s");
    latest.enabled = true;
    await saveRoom(loadData, saveData, tid, latest);
    if (!startRoom(api, tid, latest, loadData, saveData, botID)) return reply("تعذر تشغيل Atomic؛ راجع الرسالة والمؤقت.");
    return reply("✅ تم تشغيل Atomic في هذه المجموعة.\n⏱ المؤقت: " + describeTimer(latest.timer) + "\n👥 الأعضاء المحفوظون: " + latest.savedIds.length);
  }
  if (["off", "ايقاف"].includes(key)) {
    stopRoom(tid);
    await saveRoom(loadData, saveData, tid, { enabled: false });
    return reply("🛑 تم إيقاف Atomic في هذه المجموعة.");
  }
  if (["add", "اضافه", "اضافة"].includes(key)) {
    const replyId = String(event?.messageReply?.senderID || event?.messageReply?.participantID || event?.messageReply?.userID || "");
    const id = String(rest[1] || "").trim() || replyId;
    if (!ID_RE.test(id)) return reply("استخدم " + prefix + "atomic add ID أو رد على رسالة العضو ثم اكتب " + prefix + "atomic add");
    const ids = new Set(cfg.savedIds || []);
    if (ids.has(id)) return reply("ℹ️ هذا المعرّف محفوظ مسبقاً.");
    ids.add(id);
    await saveRoom(loadData, saveData, tid, { savedIds: [...ids] });
    const active = rooms.get(tid);
    if (active) { active.savedIds.add(id); if (active.savedIds.size === 1) active.lastSavedActivity = Date.now(); }
    return reply("✅ تمت إضافة المعرّف إلى قائمة Atomic:\n" + id);
  }
  if (["remove", "delete", "حذف", "ازاله"].includes(key)) {
    const replyId = String(event?.messageReply?.senderID || event?.messageReply?.participantID || event?.messageReply?.userID || "");
    const id = String(rest[1] || "").trim() || replyId;
    if (!ID_RE.test(id)) return reply("استخدم " + prefix + "atomic remove ID أو رد على رسالة العضو ثم اكتب " + prefix + "atomic remove");
    const ids = new Set(cfg.savedIds || []);
    if (!ids.delete(id)) return reply("ℹ️ هذا المعرّف غير موجود في قائمة Atomic.");
    await saveRoom(loadData, saveData, tid, { savedIds: [...ids] });
    const active = rooms.get(tid);
    if (active) { active.savedIds.delete(id); if (!active.savedIds.size) active.lastSavedActivity = Date.now(); }
    return reply("✅ تم حذف المعرّف من قائمة Atomic:\n" + id);
  }
  if (["list", "قائمه", "قائمة"].includes(key)) {
    const ids = cfg.savedIds || [];
    return reply("╭━━〔 ⚛️ قائمة Atomic 〕━━╮\n" +
      (ids.length ? ids.map((id, i) => (i + 1) + ". " + id).join("\n") : "لا توجد معرّفات محفوظة.") +
      "\n╰━━━━━━━━━━━━━━━━━━━━━━╯");
  }
  if (["info", "معلومات", "حاله"].includes(key)) {
    const active = rooms.get(tid);
    const status = !active ? "متوقف" : (isAwake(active) ? "نشط" : "متوقف مؤقتاً بسبب الخمول");
    return reply("⚛️ حالة Atomic\n\nالحالة: " + status +
      "\nالرسالة: " + (cfg.message || "—") + "\nالمؤقت: " + describeTimer(cfg.timer) +
      "\nالمعرّفات المحفوظة: " + (cfg.savedIds || []).length);
  }
  const message = String(event?.body || "").replace(/^\s*\S+\s*/, "").trim();
  if (!message) return reply("اكتب نص الرسالة بعد الأمر: " + prefix + "atomic <النص>");
  await saveRoom(loadData, saveData, tid, { message: message.slice(0, 2000) });
  const active = rooms.get(tid);
  if (active) active.message = message.slice(0, 2000);
  return reply("✅ تم حفظ رسالة Atomic.");
};
module.exports.handleMessage = handleMessage;
module.exports.resumeAll = async ({ api, loadData, saveData, BOT_ID }) => {
  const count = await restoreRooms(api, loadData, saveData, BOT_ID);
  console.log("[ATOMIC] restored " + count + " active room(s)");
  return count;
};
module.exports.stopAll = () => { for (const tid of [...rooms.keys()]) stopRoom(tid); };
module.exports._internals = { rooms, parseDuration, parseTimer, describeTimer, isAwake, startRoom, stopRoom, restoreRooms };
