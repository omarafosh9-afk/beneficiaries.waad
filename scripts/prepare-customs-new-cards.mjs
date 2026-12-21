// One-time Customs setup. Operational card fields only; agency history/photos stay intact.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {DatabaseSync} from 'node:sqlite';
import {openDb} from '../lib/db-node.js';
import {buildSearchKey} from '../lib/derive.js';
import {makeCustomsPlan} from './apply-customs-sequence.mjs';

const ready=r=>!r.deleted&&['correct','modified'].includes(r.review_status)&&Boolean(r.photo_file&&r.dob);
export function setupPlan(rows){
  const plan=makeCustomsPlan(rows),byId=new Map(rows.map(r=>[r.id,r]));
  const first=plan.items.filter(i=>ready(byId.get(i.id))),rest=plan.items.filter(i=>!ready(byId.get(i.id)));
  const items=[...first,...rest].map((r,i)=>({...r,newSeq:i+1}));
  return {...plan,items,readyIds:first.map(r=>r.id),readyCount:first.length,
    token:createHash('sha256').update(JSON.stringify({rows,items})).digest('hex')};
}
const rowsOf=db=>db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
const prepared=db=>db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='customs_card_setup'").get()&&db.prepare('SELECT * FROM customs_card_setup WHERE entity_id=3').get();
function safe(db){
  assert.equal(db.prepare('SELECT code FROM entities WHERE id=3').get()?.code,'Jamarek');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=3 AND issued_card IS NOT NULL').get().n,0,'توجد بطاقات جديدة؛ لن يعاد ضبطها.');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM card_families WHERE entity_id=3').get().n,0,'توجد عائلات مرقمة؛ لن يعاد ضبطها.');
  assert.equal(db.prepare('SELECT COUNT(*) n FROM print_batches WHERE entity_id=3').get().n,0,'توجد دفعات طباعة سابقة؛ تحتاج معالجة منفصلة.');
  assert.equal(db.prepare("SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=3 AND review_status IN ('forwarded','printed','delivered')").get().n,0,'توجد سجلات مرحلة؛ توقف التجهيز.');
}
async function sha(file){const h=createHash('sha256');for await(const b of fs.createReadStream(file))h.update(b);return h.digest('hex');}
export async function prepareCustomsNewCards({dbFile,backupDir,expectedToken}){
  const m=JSON.parse(fs.readFileSync(path.join(backupDir,'manifest.json'),'utf8'));
  assert.equal(m.applicationStopped,true);assert.equal(m.database.integrity,'ok');assert.equal(m.photos.verified,true);
  assert.equal(await sha(path.join(backupDir,'app.db')),m.database.sha256);
  assert.equal(await sha(path.join(backupDir,'photos.tgz')),m.photos.sha256);
  const saved=new DatabaseSync(path.join(backupDir,'app.db'),{readOnly:true});
  try{assert.equal(setupPlan(rowsOf(saved)).token,expectedToken,'تغيرت البيانات منذ المعاينة؛ أعد المعاينة.');}finally{saved.close();}
  let check=new DatabaseSync(dbFile,{readOnly:true});
  try{
    if(prepared(check))return {prepared:true,alreadyPrepared:true,backup:backupDir};
    safe(check);assert.equal(setupPlan(rowsOf(check)).token,expectedToken,'تغيرت بيانات الإنتاج؛ توقف التطبيق.');
  }finally{check.close();}
  const db=openDb(dbFile);db.exec('BEGIN IMMEDIATE');
  try{
    safe(db);const before=rowsOf(db),plan=setupPlan(before);
    assert.equal(plan.token,expectedToken);assert.ok(plan.readyCount>0,'لا توجد دفعة جاهزة.');
    const exceptions=new Set(['beneficiaries','beneficiary_events','operations','operation_items','sequence_reorders','customs_legacy_card_archive','customs_card_setup']);
    const tables=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all().map(r=>r.name).filter(n=>!exceptions.has(n));
    const stable=new Map(tables.map(n=>[n,db.prepare(`SELECT * FROM "${n.replaceAll('"','""')}" ORDER BY rowid`).all()]));
    const at=new Date().toISOString(),actor='Omar — تجهيز ترقيم الجمارك';
    const op=Number(db.prepare('INSERT INTO operations(kind,title,entity_id,actor,at,count) VALUES(?,?,3,?,?,?)').run('list_sync','تجهيز دفعة الجمارك وترقيمها الجديد',actor,at,plan.people).lastInsertRowid);
    const byId=new Map(before.map(r=>[r.id,r]));let cleared=0;
    for(const old of before.filter(r=>r.entity_id===3)){
      if(old.card1||old.card2){
        db.prepare('INSERT INTO customs_legacy_card_archive(beneficiary_id,card1,card2,archived_at) VALUES(?,?,?,?)').run(old.id,old.card1,old.card2,at);
        cleared++;
      }
      db.prepare('UPDATE beneficiaries SET card1=NULL,card2=NULL,search_key=?,version=version+1,updated_at=? WHERE id=?').run(buildSearchKey({...old,card1:null,card2:null}),at,old.id);
    }
    for(const item of plan.items){
      const old=byId.get(item.id),previous=old.previous_seq_saved?old.previous_seq:old.seq;
      db.prepare('UPDATE beneficiaries SET seq=?,previous_seq=?,previous_seq_saved=1 WHERE id=?').run(item.newSeq,previous,old.id);
      db.prepare("INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'list_sync','seq',?,?,?,?,?)").run(old.id,old.seq==null?null:String(old.seq),String(item.newSeq),'الدفعة الجاهزة أولًا، ثم بقية الجمارك؛ الصور مرتبطة بالسجل الأصلي',actor,at);
      db.prepare('INSERT INTO operation_items(op_id,beneficiary_id,name,before,after) VALUES(?,?,?,?,?)').run(op,old.id,old.name,JSON.stringify({seq:old.seq,previous_seq:old.previous_seq,previous_seq_saved:old.previous_seq_saved}),JSON.stringify({seq:item.newSeq,previous_seq:previous,previous_seq_saved:1}));
    }
    db.prepare('INSERT INTO customs_card_setup(entity_id,created_at,operation_id,ready_ids,ready_count,plan_hash) VALUES(3,?,?,?,?,?)').run(at,op,JSON.stringify(plan.readyIds),plan.readyCount,plan.token);
    db.prepare('INSERT INTO sequence_reorders(entity_id,operation_id,created_at,actor,backup_path,employee_count,people_count,plan_hash) VALUES(3,?,?,?,?,?,?,?)').run(op,at,actor,backupDir,plan.employees,plan.people,plan.token);
    const after=rowsOf(db),allowed=new Set(['seq','previous_seq','previous_seq_saved','card1','card2','search_key','version','updated_at']);
    assert.equal(after.length,before.length);
    for(let i=0;i<before.length;i++)for(const k of Object.keys(before[i]))if(before[i].entity_id!==3||!allowed.has(k))assert.deepEqual(after[i][k],before[i][k],`تغيير غير مسموح ${before[i].id}/${k}`);
    for(const [n,data]of stable)assert.deepEqual(db.prepare(`SELECT * FROM "${n.replaceAll('"','""')}" ORDER BY rowid`).all(),data,`تغير جدول ${n}`);
    assert.equal(db.prepare('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=3 AND (card1 IS NOT NULL OR card2 IS NOT NULL)').get().n,0);
    const sequences=after.filter(r=>r.entity_id===3&&!r.deleted).map(r=>r.seq).sort((a,b)=>a-b);
    assert.deepEqual(sequences,Array.from({length:plan.people},(_,i)=>i+1));
    assert.deepEqual(after.filter(r=>plan.readyIds.includes(r.id)).map(r=>r.seq).sort((a,b)=>a-b),Array.from({length:plan.readyCount},(_,i)=>i+1));
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');db.exec('COMMIT');
    return {prepared:true,ready:plan.readyCount,first:1,lastReady:plan.readyCount,people:plan.people,legacyCardsCleared:cleared,operationId:op,backup:backupDir,agencyEditsAndPhotosPreserved:true,issued:0};
  }catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=(k,d)=>{const i=process.argv.indexOf(k);return i<0?d:process.argv[i+1];},dbFile=arg('--db','/data/app.db'),out=arg('--out');
  let result;
  if(process.argv.includes('--apply')){
    assert.ok(process.argv.includes('--application-stopped'));
    result=await prepareCustomsNewCards({dbFile,backupDir:arg('--backup'),expectedToken:JSON.parse(fs.readFileSync(arg('--plan'),'utf8')).token});
  }else{
    const db=new DatabaseSync(dbFile,{readOnly:true});try{
      const previous=prepared(db);if(!previous)safe(db);
      result={...setupPlan(rowsOf(db)),alreadyPrepared:Boolean(previous),preview:true};
    }finally{db.close();}
  }
  if(out)fs.writeFileSync(out,JSON.stringify(result,null,2),{mode:0o600});
  console.log(JSON.stringify({...result,items:undefined,readyIds:undefined,warnings:result.warnings?.length},null,2));
}
