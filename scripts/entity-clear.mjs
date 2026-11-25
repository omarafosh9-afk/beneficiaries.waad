// يمسح كل مستفيدي جهة لإعادة رفعها من قائمة جديدة: حذف ناعم لكل السجلات مع تفريغ الدفعة والرقم والتسلسل العام،
// فيبدأ الاستيراد الجديد من الدفعة 1 والتسلسل 1. الجهة نفسها وحساباتها تبقى. نسخة احتياطية كاملة قبل التنفيذ.
// الاستخدام: node scripts/entity-clear.mjs --entity=الاسمنت [--apply]
import path from 'node:path';
import { openDb, tx, nowIso, DATA_DIR } from '../lib/db-node.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = process.argv.includes('--apply');
const q = arg('entity');
if (!q) throw new Error('حدد الجهة: --entity=الاسمنت');
const db = openDb();
const ent = db.prepare('SELECT id, name_ar FROM entities WHERE id = ? OR name_ar LIKE ?').get(Number(q) || -1, `%${q}%`);
if (!ent) throw new Error(`الجهة «${q}» غير موجودة`);
const s = db.prepare(`SELECT COUNT(*) n, SUM(deleted = 0) live, COUNT(photo_file) photos, SUM(review_status NOT IN ('pending')) reviewed,
  SUM(review_status IN ('forwarded','printed','delivered')) locked FROM beneficiaries WHERE entity_id = ?`).get(ent.id);
console.log(`الجهة: ${ent.name_ar}`, { 'كل السجلات': s.n, 'غير محذوفة': s.live, 'بصورة': s.photos, 'مراجَعة': s.reviewed, 'مرحّلة/مطبوعة': s.locked });
if (!apply) {
  console.log('تجربة فقط؛ أضف --apply للتنفيذ (حذف ناعم للكل).');
  process.exit(0);
}
const backup = path.join(DATA_DIR, `app.before-clear-${ent.id}-${Date.now()}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log(`نسخة احتياطية كاملة: ${backup}`);
const at = nowIso();
tx(db, () => {
  const ids = db.prepare('SELECT id FROM beneficiaries WHERE entity_id = ? AND deleted = 0').all(ent.id);
  const ev = db.prepare("INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, 'delete', 'deleted', '0', '1', ?, 'مسح الجهة لإعادة الرفع', ?)");
  for (const { id } of ids) ev.run(id, 'مسح الجهة لإعادة رفعها من قائمة جديدة', at);
  db.prepare('UPDATE beneficiaries SET deleted = 1, intake_batch = NULL, list_serial = NULL, seq = NULL, version = version + 1, updated_at = ? WHERE entity_id = ?').run(at, ent.id);
});
console.log(`تم: حُذف ${s.live} سجل من ${ent.name_ar}. الاستيراد الجديد يبدأ من الدفعة 1.`);
