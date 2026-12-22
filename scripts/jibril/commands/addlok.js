"use strict";
const ID_RE = /^\d{5,25}$/;
const activeRooms = new Set();

function call(api, name, args) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[name] !== "function") return reject(new Error(`الدالة ${name} غير متاحة`));
    let done = false;
    const finish = (e, v) => { if (done) return; done = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة الطلب")), 20000);
    try { const r = api[name](...args, (e, v) => finish(e, v)); if (r?.then) r.then(v => finish(null, v), finish); }
    catch (e) { finish(e); }
  });
}
async function send(api, tid, msg, replyTo) {
  try { await new Promise((resolve, reject) => {
    let done = false; const finish = (e, v) => { if (done) return; done = true; clearTimeout(timer); e ? reject(e) : resolve(v); };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة الإرسال")), 15000);
    try { const r = api.sendMessage(msg, String(tid), (e, v) => finish(e, v), replyTo); if (r?.then) r.then(v => finish(null, v), finish); }
    catch (e) { finish(e); }
  }); } catch (e) { console.warn("[ADDLOK]", e.message); }
}
module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const tid = String(event?.threadID || ""); if (!tid) return;
  const data = (await loadData()) || {}; data.addlok ||= { list: [], rooms: {} }; data.addlok.list ||= []; data.addlok.rooms ||= {};
  const rest = args.slice(1), action = String(rest[0] || "").toLowerCase();
  const reply = msg => send(api, tid, msg, event.messageID);
  if (!action) return reply("🔒 ADDLOK للمطور فقط\n/addlok ns ID — حفظ حساب\n/addlok قائمة — عرض المحفوظين\n/addlok فرمتة — إعادة تعيين الحسابات المحفوظة\n/addlok on — انتظار خروج عضو وإضافة حساب واحد\n/addlok off — إيقاف الانتظار");
  if (["ns", "save"].includes(action)) {
    const ids = rest.slice(1).flatMap(x => String(x).split(/[ ,]+/)).filter(x => ID_RE.test(x));
    const map = new Map(data.addlok.list.filter(x => ID_RE.test(String(x.uid))).map(x => [String(x.uid), x]));
    for (const uid of ids) map.set(uid, { uid, name: uid });
    data.addlok.list = [...map.values()]; await saveData(data);
    return reply(`✅ تم حفظ ${ids.length} حساب(ات).\nالإجمالي: ${data.addlok.list.length}`);
  }
  if (["قائمة", "قائمه", "list", "ls"].includes(action)) return reply(data.addlok.list.length ? data.addlok.list.map((x,i)=>`${i+1}. ${x.name || x.uid} — ${x.uid}`).join("\n") : "القائمة فارغة.");
  if (["عرض", "show", "view"].includes(action)) {
    const uid = String(event?.messageReply?.senderID || event?.messageReply?.userID || "");
    return reply(ID_RE.test(uid) ? `🆔 ID: ${uid}` : "رد على رسالة العضو أولاً ثم اكتب /addlok عرض.");
  }
  if (["فرمتة", "فرمته", "format", "reset", "clear", "مسح"].includes(action)) { data.addlok.list = []; for (const room of Object.values(data.addlok.rooms)) if (room && typeof room === "object") room.cursor = 0; await saveData(data); return reply("🧹 تمت فرمتة Addlok وإعادة تعيين الحسابات المحفوظة. القائمة الآن فارغة."); }
  if (["on", "تشغيل"].includes(action)) { data.addlok.rooms[tid] = { enabled: true, cursor: Number(data.addlok.rooms[tid]?.cursor || 0) }; await saveData(data); return reply("✅ تم تفعيل الانتظار. سيُضاف حساب واحد فقط عند مغادرة عضو، مع مهلة حماية بين المحاولات."); }
  if (["off", "ايقاف", "إيقاف"].includes(action)) { data.addlok.rooms[tid] = { ...(data.addlok.rooms[tid] || {}), enabled: false }; await saveData(data); return reply("🛑 تم إيقاف Addlok في هذه المجموعة."); }
  return reply("أمر غير معروف. استخدم /addlok للمساعدة.");
};

module.exports.handleEvent = async (api, event, loadData, saveData, botID) => {
  const eventStartedAt = process.hrtime.bigint();
  const tid = String(event?.threadID || "");
  if (!tid || event?.logMessageType !== "log:unsubscribe") return;

  // loadData is synchronous in the JIBRIL runtime; avoid an await/microtask here.
  const data = loadData() || {};
  const cfg = data.addlok?.rooms?.[tid];
  if (cfg?.enabled !== true) return;

  const left = String(event.logMessageData?.leftParticipantFbId || event.logMessageData?.removedParticipants?.[0]?.userFbId || "");
  if (!left || left === String(botID || "")) return;

  const list = Array.isArray(data.addlok?.list) ? data.addlok.list : [];
  if (!list.length || activeRooms.has(tid)) return;

  // A process-local lock is immediate and avoids a disk write before the API request.
  // Do not trust a persisted busy flag: a process crash could otherwise leave it stuck forever.
  activeRooms.add(tid);
  cfg.busy = true;
  const eventToApiMs = Number(process.hrtime.bigint() - eventStartedAt) / 1e6;
  const index = Number(cfg.cursor || 0) % list.length;
  const item = list[index];
  const apiStartedAt = process.hrtime.bigint();
  cfg.lastAttemptAt = Date.now();

  try {
    await call(api, "addUserToGroup", [String(item.uid), tid]);
    const apiMs = Number(process.hrtime.bigint() - apiStartedAt) / 1e6;
    cfg.lastApiResponseMs = Number(apiMs.toFixed(3));
    cfg.lastEventToApiMs = Number(eventToApiMs.toFixed(3));
    cfg.lastApiStatus = "completed";
    cfg.lastApiError = null;
    cfg.cursor = (index + 1) % list.length;
    cfg.lastAddedAt = Date.now();
    console.log(`[ADDLOK] API completed in ${apiMs.toFixed(3)}ms; event-to-API ${eventToApiMs.toFixed(3)}ms; account ${item.uid}; room ${tid}; membership not independently verified`);
  } catch (e) {
    const apiMs = Number(process.hrtime.bigint() - apiStartedAt) / 1e6;
    cfg.lastApiResponseMs = Number(apiMs.toFixed(3));
    cfg.lastEventToApiMs = Number(eventToApiMs.toFixed(3));
    cfg.lastApiStatus = "failed";
    cfg.lastApiError = String(e?.message || e).slice(0, 300);
    console.warn(`[ADDLOK] API failed after ${apiMs.toFixed(3)}ms; event-to-API ${eventToApiMs.toFixed(3)}ms; account ${item.uid}; room ${tid}:`, e.message || e);
  } finally {
    cfg.busy = false;
    cfg.lastHandlerMs = Number((Number(process.hrtime.bigint() - eventStartedAt) / 1e6).toFixed(3));
    activeRooms.delete(tid);
    try { saveData(data); }
    catch (e) { console.error("[ADDLOK] تعذر حفظ نتيجة المحاولة:", e.message || e); }
  }
};
