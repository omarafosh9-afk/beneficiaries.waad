import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {openDb} from '../lib/db-node.js';
import {createFullBackup} from '../scripts/create-full-backup.mjs';
import {createReviewExport} from '../lib/review-export.js';
import {openZip} from '../lib/zip-read.js';
import * as XLSX from 'xlsx';
const C=await import('../scripts/apply-customs-sequence.mjs');
test('customs sequence orders families and preserves agency work, cards, photos, historical batches and other entities',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'customs-seq-')),file=path.join(dir,'app.db'),storage=path.join(dir,'storage');fs.mkdirSync(storage);
  let db=openDb(file);
  for(const [id,e,key,name,rel,dob,seq]of [[1,3,'z','زيد','موظف أساسي','1980',100],[2,3,'z','بنت زيد','ابنة','2010',101],[3,3,'a','أحمد','موظف أساسي','1985',null],[4,3,'a','زوجة أحمد','زوجة','1985',null],[5,3,'a','أب أحمد','أب','1950',null],[6,3,'a','أم أحمد','أم','1950',null],[7,3,'a','بنت أحمد','ابنة','2005',null],[8,3,'a','ابن أحمد','ابن','2000',null],[9,3,'a','ابن مجهول الميلاد','ابن',null,null],[10,2,'other','جهة أخرى','موظف أساسي','1980',12],[11,3,'orphan','فرد بلا موظف','أم','1955',null]]){
    db.prepare('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,seq,photo_file,card1,review_status,modified_reason,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').run(id,e,key,name,rel,dob,seq,`${id}.webp`,`JMR2025${id}`,'modified','تصحيح الجهة','before');
  }
  const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();db.close();
  for(const row of before)fs.writeFileSync(path.join(storage,row.photo_file),Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),Buffer.from(`owner:${row.id}`)]));
  const plan=C.makeCustomsPlan(before);
  assert.deepEqual(plan.items.slice(0,7).map(r=>r.id),[3,4,5,6,8,7,9]);
  assert.equal(plan.people,10);assert.equal(plan.warnings.length,1);
  const backup=path.join(dir,'backup');await createFullBackup({dbFile:file,storageDir:storage,outputDir:backup,applicationStopped:true});
  await assert.rejects(C.applyCustomsSequence({dbFile:file,backupDir:backup,expectedToken:'stale'}),/تغيرت/);
  const result=await C.applyCustomsSequence({dbFile:file,backupDir:backup,expectedToken:plan.token});assert.equal(result.updated,10);
  db=new DatabaseSync(file,{readOnly:true});
  const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  for(let i=0;i<after.length;i++){
    const a=after[i],b=before[i];
    if(a.entity_id!==3)assert.deepEqual(a,b);
    else{assert.equal(a.previous_seq,b.seq);for(const k of Object.keys(b))if(!['seq','previous_seq','previous_seq_saved','version','updated_at'].includes(k))assert.deepEqual(a[k],b[k]);}
  }
  assert.deepEqual(db.prepare('SELECT seq FROM beneficiaries WHERE entity_id=3 ORDER BY seq').all().map(r=>r.seq),Array.from({length:10},(_,i)=>i+1));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM operation_items').get().n,10);db.close();
  const exportRows=after.filter(r=>r.entity_id===3).sort((a,b)=>a.seq-b.seq).map(r=>({id:r.id,entityId:3,entity:'الجمارك',seq:r.seq,name:r.name,card:r.card1,photoFile:r.photo_file,dob:r.dob,relation:r.relation}));
  const resultZip=await createReviewExport(exportRows,{format:'bundle',cards:true,user:{role:'tpa'}},{entityCodes:{3:'Jamarek'},canViewCards:async()=>true,readPhoto:async(code,file)=>fs.readFileSync(path.join(storage,file))});
  const zipFile=path.join(dir,'verified-photos.zip');fs.writeFileSync(zipFile,resultZip.buffer);
  const zip=openZip(zipFile),book=XLSX.read(zip.read(zip.entries.find(e=>e.name==='beneficiaries.xlsx')));
  const sheet=XLSX.utils.sheet_to_json(book.Sheets['المستفيدون']);assert.equal(sheet.length,10);
  for(const row of exportRows){
    const record=sheet.find(r=>r['التسلسل العام']===row.seq);
    assert.equal(record['اسم المستفيد'],row.name);assert.equal(record['اسم ملف الصورة'],`${row.seq}.png`);assert.equal(record['مسار الصورة'],`photos/${row.seq}.png`);
    assert.deepEqual(zip.read(zip.entries.find(e=>e.name===record['مسار الصورة'])),fs.readFileSync(path.join(storage,row.photoFile)));
  }
  zip.close();
});
test('distinct stored family keys remain separate even when they differ only by spaces',()=>{
  const plan=C.makeCustomsPlan([{id:1,entity_id:3,family_key:'123',name:'أحمد',relation:'موظف أساسي',seq:1},{id:2,entity_id:3,family_key:' 123',name:'زيد',relation:'موظف أساسي',seq:2}]);
  assert.equal(plan.families,2);assert.equal(plan.warnings.length,0);
});
