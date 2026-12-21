// Run in a one-off Docker container while the application is stopped.
import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import {openDb} from '../lib/db-node.js';
const dataDir=path.resolve(process.env.DATA_DIR||'data');
const dbFile=path.join(dataDir,'app.db');
if(!process.argv.includes('--apply'))throw new Error('Use --apply after stopping the app.');
if(!fs.existsSync(dbFile))throw new Error('Database does not exist; no changes made.');
const backups=path.join(dataDir,'backups');fs.mkdirSync(backups,{recursive:true});
const source=new DatabaseSync(dbFile,{readOnly:true});
const saved=path.join(backups,`before-jalyana-release-${Date.now()}.db`);
await backup(source,saved);source.close();
const db=openDb(dbFile);db.close();
for(const script of ['scripts/cleanup-jalyana-cards.mjs','scripts/fill-missing-sequences.mjs']){
  const r=spawnSync(process.execPath,['--no-warnings',script,'--apply'],{stdio:'inherit',env:process.env});
  if(r.status!==0)throw new Error(`${script} failed; backup is ${saved}`);
}
console.log(JSON.stringify({prepared:true,backup:saved,numbering:'Use the preview button to issue cards; deployment does not issue cards.'}));
