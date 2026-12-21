import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'family-search-'));
const {getDb}=await import('../lib/db.js');
const B=await import('../lib/beneficiaries.js');
const db=await getDb();
const at='before';
for(const r of [[1,'a','محمد علي سالم','موظف أساسي','محمد علي سالم'],[2,'a','مريم محمد علي','ابنة','محمد علي سالم'],[3,'b','سالم حسن عمر','ابن','موظف آخر']]){
  await db.run('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,employee_name,updated_at) VALUES(?,2,?,?,?,?,?)',[...r,at]);
}
test('editing principal name updates family employee labels and search suggestions immediately',async()=>{
  const before=await B.getBeneficiary(1);
  await B.editBeneficiary({id:1,version:before.version,name:'عبد القادر علي سالم',relation:before.relation,dob:'1970',reason:'تصحيح اسم الموظف'},'test',2);
  const child=await B.getBeneficiary(2);
  assert.equal(child.employee_name,'عبد القادر علي سالم');
  assert.ok(child.search_key.includes('عبد القادر'));
  assert.equal(child.review_status,'pending');
  const suggestions=await B.searchFamilies(3,'عبدالقادر علي',2);
  assert.equal(suggestions.length,1);
  assert.equal(suggestions[0].name,'عبد القادر علي سالم');
});
test('current family is shown explicitly rather than reported as no employee found',async()=>{
  const suggestions=await B.searchFamilies(2,'عبد القادر',2);
  assert.equal(suggestions.length,1);
  assert.equal(suggestions[0].currentFamily,true);
});
test('changing father to principal makes him visible for his already-linked daughters',async()=>{
  for(const [id,name,relation]of [[4,'محمد محمود محمد عقيله','أب'],[5,'لارا محمد محمود محمد عقيله','ابنة'],[6,'لانا محمد محمود محمد عقيله','ابنة']])await db.run('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,updated_at) VALUES(?,2,?,?,?,?)',[id,'34196',name,relation,'before']);
  const person=await B.getBeneficiary(4);
  await B.editBeneficiary({id:4,version:person.version,name:person.name,relation:'موظف أساسي',dob:'1986',reason:'تصحيح صلة قرابة'},'test',2);
  const list=await B.searchFamilies(5,'محمد محمود محمد عقيلة',2);
  assert.equal(list.length,1);assert.equal(list[0].currentFamily,true);
  assert.equal((await B.getBeneficiary(6)).employee_name,person.name);
});
test('historical converted employees resolve current names in flat/grouped/export views even with stale stored labels',async()=>{
  await db.run(`INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,employee_name,job_no,seq,updated_at) VALUES(11,2,'legacy','محمد محمود محمد عقيله','موظف أساسي',NULL,'34196',389,'before')`);
  await db.run(`INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,employee_name,job_no,seq,updated_at) VALUES(12,2,'legacy','لارا محمد محمود محمد عقيله','ابنة',NULL,'34196',387,'before')`);
  const flat=await B.listBeneficiaries({entityId:2,grouped:false});
  assert.equal(flat.rows.find(r=>r.id===11).employeeName,'محمد محمود محمد عقيله');
  assert.equal(flat.rows.find(r=>r.id===12).employeeName,'محمد محمود محمد عقيله');
  const grouped=await B.listBeneficiaries({entityId:2,grouped:true,relation:'ابنة'});
  assert.equal(grouped.families.find(f=>f.familyKey==='legacy').employeeName,'محمد محمود محمد عقيله');
  const missing=await B.exportRows({entityId:2,completeness:'no_employee'});
  assert.ok(!missing.some(r=>[11,12].includes(r.id)));
  await db.run("UPDATE beneficiaries SET name='محمد محمود عقيلة المعدل' WHERE id=11");
  const exported=await B.exportRows({entityId:2,relation:'ابنة'});
  assert.equal(exported.find(r=>r.id===12).employeeName,'محمد محمود عقيلة المعدل');
  assert.equal((await B.getBeneficiary(12)).employee_name,null);
});
