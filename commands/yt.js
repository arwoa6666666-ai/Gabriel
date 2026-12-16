
"use strict";

const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const MAX_MINUTES = 18;
const MAX_SECONDS = MAX_MINUTES * 60;
const MAX_FILE_SIZE = 24 * 1024 * 1024;
const DOWNLOAD_TIMEOUT = 6 * 60 * 1000;

// مجلد مؤقت للنظام: يعمل على Termux وRailway
const CACHE_DIR = path.join(os.tmpdir(), "jibril-yt-cache");

function send(api, payload, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let done = false;

    const callback = (error, info) => {
      if (done) return;
      done = true;
      if (error) reject(error);
      else resolve(info || null);
    };

    try {
      const result = api.sendMessage(
        payload,
        String(threadID),
        callback,
        replyTo ? String(replyTo) : undefined
      );

      if (result && typeof result.then === "function") {
        result.then(info => callback(null, info), callback);
      }
    } catch (error) {
      callback(error);
    }
  });
}

function getQuery(event, args) {
  const body = String(event?.body || "").trim();

  if (body) {
    const index = body.search(/\s/);
    return index < 0 ? "" : body.slice(index).trim();
  }

  return Array.isArray(args) ? args.join(" ").trim() : "";
}

function formatTime(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remaining = seconds % 60;
  return `${minutes}:${String(remaining).padStart(2, "0")}`;
}

function resolveYtDlp() {
  const candidates = [
    process.env.YT_DLP_PATH,
    process.env.PREFIX
      ? path.join(process.env.PREFIX, "bin", "yt-dlp")
      : null,
    "/usr/local/bin/yt-dlp",
    "/usr/bin/yt-dlp"
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch (_) {}
  }

  return "yt-dlp";
}

function cleanFile(file) {
  try {
    if (file && fs.existsSync(file)) {
      fs.rmSync(file, { force: true });
    }
  } catch (_) {}
}

function downloadAudio(url, stem) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(CACHE_DIR, { recursive: true });

    const output = path.join(CACHE_DIR, `${stem}.%(ext)s`);
    const finalPath = path.join(CACHE_DIR, `${stem}.mp3`);

    const args = [
      url,
      "--no-playlist",
      "--force-ipv4",
      "--no-warnings",
      "--no-progress",
      "--no-part",
      "--socket-timeout", "30",
      "--retries", "3",
      "--match-filter", `duration <= ${MAX_SECONDS}`,
      "-x",
      "--audio-format", "mp3",
      "--audio-quality", "7",
      "-o", output
    ];

    let stderr = "";
    let settled = false;
    let timer;

    const finish = (error, result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(result);
    };

    let proc;

    try {
      proc = spawn(resolveYtDlp(), args, {
        cwd: CACHE_DIR,
        stdio: ["ignore", "ignore", "pipe"]
      });
    } catch (error) {
      return finish(error);
    }

    proc.stderr.on("data", chunk => {
      stderr = (stderr + chunk.toString()).slice(-4000);
    });

    proc.once("error", error => {
      if (error.code === "ENOENT") {
        finish(new Error("yt-dlp غير مثبت على الخادم."));
      } else {
        finish(error);
      }
    });

    proc.once("close", code => {
      if (code !== 0 || !fs.existsSync(finalPath)) {
        return finish(
          new Error(stderr.trim().slice(-600) || "فشل تحميل الأغنية.")
        );
      }

      const size = fs.statSync(finalPath).size;

      if (size > MAX_FILE_SIZE) {
        cleanFile(finalPath);
        return finish(new Error("SIZE_LIMIT"));
      }

      finish(null, finalPath);
    });

    timer = setTimeout(() => {
      try {
        proc.kill("SIGKILL");
      } catch (_) {}
      finish(new Error("انتهت مهلة تحميل الأغنية."));
    }, DOWNLOAD_TIMEOUT);
  });
}

module.exports = async function (
  api,
  event,
  args,
  startTime,
  loadData,
  saveData,
  automicTimers,
  config,
  hostingInfo,
  botSentMessages,
  BOT_ID,
  builtInCommandNames = [],
  customCommandNames = [],
  commands = {},
  access = {}
) {
  const threadID = String(event?.threadID || "");
  const messageID = event?.messageID;
  const query = getQuery(event, args);

  if (!threadID) return;

  if (!query) {
    return send(
      api,
      "🎵 اكتب اسم الأغنية.\nمثال: /yt Faded Alan Walker",
      threadID,
      messageID
    );
  }

  let yts;

  try {
    yts = require("yt-search");
  } catch (_) {
    return send(
      api,
      "مكتبة yt-search غير مثبتة. نفّذ npm install yt-search",
      threadID,
      messageID
    );
  }

  let waitMessage = null;
  let filePath = null;

  const stem =
    `jibril_${process.pid}_${Date.now()}_${crypto.randomBytes(4).toString("hex")}`;

  try {
    waitMessage = await send(
      api,
      `🔎 أبحث عن الأغنية: ${query}`,
      threadID,
      messageID
    ).catch(() => null);

    const result = await yts(query);
    const videos = Array.isArray(result?.videos) ? result.videos : [];

    const video = videos.find(item =>
      item?.url &&
      Number(item.seconds) > 0 &&
      Number(item.seconds) <= MAX_SECONDS
    );

    if (!video) {
      throw new Error(
        videos.length
          ? `لم أجد نتيجة لا تتجاوز ${MAX_MINUTES} دقيقة.`
          : "لم أجد نتائج للبحث."
      );
    }

    if (waitMessage?.messageID && typeof api.unsendMessage === "function") {
      api.unsendMessage(waitMessage.messageID, () => {});
    }

    waitMessage = await send(
      api,
      `⬇️ جاري تجهيز الصوت:\n${video.title}`,
      threadID,
      messageID
    ).catch(() => null);

    filePath = await downloadAudio(video.url, stem);

    if (!fs.existsSync(filePath)) {
      throw new Error("لم يتم العثور على ملف الصوت.");
    }

    if (waitMessage?.messageID && typeof api.unsendMessage === "function") {
      api.unsendMessage(waitMessage.messageID, () => {});
    }
    waitMessage = null;

    await send(
      api,
      {
        body:
          `🎵 ${video.title}\n` +
          `🎤 ${video.author?.name || "غير معروف"}\n` +
          `⏱ ${formatTime(video.seconds)}`,
        attachment: fs.createReadStream(filePath)
      },
      threadID,
      messageID
    );

  } catch (error) {
    console.error("[JIBRIL YT]", error?.stack || error);

    if (waitMessage?.messageID && typeof api.unsendMessage === "function") {
      api.unsendMessage(waitMessage.messageID, () => {});
    }

    const message = error.message === "SIZE_LIMIT"
      ? "حجم الملف تجاوز 24MB، لا يمكن إرساله."
      : `تعذر تجهيز الأغنية:\n${String(error.message || error).slice(0, 400)}`;

    await send(api, message, threadID, messageID).catch(() => {});
  } finally {
    cleanFile(filePath);
  }
};

module.exports.aliases = ["يوتيوب", "اغنية", "أغنية"];

