import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {openDb} from '../lib/db-node.js';
import {createFullBackup} from '../scripts/create-full-backup.mjs';
import {setupPlan,prepareCustomsNewCards} from '../scripts/prepare-customs-new-cards.mjs';
test('Customs setup starts with the current ready batch, clears legacy cards including deleted rows, and preserves agency work and photo ownership',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'customs-setup-')),file=path.join(dir,'app.db'),storage=path.join(dir,'storage');fs.mkdirSync(storage);
  let db=openDb(file);
  for(const [id,e,key,name,rel,dob,status,deleted]of [[1,3,'z','زيد','موظف أساسي','1970','pending',0],[2,3,'z','ابن زيد','ابن','2000','correct',0],[3,3,'a','أحمد','موظف أساسي','1980','modified',0],[4,3,'a','زوجة أحمد','زوجة','1980','correct',0],[5,3,'a','أب أحمد','أب','1950','correct',0],[6,3,'gone','محذوف','موظف أساسي','1970','pending',1],[7,2,'other','جهة أخرى','موظف أساسي','1970','correct',0]]){
    db.prepare('INSERT INTO beneficiaries(id,entity_id,family_key,name,relation,dob,seq,previous_seq,previous_seq_saved,photo_file,card1,card2,review_status,modified_reason,deleted,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id,e,key,name,rel,dob,100+id,200+id,1,`${id}.png`,`OLD${id}`,`OLD2${id}`,status,'عمل الجهة',deleted,'before');
    fs.writeFileSync(path.join(storage,`${id}.png`),`unique image owner ${id}`);
  }
  const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all(),plan=setupPlan(before);db.close();
  assert.deepEqual(plan.items.map(r=>r.id),[3,4,5,2,1]);assert.equal(plan.readyCount,4);
  const backup=path.join(dir,'backup');await createFullBackup({dbFile:file,storageDir:storage,outputDir:backup,applicationStopped:true});
  await assert.rejects(prepareCustomsNewCards({dbFile:file,backupDir:backup,expectedToken:'stale'}),/تغيرت/);
  const result=await prepareCustomsNewCards({dbFile:file,backupDir:backup,expectedToken:plan.token});assert.equal(result.issued,0);assert.equal(result.legacyCardsCleared,6);
  db=openDb(file);const after=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
  for(let i=0;i<before.length;i++){
    const old=before[i],now=after[i];
    if(old.entity_id!==3)assert.deepEqual(now,old);
    else{
      assert.equal(now.card1,null);assert.equal(now.card2,null);assert.ok(!now.search_key.includes('old'));
      for(const k of Object.keys(old))if(!['seq','previous_seq','previous_seq_saved','card1','card2','search_key','version','updated_at'].includes(k))assert.deepEqual(now[k],old[k]);
      if(!old.deleted)assert.equal(now.previous_seq,old.previous_seq);
    }
    assert.equal(fs.readFileSync(path.join(storage,now.photo_file),'utf8'),`unique image owner ${now.id}`);
  }
  assert.equal(db.prepare('SELECT COUNT(*) n FROM customs_legacy_card_archive').get().n,6);
  db.close();
  assert.equal((await prepareCustomsNewCards({dbFile:file,backupDir:backup,expectedToken:plan.token})).alreadyPrepared,true);
  db=openDb(file);assert.deepEqual(db.prepare('SELECT * FROM beneficiaries ORDER BY id').all(),after);db.close();
});
