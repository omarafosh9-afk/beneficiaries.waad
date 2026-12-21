import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {normalizeAr} from '../lib/derive.js';
const arg=key=>process.argv[process.argv.indexOf(key)+1];
assert.ok(process.argv.includes('--apply'));
const db=new DatabaseSync(arg('--db'));
db.exec('PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
try{
  const rows=db.prepare('SELECT * FROM beneficiaries WHERE entity_id=2 AND deleted=0').all();
  const requested=[['مالك عبدالعزيز احمد سالم','ابنة'],['عقيله عبدالله السنوسي','أم']];
  const approved=requested.map(([name,relation])=>{
    const matches=rows.filter(r=>normalizeAr(r.name)===normalizeAr(name));
    assert.equal(matches.length,1,`يلزم تطابق وحيد للاسم ${name}؛ لم يُعتمد أي سجل.`);
    assert.equal(matches[0].relation,relation,`صلة القرابة تغيرت للاسم ${name}؛ توقف الاعتماد.`);
    return matches[0];
  });
  db.exec(`CREATE TABLE IF NOT EXISTS gender_relation_approvals(
    beneficiary_id INTEGER PRIMARY KEY REFERENCES beneficiaries(id),entity_id INTEGER NOT NULL,
    name TEXT NOT NULL,relation TEXT NOT NULL,reason TEXT NOT NULL,actor TEXT NOT NULL,at TEXT NOT NULL)`);
  const at=new Date().toISOString(),reason='اعتماد يدوي من المدير: الاسم وصلة القرابة الحالية صحيحان؛ تجاوز تخمين الجنس من الاسم.';
  for(const r of approved){
    const existing=db.prepare('SELECT * FROM gender_relation_approvals WHERE beneficiary_id=?').get(r.id);
    if(existing&&existing.name===r.name&&existing.relation===r.relation&&existing.entity_id===r.entity_id)continue;
    db.prepare('INSERT OR REPLACE INTO gender_relation_approvals(beneficiary_id,entity_id,name,relation,reason,actor,at) VALUES(?,?,?,?,?,?,?)').run(r.id,r.entity_id,r.name,r.relation,reason,'Omar',at);
    db.prepare("INSERT INTO beneficiary_events(beneficiary_id,action,reason,actor,at) VALUES(?,'edit',?,'Omar',?)").run(r.id,reason,at);
  }
  db.exec('COMMIT');
  console.log(JSON.stringify({approved:approved.map(r=>({id:r.id,name:r.name,relation:r.relation})),relationsUnchanged:true},null,2));
}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
