"use strict";
const os = require("node:os");
const fs = require("node:fs");
const path = require("node:path");
let createCanvas = null;
try { ({ createCanvas } = require("canvas")); } catch {}

const COLORS = { night:"#061426", white:"#f6fbff", muted:"#8eabc5", cyan:"#62d9ff", line:"rgba(126,205,255,.22)" };

function sendMsg(api, message, threadID, replyTo) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const done = (error, info) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      error ? reject(error) : resolve(info || null);
    };
    const timer = setTimeout(() => done(new Error("info send timeout")), 45000);
    try {
      const result = api.sendMessage(message, String(threadID), done, replyTo);
      if (result && typeof result.then === "function") result.then(v => done(null, v), done);
    } catch (error) { done(error); }
  });
}
function formatDuration(ms) {
  const n = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
  const d = Math.floor(n / 86400), h = Math.floor(n % 86400 / 3600), m = Math.floor(n % 3600 / 60), s = n % 60;
  return d ? d + "d " + String(h).padStart(2,"0") + "h " + String(m).padStart(2,"0") + "m"
    : String(h).padStart(2,"0") + "h " + String(m).padStart(2,"0") + "m " + String(s).padStart(2,"0") + "s";
}
function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n >= 1024 ** 3) return (n / 1024 ** 3).toFixed(2) + " GB";
  if (n >= 1024 ** 2) return (n / 1024 ** 2).toFixed(1) + " MB";
  return (n / 1024).toFixed(1) + " KB";
}
function getMetrics() {
  const m = process.memoryUsage(), cpus = os.cpus() || [];
  return { rss:m.rss, heapUsed:m.heapUsed, heapTotal:m.heapTotal, cpu:os.loadavg().map(v => Number(v.toFixed(2))),
    cores:Math.max(1, cpus.length || Number(os.availableParallelism?.()) || 1) };
}
function rr(ctx,x,y,w,h,r) {
  ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r); ctx.arcTo(x+w,y+h,x,y+h,r);
  ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
}
function label(ctx,value,x,y,size,color,weight,align,direction) {
  ctx.save(); ctx.font = (weight || "normal") + " " + size + "px Arial"; ctx.fillStyle = color;
  ctx.textAlign = align || "left"; ctx.textBaseline = "middle"; ctx.direction = direction || "ltr";
  ctx.fillText(String(value),x,y,520); ctx.restore();
}
function glass(ctx,x,y,w,h) {
  rr(ctx,x,y,w,h,21); ctx.fillStyle="rgba(13,39,67,.84)"; ctx.fill();
  ctx.strokeStyle=COLORS.line; ctx.lineWidth=1.5; ctx.stroke();
}
function wing(ctx,side) {
  ctx.save(); ctx.scale(side,1);
  const g=ctx.createLinearGradient(-200,-150,-15,110);
  g.addColorStop(0,"#ffffff"); g.addColorStop(.4,"#d8f1ff"); g.addColorStop(.78,"#78b8ed"); g.addColorStop(1,"#28649f");
  ctx.fillStyle=g; ctx.strokeStyle="rgba(235,250,255,.9)"; ctx.lineWidth=2;
  ctx.beginPath(); ctx.moveTo(-20,-60); ctx.bezierCurveTo(-78,-166,-204,-165,-206,-70);
  ctx.bezierCurveTo(-205,-5,-145,64,-67,112); ctx.bezierCurveTo(-93,39,-64,-18,-20,-60); ctx.closePath(); ctx.fill(); ctx.stroke();
  for(let i=0;i<9;i++){
    const sx=-27-i*12, sy=-48+i*7;
    ctx.beginPath(); ctx.moveTo(-19,-55+i*3); ctx.bezierCurveTo(sx-44,sy-43,sx-74,sy+3,sx-90,sy+65);
    ctx.quadraticCurveTo(sx-37,sy+28,-18,-42+i*4); ctx.closePath();
    ctx.fillStyle=i%2?"#d9f0ff":"#ffffff"; ctx.fill(); ctx.strokeStyle="rgba(79,148,207,.48)"; ctx.lineWidth=1; ctx.stroke();
  }
  ctx.restore();
}
function angel(ctx,cx,cy) {
  ctx.save(); ctx.translate(cx,cy);
  const aura=ctx.createRadialGradient(0,-38,12,0,-38,245);
  aura.addColorStop(0,"rgba(121,218,255,.36)"); aura.addColorStop(.5,"rgba(49,133,208,.16)"); aura.addColorStop(1,"rgba(15,50,92,0)");
  ctx.fillStyle=aura; ctx.beginPath(); ctx.arc(0,-38,245,0,Math.PI*2); ctx.fill();
  ctx.save(); ctx.shadowColor=COLORS.cyan; ctx.shadowBlur=30; ctx.strokeStyle="#e9faff"; ctx.lineWidth=5;
  ctx.beginPath(); ctx.ellipse(0,-173,64,17,-.08,0,Math.PI*2); ctx.stroke();
  ctx.strokeStyle="rgba(98,217,255,.6)"; ctx.lineWidth=2; ctx.beginPath(); ctx.ellipse(0,-173,82,24,-.08,0,Math.PI*2); ctx.stroke(); ctx.restore();
  wing(ctx,-1); wing(ctx,1);
  const robe=ctx.createLinearGradient(-75,-20,85,220);
  robe.addColorStop(0,"#f4fbff"); robe.addColorStop(.25,"#9dcdf1"); robe.addColorStop(.58,"#286ba9"); robe.addColorStop(1,"#071b39");
  ctx.fillStyle=robe; ctx.strokeStyle="#d9f4ff"; ctx.lineWidth=3;
  ctx.beginPath(); ctx.moveTo(-29,-40); ctx.lineTo(-61,48); ctx.lineTo(-105,204); ctx.quadraticCurveTo(0,238,105,204);
  ctx.lineTo(61,48); ctx.lineTo(29,-40); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.fillStyle="#efd4c4"; ctx.beginPath(); ctx.ellipse(0,-91,28,39,0,0,Math.PI*2); ctx.fill(); ctx.fillRect(-10,-61,20,27);
  const hair=ctx.createLinearGradient(-28,-150,30,-65); hair.addColorStop(0,"#101a2c"); hair.addColorStop(.55,"#344966"); hair.addColorStop(1,"#080f1d");
  ctx.fillStyle=hair; ctx.beginPath(); ctx.moveTo(-29,-91); ctx.quadraticCurveTo(-47,-151,-5,-154); ctx.quadraticCurveTo(39,-158,31,-104);
  ctx.lineTo(18,-68); ctx.lineTo(8,-96); ctx.lineTo(-3,-75); ctx.lineTo(-14,-101); ctx.lineTo(-27,-76); ctx.closePath(); ctx.fill();
  ctx.strokeStyle="rgba(189,231,255,.8)"; ctx.lineWidth=2;
  for(let i=0;i<4;i++){ctx.beginPath();ctx.moveTo(-22+i*11,-139);ctx.quadraticCurveTo(-10+i*8,-114,-18+i*11,-92);ctx.stroke();}
  ctx.strokeStyle="#eaf8ff"; ctx.lineWidth=5; ctx.beginPath(); ctx.moveTo(-25,-38); ctx.lineTo(0,4); ctx.lineTo(25,-38); ctx.stroke();
  ctx.fillStyle=COLORS.cyan; ctx.shadowColor=COLORS.cyan; ctx.shadowBlur=22;
  ctx.beginPath(); ctx.moveTo(0,-7); ctx.lineTo(13,10); ctx.lineTo(0,28); ctx.lineTo(-13,10); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawInfoCard(metrics,startedAt,sessionId) {
  if(!createCanvas) throw new Error("canvas unavailable");
  const W=1200,H=820,canvas=createCanvas(W,H),ctx=canvas.getContext("2d");
  const bg=ctx.createLinearGradient(0,0,W,H); bg.addColorStop(0,COLORS.night); bg.addColorStop(.52,"#0b2b4c"); bg.addColorStop(1,"#06101e");
  ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);
  ctx.strokeStyle="rgba(107,181,235,.075)"; ctx.lineWidth=1;
  for(let x=30;x<W;x+=48){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,H);ctx.stroke();}
  for(let y=20;y<H;y+=48){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(W,y);ctx.stroke();}
  for(let i=0;i<85;i++){const x=(i*173+37)%W,y=(i*97+19)%H;ctx.fillStyle=i%5===0?"rgba(178,232,255,.8)":"rgba(128,192,236,.42)";ctx.beginPath();ctx.arc(x,y,i%5===0?2:1,0,Math.PI*2);ctx.fill();}
  const glow=ctx.createRadialGradient(320,365,10,320,365,360);glow.addColorStop(0,"rgba(64,169,255,.24)");glow.addColorStop(1,"rgba(64,169,255,0)");
  ctx.fillStyle=glow;ctx.fillRect(0,80,650,650);
  label(ctx,"JIBRIL",64,66,43,COLORS.white,"bold");
  label(ctx,"ANGEL CORE  /  MESSENGER SYSTEM",67,105,15,COLORS.cyan,"bold");
  rr(ctx,940,48,194,44,22);ctx.fillStyle="rgba(54,163,220,.15)";ctx.fill();ctx.strokeStyle="rgba(98,217,255,.45)";ctx.stroke();
  ctx.fillStyle="#73e4b0";ctx.beginPath();ctx.arc(963,70,5,0,Math.PI*2);ctx.fill();label(ctx,"SYSTEM ONLINE",1030,71,14,"#bfe9ff","bold","center");
  glass(ctx,48,145,500,580);label(ctx,"THE CELESTIAL GUARDIAN",298,181,14,COLORS.cyan,"bold","center");
  angel(ctx,298,475);label(ctx,"JIBRIL",298,646,37,COLORS.white,"bold","center");
  label(ctx,"حارس النظام • حضور سماوي",298,681,17,"#bfeaff","normal","center","rtl");
  label(ctx,"WHITE  /  BLUE  /  LIGHT",298,707,12,COLORS.muted,"bold","center");
  label(ctx,"SYSTEM OVERVIEW",600,166,15,COLORS.cyan,"bold");
  label(ctx,"مركز معلومات جبريل",1138,207,31,COLORS.white,"bold","right","rtl");
  label(ctx,"مراقبة مباشرة لحالة التشغيل والموارد",1138,242,16,COLORS.muted,"normal","right","rtl");
  const cards=[
    {x:590,y:282,label:"UPTIME  /  مدة التشغيل",value:formatDuration(Date.now()-startedAt),sub:"SESSION ACTIVE",accent:COLORS.cyan},
    {x:870,y:282,label:"MEMORY  /  الذاكرة",value:formatBytes(metrics.rss),sub:"HEAP "+formatBytes(metrics.heapUsed),accent:"#9bc8ff"},
    {x:590,y:444,label:"JAVASCRIPT HEAP",value:formatBytes(metrics.heapUsed)+" / "+formatBytes(metrics.heapTotal),sub:"USED / ALLOCATED",accent:"#a7e6ff"},
    {x:870,y:444,label:"CPU LOAD  /  الحمل",value:metrics.cpu.join("  ·  "),sub:metrics.cores+" LOGICAL CORES",accent:"#8fd6ff"}
  ];
  for(const c of cards){glass(ctx,c.x,c.y,260,140);rr(ctx,c.x+18,c.y+18,4,104,2);ctx.fillStyle=c.accent;ctx.fill();
    label(ctx,c.label,c.x+34,c.y+37,12,COLORS.muted,"bold");label(ctx,c.value,c.x+34,c.y+78,24,COLORS.white,"bold");label(ctx,c.sub,c.x+34,c.y+111,11,c.accent,"bold");}
  glass(ctx,590,616,540,109);label(ctx,"RUNTIME DETAILS",615,645,13,COLORS.cyan,"bold");
  label(ctx,"SESSION  "+sessionId,615,680,16,COLORS.white,"bold");label(ctx,"NODE.JS  "+process.version,850,680,16,COLORS.white,"bold");
  label(ctx,os.type()+"  /  "+os.arch(),1105,680,13,COLORS.muted,"normal","right");
  ctx.fillStyle="rgba(98,217,255,.65)";ctx.fillRect(48,758,1082,2);
  label(ctx,"JIBRIL  •  PRIVATE MESSENGER SYSTEM",50,786,13,COLORS.muted,"bold");
  label(ctx,"DESIGNED FOR SHADOW",1130,786,13,COLORS.cyan,"bold","right");
  return canvas.toBuffer("image/png");
}
function fallbackMessage(metrics,startedAt,sessionId){
  return ["╭━━━〔 ✦ JIBRIL · ANGEL CORE 〕━━━╮","      SYSTEM OVERVIEW  /  معلومات النظام","━━━━━━━━━━━━━━━━━━━━",
    "✧ الحالة: متصل","⏱ مدة التشغيل: "+formatDuration(Date.now()-startedAt),"◈ الجلسة: "+sessionId,
    "▣ الذاكرة: "+formatBytes(metrics.rss),"▤ Heap: "+formatBytes(metrics.heapUsed)+" / "+formatBytes(metrics.heapTotal),
    "⌘ المعالج: "+metrics.cpu.join(" · ")+"  |  "+metrics.cores+" نواة","⌬ Node.js: "+process.version,"╰━━━━━━━━━━━━━━━━━━━━━━╯"].join("\n");
}
module.exports=async(api,event,args,startTime)=>{
  const threadID=String(event?.threadID||"");if(!threadID)return;
  const startedAt=Number(startTime)||Date.now(),metrics=getMetrics();
  const sessionId=/^[12]$/.test(String(process.env.JIBRIL_SESSION_ID||"1"))?String(process.env.JIBRIL_SESSION_ID||"1"):"1";
  if(!createCanvas)return sendMsg(api,fallbackMessage(metrics,startedAt,sessionId),threadID,event?.messageID);
  const file=path.join(os.tmpdir(),"jibril-info-"+process.pid+"-"+Date.now()+".png");
  try{
    fs.writeFileSync(file,drawInfoCard(metrics,startedAt,sessionId),{flag:"wx",mode:0o600});
    await sendMsg(api,{body:"✦ JIBRIL — ANGEL CORE / بطاقة معلومات النظام",attachment:fs.createReadStream(file)},threadID,event?.messageID);
  }catch(error){
    console.error("[JIBRIL INFO]",String(error?.message||error).slice(0,240));
    await sendMsg(api,fallbackMessage(metrics,startedAt,sessionId),threadID,event?.messageID).catch(()=>null);
  }finally{try{fs.rmSync(file,{force:true});}catch{}}
};
module.exports.aliases=["info","معلومات","معلوماتي"];
module.exports._internals={formatDuration,formatBytes,getMetrics,drawInfoCard,fallbackMessage,COLORS};
