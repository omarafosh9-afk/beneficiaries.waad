import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'cards-'));
const { getDb }=await import('../lib/db.js');
const C=await import('../lib/cards.js');
const member=(id,relation,dob='',seq=id)=>({id,entity_id:2,family_key:'a',name:`Name ${id}`,relation,dob,seq,version:1,issued_card:null});

test('family card counter is independent of seq; sons and daughters each follow birth order',()=>{
  const rows=[member(1,'موظف أساسي','1970',573),member(2,'زوجة'),member(3,'زوجة'),member(4,'أب'),member(5,'أم'),member(6,'ابن','2010'),member(7,'ابن','2005'),member(8,'ابنة','2012'),member(9,'ابنة','2006')];
  const plan=C.planCards(rows,[],100001,new Map());
  assert.equal(plan.issues.length,0);
  const cards=Object.fromEntries(plan.assignments.map(r=>[r.id,r.card]));
  assert.deepEqual(cards,{1:'JFZ2026100001',2:'JFZ2026100001W',3:'JFZ2026100001W2',4:'JFZ2026100001F',5:'JFZ2026100001M',6:'JFZ2026100001S2',7:'JFZ2026100001S1',8:'JFZ2026100001D2',9:'JFZ2026100001D1'});
});
test('equal birth years are allowed while suspected sex mismatch still blocks issuance',()=>{
  assert.equal(C.planCards([member(1,'موظف أساسي'),member(2,'ابن','2010'),member(3,'ابن','2010-05-03')],[],100001,new Map()).issues.length,0);
  assert.ok(C.planCards([member(1,'موظف أساسي'),member(2,'ابن','2010')],[],100001,new Map([[2,'ابنة']])).issues.length);
});
test('twins use previous order, complete dates use age, parents and spouses may share birth years',()=>{
  const rows=[member(1,'موظف أساسي','1986'),member(2,'زوجة','1986'),member(3,'أب','1950'),member(4,'أم','1950'),member(5,'ابن','2010',15),member(6,'ابن','2010',10),member(7,'ابنة','2012-03-04',30),member(8,'ابنة','2012-03-04',20)];
  const plan=C.planCards(rows,[],100001,new Map());
  assert.equal(plan.issues.length,0);
  const cards=Object.fromEntries(plan.assignments.map(r=>[r.id,r.card]));
  assert.equal(cards[6],'JFZ2026100001S1');assert.equal(cards[5],'JFZ2026100001S2');
  assert.equal(cards[8],'JFZ2026100001D1');assert.equal(cards[7],'JFZ2026100001D2');
  const exact=C.planCards([member(1,'موظف أساسي'),member(2,'ابن','2010-12-01',1),member(3,'ابن','2010-01-01',2)],[],100001,new Map());
  assert.equal(exact.assignments.find(r=>r.id===3).card,'JFZ2026100001S1');
});
test('suffixes use the same combined child order as the family display across mixed precision and sexes',()=>{
  const rows=[member(1,'موظف أساسي'),member(2,'ابن','2000-12-01',2),member(3,'ابن','2000-01-01',3),member(4,'ابنة','2000',4)];
  const plan=C.planCards(rows,[],100001,new Map());
  assert.equal(plan.issues.length,0);
  assert.equal(plan.assignments.find(r=>r.id===2).card,'JFZ2026100001S1');
  assert.equal(plan.assignments.find(r=>r.id===3).card,'JFZ2026100001S2');
});
test('existing card numbers remain stable and a changed birth rank is rejected',()=>{
  const existing=[{family_key:'a',principal_id:1,card_base:'JFZ2026100001'}];
  const head={...member(1,'موظف أساسي'),issued_card:'JFZ2026100001'};
  const child={...member(2,'ابن','2010'),issued_card:'JFZ2026100001S1'};
  const plan=C.planCards([head,child],existing,100002,new Map());
  assert.equal(plan.assignments.length,0);
  assert.equal(plan.nextNumber,100002);
  assert.ok(C.planCards([head,child,member(3,'ابن','2005')],existing,100002,new Map()).issues.length);
});
test('visibility is enforced against entity scope and database flag',async()=>{
  const db=await getDb();
  assert.equal(await C.canViewCards({role:'tpa'},2),true);
  assert.equal(await C.canViewCards({role:'printer'},2),false);
  assert.equal(await C.canViewCards({role:'entity',entityId:2},2),false);
  await db.run('UPDATE entities SET cards_visible=1 WHERE id=2');
  assert.equal(await C.canViewCards({role:'entity',entityId:2},2),true);
  assert.equal(await C.canViewCards({role:'entity',entityId:3},2),false);
});
test('issuance validates preview, is atomic, audited and reruns issue zero cards',async()=>{
  const db=await getDb();
  await db.run(`INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,seq,updated_at) VALUES (1,2,'a','سالم علي محمد','موظف أساسي',573,'before')`);
  const p=await C.previewCards(2);
  assert.equal(p.sample[0].card,'JFZ2026100001');
  const results=await Promise.allSettled([C.issueCards(2,p.token,'test'),C.issueCards(2,p.token,'test')]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal((await db.get('SELECT issued_card FROM beneficiaries WHERE id=1')).issued_card,'JFZ2026100001');
  assert.equal((await db.get("SELECT COUNT(*) n FROM beneficiary_events WHERE field='issued_card'")).n,1);
  const again=await C.previewCards(2);
  assert.equal(again.people,0);
  assert.equal((await C.issueCards(2,again.token,'test')).issued,0);
  assert.equal((await db.get('SELECT next_number FROM card_numbering_state WHERE entity_id=2')).next_number,100002);
});
