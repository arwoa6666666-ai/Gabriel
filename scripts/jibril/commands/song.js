"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const MAX_SECONDS = 10 * 60;
const MAX_BYTES = 25 * 1024 * 1024;
let busy = false;

const YTDLP = process.env.YTDLP_PATH || "yt-dlp";

function runYtDlp(args, timeout = 60000, maxBuffer = 8 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    execFile(
      YTDLP,
      args,
      { timeout, maxBuffer, encoding: "utf8" },
      (error, stdout, stderr) => {
        if (error) {
          const details = String(stderr || error.message || "خطأ غير معروف")
            .trim()
            .split("\n")
            .filter(Boolean)
            .slice(-3)
            .join(" | ");
          return reject(new Error(details.slice(0, 300)));
        }
        resolve(stdout);
      }
    );
  });
}

function send(api, message, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, info) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(info);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة إرسال الرسالة")), 120000);
    try {
      const result = api.sendMessage(message, String(threadID), finish, replyTo);
      if (result && typeof result.then === "function") {
        result.then(info => finish(null, info), finish);
      }
    } catch (error) {
      finish(error);
    }
  });
}

function parseDuration(value) {
  if (typeof value === "string" && value.includes(":")) {
    const parts = value.split(":");
    if (parts.length < 2 || parts.length > 3 ||
        parts.some(part => !/^\d+$/.test(part))) return 0;
    const numbers = parts.map(Number);
    const seconds = numbers.reduce((total, part) => total * 60 + part, 0);
    return Number.isSafeInteger(seconds) && seconds > 0 ? seconds : 0;
  }
  const seconds = Number(value);
  return Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

async function search(query, source = "youtube") {
  const prefix = source === "soundcloud" ? "scsearch10:" : "ytsearch10:";
  const output = await runYtDlp([
    "--force-ipv4",
    "--dump-single-json",
    "--flat-playlist",
    "--no-warnings",
    "--skip-download",
    "--playlist-end", "10",
    "--",
    `${prefix}${String(query).trim().slice(0, 160)}`
  ]);

  let data;
  try {
    data = JSON.parse(output);
  } catch {
    throw new Error("تعذر قراءة نتائج البحث.");
  }

  const entries = Array.isArray(data.entries) ? data.entries : [];
  for (const entry of entries) {
    const seconds = parseDuration(entry.duration);
    const id = String(entry.id || "").trim();
    if (!id || seconds <= 0 || seconds > MAX_SECONDS) continue;

    const directUrl = String(entry.webpage_url || entry.original_url || entry.url || "");
    const url = /^https?:\/\//i.test(directUrl)
      ? directUrl
      : source === "youtube"
        ? `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`
        : "";

    if (!url) continue;
    return {
      videoId: id,
      title: String(entry.title || "أغنية بدون عنوان"),
      seconds,
      timestamp: formatDuration(seconds),
      url,
      source
    };
  }
  return null;
}

async function download(url, directory) {
  const outputTemplate = path.join(directory, "audio.%(ext)s");
  await runYtDlp([
    "--force-ipv4",
    "--js-runtimes", "node",
    "--no-playlist",
    "--no-warnings",
    "--no-overwrites",
    "--sleep-requests", "1",
    "--sleep-interval", "2",
    "--max-sleep-interval", "5",
    "--extract-audio",
    "--audio-format", "mp3",
    "--audio-quality", "5",
    "--max-filesize", "60M",
    "--output", outputTemplate,
    "--",
    url
  ], 240000, 2 * 1024 * 1024);

  const file = path.join(directory, "audio.mp3");
  if (!fs.existsSync(file)) {
    throw new Error("لم يتم إنشاء ملف MP3. تحقق من تثبيت FFmpeg.");
  }
  const stat = fs.statSync(file);
  if (!stat.isFile() || stat.size === 0) {
    throw new Error("ملف الأغنية فارغ أو غير صالح.");
  }
  return file;
}

module.exports = async (
  api, event, args, startTime, loadData, saveData, timers, config, host,
  sent, botID, builtins, customs, commands, access = {}
) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;

  const reply = message =>
    send(api, message, threadID, event?.messageID).catch(error => {
      console.error("[SONG REPLY]", error.message);
    });

  const query = args.slice(1).join(" ").trim();
  if (!query) {
    return reply("🎵 اكتب اسم الأغنية بعد الأمر.\nمثال: /اغنية فيروز نسم علينا الهوى");
  }
  if (busy) return reply("⏳ يوجد تحميل جارٍ، انتظر حتى ينتهي.");

  busy = true;
  let directory = "";
  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-song-"));
    let video = null;
    let youtubeError = null;

    try {
      video = await search(query, "youtube");
    } catch (error) {
      youtubeError = error;
      console.warn("[SONG] YouTube search unavailable:", error.message);
    }

    if (video) {
      await reply(`🔎 ${video.title}\n⏱️ المدة: ${video.timestamp}\n⏳ جارٍ تجهيز الأغنية...`);
      try {
        const file = await download(video.url, directory);
        const stat = fs.statSync(file);
        if (stat.size > MAX_BYTES) {
          throw new Error("حجم الأغنية أكبر من 25 ميغابايت.");
        }
        await send(api, {
          body: `🕊️ ${video.title}\n⏱️ ${video.timestamp}`,
          attachment: fs.createReadStream(file)
        }, threadID, event?.messageID);
        return;
      } catch (error) {
        youtubeError = error;
        console.warn("[SONG] YouTube download unavailable; trying SoundCloud:", error.message);
        fs.rmSync(directory, { recursive: true, force: true });
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-song-"));
      }
    }

    const alternate = await search(query, "soundcloud");
    if (!alternate) {
      throw youtubeError || new Error("لم أجد نتيجة مناسبة على YouTube أو SoundCloud.");
    }

    await reply(`🎧 وجدت بديلاً على SoundCloud: ${alternate.title}\n⏱️ المدة: ${alternate.timestamp}\n⏳ جارٍ التحميل...`);
    const file = await download(alternate.url, directory);
    const stat = fs.statSync(file);
    if (stat.size > MAX_BYTES) {
      throw new Error("حجم الملف أكبر من 25 ميغابايت.");
    }

    await send(api, {
      body: `🕊️ ${alternate.title}\n⏱️ ${alternate.timestamp}\nالمصدر: SoundCloud`,
      attachment: fs.createReadStream(file)
    }, threadID, event?.messageID);
  } catch (error) {
    console.error("[SONG]", error?.stack || error);
    await reply(
      `❌ تعذر تحميل أو إرسال الأغنية.\nالسبب: ${String(error?.message || error).slice(0, 220)}`
    );
  } finally {
    busy = false;
    if (directory) {
      try {
        fs.rmSync(directory, { recursive: true, force: true });
      } catch (error) {
        console.error("[SONG CLEANUP]", error.message);
      }
    }
  }
};

module.exports.aliases = ["song", "اغنية", "أغنية", "اغنيه"];
module.exports._internals = { search, download, parseDuration, formatDuration };
