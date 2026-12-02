import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'purge-test-'));
process.env.DATA_DIR = dir;
process.env.STORAGE_DIR = path.join(dir, 'storage');
fs.mkdirSync(path.join(dir, 'storage', 'Jamarek'), { recursive: true });
fs.writeFileSync(path.join(dir, 'storage', 'Jamarek', 'a.webp'), 'x');

const { getDb, nowIso } = await import('../lib/db.js');
const { hashPassword } = await import('../lib/session.js');
const P = await import('../lib/entity-purge.js');
const db = await getDb();
const at = nowIso();
await db.run("INSERT INTO users (id, username, display_name, role, password_hash, created_at) VALUES (1, 'admin', 'مدير', 'tpa', ?, ?)", [hashPassword('secret1'), at]);
await db.run("INSERT INTO users (id, username, display_name, role, entity_id, password_hash, created_at) VALUES (2, 'jm', 'جمارك', 'entity', 3, ?, ?)", [hashPassword('x12345'), at]);
await db.batch([
  ["INSERT INTO beneficiaries (id, entity_id, family_key, name, relation, photo_file, deleted, search_key, updated_at) VALUES (10, 3, 'a', 'يوسف', 'موظف أساسي', 'a.webp', 0, 'يوسف', ?)", [at]],
  ["INSERT INTO beneficiaries (id, entity_id, family_key, name, relation, deleted, search_key, updated_at) VALUES (20, 2, 'b', 'سالم', 'موظف أساسي', 0, 'سالم', ?)", [at]],
  ["INSERT INTO beneficiary_events (beneficiary_id, action, actor, at) VALUES (10, 'edit', 't', ?)", [at]],
]);
const admin = { id: 1, role: 'tpa', entityId: null };

test('wrong password or name is refused', async () => {
  await assert.rejects(P.purgeEntity({ entityId: 3, password: 'bad', typedName: 'الجمارك' }, admin), /كلمة المرور/);
  await assert.rejects(P.purgeEntity({ entityId: 3, password: 'secret1', typedName: 'جمارك' }, admin), /اسم الجهة/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id = 3')).n, 1);
});

test('delete photos unlinks and moves folder to trash, keeps data', async () => {
  const r = await P.deleteEntityPhotos({ entityId: 3, password: 'secret1', typedName: 'الجمارك' }, admin, 'مدير');
  assert.equal(r.unlinked, 1);
  assert.ok(fs.existsSync(r.backup));
  assert.ok(fs.existsSync(path.join(r.trash, 'a.webp')));
  assert.ok(!fs.existsSync(path.join(dir, 'storage', 'Jamarek')));
  assert.equal((await db.get('SELECT photo_file FROM beneficiaries WHERE id = 10')).photo_file, null);
});

test('emptying an entity removes its content, keeps the entity and its users', async () => {
  const r = await P.purgeEntity({ entityId: 3, password: 'secret1', typedName: 'الجمارك' }, admin);
  assert.equal(r.beneficiaries, 1);
  assert.equal((await db.get('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id = 3')).n, 0);
  assert.equal((await db.get('SELECT COUNT(*) n FROM entities WHERE id = 3')).n, 1);
  assert.equal((await db.get('SELECT COUNT(*) n FROM users WHERE id = 2')).n, 1);
  assert.equal((await db.get('SELECT COUNT(*) n FROM beneficiaries WHERE id = 20')).n, 1);
});
