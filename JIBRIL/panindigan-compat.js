"use strict";

// Thin compatibility bridge: keeps Jibril's existing command handlers while
// translating their FCA-style calls to Panindigan's promise API.
function callbackify(promise, callback, map = value => value) {
  const task = Promise.resolve(promise).then(map);
  if (typeof callback === "function") task.then(value => callback(null, value), error => callback(error));
  return task;
}

function createCompat(client) {
  const api = new Proxy({}, {
    get(target, property, receiver) {
      if (Reflect.has(target, property)) return Reflect.get(target, property, receiver);
      const value = client[property];
      return typeof value === "function" ? value.bind(client) : value;
    }
  });
  api.getCurrentUserID = () => client.getCurrentUserId();
  api.getAppState = () => client.getAppState?.();
  api.getUID = id => client.resolveProfileId(String(id));

  api.sendMessage = (body, threadID, callback, replyTo) => {
    const content = { type: "text", body: String(body ?? "") };
    const send = replyTo
      ? client.sendReply(String(threadID), String(replyTo), content)
      : client.sendMessage(String(threadID), content);
    return callbackify(send, callback, info => ({ messageID: info?.messageId, threadID: info?.threadId, ...info }));
  };
  api.unsendMessage = (messageID, callback) => callbackify(client.unsendMessage(String(messageID)), callback);
  api.setMessageReaction = (reaction, messageID, _threadID, callback) =>
    callbackify(client.addReaction(String(messageID), String(reaction)), callback);
  api.addUserToGroup = (userID, threadID, callback) =>
    callbackify(client.addParticipant(String(threadID), String(userID)), callback);
  api.changeNickname = (nickname, threadID, userID, callback) =>
    callbackify(client.changeNickname(String(threadID), String(userID), String(nickname)), callback);
  api.nickname = api.setNickname = api.changeNickname;
  api.gcname = api.setGroupName = api.setThreadName = (name, threadID, callback) =>
    callbackify(client.changeGroupName(String(threadID), String(name)), callback);
  api.sendTypingIndicator = (threadID, on = true, _options, callback) =>
    callbackify(client.setTyping(String(threadID), Boolean(on)), callback);
  api.getThreadInfo = (threadID, callback) => {
    const ids = Array.isArray(threadID) ? threadID : [threadID];
    const promise = Promise.all(ids.map(id => client.getThread(String(id))));
    return callbackify(promise, callback, values => Array.isArray(threadID) ? values : values[0]);
  };
  api.getThreadList = (limit = 20, timestamp = null, tags = ["INBOX"], callback) => {
    if (typeof timestamp === "function") { callback = timestamp; timestamp = null; }
    if (typeof tags === "function") { callback = tags; tags = ["INBOX"]; }
    const promise = client.getThreadList({ limit: Number(limit) || 20, before: timestamp || undefined, folders: tags });
    return callbackify(promise, callback);
  };
  api.listenMqtt = handler => {
    const forward = (error, event) => Promise.resolve(handler(error, event)).catch(err => handler(err, null));
    const normalize = (event, type) => ({
      ...event,
      type,
      threadID: String(event.threadId || event.threadID || ""),
      senderID: String(event.senderId || event.senderID || ""),
      messageID: String(event.messageId || event.messageID || ""),
      body: String(event.body || ""),
      isGroup: Boolean(event.isGroup)
    });
    client.on("message", event => forward(null, normalize(event, "message")));
    client.on("message_reply", event => forward(null, normalize(event, "message_reply")));
    client.on("participant_leave", event => {
      const removed = event.removedIds || [];
      for (const userId of removed) forward(null, {
        ...normalize(event, "event"), logMessageType: "log:unsubscribe",
        logMessageData: { leftParticipantFbId: String(userId) }
      });
    });
    client.on("error", event => forward(event?.error || event, null));
  };
  return api;
}

module.exports = { createCompat };
