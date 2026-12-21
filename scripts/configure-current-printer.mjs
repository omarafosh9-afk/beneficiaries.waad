import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {openDb} from '../lib/db-node.js';
import {normalizeAr} from '../lib/derive.js';

export function currentPrinterPlan(db,username=''){
  const printers=db.prepare("SELECT id,username,display_name FROM users WHERE role='printer' AND active=1 ORDER BY id").all();
  const selected=username?printers.filter(u=>u.username===username):printers;
  if(selected.length!==1)throw new Error(`يلزم تحديد حساب المطبعة الحالي بالاسم. الحسابات النشطة: ${printers.map(u=>u.username).join(', ')||'لا توجد'}`);
  const entities=db.prepare('SELECT id,code,name_ar FROM entities ORDER BY id').all();
  const customs=e=>normalizeAr(e.name_ar).includes('جمارك')||e.code.toLowerCase()==='jamarek';
  const tosyali=e=>normalizeAr(e.name_ar).includes('توسيالي')||/tosyali|tousyali/i.test(e.code);
  if(!entities.some(customs)||!entities.some(tosyali))throw new Error(`تعذر تحديد الجمارك وتوسيالي بدقة؛ لم تتغير الصلاحيات. الجهات الحالية: ${entities.map(e=>`${e.id}:${e.name_ar}`).join('، ')}`);
  const excluded=entities.filter(e=>customs(e)||tosyali(e));
  const granted=entities.filter(e=>!customs(e)&&!tosyali(e));
  const old=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='printer_entity_access'").get()?db.prepare('SELECT entity_id FROM printer_entity_access WHERE user_id=? ORDER BY entity_id').all(selected[0].id).map(r=>r.entity_id):[];
  const plan={user:selected[0],granted,excluded,previousEntityIds:old};
  return {...plan,token:createHash('sha256').update(JSON.stringify(plan)).digest('hex')};
}
export function configureCurrentPrinter({dbFile,username='',token}){
  const check=new DatabaseSync(dbFile,{readOnly:true});
  let before;
  try{before=currentPrinterPlan(check,username);if(before.token!==token)throw new Error('تغيرت الحسابات أو الجهات منذ المعاينة؛ توقف التطبيق.');}finally{check.close();}
  const db=openDb(dbFile);
  db.exec('BEGIN IMMEDIATE');
  try{
    const plan=currentPrinterPlan(db,username);
    if(plan.token!==token)throw new Error('تغيرت الصلاحيات منذ المعاينة؛ توقف التطبيق.');
    db.prepare('DELETE FROM printer_entity_access WHERE user_id=?').run(plan.user.id);
    for(const e of plan.granted)db.prepare('INSERT INTO printer_entity_access(user_id,entity_id) VALUES(?,?)').run(plan.user.id,e.id);
    db.exec('COMMIT');
    return {applied:true,username:plan.user.username,granted:plan.granted,excluded:plan.excluded,passwordUnchanged:true};
  }catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=(key,fallback)=>{const i=process.argv.indexOf(key);return i<0?fallback:process.argv[i+1];};
  const dbFile=arg('--db','/data/app.db'),username=arg('--username','');
  if(process.argv.includes('--apply')){
    const plan=JSON.parse(fs.readFileSync(arg('--plan'),'utf8'));
    console.log(JSON.stringify(configureCurrentPrinter({dbFile,username,token:plan.token}),null,2));
  }else{
    const db=new DatabaseSync(dbFile,{readOnly:true});
    try{const plan=currentPrinterPlan(db,username);if(arg('--out'))fs.writeFileSync(arg('--out'),JSON.stringify(plan,null,2),{mode:0o600});console.log(JSON.stringify(plan,null,2));}finally{db.close();}
  }
}
