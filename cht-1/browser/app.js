const $=s=>document.querySelector(s);
const statusEl=$("#status"), chatEl=$("#chat"), promptEl=$("#prompt"), sendBtn=$("#send"), progressEl=$("#progress");
const BASE=new URL("./",location.href);
let engine=null, history=JSON.parse(localStorage.getItem("cht1-history")||"[]"), busy=false;
const SYSTEM="Ты — CHT-1, помощник Chatly. Отвечай по-русски, грамотно, естественно и кратко. Сначала ответь на вопрос. Не повторяй его и не выдумывай факты. Если не знаешь — честно скажи.";
function status(text,kind=""){statusEl.textContent=text;statusEl.className="status "+kind}
function addMessage(role,text){const d=document.createElement("div");d.className="msg "+role;d.textContent=text;chatEl.append(d);chatEl.scrollTop=chatEl.scrollHeight}
function render(){chatEl.replaceChildren();for(const m of history)addMessage(m.role,m.text)}
function save(){localStorage.setItem("cht1-history",JSON.stringify(history.slice(-30)))}
function vecMat(w,x,out,bias){const n=x.length;for(let i=0;i<out.length;i++){let s=bias?bias[i]:0,off=i*n;for(let j=0;j<n;j++)s+=w[off+j]*x[j];out[i]=s}return out}
function norm(x,w,b){let mean=0;for(const v of x)mean+=v;mean/=x.length;let variance=0;for(const v of x){const d=v-mean;variance+=d*d}variance/=x.length;const scale=1/Math.sqrt(variance+1e-5);const y=new Float32Array(x.length);for(let i=0;i<x.length;i++)y[i]=(x[i]-mean)*scale*w[i]+b[i];return y}
function add(a,b){const o=new Float32Array(a.length);for(let i=0;i<a.length;i++)o[i]=a[i]+b[i];return o}
function gelu(x){return .5*x*(1+Math.tanh(.7978845608*(x+.044715*x*x*x)))}
function utf8Allowed(bytes){
 const starters=()=>[...Array(95)].map((_,n)=>n+32).concat([9,10,13],Array.from({length:51},(_,n)=>n+0xC2),[257]);
 let i=bytes.length-1, continuation=0;
 while(i>=0&&bytes[i]>=0x80&&bytes[i]<=0xBF){continuation++;i--}
 if(i<0)return starters();
 const lead=bytes[i], need=lead>=0xC2&&lead<=0xDF?1:lead>=0xE0&&lead<=0xEF?2:lead>=0xF0&&lead<=0xF4?3:0;
 if(need>continuation){
   let lo=0x80,hi=0xBF;
   if(continuation===0){if(lead===0xE0)lo=0xA0;if(lead===0xED)hi=0x9F;if(lead===0xF0)lo=0x90;if(lead===0xF4)hi=0x8F}
   return Array.from({length:hi-lo+1},(_,n)=>lo+n);
 }
 return starters();
}
class CHT1 {
 constructor(manifest,buffer){this.cfg=manifest.config;this.max=this.cfg.context_size;this.w={};const f=new Float32Array(buffer);for(const [k,v] of Object.entries(manifest.tensors))this.w[k]=f.subarray(v.offset,v.offset+v.length);this.layers=[];for(let l=0;l<this.cfg.layers;l++)this.layers.push({keys:Array.from({length:this.cfg.heads},()=>new Float32Array(this.max*this.cfg.width/this.cfg.heads)),values:Array.from({length:this.cfg.heads},()=>new Float32Array(this.max*this.cfg.width/this.cfg.heads))});}
 step(token,pos){const c=this.cfg,w=this.w,dim=c.width,heads=c.heads,hd=dim/heads;let x=new Float32Array(w["token_embedding.weight"].subarray(token*dim,(token+1)*dim));const pe=w["position_embedding.weight"].subarray(pos*dim,(pos+1)*dim);x=add(x,pe);
 for(let l=0;l<c.layers;l++){const p="blocks."+l+".",res=x;const n=norm(x,w[p+"norm1.weight"],w[p+"norm1.bias"]);const qkv=vecMat(w[p+"attn.qkv.weight"],n,new Float32Array(3*dim));const att=new Float32Array(dim);const cache=this.layers[l];
 for(let h=0;h<heads;h++){const q=qkv.subarray(h*hd,(h+1)*hd),k=qkv.subarray(dim+h*hd,dim+(h+1)*hd),v=qkv.subarray(2*dim+h*hd,2*dim+(h+1)*hd);cache.keys[h].set(k,pos*hd);cache.values[h].set(v,pos*hd);let max=-Infinity;const scores=new Float32Array(pos+1);for(let t=0;t<=pos;t++){let s=0,off=t*hd;for(let j=0;j<hd;j++)s+=q[j]*cache.keys[h][off+j];scores[t]=s/Math.sqrt(hd);if(scores[t]>max)max=scores[t]}let total=0;for(let t=0;t<=pos;t++){scores[t]=Math.exp(scores[t]-max);total+=scores[t]}for(let t=0;t<=pos;t++){const a=scores[t]/total,off=t*hd;for(let j=0;j<hd;j++)att[h*hd+j]+=a*cache.values[h][off+j]}}
 x=add(res,vecMat(w[p+"attn.proj.weight"],att,new Float32Array(dim)));
 const res2=x,n2=norm(x,w[p+"norm2.weight"],w[p+"norm2.bias"]);const hidden=vecMat(w[p+"ff.net.0.weight"],n2,new Float32Array(4*dim),w[p+"ff.net.0.bias"]);for(let i=0;i<hidden.length;i++)hidden[i]=gelu(hidden[i]);const ff=vecMat(w[p+"ff.net.2.weight"],hidden,new Float32Array(dim),w[p+"ff.net.2.bias"]);x=add(res2,ff)}
 const z=norm(x,w["final_norm.weight"],w["final_norm.bias"]);return vecMat(w["lm_head.weight"],z,new Float32Array(c.vocab_size));
 }
 async generate(text,maxNew=80){const enc=new TextEncoder();let prompt=[256,...enc.encode(text)];if(prompt.length+maxNew>this.max){prompt=prompt.slice(-(this.max-maxNew));while(prompt.length&&prompt[0]>=0x80&&prompt[0]<=0xBF)prompt.shift()}this.layers.forEach(layer=>{for(const a of layer.keys)a.fill(0);for(const a of layer.values)a.fill(0)});let logits;for(let i=0;i<prompt.length;i++){logits=this.step(prompt[i],i);if(i%64===0){progressEl.textContent="Обработка контекста: "+i+"/"+prompt.length;await new Promise(r=>setTimeout(r,0))}}
 const out=[];for(let n=0;n<maxNew&&prompt.length+out.length<this.max;n++){
   const allowed=utf8Allowed(out);const recent=out.slice(-48);const counts=new Map();for(const t of recent)counts.set(t,(counts.get(t)||0)+1);
   const ranked=allowed.map(id=>({id,score:logits[id]/0.42-(counts.has(id)?0.55*counts.get(id):0)})).filter(x=>Number.isFinite(x.score)).sort((a,b)=>b.score-a.score).slice(0,6);
   if(!ranked.length)break;const max=ranked[0].score,probs=ranked.map(x=>Math.exp(x.score-max));const total=probs.reduce((a,b)=>a+b,0);let r=Math.random()*total,chosen=ranked[0].id;
   for(let j=0;j<ranked.length;j++){r-=probs[j];if(r<=0){chosen=ranked[j].id;break}}
   if(chosen===257)break;
   out.push(chosen);logits=this.step(chosen,prompt.length+out.length-1);if(n%8===0){progressEl.textContent="Генерация: "+(n+1);await new Promise(r=>setTimeout(r,0))}
 }
 progressEl.textContent="";let answer=new TextDecoder("utf-8",{fatal:false}).decode(new Uint8Array(out));answer=answer.split("\n<user>")[0].split("\n<assistant>")[0].replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g,"").trim();return answer;}
}
async function loadModel(){try{const mr=await fetch(new URL("model-manifest.json",BASE));if(!mr.ok)throw Error("Файл описания модели не найден");const manifest=await mr.json();const br=await fetch(new URL("model.bin",BASE));if(!br.ok)throw Error("Файл весов модели не найден");const buf=await br.arrayBuffer();if(buf.byteLength!==manifest.bytes)throw Error("Размер весов не совпадает с описанием");engine=new CHT1(manifest,buf);status("CHT-1 готова","ok");sendBtn.disabled=false}catch(e){console.error(e);status("Модель пока не собрана","bad");progressEl.textContent=e.message}}
const RU_WORDS=["дела","привет","здравствуй","здравствуйте","поживаешь","настроение","помоги","помочь","объясни","почему","зачем","что","такое","сделать","можно","спасибо","пожалуйста","ошибка","компьютер","нейросеть","модель","работает","работать","учиться","школа","домашку","ответ","вопрос","расскажи","покажи","напиши","сегодня","завтра","хорошо","плохо","понятно","непонятно","интернет","сервер","программа","программирование","игра","создать","создай","написать","помощь","сколько","когда","где","который","которая","которое","можешь","умеешь","нужно","надо","будет","есть","делать","делаю","делаешь"];
function editDistanceOne(a,b){
 if(a===b)return 0;if(Math.abs(a.length-b.length)>1)return 2;
 let i=0,j=0,edits=0;
 while(i<a.length&&j<b.length){if(a[i]===b[j]){i++;j++;continue}if(++edits>1)return 2;if(a.length===b.length){i++;j++}else if(a.length>b.length)i++;else j++}
 if(i<a.length||j<b.length)edits++;
 return edits;
}
function normalizeRussianInput(value){
 return value.replace(/[А-Яа-яЁё]+/gu,word=>{
  const w=word.toLowerCase();if(w.length<4||RU_WORDS.includes(w))return word;
  let best=null,bestD=2,tie=false;
  for(const candidate of RU_WORDS){const d=editDistanceOne(w,candidate);if(d<bestD){best=candidate;bestD=d;tie=false}else if(d===bestD&&d===1)tie=true}
  return bestD===1&&!tie?best:word;
 });
}
function promptFor(){const recent=history.slice(-2);return "\n<system>\n"+SYSTEM+recent.map(m=>"\n<"+(m.role==="user"?"user":"assistant")+">\n"+(m.role==="user"?normalizeRussianInput(m.text):m.text)).join("")+"\n<assistant>\n"}
async function send(){if(busy||!engine)return;const text=promptEl.value.trim();if(!text)return;busy=true;sendBtn.disabled=true;promptEl.value="";history.push({role:"user",text});addMessage("user",text);save();try{const answer=await engine.generate(promptFor());const clean=answer||"Я пока не смогла сформировать понятный ответ. Попробуй спросить иначе.";history.push({role:"assistant",text:clean});addMessage("assistant",clean);save()}catch(e){console.error(e);addMessage("assistant","Ошибка генерации: "+e.message)}finally{busy=false;sendBtn.disabled=false;progressEl.textContent=""}}
sendBtn.addEventListener("click",send);promptEl.addEventListener("keydown",e=>{if(e.key==="Enter"&&!e.shiftKey){e.preventDefault();send()}});$("#clear").addEventListener("click",()=>{history=[];save();render()});$("#reset").addEventListener("click",()=>{localStorage.removeItem("cht1-history");history=[];render()});render();loadModel();
