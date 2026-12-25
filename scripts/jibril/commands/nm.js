"use strict";

const locks = new Map();
const timers = new Map();
const restoring = new Set();
const DEFAULT_MIN = 30;
const DEFAULT_MAX = 60;
const MIN_DELAY = 1;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const random = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const keyOf = id => String(id || "");
const norm = value => String(value || "").trim().toLowerCase();

// Backward-compatible duration parser used by diagnostics and older callers.
// The active command's "nm time" syntax remains numeric seconds.
function parseInterval(value) {
  const match = String(value || "").trim().match(/^(\\d+)(s|m|d)$/i);
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isSafeInteger(amount) || amount <= 0) return null;
  const unit = match[2].toLowerCase();
  const multiplier = unit === "s" ? 1000 : 60000;
  const result = amount * multiplier;
  return Number.isSafeInteger(result) ? result : null;
}

function callApi(api, method, args, timeout = 30000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("API method unavailable: " + method));
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("API timeout")), timeout);
    try {
      const result = api[method](...args, (error, value) => finish(error, value));
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}

async function setTitle(api, title, threadID) {
  const method = ["setTitle", "setGroupName", "setThreadName", "gcname", "changeThreadName"]
    .find(name => typeof api?.[name] === "function");
  if (!method) throw new Error("مكتبة FCA لا توفر دالة تغيير اسم المجموعة");
  return callApi(api, method, [String(title), String(threadID)]);
}

async function reply(api, event, text) {
  return new Promise(resolve => {
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) console.warn("[NM] تعذر إرسال الرد:", error.message || error);
      resolve(error ? null : value || null);
    };
    const timer = setTimeout(() => finish(new Error("sendMessage timeout")), 15000);
    try {
      const result = api.sendMessage(String(text), String(event.threadID),
        (error, value) => finish(error, value), event.messageID);
      if (result && typeof result.then === "function") result.then(value => finish(null, value), error => finish(error));
    } catch (error) { finish(error); }
  });
}

async function persist(loadData, saveData, threadID, value) {
  const data = (await loadData()) || {};
  data.nmGuard = data.nmGuard && typeof data.nmGuard === "object" ? data.nmGuard : {};
  if (value) data.nmGuard[keyOf(threadID)] = value;
  else delete data.nmGuard[keyOf(threadID)];
  await saveData(data);
}

function stopTimer(threadID) {
  const id = keyOf(threadID);
  const timer = timers.get(id);
  if (timer) clearTimeout(timer);
  timers.delete(id);
}

function startTimer(api, threadID) {
  const id = keyOf(threadID);
  stopTimer(id);
  const lock = locks.get(id);
  if (!lock?.active || !lock.name) return;
  const delay = random(lock.minDelay ?? DEFAULT_MIN, lock.maxDelay ?? DEFAULT_MAX) * 1000;
  const timer = setTimeout(async () => {
    const current = locks.get(id);
    if (!current?.active || !current.name) return;
    try { await setTitle(api, current.name, id); }
    catch (error) { console.warn("[NM] تعذر تجديد الاسم:", error.message); }
    if (locks.get(id)?.active) startTimer(api, id);
  }, delay);
  timer.unref?.();
  timers.set(id, timer);
}

async function restoreAll(ctx) {
  if (!ctx?.api || !ctx?.loadData) return 0;
  const data = (await ctx.loadData()) || {};
  const saved = data.nmGuard && typeof data.nmGuard === "object" ? data.nmGuard : {};
  let count = 0;
  for (const [threadID, value] of Object.entries(saved)) {
    if (!value?.active || !value?.name) continue;
    locks.set(keyOf(threadID), {
      active: true,
      name: String(value.name),
      minDelay: Math.max(MIN_DELAY, Number(value.minDelay) || DEFAULT_MIN),
      maxDelay: Math.max(Math.max(MIN_DELAY, Number(value.minDelay) || DEFAULT_MIN), Number(value.maxDelay) || DEFAULT_MAX)
    });
    startTimer(ctx.api, threadID);
    count++;
  }
  return count;
}

function developerSet(config) {
  return new Set([
    ...(Array.isArray(config?.DEV_IDS) ? config.DEV_IDS : []),
    config?.DEV_ID
  ].filter(Boolean).map(String));
}

module.exports = async function(api, event, args, startTime, loadData, saveData, automicTimers, config, hostingInfo, sent, BOT_ID, builtins, customs, commands, access = {}) {
  const threadID = keyOf(event?.threadID);
  if (!threadID || access.isDeveloper !== true) return;
  const rest = Array.isArray(args) ? args.slice(1) : [];
  const sub = norm(rest[0]);
  const prefix = String(((await loadData()) || {}).prefix || "/");

  if (sub === "status" || sub === "حالة") {
    const lock = locks.get(threadID);
    if (!lock?.active) return reply(api, event, "💤 قفل الاسم غير مفعل.");
    return reply(api, event,
      "🔒 قفل الاسم نشط\n" +
      '📝 الاسم: "' + lock.name + '"\n' +
      "⏱ التجديد كل: " + lock.minDelay + "–" + lock.maxDelay + " ثانية\n" +
      "👁 مراقبة فورية عبر onEvent مع تجديد دوري احتياطي.");
  }

  if (["off", "فك", "unm", "stop", "ايقاف"].includes(sub)) {
    stopTimer(threadID);
    locks.delete(threadID);
    await persist(loadData, saveData, threadID, null);
    return reply(api, event, "✅ تم فك قفل اسم الغروب.");
  }

  if (sub === "time" || sub === "وقت") {
    const minDelay = Math.max(MIN_DELAY, parseInt(rest[1], 10) || DEFAULT_MIN);
    const maxDelay = Math.max(minDelay, parseInt(rest[2], 10) || minDelay);
    const current = locks.get(threadID) || { active: false, name: "" };
    current.minDelay = minDelay;
    current.maxDelay = maxDelay;
    locks.set(threadID, current);
    const saved = (await loadData()) || {};
    saved.nmGuard = saved.nmGuard && typeof saved.nmGuard === "object" ? saved.nmGuard : {};
    saved.nmGuard[threadID] = { ...(saved.nmGuard[threadID] || {}), ...current };
    await saveData(saved);
    if (current.active) startTimer(api, threadID);
    return reply(api, event, "✅ تم ضبط وقت التجديد: " + minDelay + "–" + maxDelay + " ثانية.");
  }

  const name = rest.join(" ").trim();
  if (!name) {
    return reply(api, event,
      "🔒 قفل اسم الغروب\n" +
      "• " + prefix + "nm [اسم] — تفعيل القفل\n" +
      "• " + prefix + "nm off — إيقاف القفل\n" +
      "• " + prefix + "nm time [min] [max] — ضبط التجديد بالثواني\n" +
      "• " + prefix + "nm status — الحالة");
  }

  const old = locks.get(threadID) || {};
  const lock = {
    active: true,
    name,
    minDelay: old.minDelay ?? DEFAULT_MIN,
    maxDelay: old.maxDelay ?? DEFAULT_MAX
  };
  locks.set(threadID, lock);
  await persist(loadData, saveData, threadID, lock);
  try { await setTitle(api, name, threadID); }
  catch (error) {
    console.warn("[NM] تعذر تطبيق الاسم فوراً:", error.message);
    startTimer(api, threadID);
    return reply(api, event, "⚠️ حُفظ القفل، لكن تعذر تغيير الاسم الآن. ستتم إعادة المحاولة.");
  }
  startTimer(api, threadID);
  return reply(api, event,
    "🔒 تم تفعيل قفل الاسم\n" +
    '📝 "' + name + '"\n' +
    "⏱ التجديد كل " + lock.minDelay + "–" + lock.maxDelay + " ثانية\n" +
    "👁 سيُعاد الاسم فور رصد تغييره.");
};

module.exports.handleEvent = async function({ api, event, config } = {}) {
  if (event?.logMessageType !== "log:thread-name") return;
  const threadID = keyOf(event.threadID);
  const lock = locks.get(threadID);
  if (!lock?.active || !lock.name) return;

  const changer = keyOf(event.author || event.senderID);
  if (changer && developerSet(config).has(changer)) return;

  const newName = String(event.logMessageData?.name || "");
  if (newName === lock.name || restoring.has(threadID)) return;

  restoring.add(threadID);
  const expectedName = lock.name;
  const timer = setTimeout(async () => {
    try {
      const current = locks.get(threadID);
      if (current?.active && current.name === expectedName) await setTitle(api, expectedName, threadID);
    } catch (error) {
      console.warn("[NM] تعذر استرجاع اسم المجموعة:", error.message);
    } finally {
      restoring.delete(threadID);
    }
  }, 800);
  timer.unref?.();
};

module.exports.resumeAll = restoreAll;
module.exports._internals = { locks, timers, restoring, startTimer, stopTimer, restoreAll, parseInterval };
