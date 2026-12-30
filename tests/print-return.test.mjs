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
test('manual forwarded→printed conversion by ids with chosen date; ignores non-forwarded; undoable',async()=>{
  await db.run("UPDATE beneficiaries SET review_status='forwarded',printed_at=NULL WHERE id IN (1,2)");
  await db.run("UPDATE beneficiaries SET review_status='correct' WHERE id=3");
  const t={ids:[1,2,3]};
  assert.deepEqual(await R.previewMarkPrinted(t),{forwarded:2,reprinted:0,other:1});
  await assert.rejects(R.markPrinted(t,'2999-01-01','t'),/المستقبل/);
  const r=await R.markPrinted(t,'2026-12-19','t');
  assert.equal(r.printed,2);
  assert.deepEqual({...await db.get('SELECT review_status s,printed_at d FROM beneficiaries WHERE id=2')},{s:'printed',d:'2026-12-19'});
  assert.equal((await db.get('SELECT review_status s FROM beneficiaries WHERE id=3')).s,'correct');
  await assert.rejects(R.markPrinted(t,'2026-12-19','t'),/لا توجد/);
});
test('printed→reprint (our own printing): editable, stays reprint after edit, not forwardable, back to printed with new date; undoable',async()=>{
  const B=await import('../lib/beneficiaries.js');
  await db.run("UPDATE beneficiaries SET review_status='printed',printed_at='2026-12-14' WHERE id=1");
  await db.run("UPDATE beneficiaries SET review_status='correct' WHERE id=2");
  const t={ids:[1,2]};
  assert.deepEqual(await R.previewMarkReprint(t),{printed:1,other:1});
  await assert.rejects(R.markReprint(t,'','t'),/سبب/);
  assert.equal((await R.markReprint(t,'اسم مطبوع خطأ','t')).reprint,1);
  let b=await B.getBeneficiary(1);
  assert.equal(b.review_status,'reprint');assert.equal(b.review_note,'اسم مطبوع خطأ');assert.equal(b.printed_at,'2026-12-14');
  await B.editBeneficiary({id:1,version:b.version,name:'أحمد المصحح',jobNo:b.job_no||'',relation:b.relation,dob:'1980',phone:'',reason:'تصحيح',photoFile:null},'t',null);
  b=await B.getBeneficiary(1);
  assert.equal(b.name,'أحمد المصحح');assert.equal(b.review_status,'reprint');assert.equal(b.review_note,'اسم مطبوع خطأ');
  assert.equal((await B.exportRows({entityId:2,tab:'ready'})).some(r=>r.id===1),false);
  assert.equal((await B.exportRows({entityId:2,tab:'reprint'})).length,1);
  assert.deepEqual(await R.previewMarkPrinted({ids:[1]}),{forwarded:1,reprinted:1,other:0});
  await R.markPrinted({ids:[1]},'2026-12-21','t');
  b=await B.getBeneficiary(1);
  assert.deepEqual([b.review_status,b.printed_at,b.review_note],['printed','2026-12-21',null]);
  const integrity=await db.all('PRAGMA integrity_check');assert.equal(integrity[0].integrity_check,'ok');
});
test('a forwarded card can be pulled to reprint: disappears from the printer batch and its count',async()=>{
  const B=await import('../lib/beneficiaries.js');
  await db.run("UPDATE beneficiaries SET review_status='forwarded',printed_at=NULL WHERE id IN (2,3)");
  const before=(await B.exportRows({printBatch:batchId,sort:'card'})).map(r=>r.id);
  assert.ok(before.includes(3));
  assert.equal((await R.markReprint({ids:[3]},'صلة خاطئة','t')).reprint,1);
  assert.equal((await B.getBeneficiary(3)).review_status,'reprint');
  assert.equal((await B.exportRows({printBatch:batchId,sort:'card'})).some(r=>r.id===3),false);
  const list=(await B.listBatches(10)).find(x=>x.id===batchId);
  assert.equal(list.total,before.length-1);
  const p=await R.previewPrintReturn(batchId,file([['رقم البطاقة','Printed','Pdate'],['JFZ2026100003','1','2026-12-20']]));
  assert.equal(p.counts.error,1);
});
test('reprint records can be returned to ready (correct) when they have photo and birth date',async()=>{
  const db=await getDb();
  const PR=await import('../lib/print-return.js');
  await db.run("UPDATE beneficiaries SET review_status='reprint',photo_file=COALESCE(photo_file,'x.webp'),dob=COALESCE(dob,'1980') WHERE id=1");
  await db.run("UPDATE beneficiaries SET review_status='reprint',photo_file=NULL WHERE id=2");
  const pv=await PR.previewMarkReady({ids:[1,2]});
  assert.deepEqual([pv.ready,pv.incomplete],[1,1]);
  const r=await PR.markReady({ids:[1,2]},'tester');
  assert.equal(r.ready,1);
  assert.equal((await db.get('SELECT review_status s FROM beneficiaries WHERE id=1')).s,'correct');
  assert.equal((await db.get('SELECT review_status s FROM beneficiaries WHERE id=2')).s,'reprint');
});

test('a file row from another print batch of the same entity is accepted, and "missing" counts only this batch',async()=>{
  await db.run(ins,[4,2,'k4','منى','زوجة','1990','4.webp','forwarded','JFZ2026100004',104,'now']);
  const p=await R.previewPrintReturn(batchId,file([['رقم البطاقة','Printed','Pdate'],['JFZ2026100004','1','2026-12-20']]));
  assert.equal(p.counts.error,0);
  assert.equal(p.counts.ok,1);
  assert.match(p.rows[0].message,/دفعة أخرى/);
  assert.equal(p.counts.missing,p.total);
});

test('handoff of a selection only: other ready records stay ready; non-ready ids are ignored',async()=>{
  for(const [id,card,seq] of [[30,'JFZ2026100030',130],[31,'JFZ2026100031',131],[32,'JFZ2026100032',132]])
    await db.run(ins,[id,2,'k'+id,'م'+id,'موظف أساسي','1980',id+'.webp','correct',card,seq,'now']);
  await db.run("UPDATE beneficiaries SET review_status='pending' WHERE id=31");
  const p=await H.previewHandoff(2,{readPhoto,ids:[30,31]});
  assert.equal(p.count,1);assert.equal(p.selected,2);assert.equal(p.notReady,1);assert.ok(p.readyTotal>=2);
  assert.deepEqual(p.rows.map(r=>r.id),[30]);
  await assert.rejects(H.commitHandoff(2,p.token,'t',{readPhoto,printerUserId:101}),/تغيرت/); // بلا ids: المعاينة تختلف
  const b=await H.commitHandoff(2,p.token,'t',{readPhoto,printerUserId:101,ids:[30,31]});
  assert.equal(b.count,1);
  const st=async id=>(await db.get('SELECT review_status s FROM beneficiaries WHERE id=?',[id])).s;
  assert.equal(await st(30),'forwarded');assert.equal(await st(31),'pending');assert.equal(await st(32),'correct');
});
