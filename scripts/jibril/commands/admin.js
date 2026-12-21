"use strict";

const fs = require("node:fs");
const path = require("node:path");

const DATA_DIR = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(__dirname, "../..", "jibril-data"));
const SESSION_ID = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1")) ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";
const SUFFIX = SESSION_ID === "1" ? "" : SESSION_ID;
const STATE_FILE = path.join(DATA_DIR, `messenger-state-${SESSION_ID}.json`);
const FLOW_FILE = path.join(DATA_DIR, `admin-flow-${SESSION_ID}.json`);
const MENU = [
  "『 JIBRIL 』",
  "[ ROBOTIC ADMIN SYSTEM ]",
  "----------",
  "[ SYSTEM : ONLINE ]",
  "[ SELECT OPTION ]",
  "----------",
  "[ 1 ] SYSTEM STATUS",
  "[ 2 ] GROUP DATABASE",
  "[ 3 ] PRIVATE DATABASE",
  "[ 4 ] MESSAGE REQUESTS",
  "[ 5 ] ID SCANNER",
  "[ 6 ] COMMAND CONTROL",
  "----------",
  "REPLY WITH A NUMBER",
  "[ 0 ] BACK TO MAIN MENU",
  "----------"
].join("\n");

function readJson(file, fallback = {}) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return fallback; }
}
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(temp, file);
  try { fs.chmodSync(file, 0o600); } catch {}
}
function validId(value) { return /^\d{5,30}$/.test(String(value || "").trim()); }
function isDeveloper(senderID, access = {}) {
  if (access.isDeveloper === true || access.isDev === true) return true;
  const config = global.GoatBot?.config || {};
  return (config.adminBot || []).map(String).includes(String(senderID || ""));
}
function send(api, text, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value || null);
    };
    const timer = setTimeout(() => done(new Error("انتهت مهلة إرسال رسالة الإدارة")), 20000);
    try {
      const result = api.sendMessage(String(text), String(threadID), done, replyTo);
      if (result && typeof result.then === "function") result.then(value => done(null, value), done);
    } catch (error) { done(error); }
  });
}
function apiCall(api, method, args, timeoutMs = 25000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[method] !== "function") return reject(new Error("واجهة Messenger لا تدعم " + method));
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(value);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة طلب Messenger")), timeoutMs);
    try {
      const result = api[method](...args, (error, value) => finish(error, value));
      if (result && typeof result.then === "function") result.then(value => finish(null, value), finish);
    } catch (error) { finish(error); }
  });
}
function getFlow() { return readJson(FLOW_FILE, {}); }
function saveFlow(flow) { writeJson(FLOW_FILE, flow); }
function flowKey(threadID, senderID) { return `${threadID}:${senderID}`; }
function setFlow(threadID, senderID, value) {
  const flow = getFlow();
  const key = flowKey(threadID, senderID);
  if (value) flow[key] = value; else delete flow[key];
  saveFlow(flow);
}
function getState() { return readJson(STATE_FILE, { threads: [], groups: [], privateThreads: [], requests: [], managedThreads: [] }); }
function isManaged(state, threadID) {
  return (Array.isArray(state.managedThreads) ? state.managedThreads : []).map(String).includes(String(threadID));
}
function statusText(api) {
  const status = readJson(path.join(DATA_DIR, `bot-status${SUFFIX}.json`), {});
  const memory = process.memoryUsage();
  const cpu = require("node:os").loadavg().map(value => value.toFixed(2)).join(" / ");
  let botID = "غير متاح";
  try { botID = String(api.getCurrentUserID()); } catch {}
  return [
    "----------",
    "[ SYSTEM STATUS ]",
    "----------",
    `SESSION : ${SESSION_ID}`,
    `BOT ID : ${botID}`,
    `SESSION STATE : ${status.online === true ? "ONLINE" : "UNKNOWN"}`,
    `MESSENGER BRIDGE : ${getState().connected === true ? "CONNECTED" : "DISCONNECTED"}`,
    `UPTIME : ${Math.floor(process.uptime())} seconds`,
    `MEMORY RSS : ${Math.round(memory.rss / 1048576)} MB`,
    `HEAP USED : ${Math.round(memory.heapUsed / 1048576)} MB`,
    `CPU LOAD : ${cpu}`,
    "----------",
    "REPLY 0 TO RETURN"
  ].join("\n");
}
function listText(title, items, state, kind) {
  const list = Array.isArray(items) ? items : [];
  const lines = ["----------", `[ ${title} ]`, "----------", `TOTAL : ${list.length}`];
  if (!list.length) lines.push("NO RECORDS FOUND");
  for (const [index, item] of list.slice(0, 20).entries()) {
    const id = String(item.threadID || "");
    const count = Number(item.participantIDs?.length || item.participantCount || 0);
    lines.push(
      "",
      `[${index + 1}] ${String(item.name || "محادثة بدون اسم").slice(0, 70)}`,
      `ID : ${id}`,
      ...(kind === "groups" ? [`MEMBERS : ${count || "UNKNOWN"}`] : []),
      `COMMANDS : ${isManaged(state, id) ? "ENABLED" : "DISABLED"}`
    );
  }
  if (list.length > 20) lines.push("", `SHOWING 20 OF ${list.length}`);
  lines.push("", "REPLY 0 TO RETURN", "----------");
  return lines.join("\n");
}
async function scanText(api, threadID, targetID) {
  let info;
  try { info = await apiCall(api, "getThreadInfo", [targetID], 25000); }
  catch (error) { return [ "----------", "[ ID SCANNER ]", `ID : ${targetID}`, "STATUS : LOOKUP FAILED", `ERROR : ${String(error.message || error).slice(0, 180)}`, "REPLY 0 TO RETURN", "----------" ].join("\n"); }
  let messages = [];
  try { messages = await apiCall(api, "getThreadHistory", [targetID, 12, null], 30000); } catch {}
  const participants = Array.isArray(info?.participantIDs) ? info.participantIDs.map(String) : [];
  const isGroup = typeof info?.isGroup === "boolean" ? info.isGroup : participants.length > 2;
  const name = String(info?.threadName || info?.name || (isGroup ? "GROUP" : "PRIVATE"));
  const lines = [
    "----------", "[ ID SCANNER ]", `NAME : ${name.slice(0, 90)}`,
    `ID : ${targetID}`, `TYPE : ${isGroup ? "GROUP" : "PRIVATE / USER"}`,
    `PARTICIPANTS : ${participants.length}`,
    ...participants.slice(0, 15).map((id, index) => `  ${index + 1}. ${id}`),
    `RECENT MESSAGES : ${Array.isArray(messages) ? messages.length : 0}`
  ];
  for (const item of (Array.isArray(messages) ? messages : []).slice(-5)) {
    const sender = String(item?.senderID || item?.senderId || "unknown");
    const body = String(item?.body || item?.message || item?.text || "[NO TEXT]").replace(/[\r\n]+/g, " ").slice(0, 140);
    lines.push(`- ${sender}: ${body}`);
  }
  lines.push("REPLY 0 TO RETURN", "----------");
  return lines.join("\n");
}
async function handleChoice(api, event, senderID, choice) {
  const threadID = String(event.threadID);
  const state = getState();
  if (choice === "0") {
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, MENU, threadID, event.messageID);
  }
  if (choice === "1") {
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, statusText(api), threadID, event.messageID);
  }
  if (choice === "2") {
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, listText("GROUP DATABASE", state.groups, state, "groups"), threadID, event.messageID);
  }
  if (choice === "3") {
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, listText("PRIVATE DATABASE", state.privateThreads, state, "private"), threadID, event.messageID);
  }
  if (choice === "4") {
    setFlow(threadID, senderID, { step: "menu" });
    const requests = Array.isArray(state.requests) ? state.requests : [];
    const lines = ["----------", "[ MESSAGE REQUESTS ]", "----------", `TOTAL : ${requests.length}`];
    if (!requests.length) lines.push("NO REQUESTS FOUND");
    for (const [index, item] of requests.slice(0, 20).entries()) {
      lines.push("", `[${index + 1}] ${String(item.name || "UNKNOWN").slice(0, 70)}`,
        `ID : ${String(item.threadID || "")}`, `DETAIL : ${String(item.snippet || "NO PREVIEW").slice(0, 140)}`);
    }
    lines.push("", "READ ONLY : NO REQUEST WAS ACCEPTED", "REPLY 0 TO RETURN", "----------");
    return send(api, lines.join("\n"), threadID, event.messageID);
  }
  if (choice === "5") {
    setFlow(threadID, senderID, { step: "scan_id" });
    return send(api, ["----------", "[ ID SCANNER ]", "SEND A USER / GROUP / THREAD ID", "DIGITS ONLY : 5-30", "REPLY 0 TO RETURN", "----------"].join("\n"), threadID, event.messageID);
  }
  if (choice === "6") {
    setFlow(threadID, senderID, { step: "control_id" });
    return send(api, ["----------", "[ COMMAND CONTROL ]", "SEND THE TARGET THREAD ID", "REPLY 0 TO RETURN", "----------"].join("\n"), threadID, event.messageID);
  }
  return send(api, MENU, threadID, event.messageID);
}
async function handleChat({ api, event, access = {} }) {
  const senderID = String(event?.senderID || event?.userID || event?.author || "");
  const threadID = String(event?.threadID || "");
  if (!threadID || !isDeveloper(senderID, access)) return;
  const flow = getFlow();
  const key = flowKey(threadID, senderID);
  const current = flow[key];
  if (!current) return;
  const body = String(event?.body || "").trim();
  if (body === "0") return handleChoice(api, event, senderID, "0");
  if (current.step === "menu") {
    if (/^[1-6]$/.test(body)) return handleChoice(api, event, senderID, body);
    return send(api, "REPLY WITH 1-6 OR 0", threadID, event.messageID);
  }
  if (current.step === "scan_id") {
    if (!validId(body)) return send(api, "INVALID ID. SEND 5-30 DIGITS OR REPLY 0.", threadID, event.messageID);
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, await scanText(api, threadID, body), threadID, event.messageID);
  }
  if (current.step === "control_id") {
    if (!validId(body)) return send(api, "INVALID ID. SEND 5-30 DIGITS OR REPLY 0.", threadID, event.messageID);
    setFlow(threadID, senderID, { step: "control_action", targetID: body });
    return send(api, ["----------", "[ COMMAND CONTROL ]", `TARGET ID : ${body}`, "[ 1 ] ENABLE JIBRIL COMMANDS", "[ 2 ] DISABLE JIBRIL COMMANDS", "REPLY 0 TO RETURN", "----------"].join("\n"), threadID, event.messageID);
  }
  if (current.step === "control_action") {
    if (body !== "1" && body !== "2") return send(api, "REPLY 1 TO ENABLE OR 2 TO DISABLE. 0 TO RETURN.", threadID, event.messageID);
    const state = getState();
    const managed = new Set((Array.isArray(state.managedThreads) ? state.managedThreads : []).map(String));
    const enabled = body === "1";
    if (enabled) managed.add(String(current.targetID)); else managed.delete(String(current.targetID));
    state.managedThreads = [...managed].slice(-500);
    writeJson(STATE_FILE, state);
    setFlow(threadID, senderID, { step: "menu" });
    return send(api, [
      "----------", "[ COMMAND CONTROL UPDATED ]",
      `TARGET ID : ${current.targetID}`,
      `COMMANDS : ${enabled ? "ENABLED" : "DISABLED"}`,
      "REPLY 0 TO RETURN", "----------"
    ].join("\n"), threadID, event.messageID);
  }
}
module.exports = async function (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) {
  const senderID = String(event?.senderID || event?.userID || event?.author || "");
  const threadID = String(event?.threadID || "");
  if (!threadID || !isDeveloper(senderID, access)) return;
  setFlow(threadID, senderID, { step: "menu" });
  return send(api, MENU, threadID, event?.messageID);
};
module.exports.handleChat = handleChat;
module.exports.buildMenu = () => MENU;
module.exports.validId = validId;
