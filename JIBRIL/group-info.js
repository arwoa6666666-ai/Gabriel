"use strict";

// قراءة معلومات المجموعة: getThreadInfo أولاً ثم قائمة المحادثات كبديل.
function call(api, name, args, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[name] !== "function") return reject(new Error(`المكتبة لا توفر ${name}`));
    let done = false;
    const finish = (error, value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة الطلب")), timeoutMs);
    try {
      const result = api[name](...args, finish);
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}

const describe = error => String(error?.message || error?.error || (typeof error === "string" ? error : JSON.stringify(error)) || "خطأ غير معروف").slice(0, 150);

async function readThread(api, threadID) {
  const id = String(threadID);
  let reason = "رد فارغ من فيسبوك";
  try {
    const info = await call(api, "getThreadInfo", [id]);
    if (info && (info.threadName != null || info.name != null || info.participantIDs?.length || info.nicknames)) return { info, reason: "" };
  } catch (error) { reason = describe(error); }
  console.warn(`[GROUP INFO] getThreadInfo: ${reason}`);
  try {
    const list = await call(api, "getThreadList", [50, null, ["INBOX"]]);
    const info = Array.isArray(list) ? list.find(item => String(item?.threadID) === id) : null;
    if (info) return { info, reason: "" };
  } catch (error) { console.warn(`[GROUP INFO] getThreadList: ${describe(error)}`); }
  return { info: null, reason };
}

module.exports = { readThread };
