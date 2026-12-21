import test from 'node:test';
import assert from 'node:assert/strict';
import {applyGenderApprovals} from '../lib/gender.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {openDb} from '../lib/db-node.js';
test('manual approvals suppress only the exact approved identity and relation',()=>{
  const row={id:1,entity_id:2,name:'اسم معتمد',relation:'أم'};
  const approval={beneficiary_id:1,entity_id:2,name:row.name,relation:row.relation};
  assert.equal(applyGenderApprovals([row],new Map([[1,'أب'],[2,'ابن']]),[approval]).has(1),false);
  assert.equal(applyGenderApprovals([row],new Map([[1,'أب'],[2,'ابن']]),[approval]).has(2),true);
  for(const change of [{entity_id:3},{name:'اسم مختلف'},{relation:'زوجة'},{id:9}]){
    const map=applyGenderApprovals([{...row,...change}],new Map([[1,'أب']]),[approval]);
    assert.equal(map.has(1),true);
  }
});
test('approval command records exactly the two approved relations without changing beneficiaries',()=>{
  const file=path.join(fs.mkdtempSync(path.join(os.tmpdir(),'gender-approval-')),'app.db');
  const db=openDb(file);
  for(const [id,name,relation]of [[1,'مالك عبدالعزيز احمد سالم','ابنة'],[2,'عقيله عبدالله السنوسي','أم']]){
    db.prepare('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,updated_at) VALUES(?,2,?,?,?,?)').run(id,String(id),name,relation,'before');
  }
  const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  const run=()=>spawnSync(process.execPath,['--no-warnings','scripts/approve-jalyana-gender.mjs','--db',file,'--apply'],{encoding:'utf8'});
  assert.equal(run().status,0);
  assert.deepEqual(db.prepare('SELECT * FROM beneficiaries ORDER BY id').all(),before);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM gender_relation_approvals').get().n,2);
  assert.equal(run().status,0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM beneficiary_events').get().n,2);
  db.close();
});
