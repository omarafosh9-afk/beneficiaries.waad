// Experimental local snapshot only. Never opens the source database for writing.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import * as XLSX from 'xlsx';
import {openDb} from '../lib/db-node.js';
import {normalizeAr,isPrincipal,buildSearchKey} from '../lib/derive.js';
import {planAlphabeticalTrial,TRIAL_ID} from '../lib/sequence-trial.js';
const option=(name,fallback)=>{const i=process.argv.indexOf(name);return i<0?fallback:process.argv[i+1];};
const sourceFile=path.resolve(option('--source',''));
assert.ok(fs.statSync(sourceFile).isFile(),'Provide --source with the server XLSX');
const sourceDb=path.resolve(option('--local-db','data/app.db'));
const sourceStorageDir=path.resolve(option('--storage','public/storage'));
const old=new DatabaseSync(sourceDb,{readOnly:true});
const localRows=old.prepare('SELECT * FROM beneficiaries WHERE entity_id=2 AND deleted=0').all();
const byName=new Map();
for(const r of localRows){const key=normalizeAr(r.name);const list=byName.get(key)||[];list.push(r);byName.set(key,list);}
const book=XLSX.read(fs.readFileSync(sourceFile),{type:'buffer',cellDates:false});
const raw=XLSX.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:''});
const statusMap={'بانتظار التحقق':'pending','يحتاج تعديل':'needs_edit','صحيح':'correct','معدل':'modified','مرحّل':'forwarded','مطبوع':'printed','مُسلَّم':'delivered'};
const dob=value=>{const s=String(value||'').trim();const m=/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);return m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:s||null;};
const number=value=>value!==''&&value!==null&&Number.isSafeInteger(Number(value))&&Number(value)>0?Number(value):null;
const rows=raw.filter(r=>r['الجهة']==='جليانة').map((r,i)=>{
  const name=String(r['اسم المستفيد']||'').trim(),job=String(r['الرقم الوظيفي']||'').trim(),employee=String(r['اسم الموظف']||'').trim();
  assert.ok(name,`Missing beneficiary name at source row ${i+2}`);
  const family=job?`job:${job}`:employee?`employee:${normalizeAr(employee)}`:`unlinked:${i+2}`;
  const possible=job?(byName.get(normalizeAr(name))||[]).filter(p=>String(p.job_no||'')===job):[];
  // A changed number alone never selects a photo. Only a unique name + job match is accepted.
  const photo=possible.length===1&&possible[0].photo_file&& !/[\\/]|\.\./.test(possible[0].photo_file)&&fs.existsSync(path.join(sourceStorageDir,'Jalyana',possible[0].photo_file))?possible[0].photo_file:null;
  return {id:i+1,entity_id:2,family_key:family,job_no:job||null,employee_name:employee||null,name,relation:r['صلة القرابة']||'',dob:dob(r['المواليد']),seq:number(r['التسلسل العام']),intake_batch:number(r['الدفعة']),list_serial:number(r['التسلسل في الدفعة']),phone:String(r['رقم الهاتف']||'')||null,photo_file:photo,review_status:statusMap[r['الحالة']]||'pending',legacy_status:r['حالة المستفيد']||'نشط',modified_reason:r['سبب التعديل']||null,review_note:r['ملاحظة TPA']||null,issued_card:/^JFZ2026\d+(?:[FMWHSD]\d*)?$/.test(r['رقم البطاقة']||'')?r['رقم البطاقة']:null};
});
const familyHeads=new Map();
for(const r of rows)if(isPrincipal(r.relation)){const list=familyHeads.get(r.family_key)||[];list.push(r);familyHeads.set(r.family_key,list);}
for(const r of rows){const heads=familyHeads.get(r.family_key)||[];if(heads.length===1)r.employee_name=heads[0].name;}
const plan=planAlphabeticalTrial(rows,40);
assert.equal(plan.employees,40,'Not enough unambiguous employees for the 40-employee trial');
const root=path.resolve('outputs/jalyana-alpha-trial');
const dataDir=path.join(root,`run-${Date.now()}`,'data');
const storageDir=path.join(path.dirname(dataDir),'storage');
fs.mkdirSync(dataDir,{recursive:true});
fs.mkdirSync(path.join(storageDir,'Jalyana'),{recursive:true});
for(const r of rows){
  if(!r.photo_file)continue;
  const source=path.join(sourceStorageDir,'Jalyana',r.photo_file);
  const newName=`trial-${r.id}${path.extname(r.photo_file)}`;
  const target=path.join(storageDir,'Jalyana',newName);
  fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
  assert.ok(fs.readFileSync(source).equals(fs.readFileSync(target)));
  r.photo_file=newName;
}
const db=openDb(path.join(dataDir,'app.db'));
db.exec('BEGIN IMMEDIATE');
try{
  for(const e of old.prepare('SELECT * FROM entities').all())db.prepare('INSERT OR IGNORE INTO entities(id,code,name_ar,card_prefix) VALUES(?,?,?,?)').run(e.id,e.code,e.name_ar,e.card_prefix);
  for(const u of old.prepare('SELECT * FROM users').all())db.prepare('INSERT INTO users(id,username,display_name,role,entity_id,password_hash,active,created_at) VALUES(?,?,?,?,?,?,?,?)').run(u.id,u.username,u.display_name,u.role,u.entity_id,u.password_hash,u.active,u.created_at);
  const columns=['id','entity_id','family_key','job_no','employee_name','name','relation','dob','seq','intake_batch','list_serial','phone','photo_file','review_status','legacy_status','modified_reason','review_note','issued_card'];
  const insert=db.prepare(`INSERT INTO beneficiaries(${columns.join(',')},search_key,updated_at) VALUES(${columns.map(()=>'?').join(',')},?,?)`);
  for(const r of rows)insert.run(...columns.map(k=>r[k]),buildSearchKey(r),new Date().toISOString());
  db.exec(`CREATE TABLE local_sequence_trial(beneficiary_id INTEGER PRIMARY KEY REFERENCES beneficiaries(id),old_seq INTEGER,new_seq INTEGER UNIQUE NOT NULL,principal_id INTEGER NOT NULL,employee_order INTEGER NOT NULL);
    CREATE TABLE local_sequence_trial_meta(id TEXT PRIMARY KEY,employees INTEGER,people INTEGER,source TEXT,created_at TEXT,photos INTEGER);`);
  for(const r of plan.items)db.prepare('INSERT INTO local_sequence_trial VALUES(?,?,?,?,?)').run(r.id,r.oldSeq,r.newSeq,r.principalId,r.employeeOrder);
  const photos=plan.items.filter(it=>rows.find(r=>r.id===it.id).photo_file).length;
  db.prepare('INSERT INTO local_sequence_trial_meta VALUES(?,?,?,?,?,?)').run(TRIAL_ID,40,plan.items.length,'ملف بيانات السيرفر المرسل',new Date().toISOString(),photos);
  db.exec('COMMIT');
  const summary={dataDir,storageDir,sourceFile,sourceRows:rows.length,employees:40,people:plan.items.length,availablePhotos:photos,excludedFamilies:plan.excluded.length};
  fs.writeFileSync(path.join(root,'active.json'),JSON.stringify(summary,null,2));
  fs.writeFileSync(path.join(root,'sample-manifest.json'),JSON.stringify(plan,null,2));
  console.log(JSON.stringify(summary,null,2));
}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();old.close();}
