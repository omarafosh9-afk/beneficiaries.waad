import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';

async function sha256(file){
  const hash=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))hash.update(chunk);
  return hash.digest('hex');
}
function countFiles(dir){
  let count=0;
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isSymbolicLink())throw new Error('Photo storage contains a symbolic link; backup stopped.');
    if(entry.isDirectory())count+=countFiles(path.join(dir,entry.name));
    else if(entry.isFile())count++;
  }
  return count;
}

// The application is stopped. Recover any committed WAL frames on the copy only.
async function copyStoppedDatabase(source, destination) {
  const parts = () => ['', '-wal', '-journal'].filter(s => fs.existsSync(source+s));
  const files = parts();
  for (const suffix of files) {
    fs.copyFileSync(source+suffix, destination+suffix, fs.constants.COPYFILE_EXCL);
  }
  for (const suffix of files) {
    assert.equal(await sha256(source+suffix), await sha256(destination+suffix), 'Database changed during backup');
  }
  assert.deepEqual(parts(), files, 'SQLite journal changed during backup');
  const copy = new DatabaseSync(destination);
  try {
    const result = copy.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get();
    assert.equal(result.busy, 0, 'Cannot consolidate backup WAL');
  } finally {
    copy.close();
  }
  assert.ok(!fs.existsSync(destination+'-wal') || fs.statSync(destination+'-wal').size===0, 'Backup WAL still contains data');
}

export async function createFullBackup({dbFile,storageDir,outputDir,applicationStopped=false,progress=()=>{}}){
  assert.ok(applicationStopped,'Stop the application before backing up database and photos together.');
  dbFile=fs.realpathSync(dbFile);storageDir=fs.realpathSync(storageDir);outputDir=path.resolve(outputDir);
  const relative=path.relative(storageDir,outputDir);
  if(relative===''||(!relative.startsWith('..'+path.sep)&&relative!=='..'&&!path.isAbsolute(relative)))throw new Error('Backup output cannot be inside photo storage.');
  fs.mkdirSync(outputDir,{recursive:true});
  for(const name of ['app.db','app.db-wal','app.db-shm','app.db-journal','photos.tgz','manifest.json'])if(fs.existsSync(path.join(outputDir,name)))throw new Error(`Backup already exists: ${name}`);
  progress('Copying stopped database and SQLite journals');
  const snapshot=path.join(outputDir,'app.db');
  await copyStoppedDatabase(dbFile,snapshot);
  const verify=new DatabaseSync(snapshot,{readOnly:true});
  let database;
  try{
    const integrity=verify.prepare('PRAGMA integrity_check').get().integrity_check;
    assert.equal(integrity,'ok','Backup database integrity check failed');
    database={file:'app.db',integrity,beneficiaries:verify.prepare('SELECT COUNT(*) n FROM beneficiaries').get().n,jalyanaRows:verify.prepare('SELECT COUNT(*) n FROM beneficiaries WHERE entity_id=2').get().n,users:verify.prepare('SELECT COUNT(*) n FROM users').get().n};
  }finally{verify.close();}
  progress('Database verified. Counting photo files');
  const fileCount=countFiles(storageDir);
  progress(`Archiving ${fileCount} files`);
  const tar=process.platform==='win32'?path.join(process.env.SystemRoot||'C:/Windows','System32','tar.exe'):'tar';
  const archive=path.join(outputDir,'photos.tgz');
  const packed=spawnSync(tar,['-czf',archive,'-C',storageDir,'.'],{encoding:'utf8',maxBuffer:4*1024*1024});
  if(packed.status!==0)throw new Error(`Photo backup failed: ${packed.stderr||packed.error?.message||packed.status}`);
  progress('Verifying photo archive and computing checksums');
  const listed=spawnSync(tar,['-tzf',archive],{encoding:'utf8',maxBuffer:32*1024*1024});
  if(listed.status!==0)throw new Error(`Photo archive verification failed: ${listed.stderr||listed.error?.message}`);
  const archivedFiles=listed.stdout.split(/\r?\n/).filter(name=>name&&!name.endsWith('/')).length;
  assert.equal(archivedFiles,fileCount,'Photo archive file count mismatch');
  const manifest={createdAt:new Date().toISOString(),applicationStopped:true,source:{dbFile,storageDir},database:{...database,sha256:await sha256(snapshot)},photos:{file:'photos.tgz',fileCount,verified:true,sha256:await sha256(archive)}};
  fs.writeFileSync(path.join(outputDir,'manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx',mode:0o600});
  return manifest;
}

if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  const arg=(key,fallback)=>{const i=process.argv.indexOf(key);return i<0?fallback:process.argv[i+1];};
  const dbFile=path.resolve(arg('--db',path.join(process.env.DATA_DIR||'data','app.db')));
  const storageDir=path.resolve(arg('--storage',process.env.STORAGE_DIR||'public/storage'));
  const outputDir=path.resolve(arg('--out',path.join('outputs','backups',`before-sort-${Date.now()}`)));
  const manifest=await createFullBackup({dbFile,storageDir,outputDir,applicationStopped:process.argv.includes('--application-stopped'),progress:message=>console.error(message)});
  console.log(JSON.stringify({backup:outputDir,verified:true,...manifest},null,2));
}
