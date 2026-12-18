"use strict";

// أغنية: أول نتيجة مناسبة من يوتيوب، تُحوَّل إلى mp3 وتُرسل في المحادثة.
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { execFile } = require("node:child_process");

const MAX_SECONDS = 10 * 60;
const MAX_BYTES = 25 * 1024 * 1024;
let busy = false;

function send(api, message, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let done = false;
    const finish = (error, info) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      error ? reject(error) : resolve(info);
    };
    const timer = setTimeout(() => finish(new Error("انتهت مهلة الإرسال")), 120000);
    try {
      const result = api.sendMessage(message, String(threadID), finish, replyTo);
      if (result?.then) result.then(info => finish(null, info), finish);
    } catch (error) { finish(error); }
  });
}

function extractInitialData(html) {
  const source = String(html || "");
  const marker = /(?:var\s+ytInitialData|window\["ytInitialData"\]|ytInitialData)\s*=\s*/.exec(source);
  if (!marker) throw new Error("لم أتمكن من قراءة نتائج YouTube.");
  const start = source.indexOf("{", marker.index + marker[0].length);
  if (start < 0) throw new Error("استجابة YouTube غير مكتملة.");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < source.length; index++) {
    const char = source[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) {
      return JSON.parse(source.slice(start, index + 1));
    }
  }
  throw new Error("تعذر تحليل نتائج YouTube.");
}

function parseDuration(value) {
  const parts = String(value || "").match(/\d+/g);
  if (!parts || parts.length > 3) return 0;
  return parts.reduce((total, part) => total * 60 + Number(part), 0);
}

function formatDuration(seconds) {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")}`;
}

function collectVideos(data) {
  const videos = [];
  const stack = [data];
  let inspected = 0;
  while (stack.length && inspected < 120000) {
    const value = stack.pop();
    inspected++;
    if (!value || typeof value !== "object") continue;
    if (!Array.isArray(value) && value.videoRenderer) {
      const renderer = value.videoRenderer;
      const videoId = String(renderer.videoId || "");
      const title = renderer.title?.runs?.map(run => run.text || "").join("") || renderer.title?.simpleText || "";
      const timestamp = renderer.lengthText?.simpleText || "";
      const seconds = parseDuration(timestamp);
      if (videoId && title && seconds > 0) videos.push({
        videoId, title: String(title), seconds, timestamp: formatDuration(seconds),
        url: `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`
      });
    }
    for (const child of Object.values(value)) {
      if (child && typeof child === "object") stack.push(child);
    }
  }
  return videos;
}

async function search(query) {
  const axios = require("axios");
  const response = await axios.get("https://www.youtube.com/results", {
    params: { search_query: String(query).slice(0, 160) },
    timeout: 20000,
    maxRedirects: 5,
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36",
      "Accept-Language": "ar,en-US;q=0.9,en;q=0.8"
    },
    responseType: "text"
  });
  const data = extractInitialData(response.data);
  return collectVideos(data).find(video => video.seconds <= MAX_SECONDS) || null;
}

function download(url, directory) {
  const args = [
    "--js-runtimes", "node", "--no-playlist", "--no-warnings", "-x", "--audio-format", "mp3", "--audio-quality", "5",
    "--max-filesize", "60M", "-o", path.join(directory, "audio.%(ext)s"), "--", url
  ];
  return new Promise((resolve, reject) => {
    execFile(process.env.YTDLP_PATH || "yt-dlp", args, { timeout: 180000, maxBuffer: 1024 * 1024 }, (error, stdout, stderr) => {
      if (error) return reject(new Error(String(stderr || error.message).trim().split("\n").pop().slice(0, 200)));
      resolve(path.join(directory, "audio.mp3"));
    });
  });
}

const tools = { search, download };

module.exports = async (api, event, args, startTime, loadData, saveData, timers, config, host, sent, botID, builtins, customs, commands, access = {}) => {
  if (access.isDeveloper !== true) return;
  const threadID = String(event?.threadID || "");
  if (!threadID) return;
  const reply = text => send(api, text, threadID, event?.messageID).catch(() => {});
  const query = args.slice(1).join(" ").trim();
  if (!query) return reply("🎵 اكتب اسم الأغنية بعد الأمر، مثال: /اغنية فيروز نسم علينا الهوى");
  if (busy) return reply("⏳ يوجد تحميل جارٍ، انتظر حتى ينتهي.");

  busy = true;
  let directory = "";
  try {
    const video = await tools.search(query);
    if (!video) return await reply("❌ لم أجد نتيجة مدتها أقل من 10 دقائق.");
    await reply(`🔎 ${video.title} (${video.timestamp})\nجارٍ التحميل...`);
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "jibril-song-"));
    const file = await tools.download(video.url, directory);
    if (fs.statSync(file).size > MAX_BYTES) return await reply("❌ الملف أكبر من 25 ميغابايت.");
    await send(api, { body: `🕊️ ${video.title}`, attachment: fs.createReadStream(file) }, threadID, event?.messageID);
  } catch (error) {
    console.error("[SONG]", error?.message || error);
    await reply(`❌ تعذر إرسال الأغنية.\nالسبب: ${String(error?.message || error).slice(0, 160)}`);
  } finally {
    busy = false;
    if (directory) fs.rmSync(directory, { recursive: true, force: true });
  }
};

module.exports.aliases = ["song", "اغنية", "أغنية", "اغنيه"];
module.exports._internals = { tools, extractInitialData, parseDuration, collectVideos };
