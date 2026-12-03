'use strict';
// Synthetic demo data only. No real patients.
exports.run = function (demo) {
  const M = require('./server'), crypto = require('crypto'), fs = require('fs'), path = require('path');
  const users = [['admin', 'System Administrator', 'admin'], ['head', 'Dr. Demo Head', 'head'], ['consultant', 'Dr. Demo Consultant', 'consultant'], ['registrar', 'Dr. Demo Registrar', 'registrar'], ['junior1', 'Dr. Demo Junior A', 'junior'], ['junior2', 'Dr. Demo Junior B', 'junior']];
  const creds = []; const U = {};
  for (const [un, name, role] of users) {
    const sp = process.env.MEDFLOW_SEED_PASSWORD; if (sp && (sp.length < 10 || !/[a-z]/i.test(sp) || !/\d/.test(sp))) throw new Error('MEDFLOW_SEED_PASSWORD must be 10+ characters with letters and a digit');
    const pw = sp ? sp : demo ? 'Medflow!Demo1' : crypto.randomBytes(9).toString('base64url') + '7a'; const id = M.uid();
    M.run('INSERT INTO users(id,username,name,role,pass,created_at) VALUES(?,?,?,?,?,?)', id, un, name, role, M.hashPw(pw), M.nowIso()); U[un] = { id, username: un, name, role }; creds.push(`${un}\t${role}\t${pw}`);
  }
  if (!demo && !process.env.MEDFLOW_SEED_PASSWORD) { const f = path.join(M.DATA, 'INITIAL_CREDENTIALS.txt'); fs.writeFileSync(f, creds.join('\n') + '\n', { mode: 0o600 }); console.log('Initial credentials written to ' + f + ' (delete after first sign-in)'); }
  const H = n => new Date(Date.now() - n * 3600e3).toISOString();
  const docs = [U.registrar, U.junior1, U.junior2, U.consultant];
  const pts = [
    ['Demo Patient 01', 67, 'M', 'M01', 'Community-acquired pneumonia', 'CAP with type 1 respiratory failure', 'T2DM, HTN, COPD', 'Penicillin (rash)', 'Unstable', 'Febrile, productive cough, on 4 L/min oxygen.'],
    ['Demo Patient 02', 54, 'F', 'M02', 'Decompensated heart failure', 'HFrEF, acute decompensation', 'Ischaemic heart disease, AF', 'None known', 'Watch', 'Orthopnoea improving on IV furosemide.'],
    ['Demo Patient 03', 72, 'M', 'M03', 'Upper GI bleed', 'Bleeding duodenal ulcer, post-endoscopy', 'CKD stage 3, on aspirin', 'None known', 'Critical', 'Hb dropping, haemodynamically borderline.'],
    ['Demo Patient 04', 41, 'F', 'M04', 'Diabetic ketoacidosis', 'DKA resolving', 'Type 1 diabetes', 'Sulfa drugs', 'Watch', 'Ketones clearing, on insulin infusion.'],
    ['Demo Patient 05', 80, 'F', 'M05', 'Acute kidney injury', 'AKI stage 2, pre-renal', 'HTN, CKD', 'None known', 'Watch', 'Urine output improving after fluids.'],
    ['Demo Patient 06', 59, 'M', 'M06', 'Decompensated cirrhosis', 'Ascites with SBP', 'HCV cirrhosis', 'None known', 'Unstable', 'Febrile, abdominal tenderness, on antibiotics.'],
    ['Demo Patient 07', 33, 'F', 'M07', 'Pulmonary embolism', 'Acute PE, intermediate risk', 'OCP use', 'None known', 'Stable', 'On anticoagulation, mobilising.'],
    ['Demo Patient 08', 65, 'M', 'M08', 'Cellulitis, right leg', 'Cellulitis, improving', 'T2DM', 'None known', 'Stable', 'Erythema receding, afebrile 24h.'],
    ['Demo Patient 09', 47, 'M', 'M09', 'Acute pancreatitis', 'Gallstone pancreatitis', 'Gallstones', 'None known', 'Stable', 'Pain controlled, tolerating sips.'],
    ['Demo Patient 10', 76, 'F', 'M10', 'Stroke, left MCA territory', 'Ischaemic stroke, day 5', 'AF, HTN', 'None known', 'Stable', 'Awaiting rehabilitation placement.']];
  const ids = [];
  pts.forEach((p, i) => ids.push(M.createPatient({ name: p[0], mrn: 'DEMO-' + (1001 + i), age: p[1], sex: p[2], bed: p[3], dx_admission: p[4], dx_working: p[5], comorbid: p[6], allergies: p[7], severity: p[8], condition: p[9], doctor_id: docs[i % 4].id, admitted_at: H(24 * (2 + i % 5)),
    history: 'Synthetic demo history.', surgical: 'None recorded.', drug_hx: 'See medication list.', exam_general: 'Alert, comfortable at rest.', exam_cvs: 'S1 S2 normal, no murmur.', exam_resp: 'Bilateral air entry, basal crepitations where relevant.', exam_abd: 'Soft, non-tender unless noted.', exam_neuro: 'GCS 15, no new deficit.', exam_limbs: 'No oedema, calves soft.',
    mx_fluids: 'As per chart.', mx_oxygen: i === 0 ? 'Nasal cannula 4 L/min' : 'Room air', mx_nutrition: 'Oral diet', status: i === 9 ? 'Awaiting discharge' : 'Admitted' }, U.head)));
  const rec = (type, pid, data, u) => M.createRecord({ type, patient_id: pid, data }, u || U.registrar);
  ids.forEach((pid, i) => {
    for (let k = 4; k >= 0; k--) { // vitals every 8h, with drift for the sicker patients
      const sick = [0, 2, 5].includes(i), a = sick ? k * 0.6 : 0;
      rec('vital', pid, { at: H(k * 8 + 1), sbp: Math.round((sick && i === 2 ? 98 : 124) - (sick ? (4 - k) * (i === 2 ? 4 : 0) : 0) + (i % 3)), dbp: 72 + i, hr: Math.round(80 + (sick ? 28 - a * 2 : 6) + i), rr: Math.round(16 + (sick ? 10 - a : 2)), temp: +(36.7 + (i === 0 || i === 5 ? 1.7 - k * 0.2 : 0.2)).toFixed(1), spo2: Math.round(i === 0 ? 89 + (4 - k) : 97 - (i === 2 ? 1 : 0)), glucose: 110 + i * 12, gcs: 15, o2_device: i === 0 ? 'Nasal cannula' : 'Room air', o2_flow: i === 0 ? '4 L/min' : '' }, U.junior1);
    }
    const series = [['Kidney function', 'Creatinine', 'mg/dL', 0.6, 1.2, i === 4 ? [2.6, 2.2, 1.9, 1.6, 1.4] : i === 2 ? [1.4, 1.5, 1.6, 1.6, 1.7] : [1.0, 1.0, 0.9, 1.0, 0.9]], ['CBC', 'Hemoglobin', 'g/dL', 12, 17, i === 2 ? [10.8, 9.6, 8.9, 8.1, 7.4] : [13.1, 13.0, 13.2, 12.9, 13.0]], ['CBC', 'WBC', 'x10^9/L', 4, 11, i === 0 || i === 5 ? [18.2, 16.5, 14.1, 12.7, 11.9] : [8.1, 7.9, 8.4, 7.7, 8.0]], ['Electrolytes', 'Potassium', 'mmol/L', 3.5, 5.1, i === 4 ? [5.9, 5.5, 5.2, 4.9, 4.6] : [4.2, 4.1, 4.3, 4.0, 4.2]], ['Inflammatory markers', 'CRP', 'mg/L', 0, 5, i === 0 || i === 5 || i === 7 ? [210, 180, 150, 110, 80] : [6, 5, 4, 4, 3]]];
    for (const [cat, test, unit, lo, hi, vals] of series) vals.forEach((v, j) => rec('lab', pid, { category: cat, test, at: H((4 - j) * 24 + 6), result: String(v), unit, ref_low: lo, ref_high: hi, status: 'Reviewed', requested_by: docs[i % 4].id }));
    rec('lab', pid, { category: 'CBC', test: 'Platelets', at: H(5), result: String(i === 5 ? 92 : 240), unit: 'x10^9/L', ref_low: 150, ref_high: 400, status: 'Result available' });
  });
  const lab = (i, t) => rec('lab', ids[i], Object.assign({ at: H(1), status: 'Pending' }, t));
  lab(0, { category: 'Cultures', test: 'Blood culture x2', status: 'Pending' }); lab(2, { category: 'CBC', test: 'Hemoglobin (repeat)', status: 'Requested' }); lab(3, { category: 'ABG / VBG', test: 'VBG pH', status: 'Collected' }); lab(5, { category: 'Cultures', test: 'Ascitic fluid culture', status: 'Pending' });
  rec('imaging', ids[0], { modality: 'Chest X-ray', study: 'CXR PA/AP', at: H(40), status: 'Reviewed', report: 'Right lower zone consolidation.' });
  rec('imaging', ids[1], { modality: 'Echocardiography', study: 'Transthoracic echo', at: H(20), status: 'Result available', report: 'LVEF approx. 30% (synthetic demo).' });
  rec('imaging', ids[5], { modality: 'Abdominal ultrasound', study: 'Abdomen and liver', at: H(10), status: 'Requested' });
  rec('imaging', ids[6], { modality: 'CT', study: 'CT pulmonary angiogram', at: H(70), status: 'Reviewed', report: 'Segmental filling defects, right lower lobe.' });
  const med = (i, m) => rec('med', ids[i], Object.assign({ start: H(48).slice(0, 10), status: 'Active', prescriber: docs[i % 4].id }, m));
  med(0, { generic: 'Ceftriaxone', dose: '2 g', route: 'IV', frequency: 'Once daily', indication: 'CAP', antibiotic: true, duration: '5 days' }); med(0, { generic: 'Insulin glargine', dose: '14 units', route: 'SC', frequency: 'At night', indication: 'T2DM', high_risk: true });
  med(1, { generic: 'Furosemide', dose: '40 mg', route: 'IV', frequency: 'Twice daily', indication: 'Volume overload', high_risk: false }); med(1, { generic: 'Apixaban', dose: '5 mg', route: 'PO', frequency: 'Twice daily', indication: 'AF', high_risk: true });
  med(2, { generic: 'Pantoprazole', dose: '80 mg bolus then 8 mg/h', route: 'IV', frequency: 'Infusion', indication: 'UGIB' }); med(2, { generic: 'Aspirin', dose: '75 mg', route: 'PO', frequency: 'Once daily', indication: 'IHD', status: 'Needs review', change_note: 'Held pending bleed review' });
  med(3, { generic: 'Insulin (soluble)', dose: 'Per protocol', route: 'IV', frequency: 'Infusion', indication: 'DKA', high_risk: true }); med(5, { generic: 'Piperacillin-tazobactam', dose: '4.5 g', route: 'IV', frequency: 'Three times daily', indication: 'SBP', antibiotic: true }); med(6, { generic: 'Enoxaparin', dose: '1 mg/kg', route: 'SC', frequency: 'Twice daily', indication: 'PE', high_risk: true });
  const task = (i, t, h, extra) => rec('task', ids[i], Object.assign({ text: t, priority: 'Routine', due: H(-h), status: 'Pending', assigned_to: docs[i % 4].id }, extra));
  task(0, 'Follow up blood culture', -3, { priority: 'Urgent' }); task(0, 'Reassess oxygen requirement', 2); task(2, 'Repeat CBC at 6 PM', -1, { priority: 'Critical' }); task(2, 'Review need for transfusion', 1, { priority: 'Critical', assigned_to: null });
  task(4, 'Review serum potassium after correction', 4); task(5, 'Follow up ascitic fluid culture', 6, { priority: 'Urgent' }); task(1, 'Review response to diuretics', 3); task(3, 'Check blood glucose', 1, { priority: 'Urgent' }); task(9, 'Follow up rehab consultation', 20, { assigned_to: null }); task(6, 'Review CT report with radiology', 8);
  const nt = (i, d) => { const id = rec('note', ids[i], Object.assign({ date: H(20) }, d), U.junior1); M.noteAction(id, 'submit', U.junior1); M.noteAction(id, 'sign', U.registrar); };
  nt(0, { s: 'Cough improving, less breathless.', o: 'T 38.1, SpO2 92% on 4 L, crackles right base.', a: 'CAP, improving slowly.', p: 'Continue ceftriaxone, repeat CRP, wean oxygen as tolerated.' });
  nt(2, { s: 'No further melaena overnight.', o: 'HR 112, BP 98/60. Hb 7.4.', a: 'UGIB, Hb falling.', p: 'Repeat CBC, cross-match, discuss with endoscopy team.' });
  M.createRecord({ type: 'note', patient_id: ids[1], data: { date: H(2), s: 'Draft: sleeping flat now.', o: 'Weight down 1.5 kg.' } }, U.junior1);
  M.createRecord({ type: 'event', patient_id: ids[2], data: { kind: 'Consultation', text: 'Gastroenterology reviewed: endoscopy done, high-risk ulcer treated.', at: H(30) } }, U.registrar);
  console.log(demo ? 'Seeded demo users (password Medflow!Demo1) and 10 synthetic patients.' : 'Seeded users with random passwords and 10 synthetic patients.');
};
