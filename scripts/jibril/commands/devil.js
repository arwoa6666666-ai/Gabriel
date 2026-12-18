"use strict";
const rooms = new Map();
const norm = s => String(s || "").trim().toLowerCase().replace(/[أإآ]/g,"ا").replace(/ة/g,"ه");
const parse = s => { const m = /^(\d+)(s|d|m)$/i.exec(String(s||"")); if (!m) return 0; const n=Number(m[1]); return Math.max(15000, Math.min(3600000, n*(m[2].toLowerCase()==="s"?1000:60000))); };
function send(api, tid, body) { return new Promise(resolve=>{ let done=false; const finish=(e,v)=>{if(done)return;done=true;clearTimeout(t);resolve(!e?v:null)}; const t=setTimeout(()=>finish(new Error("timeout")),15000); try { const r=api.sendMessage(body,String(tid),(e,v)=>finish(e,v)); if(r?.then)r.then(v=>finish(null,v),finish); } catch(e){finish(e);} }); }
function stop(tid){ const r=rooms.get(String(tid)); if(!r)return false; r.stopped=true; clearTimeout(r.timer); clearInterval(r.watch); rooms.delete(String(tid)); return true; }
function schedule(r){ clearTimeout(r.timer); if(r.stopped || !r.enabled || r.paused)return; r.timer=setTimeout(async()=>{ if(r.stopped||r.paused)return; await send(r.api,r.tid,r.message); schedule(r); },r.interval); }
module.exports = async (api,event,args,startTime,loadData,saveData,timers,config,host,sent,botID,builtins,customs,commands,access={})=>{
 if(access.isDeveloper!==true)return; const tid=String(event?.threadID||""); if(!tid)return;
 const data=(await loadData())||{}; data.devil ||= {}; const d=data.devil, rest=args.slice(1), key=norm(rest[0]); const reply=m=>send(api,tid,m);
 if(!rest.length)return reply("😈 DEVIL\n/devil <النص> — حفظ الرسالة\n/devil مؤقت 30s — تحديد الفاصل (15 ثانية إلى ساعة)\n/devil room — تشغيل هنا\n/devil off — إيقاف هنا\n/devil info — الحالة\n\nلا يخرج البوت من المجموعة تلقائياً؛ يتوقف بعد 16 دقيقة من الخمول ويعود عند نشاط الأعضاء.");
 if(["رساله","رسالة","message","msg"].includes(key) || !["مؤقت","موقت","timer","room","روم","تشغيل","off","ايقاف","إيقاف","info","معلومات","حاله","حالة"].includes(key)){ d.message=(["رساله","رسالة","message","msg"].includes(key)?rest.slice(1):rest).join(" ").trim(); await saveData(data); return reply(d.message?"✅ تم حفظ الرسالة.":"أرسل نص الرسالة."); }
 if(["مؤقت","موقت","timer"].includes(key)){ const ms=parse(rest[1]); if(!ms)return reply("صيغة غير صحيحة. مثال: /devil مؤقت 30s أو 2d"); d.interval=ms; await saveData(data); return reply(`✅ الفاصل: ${Math.round(ms/1000)} ثانية.`); }
 if(["room","روم","تشغيل"].includes(key)){ if(!d.message||!d.interval)return reply("احفظ الرسالة والفاصل أولاً."); stop(tid); const r={api,tid,message:d.message,interval:d.interval,paused:false,stopped:false,timer:null,lastHuman:Date.now(),watch:null}; rooms.set(tid,r); schedule(r); r.watch=setInterval(()=>{if(!r.stopped&&!r.paused&&Date.now()-r.lastHuman>=16*60*1000){r.paused=true;clearTimeout(r.timer);console.log(`[DEVIL] ${tid}: paused after inactivity; staying in group`);}},5000); r.watch.unref?.(); d.rooms ||= {}; d.rooms[tid]=true; await saveData(data); return reply("✅ تم تشغيل Devil هنا. لا توجد مغادرة تلقائية للمجموعة."); }
 if(["off","ايقاف","إيقاف"].includes(key)){ stop(tid); if(d.rooms)delete d.rooms[tid]; await saveData(data); return reply("🛑 تم إيقاف Devil."); }
 if(["info","معلومات","حاله","حالة"].includes(key))return reply(`Devil: ${rooms.has(tid)?"يعمل":"متوقف"}\nالفاصل: ${d.interval?Math.round(d.interval/1000)+" ثانية":"غير مضبوط"}`);
 return reply("أمر غير معروف. استخدم /devil للمساعدة.");
};
module.exports.handleMessage=(event,botID)=>{const tid=String(event?.threadID||""),r=rooms.get(tid);if(!r||String(event?.senderID||"")===String(botID||""))return; r.lastHuman=Date.now(); if(r.paused){r.paused=false;schedule(r);console.log(`[DEVIL] ${tid}: resumed after member activity`);} };
module.exports.stopAll=()=>{for(const tid of rooms.keys())stop(tid)};
