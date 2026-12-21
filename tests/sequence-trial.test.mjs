import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'alpha-trial-'));
const trial=await import('../lib/sequence-trial.js');
const {getDb}=await import('../lib/db.js');
const B=await import('../lib/beneficiaries.js');
const E=await import('../lib/review-export.js');
const XLSX=await import('xlsx');

test('sample contains 40 alphabetically sorted employees, each followed by their own family',()=>{
  const rows=[];
  for(let i=0;i<42;i++){
    const id=i*3+1;
    rows.push({id,entity_id:2,family_key:String(i),name:`موظف ${String(41-i).padStart(2,'0')}`,relation:'موظف أساسي',seq:500+i});
    rows.push({id:id+1,entity_id:2,family_key:String(i),name:'زيد',relation:'ابن',seq:800+i});
    rows.push({id:id+2,entity_id:2,family_key:String(i),name:'أمل',relation:'ابنة',seq:900+i});
  }
  const snapshot=JSON.stringify(rows);
  const plan=trial.planAlphabeticalTrial(rows,40);
  assert.equal(plan.employees,40);assert.equal(plan.items.length,120);
  assert.equal(plan.items[0].employeeName,'موظف 00');
  assert.equal(plan.items.at(-1).employeeName,'موظف 39');
  assert.deepEqual(plan.items.map(r=>r.newSeq),Array.from({length:120},(_,i)=>i+1));
  assert.equal(plan.items[0].oldSeq,541);
  assert.deepEqual(plan.items.slice(0,3).map(r=>r.id),[124,125,126]);
  assert.equal(JSON.stringify(rows),snapshot);
});
test('ambiguous families are excluded explicitly, not split or guessed',()=>{
  const head=(id,f)=>({id,entity_id:2,family_key:f,name:`موظف ${id}`,relation:'موظف أساسي',seq:id});
  const plan=trial.planAlphabeticalTrial([head(1,'a'),head(2,'a'),{...head(3,'b'),relation:'ابن'},head(4,'c')],1);
  assert.equal(plan.items[0].id,4);
  assert.equal(plan.excluded.length,2);
});
test('family sequence is employee, spouse, father, mother, then all children by birth',()=>{
  const rows=[
    {id:1,entity_id:2,family_key:'a',name:'أحمد',relation:'موظف أساسي',dob:'1980',seq:90},
    {id:2,entity_id:2,family_key:'a',name:'أم',relation:'أم',dob:'1950',seq:10},
    {id:3,entity_id:2,family_key:'a',name:'ابن أصغر',relation:'ابن',dob:'2015',seq:11},
    {id:4,entity_id:2,family_key:'a',name:'زوجة',relation:'زوجة',dob:'1980',seq:12},
    {id:5,entity_id:2,family_key:'a',name:'ابنة أكبر',relation:'ابنة',dob:'2010',seq:13},
    {id:6,entity_id:2,family_key:'a',name:'أب',relation:'أب',dob:'1950',seq:14},
    {id:7,entity_id:2,family_key:'a',name:'ابن توأم',relation:'ابن',dob:'2010',seq:15},
  ];
  assert.deepEqual(trial.planAlphabeticalTrial(rows,1).items.map(r=>r.id),[1,4,6,2,5,7,3]);
});
test('local filter projects new sequence, retains old sequence and photo ownership; normal view is unchanged',async()=>{
  process.env.ENABLE_JALYANA_TRIAL='1';
  const db=await getDb();
  await db.run(`CREATE TABLE local_sequence_trial(beneficiary_id INTEGER PRIMARY KEY,old_seq INTEGER,new_seq INTEGER UNIQUE,principal_id INTEGER,employee_order INTEGER)`);
  await db.run(`INSERT INTO beneficiaries(id,entity_id,family_key,name,employee_name,relation,seq,photo_file,issued_card,updated_at) VALUES(1,2,'a','أحمد علي','أحمد علي','موظف أساسي',530,'owner.webp','JFZ2026100001','before')`);
  await db.run(`INSERT INTO beneficiaries(id,entity_id,family_key,name,employee_name,relation,seq,updated_at) VALUES(2,2,'b','زيد علي','زيد علي','موظف أساسي',3,'before')`);
  await db.run('INSERT INTO local_sequence_trial VALUES(1,530,1,1,1)');
  const normal=await B.exportRows({entityId:2,sort:'serial'});
  assert.deepEqual(normal.map(r=>r.id),[2,1]);
  const selected=await B.exportRows({entityId:2,sequenceTrial:'jalyana40',sort:'serial'});
  assert.equal(selected.length,1);assert.equal(selected[0].seq,1);assert.equal(selected[0].previousSeq,530);
  assert.equal(selected[0].photoFile,'owner.webp');assert.equal(selected[0].card,'JFZ2026100001');
  const result=await E.createReviewExport(selected,{format:'xlsx',includePreviousSequence:true,user:{role:'tpa'}},{readPhoto:async()=>Buffer.from('524946460400000057454250','hex'),entityCodes:{2:'Jalyana'},canViewCards:async()=>true});
  const exported=XLSX.utils.sheet_to_json(XLSX.read(result.buffer).Sheets['المستفيدون']);
  assert.equal(exported[0]['التسلسل السابق'],530);assert.equal(exported[0]['التسلسل العام'],1);assert.equal(exported[0]['اسم ملف الصورة'],'1.webp');
  assert.equal((await db.get('SELECT seq FROM beneficiaries WHERE id=1')).seq,530);
  delete process.env.ENABLE_JALYANA_TRIAL;
  await assert.rejects(B.exportRows({entityId:2,sequenceTrial:'jalyana40'}),/محلية/);
});
