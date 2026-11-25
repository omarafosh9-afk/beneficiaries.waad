// تراجع عن عملية جماعية من سجل التغييرات: كل عملية جماعية تُسجَّل أحداثها بنفس الوقت (at)، ولكل حدث القيمة قبل وبعد.
// --list: آخر العمليات (الوقت، المنفّذ، النوع، العدد). --at=<الوقت>: يعيد كل حقل إلى قيمته قبل العملية،
// فقط إن كانت قيمته الحالية ما زالت هي قيمة العملية (ما عُدّل بعدها يُترك ويُذكر).
// الاستخدام: node scripts/undo-events.mjs --list  |  node scripts/undo-events.mjs --at=2026-11-25T09:10:11.123Z [--apply]
import path from 'node:path';
import { openDb, tx, nowIso, DATA_DIR } from '../lib/db-node.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const apply = process.argv.includes('--apply');
const db = openDb();
// الحقول التي يمكن إعادتها من الحدث نفسه.
const FIELDS = new Set(['photo_file', 'seq', 'list_serial', 'relation', 'family_key', 'dob', 'name', 'job_no', 'legacy_status', 'deleted']);

if (process.argv.includes('--list')) {
  const rows = db.prepare(`SELECT at, actor, action, field, COUNT(*) n, MIN(reason) sample FROM beneficiary_events
    WHERE at >= datetime('now', '-30 days') GROUP BY at, actor, action, field HAVING n >= 3 ORDER BY at DESC LIMIT 40`).all();
  for (const r of rows) console.log(`${r.at} | ${r.actor} | ${r.action}/${r.field || '—'} | ${r.n} | ${String(r.sample || '').slice(0, 70)}`);
  process.exit(0);
}

const at = arg('at');
if (!at) throw new Error('حدد --at=<الوقت> من --list');
const evs = db.prepare('SELECT * FROM beneficiary_events WHERE at = ? ORDER BY id DESC').all(at);
if (!evs.length) throw new Error('لا توجد أحداث بهذا الوقت.');
const skipped = [];
const norm = (v) => (v === null || v === undefined ? '' : String(v));
// الأحداث من الأحدث إلى الأقدم؛ «القيمة الحالية» تُتابع افتراضيًا، فسجل له حدثان (فقد صورة ثم أخذ أخرى) يعود لأقدم قيمة.
const virtual = new Map();
const final = new Map();
for (const e of evs) {
  const field = e.field === 'deleted' || e.action === 'delete' ? 'deleted' : e.field;
  if (!FIELDS.has(field)) { skipped.push(`#${e.beneficiary_id}: ${e.action}/${e.field || '—'} لا يُعاد تلقائيًا`); continue; }
  const k = `${e.beneficiary_id}|${field}`;
  const b = db.prepare('SELECT * FROM beneficiaries WHERE id = ?').get(e.beneficiary_id);
  if (!b) { skipped.push(`#${e.beneficiary_id}: غير موجود`); continue; }
  const cur = virtual.has(k) ? virtual.get(k) : norm(b[field]);
  if (cur !== norm(e.new_value)) { skipped.push(`${b.name}: ${field} تغيّر بعد العملية؛ يُترك`); continue; }
  const value = e.old_value === '' || e.old_value === null ? null : e.old_value;
  virtual.set(k, norm(value));
  final.set(k, { e, b, field, value, from: b[field] });
}
const list = [...final.values()].filter((p) => norm(p.from) !== norm(p.value));
console.log(`أحداث العملية: ${evs.length} · تُعاد: ${list.length} · تُترك: ${skipped.length}`);
for (const p of list.slice(0, 60)) console.log(`  ${p.b.name}: ${p.field} ${p.from || 'فارغ'} ← ${p.value ?? 'فارغ'}`);
if (list.length > 60) console.log(`  … و${list.length - 60} غيرها`);
for (const s of skipped.slice(0, 30)) console.log(`  تُترك: ${s}`);
if (!apply) {
  console.log('تجربة فقط؛ أضف --apply للتنفيذ.');
  process.exit(0);
}
const backup = path.join(DATA_DIR, `app.before-undo-${Date.now()}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log(`نسخة احتياطية: ${backup}`);
const now = nowIso();
tx(db, () => {
  for (const p of list) if (p.field === 'list_serial') db.prepare('UPDATE beneficiaries SET list_serial = NULL WHERE id = ?').run(p.b.id);
  for (const p of list) {
    db.prepare(`UPDATE beneficiaries SET ${p.field} = ?, version = version + 1, updated_at = ? WHERE id = ?`).run(p.value, now, p.b.id);
    db.prepare("INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, 'undo', ?, ?, ?, ?, 'تراجع عن عملية', ?)")
      .run(p.b.id, p.field, p.from ?? '', p.value ?? '', `تراجع عن عملية ${at}`, now);
  }
});
console.log(`تم: أُعيد ${list.length}.`);
