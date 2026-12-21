// Read-only production diagnosis. No migrations or writes.
import {DatabaseSync} from 'node:sqlite';
const dbFile=process.argv[process.argv.indexOf('--db')+1];
if(!process.argv.includes('--db'))throw new Error('--db required');
const db=new DatabaseSync(dbFile,{readOnly:true});
try{
  const result=[];
  for(const entity of db.prepare('SELECT id,name_ar FROM entities ORDER BY id').all()){
    const rows=db.prepare("SELECT id,name,seq,typeof(seq) seq_type,review_status,photo_file,dob FROM beneficiaries WHERE entity_id=? AND deleted=0 ORDER BY id").all(entity.id);
    const ready=rows.filter(r=>['correct','modified'].includes(r.review_status)&&r.photo_file&&r.dob);
    const missing=ready.filter(r=>r.seq==null);
    const invalid=ready.filter(r=>r.seq!=null&&(!Number.isSafeInteger(r.seq)||r.seq<1));
    const grouped=new Map();
    for(const r of ready.filter(r=>Number.isSafeInteger(r.seq)&&r.seq>0)){const group=grouped.get(r.seq)||[];group.push(r);grouped.set(r.seq,group);}
    const duplicates=[...grouped].filter(([,group])=>group.length>1);
    result.push({entityId:entity.id,entity:entity.name_ar,active:rows.length,ready:ready.length,
      missingReady:missing.length,invalidReady:invalid.length,duplicateReadyGroups:duplicates.length,
      sampleMissing:missing.slice(0,8).map(({id,name,seq})=>({id,name,seq})),
      sampleInvalid:invalid.slice(0,8).map(({id,name,seq,seq_type})=>({id,name,seq,seq_type})),
      sampleDuplicates:duplicates.slice(0,5).map(([seq,group])=>({seq,people:group.map(({id,name})=>({id,name}))}))});
  }
  console.log(JSON.stringify({readOnly:true,entities:result},null,2));
}finally{db.close();}
