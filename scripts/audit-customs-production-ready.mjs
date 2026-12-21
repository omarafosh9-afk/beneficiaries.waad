import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {sortChildrenByBirth} from '../lib/family-order.js';
const input=process.argv[2],output=process.argv[3]||'outputs/customs-ready-459-20261211';
assert.ok(input);const sourceBytes=fs.readFileSync(input),data=JSON.parse(sourceBytes);
assert.equal(data.readOnly,true);assert.equal(data.entity.id,3);assert.equal(data.entity.code,'Jamarek');
const active=data.beneficiaries.filter(r=>!r.deleted),ready=active.filter(r=>['correct','modified'].includes(r.review_status)&&r.photo_file&&r.dob),ids=new Set(ready.map(r=>r.id));
const photos=new Map(data.photos.map(p=>[p.file,p])),families=new Map(),cards=new Map(),seqs=new Map(),hashes=new Map();
const canonical=value=>String(value||'').trim().toUpperCase().replace(/\s/g,'').replace(/^(JMR2025)(VIP)?0*(\d+)/,(_,p,v,n)=>p+(v||'')+n);
const add=(map,key,row)=>{if(key==null||key==='')return;const list=map.get(key)||[];list.push(row);map.set(key,list);};
for(const r of active){add(families,r.family_key,r);add(seqs,r.seq,r);for(const c of new Set([r.card1,r.card2,r.issued_card].filter(Boolean).map(canonical)))add(cards,c,r);add(hashes,photos.get(r.photo_file)?.sha256,r);}
const issues=[],roleCodes={'موظف أساسي':'','موظف':'','زوجة':'W','زوج':'H','أب':'F','أم':'M','ابن':'S','ابنة':'D'};
const issue=(r,type,detail,action,level='مراجعة')=>issues.push({id:r.id,name:r.name,status:r.review_status,seq:r.seq,relation:r.relation,dob:r.dob,card:r.card1||r.card2||'',type,detail,action,level});
const format=r=>`#${r.id} ${r.name}`;
for(const r of ready){
  const c=canonical(r.card1||r.card2),m=/^(JMR\d{4}(?:VIP)?\d+)([WHFMSD]?)(\d*)$/.exec(c),family=families.get(r.family_key)||[];
  if(!Number.isSafeInteger(r.seq)||r.seq<1)issue(r,'التسلسل مفقود أو غير صالح',String(r.seq??''),'يلزم تسلسل صالح قبل التصدير','مانع تصدير');
  else if(seqs.get(r.seq)?.length>1)issue(r,'تسلسل مكرر',seqs.get(r.seq).map(format).join('، '),'يلزم معالجة التكرار','مانع تصدير');
  if(!c)issue(r,'بلا رقم بطاقة','','إصدار رقم جديد؛ لا حاجة لحذف رقم غير موجود','يلزم ترقيم');
  else{
    if(!m)issue(r,'صيغة البطاقة القديمة غير سليمة',c,'تصحيح المرجع عند إصدار الأرقام الجديدة','مراجعة ترقيم');
    else if(!/^JMR202[56](?:VIP)?\d/.test(c))issue(r,'بادئة البطاقة لا تطابق أرقام الجمارك الحالية',c,'مراجعة بادئة الرقم القديم عند إصدار البديل','مراجعة ترقيم');
    if(cards.get(c)?.length>1)issue(r,'رقم بطاقة مكرر',cards.get(c).map(format).join('، '),'تحديد هوية كل سجل قبل إصدار الأرقام','مراجعة هوية');
    if(m&&Object.hasOwn(roleCodes,r.relation)&&m[2]!==roleCodes[r.relation])issue(r,'ترميز قديم لا يطابق الصلة',`${r.relation}؛ ${c}`,'اعتماد الصلة الصحيحة ثم إصدار الترميز الجديد','مراجعة ترقيم');
  }
  const heads=family.filter(b=>['موظف أساسي','موظف'].includes(b.relation));
  if(heads.length!==1){const deletedHeads=data.beneficiaries.filter(b=>b.deleted&&b.family_key===r.family_key&&['موظف أساسي','موظف'].includes(b.relation));issue(r,'مرجع الموظف يحتاج مراجعة',`عدد الموظفين النشطين: ${heads.length}؛ العائلة ${r.family_key}${deletedHeads.length?`؛ الموظف المحذوف: ${deletedHeads.map(format).join('، ')}`:''}`,'مراجعة سبب حذف الموظف وربط الأبناء؛ لا استرجاع تلقائي للمحذوف','مراجعة ربط');}
  const head=heads.length===1?heads[0]:null;
  if(head&&m){const hm=/^(JMR\d{4}(?:VIP)?\d+)/.exec(canonical(head.card1||head.card2));if(hm&&hm[1]!==m[1])issue(r,'اختلاف أصل بطاقة الموظف والفرد',`${head.name}: ${head.card1||head.card2}؛ الفرد: ${c}`,'تدقيق رقم الموظف القديم دون تغيير ربط الصورة','مراجعة ترقيم');}
  const year=Number(String(r.dob||'').slice(0,4));
  if(!/^\d{4}(?:-\d{2}-\d{2})?$/.test(r.dob||'')||year<1900||year>2026)issue(r,'مواليد غير صالحة',r.dob,'التصحيح من مصدر موثق','مراجعة بيانات');
  if(head&&['ابن','ابنة'].includes(r.relation)){
    const hy=Number(String(head.dob||'').slice(0,4)),gap=year-hy;
    if(hy&&year&&(gap<12||gap>80))issue(r,'فارق العمر يتعارض مع صلة الابن',`الموظف ${head.name} (${hy})؛ الفرد ${r.name} (${year})؛ الصلة ${r.relation}`,'مراجعة صلة القرابة أو سنة الميلاد مع الجهة؛ لا تصحيح بالتخمين','مراجعة بيانات');
  }
  const photo=photos.get(r.photo_file);
  if(!photo?.exists)issue(r,'الصورة غير موجودة',r.photo_file,'توفير صورة صاحب السجل','مانع صور');
  else if(!photo.format)issue(r,'صيغة الصورة غير مدعومة',r.photo_file,'فحص الملف الأصلي','مانع صور');
  if(photo?.sha256&&hashes.get(photo.sha256)?.length>1)issue(r,'محتوى صورة مستخدم لأكثر من سجل',hashes.get(photo.sha256).map(format).join('، '),'تدقيق بصري؛ تطابق المحتوى وحده لا يحدد الشخص الصحيح','مراجعة صور');
}
for(const family of families.values()){
  const ordered=sortChildrenByBirth(family.filter(r=>['ابن','ابنة'].includes(r.relation)));
  for(const role of ['ابن','ابنة']){
    const members=ordered.filter(r=>r.relation===role);
    // Missing sibling dates allow a stable provisional order; do not call it an error.
    if(members.some(r=>!r.dob))continue;
    for(let i=0;i<members.length;i++){
      const r=members[i];if(!ids.has(r.id))continue;
      const suffix=/([SD])(\d+)$/.exec(canonical(r.card1||r.card2));
      if(suffix&&Number(suffix[2])!==i+1)issue(r,'ترتيب ترميز الأبناء حسب الميلاد',`القديم ${suffix[0]}؛ المقترح ${(role==='ابن'?'S':'D')+(i+1)}`,'تحديث الترميز مع إصدار الأرقام الجديدة','مراجعة ترقيم');
    }
  }
}
const peopleWithIssues=new Set(issues.map(r=>r.id)),counts=Object.fromEntries([...new Set(issues.map(r=>r.type))].map(type=>[type,issues.filter(r=>r.type===type).length]));
const records=ready.sort((a,b)=>a.seq-b.seq).map(r=>({...r,photoExists:!!photos.get(r.photo_file)?.exists,photoFormat:photos.get(r.photo_file)?.format||'',expectedExportFilename:`${r.seq}.${photos.get(r.photo_file)?.format||''}`,issues:issues.filter(i=>i.id===r.id).map(i=>i.type).join('؛ ')}));
const summary={capturedAt:data.capturedAt,sourceSha256:createHash('sha256').update(sourceBytes).digest('hex'),ready:ready.length,correct:ready.filter(r=>r.review_status==='correct').length,modified:ready.filter(r=>r.review_status==='modified').length,approvedIncomplete:active.filter(r=>['correct','modified'].includes(r.review_status)&&(!r.photo_file||!r.dob)).length,cardMissing:ready.filter(r=>!r.card1&&!r.card2).length,cardPresent:ready.filter(r=>r.card1||r.card2).length,newIssued:ready.filter(r=>r.issued_card).length,seqMissing:ready.filter(r=>!Number.isSafeInteger(r.seq)||r.seq<1).length,seqDuplicate:ready.filter(r=>seqs.get(r.seq)?.length>1).length,missingPhotos:ready.filter(r=>!photos.get(r.photo_file)?.exists).length,unsupportedPhotos:ready.filter(r=>photos.get(r.photo_file)?.exists&&!photos.get(r.photo_file)?.format).length,duplicatePhotos:issues.filter(r=>r.type==='محتوى صورة مستخدم لأكثر من سجل').length,peopleWithIssues:peopleWithIssues.size,peopleNoDetectedIssues:ready.length-peopleWithIssues.size,notes:issues.length,issueCounts:counts,productionWrites:false};
fs.mkdirSync(output,{recursive:true});fs.writeFileSync(path.join(output,'audit.json'),JSON.stringify({summary,records,issues},null,2));console.log(JSON.stringify(summary,null,2));
