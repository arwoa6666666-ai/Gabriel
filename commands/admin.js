"use strict";

const fs = require("node:fs");
const path = require("node:path");

const flows = new Map();
const validId = value => /^\d{5,30}$/.test(String(value || "").trim());
const keyOf = (threadID, senderID) => threadID + ":" + senderID;
const MENU = [
  "----------", "[ JIBRIL / MESSENGER ADMIN ]",
  "[ 1 ] SYSTEM STATUS", "[ 2 ] GROUP DATABASE",
  "[ 3 ] PRIVATE DATABASE", "[ 4 ] MESSAGE REQUESTS",
  "[ 5 ] ID SCANNER", "[ 6 ] COMMAND CONTROL",
  "[ 0 ] BACK / MAIN MENU", "----------",
  "REPLY WITH A NUMBER."
].join("\n");

function dataFile() {
  const dir = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(__dirname, "..", "jibril-data"));
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const suffix = String(process.env.JIBRIL_SESSION_ID || "1") === "2" ? "2" : "1";
  return path.join(dir, `messenger-state-${suffix}.json`);
}
function readState() {
  try { return JSON.parse(fs.readFileSync(dataFile(), "utf8")); }
  catch { return { managedThreads: [] }; }
}
function writeState(value) {
  const file = dataFile(), temp = file + "." + process.pid + ".tmp";
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}
function apiCall(api, name, args, timeout = 18000) {
  return new Promise((resolve, reject) => {
    const fn = api?.[name];
    if (typeof fn !== "function") return reject(new Error("API " + name + " unavailable"));
    let done = false;
    const finish = (err, value) => {
      if (done) return; done = true; clearTimeout(timer);
      err ? reject(err) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("Request timeout")), timeout);
    try {
      const result = fn.call(api, ...args, (err, value) => finish(err, value));
      if (result && typeof result.then === "function") result.then(v => finish(null, v), e => finish(e));
    } catch (error) { finish(error); }
  });
}
function idOf(item) {
  return String(item?.threadID || item?.threadId || item?.thread_id || item?.threadFbId || item?.otherUserFbId || item?.id || item?.threadKey?.threadFbId || item?.threadKey?.otherUserFbId || item?.threadKey?.threadID || "");
}
function shape(item) {
  const id = idOf(item);
  if (!validId(id)) return null;
  const participants = Array.isArray(item.participantIDs) ? item.participantIDs.map(String) : [];
  const isGroup = typeof item.isGroup === "boolean" ? item.isGroup : participants.length > 2;
  return { id, threadID: id, name: String(item.name || item.threadName || item.snippet || (isGroup ? "مجموعة" : "محادثة خاصة")).slice(0, 70), snippet: String(item.snippet || ""), isGroup, participants };
}
async function getList(api, tags) {
  const value = await apiCall(api, "getThreadList", [100, null, tags], 25000);
  return (Array.isArray(value) ? value : []).map(shape).filter(Boolean);
}
async function send(api, event, text) {
  return new Promise(resolve => {
    let done = false;
    const finish = value => { if (done) return; done = true; clearTimeout(timer); resolve(value || null); };
    const timer = setTimeout(() => finish(null), 15000);
    try {
      const result = api.sendMessage(String(text), String(event.threadID), (err, info) => finish(err ? null : info), event.messageID);
      if (result && typeof result.then === "function") result.then(finish, () => finish(null));
    } catch { finish(null); }
  });
}
function managedToggle(id, enabled) {
  const state = readState();
  const set = new Set((Array.isArray(state.managedThreads) ? state.managedThreads : []).map(String));
  if (enabled) set.add(id); else set.delete(id);
  state.managedThreads = [...set].slice(-500);
  writeState(state);
}
async function showList(api, event, kind, page = 0) {
  let all;
  if (kind === "requests") {
    const [pending, other] = await Promise.all([getList(api, ["PENDING"]), getList(api, ["OTHER"])]);
    const unique = new Map([...pending, ...other].map(item => [item.id, item]));
    all = [...unique.values()];
  } else {
    all = await getList(api, ["INBOX"]);
  }
  const items = kind === "groups" ? all.filter(x => x.isGroup) : kind === "private" ? all.filter(x => !x.isGroup) : all;
  const start = page * 8;
  const lines = ["----------", "[ " + kind.toUpperCase() + " DATABASE ]", "TOTAL : " + items.length, "PAGE : " + (page + 1) + " / " + Math.max(1, Math.ceil(items.length / 8))];
  items.slice(start, start + 8).forEach((item, i) => lines.push((i + 1) + ". " + item.name, "   ID : " + item.id));
  lines.push("N = NEXT | P = PREVIOUS | 0 = MENU", "----------");
  flows.set(keyOf(String(event.threadID), String(event.senderID)), { step: "list", kind, page, pages: Math.max(1, Math.ceil(items.length / 8)), at: Date.now() });
  return send(api, event, lines.join("\n"));
}
async function scan(api, event, id) {
  try {
    const info = await apiCall(api, "getThreadInfo", [id], 20000);
    const participants = Array.isArray(info?.participantIDs) ? info.participantIDs.map(String) : [];
    const name = String(info?.threadName || info?.name || "غير معروف");
    const lines = ["----------", "[ ID SCANNER ]", "NAME : " + name, "ID : " + id,
      "TYPE : " + (info?.isGroup === true || participants.length > 2 ? "GROUP" : "PRIVATE / USER"),
      "PARTICIPANTS : " + participants.length, ...participants.slice(0, 20).map((v, i) => (i + 1) + ". " + v),
      "----------"];
    return send(api, event, lines.join("\n"));
  } catch (error) { return send(api, event, "ID LOOKUP FAILED : " + String(error.message || error).slice(0, 180)); }
}
async function handleChat({ api, event, access = {} }) {
  const senderID = String(event?.senderID || "");
  const threadID = String(event?.threadID || "");
  if (!threadID || access.isDeveloper !== true) return false;
  const key = keyOf(threadID, senderID), flow = flows.get(key);
  if (!flow) return false;
  const body = String(event?.body || "").trim();
  if (body === "0") { flows.set(key, { step: "menu", at: Date.now() }); await send(api, event, MENU); return true; }
  if (Date.now() - flow.at > 15 * 60 * 1000) { flows.delete(key); return false; }
  if (flow.step === "menu") {
    if (body === "1") { await send(api, event, ["----------", "[ SYSTEM STATUS ]", "BOT ID : " + String(api.getCurrentUserID?.() || "UNKNOWN"), "SESSION : " + (process.env.JIBRIL_SESSION_ID || "1"), "THREAD LIST API : " + (typeof api.getThreadList === "function" ? "READY" : "MISSING"), "----------"].join("\n")); return true; }
    if (["2","3","4"].includes(body)) { await showList(api, event, body === "2" ? "groups" : body === "3" ? "private" : "requests"); return true; }
    if (body === "5") { flows.set(key, { step: "scan", at: Date.now() }); await send(api, event, "SEND USER / GROUP ID (5-30 DIGITS).\nREPLY 0 TO RETURN."); return true; }
    if (body === "6") { flows.set(key, { step: "control", at: Date.now() }); await send(api, event, "SEND TARGET THREAD ID TO ENABLE / DISABLE JIBRIL COMMANDS.\nREPLY 0 TO RETURN."); return true; }
    await send(api, event, MENU); return true;
  }
  if (flow.step === "list") {
    if (["n","next"].includes(body.toLowerCase())) { await showList(api, event, flow.kind, Math.min(flow.pages - 1, flow.page + 1)); return true; }
    if (["p","prev"].includes(body.toLowerCase())) { await showList(api, event, flow.kind, Math.max(0, flow.page - 1)); return true; }
    flows.set(key, { step: "menu", at: Date.now() }); await send(api, event, MENU); return true;
  }
  if (flow.step === "scan") {
    flows.set(key, { step: "menu", at: Date.now() });
    if (!validId(body)) { await send(api, event, "INVALID ID. SEND 5-30 DIGITS."); return true; }
    await scan(api, event, body); return true;
  }
  if (flow.step === "control") {
    if (!validId(body)) { await send(api, event, "INVALID ID. SEND 5-30 DIGITS."); return true; }
    try {
      const info = await apiCall(api, "getThreadInfo", [body], 20000);
      flows.set(key, { step: "control_action", at: Date.now(), id: body, name: String(info?.threadName || info?.name || "محادثة") });
      await send(api, event, ["----------", "[ COMMAND CONTROL ]", "TARGET : " + String(info?.threadName || info?.name || "محادثة"), "ID : " + body, "[ 1 ] ENABLE", "[ 2 ] DISABLE", "0 = MENU", "----------"].join("\n"));
    } catch (error) { flows.set(key, { step: "menu", at: Date.now() }); await send(api, event, "LOOKUP FAILED : " + String(error.message || error).slice(0, 140)); }
    return true;
  }
  if (flow.step === "control_action") {
    if (!["1","2"].includes(body)) { flow.at = Date.now(); await send(api, event, "REPLY 1 TO ENABLE OR 2 TO DISABLE."); return true; }
    managedToggle(flow.id, body === "1");
    flows.set(key, { step: "menu", at: Date.now() });
    await send(api, event, "COMMANDS " + (body === "1" ? "ENABLED" : "DISABLED") + "\nTARGET ID : " + flow.id + "\nREPLY 0 FOR MENU.");
    return true;
  }
  return false;
}
module.exports = async function (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) {
  if (access.isDeveloper !== true) return;
  flows.set(keyOf(String(event?.threadID || ""), String(event?.senderID || "")), { step: "menu", at: Date.now() });
  return send(api, event, MENU);
};
module.exports.handleChat = handleChat;
module.exports.validId = validId;
module.exports.buildMenu = () => MENU;
