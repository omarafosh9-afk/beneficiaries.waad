import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'split-'));
process.env.DATA_DIR=dir;
const { getDb }=await import('../lib/db.js');
const C=await import('../lib/cards.js');
const {createEntity}=await import('../lib/entities.js');
const storage=path.join(dir,'storage');
const run=(...a)=>spawnSync(process.execPath,['--no-warnings','scripts/split-foreign-tosyali.mjs','--db',path.join(dir,'app.db'),'--storage',storage,...a],{encoding:'utf8'});

test('foreigners are isolated into TOSYCO with their own numbering; Tosyali is untouched otherwise',async()=>{
  const db=await getDb();
  await createEntity({name:'توسيالي صلب',code:'Tosyali',companyNumber:5});
  const t=await db.get("SELECT id FROM entities WHERE code='Tosyali'");
  const ins='INSERT INTO beneficiaries(entity_id,family_key,name,relation,dob,photo_file,review_status,seq,updated_at) VALUES(?,?,?,?,?,?,?,?,?)';
  await db.run(ins,[t.id,'t1','أحمد الليبي','موظف أساسي','1980','l.webp','correct',1,'now']);
  await db.run(ins,[t.id,'f1','KHAN MUZAFFAR KHAN ZAFAR KHAN','موظف أساسي','1994','k.webp','correct',2,'now']);
  await db.run(ins,[t.id,'f1','JUVERIA MAHIN SAUDAGAR','زوجة','2002',null,'forwarded',3,'now']);
  await db.run(ins,[t.id,'f2','Sener  Kanal','موظف أساسي','1978',null,'pending',4,'now']);
  await db.run(ins,[t.id,'f9','MANSOOR UL HAQ','موظف أساسي','1994',null,'correct',5,'now']);
  await db.run("UPDATE beneficiaries SET review_status='reprint',review_note='عزل لتوسيالي صلب' WHERE name='MANSOOR UL HAQ'");
  fs.mkdirSync(path.join(storage,'Tosyali'),{recursive:true});fs.writeFileSync(path.join(storage,'Tosyali','k.webp'),'x');
  const pre=await C.previewCards(t.id);await C.issueCards(t.id,pre.token,'tester'); // كلهم رُقّموا TOS...
  const before=await db.all("SELECT id,issued_card FROM beneficiaries WHERE name LIKE 'KHAN%'");
  assert.match(before[0].issued_card,/^TOS2026/);

  let r=run();assert.equal(r.status,0,r.stderr);
  assert.match(r.stdout,/مطابق بالاسم: 3 من 22/);
  assert.equal((await db.get("SELECT COUNT(*) n FROM entities WHERE code='TOSYCO'")).n,0,'dry run must not create');

  r=run('--apply');assert.equal(r.status,0,r.stdout+r.stderr);
  const e=await db.get("SELECT id,card_prefix,name_ar FROM entities WHERE code='TOSYCO'");
  assert.deepEqual([e.card_prefix,e.name_ar],['TOSYCO','توسيالي صلب أجانب']);
  const moved=await db.all('SELECT name,seq,list_serial,issued_card,entity_id FROM beneficiaries WHERE entity_id=? ORDER BY seq',[e.id]);
  assert.equal(moved.length,3);
  assert.deepEqual(moved.map(m=>m.seq),[2,3,4],'نفس تسلسلهم السابق وليس من 1');
  assert.ok(moved.every(m=>/^TOSYCO2026500/.test(m.issued_card)),JSON.stringify(moved)); // نفس الرقم، البادئة فقط
  assert.equal(moved.find(m=>/KHAN/.test(m.name)).issued_card,before[0].issued_card.replace(/^TOS/,'TOSYCO'));
  assert.equal((await db.get('SELECT COUNT(*) n FROM card_families WHERE entity_id=?',[e.id])).n,2); // عائلتا f1 وf2 انتقلتا
  assert.equal((await db.get("SELECT review_status s FROM beneficiaries WHERE name LIKE 'JUVERIA%'")).s,'reprint'); // المرحَّل سُحب
  assert.equal((await db.get("SELECT review_status s FROM beneficiaries WHERE name LIKE 'KHAN%'")).s,'correct');
  assert.equal((await db.get("SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=?",[t.id])).n,2);
  assert.ok(fs.existsSync(path.join(storage,'TOSYCO','k.webp'))&&!fs.existsSync(path.join(storage,'Tosyali','k.webp')));
  assert.equal((await db.get('SELECT number FROM company_numbers WHERE entity_id=?',[e.id])).number,3);

  const {loadEntities}=await import('../lib/entities.js');await loadEntities(db);
  const p=await C.previewCards(e.id);
  assert.deepEqual([p.prefix,p.people,p.issues.length,p.alreadyIssued],['TOSYCO',0,0,3]); // لا حاجة لإعادة ترقيمهم
  // عائلة جديدة في الجهة الجديدة تأخذ رقم الشركة الجديد وعدّادًا بعد المنقول
  await db.run('INSERT INTO beneficiaries(entity_id,family_key,name,relation,dob,photo_file,review_status,seq,updated_at) VALUES(?,?,?,?,?,?,?,?,?)',[e.id,'n1','NEW PERSON','موظف أساسي','1990','z.webp','correct',900,'now']);
  const p2=await C.previewCards(e.id);await C.issueCards(e.id,p2.token,'tester');
  const fresh=(await db.get("SELECT issued_card c FROM beneficiaries WHERE name='NEW PERSON'")).c;
  assert.match(fresh,/^TOSYCO20263\d{5}$/);
  assert.ok(Number(fresh.slice(-5))>Number(moved[0].issued_card.slice(-5)),fresh);
  r=run('--apply');assert.notEqual(r.status,0); // لا شيء يُنقل في المرة الثانية
  r=run('--ids=999');assert.match(r.stdout,/#999 ليس في/);
  r=run('--include-reprint');assert.match(r.stdout,/MANSOOR UL HAQ/);
  r=run('--include-reprint','--apply');assert.equal(r.status,0,r.stdout+r.stderr);
  const m=await db.get("SELECT entity_id e,review_status s,seq,issued_card c FROM beneficiaries WHERE name='MANSOOR UL HAQ'");
  assert.deepEqual([m.e,m.s,m.seq],[e.id,'reprint',5]);assert.match(m.c,/^TOSYCO2026500/);

  // استعادة من نُقلوا سابقًا بتسلسل جديد وبلا أرقام
  await db.run('UPDATE beneficiaries SET seq=seq+100,issued_card=NULL WHERE entity_id=? AND name<>?',[e.id,'NEW PERSON']);
  await db.run('DELETE FROM card_families WHERE entity_id=? AND family_key IN (?,?)',[e.id,'f1','f2']);
  r=run('--restore-numbers');assert.equal(r.status,0,r.stderr);assert.match(r.stdout,/لهم أصل في النسخة: 4/);
  r=run('--restore-numbers','--apply');assert.equal(r.status,0,r.stdout+r.stderr);
  const back=await db.get("SELECT seq,issued_card c FROM beneficiaries WHERE name LIKE 'KHAN%'");
  assert.deepEqual([back.seq,back.c],[2,before[0].issued_card.replace(/^TOS/,'TOSYCO')]);
  assert.equal((await db.get('SELECT COUNT(*) n FROM card_families WHERE entity_id=?',[e.id])).n,4); // f1 وf2 المستعادتان + f9 + n1
});