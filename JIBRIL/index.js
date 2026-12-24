"use strict";

const fs = require("node:fs");

const { resolveFcaEngine, loginWithFcaEngine } = require("./fca-engine");
const FCA_ENGINE = resolveFcaEngine();
const fcaLogin = (credentials, options, callback) => {
  loginWithFcaEngine(FCA_ENGINE, credentials.appState, options)
    .then(api => callback(null, api), error => callback(error, null));
};
const path = require("node:path");
const os = require("node:os");
const stats = require("./stats");
const { normalizeData } = require("./data-store");
const { canExecuteCommand, canonicalCommand, ALLOWED_COMMANDS } = require("./command-access");
const { createCommandSafety } = require("./command-safety");
const { installThreadOperationGuard } = require("./thread-info-guard");
const { installTypingDelay } = require("./reply-delay");
const { createSessionStabilityGuard, createGuardedApi } = require("./session-stability");

const ROOT = path.resolve(__dirname, "..");
const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || ROOT);
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
const SESSION_ID = String(process.env.JIBRIL_SESSION_ID || "1");
if (!/^[12]$/.test(SESSION_ID)) throw new Error("رقم الجلسة غير صالح؛ استخدم 1 أو 2.");
const SESSION_SUFFIX = SESSION_ID === "1" ? "" : SESSION_ID;
const SESSION_FILE = path.join(DATA_DIR, `appState${SESSION_SUFFIX}.json`);
const DATA_FILE = path.join(DATA_DIR, `data${SESSION_SUFFIX}.json`);
const STATUS_FILE = path.join(DATA_DIR, `bot-status${SESSION_SUFFIX}.json`);
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
const MAX_COMMAND_LENGTH = 1500;
// تأخير كل رسالة يرسلها البوت مع مؤشر "يكتب..." (انظر reply-delay.js). JIBRIL_REPLY_DELAY_MS=0 يعطّله.

function readJson(file, fallback = {}) {
  try {
    const value = JSON.parse(fs.readFileSync(file, "utf8"));
    return value && typeof value === "object" ? value : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

function sanitizeLog(value) {
  return String(value?.message || value || "خطأ غير معروف")
    .replace(/\b(EAA[A-Za-z0-9_-]{20,})\b/g, "[TOKEN REDACTED]")
    .replace(/\b(c_user|xs|fr|datr|sb|wd)=([^;\s]+)/gi, "$1=[REDACTED]")
    .replace(/(password|passwd|access[_ -]?token|cookie|appstate|session[_ -]?token)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[REDACTED]")
    .slice(0, 260);
}

function migrateRuntimeConfig() {
  const current = readJson(CONFIG_FILE, {});
  let changed = false;
  const retired = ["BOT_NICK", "DEV_NICK", "NICK_GUARD_ENABLED", "DEV_NICK_GUARD_ENABLED", "nicknameProtections", "appstateAutoRenew", "autoReplyMessages", "autoReplyEnabled"];
  for (const key of retired) {
    if (Object.prototype.hasOwnProperty.call(current, key)) { delete current[key]; changed = true; }
  }
  if (current.BOT_NAME !== "جبريل") { current.BOT_NAME = "جبريل"; changed = true; }
  if (current.DEV_NAME !== "جبريل") { current.DEV_NAME = "جبريل"; changed = true; }
  if (current.SESSIONS && typeof current.SESSIONS === "object" && !Array.isArray(current.SESSIONS)) {
    for (const session of Object.values(current.SESSIONS)) {
      if (!session || typeof session !== "object" || Array.isArray(session)) continue;
      for (const key of retired) {
        if (Object.prototype.hasOwnProperty.call(session, key)) { delete session[key]; changed = true; }
      }
      if (session.BOT_NAME !== "جبريل") { session.BOT_NAME = "جبريل"; changed = true; }
      if (session.DEV_NAME !== "جبريل") { session.DEV_NAME = "جبريل"; changed = true; }
    }
  }
  if (changed) writeJsonAtomic(CONFIG_FILE, current);
  return current;
}

const savedConfig = migrateRuntimeConfig();
const sessionConfig = savedConfig.SESSIONS?.[SESSION_ID] || {};
const envDeveloperIds = String(process.env.JIBRIL_DEV_IDS || process.env.DEV_IDS || "")
  .split(",").map(value => value.trim()).filter(value => /^\d{5,25}$/.test(value));

function getDeveloperIds(source = {}) {
  const session = source.SESSIONS?.[SESSION_ID] || {};
  let values = [];
  if (Array.isArray(session.DEV_IDS)) values = session.DEV_IDS;
  else if (session.DEV_ID) values = [session.DEV_ID];
  else if (SESSION_ID === "1") values = [
    ...(Array.isArray(source.DEV_IDS) ? source.DEV_IDS : []),
    source.DEV_ID,
    process.env.JIBRIL_DEV_ID || process.env.DEV_ID,
    ...envDeveloperIds
  ];
  const ids = [...new Set(values.map(String).map(value => value.trim()).filter(value => /^\d{5,25}$/.test(value)))].slice(0, 50);
  const preferred = String(session.DEV_ID || (SESSION_ID === "1" ? source.DEV_ID || process.env.JIBRIL_DEV_ID || process.env.DEV_ID || "" : "") || ids[0] || "").trim();
  if (/^\d{5,25}$/.test(preferred) && !ids.includes(preferred)) ids.unshift(preferred);
  return ids;
}

const DEV_IDS = getDeveloperIds(savedConfig);
const DEFAULT_BOT_NAME = "جبريل";
const BOT_NICKNAME = "Ꭻ꯭i֮҈bິr︩︪觘 ｢🏴‍☠️｣";
const config = {
  BOT_NAME: DEFAULT_BOT_NAME,
  DEV_NAME: "جبريل",
  DEV_ID: DEV_IDS[0] || "",
  DEV_IDS
};

if (!fs.existsSync(SESSION_FILE)) {
  throw new Error(`ملف appState للجلسة ${SESSION_ID} غير موجود. ارفعه من لوحة جبريل أولاً.`);
}
let appState;
try {
  appState = JSON.parse(fs.readFileSync(SESSION_FILE, "utf8"));
} catch {
  throw new Error("ملف appState غير صالح بصيغة JSON.");
}
if (!(Array.isArray(appState) && appState.length) && !(appState && typeof appState === "object" && Object.keys(appState).length)) {
  throw new Error("ملف appState فارغ أو غير مدعوم.");
}

function loadData() {
  return normalizeData(readJson(DATA_FILE, {}));
}

function saveData(data) {
  writeJsonAtomic(DATA_FILE, normalizeData(data));
}

// Remove legacy automation flags from the runtime settings. They are no longer executed.
try {
  const legacy = readJson(DATA_FILE, {});
  let changed = false;
  for (const key of ["appstateAutoRenew", "autoReplyMessages", "autoReplyEnabled", "savedGroupNames", "nicknameProtections", "nicknameMemberCache", "protected", "locked", "mutedGroups", "freePrefix", "customCommands", "custom-commands", "publicMode", "repeatMessages", "randomMessages", "randomMessageEnabled", "randomReplyMessages", "randomReplyEnabled", "angelMessages", "engineEnabled"]) {
    if (Object.prototype.hasOwnProperty.call(legacy, key)) { delete legacy[key]; changed = true; }
  }
  if (changed) saveData(legacy);
} catch (error) {
  console.error("[جبريل SETTINGS CLEANUP]", sanitizeLog(error));
}

const commandDirectory = path.join(ROOT, "commands");
const commands = Object.create(null);
for (const file of fs.readdirSync(commandDirectory).filter(name => name.endsWith(".js")).sort()) {
  const name = path.basename(file, ".js").toLowerCase();
  if (!ALLOWED_COMMANDS.has(name)) continue;
  if (name === "devilpv") continue;
  const handler = require(path.join(commandDirectory, file));
  if (typeof handler !== "function") throw new Error(`معالج الأمر ${name} غير صالح.`);
  commands[name] = handler;
  for (const alias of Array.isArray(handler.aliases) ? handler.aliases : []) {
    const aliasName = String(alias || "").trim().toLowerCase();
    if (!aliasName || Object.prototype.hasOwnProperty.call(commands, aliasName)) continue;
    Object.defineProperty(commands, aliasName, { value: handler, enumerable: false, configurable: true, writable: true });
  }
}

const safety = createCommandSafety({ cooldownMs: 1800, maxBodyLength: MAX_COMMAND_LENGTH, maxSeenEvents: 5000 });

const jibrilAutoReaction = {
  count: 0,
  recent: [],
  seen: new Set(),
  emojis: ["👍", "❤️", "😂", "🔥", "😍", "😮", "👏"]
};

async function jibrilMaybeAutoReact(api, event) {
  const senderID = String(event?.senderID || "");
  const messageID = String(event?.messageID || event?.messageId || "");
  const threadID = String(event?.threadID || "");

  if (!senderID || !messageID || !threadID) return;
  if (senderID === String(currentBotId || "")) return;
  if (jibrilAutoReaction.seen.has(messageID)) return;

  jibrilAutoReaction.seen.add(messageID);
  if (jibrilAutoReaction.seen.size > 2500) {
    jibrilAutoReaction.seen.clear();
  }

  jibrilAutoReaction.count++;
  jibrilAutoReaction.recent.push({ messageID, threadID });

  if (jibrilAutoReaction.recent.length > 55) {
    jibrilAutoReaction.recent.shift();
  }

  if (jibrilAutoReaction.count % 55 !== 0) return;

  const candidates = jibrilAutoReaction.recent.filter(item =>
    item.messageID && item.threadID
  );

  if (!candidates.length || typeof api?.setMessageReaction !== "function") return;

  const selected = candidates[Math.floor(Math.random() * candidates.length)];
  const emoji = jibrilAutoReaction.emojis[
    Math.floor(Math.random() * jibrilAutoReaction.emojis.length)
  ];

  setTimeout(async () => {
    if (!sessionStability.canRun()) return;
    try {
      await api.setMessageReaction(
        emoji,
        selected.messageID,
        selected.threadID
      );
      console.log("[جبريل AUTO-REACTION] تم إرسال تفاعل تلقائي.");
    } catch (error) {
      console.error("[جبريل AUTO-REACTION]", sanitizeLog(error));
    }
  }, 1500 + Math.floor(Math.random() * 2500));
}
const automicTimers = Object.create(null);
const startedAt = Date.now();
let currentBotId = "";
let reportedOnline = false;
let heartbeat = null;
let stopped = false;
let accountHaltScheduled = false;
const previousStatus = readJson(STATUS_FILE, {});
const sessionStability = createSessionStabilityGuard({ baseCooldownMs: 15 * 60 * 1000, maxCooldownMs: 60 * 60 * 1000, initialState: previousStatus.sessionProtection });
const nicknameGuardAttempts = new Map();

// حفظ الكوكيز المحدّثة حتى تبدأ الجلسة التالية بها بدل القديمة.
function saveAppState(api) {
  try {
    const fresh = api.getAppState?.();
    if (!Array.isArray(fresh)) return false;
    const names = new Set(fresh.map(cookie => cookie?.key || cookie?.name));
    // لا نستبدل الملف بكوكيز ناقصة (جلسة منتهية مثلاً).
    if (!names.has("c_user") || !names.has("xs")) return false;
    writeJsonAtomic(SESSION_FILE, fresh);
    return true;
  } catch (error) {
    console.error("[جبريل COOKIES]", sanitizeLog(error));
    return false;
  }
}

async function enforceBotNicknameGuard(api, event) {
  try {
    const liveConfig = readJson(CONFIG_FILE, savedConfig);
    const session = liveConfig.SESSIONS?.[SESSION_ID] || {};
    if (session.BOT_NICK_GUARD_ENABLED === false) return;

    const logType = String(event?.logMessageType || event?.type || "");
    const data = event?.logMessageData || {};
    const threadID = String(event?.threadID || "");
    if (!threadID || !currentBotId) return;

    let shouldRestore = false;
    if (logType === "log:subscribe") {
      const added = Array.isArray(data.addedParticipants) ? data.addedParticipants : [];
      shouldRestore = added.some(person =>
        String(person?.userFbId || person?.id || "") === currentBotId
      );
    } else if (logType === "log:user-nickname") {
      const participantID = String(data.participant_id || data.userID || "");
      const currentNickname = String(data.nickname || "");
      shouldRestore = participantID === currentBotId && currentNickname !== BOT_NICKNAME;
    }
    if (!shouldRestore) return;

    const now = Date.now();
    const previous = nicknameGuardAttempts.get(threadID) || 0;
    if (now - previous < 10000) return;
    nicknameGuardAttempts.set(threadID, now);

    if (logType === "log:subscribe") {
      await new Promise(resolve => setTimeout(resolve, 1800));
    }
    if (typeof api.changeNickname !== "function") {
      console.warn("[جبريل NICK GUARD] FCA لا يوفر changeNickname.");
      return;
    }
    await api.changeNickname(BOT_NICKNAME, threadID, currentBotId);
    console.log("[جبريل NICK GUARD] تم تثبيت كنية البوت في مجموعة:", threadID);
  } catch (error) {
    console.error("[جبريل NICK GUARD]", sanitizeLog(error));
  }
}

function writeBotStatus(online) {
  try {
    writeJsonAtomic(STATUS_FILE, {
      online: online === true,
      botId: currentBotId,
      sessionId: SESSION_ID,
      startedAt: new Date(startedAt).toISOString(),
      updatedAt: new Date().toISOString(),
      runtime: { node: process.version, platform: os.platform(), arch: os.arch() },
      sessionProtection: sessionStability.snapshot()
    });
  } catch (error) {
    console.error("[جبريل STATUS]", sanitizeLog(error));
  }
}

function shutdown(reason = "shutdown") {
  if (stopped) return;
  stopped = true;
  reportedOnline = false;
  if (heartbeat) clearInterval(heartbeat);
  writeBotStatus(false);
  console.log(`[جبريل] إيقاف آمن: ${reason}`);
}

process.once("SIGINT", () => { shutdown("SIGINT"); process.exit(0); });
process.once("SIGTERM", () => { shutdown("SIGTERM"); process.exit(0); });
process.once("exit", () => writeBotStatus(false));
process.on("unhandledRejection", reason => console.error("[جبريل UNHANDLED]", sanitizeLog(reason)));

fcaLogin({ appState }, {
  listenEvents: true,
  selfListen: false,
  autoReconnect: true,
  emitReady: true,
  logLevel: "warn"
}, (error, client) => {
  if (error || !client) {
    writeBotStatus(false);
    console.error("[جبريل LOGIN] تعذر تسجيل الدخول:", sanitizeLog(error));
    console.error("[جبريل LOGIN] لن تُنفّذ محاولات تسجيل دخول إضافية من هذا البرنامج. افحص حالة الحساب من التطبيق الرسمي.");
    return;
  }

  const api = createGuardedApi(client, sessionStability);

  try {
    currentBotId = String(api.getCurrentUserID?.() || "");
    if (!currentBotId) throw new Error("لم تُرجع مكتبة الاتصال معرّف الحساب الحالي.");
    installThreadOperationGuard(api);
    installTypingDelay(api);
  } catch (setupError) {
    console.error("[جبريل INIT]", sanitizeLog(setupError));
    shutdown("initialization failed");
    return;
  }

  reportedOnline = true;
  writeBotStatus(true);
  heartbeat = setInterval(() => writeBotStatus(reportedOnline), 10000);
  saveAppState(api);
  setInterval(() => { if (reportedOnline && !stopped) saveAppState(api); }, 10 * 60 * 1000).unref?.();

  // استعادة كل نظام مستقل عند اتصال الجلسة، وليس عند انتظار أول أمر من المطور.
  // إعدادات Devil للمجموعات و Devilpv للخاص محفوظة في مفاتيح منفصلة.
  const restoreTasks = [];
  if (typeof commands.devil?.restoreRooms === "function") {
    restoreTasks.push(commands.devil.restoreRooms(api, loadData, saveData, config, currentBotId, []));
  }
  if (typeof commands.atomic?.restoreRooms === "function") {
    restoreTasks.push(commands.atomic.restoreRooms(api, loadData, saveData, config, currentBotId));
  }
  if (typeof commands.nik?.resumeAll === "function") {
    restoreTasks.push(commands.nik.resumeAll({ api, loadData, saveData, config, BOT_ID: currentBotId, automicTimers }));
  }
  if (typeof commands.nm?.resumeAll === "function") {
    restoreTasks.push(commands.nm.resumeAll({ api, loadData, saveData, config, BOT_ID: currentBotId, automicTimers }));
  }
  Promise.allSettled(restoreTasks).then(results => {
    for (const result of results) {
      if (result.status === "rejected") console.error("[جبريل RESTORE] تعذر استعادة إحدى المهام المحفوظة:", sanitizeLog(result.reason));
    }
    if (restoreTasks.length) console.log(`[جبريل RESTORE] تمت محاولة استعادة ${restoreTasks.length} أنظمة مستقلة.`);
  });
  heartbeat.unref?.();
  console.log(`[جبريل] متصل بنجاح | الجلسة ${SESSION_ID} | ID: ${currentBotId}`);
  console.log(`[جبريل] تم تحميل ${new Set(Object.values(commands)).size} أمراً مسموحاً. أنظمة الحماية المحفوظة تُستعاد بصورة مستقلة.`);

  if (typeof api.on === "function") {
    for (const eventName of ["checkpoint", "checkpoint_282", "checkpoint_956", "loginBlocked", "sessionExpired", "account_inactive"]) {
      api.on(eventName, details => {
        reportedOnline = false;
        writeBotStatus(false);
        console.error(`[جبريل ACCOUNT] ${eventName}:`, sanitizeLog(details));
        // فيسبوك رفض الحساب: أوقف الجلسة فوراً بدل الاستمرار في إرسال طلبات (مراقبة Devil وحماية Nik/Nm
        // وغيرها تعيد المحاولة كل بضع ثوانٍ وتزيد من تقييد الحساب). لا إعادة تشغيل تلقائية؛
        // ارفع appState جديداً من اللوحة وشغّل الجلسة يدوياً.
        if (!accountHaltScheduled) {
          accountHaltScheduled = true;
          console.error(`[جبريل ACCOUNT] تم إيقاف الجلسة ${SESSION_ID} تلقائياً بسبب ${eventName}.`);
          setTimeout(() => { shutdown(`account event: ${eventName}`); process.exit(2); }, 500);
        }
      });
    }
    api.on("rateLimit", details => {
      const state = sessionStability.pause("rateLimit");
      writeBotStatus(reportedOnline);
      console.warn("[جبريل SESSION GUARD] تم إيقاف تنفيذ الأوامر والأحداث مؤقتاً بعد حد الطلبات لمدة " + Math.ceil(state.remainingMs / 60000) + " دقيقة. لن يحاول البرنامج تجاوز الحد.", sanitizeLog(details));
    });
  }

  api.listenMqtt(async (listenerError, event) => {
    if (listenerError) {
      const errorText = sanitizeLog(listenerError);
      console.error("[جبريل MQTT]", errorText);
      if (/rate.?limit|temporarily blocked|\b429\b|\b368\b/i.test(errorText)) {
        const state = sessionStability.pause("mqtt-rate-limit");
        writeBotStatus(reportedOnline);
        console.warn("[جبريل SESSION GUARD] تهدئة مؤقتة لمدة " + Math.ceil(state.remainingMs / 60000) + " دقيقة.");
      }
      if (/checkpoint|logged.?out|login required|invalid app.?state|session.{0,20}(expired|invalid)|authentication|not authenticated|too many sessions|session limit/i.test(errorText)) {
        reportedOnline = false;
        writeBotStatus(false);
      }
      return;
    }
    if (!event) return;
    // طبقة تهدئة مستقلة: أوقف أحداث الأوامر، كما تمنع واجهة API جميع العمليات غير القرائية أثناء التقييد.
    if (!sessionStability.canRun()) return;

    // حماية كنية حساب البوت فقط؛ لا تلمس كنيات بقية أعضاء المجموعة.
    await enforceBotNicknameGuard(api, event);

    if (commands.addlok && typeof commands.addlok.handleGroupLeave === "function") {
      try {
        await commands.addlok.handleGroupLeave(
          api, event, loadData, saveData, currentBotId
        );
      } catch (addlokError) {
        console.error("[ADDLOK EVENT]", sanitizeLog(addlokError));
      }
    }

    if (!["message", "message_reply"].includes(event.type)) return;

    if (!safety.acceptEvent(event, currentBotId)) return;

    // مراقبة نشاط Atomic لجميع أعضاء المجموعة بعد منع الأحداث المكررة.
    if (commands.atomic && typeof commands.atomic.handleMessage === "function") {
      try {
        commands.atomic.handleMessage(api, event, loadData, saveData, currentBotId);
      } catch (atomicError) {
        console.error("[ATOMIC EVENT]", sanitizeLog(atomicError));
      }
    }

    try { stats.recordMessage(event); } catch (statsError) { console.error("[جبريل STATS]", sanitizeLog(statsError)); }

    const senderID = String(event.senderID || "");
    const developerIds = getDeveloperIds(readJson(CONFIG_FILE, savedConfig));
    const isDeveloper = developerIds.includes(senderID);

    // متابعة جلسة قائمة إدارة Messenger قبل تحليل بادئة الأوامر.
    if (isDeveloper && typeof commands.admin?.handleChat === "function") {
      try {
        const handled = await commands.admin.handleChat({ api, event, access: { isDeveloper } });
        if (handled) return;
      } catch (adminError) {
        console.error("[JIBRIL ADMIN]", sanitizeLog(adminError));
      }
    }

    // تجاهل رسائل غير المطور بصمت تام، دون أوامر أو تفاعلات أو ردود.
    if (!isDeveloper) return;

    // التفاعل التلقائي العشوائي (كل 55 رسالة) نشاط آلي لم يطلبه المطور؛ معطّل ما لم يُفعَّل صراحةً.
    if (process.env.JIBRIL_AUTO_REACTION === "true") {
      jibrilMaybeAutoReact(api, event).catch(error =>
        console.error("[جبريل AUTO-REACTION]", sanitizeLog(error))
      );
    }

    const body = String(event.body || "").trim();
    const data = loadData();
    const prefix = data.prefix || "/";
    if (!body.startsWith(prefix)) return;

    const commandLine = body.slice(prefix.length).trim();
    const match = commandLine.match(/^(\S+)(?:\s+([\s\S]*))?$/);
    if (!match) return;
    const rawCommand = match[1].toLowerCase();
    const cmd = canonicalCommand(rawCommand);
    const handler = commands[cmd] || commands[rawCommand];
    if (typeof handler !== "function") return;

    const release = safety.acquireCommand(event);
    if (!release) return;

    const owners = [...new Set([...developerIds, ...data.owners])];
    const admins = [...new Set([...owners, ...data.admins])];
    const isOwner = owners.includes(senderID);
    const isAdmin = admins.includes(senderID);
    const publicMode = data.publicMode === true;

    if (!canExecuteCommand({ cmd, isDeveloper, isOwner, isAdmin })) {
      stats.recordUnauthorized(cmd);
      stats.save();
      release();
      return;
    }

    const args = commandLine.split(/\s+/);
    args.rawText = match[2] || "";
    stats.recordCommand(cmd, senderID, String(event.threadID));

    try {
      await handler(
        api, event, args, startedAt,
        loadData, saveData, automicTimers, config,
        { platform: os.platform(), arch: os.arch(), node: process.version },
        [], currentBotId, Object.keys(commands), [], commands,
        { isDeveloper, isOwner, isAdmin }
      );
    } catch (commandError) {
      stats.recordCommandError(cmd);
      console.error(`[جبريل COMMAND ${cmd}]`, sanitizeLog(commandError));
      if (isDeveloper) { try { await api.sendMessage("تعذر تنفيذ الأمر حالياً. راجع سجل النشاط.", String(event.threadID)); } catch {} }
    } finally {
      stats.save();
      release();
    }
  });
});
