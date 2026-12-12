/* Q-FLOW Owner Command Centre. Reached only by opening  /#owner  and signing in with the separate owner login.
   Every action here is re-checked on the server (the owner role is read from the database on every request). */
const ow={user:null,tab:'overview',d:{},set:null,cs:'all',cq:'',cid:null,ps:'pending',hg:null,hist:null,off:0,err:''};
const OWT=[['overview','Overview'],['clinics','Clinics'],['payments','Payments'],['users','User accounts'],['pricing','Pricing'],['payment','Payment details'],['appearance','Appearance'],['features','Navigation & features'],['experience','Patient experience'],['general','General'],['emergency','Emergency controls'],['announce','Announcements'],['audit','Audit log']];
const OWG={pricing:'pricing',payment:'payment',appearance:'branding',features:'features',experience:'patient_experience',general:'general',emergency:'emergency'};
const OWF={
 pricing:[['defaultMonthlyPaise','Default monthly price (₹)','rupees'],['subscriptionDays','Days in one paid period','int'],['trialDays','Free trial length (days)','int'],['trialReminderDays','Trial reminders: day numbers, comma separated','list'],['renewalReminderDays','Renewal reminders: days before the end, comma separated','list']],
 payment:[['upiId','Q-FLOW UPI ID','text'],['instructions','Instructions shown to clinics','area'],['supportInfo','Support info shown to clinics','text'],['qrImage','Q-FLOW UPI QR code','img']],
 patient_experience:[['welcomeMessage','Welcome message','area'],['instructions','Patient instructions','area'],['helpText','Help text','area'],['supportContact','Support contact','text'],['registrationOpen','Patient registration open','bool']],
 general:[['supportEmail','Support email','text'],['supportPhone','Support phone','text'],['termsUrl','Terms page (https://…)','text'],['privacyUrl','Privacy page (https://…)','text']],
 emergency:[['maintenance','Maintenance mode (shows a banner and pauses new activity)','bool'],['maintenanceMessage','Maintenance message','area'],['registrationsOpen','New registrations allowed','bool'],['subscriptionPaymentsOpen','Clinic subscription payments can be submitted','bool'],['tokenRequestsOpen','Patients can request tokens','bool']]};
const OWI={pricing:'Changes apply to new payments. A clinic with its own price keeps it.',payment:'Clinics see these details when they pay their subscription. Patients never see them.',patient_experience:'Text shown to patients in the app.',general:'Support and legal links shown in the app.',emergency:'Use with care. These switches affect every clinic and patient immediately.'};
const NAVK={patient:[['home','Home'],['family','Family'],['alerts','Alerts'],['howto','How to use'],['profile','Account']],staff:[['queue','Queue'],['insights','Insights'],['admin','Admin'],['howto','How to use'],['account','Account']]};

async function ownerBoot(){let m=document.querySelector('meta[name=robots]');if(!m){m=document.createElement('meta');m.name='robots';m.content='noindex,nofollow';document.head.appendChild(m)}
  try{const r=await api('GET','/owner/me');ow.user=r.user}catch(_){ow.user=null}loading=false;if(ow.user)await ownerLoad();render()}
async function ownerLoad(){ow.err='';const t=ow.tab,d=ow.d;
  try{if(t==='overview')d.ov=await api('GET','/owner/overview');
    else if(t==='clinics'){if(ow.cid)d.cd=await api('GET','/owner/clinics/'+ow.cid);else d.cl=await api('GET',`/owner/clinics?status=${ow.cs}&q=${encodeURIComponent(ow.cq)}`)}
    else if(t==='payments')d.pay=await api('GET',`/owner/payments?status=${ow.ps}&limit=50&offset=0`);
    else if(t==='announce')d.an=await api('GET','/owner/announcements');
    else if(t==='audit'){d.au=await api('GET','/owner/audit?limit=50&offset=0');ow.off=0}
    else{ow.set=await api('GET','/owner/settings');if(ow.hg)ow.hist=await api('GET',`/owner/settings/${ow.hg}/history`)}}
  catch(e){if(e.status===401){ow.user=null;csrf=''}else ow.err=e.message}}
const owRe=async()=>{await ownerLoad();render()};

function ownerView(){if(loading)return'<div class="wrap"><div class="card empty">Loading…</div></div>';
  if(!ow.user)return`<div class="wrap"><div class="top"><div class="logo"><i></i>Q-FLOW Owner</div></div><div class="card"><h3>Owner sign-in</h3><p class="m">Authorised platform owners only. This is a separate sign-in from clinics and patients.</p>
<label class="m">Email</label><input id="oem" type="email" autocomplete="username" autocapitalize="none" value="${esc(ow.em||'')}"><label class="m">Password</label><input id="opw" type="password" autocomplete="current-password"><button class="btn full" data-a="owlogin">Sign in</button></div></div>`;
  return`<div class="wrap wide"><div class="top"><div><div class="logo"><i></i>Q-FLOW Owner</div><span class="m">Private command centre · ${esc(ow.user.fullName||ow.user.email||'')}</span></div><div class="acts">${B('owout','','Log out','d')}</div></div>
<div class="tabs">${OWT.map(x=>`<button class="${ow.tab===x[0]?'on':''}" data-a="owtab" data-i="${x[0]}">${x[1]}</button>`).join('')}</div>${ow.err?`<div class="card" style="border-color:var(--da)">${esc(ow.err)} ${B('owre','','Try again','g')}</div>`:''}${ownerBody()}</div>`}
function ownerBody(){const t=ow.tab;return t==='overview'?owOverview():t==='clinics'?(ow.cid?owClinic():owClinics()):t==='payments'?owPayments():t==='users'?owUsers():t==='appearance'?owAppearance():t==='features'?owFeatures():t==='announce'?owAnnounce():t==='audit'?owAudit():OWF[OWG[t]]?owGeneric(OWG[t]):''}

/* ---- overview ---- */
function owOverview(){const o=ow.d.ov;if(!o)return'<div class="card empty">Loading…</div>';const c=o.clinics,r=o.revenue,S=(b,l)=>`<div class="stat"><b>${b}</b><span class="m">${l}</span></div>`;
  return`<div class="grid">${S(c.total,'clinics')}${S(c.trial,'on free trial')}${S(c.active,'active (paid)')}${S(c.payment_pending,'payment pending')}${S(c.expired,'expired')}${S(c.suspended,'suspended')}${S(o.patients,'patients')}${S(o.tokens,'tokens issued')}</div>
<div class="card" style="margin-top:14px"><h3>Subscription revenue</h3><div class="grid">${S(rs(r.totalPaise),'approved payments in total')}${S(rs(r.estimatedMrrPaise),'estimated monthly recurring')}${S(r.trialToPaidPercent==null?'—':r.trialToPaidPercent+'%','clinics that ever paid')}${S(o.payments.pending,'payments waiting for you')}</div>
<p class="m">${esc(r.label)}. ${esc(r.mrrNote)} ${esc(r.trialToPaidNote)}</p>${r.monthly.map(m=>`<div class="row"><span>${esc(m.month)}</span><span><b>${rs(Number(m.paise))}</b> <span class="m">new ${rs(Number(m.newPaise||0))} · renewals ${rs(Number(m.renewalPaise||0))}</span></span></div>`).join('')||'<p class="m">No approved payments yet.</p>'}</div>
<div class="card"><h3>Renewals in the next 14 days</h3>${o.upcomingRenewals.map(x=>`<div class="row"><span>${esc(x.name)}</span><span class="m">${dt(x.endsAt)}</span></div>`).join('')||'<p class="m">None.</p>'}</div>
<div class="card"><h3>Newest clinics</h3>${o.newestClinics.map(x=>`<div class="row"><span><b>${esc(x.name)}</b> <span class="m">${esc([x.city,x.state].filter(Boolean).join(', '))}</span></span><span class="m">${dt(x.createdAt)}</span></div>`).join('')||'<p class="m">None yet.</p>'}</div>
<div class="card"><h3>Recent owner activity</h3>${o.recentActivity.map(x=>`<div class="row"><span>${esc(x.action)}</span><span class="m">${dtt(x.createdAt)} · ${esc(x.actor||'system')}</span></div>`).join('')||'<p class="m">Nothing yet.</p>'}</div>`}

/* ---- clinics ---- */
const OWS=['all','trial','active','payment_pending','expired','suspended','cancelled'];
function owClinics(){const l=ow.d.cl;
  return`<div class="card"><div class="grid"><div><label class="m">Search name</label><input id="ocq" value="${esc(ow.cq)}" maxlength="60"></div><div><label class="m">Status</label><select id="ocs">${OWS.map(s=>`<option value="${s}"${s===ow.cs?' selected':''}>${s.replace('_',' ')}</option>`).join('')}</select></div></div><button class="btn full" data-a="owfind">Search</button></div>
<div class="card">${l?l.map(c=>`<div class="row"><div><b>${esc(c.name)}</b> <span class="chip ${SC[c.status]||''}">${esc(c.status.replace('_',' '))}</span><div class="m">${esc([c.city,c.state].filter(Boolean).join(', ')||'No location')} · registered ${dt(c.registeredAt)}${c.status==='trial'?' · trial ends '+dt(c.trialEndsAt):''}${c.periodEndsAt?' · paid until '+dt(c.periodEndsAt):''}</div></div>${B('owopen',c.id,'Open')}</div>`).join('')||'<p class="m">No clinics match.</p>':'<p class="m">Loading…</p>'}</div>`}
function owClinic(){const x=ow.d.cd;if(!x||x.clinic.id!==ow.cid)return'<div class="card empty">Loading…</div>';const c=x.clinic,s=x.subscription,p=x.pricing;
  return`${B('owback','','← All clinics','g')}<div class="card" style="margin-top:10px"><h3>${esc(c.name)} <span class="chip ${SC[s.status]||''}">${esc(s.status.replace('_',' '))}</span>${c.isDemo?' <span class="chip">demo</span>':''}</h3>
<div class="m">${esc([c.address,c.city,c.district,c.state,c.pinCode].filter(Boolean).join(', ')||'No address')}</div><div class="m">Registered ${dt(c.registeredAt)} · ${x.activity.staff} staff · ${x.activity.doctors} doctors · ${x.activity.tokens7d} tokens in 7 days</div>
<div class="grid" style="margin-top:10px"><div class="stat"><b>${rs(p.applicablePaise)}</b><span class="m">price per ${p.durationDays} days (${p.source==='clinic'?'this clinic only':'global price'})</span></div>${s.trialEndsAt?`<div class="stat"><b>${dt(s.trialEndsAt)}</b><span class="m">trial end</span></div>`:''}${s.periodEnd?`<div class="stat"><b>${dt(s.periodEnd)}</b><span class="m">paid until</span></div>`:''}</div>${s.suspendedReason?`<div class="box rec">Suspended: ${esc(s.suspendedReason)}</div>`:''}
<div class="acts" style="margin-top:12px">${s.status==='suspended'?B('owreact',c.id,'Reactivate',''):B('owsusp',c.id,'Suspend','d')}${B('owtrial',c.id,'Extend trial','g')}${B('owsub',c.id,'Extend subscription','g')}${B('owprice',c.id,'Set clinic price','g')}</div></div>
<div class="card"><h3>Price history</h3>${p.history.map(h=>`<div class="row"><span>${h.pricePaise==null?'Back to global price':rs(h.pricePaise)} <span class="m">from ${dt(h.effectiveFrom)}</span></span><span class="m">${dtt(h.changedAt)} · ${esc(h.changedBy||'')}</span></div>`).join('')||'<p class="m">This clinic has always used the global price.</p>'}</div>
<div class="card"><h3>Subscription payments</h3>${x.payments.map(y=>owPayRow(y,c.name,false)).join('')||'<p class="m">No payments.</p>'}</div>`}

/* ---- payments ---- */
function owPayRow(y,name,acts){return`<div class="row"><div><b>${esc(name||y.clinicName)}</b> · ${rs(y.amountPaise)} · ${y.durationDays} days<div class="m">Ref <b>${esc(y.reference)}</b> · submitted ${dtt(y.submittedAt)}${y.decidedAt?' · decided '+dtt(y.decidedAt):''}${y.rejectReason?' · '+esc(y.rejectReason):''}${y.periodEnd?' · until '+dt(y.periodEnd):''}</div></div>
<div class="acts"><span class="chip ${y.status==='approved'?'ok':y.status==='rejected'?'bad':'w'}">${esc(y.status)}</span>${acts&&y.status==='pending'?B('owapprove',y.id,'Approve')+B('owreject',y.id,'Reject','d'):''}</div></div>`}
function owPayments(){const l=ow.d.pay;return`<div class="card"><h3>Subscription payments</h3><p class="m">Approve a payment only after you have seen the money in your own bank or UPI account. Approval activates the subscription once, and cannot be applied twice.</p>
<div class="tabs">${['pending','approved','rejected','all'].map(s=>`<button class="${ow.ps===s?'on':''}" data-a="owps" data-i="${s}">${s}</button>`).join('')}</div>${l?l.map(y=>owPayRow(y,null,true)).join('')||'<p class="m">Nothing here.</p>':'<p class="m">Loading…</p>'}</div>`}

/* ---- settings forms ---- */
function owFields(g){const v=(ow.set[g]||{}).value||{};
  return OWF[g].map(([k,l,t])=>{const id=`of-${g}-${k}`,x=v[k];
    if(t==='bool')return`<label class="row" style="border:0"><span>${esc(l)}</span><input type="checkbox" id="${id}" ${x?'checked':''} style="width:24px;min-height:24px;margin:0"></label>`;
    if(t==='area')return`<label class="m">${esc(l)}</label><textarea id="${id}" rows="3" maxlength="500">${esc(x||'')}</textarea>`;
    if(t==='img'){const u=ui.newimg['ow-'+g+'-'+k]||x;return`<label class="m">${esc(l)} (PNG/JPEG/WebP, up to 150 KB)</label><input type="file" data-file="ow-${g}-${k}" accept="image/png,image/jpeg,image/webp"><img id="pv-ow-${g}-${k}" alt="" ${u&&IMGRE.test(u)?`src="${u}"`:''} style="max-width:160px;border-radius:12px;display:${u&&IMGRE.test(u)?'block':'none'}">${x?B('owrmimg',g+'|'+k,'Remove image','d'):''}`}
    const val2=t==='rupees'?(x||0)/100:t==='list'?(x||[]).join(', '):x==null?'':x;return`<label class="m">${esc(l)}</label><input id="${id}" value="${esc(val2)}" ${t==='int'||t==='rupees'?'inputmode="decimal"':''} maxlength="300">`}).join('')}
function owCollect(g){const o={};for(const[k,l,t]of OWF[g]){const e=document.getElementById(`of-${g}-${k}`);
  if(t==='img'){const u=ui.newimg['ow-'+g+'-'+k];if(u!==undefined)o[k]=u;continue}if(!e)continue;
  if(t==='bool')o[k]=e.checked;else if(t==='int'){o[k]=parseInt(e.value,10);if(!Number.isInteger(o[k]))throw new Error(l+': enter a whole number')}
  else if(t==='rupees'){o[k]=toPaise(e.value);if(isNaN(o[k]))throw new Error(l+': enter an amount in rupees')}
  else if(t==='list'){o[k]=e.value.split(',').map(s=>s.trim()).filter(Boolean).map(Number);if(o[k].some(n=>!Number.isInteger(n)||n<0))throw new Error(l+': use whole numbers like 7, 3, 1')}
  else o[k]=e.value.trim()}return o}
function owHistory(g){if(ow.hg!==g)return B('owhist',g,'Change history','g');const h=ow.hist;
  return`${B('owhist','','Hide history','g')}<div style="margin-top:8px">${h?h.map(x=>`<div class="row"><span>v${x.version} <span class="m">${dtt(x.changedAt)} · ${esc(x.changedBy||'')}</span></span>${B('owundo',x.id,'Undo this change','d')}</div>`).join('')||'<p class="m">No changes yet.</p>':'<p class="m">Loading…</p>'}</div>`}
function owGeneric(g){if(!ow.set)return'<div class="card empty">Loading…</div>';const t=OWT.find(x=>OWG[x[0]]===g)[1];
  return`<div class="card"><h3>${esc(t)} <span class="chip">v${ow.set[g].version}</span></h3><p class="m">${esc(OWI[g]||'')}</p>${owFields(g)}<button class="btn full" data-a="owsave" data-i="${g}">Save</button><p></p>${owHistory(g)}</div>`}
function owAppearance(){if(!ow.set)return'<div class="card empty">Loading…</div>';const b=ow.set.branding.value,c=b.colors||{},L={primary:'Primary',secondary:'Soft background',accent:'Accent',background:'Page background',card:'Cards',text:'Text',text2:'Secondary text',button:'Buttons',buttonText:'Button text',border:'Borders'};
  const lg=ui.newimg['ow-branding-logo']||b.logo;
  return`<div class="card"><h3>Appearance and branding <span class="chip">v${ow.set.branding.version}</span></h3><p class="m">Only validated colours, sizes and images can be saved. Check the live preview, then press Save.</p>
<label class="m">Platform name</label><input id="ob-name" data-live="1" value="${esc(b.platformName)}" maxlength="40"><label class="m">Tagline</label><input id="ob-tag" data-live="1" value="${esc(b.tagline)}" maxlength="120">
<label class="m">Logo (PNG/JPEG/WebP, up to 150 KB)</label><input type="file" data-file="ow-branding-logo" accept="image/png,image/jpeg,image/webp"><img id="pv-ow-branding-logo" alt="" ${lg&&IMGRE.test(lg)?`src="${lg}"`:''} style="max-height:48px;display:${lg&&IMGRE.test(lg)?'block':'none'}">${b.logo?B('owrmimg','branding|logo','Remove logo','d'):''}
<div class="grid">${Object.keys(L).map(k=>`<div><label class="m">${L[k]}</label><input type="color" id="ob-c-${k}" data-live="1" value="${HEX.test(c[k]||'')?c[k]:DEF_COLORS[k]}"></div>`).join('')}</div>
<label class="m">Button roundness: <span id="ob-brv">${b.buttonRadius}</span> px</label><input type="range" id="ob-br" data-live="1" min="0" max="32" value="${b.buttonRadius}"><label class="m">Card roundness: <span id="ob-crv">${b.cardRadius}</span> px</label><input type="range" id="ob-cr" data-live="1" min="0" max="32" value="${b.cardRadius}">
<label class="m">Mode</label><select id="ob-mode"><option value="light"${b.mode==='light'?' selected':''}>Light</option><option value="dark"${b.mode==='dark'?' selected':''}>Dark</option></select>
<h3 style="margin-top:12px">Live preview</h3><div id="owprev" style="border:1px dashed var(--bd);border-radius:16px;padding:12px"><div class="card"><div class="logo" id="owpn"></div><div class="m" id="owpt"></div><p>Sample text with <span class="chip">a chip</span></p><button class="btn" type="button">Sample button</button> <button class="btn g" type="button">Secondary</button></div></div>
<div class="acts"><button class="btn" data-a="owbrand">Save</button>${B('owreset','','Reset to Q-FLOW defaults','d')}</div><p></p>${owHistory('branding')}</div>`}
function owPreview(){const p=document.getElementById('owprev');if(!p)return;const g=id=>(document.getElementById(id)||{}).value,colors={};Object.keys(CMAP).forEach(k=>colors[k]=g('ob-c-'+k));
  const br=+g('ob-br'),cr=+g('ob-cr');document.getElementById('ob-brv').textContent=br;document.getElementById('ob-crv').textContent=cr;
  applyTheme({colors,buttonRadius:br,cardRadius:cr},p);p.style.background=colors.background;p.style.color=colors.text;document.getElementById('owpn').innerHTML='<i></i>'+esc(g('ob-name')||'Q-FLOW');document.getElementById('owpt').textContent=g('ob-tag')||''}
document.addEventListener('input',e=>{if(e.target.dataset&&e.target.dataset.live)owPreview()});

function owFeatures(){if(!ow.set)return'<div class="card empty">Loading…</div>';const f=ow.set.features.value,nav=f.nav||{};
  const blk=k=>{const n=nav[k]||{},L=n.labels||{},O=n.order||[];return`<h3 style="margin-top:12px">${k==='patient'?'Patient app':'Clinic staff app'} menu</h3>${NAVK[k].map(([key,def],ix)=>{const pos=O.indexOf(key);return`<div class="grid"><div><label class="m">Label for “${def}”</label><input id="of-nav-${k}-${key}-l" value="${esc(L[key]||def)}" maxlength="20"></div><div><label class="m">Position</label><input id="of-nav-${k}-${key}-o" inputmode="numeric" value="${(pos<0?ix:pos)+1}" maxlength="1"></div></div>`}).join('')}`};
  return`<div class="card"><h3>Navigation and features <span class="chip">v${ow.set.features.version}</span></h3><p class="m">Only features that exist can be switched. The Queue, Admin and Account areas always stay on.</p>
<label class="row" style="border:0"><span>Family sharing (patients)</span><input type="checkbox" id="of-features-family" ${f.family?'checked':''} style="width:24px;min-height:24px;margin:0"></label><label class="row" style="border:0"><span>Insights (clinic staff)</span><input type="checkbox" id="of-features-insights" ${f.insights?'checked':''} style="width:24px;min-height:24px;margin:0"></label>${blk('patient')}${blk('staff')}
<button class="btn full" data-a="owfeat">Save</button><p></p>${owHistory('features')}</div>`}

/* ---- announcements and audit ---- */
function owAnnounce(){const l=ow.d.an;return`<div class="card"><h3>Send a notification</h3><p class="m">Appears in the app for the chosen people and is sent to their phones if they enabled phone notifications. It cannot be recalled once sent.</p>
<label class="m">Send to</label><select id="oaa"><option value="all">Everyone (clinics and patients)</option><option value="clinics">Clinic staff only</option><option value="patients">Patients only</option></select><label class="m">Title</label><input id="oat" maxlength="120"><label class="m">Message</label><textarea id="oab" rows="3" maxlength="1000"></textarea><button class="btn full" data-a="owsend">Send now</button></div>
<div class="card"><h3>Sent</h3>${l?l.map(a=>`<div class="row"><div><b>${esc(a.title)}</b> <span class="chip">${esc(a.audience)}</span><div class="m">${esc(a.body)} · ${dtt(a.createdAt)}</div></div>${B('owann',a.id,a.active?'Hide banner':'Show banner','g',a.active?'0':'1')}</div>`).join('')||'<p class="m">Nothing sent yet.</p>':'<p class="m">Loading…</p>'}</div>`}
function owAudit(){const l=ow.d.au;return`<div class="card"><h3>Audit log</h3><p class="m">Read-only. Nothing here can be edited or deleted.</p>${l?l.map(a=>`<div class="row"><div><b>${esc(a.action)}</b><div class="m">${esc(JSON.stringify(a.metadata||{}).slice(0,160))}</div></div><span class="m">${dtt(a.createdAt)} · ${esc(a.actor||'system')}</span></div>`).join('')||'<p class="m">Empty.</p>':'<p class="m">Loading…</p>'}${l&&l.length>=ow.off+50?B('owmore','','Load more','g'):''}</div>`}

/* ---- user accounts (reset a forgotten password) ---- */
function owUsers(){const l=ow.ul;return`<div class="card"><h3>Find an account</h3><p class="m">Search by email or name. If someone forgot their password, set a new one here and tell them privately. They are signed out everywhere and can log in with the new password. Owner accounts cannot be changed here.</p>
<label class="m">Email or name</label><input id="ouq" autocapitalize="none" value="${esc(ow.uq||'')}"><button class="btn full" data-a="owusearch">Search</button></div>
${l?`<div class="card"><h3>Results</h3>${l.map(u=>`<div class="row"><div><b>${esc(u.fullName)}</b> <span class="chip">${esc(u.accountStatus)}</span><div class="m">${esc(u.email)}${u.clinics?' · '+esc(u.clinics):' · patient / no clinic'}</div></div>${u.platformRole==='owner'?'<span class="m">Owner</span>':B('owupw',u.id,'Set new password','g',u.email)}</div>`).join('')||'<p class="m">No account found. Check the spelling.</p>'}</div>`:''}`}

/* ---- actions ---- */
const days=(q)=>{const n=parseInt(prompt(q,'7'),10);return Number.isInteger(n)&&n>=1&&n<=365?n:null};
const put=async(g,patch,msg)=>{await api('PUT','/owner/settings/'+g,{patch,confirm:true});ui.newimg={};toast(msg||'Saved');await loadConfig();return owRe()};
Object.assign(XA,{
 async owusearch(){const q=val('#ouq');ow.uq=q;if(q.length<2)return toast('Type at least 2 letters of the email or name');ow.ul=await api('GET','/owner/users?q='+encodeURIComponent(q));render()},
 async owupw(i,v,el){const em=el&&el.dataset?el.dataset.v:v;const pw=(prompt(`New password for ${em}\n(at least 10 characters, letters and numbers are easiest). You will tell them this yourself.`)||'').trim();if(!pw)return;if(pw.length<10)return toast('Use at least 10 characters');if(!confirm(`Set this new password for ${em}? They will be signed out everywhere.`))return;await api('POST',`/owner/users/${i}/reset-password`,{newPassword:pw,confirm:true});toast('Password changed. Tell them the new password.')},
 async owlogin(){const em=val('#oem').toLowerCase(),pw=$('#opw').value;if(!em||!pw)return toast('Enter your email and password');ow.em=em;const r=await api('POST','/auth/owner-login',{email:em,password:pw});ow.user=r.user;ow.tab='overview';await owRe()},
 async owout(){if(!confirm('Log out of the Owner Command Centre?'))return;try{await api('POST','/auth/logout',{})}catch(_){}ow.user=null;csrf='';ow.d={};ow.set=null;render()},
 async owre(){return owRe()},
 async owtab(i){ow.tab=i;ow.cid=null;ow.hg=null;ow.hist=null;ow.err='';ui.newimg={};render();return owRe()},
 async owfind(){ow.cq=val('#ocq');ow.cs=$('#ocs').value;return owRe()},
 async owopen(i){ow.cid=i;ow.d.cd=null;render();return owRe()},
 async owback(){ow.cid=null;return owRe()},
 async owsusp(i){const r=(prompt('Reason for suspending this clinic (min 3 characters). The clinic will see that it is suspended.')||'').trim();if(r.length<3)return toast('A reason is required');if(!confirm('Suspend this clinic? Its staff and patients lose access to queue actions until you reactivate it.'))return;await api('POST',`/owner/clinics/${i}/suspend`,{reason:r,confirm:true});toast('Clinic suspended');return owRe()},
 async owreact(i){if(!confirm('Reactivate this clinic?'))return;await api('POST',`/owner/clinics/${i}/reactivate`,{confirm:true});toast('Clinic reactivated');return owRe()},
 async owtrial(i){const n=days('Extend the free trial by how many days? (1–365)');if(!n)return;if(!confirm(`Extend this clinic's trial by ${n} days?`))return;await api('POST',`/owner/clinics/${i}/extend-trial`,{days:n,confirm:true});toast('Trial extended');return owRe()},
 async owsub(i){const n=days('Extend the paid subscription by how many days? (1–365)');if(!n)return;if(!confirm(`Give this clinic ${n} extra paid days without a payment?`))return;await api('POST',`/owner/clinics/${i}/extend-subscription`,{days:n,confirm:true});toast('Subscription extended');return owRe()},
 async owprice(i){const x=prompt('Monthly price for THIS clinic in rupees.\nLeave empty or type "global" to return it to the global price.','');if(x==null)return;const g=x.trim()===''||/^global$/i.test(x.trim()),p=g?null:toPaise(x);if(!g&&isNaN(p))return toast('Enter an amount in rupees');
  if(!confirm(g?'Return this clinic to the global price? It takes effect at the next renewal.':`Set this clinic's price to ${rs(p)}? It takes effect at the next renewal. The clinic is told.`))return;await api('PUT',`/owner/clinics/${i}/price`,{monthlyPaise:p,confirm:true});toast('Price saved');return owRe()},
 async owps(i){ow.ps=i;ow.d.pay=null;render();return owRe()},
 async owapprove(i){const y=(ow.d.pay||[]).find(p=>p.id===i);if(!y)return;if(!confirm(`Approve ${rs(y.amountPaise)} from ${y.clinicName}?\nReference: ${y.reference}\n\nOnly approve if you have checked this exact payment in YOUR bank/UPI account. This activates ${y.durationDays} days.`))return;await api('POST',`/owner/payments/${i}/approve`,{confirm:true});toast('Approved. Subscription activated.');return owRe()},
 async owreject(i){const r=(prompt('Reason for rejecting (the clinic will see it)')||'').trim();if(r.length<3)return toast('A reason is required');await api('POST',`/owner/payments/${i}/reject`,{reason:r,confirm:true});toast('Rejected');return owRe()},
 async owsave(g){const p=owCollect(g);let ok=true;if(['pricing','payment','emergency'].includes(g))ok=confirm(g==='emergency'?'These switches affect every clinic and patient immediately. Save?':'This changes money-related settings. Save?');if(!ok)return;return put(g,p)},
 async owrmimg(i){const[g,k]=i.split('|');if(!confirm('Remove this image?'))return;return put(g,{[k]:''},'Image removed')},
 async owhist(g){ow.hg=g||null;ow.hist=null;render();return owRe()},
 async owundo(i){if(!confirm('Undo this change? The earlier values are restored and the undo is recorded as a new version.'))return;await api('POST',`/owner/settings/rollback/${i}`,{confirm:true});toast('Change undone');await loadConfig();return owRe()},
 async owbrand(){const v=id=>document.getElementById(id).value,colors={};Object.keys(CMAP).forEach(k=>colors[k]=v('ob-c-'+k));
  const p={platformName:v('ob-name').trim(),tagline:v('ob-tag').trim(),colors,buttonRadius:+v('ob-br'),cardRadius:+v('ob-cr'),mode:v('ob-mode')};if(!p.platformName)return toast('Platform name cannot be empty');if(ui.newimg['ow-branding-logo']!==undefined)p.logo=ui.newimg['ow-branding-logo'];return put('branding',p,'Appearance saved')},
 async owreset(){if(!confirm('Reset colours, shapes, name and tagline to the Q-FLOW defaults? (You can undo this from the history.)'))return;return put('branding',{platformName:'Q-FLOW',tagline:'Your clinic journey, in sync.',colors:{...DEF_COLORS},buttonRadius:14,cardRadius:20,mode:'light'},'Reset to defaults')},
 async owfeat(){const nav={};for(const k of['patient','staff']){const labels={},list=NAVK[k].map(([key],ix)=>{const l=document.getElementById(`of-nav-${k}-${key}-l`).value.trim(),o=parseInt(document.getElementById(`of-nav-${k}-${key}-o`).value,10);if(!l)throw new Error('Menu labels cannot be empty');labels[key]=l;return{key,o:Number.isInteger(o)?o:ix+1,ix}});
    nav[k]={labels,order:list.sort((a,b)=>a.o-b.o||a.ix-b.ix).map(x=>x.key)}}
  return put('features',{family:document.getElementById('of-features-family').checked,insights:document.getElementById('of-features-insights').checked,nav},'Navigation saved')},
 async owsend(){const t=val('#oat'),b=val('#oab'),a=$('#oaa').value;if(!t||!b)return toast('Enter a title and a message');if(!confirm(`Send “${t}” to ${a==='all'?'everyone':a} now?\nIt cannot be recalled.`))return;
  const r=await api('POST','/owner/announcements',{title:t,body:b,audience:a,confirm:true});toast(`Sent to ${r.recipients} people${r.pushEnabled?' (phone push included)':'. Phone push is not set up on the server yet'}`);await loadConfig();return owRe()},
 async owann(i,v){await api('PATCH','/owner/announcements/'+i,{active:v==='1'});await loadConfig();return owRe()},
 async owmore(){ow.off+=50;const m=await api('GET',`/owner/audit?limit=50&offset=${ow.off}`);ow.d.au=(ow.d.au||[]).concat(m);render()}});
