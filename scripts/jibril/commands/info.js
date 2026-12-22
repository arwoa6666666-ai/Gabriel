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

  // خلفية هالة سماوية متعددة الطبقات
  const aura = ctx.createRadialGradient(0, -42, 18, 0, -42, 190);
  aura.addColorStop(0, "rgba(111,204,255,.32)");
  aura.addColorStop(.58, "rgba(52,139,226,.13)");
  aura.addColorStop(1, "rgba(20,65,125,0)");
  ctx.fillStyle = aura;
  ctx.beginPath(); ctx.arc(0, -42, 190, 0, Math.PI * 2); ctx.fill();

  // حلقة النور
  ctx.save();
  ctx.shadowColor = "#58c5ff"; ctx.shadowBlur = 28;
  ctx.strokeStyle = "#d8f3ff"; ctx.lineWidth = 7;
  ctx.beginPath(); ctx.ellipse(0, -133, 59, 17, -.08, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = "rgba(91,190,255,.85)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.ellipse(0, -133, 73, 22, -.08, 0, Math.PI * 2); ctx.stroke();
  ctx.restore();

  // الأجنحة: طبقات ريش كبيرة ثم ريش مفصل
  for (const side of [-1, 1]) {
    ctx.save(); ctx.scale(side, 1);
    ctx.shadowColor = "rgba(114,198,255,.45)"; ctx.shadowBlur = 17;
    const wing = ctx.createLinearGradient(-150, -120, -12, 45);
    wing.addColorStop(0, "#ffffff"); wing.addColorStop(.42, "#c9eaff"); wing.addColorStop(1, "#559bd8");
    ctx.fillStyle = wing; ctx.strokeStyle = "#e8f8ff"; ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-12, -73);
    ctx.bezierCurveTo(-72, -142, -164, -139, -178, -62);
    ctx.bezierCurveTo(-187, -15, -145, 25, -85, 58);
    ctx.bezierCurveTo(-103, 5, -66, -28, -12, -73);
    ctx.closePath(); ctx.fill(); ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const x = -22 - i * 13, y = -70 + i * 10;
      ctx.beginPath();
      ctx.moveTo(-17, -68 + i * 3);
      ctx.bezierCurveTo(x - 24, y - 39, x - 63, y - 16, x - 92, y + 25);
      ctx.quadraticCurveTo(x - 48, y + 5, -17, -54 + i * 4);
      ctx.closePath();
      ctx.fillStyle = i % 2 ? "#d7efff" : "#f8fdff";
      ctx.fill(); ctx.strokeStyle = "rgba(92,161,220,.6)"; ctx.lineWidth = 1.4; ctx.stroke();
    }
    ctx.restore();
  }

  // عباءة ملكية زرقاء ودرع فضي
  const robe = ctx.createLinearGradient(-58, -20, 65, 170);
  robe.addColorStop(0, "#f7fcff"); robe.addColorStop(.24, "#b7dcf8");
  robe.addColorStop(.52, "#2867a8"); robe.addColorStop(1, "#071d42");
  ctx.fillStyle = robe; ctx.strokeStyle = "#e5f7ff"; ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(-24, -29); ctx.lineTo(-53, 34); ctx.lineTo(-86, 154);
  ctx.quadraticCurveTo(0, 184, 86, 154); ctx.lineTo(53, 34); ctx.lineTo(24, -29);
  ctx.closePath(); ctx.fill(); ctx.stroke();

  // الوجه والرقبة
  ctx.shadowColor = "rgba(100,190,255,.4)"; ctx.shadowBlur = 12;
  ctx.fillStyle = "#f2d9cb";
  ctx.beginPath(); ctx.ellipse(0, -65, 24, 34, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#e8c6b8";
  ctx.fillRect(-9, -39, 18, 22);

  // شعر داكن متدرج مع خصلات واضحة
  const hair = ctx.createLinearGradient(-25, -115, 28, -50);
  hair.addColorStop(0, "#101a31"); hair.addColorStop(.55, "#263b5c"); hair.addColorStop(1, "#080e1c");
  ctx.fillStyle = hair;
  ctx.beginPath();
  ctx.moveTo(-26, -65); ctx.quadraticCurveTo(-43, -116, -4, -119);
  ctx.quadraticCurveTo(35, -123, 29, -78); ctx.lineTo(19, -48);
  ctx.lineTo(9, -75); ctx.lineTo(-2, -55); ctx.lineTo(-12, -79);
  ctx.lineTo(-25, -54); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(169,220,255,.8)"; ctx.lineWidth = 2;
  for (let i = 0; i < 4; i++) {
    ctx.beginPath(); ctx.moveTo(-20 + i * 10, -105);
    ctx.quadraticCurveTo(-10 + i * 8, -83, -18 + i * 11, -67); ctx.stroke();
  }

  // ياقة فضية وجوهرة زرقاء
  ctx.strokeStyle = "#eaf8ff"; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(-22, -28); ctx.lineTo(0, 8); ctx.lineTo(22, -28); ctx.stroke();
  ctx.fillStyle = "#69d7ff"; ctx.shadowColor = "#54caff"; ctx.shadowBlur = 20;
  ctx.beginPath(); ctx.moveTo(0, -4); ctx.lineTo(11, 9); ctx.lineTo(0, 25); ctx.lineTo(-11, 9); ctx.closePath(); ctx.fill();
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
