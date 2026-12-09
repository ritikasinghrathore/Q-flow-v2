/* Q-FLOW platform features. Loaded after the main script in index.html and uses its helpers
   (api, esc, B, val, toast, render, refresh, data, ui, me, cfg). Nothing here replaces an older feature. */
const DEF_COLORS={primary:'#E9BBA7',secondary:'#F7E5DF',accent:'#F5D5C5',background:'#FFF9F6',card:'#FFFFFF',text:'#674B46',text2:'#8A6F67',button:'#E9BBA7',buttonText:'#674B46',border:'#F0E2DC'};
const CMAP={primary:'--ac',secondary:'--al',accent:'--pe',background:'--bg',card:'--cd',text:'--tx',text2:'--t2',button:'--btn',buttonText:'--btnt',border:'--bd'};
const HEX=/^#[0-9a-fA-F]{6}$/,IMGRE=/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,UTR=/^[A-Za-z0-9._\/-]{6,40}$/;
const UTR_MSG='Enter the transaction reference exactly as your UPI app shows it (6–40 letters or numbers)';
const rs=p=>'₹'+((p||0)/100).toLocaleString('en-IN',{maximumFractionDigits:2});
const dt=x=>x?new Date(x).toLocaleDateString([],{day:'numeric',month:'short',year:'numeric'}):'—';
const dtt=x=>x?new Date(x).toLocaleString([],{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'}):'—';
const toPaise=s=>{const n=parseFloat(String(s).replace(/,/g,''));return Number.isFinite(n)&&n>=0&&n<=1e6?Math.round(n*100):NaN};
const cl=()=>me.memberships[0].clinicId;
const XA={}; /* action handlers: data-a name -> async (i, v) */
ui.newimg={};ui.pf='pending';

/* ---------- theme, branding, status, announcements ---------- */
function applyTheme(b,el){el=el||document.documentElement;const c=(b&&b.colors)||{};
  Object.keys(CMAP).forEach(k=>{if(HEX.test(c[k]||''))el.style.setProperty(CMAP[k],c[k])}); /* only validated #RRGGBB values are ever applied */
  if(b&&Number.isInteger(b.buttonRadius))el.style.setProperty('--br',b.buttonRadius+'px');
  if(b&&Number.isInteger(b.cardRadius))el.style.setProperty('--cr2',b.cardRadius+'px');
  if(el===document.documentElement&&b){el.style.colorScheme=b.mode==='dark'?'dark':'light';document.title=(b.platformName||'Q-FLOW')+(b.tagline?' — '+b.tagline:'')}}
async function loadConfig(){try{const c=await api('GET','/public/config'),before=JSON.stringify(cfg);cfg={...cfg,...c};applyTheme(cfg.branding);
  if(JSON.stringify(cfg)!==before&&location.hash!=='#owner'){const a=document.activeElement;if(!a||!/INPUT|SELECT|TEXTAREA/.test(a.tagName))render()}}catch(_){/* keep defaults */}}
window.addEventListener('load',()=>setInterval(loadConfig,300000));
const gone=new Set();const goneKey='qflow_dismissed';
function wasGone(id){if(gone.has(id))return true;try{return(JSON.parse(localStorage.getItem(goneKey)||'[]')).includes(id)}catch(_){return false}}
function platformBar(){const s=cfg.status||{};let h='';
  if(s.maintenance)h+=`<div class="pbar bad"><div><b>Maintenance.</b> ${esc(s.message||'Q-FLOW is being updated. Some actions are paused. Please try again shortly.')}</div></div>`;
  const aud=me?(isStaff()?'clinics':'patients'):'all';
  (cfg.announcements||[]).filter(a=>(a.audience==='all'||a.audience===aud)&&!wasGone(a.id)).forEach(a=>{h+=`<div class="pbar"><div><b>${esc(a.title)}</b> ${esc(a.body)}</div>${B('annx',a.id,'Dismiss','g')}</div>`});return h}
XA.annx=async i=>{gone.add(i);try{const l=JSON.parse(localStorage.getItem(goneKey)||'[]');l.push(i);localStorage.setItem(goneKey,JSON.stringify(l.slice(-30)))}catch(_){}render()};
function navItems(kind,items){const f=cfg.features||{},n=(f.nav||{})[kind]||{},L=n.labels||{},O=n.order||[];
  const out=items.filter(x=>!(x[0]==='family'&&f.family===false)&&!(x[0]==='insights'&&f.insights===false)).map(x=>[x[0],L[x[0]]?L[x[0]]+(x[0]==='alerts'?x[1].slice(6):''):x[1]]);
  const rank=k=>O.indexOf(k),known=out.filter(x=>rank(x[0])>=0).sort((a,b)=>rank(a[0])-rank(b[0])),rest=out.filter(x=>rank(x[0])<0),ai=known.findIndex(x=>x[0]==='account');
  return ai<0?known.concat(rest):known.slice(0,ai).concat(rest,known.slice(ai))}
function welcomeBox(){const p=cfg.patientExperience||{};return(p.welcomeMessage||p.instructions)?`<div class="box">${p.welcomeMessage?`<b>${esc(p.welcomeMessage)}</b>`:''}${p.instructions?`<div class="m">${esc(p.instructions)}</div>`:''}</div>`:''}
function helpBox(){const p=cfg.patientExperience||{},g=cfg.general||{},https=u=>/^https:\/\//.test(u||'');
  const rows=[p.helpText&&`<p>${esc(p.helpText)}</p>`,p.supportContact&&`<div class="row"><span class="m">Support</span><b>${esc(p.supportContact)}</b></div>`,g.supportEmail&&`<div class="row"><span class="m">Email</span><b>${esc(g.supportEmail)}</b></div>`,g.supportPhone&&`<div class="row"><span class="m">Phone</span><b>${esc(g.supportPhone)}</b></div>`,
    (https(g.termsUrl)||https(g.privacyUrl))&&`<div class="row">${https(g.termsUrl)?`<a href="${esc(g.termsUrl)}" target="_blank" rel="noopener">Terms</a>`:''}${https(g.privacyUrl)?`<a href="${esc(g.privacyUrl)}" target="_blank" rel="noopener">Privacy</a>`:''}</div>`].filter(Boolean);
  return rows.length?`<div class="card"><h3>Help and support</h3>${rows.join('')}</div>`:''}

/* ---------- clinic: subscription to Q-FLOW ---------- */
const SC={trial:'w',active:'ok',payment_pending:'w',expired:'bad',suspended:'bad',cancelled:'bad'};
function subBanner(){const s=data.sub;if(!s||role()!=='clinic_admin')return'';const left=x=>Math.ceil((new Date(x)-Date.now())/864e5);let m='';
  if(s.status==='trial'){const d=left(s.trialEndsAt);if(d<=7)m=`Your free trial ends in ${Math.max(d,0)} day${d===1?'':'s'}. Subscribe to keep issuing tokens.`}
  else if(s.status==='active'){const d=left(s.periodEndsAt);if(d<=7)m=`Your subscription ends in ${Math.max(d,0)} day${d===1?'':'s'}. Renew to avoid an interruption.`}
  else m=s.message||'Your subscription needs attention.';
  return m?`<div class="card" style="border-color:var(--wa)"><b>${esc(m)}</b> ${ui.stab==='billing'?'':B('stab','billing','Open Subscription','g')}</div>`:''}
function payBox(upi,qr,ins,amount,label){return`<div class="box"><div class="grid"><div class="stat"><b>${rs(amount)}</b><span class="m">${esc(label||'amount to pay')}</span></div>${upi?`<div class="stat"><b style="font-size:16px;word-break:break-all">${esc(upi)}</b><span class="m">UPI ID</span><div style="margin-top:6px">${B('copyupi',upi,'Copy UPI ID','g')}</div></div>`:''}</div>
${qr&&IMGRE.test(qr)?`<p style="text-align:center"><img src="${qr}" alt="UPI QR code" style="max-width:220px;width:100%;border-radius:12px;border:1px solid var(--bd)"></p>`:''}${ins?`<p class="m">${esc(ins)}</p>`:''}</div>`}
XA.copyupi=async i=>{try{await navigator.clipboard.writeText(i);toast('UPI ID copied')}catch(_){prompt('Copy this UPI ID',i)}};
function billingTab(){const s=data.sub;if(!s)return'<div class="card empty">Loading subscription…</div>';const p=s.payTo||{};
  const why=!s.canSubmit?(s.status==='payment_pending'?'Your payment is waiting for Q-FLOW to check it.':s.submissionsPaused?'Payment submissions are paused by Q-FLOW for now.':'Please contact Q-FLOW support to restore this clinic.'):'';
  return`<div class="card"><h3>Your Q-FLOW subscription <span class="chip ${SC[s.status]||''}">${esc(s.status.replace('_',' '))}</span></h3>${s.message?`<p>${esc(s.message)}</p>`:''}
<div class="grid"><div class="stat"><b>${rs(s.price.amountPaise)}</b><span class="m">per ${s.price.durationDays} days</span></div>${s.status==='trial'?`<div class="stat"><b>${dt(s.trialEndsAt)}</b><span class="m">free trial ends</span></div>`:''}${s.periodEndsAt?`<div class="stat"><b>${dt(s.periodEndsAt)}</b><span class="m">paid until</span></div>`:''}</div>
${s.upcomingPriceChange?`<div class="box">Your price changes to <b>${rs(s.upcomingPriceChange.amountPaise)}</b> from ${dt(s.upcomingPriceChange.effectiveFrom)}.</div>`:''}</div>
<div class="card"><h3>Pay Q-FLOW</h3>${p.configured?payBox(p.upiId,p.qrImage,p.instructions,s.price.amountPaise,'subscription fee')+`<p class="m">1. Pay the amount above with any UPI app. 2. Enter the transaction reference (UTR) below. 3. Q-FLOW checks the payment and then activates your subscription. Submitting does <b>not</b> activate it by itself.</p>`:'<p class="m">Q-FLOW has not published its payment details yet. Please contact support.</p>'}
${p.supportInfo?`<p class="m">Support: ${esc(p.supportInfo)}</p>`:''}
${s.canSubmit&&p.configured?`<label class="m">Transaction reference (UTR)</label><input id="sref" maxlength="40" autocapitalize="none" placeholder="e.g. 412345678901"><button class="btn full" data-a="subpay">Submit payment for approval</button>`:`<div class="box rec">${esc(why||'Payment details are not available yet.')}</div>`}</div>
<div class="card"><h3>Payment history</h3>${(s.payments||[]).map(x=>`<div class="row"><div><b>${rs(x.amountPaise)}</b> · ${x.durationDays} days<div class="m">Ref ${esc(x.reference)} · ${dtt(x.submittedAt)}${x.rejectReason?' · '+esc(x.rejectReason):''}</div></div><span class="chip ${x.status==='approved'?'ok':x.status==='rejected'?'bad':'w'}">${esc(x.status)}</span></div>`).join('')||'<p class="m">No payments yet.</p>'}</div>`}
XA.subpay=async()=>{const r=val('#sref');if(!UTR.test(r))return toast(UTR_MSG);await api('POST',`/clinics/${cl()}/subscription/payments`,{reference:r});toast('Submitted. Your subscription changes only after Q-FLOW approves it.');data.subAt=0;return refresh(true)};

/* ---------- clinic: patient payments (services, clinic UPI, verification) ---------- */
function paySettingsCard(){const s=data.pset;if(!s)return'<div class="card empty">Loading…</div>';const q=ui.newimg.qr||s.qrImage;
  return`<div class="card"><h3>Accept patient payments</h3><p class="m">Patients pay <b>your clinic's</b> UPI account directly. Q-FLOW never holds this money. Staff verify each payment before a token is issued.</p>
<label class="m">Clinic UPI ID</label><input id="pu" value="${esc(s.upiId||'')}" maxlength="80" autocapitalize="none" placeholder="name@bank">
<label class="m">Clinic UPI QR code (PNG/JPEG/WebP, up to 150 KB)</label><input type="file" id="pqf" data-file="qr" accept="image/png,image/jpeg,image/webp"><img id="pv-qr" alt="QR preview" ${q&&IMGRE.test(q)?`src="${q}"`:''} style="max-width:180px;border-radius:12px;display:${q&&IMGRE.test(q)?'block':'none'}">
<label class="m">Note to patients (optional)</label><input id="pin" value="${esc(s.instructions||'')}" maxlength="500">
<div class="acts"><button class="btn" data-a="savepay">Save payment details</button>${s.qrImage?B('rmqr','','Remove QR','d'):''}</div>
<div class="row" style="margin-top:10px"><span><b>Require payment before a token</b><div class="m">${s.requirePayment?'On: patients pay first. Walk-ins registered by staff are unaffected.':'Off: patients get tokens directly, as before.'}</div></span>${B('reqpay','',s.requirePayment?'Turn off':'Turn on','g',s.requirePayment?'0':'1')}</div></div>`}
XA.savepay=async()=>{const b={upiId:val('#pu'),instructions:val('#pin')};if(ui.newimg.qr)b.qrImage=ui.newimg.qr;await api('PUT',`/clinics/${cl()}/payment-settings`,b);ui.newimg.qr=null;toast('Payment details saved');return refresh(true)};
XA.rmqr=async()=>{if(!confirm('Remove the QR code?'))return;await api('PUT',`/clinics/${cl()}/payment-settings`,{qrImage:''});ui.newimg.qr=null;return refresh(true)};
XA.reqpay=async(i,v)=>{if(v==='1'&&!confirm('Patients will have to pay and be verified before getting a token online. Turn this on?'))return;await api('PUT',`/clinics/${cl()}/payment-settings`,{requirePayment:v==='1'});return refresh(true)};
function servicesCard(){const sv=(data.svcs||{}).services||[],docs=data.doctors||[];
  return`<div class="card"><h3>Services and fees</h3>${sv.map(x=>`<div class="row"><div><b>${esc(x.name)}</b> ${x.isFollowup?'<span class="chip">follow-up</span>':''}${x.active?'':'<span class="chip bad">off</span>'}<div class="m">${rs(x.feePaise)}${x.doctorId?' · '+esc(docName(x.doctorId)):' · all doctors'}</div></div><div class="acts">${B('svcfee',x.id,'Change fee','g',x.feePaise)}${B('svctog',x.id,x.active?'Disable':'Enable','g',x.active?'0':'1')}</div></div>`).join('')||'<p class="m">No services yet. Add one (for example, General consultation).</p>'}
<h3 style="margin-top:14px">Add a service</h3><input id="svn" placeholder="Service name (e.g. General consultation)" maxlength="80"><input id="svf" inputmode="decimal" placeholder="Fee in rupees (e.g. 300)"><select id="svd"><option value="">All doctors</option>${docs.map(d=>`<option value="${d.id}">${esc(d.displayName)}</option>`).join('')}</select>
<label class="row" style="border:0"><span>Follow-up visit</span><input type="checkbox" id="svu" style="width:24px;min-height:24px;margin:0"></label><button class="btn full" data-a="svcadd">Add service</button><p class="m">Changing a fee never changes a payment that a patient has already started.</p></div>`}
XA.svcadd=async()=>{const f=toPaise(val('#svf')),n=val('#svn');if(n.length<2)return toast('Enter the service name');if(isNaN(f))return toast('Enter the fee in rupees');
  await api('POST',`/clinics/${cl()}/services`,{name:n,feePaise:f,doctorId:$('#svd').value||null,isFollowup:$('#svu').checked});toast('Service added');return refresh(true)};
XA.svctog=async(i,v)=>{await api('PATCH',`/clinics/${cl()}/services/${i}`,{active:v==='1'});return refresh(true)};
XA.svcfee=async(i,v)=>{const x=prompt('New fee in rupees',String((+v||0)/100));if(x==null)return;const f=toPaise(x);if(isNaN(f))return toast('Enter a valid fee');await api('PATCH',`/clinics/${cl()}/services/${i}`,{feePaise:f});return refresh(true)};
const PF=[['pending','To verify'],['refund_pending','Refund pending'],['verified','Verified'],['rejected','Rejected'],['all','All']];
function verifyCard(){const l=data.cpay;
  return`<div class="card"><h3>Patient payments to verify</h3><p class="m">Open your clinic's UPI app or bank and check that the money has really arrived before you verify. A token is issued only after you verify.</p>
<div class="tabs">${PF.map(x=>`<button class="${ui.pf===x[0]?'on':''}" data-a="pf" data-i="${x[0]}">${x[1]}</button>`).join('')}</div>
${l?l.map(x=>`<div class="row"><div><b>${esc(x.patientName||'Patient')}</b> · ${esc(x.serviceName)} · <b>${rs(x.amountPaise)}</b><div class="m">${esc(x.doctorName)} · ${x.reference?'Ref '+esc(x.reference):'no reference yet'} · ${dtt(x.submittedAt||x.createdAt)}${x.rejectReason?' · '+esc(x.rejectReason):''}</div></div>
<div class="acts"><span class="chip ${x.status==='verified'||x.status==='refunded'?'ok':x.status==='rejected'||x.status==='refund_pending'?'bad':'w'}">${esc(x.status.replace('_',' '))}</span>
${x.status==='pending'?B('cpv',x.id,'Verify','')+B('cpr',x.id,'Reject','d'):''}
${x.status==='verified'&&!x.tokenId?B('cpv',x.id,'Retry token','')+B('cprf',x.id,'Needs refund','d','refund_pending'):''}
${x.status==='cancelled'&&x.reference?B('cprf',x.id,'Needs refund','d','refund_pending'):''}
${x.status==='refund_pending'?B('cprf',x.id,'I have refunded','','refunded'):''}</div></div>`).join('')||'<p class="m">Nothing here.</p>':'<p class="m">Loading…</p>'}</div>`}
function payTab(){return(role()==='clinic_admin'?paySettingsCard()+servicesCard():'')+verifyCard()}
XA.pf=async i=>{ui.pf=i;data.cpay=null;render();return refresh(true)};
XA.cpv=async i=>{const x=(data.cpay||[]).find(p=>p.id===i);if(!x)return;if(!confirm(`Confirm you have checked ${rs(x.amountPaise)} from ${x.patientName||'the patient'} (ref ${x.reference||'—'}) in YOUR clinic's bank or UPI account.\n\nA token will be issued to the patient.`))return;
  try{await api('POST',`/clinics/${cl()}/consultation-payments/${i}/verify`,{});toast('Verified. Token issued.')}catch(e){toast(e.message);}return refresh(true)};
XA.cpr=async i=>{const r=(prompt('Why can this payment not be verified? (the patient will see this)')||'').trim();if(r.length<3)return toast('A reason of at least 3 characters is needed');await api('POST',`/clinics/${cl()}/consultation-payments/${i}/reject`,{reason:r});return refresh(true)};
XA.cprf=async(i,v)=>{if(v==='refunded'&&!confirm('Only confirm after you have actually returned the money to the patient. Continue?'))return;await api('POST',`/clinics/${cl()}/consultation-payments/${i}/refund`,{state:v});return refresh(true)};
XA.callnext=async i=>{const q=data.queue||[];if(q.some(t=>t.doctor_id===i&&t.status==='serving'))return toast('Finish the current consultation first');
  const w=q.filter(t=>t.doctor_id===i&&t.status==='waiting'),n=w.find(t=>t.arrival_status==='arrived')||w[0];if(!n)return toast('Nobody is waiting for this doctor');
  toast('Calling '+n.token_label+(n.arrival_status==='arrived'?'':' (not arrived yet)'));return act('tk',n.id,'start')};

/* ---------- patient: services, paying the clinic, my payments ---------- */
async function loadSvc(clinicId,doctorId){try{ui.svc=await api('GET',`/clinics/${clinicId}/services`+(doctorId?`?doctorId=${doctorId}`:''))}catch(e){ui.svc=null}ui.jdv=doctorId||'';ui.jsv=''}
function joinCard(){const c=ui.sel,sv=ui.svc,s=cfg.status||{},closed=s.tokenRequestsOpen===false||s.maintenance;let a;
  if(closed)a='<div class="box rec">Token requests are paused by Q-FLOW right now. Please try again shortly.</div>';
  else if(sv&&sv.requiresPayment){const l=sv.services||[];a=l.length?`<label class="m">Service</label><select id="jsv" data-ch="svc">${l.map(x=>`<option value="${x.id}"${x.id===ui.jsv?' selected':''}>${esc(x.name)} — ${rs(x.feePaise)}</option>`).join('')}</select><div class="box">Pay the consultation fee to the clinic by UPI. Your token is issued <b>only after clinic staff verify your payment</b>.</div><button class="btn full" data-a="payreq">Continue to payment</button>`:'<div class="box rec">This clinic takes online payments but has not added a service yet. Please contact the clinic.</div>'}
  else a='<button class="btn full" data-a="join">Get my token</button>';
  return`<div class="box"><b>${esc(c.name)}</b><label class="m" style="display:block;margin-top:8px">Doctor</label><select id="jd" data-ch="doc">${ui.docs.map(d=>`<option value="${d.id}"${d.id===ui.jdv?' selected':''}>${esc(d.displayName)} · ${esc(d.department)}${d.available?'':' (unavailable)'}</option>`).join('')}</select>${a}</div>`}
document.addEventListener('change',async e=>{const t=e.target,k=t.dataset&&t.dataset.ch;
  if(k==='doc'&&ui.sel){await loadSvc(ui.sel.id,t.value);render()}
  if(k==='svc')ui.jsv=t.value;
  const fk=t.dataset&&t.dataset.file;if(!fk)return;const f=t.files&&t.files[0];if(!f)return;
  if(!/^image\/(png|jpeg|webp)$/.test(f.type))return toast('Use a PNG, JPEG or WebP image');if(f.size>150*1024)return toast('Image must be 150 KB or smaller');
  const r=new FileReader();r.onload=()=>{const u=String(r.result);if(!IMGRE.test(u))return toast('Could not read that image');ui.newimg[fk]=u;const p=document.getElementById('pv-'+fk);if(p){p.src=u;p.style.display='block'}if(typeof owPreview==='function')owPreview();toast('Image ready. Press Save to keep it.')};r.readAsDataURL(f)});
XA.payreq=async()=>{if(!$('#jsv'))return toast('Choose a service');await api('POST','/consultation-payments',{clinicId:ui.sel.id,doctorId:$('#jd').value,serviceId:$('#jsv').value});ui.sel=null;ui.res=[];toast('Pay the clinic, then enter your transaction reference.');return refresh(true)};
const OPEN=['awaiting','pending','refund_pending'],PS={awaiting:'Waiting for your payment',pending:'Waiting for the clinic to verify',verified:'Verified',rejected:'Not verified',cancelled:'Cancelled',refund_pending:'Refund pending',refunded:'Refunded'};
function paysBox(){const l=(data.pays||[]).filter(x=>OPEN.includes(x.status));if(!l.length)return'';
  return'<h3>Payments in progress</h3>'+l.map(x=>`<div class="card"><div class="top" style="margin:0"><div><b>${esc(x.clinicName)}</b><div class="m">${esc(x.doctorName)} · ${esc(x.serviceName)}</div></div><span class="chip w">${esc(PS[x.status])}</span></div>
${x.status==='awaiting'?payBox(x.upiId,x.qrImage,x.instructions,x.amountPaise,'pay the clinic')+`<label class="m">Transaction reference (UTR)</label><input id="pr-${x.id}" maxlength="40" autocapitalize="none" placeholder="From your UPI app after paying"><div class="acts"><button class="btn" data-a="payref" data-i="${x.id}">I have paid. Submit reference</button>${B('paycancel',x.id,'Cancel','d')}</div>`
:x.status==='pending'?`<div class="box">Reference <b>${esc(x.reference)}</b> sent. The clinic is checking its account. Your token appears here as soon as it is verified. <span class="m">No token has been issued yet.</span></div>${B('paycancel',x.id,'Cancel','d')}`
:`<div class="box rec">Your payment was verified but a token could not be issued. The clinic will arrange a refund. It has <b>not</b> been refunded yet.</div>`}</div>`).join('')}
function paysHistory(){const l=data.pays;if(!l)return'';return`<div class="card"><h3>My payments</h3>${l.map(x=>`<div class="row"><div><b>${esc(x.clinicName)}</b> · ${esc(x.serviceName)}<div class="m">${rs(x.amountPaise)} · ${dtt(x.createdAt)}${x.rejectReason?' · '+esc(x.rejectReason):''}</div></div><span class="chip ${x.status==='verified'||x.status==='refunded'?'ok':x.status==='rejected'||x.status==='refund_pending'?'bad':''}">${esc(PS[x.status]||x.status)}</span></div>`).join('')||'<p class="m">No payments yet.</p>'}</div>`}
XA.payref=async i=>{const r=val('#pr-'+i);if(!UTR.test(r))return toast(UTR_MSG);await api('POST',`/consultation-payments/${i}/reference`,{reference:r});toast('Submitted. The clinic will verify it.');return refresh(true)};
XA.paycancel=async i=>{if(!confirm('Cancel this payment request? If you have already paid, contact the clinic about a refund.'))return;await api('POST',`/consultation-payments/${i}/cancel`,{});return refresh(true)};

/* ---------- phone notifications ---------- */
const b64u=s=>{const r=atob((s+'='.repeat((4-s.length%4)%4)).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(r,c=>c.charCodeAt(0))};
async function pushState(){ui.push='unsupported';if(!('serviceWorker' in navigator&&'PushManager' in window&&'Notification' in window))return;if(Notification.permission==='denied'){ui.push='denied';return}
  try{const reg=await navigator.serviceWorker.getRegistration(),s=reg&&await reg.pushManager.getSubscription();ui.push=s?'on':'off'}catch(_){ui.push='off'}}
async function pushUnsub(){try{const reg=await navigator.serviceWorker.getRegistration(),s=reg&&await reg.pushManager.getSubscription();if(s){await api('POST','/push/unsubscribe',{endpoint:s.endpoint}).catch(()=>{});await s.unsubscribe()}}catch(_){}}
function pushCard(){const p=ui.push,ios=/iPhone|iPad/.test(navigator.userAgent)&&!navigator.standalone;
  return`<div class="card"><h3>Phone notifications</h3>${p==='on'?`<p class="m">Notifications are on for this device.</p>${B('pushoff','','Turn off on this device','d')}`:p==='denied'?'<p class="m">Notifications are blocked in your browser settings. Allow them for this site, then come back.</p>':p==='unsupported'?`<p class="m">This browser cannot show phone notifications.${ios?' On iPhone, tap Share, then Add to Home Screen, and open Q-FLOW from your Home Screen.':''}</p>`:`<p class="m">Get queue and clinic updates on your phone even when Q-FLOW is closed.</p>${B('pushon','','Enable phone notifications')}`}</div>`}
XA.pushon=async()=>{const k=await api('GET','/push/key');if(!k.enabled)return toast('Phone notifications are not switched on by the Q-FLOW team yet.');
  const reg=await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready;if(await Notification.requestPermission()!=='granted'){await pushState();return toast('Notifications were not allowed.')}
  const s=await reg.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(k.publicKey)}),j=s.toJSON();await api('POST','/push/subscribe',{endpoint:j.endpoint,keys:j.keys});await pushState();toast('Phone notifications are on');render()};
XA.pushoff=async()=>{await pushUnsub();await pushState();toast('Turned off on this device');render()};

/* ---------- hooks called by index.html ---------- */
async function extraLoad(){if(!me)return;
  if(isStaff()){const r=role(),c=cl();
    if(r==='clinic_admin'&&(ui.stab==='billing'||!data.sub||Date.now()-(data.subAt||0)>3e5)){try{data.sub=await api('GET',`/clinics/${c}/subscription`);data.subAt=Date.now()}catch(_){}}
    if(ui.stab==='pay'){const q=[api('GET',`/clinics/${c}/consultation-payments?status=${ui.pf}`)];if(r==='clinic_admin')q.push(api('GET',`/clinics/${c}/payment-settings`),api('GET',`/clinics/${c}/services`));const x=await Promise.all(q);data.cpay=x[0];if(x[1]){data.pset=x[1];data.svcs=x[2]}}
    if(ui.stab==='account')await pushState()}
  else{if(['home','profile'].includes(ui.ptab))data.pays=await api('GET','/my/consultation-payments');if(ui.ptab==='profile')await pushState()}}
function extraAct(a,i,v){const f=XA[a];if(!f)return;return a.startsWith('ow')?f(i,v).catch(x=>{if(x.status===401){ow.user=null;csrf='';render()}throw x}):f(i,v)}
