// سجل العمليات الجماعية: تُلتقط حقول المستفيدين قبل العملية وبعدها، ويُحفظ لكل سجل تغيّر ما قبل وما بعد،
// فيمكن مراجعة العملية والتراجع عنها. التراجع آمن: سجل عُدّل بعد العملية (قيمته الحالية ≠ «بعد») لا يُلمس ويُذكر.
import { getDb, nowIso } from './db.js';
import { ENTITY_NAMES } from './derive.js';
import { UserError } from './beneficiaries.js';

const FIELDS = ['family_key', 'job_no', 'employee_name', 'name', 'relation', 'dob', 'national_id', 'phone', 'review_status', 'review_note',
  'modified_reason', 'legacy_status', 'status_reason', 'intake_batch', 'list_serial', 'seq', 'printed_at', 'previous_seq', 'previous_seq_saved', 'photo_file', 'deleted', 'search_key'];
// أسماء الحقول بالعربية لعرض التفاصيل (search_key داخلي لا يُعرض).
export const FIELD_AR = {
  family_key: 'العائلة', job_no: 'الرقم الوظيفي', employee_name: 'الموظف', name: 'الاسم', relation: 'الصلة', dob: 'المواليد',
  national_id: 'الرقم الوطني', phone: 'الهاتف', review_status: 'حالة المراجعة', review_note: 'ملاحظة', modified_reason: 'سبب التعديل',
  legacy_status: 'حالة المستفيد', status_reason: 'سبب الإيقاف', intake_batch: 'الدفعة', list_serial: 'رقم القائمة', seq: 'التسلسل العام', printed_at: 'تاريخ الطباعة', previous_seq: 'التسلسل السابق', photo_file: 'الصورة', deleted: 'محذوف',
};

// النطاق: سجلات بعينها (ids)، أو جهة (entityId)، أو كل الجهات.
async function snapshot(db, { entityId, ids }) {
  const where = ids ? 'WHERE id IN (SELECT value FROM json_each(?))' : entityId ? 'WHERE entity_id = ?' : '';
  const params = ids ? [JSON.stringify(ids)] : entityId ? [entityId] : [];
  const rows = await db.all(`SELECT id, ${FIELDS.join(', ')} FROM beneficiaries ${where}`, params);
  return new Map(rows.map((r) => [r.id, r]));
}

// يشغّل fn ويسجّلها عملية واحدة قابلة للتراجع.
// ids: سجلات بعينها (عملية على فرد)؛ addedIds(result): من أُضيف فيها. بلا ids: الجهة كلها (entityId) أو كل الجهات.
// title نص أو دالة من النتيجة. db اختياري (للسكربتات).
export async function withOperation({ kind, title, entityId = null, ids = null, addedIds = null, actor, db: given }, fn) {
  const db = given || (await getDb());
  const scoped = ids || addedIds ? (ids || []).map(Number) : null;
  const before = await snapshot(db, { entityId, ids: scoped });
  const result = await fn();
  const extra = addedIds ? (addedIds(result) || []).map(Number).filter(Boolean) : [];
  const after = await snapshot(db, { entityId, ids: scoped && [...scoped, ...extra] });
  const items = [];
  for (const [id, a] of after) {
    const b = before.get(id);
    const changed = FIELDS.filter((f) => (b ? b[f] : undefined) !== a[f]);
    if (b && !changed.length) continue;
    const pick = (row) => Object.fromEntries((b ? changed : FIELDS).map((f) => [f, row[f] ?? null]));
    items.push({ id, name: a.name, before: b ? pick(b) : null, after: pick(a) });
  }
  if (!items.length) return result;
  const at = nowIso();
  const name = typeof title === 'function' ? title(result) : title;
  const ent = entityId || (await db.get('SELECT entity_id e FROM beneficiaries WHERE id = ?', [items[0].id]))?.e || null;
  const oneEntity = entityId || (scoped ? ent : null);
  const { lastRowId } = await db.run(
    'INSERT INTO operations (kind, title, entity_id, actor, at, count) VALUES (?, ?, ?, ?, ?, ?)', [kind, name, oneEntity, actor, at, items.length]
  );
  const stmts = items.map((x) => [
    'INSERT INTO operation_items (op_id, beneficiary_id, name, before, after) VALUES (?, ?, ?, ?, ?)',
    [lastRowId, x.id, x.name, x.before ? JSON.stringify(x.before) : null, JSON.stringify(x.after)],
  ]);
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  return result;
}

export async function listOperations({ limit = 200, kind = '', entityId = '' } = {}) {
  const where = [];
  const params = [];
  if (kind === 'bulk') where.push("kind NOT IN ('edit', 'move', 'add', 'delete', 'restore', 'return', 'status')");
  else if (kind) { where.push('kind = ?'); params.push(kind); }
  if (entityId) { where.push('entity_id = ?'); params.push(Number(entityId)); }
  const rows = await (await getDb()).all(
    `SELECT * FROM operations ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY id DESC LIMIT ?`, [...params, limit]
  );
  return rows.map((o) => ({ ...o, entity: o.entity_id ? ENTITY_NAMES[o.entity_id] || o.entity_id : 'كل الجهات', undoResult: o.undo_result ? JSON.parse(o.undo_result) : null }));
}

export async function operationDetails(opId) {
  const rows = await (await getDb()).all('SELECT beneficiary_id id, name, before, after FROM operation_items WHERE op_id = ? ORDER BY rowid LIMIT 1000', [Number(opId)]);
  return rows.map((r) => {
    const before = r.before ? JSON.parse(r.before) : null;
    const after = JSON.parse(r.after);
    const changes = before
      ? Object.keys(after).filter((f) => FIELD_AR[f]).map((f) => ({ field: FIELD_AR[f], before: before[f], after: after[f] }))
      : [{ field: 'إضافة', before: null, after: 'سجل جديد' }];
    return { id: r.id, name: r.name, changes };
  });
}

// التراجع: كل سجل قيمه الحالية = «بعد» يعود إلى «قبل»؛ المضاف يُحذف حذفًا ناعمًا؛ ما تغيّر بعدها يُترك ويُذكر.
export async function undoOperation(opId, actor) {
  const db = await getDb();
  const op = await db.get('SELECT * FROM operations WHERE id = ?', [Number(opId)]);
  if (!op) throw new UserError('العملية غير موجودة.');
  if (op.undone_at) throw new UserError('تم التراجع عن هذه العملية من قبل.');
  const items = await db.all('SELECT * FROM operation_items WHERE op_id = ?', [op.id]);
  // التراجع نفسه عملية مسجّلة، فيمكن التراجع عنه (إعادة).
  return withOperation(
    { kind: 'undo', title: `تراجع عن: ${op.title}`, entityId: op.entity_id, ids: items.map((i) => i.beneficiary_id), actor, db },
    () => applyUndo(db, op, items, actor)
  );
}

async function applyUndo(db, op, items, actor) {
  const at = nowIso();
  const conflicts = [];
  let restored = 0;
  // التسلسل يُصفَّر أولًا لمن سيعود رقمه، حتى لا يتعارض الفهرس الفريد أثناء التبديل.
  const plans = [];
  for (const it of items) {
    const after = JSON.parse(it.after);
    const before = it.before ? JSON.parse(it.before) : null;
    const cur = await db.get(`SELECT id, ${Object.keys(after).join(', ')} FROM beneficiaries WHERE id = ?`, [it.beneficiary_id]);
    if (!cur) { conflicts.push(`${it.name}: لم يعد موجودًا`); continue; }
    const stale = Object.keys(after).filter((f) => (cur[f] ?? null) !== (after[f] ?? null));
    if (stale.length) { conflicts.push(`${it.name}: عُدّل بعد العملية (${stale.map((f) => FIELD_AR[f] || f).join('، ')})`); continue; }
    plans.push({ it, target: before || { deleted: 1 } });
  }
  const stmts = [];
  for (const { target, it } of plans) if ('list_serial' in target) stmts.push(['UPDATE beneficiaries SET list_serial = NULL WHERE id = ?', [it.beneficiary_id]]);
  for (const { it, target } of plans) {
    const keys = Object.keys(target);
    stmts.push([`UPDATE beneficiaries SET ${keys.map((k) => `${k} = ?`).join(', ')}, version = version + 1, updated_at = ? WHERE id = ?`,
      [...keys.map((k) => target[k]), at, it.beneficiary_id]]);
    stmts.push([`INSERT INTO beneficiary_events (beneficiary_id, action, reason, actor, at) VALUES (?, 'undo', ?, ?, ?)`,
      [it.beneficiary_id, `تراجع عن العملية ${op.id}: ${op.title}`, actor, at]]);
    restored++;
  }
  if (stmts.length) await db.batch(stmts);
  const result = { restored, conflicts: conflicts.length, conflictList: conflicts.slice(0, 200) };
  await db.run('UPDATE operations SET undone_at = ?, undone_by = ?, undo_result = ? WHERE id = ?', [at, actor, JSON.stringify(result), op.id]);
  (await import('./gender.js')).forgetGender();
  return result;
}
