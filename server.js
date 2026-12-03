'use strict';
// MEDFLOW server. Zero npm dependencies: Node >= 22.13 (built-in SQLite, crypto, http).
const http = require('http'), https = require('https'), fs = require('fs'), path = require('path'), crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');
const S = require('./schema');
const DATA = process.env.MEDFLOW_DATA || path.join(__dirname, 'data');
const PORT = +(process.env.PORT || 3000);
const BEDS = Array.from({ length: +(process.env.MEDFLOW_BEDS || 24) }, (_, i) => 'M' + String(i + 1).padStart(2, '0'));
const IDLE_MS = 30 * 60e3, ABS_MS = 12 * 3600e3;
fs.mkdirSync(DATA + '/files', { recursive: true, mode: 0o700 }); fs.mkdirSync(DATA + '/backups', { recursive: true, mode: 0o700 });
const db = new DatabaseSync(DATA + '/medflow.db');
db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT NOT NULL, active INTEGER DEFAULT 1, fails INTEGER DEFAULT 0, locked_until INTEGER DEFAULT 0, created_at TEXT);
CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created INTEGER, last INTEGER);
CREATE TABLE IF NOT EXISTS records(id TEXT PRIMARY KEY, root_id TEXT NOT NULL, version INTEGER NOT NULL, type TEXT NOT NULL, patient_id TEXT, data TEXT NOT NULL, by_user TEXT, at TEXT NOT NULL, current INTEGER DEFAULT 1);
CREATE INDEX IF NOT EXISTS rec_cur ON records(current, type, patient_id); CREATE INDEX IF NOT EXISTS rec_root ON records(root_id);
CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY AUTOINCREMENT, at TEXT, user_id TEXT, username TEXT, action TEXT, target TEXT, detail TEXT, ip TEXT, prev_hash TEXT, hash TEXT);
CREATE TABLE IF NOT EXISTS notifications(id TEXT PRIMARY KEY, user_id TEXT, text TEXT, link TEXT, at TEXT, read INTEGER DEFAULT 0, dedupe TEXT UNIQUE);
CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, name TEXT, mime TEXT, size INTEGER, patient_id TEXT, record_id TEXT, by_user TEXT, at TEXT);`);
const q = (sql, ...p) => db.prepare(sql).all(...p), q1 = (sql, ...p) => db.prepare(sql).get(...p), run = (sql, ...p) => db.prepare(sql).run(...p);
const uid = () => crypto.randomUUID(), nowIso = () => new Date().toISOString();
const tx = fn => { db.exec('BEGIN'); try { const r = fn(); db.exec('COMMIT'); return r; } catch (e) { db.exec('ROLLBACK'); throw e; } };
class HttpErr extends Error { constructor(c, m) { super(m); this.code = c; } }
const bad = (m) => new HttpErr(400, m), forbid = (m) => new HttpErr(403, m || 'Not permitted for your role');

// ---------- passwords, audit ----------
function hashPw(pw) { const salt = crypto.randomBytes(16); return 's1:' + salt.toString('hex') + ':' + crypto.scryptSync(pw, salt, 64).toString('hex'); }
function checkPw(pw, stored) { const [, s, h] = stored.split(':'); const a = crypto.scryptSync(pw, Buffer.from(s, 'hex'), 64); return crypto.timingSafeEqual(a, Buffer.from(h, 'hex')); }
function pwPolicy(pw) { if (typeof pw !== 'string' || pw.length < 10 || !/[a-z]/i.test(pw) || !/\d/.test(pw)) throw bad('Password must be at least 10 characters with letters and a digit'); }
let lastHash = (q1('SELECT hash FROM audit ORDER BY seq DESC LIMIT 1') || {}).hash || 'GENESIS';
function audit(u, action, target, detail, ip) {
  const row = { at: nowIso(), user_id: u ? u.id : null, username: u ? u.username : null, action, target: target || null, detail: detail ? String(detail).slice(0, 500) : null, ip: ip || null };
  const hash = crypto.createHash('sha256').update(lastHash + JSON.stringify(row)).digest('hex');
  run('INSERT INTO audit(at,user_id,username,action,target,detail,ip,prev_hash,hash) VALUES(?,?,?,?,?,?,?,?,?)', row.at, row.user_id, row.username, row.action, row.target, row.detail, row.ip, lastHash, hash);
  lastHash = hash;
}
function verifyAudit() {
  let prev = 'GENESIS';
  for (const r of q('SELECT * FROM audit ORDER BY seq')) {
    const row = { at: r.at, user_id: r.user_id, username: r.username, action: r.action, target: r.target, detail: r.detail, ip: r.ip };
    if (r.prev_hash !== prev || crypto.createHash('sha256').update(prev + JSON.stringify(row)).digest('hex') !== r.hash) return { ok: false, broken_at: r.seq };
    prev = r.hash;
  }
  return { ok: true, entries: q1('SELECT count(*) c FROM audit').c };
}

// ---------- realtime ----------
const clients = new Set();
function broadcast(msg, onlyUser) { const s = 'data: ' + JSON.stringify(msg) + '\n\n'; for (const c of clients) if (!onlyUser || c.uid === onlyUser) c.res.write(s); }
function notify(userId, text, link, dedupe) {
  if (!userId) return;
  try { run('INSERT INTO notifications(id,user_id,text,link,at,dedupe) VALUES(?,?,?,?,?,?)', uid(), userId, text, link || null, nowIso(), dedupe || uid()); broadcast({ t: 'notify', text }, userId); } catch (e) { /* duplicate dedupe */ }
}

// ---------- records ----------
const parse = r => r && ({ id: r.id, root: r.root_id, v: r.version, type: r.type, patient_id: r.patient_id, by: r.by_user, at: r.at, data: JSON.parse(r.data) });
function insertRec(type, root, version, patientId, data, userId) {
  const id = version === 1 ? root : uid();
  run('INSERT INTO records(id,root_id,version,type,patient_id,data,by_user,at,current) VALUES(?,?,?,?,?,?,?,?,1)', id, root, version, type, patientId || null, JSON.stringify(data), userId, nowIso());
  return id;
}
function newRoot(type, patientId, data, u) { const id = uid(); insertRec(type, id, 1, patientId, data, u.id); return id; }
function revise(old, data, u) { // never overwrite: retire the old version, insert a new one
  run('UPDATE records SET current=0 WHERE id=?', old.id);
  insertRec(old.type, old.root, old.v + 1, old.patient_id, data, u.id);
}
const getCur = (id) => parse(q1('SELECT * FROM records WHERE root_id=? AND current=1', id));
function autoEvent(pid, kind, text, u) { newRoot('event', pid, { kind, text, at: nowIso(), auto: true, by_name: u && u.name }, u || { id: 'system' }); }
const can = (u, p) => S.roles[u.role].perms.includes(p);
const need = (u, p) => { if (!can(u, p)) throw forbid(); };
const userName = id => { const x = q1('SELECT name FROM users WHERE id=?', id); return x ? x.name : '?'; };
function checkUserRef(id) { if (id && !q1("SELECT 1 x FROM users WHERE id=? AND active=1 AND role!='admin'", id)) throw bad('Unknown or inactive doctor'); }

function patientsCur() { return q("SELECT * FROM records WHERE type='patient' AND current=1").map(parse); }
function bedCheck(bed, exceptRoot) {
  if (!bed) return;
  if (!BEDS.includes(bed)) throw bad('Unknown bed ' + bed);
  const o = patientsCur().find(p => p.data.bed === bed && p.data.status !== 'Discharged' && p.root !== exceptRoot);
  if (o) throw bad('Bed ' + bed + ' is occupied by ' + o.data.name);
}
function createPatient(body, u) {
  need(u, 'admit');
  const { out, errs } = S.validate(S.patient, Object.assign({ status: 'Admitted', severity: 'Stable', admitted_at: nowIso() }, body));
  if (errs.length) throw bad(errs.join('; '));
  if (patientsCur().some(p => p.data.mrn === out.mrn && p.data.status !== 'Discharged')) throw bad('This ID is already admitted');
  checkUserRef(out.doctor_id); bedCheck(out.bed, null);
  if (out.status === 'Discharged') throw bad('Cannot admit as discharged');
  const id = newRoot('patient', null, out, u);
  autoEvent(id, 'Admission', 'Admitted' + (out.bed ? ' to bed ' + out.bed : '') + ': ' + out.dx_admission, u);
  return id;
}
function updatePatient(id, body, u) {
  need(u, 'write');
  const old = getCur(id); if (!old) throw new HttpErr(404, 'Patient not found');
  if (+body.version !== old.v) throw new HttpErr(409, 'This patient was changed by someone else. Reload and re-apply your edit.');
  const { out, errs } = S.validate(S.patient, Object.assign({}, old.data, body.data || {}));
  if (errs.length) throw bad(errs.join('; '));
  const o = old.data;
  if (out.status === 'Discharged' && o.status !== 'Discharged') need(u, 'discharge');
  if (o.status === 'Discharged' && out.status !== 'Discharged') need(u, 'discharge');
  checkUserRef(out.doctor_id); if (out.bed !== o.bed && out.status !== 'Discharged') bedCheck(out.bed, id);
  out.admitted_at = o.admitted_at || out.admitted_at;
  if (out.status === 'Discharged') { out.discharged_at = o.discharged_at || nowIso(); out.discharged_by = o.discharged_by || u.id; if (!out.bed_prev) out.bed_prev = o.bed; out.bed = ''; }
  else if (o.status === 'Discharged') { delete out.discharged_at; delete out.discharged_by; }
  tx(() => {
    revise(old, out, u);
    if (o.severity !== out.severity) {
      const order = S.patient.fields.find(f => f.k === 'severity').opts, worse = order.indexOf(out.severity) > order.indexOf(o.severity);
      autoEvent(id, worse ? 'Clinical deterioration' : 'Important event', 'Severity ' + o.severity + ' to ' + out.severity, u);
      if (worse && ['Unstable', 'Critical'].includes(out.severity)) notify(out.doctor_id, out.name + ' is now ' + out.severity, '#/patient/' + id);
    }
    if (o.status !== out.status) autoEvent(id, out.status === 'Discharged' ? 'Discharge' : 'Important event', 'Status: ' + o.status + ' to ' + out.status, u);
    if (o.bed !== out.bed && out.status !== 'Discharged') autoEvent(id, 'Important event', 'Bed ' + (o.bed || 'none') + ' to ' + (out.bed || 'none'), u);
    if (o.doctor_id !== out.doctor_id) { autoEvent(id, 'Important event', 'Responsible doctor changed to ' + userName(out.doctor_id), u); notify(out.doctor_id, 'You are now responsible for ' + out.name, '#/patient/' + id); }
    audit(u, 'patient.update', id, Object.keys(out).filter(k => out[k] !== o[k]).join(','));
  });
}

function cleanRecord(type, input, old, u) {
  const spec = S.types[type]; if (!spec) throw bad('Unknown record type');
  const base = old ? Object.assign({}, old.data) : {};
  const { out, errs } = S.validate(spec, Object.assign({}, base, input));
  if (errs.length) throw bad(errs.join('; '));
  checkUserRef(out.assigned_to); checkUserRef(out.requested_by); checkUserRef(out.prescriber);
  // protected fields are server-controlled
  for (const k of ['created_at', 'created_by', 'carried', 'signed_by', 'signed_at', 'completed_by', 'completed_at', 'addendum_of', 'attachment', 'state', 'auto']) if (base[k] !== undefined) out[k] = base[k];
  return out;
}
function createRecord(body, u) {
  need(u, 'write');
  const type = body.type, pid = body.patient_id;
  if (type === 'patient' || type === 'handover') throw bad('Use the dedicated endpoint');
  const p = getCur(pid); if (!p || p.type !== 'patient') throw bad('Patient not found');
  if (p.data.status === 'Discharged') throw bad('Patient is discharged; records are read-only');
  const data = cleanRecord(type, body.data || {}, null, u);
  data.created_at = nowIso(); data.created_by = u.id;
  if (type === 'lab') data.flag = S.labFlag(data);
  if (type === 'note') { data.state = 'draft'; if (body.data && body.data.addendum_of) { const a = getCur(body.data.addendum_of); if (a && a.data.state === 'signed' && a.patient_id === pid) data.addendum_of = a.root; } }
  if (type === 'task') { data.status = data.status === 'Completed' ? 'Pending' : data.status; }
  if (type === 'event') data.by_name = u.name;
  return tx(() => {
    const id = newRoot(type, pid, data, u);
    if (type === 'med') autoEvent(pid, 'Medication change', 'Medication added: ' + data.generic + ' ' + data.dose + ' ' + data.route + ' ' + data.frequency, u);
    if (type === 'lab' && ['high', 'low'].includes(data.flag)) autoEvent(pid, 'Abnormal result', data.test + ' ' + data.result + ' ' + (data.unit || '') + ' (' + data.flag + ')', u);
    if (type === 'lab' && data.status !== 'Requested' && data.result === undefined) { /* pending / no result stays visibly "no result" */ }
    if (type === 'task' && data.assigned_to && data.assigned_to !== u.id) notify(data.assigned_to, 'New task for ' + p.data.name + ': ' + data.text, '#/patient/' + pid);
    audit(u, type + '.create', id, p.data.name);
    return id;
  });
}
function updateRecord(id, body, u) {
  need(u, 'write');
  const old = getCur(id); if (!old || ['patient', 'handover'].includes(old.type)) throw new HttpErr(404, 'Record not found');
  if (+body.version !== old.v) throw new HttpErr(409, 'This record was changed by someone else. Reload and re-apply your edit.');
  const pt = getCur(old.patient_id); if (pt.data.status === 'Discharged') throw bad('Patient is discharged; records are read-only');
  if (old.type === 'event') throw bad('Timeline events cannot be edited');
  if (old.type === 'note' && old.data.state !== 'draft') throw forbid('Signed or submitted notes are locked. Add an addendum instead.');
  if (old.type === 'note' && old.data.created_by !== u.id) throw forbid('Only the author can edit a draft note');
  const data = cleanRecord(old.type, body.data || {}, old, u);
  if (old.type === 'lab') data.flag = S.labFlag(data);
  if (old.type === 'task') {
    if (old.data.status === 'Completed' || old.data.status === 'Cancelled') throw bad('Closed tasks cannot be changed');
    if (data.status === 'Completed') { data.completed_by = u.id; data.completed_at = nowIso(); data.completed_by_name = u.name; }
    if (data.status === 'Cancelled') { data.cancelled_by = u.id; data.cancelled_at = nowIso(); if (!data.completion_notes) throw bad('Give a reason for cancelling in the notes field'); }
    if (data.due !== old.data.due) { data.notified = false; }
  }
  tx(() => {
    revise(old, data, u);
    if (old.type === 'med' && (data.dose !== old.data.dose || data.status !== old.data.status || data.frequency !== old.data.frequency || data.route !== old.data.route))
      autoEvent(old.patient_id, 'Medication change', data.generic + ': ' + old.data.dose + ' ' + old.data.status + ' to ' + data.dose + ' ' + data.status + (data.change_note ? ' (' + data.change_note + ')' : ''), u);
    if (old.type === 'lab' && ['high', 'low'].includes(data.flag) && data.flag + data.result !== old.data.flag + old.data.result) autoEvent(old.patient_id, 'Abnormal result', data.test + ' ' + data.result + ' ' + (data.unit || ''), u);
    if (old.type === 'task' && data.assigned_to && data.assigned_to !== old.data.assigned_to && data.assigned_to !== u.id) notify(data.assigned_to, 'Task assigned to you: ' + data.text, '#/patient/' + old.patient_id);
    audit(u, old.type + '.update', id, 'v' + old.v + '->v' + (old.v + 1));
  });
}
function noteAction(id, action, u) {
  const old = getCur(id); if (!old || old.type !== 'note') throw new HttpErr(404, 'Note not found');
  const d = Object.assign({}, old.data);
  if (action === 'submit') { need(u, 'write'); if (d.state !== 'draft') throw bad('Only drafts can be submitted'); d.state = 'submitted'; }
  else if (action === 'sign') {
    need(u, 'sign'); if (d.state === 'signed') throw bad('Already signed');
    { d.state = 'signed'; d.signed_by = u.id; d.signed_by_name = u.name; d.signed_at = nowIso(); }
  } else throw bad('Unknown action');
  tx(() => { revise(old, d, u); audit(u, 'note.' + action, id); });
}

// ---------- handover (I-PASS) ----------
const SEV = { Stable: 'Stable', Watch: 'Watcher', Unstable: 'Unstable', Critical: 'Unstable' };
function buildItem(p) {
  const recs = q("SELECT * FROM records WHERE current=1 AND patient_id=? AND type IN ('vital','lab','task','med')", p.root).map(parse);
  const d = p.data, vit = recs.filter(r => r.type === 'vital').sort((a, b) => b.data.at.localeCompare(a.data.at))[0];
  const tasks = recs.filter(r => r.type === 'task' && ['Pending', 'In progress'].includes(r.data.status));
  const pend = recs.filter(r => r.type === 'lab' && ['Requested', 'Collected', 'Pending', 'Follow-up required'].includes(r.data.status));
  const abn = recs.filter(r => r.type === 'lab' && ['high', 'low'].includes(r.data.flag) && Date.now() - Date.parse(r.data.at) < 48 * 3600e3);
  const al = S.alertsFor(vit && vit.data);
  const meds = recs.filter(r => r.type === 'med' && r.data.status !== 'Stopped');
  return {
    patient_id: p.root, name: d.name, mrn: d.mrn, bed: d.bed || '', auto_generated: true, reviewed: false,
    illness_severity: SEV[d.severity] || 'Stable',
    patient_summary: `${d.age}${d.sex}. ${d.dx_working || d.dx_admission}. Comorbidities: ${d.comorbid || 'not recorded'}. Allergies: ${d.allergies || 'not recorded'}. Current condition: ${d.condition || 'not recorded'}. Antibiotics: ${meds.filter(m => m.data.antibiotic).map(m => m.data.generic).join(', ') || 'none recorded'}.`,
    action_list: tasks.map(t => ({ id: t.root, text: t.data.text, due: t.data.due, priority: t.data.priority, unassigned: !t.data.assigned_to })),
    situation: `Latest vitals alerts: ${al.join(', ') || (vit ? 'none' : 'no vitals recorded')}. Pending investigations: ${pend.map(l => l.data.test).join(', ') || 'none'}. Abnormal results in last 48h: ${abn.map(l => l.data.test + ' ' + l.data.result).join(', ') || 'none'}.`,
    contingency: '', synthesis: '', ack_by: null, ack_at: null };
}
function createHandover(body, u) {
  need(u, 'write');
  const inc = q1("SELECT id FROM users WHERE id=? AND active=1 AND role!='admin'", body.incoming_id);
  if (!inc || inc.id === u.id) throw bad('Choose a different incoming doctor');
  if (!['Day', 'Evening', 'Night'].includes(body.shift) || isNaN(Date.parse(body.shift_at))) throw bad('Shift type and date/time are required');
  let list = patientsCur().filter(p => p.data.status !== 'Discharged');
  const mine = body.scope === 'mine'; if (mine) list = list.filter(p => p.data.doctor_id === u.id);
  if (!list.length) throw bad('No patients to hand over');
  const data = { shift: body.shift, shift_at: body.shift_at, outgoing_id: u.id, incoming_id: inc.id, status: 'draft', items: list.map(buildItem), created_at: nowIso() };
  const id = newRoot('handover', null, data, u);
  audit(u, 'handover.create', id, data.items.length + ' patients');
  return id;
}
function updateHandover(id, body, u) {
  const old = getCur(id); if (!old || old.type !== 'handover') throw new HttpErr(404, 'Handover not found');
  if (old.data.outgoing_id !== u.id) throw forbid('Only the outgoing doctor can edit');
  if (old.data.status !== 'draft') throw bad('Approved handovers are locked');
  if (+body.version !== old.v) throw new HttpErr(409, 'Handover changed elsewhere. Reload.');
  const d = JSON.parse(JSON.stringify(old.data));
  for (const it of d.items) { const n = (body.items || {})[it.patient_id]; if (!n) continue;
    for (const k of ['illness_severity', 'patient_summary', 'situation', 'contingency']) if (typeof n[k] === 'string') it[k] = n[k].slice(0, 3000);
    if (typeof n.reviewed === 'boolean') it.reviewed = n.reviewed;
    if (['patient_summary', 'situation', 'illness_severity'].some(k => n[k] !== undefined && n[k] !== undefined)) it.auto_generated = it.auto_generated && !n.edited; }
  tx(() => { revise(old, d, u); audit(u, 'handover.update', id); });
}
function handoverAction(id, action, body, u) {
  const old = getCur(id); if (!old || old.type !== 'handover') throw new HttpErr(404, 'Handover not found');
  const d = JSON.parse(JSON.stringify(old.data));
  if (action === 'refresh') { // rebuild auto fields from current data (drafts only), keeps doctor review ticks off
    if (d.outgoing_id !== u.id || d.status !== 'draft') throw forbid();
    const cur = patientsCur().filter(p => p.data.status !== 'Discharged'); const ids = d.items.map(i => i.patient_id);
    d.items = cur.filter(p => ids.includes(p.root)).map(buildItem); tx(() => { revise(old, d, u); audit(u, 'handover.refresh', id); }); return;
  }
  if (action === 'approve') {
    if (d.outgoing_id !== u.id) throw forbid('Only the outgoing doctor can approve'); need(u, 'write');
    if (d.status !== 'draft') throw bad('Already approved');
    if (!d.items.every(i => i.reviewed)) throw bad('Review and tick every patient before approving');
    d.status = 'approved'; d.approved_at = nowIso(); d.approved_by = u.id;
    tx(() => {
      // carry forward unfinished tasks: original creation date kept, tasks assigned to the outgoing doctor move to the incoming doctor
      for (const it of d.items) for (const a of it.action_list) {
        const t = getCur(a.id); if (!t || !['Pending', 'In progress'].includes(t.data.status)) continue;
        const nd = Object.assign({}, t.data, { carried: (t.data.carried || []).concat([{ handover: id, shift: d.shift, shift_at: d.shift_at, at: nowIso() }]) });
        if (!nd.assigned_to || nd.assigned_to === d.outgoing_id) nd.assigned_to = d.incoming_id;
        revise(t, nd, u);
      }
      revise(old, d, u);
      for (const it of d.items) autoEvent(it.patient_id, 'Handover', `Handover approved by ${u.name} to ${userName(d.incoming_id)} (${d.shift} shift)`, u);
      notify(d.incoming_id, `Handover from ${u.name} is ready (${d.items.length} patients)`, '#/handover/' + id);
      audit(u, 'handover.approve', id);
    }); return;
  }
  if (action === 'ack') {
    if (d.incoming_id !== u.id) throw forbid('Only the incoming doctor can acknowledge'); if (d.status !== 'approved') throw bad('Not ready for acknowledgement');
    const it = d.items.find(i => i.patient_id === body.patient_id); if (!it) throw bad('Patient not in handover');
    if (it.ack_at) throw bad('Already acknowledged');
    it.ack_by = u.id; it.ack_at = nowIso(); if (typeof body.synthesis === 'string') it.synthesis = body.synthesis.slice(0, 1000);
    if (d.items.every(i => i.ack_at)) { d.status = 'completed'; d.completed_at = nowIso(); }
    tx(() => { revise(old, d, u); autoEvent(it.patient_id, 'Handover', `Handover received by ${u.name}`, u); audit(u, 'handover.ack', id, it.name); if (d.status === 'completed') notify(d.outgoing_id, 'Handover fully acknowledged by ' + u.name, '#/handover/' + id); }); return;
  }
  throw bad('Unknown action');
}

// ---------- auth & HTTP ----------
const cookieSecure = process.env.MEDFLOW_TLS_CERT || process.env.MEDFLOW_SECURE_COOKIE ? '; Secure' : '';
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
function sessionUser(req) {
  const m = /(?:^|; )mf_sid=([a-f0-9]{64})/.exec(req.headers.cookie || ''); if (!m) return null;
  const s = q1('SELECT * FROM sessions WHERE token_hash=?', sha(m[1])); if (!s) return null;
  const t = Date.now(); if (t - s.last > IDLE_MS || t - s.created > ABS_MS) { run('DELETE FROM sessions WHERE token_hash=?', s.token_hash); return null; }
  run('UPDATE sessions SET last=? WHERE token_hash=?', t, s.token_hash);
  const u = q1('SELECT * FROM users WHERE id=? AND active=1', s.user_id); if (u) u._sid = s.token_hash; return u;
}
const pub = u => ({ id: u.id, username: u.username, name: u.name, role: u.role, perms: S.roles[u.role].perms });
const loginHits = new Map();
function login(req, body, ip) {
  const h = (loginHits.get(ip) || []).filter(t => Date.now() - t < 600e3); if (h.length >= 30) throw new HttpErr(429, 'Too many attempts. Wait a few minutes.');
  h.push(Date.now()); loginHits.set(ip, h);
  const u = q1('SELECT * FROM users WHERE username=?', String(body.username || '').toLowerCase().trim());
  if (u && u.locked_until > Date.now()) throw new HttpErr(429, 'Account temporarily locked. Try again later.');
  if (!u || !u.active || !checkPw(String(body.password || ''), u.pass)) {
    if (u) { const f = u.fails + 1; run('UPDATE users SET fails=?, locked_until=? WHERE id=?', f >= 5 ? 0 : f, f >= 5 ? Date.now() + 10 * 60e3 : 0, u.id); }
    audit(u || null, 'login.fail', null, body.username, ip); throw new HttpErr(401, 'Wrong username or password');
  }
  run('UPDATE users SET fails=0, locked_until=0 WHERE id=?', u.id);
  const tok = crypto.randomBytes(32).toString('hex'); run('INSERT INTO sessions VALUES(?,?,?,?)', sha(tok), u.id, Date.now(), Date.now());
  audit(u, 'login', null, null, ip);
  return { u, cookie: `mf_sid=${tok}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${ABS_MS / 1000}${cookieSecure}` };
}
function bootstrap(u) {
  const recs = q("SELECT * FROM records WHERE current=1 AND type NOT IN ('patient','handover')").map(parse);
  const hos = q("SELECT * FROM records WHERE current=1 AND type='handover'").map(parse).filter(h => can(u, 'audit') || [h.data.outgoing_id, h.data.incoming_id].includes(u.id));
  return { me: pub(u), now: nowIso(), beds: BEDS, users: q("SELECT id,username,name,role,active FROM users WHERE role!='admin' AND active=1").concat(can(u, 'users') ? q("SELECT id,username,name,role,active FROM users WHERE role='admin' OR active=0") : []),
    patients: patientsCur(), records: recs, handovers: hos, notifications: q('SELECT id,text,link,at,read FROM notifications WHERE user_id=? ORDER BY at DESC LIMIT 40', u.id),
    schema: { types: S.types, patient: S.patient, alerts: S.alerts, roles: S.roles } };
}
function backup(tag) {
  const f = path.join(DATA, 'backups', 'medflow-' + new Date().toISOString().replace(/[:.]/g, '-') + (tag ? '-' + tag : '') + '.db');
  db.exec('PRAGMA wal_checkpoint(TRUNCATE)'); db.exec(`VACUUM INTO '${f.replace(/'/g, "''")}'`);
  const key = process.env.MEDFLOW_BACKUP_KEY; let out = f;
  if (key) { const k = crypto.scryptSync(key, 'medflow-backup', 32), iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', k, iv);
    const enc = Buffer.concat([c.update(fs.readFileSync(f)), c.final()]); fs.writeFileSync(f + '.enc', Buffer.concat([iv, c.getAuthTag(), enc]), { mode: 0o600 }); fs.unlinkSync(f); out = f + '.enc'; }
  const all = fs.readdirSync(DATA + '/backups').sort(); for (const old of all.slice(0, Math.max(0, all.length - 30))) fs.unlinkSync(path.join(DATA, 'backups', old));
  return path.basename(out);
}

const ALLOWED_UPLOAD = { 'application/pdf': 1, 'image/png': 1, 'image/jpeg': 1 };
const MAGIC = { 'application/pdf': b => b.slice(0, 4).toString() === '%PDF', 'image/png': b => b[0] === 0x89 && b[1] === 0x50, 'image/jpeg': b => b[0] === 0xff && b[1] === 0xd8 };
const readBody = (req, max) => new Promise((ok, no) => { const ch = []; let n = 0; req.on('data', c => { n += c.length; if (n > max) { no(new HttpErr(413, 'Too large')); req.destroy(); } else ch.push(c); }); req.on('end', () => ok(Buffer.concat(ch))); req.on('error', no); });
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.json': 'application/json' };
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; object-src 'self'" };
if (process.env.MEDFLOW_TLS_CERT) HEADERS['Strict-Transport-Security'] = 'max-age=31536000';
const json = (res, code, obj, extra) => { res.writeHead(code, Object.assign({ 'Content-Type': 'application/json' }, HEADERS, extra)); res.end(JSON.stringify(obj)); };

async function handle(req, res) {
  const url = new URL(req.url, 'http://x'), p = url.pathname, ip = (process.env.MEDFLOW_TRUST_PROXY && String(req.headers['x-forwarded-for'] || '').split(',').pop().trim()) || req.socket.remoteAddress;
  if (!p.startsWith('/api/')) { // static
    const f = path.normalize(path.join(__dirname, 'public', p === '/' ? 'index.html' : p)); if (!f.startsWith(path.join(__dirname, 'public'))) { res.writeHead(403); return res.end(); }
    return fs.readFile(f, (e, b) => { if (e) { res.writeHead(404, HEADERS); return res.end('Not found'); } res.writeHead(200, Object.assign({ 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream' }, HEADERS)); res.end(b); });
  }
  const mut = req.method !== 'GET';
  if (mut && req.headers['x-requested-with'] !== 'medflow') throw new HttpErr(403, 'Missing request header');
  if (p === '/api/login' && req.method === 'POST') { const b = JSON.parse((await readBody(req, 4096)).toString() || '{}'); const r = login(req, b, ip); return json(res, 200, { ok: true, me: pub(r.u) }, { 'Set-Cookie': r.cookie }); }
  const u = sessionUser(req); if (!u) throw new HttpErr(401, 'Please sign in');
  if (p === '/api/logout') { run('DELETE FROM sessions WHERE token_hash=?', u._sid); audit(u, 'logout'); return json(res, 200, { ok: true }, { 'Set-Cookie': 'mf_sid=; Max-Age=0; Path=/' }); }
  if (p === '/api/events') { res.writeHead(200, Object.assign({ 'Content-Type': 'text/event-stream', Connection: 'keep-alive' }, HEADERS)); res.write('retry: 3000\n\n'); const c = { res, uid: u.id }; clients.add(c); req.on('close', () => clients.delete(c)); return; }
  if (p === '/api/bootstrap') return json(res, 200, bootstrap(u));
  let m;
  const body = mut && req.headers['content-type'] !== 'application/octet-stream' ? JSON.parse((await readBody(req, 1e6)).toString() || '{}') : {};
  const done = (obj) => { json(res, 200, Object.assign({ ok: true }, obj)); broadcast({ t: 'change', by: u.id }); };
  if (p === '/api/patients' && req.method === 'POST') return done({ id: createPatient(body, u) });
  if ((m = /^\/api\/patients\/([\w-]+)$/.exec(p)) && req.method === 'PUT') { updatePatient(m[1], body, u); return done({}); }
  if ((m = /^\/api\/patients\/([\w-]+)\/view$/.exec(p)) && req.method === 'POST') { need(u, 'read'); audit(u, 'patient.view', m[1]); return json(res, 200, { ok: true }); }
  if (p === '/api/records' && req.method === 'POST') return done({ id: createRecord(body, u) });
  if ((m = /^\/api\/records\/([\w-]+)$/.exec(p)) && req.method === 'PUT') { updateRecord(m[1], body, u); return done({}); }
  if ((m = /^\/api\/records\/([\w-]+)\/history$/.exec(p)) && req.method === 'GET') { need(u, 'read'); return json(res, 200, { versions: q('SELECT * FROM records WHERE root_id=? ORDER BY version', m[1]).map(parse).map(r => Object.assign(r, { by_name: userName(r.by) })) }); }
  if ((m = /^\/api\/records\/([\w-]+)\/(submit|sign)$/.exec(p)) && req.method === 'POST') { noteAction(m[1], m[2], u); return done({}); }
  if (p === '/api/handovers' && req.method === 'POST') return done({ id: createHandover(body, u) });
  if ((m = /^\/api\/handovers\/([\w-]+)$/.exec(p)) && req.method === 'PUT') { updateHandover(m[1], body, u); return done({}); }
  if ((m = /^\/api\/handovers\/([\w-]+)\/(approve|ack|refresh)$/.exec(p)) && req.method === 'POST') { handoverAction(m[1], m[2], body, u); return done({}); }
  if (p === '/api/notifications/read' && req.method === 'POST') { run('UPDATE notifications SET read=1 WHERE user_id=?', u.id); return json(res, 200, { ok: true }); }
  if (p === '/api/password' && req.method === 'POST') { const me = q1('SELECT * FROM users WHERE id=?', u.id); if (!checkPw(String(body.current || ''), me.pass)) throw bad('Current password is wrong'); pwPolicy(body.next); run('UPDATE users SET pass=? WHERE id=?', hashPw(body.next), u.id); run('DELETE FROM sessions WHERE user_id=? AND token_hash!=?', u.id, u._sid); audit(u, 'password.change'); return json(res, 200, { ok: true }); }
  if (p === '/api/upload' && req.method === 'POST') { // raw body; headers: x-filename, x-record, content-type via x-mime
    need(u, 'write'); const mime = req.headers['x-mime'], rec = getCur(req.headers['x-record']);
    if (!ALLOWED_UPLOAD[mime] || !rec || rec.type !== 'imaging') throw bad('Only PDF/PNG/JPEG attached to an imaging record');
    const buf = await readBody(req, 8e6); if (!MAGIC[mime](buf)) throw bad('File content does not match its type');
    const fid = uid(); fs.writeFileSync(path.join(DATA, 'files', fid), buf, { mode: 0o600 });
    const name = decodeURIComponent(String(req.headers['x-filename'] || 'file')).replace(/[^\w. -]/g, '_').slice(0, 80);
    run('INSERT INTO files VALUES(?,?,?,?,?,?,?,?)', fid, name, mime, buf.length, rec.patient_id, rec.root, u.id, nowIso());
    const d = Object.assign({}, rec.data, { attachment: { id: fid, name, mime, size: buf.length } }); tx(() => { revise(rec, d, u); audit(u, 'file.upload', fid, name); }); return done({ id: fid });
  }
  if ((m = /^\/api\/files\/([\w-]+)$/.exec(p)) && req.method === 'GET') { need(u, 'read'); const f = q1('SELECT * FROM files WHERE id=?', m[1]); if (!f) throw new HttpErr(404, 'No such file'); audit(u, 'file.view', f.id, f.name); res.writeHead(200, Object.assign({ 'Content-Type': f.mime, 'Content-Disposition': 'inline; filename="' + f.name + '"' }, HEADERS)); return res.end(fs.readFileSync(path.join(DATA, 'files', f.id))); }
  // admin
  if (p === '/api/admin/users' && req.method === 'POST') { need(u, 'users');
    if (!S.roles[body.role]) throw bad('Unknown role'); pwPolicy(body.password); const un = String(body.username || '').toLowerCase().trim(); if (!/^[a-z0-9._-]{3,30}$/.test(un) || !body.name) throw bad('Username (3-30 letters/digits) and name are required');
    if (q1('SELECT 1 x FROM users WHERE username=?', un)) throw bad('Username taken'); const id = uid();
    run('INSERT INTO users(id,username,name,role,pass,created_at) VALUES(?,?,?,?,?,?)', id, un, String(body.name).slice(0, 80), body.role, hashPw(body.password), nowIso()); audit(u, 'user.create', id, un + ' ' + body.role); return done({ id }); }
  if ((m = /^\/api\/admin\/users\/([\w-]+)$/.exec(p)) && req.method === 'PUT') { need(u, 'users'); const t = q1('SELECT * FROM users WHERE id=?', m[1]); if (!t) throw new HttpErr(404, 'No user');
    if (t.id === u.id && (body.active === false || (body.role && body.role !== u.role))) throw bad('You cannot deactivate or demote yourself');
    if (body.role) { if (!S.roles[body.role]) throw bad('Unknown role'); run('UPDATE users SET role=? WHERE id=?', body.role, t.id); }
    if (typeof body.active === 'boolean') { run('UPDATE users SET active=? WHERE id=?', body.active ? 1 : 0, t.id); if (!body.active) run('DELETE FROM sessions WHERE user_id=?', t.id); }
    if (body.password) { pwPolicy(body.password); run('UPDATE users SET pass=?, fails=0, locked_until=0 WHERE id=?', hashPw(body.password), t.id); run('DELETE FROM sessions WHERE user_id=?', t.id); }
    audit(u, 'user.update', t.id, JSON.stringify({ role: body.role, active: body.active, pw: !!body.password })); return done({}); }
  if (p === '/api/admin/audit' && req.method === 'GET') { need(u, 'audit'); return json(res, 200, { rows: q('SELECT seq,at,username,action,target,detail,ip FROM audit ORDER BY seq DESC LIMIT 300'), chain: verifyAudit() }); }
  if (p === '/api/admin/backups') { need(u, 'users'); if (req.method === 'POST') { const f = backup('manual'); audit(u, 'backup.manual', f); } return json(res, 200, { files: fs.readdirSync(DATA + '/backups').sort().reverse() }); }
  throw new HttpErr(404, 'Not found');
}
const server = (process.env.MEDFLOW_TLS_CERT ? https.createServer({ cert: fs.readFileSync(process.env.MEDFLOW_TLS_CERT), key: fs.readFileSync(process.env.MEDFLOW_TLS_KEY) }, (a, b) => wrap(a, b)) : http.createServer((a, b) => wrap(a, b)));
function wrap(req, res) {
  handle(req, res).catch(e => {
    if (!(e instanceof HttpErr)) { console.error(e); e = e instanceof SyntaxError ? new HttpErr(400, 'Bad request') : new HttpErr(500, 'Server error'); }
    if (!res.headersSent) json(res, e.code, { ok: false, error: e.message });
  });
}
// due-task notifications (never completes anything)
function tick() {
  const tasks = q("SELECT * FROM records WHERE current=1 AND type='task'").map(parse).filter(t => ['Pending', 'In progress'].includes(t.data.status) && Date.parse(t.data.due) <= Date.now());
  for (const t of tasks) { const pt = getCur(t.patient_id); if (!pt || pt.data.status === 'Discharged') continue; const to = t.data.assigned_to || pt.data.doctor_id;
    notify(to, `Task due: ${t.data.text} (${pt.data.name})`, '#/patient/' + t.patient_id, 'due:' + t.root + ':' + t.data.due); }
  run('DELETE FROM sessions WHERE last < ?', Date.now() - ABS_MS);
}
module.exports = { db, q, q1, run, hashPw, audit, createPatient, createRecord, updateRecord, newRoot, BEDS, uid, nowIso, backup, tick, server, PORT, DATA, noteAction, revise, getCur, autoEvent, notify };
if (require.main === module) {
  if (!q1('SELECT 1 x FROM users LIMIT 1')) require('./seed').run(process.argv.includes('--demo') || process.env.MEDFLOW_DEMO === '1');
  const stamp = fs.readdirSync(DATA + '/backups').length; if (!stamp) backup('startup');
  setInterval(tick, 30e3); setInterval(() => { try { backup(); } catch (e) { console.error('backup failed', e.message); } }, +(process.env.MEDFLOW_BACKUP_HOURS || 6) * 3600e3);
  server.listen(PORT, process.env.HOST || '127.0.0.1', () => console.log(`MEDFLOW running on ${process.env.MEDFLOW_TLS_CERT ? 'https' : 'http'}://${process.env.HOST || '127.0.0.1'}:${PORT}`));
}
