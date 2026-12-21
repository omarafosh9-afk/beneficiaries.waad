// Preview by default. --apply fills only missing general sequences, with backup and audit.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { DatabaseSync, backup } from 'node:sqlite';

const option=(key,fallback)=>{
  const i=process.argv.indexOf(key);
  if(i<0)return fallback;
  assert.ok(process.argv[i+1]&&!process.argv[i+1].startsWith('--'),`Missing ${key}`);
  return process.argv[i+1];
};
const file=path.resolve(option('--db',path.join(process.env.DATA_DIR||'data','app.db')));
const entity=Number(option('--entity','2'));
assert.equal(entity,2,'This repair is limited to Jalyana');
const apply=process.argv.includes('--apply');
const db=new DatabaseSync(file,{readOnly:!apply});
db.exec('PRAGMA busy_timeout=5000');
const missing=()=>db.prepare('SELECT * FROM beneficiaries WHERE entity_id=? AND deleted=0 AND seq IS NULL ORDER BY id').all(entity);
const preview=missing();
if(!apply||!preview.length){
  console.log(JSON.stringify({mode:apply?'applied':'preview',count:preview.length,rows:preview.map(r=>({id:r.id,name:r.name,seq:r.seq}))},null,2));
  db.close();
  process.exit(0);
}
const stamp=new Date().toISOString().replace(/[:.]/g,'-');
const backupDir=path.join(path.dirname(file),'backups');
fs.mkdirSync(backupDir,{recursive:true});
const backupFile=path.join(backupDir,`before-fill-sequences-${stamp}.db`);
await backup(db,backupFile);
const actor='Omar — استكمال تسلسل جليانة';
const reason='استكمال التسلسل العام';
const at=new Date().toISOString();
let result;
db.exec('BEGIN IMMEDIATE');
try{
  const rows=missing();
  assert.deepEqual(rows.map(r=>r.id),preview.map(r=>r.id),'Missing records changed since preview');
  const baseline=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  let seq=db.prepare('SELECT COALESCE(MAX(seq),0) n FROM beneficiaries WHERE entity_id=?').get(entity).n;
  assert.ok(Number.isSafeInteger(seq)&&seq>=0&&seq+rows.length<=Number.MAX_SAFE_INTEGER);
  const opId=Number(db.prepare('INSERT INTO operations (kind,title,entity_id,actor,at,count) VALUES (?,?,?,?,?,?)')
    .run('list_sync',`${reason}: ${rows.length} مستفيدًا من جليانة`,entity,actor,at,rows.length).lastInsertRowid);
  const changed=new Map();
  for(const row of rows){
    const next=++seq;
    assert.equal(db.prepare('UPDATE beneficiaries SET seq=?,version=version+1,updated_at=? WHERE id=? AND seq IS NULL AND entity_id=? AND deleted=0')
      .run(next,at,row.id,entity).changes,1);
    db.prepare(`INSERT INTO beneficiary_events (beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES (?,'list_sync','seq',NULL,?,?,?,?)`)
      .run(row.id,String(next),reason,actor,at);
    db.prepare('INSERT INTO operation_items (op_id,beneficiary_id,name,before,after) VALUES (?,?,?,?,?)')
      .run(opId,row.id,row.name,JSON.stringify({seq:null}),JSON.stringify({seq:next}));
    changed.set(row.id,next);
  }
  const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  assert.equal(after.length,baseline.length);
  for(let i=0;i<baseline.length;i++){
    const b=baseline[i],a=after[i];
    if(!changed.has(b.id))assert.deepEqual(a,b);
    else{
      for(const field of Object.keys(b))if(!['seq','version','updated_at'].includes(field))assert.deepEqual(a[field],b[field]);
      assert.equal(a.seq,changed.get(b.id));
      assert.equal(a.version,b.version+1);
    }
  }
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  result={mode:'applied',count:rows.length,operationId:opId,backup:backupFile,rows:rows.map(r=>({id:r.id,name:r.name,seq:changed.get(r.id)}))};
  db.exec('COMMIT');
}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
console.log(JSON.stringify(result,null,2));
