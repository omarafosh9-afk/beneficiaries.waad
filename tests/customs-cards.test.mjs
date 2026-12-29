import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'customs-cards-'));
const {getDb}=await import('../lib/db.js');
const C=await import('../lib/customs-cards.js');
test('upgrade only moves unused Customs counters and preserves both company ranges on reopen',async()=>{
  const {openDb}=await import('../lib/db-node.js');
  for(const used of [false,true]){
    const file=path.join(process.env.DATA_DIR,`upgrade-${used}.db`);
    let db=openDb(file);
    db.exec('DROP INDEX idx_benef_printed_at; ALTER TABLE beneficiaries DROP COLUMN printed_at; ALTER TABLE beneficiaries DROP COLUMN status_reason; PRAGMA user_version=11; UPDATE card_numbering_state SET next_number=100001 WHERE entity_id=3; UPDATE card_numbering_state SET next_number=101234 WHERE entity_id=2');
    if(used)db.exec("INSERT INTO beneficiaries(entity_id,family_key,name,relation,issued_card,updated_at) VALUES(3,'a','اسم','موظف','JMR2026100001','before')");
    db.close();
    db=openDb(file);
    assert.equal(db.prepare('SELECT next_number FROM card_numbering_state WHERE entity_id=3').get().next_number,used?100001:200001);
    assert.equal(db.prepare('SELECT next_number FROM card_numbering_state WHERE entity_id=2').get().next_number,101234);
    db.close();
  }
});
test('two families receive consecutive Customs numbers without overflow',()=>{
  const rows=[row(1,'موظف','1980'),{...row(2,'موظف','1980'),family_key:'b'}];
  const targets=new Set([1,2]);
  assert.deepEqual(C.planCustomsCards(rows,[],200001,targets).assignments.map(r=>r.card),['JMR2026200001','JMR2026200002']);
  assert.throws(()=>C.planCustomsCards(rows,[],299999,targets),/نطاق/);
});
const row=(id,relation,dob,seq=id)=>({id,entity_id:3,family_key:'a',name:`Person ${id}`,relation,dob,seq,version:1,issued_card:null,review_status:'correct',photo_file:`${id}.webp`});
test('customs numbers use JMR and family roles, and missing birth dates do not block provisional ranks',()=>{
  const rows=[row(1,'موظف أساسي','1970'),row(2,'زوجة','1980'),row(3,'أب','1940'),row(4,'أم','1942'),row(5,'ابنة','2010'),row(6,'ابن','2005'),row(7,'ابن','')];
  const plan=C.planCustomsCards(rows,[],200001,new Set(rows.map(r=>r.id)));
  assert.equal(plan.issues.length,0);assert.equal(plan.assignments.length,7);
  assert.deepEqual(plan.assignments.map(r=>r.card),['JMR2026200001','JMR2026200001W','JMR2026200001F','JMR2026200001M','JMR2026200001S1','JMR2026200001D1','JMR2026200001S2']);
});
test('new customs cards are scoped, guarded, repeat-safe, and do not change review status or photos',async()=>{
  const db=await getDb();
  await db.run("INSERT INTO customs_card_setup(entity_id,created_at,operation_id,ready_ids,ready_count,plan_hash) VALUES(3,'before',1,'[]',0,'test')");
  for(const r of [row(1,'موظف أساسي','1970'),row(2,'زوجة','1980'),{...row(3,'ابنة','2010'),review_status:'pending'}])await db.run('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,seq,photo_file,review_status,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?)',[r.id,3,r.family_key,r.name,r.relation,r.dob,r.seq,r.photo_file,r.review_status,'before']);
  const preview=await C.previewCustomsCards('ready');assert.equal(preview.people,2);
  const result=await C.issueCustomsCards(preview.token,'tester','ready');assert.equal(result.issued,2);
  assert.equal((await db.get('SELECT issued_card FROM beneficiaries WHERE id=1')).issued_card,'JMR2026200001');
  assert.equal((await db.get('SELECT issued_card FROM beneficiaries WHERE id=3')).issued_card,null);
  assert.equal((await db.get('SELECT review_status FROM beneficiaries WHERE id=1')).review_status,'correct');
  await assert.rejects(C.issueCustomsCards(preview.token,'tester','ready'),/تغيرت/);
  const again=await C.previewCustomsCards('ready');assert.equal((await C.issueCustomsCards(again.token,'tester','ready')).issued,0);
});
test('Customs handoff guards pending family edits during snapshot copying and marks only ready people forwarded',async()=>{
  const db=await getDb(),H=await import('../lib/print-handoff.js');
  await db.run("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES(333,'customs-press','مطبعة الجمارك','printer','unused','now')");
  await db.run('INSERT INTO printer_entity_access(user_id,entity_id) VALUES(333,3)');
  const readPhoto=async()=>Buffer.from('89504e470d0a1a0a00000000','hex');
  const preview=await H.previewHandoff(3,{readPhoto});assert.equal(preview.issueCount,0);
  await assert.rejects(H.commitHandoff(3,preview.token,'tester',{readPhoto,printerUserId:333,writePhoto:async()=>{await db.run('UPDATE beneficiaries SET version=version+1 WHERE id=3');},deletePhoto:async()=>{}}),/تغيرت/);
  assert.equal((await db.get('SELECT COUNT(*) n FROM print_batches')).n,0);
  const next=await H.previewHandoff(3,{readPhoto});
  const result=await H.commitHandoff(3,next.token,'tester',{readPhoto,printerUserId:333,writePhoto:async()=>{},deletePhoto:async()=>{}});
  assert.equal(result.count,2);assert.ok(result.id>0);
  assert.equal((await db.get('SELECT review_status FROM beneficiaries WHERE id=1')).review_status,'forwarded');
  assert.equal((await db.get('SELECT review_status FROM beneficiaries WHERE id=3')).review_status,'pending');
});
test('a birth-year change proposes corrected child suffixes without changing family base, and protects forwarded cards',()=>{
  const members=[row(10,'موظف أساسي','1970'),{...row(11,'ابن','2000'),issued_card:'JMR2026200001S2'},{...row(12,'ابن','2010'),issued_card:'JMR2026200001S1'}];
  const families=[{family_key:'a',principal_id:10,card_base:'JMR2026200001'}];
  const plan=C.planCustomsCards(members,families,200002,new Set([10,11,12]));assert.equal(plan.issues.length,0);
  assert.equal(plan.assignments.find(r=>r.id===11).card,'JMR2026200001S1');
  members[1].review_status='forwarded';assert.ok(C.planCustomsCards(members,families,200002,new Set([10,12])).issues.length>0);
});

