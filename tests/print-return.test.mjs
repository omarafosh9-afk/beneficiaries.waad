import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';
process.env.DATA_DIR=fs.mkdtempSync(path.join(os.tmpdir(),'print-return-'));
process.env.STORAGE_DIR=path.join(process.env.DATA_DIR,'storage');
const {getDb}=await import('../lib/db.js');
const db=await getDb();
const H=await import('../lib/print-handoff.js');
const R=await import('../lib/print-return.js');
const {undoOperation}=await import('../lib/operations.js');
const png=Buffer.from('89504e470d0a1a0a00000000','hex');
const readPhoto=async()=>png;
await db.run("INSERT INTO users(id,username,display_name,role,password_hash,created_at) VALUES(101,'p','مطبعة','printer','x','now')");
await db.run('INSERT INTO printer_entity_access(user_id,entity_id) VALUES(101,2)');
const ins='INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,photo_file,review_status,issued_card,seq,deleted,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,0,?)';
for(const [id,name,card,seq] of [[1,'أحمد','JFZ2026100001',101],[2,'سارة','JFZ2026100002',102],[3,'خالد','JFZ2026100003',103]])
  await db.run(ins,[id,2,'k'+id,name,'موظف أساسي','1980',id+'.webp','correct',card,seq,'now']);
const file=rows=>{const s=XLSX.utils.aoa_to_sheet(rows),b=XLSX.utils.book_new();XLSX.utils.book_append_sheet(b,s,'المطبوع');return XLSX.write(b,{type:'buffer',bookType:'xlsx'});};
let batchId;
test('template lists the batch with an empty print-date column',async()=>{
  const p=await H.previewHandoff(2,{readPhoto});
  batchId=(await H.commitHandoff(2,p.token,'t',{readPhoto,printerUserId:101})).id;
  const t=await R.printReturnTemplate(batchId);
  const sheet=XLSX.read(t.buffer,{type:'buffer'}).Sheets.Sheet1;
  const rows=XLSX.utils.sheet_to_json(sheet,{defval:'x'});
  assert.equal(rows.length,3);
  assert.ok(rows[0]['رقم البطاقة'].startsWith('JFZ')&&'Printed' in rows[0]&&'Pdate' in rows[0]&&'مسار الصورة' in rows[0]);
});
test('dates: iso, day-first, Excel serial, rejects bad/future',()=>{
  assert.equal(R.parsePrintDate('2026-12-21').iso,'2026-12-21');
  assert.equal(R.parsePrintDate('21/12/2026').iso,'2026-12-21');
  assert.equal(R.parsePrintDate('٢١/١٢/٢٠٢٦').iso,'2026-12-21');
  assert.equal(R.parsePrintDate(46377).iso,'2026-12-21');
  assert.ok(R.parsePrintDate('31/02/2026').error);
  assert.ok(R.parsePrintDate('2999-01-01').error);
  assert.ok(R.parsePrintDate('أمس').error);
  assert.ok(R.parsePrintDate('').empty);
});
test('preview flags problems; commit writes only valid rows, sets printed + date, and is undoable',async()=>{
  const buf=file([['رقم البطاقة','Printed','Pdate'],['JFZ2026100001','1',46376.61],['JFZ2026100001','1','2026-12-20'],['JFZ2026100002','',''],['NOPE','1','2026-12-20'],['JFZ2026100003','1','']]);
  const p=await R.previewPrintReturn(batchId,buf);
  assert.equal(p.counts.ok,1);assert.equal(p.counts.skip,1);assert.equal(p.counts.error,3);assert.equal(p.counts.missing,2);
  await assert.rejects(R.commitPrintReturn(batchId,buf,'bad','t'),/تغيرت/);
  assert.equal((await db.get('SELECT review_status s FROM beneficiaries WHERE id=1')).s,'forwarded');
  await R.commitPrintReturn(batchId,buf,p.token,'t');
  const b=await db.get('SELECT review_status s,printed_at d FROM beneficiaries WHERE id=1');
  assert.deepEqual({...b},{s:'printed',d:'2026-12-20'});
  assert.equal((await db.get('SELECT printed_at d FROM beneficiaries WHERE id=2')).d,null);
  const again=await R.previewPrintReturn(batchId,buf);assert.equal(again.counts.same,1);
  const op=await db.get("SELECT id FROM operations WHERE kind='print'");
  await undoOperation(op.id,'t');
  assert.deepEqual({...await db.get('SELECT review_status s,printed_at d FROM beneficiaries WHERE id=1')},{s:'forwarded',d:null});
});
test('file without the date column is rejected',async()=>{
  await assert.rejects(R.previewPrintReturn(batchId,file([['رقم البطاقة'],['JFZ2026100001']])),/Pdate/);
});
