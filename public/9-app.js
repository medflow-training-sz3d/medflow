'use strict';
const $ = s => document.querySelector(s);
let ST = null, lang = localStorage.getItem('mf_lang') || 'en', theme = localStorage.getItem('mf_theme') || 'light', stale = false, searchQ = '';
const t = s => (lang === 'ar' && window.AR[s]) || s;
const esc = s => String(s === undefined || s === null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const LBL = { at: 'Date / time', sbp: 'Systolic BP (mmHg)', dbp: 'Diastolic BP', hr: 'Heart rate (/min)', rr: 'Resp. rate (/min)', temp: 'Temp (°C)', spo2: 'SpO2 (%)', glucose: 'Glucose (mg/dL)', gcs: 'GCS (3-15)', o2_device: 'Oxygen delivery', o2_flow: 'O2 flow / ventilatory support', category: 'Category', test: 'Test', result: 'Result', unit: 'Unit', ref_low: 'Ref. low', ref_high: 'Ref. high', status: 'Status', interpretation: 'Clinical interpretation', requested_by: 'Requesting doctor', modality: 'Modality', study: 'Study', report: 'Report', generic: 'Generic name', brand: 'Brand (optional)', dose: 'Dose', route: 'Route', frequency: 'Frequency', start: 'Start date', duration: 'Duration', indication: 'Indication', prescriber: 'Prescribing doctor', antibiotic: 'Antibiotic', high_risk: 'High-risk medication', change_note: 'Change note', text: 'Description', priority: 'Priority', assigned_to: 'Assigned doctor', due: 'Due', completion_notes: 'Completion / reason notes', s: 'S – Subjective', o: 'O – Objective', a: 'A – Assessment', p: 'P – Plan', response: 'Response to treatment', next_review: 'Next review plan', kind: 'Type', date: 'Date / time', name: 'Name', mrn: 'Hospital / Insurance ID', age: 'Age', sex: 'Sex', bed: 'Bed', dx_admission: 'Admission diagnosis', dx_working: 'Working diagnosis', comorbid: 'Comorbidities', history: 'Relevant medical history', surgical: 'Surgical history', drug_hx: 'Drug history', allergies: 'Allergies', condition: 'Current clinical condition', severity: 'Illness severity', doctor_id: 'Responsible doctor', admitted_at: 'Admitted', exam_general: 'General examination', exam_cvs: 'Cardiovascular system', exam_resp: 'Respiratory system', exam_abd: 'Abdominal examination', exam_neuro: 'Neurological examination', exam_limbs: 'Lower limb examination', exam_other: 'Other relevant findings', mx_fluids: 'IV fluids', mx_oxygen: 'Oxygen therapy', mx_procedures: 'Procedures', mx_nutrition: 'Nutrition', mx_support: 'Supportive management', dc_summary: 'Discharge summary draft', dc_followup: 'Follow-up plan' };
const L = k => t(LBL[k] || k);
const locale = () => lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB';
const fmt = d => d ? new Date(d).toLocaleString(locale(), { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) : '';
const fmtD = d => d ? new Date(d).toLocaleDateString(locale(), { day: '2-digit', month: 'short', year: 'numeric' }) : '';
const toLocalInput = d => { const x = new Date(d); x.setMinutes(x.getMinutes() - x.getTimezoneOffset()); return x.toISOString().slice(0, 16); };
const can = p => ST.me.perms.includes(p);
const userN = id => { const u = ST.users.find(x => x.id === id); return u ? u.name : (id ? '?' : ''); };
const SEVCLS = { Stable: 'b-ok', Watch: 'b-warn', Unstable: 'b-crit', Critical: 'b-crit' };

async function api(method, path, body, raw) {
  const opt = { method, headers: { 'X-Requested-With': 'medflow' }, credentials: 'same-origin' };
  if (body !== undefined) { opt.headers['Content-Type'] = 'application/json'; opt.body = JSON.stringify(body); }
  if (raw) Object.assign(opt.headers, raw.headers), opt.body = raw.body, opt.headers['Content-Type'] = 'application/octet-stream';
  const r = await fetch(path, opt); let j = {}; try { j = await r.json(); } catch (e) {}
  if (r.status === 401 && path !== '/api/login') { ST = null; renderLogin(); throw new Error(j.error || 'Signed out'); }
  if (!r.ok) throw new Error(j.error || 'Error ' + r.status);
  return j;
}
function toast(msg, cls) { const d = document.createElement('div'); d.className = 'toast ' + (cls || ''); d.textContent = msg; $('#toasts').appendChild(d); setTimeout(() => d.remove(), 4500); }
async function act(fn, okMsg) { try { await fn(); if (okMsg) toast(t(okMsg), 'ok'); await load(); return true; } catch (e) { toast(e.message, 'err'); return false; } }

// ---------- data helpers ----------
const P = id => ST.patients.find(p => p.root === id);
const recs = (type, pid) => ST.records.filter(r => r.type === type && (!pid || r.patient_id === pid));
const byAt = (f = 'at') => (a, b) => String(b.data[f]).localeCompare(String(a.data[f]));
const active = () => ST.patients.filter(p => p.data.status !== 'Discharged');
const latestVital = pid => recs('vital', pid).sort(byAt())[0];
const alertsFor = v => !v ? [] : ST.schema.alerts.filter(a => v.data[a.k] != null && (a.op === '<' ? v.data[a.k] < a.v : v.data[a.k] > a.v)).map(a => a.label);
const OPEN = ['Pending', 'In progress'];
const taskStatus = r => OPEN.includes(r.data.status) && Date.parse(r.data.due) < Date.now() ? 'Overdue' : r.data.status;
const openTasks = pid => recs('task', pid).filter(r => OPEN.includes(r.data.status));
const PENDL = ['Requested', 'Collected', 'Pending', 'Follow-up required'];
const pendingInv = () => recs('lab').concat(recs('imaging')).filter(r => PENDL.includes(r.data.status) && P(r.patient_id) && P(r.patient_id).data.status !== 'Discharged');
const bedMap = () => { const m = {}; active().forEach(p => { if (p.data.bed) m[p.data.bed] = p; }); return m; };

async function load() {
  const d = await api('GET', '/api/bootstrap'); const first = !ST; ST = d; if (first) connectSSE();
  if (!document.querySelector('#modal').hidden) { stale = true; return; }
  const ae = document.activeElement;
  if (ae && ['INPUT', 'TEXTAREA', 'SELECT'].includes(ae.tagName) && $('#main') && $('#main').contains(ae)) { stale = true; renderBanner(); renderTop(); return; }
  stale = false; render();
}
function connectSSE() {
  const es = new EventSource('/api/events'); let tm;
  es.onmessage = e => { const m = JSON.parse(e.data); if (m.t === 'notify') toast(m.text); clearTimeout(tm); tm = setTimeout(() => load().catch(() => {}), 400); };
}
function renderBanner() { const b = $('#stale'); if (b) b.hidden = !stale; }

// ---------- shell ----------
function setPrefs() { document.documentElement.lang = lang; document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr'; document.documentElement.dataset.theme = theme; }
function renderLogin(err) {
  setPrefs(); $('#app').innerHTML = `<div class="login card"><div class="brand" style="color:var(--navy)">MED<b>FLOW</b></div><p class="muted">Internal Medicine handover and ward management</p>
  <form id="lf"><label class="f"><span>${t('Username')}</span><input name="u" autocomplete="username" required autofocus></label><label class="f"><span>${t('Password')}</span><input name="p" type="password" autocomplete="current-password" required></label>
  <button class="btn pri" style="width:100%">${t('Sign in')}</button><p class="muted small" id="lerr" style="color:var(--crit)">${esc(err || '')}</p>
  <div class="row small"><a href="#" data-act="lang">${lang === 'ar' ? 'English' : 'العربية'}</a></div></form></div>`;
  $('#lf').onsubmit = async e => { e.preventDefault(); const f = new FormData(e.target); try { await api('POST', '/api/login', { username: f.get('u'), password: f.get('p') }); await load(); } catch (x) { $('#lerr').textContent = x.message; } };
}
const NAV = [['#/', 'Dashboard', '▦'], ['#/patients', 'Patients', '☰'], ['#/beds', 'Beds', '▣'], ['#/tasks', 'Tasks', '✔'], ['#/handover', 'Handover', '⇄'], ['#/reports', 'Reports', '⎙']];
function route() { const h = location.hash.slice(1) || '/'; return h.split('/').filter(Boolean); }
function render() {
  setPrefs(); const r = route(); const nav = NAV.concat(can('users') || can('audit') ? [['#/admin', 'Admin', '⚙']] : []);
  const cur = '#/' + (r[0] || '');
  $('#app').innerHTML = `<div class="shell"><nav class="side"><div class="brand">MED<b>FLOW</b></div>${nav.map(n => `<a href="${n[0]}" class="${cur === n[0] ? 'on' : ''}"><span>${n[2]}</span>${t(n[1])}</a>`).join('')}</nav>
  <div class="main"><div class="top" id="top"></div><div id="stale" class="banner warn noprint" hidden style="margin:8px 18px 0;cursor:pointer" data-act="refresh">${t('Updates available. Click to refresh.')}</div><div class="page" id="main"></div></div></div>`;
  renderTop(); const m = $('#main');
  try { ({ '': vDash, patients: vPatients, beds: vBeds, tasks: vTasks, handover: vHandover, reports: vReports, admin: vAdmin, patient: vPatient, report: vReport })[r[0] || ''](m, r); } catch (e) { m.innerHTML = '<div class="banner crit">' + esc(e.message) + '</div>'; console.error(e); }
  renderBanner();
}
function renderTop() {
  const un = ST.notifications.filter(n => !n.read).length;
  $('#top').innerHTML = `<div class="search"><input id="gs" placeholder="${t('Search patient, ID or bed')}" autocomplete="off" value="${esc(searchQ)}"><div class="sres" id="sres" hidden></div></div><div class="grow"></div>
  <button class="btn sm" data-act="lang">${lang === 'ar' ? 'EN' : 'ع'}</button><button class="btn sm" data-act="theme" title="${t('Dark mode')}">◐</button>
  <button class="btn sm bell" data-act="notifs">🔔${un ? `<span class="dot">${un}</span>` : ''}</button>
  <button class="btn sm" data-act="menu">${esc(ST.me.name)} · ${t(ST.schema.roles[ST.me.role].label)}</button>`;
  const gs = $('#gs'); gs.oninput = () => { searchQ = gs.value; const q = gs.value.toLowerCase().trim(), box = $('#sres'); if (!q) return box.hidden = true;
    const res = ST.patients.filter(p => [p.data.name, p.data.mrn, p.data.bed].join(' ').toLowerCase().includes(q)).slice(0, 8);
    box.hidden = false; box.innerHTML = res.length ? res.map(p => `<a href="#/patient/${p.root}" data-act="clr">${esc(p.data.name)} <span class="muted small">${esc(p.data.mrn)} · ${esc(p.data.bed || '—')} · ${p.data.age}${p.data.sex}</span></a>`).join('') : `<div class="muted" style="padding:10px">${t('None')}</div>`; };
}
// ---------- generic form modal ----------
function modal(html) { const m = $('#modal'); m.innerHTML = `<div class="mbox">${html}</div>`; m.hidden = false; m.onclick = e => { if (e.target === m) closeModal(); }; }
function closeModal() { $('#modal').hidden = true; $('#modal').innerHTML = ''; if (stale) load().catch(() => {}); }
function fieldHtml(f, v) {
  const id = 'f_' + f.k, req = f.req ? ' required' : '', l = `<span>${L(f.k)}${f.req ? ' *' : ''}${f.t === 'num' && f.min !== undefined ? ` <small>(${f.min}–${f.max})</small>` : ''}</span>`;
  if (f.t === 'area') return `<label class="f wide">${l}<textarea name="${f.k}" maxlength="${f.max}">${esc(v)}</textarea></label>`;
  if (f.t === 'bool') return `<label class="f"><input type="checkbox" name="${f.k}" ${v ? 'checked' : ''}> ${L(f.k)}</label>`;
  if (f.t === 'enum') return `<label class="f">${l}<select name="${f.k}"${req}>${f.req ? '' : '<option value=""></option>'}${f.opts.map(o => `<option value="${esc(o)}" ${o === v ? 'selected' : ''}>${esc(t(o))}</option>`).join('')}</select></label>`;
  if (f.t === 'user') return `<label class="f">${l}<select name="${f.k}"><option value=""></option>${ST.users.filter(u => u.role !== 'admin' && u.active).map(u => `<option value="${u.id}" ${u.id === v ? 'selected' : ''}>${esc(u.name)}</option>`).join('')}</select></label>`;
  if (f.t === 'datetime') return `<label class="f">${l}<input type="datetime-local" name="${f.k}" value="${v ? toLocalInput(v) : ''}"${req}></label>`;
  if (f.t === 'date') return `<label class="f">${l}<input type="date" name="${f.k}" value="${esc(v ? String(v).slice(0, 10) : '')}"${req}></label>`;
  if (f.t === 'num') return `<label class="f">${l}<input type="number" step="any" name="${f.k}" value="${esc(v)}"${req} ${f.min !== undefined ? `min="${f.min}" max="${f.max}"` : ''}></label>`;
  return `<label class="f">${l}<input name="${f.k}" value="${esc(v)}" maxlength="${f.max || 200}"${req}></label>`;
}
function collect(form, fields) {
  const out = {}; for (const f of fields) { const el = form.elements[f.k]; if (!el) continue;
    if (f.t === 'bool') out[f.k] = el.checked; else if (el.value !== '') out[f.k] = f.t === 'datetime' ? new Date(el.value).toISOString() : el.value; else out[f.k] = ''; }
  return out;
}
// opts: title, fields[], values{}, onSave(data)->Promise, extra html, submit label
function formModal(o) {
  modal(`<h2>${esc(o.title)}</h2><form id="mf">${o.pre || ''}<div class="fg">${o.fields.map(f => fieldHtml(f, (o.values || {})[f.k])).join('')}</div>${o.extra || ''}<div class="row" style="justify-content:flex-end;margin-top:8px"><button type="button" class="btn" data-act="closem">${t('Cancel')}</button><button class="btn pri">${t(o.submit || 'Save')}</button></div></form>`);
  const form = $('#mf'); if (o.init) o.init(form);
  form.onsubmit = async e => { e.preventDefault(); const btn = form.querySelector('.pri'); btn.disabled = true; try { await o.onSave(collect(form, o.fields), form); closeModal(); toast(t('Saved'), 'ok'); await load(); } catch (x) { toast(x.message, 'err'); btn.disabled = false; } };
}
const F = (type) => ST.schema.types[type].fields, FP = (keys) => ST.schema.patient.fields.filter(f => keys.includes(f.k));
function recForm(type, pid, rec, title, defaults, extra) {
  const vals = rec ? rec.data : Object.assign({ at: new Date().toISOString(), date: new Date().toISOString() }, defaults || {});
  let fields = F(type).slice(); if (type === 'note' && rec) fields = fields.filter(f => true);
  formModal(Object.assign({ title, fields, values: vals, onSave: d => rec ? api('PUT', '/api/records/' + rec.root, { version: rec.v, data: d }) : api('POST', '/api/records', { type, patient_id: pid, data: d }) }, extra || {}));
}

// ---------- dashboard ----------
function sevBadge(s) { return `<span class="badge ${SEVCLS[s] || ''}">${t(s)}</span>`; }
function vitStrip(v) { if (!v) return `<div class="vit muted">${t('None')}</div>`; const d = v.data; return `<div class="vit" title="${fmt(d.at)}">${[['BP', d.sbp != null ? d.sbp + '/' + (d.dbp ?? '?') : null], ['HR', d.hr], ['RR', d.rr], ['T', d.temp], ['SpO2', d.spo2 != null ? d.spo2 + '%' : null], ['GCS', d.gcs]].filter(x => x[1] != null).map(x => `<span>${x[0]} ${esc(x[1])}</span>`).join('')}</div>`; }
function patientCard(p) {
  const d = p.data, v = latestVital(p.root), al = alertsFor(v);
  if (d.allergies && !/^(none|nkda|no known)/i.test(d.allergies)) al.push('Allergy: ' + d.allergies);
  return `<div class="card pc sev-${d.severity}" data-go="#/patient/${p.root}"><div class="row sp"><h2>${esc(d.name)}</h2>${sevBadge(d.severity)}</div>
  <div class="muted small">${esc(d.mrn)} · ${d.age}${d.sex} · ${t('Bed')} ${esc(d.bed || '—')}</div><div style="margin:6px 0">${esc(d.dx_working || d.dx_admission)}</div>${vitStrip(v)}
  <div>${al.map(a => `<span class="alert">⚠ ${esc(a)}</span>`).join('')}</div><div class="muted small">${esc(userN(d.doctor_id))}${d.status !== 'Admitted' ? ' · ' + t(d.status) : ''}</div></div>`;
}
function vDash(m) {
  const a = active(), beds = bedMap(), tasks = recs('task').filter(r => OPEN.includes(r.data.status) && P(r.patient_id) && P(r.patient_id).data.status !== 'Discharged');
  const over = tasks.filter(r => taskStatus(r) === 'Overdue'), pend = pendingInv();
  const st = [['Total admitted', a.length, '', '#/patients'], ['Occupied beds', Object.keys(beds).length, '', '#/beds'], ['Available beds', ST.beds.length - Object.keys(beds).length, 'ok', '#/beds'], ['Critical patients', a.filter(p => p.data.severity === 'Critical').length, 'crit', '#/patients?sev=Critical'], ['Unstable', a.filter(p => p.data.severity === 'Unstable').length, 'warn', '#/patients?sev=Unstable'],
    ['Pending investigations', pend.length, 'warn', '#/reports'], ['Pending tasks', tasks.length, '', '#/tasks'], ['Overdue tasks', over.length, 'crit', '#/tasks?f=overdue'], ['Awaiting discharge', a.filter(p => p.data.status === 'Awaiting discharge').length, 'ok', '#/patients?st=Awaiting discharge']];
  const crit = a.filter(p => ['Critical', 'Unstable'].includes(p.data.severity) || alertsFor(latestVital(p.root)).length);
  const ev = recs('event').sort(byAt()).slice(0, 10);
  m.innerHTML = `<div class="row sp"><h1>${t('Dashboard')}</h1>${can('admit') ? `<button class="btn teal" data-act="admit">+ ${t('Admit patient')}</button>` : ''}</div>
  <div class="grid g-stats">${st.map(s => `<div class="card stat ${s[2]}" data-go="${s[3]}"><div class="n">${s[1]}</div><div class="l">${t(s[0])}</div></div>`).join('')}</div>
  <h2 style="margin-top:18px">${t('Critical patients')}</h2><div class="grid g-cards">${crit.map(patientCard).join('') || `<div class="muted">${t('None')}</div>`}</div>
  <div class="grid g-2" style="margin-top:18px"><div class="card"><h2>${t('Pending work')}</h2><div class="tw"><table>${over.concat(tasks.filter(x => !over.includes(x))).sort((x, y) => x.data.due.localeCompare(y.data.due)).slice(0, 8).map(r => `<tr data-go="#/patient/${r.patient_id}/tasks" style="cursor:pointer"><td>${esc(r.data.text)}<div class="muted small">${esc(P(r.patient_id).data.name)} · ${esc(userN(r.data.assigned_to) || t('Unassigned'))}</div></td><td>${taskStatus(r) === 'Overdue' ? '<span class="badge b-crit">' + t('Overdue') + '</span> ' : ''}${fmt(r.data.due)}</td></tr>`).join('') || `<tr><td class="muted">${t('None')}</td></tr>`}</table></div>
  <h3>${t('Pending investigations')}</h3><div class="tw"><table>${pend.slice(0, 6).map(r => `<tr data-go="#/patient/${r.patient_id}/${r.type === 'lab' ? 'labs' : 'imaging'}" style="cursor:pointer"><td>${esc(r.data.test || r.data.study)}<div class="muted small">${esc(P(r.patient_id).data.name)}</div></td><td><span class="badge b-warn">${t(r.data.status)}</span></td></tr>`).join('') || `<tr><td class="muted">${t('None')}</td></tr>`}</table></div></div>
  <div class="card"><h2>${t('Recent activity')}</h2>${ev.map(e => `<div class="nf"><b>${esc(P(e.patient_id) ? P(e.patient_id).data.name : '')}</b> · ${esc(e.data.text)}<div class="muted small">${fmt(e.data.at)}</div></div>`).join('') || t('None')}</div></div>
  <h2 style="margin-top:18px">${t('Patient overview')}</h2><div class="grid g-cards">${a.map(patientCard).join('')}</div>`;
}
// ---------- patients & beds ----------
function admitForm(bed) {
  const keys = ['name', 'mrn', 'age', 'sex', 'bed', 'dx_admission', 'dx_working', 'comorbid', 'allergies', 'severity', 'doctor_id', 'condition'];
  const fields = FP(keys).map(f => f.k === 'bed' ? Object.assign({}, f, { t: 'enum', opts: ST.beds.filter(b => !bedMap()[b]) }) : f);
  formModal({ title: t('Admit patient'), fields, values: { bed: bed || '', doctor_id: ST.me.id, severity: 'Stable', sex: 'M' }, onSave: d => api('POST', '/api/patients', d).then(r => { location.hash = '#/patient/' + r.id; }) });
}
function vPatients(m) {
  const qs = new URLSearchParams(location.hash.split('?')[1] || ''); const sev = qs.get('sev') || '', st = qs.get('st') || '', mine = qs.get('mine') === '1', q = (qs.get('q') || '').toLowerCase();
  let list = ST.patients.filter(p => (st ? p.data.status === st : (qs.get('all') ? true : p.data.status !== 'Discharged')) && (!sev || p.data.severity === sev) && (!mine || p.data.doctor_id === ST.me.id) && (!q || [p.data.name, p.data.mrn, p.data.bed].join(' ').toLowerCase().includes(q)));
  list.sort((a, b) => ['Critical', 'Unstable', 'Watch', 'Stable'].indexOf(a.data.severity) - ['Critical', 'Unstable', 'Watch', 'Stable'].indexOf(b.data.severity));
  m.innerHTML = `<div class="row sp"><h1>${t('Patients')}</h1>${can('admit') ? `<button class="btn teal" data-act="admit">+ ${t('Admit patient')}</button>` : ''}</div>
  <div class="row" style="margin-bottom:10px"><a class="btn sm" href="#/patients">${t('All')}</a><a class="btn sm" href="#/patients?mine=1">${t('Mine')}</a>${['Critical', 'Unstable', 'Watch', 'Stable'].map(s => `<a class="btn sm" href="#/patients?sev=${s}">${t(s)}</a>`).join('')}<a class="btn sm" href="#/patients?st=Discharged">${t('Discharged')}</a></div>
  <div class="card tw"><table><tr><th>${t('Name')}</th><th>${t('Hospital / Insurance ID')}</th><th>${t('Age')}/${t('Sex')}</th><th>${t('Bed')}</th><th>${t('Working diagnosis')}</th><th>${t('Responsible doctor')}</th><th>${t('Illness severity')}</th><th>${t('Status')}</th></tr>
  ${list.map(p => `<tr data-go="#/patient/${p.root}" style="cursor:pointer"><td><b>${esc(p.data.name)}</b></td><td>${esc(p.data.mrn)}</td><td>${p.data.age}${p.data.sex}</td><td>${esc(p.data.bed || '—')}</td><td>${esc(p.data.dx_working || p.data.dx_admission)}</td><td>${esc(userN(p.data.doctor_id))}</td><td>${sevBadge(p.data.severity)}</td><td>${t(p.data.status)}</td></tr>`).join('') || `<tr><td colspan="8" class="muted">${t('None')}</td></tr>`}</table></div>`;
}
function vBeds(m) {
  const bm = bedMap();
  m.innerHTML = `<h1>${t('Beds')}</h1><p class="muted">${Object.keys(bm).length} / ${ST.beds.length} ${t('Occupied beds')}</p><div class="grid" style="grid-template-columns:repeat(auto-fill,minmax(160px,1fr))">${ST.beds.map(b => { const p = bm[b]; return p ? `<div class="bed occ sev${p.data.severity}" data-go="#/patient/${p.root}"><b>${b}</b> ${sevBadge(p.data.severity)}<div>${esc(p.data.name)}</div><div class="muted small">${p.data.age}${p.data.sex} · ${esc(p.data.dx_admission)}</div></div>` : `<div class="bed" ${can('admit') ? `data-act="admitbed" data-a="${b}"` : ''}><b>${b}</b><div class="muted small">${t('Available beds')}</div></div>`; }).join('')}</div>`;
}
// ---------- patient profile ----------
const TABS = [['overview', 'Overview'], ['vitals', 'Vitals'], ['labs', 'Labs'], ['imaging', 'Imaging'], ['meds', 'Medications'], ['tasks', 'Tasks'], ['notes', 'Notes'], ['timeline', 'Timeline']];
let viewed = '';
function vPatient(m, r) {
  const p = P(r[1]); if (!p) { m.innerHTML = '<div class="banner crit">Patient not found</div>'; return; }
  if (viewed !== p.root) { viewed = p.root; api('POST', `/api/patients/${p.root}/view`, {}).catch(() => {}); }
  const tab = r[2] || 'overview', d = p.data, v = latestVital(p.root), al = alertsFor(v), ro = d.status === 'Discharged' || !can('write');
  const body = { overview: tOverview, vitals: tVitals, labs: tLabs, imaging: tImaging, meds: tMeds, tasks: tTasks, notes: tNotes, timeline: tTimeline }[tab];
  m.innerHTML = `<div class="card"><div class="row sp"><div><h1>${esc(d.name)} ${sevBadge(d.severity)} ${d.status !== 'Admitted' ? `<span class="badge b-teal">${t(d.status)}</span>` : ''}</h1><div class="muted">${esc(d.mrn)} · ${d.age}${d.sex} · ${t('Bed')} ${esc(d.bed || '—')} · ${esc(userN(d.doctor_id))}</div><div>${esc(d.dx_working || d.dx_admission)}</div></div>
  <div class="row noprint">${can('write') && d.status !== 'Discharged' ? `<button class="btn sm" data-act="editpt" data-a="${p.root}">${t('Edit')}</button>` : ''}${can('write') && d.status === 'Admitted' ? `<button class="btn sm" data-act="status" data-a="${p.root}|Awaiting discharge">${t('Mark awaiting discharge')}</button>` : ''}${can('write') && d.status === 'Awaiting discharge' ? `<button class="btn sm" data-act="status" data-a="${p.root}|Admitted">${t('Admitted')}</button>` : ''}${can('discharge') && d.status !== 'Discharged' ? `<button class="btn sm danger" data-act="status" data-a="${p.root}|Discharged">${t('Discharge patient')}</button>` : ''}<a class="btn sm" href="#/report/summary/${p.root}">${t('Print')}</a></div></div>
  ${d.allergies && !/^(none|nkda|no known)/i.test(d.allergies) ? `<div class="banner crit" style="margin:10px 0 0">⚠ ${t('Allergies')}: ${esc(d.allergies)}</div>` : ''}${al.length ? `<div style="margin-top:8px">${al.map(a => `<span class="alert">⚠ ${esc(a)}</span>`).join('')} <span class="muted small">${t('Latest vitals alerts are display flags, not a diagnosis.')}</span></div>` : ''}</div>
  <div class="tabs">${TABS.map(x => `<a href="#/patient/${p.root}/${x[0]}" class="${x[0] === tab ? 'on' : ''}">${t(x[1])}</a>`).join('')}</div><div id="tab"></div>`;
  body($('#tab'), p, ro);
}
function tOverview(m, p, ro) {
  const d = p.data, sec = (title, keys) => `<div class="card"><div class="row sp"><h2>${t(title)}</h2>${ro ? '' : `<button class="btn sm" data-act="editsec" data-a="${p.root}|${keys.join(',')}">${t('Edit')}</button>`}</div>${keys.map(k => `<div style="margin-bottom:8px"><div class="muted small">${L(k)}</div><div>${esc(d[k] || '—').replace(/\n/g, '<br>')}</div></div>`).join('')}</div>`;
  m.innerHTML = `<div class="grid g-2">${sec('Clinical Overview', ['dx_admission', 'dx_working', 'comorbid', 'history', 'surgical', 'drug_hx', 'allergies', 'condition', 'severity'])}${sec('Clinical Examination', ['exam_general', 'exam_cvs', 'exam_resp', 'exam_abd', 'exam_neuro', 'exam_limbs', 'exam_other'])}${sec('Current Management', ['mx_fluids', 'mx_oxygen', 'mx_procedures', 'mx_nutrition', 'mx_support'])}${sec('Discharge summary draft', ['dc_summary', 'dc_followup'])}</div>
  <div class="card" style="margin-top:12px"><div class="row sp"><h2>${t('History')}</h2><button class="btn sm" data-act="hist" data-a="${p.root}">${t('Version')} ${p.v}</button></div><div class="muted small">Every edit keeps the previous version. Admitted ${fmt(d.admitted_at)}.</div></div>`;
}
function chart(pts, o = {}) { // pts: [{t,v,flag}] sorted ascending
  if (!pts.length) return ''; const W = 300, H = 110, pad = 22; const vs = pts.map(p => p.v).concat(o.lo != null ? [o.lo] : [], o.hi != null ? [o.hi] : []);
  let mn = Math.min(...vs), mx = Math.max(...vs); if (mn === mx) { mn -= 1; mx += 1; } const sp = (mx - mn) * .1, nonneg = mn >= 0; mn -= sp; mx += sp; if (nonneg && mn < 0) mn = 0;
  const t0 = pts[0].t, t1 = pts[pts.length - 1].t, X = x => pad + (t1 === t0 ? (W - 2 * pad) / 2 : (x - t0) / (t1 - t0) * (W - 2 * pad)), Y = y => H - pad - (y - mn) / (mx - mn) * (H - 2 * pad);
  const band = o.lo != null && o.hi != null ? `<rect x="${pad}" y="${Y(o.hi)}" width="${W - 2 * pad}" height="${Math.max(0, Y(o.lo) - Y(o.hi))}" fill="var(--ok-bg)"/>` : '';
  return `<svg viewBox="0 0 ${W} ${H}">${band}<polyline fill="none" stroke="var(--teal)" stroke-width="2" points="${pts.map(p => X(p.t) + ',' + Y(p.v)).join(' ')}"/>${pts.map(p => `<circle cx="${X(p.t)}" cy="${Y(p.v)}" r="3.5" fill="${p.flag === 'high' || p.flag === 'low' ? 'var(--crit)' : 'var(--teal)'}"><title>${esc(p.v)} · ${fmt(p.t)}</title></circle>`).join('')}<text x="2" y="12" font-size="10" fill="var(--muted)">${+mx.toFixed(1)}</text><text x="2" y="${H - 6}" font-size="10" fill="var(--muted)">${+mn.toFixed(1)}</text><text x="${W - 2}" y="${H - 6}" font-size="10" text-anchor="end" fill="var(--muted)">${fmt(t1)}</text></svg>`;
}
function tVitals(m, p, ro) {
  const vs = recs('vital', p.root).sort(byAt()), asc = vs.slice().reverse();
  const defs = [['hr', 'Heart rate (/min)', 60, 100], ['sbp', 'Systolic BP (mmHg)', 90, 140], ['rr', 'Resp. rate (/min)', 12, 20], ['temp', 'Temp (°C)', 36.1, 37.8], ['spo2', 'SpO2 (%)', 94, 100], ['glucose', 'Glucose (mg/dL)', 70, 180]];
  m.innerHTML = `<div class="row sp"><h2>${t('Vitals')}</h2>${ro ? '' : `<button class="btn teal" data-act="addvital" data-a="${p.root}">+ ${t('Add vitals')}</button>`}</div>
  <div class="grid g-2">${defs.map(([k, n, lo, hi]) => { const pts = asc.filter(x => x.data[k] != null).map(x => ({ t: Date.parse(x.data.at), v: x.data[k], flag: x.data[k] < lo ? 'low' : x.data[k] > hi ? 'high' : '' })); return `<div class="ch"><div class="small muted">${t(n)}</div>${pts.length ? chart(pts, { lo, hi }) : `<div class="muted small">${t('None')}</div>`}</div>`; }).join('')}</div>
  <div class="card tw" style="margin-top:12px"><table><tr><th>${t('Date / time')}</th><th>BP</th><th>HR</th><th>RR</th><th>T</th><th>SpO2</th><th>Glu</th><th>GCS</th><th>O2</th></tr>${vs.map(x => { const d = x.data, al = alertsFor(x); return `<tr><td>${fmt(d.at)}</td><td>${d.sbp != null ? d.sbp + '/' + (d.dbp ?? '?') : '—'}</td><td>${d.hr ?? '—'}</td><td>${d.rr ?? '—'}</td><td>${d.temp ?? '—'}</td><td>${d.spo2 ?? '—'}</td><td>${d.glucose ?? '—'}</td><td>${d.gcs ?? '—'}</td><td>${esc((d.o2_device || '') + ' ' + (d.o2_flow || ''))}${al.map(a => `<div class="alert">${esc(a)}</div>`).join('')}</td></tr>`; }).join('')}</table></div>`;
}
const CAT = [['CBC', 'Hemoglobin', 'g/dL', 12, 17.5], ['CBC', 'WBC', 'x10^9/L', 4, 11], ['CBC', 'ANC', 'x10^9/L', 1.5, 8], ['CBC', 'Platelets', 'x10^9/L', 150, 400], ['Kidney function', 'Creatinine', 'mg/dL', 0.6, 1.2], ['Kidney function', 'Urea', 'mg/dL', 15, 45], ['Liver function', 'Bilirubin (total)', 'mg/dL', 0.1, 1.2], ['Liver function', 'ALT', 'U/L', 7, 55], ['Liver function', 'AST', 'U/L', 8, 48], ['Liver function', 'Albumin', 'g/dL', 3.5, 5], ['Electrolytes', 'Sodium', 'mmol/L', 135, 145], ['Electrolytes', 'Potassium', 'mmol/L', 3.5, 5.1], ['Electrolytes', 'Calcium', 'mg/dL', 8.5, 10.5], ['ABG / VBG', 'pH', '', 7.35, 7.45], ['ABG / VBG', 'PaCO2', 'mmHg', 35, 45], ['ABG / VBG', 'PaO2', 'mmHg', 80, 100], ['ABG / VBG', 'HCO3', 'mmol/L', 22, 26], ['ABG / VBG', 'Lactate', 'mmol/L', 0.5, 2], ['Coagulation', 'INR', '', 0.8, 1.2], ['Coagulation', 'aPTT', 'sec', 25, 35], ['Inflammatory markers', 'CRP', 'mg/L', 0, 5], ['Inflammatory markers', 'ESR', 'mm/h', 0, 20], ['Inflammatory markers', 'Procalcitonin', 'ng/mL', 0, 0.5], ['Cardiac markers', 'Troponin', 'ng/L', 0, 14], ['Cardiac markers', 'BNP', 'pg/mL', 0, 100], ['Glucose / HbA1c', 'HbA1c', '%', 4, 5.6], ['Glucose / HbA1c', 'Random glucose', 'mg/dL', 70, 140], ['Urine analysis', 'Urine analysis', '', '', ''], ['Cultures', 'Blood culture', '', '', '']];
const flagCell = d => { const f = d.flag; return f === 'none' ? `<span class="badge">${t('No result')}</span>` : f === 'high' ? `<span class="badge b-crit">↑ ${t('High')}</span>` : f === 'low' ? `<span class="badge b-warn">↓ ${t('Low')}</span>` : f === 'normal' ? `<span class="badge b-ok">${t('Normal')}</span>` : ''; };
function tLabs(m, p, ro) {
  const ls = recs('lab', p.root).sort(byAt()), by = {};
  ls.slice().reverse().forEach(l => { const n = Number(l.data.result); if (l.data.result !== undefined && l.data.result !== '' && Number.isFinite(n)) (by[l.data.test] = by[l.data.test] || []).push(l); });
  const order = ['Creatinine', 'Hemoglobin', 'WBC', 'ANC', 'Platelets', 'Sodium', 'Potassium', 'CRP', 'Bilirubin (total)'];
  const names = Object.keys(by).filter(n => by[n].length >= 2).sort((a, b) => (order.indexOf(a) < 0 ? 99 : order.indexOf(a)) - (order.indexOf(b) < 0 ? 99 : order.indexOf(b)));
  m.innerHTML = `<div class="row sp"><h2>${t('Labs')}</h2>${ro ? '' : `<button class="btn teal" data-act="addlab" data-a="${p.root}">+ ${t('Add investigation')}</button>`}</div>
  <h3>${t('Lab trends')}</h3><div class="grid g-cards">${names.map(n => { const a = by[n], last = a[a.length - 1].data, prev = a[a.length - 2].data, ch = (Number(last.result) - Number(prev.result)) / Math.abs(Number(prev.result) || 1) * 100;
    return `<div class="ch"><div class="row sp"><b>${esc(n)}</b>${Math.abs(ch) >= 25 ? `<span class="badge ${ch > 0 ? 'b-crit' : 'b-warn'}">${ch > 0 ? '↑' : '↓'} ${Math.abs(ch).toFixed(0)}%</span>` : ''}</div>${chart(a.map(l => ({ t: Date.parse(l.data.at), v: Number(l.data.result), flag: l.data.flag })), { lo: last.ref_low, hi: last.ref_high })}<div class="small muted">${a.map(l => l.data.result).join(' → ')} ${esc(last.unit || '')}</div></div>`; }).join('') || `<div class="muted">${t('None')}</div>`}</div>
  <div class="card tw" style="margin-top:12px"><table><tr><th>${t('Date / time')}</th><th>${t('Category')}</th><th>${t('Test')}</th><th>${t('Result')}</th><th>${t('Reference range')}</th><th></th><th>${t('Status')}</th><th></th></tr>${ls.map(l => { const d = l.data; return `<tr class="${d.flag === 'high' ? 'hi' : d.flag === 'low' ? 'lo' : ''}"><td>${fmt(d.at)}</td><td>${esc(d.category)}</td><td>${esc(d.test)}${d.interpretation ? `<div class="muted small">${esc(d.interpretation)}</div>` : ''}</td><td><b>${esc(d.result ?? '—')}</b> ${esc(d.unit || '')}</td><td>${d.ref_low ?? ''}${d.ref_low != null || d.ref_high != null ? '–' : ''}${d.ref_high ?? ''}</td><td>${flagCell(d)}</td><td>${t(d.status)}<div class="muted small">${esc(userN(d.requested_by))}</div></td><td>${ro ? '' : `<button class="btn sm" data-act="editrec" data-a="${l.root}">${t('Edit')}</button>`}</td></tr>`; }).join('')}</table></div>`;
}
function labDefaults(f) { return f; }
function tImaging(m, p, ro) {
  const is = recs('imaging', p.root).sort(byAt());
  m.innerHTML = `<div class="row sp"><h2>${t('Imaging')}</h2>${ro ? '' : `<button class="btn teal" data-act="addimg" data-a="${p.root}">+ ${t('Add investigation')}</button>`}</div>${is.map(x => `<div class="card" style="margin-bottom:10px"><div class="row sp"><b>${esc(x.data.modality)} · ${esc(x.data.study)}</b><span class="badge ${PENDL.includes(x.data.status) ? 'b-warn' : 'b-ok'}">${t(x.data.status)}</span></div><div class="muted small">${fmt(x.data.at)} · ${esc(userN(x.data.requested_by))}</div><div style="margin:6px 0">${esc(x.data.report || '—')}</div>
  ${x.data.attachment ? `<a href="/api/files/${x.data.attachment.id}" target="_blank">📎 ${esc(x.data.attachment.name)}</a>` : ''} ${ro ? '' : `<button class="btn sm" data-act="editrec" data-a="${x.root}">${t('Edit')}</button> <label class="btn sm">${t('Attach file')}<input type="file" accept="application/pdf,image/png,image/jpeg" hidden data-upload="${x.root}"></label>`}</div>`).join('') || `<div class="muted">${t('None')}</div>`}`;
}
function tMeds(m, p, ro) {
  const ms = recs('med', p.root).sort((a, b) => (a.data.status === 'Stopped') - (b.data.status === 'Stopped') || b.data.start.localeCompare(a.data.start)), al = (p.data.allergies || '').toLowerCase();
  m.innerHTML = `<div class="row sp"><h2>${t('Medications')}</h2>${ro ? '' : `<button class="btn teal" data-act="addmed" data-a="${p.root}">+ ${t('Add medication')}</button>`}</div><p class="muted small">Documentation and tracking only. This app does not suggest or calculate doses.</p>
  <div class="card tw"><table><tr><th>${t('Generic name')}</th><th>${t('Dose')}</th><th>${t('Route')}</th><th>${t('Frequency')}</th><th>${t('Start date')}</th><th>${t('Indication')}</th><th>${t('Status')}</th><th></th></tr>${ms.map(x => { const d = x.data, hit = al.length > 3 && d.generic.length > 3 && al.includes(d.generic.split(/[ \/]/)[0].toLowerCase());
    return `<tr style="${d.status === 'Stopped' ? 'opacity:.55' : ''}"><td><b>${esc(d.generic)}</b> ${d.brand ? `<span class="muted small">(${esc(d.brand)})</span>` : ''}<div>${d.antibiotic ? '<span class="badge b-teal">Antibiotic</span> ' : ''}${d.high_risk ? '<span class="badge b-crit">High-risk</span> ' : ''}${hit ? `<span class="badge b-crit">⚠ ${t('Possible allergy match, verify')}</span>` : ''}</div></td><td>${esc(d.dose)}</td><td>${esc(d.route)}</td><td>${esc(d.frequency)}</td><td>${fmtD(d.start)}${d.duration ? ' · ' + esc(d.duration) : ''}</td><td>${esc(d.indication || '')}<div class="muted small">${esc(userN(d.prescriber))}${d.change_note ? ' · ' + esc(d.change_note) : ''}</div></td><td><span class="badge ${d.status === 'Needs review' ? 'b-warn' : d.status === 'Active' ? 'b-ok' : ''}">${t(d.status)}</span> ${x.v > 1 ? '<span class="badge b-warn">v' + x.v + '</span>' : ''}</td><td>${ro ? '' : `<button class="btn sm" data-act="editrec" data-a="${x.root}">${t('Edit')}</button> <button class="btn sm" data-act="hist" data-a="${x.root}">${t('History')}</button>`}</td></tr>`; }).join('')}</table></div>`;
}
function taskRow(x, showPt) {
  const d = x.data, st = taskStatus(x), p = P(x.patient_id);
  return `<tr class="${st === 'Overdue' ? 'hi' : ''}"><td>${showPt ? `<a href="#/patient/${x.patient_id}/tasks"><b>${esc(p.data.name)}</b></a><div class="muted small">${esc(p.data.mrn)}</div>` : ''}${esc(d.text)}${d.carried ? `<div class="muted small">↪ carried over ×${d.carried.length}</div>` : ''}${d.completion_notes ? `<div class="muted small">${esc(d.completion_notes)}</div>` : ''}</td>
  <td><span class="badge ${d.priority === 'Critical' ? 'b-crit' : d.priority === 'Urgent' ? 'b-warn' : ''}">${t(d.priority)}</span></td><td>${esc(userN(d.assigned_to)) || `<span class="badge b-warn">${t('Unassigned')}</span>`}</td><td>${fmt(d.due)}<div class="muted small">+ ${fmt(d.created_at)}</div></td>
  <td><span class="badge ${st === 'Overdue' ? 'b-crit' : st === 'Completed' ? 'b-ok' : ''}">${t(st)}</span>${d.completed_by_name ? `<div class="muted small">${esc(d.completed_by_name)} ${fmt(d.completed_at)}</div>` : ''}</td>
  <td>${can('write') && OPEN.includes(d.status) ? `<div class="row">${d.status === 'Pending' ? `<button class="btn sm" data-act="tstart" data-a="${x.root}">${t('Start')}</button>` : ''}<button class="btn sm teal" data-act="tdone" data-a="${x.root}">${t('Complete')}</button><button class="btn sm" data-act="editrec" data-a="${x.root}">${t('Edit')}</button><button class="btn sm danger" data-act="tcancel" data-a="${x.root}">✕</button></div>` : ''}</td></tr>`;
}
const TH = () => `<tr><th>${t('Description')}</th><th>${t('Priority')}</th><th>${t('Assigned doctor')}</th><th>${t('Due')}</th><th>${t('Status')}</th><th></th></tr>`;
function tTasks(m, p, ro) {
  const ts = recs('task', p.root).sort((a, b) => (OPEN.includes(b.data.status) - OPEN.includes(a.data.status)) || a.data.due.localeCompare(b.data.due));
  m.innerHTML = `<div class="row sp"><h2>${t('Tasks')}</h2>${ro ? '' : `<button class="btn teal" data-act="addtask" data-a="${p.root}">+ ${t('Add task')}</button>`}</div><div class="card tw"><table>${TH()}${ts.map(x => taskRow(x, false)).join('') || `<tr><td class="muted">${t('None')}</td></tr>`}</table></div>`;
}
function tNotes(m, p, ro) {
  const ns = recs('note', p.root).sort(byAt('date'));
  m.innerHTML = `<div class="row sp"><h2>${t('Notes')}</h2>${ro ? '' : `<button class="btn teal" data-act="addnote" data-a="${p.root}">+ ${t('New progress note')}</button>`}</div>${ns.map((x, i) => { const d = x.data; return `<div class="card" style="margin-bottom:10px"><div class="row sp"><b>${fmt(d.date)} · ${esc(userN(d.created_by))}</b><span class="badge ${d.state === 'signed' ? 'b-ok' : d.state === 'submitted' ? 'b-teal' : 'b-warn'}">${t(d.state === 'signed' ? 'Signed' : d.state === 'submitted' ? 'Submitted' : 'Draft')}</span></div>
  ${d.addendum_of ? '<div class="muted small">Addendum</div>' : ''}<div class="grid g-2" style="margin-top:8px">${['s', 'o', 'a', 'p'].map(k => `<div><div class="muted small">${L(k)}</div>${esc(d[k] || '—').replace(/\n/g, '<br>')}</div>`).join('')}</div>${d.response ? `<div class="small" style="margin-top:6px"><b>${L('response')}:</b> ${esc(d.response)}</div>` : ''}${d.next_review ? `<div class="small"><b>${L('next_review')}:</b> ${esc(d.next_review)}</div>` : ''}
  ${d.signed_at ? `<div class="muted small">✔ ${esc(d.signed_by_name)} · ${fmt(d.signed_at)}</div>` : ''}<div class="row noprint" style="margin-top:6px">${!ro && d.state === 'draft' && d.created_by === ST.me.id ? `<button class="btn sm" data-act="editrec" data-a="${x.root}">${t('Edit')}</button>` : ''}${!ro && d.state === 'draft' && d.created_by === ST.me.id && !can('sign') ? `<button class="btn sm teal" data-act="nsubmit" data-a="${x.root}">${t('Submit for review')}</button>` : ''}${!ro && can('sign') && d.state !== 'signed' ? `<button class="btn sm teal" data-act="nsign" data-a="${x.root}">${t('Sign')}</button>` : ''}${!ro && d.state === 'signed' ? `<button class="btn sm" data-act="addnote" data-a="${p.root}|${x.root}">${t('Add addendum')}</button>` : ''}<button class="btn sm" data-act="hist" data-a="${x.root}">${t('History')}</button></div></div>`; }).join('') || `<div class="muted">${t('None')}</div>`}`;
}
function tlItems(pid) {
  const items = recs('event', pid).map(e => ({ at: e.data.at, kind: e.data.kind, text: e.data.text, by: e.data.by_name }));
  recs('note', pid).forEach(n => n.data.signed_at && items.push({ at: n.data.signed_at, kind: 'Daily progress note', text: 'Progress note signed by ' + n.data.signed_by_name }));
  recs('imaging', pid).forEach(n => items.push({ at: n.data.at, kind: 'New investigation', text: n.data.modality + ': ' + n.data.study + ' (' + n.data.status + ')' }));
  recs('lab', pid).filter(l => !['high', 'low'].includes(l.data.flag)).forEach(l => items.push({ at: l.data.at, kind: 'New investigation', text: l.data.test + (l.data.result ? ' ' + l.data.result + ' ' + (l.data.unit || '') : ' (' + l.data.status + ')') }));
  return items.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}
function tTimeline(m, p, ro) {
  m.innerHTML = `<div class="row sp"><h2>${t('Timeline')}</h2>${ro ? '' : `<button class="btn teal" data-act="addevent" data-a="${p.root}">+ ${t('Add event')}</button>`}</div><div class="card"><div class="tl">${tlItems(p.root).map(i => `<div class="${esc(i.kind).replace(/ /g, '-')}"><b>${esc(i.kind)}</b> · ${esc(i.text)}<div class="muted small">${fmt(i.at)}${i.by ? ' · ' + esc(i.by) : ''}</div></div>`).join('')}</div></div>`;
}

// ---------- tasks (department-wide) ----------
function vTasks(m) {
  const f = new URLSearchParams(location.hash.split('?')[1] || '').get('f') || 'open';
  let ts = recs('task').filter(x => P(x.patient_id));
  const flt = { open: x => OPEN.includes(x.data.status), mine: x => OPEN.includes(x.data.status) && x.data.assigned_to === ST.me.id, unassigned: x => OPEN.includes(x.data.status) && !x.data.assigned_to, overdue: x => taskStatus(x) === 'Overdue', done: x => ['Completed', 'Cancelled'].includes(x.data.status) }[f];
  ts = ts.filter(flt).sort((a, b) => a.data.due.localeCompare(b.data.due));
  m.innerHTML = `<h1>${t('Tasks')}</h1><div class="row" style="margin-bottom:10px">${[['open', 'Pending tasks'], ['mine', 'Mine'], ['unassigned', 'Unassigned'], ['overdue', 'Overdue'], ['done', 'Completed']].map(([k, n]) => `<a class="btn sm ${f === k ? 'pri' : ''}" href="#/tasks?f=${k}">${t(n)}</a>`).join('')}</div>
  <div class="card tw"><table>${TH()}${ts.map(x => taskRow(x, true)).join('') || `<tr><td class="muted">${t('None')}</td></tr>`}</table></div>`;
}
// ---------- handover (I-PASS) ----------
function vHandover(m, r) {
  if (r[1]) return vHandoverDetail(m, r[1]);
  const hs = ST.handovers.slice().sort((a, b) => b.data.shift_at.localeCompare(a.data.shift_at));
  m.innerHTML = `<div class="row sp"><h1>${t('Handover')} · I-PASS</h1>${can('write') ? `<button class="btn teal" data-act="newho">+ ${t('New handover')}</button>` : ''}</div>
  <div class="card tw"><table><tr><th>${t('Shift')}</th><th>${t('Outgoing doctor')}</th><th>${t('Incoming doctor')}</th><th>${t('Patients')}</th><th>${t('Status')}</th></tr>${hs.map(h => { const d = h.data, ak = d.items.filter(i => i.ack_at).length; return `<tr data-go="#/handover/${h.root}" style="cursor:pointer"><td>${t(d.shift)} · ${fmt(d.shift_at)}</td><td>${esc(userN(d.outgoing_id))}</td><td>${esc(userN(d.incoming_id))}</td><td>${ak}/${d.items.length} ${t('Acknowledged')}</td><td><span class="badge ${d.status === 'completed' ? 'b-ok' : d.status === 'approved' ? 'b-teal' : 'b-warn'}">${d.status === 'draft' ? t('Draft') : d.status === 'approved' ? 'Approved, awaiting acknowledgement' : 'Completed'}</span></td></tr>`; }).join('') || `<tr><td colspan="5" class="muted">${t('None')}</td></tr>`}</table></div>`;
}
function vHandoverDetail(m, id) {
  const h = ST.handovers.find(x => x.root === id); if (!h) { m.innerHTML = '<div class="banner crit">Not found</div>'; return; }
  const d = h.data, out = d.outgoing_id === ST.me.id, inc = d.incoming_id === ST.me.id, edit = out && d.status === 'draft';
  m.innerHTML = `<div class="row sp"><div><a href="#/handover">← ${t('Back')}</a><h1>${t('Handover')} · ${t(d.shift)} · ${fmt(d.shift_at)}</h1><div class="muted">${esc(userN(d.outgoing_id))} → ${esc(userN(d.incoming_id))}</div></div><div class="row"><a class="btn" href="#/report/handover/${h.root}">${t('Print')}</a>
  ${edit ? `<button class="btn" data-act="hrefresh" data-a="${h.root}">${t('Refresh from current data')}</button><button class="btn" data-act="hsave" data-a="${h.root}">${t('Save')}</button><button class="btn pri" data-act="happrove" data-a="${h.root}">${t('Approve handover')}</button>` : ''}</div></div>
  ${d.status === 'draft' ? `<div class="banner warn">${t('Auto-generated draft. A doctor must review and approve it before it counts as an official handover.')}</div>` : `<div class="banner info">${d.status === 'completed' ? 'Completed' : 'Approved'} by ${esc(userN(d.approved_by))} · ${fmt(d.approved_at)}</div>`}
  ${d.items.map(it => { const pt = P(it.patient_id), tk = it.action_list.map(a => { const cur = ST.records.find(r => r.root === a.id); const s = cur ? cur.data.status : 'Pending'; return `<li>${esc(a.text)} <span class="muted small">${fmt(a.due)} · ${t(a.priority)}${a.unassigned ? ' · ' + t('Unassigned') : ''}${OPEN.includes(s) ? '' : ' · ' + t(s)}</span></li>`; }).join('');
    const ro = edit ? '' : 'readonly disabled';
    return `<div class="card ihp" data-pid="${it.patient_id}"><div class="row sp"><h2><a href="#/patient/${it.patient_id}">${esc(it.name)}</a> <span class="muted small">${esc(it.mrn)} · ${t('Bed')} ${esc(it.bed || '—')}</span></h2><div class="row">${it.auto_generated ? '<span class="badge b-warn">auto-generated</span>' : ''}${it.ack_at ? `<span class="badge b-ok">✔ ${t('Acknowledged')} ${fmt(it.ack_at)}</span>` : ''}${edit ? `<label><input type="checkbox" data-rev ${it.reviewed ? 'checked' : ''}> ${t('Reviewed by me')}</label>` : it.reviewed ? '<span class="badge b-ok">reviewed</span>' : ''}</div></div>
    <div class="ip"><b>${t('Illness severity (I)')}</b><div><select data-f="illness_severity" ${ro}>${['Stable', 'Watcher', 'Unstable'].map(s => `<option ${s === it.illness_severity ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
    <b>${t('Patient summary (P)')}</b><textarea data-f="patient_summary" ${ro}>${esc(it.patient_summary)}</textarea>
    <b>${t('Action list (A)')}</b><ul style="margin:0;padding-inline-start:18px">${tk || `<li class="muted">${t('None')}</li>`}</ul>
    <b>${t('Situation awareness & contingency (S)')}</b><div><textarea data-f="situation" ${ro}>${esc(it.situation)}</textarea><textarea data-f="contingency" placeholder="If / then ..." ${ro} style="margin-top:6px">${esc(it.contingency)}</textarea></div>
    <b>${t('Synthesis by receiver (S)')}</b><div>${it.ack_at ? esc(it.synthesis || '—') : inc && d.status === 'approved' ? `<textarea data-syn placeholder="Receiver summary / questions"></textarea><button class="btn sm teal" style="margin-top:6px" data-act="hack" data-a="${h.root}|${it.patient_id}">${t('Acknowledge')}</button>` : '<span class="muted">—</span>'}</div></div></div>`; }).join('')}`;
}
function collectHO() { const items = {}; document.querySelectorAll('.ihp').forEach(c => { const o = { edited: true }; c.querySelectorAll('[data-f]').forEach(e => o[e.dataset.f] = e.value); o.reviewed = c.querySelector('[data-rev]').checked; items[c.dataset.pid] = o; }); return items; }
// ---------- reports ----------
const REPORTS = [['summary', 'Individual patient summary', 1], ['handover', 'Full clinical handover', 2], ['census', 'Department patient census', 0], ['investigations', 'Pending investigation list', 0], ['tasks', 'Pending tasks report', 0], ['progress', 'Daily progress summary', 0], ['discharge', 'Discharge summary draft', 1]];
function vReports(m) {
  m.innerHTML = `<h1>${t('Reports')}</h1><p class="muted">Open a report, then use Print and choose "Save as PDF" in the print dialog.</p><div class="grid g-cards">${REPORTS.map(([k, n, needs]) => `<div class="card"><h2>${t(n)}</h2>${needs === 1 ? `<select id="rp_${k}">${ST.patients.map(p => `<option value="${p.root}">${esc(p.data.name)} (${esc(p.data.mrn)})</option>`).join('')}</select>` : needs === 2 ? `<select id="rp_${k}">${ST.handovers.map(h => `<option value="${h.root}">${t(h.data.shift)} ${fmt(h.data.shift_at)}</option>`).join('')}</select>` : ''}<div style="margin-top:8px"><button class="btn pri" data-act="openrep" data-a="${k}|${needs}">${t('Reports')}</button></div></div>`).join('')}</div>`;
}
const repHead = (title, sub) => `<h1>MEDFLOW · ${esc(title)}</h1><div class="meta">General Internal Medicine · Generated ${new Date().toLocaleString(locale())} by ${esc(ST.me.name)} (${esc(t(ST.schema.roles[ST.me.role].label))}) · Synthetic demo data</div>${sub || ''}`;
const tbl = (head, rows) => `<table><tr>${head.map(h => `<th>${esc(h)}</th>`).join('')}</tr>${rows.map(r => `<tr>${r.map(c => `<td>${c}</td>`).join('')}</tr>`).join('') || `<tr><td colspan="${head.length}">—</td></tr>`}</table>`;
const nl = s => esc(s || '—').replace(/\n/g, '<br>');
function ptBlock(p, full) {
  const d = p.data, v = latestVital(p.root), ms = recs('med', p.root).filter(x => x.data.status !== 'Stopped'), ls = recs('lab', p.root).sort(byAt()), notes = recs('note', p.root).sort(byAt('date'));
  return `<h2>${esc(d.name)} · ${esc(d.mrn)} · ${d.age}${d.sex} · Bed ${esc(d.bed || d.bed_prev || '—')}</h2><div class="meta">Responsible doctor: ${esc(userN(d.doctor_id))} · Severity: ${esc(d.severity)} · Status: ${esc(d.status)} · Admitted ${fmt(d.admitted_at)}</div>
  <p><b>Admission dx:</b> ${esc(d.dx_admission)}<br><b>Working dx:</b> ${esc(d.dx_working || '—')}<br><b>Comorbidities:</b> ${esc(d.comorbid || '—')}<br><b>Allergies:</b> ${esc(d.allergies || 'not recorded')}<br><b>Current condition:</b> ${esc(d.condition || '—')}</p>
  <b>Latest vitals</b> ${v ? `(${fmt(v.data.at)}): BP ${v.data.sbp ?? '—'}/${v.data.dbp ?? '—'}, HR ${v.data.hr ?? '—'}, RR ${v.data.rr ?? '—'}, T ${v.data.temp ?? '—'}, SpO2 ${v.data.spo2 ?? '—'}, GCS ${v.data.gcs ?? '—'} ${esc(v.data.o2_device || '')} ${esc(v.data.o2_flow || '')}` : '— none recorded'}${alertsFor(v).length ? '<br><b>Flags:</b> ' + alertsFor(v).join(', ') : ''}
  <h3>Active medications</h3>${tbl(['Drug', 'Dose', 'Route', 'Freq', 'Start', 'Flags'], ms.map(x => [esc(x.data.generic), esc(x.data.dose), esc(x.data.route), esc(x.data.frequency), fmtD(x.data.start), (x.data.antibiotic ? 'Antibiotic ' : '') + (x.data.high_risk ? 'High-risk ' : '') + (x.data.status === 'Needs review' ? 'Needs review' : '')]))}
  <h3>Open tasks</h3>${tbl(['Task', 'Due', 'Priority', 'Assigned'], openTasks(p.root).map(x => [esc(x.data.text), fmt(x.data.due), esc(x.data.priority), esc(userN(x.data.assigned_to) || 'UNASSIGNED')]))}
  ${full ? `<h3>Recent investigations</h3>${tbl(['Date', 'Test', 'Result', 'Ref', 'Flag', 'Status'], ls.slice(0, 15).map(l => [fmt(l.data.at), esc(l.data.test), esc((l.data.result ?? 'NO RESULT') + ' ' + (l.data.unit || '')), (l.data.ref_low ?? '') + '-' + (l.data.ref_high ?? ''), esc(l.data.flag), esc(l.data.status)]))}<h3>Latest note</h3>${notes[0] ? `<p class="meta">${fmt(notes[0].data.date)} · ${esc(userN(notes[0].data.created_by))} · ${esc(notes[0].data.state)}</p><p>S: ${nl(notes[0].data.s)}<br>O: ${nl(notes[0].data.o)}<br>A: ${nl(notes[0].data.a)}<br>P: ${nl(notes[0].data.p)}</p>` : '<p>—</p>'}` : ''}`;
}
function reportHtml(kind, id) {
  if (kind === 'summary') { const p = P(id); return repHead('Patient summary') + ptBlock(p, true) + `<h3>Timeline</h3>${tbl(['When', 'Event'], tlItems(id).slice(0, 15).map(i => [fmt(i.at), esc(i.kind + ': ' + i.text)]))}`; }
  if (kind === 'discharge') { const p = P(id), d = p.data; return repHead('Discharge summary (DRAFT)') + `<div class="draft">DRAFT. Not valid until reviewed, edited and signed by a doctor.</div>` + ptBlock(p, false) + `<h3>Hospital course (doctor to complete)</h3><p>${nl(d.dc_summary)}</p><h3>Follow-up plan</h3><p>${nl(d.dc_followup)}</p><h3>Signature</h3><p>Doctor: ____________________ &nbsp; Date/time: ______________</p>`; }
  if (kind === 'census') return repHead('Department census') + tbl(['Bed', 'Name', 'ID', 'Age/Sex', 'Diagnosis', 'Doctor', 'Severity', 'Status'], active().sort((a, b) => (a.data.bed || '').localeCompare(b.data.bed || '')).map(p => [esc(p.data.bed), esc(p.data.name), esc(p.data.mrn), p.data.age + p.data.sex, esc(p.data.dx_working || p.data.dx_admission), esc(userN(p.data.doctor_id)), esc(p.data.severity), esc(p.data.status)])) + `<p class="meta">${active().length} patients, ${ST.beds.length - active().filter(p => p.data.bed).length} beds free.</p>`;
  if (kind === 'investigations') return repHead('Pending investigations') + tbl(['Patient', 'Bed', 'Investigation', 'Requested', 'Status', 'By'], pendingInv().sort((a, b) => a.data.at.localeCompare(b.data.at)).map(x => [esc(P(x.patient_id).data.name), esc(P(x.patient_id).data.bed), esc(x.data.test || x.data.modality + ': ' + x.data.study), fmt(x.data.at), esc(x.data.status), esc(userN(x.data.requested_by))]));
  if (kind === 'tasks') return repHead('Pending tasks') + tbl(['Patient', 'Task', 'Priority', 'Assigned', 'Due', 'Status', 'Created'], recs('task').filter(x => OPEN.includes(x.data.status) && P(x.patient_id).data.status !== 'Discharged').sort((a, b) => a.data.due.localeCompare(b.data.due)).map(x => [esc(P(x.patient_id).data.name) + '<br>' + esc(P(x.patient_id).data.mrn), esc(x.data.text), esc(x.data.priority), esc(userN(x.data.assigned_to) || 'UNASSIGNED'), fmt(x.data.due), taskStatus(x), fmt(x.data.created_at)]));
  if (kind === 'progress') return repHead('Daily progress summary') + active().map(p => { const n = recs('note', p.root).sort(byAt('date'))[0]; return `<h2>${esc(p.data.name)} · Bed ${esc(p.data.bed)}</h2>` + (n ? `<div class="meta">${fmt(n.data.date)} · ${esc(userN(n.data.created_by))} · ${esc(n.data.state)}${n.data.signed_by_name ? ' · signed by ' + esc(n.data.signed_by_name) + ' ' + fmt(n.data.signed_at) : ' · NOT SIGNED'}</div><p>S: ${nl(n.data.s)}<br>O: ${nl(n.data.o)}<br>A: ${nl(n.data.a)}<br>P: ${nl(n.data.p)}</p>` : '<p>No note.</p>'); }).join('');
  if (kind === 'handover') { const h = ST.handovers.find(x => x.root === id), d = h.data; return repHead('Clinical handover (I-PASS)') + `<p><b>Shift:</b> ${esc(d.shift)} ${fmt(d.shift_at)}<br><b>Outgoing:</b> ${esc(userN(d.outgoing_id))} <b>Incoming:</b> ${esc(userN(d.incoming_id))}<br><b>Status:</b> ${esc(d.status)}${d.approved_at ? ' · approved ' + fmt(d.approved_at) + ' by ' + esc(userN(d.approved_by)) : ''}</p>${d.status === 'draft' ? '<div class="draft">DRAFT: auto-generated, not yet approved by a doctor. Not an official handover.</div>' : ''}`
    + d.items.map(i => `<h2>${esc(i.name)} · ${esc(i.mrn)} · Bed ${esc(i.bed)}</h2><p><b>Illness severity:</b> ${esc(i.illness_severity)}<br><b>Patient summary:</b> ${nl(i.patient_summary)}<br><b>Situation awareness:</b> ${nl(i.situation)}<br><b>Contingency:</b> ${nl(i.contingency)}</p><b>Action list</b><ul>${i.action_list.map(a => `<li>${esc(a.text)} (due ${fmt(a.due)}, ${esc(a.priority)}${a.unassigned ? ', unassigned' : ''})</li>`).join('') || '<li>None</li>'}</ul><p><b>Synthesis by receiver:</b> ${nl(i.synthesis)}<br><b>Acknowledged:</b> ${i.ack_at ? esc(userN(i.ack_by)) + ' ' + fmt(i.ack_at) : 'NOT YET'}</p>`).join(''); }
  return '';
}
function vReport(m, r) {
  m.innerHTML = `<div class="row noprint" style="margin-bottom:10px"><a class="btn" href="#/reports">← ${t('Back')}</a><button class="btn pri" data-act="print">${t('Print')}</button></div><div class="rep" id="repbody">${reportHtml(r[1], r[2])}</div>`;
}
// ---------- admin ----------
async function vAdmin(m) {
  m.innerHTML = `<h1>${t('Admin')}</h1><div id="adm">…</div>`; const box = $('#adm');
  let html = '';
  if (can('users')) { const bk = await api('GET', '/api/admin/backups');
    html += `<div class="card"><div class="row sp"><h2>${t('Users')}</h2><button class="btn teal" data-act="newuser">+ ${t('Create user')}</button></div><div class="tw"><table><tr><th>${t('Name')}</th><th>${t('Username')}</th><th>${t('Role')}</th><th></th></tr>${ST.users.map(u => `<tr><td>${esc(u.name)} ${u.active ? '' : '<span class="badge b-crit">inactive</span>'}</td><td>${esc((u.username || ''))}</td><td>${t(ST.schema.roles[u.role].label)}</td><td><button class="btn sm" data-act="edituser" data-a="${u.id}">${t('Edit')}</button></td></tr>`).join('')}</table></div></div>
    <div class="card" style="margin-top:12px"><div class="row sp"><h2>${t('Backups')}</h2><button class="btn" data-act="backup">Backup now</button></div><div class="small muted">${bk.files.slice(0, 8).map(esc).join('<br>') || t('None')}</div></div>`; }
  if (can('audit')) { const a = await api('GET', '/api/admin/audit');
    html += `<div class="card" style="margin-top:12px"><div class="row sp"><h2>${t('Audit log')}</h2><span class="badge ${a.chain.ok ? 'b-ok' : 'b-crit'}">${a.chain.ok ? 'hash chain intact · ' + a.chain.entries + ' entries' : 'CHAIN BROKEN at #' + a.chain.broken_at}</span></div><div class="tw" style="max-height:420px;overflow:auto"><table><tr><th>When</th><th>User</th><th>Action</th><th>Target</th><th>Detail</th></tr>${a.rows.map(x => `<tr><td>${fmt(x.at)}</td><td>${esc(x.username || '')}</td><td>${esc(x.action)}</td><td class="small">${esc(x.target || '')}</td><td class="small">${esc(x.detail || '')}</td></tr>`).join('')}</table></div></div>`; }
  box.innerHTML = html;
}

Object.assign(LBL,{incoming_id:'Incoming doctor',shift:'Shift',shift_at:'Date / time',scope:'Patients (all / mine)',username:'Username',password:'Password',role:'Role',active:'Active',current:'Current password',next:'New password (min 10 chars, letters + digit)'});
// ---------- actions ----------
const ver = root => (ST.patients.find(p => p.root === root) || ST.records.find(r => r.root === root) || {});
function openModalList(title, html) { modal(`<h2>${title}</h2>${html}<div class="row" style="justify-content:flex-end"><button class="btn" data-act="closem">${t('Close')}</button></div>`); }
const ACT = {
  lang() { lang = lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('mf_lang', lang); ST ? render() : renderLogin(); },
  theme() { theme = theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('mf_theme', theme); setPrefs(); },
  refresh() { stale = false; load(); },
  clr() { searchQ = ''; },
  closem() { closeModal(); },
  print() { $('#printarea').innerHTML = `<div class="rep">${$('#repbody').innerHTML}</div>`; window.print(); },
  async notifs() { openModalList(t('Notifications'), ST.notifications.map(n => `<div class="nf ${n.read ? '' : 'un'}"><a href="${esc(n.link || '#')}" data-act="closem">${esc(n.text)}</a><div class="muted small">${fmt(n.at)}</div></div>`).join('') || t('None')); api('POST', '/api/notifications/read', {}).then(load).catch(() => {}); },
  menu() { openModalList(esc(ST.me.name), `<div class="row"><button class="btn" data-act="chpw">${t('Change password')}</button><button class="btn danger" data-act="logout">${t('Sign out')}</button></div>`); },
  async logout() { await api('POST', '/api/logout', {}); ST = null; closeModal(); renderLogin(); },
  chpw() { formModal({ title: t('Change password'), fields: [{ k: 'current', t: 'text', req: 1 }, { k: 'next', t: 'text', req: 1 }], values: {}, onSave: d => api('POST', '/api/password', d) }); $('#mf [name=current]').type = 'password'; $('#mf [name=next]').type = 'password'; },
  admit() { admitForm(); }, admitbed(a) { admitForm(a); },
  editpt(id) { const p = P(id); formModal({ title: t('Edit') + ' · ' + p.data.name, fields: FP(['name', 'mrn', 'age', 'sex', 'bed', 'severity', 'doctor_id']).map(f => f.k === 'bed' ? Object.assign({}, f, { t: 'enum', opts: ST.beds.filter(b => !bedMap()[b] || b === p.data.bed) }) : f), values: p.data, onSave: d => api('PUT', '/api/patients/' + id, { version: P(id).v, data: d }) }); },
  editsec(a) { const [id, keys] = a.split('|'), p = P(id); formModal({ title: t('Edit'), fields: FP(keys.split(',')), values: p.data, onSave: d => api('PUT', '/api/patients/' + id, { version: P(id).v, data: d }) }); },
  status(a) { const [id, s] = a.split('|'), p = P(id); modal(`<h2>${esc(p.data.name)}: ${t(s)}?</h2><p class="muted">${s === 'Discharged' ? 'Discharged patients become read-only and their bed is freed. All history is kept.' : ''}</p><div class="row" style="justify-content:flex-end"><button class="btn" data-act="closem">${t('Cancel')}</button><button class="btn pri" id="okst">${t('Save')}</button></div>`); $('#okst').onclick = async () => { closeModal(); await act(() => api('PUT', '/api/patients/' + id, { version: P(id).v, data: { status: s } }), 'Saved'); }; },
  async hist(id) { const h = await api('GET', `/api/records/${id}/history`); const keys = new Set(); h.versions.forEach(v => Object.keys(v.data).forEach(k => keys.add(k)));
    openModalList(t('History'), h.versions.slice().reverse().map((v, i, arr) => { const prev = arr[i + 1]; const ch = [...keys].filter(k => prev && JSON.stringify(v.data[k]) !== JSON.stringify(prev.data[k]) && !['created_at'].includes(k)).map(k => `<div class="small"><b>${esc(LBL[k] ? L(k) : k)}:</b> ${prev ? esc(JSON.stringify(prev.data[k] ?? '')) + ' → ' : ''}${esc(JSON.stringify(v.data[k] ?? ''))}</div>`).join(''); return `<div class="nf"><b>v${v.v}</b> · ${esc(v.by_name)} · ${fmt(v.at)}${prev ? ch : '<div class="small muted">first version</div>'}</div>`; }).join('')); },
  addvital(id) { recForm('vital', id, null, t('Add vitals')); },
  addlab(id) { recForm('lab', id, null, t('Add investigation'), { status: 'Requested', requested_by: ST.me.id }, { pre: `<label class="f"><span>Common test</span><select id="cat"><option value="">—</option>${CAT.map((c, i) => `<option value="${i}">${esc(c[0])} · ${esc(c[1])}</option>`).join('')}</select></label>`, init: f => { $('#cat').onchange = e => { const c = CAT[e.target.value]; if (!c) return; f.elements.category.value = c[0]; f.elements.test.value = c[1]; f.elements.unit.value = c[2]; f.elements.ref_low.value = c[3]; f.elements.ref_high.value = c[4]; }; }, extra: '<p class="muted small">Reference ranges are editable defaults. Check them against your lab. A blank result is shown as "No result", never as normal.</p>' }); },
  addimg(id) { recForm('imaging', id, null, t('Add investigation'), { status: 'Requested', requested_by: ST.me.id }); },
  addmed(id) { recForm('med', id, null, t('Add medication'), { status: 'Active', prescriber: ST.me.id, start: new Date().toISOString() }); },
  addtask(id) { recForm('task', id, null, t('Add task'), { status: 'Pending', priority: 'Routine', assigned_to: P(id).data.doctor_id, due: new Date(Date.now() + 3600e3).toISOString() }); },
  addnote(a) { const [id, add] = a.split('|'); const f = F('note'); formModal({ title: t('New progress note'), fields: f, values: { date: new Date().toISOString() }, submit: 'Save', extra: '<p class="muted small">Saved as a draft. Sign or submit it from the notes list.</p>', onSave: d => api('POST', '/api/records', { type: 'note', patient_id: id, data: Object.assign(d, add ? { addendum_of: add } : {}) }) }); },
  addevent(id) { recForm('event', id, null, t('Add event')); },
  editrec(root) { const r = ST.records.find(x => x.root === root); recForm(r.type, r.patient_id, r, t('Edit')); },
  tstart(root) { const r = ST.records.find(x => x.root === root); act(() => api('PUT', '/api/records/' + root, { version: r.v, data: { status: 'In progress' } }), 'Saved'); },
  tdone(root) { const r = ST.records.find(x => x.root === root); formModal({ title: t('Complete') + ': ' + r.data.text, fields: [{ k: 'completion_notes', t: 'text', max: 600 }], values: r.data, submit: 'Complete', onSave: d => api('PUT', '/api/records/' + root, { version: r.v, data: { status: 'Completed', completion_notes: d.completion_notes } }) }); },
  tcancel(root) { const r = ST.records.find(x => x.root === root); formModal({ title: t('Cancelled') + ': ' + r.data.text, fields: [{ k: 'completion_notes', t: 'text', req: 1, max: 600 }], values: {}, submit: 'Cancel', onSave: d => api('PUT', '/api/records/' + root, { version: r.v, data: { status: 'Cancelled', completion_notes: d.completion_notes } }) }); },
  nsubmit(root) { act(() => api('POST', `/api/records/${root}/submit`, {}), 'Saved'); },
  nsign(root) { act(() => api('POST', `/api/records/${root}/sign`, {}), 'Saved'); },
  newho() { formModal({ title: t('New handover'), fields: [{ k: 'incoming_id', t: 'user', req: 1 }, { k: 'shift', t: 'enum', req: 1, opts: ['Day', 'Evening', 'Night'] }, { k: 'shift_at', t: 'datetime', req: 1 }, { k: 'scope', t: 'enum', req: 1, opts: ['all', 'mine'] }], values: { shift: 'Day', shift_at: new Date().toISOString(), scope: 'all' }, onSave: d => api('POST', '/api/handovers', d).then(r => { location.hash = '#/handover/' + r.id; }) }); LBL.incoming_id = 'Incoming doctor'; LBL.shift = 'Shift'; LBL.shift_at = 'Date / time'; LBL.scope = 'Patients (all / mine)'; },
  hsave(id) { act(() => api('PUT', '/api/handovers/' + id, { version: ST.handovers.find(h => h.root === id).v, items: collectHO() }), 'Saved'); },
  hrefresh(id) { act(() => api('POST', `/api/handovers/${id}/refresh`, {}), 'Saved'); },
  async happrove(id) { if (await act(() => api('PUT', '/api/handovers/' + id, { version: ST.handovers.find(h => h.root === id).v, items: collectHO() }).then(() => api('POST', `/api/handovers/${id}/approve`, {})), 'Saved')) toast('Handover approved'); },
  hack(a) { const [id, pid] = a.split('|'), c = document.querySelector(`.ihp[data-pid="${pid}"] [data-syn]`); act(() => api('POST', `/api/handovers/${id}/ack`, { patient_id: pid, synthesis: c ? c.value : '' }), 'Saved'); },
  openrep(a) { const [k, needs] = a.split('|'); const sel = $('#rp_' + k); location.hash = `#/report/${k}/${needs !== '0' && sel ? sel.value : ''}`; },
  newuser() { formModal({ title: t('Create user'), fields: [{ k: 'username', t: 'text', req: 1 }, { k: 'name', t: 'text', req: 1 }, { k: 'role', t: 'enum', req: 1, opts: Object.keys(ST.schema.roles) }, { k: 'password', t: 'text', req: 1 }], values: { role: 'junior' }, onSave: d => api('POST', '/api/admin/users', d) }); LBL.username = 'Username'; LBL.password = 'Password'; LBL.role = 'Role'; },
  edituser(id) { const u = ST.users.find(x => x.id === id); formModal({ title: u.name, fields: [{ k: 'role', t: 'enum', req: 1, opts: Object.keys(ST.schema.roles) }, { k: 'active', t: 'bool' }, { k: 'password', t: 'text' }], values: u, onSave: d => api('PUT', '/api/admin/users/' + id, { role: d.role, active: d.active, password: d.password || undefined }).then(() => vAdmin($('#main'))) }); LBL.active = 'Active'; LBL.password = 'New password (optional)'; },
  backup() { act(() => api('POST', '/api/admin/backups', {}).then(() => vAdmin($('#main'))), 'Saved'); },
};
document.addEventListener('click', e => {
  const a = e.target.closest('[data-act]'); if (a && ACT[a.dataset.act]) { if (a.tagName === 'A' && a.dataset.act !== 'clr' && a.dataset.act !== 'closem' && a.getAttribute('href') === '#') e.preventDefault(); const r = ACT[a.dataset.act](a.dataset.a); if (r && r.catch) r.catch(x => toast(x.message, 'err')); return; }
  const g = e.target.closest('[data-go]'); if (g && !e.target.closest('a,button')) location.hash = g.dataset.go;
});
document.addEventListener('change', async e => {
  const inp = e.target.closest('[data-upload]'); if (!inp || !inp.files[0]) return; const f = inp.files[0];
  try { await api('POST', '/api/upload', undefined, { headers: { 'x-filename': encodeURIComponent(f.name), 'x-mime': f.type, 'x-record': inp.dataset.upload }, body: await f.arrayBuffer() }); toast(t('Saved'), 'ok'); load(); } catch (x) { toast(x.message, 'err'); }
});
window.addEventListener('hashchange', () => { if (ST) { $('#modal').hidden = true; render(); } });
setPrefs();
load().catch(() => renderLogin());
