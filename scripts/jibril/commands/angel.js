"use strict";

// DAVID V1 — /angel v5
// JIBRIL adapter: preserve Angel behavior with session-isolated storage.
const fs = require("node:fs");
const path = require("node:path");

const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(__dirname, "../..", "jibril-data"));
const SESSION_ID = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1")) ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";
const DATA = path.join(DATA_DIR, "angel-data-" + SESSION_ID + ".json");
const intervals = Object.create(null);
const states = Object.create(null);
let restored = false;
let activeApi = null;

function load() {
  try {
    if (fs.existsSync(DATA)) {
      const value = JSON.parse(fs.readFileSync(DATA, "utf8"));
      return value && typeof value === "object" && !Array.isArray(value) ? value : {};
    }
  } catch (error) {
    console.error("[ANGEL] تعذر قراءة البيانات:", String(error?.message || error).slice(0, 160));
  }
  return {};
}
function save(data) {
  fs.mkdirSync(path.dirname(DATA), { recursive: true, mode: 0o700 });
  const temporary = DATA + "." + process.pid + ".tmp";
  fs.writeFileSync(temporary, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temporary, DATA);
  try { fs.chmodSync(DATA, 0o600); } catch {}
}
function rand(a, b) { return a + Math.random() * (b - a); }
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function apiCall(api, method, args, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("Messenger API لا تدعم " + method));
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة Messenger API")), timeoutMs);
    try {
      const result = api[method](...args, (error, value) => finish(error, value));
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}
function send(api, text, tid, replyTo) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) {
        console.warn("[ANGEL] تعذر إرسال الرسالة:", String(error?.message || error).slice(0, 140));
        resolve(null);
      } else resolve(value || null);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة إرسال الرسالة")), 15000);
    try {
      const result = api.sendMessage(String(text), String(tid), finish, replyTo);
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}
function clearRoomTimer(tid) {
  clearTimeout(intervals[tid]);
  delete intervals[tid];
}
function scheduleNext(api, tid, td) {
  clearRoomTimer(tid);
  if (!td?.active || !td?.message) return;
  if (!states[tid]) states[tid] = { consecutive: 0, paused: false, lastHumanTs: Date.now() };
  if (states[tid].paused) return;

  const minSeconds = Number(td.minSeconds ?? 60);
  const maxSeconds = Number(td.maxSeconds ?? td.minSeconds ?? 60);
  const ms = Math.round(rand(minSeconds, maxSeconds) * 1000);
  intervals[tid] = setTimeout(async () => {
    delete intervals[tid];
    const fresh = load()[tid];
    if (!fresh?.active) return;
    const st = states[tid] || {};

    if (Date.now() - (st.lastHumanTs || Date.now()) > 16 * 60 * 1000) {
      try { await apiCall(api, "sendMessage", ["😂", tid]); } catch {}
      await sleep(2000);
      try {
        const currentBotID = String(api.getCurrentUserID?.() || global.GoatBot?.botID || "");
        if (currentBotID) await apiCall(api, "removeUserFromGroup", [currentBotID, tid]);
      } catch (error) {
        console.warn("[ANGEL] تعذرت مغادرة المجموعة:", String(error?.message || error).slice(0, 140));
      }
      const data = load();
      if (data[tid]) { data[tid].active = false; save(data); }
      delete states[tid];
      clearRoomTimer(tid);
      return;
    }

    if ((st.consecutive || 0) >= 3) {
      st.paused = true;
      states[tid] = st;
      return;
    }

    try {
      const delay = global.utils?.calcHumanTypingDelay?.(fresh.message) || 1500;
      await global.utils?.simulateTyping?.(api, tid, delay);
      await apiCall(api, "sendMessage", [fresh.message, tid]);
      st.consecutive = (st.consecutive || 0) + 1;
      states[tid] = st;
    } catch (error) {
      console.warn("[ANGEL] تعذر إرسال الرسالة التلقائية:", String(error?.message || error).slice(0, 140));
    }
    const next = load()[tid];
    if (next?.active) scheduleNext(api, tid, next);
  }, ms);
  intervals[tid].unref?.();
}

function restoreAll(api) {
  activeApi = api;
  if (restored) return;
  restored = true;
  const data = load();
  for (const [tid, td] of Object.entries(data)) {
    if (td?.active && td.message) {
      if (!states[tid]) states[tid] = { consecutive: 0, paused: false, lastHumanTs: Date.now() };
      scheduleNext(api, tid, td);
    }
  }
}

async function handleMessage(event, botID) {
  const tid = String(event?.threadID || "");
  if (!tid || !states[tid]) return;
  const senderID = String(event?.senderID || event?.userID || event?.author || "");
  if (!senderID || senderID === String(botID || "")) return;
  const st = states[tid];
  st.consecutive = 0;
  st.lastHumanTs = Date.now();
  if (st.paused) {
    st.paused = false;
    const td = load()[tid];
    if (td?.active && activeApi) scheduleNext(activeApi, tid, td);
  }
}

module.exports = async function (
  api, event, args, startTime, loadData, saveData, timers,
  config, host, sent, botID, builtins, customs, commands, access = {}
) {
  if (access.isDeveloper !== true) return;
  const tid = String(event?.threadID || "");
  if (!tid) return;
  restoreAll(api);

  const reply = text => send(api, text, tid, event?.messageID);
  const data = load();
  const sub = String(args[1] || "").toLowerCase();

  if (!sub || sub === "status") {
    const td = data[tid];
    if (!td?.active) return reply("💤 Angel غير مفعل في هذا الغروب.");
    const st = states[tid] || {};
    const mode = st.paused ? "⏸ متوقف مؤقتاً (ينتظر رد)" : "▶️ نشط";
    return reply(
      "🕊 Angel — " + mode + "\n" +
      "📝 الرسالة: " + td.message + "\n" +
      "⏱ كل: " + td.minSeconds + "–" + td.maxSeconds + "s\n" +
      "🔢 رسائل متتالية: " + (st.consecutive || 0) + "/3"
    );
  }

  if (sub === "off") {
    clearRoomTimer(tid);
    delete states[tid];
    if (data[tid]) { data[tid].active = false; save(data); }
    return reply("✅ تم إيقاف Angel.");
  }

  const commandArgs = args.slice(1).map(value => String(value));
  const nums = commandArgs.filter(value => /^\d+$/.test(value));
  const textParts = commandArgs.filter(value => !/^\d+$/.test(value) && value.toLowerCase() !== "on");
  const msg = textParts.join(" ").trim() || data[tid]?.message || "🌸 مرحباً!";
  const minS = parseInt(nums[0], 10) || 60;
  const maxS = Math.max(parseInt(nums[1], 10) || minS, minS);

  data[tid] = { active: true, message: msg, minSeconds: minS, maxSeconds: maxS };
  save(data);
  states[tid] = { consecutive: 0, paused: false, lastHumanTs: Date.now() };
  scheduleNext(api, tid, data[tid]);
  return reply(
    "✅ تم تفعيل Angel v5\n" +
    "📝 \"" + msg + "\"\n" +
    "⏱ كل " + minS + "–" + maxS + " ثانية\n" +
    "🧠 يتوقف بعد 3 رسائل بدون رد\n" +
    "⚠️ يغادر بعد 16 دقيقة صمت"
  );
};

module.exports.handleMessage = handleMessage;
module.exports.restoreAll = restoreAll;
module.exports.resumeAll = context => restoreAll(context?.api);
module.exports.stopAll = () => {
  for (const tid of Object.keys(intervals)) clearRoomTimer(tid);
  for (const tid of Object.keys(states)) delete states[tid];
};
module.exports._internals = { load, save, scheduleNext, states, intervals, DATA, SESSION_ID };
