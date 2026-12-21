// Real Jalyana reorder. Preview is read-only; apply requires a matching verified full backup.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {openDb} from '../lib/db-node.js';
import {planAlphabeticalTrial} from '../lib/sequence-trial.js';

export function makeReorderPlan(allRows){
  const rows=allRows.filter(r=>r.entity_id===2&&!r.deleted).sort((a,b)=>a.id-b.id);
  const plan=planAlphabeticalTrial(rows,Math.max(rows.length,1));
  const issues=plan.excluded.map(issue=>({...issue,names:rows.filter(r=>r.family_key===issue.familyKey).map(r=>r.name)}));
  if(!rows.length)issues.push({reason:'لا توجد بيانات نشطة لجليانة.'});
  for(const r of rows)if(!['موظف أساسي','موظف','زوجة','زوج','أب','أم','ابن','ابنة'].includes(r.relation))issues.push({familyKey:r.family_key,names:[r.name],reason:'صلة قرابة غير محددة؛ يلزم مراجعتها قبل الفرز.'});
  const state=rows.map(r=>({id:r.id,version:r.version,seq:r.seq??null,previous_seq:r.previous_seq??null,previous_seq_saved:r.previous_seq_saved??0,name:r.name,family_key:r.family_key,relation:r.relation,dob:r.dob??null,photo_file:r.photo_file??null,issued_card:r.issued_card??null}));
  const token=createHash('sha256').update(JSON.stringify({state,items:plan.items})).digest('hex');
  return {token,employees:plan.employees,people:rows.length,items:plan.items,issues};
}
async function hashFile(file){const hash=createHash('sha256');for await(const chunk of fs.createReadStream(file))hash.update(chunk);return hash.digest('hex');}
async function verifyBackup(backupDir){
  const manifestPath=path.join(backupDir,'manifest.json');
  if(!fs.existsSync(manifestPath))throw new Error('A verified full backup is required before applying the reorder.');
  const m=JSON.parse(fs.readFileSync(manifestPath,'utf8'));
  assert.equal(m.applicationStopped,true,'Backup must be taken with application stopped');
  assert.equal(m.database.integrity,'ok');assert.equal(m.photos.verified,true);
  assert.equal(await hashFile(path.join(backupDir,'app.db')),m.database.sha256,'Backup database checksum mismatch');
  assert.equal(await hashFile(path.join(backupDir,'photos.tgz')),m.photos.sha256,'Backup photos checksum mismatch');
  const snapshot=new DatabaseSync(path.join(backupDir,'app.db'),{readOnly:true});
  try{
    assert.equal(snapshot.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    return makeReorderPlan(snapshot.prepare('SELECT * FROM beneficiaries ORDER BY id').all());
  }finally{snapshot.close();}
}

export async function applyJalyanaReorder({dbFile,backupDir,expectedToken,actor='Omar — تنظيم جليانة'}){
  const backedPlan=await verifyBackup(backupDir);
  assert.equal(backedPlan.token,expectedToken,'البيانات تغيرت منذ المعاينة؛ لم يُطبق الفرز.');
  assert.equal(backedPlan.issues.length,0,'توجد عائلات تحتاج مراجعة؛ لم يُطبق الفرز.');
  const raw=new DatabaseSync(dbFile,{readOnly:true});
  try{assert.equal(makeReorderPlan(raw.prepare('SELECT * FROM beneficiaries ORDER BY id').all()).token,expectedToken,'القاعدة الحالية لا تطابق النسخة الاحتياطية.');}finally{raw.close();}
  const db=openDb(dbFile);
  const at=new Date().toISOString();
  db.exec('BEGIN IMMEDIATE');
  try{
    const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
    const users=db.prepare('SELECT * FROM users ORDER BY id').all();
    const cards=db.prepare('SELECT * FROM card_families ORDER BY entity_id,family_key').all();
    const counter=db.prepare('SELECT * FROM card_numbering_state ORDER BY entity_id').all();
    const plan=makeReorderPlan(before);
    assert.equal(plan.token,expectedToken,'تغيرت البيانات قبل بدء الحفظ.');
    assert.equal(plan.issues.length,0);
    const byId=new Map(before.map(r=>[r.id,r]));
    const changed=plan.items.filter(r=>!byId.get(r.id).previous_seq_saved||byId.get(r.id).seq!==r.newSeq);
    if(!changed.length){db.exec('COMMIT');return {applied:true,alreadyOrdered:true,updated:0,employees:plan.employees,people:plan.people,backup:backupDir};}
    const opId=Number(db.prepare('INSERT INTO operations(kind,title,entity_id,actor,at,count) VALUES(?,?,?,?,?,?)')
      .run('list_sync','تنظيم جليانة أبجديًا وتحديث التسلسل العام',2,actor,at,changed.length).lastInsertRowid);
    const update=db.prepare('UPDATE beneficiaries SET seq=?,previous_seq=?,previous_seq_saved=1,version=version+1,updated_at=? WHERE id=? AND entity_id=2 AND deleted=0 AND version=?');
    const changedIds=new Set(changed.map(r=>r.id));
    for(const item of changed){
      const old=byId.get(item.id);
      const previous=old.previous_seq_saved?old.previous_seq:old.seq;
      assert.equal(update.run(item.newSeq,previous,at,item.id,old.version).changes,1);
      db.prepare(`INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'list_sync','seq',?,?,?,?,?)`)
        .run(item.id,old.seq==null?null:String(old.seq),String(item.newSeq),'تنظيم الموظفين أبجديًا والعائلة حسب الترتيب المعتمد',actor,at);
      db.prepare('INSERT INTO operation_items(op_id,beneficiary_id,name,before,after) VALUES(?,?,?,?,?)')
        .run(opId,item.id,old.name,JSON.stringify({seq:old.seq,previous_seq:old.previous_seq,previous_seq_saved:old.previous_seq_saved}),JSON.stringify({seq:item.newSeq,previous_seq:previous,previous_seq_saved:1}));
    }
    const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
    assert.equal(after.length,before.length);
    const allowed=new Set(['seq','previous_seq','previous_seq_saved','version','updated_at']);
    for(let i=0;i<after.length;i++){
      const a=after[i],b=before[i];
      if(!changedIds.has(a.id))assert.deepEqual(a,b);
      else for(const key of Object.keys(b))if(!allowed.has(key))assert.deepEqual(a[key],b[key],`Unexpected field change: ${a.id}/${key}`);
    }
    assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),users);
    assert.deepEqual(db.prepare('SELECT * FROM card_families ORDER BY entity_id,family_key').all(),cards);
    assert.deepEqual(db.prepare('SELECT * FROM card_numbering_state ORDER BY entity_id').all(),counter);
    const totals=db.prepare('SELECT COUNT(*) n,COUNT(DISTINCT seq) unique_count,MIN(seq) first,MAX(seq) last FROM beneficiaries WHERE entity_id=2 AND deleted=0').get();
    assert.equal(totals.n,plan.people);assert.equal(totals.unique_count,plan.people);assert.equal(totals.first,1);assert.equal(totals.last,plan.people);
    db.prepare('INSERT INTO sequence_reorders(entity_id,operation_id,created_at,actor,backup_path,employee_count,people_count,plan_hash) VALUES(2,?,?,?,?,?,?,?)')
      .run(opId,at,actor,backupDir,plan.employees,plan.people,plan.token);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    db.exec('COMMIT');
    return {applied:true,updated:changed.length,employees:plan.employees,people:plan.people,operationId:opId,backup:backupDir,photoReferencesUnchanged:true,issuedCardsUnchanged:true};
  }catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=(key,fallback)=>{const i=process.argv.indexOf(key);return i<0?fallback:process.argv[i+1];};
  const dbFile=path.resolve(arg('--db',path.join(process.env.DATA_DIR||'data','app.db')));
  const output=arg('--out');
  if(process.argv.includes('--apply')){
    if(!process.argv.includes('--application-stopped'))throw new Error('Stop the application before applying.');
    const preview=JSON.parse(fs.readFileSync(arg('--plan'),'utf8'));
    const result=await applyJalyanaReorder({dbFile,backupDir:path.resolve(arg('--backup')),expectedToken:preview.token});
    if(output)fs.writeFileSync(output,JSON.stringify(result,null,2));
    console.log(JSON.stringify(result,null,2));
  }else{
    const db=new DatabaseSync(dbFile,{readOnly:true});
    const plan=makeReorderPlan(db.prepare('SELECT * FROM beneficiaries ORDER BY id').all());db.close();
    if(output)fs.writeFileSync(output,JSON.stringify(plan,null,2),{mode:0o600});
    console.log(JSON.stringify({preview:true,employees:plan.employees,people:plan.people,issues:plan.issues,planFile:output},null,2));
    if(plan.issues.length)process.exitCode=2;
  }
}
