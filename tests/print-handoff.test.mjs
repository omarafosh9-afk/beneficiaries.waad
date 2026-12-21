import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'print-handoff-'));
process.env.STORAGE_DIR=path.join(process.env.DATA_DIR,'storage');
const {getDb}=await import('../lib/db.js');
const db=await getDb();
const H=await import('../lib/print-handoff.js');
const B=await import('../lib/beneficiaries.js');
const png=Buffer.from('89504e470d0a1a0a00000000','hex');
const readPhoto=async(code,file)=>file==='missing.webp'?null:png;
const recipientDeps={readPhoto,printerUserId:101};
for(const id of [101,201,301])await db.run("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES(?,?,?,'printer','unused','now')",[id,`press${id}`,`مطبعة ${id}`]);
for(const [id,e]of [[101,2],[201,2],[301,3]])await db.run('INSERT INTO printer_entity_access(user_id,entity_id) VALUES(?,?)',[id,e]);
test('handoff sends only ready records and batch exports exclude other records',async()=>{
  const insert='INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,photo_file,review_status,issued_card,seq,deleted,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)';
  for(const r of [[1,2,'a','أحمد','موظف أساسي','1980','1.webp','correct','JFZ2026100001',101,0],[2,2,'a','ابنة أحمد','ابنة','2010','2.webp','modified','JFZ2026100001D1',102,0],[3,2,'b','منتظر','موظف أساسي','1980','3.webp','pending',null,103,0],[4,2,'c','ناقص','موظف أساسي',null,'4.webp','correct',null,104,0],[5,3,'d','جهة أخرى','موظف أساسي','1980','5.webp','correct',null,105,0],[6,2,'e','محذوف','موظف أساسي','1980','6.webp','correct',null,106,1]])await db.run(insert,[...r,'before']);
  const preview=await H.previewHandoff(2,{readPhoto});
  assert.deepEqual(preview.rows.map(r=>r.id),[1,2]);assert.equal(preview.issues.length,0);
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',{readPhoto}),/اختر المطبعة/);
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',{readPhoto,printerUserId:301}),/صلاحية/);
  await db.run('UPDATE users SET active=0 WHERE id=101');
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',recipientDeps),/موقوف/);
  await db.run('UPDATE users SET active=1 WHERE id=101');
  const result=await H.commitHandoff(2,preview.token,'tester',recipientDeps);
  assert.equal(result.count,2);
  assert.equal(result.printerUserId,101);
  assert.equal((await db.get('SELECT printer_user_id FROM print_batches WHERE id=?',[result.id])).printer_user_id,101);
  const {deleteUser}=await import('../lib/users.js');
  await assert.rejects(deleteUser(101,999),/دفعات طباعة/);
  const A=await import('../lib/printer-access.js');
  const other={id:201,role:'printer'};
  assert.deepEqual(await B.listBatches(200,other),[]);
  await assert.rejects(A.assertPrinterBatch(other,result.id),/صلاحية/);
  assert.deepEqual((await B.exportRows({printBatch:result.id,sort:'card'})).map(r=>r.id),[1,2]);
  assert.equal((await B.getBeneficiary(3)).review_status,'pending');
  assert.equal((await B.getBeneficiary(5)).review_status,'correct');
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',recipientDeps),/تغيرت|معاينة/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batches')).n,1);
  await db.run("UPDATE beneficiaries SET employee_name='اسم تغير لاحقًا',name='تعديل لاحق',photo_file='replaced.webp' WHERE id=2");
  const batch=await H.handoffBatch(result.id);
  assert.equal(batch.rows.find(r=>r.id===2).name,'ابنة أحمد');
  assert.ok(batch.rows.every(r=>r.photoFile.startsWith('print-')));
  assert.ok(batch.rows.every(r=>r.imageFilename===`${r.seq}.png`));
  for(const row of batch.rows)assert.deepEqual(fs.readFileSync(path.join(process.env.STORAGE_DIR,'Jalyana',row.photoFile)),png);
  await assert.rejects(A.assertPrinterPhoto(other,2,batch.rows[0].photoFile),/صلاحية/);
  assert.deepEqual(await B.exportRows({entityId:3,printBatch:result.id}),[]);
});
test('a write during snapshot preparation aborts the entire handoff; undone snapshots cannot be exported',async()=>{
  await db.run("UPDATE beneficiaries SET review_status='correct',issued_card='JFZ2026100002' WHERE id=3");
  const preview=await H.previewHandoff(2,{readPhoto});
  assert.equal(preview.count,1);
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',{
    ...recipientDeps,
    writePhoto:async()=>{await db.run('UPDATE beneficiaries SET version=version+1 WHERE id=3');},
  }),/تغيرت/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batches')).n,1);
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batch_items')).n,2);
  const afterWrite=await H.previewHandoff(2,{readPhoto});
  await assert.rejects(H.commitHandoff(2,afterWrite.token,'tester',{
    ...recipientDeps,
    writePhoto:async()=>{await db.run('DELETE FROM printer_entity_access WHERE user_id=101 AND entity_id=2');},
  }),/صلاحية/);
  await db.run('INSERT INTO printer_entity_access(user_id,entity_id) VALUES(101,2)');
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batches')).n,1);
  const {undoOperation}=await import('../lib/operations.js');
  const op=await db.get("SELECT id FROM operations WHERE kind='forward' ORDER BY id LIMIT 1");
  await undoOperation(op.id,'tester');
  await assert.rejects(B.exportRows({printBatch:1}),/التراجع/);
});
test('missing cards/photos and stale preview block forwarding without partial batches',async()=>{
  await db.run("UPDATE beneficiaries SET review_status='correct',issued_card=NULL,photo_file='missing.webp' WHERE id=3");
  const bad=await H.previewHandoff(2,{readPhoto});
  assert.ok(bad.issues.some(r=>r.reason.includes('البطاقة')));
  assert.ok(bad.issues.some(r=>r.reason.includes('الصورة')));
  await assert.rejects(H.commitHandoff(2,bad.token,'tester',recipientDeps),/نواقص/);
  await db.run("UPDATE beneficiaries SET issued_card='JFZ2026100002',photo_file='3.webp' WHERE id=3");
  const preview=await H.previewHandoff(2,{readPhoto});
  await db.run("UPDATE beneficiaries SET name='اسم جديد',version=version+1 WHERE id=3");
  await assert.rejects(H.commitHandoff(2,preview.token,'tester',recipientDeps),/تغيرت/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batches')).n,1);
});
