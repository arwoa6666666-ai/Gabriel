"use strict";

const commandCard = require("../command-card");
const ID_RE = /^\d{5,25}$/;
const ADD_DELAY_MS = 1;
const sleep = ms => new Promise(r => setTimeout(r, ms));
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
  if (!action) return reply(commandCard({
    title: "ADDLOK SYSTEM",
    description: "إدارة قائمة الحسابات المحفوظة وإضافة حساب عند مغادرة عضو.",
    usage: [
      `${String(data.prefix || "/")}addlok ns <ID> — حفظ حساب أو عدة حسابات`,
      `${String(data.prefix || "/")}addlok قائمة — عرض الحسابات المحفوظة`,
      `${String(data.prefix || "/")}addlok عرض — اعرض معرّف العضو بعد الرد على رسالته`,
      `${String(data.prefix || "/")}addlok on — تفعيل الانتظار في المجموعة`,
      `${String(data.prefix || "/")}addlok off — إيقاف الانتظار`,
      `${String(data.prefix || "/")}addlok فلتر — مسح القائمة المحفوظة`
    ],
    notes: [
      "عند مغادرة عضو، يحاول النظام إضافة حساب واحد من القائمة المحفوظة.",
      "التفعيل والإيقاف منفصلان لكل مجموعة."
    ]
  }));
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
  if (["فلتر", "clear", "مسح"].includes(action)) { data.addlok.list = []; await saveData(data); return reply("🧹 تم مسح الحسابات المحفوظة."); }
  if (["on", "تشغيل"].includes(action)) { data.addlok.rooms[tid] = { enabled: true, cursor: Number(data.addlok.rooms[tid]?.cursor || 0) }; await saveData(data); return reply("✅ تم تفعيل الانتظار. سيُضاف حساب واحد فقط عند مغادرة عضو، مع مهلة حماية بين المحاولات."); }
  if (["off", "ايقاف", "إيقاف"].includes(action)) { data.addlok.rooms[tid] = { ...(data.addlok.rooms[tid] || {}), enabled: false }; await saveData(data); return reply("🛑 تم إيقاف Addlok في هذه المجموعة."); }
  return reply("أمر غير معروف. استخدم /addlok للمساعدة.");
};
module.exports.handleEvent = async (api, event, loadData, saveData, botID) => {
  const tid = String(event?.threadID || "");
  if (!tid || event?.logMessageType !== "log:unsubscribe") return;
  const data = (await loadData()) || {}, cfg = data.addlok?.rooms?.[tid];
  if (cfg?.enabled !== true) return;
  const left = String(event.logMessageData?.leftParticipantFbId || event.logMessageData?.removedParticipants?.[0]?.userFbId || "");
  if (!left || left === String(botID || "")) return;
  const list = Array.isArray(data.addlok?.list) ? data.addlok.list : [];
  if (!list.length || cfg.busy) return;
  cfg.busy = true; await saveData(data);
  try {
    const index = Number(cfg.cursor || 0) % list.length, item = list[index];
    await sleep(ADD_DELAY_MS);
    await call(api, "addUserToGroup", [String(item.uid), tid]);
    cfg.cursor = (index + 1) % list.length; cfg.lastAddedAt = Date.now();
    console.log(`[ADDLOK] Added saved account ${item.uid} after member leave in ${tid}`);
  } catch (e) { console.warn("[ADDLOK] Add failed:", e.message || e); }
  finally { cfg.busy = false; await saveData(data); }
};
module.exports._internals = { ADD_DELAY_MS, call };
