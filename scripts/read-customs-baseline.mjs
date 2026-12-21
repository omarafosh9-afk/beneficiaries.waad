// Read-only, transaction-consistent customs baseline. Never exports passwords.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
const arg=(key,fallback)=>{const i=process.argv.indexOf(key);return i<0?fallback:process.argv[i+1];};
const out=arg('--out');if(!out)throw new Error('--out required');
const db=new DatabaseSync(arg('--db','/data/app.db'),{readOnly:true});
db.exec('BEGIN');
try{
  const entity=db.prepare('SELECT * FROM entities WHERE id=3').get();
  if(!entity||entity.code!=='Jamarek')throw new Error('Customs entity mismatch; no export.');
  const beneficiaries=db.prepare('SELECT * FROM beneficiaries WHERE entity_id=3 ORDER BY id').all();
  const events=db.prepare('SELECT e.* FROM beneficiary_events e JOIN beneficiaries b ON b.id=e.beneficiary_id WHERE b.entity_id=3 ORDER BY e.id').all();
  const operations=db.prepare('SELECT * FROM operations WHERE entity_id=3 ORDER BY id').all();
  const operationItems=db.prepare('SELECT i.* FROM operation_items i JOIN beneficiaries b ON b.id=i.beneficiary_id WHERE b.entity_id=3 ORDER BY i.op_id,i.beneficiary_id').all();
  const printBatches=db.prepare('SELECT * FROM print_batches WHERE entity_id=3 ORDER BY id').all();
  const tables=new Set(db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r=>r.name));
  const batchItems=tables.has('print_batch_items')?db.prepare('SELECT i.* FROM print_batch_items i JOIN print_batches p ON p.id=i.batch_id WHERE p.entity_id=3 ORDER BY i.batch_id,i.position').all():[];
  const photos=[];
  for(const file of new Set(beneficiaries.map(r=>r.photo_file).filter(Boolean))){
    if(path.basename(file)!==file||/[\\/]|\.\./.test(file)){photos.push({file,exists:false,unsafe:true});continue;}
    const full=path.join(arg('--storage','/storage'),entity.code,file),exists=fs.existsSync(full);
    const bytes=exists?fs.readFileSync(full):null;
    const format=bytes?(bytes.length>=12&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP'?'webp':bytes.length>=8&&bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex'))?'png':bytes.length>=3&&bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'jpg':null):null;
    photos.push({file,exists,format,...(exists?{sha256:createHash('sha256').update(bytes).digest('hex')}: {})});
  }
  const active=beneficiaries.filter(r=>!r.deleted),approved=active.filter(r=>r.review_status==='correct'),photoMap=new Map(photos.map(r=>[r.file,r]));
  const normalize=value=>String(value||'').trim().replace(/\s/g,'').toUpperCase().replace(/^(JMR2025)(VIP)?0*(\d+)/,(_,p,v,n)=>p+(v||'')+n);
  const byCard=new Map(),bySeq=new Map(),byPhotoHash=new Map();
  const families=new Map();
  for(const row of active){
    const group=families.get(row.family_key)||[];group.push(row);families.set(row.family_key,group);
    for(const card of new Set([row.card1,row.card2,row.issued_card].filter(Boolean).map(normalize))){const list=byCard.get(card)||[];list.push(row.id);byCard.set(card,list);}
    if(row.seq!=null){const list=bySeq.get(row.seq)||[];list.push(row.id);bySeq.set(row.seq,list);}
    const hash=photoMap.get(row.photo_file)?.sha256;if(hash){const list=byPhotoHash.get(hash)||[];list.push(row.id);byPhotoHash.set(hash,list);}
  }
  const issues=[],roles={'زوجة':'W','زوج':'H','أب':'F','أم':'M','ابن':'S','ابنة':'D','موظف أساسي':'','موظف':''};
  for(const row of approved){
    const issue=(type,detail)=>issues.push({id:row.id,name:row.name,seq:row.seq,type,detail});
    if(!Number.isSafeInteger(row.seq)||row.seq<1)issue('التسلسل العام مفقود أو غير صالح',row.seq??null);
    else if((bySeq.get(row.seq)||[]).length>1)issue('التسلسل العام مكرر',bySeq.get(row.seq));
    const card=normalize(row.card1||row.card2),parsed=/^JMR\d{4}(?:VIP)?\d+([WHFMSD]?)(\d*)$/.exec(card);
    if(!card)issue('بلا رقم بطاقة','يجب توفير الرقم البديل قبل إزالة القديم.');
    else if(!parsed)issue('صيغة بطاقة تحتاج مراجعة',card);
    else if(Object.hasOwn(roles,row.relation)&&parsed[1]!==roles[row.relation])issue('ترميز الصلة لا يطابق البيانات',`${row.relation}: ${card}`);
    if(card&&(byCard.get(card)||[]).length>1)issue('رقم بطاقة مكرر',byCard.get(card));
    if(!String(row.name||'').trim())issue('الاسم فارغ',null);
    const family=families.get(row.family_key)||[],heads=family.filter(r=>['موظف أساسي','موظف'].includes(r.relation));
    if(heads.length!==1)issue('مرجع الموظف يحتاج مراجعة',{familyKey:row.family_key,employees:heads.length});
    const base=value=>/^(JMR\d{4}(?:VIP)?\d+)/.exec(normalize(value))?.[1];
    if(heads.length===1){
      const head=heads[0],headBase=base(head.card1||head.card2),ownBase=base(card);
      if(headBase&&ownBase&&headBase!==ownBase)issue('أصل البطاقة يختلف عن بطاقة موظف العائلة',{principalId:head.id,principalCard:head.card1||head.card2,memberCard:card});
      if(['ابن','ابنة'].includes(row.relation)&&/^\d{4}/.test(row.dob||'')&&/^\d{4}/.test(head.dob||'')){
        const gap=Number(String(row.dob).slice(0,4))-Number(String(head.dob).slice(0,4));
        if(gap<12||gap>80)issue('فارق العمر مع الموظف يحتاج مراجعة',{principalId:head.id,principalBirth:head.dob,memberBirth:row.dob});
      }
    }
    for(const role of ['أب','أم'])if(row.relation===role&&family.filter(r=>r.relation===role).length>1)issue('أكثر من سجل بنفس صلة الوالد في العائلة',{relation:role,ids:family.filter(r=>r.relation===role).map(r=>r.id)});
    const photo=photoMap.get(row.photo_file);
    if(!photo?.exists)issue('الصورة غير موجودة',row.photo_file||null);
    else if(!photo.format)issue('صيغة الصورة غير مدعومة',row.photo_file);
    else if((byPhotoHash.get(photo.sha256)||[]).length>1)issue('محتوى الصورة مستخدم لسجلات أخرى؛ يلزم تدقيق',byPhotoHash.get(photo.sha256));
    const year=Number(String(row.dob||'').slice(0,4));if(!row.dob||!Number.isInteger(year)||year<1900||year>2026)issue('مواليد ناقصة أو غير صالحة',row.dob||null);
  }
  const oldNumbers=approved.filter(r=>[r.card1,r.card2].some(c=>/^JMR2025/i.test(String(c||'').trim())));
  const replacements=approved.filter(r=>[r.issued_card,r.card1,r.card2].some(c=>/^JMR2026(?:VIP)?\d+(?:[WHFMSD]\d*)?$/i.test(String(c||'').trim())));
  const approvedAudit={scope:'الجمارك — الحالة صحيح فقط',expected:459,actual:approved.length,expectedCountMatches:approved.length===459,
    oldCardHolders:oldNumbers.length,newNumberHolders:replacements.length,
    peopleWithIssues:new Set(issues.map(r=>r.id)).size,notes:issues.length,
    issueCounts:Object.fromEntries([...new Set(issues.map(r=>r.type))].map(type=>[type,issues.filter(r=>r.type===type).length])),
    issues,sample:issues.slice(0,15),deletionPerformed:false};
  const data={readOnly:true,source:'production',capturedAt:new Date().toISOString(),schema:db.prepare('PRAGMA user_version').get().user_version,entity,beneficiaries,events,operations,operationItems,printBatches,batchItems,photos,approvedAudit};
  fs.writeFileSync(out,JSON.stringify(data),{flag:'wx',mode:0o600});
  const {issues:details,...auditSummary}=approvedAudit;
  console.log(JSON.stringify({readOnly:true,entity:entity.name_ar,records:beneficiaries.length,events:events.length,photos:photos.length,availablePhotos:photos.filter(r=>r.exists).length,approvedAudit:auditSummary,file:out},null,2));
  db.exec('COMMIT');
}finally{db.close();}
