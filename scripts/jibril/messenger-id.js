"use strict";

function getMessengerThreadId(item) {
  const value = item?.threadID ?? item?.threadId ?? item?.thread_id ?? item?.threadFbId ??
    item?.otherUserFbId ?? item?.id ?? item?.threadKey?.threadFbId ??
    item?.threadKey?.otherUserFbId ?? item?.threadKey?.threadID ??
    item?.threadKey?.otherUserID ?? item?.threadKey?.otherUserId ?? "";
  const id = String(value || "").trim();
  return /^\d{5,30}$/.test(id) ? id : "";
}
module.exports = { getMessengerThreadId };
