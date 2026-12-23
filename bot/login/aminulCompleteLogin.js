"use strict";

const { loginWithAccountTxt } = require("./aminulLogin.js");
const log = global.utils?.log || console;
const { errorText, classifyError, retryDelay } = require("./session-stability.js");

const createLine = content => content ? `──────── ${content} ────────` : "─".repeat(40);
const LOGIN_RETRY_BASE_MS = 30_000;
const LOGIN_RETRY_MAX_MS = 15 * 60_000;
const LISTENER_RETRY_BASE_MS = 5_000;
const LISTENER_RETRY_MAX_MS = 2 * 60_000;

let activeApi = null;
let loginPromise = null;
let listenerHandle = null;
let listenerStarted = false;
let listenerStarting = false;
let listenerRetryTimer = null;
let loginRetryTimer = null;
let loginRetryAttempt = 0;
let listenerRetryAttempt = 0;
let authBlocked = false;
let lastListenerErrorLog = 0;

function logError(area, message, error) {
  const fn = typeof log.err === "function" ? log.err : console.error;
  try { fn.call(log, area, message, errorText(error)); }
  catch { console.error(`[${area}] ${message}`, errorText(error)); }
}

function logWarn(area, message) {
  const fn = typeof log.warn === "function" ? log.warn : console.warn;
  try { fn.call(log, area, message); }
  catch { console.warn(`[${area}] ${message}`); }
}

function stopCurrentListener() {
  const handle = listenerHandle || global.GoatBot?.Listening;
  if (!handle?.stopListening) {
    listenerStarted = false;
    listenerHandle = null;
    if (global.GoatBot) global.GoatBot.Listening = null;
    return Promise.resolve();
  }

  return new Promise(resolve => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      listenerStarted = false;
      listenerStarting = false;
      listenerHandle = null;
      if (global.GoatBot) global.GoatBot.Listening = null;
      resolve();
    };
    const timeout = setTimeout(finish, 10_000);
    try {
      handle.stopListening(() => {
        clearTimeout(timeout);
        finish();
      });
    } catch {
      clearTimeout(timeout);
      finish();
    }
  });
}

function markAuthRequired(error, source) {
  if (authBlocked) return;
  authBlocked = true;
  global.statusAccountBot = "can't login";
  logError(source || "FACEBOOK AUTH", "توقفت المحاولة التلقائية لأن الجلسة تحتاج تحققاً أو تسجيل دخول جديداً. لن أكرر تسجيل الدخول تلقائياً.", error);
  // أوقف مستمع الرسائل فقط؛ لا ننفذ تسجيل خروج من حساب فيسبوك ولا نعيد المصادقة.
  void stopCurrentListener();
}

function scheduleLoginRetry(error) {
  if (loginRetryTimer || activeApi || authBlocked) return;
  const delay = retryDelay(loginRetryAttempt, LOGIN_RETRY_BASE_MS, LOGIN_RETRY_MAX_MS);
  loginRetryAttempt += 1;
  global.statusAccountBot = "reconnecting";
  logWarn("LOGIN RETRY", `تعذر الاتصال بالشبكة. ستُعاد محاولة الدخول بعد ${Math.ceil(delay / 1000)} ثانية، دون إنشاء محاولات متلاحقة.`);
  loginRetryTimer = setTimeout(() => {
    loginRetryTimer = null;
    void startBotWithAminul();
  }, delay);
}

function scheduleListenerRetry(api, error) {
  if (listenerRetryTimer || authBlocked || !api || activeApi !== api) return;
  if (classifyError(error) === "auth") {
    markAuthRequired(error, "LISTENER AUTH");
    return;
  }
  const delay = retryDelay(listenerRetryAttempt, LISTENER_RETRY_BASE_MS, LISTENER_RETRY_MAX_MS);
  listenerRetryAttempt += 1;
  global.statusAccountBot = "reconnecting";
  logWarn("LISTENER RETRY", `تعذر إنشاء مستمع الرسائل؛ ستتم إعادة المحاولة على الجلسة نفسها بعد ${Math.ceil(delay / 1000)} ثانية، دون تسجيل دخول جديد.`);
  listenerRetryTimer = setTimeout(() => {
    listenerRetryTimer = null;
    startListening(api);
  }, delay);
}

function handleListenerError(error) {
  const kind = classifyError(error);
  if (kind === "auth") {
    markAuthRequired(error, "LISTENER AUTH");
    return;
  }

  global.statusAccountBot = "reconnecting";
  const now = Date.now();
  if (now - lastListenerErrorLog > 60_000) {
    lastListenerErrorLog = now;
    logWarn("LISTEN", `انقطع اتصال الرسائل مؤقتاً (${errorText(error)}). مكتبة FCA مفعّل فيها autoReconnect؛ لن نعيد تسجيل الدخول بسبب هذا الانقطاع.`);
  }
  // autoReconnect داخل FCA يتولى إعادة اتصال MQTT باستخدام API الحالي.
}

function startListening(api) {
  if (!api || authBlocked || listenerStarted || listenerStarting) return;
  if (typeof api.listenMqtt !== "function") {
    scheduleListenerRetry(api, new Error("listenMqtt is not available"));
    return;
  }

  listenerStarting = true;
  const listener = (error, incomingEvent) => {
    if (error) {
      handleListenerError(error);
      return;
    }
    if (incomingEvent?.type) {
      global.statusAccountBot = "good";
      // Mostakim emits encrypted text as "e2ee_message"; normalize it to
      // GoatBot's legacy message event while retaining the encryption flag.
      const e2eeEventTypes = {
        e2ee_message: "message",
        e2ee_message_reaction: "message_reaction"
      };
      const normalizedType = e2eeEventTypes[incomingEvent.type];
      const event = normalizedType
        ? { ...incomingEvent, type: normalizedType, isE2EE: true }
        : incomingEvent;
      try {
        if (typeof global.GoatBot?.handleJibrilEvent === "function") {
          global.GoatBot.handleJibrilEvent(event);
        } else if (typeof global.GoatBot?.handleEvent === "function") {
          global.GoatBot.handleEvent(event);
        }
      } catch (eventError) {
        logError("EVENT", "تعذر معالجة حدث وارد", eventError);
      }
    }
  };

  try {
    const handle = api.listenMqtt(listener);
    listenerHandle = handle || null;
    if (global.GoatBot) {
      global.GoatBot.callBackListen = listener;
      global.GoatBot.Listening = handle || null;
    }
    listenerStarted = true;
    listenerStarting = false;
    listenerRetryAttempt = 0;
    if (authBlocked) void stopCurrentListener();
  } catch (error) {
    listenerStarting = false;
    scheduleListenerRetry(api, error);
  }
}

async function initializeApi(api) {
  const data = await require("./loadData.js")(api, createLine);
  Object.assign(global.db, data);
  const {
    threadModel, userModel, dashBoardModel, globalModel,
    threadsData, usersData, dashBoardData, globalData
  } = data;
  await require("./loadScripts.js")(
    api, threadModel, userModel, dashBoardModel, globalModel,
    threadsData, usersData, dashBoardData, globalData, createLine
  );
  const handle = require("../handler/handlerAction.js")(
    api, threadModel, userModel, dashBoardModel, globalModel,
    usersData, threadsData, dashBoardData, globalData
  );
  if (global.GoatBot) {
    global.GoatBot.handleJibrilEvent = handle;
  }
}

async function performLogin() {
  const { dirAccount } = global.client;
  const { config } = global.GoatBot;
  const api = await loginWithAccountTxt(dirAccount, config.optionsFca);

  // ثبّت مرجع API مباشرة: أي استدعاء لاحق لـ reLoginBot سيعيد استخدامه.
  activeApi = api;
  global.GoatBot.fcaApi = api;
  global.GoatBot.botID = global.botID = api.getCurrentUserID();

  await initializeApi(api);
  startListening(api);

  loginRetryAttempt = 0;
  global.statusAccountBot = "good";
  log.info("LOGIN", `متصل | ${global.botID}`);
  return api;
}

function startBotWithAminul() {
  if (authBlocked) return Promise.resolve(null);

  // لا تسجّل الدخول مرة ثانية ما دامت جلسة API موجودة.
  if (activeApi) {
    if (!listenerStarted && !listenerStarting) startListening(activeApi);
    return Promise.resolve(activeApi);
  }
  if (loginPromise) return loginPromise;
  if (loginRetryTimer) return Promise.resolve(null);

  loginPromise = (async () => {
    try {
      return await performLogin();
    } catch (error) {
      logError("LOGIN FACEBOOK", "تعذر بدء جلسة فيسبوك", error);
      const kind = classifyError(error);
      if (kind === "auth") {
        markAuthRequired(error, "LOGIN FACEBOOK");
      } else if (kind === "network") {
        scheduleLoginRetry(error);
      } else {
        global.statusAccountBot = "can't login";
        logWarn("LOGIN FACEBOOK", "لم تبدأ إعادة المحاولة تلقائياً لأن سبب الخطأ غير واضح. افحص السجل وملف الجلسة بدلاً من تكرار تسجيل الدخول.");
      }
      return null;
    } finally {
      loginPromise = null;
    }
  })();
  return loginPromise;
}

async function stopListening() {
  if (listenerRetryTimer) clearTimeout(listenerRetryTimer);
  listenerRetryTimer = null;
  await stopCurrentListener();
  // تبقى جلسة المصادقة ومرجع API حيين؛ يمكن إعادة تشغيل listener على نفس الجلسة.
}

global.GoatBot = global.GoatBot || {};
global.GoatBot.reLoginBot = startBotWithAminul;
module.exports = {
  startBotWithAminul,
  stopListening,
  _internals: {
    classifyError,
    retryDelay,
    getState: () => ({
      hasApi: Boolean(activeApi),
      loginInFlight: Boolean(loginPromise),
      listenerStarted,
      authBlocked,
      loginRetryAttempt,
      listenerRetryAttempt
    })
  }
};
