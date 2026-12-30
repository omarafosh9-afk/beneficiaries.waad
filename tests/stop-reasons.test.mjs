import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-'));
const { getDb } = await import('../lib/db.js');
const db = await getDb();
const B = await import('../lib/beneficiaries.js');
const ins = 'INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,review_status,deleted,updated_at) VALUES(?,?,?,?,?,?,?,0,?)';
for (const [id, ent] of [[1, 1], [2, 1], [3, 1], [4, 2]]) await db.run(ins, [id, ent, 'k' + id, 'ش' + id, 'موظف أساسي', '1980', 'pending', 'now']);

test('Cement: stopping requires one of the three reasons and stores it; leaving «موقوف» clears it', async () => {
  await assert.rejects(B.setBenStatus(1, 'موقوف', 'نص حر', 't', ''), /سبب الإيقاف/);
  await assert.rejects(B.setBenStatus(1, 'موقوف', 'نص حر', 't', 'سبب آخر'), /سبب الإيقاف/);
  assert.equal(await B.setBenStatus(1, 'موقوف', '', 't', 'وفاة'), true);
  assert.equal((await B.getBeneficiary(1)).status_reason, 'وفاة');
  assert.equal(await B.setBenStatus(1, 'نشط', 'عودة', 't', ''), true);
  assert.equal((await B.getBeneficiary(1)).status_reason ?? '', '');
});

test('other entities keep the free-text reason and no stop reason', async () => {
  assert.equal(await B.setBenStatus(4, 'موقوف', 'سبب مكتوب', 't', ''), true);
  assert.equal((await B.getBeneficiary(4)).status_reason ?? '', '');
});

test('bulk stop: Cement only, skips already stopped, rejects unknown reason', async () => {
  await assert.rejects(B.stopBulk({ ids: [1, 2] }, 'كذا', 't'), /سبب الإيقاف/);
  await B.setBenStatus(3, 'موقوف', '', 't', 'ضمان');
  const pv = await B.previewStopBulk({ ids: [1, 2, 3, 4] });
  assert.deepEqual(pv, { stop: 2, other: 2 });
  assert.deepEqual(await B.stopBulk({ ids: [1, 2, 3, 4] }, 'مجلس تأديبي', 't'), { stopped: 2 });
  assert.equal((await B.getBeneficiary(2)).status_reason, 'مجلس تأديبي');
  assert.equal((await B.getBeneficiary(3)).status_reason, 'ضمان');
  assert.equal((await B.getBeneficiary(4)).legacy_status, 'موقوف');
});

test('bulk revert to pending: only correct/modified/needs_edit; forwarded untouched; undoable-friendly events', async () => {
  await db.run("UPDATE beneficiaries SET review_status='correct' WHERE id=1");
  await db.run("UPDATE beneficiaries SET review_status='modified' WHERE id=2");
  await db.run("UPDATE beneficiaries SET review_status='forwarded' WHERE id=3");
  assert.deepEqual(await B.previewUnapprove({ ids: [1, 2, 3, 4] }), { revert: 2, other: 2 });
  assert.deepEqual(await B.unapprove({ ids: [1, 2, 3, 4] }, 't'), { reverted: 2 });
  assert.equal((await B.getBeneficiary(1)).review_status, 'pending');
  assert.equal((await B.getBeneficiary(2)).review_status, 'pending');
  assert.equal((await B.getBeneficiary(3)).review_status, 'forwarded');
  await assert.rejects(B.unapprove({ ids: [3] }, 't'), /لا توجد/);
});
