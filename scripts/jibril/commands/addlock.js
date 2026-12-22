"use strict";
const fs = require("node:fs");
const path = require("node:path");
const axios = require("axios");
const ID_RE = /^\d{5,25}$/;
const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(process.cwd(), "jibril-data"));
const SESSION_ID = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1")) ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";
const CONFIG_FILE = path.join(DATA_DIR, "addlock-" + SESSION_ID + ".json");
const activeRooms = new Set();
const API_TIMEOUT_MS = 12000;
const VERIFY_TIMEOUT_MS = 10000;

function normalizeAccounts(items) {
  if (!Array.isArray(items)) return [];
  const seen = new Set(), result = [];
  for (const item of items) {
    const uid = String(typeof item === "string" ? item : item?.uid || "").trim();
    if (!ID_RE.test(uid) || seen.has(uid)) continue;
    seen.add(uid);
    result.push({ uid, source: String(item?.source || "uid").slice(0, 500), addedAt: Number(item?.addedAt || Date.now()) });
  }
  return result;
}
function normalizeConfig(value) {
  const groups = value.groups && typeof value.groups === "object" ? value.groups : {};
  for (const [tid, room] of Object.entries(groups)) {
    if (!room || typeof room !== "object") { delete groups[tid]; continue; }
    room.enabled = room.enabled === true;
    room.accounts = normalizeAccounts(room.accounts || room.links || []);
    room.cursor = Math.max(0, Number(room.cursor || 0));
    delete room.links;
  }
  return { version: 1, groups };
}
function readConfig() {
  try {
    const value = JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8"));
    if (value && typeof value === "object") return normalizeConfig(value);
  } catch {}
  return { version: 1, groups: {} };
}
function writeConfig(value) {
  fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
  const temp = CONFIG_FILE + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(normalizeConfig(value), null, 2), { mode: 0o600 });
  fs.renameSync(temp, CONFIG_FILE);
  try { fs.chmodSync(CONFIG_FILE, 0o600); } catch {}
}
function apiCall(api, method, args, timeoutMs = API_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("Messenger API لا تدعم " + method));
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة " + method)), timeoutMs);
    try {
      const result = api[method](...args, (error, value) => finish(error, value));
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}
function send(api, tid, message, replyTo) {
  return new Promise(resolve => {
    let settled = false;
    const finish = () => { if (settled) return; settled = true; clearTimeout(timer); resolve(); };
    const timer = setTimeout(finish, 12000);
    try {
      const result = api.sendMessage(message, String(tid), finish, replyTo);
      if (result && typeof result.then === "function") result.then(finish, finish);
    } catch { finish(); }
  });
}
async function resolveProfile(value) {
  const raw = String(value || "").trim();
  if (ID_RE.test(raw)) return raw;
  let url;
  try { url = new URL(raw); } catch { throw new Error("أرسل UID صحيحاً أو رابط ملف فيسبوك صالحاً."); }
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (host !== "facebook.com" && !host.endsWith(".facebook.com") && host !== "fb.com" && !host.endsWith(".fb.com")) {
    throw new Error("الرابط يجب أن يكون من Facebook.");
  }
  const direct = url.searchParams.get("id");
  if (direct && ID_RE.test(direct)) return direct;
  const pathMatch = url.pathname.match(/\/(?:people\/[^/]+\/)?(\d{5,25})(?:\/|$)/);
  if (pathMatch) return pathMatch[1];
  const response = await axios.get(url.toString(), {
    timeout: 8000, maxRedirects: 5, responseType: "text",
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" },
    validateStatus: status => status >= 200 && status < 400
  });
  const html = String(response.data || "");
  const patterns = [/"userID"\s*:\s*"(\d{5,25})"/, /"user_id"\s*:\s*"(\d{5,25})"/, /"profile_id"\s*:\s*"(\d{5,25})"/, /fb:\/\/profile\/(\d{5,25})/];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) return match[1];
  }
  throw new Error("لم أستطع استخراج UID من الرابط. أرسل رابطاً عاماً أو UID مباشرة.");
}
function roomFor(config, tid) {
  config.groups[tid] ||= { enabled: false, accounts: [], cursor: 0 };
  const room = config.groups[tid];
  room.accounts = normalizeAccounts(room.accounts || room.links || []);
  room.cursor = Math.max(0, Number(room.cursor || 0));
  return room;
}
function describeRoom(room, tid) {
  return ["🔐 ADDLOCK — حالة المجموعة", "----------", "المجموعة: " + tid,
    "الحالة: " + (room.enabled ? "مفعّل" : "متوقف"), "الحسابات المحفوظة: " + room.accounts.length,
    "المؤشر: " + (room.accounts.length ? (room.cursor % room.accounts.length) + 1 : 0), "----------"].join("\n");
}

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const currentTid = String(event?.threadID || "");
  if (!currentTid) return;
  const rest = (Array.isArray(args) ? args : []).slice(1);
  const first = String(rest[0] || "").trim();
  const action = first.toLowerCase();
  const reply = message => send(api, currentTid, message, event?.messageID);
  if (!first) return reply([
    "🔐 ADDLOCK — أوامر إدارة الحسابات", "----------",
    "/addlock link UID|رابط — حفظ حساب للمجموعة",
    "/addlock Group:ID link UID|رابط — حفظ لمجموعة محددة",
    "/addlock Group:ID — تفعيل مجموعة محفوظة",
    "/addlock on — تشغيل الإضافة عند مغادرة عضو", "/addlock off — إيقاف الإضافة",
    "/addlock status — حالة المجموعة", "/addlock list — الحسابات المحفوظة",
    "/addlock clear — مسح حسابات المجموعة", "----------"].join("\n"));
  const data = readConfig();
  let targetTid = currentTid, offset = 0;
  if (/^group\s*:/i.test(first)) {
    const match = first.match(/^group\s*:\s*(\d{5,25})$/i);
    if (!match) return reply("صيغة المجموعة غير صحيحة. استخدم Group:GROUP_ID");
    targetTid = match[1]; offset = 1;
    if (!rest[1]) {
      const existing = data.groups[targetTid];
      if (!existing) return reply("لا توجد إعدادات محفوظة لهذه المجموعة.");
      existing.enabled = true;
      writeConfig(data);
      return reply("✅ تم تفعيل ADDLOCK للمجموعة " + targetTid + "\n" + describeRoom(existing, targetTid));
    }
  }
  const room = roomFor(data, targetTid);
  const command = offset ? String(rest[1] || "").toLowerCase() : action;
  const values = rest.slice(offset + (offset ? 2 : 1));
  if (["on", "تشغيل", "enable"].includes(command)) {
    room.enabled = true; writeConfig(data);
    return reply("✅ ADDLOCK مفعّل لهذه المجموعة.\n" + describeRoom(room, targetTid));
  }
  if (["off", "ايقاف", "إيقاف", "disable"].includes(command)) {
    room.enabled = false; writeConfig(data);
    return reply("🛑 تم إيقاف ADDLOCK لهذه المجموعة.");
  }
  if (["status", "حالة"].includes(command)) return reply(describeRoom(room, targetTid));
  if (["list", "ls", "قائمة", "عرض"].includes(command)) {
    const lines = room.accounts.map((item, index) => (index + 1) + ". " + item.uid);
    return reply(["🔐 ADDLOCK — الحسابات", "----------", ...lines, "----------", "الإجمالي: " + room.accounts.length].join("\n"));
  }
  if (["clear", "مسح", "حذف"].includes(command)) {
    room.accounts = []; room.cursor = 0; writeConfig(data);
    return reply("🧹 تم مسح حسابات ADDLOCK المحفوظة لهذه المجموعة.");
  }
  if (["link", "links", "uid", "save", "حفظ", "اضافة", "إضافة"].includes(command) || ID_RE.test(command) || /^https?:\\/\\//i.test(command)) {
    const inputValues = ["link", "links", "uid", "save", "حفظ", "اضافة", "إضافة"].includes(command) ? values : rest.slice(offset + 1);
    const rawValues = inputValues.flatMap(value => String(value).split(/[\\s,]+/)).filter(Boolean);
    if (!rawValues.length) return reply("أرسل UID أو رابط الحساب بعد كلمة link.");
    const existing = new Map(room.accounts.map(item => [item.uid, item]));
    const errors = [];
    let added = 0;
    for (const value of rawValues) {
      try {
        const uid = await resolveProfile(value);
        if (!existing.has(uid)) added++;
        existing.set(uid, { uid, source: value, addedAt: Date.now() });
      } catch (error) { errors.push(value + ": " + String(error?.message || error)); }
    }
    room.accounts = [...existing.values()];
    if (room.accounts.length) room.enabled = true;
    writeConfig(data);
    return reply(["✅ تمت معالجة الحسابات", "----------", "تمت إضافة: " + added,
      "الإجمالي: " + room.accounts.length, "المجموعة: " + targetTid,
      ...(errors.length ? ["----------", "تعذر حفظ:", ...errors.slice(0, 5)] : []), "----------"].join("\n"));
  }
  return reply("أمر غير معروف. اكتب /addlock لعرض الاستخدام.");
};

module.exports.handleEvent = async (api, event, loadData, saveData, botID) => {
  const tid = String(event?.threadID || "");
  if (!tid || activeRooms.has(tid)) return;
  const eventType = String(event?.logMessageType || "");
  if (!["log:unsubscribe", "log:thread-remove-members"].includes(eventType)) return;
  const removed = event?.logMessageData?.leftParticipantFbId
    || event?.logMessageData?.removedParticipants?.[0]?.userFbId
    || event?.logMessageData?.removedParticipants?.[0]?.id
    || event?.logMessageData?.removedParticipantFbId;
  const leftUID = String(removed || "");
  if (!leftUID || leftUID === String(botID || "")) return;
  const data = readConfig();
  const room = data.groups[tid];
  if (!room?.enabled || !Array.isArray(room.accounts) || !room.accounts.length) return;
  activeRooms.add(tid);
  const index = Number(room.cursor || 0) % room.accounts.length;
  const account = room.accounts[index];
  const startedAt = process.hrtime.bigint();
  try {
    await apiCall(api, "addUserToGroup", [String(account.uid), tid], API_TIMEOUT_MS);
    let confirmed = false;
    try {
      const info = await apiCall(api, "getThreadInfo", [tid], VERIFY_TIMEOUT_MS);
      const participants = info?.participantIDs || info?.participants?.map(item => item?.userID || item?.id) || [];
      confirmed = Array.isArray(participants) && participants.map(String).includes(String(account.uid));
    } catch (error) {
      console.warn("[ADDLOCK] membership verification unavailable:", String(error?.message || error).slice(0, 180));
    }
    room.lastAttemptAt = Date.now();
    room.lastApiMs = Number((Number(process.hrtime.bigint() - startedAt) / 1e6).toFixed(3));
    room.lastAccount = String(account.uid);
    room.lastStatus = confirmed ? "added_verified" : "api_completed_unverified";
    room.lastError = null;
    if (confirmed) room.cursor = (index + 1) % room.accounts.length;
    console.log("[ADDLOCK] " + room.lastStatus + "; api=" + room.lastApiMs + "ms; account=" + account.uid + "; group=" + tid);
  } catch (error) {
    room.lastAttemptAt = Date.now();
    room.lastApiMs = Number((Number(process.hrtime.bigint() - startedAt) / 1e6).toFixed(3));
    room.lastStatus = "failed";
    room.lastError = String(error?.message || error).slice(0, 300);
    console.warn("[ADDLOCK] add failed; api=" + room.lastApiMs + "ms; account=" + account.uid + "; group=" + tid + ": " + room.lastError);
  } finally {
    activeRooms.delete(tid);
    try { writeConfig(data); }
    catch (error) { console.error("[ADDLOCK] unable to persist state:", error.message || error); }
  }
};

module.exports.reconcile = async (api, tid) => {
  const data = readConfig(), room = data.groups[String(tid)];
  if (!room?.enabled || !room.accounts.length) return { ok: false, reason: "not_configured" };
  const index = Number(room.cursor || 0) % room.accounts.length, account = room.accounts[index];
  await apiCall(api, "addUserToGroup", [String(account.uid), String(tid)], API_TIMEOUT_MS);
  const info = await apiCall(api, "getThreadInfo", [String(tid)], VERIFY_TIMEOUT_MS);
  const participants = info?.participantIDs || info?.participants?.map(item => item?.userID || item?.id) || [];
  const confirmed = Array.isArray(participants) && participants.map(String).includes(String(account.uid));
  if (confirmed) {
    room.cursor = (index + 1) % room.accounts.length; room.lastStatus = "added_verified";
    room.lastAccount = String(account.uid); room.lastAttemptAt = Date.now(); writeConfig(data);
  }
  return { ok: confirmed, uid: account.uid, verified: confirmed };
};
module.exports._internals = { readConfig, writeConfig, resolveProfile, normalizeAccounts, apiCall, activeRooms, CONFIG_FILE };
