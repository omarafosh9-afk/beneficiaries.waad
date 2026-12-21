// Removes operational legacy card values for Jalyana only. Backups remain private recovery copies.
// Preview: node scripts/cleanup-jalyana-cards.mjs [--db path] [--storage path]
// Apply: add --apply. Run while the web app is stopped for filesystem/database coordination.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {DatabaseSync,backup} from 'node:sqlite';
import {buildSearchKey} from '../lib/derive.js';

const option=(name,fallback)=>{const i=process.argv.indexOf(name);if(i<0)return fallback;assert.ok(process.argv[i+1]&&!process.argv[i+1].startsWith('--'));return process.argv[i+1];};
const file=path.resolve(option('--db',path.join(process.env.DATA_DIR||'data','app.db')));
const storage=path.resolve(option('--storage',process.env.STORAGE_DIR||'public/storage'));
const photoDir=path.join(storage,'Jalyana');
const apply=process.argv.includes('--apply');
const db=new DatabaseSync(file,{readOnly:!apply});
db.exec('PRAGMA busy_timeout=5000');
const rows=db.prepare('SELECT * FROM beneficiaries WHERE entity_id=2').all();
const issued=new Set(rows.map(r=>r.issued_card).filter(Boolean));
const legacy=/JFZ20\d{2}(?:VIP)?\d+(?:[A-Z]\d*)?/gi;
const scrubText=value=>value.replace(legacy,m=>issued.has(m)?m:'[رقم قديم محذوف]');
const mapping=new Map();
const hasCard=value=>typeof value==='string'&&/JFZ20\d{2}/i.test(value);
if(fs.existsSync(photoDir)){
  for(const entry of fs.readdirSync(photoDir,{withFileTypes:true})){
    if(!entry.isFile()||!hasCard(entry.name))continue;
    const ext=path.extname(entry.name);
    const newName=`photo-${createHash('sha256').update(entry.name).digest('hex').slice(0,24)}${ext}`;
    mapping.set(entry.name,newName);
  }
}
for(const r of rows)if(hasCard(r.photo_file)&&!mapping.has(r.photo_file))throw new Error(`صورة مفقودة للسجل ${r.id}؛ يلزم استعادتها قبل تنظيف المرجع.`);
const photoValue=value=>mapping.get(value)||(hasCard(value)?null:value);
function clean(value,key=''){
  if(key==='card1'||key==='card2')return null;
  if(key==='issued_card')return value;
  if(key==='photo_file')return photoValue(value);
  if(Array.isArray(value))return value.map(v=>clean(v));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,clean(v,k)]));
  return typeof value==='string'?scrubText(value):value;
}
const events=db.prepare('SELECT * FROM beneficiary_events WHERE beneficiary_id IN(SELECT id FROM beneficiaries WHERE entity_id=2)').all();
const items=db.prepare('SELECT rowid item_rowid,* FROM operation_items WHERE beneficiary_id IN(SELECT id FROM beneficiaries WHERE entity_id=2)').all();
const peopleFile=path.join(path.dirname(file),'people.json');
let people=null;
if(fs.existsSync(peopleFile)){
  people=JSON.parse(fs.readFileSync(peopleFile,'utf8'));
  assert.ok(Array.isArray(people),'people.json must be an array');
}
console.log(JSON.stringify({mode:apply?'apply':'preview',legacyRows:rows.filter(r=>r.card1||r.card2).length,photoRenames:mapping.size,entity:'جليانة'},null,2));
if(!apply){db.close();process.exit(0);}
const backupDir=path.join(path.dirname(file),'backups');fs.mkdirSync(backupDir,{recursive:true});
const backupFile=path.join(backupDir,`before-legacy-card-cleanup-${Date.now()}.db`);
await backup(db,backupFile);
// Copy first, switch references transactionally, then remove original names. A failed transaction leaves originals valid.
for(const [oldName,newName] of mapping){
  const source=path.join(photoDir,oldName),target=path.join(photoDir,newName);
  if(!fs.existsSync(target))fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
  assert.ok(fs.readFileSync(source).equals(fs.readFileSync(target)),`Photo copy mismatch: ${oldName}`);
}
db.exec('BEGIN IMMEDIATE');
try{
  for(const r of rows){
    const nextPhoto=photoValue(r.photo_file);
    const search=buildSearchKey({...r,card1:null,card2:null});
    if(r.card1||r.card2||nextPhoto!==r.photo_file||search!==r.search_key)db.prepare('UPDATE beneficiaries SET card1=NULL,card2=NULL,photo_file=?,search_key=?,version=version+1,updated_at=? WHERE id=? AND entity_id=2').run(nextPhoto,search,new Date().toISOString(),r.id);
  }
  for(const e of events){
    let oldValue=e.old_value,newValue=e.new_value;
    if(e.field==='card1'||e.field==='card2')oldValue=newValue=null;
    else if(e.field==='photo_file'){oldValue=photoValue(oldValue);newValue=photoValue(newValue);}
    else if(e.field!=='issued_card'){oldValue=clean(oldValue);newValue=clean(newValue);}
    db.prepare('UPDATE beneficiary_events SET old_value=?,new_value=?,reason=? WHERE id=?').run(oldValue,newValue,clean(e.reason),e.id);
  }
  for(const it of items){
    const before=it.before?JSON.stringify(clean(JSON.parse(it.before))):null;
    const after=JSON.stringify(clean(JSON.parse(it.after)));
    db.prepare('UPDATE operation_items SET before=?,after=? WHERE rowid=?').run(before,after,it.item_rowid);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=2 AND (card1 IS NOT NULL OR card2 IS NOT NULL)').get().n,0);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  db.exec('COMMIT');
}catch(e){db.exec('ROLLBACK');throw e;}finally{db.close();}
if(people){
  const revised=people.map(p=>{
    if(p.company!=='Jalyana')return p;
    const next=clean(p);
    next.card1='';next.card2='';
    if(p.photoSlug){const mapped=mapping.get(`${p.photoSlug}.webp`);next.photoSlug=mapped?mapped.replace(/\.webp$/i,''):hasCard(p.photoSlug)?`person-${p.id}`:p.photoSlug;}
    return next;
  });
  const temp=peopleFile+'.new';fs.writeFileSync(temp,JSON.stringify(revised,null,2));fs.renameSync(temp,peopleFile);
}
for(const [oldName] of mapping)fs.unlinkSync(path.join(photoDir,oldName));
console.log(JSON.stringify({cleaned:true,backup:backupFile,renamedPhotos:mapping.size}));
