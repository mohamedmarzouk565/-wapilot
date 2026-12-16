'use strict';
const $=id=>document.getElementById(id);const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));const fmt=n=>Number(n||0).toLocaleString('en-US');
const DB='campaign_manager_contacts_v1',STORE='contacts';let db, contacts=new Map(),current=new Set(), selected=new Set(), campaigns=[],mode='current',filtered=[],page=0,currentName='',fileSheets=[],lastInvalid=[],isImporting=false;const PAGE=70;
let cmActiveBatch=0;const CM_BATCH_SIZE=30,CM_MAX_BATCH=1000;
/* ===== V3: talk to the local server — from http://127.0.0.1 or from Campaign_Manager.html opened by double-click ===== */
const CM_BR=(window.CM_BRIDGE&&typeof window.CM_BRIDGE.base==='string')?window.CM_BRIDGE:null;
const viaServer=location.protocol==='http:'&&(['127.0.0.1','localhost'].includes(location.hostname)||window.CM_SERVED===1);
const bridgeBase=viaServer?'':(CM_BR?CM_BR.base:null);
let bridgeUp=false;
async function bridgeReq(path,body,opts){
 const timeout=(opts&&opts.timeout)||30000;
 if(bridgeBase===null)throw Error('البرنامج مش متوصل بالسيرفر المحلي. شغّل OPEN_CAMPAIGN_MANAGER.pyw وافتح Campaign_Manager.html اللي بيتعمل جنبه.');
 const o={headers:{'X-CM-Request':'v3'}};
 if(!viaServer&&CM_BR)o.headers['X-CM-Key']=CM_BR.key;
 if(body!==undefined){o.method='POST';o.headers['Content-Type']='application/json';o.body=JSON.stringify(body)}
 const ctl=new AbortController();const timer=setTimeout(()=>ctl.abort(),timeout);o.signal=ctl.signal;
 let r;
 try{r=await fetch(bridgeBase+path,o)}
 catch(e){bridgeUp=false;throw Error(e.name==='AbortError'?'السيرفر المحلي ما ردش في الوقت المناسب':'السيرفر المحلي مش شغال. شغّل OPEN_CAMPAIGN_MANAGER.pyw وسيب شباكه مفتوح.')}
 finally{clearTimeout(timer)}
 const d=await r.json().catch(()=>({error:'رد غير متوقع من السيرفر المحلي'}));
 if(!r.ok){const err=Error(d.error||('HTTP '+r.status));err.kind=d.kind||'';err.status=r.status;throw err}
 bridgeUp=true;return d;
}
let syncTimer=null,syncing=false,syncAgain=false;
function setSavePill(t){const p=document.getElementById('savePill');if(p)p.textContent=t}
function scheduleSync(){if(!bridgeUp)return;clearTimeout(syncTimer);syncTimer=setTimeout(pushStore,1200)}
async function pushStore(){
 if(syncing){syncAgain=true;return}syncing=true;
 try{setSavePill('● جاري الحفظ…');await bridgeReq('/bridge/store',{contacts:[...contacts.values()],campaigns},{timeout:120000});
  setSavePill('● محفوظ على الجهاز ✓ '+new Date().toLocaleTimeString('en-GB',{hour:'2-digit',minute:'2-digit'}))}
 catch(e){setSavePill('● محفوظ في المتصفح فقط (السيرفر مش شغال)')}
 finally{syncing=false;if(syncAgain){syncAgain=false;scheduleSync()}}
}
function mergeContact(a,b){ // newest record wins, but an opt-out and sending history are never lost
 if(!a)return b;if(!b)return a;
 const n=(b.updated||0)>(a.updated||0)?{...a,...b}:{...b,...a};
 if(a.consent==='optout'||b.consent==='optout')n.consent='optout';
 n.added=Math.min(a.added||Infinity,b.added||Infinity);if(!isFinite(n.added))n.added=Date.now();
 n.name=n.name||a.name||b.name||'';
 const la=a.lastSent||0,lb=b.lastSent||0;
 if(la||lb){const w=la>=lb?a:b;n.lastSent=w.lastSent;n.lastResult=w.lastResult;n.lastError=w.lastError||'';n.lastCampaign=w.lastCampaign||''}
 n.sentCount=Math.max(a.sentCount||0,b.sentCount||0);
 return n;
}
let selTimer=null;
function saveSelection(){clearTimeout(selTimer);selTimer=setTimeout(()=>{try{localStorage.setItem('cm_selected_v3',JSON.stringify([...selected]))}catch{}},250)}
function modal(title,text,actions=[]){$('modalTitle').textContent=title;$('modalText').textContent=text;$('modalActions').replaceChildren();for(const a of actions){let b=document.createElement('button');b.className='btn '+(a.secondary?'secondary':'');b.textContent=a.name;b.onclick=()=>{closeModal();a.run()};$('modalActions').append(b)}$('modal').classList.remove('hidden')};function closeModal(){$('modal').classList.add('hidden')};$('modalClose').onclick=closeModal;$('modal').onclick=e=>{if(e.target===$('modal'))closeModal()};
function openDb(){return new Promise((resolve,reject)=>{let r=indexedDB.open(DB,1);r.onupgradeneeded=()=>{let d=r.result;if(!d.objectStoreNames.contains(STORE)){let t=d.createObjectStore(STORE,{keyPath:'phone'});t.createIndex('country','country')}};r.onerror=()=>reject(r.error);r.onsuccess=()=>resolve(r.result)})}
function allRows(d,store){return new Promise((resolve,reject)=>{let tr=d.transaction(store,'readonly'),req=tr.objectStore(store).getAll();req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error)})}
function putBatch(rows){return new Promise((resolve,reject)=>{let tr=db.transaction(STORE,'readwrite');tr.oncomplete=()=>{scheduleSync();resolve()};tr.onerror=()=>reject(tr.error);const s=tr.objectStore(STORE);for(let r of rows)s.put(r)})}
const DIGITS=s=>String(s??'').replace(/[٠-٩۰-۹]/g,c=>{let i=c.charCodeAt(0);return String(i>=0x6f0?i-0x6f0:i-0x660)});
function normalize(raw,hint='auto'){
 let s=DIGITS(raw).trim().replace(/[\u200e\u200f\u2066-\u2069\u00a0\u200b]/g,'').replace(/^['\"`]+/,'');
 // Recognize WhatsApp contact exports, tel: links and international phone URLs.
 if(/^https?:\/\/(?:wa\.me\/|api\.whatsapp\.com\/send\?)/i.test(s)){
   try{let u=new URL(s);s=(u.hostname==='wa.me'?u.pathname.slice(1):u.searchParams.get('phone'))||s}catch{}
 }
 s=s.replace(/^tel:/i,'').replace(/@(?:s\.whatsapp\.net|c\.us)$/i,'');
 // Country formats sometimes contain a national trunk prefix in brackets: +20 (0) 10..., +966 (0) 5...
 s=s.replace(/\(0\)(?=[\s\-._]*[015])/g,'');
 // Full-width ０-９ digits appear in some copy/paste and spreadsheets.
 s=s.replace(/[０-９]/g,c=>String(c.charCodeAt(0)-0xff10));
 if(!s)return {error:'رقم فارغ'};
 // Some Excel exports encode long numeric cells using scientific notation.
 if(/^[+]?[0-9]+(?:\.[0-9]+)?e[+\-]?[0-9]+$/i.test(s)){
   let [mant,ex]=s.replace(/^\+/,'').toLowerCase().split('e');let power=Number(ex),parts=mant.split('.'),digits=parts.join(''),decimal=parts[1]?.length||0;
   if(power<0||!Number.isSafeInteger(power)||power>20||power-decimal<0)return {error:'صيغة علمية غير قابلة للتحويل بأمان'};
   // A rounded scientific representation may have lost phone digits: never fabricate them.
   if((digits.replace(/^0+/, '').length+(power-decimal))>digits.length+3 && digits.length<11)return {error:'صيغة Excel العلمية فقدت دقة الرقم؛ احفظ العمود كنص'};
   s=digits+'0'.repeat(power-decimal);
 }
 s=s.replace(/\.0+$/,'').replace(/(?:ext\.?|extension|داخلي)\s*\d+$/i,'').replace(/[\s()\-._–—]/g,'');
 let intl=s.startsWith('+');if(s.startsWith('00')){s=s.slice(2);intl=true}else if(intl)s=s.slice(1);
 if(!/^\d+$/.test(s))return {error:'أحرف غير رقمية'};
 if(/^20(?:0?1[0125]\d{8})$/.test(s))s='20'+s.slice(2).replace(/^0/,'');
 if(/^9660?5\d{8}$/.test(s))s='966'+s.slice(3).replace(/^0/,'');
 if(!intl){
   if(/^0?1[0125]\d{8}$/.test(s)){s='20'+s.replace(/^0/,'')}
   else if(/^05\d{8}$/.test(s)){s='966'+s.slice(1)}
   else if(/^5\d{8}$/.test(s)&&hint==='SA'){s='966'+s}
   else if(hint==='auto'&&/^5\d{8}$/.test(s))return {error:'رقم سعودي محلي بدون 0: اختر السعودية كدولة افتراضية'};
 }
 let country='OTHER';
 if(/^201[0125]\d{8}$/.test(s))country='EG';
 else if(/^9665\d{8}$/.test(s))country='SA';
 else if(/^\d{9,15}$/.test(s)&&/^[1-9]/.test(s)){
    // Exported WhatsApp contact lists often omit the '+' while retaining full international code.
    // Match a known calling code, keep complete digits, and don't invent an unknown country code.
    const DIAL_CODES=['1','7','20','27','30','31','32','33','34','36','39','40','41','43','44','45','46','47','48','49','51','52','53','54','55','56','57','58','60','61','62','63','64','65','66','81','82','84','86','90','91','92','93','94','95','98','211','212','213','216','218','220','221','222','223','224','225','226','227','228','229','230','231','232','233','234','235','236','237','238','239','240','241','242','243','244','245','246','247','248','249','250','251','252','253','254','255','256','257','258','260','261','262','263','264','265','266','267','268','269','290','291','297','298','299','350','351','352','353','354','355','356','357','358','359','370','371','372','373','374','375','376','377','378','380','381','382','383','385','386','387','389','420','421','423','500','501','502','503','504','505','506','507','508','509','590','591','592','593','594','595','596','597','598','599','670','672','673','674','675','676','677','678','679','680','681','682','683','685','686','687','688','689','690','691','692','850','852','853','855','856','880','886','960','961','962','963','964','965','966','967','968','970','971','972','973','974','975','976','977','992','993','994','995','996','998'];
    const known=DIAL_CODES.some(cc=>s.startsWith(cc) && s.length-cc.length>=6 && s.length-cc.length<=12);
    if(!intl&&hint!=='INTL'&&!known)return {error:'كود الدولة غير واضح؛ استخدم + قبل الكود الدولي'};
    country='OTHER';
 }else return {error:'طول أو صيغة الرقم غير صحيحة'};
 return {phone:s,country};
}
function phoneCandidates(value){
 let t=DIGITS(value).trim();if(!t)return [];
 // Only split when separators clearly separate two full telephone numbers.
 let pieces=t.split(/[\n\r;|،]+/).map(v=>v.trim()).filter(Boolean);
 if(pieces.length===1 && /\s*,\s*/.test(t) && t.split(',').every(x=>x.replace(/\D/g,'').length>=9))pieces=t.split(',').map(v=>v.trim());
 if(pieces.length===1&&t.includes('/')&&t.split('/').every(x=>x.replace(/\D/g,'').length>=9))pieces=t.split('/').map(v=>v.trim());
 return pieces;
}

function status(x){return x==='optin'?'موافق':x==='optout'?'إيقاف رسائل':'غير مؤكد'}
function show(el,value){const e=$(el);if(e)e.textContent=value}
function stats(){show('statTotal',fmt(contacts.size));show('statCurrent',fmt(current.size));show('statSelected',fmt(selected.size));let vals=[...contacts.values()];show('statSent',fmt(vals.filter(r=>r.sentCount>0).length));show('composeSelected',fmt(selected.size)+' مستلم محدد');updateComposeRecipients()}
function updateComposeRecipients(){const el=$('composeRecipients');if(!el)return;const all=[...selected].map(p=>contacts.get(p)).filter(Boolean);
 if(!all.length){el.textContent='لسه ما حددتش أرقام. حدد من تبويب «جهات الاتصال» أو اختار دفعة هنا.';return}
 const out=all.filter(r=>r.consent==='optout').length,before=all.filter(r=>r.lastSent).length;
 el.textContent=`✅ محدد ${fmt(all.length)} رقم${out?` (منهم ${fmt(out)} طالبين إيقاف وهيتشالوا)`:''}${before?` — تنبيه: ${fmt(before)} منهم اتبعتلهم قبل كده`:''}. أول أرقام: `+all.slice(0,3).map(r=>'+'+r.phone).join('، ')+(all.length>3?' …':'')}
function source(){return mode==='current'?[...current].map(x=>contacts.get(x)).filter(Boolean):[...contacts.values()]}
function recalc(){let q=DIGITS($('search').value).toLowerCase().trim(),country=$('countryFilter').value,consent=$('consentFilter').value,sent=$('sentFilter').value,sort=$('sort').value;
 const only=$('composeOnlyNew');if(only)only.checked=sent==='never';
 filtered=source().filter(r=>(!q||r.phone.includes(q)||String(r.name||'').toLowerCase().includes(q))&&(country==='all'||(country==='OTHER'?r.country!=='EG'&&r.country!=='SA':r.country===country))&&(consent==='all'||r.consent===consent)&&(sent==='all'||(sent==='never'?!r.lastSent:sent==='sent'?r.sentCount>0:r.lastResult==='fail')));
 filtered.sort((a,b)=>sort==='old'?a.added-b.added:sort==='name'?String(a.name||'').localeCompare(String(b.name||''),'ar'):sort==='phone'?a.phone.localeCompare(b.phone):b.added-a.added);page=0;render()}
function render(){let start=page*PAGE;let rows=filtered.slice(start,start+PAGE);$('contactRows').innerHTML=rows.length?rows.map(r=>`<tr><td><input type="checkbox" data-phone="${esc(r.phone)}" ${selected.has(r.phone)?'checked':''} ${r.consent==='optout'?'disabled':''}></td><td>${esc(r.name||'بدون اسم')}</td><td dir="ltr">+${esc(r.phone)}</td><td>${r.country==='EG'?'🇪🇬 مصر':r.country==='SA'?'🇸🇦 السعودية':'🌎 دولية'}</td><td><span class="badge ${r.consent==='optin'?'ok':r.consent==='optout'?'no':''}">${status(r.consent)}</span></td><td>${r.lastSent?`<span class="${r.lastResult==='ok'?'sent-ok':'sent-fail'}" title="${esc(r.lastError||r.lastCampaign||'')}">${r.lastResult==='ok'?'✓':'✗'} ${new Date(r.lastSent).toLocaleDateString('en-GB')}</span>${r.sentCount>1?' ×'+r.sentCount:''}`:'<span class="muted">—</span>'}</td><td><button class="btn sm secondary" data-detail="${esc(r.phone)}">تفاصيل</button></td></tr>`).join(''):'<tr><td colspan="7" style="text-align:center;padding:30px">لا توجد أرقام مطابقة للبحث</td></tr>';show('shownCount',fmt(filtered.length)+' نتيجة');show('pageInfo',fmt(filtered.length?start+1:0)+'–'+fmt(Math.min(start+PAGE,filtered.length))+' من '+fmt(filtered.length));$('prevPage').disabled=page===0;$('nextPage').disabled=start+PAGE>=filtered.length;$('pageToggle').checked=rows.length>0&&rows.every(r=>selected.has(r.phone));show('selectionSummary',`محدد حاليًا: ${fmt(selected.size)} رقم. من النتائج الحالية: ${fmt(filtered.filter(r=>selected.has(r.phone)).length)}. يمكنك حفظ مسودة وتصدير قائمة مباشرة.`);stats();cmRefreshBatchViews();saveSelection()}
$('contactRows').addEventListener('change',e=>{let p=e.target.dataset.phone;if(!p)return;if(e.target.checked)selected.add(p);else selected.delete(p);render()});$('contactRows').addEventListener('click',e=>{let p=e.target.dataset.detail;if(p){let r=contacts.get(p);modal('تفاصيل جهة الاتصال',`الاسم: ${r.name||'غير مسجل'}\nالهاتف: +${r.phone}\nالدولة: ${r.country}\nحالة الموافقة: ${status(r.consent)}\nتاريخ التسجيل: ${new Date(r.added).toLocaleString('ar-EG')}\nآخر رفع: ${new Date(r.updated).toLocaleString('ar-EG')}\nمرات ظهوره في ملفات: ${r.seen}\nمرات الإرسال الناجح: ${r.sentCount||0}\nآخر محاولة إرسال: ${r.lastSent?new Date(r.lastSent).toLocaleString('ar-EG')+(r.lastResult==='ok'?' ✓':' ✗ '+(r.lastError||'')):'لم يُرسل'}`,[{name:'تحديد الرقم',run:()=>{selected.add(p);render()}},{name:'إزالة من التحديد',secondary:true,run:()=>{selected.delete(p);render()}}])}});
$('pageToggle').onchange=e=>{for(let r of filtered.slice(page*PAGE,(page+1)*PAGE)){if(r.consent==='optout')continue;if(e.target.checked)selected.add(r.phone);else selected.delete(r.phone)}render()};$('prevPage').onclick=()=>{page=Math.max(0,page-1);render()};$('nextPage').onclick=()=>{page=Math.min(Math.ceil(filtered.length/PAGE)-1,page+1);render()};for(const el of ['search','countryFilter','consentFilter','sentFilter','sort'])$(el).addEventListener(el==='search'?'input':'change',recalc);
$('resetFilters').onclick=()=>{$('search').value='';$('countryFilter').value='all';$('consentFilter').value='all';$('sentFilter').value='all';$('sort').value='new';recalc()};$('modeCurrent').onclick=()=>setMode('current');$('modeHistory').onclick=()=>setMode('history');function setMode(m){mode=m;$('modeCurrent').className='btn '+(m==='current'?'':'secondary ')+'sm';$('modeHistory').className='btn '+(m==='history'?'':'secondary ')+'sm';recalc()}
function selectN(n){let eligible=filtered.filter(r=>r.consent!=='optout');if(n==='all')n=eligible.length;n=Math.min(Math.max(0,n),eligible.length);for(let r of eligible.slice(0,n))selected.add(r.phone);render()}
$('selAll').onclick=()=>selectN('all');$('selNone').onclick=()=>{selected.clear();render()};$('selVisible').onclick=()=>{for(let r of filtered.slice(page*PAGE,(page+1)*PAGE))if(r.consent!=='optout')selected.add(r.phone);render()};$('selCustom').onclick=()=>modal('تحديد عدد مخصص','سيتم تحديد أول عدد من نتائج البحث بعد ترتيبها، من غير إزالة الأرقام المحددة سابقًا.',[{name:'إدخال العدد',run:()=>{let v=prompt('اكتب العدد المطلوب:');if(v!==null&&/^\d+$/.test(v.trim()))selectN(Number(v))}}]);for(let n of [50,100,150,200,250,300,400,500,1000,2000,5000]){let b=document.createElement('button');b.className='btn secondary sm';b.textContent='تحديد '+fmt(n);b.onclick=()=>selectN(n);$('quickBtns').append(b)}
async function consentChange(s){let ids=[...selected].filter(p=>contacts.has(p));if(!ids.length)return modal('لا توجد أرقام','حدد أرقامًا أولًا.');modal('تحديث الموافقة',s==='optin'?'أكد فقط للأشخاص الذين تملك بالفعل موافقتهم الصريحة.':'سيتم استبعاد هؤلاء من أي حملات قادمة.',[{name:'تأكيد التحديث',run:async()=>{let records=ids.map(p=>{let r=contacts.get(p);return {...r,consent:s,updated:Date.now()}});for(let i=0;i<records.length;i+=500)await putBatch(records.slice(i,i+500));for(let r of records)contacts.set(r.phone,r);if(s==='optout')for(let p of ids)selected.delete(p);recalc()}}])}

/* V2.9 — searchable independent batches, evaluated on filtered/sorted, non-opted-out contacts */
const cmOrdinalNames=['','الأولى','الثانية','الثالثة','الرابعة','الخامسة','السادسة','السابعة','الثامنة','التاسعة','العاشرة','الحادية عشرة','الثانية عشرة','الثالثة عشرة','الرابعة عشرة','الخامسة عشرة','السادسة عشرة','السابعة عشرة','الثامنة عشرة','التاسعة عشرة','العشرون'];
const cmOrdinalAlt=['','الاولى','الثانيه','الثالثه','الرابعه','الخامسه','السادسه','السابعه','الثامنه','التاسعه','العاشره','الحاديه عشره','الثانيه عشره','الثالثه عشره','الرابعه عشره','الخامسه عشره','السادسه عشره','السابعه عشره','الثامنه عشره','التاسعه عشره','العشرين'];
function cmNormalizeQuery(txt){return DIGITS(txt).toLowerCase().trim().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ـ/g,'').replace(/\s+/g,' ')}
function cmCandidates(){return filtered.filter(r=>r.consent!=='optout')}
function cmBatchMeta(n,total){const first=(n-1)*CM_BATCH_SIZE;return {start:first,end:Math.min(n*CM_BATCH_SIZE,total),size:Math.max(0,Math.min(CM_BATCH_SIZE,total-first))}}
function cmBatchText(n,total){const r=cmBatchMeta(n,total);return 'الدفعة '+n+(cmOrdinalNames[n]?' ('+cmOrdinalNames[n]+')':'')+' — '+(r.size?'الأرقام '+(r.start+1)+' إلى '+r.end+' ('+r.size+' رقم)':'لا توجد أرقام')}
function cmRefreshBatchViews(){
 const total=cmCandidates().length;
 if(cmActiveBatch){const r=cmBatchMeta(cmActiveBatch,total),ids=cmCandidates().slice(r.start,r.end).map(x=>x.phone);if(ids.length!==selected.size||ids.some(p=>!selected.has(p))){cmActiveBatch=0}}
 for(const p of ['Contacts','Compose']){
  const input=$('cmBatchSearch'+p),info=$('cmBatchInfo'+p);
  if(!input||!info)continue;
  if(cmActiveBatch){const m=cmBatchMeta(cmActiveBatch,total);if(document.activeElement!==input)input.value='الدفعة '+cmActiveBatch;
   info.textContent='✅ الدفعة '+cmActiveBatch+' محددة: '+m.size+' رقمًا (الترتيب '+(m.start+1)+'–'+m.end+' من '+total+'). جميع الدفعات الأخرى غير محددة. جاهز لتجهيز الحملة.'}
  else { if(document.activeElement!==input && /^الدفعة \d+$/.test(input.value))input.value=''; info.textContent='متاح '+total+' رقمًا حسب مصدر الأرقام والفلاتر الحالية؛ '+Math.min(CM_MAX_BATCH,Math.ceil(total/CM_BATCH_SIZE))+' دفعة فيها أرقام. افتح القائمة للبحث عن أي دفعة حتى رقم 1000.'; }
  $('cmBatchPrev'+p).disabled=!cmActiveBatch||cmActiveBatch<=1;
  $('cmBatchNext'+p).disabled=!cmActiveBatch||cmActiveBatch>=CM_MAX_BATCH||cmActiveBatch*CM_BATCH_SIZE>=total;
 }
}
function cmCloseDropdown(p){const list=$('cmBatchDropdown'+p);list.classList.remove('open');$('cmBatchSearch'+p).setAttribute('aria-expanded','false')}
function cmDrawDropdown(p){
 const input=$('cmBatchSearch'+p),list=$('cmBatchDropdown'+p),all=cmCandidates(),q=cmNormalizeQuery(input.value);
 const normalized=q.replace(/^(?:الدفعة|الدفعه|دفعة|دفعه)\s*/,'').replace(/^رقم\s*/,'').trim();
 const maxAvailable=Math.min(CM_MAX_BATCH,Math.ceil(all.length/CM_BATCH_SIZE));let rendered=0;
 const fragment=document.createDocumentFragment();
 for(let n=1;n<=CM_MAX_BATCH;n++){
  const label=cmNormalizeQuery(cmBatchText(n,all.length));
  const alias=cmNormalizeQuery(cmOrdinalAlt[n]||'');
  const matches=!q||label.includes(q)||(!!normalized && (String(n)===normalized || String(n).includes(normalized) || (alias&&alias.includes(normalized))));
  if(!matches)continue;
  const btn=document.createElement('button');btn.type='button';btn.dataset.batch=String(n);btn.disabled=n>maxAvailable;
  btn.textContent=cmBatchText(n,all.length);btn.setAttribute('role','option');
  fragment.appendChild(btn);rendered++;
 }
 list.replaceChildren(fragment);
 if(!rendered){let t=document.createElement('div');t.className='cm-empty';t.textContent='لا توجد دفعة تطابق البحث — اكتب رقمًا من 1 إلى 1000';list.appendChild(t)}
 list.classList.add('open');input.setAttribute('aria-expanded','true');
}
function cmChooseBatch(n){
 const count=cmCandidates().length;if(!Number.isInteger(n)||n<1||n>CM_MAX_BATCH)return;
 const range=cmBatchMeta(n,count);if(!range.size){modal('دفعة فارغة','الدفعة '+n+' لا تحتوي أرقامًا ضمن نتائج البحث والفلاتر الحالية.');return}
 selected.clear();for(const r of cmCandidates().slice(range.start,range.end))selected.add(r.phone);
 cmActiveBatch=n;page=Math.floor(range.start/PAGE);for(const p of ['Contacts','Compose']){cmCloseDropdown(p);$('cmBatchSearch'+p).value='الدفعة '+n}
 render();show('composeStatus','✅ تم تحديد الدفعة '+n+' وحدها: '+range.size+' رقمًا، من ترتيب '+(range.start+1)+' إلى '+range.end+'.');
}
for(const p of ['Contacts','Compose']){
 const input=$('cmBatchSearch'+p),list=$('cmBatchDropdown'+p);
 input.addEventListener('focus',()=>cmDrawDropdown(p));
 input.addEventListener('input',()=>cmDrawDropdown(p));
 input.addEventListener('keydown',e=>{
  if(e.key==='Escape'){cmCloseDropdown(p);input.blur()}
  if(e.key==='Enter'){
   e.preventDefault();const exact=cmNormalizeQuery(input.value).match(/(?:^|\s)(\d{1,4})\s*$/);
   if(exact){cmChooseBatch(Number(exact[1]));return}
   const first=list.querySelector('button:not([disabled])');if(first)cmChooseBatch(Number(first.dataset.batch));
  }
 });
 list.addEventListener('click',e=>{const btn=e.target.closest('button[data-batch]');if(btn&&!btn.disabled)cmChooseBatch(Number(btn.dataset.batch))});
 $('cmBatchToggle'+p).onclick=()=>list.classList.contains('open')?cmCloseDropdown(p):cmDrawDropdown(p);
 $('cmBatchPrev'+p).onclick=()=>cmChooseBatch(cmActiveBatch-1);
 $('cmBatchNext'+p).onclick=()=>cmChooseBatch(cmActiveBatch+1);
}
document.addEventListener('click',e=>{for(const p of ['Contacts','Compose'])if(!$('cmBatchPanel'+p).contains(e.target))cmCloseDropdown(p)});

$('markOptin').onclick=()=>consentChange('optin');$('markOptout').onclick=()=>consentChange('optout');
function csv(rows){return '\ufeff'+rows.map(row=>row.map(cell=>'"'+String(cell??'').replace(/"/g,'""')+'"').join(',')).join('\r\n')}function download(str,name,type='text/csv;charset=utf-8'){let u=URL.createObjectURL(new Blob([str],{type}));let a=document.createElement('a');a.href=u;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(u),5000)}function exportRows(rows,name){download(csv([['Name','Phone','Country','Consent','Added At'],...rows.map(r=>[r.name,'+'+r.phone,r.country,r.consent,new Date(r.added).toISOString()])]),name)}$('exportContacts').onclick=()=>exportRows(filtered,'contacts_filtered_'+new Date().toISOString().slice(0,10)+'.csv');
function parseDelimited(str,sep){
 let rows=[],row=[],cell='',inQuotes=false;
 for(let i=0;i<str.length;i++){let c=str[i];
 if(c==='"'){if(inQuotes&&str[i+1]==='"'){cell+='"';i++}else inQuotes=!inQuotes}
 else if(c===sep&&!inQuotes){row.push(cell);cell=''}
 else if((c==='\n'||c==='\r')&&!inQuotes){if(c==='\r'&&str[i+1]==='\n')i++;row.push(cell);if(row.some(v=>String(v).trim()))rows.push(row);row=[];cell=''}
 else cell+=c;
 }
 row.push(cell);if(row.some(v=>String(v).trim()))rows.push(row);return rows;
}
function csvDelimiter(s){
 let lines=s.split(/\r?\n/).filter(Boolean).slice(0,7);let sep=',',best=-Infinity;
 for(let candidate of [',',';','\t','|']){
  let counts=lines.map(l=>{let count=0,q=false;for(let i=0;i<l.length;i++){if(l[i]==='"'){if(q&&l[i+1]==='"')i++;else q=!q}else if(!q&&l[i]===candidate)count++}return count});
  let nonzero=counts.filter(x=>x>0);let score=nonzero.length*2+(nonzero.length?Math.min(...nonzero):0)-(Math.max(...counts)-Math.min(...counts));
  if(nonzero.length&&score>best){best=score;sep=candidate}
 }
 return sep;
}
async function readFileSheets(file){
 let bytes=await file.arrayBuffer();if(/\.(csv|txt)$/i.test(file.name)){
   let s;
   if(bytes.byteLength>=2&&new DataView(bytes).getUint16(0,true)===0xFEFF)s=new TextDecoder('utf-16le').decode(bytes);
   else if(bytes.byteLength>=2&&new DataView(bytes).getUint16(0,false)===0xFEFF)s=new TextDecoder('utf-16be').decode(bytes);
   else{s=new TextDecoder('utf-8').decode(bytes);if(s.includes('\uFFFD'))s=new TextDecoder('windows-1256').decode(bytes)}
   let rows=parseDelimited(s.replace(/^\uFEFF/,''),csvDelimiter(s));return [{name:file.name,rows}];
 }
 let wb=XLSX.read(bytes,{type:'array',cellText:true,cellNF:true,raw:true});let sheets=[];
 for(let name of wb.SheetNames){let ws=wb.Sheets[name];if(!ws||!ws['!ref'])continue;
   const range=XLSX.utils.decode_range(ws['!ref']);
   range.s.c=0; // Match the displayed column numbers to the workbook.
   let matrix=XLSX.utils.sheet_to_json(ws,{header:1,defval:'',raw:true,blankrows:true,range});
   // Preserve number formatting with leading zeros when Excel stores a corresponding display string.
   for(let r=0;r<matrix.length;r++){let row=matrix[r];for(let c=0;c<row.length;c++){
     let v=row[c];if(typeof v!=='number'||!Number.isFinite(v))continue;
     let cell=ws[XLSX.utils.encode_cell({r:r+range.s.r,c:c+range.s.c})];
     let display=String(cell?.w||'').trim();
     if(/^0\d{8,14}$/.test(display))row[c]=display;
     else if(Number.isSafeInteger(v))row[c]=String(v);
     else if(Math.abs(v)>=1e15)row[c]=String(v); // reported later if precision lost
   }}
   matrix=matrix.filter(row=>row.some(v=>String(v??'').trim()));
   if(matrix.length)sheets.push({name,rows:matrix});
 }
 return sheets;
}
function keyHeader(s){return DIGITS(s).toLowerCase().trim().replace(/[\s_\-.#():]/g,'')}
const PHONE_WORDS=['phone','phonenumber','phone1','phone2','mobile','mobileno','mobilenumber','telephone','tel','cell','whatsapp','contactnumber','recipient','numbers','رقم الهاتف','رقمالهاتف','رقم الموبايل','رقمالموبايل','موبايل','الجوال','تليفون','واتساب','التليفون','هاتف','رقم','ارقام','أرقام'];
const NAME_WORDS=['name','fullname','customername','contactname','clientname','الاسم','اسمالعميل','العميل','اسم'];
const CONSENT_WORDS=['consent','optin','permission','موافقة','الموافقة'];
function containsWord(header,words){let s=keyHeader(header);return words.some(w=>s===keyHeader(w)||s.includes(keyHeader(w))&&keyHeader(w).length>=5)}
function detectSheet(sheet,hint){
 let rows=sheet.rows;let best=null;
 for(let top=0;top<Math.min(12,rows.length);top++){
  let row=rows[top]||[],width=Math.min(40,Math.max(...rows.slice(top,top+6).map(x=>x.length),0));
  for(let c=0;c<width;c++){
   let header=String(row[c]??''),head=containsWord(header,PHONE_WORDS);
   let valid=0,scanned=0;
   for(let i=top+(head?1:0);i<Math.min(rows.length,top+40);i++){
    let raw=rows[i]?.[c];if(raw===undefined||raw===null||String(raw).trim()==='')continue;scanned++;
    if(phoneCandidates(raw).some(v=>!normalize(v,hint).error))valid++;
   }
   let rate=valid/Math.max(1,scanned);let score=valid*3+rate*18+(head?65:0)-(top*1.5);
   if(containsWord(header,['invoice','فاتورة','id','كود','code','price','amount','السعر']))score-=50;
   if(valid===0&&!(head&&rows.length<=2))continue;
   if(!best||score>best.score)best={score,phone:c,headerRow:head?top:(top===0?0:top-1),hasHeader:head};
  }
 }
 if(!best)return null;
 const hr=best.headerRow,headers=rows[hr]||[];
 const name=headers.findIndex((x,i)=>i!==best.phone&&containsWord(String(x),NAME_WORDS));
 const consent=headers.findIndex(x=>containsWord(String(x),CONSENT_WORDS));
 // When no header is found, keep row zero unless it contains textual column headings.
 let start=best.hasHeader?hr+1:(hr===0?0:hr+1);
 if(!best.hasHeader&&start===0){let first=String(rows[0]?.[best.phone]??'');if(/[a-zأ-ي]/i.test(first)&&normalize(first,hint).error)start=1}
 let phoneColumns=[best.phone];
 // These files can include `Phone` (complete international number), `phone`
 // (national fragment) and `country_code` (sometimes truncated in Excel).
 // Read the complete column first. Only include genuinely independent phone columns.
 if(best.hasHeader){
   for(let i=0;i<headers.length;i++){
     if(i===best.phone)continue;
     const header=keyHeader(String(headers[i]??''));
     if(!containsWord(header,PHONE_WORDS) || /country|code|prefix|extension|ext|مفتاح|كود/.test(header))continue;
     let valid=0,both=0,same=0,checked=0;
     for(let r of rows.slice(start,start+35)){
       const first=normalize(r[best.phone],hint),second=normalize(r[i],hint);
       if(!second.error)valid++;
       if(!first.error&&!second.error){both++;if(first.phone===second.phone)same++}
       checked++;
     }
     // When two columns represent the same contact, do not process them twice.
     if(valid >= 2 && !(both>=2 && same/both>=0.75))phoneColumns.push(i);
   }
 }else{
   const width=Math.min(20,Math.max(...rows.slice(start,start+10).map(r=>r.length),0));
   for(let col=0;col<width;col++)if(col!==best.phone){
     let sample=rows.slice(start,start+20).filter(r=>String(r[col]??'').trim());
     let ok=sample.filter(r=>phoneCandidates(r[col]).some(v=>!normalize(v,hint).error)).length;
     if(sample.length>=2 && ok/sample.length>=0.8){
       let both=0,same=0;
       for(let r of sample){let a=normalize(r[best.phone],hint),b=normalize(r[col],hint);if(!a.error&&!b.error){both++;if(a.phone===b.phone)same++}}
       if(!(both>=2&&same/both>=0.75))phoneColumns.push(col)
     }
   }
 }
 return {...best,start,name,consent,phoneColumns};
}
const mappingFields={phoneCol:'phone',nameCol:'name',consentCol:'consent'};
let readingFiles=false;
function importControls(){
 const busy=readingFiles||isImporting;
 for(const id of ['uploadFile','directUpload','commitImport','clearImport','mappingSheet','headerRow','phoneCol','nameCol','consentCol','defaultCountry','importConsent'])$(id).disabled=busy;
 $('directUpload').disabled=busy||!fileSheets.length;
}
function sheetMapping(sheet,hint){
 const detected=detectSheet(sheet,hint);
 const manual=sheet.mapping;
 if(manual.phone==='auto'&&!detected)return null;
 return {
  start:manual.skip===''?(detected?.start||0):Number(manual.skip),
  phoneColumns:manual.phone==='auto'?detected.phoneColumns:[Number(manual.phone)],
  name:manual.name==='auto'?(detected?.name??-1):Number(manual.name),
  consent:manual.consent==='auto'?(detected?.consent??-1):Number(manual.consent)
 };
}
function showMapping(){
 const sheet=fileSheets[Number($('mappingSheet').value)];
 if(!sheet)return;
 const detected=detectSheet(sheet,$('defaultCountry').value);
 const headers=sheet.rows[detected?.headerRow||0];
 for(const [id,key] of Object.entries(mappingFields)){
  const select=$(id);
  select.replaceChildren(new Option('اكتشاف تلقائي','auto'));
  if(key!=='phone')select.add(new Option('غير موجود','-1'));
  for(let i=0;i<sheet.width;i++){
   const label=detected?.hasHeader?String(headers[i]??'').trim().slice(0,65):'';
   select.add(new Option(`عمود ${i+1}${label?' — '+label:''}`,String(i)));
  }
  select.value=sheet.mapping[key];
 }
 $('headerRow').value=sheet.mapping.skip;
 $('headerRow').max=sheet.rows.length-1;
 $('headerRow').placeholder=String(detected?.start||0);
 updateMappingPreview();
}
function updateMappingPreview(){
 const sheet=fileSheets[Number($('mappingSheet').value)];
 if(!sheet)return;
 const info=sheetMapping(sheet,$('defaultCountry').value);
 const columnText=info?info.phoneColumns.map(i=>i+1).join('، '):'';
 const examples=info?sheet.rows.slice(info.start,info.start+4)
  .map(row=>info.phoneColumns.map(i=>String(row[i]??'').slice(0,45)).filter(Boolean).join(' / '))
  .filter(Boolean).join(' | '):'';
 $('filePreview').textContent=info?`أعمدة الهاتف: ${columnText} — أول قيم: ${examples||'فارغة'}`:
  'لم يتم اكتشاف عمود الهاتف. اختاره يدويًا وحدد عدد صفوف العناوين لتخطيها.';
}
async function appendImportFiles(files){
 if(!files.length||readingFiles||isImporting)return;
 readingFiles=true;importControls();
 show('importStatus','جاري قراءة الملفات...');
 const errors=[];
 try{
  for(const file of files){
   try{
    if(!/\.(xlsx|xls|csv|txt)$/i.test(file.name))throw Error('صيغة غير مدعومة');
    const sheets=await readFileSheets(file);
    if(!sheets.length)throw Error('الملف فارغ');
    for(const sheet of sheets){
     const width=sheet.rows.reduce((max,row)=>Math.max(max,row.length),0);
     const index=fileSheets.length;
     fileSheets.push({...sheet,file:file.name,width,mapping:{phone:'auto',name:'auto',consent:'auto',skip:''}});
     $('mappingSheet').add(new Option(`${file.name} / ${sheet.name} (${fmt(sheet.rows.length)} صف)`,String(index)));
    }
   }catch(err){errors.push(`${file.name}: ${err.message}`)}
  }
  const total=fileSheets.reduce((sum,sheet)=>sum+sheet.rows.length,0);
  $('importFilesSummary').textContent=`${fmt(fileSheets.length)} شيت — ${fmt(total)} صف في قائمة الاستيراد.`;
  $('mapping').classList.toggle('hidden',!fileSheets.length);
  $('clearImport').classList.toggle('hidden',!fileSheets.length);
  showMapping();
  show('importStatus',errors.length?'تعذّر قراءة: '+errors.join(' | '):'راجع الأعمدة ثم اضغط Upload لحفظ جهات الاتصال.');
 }finally{readingFiles=false;importControls()}
}
$('uploadFile').onchange=()=>{
 const files=[...$('uploadFile').files];
 $('uploadFile').value='';
 appendImportFiles(files);
};
$('dropFiles').ondragover=event=>event.preventDefault();
$('dropFiles').ondrop=event=>{event.preventDefault();appendImportFiles([...event.dataTransfer.files])};
$('clearImport').onclick=()=>{
 fileSheets=[];
 $('mappingSheet').replaceChildren();
 $('mapping').classList.add('hidden');
 $('clearImport').classList.add('hidden');
 $('importFilesSummary').textContent='قائمة الاستيراد فارغة.';
 $('importProgress').classList.add('hidden');
 show('importStatus','تم تفريغ قائمة الملفات. الأرقام المحفوظة موجودة في السجل.');
 importControls();
};
$('mappingSheet').onchange=showMapping;
$('defaultCountry').onchange=showMapping;
$('headerRow').onchange=()=>{
 const sheet=fileSheets[Number($('mappingSheet').value)];
 if(!sheet)return;
 const input=$('headerRow');
 if(input.value!==''&&!input.checkValidity()){input.reportValidity();input.value=sheet.mapping.skip;return}
 sheet.mapping.skip=input.value;updateMappingPreview();
};
for(const [id,key] of Object.entries(mappingFields))$(id).onchange=()=>{
 fileSheets[Number($('mappingSheet').value)].mapping[key]=$(id).value;
 updateMappingPreview();
};
importControls();
function yes(v){return /^(1|true|yes|y|optin|agreed|موافق|نعم|yes i agree)$/i.test(String(v??'').trim())}
function no(v){return /^(0|false|no|optout|stop|unsubscribe|لا|إلغاء)$/i.test(String(v??'').trim())}
async function executeImport(){
 if(isImporting||readingFiles||!fileSheets.length)return;
 if(!db){show('importStatus','قاعدة بيانات المتصفح لم تبدأ بعد؛ افتح نفس الملف في Chrome.');return}
 let h=$('defaultCountry').value,cImport=$('importConsent').value;
 let total=fileSheets.reduce((n,s)=>n+s.rows.length,0),done=0,invalid=[],added=0,duplicate=0,within=0,skippedSheets=[],invalidCount=0;
 let batch=new Map(),seenFile=new Set(),existingBefore=new Set(contacts.keys());let time=Date.now(),seenThisRun=new Set();
 isImporting=true;importControls();$('importProgress').classList.remove('hidden');$('importProgress').firstElementChild.style.width='0%';
 try{
  for(const sheet of fileSheets){
   const info=sheetMapping(sheet,h);
   if(!info){skippedSheets.push(`${sheet.file} / ${sheet.name}`);done+=sheet.rows.length;continue}
   const {phoneColumns:cols,name:n,consent:c}=info;
   for(let i=info.start;i<sheet.rows.length;i++){
    let row=sheet.rows[i];done++;let candidates=cols.flatMap(k=>phoneCandidates(row[k]));
    if(!candidates.length){invalidCount++;if(invalid.length<2000)invalid.push([sheet.file,sheet.name,i+1,String(row[cols[0]]??''),'رقم فارغ']);continue}
    for(let raw of candidates){let z=normalize(raw,h);
      if(z.error){invalidCount++;if(invalid.length<2000)invalid.push([sheet.file,sheet.name,i+1,String(raw),z.error]);continue}
      let key=z.phone,prior=batch.get(key)||contacts.get(key),name=n>=0?String(row[n]??'').trim():'',co=c>=0?(yes(row[c])?'optin':no(row[c])?'optout':'unknown'):cImport;
      if(seenThisRun.has(key))within++;else if(existingBefore.has(key))duplicate++;else added++;
      seenThisRun.add(key);seenFile.add(key);
      let item=prior?{...prior,name:prior.name||name,updated:time,seen:(prior.seen||1)+(!batch.has(key)?1:0),consent:co==='optout'||prior.consent==='optout'?'optout':prior.consent==='optin'?'optin':co}:{phone:key,name,country:z.country,consent:co,added:time+done,updated:time,seen:1};
      batch.set(key,item);
      if(batch.size>=700){let values=[...batch.values()];await putBatch(values);for(let v of values)contacts.set(v.phone,v);batch.clear();show('importStatus',`تم فحص ${fmt(done)} / ${fmt(total)} صف...`);$('importProgress').firstElementChild.style.width=Math.min(99,done/total*100).toFixed(0)+'%';await new Promise(r=>setTimeout(r,0))}
    }
   }
  }
  if(batch.size){let values=[...batch.values()];await putBatch(values);for(let v of values)contacts.set(v.phone,v)}
  currentName=[...new Set(fileSheets.map(sheet=>sheet.file))].join(' + ');
  current=seenFile;selected.clear();lastInvalid=invalid;
  $('currentFileLabel').textContent=currentName+' — '+fmt(current.size)+' رقم فريد';setMode('history');
  $('importProgress').firstElementChild.style.width='100%';
  let allCountries=[...seenFile].map(k=>contacts.get(k)?.country||'OTHER');
  let egypt=allCountries.filter(c=>c==='EG').length,saudi=allCountries.filter(c=>c==='SA').length,other=allCountries.length-egypt-saudi;
  let summary=`✅ اتحفظ ${fmt(added)} رقم جديد مباشرة في Number History. ${fmt(duplicate)} موجود سابقًا، ${fmt(within)} تكرار داخل الملفات. إجمالي الهيستوري: ${fmt(contacts.size)}. ملفات اليوم: ${fmt(seenFile.size)} رقم فريد (مصر ${fmt(egypt)} / السعودية ${fmt(saudi)} / دول أخرى ${fmt(other)}).`;
  if(skippedSheets.length)summary+=' شيتات تحتاج اختيار عمود الهاتف: '+skippedSheets.join('، ');
  if(invalid.length)summary+=` يوجد ${fmt(invalidCount)} صف/رقم يحتاج مراجعة (أول 2000 حالة محفوظة في التقرير).`;
  show('importStatus',summary);$('importFilesSummary').textContent=summary;
  if(invalid.length||skippedSheets.length){modal('نتيجة Upload',summary,[{name:'تحميل تقرير الأرقام غير المقروءة CSV',run:()=>download(csv([['File','Sheet','Row','Raw Phone','Reason'],...invalid]),'unread_numbers_report.csv')}])}
 }catch(err){show('importStatus','تعذّر الحفظ: '+err.message+' — البيانات المحفوظة قبل الخطأ لم تُحذف.');recalc()}
 finally{isImporting=false;importControls()}
}
$('directUpload').onclick=executeImport;$('commitImport').onclick=executeImport;
const attachmentLimit=16*1024*1024;
let localAttachment=null, previewAttachmentUrl='';
function chooseAttachmentFile(file){
 if(file&&(!/^(image|video)\//.test(file.type)||!file.size||file.size>attachmentLimit)){
  show('attachmentFileStatus','اختار صورة أو فيديو بحجم لا يزيد عن 16 ميجابايت.');
  return;
 }
 localAttachment=file;
 if(previewAttachmentUrl)URL.revokeObjectURL(previewAttachmentUrl);
 previewAttachmentUrl='';
 $('attachmentPreview').replaceChildren();
 $('removeAttachmentFile').classList.toggle('hidden',!file);
 if(file){
  const type=file.type.split('/')[0];
  $('attachmentType').value=type;
  const preview=document.createElement(type==='image'?'img':'video');
  if(type==='image')preview.alt='معاينة المرفق';
  else{preview.controls=true;preview.preload='metadata'}
  preview.style.cssText='display:block;max-width:100%;max-height:220px;margin:8px 0';
  previewAttachmentUrl=URL.createObjectURL(file);
  preview.src=previewAttachmentUrl;
  $('attachmentPreview').append(preview);
 }
 show('attachmentFileStatus',file?file.name||'مرفق من الحافظة':'');
 $('attachmentLink').classList.toggle('hidden',!!file||!$('attachmentType').value);
 updatePreview();
}
$('attachmentFile').onchange=()=>{
 const file=$('attachmentFile').files[0];
 $('attachmentFile').value='';
 if(file)chooseAttachmentFile(file);
};
$('removeAttachmentFile').onclick=()=>{
 $('attachmentType').value='';
 chooseAttachmentFile(null);
};
function pasteAttachment(event){
 if($('channel').value!=='wapilot')return;
 const clipboard=event.clipboardData;
 const file=[...(clipboard?.files||[])].find(item=>/^(image|video)\//.test(item.type))
  ||[...(clipboard?.items||[])].find(item=>item.kind==='file'&&/^(image|video)\//.test(item.type))?.getAsFile();
 if(!file)return;
 event.preventDefault();
 chooseAttachmentFile(file);
}
$('attachmentPasteHint').onpaste=pasteAttachment;
$('messageText').onpaste=pasteAttachment;
async function attachmentPayload(attachment){
 if(!attachment?.file)return attachment;
 const file=attachment.file;
 const dataUrl=await new Promise((resolve,reject)=>{
  const reader=new FileReader();
  reader.onload=()=>resolve(reader.result);
  reader.onerror=()=>reject(Error('تعذّرت قراءة المرفق'));
  reader.readAsDataURL(file);
 });
 return {type:attachment.type,name:file.name,mime:file.type,base64:dataUrl.split(',',2)[1]};
}
function attachmentSummary(attachment){
 return attachment?.file?{type:attachment.type,name:attachment.file.name}:attachment;
}
function composeAttachment(){
 const type=$('attachmentType').value;
 if(!type||$('channel').value!=='wapilot')return null;
 if(localAttachment)return {type,file:localAttachment};
 const url=$('attachmentUrl').value.trim();
 let parsed;
 try{parsed=new URL(url)}catch{}
 if(!parsed||parsed.protocol!=='https:'||parsed.username||parsed.password||/[\s\u0000-\u001f\u007f]/.test(url)||url.length>4096)
  throw Error('أدخل رابط HTTPS مباشر للمرفق');
 return {type,url};
}
$('attachmentType').onchange=()=>chooseAttachmentFile(null);
const PROVS={wapilot:['WaPilot — إرسال تلقائي','رسالة واحدة كل مرة بفاصل عشوائي واستراحات، ويقف لوحده لو واتساب فصل أو حصلت مشكلة، وتقدر تكمّل بعدين من نفس المكان. لازم يكون OPEN_CAMPAIGN_MANAGER.pyw شغال.'],whatsapp:['WhatsApp عادي','بيفتح محادثة واحدة برسالة جاهزة، وانت تضغط إرسال بنفسك.']};
$('channel').onchange=()=>{const w=$('channel').value==='wapilot';$('composeAttachment').classList.toggle('hidden',!w);let [name,desc]=PROVS[$('channel').value]||PROVS.wapilot;$('providerInfo').innerHTML=`<strong>${esc(name)}</strong><p>${esc(desc)}</p>`;$('manualOpen').classList.toggle('hidden',w);$('sendAutomatic').classList.toggle('hidden',!w)};$('channel').dispatchEvent(new Event('change'));
const OPTOUT_LINE='\n\nلو مش حابب تستقبل عروضنا، ابعت كلمة «إيقاف».';
function finalTemplate(){let t=$('messageText').value.trim();if(t&&$('addOptout').checked&&!t.includes('إيقاف'))t+=OPTOUT_LINE;return t}
function messageFor(r){return finalTemplate().replaceAll('{name}',r.name||'عميلنا العزيز')}
function updatePreview(){const box=$('previewMsg');if(!box)return;const t=finalTemplate().replaceAll('{name}','أحمد');box.replaceChildren();
 const media=$('attachmentPreview').querySelector('img,video');
 if(media){const c=media.cloneNode();if(c.tagName==='VIDEO')c.controls=true;c.removeAttribute('style');box.append(c)}
 else if($('attachmentType').value&&$('attachmentUrl').value.trim()){const s=document.createElement('div');s.textContent='🖼 '+($('attachmentType').value==='image'?'صورة':'فيديو')+' من الرابط';box.append(s)}
 box.append(document.createTextNode(t||'اكتب الرسالة فوق...'));const n=finalTemplate().length;show('messageCount',n?`${fmt(n)} حرف${/\[[^\]]{1,30}\]/.test(t)?' — ⚠ فيه خانات بين [ ] لسه ما اتملتش':''}`:'')}
$('messageText').addEventListener('input',updatePreview);$('addOptout').onchange=updatePreview;$('attachmentUrl').addEventListener('input',updatePreview);

function validateDraft(){let all=[...selected].map(p=>contacts.get(p)).filter(Boolean);if(!$('messageText').value.trim())return {error:'اكتب نص الرسالة الأول'};if(!all.length)return {error:'مفيش أرقام محددة. روح «جهات الاتصال» وحدد أرقام (أو اختار دفعة) وارجع هنا.'};let ok=all.filter(x=>x.consent!=='optout');if(!ok.length)return {error:'كل الأرقام المحددة طالبين إيقاف الرسائل'};try{return {ok,excluded:all.length-ok.length,attachment:composeAttachment()}}catch(error){return {error:error.message}}}
const TEMPLATES=[
 ['🕋 عرض عمرة اقتصادي','السلام عليكم {name} 🌙\nيسعدنا نعرض عليك برنامج عمرة اقتصادي:\n🗓 المدة: [عدد الأيام] أيام — السفر [التاريخ]\n🏨 مكة: [اسم الفندق] — المدينة: [اسم الفندق]\n✈️ الطيران: [شركة الطيران] من [المدينة]\n💰 السعر: [السعر] للفرد في الغرفة [رباعي/ثلاثي/ثنائي]\nشامل التأشيرة والمواصلات والمزارات.\nللحجز والاستفسار رد على الرسالة دي 🤍'],
 ['⭐ عمرة VIP قريبة من الحرم','أهلًا {name} ✨\nبرنامج عمرة مميز بفنادق على بُعد خطوات من الحرم:\n🏨 مكة: [الفندق] ([المسافة] متر من الحرم)\n🏨 المدينة: [الفندق]\n🍽 الإقامة: [إفطار/نصف إقامة]\n✈️ طيران مباشر — السفر [التاريخ]\n💰 [السعر] للفرد\nالأماكن محدودة — احجز مكانك برد على الرسالة.'],
 ['🌙 حجز مبكر عمرة رمضان','{name} كل سنة وانت طيب 🌙\nبدأ الحجز المبكر لعمرة رمضان:\n📅 [العشر الأوائل / الأواسط / الأواخر]\n🏨 [الفنادق]\n💰 يبدأ من [السعر] — خصم الحجز المبكر لحد [التاريخ]\nالأماكن بتخلص بسرعة، ابعتلنا عدد الأفراد ونحجزلك.'],
 ['🕋 تسجيل الحج','السلام عليكم {name}\nفتحنا باب التسجيل المبدئي لبرامج الحج موسم [السنة]:\n• [البرنامج الاقتصادي] — [السعر]\n• [البرنامج المميز] — [السعر]\nالمطلوب للتسجيل: صورة جواز السفر ساري، صورة شخصية، [مستندات أخرى].\nرد على الرسالة ونبعتلك التفاصيل كاملة.'],
 ['📄 تذكير بالأوراق المطلوبة','أهلًا {name}\nتذكير بالأوراق المطلوبة لرحلة [اسم الرحلة]:\n✅ جواز سفر ساري 6 شهور على الأقل\n✅ صورة شخصية خلفية بيضاء\n✅ [شهادة التطعيم]\n✅ [أي مستند آخر]\nآخر موعد للتسليم: [التاريخ]. لو محتاج مساعدة ابعتلنا.'],
 ['🧳 تذكير بموعد السفر','{name} رحلتك قربت 🤍\n🗓 موعد التجمع: [اليوم والتاريخ] الساعة [الوقت]\n📍 المكان: [مكان التجمع]\n🎒 متنساش: الجواز، ملابس الإحرام، الأدوية الشخصية.\nمشرف الرحلة: [الاسم] — [رقم المشرف]\nتقبل الله منا ومنكم.'],
 ['💬 متابعة عميل سأل قبل كده','أهلًا {name} 😊\nكنت سألت عن برامج العمرة، وحبينا نبلغك إن عندنا [عرض جديد / مواعيد جديدة] بسعر [السعر].\nلو حابب نبعتلك التفاصيل أو نحجزلك، رد بكلمة «تفاصيل».'],
 ['🤍 حمد الله على السلامة + ترشيح','حمد الله على السلامة يا {name} 🤍\nتقبل الله طاعتك. يهمنا نسمع رأيك في الرحلة، ولو عندك قريب أو صديق ناوي على عمرة رشّحنا ليه وليك [هدية/خصم] على رحلتك الجاية.']
];
for(const [label] of TEMPLATES){const o=document.createElement('option');o.value=label;o.textContent=label;$('templateSelect').append(o)}
$('templateSelect').onchange=()=>{const t=TEMPLATES.find(x=>x[0]===$('templateSelect').value);if(!t)return;const apply=()=>{$('messageText').value=t[1];if(!$('campaignName').value.trim())$('campaignName').value=t[0].replace(/^\S+\s/,'');updatePreview();$('messageText').focus()};if($('messageText').value.trim()&&$('messageText').value!==t[1])modal('استبدال الرسالة؟','الرسالة الحالية هتتبدل بالقالب. كمل؟',[{name:'استبدال',run:apply},{name:'إلغاء',secondary:true,run:()=>{}}]);else apply();$('templateSelect').value=''};
function campaignsSave(){try{localStorage.setItem('cm_campaigns_v1',JSON.stringify(campaigns))}catch{}scheduleSync()}
$('saveCampaign').onclick=()=>{let v=validateDraft();if(v.error)return modal('لا يمكن حفظ الحملة',v.error);let entry={id:'CMP-'+Date.now(),name:$('campaignName').value.trim()||'حملة بدون اسم',channel:$('channel').value,message:finalTemplate(),date:new Date().toISOString(),recipients:v.ok.map(r=>r.phone),attachment:attachmentSummary(v.attachment),status:'مسودة'};campaigns.unshift(entry);campaignsSave();stats();renderCampaigns();show('composeStatus',`تم حفظ المسودة: ${fmt(v.ok.length)} مستلم، واستُبعد ${fmt(v.excluded)} رقمًا أوقف التواصل. لم تُرسل أي رسائل.`)};
$('exportCampaign').onclick=()=>{let v=validateDraft();if(v.error)return modal('لا يمكن التصدير',v.error);download(csv([['Name','Phone','Country','Message'],...v.ok.map(r=>[r.name,'+'+r.phone,r.country,messageFor(r)])]),'campaign_recipients.csv');show('composeStatus',`تم تصدير ${fmt(v.ok.length)} مستلمًا. هذا ليس إرسالًا.`)};
$('manualOpen').onclick=()=>{let v=validateDraft();if(v.error)return modal('لا يمكن فتح واتساب',v.error);let r=v.ok[0];window.open('https://wa.me/'+r.phone+'?text='+encodeURIComponent(messageFor(r)),'_blank','noopener,noreferrer');show('composeStatus','فُتحت محادثة واحدة فقط؛ الإرسال النهائي يدوي ولم يُرسل البرنامج أي رسالة تلقائيًا.')};
function renderCampaigns(){$('campaignRows').innerHTML=campaigns.length?campaigns.map(c=>`<tr><td>${esc(c.name)}</td><td>${esc(PROVS[c.channel]?.[0]||c.channel)}</td><td>${fmt(c.recipients.length)}</td><td dir="ltr">${esc(new Date(c.date).toLocaleString('en-GB'))}</td><td><span class="badge">${esc(c.status||'مسودة')}</span></td><td><button class="btn secondary sm" data-campaign="${esc(c.id)}">عرض</button></td></tr>`).join(''):'<tr><td colspan="6" style="text-align:center;padding:28px">لا توجد حملات محفوظة بعد</td></tr>'}
$('campaignRows').onclick=e=>{let id=e.target.dataset.campaign;if(!id)return;let c=campaigns.find(x=>x.id===id);modal('تفاصيل الحملة',`الاسم: ${c.name}\nالقناة: ${PROVS[c.channel]?.[0]||c.channel}\nعدد المستلمين: ${c.recipients.length}\nالحالة: ${c.status||'مسودة'}\nالرسالة:\n${c.message}${c.attachment?'\nالمرفق: '+(c.attachment.type==='image'?'صورة':'فيديو'):''}`, [{name:'تحميل المستلمين',run:()=>download(csv([['Phone'],...c.recipients.map(p=>['+'+p])]),'campaign_'+c.id+'.csv')}])};

for(let b of document.querySelectorAll('[data-tab]'))b.onclick=()=>{document.body.dataset.view=b.dataset.tab;for(let x of document.querySelectorAll('[data-tab]'))x.classList.toggle('active',x===b);for(let k of ['contacts','compose','library','campaigns','settings'])$('tab-'+k).classList.toggle('hidden',b.dataset.tab!==k);stats()};
$('exportBackup').onclick=()=>{download(JSON.stringify({schema:1,exported:new Date().toISOString(),contacts:[...contacts.values()],campaigns},null,1),'number_history_backup_'+new Date().toISOString().slice(0,10)+'.json','application/json')};$('importBackupButton').onclick=()=>$('backupFile').click();$('backupFile').onchange=async e=>{let f=e.target.files[0];if(!f)return;try{let data=JSON.parse(await f.text());if(data.schema!==1||!Array.isArray(data.contacts))throw Error('ملف النسخة الاحتياطية غير مدعوم');modal('استعادة نسخة احتياطية',`سيتم إضافة ${fmt(data.contacts.length)} جهة اتصال دون حذف الأرقام الحالية. لن تُستعاد حالات الموافقة إلا كما كانت في النسخة.`,[{name:'استعادة',run:async()=>{let clean=data.contacts.filter(r=>typeof r.phone==='string'&&/^\d{9,15}$/.test(r.phone)).map(r=>{let old=contacts.get(r.phone);return {...r,consent:old?.consent==='optout'?'optout':r.consent==='optin'?'optin':r.consent==='optout'?'optout':'unknown'}});for(let i=0;i<clean.length;i+=500)await putBatch(clean.slice(i,i+500));for(let r of clean)contacts.set(r.phone,r);if(Array.isArray(data.campaigns)){let exists=new Set(campaigns.map(x=>x.id));for(let c of data.campaigns)if(!exists.has(c.id)&&Array.isArray(c.recipients))campaigns.push(c);campaignsSave()}recalc();renderCampaigns()}}])}catch(err){modal('تعذّر الاستعادة',err.message)}};
const bundledContactsKey='cm_bundled_participants_20261205_v1';

function installBundledContacts(database, rows){
 return new Promise((resolve,reject)=>{
  const transaction=database.transaction(STORE,'readwrite');
  const store=transaction.objectStore(STORE);
  const timestamp=Date.now();
  transaction.oncomplete=resolve;
  transaction.onabort=()=>reject(transaction.error||Error('تعذّر حفظ الأرقام المرفقة'));
  for(const [phone,name] of rows){
   const found=store.get(phone);
   found.onsuccess=()=>{
    if(found.result)return;
    const {country}=normalize('+'+phone);
    store.add({phone,name,country,consent:'unknown',added:timestamp,updated:0,seen:1});
   };
  }
 });
}


/* ===== V3: numbers from WhatsApp (WaPilot chats) or from any file — deduplicated, counted, add or export ===== */
let waFound=[],waSourceLabel='';
function waShow(list,label,extra){
 const seen=new Map();
 for(const x of list){const z=normalize('+'+String(x.phone).replace(/^\+/,''),'INTL');if(z.error)continue;const prev=seen.get(z.phone);if(!prev||(!prev.name&&x.name))seen.set(z.phone,{phone:z.phone,name:String(x.name||'').trim().slice(0,80),country:z.country})}
 waFound=[...seen.values()];waSourceLabel=label;
 const fresh=waFound.filter(r=>!contacts.has(r.phone)).length;
 const eg=waFound.filter(r=>r.country==='EG').length,sa=waFound.filter(r=>r.country==='SA').length;
 let t=`✅ ${label}\nلقينا ${fmt(waFound.length)} رقم فريد (مصر ${fmt(eg)} / السعودية ${fmt(sa)} / دول تانية ${fmt(waFound.length-eg-sa)}).\n🆕 منهم ${fmt(fresh)} رقم جديد مش موجود عندك، و${fmt(waFound.length-fresh)} موجودين بالفعل.`;
 if(extra)t+='\n'+extra;
 show('waResult',t);$('waResult').classList.remove('hidden');$('waActions').classList.toggle('hidden',!waFound.length);
}
$('waPull').onclick=async()=>{
 const b=$('waPull');b.disabled=true;show('waResult','⏳ بيسحب قائمة الشاتات من WaPilot...');$('waResult').classList.remove('hidden');$('waActions').classList.add('hidden');
 try{
  const r=await bridgeReq('/bridge/wa-numbers',undefined,{timeout:300000});
  let extra='';
  if(r.group)extra+=`(اتشال ${fmt(r.group)} جروب.)`;
  if(r.lid)extra+=` ⚠ ${fmt(r.lid)} شات واتساب مخبّي رقمه (حسابات بخاصية إخفاء الرقم) — دول مش هيظهروا.`;
  waShow(r.numbers||[],'من شاتات الواتساب ('+r.source+')',extra.trim());
 }catch(e){show('waResult','⚠ '+e.message+'\n\nالبديل: صدّر الشات من الموبايل (واتساب ← الشات ← ⋮ ← المزيد ← تصدير الدردشة) أو صدّر جهات الاتصال VCF، وبعدين دوس «استخرج أرقام من ملف».')}
 finally{b.disabled=false}
};
function extractFromText(text){
 const out=[];
 // vCard: keep the name with its numbers
 if(/BEGIN:VCARD/i.test(text)){
  for(const card of text.split(/BEGIN:VCARD/i).slice(1)){
   const fn=(card.match(/^FN[^:\n]*:(.*)$/im)||[])[1]||'';
   for(const m of card.matchAll(/^(?:item\d+\.)?TEL[^:\n]*:(.*)$/gim))out.push({raw:m[1],name:fn.trim()});
  }
  return out;
 }
 // WhatsApp chat export lines: "dd/mm/yy, hh:mm - Name or +20 10...: message"
 for(const m of DIGITS(text).matchAll(/(?:\+|00)?\d[\d\s\-().  ]{7,20}\d/g))out.push({raw:m[0],name:''});
 return out;
}
$('extractFile').onchange=async()=>{
 const files=[...$('extractFile').files];$('extractFile').value='';if(!files.length)return;
 let all=[],bad=0;
 for(const f of files){
  try{
   if(/\.(xlsx|xls)$/i.test(f.name)){for(const sh of await readFileSheets(f))for(const row of sh.rows)for(const cell of row)all.push(...extractFromText(String(cell??'')))}
   else{const buf=await f.arrayBuffer();let txt=new TextDecoder('utf-8').decode(buf);if(txt.includes('�'))txt=new TextDecoder('windows-1256').decode(buf);all.push(...extractFromText(txt))}
  }catch(e){bad++}
 }
 const list=[];for(const x of all){const z=normalize(x.raw,$('defaultCountry').value);if(!z.error)list.push({phone:z.phone,name:x.name})}
 waShow(list,'من '+(files.length===1?'الملف '+files[0].name:files.length+' ملفات'),bad?`⚠ ${bad} ملف ما اتقريش.`:'');
};
$('waAdd').onclick=async()=>{
 const fresh=waFound.filter(r=>!contacts.has(r.phone));
 const time=Date.now();
 const named=waFound.filter(r=>contacts.has(r.phone)).map(r=>{const c=contacts.get(r.phone);return {...c,name:c.name||r.name||'',chatted:true,updated:time}});
 const rows=fresh.map((r,i)=>({phone:r.phone,name:r.name,country:r.country,consent:'unknown',added:time+i,updated:time,seen:1,source:'whatsapp',chatted:true}));
 const all=[...rows,...named];
 for(let i=0;i<all.length;i+=700)await putBatch(all.slice(i,i+700));
 for(const r of all)contacts.set(r.phone,r);
 current=new Set(waFound.map(r=>r.phone));currentName=waSourceLabel;$('currentFileLabel').textContent='آخر استيراد: '+waSourceLabel+' — '+fmt(current.size)+' رقم';
 recalc();
 show('waResult',`✅ اتضاف ${fmt(rows.length)} رقم جديد${named.length?`، و${fmt(named.length)} رقم موجود اتعلّم إنه «كلّمك قبل كده» (هيتبعتله الأول)`:''}. إجمالي الأرقام عندك دلوقتي: ${fmt(contacts.size)}.\nتقدر تشوفهم من «آخر ملف اترفع» فوق الجدول.`);
};
$('waExcel').onclick=()=>{
 if(!waFound.length)return;
 const rows=[['الاسم','الرقم','الدولة','موجود في البرنامج؟'],...waFound.map(r=>[r.name||'','+'+r.phone,r.country==='EG'?'مصر':r.country==='SA'?'السعودية':'دولة أخرى',contacts.has(r.phone)?'نعم':'جديد'])];
 const ws=XLSX.utils.aoa_to_sheet(rows);ws['!cols']=[{wch:26},{wch:18},{wch:12},{wch:16}];
 const wb=XLSX.utils.book_new();XLSX.utils.book_append_sheet(wb,ws,'WhatsApp');
 if(!wb.Workbook)wb.Workbook={};wb.Workbook.Views=[{RTL:true}];
 XLSX.writeFile(wb,'whatsapp_numbers_'+new Date().toISOString().slice(0,10)+'.xlsx');
};
$('waSelectNew').onclick=()=>{
 const fresh=waFound.filter(r=>contacts.has(r.phone)&&contacts.get(r.phone).source==='whatsapp'&&!contacts.get(r.phone).lastSent);
 selected.clear();for(const r of (fresh.length?fresh:waFound))if(contacts.has(r.phone)&&contacts.get(r.phone).consent!=='optout')selected.add(r.phone);
 render();show('waResult',$('waResult').textContent+`\n☑ اتحدد ${fmt(selected.size)} رقم — روح «إنشاء حملة».`);
};
/* people who chatted with us first: used to send to warm contacts before cold ones */
window.cmApplyWaNumbers=async function(list){
 const time=Date.now(),changed=[];let added=0,marked=0;
 for(const x of list||[]){const z=normalize('+'+String(x.phone).replace(/^\+/,''),'INTL');if(z.error)continue;
  const c=contacts.get(z.phone);
  if(c){if(!c.chatted){changed.push({...c,chatted:true,name:c.name||String(x.name||'').slice(0,80),updated:time});marked++}}
  else{changed.push({phone:z.phone,name:String(x.name||'').slice(0,80),country:z.country,consent:'unknown',added:time+added,updated:time,seen:1,source:'whatsapp',chatted:true});added++}}
 for(let i=0;i<changed.length;i+=700)await putBatch(changed.slice(i,i+700));
 for(const r of changed)contacts.set(r.phone,r);
 if(changed.length)recalc();
 return {added,marked};
};
window.cmWarmFirst=list=>list.map((r,i)=>[r,i]).sort((a,b)=>((b[0].chatted?1:0)-(a[0].chatted?1:0))||a[1]-b[1]).map(x=>x[0]);
function restoreSelection(){try{const arr=JSON.parse(localStorage.getItem('cm_selected_v3')||'[]');if(Array.isArray(arr))for(const p of arr)if(contacts.has(p)&&contacts.get(p).consent!=='optout')selected.add(p)}catch{}}
async function syncFromServer(){
 if(bridgeBase===null){setSavePill('● محفوظ في المتصفح فقط');return false}
 let s;try{s=await bridgeReq('/bridge/store',undefined,{timeout:60000})}catch(e){setSavePill('● محفوظ في المتصفح فقط (السيرفر مش شغال)');return false}
 const serverMap=new Map();for(const r of s.contacts||[])if(r&&typeof r.phone==='string')serverMap.set(r.phone,r);
 const changed=[];let localExtra=false;
 for(const [p,r] of serverMap){const local=contacts.get(p);const m=mergeContact(local,r);if(!local||JSON.stringify(m)!==JSON.stringify(local)){contacts.set(p,m);changed.push(m)}if(local&&JSON.stringify(m)!==JSON.stringify(r))localExtra=true}
 if(!localExtra)for(const p of contacts.keys())if(!serverMap.has(p)){localExtra=true;break}
 for(let i=0;i<changed.length;i+=700)await putBatch(changed.slice(i,i+700));
 const ids=new Set(campaigns.map(c=>c.id)),serverIds=new Set((s.campaigns||[]).map(c=>c&&c.id));
 for(const c of s.campaigns||[])if(c&&c.id&&!ids.has(c.id))campaigns.push(c);
 if(campaigns.some(c=>!serverIds.has(c.id)))localExtra=true;
 campaigns.sort((a,b)=>String(b.date||'').localeCompare(String(a.date||'')));
 try{localStorage.setItem('cm_campaigns_v1',JSON.stringify(campaigns))}catch{}
 bridgeUp=true;
 if(localExtra)await pushStore();else setSavePill('● محفوظ على الجهاز ✓');
 return true;
}
window.cmMarkResults=async function(results,campaignName){
 const changed=[];
 for(const x of results){const r=contacts.get(x.phone);if(!r)continue;
  const n={...r,lastSent:x.at||Date.now(),lastResult:x.ok?'ok':'fail',lastError:x.ok?'':String(x.error||'').slice(0,200),lastCampaign:campaignName||'',sentCount:(r.sentCount||0)+(x.ok?1:0),updated:Date.now()};
  contacts.set(n.phone,n);changed.push(n)}
 if(changed.length&&db){await putBatch(changed);render()}
};
window.cmSyncFromServer=async()=>{const ok=await syncFromServer();recalc();renderCampaigns();return ok};
(async()=>{
 try{
  const database=await openDb();
  let alreadyInstalled=false;
  try{alreadyInstalled=localStorage.getItem(bundledContactsKey)==='1'}catch{}
  if(!alreadyInstalled){
   const rows=JSON.parse($('bundledContacts').textContent);
   await installBundledContacts(database,rows);
   try{localStorage.setItem(bundledContactsKey,'1')}catch{}
  }
  for(const row of await allRows(database,STORE))contacts.set(row.phone,row);
  db=database;
  try{campaigns=JSON.parse(localStorage.getItem('cm_campaigns_v1')||'[]')}catch{}
  await syncFromServer();
  restoreSelection();
  $('currentFileLabel').textContent='كل الأرقام المحفوظة (Number History)';
  setMode('history');
  renderCampaigns();updatePreview();
  document.dispatchEvent(new Event('cm-ready'));
 }catch(err){
  modal('تعذّر بدء قاعدة البيانات',err.message);
 }
})();