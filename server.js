require("dotenv").config();
const express=require("express"),session=require("express-session"),helmet=require("helmet");
const rateLimit=require("express-rate-limit"),OpenAI=require("openai");
const {GoogleGenerativeAI}=require("@google/generative-ai");
const multer=require("multer"),fs=require("fs"),path=require("path"),os=require("os");
const {spawn}=require("child_process"),ffmpegPath=require("ffmpeg-static");
const cloudinary=require("cloudinary").v2;

const app=express(),PORT=process.env.PORT||3000;
app.set("trust proxy",1);
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:"3mb"}));
app.use(express.static(path.join(__dirname,"public")));
app.use(session({name:"rihad_ai_session",secret:process.env.SESSION_SECRET||"unsafe-dev-only-secret",
 resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:"lax",secure:process.env.NODE_ENV==="production",maxAge:8*60*60*1000}}));
const loginLimit=rateLimit({windowMs:15*60*1000,limit:8,standardHeaders:true,legacyHeaders:false});
const apiLimit=rateLimit({windowMs:60*1000,limit:20,standardHeaders:true,legacyHeaders:false});
const upload=multer({dest:path.join(os.tmpdir(),"rihad-ai"),limits:{fileSize:200*1024*1024}});
const admin=(req,res,next)=>req.session.isAdmin?next():res.status(401).json({error:"প্রথমে Admin Login করো।"});
const openai=()=>{if(!process.env.OPENAI_API_KEY)throw Error("Railway Variables-এ OPENAI_API_KEY বসাও।");return new OpenAI({apiKey:process.env.OPENAI_API_KEY});};
const need=(key,label)=>{if(!process.env[key])throw Error(`${label} API key Railway Variables-এ বসানো হয়নি (${key})।`);};
const lumaBase="https://agents.lumalabs.ai/v1";
async function luma(pathname,opts={}){need("LUMA_AGENTS_API_KEY","Luma");const r=await fetch(lumaBase+pathname,{...opts,headers:{Authorization:`Bearer ${process.env.LUMA_AGENTS_API_KEY}`,"Content-Type":"application/json",...(opts.headers||{})}});const d=await r.json().catch(()=>({}));if(!r.ok)throw Error(d.detail||d.error||`Luma API error ${r.status}`);return d;}
async function eleven(pathname,opts={}){need("ELEVENLABS_API_KEY","ElevenLabs");const r=await fetch("https://api.elevenlabs.io"+pathname,{...opts,headers:{"xi-api-key":process.env.ELEVENLABS_API_KEY,...(opts.headers||{})}});if(!r.ok){const t=await r.text();throw Error(t.slice(0,800)||`ElevenLabs API error ${r.status}`);}return r;}
function cloud(){if(!process.env.CLOUDINARY_URL)throw Error("Railway Variables-এ CLOUDINARY_URL বসাও।");cloudinary.config({secure:true});return cloudinary;}
async function uploadToCloudinary(file,resource_type="video"){
 const c=cloud();try{return await c.uploader.upload(file.path,{resource_type,folder:"rihad-ai",use_filename:true,unique_filename:true});}
 finally{fs.promises.unlink(file.path).catch(()=>{});}
}
function publicFrameFromVideo(publicId){
 const c=cloud();
 return c.url(publicId,{resource_type:"video",format:"jpg",secure:true,transformation:[{start_offset:"0"}]});
}
function makeSrt(words){
 const list=(words||[]).filter(w=>w.type==="word"&&Number.isFinite(w.start)&&Number.isFinite(w.end));
 const groups=[];for(let i=0;i<list.length;i+=8)groups.push(list.slice(i,i+8));
 const stamp=s=>{const ms=Math.max(0,Math.round(s*1000)),h=Math.floor(ms/3600000),m=Math.floor(ms%3600000/60000),sec=Math.floor(ms%60000/1000),milli=ms%1000;return `${String(h).padStart(2,"0")}:${String(m).padStart(2,"0")}:${String(sec).padStart(2,"0")},${String(milli).padStart(3,"0")}`;};
 return groups.map((g,i)=>`${i+1}\n${stamp(g[0].start)} --> ${stamp(g[g.length-1].end)}\n${g.map(x=>x.text).join(" ").trim()}`).join("\n\n");
}
const jobs=new Map();
app.post("/api/login",loginLimit,(req,res)=>{
 const {username,password}=req.body||{};
 if(!process.env.ADMIN_PASSWORD||!process.env.SESSION_SECRET)return res.status(503).json({error:"Railway Variables-এ ADMIN_PASSWORD এবং SESSION_SECRET বসাও।"});
 if(username!==(process.env.ADMIN_USERNAME||"admin")||password!==process.env.ADMIN_PASSWORD)return res.status(401).json({error:"Username অথবা password সঠিক নয়।"});
 req.session.regenerate(e=>{if(e)return res.status(500).json({error:"Session তৈরি হয়নি।"});req.session.isAdmin=true;res.json({ok:true});});
});
app.post("/api/logout",(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get("/api/me",(req,res)=>res.json({loggedIn:!!req.session.isAdmin}));
app.get("/api/health",(_req,res)=>res.json({ok:true,service:"RIHAD AI"}));
app.get("/api/status",admin,(_req,res)=>res.json({
 openai:!!process.env.OPENAI_API_KEY,gemini:!!process.env.GEMINI_API_KEY,
 luma:!!process.env.LUMA_AGENTS_API_KEY,elevenlabs:!!process.env.ELEVENLABS_API_KEY,
 cloudinary:!!process.env.CLOUDINARY_URL,voice:!!(process.env.ELEVENLABS_API_KEY&&process.env.ELEVENLABS_VOICE_ID)
}));
app.post("/api/chat",apiLimit,admin,async(req,res)=>{
 try{const message=String(req.body?.message||"").trim(),provider=req.body?.provider==="gemini"?"gemini":"openai";
 if(!message||message.length>8000)return res.status(400).json({error:"১–৮০০০ অক্ষরের মেসেজ লিখো।"});
 if(provider==="gemini"){need("GEMINI_API_KEY","Gemini");const g=new GoogleGenerativeAI(process.env.GEMINI_API_KEY),m=g.getGenerativeModel({model:process.env.GEMINI_MODEL||"gemini-2.5-flash"}),r=await m.generateContent(message);return res.json({reply:r.response.text(),provider:"Gemini"});}
 const r=await openai().chat.completions.create({model:process.env.OPENAI_CHAT_MODEL||"gpt-4.1-mini",messages:[{role:"user",content:message}]});
 res.json({reply:r.choices?.[0]?.message?.content||"উত্তর পাওয়া যায়নি।",provider:"ChatGPT"});
 }catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/image",apiLimit,admin,async(req,res)=>{
 try{const prompt=String(req.body?.prompt||"").trim();if(!prompt)return res.status(400).json({error:"Image prompt লিখো।"});
 const r=await openai().images.generate({model:process.env.OPENAI_IMAGE_MODEL||"gpt-image-1",prompt,size:"1024x1024"});
 const b=r.data?.[0]?.b64_json;if(!b)throw Error("Image পাওয়া যায়নি।");res.json({image:`data:image/png;base64,${b}`});
 }catch(e){res.status(502).json({error:e.message});}
});
app.get("/api/voices",apiLimit,admin,async(_req,res)=>{
 try{const r=await eleven("/v1/voices",{method:"GET"});const d=await r.json();res.json({voices:(d.voices||[]).map(v=>({voice_id:v.voice_id,name:v.name,category:v.category,preview_url:v.preview_url})),defaultVoiceId:process.env.ELEVENLABS_VOICE_ID||""});}catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/voice",apiLimit,admin,async(req,res)=>{
 try{const voiceId=String(req.body?.voiceId||process.env.ELEVENLABS_VOICE_ID||"").trim();if(!voiceId)throw Error("Voice Settings থেকে একটি ElevenLabs voice নির্বাচন করো অথবা ELEVENLABS_VOICE_ID বসাও।");
 const text=String(req.body?.text||"").trim();if(!text||text.length>5000)return res.status(400).json({error:"Voice text ১–৫০০০ অক্ষরের মধ্যে দাও।"});
 const raw=req.body?.settings||{};const clamp=(v,min,max,fallback)=>{const n=Number(v);return Number.isFinite(n)?Math.max(min,Math.min(max,n)):fallback;};
 const voice_settings={stability:clamp(raw.stability,0,1,0.5),similarity_boost:clamp(raw.similarityBoost,0,1,0.75),style:clamp(raw.style,0,1,0),use_speaker_boost:raw.speakerBoost!==false,speed:clamp(raw.speed,0.7,1.2,1)};
 const r=await eleven(`/v1/text-to-speech/${encodeURIComponent(voiceId)}`,{method:"POST",headers:{"Content-Type":"application/json","Accept":"audio/mpeg"},body:JSON.stringify({text,model_id:process.env.ELEVENLABS_TTS_MODEL||"eleven_multilingual_v2",voice_settings})});const b=Buffer.from(await r.arrayBuffer());res.json({audio:`data:audio/mpeg;base64,${b.toString("base64")}`});
 }catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/transcribe",apiLimit,admin,upload.single("audio"),async(req,res)=>{
 if(!req.file)return res.status(400).json({error:"Audio file নির্বাচন করো।"});
 try{const b=await fs.promises.readFile(req.file.path),form=new FormData();form.append("file",new Blob([b]),req.file.originalname);form.append("model_id",process.env.ELEVENLABS_STT_MODEL||"scribe_v2");
 const r=await eleven("/v1/speech-to-text",{method:"POST",body:form});const d=await r.json();res.json({text:d.text||"",srt:makeSrt(d.words||[])});}
 catch(e){res.status(502).json({error:e.message});}finally{fs.promises.unlink(req.file.path).catch(()=>{});}
});
app.post("/api/upload/video",apiLimit,admin,upload.single("video"),async(req,res)=>{
 if(!req.file)return res.status(400).json({error:"ভিডিও নির্বাচন করো।"});
 try{const d=await uploadToCloudinary(req.file,"video");res.json({url:d.secure_url,publicId:d.public_id,bytes:d.bytes,mimeType:req.file.mimetype||"video/mp4"});}
 catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/upload/image",apiLimit,admin,upload.single("image"),async(req,res)=>{
 if(!req.file)return res.status(400).json({error:"ছবি নির্বাচন করো।"});
 try{const d=await uploadToCloudinary(req.file,"image");res.json({url:d.secure_url});}
 catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/upload/reference",apiLimit,admin,upload.single("video"),async(req,res)=>{
 if(!req.file)return res.status(400).json({error:"Reference video নির্বাচন করো।"});
 try{const d=await uploadToCloudinary(req.file,"video");res.json({videoUrl:d.secure_url,guideFrameUrl:publicFrameFromVideo(d.public_id)});}
 catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/video/generate",apiLimit,admin,async(req,res)=>{
 try{const prompt=String(req.body?.prompt||"").trim();if(!prompt||prompt.length>6000)return res.status(400).json({error:"Prompt ১–৬০০০ অক্ষরের মধ্যে দাও।"});
 const video={resolution:req.body?.resolution||"720p",duration:req.body?.duration||"5s"};
 if(req.body?.imageUrl)video.start_frame={url:req.body.imageUrl};
 const d=await luma("/generations",{method:"POST",body:JSON.stringify({model:process.env.LUMA_MODEL||"ray-3.2",type:"video",prompt,aspect_ratio:req.body?.aspectRatio||"16:9",video})});
 jobs.set(d.id,{kind:"video",createdAt:Date.now()});res.json({id:d.id,state:d.state||"queued"});
 }catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/video/edit",apiLimit,admin,async(req,res)=>{
 try{const sourceUrl=String(req.body?.sourceUrl||""),guideFrameUrl=String(req.body?.guideFrameUrl||""),prompt=String(req.body?.prompt||"").trim();
 if(!sourceUrl||!prompt)return res.status(400).json({error:"Original video এবং edit prompt দিতে হবে।"});
 const video={resolution:req.body?.resolution||"720p",edit:{auto_controls:true}};
 if(guideFrameUrl)video.start_frame={url:guideFrameUrl};
 const d=await luma("/generations",{method:"POST",body:JSON.stringify({model:process.env.LUMA_MODEL||"ray-3.2",type:"video_edit",prompt,source:{url:sourceUrl,media_type:String(req.body?.mediaType||"video/mp4")},video})});
 jobs.set(d.id,{kind:"edit",createdAt:Date.now()});res.json({id:d.id,state:d.state||"queued"});
 }catch(e){res.status(502).json({error:e.message});}
});
app.get("/api/video/job/:id",apiLimit,admin,async(req,res)=>{
 try{const d=await luma(`/generations/${encodeURIComponent(req.params.id)}`);res.json({id:d.id,state:d.state,videoUrl:d.output?.[0]?.url||d.assets?.video||null,error:d.failure_reason||null});}
 catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/dubbing/create",apiLimit,admin,async(req,res)=>{
 try{const sourceUrl=String(req.body?.sourceUrl||""),targetLanguage=String(req.body?.targetLanguage||"").trim(),sourceLanguage=String(req.body?.sourceLanguage||"").trim();
 if(!sourceUrl||!targetLanguage)return res.status(400).json({error:"Source video URL ও target language দিতে হবে।"});
 const form=new FormData();form.append("source_url",sourceUrl);form.append("target_language",targetLanguage);form.append("model_id",process.env.ELEVENLABS_DUB_MODEL||"dubbing_v2.5");form.append("reference","RIHAD AI dubbing");
 if(sourceLanguage)form.append("source_language",sourceLanguage);
 const r=await eleven("/v1/dubbing/project",{method:"POST",body:form});const d=await r.json();
 const languageId=d.language_ids?.[0]||null;
 res.json({projectId:d.project_id,projectStatus:d.status,languageId,targetLanguage,sourceUrl});
 }catch(e){res.status(502).json({error:e.message});}
});
app.get("/api/dubbing/status/:projectId/:languageId",apiLimit,admin,async(req,res)=>{
 try{const [pr,lr]=await Promise.all([
  eleven(`/v1/dubbing/project/${encodeURIComponent(req.params.projectId)}`).then(r=>r.json()),
  eleven(`/v1/dubbing/project/${encodeURIComponent(req.params.projectId)}/language/${encodeURIComponent(req.params.languageId)}`).then(r=>r.json())
 ]);
 const audioUrl=lr.outputs?.lossless_audio||lr.outputs?.audio||null;
 res.json({projectStatus:pr.status,languageStatus:lr.status,audioUrl,error:lr.error||pr.error||null});
 }catch(e){res.status(502).json({error:e.message});}
});
app.post("/api/dubbing/mux",apiLimit,admin,async(req,res)=>{
 const {sourceUrl,audioUrl}=req.body||{};if(!sourceUrl||!audioUrl)return res.status(400).json({error:"Source video ও dubbed audio URL দরকার।"});
 const dir=await fs.promises.mkdtemp(path.join(os.tmpdir(),"rihad-mux-")),videoPath=path.join(dir,"source.mp4"),audioPath=path.join(dir,"dub.flac"),outPath=path.join(dir,"dubbed.mp4");
 try{
  const [vr,ar]=await Promise.all([fetch(sourceUrl),fetch(audioUrl)]);if(!vr.ok||!ar.ok)throw Error("Source video বা dubbed audio download করা যায়নি।");
  await Promise.all([fs.promises.writeFile(videoPath,Buffer.from(await vr.arrayBuffer())),fs.promises.writeFile(audioPath,Buffer.from(await ar.arrayBuffer()))]);
  await new Promise((resolve,reject)=>{const p=spawn(ffmpegPath,["-y","-i",videoPath,"-i",audioPath,"-map","0:v:0","-map","1:a:0","-c:v","copy","-c:a","aac","-b:a","192k","-shortest","-movflags","+faststart",outPath]);let err="";p.stderr.on("data",x=>err+=x.toString());p.on("error",reject);p.on("close",c=>c===0?resolve():reject(Error(err.slice(-1200)||"FFmpeg failed")));});
  const d=await cloud().uploader.upload(outPath,{resource_type:"video",folder:"rihad-ai/dubbed",format:"mp4"});res.json({videoUrl:d.secure_url});
 }catch(e){res.status(502).json({error:e.message});}finally{fs.promises.rm(dir,{recursive:true,force:true}).catch(()=>{});}
});
app.listen(PORT,()=>console.log(`RIHAD AI listening on ${PORT}`));
