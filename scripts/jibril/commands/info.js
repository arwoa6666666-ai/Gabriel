"use strict";

const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");

let createCanvas = null;
try { ({ createCanvas } = require("canvas")); } catch {}

function sendMsg(api, message, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let finished = false;
    const finish = (error, info) => {
      if (finished) return;
      finished = true;
      clearTimeout(guard);
      error ? reject(error) : resolve(info || null);
    };
    const guard = setTimeout(() => finish(new Error("انتهت مهلة إرسال بطاقة المعلومات")), 60000);
    try {
      const result = api.sendMessage(message, String(threadID), finish, replyTo);
      if (result && typeof result.then === "function") result.then(info => finish(null, info), finish);
    } catch (error) { finish(error); }
  });
}

function two(value) { return String(value).padStart(2, "0"); }

function formatDuration(secondsOrMs, inputIsMs = true) {
  const total = Math.max(0, Math.floor((inputIsMs ? secondsOrMs / 1000 : secondsOrMs) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  return `${days} يوم، ${two(hours)}:${two(minutes)}:${two(seconds)}`;
}

function formatBytes(bytes) {
  const value = Math.max(0, Number(bytes) || 0);
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(2)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  return `${(value / 1024).toFixed(1)} KB`;
}

function getMetrics() {
  const usage = process.memoryUsage();
  const cpu = os.loadavg().map(value => Number(value.toFixed(2)));
  return {
    rss: usage.rss, heapUsed: usage.heapUsed, heapTotal: usage.heapTotal,
    external: usage.external, systemFree: os.freemem(), systemTotal: os.totalmem(),
    systemUptime: os.uptime(), cpu,
    cores: Math.max(1, os.cpus()?.length || Number(os.availableParallelism?.()) || 1)
  };
}

function roundedRect(ctx, x, y, width, height, radius = 24) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + width, y, x + width, y + height, radius);
  ctx.arcTo(x + width, y + height, x, y + height, radius);
  ctx.arcTo(x, y + height, x, y, radius);
  ctx.arcTo(x, y, x + width, y, radius);
  ctx.closePath();
}

function drawAngel(ctx, cx, cy, scale = 1) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale, scale);
  ctx.shadowColor = "rgba(130,205,255,.55)";
  ctx.shadowBlur = 24;
  ctx.strokeStyle = "#b9e5ff";
  ctx.fillStyle = "rgba(174,222,255,.22)";
  ctx.lineWidth = 5;
  // Halo
  ctx.beginPath();
  ctx.ellipse(0, -112, 42, 12, 0, 0, Math.PI * 2);
  ctx.stroke();
  // Wings
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.scale(side, 1);
    ctx.beginPath();
    ctx.moveTo(-8, -58);
    ctx.bezierCurveTo(-88, -122, -142, -88, -130, -12);
    ctx.bezierCurveTo(-100, -35, -74, -18, -52, 4);
    ctx.bezierCurveTo(-36, -22, -20, -40, -8, -58);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.moveTo(-16 - i * 5, -48 + i * 13);
      ctx.quadraticCurveTo(-76 - i * 9, -94 + i * 10, -116 + i * 6, -26 + i * 4);
      ctx.stroke();
    }
    ctx.restore();
  }
  // Head and robe
  ctx.fillStyle = "#e8f6ff";
  ctx.beginPath();
  ctx.arc(0, -54, 17, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(0, -34);
  ctx.lineTo(-34, 45);
  ctx.quadraticCurveTo(0, 62, 34, 45);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawInfoCard(metrics, started, sessionId) {
  const canvas = createCanvas(1200, 720);
  const ctx = canvas.getContext("2d");
  const bg = ctx.createLinearGradient(0, 0, 1200, 720);
  bg.addColorStop(0, "#07152d");
  bg.addColorStop(0.55, "#102e55");
  bg.addColorStop(1, "#07101f");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1200, 720);

  const glow = ctx.createRadialGradient(960, 90, 10, 960, 90, 430);
  glow.addColorStop(0, "rgba(73,177,255,.28)");
  glow.addColorStop(1, "rgba(73,177,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(500, 0, 700, 500);

  drawAngel(ctx, 1010, 190, 0.78);

  ctx.textAlign = "center";
  ctx.direction = "ltr";
  ctx.fillStyle = "#d9efff";
  ctx.font = "bold 62px Arial";
  ctx.fillText("JIBRIL", 600, 92);
  ctx.font = "24px Arial";
  ctx.fillStyle = "#83caff";
  ctx.fillText("MESSENGER BOT  •  ANGEL SYSTEM", 600, 132);
  ctx.font = "bold 30px Arial";
  ctx.direction = "rtl";
  ctx.fillStyle = "#ffffff";
  ctx.fillText("بطاقة معلومات جبريل", 600, 190);

  const cards = [
    { x: 70, y: 235, w: 500, h: 150, label: "مدة تشغيل البوت", value: formatDuration(Date.now() - started) },
    { x: 630, y: 235, w: 500, h: 150, label: "استهلاك الذاكرة الفعلية", value: formatBytes(metrics.rss) },
    { x: 70, y: 415, w: 500, h: 150, label: "ذاكرة JavaScript", value: `${formatBytes(metrics.heapUsed)} / ${formatBytes(metrics.heapTotal)}` },
    { x: 630, y: 415, w: 500, h: 150, label: "معالج النظام · متوسط الحمل", value: metrics.cpu.join(" / ") }
  ];

  for (const card of cards) {
    roundedRect(ctx, card.x, card.y, card.w, card.h, 26);
    ctx.fillStyle = "rgba(13,39,70,.86)";
    ctx.fill();
    ctx.strokeStyle = "rgba(103,190,255,.48)";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.textAlign = "center";
    ctx.direction = "rtl";
    ctx.font = "24px Arial";
    ctx.fillStyle = "#9bcdf3";
    ctx.fillText(card.label, card.x + card.w / 2, card.y + 48);
    ctx.direction = "ltr";
    ctx.font = "bold 34px Arial";
    ctx.fillStyle = "#ffffff";
    ctx.fillText(card.value, card.x + card.w / 2, card.y + 105);
  }

  ctx.textAlign = "center";
  ctx.direction = "rtl";
  ctx.font = "21px Arial";
  ctx.fillStyle = "#a9c7e4";
  ctx.fillText(`الجلسة ${sessionId}  •  Node.js ${process.version}  •  ${os.type()} ${os.arch()}`, 600, 630);
  ctx.direction = "ltr";
  ctx.font = "bold 24px Arial";
  ctx.fillStyle = "#73c7ff";
  ctx.fillText("JIBRIL  •  BY SHADOW", 600, 680);
  return canvas.toBuffer("image/png");
}

module.exports = async (api, event, args, startTime) => {
  const threadID = String(event?.threadID || "");
  if (!threadID) return;

  const started = Number(startTime) || Date.now();
  const metrics = getMetrics();
  const sessionId = /^[12]$/.test(String(process.env.JIBRIL_SESSION_ID || "1"))
    ? String(process.env.JIBRIL_SESSION_ID || "1") : "1";

  const fallback = [
    "╭━━━〔 👼 جبريل · INFORMATION 〕━━━╮",
    `⏱️ مدة التشغيل: ${formatDuration(Date.now() - started)}`,
    `🧩 الجلسة: ${sessionId}  |  PID: ${process.pid}`,
    `🧠 الذاكرة: ${formatBytes(metrics.rss)}  |  Heap: ${formatBytes(metrics.heapUsed)} / ${formatBytes(metrics.heapTotal)}`,
    `⚙️ الأنوية: ${metrics.cores}  |  حمل النظام: ${metrics.cpu.join(" / ")}`,
    `🖥️ Node.js: ${process.version}  |  ${os.type()} ${os.release()}`,
    "╰━━━━━━━━━━━━━━━━━━━━━━╯"
  ].join("\n");

  if (!createCanvas) return sendMsg(api, fallback, threadID, event?.messageID);

  const file = path.join(os.tmpdir(), `jibril-info-${process.pid}-${Date.now()}.png`);
  try {
    const startedDate = Number(startTime) || Date.now();
    fs.writeFileSync(file, drawInfoCard(metrics, startedDate, sessionId));
    await sendMsg(api, {
      body: "👼 جبريل — بطاقة معلومات النظام والتشغيل",
      attachment: fs.createReadStream(file)
    }, threadID, event?.messageID);
  } catch (error) {
    console.error("[INFO CARD]", error?.stack || error);
    await sendMsg(api, fallback, threadID, event?.messageID).catch(() => null);
  } finally {
    try { fs.rmSync(file, { force: true }); } catch {}
  }
};

module.exports.aliases = ["info", "معلومات", "معلوماتي"];
module.exports._internals = { formatDuration, formatBytes, getMetrics, drawInfoCard };
