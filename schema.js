'use strict';
// Single source of truth for record types: used by the server validator and sent to the client to build forms.
const O2 = ['Room air', 'Nasal cannula', 'Simple mask', 'Venturi mask', 'Non-rebreather', 'HFNC', 'CPAP', 'BiPAP', 'Invasive ventilation'];
const types = {
  vital: { fields: [
    { k: 'at', t: 'datetime', req: 1 },
    { k: 'sbp', t: 'num', min: 30, max: 300 }, { k: 'dbp', t: 'num', min: 15, max: 200 },
    { k: 'hr', t: 'num', min: 10, max: 300 }, { k: 'rr', t: 'num', min: 2, max: 80 },
    { k: 'temp', t: 'num', min: 25, max: 45 }, { k: 'spo2', t: 'num', min: 30, max: 100 },
    { k: 'glucose', t: 'num', min: 5, max: 2000 }, { k: 'gcs', t: 'num', min: 3, max: 15 },
    { k: 'o2_device', t: 'enum', opts: O2 }, { k: 'o2_flow', t: 'text', max: 60 }], oneOf: ['sbp', 'hr', 'rr', 'temp', 'spo2', 'glucose', 'gcs'] },
  lab: { fields: [
    { k: 'category', t: 'enum', req: 1, opts: ['CBC', 'Kidney function', 'Liver function', 'Electrolytes', 'ABG / VBG', 'Coagulation', 'Inflammatory markers', 'Cardiac markers', 'Glucose / HbA1c', 'Urine analysis', 'Cultures', 'Other'] },
    { k: 'test', t: 'text', req: 1, max: 80 }, { k: 'at', t: 'datetime', req: 1 },
    { k: 'result', t: 'text', max: 200 }, { k: 'unit', t: 'text', max: 30 },
    { k: 'ref_low', t: 'num' }, { k: 'ref_high', t: 'num' },
    { k: 'status', t: 'enum', req: 1, opts: ['Requested', 'Collected', 'Pending', 'Result available', 'Reviewed', 'Follow-up required'] },
    { k: 'interpretation', t: 'area', max: 1000 }, { k: 'requested_by', t: 'user' }] },
  imaging: { fields: [
    { k: 'modality', t: 'enum', req: 1, opts: ['Chest X-ray', 'Abdominal ultrasound', 'CT', 'MRI', 'Echocardiography', 'Doppler', 'Other'] },
    { k: 'study', t: 'text', req: 1, max: 120 }, { k: 'at', t: 'datetime', req: 1 },
    { k: 'status', t: 'enum', req: 1, opts: ['Requested', 'Done', 'Pending', 'Result available', 'Reviewed', 'Follow-up required'] },
    { k: 'report', t: 'area', max: 4000 }, { k: 'requested_by', t: 'user' }] },
  med: { fields: [
    { k: 'generic', t: 'text', req: 1, max: 80 }, { k: 'brand', t: 'text', max: 80 },
    { k: 'dose', t: 'text', req: 1, max: 40 },
    { k: 'route', t: 'enum', req: 1, opts: ['PO', 'IV', 'IM', 'SC', 'Inhaled', 'Topical', 'PR', 'SL', 'Other'] },
    { k: 'frequency', t: 'text', req: 1, max: 40 }, { k: 'start', t: 'date', req: 1 }, { k: 'duration', t: 'text', max: 40 },
    { k: 'indication', t: 'text', max: 200 }, { k: 'prescriber', t: 'user' },
    { k: 'status', t: 'enum', req: 1, opts: ['Active', 'Stopped', 'Needs review'] },
    { k: 'antibiotic', t: 'bool' }, { k: 'high_risk', t: 'bool' }, { k: 'change_note', t: 'text', max: 300 }] },
  task: { fields: [
    { k: 'text', t: 'text', req: 1, max: 300 },
    { k: 'priority', t: 'enum', req: 1, opts: ['Routine', 'Urgent', 'Critical'] },
    { k: 'assigned_to', t: 'user' }, { k: 'due', t: 'datetime', req: 1 },
    { k: 'status', t: 'enum', req: 1, opts: ['Pending', 'In progress', 'Completed', 'Cancelled'] },
    { k: 'completion_notes', t: 'text', max: 600 }] },
  note: { fields: [
    { k: 'date', t: 'datetime', req: 1 },
    { k: 's', t: 'area', max: 4000 }, { k: 'o', t: 'area', max: 4000 }, { k: 'a', t: 'area', max: 4000 }, { k: 'p', t: 'area', max: 4000 },
    { k: 'response', t: 'area', max: 2000 }, { k: 'next_review', t: 'text', max: 300 }], oneOf: ['s', 'o', 'a', 'p'] },
  event: { fields: [
    { k: 'kind', t: 'enum', req: 1, opts: ['Consultation', 'Clinical deterioration', 'Important event', 'Other'] },
    { k: 'text', t: 'text', req: 1, max: 500 }, { k: 'at', t: 'datetime', req: 1 }] },
};
const patient = { fields: [
  { k: 'name', t: 'text', req: 1, max: 100 }, { k: 'mrn', t: 'text', req: 1, max: 40 },
  { k: 'age', t: 'num', req: 1, min: 0, max: 130 }, { k: 'sex', t: 'enum', req: 1, opts: ['M', 'F'] },
  { k: 'bed', t: 'text', max: 10 },
  { k: 'dx_admission', t: 'text', req: 1, max: 300 }, { k: 'dx_working', t: 'text', max: 300 },
  { k: 'comorbid', t: 'area', max: 1500 }, { k: 'history', t: 'area', max: 3000 }, { k: 'surgical', t: 'area', max: 1500 },
  { k: 'drug_hx', t: 'area', max: 1500 }, { k: 'allergies', t: 'area', max: 500 }, { k: 'condition', t: 'area', max: 1500 },
  { k: 'severity', t: 'enum', req: 1, opts: ['Stable', 'Watch', 'Unstable', 'Critical'] },
  { k: 'doctor_id', t: 'user' }, { k: 'admitted_at', t: 'datetime' },
  { k: 'status', t: 'enum', req: 1, opts: ['Admitted', 'Awaiting discharge', 'Discharged'] },
  { k: 'exam_general', t: 'area', max: 2000 }, { k: 'exam_cvs', t: 'area', max: 2000 }, { k: 'exam_resp', t: 'area', max: 2000 },
  { k: 'exam_abd', t: 'area', max: 2000 }, { k: 'exam_neuro', t: 'area', max: 2000 }, { k: 'exam_limbs', t: 'area', max: 2000 }, { k: 'exam_other', t: 'area', max: 2000 },
  { k: 'mx_fluids', t: 'area', max: 1000 }, { k: 'mx_oxygen', t: 'area', max: 1000 }, { k: 'mx_procedures', t: 'area', max: 1500 },
  { k: 'mx_nutrition', t: 'area', max: 1000 }, { k: 'mx_support', t: 'area', max: 1500 },
  { k: 'dc_summary', t: 'area', max: 6000 }, { k: 'dc_followup', t: 'area', max: 2000 }] };
// Display alerts only (not diagnoses). Early-warning style thresholds, editable here.
const alerts = [
  { k: 'spo2', op: '<', v: 92, label: 'SpO2 < 92%' }, { k: 'sbp', op: '<', v: 90, label: 'SBP < 90' },
  { k: 'hr', op: '>', v: 130, label: 'HR > 130' }, { k: 'hr', op: '<', v: 45, label: 'HR < 45' },
  { k: 'rr', op: '>', v: 25, label: 'RR > 25' }, { k: 'temp', op: '>', v: 38.5, label: 'Temp > 38.5' },
  { k: 'gcs', op: '<', v: 13, label: 'GCS < 13' }, { k: 'glucose', op: '<', v: 70, label: 'Glucose < 70' }];
const roles = {
  admin: { label: 'Administrator', perms: ['read', 'users', 'audit'] },
  head: { label: 'Department Head', perms: ['read', 'write', 'sign', 'discharge', 'admit', 'audit'] },
  consultant: { label: 'Senior Consultant', perms: ['read', 'write', 'sign', 'discharge', 'admit'] },
  registrar: { label: 'Registrar / Resident', perms: ['read', 'write', 'sign', 'admit'] },
  junior: { label: 'Junior Doctor', perms: ['read', 'write'] } };

function validate(spec, input, partial) {
  const out = {}; const errs = [];
  for (const f of spec.fields) {
    let v = input[f.k];
    if (v === undefined || v === null || v === '') { if (f.req && !partial) errs.push(f.k + ' is required'); continue; }
    if (f.t === 'num') { v = Number(v); if (!Number.isFinite(v)) { errs.push(f.k + ' must be a number'); continue; } if (f.min !== undefined && v < f.min || f.max !== undefined && v > f.max) { errs.push(f.k + ' out of range'); continue; } }
    else if (f.t === 'bool') v = v === true || v === 'true' || v === 1;
    else if (f.t === 'enum') { if (!f.opts.includes(v)) { errs.push(f.k + ' invalid'); continue; } }
    else if (f.t === 'datetime' || f.t === 'date') { if (isNaN(Date.parse(v))) { errs.push(f.k + ' invalid date'); continue; } v = String(v); }
    else { v = String(v); if (f.max && v.length > f.max) { errs.push(f.k + ' too long'); continue; } }
    out[f.k] = v;
  }
  if (spec.oneOf && !partial && !spec.oneOf.some(k => out[k] !== undefined)) errs.push('at least one of: ' + spec.oneOf.join(', '));
  return { out, errs };
}
function alertsFor(v) {
  if (!v) return [];
  return alerts.filter(a => v[a.k] !== undefined && v[a.k] !== null && (a.op === '<' ? v[a.k] < a.v : v[a.k] > a.v)).map(a => a.label);
}
function labFlag(d) {
  if (d.result === undefined || d.result === '') return 'none'; // a missing result is never "normal"
  const n = Number(d.result);
  if (!Number.isFinite(n) || (d.ref_low === undefined && d.ref_high === undefined)) return 'unknown';
  if (d.ref_low !== undefined && n < d.ref_low) return 'low';
  if (d.ref_high !== undefined && n > d.ref_high) return 'high';
  return 'normal';
}
module.exports = { types, patient, alerts, roles, validate, alertsFor, labFlag };
