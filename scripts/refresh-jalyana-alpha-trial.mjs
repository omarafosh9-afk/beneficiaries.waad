// Rebuild only the isolated local trial mapping, after a verified full backup.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {createFullBackup} from './create-full-backup.mjs';
import {planAlphabeticalTrial,TRIAL_ID} from '../lib/sequence-trial.js';

assert.ok(process.argv.includes('--apply'),'Use --apply after stopping the local trial app.');
const root=fs.realpathSync('outputs/jalyana-alpha-trial');
const configFile=path.join(root,'active.json');
const config=JSON.parse(fs.readFileSync(configFile,'utf8'));
const dbFile=fs.realpathSync(path.join(config.dataDir,'app.db'));
const storageDir=fs.realpathSync(config.storageDir);
assert.ok(dbFile.startsWith(root+path.sep)&&storageDir.startsWith(root+path.sep),'Only isolated local trial data can be changed.');
const backupDir=path.join(root,'backups',`before-family-order-${Date.now()}`);
await createFullBackup({dbFile,storageDir,outputDir:backupDir,applicationStopped:true});
const db=new DatabaseSync(dbFile);
const before=db.prepare('SELECT * FROM beneficiaries ORDER BY id').all();
const plan=planAlphabeticalTrial(before,40);
assert.equal(plan.employees,40);
db.exec('BEGIN IMMEDIATE');
let committed=false;
try{
  db.prepare('DELETE FROM local_sequence_trial').run();
  const insert=db.prepare('INSERT INTO local_sequence_trial VALUES(?,?,?,?,?)');
  for(const row of plan.items)insert.run(row.id,row.oldSeq,row.newSeq,row.principalId,row.employeeOrder);
  const ids=new Set(plan.items.map(r=>r.id));
  const photos=before.filter(r=>ids.has(r.id)&&r.photo_file).length;
  db.prepare('UPDATE local_sequence_trial_meta SET employees=?,people=?,photos=?,created_at=? WHERE id=?').run(40,plan.items.length,photos,new Date().toISOString(),TRIAL_ID);
  assert.deepEqual(db.prepare('SELECT * FROM beneficiaries ORDER BY id').all(),before,'Beneficiary data must remain unchanged');
  db.exec('COMMIT');
  committed=true;
  Object.assign(config,{backupBeforeSort:backupDir,employees:40,people:plan.items.length,availablePhotos:photos});
  fs.writeFileSync(configFile,JSON.stringify(config,null,2));
  fs.writeFileSync(path.join(root,'sample-manifest.json'),JSON.stringify(plan,null,2));
  console.log(JSON.stringify({localOnly:true,backup:backupDir,verified:true,employees:40,people:plan.items.length,photos,familyOrder:'employee, spouse, father, mother, children oldest first'},null,2));
}catch(error){if(!committed)db.exec('ROLLBACK');throw error;}finally{db.close();}
