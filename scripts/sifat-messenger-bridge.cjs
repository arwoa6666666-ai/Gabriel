'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sid = /^[12]$/.test(String(process.env.SIFAT_SESSION_ID || '')) ? String(process.env.SIFAT_SESSION_ID) : '1';
const dir = path.resolve(process.env.JIBRIL_DATA_DIR || path.join(process.cwd(), 'jibril-data'));
const stateFile = path.join(dir, 'messenger-state-' + sid + '.json');
const queueFile = path.join(dir, 'messenger-queue-' + sid + '.json');
const maxMessages = 80;
const read = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };
function save(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(value), { mode: 0o600 });
  fs.renameSync(temp, file);
}
const idOf = value => { const id = String(value ?? ''); return /^\d{5,30}$/.test(id) ? id : ''; };
function threadOf(x) {
  if (!x || typeof x !== 'object') return null;
  const id = idOf(x.threadID ?? x.threadId ?? x.thread_id ?? x.threadFbId ?? x.otherUserFbId ?? x.id ?? x.threadKey?.threadFbId ?? x.threadKey?.otherUserFbId);
  if (!id) return null;
  const people = Array.isArray(x.participants) ? x.participants : (Array.isArray(x.userInfo) ? x.userInfo : []);
  const ids = Array.isArray(x.participantIDs) ? x.participantIDs.map(String) : people.map(p => String(p?.userID ?? p?.id ?? '')).filter(Boolean);
  return { ...x, id, threadID: id, name: String(x.name || x.threadName || people.map(p => p?.name).filter(Boolean).join(', ') || 'محادثة'), snippet: String(x.snippet || x.lastMessage?.body || ''), unreadCount: Number(x.unreadCount) || 0, isGroup: x.isGroup === true || ids.length > 2 || people.length > 2 || Boolean(x.threadName), participantIDs: ids };
}
function messageOf(x) {
  if (!x || typeof x !== 'object') return null;
  const t = Number(x.timestamp ?? x.timestampMs ?? x.createdAt ?? Date.now());
  return { messageID: String(x.messageID || x.messageId || x.id || ''), senderID: String(x.senderID || x.senderId || x.author || x.userID || ''), senderName: String(x.senderName || x.sender?.name || ''), body: String(x.body ?? x.text ?? x.message ?? ''), timestamp: Number.isFinite(t) ? (t > 0 && t < 1e12 ? t * 1000 : t) : Date.now(), isUnsent: x.isUnsent === true, attachments: Array.isArray(x.attachments) ? x.attachments : [] };
}
function call(api, name, args, timeout = 25000) {
  return new Promise((resolve, reject) => {
    if (typeof api?.[name] !== 'function') return reject(new Error('Messenger API method unavailable: ' + name));
    let done = false;
    const finish = (err, value) => { if (done) return; done = true; clearTimeout(timer); err ? reject(err instanceof Error ? err : new Error(String(err?.message || err))) : resolve(value); };
    const timer = setTimeout(() => finish(new Error(name + ' timed out')), timeout); timer.unref?.();
    try { const useCallback = name !== 'handleMessageRequest'; const result = useCallback ? api[name](...args, (err, value) => finish(err, value)) : api[name](...args); if (result?.then) result.then(v => finish(null, v), e => finish(e)); else if (result !== undefined || !useCallback) finish(null, result); }
    catch (e) { finish(e); }
  });
}
function makeBridge(api) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const state = { threads: [], groups: [], privateThreads: [], requests: [], history: {}, scans: {}, managedThreads: [], connected: false, updatedAt: null, lastAction: null, ...read(stateFile, {}) };
  state.threads ||= []; state.groups ||= []; state.privateThreads ||= []; state.requests ||= []; state.history ||= {}; state.scans ||= {}; state.managedThreads ||= [];
  let current = api, syncing = false, busy = false, stopped = false;
  const persist = () => { state.connected = Boolean(current); state.updatedAt = new Date().toISOString(); save(stateFile, state); };
  const action = (name, threadID, ok, error = '') => { state.lastAction = { action: name, threadID: String(threadID || ''), ok, error: String(error || '').slice(0, 350), at: new Date().toISOString() }; persist(); };
  async function refresh() {
    if (syncing || stopped || !current) return;
    syncing = true;
    try {
      const [inbox, pending] = await Promise.allSettled([call(current, 'getThreadList', [100, null, ['INBOX']]), call(current, 'getThreadList', [100, null, ['PENDING']])]);
      if (inbox.status === 'rejected') throw inbox.reason;
      const all = (Array.isArray(inbox.value) ? inbox.value : []).map(threadOf).filter(Boolean);
      state.threads = all.slice(0, 250); state.groups = all.filter(x => x.isGroup); state.privateThreads = all.filter(x => !x.isGroup);
      state.requests = pending.status === 'fulfilled' && Array.isArray(pending.value) ? pending.value.map(threadOf).filter(Boolean).slice(0, 250) : [];
      persist();
    } catch (e) { state.connected = false; state.lastAction = { action: 'sync', ok: false, error: String(e?.message || e).slice(0, 350), at: new Date().toISOString() }; persist(); }
    finally { syncing = false; }
  }
  async function history(threadID) {
    const id = idOf(threadID); if (!id) throw new Error('Invalid thread ID');
    const rows = await call(current, 'getThreadHistory', [id, 50, null]);
    state.history[id] = (Array.isArray(rows) ? rows : []).map(messageOf).filter(Boolean).slice(-maxMessages); persist();
  }
  async function scan(threadID) {
    const id = idOf(threadID); if (!id) throw new Error('Invalid thread ID');
    const [info, rows] = await Promise.all([call(current, 'getThreadInfo', [id]), call(current, 'getThreadHistory', [id, 50, null])]);
    const thread = threadOf({ ...info, threadID: id }) || { threadID: id, name: 'محادثة', participantIDs: [], isGroup: false };
    state.history[id] = (Array.isArray(rows) ? rows : []).map(messageOf).filter(Boolean).slice(-maxMessages);
    state.scans[id] = { threadID: id, name: thread.name, isGroup: thread.isGroup, participantIDs: thread.participantIDs, participantCount: thread.participantIDs.length, messageCount: Number(info?.messageCount) || state.history[id].length, scannedAt: new Date().toISOString() };
    persist();
  }
  async function run(job) {
    const id = idOf(job?.threadID); if (!id) throw new Error('Invalid thread ID');
    if (job.action === 'history') { await history(id); action('history', id, true); return; }
    if (job.action === 'scan') { await scan(id); action('scan', id, true); return; }
    if (job.action === 'send') {
      const text = String(job.text || '').trim(); if (!text || text.length > 5000) throw new Error('Message must contain 1–5000 characters');
      const result = await call(current, 'sendMessage', [text, id]);
      const rows = state.history[id] || [];
      const senderID = String(current.getCurrentUserID?.() || '');
      const sentAt = Date.now();
      const messageID = typeof result === 'string' ? result : (result?.messageID || result?.messageId || ('panel-' + sentAt));
      const alreadyAdded = rows.some(item => item.senderID === senderID && item.body === text && Math.abs(Number(item.timestamp) - sentAt) < 15000);
      if (!alreadyAdded) rows.push(messageOf({ messageID, senderID, body: text, timestamp: sentAt }));
      state.history[id] = rows.slice(-maxMessages); action('send', id, true); return;
    }
    if (job.action === 'request') { if (typeof job.accept !== 'boolean') throw new Error('Invalid request action'); await call(current, 'handleMessageRequest', [id, job.accept]); await refresh(); action('request', id, true); return; }
    if (job.action === 'command') {
      const command = String(job.command || '').trim(); if (!command || command.length > 1200) throw new Error('Invalid command text');
      const allowed = Array.isArray(global.GoatBot?.config?.adminBot) ? global.GoatBot.config.adminBot.map(String) : [];
      if (!allowed[0] || typeof global.__SIFAT_PANEL_DISPATCH_COMMAND__ !== 'function') throw new Error('Developer command dispatcher is not ready or no developer ID is configured.');
      await global.__SIFAT_PANEL_DISPATCH_COMMAND__(id, command, allowed[0]); action('command', id, true); return;
    }
    throw new Error('Unsupported Messenger action: ' + job.action);
  }
  async function drain() {
    if (busy || stopped || !current || !fs.existsSync(queueFile)) return;
    busy = true; const claimed = queueFile + '.processing-' + process.pid;
    try {
      fs.renameSync(queueFile, claimed); const jobs = read(claimed, []);
      for (const job of Array.isArray(jobs) ? jobs : []) { try { await run(job); } catch (e) { action(job?.action || 'unknown', job?.threadID, false, e?.message || e); } }
    } catch (e) { if (e.code !== 'ENOENT') action('queue', '', false, e.message); }
    finally { try { fs.rmSync(claimed, { force: true }); } catch {} busy = false; }
  }
  function onEvent(event) {
    const id = idOf(event?.threadID || event?.threadId); if (!id) return;
    const rows = state.history[id] || [];
    if (event.type === 'message' || event.type === 'message_reply') {
      const item = messageOf(event); if (item && (!item.messageID || !rows.some(x => x.messageID === item.messageID))) rows.push(item);
      state.history[id] = rows.slice(-maxMessages); const thread = state.threads.find(x => x.threadID === id); if (thread && item?.body) thread.snippet = item.body; persist();
    } else if (event.type === 'message_unsend' && event.messageID) { const found = rows.find(x => x.messageID === String(event.messageID)); if (found) { found.isUnsent = true; found.body = ''; persist(); } }
    else if (event.type === 'message_edit' && event.messageID) { const found = rows.find(x => x.messageID === String(event.messageID)); if (found) { found.body = String(event.body || ''); persist(); } }
  }
  const poll = setInterval(refresh, 12000), worker = setInterval(drain, 500); poll.unref?.(); worker.unref?.(); persist(); refresh().catch(() => {}); drain().catch(() => {});
  return { getThread(threadID) { const id = idOf(threadID); return state.threads.find(x => x.threadID === id) || state.requests.find(x => x.threadID === id) || state.scans[id] || null; }, setApi(next) { current = next; persist(); refresh().catch(() => {}); }, onEvent, stop() { stopped = true; clearInterval(poll); clearInterval(worker); state.connected = false; persist(); } };
}
module.exports = function install(api) {
  if (global.__SIFAT_MESSENGER_BRIDGE__?.setApi) { global.__SIFAT_MESSENGER_BRIDGE__.setApi(api); return global.__SIFAT_MESSENGER_BRIDGE__; }
  return global.__SIFAT_MESSENGER_BRIDGE__ = makeBridge(api);
};