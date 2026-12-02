// حذف جهة بالكامل أو حذف صورها كلها (لإدارة TPA فقط، بكلمة المرور واسم الجهة).
// قبل التنفيذ: نسخة احتياطية كاملة من القاعدة، ومجلد الصور يُنقل إلى سلة المحذوفات (لا يُمحى) فيمكن استرجاعه.
import fs from 'node:fs';
import path from 'node:path';
import { getDb, nowIso, onCloudflare } from './db.js';
import { ENTITY_CODES, ENTITY_IDS, ENTITY_NAMES } from './derive.js';
import { STORAGE_DIR } from './photos.js';
import { checkPassword } from './session.js';
import { UserError } from './beneficiaries.js';

const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

async function verify(db, user, entityId, password, typedName) {
  if (onCloudflare()) throw new UserError('هذه العملية متاحة على السيرفر فقط.');
  const eid = Number(entityId);
  const name = ENTITY_NAMES[eid];
  if (!name) throw new UserError('الجهة غير موجودة.');
  const me = await db.get('SELECT password_hash FROM users WHERE id = ? AND active = 1', [user.id]);
  const p = String(password || '');
  if (!p) throw new UserError('أدخل كلمة مرور حسابك.');
  // مسافة زائدة عند اللصق لا تُفشل التحقق.
  if (!me || !(checkPassword(p, me.password_hash) || (p.trim() !== p && checkPassword(p.trim(), me.password_hash)))) {
    throw new UserError('كلمة المرور غير صحيحة (كلمة مرور الحساب الذي سجّلت به الدخول الآن).');
  }
  if (String(typedName || '').replace(/\s+/g, ' ').trim() !== name) throw new UserError(`اكتب اسم الجهة كما هو: «${name}».`);
  return { eid, name, code: ENTITY_CODES[eid] };
}

async function backup(db, tag) {
  const { DATA_DIR } = await import('./db-node.js');
  const file = path.join(DATA_DIR, `app.before-${tag}-${stamp()}.db`);
  await db.run(`VACUUM INTO '${file.replace(/'/g, "''")}'`);
  return file;
}

// ينقل مجلد صور الجهة إلى سلة المحذوفات بجانب القاعدة.
async function trashPhotos(code) {
  const dir = path.join(STORAGE_DIR, code);
  if (!code || !fs.existsSync(dir)) return { files: 0, trash: null };
  const { DATA_DIR } = await import('./db-node.js');
  const trash = path.join(DATA_DIR, 'trash', `${code}-${stamp()}`);
  fs.mkdirSync(path.dirname(trash), { recursive: true });
  const files = fs.readdirSync(dir).length;
  try {
    fs.renameSync(dir, trash);
  } catch {
    fs.cpSync(dir, trash, { recursive: true });
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return { files, trash };
}

export async function purgeSummary(entityId) {
  const db = await getDb();
  const eid = Number(entityId);
  const c = await db.get(
    `SELECT (SELECT COUNT(*) FROM beneficiaries WHERE entity_id = ?) b, (SELECT COUNT(photo_file) FROM beneficiaries WHERE entity_id = ?) p,
            (SELECT COUNT(*) FROM users WHERE entity_id = ?) u, (SELECT COUNT(*) FROM print_batches WHERE entity_id = ?) pb`, [eid, eid, eid, eid]
  );
  const dir = path.join(STORAGE_DIR, ENTITY_CODES[eid] || '_');
  return { beneficiaries: c.b, photos: c.p, users: c.u, printBatches: c.pb, files: fs.existsSync(dir) ? fs.readdirSync(dir).length : 0 };
}

// حذف صور الجهة كلها: تُفصل عن المستفيدين ويُنقل المجلد إلى السلة. البيانات تبقى.
export async function deleteEntityPhotos({ entityId, password, typedName }, user, actor) {
  const db = await getDb();
  const { eid, name, code } = await verify(db, user, entityId, password, typedName);
  const file = await backup(db, `photos-${code}`);
  const rows = await db.all('SELECT id, photo_file FROM beneficiaries WHERE entity_id = ? AND photo_file IS NOT NULL', [eid]);
  const at = nowIso();
  const stmts = [['UPDATE beneficiaries SET photo_file = NULL, version = version + 1, updated_at = ? WHERE entity_id = ? AND photo_file IS NOT NULL', [at, eid]]];
  for (const r of rows) {
    stmts.push([`INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, 'photo', 'photo_file', ?, '', ?, ?, ?)`,
      [r.id, r.photo_file, `حذف كل صور الجهة ${name}`, actor, at]]);
  }
  for (let i = 0; i < stmts.length; i += 500) await db.batch(stmts.slice(i, i + 500));
  const t = await trashPhotos(code);
  return { unlinked: rows.length, files: t.files, trash: t.trash, backup: file };
}

// حذف الجهة بالكامل: المستفيدون وسجلاتهم، وحساباتها، ودفعات طباعتها، والجهة نفسها، وصورها إلى السلة.
export async function purgeEntity({ entityId, password, typedName }, user) {
  const db = await getDb();
  const { eid, code } = await verify(db, user, entityId, password, typedName);
  if (user.entityId === eid) throw new UserError('لا يمكن حذف الجهة المرتبطة بحسابك.');
  const file = await backup(db, `entity-${code}`);
  const counts = await purgeSummary(eid);
  const ids = `(SELECT id FROM beneficiaries WHERE entity_id = ${eid})`;
  await db.batch([
    [`DELETE FROM beneficiary_events WHERE beneficiary_id IN ${ids}`, []],
    [`DELETE FROM operation_items WHERE beneficiary_id IN ${ids}`, []],
    ['DELETE FROM operations WHERE entity_id = ?', [eid]],
    ['DELETE FROM beneficiaries WHERE entity_id = ?', [eid]],
    ['DELETE FROM print_batches WHERE entity_id = ?', [eid]],
    ['DELETE FROM users WHERE entity_id = ?', [eid]],
    ['DELETE FROM entities WHERE id = ?', [eid]],
  ]);
  const t = await trashPhotos(code);
  delete ENTITY_IDS[code];
  delete ENTITY_CODES[eid];
  delete ENTITY_NAMES[eid];
  return { ...counts, trash: t.trash, backup: file };
}
