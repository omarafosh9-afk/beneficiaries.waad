import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ops-test-'));
process.env.DATA_DIR = dir;
process.env.STORAGE_DIR = path.join(dir, 'storage');

const { getDb, nowIso } = await import('../lib/db.js');
const { deriveRows } = await import('../lib/derive.js');
const B = await import('../lib/beneficiaries.js');
const O = await import('../lib/operations.js');

const people = [
  { id: 1, company: 'Jalyana', name: 'سالم عبدالله الورفلي', relation: 'موظف أساسي', dob: '1979-03-14', card1: 'JFZ202533410' },
  { id: 2, company: 'Jalyana', name: 'فاطمة علي البرعصي', relation: 'زوجة', dob: '1985-08-22', card1: 'JFZ202533410W1' },
  { id: 3, company: 'Jalyana', name: 'مريم سالم الورفلي', relation: 'ابنة', dob: '', card1: 'JFZ202533410D1' },
];
const db = await getDb();
const at = nowIso();
await db.batch(deriveRows(people).map((r) => [
  `INSERT INTO beneficiaries (id, entity_id, family_key, job_no, employee_name, name, relation, dob, card1, deleted, search_key, updated_at)
   VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
  [r.id, r.entity_id, r.family_key, r.job_no, r.employee_name, r.name, r.relation, r.dob, r.card1, 0, r.search_key, at],
]));
const row = (id) => db.get('SELECT name, dob, relation, deleted, version FROM beneficiaries WHERE id = ?', [id]);
const bulk = (title, fn) => O.withOperation({ kind: 'fix', title, entityId: null, actor: 'test' }, fn);

test('bulk change is logged with before/after and undone', async () => {
  await bulk('مواليد', () => db.batch([
    ["UPDATE beneficiaries SET dob = '2010-01-01' WHERE id = 3", []],
    ["UPDATE beneficiaries SET relation = 'أم' WHERE id = 2", []],
  ]));
  const [op] = await O.listOperations();
  assert.equal(op.count, 2);
  const det = await O.operationDetails(op.id);
  assert.deepEqual(det.find((d) => d.id === 3).changes.find((c) => c.field === 'المواليد'), { field: 'المواليد', before: null, after: '2010-01-01' });
  const r = await O.undoOperation(op.id, 'test');
  assert.equal(r.restored, 2);
  assert.equal((await row(3)).dob, null);
  assert.equal((await row(2)).relation, 'زوجة');
  await assert.rejects(O.undoOperation(op.id, 'test'), /من قبل/);
});

test('undo skips records edited after the operation', async () => {
  await bulk('أسماء', () => db.batch([
    ["UPDATE beneficiaries SET name = 'أ' WHERE id = 1", []],
    ["UPDATE beneficiaries SET name = 'ب' WHERE id = 2", []],
  ]));
  const [op] = await O.listOperations();
  await db.run("UPDATE beneficiaries SET name = 'تصحيح المدقق' WHERE id = 2");
  const r = await O.undoOperation(op.id, 'test');
  assert.equal(r.restored, 1);
  assert.equal(r.conflicts, 1);
  assert.equal((await row(1)).name, 'سالم عبدالله الورفلي');
  assert.equal((await row(2)).name, 'تصحيح المدقق');
});

test('undo of an added record soft-deletes it; undo of the undo restores it', async () => {
  const v = await O.withOperation({ kind: 'add', title: 'إضافة', addedIds: (x) => [x.id], actor: 'test' },
    () => B.addBeneficiary({ entityId: 2, name: 'شخص جديد', relation: 'ابن', dob: '2015-02-02' }, 'test'));
  const [op] = await O.listOperations();
  assert.equal(op.count, 1);
  assert.equal(op.entity_id, 2);
  await O.undoOperation(op.id, 'test');
  assert.equal((await row(v.id)).deleted, 1);
  const [redo] = await O.listOperations({ kind: 'undo' });
  await O.undoOperation(redo.id, 'test');
  assert.equal((await row(v.id)).deleted, 0);
});

test('single-record scope ignores other records changed meanwhile', async () => {
  await O.withOperation({ kind: 'edit', title: 'تعديل', ids: [1], actor: 'test' }, async () => {
    await db.run("UPDATE beneficiaries SET dob = '1980-01-01' WHERE id = 1");
    await db.run("UPDATE beneficiaries SET dob = '1999-09-09' WHERE id = 2");
  });
  const [op] = await O.listOperations({ kind: 'edit' });
  assert.equal(op.count, 1);
  assert.deepEqual((await O.operationDetails(op.id)).map((d) => d.id), [1]);
});
