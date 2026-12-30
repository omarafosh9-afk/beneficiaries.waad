import {createHash,randomUUID} from 'node:crypto';
import {getDb,nowIso} from './db.js';
import {exportRows,ENTITY_CODES} from './beneficiaries.js';
import {ENTITY_NAMES} from './derive.js';
import {readPhoto as storedPhoto,writePhoto as storePhoto,deletePhoto} from './photos.js';
import {imageType} from './review-export.js';
import {handoffPrinter,handoffPrinters} from './printer-access.js';
import {customsHandoffCheck} from './customs-cards.js';

const readySql="entity_id=? AND deleted=0 AND review_status IN ('correct','modified') AND photo_file IS NOT NULL AND dob IS NOT NULL AND dob<>''";
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
function entity(value){const id=Number(value);if(!Number.isInteger(id)||!ENTITY_NAMES[id])fail('اختر جهة عمل واحدة لترحيل جاهزيها.');return id;}

// ids اختياري: ترحيل المحدد فقط من الجاهزين (غير الجاهز بين المحدد يُهمل)، والملاحظات تُقيَّد بهم.
const idList=ids=>ids==null?null:[...new Set((Array.isArray(ids)?ids:[]).map(Number).filter(Number.isSafeInteger))].sort((a,b)=>a-b);
export async function previewHandoff(entityId,{readPhoto=storedPhoto,includeHashes=false,ids=null}={}){
  entityId=entity(entityId);
  const only=idList(ids),pick=only&&new Set(only);
  if(only&&!only.length)fail('لم يُحدَّد أي مستفيد.');
  let rows=await exportRows({entityId,tab:'ready',sort:'card'});
  const readyTotal=rows.length;
  if(pick)rows=rows.filter(r=>pick.has(r.id));
  const issues=[],seen=new Set(),signatures=[];
  let customs=null;
  if(entityId===3){
    const db=await getDb();
    if(await db.get('SELECT 1 FROM customs_card_setup WHERE entity_id=3')){
      customs=await customsHandoffCheck();issues.push(...(pick?customs.issues.filter(i=>i.id==null||pick.has(i.id)):customs.issues));
    }
  }
  let photos=0;
  for(const row of rows){
    const issue=reason=>issues.push({id:row.id,name:row.name,reason});
    if(!row.card)issue('رقم البطاقة غير صادر.');
    if(!Number.isSafeInteger(row.seq)||row.seq<1||seen.has(row.seq))issue('التسلسل العام غير صالح أو مكرر.');
    seen.add(row.seq);
    const bytes=await readPhoto(ENTITY_CODES[row.entityId],row.photoFile);
    const data=bytes?Buffer.from(bytes):null,ext=data&&imageType(data);
    if(!ext)issue(data?'صيغة الصورة غير مدعومة.':'الصورة غير موجودة فعليًا.');
    else photos++;
    row.imageFilename=ext&&row.seq?`${row.seq}.${ext}`:'';
    signatures.push(data?createHash('sha256').update(data).digest('hex'):null);
  }
  const token=createHash('sha256').update(JSON.stringify({entityId,rows,signatures,customsToken:customs?.token,only})).digest('hex');
  return {entityId,entity:ENTITY_NAMES[entityId],count:rows.length,photos,rows,selected:only?only.length:null,notReady:only?only.length-rows.length:0,readyTotal,ids:only,printers:await handoffPrinters(entityId),issues:issues.slice(0,100),issueCount:issues.length,token,...(includeHashes?{photoHashes:signatures,customsVersions:customs?.versions}:{})};
}

export async function commitHandoff(entityId,token,actor,deps={}){
  const printer=await handoffPrinter(deps.printerUserId,entityId);
  const printerLabel=`${printer.display_name} (${printer.username})`;
  const preview=await previewHandoff(entityId,{...deps,includeHashes:true});
  const only=preview.ids;
  if(!token||preview.token!==token)fail('تغيرت البيانات منذ المعاينة؛ افتح معاينة جديدة.');
  if(preview.issueCount)fail('توجد نواقص في تجهيز الطباعة؛ عالجها قبل الترحيل.');
  if(!preview.count)fail('لا توجد سجلات جاهزة للترحيل.');
  const db=await getDb(),at=nowIso(),n=preview.count;
  entityId=preview.entityId;
  const versions=JSON.stringify(preview.rows.map(r=>({id:r.id,version:r.version})));
  const ids=JSON.stringify(preview.rows.map(r=>r.id));
  // The NOT NULL guard and all writes run in one batch transaction. A stale
  // version/readiness set aborts the entire batch, including its new batch row.
  const batchId='(SELECT MAX(id) FROM print_batches WHERE entity_id=?)';
  const opId="(SELECT MAX(id) FROM operations WHERE entity_id=? AND kind='forward')";
  const copies=[],snapshots=[];
  const readPhoto=deps.readPhoto||storedPhoto,writePhoto=deps.writePhoto||storePhoto,removePhoto=deps.deletePhoto||deletePhoto;
  const prefix=`print-${randomUUID()}`;
  try{
    for(let i=0;i<preview.rows.length;i++){
      const row=preview.rows[i],code=ENTITY_CODES[entityId],bytes=await readPhoto(code,row.photoFile);
      if(!bytes||createHash('sha256').update(bytes).digest('hex')!==preview.photoHashes[i])fail('تغيرت الصور منذ المعاينة؛ افتح معاينة جديدة.');
      const photoFile=`${prefix}-${row.id}.${imageType(Buffer.from(bytes))}`;
      copies.push({code,photoFile});
      await writePhoto(code,photoFile,bytes);
      snapshots.push({...row,status:'forwarded',photoFile,photoUrl:`/photos/${code}/${photoFile}`});
    }
  }catch(error){for(const file of copies)await removePhoto(file.code,file.photoFile).catch(()=>{});throw error;}
  const stmts=[[
    `INSERT INTO print_batches(entity_id,created_at,created_by,printer_user_id,printer_label)
     SELECT ?,CASE WHEN (SELECT COUNT(*) FROM beneficiaries WHERE ${readySql} AND (? IS NULL OR id IN (SELECT value FROM json_each(?))))=?
      AND EXISTS(SELECT 1 FROM users u JOIN printer_entity_access a ON a.user_id=u.id
        WHERE u.id=? AND u.role='printer' AND u.active=1 AND a.entity_id=?)
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN beneficiaries b ON b.id=json_extract(j.value,'$.id')
       WHERE b.id IS NULL OR b.entity_id<>? OR b.deleted<>0 OR b.review_status NOT IN ('correct','modified')
        OR b.photo_file IS NULL OR b.dob IS NULL OR b.dob='' OR b.version<>json_extract(j.value,'$.version'))
      THEN ? ELSE NULL END,?,?,?`,[entityId,entityId,only?JSON.stringify(only):null,only?JSON.stringify(only):null,n,printer.id,entityId,versions,entityId,at,actor,printer.id,printerLabel]
  ],[
    'INSERT INTO operations(kind,title,entity_id,actor,at,count) VALUES(?,?,?,?,?,?)',
    ['forward',`ترحيل الجاهزين إلى ${printerLabel}`,entityId,actor,at,n]
  ],[
    `INSERT INTO operation_items(op_id,beneficiary_id,name,before,after)
      SELECT ${opId},id,name,json_object('review_status',review_status,'print_batch_id',print_batch_id),
       json_object('review_status','forwarded','print_batch_id',${batchId})
      FROM beneficiaries WHERE id IN (SELECT value FROM json_each(?))`,[entityId,entityId,ids]
  ],[
    `INSERT INTO beneficiary_events(beneficiary_id,action,new_value,reason,actor,at)
      SELECT id,'forward',CAST(${batchId} AS TEXT),'ترحيل الجاهزين للمطبعة',?,?
      FROM beneficiaries WHERE id IN (SELECT value FROM json_each(?))`,[entityId,actor,at,ids]
  ],[
    `UPDATE beneficiaries SET review_status='forwarded',print_batch_id=${batchId},version=version+1,updated_at=?
      WHERE id IN (SELECT value FROM json_each(?))`,[entityId,at,ids]
  ]];
  if(preview.customsVersions)stmts.unshift([
    `INSERT INTO card_issue_guards(entity_id,revision,valid) SELECT 3,-1,CASE WHEN
      (SELECT COUNT(*) FROM beneficiaries WHERE entity_id=3 AND deleted=0)=?
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN beneficiaries b ON b.id=json_extract(j.value,'$.id')
        WHERE b.id IS NULL OR b.entity_id<>3 OR b.deleted<>0 OR b.version<>json_extract(j.value,'$.version')) THEN 1 ELSE 0 END`,
    [preview.customsVersions.length,JSON.stringify(preview.customsVersions)]
  ]);
  if(preview.customsVersions)stmts.push(['DELETE FROM card_issue_guards WHERE entity_id=3 AND revision=-1']);
  stmts.push([`INSERT INTO print_batch_snapshots(batch_id,operation_id,token,row_count) VALUES(${batchId},${opId},?,?)`,[entityId,entityId,token,n]]);
  // Individual statements stay below D1's parameter limit; batch() is atomic.
  for(let i=0;i<snapshots.length;i++)stmts.push([`INSERT INTO print_batch_items(batch_id,beneficiary_id,position,data) VALUES(${batchId},?,?,?)`,[entityId,snapshots[i].id,i,JSON.stringify(snapshots[i])]]);
  let results;
  try{results=await db.batch(stmts);}catch(e){
    for(const file of copies)await removePhoto(file.code,file.photoFile).catch(()=>{});
    if(/constraint|NOT NULL/i.test(e.message))fail('تغيرت البيانات أو صلاحية المطبعة أو تم ترحيل الدفعة بالفعل؛ افتح معاينة جديدة.');throw e;
  }
  const batchResult=results[preview.customsVersions?1:0];
  const id=Number(batchResult?.lastInsertRowid??batchResult?.lastRowId??batchResult?.meta?.last_row_id);
  return {id,entityId,entity:preview.entity,count:n,printerUserId:printer.id,printerLabel};
}

export async function handoffBatch(id,{readPhoto=storedPhoto}={}){
  if(!Number.isSafeInteger(Number(id))||Number(id)<1)fail('رقم دفعة غير صالح.');
  const db=await getDb();
  const batch=await db.get('SELECT * FROM print_batches WHERE id=?',[Number(id)]);
  if(!batch)fail('دفعة الطباعة غير موجودة.',404);
  const rows=await exportRows({entityId:batch.entity_id,printBatch:batch.id,sort:'card'});
  for(const row of rows){
    const data=await readPhoto(ENTITY_CODES[row.entityId],row.photoFile);
    const ext=data&&imageType(Buffer.from(data));
    row.imageFilename=ext&&row.seq?`${row.seq}.${ext}`:'';
  }
  return {...batch,entity:ENTITY_NAMES[batch.entity_id],count:rows.length,rows};
}
