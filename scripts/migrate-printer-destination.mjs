import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {openDb} from '../lib/db-node.js';
const index=process.argv.indexOf('--db');
assert.ok(index>=0,'--db is required');
const file=process.argv[index+1];
const source=new DatabaseSync(file,{readOnly:true});
const version=source.prepare('PRAGMA user_version').get().user_version;
assert.ok(version===9||version===10,'Deploy printer entity permissions first; expected schema 9 or 10.');
const users=source.prepare('SELECT * FROM users ORDER BY id').all();
const permissions=source.prepare('SELECT * FROM printer_entity_access ORDER BY user_id,entity_id').all();
const batches=source.prepare('SELECT * FROM print_batches ORDER BY id').all();
source.close();
const db=openDb(file);
try{
  assert.equal(db.prepare('PRAGMA user_version').get().user_version,10);
  assert.deepEqual(db.prepare('SELECT * FROM users ORDER BY id').all(),users);
  assert.deepEqual(db.prepare('SELECT * FROM printer_entity_access ORDER BY user_id,entity_id').all(),permissions);
  const after=db.prepare('SELECT * FROM print_batches ORDER BY id').all();
  assert.equal(after.length,batches.length);
  for(let i=0;i<batches.length;i++)for(const key of Object.keys(batches[i]))assert.deepEqual(after[i][key],batches[i][key]);
  assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
  console.log(JSON.stringify({migrated:true,schema:10,existingBatchesUnchanged:true,userPermissionsUnchanged:true}));
}finally{db.close();}
