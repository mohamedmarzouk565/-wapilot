(()=>{
'use strict';
const el=id=>document.getElementById(id);const root=document.documentElement;
/* ---------- theme ---------- */
const themeStore='cm_theme_v3';
function setTheme(t){root.setAttribute('data-theme',t);try{localStorage.setItem(themeStore,t)}catch{}el('themeToggle').textContent=t==='light'?'🌙 الوضع الداكن':'☀️ الوضع الفاتح'}
setTheme((()=>{try{return localStorage.getItem(themeStore)==='dark'?'dark':'light'}catch{return 'light'}})());
el('themeToggle').addEventListener('click',()=>setTheme(root.getAttribute('data-theme')==='dark'?'light':'dark'));

/* ---------- small helpers ---------- */
const openExt=url=>window.open(url,'_blank','noopener,noreferrer');
el('openWaPilot').onclick=()=>openExt('https://app.wapilot.net/');
el('openCampaignsWaPilot').onclick=()=>openExt('https://app.wapilot.net/whatsapp/campaigns');
el('openWhatsAppWeb').onclick=()=>openExt('https://web.whatsapp.com/');
el('openInstancePage').onclick=()=>openExt(H&&H.instance?'https://app.wapilot.net/whatsapp/instances/'+encodeURIComponent(H.instance)+'/manage':'https://app.wapilot.net/whatsapp/instances');
const bridgeNotice=t=>{el('bridgeStatus').textContent=t};
const sendNotice=t=>{el('sendStatus').textContent=t};
function goTab(name){const b=document.querySelector(`[data-tab="${name}"]`);if(b)b.click();window.scrollTo({top:0,behavior:'smooth'})}
function duration(sec){sec=Math.max(0,Math.round(sec));const h=Math.floor(sec/3600),m=Math.round((sec%3600)/60);if(h)return `${h} ساعة${m?' و'+m+' دقيقة':''}`;if(m)return `${m} دقيقة`;return `${sec} ثانية`}
function ask(title,text,choices){return new Promise(resolve=>{
 const close=el('modalClose'),back=el('modal'),pc=close.onclick,pb=back.onclick;
 const restore=()=>{close.onclick=pc;back.onclick=pb};
 modal(title,text,choices.map(c=>({name:c.name,secondary:c.secondary,run:()=>{restore();resolve(c.value)}})));
 close.onclick=()=>{closeModal();restore();resolve(null)};
 back.onclick=e=>{if(e.target===back){closeModal();restore();resolve(null)}};
})}
async function busy(btn,fn){const b=el(btn);if(b)b.disabled=true;try{return await fn()}finally{if(b)b.disabled=false}}

/* ---------- server health ---------- */
let H=null,pacingLoaded=false;
function setBadge(id,text,ok){const b=el(id);if(!b)return;b.textContent=text;b.classList.toggle('ok',ok===true);b.classList.toggle('no',ok===false)}
async function refreshHealth(){
 if(bridgeBase===null){el('launchHint').classList.remove('hidden');setBadge('serverBadge','السيرفر مش متوصل',false);renderChecklist();return null}
 try{H=await bridgeReq('/bridge/health');el('launchHint').classList.add('hidden');}
 catch(e){H=null;el('launchHint').classList.remove('hidden');setBadge('serverBadge','السيرفر مش شغال',false);renderChecklist();return null}
 setBadge('serverBadge','السيرفر شغال ✓ V'+H.version,true);
 setBadge('easyInstance',H.instance?'✅ الحساب: '+H.instance:(H.configured?'اختار الرقم':'لم يتم الربط'),H.instance?true:undefined);
 const linked=!!(H.configured&&H.instance);
 el('linkedBox').classList.toggle('hidden',!linked);
 if(linked&&!tokenEditing){el('tokenForm').classList.add('hidden');el('connectEasy').classList.add('hidden')}
 if(!linked){el('tokenForm').classList.remove('hidden');el('connectEasy').classList.remove('hidden')}
 el('linkedInstance').textContent=H.instance||'—';el('linkedToken').textContent=H.token_hint||'—';
 el('textFormatLabel').textContent=H.text_format?'✅ متحددة: '+(H.text_label||H.text_format):'⚠ لسه ما اتكشفتش — هيستخدم طريقة النسخة القديمة (wapilot.net). الأفضل تعمل اكتشاف.';
 const mk=H.media_kinds||{};
 el('mediaFormatLabel').textContent=Object.keys(mk).length?`🖼 الصور: ${mk.image?'✅ '+mk.image:'⬜ لسه — اختار صورة واعمل اكتشاف'}\n🎬 الفيديو: ${mk.video?'✅ '+mk.video:'⬜ لسه — اختار فيديو واعمل اكتشاف (لو هتبعت فيديوهات)'}${H.media_text_separate?'\n(الكلام بيتبعت في رسالة لوحده بعد الصورة/الفيديو)':''}`:H.media_format?'✅ متحددة: '+(H.media_label||H.media_format)+(H.media_text_separate?' — والكلام في رسالة لوحده بعد الصورة':''):'❌ لسه ما اتكشفتش — لازم تعملها مرة واحدة قبل ما تبعت صور.';
 el('mediaFormatHint').textContent=H.media_format?'✅ إرسال الصور جاهز. الصورة اللي تختارها من الجهاز بتترفع مرة واحدة على catbox.moe علشان تبقى رابط مباشر (WaPilot بيحتاج رابط)، وبعدين كل الرسايل بتستخدم نفس الرابط.':'ℹ لإرسال صورة مع الكلام لازم مرة واحدة: «إعدادات الربط» ← «اكتشاف» جنب الصورة (بعد ما تختار الصورة هنا).';
 if(!pacingLoaded&&H.pacing){pacingLoaded=true;const p=H.pacing;el('pMin').value=p.min_delay;el('pMax').value=p.max_delay;el('pBreakEvery').value=p.break_every;el('pBreakMinutes').value=p.break_minutes;el('pDaily').value=p.daily_limit;el('pHour').value=p.hour_limit||25;
  el('cTextPath').value=H.custom_text_path||'';el('cTextTemplate').value=H.custom_text_template||'';el('cMediaPath').value=H.custom_media_path||'';el('cMediaTemplate').value=H.custom_media_template||'';el('cUseText').checked=H.text_format==='custom';el('cUseMedia').checked=H.media_format==='custom'}
 renderChecklist();updateEstimate();show('statConsent',fmt(H.sent_today||0));renderGuard(H.guard);
 return H;
}
let lastStatus=null;
function mediaReadyFor(kind){return !!(H&&((H.media_kinds||{})[kind]||(H.media_format&&H.media_format!=='smart')))}
function renderChecklist(){
 const rows=[];
 rows.push(H?'✅ السيرفر المحلي شغال — الأرقام والإعدادات بتتحفظ في فولدر data':'❌ السيرفر المحلي مش شغال — شغّل OPEN_CAMPAIGN_MANAGER.pyw');
 rows.push(H&&H.instance?'✅ حساب WaPilot مربوط: '+H.instance:'⬜ اربط حساب WaPilot (الخطوة 1)');
 rows.push(lastStatus===true?'✅ واتساب متصل':lastStatus===false?'❌ واتساب مش متصل — اعمل QR (الخطوة 2)':'⬜ افحص اتصال واتساب (الخطوة 2)');
 rows.push(H&&H.text_format?'✅ طريقة إرسال الكلام متحددة':'⚠ اكتشف طريقة إرسال الكلام (الخطوة 3) — مستحسن');
 rows.push(mediaReadyFor('image')?'✅ طريقة إرسال الصور متحددة':'⬜ اكتشف طريقة إرسال الصور (الخطوة 3) — لو هتبعت صور');if(H&&(H.media_kinds||{}).video)rows.push('✅ طريقة إرسال الفيديو متحددة');
 if(H)rows.push(`📊 اتبعت النهارده: ${fmt(H.sent_today)} من ${fmt(H.pacing.daily_limit)}`);
 el('settingsChecklist').replaceChildren(...rows.map(t=>{const d=document.createElement('div');d.textContent=t;return d}));
}
el('retryBridge').onclick=()=>busy('retryBridge',async()=>{await refreshHealth();if(H){await window.cmSyncFromServer();await refreshJobs()}});

/* ---------- step 1: connect ---------- */
async function setup(instance,resetInstance){
 const token=el('easyToken').value.trim();
 if(!token&&!(H&&H.configured))throw Error('الصق مفتاح WaPilot الأول');
 const d=await bridgeReq('/bridge/setup',{token,instance:instance||'',reset_instance:!!resetInstance});el('easyToken').value='';
 if(d.instances&&d.instances.length>1&&!d.instance){
  el('selectInstanceWrap').classList.remove('hidden');el('easyInstanceSelect').replaceChildren(...d.instances.map(x=>{const o=document.createElement('option');o.value=x.id;o.textContent=x.id+(x.phone?' — '+x.phone:'')+(x.status?' ('+x.status+')':'');return o}));
  bridgeNotice('عندك أكتر من رقم في WaPilot. اختار الرقم اللي هتبعت منه.');await refreshHealth();return false}
 el('selectInstanceWrap').classList.add('hidden');
 if(!d.instance){bridgeNotice('⚠ المفتاح اشتغل بس مفيش أي رقم واتساب في حسابك على WaPilot. ضيف رقم (Instance) من لوحة WaPilot الأول.');await refreshHealth();return false}
 bridgeNotice('✅ اتربط الحساب: '+d.instance);await refreshHealth();return true;
}
let tokenEditing=false;
el('changeToken').onclick=()=>{tokenEditing=true;el('tokenForm').classList.remove('hidden');el('connectEasy').classList.remove('hidden');el('connectEasy').textContent='💾 حفظ المفتاح الجديد';el('easyToken').focus()};
el('changeInstance').onclick=()=>busy('changeInstance',async()=>{try{const ok=await setup('',true);if(ok){bridgeNotice('✅ الرقم: '+H.instance+' (عندك رقم واحد بس في WaPilot).');await checkStatus()}}catch(e){modal('مش هينفع',e.message)}});
el('unlinkAccount').onclick=async()=>{if(!(await ask('فصل الحساب؟','هيتمسح المفتاح من جهازك وهتحتاج تلصقه تاني علشان تبعت. الأرقام والحملات مش هتتأثر.',[{name:'افصل',value:1},{name:'إلغاء',secondary:true,value:0}])))return;try{await bridgeReq('/bridge/unlink',{});tokenEditing=false;el('connectEasy').textContent='🔗 ربط الحساب';await refreshHealth();bridgeNotice('اتفصل الحساب.')}catch(e){modal('مش هينفع',e.message)}};
el('connectEasy').onclick=()=>busy('connectEasy',async()=>{try{if(await setup()){tokenEditing=false;el('connectEasy').textContent='🔗 ربط الحساب';await refreshHealth();await checkStatus()}}catch(e){bridgeNotice('⚠ '+e.message);modal('الربط ما نجحش',e.message)}});
el('selectEasyInstance').onclick=()=>busy('selectEasyInstance',async()=>{try{if(await setup(el('easyInstanceSelect').value))await checkStatus()}catch(e){modal('الربط ما نجحش',e.message)}});

/* ---------- step 2: WhatsApp status / QR ---------- */
async function checkStatus(silent){
 try{const r=await bridgeReq('/bridge/status');lastStatus=r.connected;renderChecklist();
  const t=r.connected===true?`✅ واتساب متصل (${r.status}). مش محتاج QR.`:r.connected===false?`❌ واتساب مش متصل (${r.status}). اضغط «عرض QR» وامسحه من الموبايل.`:`ℹ WaPilot ما وضّحش الحالة (${r.status}). لو بتبعت عادي يبقى متصل.`;
  if(!silent||!el('qrImage').getAttribute('src'))el('qrHelp').textContent=t;if(r.connected&&!silent){el('qrImage').removeAttribute('src');el('qrImage').style.display='none'}return r.connected}
 catch(e){if(!silent)el('qrHelp').textContent='⚠ '+e.message;return null}
}
el('checkWaStatus').onclick=()=>busy('checkWaStatus',()=>checkStatus());
el('showQR').onclick=()=>busy('showQR',async()=>{try{const r=await bridgeReq('/bridge/qr');el('qrImage').src=r.image;el('qrImage').style.display='block';el('qrHelp').textContent='امسح الكود من الموبايل: واتساب ← الأجهزة المرتبطة ← ربط جهاز. بعدها اضغط «فحص الاتصال». الكود بيتغير كل شوية؛ لو انتهى اضغط «عرض QR» تاني.'}catch(e){el('qrHelp').textContent='⚠ '+e.message}});

/* ---------- step 3: detect send formats on the operator's own number ---------- */
function testPhone(){const p=el('testPhone').value.replace(/\D/g,'').replace(/^00/,'');try{localStorage.setItem('cm_test_phone',p)}catch{}return p}
try{el('testPhone').value=localStorage.getItem('cm_test_phone')||''}catch{}
async function detect(kind){
 const phone=testPhone();
 if(!/^[1-9]\d{8,14}$/.test(phone))return modal('رقمك ناقص','اكتب رقمك بالصيغة الدولية من غير + (مثال 2010xxxxxxxx أو 9665xxxxxxxx).');
 if(!el('ownPhoneConfirm').checked)return modal('تأكيد','علّم على «أؤكد إن ده رقمي» الأول.');
 let attachment=null;
 if(kind==='media'){
  try{attachment=composeAttachment()}catch(e){return modal('الصورة',e.message)}
  if(!attachment){const go=await ask('اختار صورة الأول','روح تبويب «إنشاء حملة» ← الخطوة 3 واختار الصورة (أو الصقها)، وارجع اضغط «اكتشاف».',[{name:'روح لإنشاء حملة',value:1},{name:'إلغاء',secondary:true,value:0}]);if(go)goTab('compose');return}
  attachment=await attachmentPayload(attachment);
 }
 let start=0;const message=el('testMessage').value.trim()||'تجربة Campaign Manager';
 while(true){
  sendNotice(kind==='media'&&start===0&&attachment&&attachment.base64?'⏳ بيرفع الصورة علشان تبقى رابط WaPilot يقدر يفتحه، وبعدين بيجرّب طرق الإرسال... (ممكن ياخد دقيقة)':`⏳ بجرّب طريقة ${start+1}... (الطرق اللي WaPilot يرفضها بتتخطى لوحدها)`);
  let r;
  try{r=await bridgeReq('/bridge/detect',{kind,phone,own_number:true,message,attachment,start},{timeout:900000})}
  catch(e){sendNotice('⚠ '+e.message);return modal('الاكتشاف وقف',e.message+(e.kind==='disconnected'?'\n\nاربط واتساب بالـQR الأول.':''))}
  if(!r.found){
   const tried=(r.tried||[]).map(t=>`#${t.number}: ${t.error}`).join('\n');
   sendNotice('❌ ولا طريقة نجحت. التفاصيل:\n'+tried);
   return modal('ما لقيناش طريقة شغالة',`${r.upload_error?'⚠ '+r.upload_error+'\n\n':''}WaPilot رفض كل الطرق المعروفة.\n${tried}\n\nالحل: افتح صفحة الـAPI في حسابك (app.wapilot.net/api-doc/v2) وخد سكرين شوت لجزء الإرسال${kind==='media'?' (Send Image / Media)':''}، واملا «الإعداد اليدوي» تحت، أو ابعت السكرين شوت للي بيساعدك.`);
  }
  sendNotice(`📤 WaPilot قبل الطريقة #${r.number} (${r.label}). شوف موبايلك.`);
  const q=kind==='media'?`بصّ على واتساب في رقمك ${phone}:\nوصلتك رسالة «${message} (#${r.number})» ومعاها الصورة/الفيديو؟${r.media_link?'\n\n(رابط الصورة اللي اتبعت: '+r.media_link+')':''}`:`بصّ على واتساب في رقمك ${phone}:\nوصلتك رسالة «${message} (#${r.number})»؟`;
  const choices=kind==='media'
   ?[{name:'✅ الصورة والكلام وصلوا',value:'yes'},{name:'🖼 الصورة وصلت من غير الكلام',value:'img_only'},{name:'❌ وصل الكلام بس / ما وصلش حاجة — جرّب اللي بعدها',secondary:true,value:'next'},{name:'إلغاء',secondary:true,value:null}]
   :[{name:'✅ أيوه وصلت',value:'yes'},{name:'لأ ما وصلتش — جرّب اللي بعدها',secondary:true,value:'next'},{name:'إلغاء',secondary:true,value:null}];
  const a=await ask('وصلتك؟',q+'\n\n(ممكن تتأخر لحد دقيقة — استنى شوية قبل ما ترد)',choices);
  if(a==='yes'||a==='img_only'){
   const sep=a==='img_only';
   await bridgeReq('/bridge/confirm-format',{kind,id:r.id,text_separate:sep});await refreshHealth();
   sendNotice('✅ اتحفظت طريقة '+(kind==='media'?'الصور':'الكلام')+': '+r.label+(sep?' — والكلام هيتبعت في رسالة لوحده بعد الصورة':''));
   return modal('تمام ✅',kind==='media'?(sep?'اتحفظت. WaPilot مش بيحط الكلام تحت الصورة، فالبرنامج هيبعت الصورة وبعدها على طول الكلام في رسالة تانية لنفس الشخص.':'اتحفظت. كل رسالة هتوصل صورة وتحتها الكلام.'):'اتحفظت الطريقة دي ومش هتحتاج تعيد الاكتشاف تاني.\n\nلو هتبعت صور، اختار صورة في «إنشاء حملة» واعمل اكتشاف الصور كمان.');
  }
  if(a!=='next'){sendNotice('اتلغى الاكتشاف.');return}
  start=r.next;if(start>=r.total){sendNotice('❌ خلصت الطرق.');return modal('خلصت الطرق','جربنا كل الطرق المعروفة. استخدم «الإعداد اليدوي» من توثيق WaPilot.')}
 }
}
el('detectText').onclick=()=>busy('detectText',()=>detect('text'));
el('detectMedia').onclick=()=>busy('detectMedia',()=>detect('media'));
el('forgetText').onclick=()=>busy('forgetText',async()=>{await bridgeReq('/bridge/forget-format',{kind:'text'});await refreshHealth()});
el('forgetMedia').onclick=()=>busy('forgetMedia',async()=>{await bridgeReq('/bridge/forget-format',{kind:'media'});await refreshHealth()});
el('sendTest').onclick=()=>busy('sendTest',async()=>{
 const phone=testPhone();if(!/^[1-9]\d{8,14}$/.test(phone))return sendNotice('⚠ اكتب رقمك بالصيغة الدولية');
 if(!el('ownPhoneConfirm').checked)return sendNotice('⚠ علّم على «أؤكد إن ده رقمي»');
 let attachment=null;
 if(el('testWithAttachment').checked){try{attachment=composeAttachment()}catch(e){return sendNotice('⚠ '+e.message)}if(!attachment)return sendNotice('⚠ اختار صورة في «إنشاء حملة» الأول');attachment=await attachmentPayload(attachment)}
 try{sendNotice('⏳ بيبعت...');await bridgeReq('/bridge/test',{phone,message:el('testMessage').value.trim()||'تجربة',attachment},{timeout:120000});sendNotice('📤 WaPilot قبل رسالة التجربة. شوف موبايلك.')}catch(e){sendNotice('⚠ '+e.message)}
});
el('saveCustom').onclick=()=>busy('saveCustom',async()=>{try{await bridgeReq('/bridge/custom',{custom_text_path:el('cTextPath').value,custom_text_template:el('cTextTemplate').value,custom_media_path:el('cMediaPath').value,custom_media_template:el('cMediaTemplate').value,use_text:el('cUseText').checked,use_media:el('cUseMedia').checked});await refreshHealth();modal('اتحفظ','اتحفظ الإعداد اليدوي. جرّبه بـ«إرسال رسالة تجربة واحدة».')}catch(e){modal('ما اتحفظش',e.message)}});

/* ---------- pacing ---------- */
function pacing(){let p={min_delay:Math.max(20,pacing.n('pMin',45)),max_delay:Math.max(20,pacing.n('pMax',90)),break_every:Math.max(0,pacing.n('pBreakEvery',20)),break_minutes:Math.max(1,pacing.n('pBreakMinutes',10)),daily_limit:Math.max(1,pacing.n('pDaily',150)),hour_limit:Math.max(1,pacing.n('pHour',25))};if(p.max_delay<p.min_delay)p.max_delay=p.min_delay;return p}
pacing.n=(id,d)=>{const v=Number(el(id).value);return el(id).value!==''&&Number.isFinite(v)?v:d};
function dailyLimit(p){const g=H&&H.guard;return g&&g.enabled?g.level:p.daily_limit}
function estimateSeconds(n,p){if(n<=1)return 0;const avg=(p.min_delay+p.max_delay)/2;let s=(n-1)*avg;if(p.break_every>0)s+=Math.floor((n-1)/p.break_every)*Math.max(0,p.break_minutes*60-avg);return s}
function updateEstimate(){const p=pacing();p.daily_limit=dailyLimit(p);const n=[...selected].filter(x=>contacts.get(x)&&contacts.get(x).consent!=='optout').length;
 let t=`⏱ فاصل عشوائي بين ${p.min_delay} و${p.max_delay} ثانية${p.break_every?`، واستراحة ${p.break_minutes} دقيقة كل ${p.break_every} رسالة`:''}، وأقصى ${fmt(p.daily_limit)} رسالة في اليوم.`;
 if(n){const days=Math.ceil(n/p.daily_limit);t+=`\nالمحدد دلوقتي ${fmt(n)} رقم ← هياخد تقريبًا ${duration(estimateSeconds(Math.min(n,p.daily_limit),p))}${days>1?` في اليوم، على ${days} أيام (بيكمّل لوحده أول اليوم الجديد لو البرنامج مفتوح)`:''}.`}
 if(p.min_delay<30)t+='\n⚠ فاصل أقل من 30 ثانية بيزوّد احتمال إن واتساب يقفل الرقم.';
 if(p.daily_limit>250)t+='\n⚠ أكتر من 250 رسالة في اليوم من رقم عادي خطر على الرقم، خصوصًا لو جديد.';
 el('pacingEstimate').textContent=t}
let pacingTimer=null;
for(const id of ['pMin','pMax','pBreakEvery','pBreakMinutes','pDaily','pHour'])el(id).addEventListener('input',()=>{updateEstimate();try{updateAutoInfo()}catch{}clearTimeout(pacingTimer);pacingTimer=setTimeout(()=>{if(H)bridgeReq('/bridge/pacing',pacing()).catch(()=>{})},800)});
el('composeOnlyNew').onchange=()=>{el('sentFilter').value=el('composeOnlyNew').checked?'never':'all';recalc()};
const _render=window.render;window.render=function(){_render.apply(this,arguments);updateEstimate();if(typeof updateAutoInfo==='function')try{updateAutoInfo()}catch{}};


/* ---------- 🛡 safety guard: warm-up ladder + restriction alert ---------- */
let guardLoaded=false,lastRestrictAt=0;
function fmtTime(ms){return new Date(ms).toLocaleString('ar-EG',{weekday:'long',hour:'2-digit',minute:'2-digit'})}
function guardText(g){
 if(!g)return {cls:'warn',t:'—'};
 if(g.restricted){const left=Math.max(0,g.restricted_until-Date.now());
  return {cls:'bad',t:`⛔ الرقم اتقيد من واتساب (${fmtTime(g.restricted_at)}).\nالإرسال واقف لوحده لحد ${fmtTime(g.restricted_until)} — باقي ${duration(left/1000)}.\nبعدها هيكمّل لوحده بحد ${g.level} رسالة في اليوم (تسخين من جديد). لو واتساب اتفصل هيطلب منك QR.`}}
 if(!g.enabled)return {cls:'warn',t:`⚠ وضع الأمان مقفول — الحد اليومي يدوي. اتبعت النهارده ${fmt(g.sent_today)}.`};
 const next=g.level<g.max?`بعد ${g.days_per_step-g.clean_days} يوم كمان من غير قيد الحد يبقى ${Math.min(g.max,g.level+g.step)}.`:'وصلنا لأقصى حد.';
 return {cls:'',t:`🛡 وضع الأمان شغال: الحد النهارده ${g.level} رسالة — اتبعت ${fmt(g.sent_today)}، والساعة دي ${fmt(g.sent_last_hour)}/${pacing().hour_limit}.\n${next}`};
}
function renderGuard(g){
 if(!g)return;if(H)H.guard=g;
 const {cls,t}=guardText(g);
 for(const id of ['guardBanner','guardStatus']){const b=el(id);if(!b)continue;b.className='guard-banner'+(cls?' '+cls:'');b.textContent=t}
 el('gClear').classList.toggle('hidden',!g.restricted);
 const on=!!g.enabled;el('pDaily').disabled=on;el('autoDaily').disabled=on;
 if(on){el('pDaily').title=el('autoDaily').title='بيتحدد لوحده من وضع الأمان';el('autoDaily').value=g.level;el('pDaily').value=g.level}
 if(!guardLoaded){guardLoaded=true;el('gEnabled').checked=on;el('gStart').value=g.start;el('gStep').value=g.step;el('gDays').value=g.days_per_step;el('gMax').value=g.max;el('gMin').value=g.min}
 el('guardEvents').innerHTML=(g.events||[]).length?(g.events||[]).map(e=>`<div>${e.type==='restricted'?'⛔':e.type==='up'?'⬆':e.type==='down'?'⬇':'•'} <span dir="ltr">${esc(new Date(e.t).toLocaleString('en-GB'))}</span> — ${esc(e.note)}</div>`).join(''):'لسه مفيش أحداث.';
 if(g.restricted&&g.restricted_at&&g.restricted_at!==lastRestrictAt){
  if(lastRestrictAt){toast('⛔ الرقم اتقيد دلوقتي — الإرسال وقف لوحده');flashTitle('⛔ الرقم اتقيد');try{if(window.Notification&&Notification.permission==='granted')new Notification('⛔ واتساب قيّد الرقم',{body:'الإرسال وقف لوحده لمدة 24 ساعة.'})}catch{}}
  lastRestrictAt=g.restricted_at;
 }else if(!lastRestrictAt)lastRestrictAt=g.restricted_at||-1;
 updateEstimate();try{updateAutoInfo()}catch{}
}
let titleTimer=null;function flashTitle(t){const orig=document.title;let on=false,n=0;clearInterval(titleTimer);titleTimer=setInterval(()=>{document.title=(on=!on)?t:orig;if(++n>40){clearInterval(titleTimer);document.title=orig}},800)}
el('gSave').onclick=()=>busy('gSave',async()=>{try{const r=await bridgeReq('/bridge/guard',{enabled:el('gEnabled').checked,start:+el('gStart').value,step:+el('gStep').value,days_per_step:+el('gDays').value,max:+el('gMax').value,min:+el('gMin').value});guardLoaded=false;renderGuard(r.guard);toast('💾 اتحفظ')}catch(e){modal('ما اتحفظش',e.message)}});
el('gEnabled').onchange=()=>el('gSave').click();
el('gReset').onclick=()=>busy('gReset',async()=>{const r=await bridgeReq('/bridge/guard',{reset_level:true});renderGuard(r.guard);toast('↺ الحد رجع للبداية')});
el('gClear').onclick=async()=>{if(!(await ask('إلغاء الإيقاف؟','استخدم ده بس لو متأكد إن الرقم مش مقيد (مثلًا النت هو اللي فصل). الإرسال وقت القيد بيطوّل القيد وممكن يوصل لحظر نهائي.',[{name:'الرقم سليم — كمّل',value:1},{name:'لأ، استنى',secondary:true,value:0}])))return;const r=await bridgeReq('/bridge/guard/clear',{});renderGuard(r.guard)};
try{if(window.Notification&&Notification.permission==='default')document.addEventListener('click',function once(){Notification.requestPermission().catch(()=>{});document.removeEventListener('click',once)},{once:true})}catch{}

/* ---------- start with Windows ---------- */
function drawAutostart(st){
 const on=!!st.enabled;
 el('autostartOn').classList.toggle('hidden',on||!st.supported);el('autostartOff').classList.toggle('hidden',!on);
 setBadge('autostartBadge',!st.supported?'على ويندوز بس':on?'✅ شغال — هيفتح لوحده مع ويندوز':'مقفول',st.supported?on:false);
}
async function refreshAutostart(){if(bridgeBase===null)return;try{drawAutostart(await bridgeReq('/bridge/autostart'))}catch{}}
el('autostartOn').onclick=()=>busy('autostartOn',async()=>{try{drawAutostart(await bridgeReq('/bridge/autostart',{enabled:true}));modal('تمام ✅','من دلوقتي البرنامج هيفتح لوحده كل ما تفتح اللابتوب وتعمل تسجيل دخول، والإرسال التلقائي هيكمّل لوحده.\n\nجرّبها: اعمل ريستارت للجهاز وشوف الشباك الأزرق والصفحة هيفتحوا لوحدهم.')}catch(e){modal('ما اشتغلش',e.message)}});
el('autostartOff').onclick=()=>busy('autostartOff',async()=>{try{drawAutostart(await bridgeReq('/bridge/autostart',{enabled:false}));toast('اتلغى التشغيل مع ويندوز')}catch(e){modal('مش هينفع',e.message)}});

/* ---------- start a campaign ---------- */
el('sendAutomatic').onclick=()=>busy('sendAutomatic',async()=>{
 const v=validateDraft();
 if(v.error){show('composeStatus','⚠ '+v.error);return modal('مش هينفع نبدأ',v.error)}
 if(bridgeBase===null||!(await refreshHealth()))return modal('السيرفر مش شغال','شغّل OPEN_CAMPAIGN_MANAGER.pyw (وسيب شباكه مفتوح) وبعدين افتح البرنامج من الرابط اللي بيفتحه أو من Campaign_Manager.html.');
 if(!H.configured||!H.instance){if(await ask('الحساب مش مربوط','لازم تربط حساب WaPilot الأول (مرة واحدة).',[{name:'روح لإعدادات الربط',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return}
 if(v.attachment&&!mediaReadyFor(v.attachment.type)){if(await ask(v.attachment.type==='video'?'طريقة إرسال الفيديو مش متحددة':'طريقة إرسال الصور مش متحددة','قبل أول حملة بـ'+(v.attachment.type==='video'?'فيديو':'صورة')+' لازم تعمل «اكتشاف» على رقمك مرة واحدة من «إعدادات الربط» ← الخطوة 3 (وانت مختار نفس النوع).\nأو شيله وابعت كلام بس.',[{name:'روح لإعدادات الربط',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return}
 const st=await checkStatus(true);
 if(st===false){if(await ask('واتساب مش متصل','WaPilot بيقول إن رقمك مش متصل. اربطه بالـQR الأول وإلا كل الرسائل هتفشل.',[{name:'روح للـQR',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return}
 const tmpl=finalTemplate();
 if(/\[[^\]]{1,30}\]/.test(tmpl)){const go=await ask('خانات فاضية','الرسالة فيها خانات بين [ ] زي [السعر] لسه ما اتملتش. تبعت كده؟',[{name:'ارجع أعدّل',value:0},{name:'ابعت كده',secondary:true,value:1}]);if(!go)return}
 const p=pacing();p.daily_limit=dailyLimit(p);v.ok=window.cmWarmFirst(v.ok);const n=v.ok.length;
 const name=el('campaignName').value.trim()||('حملة '+new Date().toLocaleDateString('en-GB'));
 try{
  show('composeStatus',v.attachment&&v.attachment.file?'⏳ بيرفع الصورة/الفيديو مرة واحدة علشان تبقى رابط، وبيجهّز الحملة...':'⏳ بيجهّز الحملة...');setTimeout(refreshLibrary,4000);
  const r=await bridgeReq('/bridge/campaign',{name,message:tmpl,pacing:p,attachment:await attachmentPayload(v.attachment),recipients:v.ok.map(x=>({phone:x.phone,name:x.name||'',consent:x.consent}))},{timeout:180000});
  campaigns.unshift({id:'CMP-'+Date.now(),name,channel:'wapilot',message:tmpl,attachment:attachmentSummary(v.attachment),date:new Date().toISOString(),recipients:v.ok.map(x=>x.phone),status:'بدأت',job_id:r.job_id});campaignsSave();renderCampaigns();
  show('composeStatus',`✅ الحملة بدأت لـ ${fmt(n)} رقم${v.excluded?` (اتشال ${fmt(v.excluded)} طالبين إيقاف)`:''} — الوقت المتوقع ${duration(estimateSeconds(Math.min(n,p.daily_limit),p))}. العدّاد تحت، وتقدر تقفل الصفحة؛ الإرسال شغال طول ما شباك البرنامج مفتوح.`);
  track(r.job_id,name);
 }catch(e){show('composeStatus','⚠ '+e.message);modal('الحملة ما بدأتش',e.message)}
});


/* ---------- 🤖 auto-send: all not-yet-messaged numbers, batch after batch, until the daily limit, every day ---------- */
const AUTO_KEYS=['autoBatch','autoGap','autoDaily','autoStart','autoEnd','autoScope'];
try{const saved=JSON.parse(localStorage.getItem('cm_auto_v2')||'{}');for(const k of AUTO_KEYS)if(saved[k]!=null&&saved[k]!=='')el(k).value=saved[k]}catch{}
function autoSettings(){const n=(id,d,lo,hi)=>{const raw=el(id).value,v=Math.round(Number(raw));return raw!==''&&Number.isFinite(v)?Math.min(hi,Math.max(lo,v)):d};
 const a={batch:n('autoBatch',20,1,200),gap:n('autoGap',25,1,600),daily:n('autoDaily',150,1,5000),start:n('autoStart',0,0,23),end:n('autoEnd',24,1,24)};if(a.end<=a.start)a.end=Math.min(24,a.start+1);return a}
function autoPool(){
 const src=(el('autoScope').value==='filtered'?filtered.map(r=>contacts.get(r.phone)).filter(Boolean):[...contacts.values()]).sort((a,b)=>(a.added||0)-(b.added||0));
 return window.cmWarmFirst(src.filter(r=>r&&r.consent!=='optout'&&!r.lastSent));
}
function autoIsMine(r){return r&&r.auto}
function updateAutoInfo(){
 const a=autoSettings(),p=pacing(),poolList=autoPool(),pool=poolList.length;if(H&&H.guard&&H.guard.enabled)a.daily=H.guard.level;const warm=poolList.filter(r=>r.chatted).length;
 const live=lastDrawn&&lastDrawn.auto&&LIVE.includes(lastDrawn.status);
 const paused=lastDrawn&&lastDrawn.auto&&lastDrawn.status==='paused'&&lastDrawn.remaining>0;
 el('autoStartBtn').classList.toggle('hidden',!!(live||paused));
 el('autoStopBtn').classList.toggle('hidden',!live);
 el('autoResumeBtn').classList.toggle('hidden',!paused);
 let t='';
 if(live)t=`🤖 الإرسال التلقائي شغال: اتبعت ${fmt(lastDrawn.accepted)} من ${fmt(lastDrawn.total)} — ${el('liveCountdown').textContent}\n`;
 else if(paused)t=`⏸ الإرسال التلقائي متوقف: ${lastDrawn.pause_reason||''}\n`;
 const batchesPerDay=Math.ceil(Math.min(a.daily,Math.max(pool,1))/a.batch);
 const perMsg=(p.min_delay+p.max_delay)/2;
 const dayWork=Math.min(a.daily,pool)*perMsg+Math.max(0,batchesPerDay-1)*a.gap*60;
 const windowSec=(a.end-a.start)*3600;
 const days=pool?Math.ceil(pool/a.daily):0;
 t+=pool?`${warm?`💬 ${fmt(warm)} منهم كلّموك قبل كده — هيتبعتلهم الأول.\n`:''}فاضل ${fmt(pool)} رقم ما اتبعتلهمش ← ${fmt(Math.ceil(pool/a.batch))} دفعة (كل دفعة ${a.batch}). في اليوم ${fmt(Math.min(a.daily,pool))} رسالة على ${batchesPerDay} دفعات، ${a.start===0&&a.end===24?'طول اليوم والليل':'من الساعة '+a.start+' لحد '+a.end} — هيخلصوا في حوالي ${days} ${days===1?'يوم':'أيام'}.`:'✅ مفيش أرقام باقية — كل الأرقام اتبعتلها.';
 if(pool&&dayWork>windowSec)t+=`\n⚠ الدفعات دي محتاجة حوالي ${duration(dayWork)} في اليوم، أكتر من مواعيد الإرسال (${a.end-a.start} ساعة) — قلّل الانتظار بين الدفعات أو وسّع المواعيد، وإلا هيبعت أقل من الحد اليومي.`;
 if(a.daily>250)t+='\n⚠ أكتر من 250 في اليوم خطر على الرقم.';
 el('autoInfo').textContent=t;
}
for(const id of AUTO_KEYS)el(id).addEventListener(id==='autoScope'?'change':'input',()=>{const o={};for(const k of AUTO_KEYS)o[k]=el(k).value;try{localStorage.setItem('cm_auto_v2',JSON.stringify(o))}catch{}updateAutoInfo()});
async function prechecks(attachment){
 if(bridgeBase===null||!(await refreshHealth())){modal('السيرفر مش شغال','شغّل OPEN_CAMPAIGN_MANAGER.pyw (وسيب شباكه مفتوح).');return false}
 if(!H.configured||!H.instance){if(await ask('الحساب مش مربوط','اربط حساب WaPilot الأول (مرة واحدة).',[{name:'روح لإعدادات الربط',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return false}
 if(attachment&&!mediaReadyFor(attachment.type)){if(await ask('طريقة إرسال الصور مش متحددة','اعمل «اكتشاف» الصورة مرة واحدة من «إعدادات الربط» ← الخطوة 3، أو شيل الصورة.',[{name:'روح لإعدادات الربط',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return false}
 const st=await checkStatus(true);
 if(st===false){if(await ask('واتساب مش متصل','اربط الرقم بالـQR الأول.',[{name:'روح للـQR',value:1},{name:'إلغاء',secondary:true,value:0}]))goTab('settings');return false}
 return true;
}
el('autoStartBtn').onclick=()=>busy('autoStartBtn',async()=>{
 if(!el('messageText').value.trim())return modal('اكتب الرسالة','اكتب نص الرسالة في الخطوة 2 الأول.');
 let attachment;try{attachment=composeAttachment()}catch(e){return modal('الصورة',e.message)}
 try{show('composeStatus','⏳ بيحدّث قائمة اللي كلّموك على الواتساب علشان يبعتلهم الأول...');const wn=await bridgeReq('/bridge/wa-numbers',undefined,{timeout:120000});await window.cmApplyWaNumbers(wn.numbers||[])}catch(e){}
 show('composeStatus','');
 const pool=autoPool();
 if(!pool.length)return modal('مفيش حد باقي','كل الأرقام '+(el('autoScope').value==='filtered'?'اللي في نتيجة البحث ':'')+'اتبعتلها قبل كده.');
 if(!(await prechecks(attachment)))return;
 const tmpl=finalTemplate();
 if(/\[[^\]]{1,30}\]/.test(tmpl)){const go=await ask('خانات فاضية','الرسالة فيها خانات بين [ ] زي [السعر] لسه ما اتملتش. تبعت كده؟',[{name:'ارجع أعدّل',value:0},{name:'ابعت كده',secondary:true,value:1}]);if(!go)return}
 const a=autoSettings(),p=pacing();if(H&&H.guard&&H.guard.enabled)a.daily=H.guard.level;
 if(H&&H.guard&&H.guard.restricted)return modal('⛔ الرقم مقيد دلوقتي',guardText(H.guard).t+'\n\nاستنى لحد ما القيد يخلص — أو ابدأ دلوقتي والبرنامج هيستنى لوحده ويبدأ بعد القيد.');
 const name='🤖 '+(el('campaignName').value.trim()||'إرسال تلقائي '+new Date().toLocaleDateString('en-GB'));
 try{
  show('composeStatus',attachment&&attachment.file?'⏳ بيرفع الصورة وبيجهّز الإرسال التلقائي...':'⏳ بيجهّز الإرسال التلقائي...');setTimeout(refreshLibrary,4000);
  const r=await bridgeReq('/bridge/campaign',{auto:true,name,message:tmpl,attachment:await attachmentPayload(attachment),
   pacing:{min_delay:p.min_delay,max_delay:p.max_delay,break_every:a.batch,break_minutes:a.gap,daily_limit:a.daily,start_hour:a.start,end_hour:a.end,hour_limit:p.hour_limit},
   recipients:pool.map(x=>({phone:x.phone,name:x.name||'',consent:x.consent}))},{timeout:180000});
  campaigns.unshift({id:'CMP-'+Date.now(),name,channel:'wapilot',message:tmpl,attachment:attachmentSummary(attachment),date:new Date().toISOString(),recipients:pool.map(x=>x.phone),status:'بدأ',job_id:r.job_id});campaignsSave();renderCampaigns();
  show('composeStatus',`🤖 الإرسال التلقائي بدأ لـ ${fmt(r.total)} رقم${r.skipped?` (اتشال ${fmt(r.skipped)} كانوا اتبعتلهم قبل كده)`:''}: دفعات ${a.batch} كل ${a.gap} دقيقة، لحد ${a.daily} في اليوم. سيب اللابتوب مفتوح.`);
  track(r.job_id,name);
 }catch(e){show('composeStatus','⚠ '+e.message);modal('الإرسال التلقائي ما بدأش',e.message)}
});
el('autoStopBtn').onclick=async()=>{if(!lastDrawn)return;if(await ask('إيقاف الإرسال التلقائي؟','هيوقف بعد الرسالة اللي بتتبعت دلوقتي. تقدر تكمّل بعدين من نفس المكان بزرار «استكمال الإرسال التلقائي».',[{name:'⏹ أوقفه',value:1},{name:'لأ',secondary:true,value:0}]))jobAction('/bridge/pause',lastDrawn.id)};
el('autoResumeBtn').onclick=()=>busy('autoResumeBtn',async()=>{if(!lastDrawn)return;if(!(await prechecks(null)))return;if(!(await resumeWithChoice(lastDrawn)))return;jobAction('/bridge/resume',lastDrawn.id)});


/* ---------- 📚 saved library: every sent message / picture / video, ready to copy or reuse ---------- */
let LIB=[],libFilter='all';
function toast(t){const d=document.createElement('div');d.className='toast';d.textContent=t;document.body.append(d);setTimeout(()=>d.remove(),2600)}
function libFileUrl(it,download){return (bridgeBase||'')+'/bridge/library/file?id='+encodeURIComponent(it.id)+(download?'&download=1':'')+(!viaServer&&CM_BR?'&key='+encodeURIComponent(CM_BR.key):'')}
async function copyText(t){
 try{await navigator.clipboard.writeText(t);return true}catch{}
 const ta=document.createElement('textarea');ta.value=t;ta.style.position='fixed';ta.style.opacity='0';document.body.append(ta);ta.select();let ok=false;try{ok=document.execCommand('copy')}catch{}ta.remove();return ok;
}
async function libBlob(it){const r=await fetch(libFileUrl(it));if(!r.ok)throw Error('الملف مش موجود');return r.blob()}
async function toPng(blob){
 if(blob.type==='image/png')return blob;
 const img=await createImageBitmap(blob);const c=document.createElement('canvas');c.width=img.width;c.height=img.height;c.getContext('2d').drawImage(img,0,0);
 return await new Promise(res=>c.toBlob(res,'image/png'));
}
async function libCopy(it){
 if(it.type==='text'){toast(await copyText(it.text)?'📋 اتنسخت الرسالة — الصقها بـ Ctrl+V':'⚠ ما قدرناش ننسخ، علّم على النص وانسخه بإيدك');return}
 if(it.type==='image'&&it.file!==false){
  try{const png=await toPng(await libBlob(it));await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);toast('📋 اتنسخت الصورة — الصقها بـ Ctrl+V في واتساب أو أي مكان');return}
  catch(e){if(it.url&&await copyText(it.url)){toast('📋 اتنسخ رابط الصورة');return}toast('⚠ المتصفح ما سمحش بنسخ الصورة — استخدم «تنزيل»');return}
 }
 if(it.url){toast(await copyText(it.url)?'📋 اتنسخ رابط الفيديو (المتصفحات مش بتسمح بنسخ ملف الفيديو نفسه) — أو استخدم «تنزيل»':'⚠ ما قدرناش ننسخ');return}
 toast('ℹ المتصفحات مش بتسمح بنسخ الفيديو نفسه — دوس «تنزيل» وابعته كملف');
}
async function libUse(it){
 if(it.type==='text'){
  const apply=()=>{el('messageText').value=it.text;if(it.title&&!el('campaignName').value.trim())el('campaignName').value=it.title;updatePreview();goTab('compose');setTimeout(()=>el('messageText').focus(),200);toast('✉ الرسالة اتحطت في «إنشاء حملة»')};
  if(el('messageText').value.trim()&&el('messageText').value.trim()!==it.text.trim()){const ok=await ask('استبدال الرسالة؟','الرسالة اللي في «إنشاء حملة» هتتبدل بالرسالة دي.',[{name:'استبدال',value:1},{name:'إلغاء',secondary:true,value:0}]);if(!ok)return}
  apply();
 }else{
  try{
   if(it.size){const blob=await libBlob(it);chooseAttachmentFile(new File([blob],it.name||('file'+(it.type==='image'?'.jpg':'.mp4')),{type:it.mime||blob.type}))}
   else if(it.url){chooseAttachmentFile(null);el('attachmentType').value=it.type;el('attachmentLink').classList.remove('hidden');el('attachmentUrl').value=it.url;updatePreview()}
   goTab('compose');setTimeout(()=>el('composeAttachment').scrollIntoView({behavior:'smooth',block:'center'}),200);toast((it.type==='image'?'🖼 الصورة':'🎬 الفيديو')+' اتحط في «إنشاء حملة»');
  }catch(e){return modal('مش هينفع',e.message)}
 }
 bridgeReq('/bridge/library/use',{id:it.id}).catch(()=>{});
}
function libCard(it){
 const d=document.createElement('div');d.className='lib-card';
 const when=new Date(it.last_used||it.created).toLocaleDateString('en-GB');
 const meta=document.createElement('div');meta.className='lib-meta';
 meta.textContent=(it.type==='text'?'✉ رسالة':it.type==='image'?'🖼 صورة':'🎬 فيديو')+` · اتبعتت ${fmt(it.used||1)} مرة · آخر مرة ${when}`;
 if(it.title){const t=document.createElement('div');t.className='lib-title';t.textContent=it.title;d.append(t)}
 d.append(meta);
 if(it.type==='text'){const t=document.createElement('div');t.className='lib-text';t.textContent=it.text;d.append(t)}
 else if(it.size||it.url){const m=document.createElement(it.type==='image'?'img':'video');m.className='lib-thumb';m.src=it.size?libFileUrl(it):it.url;if(it.type==='image'){m.loading='lazy';m.alt=it.name||''}else{m.controls=true;m.preload='metadata'}d.append(m)}
 const bar=document.createElement('div');bar.className='btnbar';
 const btn=(label,cls,fn)=>{const b=document.createElement('button');b.type='button';b.className='btn sm '+cls;b.textContent=label;b.onclick=fn;bar.append(b)};
 btn('📋 نسخ','good',()=>libCopy(it));
 btn(it.type==='text'?'✉ استخدمها':'📎 استخدمه في حملة','secondary',()=>libUse(it));
 if(it.size)btn('⬇ تنزيل','secondary',()=>{const a=document.createElement('a');a.href=libFileUrl(it,true);a.download=it.name||'file';document.body.append(a);a.click();a.remove()});
 btn('🗑','danger',async()=>{if(await ask('حذف من المحفوظات؟','هيتشال من المحفوظات بس — مش هيأثر على أي حاجة اتبعتت.',[{name:'احذف',value:1},{name:'إلغاء',secondary:true,value:0}])){await bridgeReq('/bridge/library/delete',{id:it.id});refreshLibrary()}});
 d.append(bar);return d;
}
function renderLibrary(){
 const q=cmNormalizeQuery(el('libSearch').value||'');
 const list=LIB.filter(it=>(libFilter==='all'||it.type===libFilter)&&(!q||cmNormalizeQuery((it.text||'')+' '+(it.title||'')+' '+(it.name||'')).includes(q)));
 const n={text:0,image:0,video:0};for(const it of LIB)n[it.type]=(n[it.type]||0)+1;
 el('libCount').textContent=`${fmt(n.text)} رسالة · ${fmt(n.image)} صورة · ${fmt(n.video)} فيديو`;
 const grid=el('libGrid');grid.replaceChildren();
 if(!list.length){const e=document.createElement('div');e.className='lib-empty';e.textContent=LIB.length?'مفيش حاجة مطابقة للبحث.':'لسه مفيش محفوظات. أول ما تبعت رسالة أو صورة أو فيديو هيتحفظوا هنا لوحدهم — أو ضيف بنفسك من الأزرار فوق.';grid.append(e)}
 else for(const it of list.slice(0,300))grid.append(libCard(it));
 renderSuggest();
}
function renderSuggest(){
 const box=el('libSuggest');if(!box)return;
 const texts=LIB.filter(i=>i.type==='text');const media=LIB.filter(i=>i.type!=='text'&&(i.size||i.url));
 if(!texts.length&&!media.length){box.classList.add('hidden');return}
 const typed=cmNormalizeQuery(el('messageText').value||'');
 let tl=texts.slice().sort((a,b)=>(b.last_used||0)-(a.last_used||0));
 if(typed.length>=3)tl=tl.filter(i=>cmNormalizeQuery(i.text).includes(typed.slice(0,40))).concat(tl.filter(i=>!cmNormalizeQuery(i.text).includes(typed.slice(0,40))));
 tl=tl.filter(i=>i.text.trim()!==el('messageText').value.trim()).slice(0,6);
 box.replaceChildren();box.classList.remove('hidden');
 const ttl=document.createElement('div');ttl.className='ttl';ttl.innerHTML='<span>📚 من المحفوظات — دوس على أي واحدة تتحط على طول</span>';
 const all=document.createElement('a');all.href='#';all.textContent='كل المحفوظات ←';all.onclick=e=>{e.preventDefault();goTab('library')};ttl.append(all);box.append(ttl);
 const chips=document.createElement('div');chips.className='lib-chips';
 for(const it of tl){const c=document.createElement('button');c.type='button';c.className='lib-chip';c.title=it.text;c.textContent='✉ '+(it.title?it.title+' — ':'')+it.text.replace(/\s+/g,' ').slice(0,70);c.onclick=()=>libUse(it);chips.append(c)}
 for(const it of media.slice(0,8)){const w=document.createElement('span');w.className='lib-mini-wrap';let m;
  if(it.type==='image'){m=document.createElement('img');m.src=it.size?libFileUrl(it):it.url;m.loading='lazy'}else{m=document.createElement('video');m.src=it.size?libFileUrl(it):it.url;m.preload='metadata';m.muted=true}
  m.className='lib-mini';m.title=(it.type==='image'?'صورة: ':'فيديو: ')+(it.name||'');m.onclick=()=>libUse(it);w.append(m);
  if(it.type==='video'){const t=document.createElement('span');t.className='tag';t.textContent='▶ فيديو';w.append(t)}
  chips.append(w)}
 box.append(chips);
}
async function refreshLibrary(){if(bridgeBase===null)return;try{const d=await bridgeReq('/bridge/library');LIB=d.items||[];renderLibrary()}catch{}}
el('libFilter').addEventListener('click',e=>{const b=e.target.closest('button[data-f]');if(!b)return;libFilter=b.dataset.f;for(const x of el('libFilter').children)x.classList.toggle('active',x===b);renderLibrary()});
el('libSearch').addEventListener('input',renderLibrary);
let sugTimer=null;el('messageText').addEventListener('input',()=>{clearTimeout(sugTimer);sugTimer=setTimeout(renderSuggest,250)});
el('libSaveCurrent').onclick=()=>busy('libSaveCurrent',async()=>{const t=el('messageText').value.trim();if(!t)return modal('مفيش رسالة','اكتب رسالة في «إنشاء حملة» الأول.');try{await bridgeReq('/bridge/library/add',{text:t,title:el('campaignName').value.trim()});await refreshLibrary();toast('💾 اتحفظت الرسالة')}catch(e){modal('ما اتحفظتش',e.message)}});
el('libUpload').onchange=async()=>{const files=[...el('libUpload').files];el('libUpload').value='';let ok=0;
 for(const f of files){if(!/^(image|video)\//.test(f.type)||f.size>16*1024*1024){toast('⚠ '+f.name+': صورة أو فيديو لحد 16 ميجا بس');continue}
  try{await bridgeReq('/bridge/library/add',{attachment:await attachmentPayload({type:f.type.split('/')[0],file:f})},{timeout:120000});ok++}catch(e){toast('⚠ '+e.message)}}
 await refreshLibrary();if(ok)toast(`💾 اتحفظ ${ok} ملف`)};


/* ---------- ✏ edit a running/paused campaign ---------- */
let jeAttachment=undefined;   // undefined = keep, null = remove, object = new
function jeMediaText(){if(jeAttachment===null)return '🚫 من غير صورة';if(jeAttachment)return (jeAttachment.type==='video'?'🎬 فيديو جديد: ':'🖼 صورة جديدة: ')+(jeAttachment.file?jeAttachment.file.name:jeAttachment.url);const mi=lastDrawn&&lastDrawn.media_info;return mi?(mi.type==='video'?'🎬 الفيديو الحالي: ':'🖼 الصورة الحالية: ')+(mi.name||'ملف'):'بدون صورة'}
function jeRender(){el('jeMediaLabel').textContent=jeMediaText();const pv=el('jePreview');pv.replaceChildren();if(jeAttachment&&jeAttachment.file){const m=document.createElement(jeAttachment.type==='video'?'video':'img');m.src=URL.createObjectURL(jeAttachment.file);if(m.tagName==='VIDEO')m.controls=true;pv.append(m)}}
el('liveBtnEdit').onclick=()=>{if(!lastDrawn)return;el('jeText').value=lastDrawn.message||'';jeAttachment=undefined;jeRender();el('jobEditor').classList.remove('hidden');el('jeText').focus()};
el('jeCancel').onclick=()=>el('jobEditor').classList.add('hidden');
el('jeFile').onchange=()=>{const f=el('jeFile').files[0];el('jeFile').value='';if(!f)return;if(!/^(image|video)\//.test(f.type))return toast('⚠ صورة أو فيديو بس');if(f.size>16*1024*1024)return toast('⚠ أقصى حجم 16 ميجا');jeAttachment={type:f.type.split('/')[0],file:f};jeRender()};
el('jeRemove').onclick=()=>{jeAttachment=null;jeRender()};
el('jeKeep').onclick=()=>{jeAttachment=undefined;jeRender()};
el('jeFromCompose').onclick=()=>{const t=finalTemplate();if(t)el('jeText').value=t;let a=null;try{a=composeAttachment()}catch(e){return toast('⚠ '+e.message)}jeAttachment=a||null;jeRender();toast('↙ اتنقلت الرسالة'+(a?' والصورة':'')+' من الخطوات فوق')};
async function saveJobEdit(jobId,message,att){
 const body={job_id:jobId,message};
 if(att===null)body.remove_attachment=true;else if(att)body.attachment=await attachmentPayload(att);
 return bridgeReq('/bridge/job/update',body,{timeout:180000});
}
el('jeSave').onclick=()=>busy('jeSave',async()=>{
 if(!lastDrawn)return;const t=el('jeText').value.trim();if(!t)return modal('اكتب الرسالة','الرسالة فاضية.');
 if(jeAttachment&&!mediaReadyFor(jeAttachment.type))return modal('طريقة الإرسال مش متحددة','اعمل «اكتشاف» '+(jeAttachment.type==='video'?'الفيديو':'الصورة')+' مرة واحدة من «إعدادات الربط» الأول.');
 try{toast(jeAttachment&&jeAttachment.file?'⏳ بيرفع الصورة ويحفظ...':'⏳ بيحفظ...');const r=await saveJobEdit(lastDrawn.id,t,jeAttachment);
  el('jobEditor').classList.add('hidden');toast('✅ اتحفظ — الرسايل الجاية هتتبعت بالتعديل الجديد');lastDrawn.message=r.message;lastDrawn.media_info=r.media_info;drawJobInfo(lastDrawn);setTimeout(refreshLibrary,3000)}
 catch(e){modal('ما اتحفظش',e.message)}
});
function drawJobInfo(r){const mi=r.media_info;el('liveMsgInfo').textContent=r.message?('الرسالة: «'+r.message.replace(/\s+/g,' ').slice(0,60)+(r.message.length>60?'…':'')+'»'+(mi?' + '+(mi.type==='video'?'فيديو':'صورة'):'')):'';el('liveBtnEdit').classList.toggle('hidden',r.status==='finished')}
/* resume: if the steps above now hold a different message/picture, ask which one to continue with */
async function resumeWithChoice(job){
 let a=null;try{a=composeAttachment()}catch{}
 const t=finalTemplate();
 const differs=t&&(t!==(job.message||'')||!!a);
 if(differs){
  const ch=await ask('تكمّل بأنهي رسالة؟',`الرسالة اللي في «إنشاء حملة» دلوقتي مختلفة عن رسالة الحملة دي.\n\nالحالية: «${(job.message||'').slice(0,120)}»${job.media_info?' + '+(job.media_info.type==='video'?'فيديو':'صورة'):''}\nالجديدة: «${t.slice(0,120)}»${a?' + '+(a.type==='video'?'فيديو':'صورة')+' جديدة':' (من غير صورة)'}`,
   [{name:'✅ كمّل بالرسالة الجديدة',value:'new'},{name:'كمّل بالقديمة',secondary:true,value:'old'},{name:'إلغاء',secondary:true,value:null}]);
  if(!ch)return false;
  if(ch==='new'){if(a&&!mediaReadyFor(a.type)){modal('طريقة الإرسال مش متحددة','اعمل «اكتشاف» الصورة/الفيديو مرة واحدة من «إعدادات الربط» الأول.');return false}
   try{toast('⏳ بيحدّث رسالة الحملة...');const r=await saveJobEdit(job.id,t,a||null);job.message=r.message;job.media_info=r.media_info}catch(e){modal('ما اتحدّثتش',e.message);return false}}
 }
 return true;
}

/* ---------- 📱 open from the phone ---------- */
function drawMobile(m){
 const on=!!m.enabled;el('mobileOn').classList.toggle('hidden',on);el('mobileOff').classList.toggle('hidden',!on);el('mobileNewKey').classList.toggle('hidden',!on);
 setBadge('mobileBadge',on?(m.running?'✅ شغال':'⚠ متفعّل بس مش شغال'):'مقفول',on?!!m.running:undefined);
 el('mobileBox').classList.toggle('hidden',!on||!m.urls.length);
 if(on&&m.urls.length){el('mobileQr').src=m.qr;el('mobileUrl').textContent=m.urls[0]}
 else if(on&&!m.urls.length)setBadge('mobileBadge','⚠ اللابتوب مش متوصل بواي فاي',false);
}
async function refreshMobile(){if(bridgeBase===null||!viaServerLocal())return;try{drawMobile(await bridgeReq('/bridge/mobile'))}catch{}}
function viaServerLocal(){return !(window.CM_SERVED===1&&!['127.0.0.1','localhost'].includes(location.hostname))}
el('mobileOn').onclick=()=>busy('mobileOn',async()=>{try{drawMobile(await bridgeReq('/bridge/mobile',{enabled:true}))}catch(e){modal('ما اشتغلش',e.message)}});
el('mobileOff').onclick=()=>busy('mobileOff',async()=>{try{drawMobile(await bridgeReq('/bridge/mobile',{enabled:false}))}catch(e){modal('مش هينفع',e.message)}});
el('mobileNewKey').onclick=async()=>{if(!(await ask('كود جديد؟','أي موبايل فاتح البرنامج بالكود القديم هيتقفل، ولازم تصوّر الكود الجديد.',[{name:'اعمل كود جديد',value:1},{name:'إلغاء',secondary:true,value:0}])))return;try{drawMobile(await bridgeReq('/bridge/mobile',{enabled:true,regenerate:true}))}catch(e){modal('مش هينفع',e.message)}};
el('mobileCopy').onclick=async()=>toast(await copyText(el('mobileUrl').textContent)?'📋 اتنسخ الرابط':'⚠ انسخه بإيدك');
if(!viaServerLocal()){el('mobileCard').classList.add('hidden');el('autostartCard').classList.add('hidden')}

/* ---------- live tracking ---------- */
const STATES={restricted_wait:'⛔ الرقم مقيد — واقف 24 ساعة',hour_wait:'وصل حد الساعة — مستني',night_wait:'برا مواعيد الإرسال — بيكمّل الصبح',running:'بتبدأ',sending:'بيبعت',waiting:'مستني الفاصل',resting:'استراحة',cooldown:'تهدئة (WaPilot طلب)',daily_wait:'وصل حد اليوم — بيكمّل بكرة',paused:'متوقفة مؤقتًا',stopped:'انتهت (أنت أوقفتها)',finished:'خلصت ✅'};
const LIVE=['running','sending','waiting','resting','cooldown','daily_wait','night_wait','restricted_wait','hour_wait'];
let lastDrawn=null;
let currentJob='',currentName='',poller=null,polling=false,logRows=[];
function appliedKey(id){return 'cm_applied_'+id}
function getApplied(id){try{return Number(localStorage.getItem(appliedKey(id))||0)}catch{return 0}}
function setApplied(id,n){try{localStorage.setItem(appliedKey(id),String(n))}catch{}}
const applying=new Set();
async function applyResults(job){ // mark contacts as sent / failed, exactly once per result
 if(applying.has(job.id))return;applying.add(job.id);
 try{
 let since=getApplied(job.id),guard=0;
 let res=job.results&&job.results_from===since?job.results:null;
 while(since<job.results_total&&guard++<400){
  if(!res){const r=await bridgeReq('/bridge/job?id='+encodeURIComponent(job.id)+'&since='+since);res=r.results;job.results_total=r.results_total}
  if(!res||!res.length)break;
  await window.cmMarkResults(res,job.name);since+=res.length;setApplied(job.id,since);res=null;
 }
 }finally{applying.delete(job.id)}
}
function updateCampaignEntry(r){let changed=false;for(const c of campaigns)if(c.job_id===r.id){const s=`${STATES[r.status]||r.status} — اتبعت ${r.accepted}/${r.total}${r.failed?' (فشل '+r.failed+')':''}`;if(c.status!==s){c.status=s;changed=true}}if(changed){campaignsSave();renderCampaigns()}}
function drawJob(r){
 el('liveCampaignPanel').classList.remove('hidden');el('liveCampaignMini').classList.toggle('hidden',!LIVE.includes(r.status)&&r.status!=='paused');
 el('liveName').textContent=r.name;el('liveState').textContent=STATES[r.status]||r.status;
 el('liveAccepted').textContent=fmt(r.accepted);el('liveFailed').textContent=fmt(r.failed);el('liveRemaining').textContent=fmt(r.remaining);el('liveTotal').textContent=fmt(r.total);
 el('livePercent').textContent=r.percent+'% مكتمل';el('liveFill').style.width=r.percent+'%';el('liveProgress').setAttribute('aria-valuenow',String(r.percent));
 const nxt=r.seconds_to_next;
 let detail0=null;
 if(r.auto){const b=`الدفعة ${r.batch_no} من ${r.batch_total}`;
  detail0={sending:`${b} — بيبعت رسالة ${r.in_batch+1} من ${r.batch_size}`,waiting:`${b} — الرسالة ${r.in_batch+1} من ${r.batch_size} بعد ${nxt} ثانية`,resting:`✓ الدفعة ${Math.max(1,r.batch_no-1)} خلصت — ${b} هتبدأ بعد ${duration(nxt)}`,night_wait:`برا مواعيد الإرسال — هيبدأ تاني بعد ${duration(nxt)}`}[r.status]||null}
 if(r.status==='restricted_wait')detail0=`⛔ الرقم اتقيد — هيكمّل لوحده بعد ${duration(nxt)} بحد أقل`;
 if(r.status==='hour_wait')detail0=`وصل حد الساعة (${pacing().hour_limit}) — هيكمّل بعد ${duration(nxt)}`;
 const detail=(detail0||{sending:'بيبعت للرقم رقم '+(r.processed+1),waiting:`الرسالة الجاية بعد ${nxt} ثانية`,resting:`استراحة لحماية الرقم — باقي ${duration(nxt)}`,cooldown:`WaPilot طلب تهدئة — هيكمّل بعد ${duration(nxt)}`,daily_wait:`وصلت ${fmt(r.sent_today)} رسالة النهارده — هيكمّل بعد ${duration(nxt)}`,finished:'اتبعت لكل الأرقام',paused:'متوقفة — اضغط «استكمال»',stopped:'الحملة انتهت',running:'بيبدأ...'}[r.status]||'')+(r.slow&&['waiting','sending'].includes(r.status)?' • 🐢 هدّينا شوية علشان الفشل زاد':'');
 el('liveCountdown').textContent=detail;
 el('livePause').classList.toggle('hidden',r.status!=='paused');el('livePause').textContent=r.status==='paused'?'⏸ '+(r.pause_reason||'متوقفة'):'';
 el('liveError').textContent=r.last_error?'آخر خطأ: '+r.last_error:'';
 el('liveBtnPause').classList.toggle('hidden',!LIVE.includes(r.status));
 el('liveBtnResume').classList.toggle('hidden',r.status!=='paused'&&r.status!=='stopped'||r.remaining===0);
 el('liveBtnStop').classList.toggle('hidden',r.status==='finished'||r.status==='stopped');
 el('miniFill').style.width=r.percent+'%';el('miniCount').textContent=fmt(r.accepted)+' / '+fmt(r.total);el('miniState').textContent=(STATES[r.status]||r.status)+(detail?' • '+detail:'')+(r.failed?' • فشل: '+r.failed:'');
 el('miniStop').classList.toggle('hidden',!LIVE.includes(r.status));
 const gr=r.guard,restricted=r.status==='restricted_wait'||(gr&&gr.restricted);
 for(const id of ['liveGuard','miniGuard']){el(id).classList.toggle('hidden',!restricted);if(restricted)el(id).textContent=gr?guardText(gr).t:'⛔ الرقم اتقيد'}
 if(gr)renderGuard(gr);
 lastDrawn=r;drawJobInfo(r);updateAutoInfo();
}
function addLog(results){
 for(const x of results)logRows.unshift(x);logRows=logRows.slice(0,200);
 el('liveLog').innerHTML=logRows.map(x=>`<tr><td>${x.i+1}</td><td dir="ltr">+${esc(x.phone)}</td><td>${x.ok?'<span class="sent-ok">✓ اتبعتت</span>':'<span class="sent-fail">✗ '+esc(x.error||'فشل')+'</span>'}</td><td dir="ltr">${new Date(x.at).toLocaleTimeString('en-GB')}</td></tr>`).join('');
}
async function poll(){
 if(!currentJob||polling)return;polling=true;
 try{
  const since=getApplied(currentJob);
  const r=await bridgeReq('/bridge/job?id='+encodeURIComponent(currentJob)+'&since='+since);
  if(r.results&&r.results.length){addLog(r.results);r.results_from=since;await applyResults(r)}
  drawJob(r);updateCampaignEntry(r);if(r.sent_today!=null)show('statConsent',fmt(r.sent_today));
  if(!LIVE.includes(r.status)){stopPolling();refreshJobs();if(r.status==='finished'){try{localStorage.removeItem('cm_job_v3')}catch{}}}
 }catch(e){
  if(e.status===404){stopPolling();try{localStorage.removeItem('cm_job_v3')}catch{}el('liveCampaignPanel').classList.add('hidden');el('liveCampaignMini').classList.add('hidden')}
  else el('liveCountdown').textContent='⚠ '+e.message;
 }finally{polling=false}
}
function stopPolling(){if(poller){clearInterval(poller);poller=null}}
function track(id,name){
 if(currentJob!==id)logRows=[];
 currentJob=id;currentName=name||'';try{localStorage.setItem('cm_job_v3',id)}catch{}
 stopPolling();poll();poller=setInterval(poll,1500);
}
async function jobAction(path,id){try{await bridgeReq(path,{job_id:id||currentJob});if((id||currentJob)===currentJob||path==='/bridge/resume')track(id||currentJob);await poll();refreshJobs()}catch(e){modal('مش هينفع',e.message)}}
el('liveBtnPause').onclick=()=>jobAction('/bridge/pause');
el('liveBtnResume').onclick=async()=>{if(lastDrawn&&!(await resumeWithChoice(lastDrawn)))return;const st=await checkStatus(true);if(st===false&&!(await ask('واتساب مش متصل','WaPilot بيقول إن الرقم مش متصل. تكمّل برضه؟',[{name:'روح للـQR',value:0},{name:'كمّل برضه',secondary:true,value:1}]))){goTab('settings');return}jobAction('/bridge/resume')};
el('liveBtnStop').onclick=async()=>{if(await ask('إنهاء الحملة؟','الأرقام اللي ما اتبعتلهاش مش هتتبعت في الحملة دي. (لو عايز ترجعلها بعدين استخدم «إيقاف مؤقت» بدل كده.)',[{name:'أيوه أنهيها',value:1},{name:'لأ',secondary:true,value:0}]))jobAction('/bridge/stop')};
el('miniStop').onclick=()=>jobAction('/bridge/pause');
el('miniOpen').onclick=()=>{goTab('compose');setTimeout(()=>el('liveCampaignPanel').scrollIntoView({behavior:'smooth',block:'center'}),150)};
el('liveBtnFailed').onclick=async()=>{if(!currentJob)return;try{let all=[],since=0,total=1;while(since<total){const r=await bridgeReq('/bridge/job?id='+encodeURIComponent(currentJob)+'&since='+since);total=r.results_total;if(!r.results.length)break;all.push(...r.results);since+=r.results.length}const failed=all.filter(x=>!x.ok);if(!failed.length)return modal('مفيش','مفيش أرقام فشلت في الحملة دي 👍');download(csv([['Phone','Name','Error'],...failed.map(x=>['+'+x.phone,contacts.get(x.phone)?.name||'',x.error||''])]),'failed_numbers.csv')}catch(e){modal('خطأ',e.message)}};

/* ---------- jobs tab ---------- */
async function refreshJobs(){
 if(bridgeBase===null){el('jobsRows').innerHTML='<tr><td colspan="5">شغّل السيرفر المحلي علشان تشوف الحملات</td></tr>';return}
 let d;try{d=await bridgeReq('/bridge/jobs')}catch(e){el('jobsRows').innerHTML=`<tr><td colspan="5">${esc(e.message)}</td></tr>`;return}
 const jobs=d.jobs||[];
 el('jobsRows').innerHTML=jobs.length?jobs.map(j=>`<tr><td>${esc(j.name)}${j.has_media?' 🖼':''}</td><td dir="ltr">${esc(new Date(j.created).toLocaleString('en-GB'))}</td><td>${fmt(j.accepted)} / ${fmt(j.total)}${j.failed?` <span class="sent-fail">(فشل ${fmt(j.failed)})</span>`:''}</td><td><span class="badge">${esc(STATES[j.status]||j.status)}</span>${j.status==='paused'&&j.pause_reason?`<div class="hint">${esc(j.pause_reason)}</div>`:''}</td><td class="btnbar"><button class="btn secondary sm" data-job-view="${esc(j.id)}">عرض</button>${(j.status==='paused'||j.status==='stopped')&&j.remaining?`<button class="btn good sm" data-job-resume="${esc(j.id)}">▶ استكمال</button>`:''}</td></tr>`).join(''):'<tr><td colspan="5" style="text-align:center;padding:24px">لسه مفيش حملات اتبعتت</td></tr>';
 // Catch up sent/failed marks for anything sent while this page was closed.
 for(const j of jobs)if(j.results_total>getApplied(j.id)){j.results=null;try{await applyResults(j)}catch{}}
 if(d.active&&d.active!==currentJob){const j=jobs.find(x=>x.id===d.active);track(d.active,j?j.name:'')}
}
el('jobsRows').onclick=e=>{const v=e.target.dataset.jobView,r=e.target.dataset.jobResume;if(v){track(v);goTab('compose');setTimeout(()=>el('liveCampaignPanel').scrollIntoView({behavior:'smooth',block:'center'}),200)}if(r){track(r);jobAction('/bridge/resume',r)}};
el('refreshJobs').onclick=()=>busy('refreshJobs',refreshJobs);

/* ---------- boot ---------- */
document.addEventListener('click',e=>{const t=e.target.closest('.tab[data-tab]');if(t&&t.dataset.tab==='settings'&&H)checkStatus(true);if(t&&t.dataset.tab==='campaigns')refreshJobs();if(t&&t.dataset.tab==='library')refreshLibrary();if(t&&t.dataset.tab==='compose')updateEstimate()});
async function boot(){
 updateEstimate();updateAutoInfo();
 await refreshHealth();
 if(!H)return;
 try{const saved=localStorage.getItem('cm_job_v3');if(saved&&/^[a-f0-9]{32}$/.test(saved))track(saved)}catch{}
 await refreshJobs();
 refreshLibrary();refreshAutostart();refreshMobile();
 if(H.instance)checkStatus(true);
}
let booted=false;const go=()=>{if(!booted){booted=true;boot()}};
document.addEventListener('cm-ready',go);setTimeout(go,4000);
setInterval(()=>{if(H&&!currentJob)refreshHealth()},60000);
})();
