"use strict";
(() => {
  const $ = s => document.querySelector(s);
  let folder = "threads", selected = null, timer = null, lastActionAt = "";
  const esc = value => String(value ?? "").replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const session = () => $("#messengerSession").value;
  async function request(url, options={}) {
    const response = await fetch(url,{credentials:"same-origin",...options,headers:{...(options.body?{"Content-Type":"application/json"}:{}),...(options.headers||{})}});
    const data = await response.json().catch(()=>({}));
    if(!response.ok) throw new Error(data.error||"تعذر الاتصال بـ Messenger");
    return data;
  }
  function showConnection(connected, updatedAt) {
    const el=$("#messengerConnection");
    el.textContent=connected?"متصل":"غير متصل";
    el.className="soft-tag "+(connected?"messenger-online":"messenger-offline");
    if(updatedAt) el.title="آخر تحديث: "+new Date(updatedAt).toLocaleString();
  }
  function renderItems(items) {
    $("#messengerListTitle").textContent=folder==="requests"?"طلبات المراسلة":"المحادثات";
    $("#messengerCount").textContent=items.length;
    $("#messengerList").innerHTML=items.length?items.map(item=>`<button class="messenger-thread ${selected===item.threadID?"selected":""}" data-thread="${esc(item.threadID)}"><span class="messenger-thread-avatar">${item.isGroup?"群":"✧"}</span><span class="messenger-thread-copy"><b>${esc(item.name)}</b><small>${esc(item.snippet||"لا توجد معاينة")}</small></span><span class="messenger-thread-meta">${item.unreadCount?'<i>'+item.unreadCount+'</i>':""}</span></button>`).join(""):'<div class="empty-state">لا توجد عناصر في هذا القسم حالياً.</div>';
    $("#messengerList").querySelectorAll("[data-thread]").forEach(button=>button.addEventListener("click",()=>openThread(button.dataset.thread,button.querySelector("b")?.textContent||"محادثة")));
  }
  function renderMessages(messages) {
    $("#messengerMessages").innerHTML=messages.length?messages.map(m=>`<article class="messenger-bubble"><b>${esc(m.senderName||m.senderID||"مستخدم")}</b><p>${esc(m.body|| (m.isUnsent?"تم إلغاء إرسال الرسالة":"رسالة مرفقة"))}</p><small>${m.timestamp?new Date(m.timestamp).toLocaleString():""}</small></article>`).join(""):'<div class="empty-state">لا توجد رسائل محفوظة أو لم يصل سجل المحادثة بعد.</div>';
    const box=$("#messengerMessages"); box.scrollTop=box.scrollHeight;
  }
  async function refresh() {
    try {
      const [list,requests]=await Promise.all([request(`/api/messenger/${session()}/threads`),request(`/api/messenger/${session()}/requests`)]);
      const active=folder==="requests"?requests:list;
      showConnection(list.connected||requests.connected,list.updatedAt||requests.updatedAt);
      const action=list.lastAction||requests.lastAction;
      if(action?.at && action.at!==lastActionAt) {
        lastActionAt=action.at;
        if(action.action==="command" && action.threadID===selected) {
          const message=action.ok
            ? "تم تنفيذ الأمر /"+(action.command||"")+" داخل الجلسة."
            : "فشل تنفيذ الأمر: "+(action.error||"خطأ غير معروف");
          if(window.toast) window.toast(message,!action.ok);
        }
      }
      renderItems(active.items||[]);
      if(selected) {
        const history=await request(`/api/messenger/${session()}/history?threadID=${encodeURIComponent(selected)}`);
        renderMessages(history.messages||[]);
      }
    } catch(error) { showConnection(false); }
  }
  async function openThread(id,name) {
    selected=id;
    $("#messengerChatHead").innerHTML=`<div class="messenger-chat-avatar">✧</div><div><b>${esc(name)}</b><small>${esc(id)}</small></div>`;
    $("#messengerMessage").disabled=false; $("#messengerSendForm button").disabled=false; $("#messengerCommand").disabled=false; $("#messengerCommandForm button").disabled=false;
    renderItems((await request(`/api/messenger/${session()}/${folder}`)).items||[]);
    renderMessages([]);
    try { await request(`/api/messenger/${session()}/history`,{method:"POST",body:JSON.stringify({threadID:id})}); }
    catch(error) { $("#messengerMessages").innerHTML='<div class="empty-state">'+esc(error.message)+'</div>'; }
    setTimeout(refresh,1600);
  }
  async function changeFolder(next) {
    folder=next;
    document.querySelectorAll("[data-messenger-folder]").forEach(b=>b.classList.toggle("active",b.dataset.messengerFolder===folder));
    selected=null; $("#messengerMessage").disabled=true; $("#messengerSendForm button").disabled=true; $("#messengerCommand").disabled=true; $("#messengerCommandForm button").disabled=true;
    $("#messengerChatHead").innerHTML='<div class="messenger-chat-avatar">✧</div><div><b>اختر محادثة</b><small>ستظهر الرسائل هنا</small></div>';
    $("#messengerMessages").innerHTML='<div class="empty-state">اختر محادثة أو مجموعة من القائمة.</div>';
    await refresh();
  }
  document.querySelectorAll("[data-messenger-folder]").forEach(b=>b.addEventListener("click",()=>changeFolder(b.dataset.messengerFolder)));
  $("#messengerSession").addEventListener("change",()=>{selected=null;changeFolder(folder);});
  $("#messengerRefresh").addEventListener("click",refresh);
  $("#messengerCommandForm").addEventListener("submit",async e=>{
    e.preventDefault(); const command=$("#messengerCommand").value.trim(); if(!selected||!command)return;
    const button=$("#messengerCommandForm button"); button.disabled=true;
    try { await request(`/api/messenger/${session()}/command`,{method:"POST",body:JSON.stringify({threadID:selected,command})}); $("#messengerCommand").value=""; if(window.toast) window.toast("تم إرسال الأمر للتنفيذ داخل الجلسة."); }
    catch(error){ if(window.toast) window.toast(error.message,true); else alert(error.message); }
    finally {button.disabled=false;}
  });
  $("#messengerSendForm").addEventListener("submit",async e=>{
    e.preventDefault(); const text=$("#messengerMessage").value.trim(); if(!selected||!text)return;
    const button=$("#messengerSendForm button"); button.disabled=true;
    try { await request(`/api/messenger/${session()}/send`,{method:"POST",body:JSON.stringify({threadID:selected,text})}); $("#messengerMessage").value=""; setTimeout(refresh,1800); }
    catch(error){ if(window.toast) window.toast(error.message,true); else alert(error.message); }
    finally {button.disabled=false;}
  });
  const originalSwitch=window.switchView;
  document.addEventListener("click",e=>{if(e.target.closest('[data-view="messenger"]')){clearInterval(timer);refresh();timer=setInterval(refresh,5000);}});
  document.addEventListener("visibilitychange",()=>{if(!document.hidden&&timer)refresh();});
  $("#messengerSession").value="1";
})();
