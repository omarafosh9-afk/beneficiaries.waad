// يعيد بناء عائلة واحدة: الموظف وأفراده (بأرقام التسلسل في الدفعة) يصبحون عائلة مستقلة بمفتاح جديد.
// لا يمس الأسماء أو الصور أو المراجعة؛ يغيّر فقط العائلة والرقم الوظيفي واسم الموظف. نسخة احتياطية قبل التنفيذ.
// الاستخدام: node scripts/family-set.mjs --entity=توسيالي --batch=1 --head=360 --members=361-365 [--job=123] [--apply]
import path from 'node:path';
import { openDb, tx, nowIso, DATA_DIR, nodeAdapter } from '../lib/db-node.js';
import { withOperation } from '../lib/operations.js';
import { buildSearchKey } from '../lib/derive.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = process.argv.includes('--apply');
const q = arg('entity');
const batch = Number(arg('batch') || 1);
const head = Number(arg('head'));
const job = arg('job') || null;
const members = [];
for (const part of String(arg('members') || '').split(',').filter(Boolean)) {
  const [a, b] = part.split('-').map(Number);
  for (let i = a; i <= (b || a); i++) members.push(i);
}
if (!q || !head || !members.length) throw new Error('الاستخدام: --entity=توسيالي --head=360 --members=361-365 [--batch=1] [--job=..] [--apply]');

const db = openDb();
const ent = db.prepare('SELECT id, name_ar FROM entities WHERE id = ? OR name_ar LIKE ?').get(Number(q) || -1, `%${q}%`);
if (!ent) throw new Error(`الجهة «${q}» غير موجودة`);
const get = db.prepare('SELECT * FROM beneficiaries WHERE entity_id = ? AND intake_batch = ? AND list_serial = ? AND deleted = 0');
const h = get.get(ent.id, batch, head);
if (!h) throw new Error(`لا يوجد رقم ${head} في الدفعة ${batch}`);
const rows = [h, ...members.map((s) => get.get(ent.id, batch, s) || (() => { throw new Error(`لا يوجد رقم ${s}`); })())];
if (job) {
  const other = db.prepare('SELECT name FROM beneficiaries WHERE entity_id = ? AND deleted = 0 AND job_no = ? AND id NOT IN (' + rows.map(() => '?').join(',') + ')')
    .all(ent.id, job, ...rows.map((r) => r.id));
  if (other.length) throw new Error(`الرقم الوظيفي ${job} مستخدم عند: ${other.map((o) => o.name).join('، ')}`);
}
const key = job || `F${h.id}${Date.now().toString(36)}`;
console.log(`الجهة: ${ent.name_ar} · العائلة الجديدة: ${h.name} · الرقم الوظيفي: ${job || 'فارغ'}`);
for (const r of rows) console.log(`  ${r.list_serial} | ${r.name} | ${r.relation} | الموظف الحالي: ${r.employee_name || '—'} | الرقم: ${r.job_no || '—'}`);
if (h.relation !== 'موظف أساسي') console.log(`⚠ رقم ${head} صلته «${h.relation}» وليس موظفًا أساسيًا`);
if (!apply) {
  console.log('تجربة فقط؛ أضف --apply للتنفيذ.');
  process.exit(0);
}
const backup = path.join(DATA_DIR, `app.before-family-${ent.id}-${head}-${Date.now()}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log(`نسخة احتياطية: ${backup}`);
const TITLE = `إعادة بناء عائلة ${h.name} (سكريبت): ${rows.length} أفراد`;
const IDS = rows.map((r) => r.id);
const ACTOR = 'سكريبت العائلة';
const at = nowIso();
// تُسجَّل في «سجل العمليات» فيمكن التراجع عنها من الواجهة.
await withOperation({ kind: 'script', title: TITLE, ids: IDS, actor: ACTOR, db: nodeAdapter(db) }, async () => tx(db, () => {
  const up = db.prepare('UPDATE beneficiaries SET family_key = ?, job_no = ?, employee_name = ?, search_key = ?, version = version + 1, updated_at = ? WHERE id = ?');
  const ev = db.prepare("INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, 'merge', 'family_key', ?, ?, ?, 'سكريبت العائلة', ?)");
  for (const r of rows) {
    up.run(key, job, h.name, buildSearchKey({ ...r, job_no: job, employee_name: h.name }), at, r.id);
    ev.run(r.id, r.family_key, key, `إعادة بناء عائلة ${h.name}`, at);
  }
}));
console.log(`تم: ${rows.length} في عائلة ${h.name}.`);
