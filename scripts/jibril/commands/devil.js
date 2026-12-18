"use strict";

const rooms = new Map();

const norm = s => String(s || "").trim().toLowerCase()
  .replace(/[أإآ]/g, "ا").replace(/ة/g, "ه");

function parse(s) {
  const m = /^(\d+)(s|m)$/i.exec(String(s || ""));
  if (!m) return 0;
  const n = Number(m[1]);
  const ms = n * (m[2].toLowerCase() === "s" ? 1000 : 60000);
  return Number.isFinite(ms) && ms >= 15000 && ms <= 3600000 ? ms : 0;
}

function send(api, tid, body) {
  return new Promise(resolve => {
    let done = false;
    const finish = (e, v) => {
      if (done) return;
      done = true;
      clearTimeout(t);
      resolve(!e ? v : null);
    };
    const t = setTimeout(() => finish(new Error("timeout")), 15000);
    try {
      const r = api.sendMessage(body, String(tid), (e, v) => finish(e, v));
      if (r?.then) r.then(v => finish(null, v), finish);
    } catch (e) {
      finish(e);
    }
  });
}

function stop(tid) {
  const key = String(tid);
  const r = rooms.get(key);
  if (!r) return false;
  r.stopped = true;
  clearTimeout(r.timer);
  clearInterval(r.watch);
  rooms.delete(key);
  return true;
}

function schedule(r) {
  clearTimeout(r.timer);
  if (r.stopped || !r.enabled || r.paused) return;

  r.timer = setTimeout(async () => {
    if (r.stopped || r.paused) return;
    await send(r.api, r.tid, r.message);
    schedule(r);
  }, r.interval);

  r.timer.unref?.();
}

function startRoom(api, tid, message, interval) {
  stop(tid);

  const r = {
    api,
    tid: String(tid),
    message,
    interval,
    enabled: true,
    paused: false,
    stopped: false,
    timer: null,
    watch: null,
    lastHuman: Date.now()
  };

  rooms.set(r.tid, r);
  schedule(r);

  r.watch = setInterval(() => {
    if (!r.stopped && !r.paused &&
        Date.now() - r.lastHuman >= 16 * 60 * 1000) {
      r.paused = true;
      clearTimeout(r.timer);
      console.log(`[DEVIL] ${r.tid}: paused after inactivity`);
    }
  }, 5000);

  r.watch.unref?.();
  return r;
}

module.exports = async (
  api, event, args, startTime, loadData, saveData, timers,
  config, host, sent, botID, builtins, customs, commands, access = {}
) => {
  if (access.isDeveloper !== true) return;

  const tid = String(event?.threadID || "");
  if (!tid) return;

  const data = (await loadData()) || {};
  data.devil ||= {};
  const d = data.devil;
  const rest = args.slice(1);
  const key = norm(rest[0]);
  const reply = m => send(api, tid, m);

  if (!rest.length) {
    return reply(
      "😈 DEVIL\n" +
      "/devil <النص> — حفظ الرسالة\n" +
      "/devil مؤقت 30s — تحديد الفاصل (15 ثانية إلى ساعة)\n" +
      "/devil room — تشغيل هنا\n" +
      "/devil off — إيقاف هنا\n" +
      "/devil info — الحالة\n\n" +
      "يتوقف بعد 16 دقيقة من الخمول ويعود عند نشاط الأعضاء."
    );
  }

  if (
    ["رساله", "رسالة", "message", "msg"].includes(key) ||
    !["مؤقت", "موقت", "timer", "room", "روم", "تشغيل",
      "off", "ايقاف", "info", "معلومات", "حاله"].includes(key)
  ) {
    d.message = (
      ["رساله", "رسالة", "message", "msg"].includes(key)
        ? rest.slice(1) : rest
    ).join(" ").trim();

    await saveData(data);
    return reply(d.message ? "✅ تم حفظ الرسالة." : "أرسل نص الرسالة.");
  }

  if (["مؤقت", "موقت", "timer"].includes(key)) {
    const ms = parse(rest[1]);
    if (!ms) return reply("صيغة غير صحيحة. مثال: /devil مؤقت 30s أو 2m");

    d.interval = ms;
    await saveData(data);
    return reply(`✅ الفاصل: ${Math.round(ms / 1000)} ثانية.`);
  }

  if (["room", "روم", "تشغيل"].includes(key)) {
    if (!d.message || !d.interval) {
      return reply("احفظ الرسالة والفاصل أولاً.");
    }

    startRoom(api, tid, d.message, d.interval);
    d.rooms ||= {};
    d.rooms[tid] = true;
    await saveData(data);

    return reply("✅ تم تشغيل Devil هنا.");
  }

  if (["off", "ايقاف"].includes(key)) {
    stop(tid);
    if (d.rooms) delete d.rooms[tid];
    await saveData(data);
    return reply("🛑 تم إيقاف Devil.");
  }

  if (["info", "معلومات", "حاله"].includes(key)) {
    const active = rooms.has(tid);
    return reply(
      `Devil: ${active ? "يعمل" : "متوقف"}\n` +
      `الفاصل: ${d.interval ? Math.round(d.interval / 1000) + " ثانية" : "غير مضبوط"}`
    );
  }

  return reply("أمر غير معروف. استخدم /devil للمساعدة.");
};

module.exports.handleMessage = (event, botID) => {
  const tid = String(event?.threadID || "");
  const r = rooms.get(tid);

  if (!r || String(event?.senderID || "") === String(botID || "")) return;

  r.lastHuman = Date.now();

  if (r.paused) {
    r.paused = false;
    schedule(r);
    console.log(`[DEVIL] ${tid}: resumed after member activity`);
  }
};

module.exports.resumeAll = async ({ api, loadData }) => {
  const data = (await loadData()) || {};
  const d = data.devil || {};
  const savedRooms = d.rooms || {};

  const interval = Number(d.interval);

  if (
    !d.message ||
    !Number.isFinite(interval) ||
    interval < 15000 ||
    interval > 3600000
  ) return;

  for (const [tid, enabled] of Object.entries(savedRooms)) {
    if (enabled !== true || !/^\d{5,25}$/.test(tid)) continue;
    startRoom(api, tid, String(d.message), interval);
    console.log(`[DEVIL] restored room ${tid}`);
  }
};

module.exports.stopAll = () => {
  for (const tid of [...rooms.keys()]) stop(tid);
};

module.exports._parseInterval = parse;
