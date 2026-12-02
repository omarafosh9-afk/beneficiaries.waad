// استرجاع جهة محذوفة (اسمها ورمزها) وحساباتها من نسخة احتياطية، بلا مستفيدين (الجهة تعود فارغة).
// الاستخدام: node scripts/entity-restore-meta.mjs                       ← يعرض النسخ الاحتياطية للحذف
//           node scripts/entity-restore-meta.mjs --from=<ملف النسخة> [--apply]
import fs from 'node:fs';
import path from 'node:path';
import { openDb, tx, DATA_DIR } from '../lib/db-node.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = process.argv.includes('--apply');
const from = arg('from');
if (!from) {
  const list = fs.readdirSync(DATA_DIR).filter((f) => f.startsWith('app.before-entity-')).sort();
  console.log(list.length ? list.map((f) => path.join(DATA_DIR, f)).join('\n') : 'لا توجد نسخ احتياطية لحذف جهة.');
  console.log('\nثم: --from=<الملف> (تجربة)، وأضف --apply للتنفيذ.');
  process.exit(0);
}
const src = openDb(path.isAbsolute(from) ? from : path.join(DATA_DIR, from));
const db = openDb();
const missing = src.prepare('SELECT * FROM entities').all().filter((e) => !db.prepare('SELECT 1 FROM entities WHERE id = ?').get(e.id));
// حسابات الجهات (المحذوفة أو التي أعيد إنشاؤها) غير الموجودة الآن.
const users = src.prepare('SELECT * FROM users WHERE entity_id IS NOT NULL').all()
  .filter((u) => !db.prepare('SELECT 1 FROM users WHERE id = ? OR username = ?').get(u.id, u.username));
if (!missing.length && !users.length) { console.log('كل جهات النسخة وحساباتها موجودة؛ لا شيء للاسترجاع.'); process.exit(0); }
for (const e of missing) console.log(`جهة: ${e.name_ar} (${e.code}) رقم ${e.id}`);
for (const u of users) console.log(`  حساب: ${u.username} — ${u.display_name}`);
if (!apply) { console.log('تجربة فقط؛ أضف --apply للتنفيذ.'); process.exit(0); }
const insert = (table, row) => {
  const cols = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((c) => row[c]));
};
tx(db, () => {
  for (const e of missing) insert('entities', e);
  for (const u of users) insert('users', u);
});
console.log(`تم: ${missing.length} جهة و${users.length} حساب (بكلمات مرورها السابقة). أعد تشغيل التطبيق: docker restart <الحاوية> أو update.sh`);
