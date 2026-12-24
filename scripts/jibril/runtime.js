"use strict";

// يربط أوامر جبريل بإطار GoatBot مع فصل كامل بين بيانات الجلستين.
const fs = require("node:fs");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(root, "jibril-data"));
process.env.JIBRIL_DATA_DIR = DATA_DIR;
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

const SESSION_ID = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1"))
  ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";
const SUFFIX = SESSION_ID === "1" ? "" : SESSION_ID;
const DATA_FILE = path.join(DATA_DIR, `data${SUFFIX}.json`);
const STATUS_FILE = path.join(DATA_DIR, `bot-status${SUFFIX}.json`);
const APPSTATE_FILE = path.join(DATA_DIR, `appState${SUFFIX}.json`);

const { normalizeData } = require("./JIBRIL/data-store");
const { canExecuteCommand } = require("./JIBRIL/command-access");
const stats = require("./JIBRIL/stats");
const { readThread } = require("./JIBRIL/group-info");
const { getMessengerThreadId } = require("./messenger-id");
const { installOperationGuard } = require("../../JIBRIL/operation-guard");

const startedAt = Date.now() - process.uptime() * 1000;
const timers = Object.create(null);
const seenMessages = new Map();
const MAX_COMMAND_LENGTH = 1200;
const MAX_SEEN_MESSAGES = 5000;
const REPLY_TYPING_DELAY_MS = 700;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitBeforeCommandReply(api, threadID) {
  try {
    if (typeof api?.sendTypingIndicator === "function") {
      api.sendTypingIndicator(String(threadID), () => {});
    }
  } catch (error) {
    console.warn("[JIBRIL TYPING] تعذر إظهار مؤشر الكتابة:", String(error?.message || error).slice(0, 120));
  }
  await sleep(REPLY_TYPING_DELAY_MS);
}
const readJson = file => { try { return JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { return {}; } };
function writeJson(file, value) {
  const temporary = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 });
    fs.renameSync(temporary, file);
    try { fs.chmodSync(file, 0o600); } catch {}
  } catch (error) {
    try { fs.rmSync(temporary, { force: true }); } catch {}
    throw error;
  }
}
const loadData = () => normalizeData(readJson(DATA_FILE));
const saveData = data => writeJson(DATA_FILE, normalizeData(data));

function developerIds() {
  const saved = readJson(path.join(DATA_DIR, "config.json"));
  const session = saved.SESSIONS?.[SESSION_ID] || {};
  const baseIds = SESSION_ID === "1"
    ? (Array.isArray(saved.DEV_IDS) && saved.DEV_IDS.length ? saved.DEV_IDS : [saved.DEV_ID].filter(Boolean))
    : [];
  const configured = Array.isArray(session.DEV_IDS)
    ? session.DEV_IDS
    : (session.DEV_ID ? [session.DEV_ID] : baseIds);
  return [...new Set([
    ...(global.GoatBot?.config?.adminBot || []),
    ...configured,
    ...String(process.env.JIBRIL_DEV_IDS || "").split(",")
  ].map(value => String(value || "").trim()).filter(value => /^\d{5,25}$/.test(value)))];
}
function commandConfig() {
  const ids = developerIds();
  return { BOT_NAME: "جبريل", DEV_NAME: "جبريل", DEV_IDS: ids, DEV_ID: ids[0] || "" };
}

const names = ["commands", "prefix", "nik", "nm", "info", "unsend", "song", "addlock", "devil", "angel", "admin", "groupinfo", "botinfo"];
const handlers = Object.fromEntries(names.map(name => [name, require(`./commands/${name}`)]));

function rememberMessage(messageID) {
  if (!messageID) return false;
  const key = String(messageID);
  if (seenMessages.has(key)) return true;
  seenMessages.set(key, Date.now());
  if (seenMessages.size > MAX_SEEN_MESSAGES) {
    const oldest = seenMessages.keys().next().value;
    if (oldest !== undefined) seenMessages.delete(oldest);
  }
  return false;
}

async function run(name, { api, event, args, commandName }) {
  const senderID = String(event?.senderID || event?.userID || event?.author || "");
  const savedConfig = readJson(path.join(DATA_DIR, "config.json"));
  const disabledCommands = savedConfig.SESSIONS?.[SESSION_ID]?.DISABLED_COMMANDS || [];
  if (Array.isArray(disabledCommands) && disabledCommands.includes(name)) return;
  if (name !== "admin") {
    const threadState = readJson(messengerStateFile, {});
    const enabledThreads = Array.isArray(threadState.managedThreads) ? threadState.managedThreads.map(String) : [];
    if (!enabledThreads.includes(String(event?.threadID || ""))) return;
  }
  if (!developerIds().includes(senderID)) {
    stats.recordUnauthorized(name);
    stats.save();
    return;
  }
  if (!canExecuteCommand({ cmd: name, isDeveloper: true })) return;
  if (name !== "devil" && String(event?.body || "").length > MAX_COMMAND_LENGTH) return;
  if (rememberMessage(event?.messageID)) return;

  const full = [commandName || name, ...(Array.isArray(args) ? args : [])];
  full.rawText = (Array.isArray(args) ? args : []).join(" ");
  try {
    stats.recordCommand(name, senderID, String(event?.threadID || ""));
    await waitBeforeCommandReply(api, event?.threadID || "");
    await handlers[name](api, event, full, startedAt, loadData, saveData, timers, commandConfig(),
      { platform: process.platform, arch: process.arch, node: process.version },
      [], String(api.getCurrentUserID()), names, [], handlers,
      { isDeveloper: true, isOwner: true, isAdmin: true });
  } catch (error) {
    stats.recordCommandError(name);
    throw error;
  } finally {
    stats.save();
  }
}

// حماية كنية حساب البوت في جميع المجموعات، مستقلة عن أمر nik الخاص بالأعضاء.
const BOT_NICKNAME = "｢🏴‍☠️｣ Ꭻ꯭i֮҈bິr︩︪";
const NICK_GROUP_GAP_MS = 2000;
const NICK_SWEEP_GAP_MS = 6 * 60 * 60 * 1000;
function botNicknameGuardEnabled() {
  const config = readJson(path.join(DATA_DIR, "config.json"));
  const session = config.SESSIONS?.[SESSION_ID] || {};
  return session.BOT_NICK_GUARD_ENABLED !== false;
}
function apiCall(api, method, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("API method unavailable: " + method));
    let settled = false;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => done(new Error("API timeout")), timeoutMs);
    try {
      const result = api[method](...args, done);
      if (result && typeof result.then === "function") result.then(value => done(null, value), done);
    } catch (error) { done(error); }
  });
}
async function runBotNicknameSweep(api, botID) {
  if (!botNicknameGuardEnabled()) return;
  const byId = new Map();
  let cursor = null;
  for (let page = 0; page < 20; page++) {
    let batch;
    try { batch = await apiCall(api, "getThreadList", [100, cursor, ["INBOX"]], 45000); }
    catch (error) {
      console.warn("[BOT NICK] تعذر جلب قائمة المجموعات:", error.message);
      break;
    }
    if (!Array.isArray(batch) || batch.length === 0) break;
    for (const thread of batch) if (thread?.threadID) byId.set(String(thread.threadID), thread);
    if (batch.length < 100) break;
    const timestamps = batch.map(item => Number(item?.timestamp || item?.lastMessageTimestamp || item?.updatedTime || 0)).filter(value => value > 0);
    if (!timestamps.length) break;
    const nextCursor = Math.min(...timestamps) - 1;
    if (cursor !== null && nextCursor >= cursor) break;
    cursor = nextCursor;
  }
  const groups = [...byId.values()].filter(thread =>
    thread && (thread.isGroup === true ||
      (Array.isArray(thread.participantIDs) && thread.participantIDs.length > 2))
  );
  const limitedGroups = groups;
  console.log("[BOT NICK] فحص " + limitedGroups.length + " مجموعة في هذه الدورة.");
  for (let index = 0; index < limitedGroups.length; index++) {
    if (!botNicknameGuardEnabled()) break;
    const threadID = String(groups[index].threadID);
    try {
      const { info } = await readThread(api, threadID);
      if (info) {
        // لا نفترض أن الكنية فارغة عند غياب حقل nicknames؛ بعض ردود FCA لا تعيده.
        const hasNicknamesField = Object.prototype.hasOwnProperty.call(info, "nicknames")
          || Object.prototype.hasOwnProperty.call(info, "customNicknames");
        const nicknames = info.nicknames ?? info.customNicknames;
        if (!hasNicknamesField || !nicknames || typeof nicknames !== "object" || Array.isArray(nicknames)) {
          console.log("[BOT NICK] تخطي المجموعة " + threadID + " لأن معلومات الكنيات غير متاحة.");
        } else {
          const currentNickname = Object.prototype.hasOwnProperty.call(nicknames, String(botID))
            ? String(nicknames[String(botID)] ?? "")
            : "";
          if (currentNickname !== BOT_NICKNAME) {
            await apiCall(api, "changeNickname", [BOT_NICKNAME, threadID, String(botID)]);
            console.log("[BOT NICK] تم تثبيت الكنية في مجموعة " + threadID);
          }
        }
      }
    } catch (error) {
      console.warn("[BOT NICK] تعذر تحديث مجموعة " + threadID + ":", String(error?.message || error).slice(0, 160));
    }
    if (index < limitedGroups.length - 1) await sleep(NICK_GROUP_GAP_MS);
  }
}
function startBotNicknameGuard(api, botID) {
  let running = false;
  let lastSweepAt = 0;
  let wasEnabled = botNicknameGuardEnabled();
  const run = async force => {
    if (running || !botNicknameGuardEnabled()) return;
    if (!force && lastSweepAt && Date.now() - lastSweepAt < NICK_SWEEP_GAP_MS) return;
    running = true;
    lastSweepAt = Date.now();
    try { await runBotNicknameSweep(api, botID); }
    catch (error) { console.warn("[BOT NICK] sweep failed:", error.message); }
    finally {
      lastSweepAt = Date.now();
      running = false;
    }
  };
  const initial = setTimeout(() => run(true), 60000);
  initial.unref?.();
  const interval = setInterval(() => {
    const enabled = botNicknameGuardEnabled();
    const reenabled = enabled && !wasEnabled;
    wasEnabled = enabled;
    run(reenabled);
  }, NICK_SWEEP_GAP_MS);
  interval.unref?.();
}

// استعادة الحمايات، مزامنة البادئة وملف الجلسة عند تسجيل الدخول.
let started = false;
async function start(api) {
  if (started) return;
  started = true;
  const botID = String(api.getCurrentUserID());
  installOperationGuard(api, { minGapMs: 1000, baseBackoffMs: 60 * 1000, maxBackoffMs: 15 * 60 * 1000 });
  const currentData = await loadData();
  if (global.GoatBot?.config && currentData.prefix) global.GoatBot.config.prefix = currentData.prefix;

  const beat = () => {
    try {
      writeJson(STATUS_FILE, {
        online: true, botId: botID, sessionId: SESSION_ID, startedAt: new Date(startedAt).toISOString(),
        updatedAt: new Date().toISOString(), runtime: { node: process.version, platform: process.platform, arch: process.arch }
      });
    } catch (error) {
      console.error("[جبريل STATUS] تعذر حفظ ملف الحالة؛ تستمر الجلسة دون حذف بياناتها:", String(error?.message || error).slice(0, 160));
    }
  };
  const saveCookies = () => {
    try {
      const fresh = api.getAppState();
      const keys = new Set((Array.isArray(fresh) ? fresh : []).map(cookie => cookie?.key || cookie?.name));
      if (keys.has("c_user") && keys.has("xs")) writeJson(APPSTATE_FILE, fresh);
    } catch (error) { console.error("[جبريل COOKIES]", error.message); }
  };
  beat();
  saveCookies();
  startBotNicknameGuard(api, botID);
  startMessengerBridge(api);
  setInterval(beat, 60_000).unref();
  setInterval(saveCookies, 10 * 60 * 1000).unref();
  for (const name of ["nik", "nm", "devil", "angel"]) {
    try {
      await handlers[name].resumeAll?.({
        api,
        loadData,
        saveData,
        config: commandConfig(),
        BOT_ID: botID,
        automicTimers: timers
      });
    } catch (error) {
      console.error(`[جبريل RESTORE:${name}]`, error.message);
    }
  }
}


const messengerStateFile = path.join(DATA_DIR, `messenger-state-${SESSION_ID}.json`);
const messengerQueueFile = path.join(DATA_DIR, `messenger-queue-${SESSION_ID}.json`);
let messengerApi = null;
let messengerBusy = false;
let messengerRefreshFailures = 0;
let messengerRefreshRetryAt = 0;
function messengerWrite(value) { writeJson(messengerStateFile, value); }
async function messengerApiCall(api, method, args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("Messenger API غير متاحة: " + method));
    let settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة Messenger API")), timeoutMs);
    try {
      const result = api[method](...args, (error, value) => finish(error, value));
      if (result && typeof result.then === "function") result.then(value => finish(null, value), error => finish(error));
    } catch (error) { finish(error); }
  });
}
function normalizeMessengerMessage(item) {
  return {
    messageID: String(item?.messageID || item?.messageId || ""),
    senderID: String(item?.senderID || item?.senderId || ""),
    senderName: String(item?.senderName || item?.sender?.name || item?.name || ""),
    body: String(item?.body || item?.message || item?.text || ""),
    timestamp: Number(item?.timestamp || item?.timestampMs || Date.now()),
    isUnsent: Boolean(item?.isUnsent)
  };
}
async function refreshMessengerLists() {
  if (!messengerApi || messengerBusy || Date.now() < messengerRefreshRetryAt) return;
  const previous = (() => { try { return JSON.parse(fs.readFileSync(messengerStateFile, "utf8")); } catch { return {}; } })();
  try {
    const inbox = await messengerApiCall(messengerApi, "getThreadList", [100, null, ["INBOX"]], 35000);
    let pending = [];
    try { pending = await messengerApiCall(messengerApi, "getThreadList", [100, null, ["PENDING"]], 25000); } catch {}
    if (!Array.isArray(pending)) pending = [];
    let other = [];
    try { other = await messengerApiCall(messengerApi, "getThreadList", [100, null, ["OTHER"]], 25000); } catch {}
    const map = new Map();
    for (const item of [...(Array.isArray(inbox) ? inbox : [])]) { const id = getMessengerThreadId(item); if (id) map.set(id, item); }
    const mapPending = new Map();
    for (const item of [...pending, ...(Array.isArray(other) ? other : [])]) { const id = getMessengerThreadId(item); if (id) mapPending.set(id, item); }
    const shape = item => {
      const participants = Array.isArray(item.participantIDs) ? item.participantIDs : [];
      const isGroup = typeof item.isGroup === "boolean" ? item.isGroup : participants.length > 2;
      return { threadID: getMessengerThreadId(item), name: String(item.name || item.threadName || item.snippet || "محادثة بدون اسم"),
        snippet: String(item.snippet || item.lastMessage || ""), timestamp: Number(item.timestamp || item.lastMessageTimestamp || item.updatedTime || 0),
        isGroup, participantIDs: participants.map(String), unreadCount: Number(item.unreadCount || 0) };
    };
    messengerRefreshFailures = 0;
    messengerRefreshRetryAt = 0;
    const threads = [...map.values()].map(shape).sort((a,b)=>b.timestamp-a.timestamp);
    const requests = [...mapPending.values()].map(shape).sort((a,b)=>b.timestamp-a.timestamp);
    messengerWrite({ ...previous, connected: true, updatedAt: new Date().toISOString(), threads,
      groups: threads.filter(item => item.isGroup), privateThreads: threads.filter(item => !item.isGroup), requests,
      history: previous.history && typeof previous.history === "object" ? previous.history : {},
      managedThreads: Array.isArray(previous.managedThreads) ? previous.managedThreads : [],
      scans: previous.scans && typeof previous.scans === "object" ? previous.scans : {} });
  } catch (error) {
    messengerRefreshFailures = Math.min(8, messengerRefreshFailures + 1);
    const backoffMs = Math.min(30 * 60 * 1000, 60 * 1000 * (2 ** (messengerRefreshFailures - 1)));
    messengerRefreshRetryAt = Date.now() + backoffMs;
    const detail = String(error?.message || error?.errorDescription || error?.errorSummary || "سبب غير محدد").slice(0, 180);
    console.warn(`[MESSENGER PANEL] مزامنة القوائم فشلت؛ إعادة المحاولة بعد ${Math.round(backoffMs / 60000)} دقيقة. السبب: ${detail}`);
    try {
      messengerWrite({ ...previous, connected: false, error: detail, updatedAt: new Date().toISOString() });
    } catch (writeError) {
      console.error("[MESSENGER PANEL] تعذر حفظ حالة المزامنة:", String(writeError?.message || writeError).slice(0, 160));
    }
  }
}
async function processMessengerQueue() {
  if (!messengerApi || messengerBusy) return;
  let queue = [];
  try { queue = JSON.parse(fs.readFileSync(messengerQueueFile, "utf8")); } catch {}
  if (!Array.isArray(queue) || !queue.length) return;
  messengerBusy = true;
  const job = queue.shift();
  try {
    writeJson(messengerQueueFile, queue);
    const current = (() => { try { return JSON.parse(fs.readFileSync(messengerStateFile, "utf8")); } catch { return { threads: [], requests: [], history: {} }; } })();
    if (job.action === "scan") {
      let info = null, infoError = "";
      try { info = await messengerApiCall(messengerApi, "getThreadInfo", [job.threadID], 25000); }
      catch (error) { infoError = String(error?.message || error).slice(0,160); }
      const messages = await messengerApiCall(messengerApi, "getThreadHistory", [job.threadID, 40, null], 35000);
      const participants = Array.isArray(info?.participantIDs) ? info.participantIDs.map(String) : [];
      const isGroup = typeof info?.isGroup === "boolean" ? info.isGroup : participants.length > 2;
      current.scans = current.scans || {};
      current.scans[job.threadID] = { threadID: job.threadID, name: String(info?.threadName || info?.name || (isGroup ? "مجموعة" : "محادثة خاصة")),
        isGroup, participantIDs: participants, participantCount: participants.length,
        messageCount: Array.isArray(messages) ? messages.length : 0, infoAvailable: Boolean(info), infoError, checkedAt: new Date().toISOString() };
      current.history = current.history || {};
      current.history[job.threadID] = (Array.isArray(messages) ? messages : []).map(normalizeMessengerMessage).reverse();
      current.connected = true; current.updatedAt = new Date().toISOString(); messengerWrite(current);
    } else if (job.action === "history") {
      const messages = await messengerApiCall(messengerApi, "getThreadHistory", [job.threadID, 40, null], 35000);
      current.history = current.history || {};
      current.history[job.threadID] = (Array.isArray(messages) ? messages : []).map(normalizeMessengerMessage).reverse();
      current.openThreadID = job.threadID;
      current.connected = true;
      current.updatedAt = new Date().toISOString();
      messengerWrite(current);
    } else if (job.action === "command") {
      const managed = Array.isArray(current.managedThreads) ? current.managedThreads.map(String) : [];
      if (!managed.includes(String(job.threadID))) throw new Error("هذه المحادثة غير مفعّلة للأوامر من قسم الإدارة.");
      const raw = String(job.command || "").trim();
      const data = loadData();
      const prefix = String(data.prefix || global.GoatBot?.config?.prefix || "/");
      const source = raw.startsWith(prefix) ? raw.slice(prefix.length).trim() : raw;
      const parts = source.split(/\s+/).filter(Boolean);
      const requested = String(parts.shift() || "").toLowerCase();
      const aliases = { help:"commands",اوامر:"commands",ابتايم:"uptime",uptime:"uptime",بادئة:"prefix",كنيات:"nik",اسم:"nm",اغنية:"song",delete:"unsend",angel:"angel",ang:"angel",groupinfo:"groupinfo",boxinfo:"groupinfo",مجموعة:"groupinfo",botinfo:"botinfo",binfo:"botinfo" };
      const name = aliases[requested] || requested;
      if (!names.includes(name)) throw new Error("الأمر غير معروف أو غير متاح.");
      const owner = developerIds()[0];
      if (!owner) throw new Error("لم يتم إعداد معرف المطور لهذه الجلسة.");
      await run(name, {
        api: messengerApi,
        event: { threadID: String(job.threadID), senderID: owner, userID: owner, messageID: "panel-" + String(job.id || Date.now()), body: raw },
        args: parts,
        commandName: requested
      });
      current.lastAction = { ok: true, action: "command", jobId: String(job.id || ""), threadID: String(job.threadID), command: name, at: new Date().toISOString() };
      current.updatedAt = new Date().toISOString();
      messengerWrite(current);
    } else if (job.action === "send") {
      await messengerApiCall(messengerApi, "sendMessage", [job.text, job.threadID], 30000);
      const messages = await messengerApiCall(messengerApi, "getThreadHistory", [job.threadID, 40, null], 35000);
      current.history = current.history || {};
      current.history[job.threadID] = (Array.isArray(messages) ? messages : []).map(normalizeMessengerMessage).reverse();
      current.lastAction = { ok: true, action: "send", threadID: job.threadID, at: new Date().toISOString() };
      current.updatedAt = new Date().toISOString();
      messengerWrite(current);
    }
  } catch (error) {
    const current = (() => { try { return JSON.parse(fs.readFileSync(messengerStateFile, "utf8")); } catch { return {}; } })();
    current.lastAction = { ok: false, action: String(job?.action || "unknown"), jobId: String(job?.id || ""), threadID: String(job?.threadID || ""), error: String(error?.message || error).slice(0,180), at: new Date().toISOString() };
    try { messengerWrite(current); }
    catch (writeError) { console.error("[MESSENGER PANEL] تعذر حفظ نتيجة الطلب:", String(writeError?.message || writeError).slice(0, 160)); }
    console.warn("[MESSENGER PANEL] تعذر تنفيذ الطلب:", String(error?.message || error?.errorDescription || error).slice(0, 180));
  } finally { messengerBusy = false; }
}
function startMessengerBridge(api) {
  messengerApi = api;
  refreshMessengerLists().catch(() => {});
  const refreshTimer = setInterval(() => refreshMessengerLists().catch(() => {}), 5 * 60 * 1000);
  const queueTimer = setInterval(() => processMessengerQueue().catch(() => {}), 1200);
  refreshTimer.unref?.(); queueTimer.unref?.();
}

function command(name, aliases, description) {
  return {
    config: { name, aliases, version: "1.0", author: "جبريل", countDown: 2, role: 0, category: "جبريل",
      description: { en: description }, guide: { en: `{pn}` } },
    onStart: context => run(name, context),
    ...(name === "commands" ? { onLoad: ({ api }) => { start(api).catch(error => console.error("[جبريل]", error.message)); } } : {}),
    ...(name === "addlock" ? { onEvent: ({ api, event }) => handlers.addlock.handleEvent?.(api, event, loadData, saveData, String(api.getCurrentUserID())) } : {}),
    ...(name === "devil" ? { onChat: ({ api, event }) => handlers.devil.handleMessage?.(event, String(api.getCurrentUserID()), { api, isDeveloper: developerIds().includes(String(event?.senderID || event?.userID || "")) }) } : {}),
    ...(name === "angel" ? { onChat: ({ api, event }) => handlers.angel.handleMessage?.(event, String(api.getCurrentUserID())) } : {}),
    ...(name === "nm" ? { onEvent: ({ api, event }) => handlers.nm.handleEvent?.({ api, event, config: commandConfig() }) } : {}),
    ...(name === "admin" ? { onChat: ({ api, event }) => handlers.admin.handleChat?.({ api, event, access: { isDeveloper: developerIds().includes(String(event?.senderID || event?.userID || event?.author || "")) } }) } : {})
  };
}

module.exports = { command, start, SESSION_ID, DATA_FILE, STATUS_FILE, APPSTATE_FILE, loadData, saveData };
