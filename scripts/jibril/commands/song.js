"use strict";

const commandCard = require("../command-card");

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
  const candidates = [];
  const seen = new Set();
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
    if (!url || seen.has(url)) continue;
    seen.add(url);
    candidates.push({
      videoId: id,
      title: String(entry.title || "أغنية بدون عنوان"),
      seconds,
      timestamp: formatDuration(seconds),
      url,
      source
    });
  }
  return candidates;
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
    const prefix = String((await loadData())?.prefix || "/");
    return reply(commandCard({
      title: "SONG SYSTEM",
      description: "البحث عن الأغاني وإرسال الملف الصوتي داخل المحادثة.",
      usage: [
        `${prefix}اغنية <اسم الأغنية> — البحث والإرسال`,
        `${prefix}song <اسم الأغنية> — الاسم البديل للأمر`
      ],
      notes: [
        "يبحث في YouTube وSoundCloud.",
        "الحد الأقصى لمدة المقطع 10 دقائق وحجم الملف 25 ميغابايت.",
        "يتطلب yt-dlp وFFmpeg على خادم التشغيل."
      ]
    }));
  }
  if (busy) return reply("⏳ يوجد تحميل جارٍ، انتظر حتى ينتهي.");

  busy = true;
  let directory = "";
  try {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-song-"));
    const sources = ["youtube", "soundcloud"];
    const failures = [];
    let candidatesTried = 0;

    for (const source of sources) {
      let candidates = [];
      try {
        candidates = await search(query, source);
      } catch (error) {
        failures.push(`${source}: ${error.message}`);
        console.warn(`[SONG] ${source} search failed:`, error.message);
        continue;
      }

      for (const candidate of candidates) {
        candidatesTried += 1;
        if (candidatesTried === 1) {
          await reply(`🔎 وجدت: ${candidate.title}\\n⏱️ ${candidate.timestamp}\\n⏳ أتحقق من صلاحية المصدر...`);
        }
        fs.rmSync(directory, { recursive: true, force: true });
        directory = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-song-"));

        try {
          const file = await download(candidate.url, directory);
          const stat = fs.statSync(file);
          if (stat.size > MAX_BYTES) {
            throw new Error("حجم الملف أكبر من 25 ميغابايت.");
          }
          await send(api, {
            body: `🕊️ ${candidate.title}\\n⏱️ ${candidate.timestamp}\\nالمصدر: ${source === "youtube" ? "YouTube" : "SoundCloud"}`,
            attachment: fs.createReadStream(file)
          }, threadID, event?.messageID);
          return;
        } catch (error) {
          const reason = String(error?.message || error).slice(0, 180);
          failures.push(`${source} / ${candidate.title}: ${reason}`);
          console.warn(`[SONG] Skipping unavailable ${source} result:`, reason);
        }
      }
    }

    const detail = failures.slice(-3).join(" | ");
    throw new Error(
      candidatesTried
        ? `جُرّبت ${candidatesTried} نتائج ولم أجد ملفًا قابلًا للتنزيل. ${detail}`
        : "لم أجد نتائج مناسبة على YouTube أو SoundCloud."
    );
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
