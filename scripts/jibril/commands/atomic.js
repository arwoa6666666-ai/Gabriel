"use strict";
const rooms = new Map();
function send(api,tid,body){return new Promise(resolve=>{let done=false;const finish=(e,v)=>{if(done)return;done=true;clearTimeout(t);resolve(!e?v:null)};const t=setTimeout(()=>finish(new Error("timeout")),15000);try{const r=api.sendMessage(body,String(tid),(e,v)=>finish(e,v));if(r?.then)r.then(v=>finish(null,v),finish);}catch(e){finish(e);}})}
function stop(tid){const r=rooms.get(String(tid));if(!r)return false;r.stopped=true;clearTimeout(r.timer);rooms.delete(String(tid));return true;}
module.exports=async(api,event,args,startTime,loadData,saveData,timers,config,host,sent,botID,builtins,customs,commands,access={})=>{
 if(access.isDeveloper!==true)return;const tid=String(event?.threadID||"");if(!tid)return;const data=(await loadData())||{};data.atomic||={};const cfg=data.atomic.rooms ||= {};const room=cfg[tid] ||= {message:"",interval:60000,enabled:false};const rest=args.slice(1),key=String(rest[0]||"").toLowerCase();const reply=m=>send(api,tid,m);
 if(!rest.length)return reply("⚛️ ATOMIC\n/atomic رسالة <النص> — حفظ الرسالة\n/atomic timer 60s — الفاصل\n/atomic on — تشغيل\n/atomic off — إيقاف\n/atomic info — الحالة");
 if(["رساله","رسالة","message","msg"].includes(key)){room.message=rest.slice(1).join(" ").trim();await saveData(data);return reply(room.message?"✅ تم حفظ رسالة Atomic.":"أرسل نص الرسالة.");}
 if(["timer","مؤقت","موقت"].includes(key)){const m=/^(\d+)(s|d|m)$/i.exec(rest[1]||"");if(!m)return reply("مثال: /atomic timer 60s");room.interval=Math.max(15000,Math.min(3600000,Number(m[1])*(m[2].toLowerCase()==="s"?1000:60000)));await saveData(data);return reply(`✅ الفاصل ${Math.round(room.interval/1000)} ثانية.`);}
 if(["on","تشغيل"].includes(key)){if(!room.message)return reply("احفظ الرسالة أولاً.");stop(tid);room.enabled=true;let r={api,tid,room,stopped:false,timer:null};rooms.set(tid,r);const tick=async()=>{if(r.stopped)return;await send(api,tid,room.message);if(!r.stopped)r.timer=setTimeout(tick,room.interval);};r.timer=setTimeout(tick,room.interval);await saveData(data);return reply("✅ Atomic يعمل مع فاصل آمن لا يقل عن 15 ثانية.");}
 if(["off","ايقاف","إيقاف"].includes(key)){stop(tid);room.enabled=false;await saveData(data);return reply("🛑 تم إيقاف Atomic.");}
 if(["info","معلومات"].includes(key))return reply(`Atomic: ${rooms.has(tid)?"يعمل":"متوقف"}\nالفاصل: ${Math.round(room.interval/1000)} ثانية`);
 return reply("أمر غير معروف. استخدم /atomic للمساعدة.");
};
