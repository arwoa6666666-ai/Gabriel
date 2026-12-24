(() => {
  const $ = s => document.querySelector(s);
  let folder="threads", selected=null, timer=null, lastActionAt="", managed=new Set(), scanTimer=null;
  const esc=v=>String(v??"").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const session=()=>$("#messengerSession").value;
  const threadIdOf=item=>String(item?.threadID||item?.threadId||item?.thread_id||item?.threadFbId||item?.otherUserFbId||item?.id||item?.threadKey?.threadFbId||item?.threadKey?.otherUserFbId||item?.threadKey?.threadID||item?.threadKey?.otherUserID||item?.threadKey?.otherUserId||"");
  async function request(url,options={}) {
    const response=await fetch(url,{credentials:"same-origin",...options,headers:{...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
    const data=await response.json().catch(()=>({})); if(!response.ok)throw new Error(data.error||"تعذر الاتصال بـ Messenger"); return data;
  }
  function toast(msg,bad=false){if(window.toast)window.toast(msg,bad);else alert(msg);}
  function showConnection(connected,updatedAt){const el=$("#messengerConnection");el.textContent=connected?"متصل":"غير متصل";el.className="soft-tag "+(connected?"messenger-online":"messenger-offline");if(updatedAt)el.title="آخر تحديث: "+new Date(updatedAt).toLocaleString();}
  async function requestDecision(id,accept){
    await request("/api/messenger/"+session()+"/request",{method:"POST",body:JSON.stringify({threadID:id,accept})});
    toast(accept?"تم قبول طلب المراسلة.":"تم رفض طلب المراسلة.");
    setTimeout(refresh,900);
  }
  async function setManaged(id,enabled){
    const result=await request("/api/messenger/"+session()+"/managed",{method:"POST",body:JSON.stringify({threadID:id,enabled})});
    if(result.enabled)managed.add(id);else managed.delete(id); if(selected===id){$("#messengerCommand").disabled=!result.enabled;$("#messengerCommandForm button").disabled=!result.enabled;} renderItems(lastItems); renderScanResult(lastScan); toast(result.enabled?"تم تفعيل أوامر Sifat Goat Bot لهذه المحادثة.":"تم تعطيل أوامر Sifat Goat Bot لهذه المحادثة.");
  }
  let lastItems=[],lastScan=null;
  function renderItems(items){
    lastItems=Array.isArray(items)?items:[];
    $("#messengerListTitle").textContent=({threads:"كل المحادثات",groups:"القروبات",private:"المحادثات الخاصة",requests:"طلبات المراسلة"})[folder]||"المحادثات";
    $("#messengerCount").textContent=lastItems.length;
    $("#messengerList").innerHTML=lastItems.length?lastItems.map(item=>{const id=threadIdOf(item);const active=managed.has(id);return '<article class="messenger-thread-row"><button class="messenger-thread '+(selected===id?"selected":"")+'" data-thread="'+esc(id)+'"><span class="messenger-thread-avatar">'+(item.isGroup?"群":"✧")+'</span><span class="messenger-thread-copy"><b>'+esc(item.name||"محادثة")+'</b><small>'+esc(item.snippet||"لا توجد معاينة")+'</small><small>ID: '+esc(id)+'</small></span><span class="messenger-thread-meta">'+(item.unreadCount?'<i>'+esc(item.unreadCount)+'</i>':"")+'</span></button><button type="button" class="soft-button messenger-manage-toggle" data-manage="'+esc(id)+'">'+(active?"تعطيل الأوامر":"تفعيل الأوامر")+'</button>'+(folder==="requests"?'<div class="messenger-request-actions"><button type="button" class="soft-button" data-request-accept="'+esc(id)+'">قبول</button><button type="button" class="soft-button" data-request-reject="'+esc(id)+'">رفض</button></div>':"")+'</article>';}).join(""):'<div class="empty-state">لا توجد عناصر في هذا القسم حالياً.</div>';
    $("#messengerList").querySelectorAll("[data-thread]").forEach(b=>b.addEventListener("click",()=>openThread(b.dataset.thread,b.querySelector("b")?.textContent||"محادثة")));
    $("#messengerList").querySelectorAll("[data-manage]").forEach(b=>b.addEventListener("click",()=>setManaged(b.dataset.manage,!managed.has(b.dataset.manage)).catch(e=>toast(e.message,true))));
    $("#messengerList").querySelectorAll("[data-request-accept]").forEach(b=>b.addEventListener("click",()=>requestDecision(b.dataset.requestAccept,true).catch(e=>toast(e.message,true))));
    $("#messengerList").querySelectorAll("[data-request-reject]").forEach(b=>b.addEventListener("click",()=>requestDecision(b.dataset.requestReject,false).catch(e=>toast(e.message,true))));
  }
  function renderMessages(messages){$("#messengerMessages").innerHTML=messages.length?messages.map(m=>'<article class="messenger-bubble"><b>'+esc(m.senderName||m.senderID||"مستخدم")+'</b><small>ID: '+esc(m.senderID||"—")+'</small><p>'+esc(m.body||(m.isUnsent?"تم إلغاء إرسال الرسالة":"رسالة مرفقة"))+'</p><small>'+ (m.timestamp?new Date(m.timestamp).toLocaleString():"")+'</small></article>').join(""):'<div class="empty-state">لا توجد رسائل محفوظة أو لم يصل سجل المحادثة بعد.</div>';const box=$("#messengerMessages");box.scrollTop=box.scrollHeight;}
  async function refresh(){
    try{
      const [list,requests]=await Promise.all([request("/api/messenger/"+session()+"/"+folder),request("/api/messenger/"+session()+"/requests")]);
      managed=new Set((list.managedThreads||requests.managedThreads||[]).map(String));
      showConnection(list.connected||requests.connected,list.updatedAt||requests.updatedAt);
      const action=list.lastAction||requests.lastAction;
      if(action?.at&&action.at!==lastActionAt){lastActionAt=action.at;if(action.action==="command"&&action.threadID===selected)toast(action.ok?"تم تنفيذ الأمر داخل المحادثة.":"فشل تنفيذ الأمر: "+(action.error||"خطأ غير معروف"),!action.ok);}
      renderItems(list.items||[]);
      if(selected){const h=await request("/api/messenger/"+session()+"/history?threadID="+encodeURIComponent(selected));renderMessages(h.messages||[]);}
    }catch(e){showConnection(false);toast(e.message,true);}
  }
  async function openThread(id,name){
    selected=String(id);$("#messengerChatHead").innerHTML='<div class="messenger-chat-avatar">✧</div><div><b>'+esc(name)+'</b><small>'+esc(id)+'</small></div>';
    $("#messengerMessage").disabled=false;$("#messengerSendForm button").disabled=false;
    const allowed=managed.has(selected);$("#messengerCommand").disabled=!allowed;$("#messengerCommandForm button").disabled=!allowed;
    renderItems(lastItems);renderMessages([]);
    try{await request("/api/messenger/"+session()+"/history",{method:"POST",body:JSON.stringify({threadID:selected})});}catch(e){toast(e.message,true);}
    setTimeout(refresh,1400);
  }
  async function changeFolder(next){
    folder=next;document.querySelectorAll("[data-messenger-folder]").forEach(b=>b.classList.toggle("active",b.dataset.messengerFolder===folder));
    selected=null;$("#messengerMessage").disabled=true;$("#messengerSendForm button").disabled=true;$("#messengerCommand").disabled=true;$("#messengerCommandForm button").disabled=true;
    $("#messengerChatHead").innerHTML='<div class="messenger-chat-avatar">✧</div><div><b>اختر محادثة</b><small>ستظهر الرسائل هنا</small></div>';
    await refresh();
  }
  function renderScanResult(result){
    lastScan=result;const host=$("#messengerScanResult");if(!host)return;
    if(!result){host.textContent="لم يتم فحص ID بعد.";return;}
    const id=String(result.threadID),enabled=managed.has(id);
    host.innerHTML='<div><b>'+(result.isGroup?"مجموعة":"محادثة خاصة")+'</b> · '+esc(result.name)+'<br>ID: <code>'+esc(id)+'</code><br>معرّفات المشاركين: '+esc((result.participantIDs||[]).join(", ")||"غير متاحة")+'<br>عدد المشاركين: '+esc(result.participantCount)+' · الرسائل المقروءة: '+esc(result.messageCount)+'</div><button type="button" class="soft-button" id="scanManageToggle">'+(enabled?"تعطيل الأوامر":"تفعيل الأوامر")+'</button>';
    $("#scanManageToggle").addEventListener("click",()=>setManaged(id,!managed.has(id)).catch(e=>toast(e.message,true)));
  }
  async function scanId(id){
    await request("/api/messenger/"+session()+"/scan",{method:"POST",body:JSON.stringify({threadID:id})});
    $("#messengerScanResult").textContent="جارٍ فحص المحادثة وقراءة بياناتها…";
    clearInterval(scanTimer);let attempts=0;
    scanTimer=setInterval(async()=>{try{const data=await request("/api/messenger/"+session()+"/scan?threadID="+encodeURIComponent(id));if(data.result){clearInterval(scanTimer);managed=new Set((data.managedThreads||[]).map(String));selected=id;$("#messengerChatHead").innerHTML='<div class="messenger-chat-avatar">✧</div><div><b>'+esc(data.result.name)+'</b><small>'+esc(id)+'</small></div>';$("#messengerMessage").disabled=false;$("#messengerSendForm button").disabled=false;$("#messengerCommand").disabled=!managed.has(id);$("#messengerCommandForm button").disabled=!managed.has(id);renderMessages(data.messages||[]);renderScanResult(data.result);}}catch(e){clearInterval(scanTimer);toast(e.message,true);}if(++attempts>18){clearInterval(scanTimer);$("#messengerScanResult").textContent="انتهت مهلة الفحص؛ حدّث القائمة وحاول مجدداً."; }},1000);
  }
  document.querySelectorAll("[data-messenger-folder]").forEach(b=>b.addEventListener("click",()=>changeFolder(b.dataset.messengerFolder)));
  $("#messengerSession").addEventListener("change",()=>{selected=null;changeFolder(folder);});
  $("#messengerRefresh").addEventListener("click",refresh);
  $("#messengerScanForm").addEventListener("submit",e=>{e.preventDefault();const id=$("#messengerScanId").value.trim();if(!/^\d{5,30}$/.test(id))return toast("أدخل ID صحيحاً من 5 إلى 30 رقماً.",true);scanId(id).catch(err=>toast(err.message,true));});
  $("#messengerCommandForm").addEventListener("submit",async e=>{e.preventDefault();const command=$("#messengerCommand").value.trim();if(!selected||!command)return;if(!managed.has(selected))return toast("فعّل الأوامر لهذه المحادثة أولاً.",true);const button=$("#messengerCommandForm button");button.disabled=true;try{await request("/api/messenger/"+session()+"/command",{method:"POST",body:JSON.stringify({threadID:selected,command})});$("#messengerCommand").value="";toast("تم إرسال الأمر للتنفيذ داخل الجلسة.");}catch(err){toast(err.message,true);}finally{button.disabled=false;}});
  $("#messengerSendForm").addEventListener("submit",async e=>{e.preventDefault();const text=$("#messengerMessage").value.trim();if(!selected||!text)return;const button=$("#messengerSendForm button");button.disabled=true;try{await request("/api/messenger/"+session()+"/send",{method:"POST",body:JSON.stringify({threadID:selected,text})});$("#messengerMessage").value="";setTimeout(refresh,1600);}catch(err){toast(err.message,true);}finally{button.disabled=false;}});
  document.addEventListener("click",e=>{if(e.target.closest('[data-view="messenger"]')){clearInterval(timer);refresh();timer=setInterval(refresh,5000);}});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&timer)refresh();});
  $("#messengerSession").value="1";
})();