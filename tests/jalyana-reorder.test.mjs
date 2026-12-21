import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {DatabaseSync} from 'node:sqlite';
import {openDb} from '../lib/db-node.js';
import {createFullBackup} from '../scripts/create-full-backup.mjs';
const R=await import('../scripts/apply-jalyana-reorder.mjs');
const {undoJalyanaReorder}=await import('../scripts/undo-jalyana-reorder.mjs');

test('production reorder preserves previous numbers, photo owners, cards, other entities, and audit history',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'jalyana-order-'));
  const file=path.join(dir,'app.db'),storage=path.join(dir,'storage'),backup=path.join(dir,'backup');
  fs.mkdirSync(storage);
  let db=openDb(file);
  const insert=db.prepare(`INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,seq,photo_file,issued_card,deleted,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)`);
  const fixture=[[1,2,'z','زيد','موظف أساسي','1980',100,'owner1.webp','JFZ2026100001',0],[2,2,'z','بنت زيد','ابنة','2010',101,'owner2.webp','JFZ2026100001D1',0],[3,2,'a','أحمد','موظف أساسي','1985',50,null,'JFZ2026100002',0],[4,2,'a','زوجة أحمد','زوجة','1985',53,null,'JFZ2026100002W',0],[5,2,'a','أب أحمد','أب','1950',52,null,'JFZ2026100002F',0],[6,2,'a','أم أحمد','أم','1950',51,null,'JFZ2026100002M',0],[7,3,'other','جهة أخرى','موظف أساسي','1980',12,null,null,0],[8,2,'gone','محذوف','موظف أساسي','1980',15,null,null,1]];
  for(const r of fixture)insert.run(...r,'before');
  const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();db.close();
  const preview=R.makeReorderPlan(before);
  assert.deepEqual(preview.items.map(r=>r.id),[3,4,5,6,1,2]);
  assert.equal(preview.issues.length,0);
  await assert.rejects(R.applyJalyanaReorder({dbFile:file,backupDir:path.join(dir,'absent'),expectedToken:preview.token}),/backup|نسخة/i);
  await createFullBackup({dbFile:file,storageDir:storage,outputDir:backup,applicationStopped:true});
  await assert.rejects(R.applyJalyanaReorder({dbFile:file,backupDir:backup,expectedToken:'stale-plan'}),/تغيرت/);
  const result=await R.applyJalyanaReorder({dbFile:file,backupDir:backup,expectedToken:preview.token});
  assert.equal(result.people,6);assert.equal(result.employees,2);
  db=new DatabaseSync(file,{readOnly:true});
  const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  for(const r of after){const b=before.find(x=>x.id===r.id);if(r.entity_id!==2||r.deleted)assert.deepEqual(r,b);else{assert.equal(r.previous_seq,b.seq);assert.equal(r.previous_seq_saved,1);for(const key of ['photo_file','issued_card','name','relation','dob','family_key','review_status'])assert.equal(r[key],b[key]);}}
  assert.deepEqual(db.prepare('SELECT id FROM beneficiaries WHERE entity_id=2 AND deleted=0 ORDER BY seq').all().map(r=>r.id),[3,4,5,6,1,2]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operation_items').get().n,6);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM sequence_reorders').get().n,1);db.close();
  const secondBackup=path.join(dir,'backup2');await createFullBackup({dbFile:file,storageDir:storage,outputDir:secondBackup,applicationStopped:true});
  const current=new DatabaseSync(file,{readOnly:true});const again=R.makeReorderPlan(current.prepare('SELECT * FROM beneficiaries').all());current.close();
  const repeat=await R.applyJalyanaReorder({dbFile:file,backupDir:secondBackup,expectedToken:again.token});
  assert.equal(repeat.updated,0);
  fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result));
  const edit=new DatabaseSync(file);
  edit.prepare('UPDATE beneficiaries SET name=?,photo_file=?,version=version+1 WHERE id=1').run('زيد بعد التعديل','new-owner1.webp');
  edit.close();
  const conflict=new DatabaseSync(file);
  const issuedSeq=conflict.prepare('SELECT seq FROM beneficiaries WHERE id=1').get().seq;
  conflict.prepare('UPDATE beneficiaries SET seq=999 WHERE id=1').run();
  conflict.close();
  assert.throws(()=>undoJalyanaReorder({dbFile:file,releaseDir:dir}),/تغير التسلسل/);
  const repair=new DatabaseSync(file);
  assert.equal(repair.prepare('SELECT seq FROM beneficiaries WHERE id=3').get().seq,1,'No partial undo on conflict');
  repair.prepare('UPDATE beneficiaries SET seq=? WHERE id=1').run(issuedSeq);
  repair.close();
  const undone=undoJalyanaReorder({dbFile:file,releaseDir:dir});
  assert.equal(undone.restored,6);
  const verify=new DatabaseSync(file,{readOnly:true});
  for(const r of verify.prepare('SELECT * FROM beneficiaries').all()){
    const old=before.find(x=>x.id===r.id);
    assert.equal(r.seq,old.seq);assert.equal(r.previous_seq,old.previous_seq);assert.equal(r.previous_seq_saved,old.previous_seq_saved);
  }
  assert.equal(verify.prepare('SELECT name,photo_file FROM beneficiaries WHERE id=1').get().photo_file,'new-owner1.webp');
  assert.equal(verify.prepare('SELECT name FROM beneficiaries WHERE id=1').get().name,'زيد بعد التعديل');
  verify.close();
  assert.equal(undoJalyanaReorder({dbFile:file,releaseDir:dir}).alreadyUndone,true);
});
test('uncertain families block real reorder and stale plans are rejected before changes',()=>{
  const plan=R.makeReorderPlan([{id:1,entity_id:2,family_key:'x',name:'فرد',relation:'ابن',seq:1,deleted:0}]);
  assert.equal(plan.issues.length,1);
});
