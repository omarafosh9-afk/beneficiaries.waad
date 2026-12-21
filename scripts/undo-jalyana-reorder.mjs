// Restore only the three sequence fields recorded by a specific reorder operation.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';

export function undoJalyanaReorder({dbFile,releaseDir,actor='Omar — إلغاء تنظيم جليانة'}){
  const result=JSON.parse(fs.readFileSync(path.join(releaseDir,'result.json'),'utf8'));
  assert.equal(result.applied,true);
  assert.ok(Number.isInteger(result.operationId),'لا يوجد رقم عملية محفوظ؛ توقف التراجع.');
  const original=path.join(releaseDir,'backup','app.db');
  const manifest=JSON.parse(fs.readFileSync(path.join(releaseDir,'backup','manifest.json'),'utf8'));
  assert.equal(createHash('sha256').update(fs.readFileSync(original)).digest('hex'),manifest.database.sha256,'النسخة الأصلية لا تطابق بصمتها.');
  const snapshot=new DatabaseSync(original,{readOnly:true});
  let originalRows;
  try{originalRows=new Map(snapshot.prepare('SELECT * FROM beneficiaries').all().map(r=>[r.id,r]));}finally{snapshot.close();}
  const db=new DatabaseSync(dbFile);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
  try{
    const op=db.prepare('SELECT * FROM operations WHERE id=?').get(result.operationId);
    assert.ok(op&&op.entity_id===2&&op.title==='تنظيم جليانة أبجديًا وتحديث التسلسل العام','العملية المطلوبة لا تطابق تنظيم جليانة.');
    if(op.undone_at){db.exec('COMMIT');return {alreadyUndone:true,operationId:op.id,restored:0};}
    assert.ok(db.prepare('SELECT 1 FROM sequence_reorders WHERE entity_id=2 AND operation_id=?').get(op.id));
    const items=db.prepare('SELECT * FROM operation_items WHERE op_id=?').all(op.id);
    assert.equal(items.length,result.updated);
    const fields=['seq','previous_seq','previous_seq_saved'];
    const rows=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
    const byId=new Map(rows.map(r=>[r.id,r]));
    const plans=items.map(it=>{
      const before=JSON.parse(it.before),after=JSON.parse(it.after),current=byId.get(it.beneficiary_id),old=originalRows.get(it.beneficiary_id);
      assert.deepEqual(Object.keys(before).sort(),[...fields].sort());
      assert.deepEqual(Object.keys(after).sort(),[...fields].sort());
      assert.ok(current&&old&&current.entity_id===2&&old.entity_id===2,`تعارض في الجهة أو فقد السجل: ${it.beneficiary_id}`);
      for(const field of fields){
        assert.equal(current[field]??null,after[field]??null,`تغير التسلسل بعد التنظيم للسجل ${current.id}؛ أُلغي التراجع كله.`);
        assert.equal(before[field]??null,old[field]??(field==='previous_seq_saved'?0:null),'سجل العملية لا يطابق النسخة الأصلية.');
      }
      return {it,before,after,current};
    });
    const targets=new Map(plans.map(p=>[p.current.id,p.before.seq]));
    const numbers=new Set();
    for(const row of rows.filter(r=>r.entity_id===2&&!r.deleted)){
      const seq=targets.has(row.id)?targets.get(row.id):row.seq;
      if(seq==null)continue;
      assert.ok(!numbers.has(seq),`التسلسل السابق ${seq} يتعارض مع سجل حالي؛ لم يُحفظ أي تغيير.`);
      numbers.add(seq);
    }
    const at=new Date().toISOString();
    const undoId=Number(db.prepare('INSERT INTO operations(kind,title,entity_id,actor,at,count) VALUES(?,?,?,?,?,?)').run('undo',`تراجع عن: ${op.title}`,2,actor,at,plans.length).lastInsertRowid);
    for(const p of plans){
      db.prepare('UPDATE beneficiaries SET seq=?,previous_seq=?,previous_seq_saved=?,version=version+1,updated_at=? WHERE id=?').run(...fields.map(f=>p.before[f]??null),at,p.current.id);
      db.prepare('INSERT INTO operation_items(op_id,beneficiary_id,name,before,after) VALUES(?,?,?,?,?)').run(undoId,p.current.id,p.current.name,JSON.stringify(p.after),JSON.stringify(p.before));
      db.prepare("INSERT INTO beneficiary_events(beneficiary_id,action,reason,actor,at) VALUES(?,'undo',?,?,?)").run(p.current.id,`التراجع عن تنظيم جليانة ${op.id}`,actor,at);
    }
    const changed=new Set(targets.keys()),allowed=new Set([...fields,'version','updated_at']);
    for(const row of db.prepare('SELECT * FROM beneficiaries ORDER BY id').all()){
      const old=byId.get(row.id);
      for(const field of Object.keys(old))if(!changed.has(row.id)||!allowed.has(field))assert.deepEqual(row[field],old[field],`تغيير غير مسموح: ${row.id}/${field}`);
    }
    const summary={restored:plans.length,conflicts:0,conflictList:[]};
    db.prepare('UPDATE operations SET undone_at=?,undone_by=?,undo_result=? WHERE id=?').run(at,actor,JSON.stringify(summary),op.id);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    db.exec('COMMIT');
    return {...summary,operationId:op.id,undoOperationId:undoId,photosAndOtherFieldsUnchanged:true};
  }catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=key=>process.argv[process.argv.indexOf(key)+1];
  assert.ok(process.argv.includes('--application-stopped'));
  console.log(JSON.stringify(undoJalyanaReorder({dbFile:arg('--db'),releaseDir:arg('--release')}),null,2));
}
