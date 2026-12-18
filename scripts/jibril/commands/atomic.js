"use strict";

const rooms = new Map();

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
      resolve(e ? null : v);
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
  const r = rooms.get(String(tid));
  if (!r) return false;
  r.stopped = true;
  clearTimeout(r.timer);
  rooms.delete(String(tid));
  return true;
}

function startRoom(api, tid, room) {
  stop(tid);
  const r = { api, tid: String(tid), room, stopped: false, timer: null };
  rooms.set(r.tid, r);

  const tick = async () => {
    if (r.stopped) return;
    await send(api, r.tid, room.message);
    if (!r.stopped) {
      r.timer = setTimeout(tick, room.interval);
      r.timer.unref?.();
    }
  };

  r.timer = setTimeout(tick, room.interval);
  r.timer.unref?.();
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
  data.atomic ||= {};
  const cfg = data.atomic.rooms ||= {};
  const room = cfg[tid] ||= {
    message: "",
    interval: 60000,
    enabled: false
  };

  const rest = args.slice(1);
  const key = String(rest[0] || "").toLowerCase();
  const reply = m => send(api, tid, m);

  if (!rest.length) {
    return reply(
      "⚛️ ATOMIC\n" +
      "/atomic رسالة <النص> — حفظ الرسالة\n" +
      "/atomic timer 60s — الفاصل\n" +
      "/atomic on — تشغيل\n" +
      "/atomic off — إيقاف\n" +
      "/atomic info — الحالة"
    );
  }

  if (["رساله", "رسالة", "message", "msg"].includes(key)) {
    room.message = rest.slice(1).join(" ").trim();
    await saveData(data);
    return reply(room.message ? "✅ تم حفظ رسالة Atomic." : "أرسل نص الرسالة.");
  }

  if (["timer", "مؤقت", "موقت"].includes(key)) {
    const ms = parse(rest[1]);
    if (!ms) return reply("مثال: /atomic timer 60s أو 2m");
    room.interval = ms;
    await saveData(data);
    return reply(`✅ الفاصل ${Math.round(ms / 1000)} ثانية.`);
  }

  if (["on", "تشغيل"].includes(key)) {
    if (!room.message) return reply("احفظ الرسالة أولاً.");
    room.enabled = true;
    startRoom(api, tid, room);
    await saveData(data);
    return reply("✅ Atomic يعمل.");
  }

  if (["off", "ايقاف", "إيقاف"].includes(key)) {
    stop(tid);
    room.enabled = false;
    await saveData(data);
    return reply("🛑 تم إيقاف Atomic.");
  }

  if (["info", "معلومات"].includes(key)) {
    return reply(
      `Atomic: ${rooms.has(tid) ? "يعمل" : "متوقف"}\n` +
      `الفاصل: ${Math.round(room.interval / 1000)} ثانية`
    );
  }

  return reply("أمر غير معروف. استخدم /atomic للمساعدة.");
};

module.exports.resumeAll = async ({ api, loadData }) => {
  const data = (await loadData()) || {};
  const savedRooms = data.atomic?.rooms || {};

  for (const [tid, room] of Object.entries(savedRooms)) {
    if (!/^\d{5,25}$/.test(tid)) continue;
    if (!room || room.enabled !== true || !room.message) continue;
    if (!Number.isFinite(Number(room.interval)) ||
        Number(room.interval) < 15000 ||
        Number(room.interval) > 3600000) continue;

    startRoom(api, tid, room);
    console.log(`[ATOMIC] restored room ${tid}`);
  }
};

module.exports.stopAll = () => {
  for (const tid of [...rooms.keys()]) stop(tid);
};

module.exports._parseInterval = parse;
