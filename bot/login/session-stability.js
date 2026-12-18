"use strict";

const AUTH_ERROR_RE = /not logged in|checkpoint|checkpointed|invalid (?:app.?state|cookie|session)|authentication failed|two.?factor|login approval|account (?:locked|disabled|suspended)|unsupported get request/i;
const NETWORK_ERROR_RE = /econnreset|econnrefused|etimedout|enotfound|eai_again|socket hang up|network|connection (?:closed|reset|timed out)|fetch failed|tls|ssl|timeout|temporarily unavailable|service unavailable/i;

function errorText(error) {
  if (typeof error === "string") return error;
  if (!error) return "خطأ غير معروف";
  const parts = [error.message, error.error, error.code, error.subError].filter(Boolean);
  try { if (!parts.length) parts.push(JSON.stringify(error)); } catch {}
  return parts.join(" | ").slice(0, 1200);
}

function classifyError(error) {
  const value = errorText(error);
  if (AUTH_ERROR_RE.test(value)) return "auth";
  if (NETWORK_ERROR_RE.test(value)) return "network";
  return "unknown";
}

function retryDelay(attempt, base, maximum) {
  return Math.min(maximum, base * (2 ** Math.max(0, Number(attempt) || 0)));
}

module.exports = { errorText, classifyError, retryDelay };
