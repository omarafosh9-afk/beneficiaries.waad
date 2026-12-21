// Customs sequence only. Never imports Excel, changes cards, or relinks photos.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {normalizeAr,isPrincipal} from '../lib/derive.js';
import {sortFamilyMembers} from '../lib/family-order.js';

export function makeCustomsPlan(allRows){
  const rows=allRows.filter(r=>r.entity_id===3&&!r.deleted).sort((a,b)=>a.id-b.id),groups=new Map(),warnings=[];
  for(const row of rows){const raw=String(row.family_key??'');const key=JSON.stringify(raw.trim()?['family',raw]:['record',row.id]);const list=groups.get(key)||[];list.push(row);groups.set(key,list);}
  const compare=new Intl.Collator('ar',{numeric:true,sensitivity:'base'});
  const families=[...groups].map(([key,members])=>{
    const heads=members.filter(r=>isPrincipal(r.relation)),ordered=sortFamilyMembers(members),head=ordered.find(r=>isPrincipal(r.relation));
    if(heads.length!==1)warnings.push({familyKey:key,heads:heads.length,people:members.length,reason:'حفظ ربط العائلة الحالي؛ لم يتم تعديل الموظف أو صلة القرابة.'});
    return {key,members:ordered,name:head?.name||members.find(r=>r.employee_name)?.employee_name||members[0].name};
  }).sort((a,b)=>compare.compare(normalizeAr(a.name),normalizeAr(b.name))||a.members[0].id-b.members[0].id);
  const items=[];for(const f of families)for(const row of f.members)items.push({id:row.id,newSeq:items.length+1,oldSeq:row.seq??null,familyKey:f.key});
  const token=createHash('sha256').update(JSON.stringify({rows,items})).digest('hex');
  return {token,people:rows.length,families:families.length,employees:rows.filter(r=>isPrincipal(r.relation)).length,items,warnings};
}
async function sha(file){const hash=createHash('sha256');for await(const part of fs.createReadStream(file))hash.update(part);return hash.digest('hex');}
export async function applyCustomsSequence({dbFile,backupDir,expectedToken,actor='Omar — تسلسل الجمارك'}){
  const manifest=JSON.parse(fs.readFileSync(path.join(backupDir,'manifest.json'),'utf8'));
  assert.equal(manifest.applicationStopped,true);assert.equal(manifest.database.integrity,'ok');assert.equal(manifest.photos.verified,true);
  assert.equal(await sha(path.join(backupDir,'app.db')),manifest.database.sha256,'نسخة قاعدة البيانات لا تطابق بصمتها.');
  assert.equal(await sha(path.join(backupDir,'photos.tgz')),manifest.photos.sha256,'نسخة الصور لا تطابق بصمتها.');
  const saved=new DatabaseSync(path.join(backupDir,'app.db'),{readOnly:true});
  try{assert.equal(makeCustomsPlan(saved.prepare('SELECT * FROM beneficiaries ORDER BY id').all()).token,expectedToken,'تغيرت البيانات منذ المعاينة؛ توقف التطبيق.');}finally{saved.close();}
  const db=new DatabaseSync(dbFile);db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
    assert.equal(db.prepare('SELECT code FROM entities WHERE id=3').get()?.code,'Jamarek');
    assert.ok(db.prepare('PRAGMA user_version').get().user_version>=7,'تحتاج القاعدة إلى إصدار يدعم حفظ التسلسل السابق.');
    const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all(),plan=makeCustomsPlan(before);
    assert.equal(plan.token,expectedToken,'تغيرت بيانات الإنتاج منذ المعاينة؛ لم يُحفظ أي تعديل.');assert.ok(plan.people>0);
    const unchangedTables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name).filter(n=>!['beneficiaries','beneficiary_events','operations','operation_items','sequence_reorders'].includes(n));
    const stable=new Map(unchangedTables.map(name=>[name,db.prepare(`SELECT * FROM "${name.replaceAll('"','""')}" ORDER BY rowid`).all()]));
    const byId=new Map(before.map(r=>[r.id,r])),changed=plan.items.filter(r=>!byId.get(r.id).previous_seq_saved||byId.get(r.id).seq!==r.newSeq);
    if(!changed.length){db.exec('COMMIT');return {applied:true,updated:0,alreadyOrdered:true,people:plan.people,backup:backupDir};}
    const at=new Date().toISOString(),op=Number(db.prepare('INSERT INTO operations(kind,title,entity_id,actor,at,count) VALUES(?,?,3,?,?,?)').run('list_sync','تسلسل عام منظم للجمارك مع حفظ عمل الجهة',actor,at,changed.length).lastInsertRowid);
    const update=db.prepare('UPDATE beneficiaries SET seq=?,previous_seq=?,previous_seq_saved=1,version=version+1,updated_at=? WHERE id=? AND entity_id=3 AND deleted=0 AND version=?');
    for(const item of changed){
      const old=byId.get(item.id),previous=old.previous_seq_saved?old.previous_seq:old.seq;
      assert.equal(update.run(item.newSeq,previous,at,old.id,old.version).changes,1);
      db.prepare("INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'list_sync','seq',?,?,?,?,?)").run(old.id,old.seq==null?null:String(old.seq),String(item.newSeq),'تسلسل الجمارك: الموظف، الزوجة، الأب، الأم، ثم الأبناء والبنات حسب الميلاد',actor,at);
      db.prepare('INSERT INTO operation_items(op_id,beneficiary_id,name,before,after) VALUES(?,?,?,?,?)').run(op,old.id,old.name,JSON.stringify({seq:old.seq,previous_seq:old.previous_seq,previous_seq_saved:old.previous_seq_saved}),JSON.stringify({seq:item.newSeq,previous_seq:previous,previous_seq_saved:1}));
    }
    const changedIds=new Set(changed.map(r=>r.id)),allowed=new Set(['seq','previous_seq','previous_seq_saved','version','updated_at']);
    const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();assert.equal(after.length,before.length);
    for(let i=0;i<after.length;i++)for(const key of Object.keys(before[i]))if(!changedIds.has(after[i].id)||!allowed.has(key))assert.deepEqual(after[i][key],before[i][key],`تغيير غير مسموح ${after[i].id}/${key}`);
    for(const [table,rows]of stable)assert.deepEqual(db.prepare(`SELECT * FROM "${table.replaceAll('"','""')}" ORDER BY rowid`).all(),rows,`تغير جدول ${table}`);
    const count=db.prepare('SELECT COUNT(*) n,COUNT(DISTINCT seq) unique_count,MIN(seq) first,MAX(seq) last FROM beneficiaries WHERE entity_id=3 AND deleted=0').get();
    assert.equal(count.n,plan.people);assert.equal(count.unique_count,plan.people);assert.equal(count.first,1);assert.equal(count.last,plan.people);
    db.prepare('INSERT INTO sequence_reorders(entity_id,operation_id,created_at,actor,backup_path,employee_count,people_count,plan_hash) VALUES(3,?,?,?,?,?,?,?)').run(op,at,actor,backupDir,plan.employees,plan.people,plan.token);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.exec('COMMIT');
    return {applied:true,updated:changed.length,entity:'الجمارك',people:plan.people,employees:plan.employees,families:plan.families,first:1,last:plan.people,operationId:op,backup:backupDir,cardsAndPhotosUnchanged:true,agencyEditsPreserved:true,warnings:plan.warnings.length};
  }catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=(name,fallback)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];};
  const file=arg('--db','/data/app.db'),out=arg('--out');
  if(process.argv.includes('--apply')){
    assert.ok(process.argv.includes('--application-stopped'),'Stop application before applying.');
    const result=await applyCustomsSequence({dbFile:file,backupDir:arg('--backup'),expectedToken:JSON.parse(fs.readFileSync(arg('--plan'),'utf8')).token});
    if(out)fs.writeFileSync(out,JSON.stringify(result,null,2));console.log(JSON.stringify(result,null,2));
  }else{
    const db=new DatabaseSync(file,{readOnly:true});
    try{assert.equal(db.prepare('SELECT code FROM entities WHERE id=3').get()?.code,'Jamarek');const plan=makeCustomsPlan(db.prepare('SELECT * FROM beneficiaries ORDER BY id').all());assert.ok(plan.people>0);if(out)fs.writeFileSync(out,JSON.stringify(plan,null,2),{mode:0o600});console.log(JSON.stringify({preview:true,people:plan.people,employees:plan.employees,families:plan.families,warnings:plan.warnings.length,first:1,last:plan.people,planFile:out},null,2));}finally{db.close();}
  }
}
