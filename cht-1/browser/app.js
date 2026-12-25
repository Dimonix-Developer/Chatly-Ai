const $=s=>document.querySelector(s);
const statusEl=$("#status"),chatEl=$("#chat"),promptEl=$("#prompt"),sendBtn=$("#send"),progressEl=$("#progress");
const API="https://chatly-ai-cloud.dimasitokhov.workers.dev/v1";
const SYSTEM="Ты — CHT-1, облачный помощник Chatly на облачной модели Chatly. Отвечай по-русски, если пользователь не выбрал другой язык. Будь дружелюбным, точным и практичным. Не выдумывай факты и не утверждай, что выполнил действия, которых не делал.";
let history=[];
try{const saved=JSON.parse(localStorage.getItem("cht1-history")||"[]");if(Array.isArray(saved))history=saved.filter(m=>m&&["user","assistant"].includes(m.role)&&typeof m.text==="string").slice(-30)}catch{}
let busy=false,serverReady=false,controller=null;
function status(text,kind=""){statusEl.textContent=text;statusEl.className="status "+kind}
function addMessage(role,text){const d=document.createElement("div");d.className="msg "+role;d.textContent=text;chatEl.append(d);chatEl.scrollTop=chatEl.scrollHeight}
function render(){chatEl.replaceChildren();for(const m of history)addMessage(m.role,m.text)}
function save(){try{localStorage.setItem("cht1-history",JSON.stringify(history.slice(-30)))}catch{status("Недостаточно места для истории","bad")}}
async function checkCloud(){
 status("Проверяем облако…");sendBtn.disabled=true;serverReady=false;
 const timeout=AbortSignal.timeout?AbortSignal.timeout(10000):undefined;
 try{
  const response=await fetch(API+"/health",{method:"GET",cache:"no-store",signal:timeout});
  const data=await response.json().catch(()=>({}));
  if(!response.ok||data.status!=="ok")throw new Error(data.error?.message||("HTTP "+response.status));
  serverReady=true;sendBtn.disabled=false;status("Облако Chatly · онлайн","ok");
 }catch(error){status("Облачный сервер временно недоступен","bad");progressEl.textContent=error.message||"Проверь интернет-соединение."}
}
function showError(message){addMessage("assistant",message)}
async function send(){
 if(busy)return;
 const text=promptEl.value.trim();if(!text)return;
 busy=true;sendBtn.disabled=true;promptEl.value="";
 history.push({role:"user",text});addMessage("user",text);save();
 const pending=addMessage("assistant","");pending.textContent="";pending.classList.add("small");
 progressEl.textContent="Подключаем облако Chatly…";
 controller=new AbortController();const timer=setTimeout(()=>controller?.abort(),180000);
 try{
  const messages=[{role:"system",content:SYSTEM},...history.slice(-24).map(m=>({role:m.role,content:m.text.slice(0,12000)}))];
  const response=await fetch(API+"/chat/completions",{method:"POST",headers:{"Content-Type":"application/json"},signal:controller.signal,body:JSON.stringify({model:"cht-1",messages,temperature:0.4,max_tokens:1024,stream:false})});
  const data=await response.json().catch(()=>({}));
  if(!response.ok)throw new Error(data.error?.message||data.error?.detail||("HTTP "+response.status));
  const answer=data.choices?.[0]?.message?.content;
  if(typeof answer!=="string"||!answer.trim())throw new Error("Модель не вернула текстовый ответ.");
  pending.classList.remove("small");pending.textContent=answer;
  history.push({role:"assistant",text:answer});save();status("Облако Chatly · ответ получен","ok");
 }catch(error){
  const message=error.name==="AbortError"?"Превышено время ожидания. Попробуй ещё раз.":"Не удалось получить ответ: "+(error.message||String(error));
  pending.classList.remove("small");pending.textContent=message;status("Ошибка облачного запроса","bad");
 }finally{
  clearTimeout(timer);controller=null;busy=false;sendBtn.disabled=false;progressEl.textContent="";
 }
}
sendBtn.addEventListener("click",send);
promptEl.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send()}});
$("#clear").addEventListener("click",()=>{history=[];save();render()});
$("#reset").addEventListener("click",()=>{localStorage.removeItem("cht1-history");history=[];render()});
render();checkCloud();
