// تصحيح المواليد أو الصلة لعدة أشخاص بأرقامهم في الدفعة، مع التحقق من الاسم المتوقع. نسخة احتياطية قبل التنفيذ.
// الاستخدام: node scripts/field-set.mjs --entity=توسيالي --batch=1 401:dob=1989-06-08 381:relation=أم [--apply]
import path from 'node:path';
import { openDb, tx, nowIso, DATA_DIR, nodeAdapter } from '../lib/db-node.js';
import { withOperation } from '../lib/operations.js';
import { buildSearchKey } from '../lib/derive.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = process.argv.includes('--apply');
const q = arg('entity');
const batch = Number(arg('batch') || 1);
const RELS = new Set(['موظف أساسي', 'زوج', 'زوجة', 'ابن', 'ابنة', 'أب', 'أم']);
const changes = process.argv.slice(2).filter((a) => /^\d+:(dob|relation)=/.test(a)).map((a) => {
  const [, serial, field, value] = /^(\d+):(dob|relation)=(.+)$/.exec(a);
  if (field === 'dob' && !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error(`تاريخ غير صحيح: ${a} (الصيغة YYYY-MM-DD)`);
  if (field === 'relation' && !RELS.has(value)) throw new Error(`صلة غير معروفة: ${value}`);
  return { serial: Number(serial), field, value };
});
if (!q || !changes.length) throw new Error('الاستخدام: --entity=توسيالي 401:dob=1989-06-08 381:relation=أم [--apply]');
const db = openDb();
const ent = db.prepare('SELECT id, name_ar FROM entities WHERE id = ? OR name_ar LIKE ?').get(Number(q) || -1, `%${q}%`);
if (!ent) throw new Error(`الجهة «${q}» غير موجودة`);
const get = db.prepare('SELECT * FROM beneficiaries WHERE entity_id = ? AND intake_batch = ? AND list_serial = ? AND deleted = 0');
for (const c of changes) {
  c.b = get.get(ent.id, batch, c.serial);
  if (!c.b) throw new Error(`لا يوجد رقم ${c.serial} في الدفعة ${batch}`);
  console.log(`  ${c.serial} | ${c.b.name} | ${c.field === 'dob' ? 'المواليد' : 'الصلة'}: ${c.b[c.field] || 'فارغ'} ← ${c.value}`);
}
if (!apply) {
  console.log('تجربة فقط؛ أضف --apply للتنفيذ.');
  process.exit(0);
}
const backup = path.join(DATA_DIR, `app.before-fields-${ent.id}-${Date.now()}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log(`نسخة احتياطية: ${backup}`);
const TITLE = `تصحيح بيانات (سكريبت): ${changes.map((c) => `${c.b.name} ${c.field === 'dob' ? 'المواليد' : 'الصلة'}=${c.value}`).join('، ')}`;
const IDS = changes.map((c) => c.b.id);
const ACTOR = 'سكريبت التصحيح';
const at = nowIso();
// تُسجَّل في «سجل العمليات» فيمكن التراجع عنها من الواجهة.
await withOperation({ kind: 'script', title: TITLE, ids: IDS, actor: ACTOR, db: nodeAdapter(db) }, async () => tx(db, () => {
  for (const { b, field, value } of changes) {
    db.prepare(`UPDATE beneficiaries SET ${field} = ?, search_key = ?, version = version + 1, updated_at = ? WHERE id = ?`)
      .run(value, buildSearchKey({ ...b, [field]: value }), at, b.id);
    db.prepare("INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, 'edit', ?, ?, ?, 'تصحيح من الوثيقة', 'سكريبت التصحيح', ?)")
      .run(b.id, field, b[field] ?? '', value, at);
  }
}));
console.log(`تم: ${changes.length} تصحيح.`);
