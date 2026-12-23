const $=id=>document.getElementById(id);let dubState=null;
async function req(url,opts={}){const r=await fetch(url,opts);const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.error||`HTTP ${r.status}`);return d}
const post=(url,data)=>req(url,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
function show(which){$("login").classList.toggle("hidden",which!=="login");$("workspace").classList.toggle("hidden",which==="login")}
async function check(){try{const logged=(await req("/api/me")).loggedIn;show(logged?"work":"login");if(logged)loadVoices()}catch{show("login")}}
$("loginForm").onsubmit=async e=>{e.preventDefault();try{await post("/api/login",{username:$("username").value,password:$("password").value});show("work");loadVoices()}catch(x){$("loginMsg").textContent=x.message}};
$("logout").onclick=async()=>{await post("/api/logout",{});show("login")};
document.querySelectorAll(".tile").forEach(b=>b.onclick=()=>{document.querySelectorAll(".tile").forEach(x=>x.classList.remove("active"));b.classList.add("active");["chat","image","video","edit","voice","dub","caption","admin"].forEach(t=>$(t+"View").classList.toggle("hidden",t!==b.dataset.tab));if(b.dataset.tab==="admin")status()});
$("chatForm").onsubmit=async e=>{e.preventDefault();const m=$("message").value.trim();if(!m)return;addBubble(m,"user");$("message").value="";try{const d=await post("/api/chat",{message:m,provider:$("provider").value});addBubble(d.reply,"bot")}catch(x){addBubble(x.message,"bot error")}};
function addBubble(t,c){const n=document.createElement("div");n.className="bubble "+c;n.textContent=t;$("chatLog").append(n);$("chatLog").scrollTop=$("chatLog").scrollHeight}
$("makeImage").onclick=async()=>{ $("imageMsg").textContent="Generating...";try{const d=await post("/api/image",{prompt:$("imagePrompt").value});$("imageResult").src=d.image;$("imageResult").classList.remove("hidden");$("imageMsg").textContent="Done"}catch(e){$("imageMsg").textContent=e.message}};
async function upload(file,kind){const f=new FormData();f.append(kind,file);return req(kind==="image"?"/api/upload/image":"/api/upload/video",{method:"POST",body:f})}
async function pollVideo(id,el,msg){for(let i=0;i<90;i++){await new Promise(r=>setTimeout(r,5000));const d=await req("/api/video/job/"+id);msg.textContent="Video status: "+d.state;if(d.videoUrl){el.src=d.videoUrl;el.classList.remove("hidden");msg.textContent="Video ready";return}if(d.state==="failed")throw Error(d.error||"Video generation failed")}throw Error("অনেক সময় লাগছে। পরে আবার status check করো।")}
$("makeVideo").onclick=async()=>{const msg=$("videoMsg"),el=$("videoResult");msg.textContent="Starting...";try{let imageUrl=null;const file=$("videoImage").files[0];if(file)imageUrl=(await upload(file,"image")).url;const d=await post("/api/video/generate",{prompt:$("videoPrompt").value,imageUrl,duration:$("videoDuration").value,aspectRatio:$("videoRatio").value});msg.textContent="Job submitted: "+d.id;await pollVideo(d.id,el,msg)}catch(e){msg.textContent=e.message}};
$("makeEdit").onclick=async()=>{const msg=$("editMsg");msg.textContent="Uploading reference clip...";try{const rf=$("referenceFile").files[0],of=$("originalFile").files[0];if(!rf||!of)throw Error("Reference ও Original—দুটি ভিডিও নির্বাচন করো।");const fd=new FormData();fd.append("video",rf);const ref=await req("/api/upload/reference",{method:"POST",body:fd});msg.textContent="Uploading original clip...";const src=await upload(of,"video");msg.textContent="Submitting reference-guided edit...";const d=await post("/api/video/edit",{sourceUrl:src.url,mediaType:src.mimeType,guideFrameUrl:ref.guideFrameUrl,prompt:$("editPrompt").value});msg.textContent="Edit job: "+d.id;await pollVideo(d.id,$("editResult"),msg)}catch(e){msg.textContent=e.message}};
async function loadVoices(){try{const d=await req("/api/voices"),sel=$("voiceSelect"),saved=localStorage.getItem("rihadVoiceId")||d.defaultVoiceId;sel.innerHTML="";for(const v of d.voices){const o=document.createElement("option");o.value=v.voice_id;o.textContent=v.name+(v.category?` · ${v.category}`:"");sel.append(o)}if(saved&&[...sel.options].some(o=>o.value===saved))sel.value=saved;if(!d.voices.length)sel.innerHTML='<option value="">No voices available</option>';}catch(e){$("voiceMsg").textContent=e.message}}
$("loadVoices").onclick=loadVoices;$("voiceSelect").onchange=()=>localStorage.setItem("rihadVoiceId",$("voiceSelect").value);
for(const [id,out] of [["stability","stabilityValue"],["similarity","similarityValue"],["style","styleValue"],["speed","speedValue"]])$(id).oninput=()=>$(out).textContent=Number($(id).value).toFixed(2);
$("makeVoice").onclick=async()=>{$("voiceMsg").textContent="Generating...";try{const d=await post("/api/voice",{text:$("voiceText").value,voiceId:$("voiceSelect").value,settings:{stability:$("stability").value,similarityBoost:$("similarity").value,style:$("style").value,speed:$("speed").value,speakerBoost:$("speakerBoost").checked}});$("voiceResult").src=d.audio;$("voiceResult").classList.remove("hidden");$("voiceMsg").textContent="Done"}catch(e){$("voiceMsg").textContent=e.message}};
let recorder=null,recordedChunks=[];
async function sendVoiceTranscript(transcript){
 const message=String(transcript||"").trim();if(!message)return;
 addBubble(message,"user");
 try{
  const d=await post("/api/chat",{message,provider:$("provider").value});
  addBubble(d.reply,"bot");
  if($("speakReplies").checked){
   const voiceId=$("voiceSelect")?.value||"";
   const settings={stability:$("stability")?.value??0.5,similarityBoost:$("similarity")?.value??0.75,style:$("style")?.value??0,speed:$("speed")?.value??1,speakerBoost:$("speakerBoost")?.checked??true};
   const spoken=await post("/api/voice",{text:d.reply,voiceId,settings});
   const player=new Audio(spoken.audio);await player.play().catch(()=>{});
  }
 }catch(e){addBubble("Voice chat error: "+e.message,"bot error")}
}
$("recordVoice").onclick=async()=>{try{
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)throw Error("এই browser-এ microphone recording support নেই।");
 const stream=await navigator.mediaDevices.getUserMedia({audio:true});recordedChunks=[];
 recorder=new MediaRecorder(stream);
 recorder.ondataavailable=e=>{if(e.data.size)recordedChunks.push(e.data)};
 recorder.onstop=async()=>{
  stream.getTracks().forEach(t=>t.stop());$("recordVoice").disabled=false;$("stopVoice").disabled=true;
  const blob=new Blob(recordedChunks,{type:recorder.mimeType||"audio/webm"}),fd=new FormData();fd.append("audio",blob,"voice-input.webm");
  $("message").placeholder="তোমার কথা শনাক্ত করা হচ্ছে...";
  try{
   const d=await req("/api/transcribe",{method:"POST",body:fd});
   $("message").placeholder="এখানে লিখো অথবা Voice Chat ব্যবহার করো...";
   await sendVoiceTranscript(d.text);
  }catch(e){$("message").placeholder="এখানে লিখো অথবা Voice Chat ব্যবহার করো...";addBubble("Voice transcription error: "+e.message,"bot error")}
 };
 recorder.start();$("recordVoice").disabled=true;$("stopVoice").disabled=false;$("message").placeholder="রেকর্ড হচ্ছে... শেষ হলে STOP চাপো।";
 }catch(e){addBubble(e.message,"bot error")}};
$("stopVoice").onclick=()=>{if(recorder&&recorder.state!=="inactive")recorder.stop()};
$("makeCaption").onclick=async()=>{const file=$("captionFile").files[0];if(!file){$("captionMsg").textContent="ফাইল নির্বাচন করো";return}const fd=new FormData();fd.append("audio",file);$("captionMsg").textContent="Transcribing...";try{const d=await req("/api/transcribe",{method:"POST",body:fd});$("captionText").value=d.text;$("captionSrt").value=d.srt;$("captionMsg").textContent="Transcript এবং SRT তৈরি হয়েছে"}catch(e){$("captionMsg").textContent=e.message}};
$("makeDub").onclick=async()=>{const file=$("dubFile").files[0];if(!file){$("dubMsg").textContent="ভিডিও বা অডিও নির্বাচন করো";return}try{$("dubMsg").textContent="Uploading source...";const src=await upload(file,"video");const d=await post("/api/dubbing/create",{sourceUrl:src.url,sourceLanguage:$("sourceLanguage").value,targetLanguage:$("targetLanguage").value});dubState={...d,sourceUrl:src.url};$("dubMsg").textContent="Dubbing job created: "+d.projectId+" / "+d.projectStatus;$("checkDub").classList.remove("hidden")}catch(e){$("dubMsg").textContent=e.message}};
$("checkDub").onclick=async()=>{if(!dubState?.languageId){$("dubMsg").textContent="Language target ID পাওয়া যায়নি";return}try{const d=await req(`/api/dubbing/status/${dubState.projectId}/${dubState.languageId}`);$("dubMsg").textContent=`Project: ${d.projectStatus} | Dub: ${d.languageStatus}`;if(d.audioUrl){dubState.audioUrl=d.audioUrl;$("dubAudio").href=d.audioUrl;$("dubAudio").classList.remove("hidden");$("muxDub").classList.remove("hidden")}}catch(e){$("dubMsg").textContent=e.message}};
$("muxDub").onclick=async()=>{try{$("dubMsg").textContent="Creating dubbed MP4...";const d=await post("/api/dubbing/mux",{sourceUrl:dubState.sourceUrl,audioUrl:dubState.audioUrl});$("dubVideo").href=d.videoUrl;$("dubVideo").classList.remove("hidden");$("dubMsg").textContent="Dubbed MP4 ready"}catch(e){$("dubMsg").textContent=e.message}};
async function status(){try{const d=await req("/api/status");$("statuses").innerHTML="";for(const [k,v] of Object.entries(d)){const p=document.createElement("p");p.textContent=k+": "+(v?"Configured":"Missing");$("statuses").append(p)}}catch(e){$("statuses").textContent=e.message}}
$("refreshStatus").onclick=status;check();