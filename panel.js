"use strict";

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const os = require("node:os");
const { spawn } = require("node:child_process");

const ROOT = __dirname;
const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(ROOT, "jibril-data"));
fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });

// Remove only stale atomic-write leftovers created by this panel/bridge.
// Never touch appState, account files, SQLite databases, or session folders.
function cleanupOrphanedAtomicTemps() {
  const cutoff = Date.now() - 60 * 60 * 1000;
  let removed = 0;
  try {
    for (const name of fs.readdirSync(DATA_DIR)) {
      if (!/\.\d+\.[a-f0-9]{8}\.tmp$/.test(name)) continue;
      const target = path.join(DATA_DIR, name);
      try {
        const stat = fs.lstatSync(target);
        if (stat.isFile() && stat.mtimeMs < cutoff) {
          fs.unlinkSync(target);
          removed++;
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
  } catch (error) {
    console.warn("[PANEL CLEANUP]", error?.message || error);
  }
  if (removed) console.log(`[PANEL CLEANUP] Removed ${removed} stale atomic temp file(s); session data untouched.`);
}
cleanupOrphanedAtomicTemps();
const CONFIG_FILE = path.join(DATA_DIR, "config.json");
if (!fs.existsSync(CONFIG_FILE)) {
  const localConfig = path.join(ROOT, "config.json");
  const exampleConfig = path.join(ROOT, "config.example.json");
  const sourceConfig = fs.existsSync(localConfig) ? localConfig : exampleConfig;

  try {
    if (fs.existsSync(sourceConfig)) {
      fs.copyFileSync(sourceConfig, CONFIG_FILE, fs.constants.COPYFILE_EXCL);
      fs.chmodSync(CONFIG_FILE, 0o600);
    }
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
}
const PUBLIC_DIR = path.join(ROOT, "public");
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";
const SESSION_IDS = ["1", "2"];
const PANEL_STARTED_AT = Date.now();
const PANEL_STATUS_FILE = path.join(DATA_DIR, "sifat-panel-status.json");
let panelStatusTimer = null;
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const processes = new Map();
const output = new Map(SESSION_IDS.map(id => [id, []]));
const logForwardState = new Map();
const SIFAT_BRAND = "Sifat Goat Bot";
const SIFAT_SOURCE_DIR = path.resolve(process.env.SIFAT_SOURCE_DIR || "/opt/sifat-source");
const SIFAT_NODE_BINARY = path.resolve(process.env.SIFAT_NODE_BINARY || "/opt/node20/node");
let panelShuttingDown = false;


function sessionPaths(id) {
  const suffix = id === "1" ? "" : id;
  return {
    appState: path.join(DATA_DIR, `appState${suffix}.json`),
    status: path.join(DATA_DIR, `bot-status${suffix}.json`),
    stats: path.join(DATA_DIR, `jibril-stats${suffix}.json`),
    data: path.join(DATA_DIR, `data${suffix}.json`),
    account: path.join(DATA_DIR, `account${id}.txt`)
  };
}

function readJson(file, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file, value) {
  const temp = `${file}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}

function migratePanelConfig() {
  const config = readJson(CONFIG_FILE, {});
  let changed = false;
  const retired = ["BOT_NICK", "DEV_NICK", "NICK_GUARD_ENABLED", "DEV_NICK_GUARD_ENABLED", "nicknameProtections", "appstateAutoRenew", "autoReplyMessages", "autoReplyEnabled"];
  for (const key of retired) {
    if (Object.prototype.hasOwnProperty.call(config, key)) { delete config[key]; changed = true; }
  }
  if (config.BOT_NAME !== SIFAT_BRAND) { config.BOT_NAME = SIFAT_BRAND; changed = true; }
  if (config.DEV_NAME !== SIFAT_BRAND) { config.DEV_NAME = SIFAT_BRAND; changed = true; }
  if (config.SESSIONS && typeof config.SESSIONS === "object" && !Array.isArray(config.SESSIONS)) {
    for (const session of Object.values(config.SESSIONS)) {
      if (!session || typeof session !== "object" || Array.isArray(session)) continue;
      for (const key of retired) {
        if (Object.prototype.hasOwnProperty.call(session, key)) { delete session[key]; changed = true; }
      }
      if (session.BOT_NAME !== SIFAT_BRAND) { session.BOT_NAME = SIFAT_BRAND; changed = true; }
      if (session.DEV_NAME !== SIFAT_BRAND) { session.DEV_NAME = SIFAT_BRAND; changed = true; }
    }
  }
  if (changed) writeJsonAtomic(CONFIG_FILE, config);
}

migratePanelConfig();

function safeId(value) {
  const id = String(value || "");
  return SESSION_IDS.includes(id) ? id : null;
}

function pushLog(id, stream, value) {
  const lines = output.get(id);
  const text = String(value)
    .replace(/\u001b\[[0-9;]*m/g, "")
    .replace(/\b(EAA[A-Za-z0-9_-]{20,})\b/g, "[TOKEN REDACTED]")
    .replace(/\b(c_user|xs|fr|datr|sb|wd)=([^;\s]+)/gi, "$1=[REDACTED]")
    .replace(/(password|passwd|access[_ -]?token|cookie|appstate|session[_ -]?token)(\s*[:=]\s*)[^\s,;]+/gi, "$1$2[REDACTED]")
    .trimEnd();
  for (const line of text.split(/\r?\n/)) {
    if (!line) continue;
    lines.push({ time: new Date().toISOString(), stream, text: line.slice(0, 1200) });
    // Keep Railway's log rate bounded; retain full recent lines in the panel buffer.
    const now = Date.now();
    let forward = logForwardState.get(id);
    if (!forward) { forward = { lastAt: 0, dropped: 0 }; logForwardState.set(id, forward); }
    if (now - forward.lastAt >= 250) {
      if (forward.dropped) console.warn(`[S${id}] suppressed ${forward.dropped} rapid log line(s)`);
      forward.lastAt = now;
      forward.dropped = 0;
      const logger = stream === "stderr" || stream === "error" ? console.warn : console.log;
      logger(`[S${id}:${stream}] ${line.slice(0, 600)}`);
    } else {
      forward.dropped++;
    }
  }
  if (lines.length > 500) lines.splice(0, lines.length - 500);
}

function appendStream(id, stream, readable) {
  let pending = "";
  readable.setEncoding("utf8");
  readable.on("data", chunk => {
    pending += chunk;
    const parts = pending.split(/\r?\n/);
    pending = parts.pop() || "";
    for (const line of parts) pushLog(id, stream, line);
    if (pending.length > 5000) {
      pushLog(id, stream, pending.slice(0, 5000));
      pending = "";
    }
  });
  readable.on("end", () => {
    if (pending) pushLog(id, stream, pending);
  });
}

function validateAppState(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("ضع محتوى ملف appState أولاً.");
  }
  if (Buffer.byteLength(raw, "utf8") > 1024 * 1024) {
    throw new Error("حجم ملف الجلسة أكبر من 1 ميغابايت.");
  }
  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("محتوى appState ليس JSON صالحاً.");
  }
  const validArray = Array.isArray(parsed) && parsed.length > 0;
  const validObject = parsed && typeof parsed === "object" && !Array.isArray(parsed) && Object.keys(parsed).length > 0;
  if (!validArray && !validObject) {
    throw new Error("ملف appState فارغ أو بصيغة غير مدعومة.");
  }
  return parsed;
}

function importEnvironmentAppStates() {
  for (const [id, key] of [["1", "FACEBOOK_APPSTATE"], ["2", "FACEBOOK_APPSTATE_2"]]) {
    const raw = process.env[key];
    if (!raw || !String(raw).trim()) continue;
    const target = sessionPaths(id).appState;
    if (fs.existsSync(target)) continue;
    const parsed = validateAppState(String(raw));
    writeJsonAtomic(target, parsed);
    console.log(`[PANEL] تم استيراد AppState للجلسة ${id} من متغير البيئة.`);
  }
}

importEnvironmentAppStates();

function readStats(id) {
  const stats = readJson(sessionPaths(id).stats, {});
  const totals = stats && typeof stats.totals === "object" ? stats.totals : {};
  return {
    messages: Number(totals.messages) || 0,
    commands: Number(totals.commands) || 0,
    groups: Object.keys(stats.groups || {}).length,
    users: Object.keys(stats.users || {}).length
  };
}

function getStatus(id) {
  const child = processes.get(id);
  const paths = sessionPaths(id);
  const diskStatus = readJson(paths.status, {});
  const isRunning = Boolean(child && child.exitCode === null && child.signalCode === null);
  const startedAt = isRunning ? child.startedAt : null;
  const stats = readStats(id);
  return {
    id,
    running: isRunning,
    stopping: Boolean(isRunning && child.killed),
    pid: isRunning ? child.pid : null,
    botId: isRunning ? String(diskStatus.botId || "") : "",
    startedAt,
    uptimeSeconds: isRunning ? Math.max(0, Math.floor((Date.now() - child.startedMs) / 1000)) : 0,
    appStateExists: fs.existsSync(paths.appState),
    prefix: (() => { const runtimeConfig = readJson(path.join(DATA_DIR, "sifat-sessions", id, "config.json"), readJson(path.join(SIFAT_SOURCE_DIR, "config.json"), {})); const value = String(runtimeConfig.prefix || "-"); return value.length <= 5 && value.length > 0 && !/\s/.test(value) ? value : "-"; })(),
    stats,
    recentLogs: (output.get(id) || []).slice(-4)
  };
}

function readDiskUsage(target) {
  try {
    const stat = fs.statfsSync(target);
    const totalBytes = Number(stat.blocks) * Number(stat.bsize);
    const freeBytes = Number(stat.bavail) * Number(stat.bsize);
    const usedBytes = Math.max(0, totalBytes - freeBytes);
    const totalInodes = Number(stat.files);
    const freeInodes = Number(stat.ffree);
    const usedInodes = Math.max(0, totalInodes - freeInodes);
    return {
      totalBytes,
      usedBytes,
      freeBytes,
      usedPercent: totalBytes > 0 ? Number((usedBytes / totalBytes * 100).toFixed(1)) : null,
      totalInodes,
      freeInodes,
      usedInodesPercent: totalInodes > 0 ? Number((usedInodes / totalInodes * 100).toFixed(1)) : null
    };
  } catch (error) {
    return { error: error?.message || String(error) };
  }
}

function buildPanelStatus(online = true) {
  const now = Date.now();
  const uptimeSeconds = Math.max(0, Math.floor((now - PANEL_STARTED_AT) / 1000));
  const memoryMb = Math.round(process.memoryUsage().rss / 1024 / 1024);
  const cpuList = os.cpus() || [];
  const cpuModel = cpuList[0]?.model || "غير معروف";
  const logicalCores = Math.max(1, cpuList.length || Number(os.availableParallelism?.()) || 1);
  const systemUptimeSeconds = Math.max(0, Math.floor(os.uptime()));
  const savedConfig = readJson(path.join(DATA_DIR, "config.json"), {});
  const protectionLayers = [
    { id: "public-panel", name: "اللوحة بلا كلمة مرور؛ كل من يملك الرابط يستطيع التحكم (تحذير)", enabled: false },
    { id: "security-headers", name: "رؤوس حماية HTTP للواجهة وواجهات API", enabled: true },
    { id: "csp", name: "سياسة أمان محتوى تمنع السكربتات الخارجية", enabled: true },
    { id: "origin-check", name: "التحقق من مصدر الطلب قبل عمليات التعديل", enabled: true },
    { id: "write-rate-limit", name: "حد 30 طلب تعديل في الدقيقة لكل عنوان", enabled: true },
    { id: "body-limit", name: "حد حجم طلبات JSON إلى 2 ميغابايت", enabled: MAX_BODY_BYTES === 2 * 1024 * 1024 },
    { id: "content-type", name: "رفض أجسام الطلبات غير JSON", enabled: true },
    { id: "path-guard", name: "منع الخروج من مجلد ملفات الواجهة", enabled: true },
    { id: "appstate-validation", name: "التحقق من صيغة AppState قبل الحفظ", enabled: true },
    { id: "appstate-size", name: "حد AppState بميغابايت واحد", enabled: true },
    { id: "atomic-write", name: "حفظ ملفات الجلسات والإعدادات بطريقة ذرية", enabled: true },
    { id: "private-files", name: "صلاحيات خاصة لملفات الدخول والبيانات", enabled: true },
    { id: "session-isolation", name: "مجلد وملف دخول وقاعدة بيانات مستقل لكل جلسة Sifat", enabled: true },
    { id: "pinned-source", name: "تثبيت مصدر Sifat على إصدار محدد من GitHub", enabled: true },
    { id: "credential-scrub", name: "تنظيف بيانات الدخول ومفاتيح المطور الأصلي أثناء البناء", enabled: true },
    { id: "developer-allowlist", name: "تعيين معرّفات المطورين في قائمة adminBot الأصلية", enabled: SESSION_IDS.every(id => getSessionConfig(id).developerIds.length > 0) },
    { id: "native-command-control", name: "عرض أوامر Sifat الأصلية وإدارة تعطيلها من اللوحة", enabled: true },
    { id: "messenger-panel-bridge", name: "ربط قائمة المحادثات والإرسال من داخل اللوحة", enabled: SESSION_IDS.some(id => getStatus(id).running && readJson(path.join(DATA_DIR, `messenger-state-${id}.json`), {}).connected === true) },
    { id: "runtime-version", name: "لوحة Node.js 24 وتشغيل Sifat بمعزل عبر Node.js 20", enabled: Number(process.versions.node.split(".")[0]) >= 24 }
  ];
  return {
    service: "sifat-goat-panel",
    online: online === true,
    accessMode: "public-no-password",
    pid: process.pid,
    startedAt: new Date(PANEL_STARTED_AT).toISOString(),
    timestamp: now,
    uptimeSeconds,
    system: {
      node: process.version,
      platform: `${os.type()} ${os.release()}`,
      architecture: os.arch(),
      cpuModel,
      logicalCores,
      loadAverage: os.loadavg().map(value => Number(value.toFixed(2))),
      memoryMb,
      heapUsedMb: Math.round(process.memoryUsage().heapUsed / 1024 / 1024),
      heapTotalMb: Math.round(process.memoryUsage().heapTotal / 1024 / 1024),
      externalMemoryMb: Math.round(process.memoryUsage().external / 1024 / 1024),
      totalMemoryMb: Math.round(os.totalmem() / 1024 / 1024),
      freeMemoryMb: Math.round(os.freemem() / 1024 / 1024),
      memoryPercent: Number(((1 - os.freemem() / os.totalmem()) * 100).toFixed(1)),
      disk: { data: readDiskUsage(DATA_DIR), root: readDiskUsage("/"), tmp: readDiskUsage("/tmp"), source: readDiskUsage(SIFAT_SOURCE_DIR), shm: readDiskUsage("/dev/shm") },
      processUptimeSeconds: Math.floor(process.uptime()),
      systemUptimeSeconds,
      protectionLayers
    },
    sessions: SESSION_IDS.map(id => {
      const status = getStatus(id);
      return {
        id: status.id,
        running: status.running,
        stopping: status.stopping,
        uptimeSeconds: status.uptimeSeconds,
        startedAt: status.startedAt,
        botId: status.botId,
        appStateExists: status.appStateExists,
        prefix: status.prefix,
        stats: status.stats
      };
    })
  };
}

let lastPanelStatusWriteError = { message: "", at: 0 };

function persistPanelStatus(online = true) {
  const status = buildPanelStatus(online);
  try {
    writeJsonAtomic(PANEL_STATUS_FILE, status);
    lastPanelStatusWriteError = { message: "", at: 0 };
  } catch (error) {
    const message = error?.message || String(error);
    if (message !== lastPanelStatusWriteError.message || Date.now() - lastPanelStatusWriteError.at >= 300000) {
      console.error("[PANEL STATUS]", message);
      lastPanelStatusWriteError = { message, at: Date.now() };
    }
  }
  return status;
}

function getSessionConfig(id) {
  const config = readJson(path.join(DATA_DIR, "config.json"), {});
  const session = config.SESSIONS && config.SESSIONS[id] && typeof config.SESSIONS[id] === "object" ? config.SESSIONS[id] : {};
  const baseIds = Array.isArray(config.DEV_IDS) && config.DEV_IDS.length ? config.DEV_IDS : [config.DEV_ID].filter(Boolean);
  const ids = Array.isArray(session.DEV_IDS) ? session.DEV_IDS : (session.DEV_ID ? [session.DEV_ID] : (id === "1" ? baseIds : []));
  return {
    botName: SIFAT_BRAND,
    developerName: SIFAT_BRAND,
    developerIds: [...new Set(ids.map(String).filter(value => /^[0-9]{5,25}$/.test(value)))],
    botNicknameGuardEnabled: false,
    botNickname: SIFAT_BRAND,
    botNicknameGroupGapMs: 0
  };
}

function saveSessionConfig(id, body) {
  const configFile = path.join(DATA_DIR, "config.json");
  const config = readJson(configFile, {});
  if (!config.SESSIONS || typeof config.SESSIONS !== "object" || Array.isArray(config.SESSIONS)) config.SESSIONS = {};
  const current = config.SESSIONS[id] && typeof config.SESSIONS[id] === "object" ? config.SESSIONS[id] : {};
  const rawIds = Array.isArray(body.developerIds) ? body.developerIds : String(body.developerIds || "").split(/[\s,;]+/);
  const developerIds = [...new Set(rawIds.map(value => String(value).trim()).filter(Boolean))];
  if (developerIds.some(value => !/^[0-9]{5,25}$/.test(value))) throw new Error("كل معرّفات المطورين يجب أن تكون أرقاماً من 5 إلى 25 رقماً.");
  if (developerIds.length > 10) throw new Error("الحد الأقصى 10 معرّفات للمطورين لكل جلسة.");
  Object.assign(current, { BOT_NAME: SIFAT_BRAND, DEV_NAME: SIFAT_BRAND, DEV_IDS: developerIds, DEV_ID: developerIds[0] || "" });
  config.SESSIONS[id] = current;
  writeJsonAtomic(configFile, config);
  applySifatSessionConfig(id);
  return getSessionConfig(id);
}

// فواصل أمان بين عمليات تسجيل الدخول من نفس العنوان: تكرار الدخول السريع (إعادة تشغيل متتالية أو
// جلستان تبدآن معاً) من أسباب تقييد إنشاء الجلسات في فيسبوك.
const SESSION_RESTART_COOLDOWN_MS = Math.max(0, Number(process.env.SESSION_RESTART_COOLDOWN_MS ?? 300000) || 0);
const SESSION_START_GAP_MS = Math.max(0, Number(process.env.SESSION_START_GAP_MS ?? 90000) || 0);
const lastStartAt = new Map();

function ensureSifatSessionDirectory(id) {
  if (!fs.existsSync(path.join(SIFAT_SOURCE_DIR, "Goat.js"))) throw new Error("مصدر Sifat Goat Bot غير موجود داخل صورة التشغيل.");
  const runtimeDir = path.join(DATA_DIR, "sifat-sessions", id);
  fs.mkdirSync(runtimeDir, { recursive: true, mode: 0o700 });

  // Refresh the program files when the pinned source changes, while preserving
  // per-session login, settings, command toggles and SQLite database.
  const sourceVersion = process.env.SIFAT_SOURCE_COMMIT || "1b8c799814424cd2b6fdfb8416a1273565a89216";
  const markerPath = path.join(runtimeDir, ".sifat-source-commit");
  const installedVersion = fs.existsSync(markerPath) ? fs.readFileSync(markerPath, "utf8").trim() : "";
  if (installedVersion !== sourceVersion || !fs.existsSync(path.join(runtimeDir, "Goat.js"))) {
    fs.cpSync(SIFAT_SOURCE_DIR, runtimeDir, {
      recursive: true,
      force: true,
      filter(sourcePath) {
        const relative = path.relative(SIFAT_SOURCE_DIR, sourcePath).split(path.sep).join("/");
        if (!relative) return true;
        if (relative === "node_modules" || relative.startsWith("node_modules/")) return false;
        if (relative === ".git" || relative.startsWith(".git/")) return false;
        if (/^account(?:\.dev)?\.txt$/i.test(relative) || /^fb_dtsg_data\.json$/i.test(relative)) return false;
        if (relative === "config.json" || relative === "configCommands.json") return false;
        if (relative === "config.dev.json" || relative === "configCommands.dev.json") return false;
        if (relative === "database/data" || relative.startsWith("database/data/")) return false;
        return true;
      }
    });
    for (const stale of ["account.dev.txt", "fb_dtsg_data.json", "config.dev.json", "configCommands.dev.json"]) {
      try { fs.rmSync(path.join(runtimeDir, stale), { force: true }); } catch {}
    }
    fs.writeFileSync(markerPath, sourceVersion + "\n", { mode: 0o600 });
  }

  fs.mkdirSync(path.join(runtimeDir, "database", "data"), { recursive: true, mode: 0o700 });
  const modulesPath = path.join(runtimeDir, "node_modules");
  if (!fs.existsSync(modulesPath)) fs.symlinkSync(path.join(SIFAT_SOURCE_DIR, "node_modules"), modulesPath, "dir");
  for (const file of ["config.json", "configCommands.json"]) {
    const target = path.join(runtimeDir, file);
    if (!fs.existsSync(target)) fs.copyFileSync(path.join(SIFAT_SOURCE_DIR, file), target);
    try { fs.chmodSync(target, 0o600); } catch {}
  }
  return runtimeDir;
}

function applySifatSessionConfig(id) {
  const runtimeDir = ensureSifatSessionDirectory(id);
  const configFile = path.join(runtimeDir, "config.json");
  const config = readJson(configFile, {});
  const developerIds = getSessionConfig(id).developerIds;
  config.nickNameBot = SIFAT_BRAND;
  config.autoSetNickname = false;
  config.adminBot = developerIds;
  config.DEV = developerIds;
  config.GOD = [];
  config.adminOnly = { ...(config.adminOnly || {}), ignoreCommand: Array.isArray(config.adminOnly?.ignoreCommand) ? config.adminOnly.ignoreCommand : [] };
  config.security = { ...(config.security || {}), enableOwnerLock: developerIds.length > 0, ownerUID: developerIds[0] || "", ownerIndex: 0 };
  config.facebookAccount = { ...(config.facebookAccount || {}), email: "", password: "", "2FASecret": "", i_user: "", proxy: null, intervalGetNewCookie: null };
  config.credentials = {
    gmailAccount: {
      email: process.env.SIFAT_GMAIL_ACCOUNT_EMAIL || "",
      clientId: process.env.SIFAT_GMAIL_CLIENT_ID || "",
      clientSecret: process.env.SIFAT_GMAIL_CLIENT_SECRET || "",
      refreshToken: process.env.SIFAT_GMAIL_REFRESH_TOKEN || "",
      apiKey: process.env.SIFAT_GOOGLE_API_KEY || ""
    },
    gRecaptcha: { siteKey: "", secretKey: "" }
  };
  config.dashBoard = { ...(config.dashBoard || {}), enable: false };
  config.serverUptime = { ...(config.serverUptime || {}), enable: false };
  config.autoUptime = { ...(config.autoUptime || {}), enable: false };
  config.autoRefreshFbstate = false;
  config.autoReloginWhenChangeAccount = false;
  config.authorName = SIFAT_BRAND;
  config.authorEmail = "";
  config.authorFB = "";
  writeJsonAtomic(configFile, config);

  const commandsFile = path.join(runtimeDir, "configCommands.json");
  const commandConfig = readJson(commandsFile, {});
  commandConfig.envGlobal = {
    ...(commandConfig.envGlobal || {}),
    weatherApiKey: process.env.SIFAT_WEATHER_API_KEY || "",
    goatbotApikey: process.env.GOATBOT_API_KEY || ""
  };
  if (!Array.isArray(commandConfig.commandUnload)) commandConfig.commandUnload = [];
  if (!Array.isArray(commandConfig.commandEventUnload)) commandConfig.commandEventUnload = [];
  writeJsonAtomic(commandsFile, commandConfig);
  return runtimeDir;
}

function launchSifatProcess(id, runtimeDir) {
  if (!fs.existsSync(SIFAT_NODE_BINARY)) throw new Error("مشغل Node.js الخاص بـ Sifat غير مثبت في صورة التشغيل.");
  const account = path.join(runtimeDir, "account.txt");
  if (!fs.existsSync(account)) throw new Error("ملف تسجيل الدخول للجلسة غير موجود.");
  const childEnv = { ...process.env, NODE_ENV: "panel", SIFAT_SESSION_ID: id };
  // The isolated session runs from /data, while production dependencies are installed
  // with the pinned Sifat source under /opt/sifat-source/node_modules.
  childEnv.NODE_PATH = [SIFAT_SOURCE_DIR, path.join(SIFAT_SOURCE_DIR, "node_modules"), process.env.NODE_PATH || ""]
    .filter(Boolean).join(path.delimiter);
  // Persist Nexus-FCA cookie refreshes directly to the panel-managed, per-session
  // AppState file on the Railway volume (never to an implicit cwd/cache path).
  childEnv.NEXUS_APPSTATE_PATH = sessionPaths(id).appState;
  delete childEnv.FACEBOOK_APPSTATE;
  delete childEnv.FACEBOOK_APPSTATE_2;
  delete childEnv.JIBRIL_ACCOUNT_FILE;
  const child = spawn(SIFAT_NODE_BINARY, [path.join(runtimeDir, "Goat.js")], {
    cwd: runtimeDir, env: childEnv, stdio: ["ignore", "pipe", "pipe"], windowsHide: true
  });
  child.startedMs = Date.now();
  child.startedAt = new Date(child.startedMs).toISOString();
  processes.set(id, child);
  pushLog(id, "panel", `تم تشغيل Sifat Goat Bot للجلسة ${id} (PID ${child.pid || "..."}).`);
  appendStream(id, "stdout", child.stdout);
  appendStream(id, "stderr", child.stderr);
  child.on("error", error => pushLog(id, "error", `تعذر تشغيل عملية Sifat: ${error.message}`));
  child.on("exit", (code, signal) => {
    pushLog(id, "panel", `توقفت جلسة Sifat. code=${code ?? "null"}, signal=${signal || "-"}`);
    if (processes.get(id) === child) processes.delete(id);
    if (code === 2 && !panelShuttingDown) {
      const timer = setTimeout(() => {
        if (panelShuttingDown || processes.has(id)) return;
        try { launchSifatProcess(id, applySifatSessionConfig(id)); }
        catch (error) { pushLog(id, "error", `تعذرت إعادة تشغيل Sifat تلقائياً: ${error.message}`); }
      }, 1000);
      timer.unref?.();
    }
  });
  return getStatus(id);
}

function startSession(id, options = {}) {
  const now = Date.now();
  const force = options.force === true;
  const sinceSame = now - (lastStartAt.get(id) || 0);
  if (!force && lastStartAt.has(id) && sinceSame < SESSION_RESTART_COOLDOWN_MS) {
    throw new Error(`انتظر ${Math.ceil((SESSION_RESTART_COOLDOWN_MS - sinceSame) / 1000)} ثانية قبل تشغيل الجلسة ${id} مرة أخرى؛ تكرار تسجيل الدخول السريع قد يقيّد الحساب.`);
  }
  const lastAny = Math.max(0, ...[...lastStartAt.values()]);
  if (!force && lastAny && now - lastAny < SESSION_START_GAP_MS) {
    throw new Error(`انتظر ${Math.ceil((SESSION_START_GAP_MS - (now - lastAny)) / 1000)} ثانية بين تشغيل جلسة وأخرى.`);
  }
  const current = processes.get(id);
  if (current && current.exitCode === null && current.signalCode === null) throw new Error(`الجلسة ${id} تعمل بالفعل أو يجري إيقافها.`);
  const appStatePath = sessionPaths(id).appState;
  if (!fs.existsSync(appStatePath)) throw new Error(`ملف جلسة ${id} غير موجود. ارفع appState أولاً.`);
  validateAppState(fs.readFileSync(appStatePath, "utf8"));
  const runtimeDir = applySifatSessionConfig(id);
  const account = path.join(runtimeDir, "account.txt");
  fs.copyFileSync(appStatePath, account);
  try { fs.chmodSync(account, 0o600); } catch {}
  const status = launchSifatProcess(id, runtimeDir);
  lastStartAt.set(id, Date.now());
  return status;
}

function stopSession(id) {
  const child = processes.get(id);
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    throw new Error(`الجلسة ${id} متوقفة بالفعل.`);
  }
  if (child.killed) return { stopping: true, id, alreadyStopping: true };
  child.kill("SIGTERM");
  pushLog(id, "panel", `تم إرسال أمر إيقاف للجلسة ${id}.`);
  const killer = setTimeout(() => {
    if (processes.get(id) === child && child.exitCode === null) {
      child.kill("SIGKILL");
      pushLog(id, "panel", `تم إنهاء الجلسة ${id} بالقوة بعد انتهاء المهلة.`);
    }
  }, 8000);
  killer.unref();
  return { stopping: true, id };
}

function sendJson(res, status, value, headers = {}) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "same-origin",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "X-Permitted-Cross-Domain-Policies": "none",
    "Cross-Origin-Resource-Policy": "same-origin",
    ...headers
  });
  res.end(body);
}

function readBody(req) {
  const contentType = String(req.headers["content-type"] || "").toLowerCase();
  if (!contentType.startsWith("application/json")) return Promise.reject(new Error("نوع محتوى الطلب يجب أن يكون application/json."));
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", chunk => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error("حجم الطلب أكبر من الحد المسموح."));
        req.destroy();
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      if (!body) return resolve({});
      try { resolve(JSON.parse(body)); }
      catch { reject(new Error("بيانات الطلب غير صالحة.")); }
    });
    req.on("error", reject);
  });
}

function checkExecutable(command, args = ["--version"]) {
  return new Promise(resolve => {
    let child;
    let output = "";
    let settled = false;
    const finish = value => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try { child?.kill("SIGKILL"); } catch {}
      finish({ installed: false, version: "انتهت مهلة الفحص" });
    }, 4000);
    try {
      child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      child.stdout.on("data", chunk => { if (output.length < 300) output += chunk.toString(); });
      child.stderr.on("data", chunk => { if (output.length < 300) output += chunk.toString(); });
      child.once("error", () => finish({ installed: false, version: "غير مثبت" }));
      child.once("close", code => finish({ installed: code === 0, version: code === 0 ? output.trim().split(/\r?\n/)[0].slice(0, 100) : "غير جاهز" }));
    } catch {
      finish({ installed: false, version: "غير مثبت" });
    }
  });
}

function serveStatic(req, res, pathname) {
  const requested = pathname === "/" ? "/index.html" : pathname;
  const file = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (!file.startsWith(PUBLIC_DIR + path.sep) && file !== path.join(PUBLIC_DIR, "index.html")) {
    res.writeHead(403); res.end("Forbidden"); return;
  }
  fs.readFile(file, (error, content) => {
    if (error) { res.writeHead(404); res.end("Not found"); return; }
    const ext = path.extname(file).toLowerCase();
    const types = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
    res.writeHead(200, {
      "Content-Type": types[ext] || "application/octet-stream",
      "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=300",
      "X-Content-Type-Options": "nosniff",
      "X-Frame-Options": "DENY",
      "Referrer-Policy": "same-origin",
      "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
      "X-Permitted-Cross-Domain-Policies": "none",
      "Cross-Origin-Resource-Policy": "same-origin",
      "Cross-Origin-Opener-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; script-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'self'; frame-ancestors 'none'"
    });
    res.end(content);
  });
}

function isSameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const parsed = new URL(origin);
    const requestHost = String(req.headers.host || "").toLowerCase();
    return Boolean(requestHost) && parsed.host.toLowerCase() === requestHost && ["http:", "https:"].includes(parsed.protocol);
  } catch { return false; }
}


const writeRateBuckets = new Map();
function allowWriteRequest(req) {
  const key = String(req.socket?.remoteAddress || "unknown").slice(0, 100);
  const now = Date.now();
  const bucket = writeRateBuckets.get(key) || { start: now, count: 0 };
  if (now - bucket.start >= 60000) { bucket.start = now; bucket.count = 0; }
  bucket.count++;
  writeRateBuckets.set(key, bucket);
  if (writeRateBuckets.size > 2000) {
    for (const [ip, item] of writeRateBuckets) if (now - item.start > 120000) writeRateBuckets.delete(ip);
  }
  return bucket.count <= 30;
}

async function handle(req, res) {
  const url = new URL(req.url, "http://localhost");
  const pathname = decodeURIComponent(url.pathname);
  if (pathname === "/health") return sendJson(res, 200, { ok: true, service: "sifat-goat-panel", uptimeSeconds: Math.floor(process.uptime()) });
  if (!pathname.startsWith("/api/")) return serveStatic(req, res, pathname);

  // تقليل مخاطر CSRF: كل تعديل يتطلب Origin مطابقاً للمضيف الحالي.
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && (!req.headers.origin || !isSameOrigin(req))) {
    return sendJson(res, 403, { error: "مصدر الطلب غير مسموح." });
  }
  if (["POST", "PUT", "PATCH", "DELETE"].includes(req.method) && !allowWriteRequest(req)) {
    return sendJson(res, 429, { error: "طلبات التعديل كثيرة. انتظر دقيقة ثم حاول مجدداً." });
  }

  if (pathname === "/api/status" && req.method === "GET") {
    const panel = buildPanelStatus(true);
    const sessions = SESSION_IDS.map(getStatus);
    const totals = sessions.reduce((acc, item) => ({
      messages: acc.messages + item.stats.messages,
      commands: acc.commands + item.stats.commands
    }), { messages: 0, commands: 0 });
    return sendJson(res, 200, { sessions, totals, system: panel.system, panel });
  }

  if (pathname === "/api/music/status" && req.method === "GET") {
    const ytdlp = await checkExecutable(process.env.YTDLP_PATH || "yt-dlp");
    const ffmpeg = await checkExecutable("ffmpeg", ["-version"]);
    let searchLibrary = { installed: false, version: "غير متاح" };
    try {
      require.resolve("axios", { paths: [ROOT] });
      searchLibrary = { installed: true, version: "بحث YouTube المدمج (axios)" };
    } catch {}
    return sendJson(res, 200, {
      searchLibrary,
      ytdlp,
      ffmpeg,
      ready: searchLibrary.installed && ytdlp.installed && ffmpeg.installed
    });
  }

  const sessionMatch = pathname.match(/^\/api\/sessions\/([12])(?:\/(start|stop|restart|appstate|config|logs))?$/);
  if (sessionMatch) {
    const id = safeId(sessionMatch[1]);
    const action = sessionMatch[2] || "";
    if (!action && req.method === "GET") return sendJson(res, 200, getStatus(id));
    if (action === "config" && req.method === "GET") return sendJson(res, 200, getSessionConfig(id));
    if (action === "logs" && req.method === "GET") {
      const count = Math.min(250, Math.max(1, Number(url.searchParams.get("limit")) || 120));
      return sendJson(res, 200, { logs: output.get(id).slice(-count) });
    }
    if (action === "start" && req.method === "POST") {
      const status = startSession(id);
      return sendJson(res, 200, { ok: true, status });
    }
    if (action === "stop" && req.method === "POST") {
      return sendJson(res, 200, { ok: true, ...stopSession(id) });
    }
    if (action === "restart" && req.method === "POST") {
      const child = processes.get(id);
      if (child && child.exitCode === null && child.signalCode === null) {
        if (!child.killed) child.kill("SIGTERM");
        const waitForExit = timeoutMs => new Promise(resolve => {
          if (child.exitCode !== null || child.signalCode !== null) return resolve(true);
          const timer = setTimeout(() => resolve(false), timeoutMs);
          child.once("exit", () => { clearTimeout(timer); resolve(true); });
        });
        let exited = await waitForExit(5000);
        if (!exited) {
          child.kill("SIGKILL");
          exited = await waitForExit(2000);
        }
        if (!exited) throw new Error(`تعذر إيقاف الجلسة ${id} لإعادة تشغيلها بأمان.`);
      }
      if (processes.get(id) === child) processes.delete(id);
      const status = startSession(id, { force: true });
      return sendJson(res, 200, { ok: true, status });
    }
    if (action === "appstate" && req.method === "POST") {
      if (getStatus(id).running) return sendJson(res, 409, { error: "أوقف الجلسة قبل استبدال ملف تسجيل الدخول." });
      const body = await readBody(req);
      const raw = String(body.appState || "");
      validateAppState(raw);
      const target = sessionPaths(id).appState;
      const temp = `${target}.${process.pid}.tmp`;
      fs.writeFileSync(temp, raw.trim() + "\n", { mode: 0o600 });
      fs.renameSync(temp, target);
      try { fs.chmodSync(target, 0o600); } catch {}
      pushLog(id, "panel", "تم حفظ ملف appState الجديد بأمان.");
      return sendJson(res, 200, { ok: true, status: getStatus(id) });
    }
    if (action === "config" && req.method === "POST") {
      const body = await readBody(req);
      const config = saveSessionConfig(id, body);
      pushLog(id, "panel", "تم حفظ إعدادات الجلسة.");
      return sendJson(res, 200, { ok: true, config });
    }
  }


  const commandControlMatch = pathname.match(new RegExp("^/api/commands/([12])$"));
  if (commandControlMatch) {
    const id = commandControlMatch[1];
    const runtimeDir = ensureSifatSessionDirectory(id);
    const commandsDir = path.join(runtimeDir, "scripts", "cmds");
    const configFile = path.join(runtimeDir, "configCommands.json");
    const getCommandFiles = () => fs.readdirSync(commandsDir)
      .filter(file => file.endsWith(".js") && !file.endsWith("eg.js") && !file.endsWith(".dev.js"))
      .map(file => {
        const source = fs.readFileSync(path.join(commandsDir, file), "utf8");
        const name = source.match(/\bname\s*:\s*["']([^"']+)["']/)?.[1] || file.slice(0, -3);
        const category = source.match(/\bcategory\s*:\s*["']([^"']+)["']/)?.[1] || "other";
        return { file, name, category };
      }).sort((a, b) => a.name.localeCompare(b.name));
    if (req.method === "GET") {
      const config = readJson(configFile, {});
      return sendJson(res, 200, { commands: getCommandFiles(), disabled: Array.isArray(config.commandUnload) ? config.commandUnload : [] });
    }
    if (req.method === "POST") {
      const body = await readBody(req);
      if (!Array.isArray(body.disabled)) return sendJson(res, 400, { error: "قائمة الأوامر المعطلة غير صالحة." });
      const allowed = new Set(getCommandFiles().map(item => item.file));
      const disabled = [...new Set(body.disabled.map(String).filter(file => allowed.has(file)))];
      const config = readJson(configFile, {});
      config.commandUnload = disabled;
      writeJsonAtomic(configFile, config);
      pushLog(id, "panel", "تم تحديث قائمة أوامر Sifat. يلزم إعادة تشغيل الجلسة لتطبيق التغييرات.");
      return sendJson(res, 200, { ok: true, disabled, restartRequired: true });
    }
  }

  const messengerManagedMatch = pathname.match(/^\/api\/messenger\/([12])\/managed$/);
  if (messengerManagedMatch && req.method === "POST") {
    const id = messengerManagedMatch[1], body = await readBody(req), threadID = String(body.threadID || "");
    if (!/^\d{5,30}$/.test(threadID)) return sendJson(res, 400, { error: "معرّف المحادثة غير صالح." });
    const stateFile = path.join(DATA_DIR, `messenger-state-${id}.json`);
    const state = readJson(stateFile, { threads: [], requests: [], history: {}, managedThreads: [] });
    const managed = new Set(Array.isArray(state.managedThreads) ? state.managedThreads.map(String) : []);
    if (body.enabled === true) managed.add(threadID); else managed.delete(threadID);
    state.managedThreads = [...managed].slice(-500); writeJsonAtomic(stateFile, state);
    return sendJson(res, 200, { ok: true, enabled: managed.has(threadID), managedThreads: state.managedThreads });
  }
  const messengerCommandMatch = pathname.match(/^\/api\/messenger\/([12])\/command$/);
  if (messengerCommandMatch && req.method === "POST") {
    const id = messengerCommandMatch[1], body = await readBody(req), threadID = String(body.threadID || ""), commandText = String(body.command || "").trim();
    if (!/^\d{5,30}$/.test(threadID)) return sendJson(res, 400, { error: "معرّف المحادثة غير صالح." });
    if (!commandText || commandText.length > 1200) return sendJson(res, 400, { error: "اكتب أمراً من 1 إلى 1200 حرف." });
    const state = readJson(path.join(DATA_DIR, `messenger-state-${id}.json`), {});
    if (!(Array.isArray(state.managedThreads) ? state.managedThreads : []).map(String).includes(threadID)) return sendJson(res, 403, { error: "فعّل أوامر Sifat Goat Bot لهذه المحادثة من قسم الإدارة أولاً." });
    const queueFile = path.join(DATA_DIR, `messenger-queue-${id}.json`), queue = readJson(queueFile, []);
    queue.push({ id: crypto.randomUUID(), action: "command", threadID, command: commandText, createdAt: Date.now() });
    writeJsonAtomic(queueFile, queue.slice(-30)); return sendJson(res, 202, { ok: true, queued: true });
  }
  const messengerMatch = pathname.match(/^\/api\/messenger\/([12])\/(threads|groups|private|requests|history|send|scan|request)$/);
  if (messengerMatch) {
    const id = messengerMatch[1], action = messengerMatch[2];
    const stateFile = path.join(DATA_DIR, `messenger-state-${id}.json`), queueFile = path.join(DATA_DIR, `messenger-queue-${id}.json`);
    const state = readJson(stateFile, { threads: [], groups: [], privateThreads: [], requests: [], history: {}, updatedAt: null, connected: false });
    if (req.method === "GET" && ["threads","groups","private","requests"].includes(action)) {
      const items = action === "requests" ? state.requests : action === "groups" ? state.groups : action === "private" ? state.privateThreads : state.threads;
      const normalized = (Array.isArray(items) ? items : []).map(item => {
        const threadID = String(item?.threadID || item?.threadId || item?.thread_id || item?.threadFbId || item?.otherUserFbId || item?.id || item?.threadKey?.threadFbId || item?.threadKey?.otherUserFbId || item?.threadKey?.threadID || "");
        return /^\d{5,30}$/.test(threadID) ? { ...item, id: threadID, threadID } : null;
      }).filter(Boolean);
      return sendJson(res, 200, { items: normalized, managedThreads: state.managedThreads || [], connected: state.connected, updatedAt: state.updatedAt, lastAction: state.lastAction || null });
    }
    if (req.method === "GET" && action === "scan") {
      const threadID = String(url.searchParams.get("threadID") || "");
      if (!/^\d{5,30}$/.test(threadID)) return sendJson(res, 400, { error: "معرّف المحادثة غير صالح." });
      return sendJson(res, 200, { result: state.scans?.[threadID] || null, messages: state.history?.[threadID] || [], connected: state.connected, managedThreads: state.managedThreads || [] });
    }
  }
  if (messengerMatch) {
    const id = messengerMatch[1], action = messengerMatch[2];
    const stateFile = path.join(DATA_DIR, `messenger-state-${id}.json`);
    const queueFile = path.join(DATA_DIR, `messenger-queue-${id}.json`);
    const state = readJson(stateFile, { threads: [], requests: [], history: {}, updatedAt: null, connected: false });
    if (req.method === "GET" && (action === "threads" || action === "requests")) {
      return sendJson(res, 200, { items: action === "threads" ? state.threads : state.requests, connected: state.connected, updatedAt: state.updatedAt, lastAction: state.lastAction || null });
    }
    if (req.method === "GET" && action === "history") {
      const threadID = String(url.searchParams.get("threadID") || "");
      if (!/^\d{5,30}$/.test(threadID)) return sendJson(res, 400, { error: "معرّف المحادثة غير صالح." });
      return sendJson(res, 200, { messages: state.history?.[threadID] || [], connected: state.connected });
    }
    if (req.method === "POST" && ["history", "send", "scan", "request"].includes(action)) {
      const body = await readBody(req);
      const threadID = String(body.threadID || "");
      if (!/^\d{5,30}$/.test(threadID)) return sendJson(res, 400, { error: "معرّف المحادثة غير صالح." });
      if (action === "send" && (!String(body.text || "").trim() || String(body.text).length > 5000)) return sendJson(res, 400, { error: "اكتب رسالة من 1 إلى 5000 حرف." });
      if (action === "request" && typeof body.accept !== "boolean") return sendJson(res, 400, { error: "إجراء طلب المراسلة غير صالح." });
      const queue = readJson(queueFile, []);
      queue.push({ id: crypto.randomUUID(), action, threadID, text: action === "send" ? String(body.text).trim() : "", accept: action === "request" ? body.accept : undefined, createdAt: Date.now() });
      writeJsonAtomic(queueFile, queue.slice(-30));
      return sendJson(res, 202, { ok: true, queued: true });
    }
  }

  return sendJson(res, 404, { error: "المسار غير موجود." });
}


const server = http.createServer((req, res) => {
  Promise.resolve(handle(req, res)).catch(error => {
    console.error("[PANEL]", error.message);
    if (!res.headersSent) sendJson(res, 400, { error: error.message || "حدث خطأ غير متوقع." });
    else res.end();
  });
});

server.headersTimeout = 15000;
server.requestTimeout = 30000;

server.listen(PORT, HOST, () => {
  console.log(`[PANEL] Sifat Goat Bot control panel listening on ${HOST}:${PORT}`);
  persistPanelStatus(true);
  panelStatusTimer = setInterval(() => persistPanelStatus(true), 30000);
  panelStatusTimer.unref?.();
  if (!["false", "0", "off", ""].includes(String(process.env.AUTO_START_SESSIONS || "false").toLowerCase())) {
    const requested = String(process.env.AUTO_START_SESSION_IDS || "").split(/[\s,;]+/).filter(Boolean);
    const selected = requested.length ? SESSION_IDS.filter(id => requested.includes(id)) : SESSION_IDS;
    selected.filter(id => fs.existsSync(sessionPaths(id).appState)).forEach((id, index) => {
      const run = () => {
        try { startSession(id); }
        catch (error) { pushLog(id, "panel", `تعذر التشغيل التلقائي: ${error.message}`); }
      };
      if (index === 0) run();
      else setTimeout(run, index * SESSION_START_GAP_MS + 1000).unref?.();
    });
  }
});

function shutdown() {
  panelShuttingDown = true;
  if (panelStatusTimer) clearInterval(panelStatusTimer);
  persistPanelStatus(false);
  for (const [id, child] of processes) {
    pushLog(id, "panel", "إيقاف البوت بسبب إغلاق لوحة التحكم.");
    try { child.kill("SIGTERM"); } catch {}
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 9000).unref();
}
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
