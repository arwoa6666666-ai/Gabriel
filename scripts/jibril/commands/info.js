"use strict";
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
function two(v) { return String(v).padStart(2, "0"); }
function formatDuration(value, inputIsMs = true) {
  const total = Math.max(0, Math.floor((inputIsMs ? value / 1000 : value) || 0));
  return Math.floor(total / 86400) + " يوم، " +
    two(Math.floor((total % 86400) / 3600)) + ":" +
    two(Math.floor((total % 3600) / 60)) + ":" + two(total % 60);
}
function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + " GB";
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + " MB";
  return (n / 1024).toFixed(1) + " KB";
}
function getMetrics() {
  const usage = process.memoryUsage();
  return {
    rss: usage.rss, heapUsed: usage.heapUsed, heapTotal: usage.heapTotal, external: usage.external,
    systemFree: os.freemem(), systemTotal: os.totalmem(), systemUptime: os.uptime(),
    cpu: os.loadavg().map(v => Number(v.toFixed(2))),
    cores: Math.max(1, os.cpus()?.length || Number(os.availableParallelism?.()) || 1)
  };
}
function roundedRect(ctx, x, y, w, h, r, fill) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
}
function paintText(ctx, value, x, y, size, color, bold = false) {
  ctx.save(); ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.textBaseline = "middle";
  ctx.fillStyle = color; ctx.font = (bold ? "bold " : "") + size + "px 'Noto Sans Arabic', 'DejaVu Sans', sans-serif";
  ctx.fillText(String(value), x, y); ctx.restore();
}
async function createUptimeImage(started, metrics, now, session) {
  const canvas = require("canvas").createCanvas(1200, 820);
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 1200, 820);
  bg.addColorStop(0, "#11182d"); bg.addColorStop(.55, "#202747"); bg.addColorStop(1, "#34304e");
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1200, 820);
  ctx.globalAlpha = .18; ctx.fillStyle = "#b6a3d9"; ctx.beginPath(); ctx.arc(1050, 90, 210, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#d6bd83"; ctx.beginPath(); ctx.arc(90, 740, 240, 0, Math.PI * 2); ctx.fill(); ctx.globalAlpha = 1;
  roundedRect(ctx, 55, 48, 1090, 115, 26, "rgba(255,255,255,.08)");
  paintText(ctx, "جبريل", 1085, 91, 44, "#f8f2e7", true);
  paintText(ctx, "مركز معلومات التشغيل والموارد", 1085, 133, 20, "#c7c3d8");
  ctx.fillStyle = "#d8bd81"; ctx.fillRect(90, 91, 5, 43);
  ctx.textAlign = "left"; ctx.font = "bold 19px sans-serif"; ctx.fillStyle = "#d8bd81"; ctx.fillText("JIBRIL • LIVE STATUS", 125, 119);
  roundedRect(ctx, 55, 190, 1090, 185, 28, "rgba(255,255,255,.10)");
  paintText(ctx, "مدة تشغيل البوت", 1085, 235, 24, "#d6cdaf", true);
  paintText(ctx, formatDuration(now - started), 1085, 302, 57, "#ffffff", true);
  paintText(ctx, "الجلسة " + session + "   •   PID " + process.pid, 1085, 348, 18, "#b7c0d8");
  ctx.save(); ctx.fillStyle = "#d6bd83"; ctx.beginPath(); ctx.arc(132, 282, 45, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#272c48"; ctx.beginPath(); ctx.arc(132, 282, 34, 0, Math.PI * 2); ctx.fill();
  ctx.textAlign = "center"; ctx.textBaseline = "middle"; ctx.font = "bold 26px sans-serif"; ctx.fillStyle = "#f5e9c9"; ctx.fillText("UP", 132, 282); ctx.restore();
  const fmtDate = value => new Intl.DateTimeFormat("ar-EG", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "medium" }).format(new Date(value));
  const cards = [
    { x: 55, y: 405, title: "ذاكرة العملية", value: formatBytes(metrics.rss), detail: "Heap: " + formatBytes(metrics.heapUsed) + " / " + formatBytes(metrics.heapTotal) + " • خارجي: " + formatBytes(metrics.external) },
    { x: 615, y: 405, title: "المعالج وحمل النظام", value: metrics.cores + " نواة", detail: "Load 1 / 5 / 15: " + metrics.cpu.join(" / ") },
    { x: 55, y: 575, title: "ذاكرة الجهاز", value: formatBytes(metrics.systemFree) + " حرة", detail: "الإجمالي: " + formatBytes(metrics.systemTotal) },
    { x: 615, y: 575, title: "بيئة التشغيل", value: process.version, detail: os.type() + " " + os.release() + " • " + os.arch() }
  ];
  for (const card of cards) {
    roundedRect(ctx, card.x, card.y, 530, 145, 22, "rgba(255,255,255,.09)");
    paintText(ctx, card.title, card.x + 490, card.y + 35, 20, "#d6cdaf", true);
    paintText(ctx, card.value, card.x + 490, card.y + 82, 29, "#ffffff", true);
    ctx.save(); ctx.direction = "rtl"; ctx.textAlign = "right"; ctx.font = "16px 'Noto Sans Arabic', 'DejaVu Sans', sans-serif";
    ctx.fillStyle = "#b9bfd4"; ctx.fillText(card.detail, card.x + 490, card.y + 119, 465); ctx.restore();
  }
  paintText(ctx, "بداية الجلسة: " + fmtDate(started), 1085, 770, 16, "#b9bfd4");
  ctx.save(); ctx.textAlign = "left"; ctx.font = "15px sans-serif"; ctx.fillStyle = "#d6bd83";
  ctx.fillText("UPDATED " + fmtDate(now), 85, 774); ctx.restore();
  const directory = await fs.promises.mkdtemp(path.join(os.tmpdir(), "jibril-uptime-"));
  const file = path.join(directory, "uptime.png");
  await fs.promises.writeFile(file, canvas.toBuffer("image/png"));
  return { directory, file };
}
function sendText(api, tid, message, replyTo) {
  return new Promise(resolve => {
    let done = false;
    const finish = (err, info) => { if (done) return; done = true; clearTimeout(timer); resolve(err ? null : info); };
    const timer = setTimeout(() => finish(new Error("timeout")), 15000);
    try {
      const result = api.sendMessage(message, String(tid), (err, info) => finish(err, info), replyTo);
      if (result && typeof result.then === "function") result.then(v => finish(null, v), e => finish(e));
    } catch (error) { finish(error); }
  });
}
function sendImage(api, tid, image, caption, replyTo) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (err, info) => { if (done) return; done = true; clearTimeout(timer); err ? reject(err) : resolve(info); };
    const timer = setTimeout(() => finish(new Error("image send timeout")), 20000);
    try {
      const result = api.sendMessage({ body: caption, attachment: fs.createReadStream(image.file) },
        String(tid), (err, info) => finish(err, info), replyTo);
      if (result && typeof result.then === "function") result.then(v => finish(null, v), e => finish(e));
    } catch (error) { finish(error); }
  });
}
module.exports = async (api, event, args, startTime) => {
  const tid = String(event?.threadID || "");
  if (!tid) return;
  const started = Number(startTime) || Date.now(), now = Date.now(), metrics = getMetrics();
  const session = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1")) ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";
  const fallback = [
    "╭━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╮", "𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆", "〔 معلومات التشغيل 〕", "╰━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━╯", "مدة التشغيل: " + formatDuration(now - started),
    "الجلسة: " + session + " • PID: " + process.pid,
    "RSS: " + formatBytes(metrics.rss) + " • Heap: " + formatBytes(metrics.heapUsed),
    "الذاكرة الحرة: " + formatBytes(metrics.systemFree),
    "CPU Load: " + metrics.cpu.join(" / ") + " • الأنوية: " + metrics.cores,
    "Node.js: " + process.version,
    "بداية التشغيل: " + new Date(started).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })
  ].join("\n");
  let image;
  try {
    image = await createUptimeImage(started, metrics, now, session);
    try { return await sendImage(api, tid, image, "𝗝𝗜𝗕𝗥𝗜𝗟 ⦅🔱⦆ | بطاقة معلومات التشغيل", event?.messageID); }
    finally { await fs.promises.rm(image.directory, { recursive: true, force: true }); }
  } catch (error) {
    console.error("[جبريل UPTIME IMAGE]", error.message || error);
    return sendText(api, tid, fallback, event?.messageID);
  }
};
module.exports.aliases = ["uptime", "ابتايم", "أبتايم", "معلومات", "معلوماتي"];
module.exports._internals = { formatDuration, formatBytes, getMetrics, createUptimeImage };
