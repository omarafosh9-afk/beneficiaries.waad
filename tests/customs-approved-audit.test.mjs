import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {openDb} from '../lib/db-node.js';
test('read-only customs audit scopes correct records, excludes modified/deleted/other entity and reports conflicts',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'approved-audit-')),file=path.join(dir,'app.db'),out=path.join(dir,'audit.json'),storage=path.join(dir,'storage');
  fs.mkdirSync(path.join(storage,'Jamarek'),{recursive:true});
  fs.writeFileSync(path.join(storage,'Jamarek','1.png'),Buffer.from('89504e470d0a1a0a00000000','hex'));
  const db=openDb(file);
  for(const [id,e,status,card,seq,deleted,role]of [[1,3,'correct','JMR202500123',null,0,'موظف أساسي'],[2,3,'modified','JMR2025123',2,0,'موظف أساسي'],[3,3,'correct','JMR2026124F',3,0,'زوجة'],[4,3,'correct','JMR2025125',4,1,'موظف أساسي'],[5,2,'correct','JFZ2026100001',5,0,'موظف أساسي']]){
    db.prepare('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,card1,photo_file,review_status,seq,deleted,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,e,String(id),`Name ${id}`,role,'1980',card,'1.png',status,seq,deleted,'before');
  }
  db.close();const hash=()=>createHash('sha256').update(fs.readFileSync(file)).digest('hex'),before=hash();
  const run=spawnSync(process.execPath,['--no-warnings','scripts/read-customs-baseline.mjs','--db',file,'--storage',storage,'--out',out],{encoding:'utf8'});
  assert.equal(run.status,0,run.stderr);assert.equal(hash(),before);
  const a=JSON.parse(fs.readFileSync(out,'utf8')).approvedAudit;
  assert.equal(a.actual,2);assert.equal(a.oldCardHolders,1);assert.equal(a.newNumberHolders,1);assert.equal(a.deletionPerformed,false);
  assert.deepEqual([...new Set(a.issues.map(r=>r.id))].sort(),[1,3]);
  assert.ok(a.issues.some(r=>r.type==='رقم بطاقة مكرر'));
  assert.ok(a.issues.some(r=>r.type==='ترميز الصلة لا يطابق البيانات'));
  assert.ok(a.issues.some(r=>r.type==='التسلسل العام مفقود أو غير صالح'));
});
