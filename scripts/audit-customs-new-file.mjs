// Analyze external customs input without opening a writable database.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {DatabaseSync} from 'node:sqlite';
import {normalizeAr} from '../lib/derive.js';
import {sortFamilyMembers} from '../lib/family-order.js';
const X=createRequire(import.meta.url)('xlsx');
const file=process.argv[2],output=path.resolve(process.argv[3]||'outputs/customs-review-20261211');
assert.ok(file,'input file required');fs.mkdirSync(output,{recursive:true});
const bytes=fs.readFileSync(file),sha256=createHash('sha256').update(bytes).digest('hex');
fs.writeFileSync(path.join(output,'source.xlsx'),bytes,{flag:'wx'});
const book=X.read(bytes,{type:'buffer',cellDates:true});
const raw=X.utils.sheet_to_json(book.Sheets[book.SheetNames[0]],{defval:'',raw:true});
const REL={PRINCIPAL:'موظف أساسي',WIFE:'زوجة',HUSBAND:'زوج',FATHER:'أب',MOTHER:'أم',SON:'ابن',DAUGHTER:'ابنة'};
const G={WIFE:'F',HUSBAND:'M',FATHER:'M',MOTHER:'F',SON:'M',DAUGHTER:'F'};
const FLIP={'زوجة':'زوج','زوج':'زوجة','أب':'أم','أم':'أب','ابن':'ابنة','ابنة':'ابن'};
const digits=s=>String(s??'').replace(/[٠-٩]/g,c=>String('٠١٢٣٤٥٦٧٨٩'.indexOf(c)));
const text=v=>String(v??'').replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').trim();
function card(v){const s=text(v).replace(/\s/g,'').toUpperCase();const m=/^(JMR2025)(VIP)?0*(\d+)([A-Z]+\d*)?$/.exec(s);return m?`${m[1]}${m[2]||''}${m[3]}${m[4]||''}`:s;}
function base(v){return /^(JMR2025(?:VIP)?\d+)/.exec(card(v))?.[1]||'';}
function dob(value){
  if(value instanceof Date)return Number.isNaN(value.getTime())?'':value.toISOString().slice(0,10);
  if(typeof value==='number'&&value>3000){const d=X.SSF.parse_date_code(value);return d?`${d.y}-${String(d.m).padStart(2,'0')}-${String(d.d).padStart(2,'0')}`:'';}
  const s=digits(text(value));if(['','لا','null','0000-00-00'].includes(s))return '';
  const m=/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  return m?`${m[3]}-${m[2].padStart(2,'0')}-${m[1].padStart(2,'0')}`:s;
}
function validDob(v){if(!v)return true;if(!/^\d{4}(?:-\d{2}-\d{2})?$/.test(v))return false;const y=Number(v.slice(0,4));if(y<1900||y>2026)return false;if(v.length===4)return true;const d=new Date(`${v}T00:00:00Z`);return !Number.isNaN(d.getTime())&&d.toISOString().slice(0,10)===v;}
const issues=[],differences=[],localOnly=[],sourceOnly=[],duplicateRows=[];
const issue=(r,type,detail,severity='مراجعة')=>issues.push({sourceRow:r.sourceRow,card:r.card,name:r.name,type,detail,severity});
const rows=raw.map((r,i)=>{
  const role=text(r.relationship).toUpperCase(),c=card(r.card_number||(role==='PRINCIPAL'?r.principal_card_number:''));
  const gender=text(r.gender).toUpperCase(),relation=REL[role]||role;
  return {id:i+1,sourceRow:i+2,entity_id:3,name:text(r.full_name),relation,role,dob:dob(r.birth_date),card:c,rawCard:text(r.card_number),principal:card(r.principal_card_number),gender:gender==='FEMALE'?'F':gender==='MALE'?'M':gender,memberStatus:text(r.member_status),employer:text(r.employer),jobNo:text(r.employee_number),phone:text(r.phone),nationalId:text(r.national_number),policy:text(r.policy_number),raw:r};
});
const groups=new Map(),byCard=new Map();
for(const r of rows){
  r.familyKey=r.role==='PRINCIPAL'?base(r.card):base(r.principal)||base(r.card)||`row:${r.sourceRow}`;
  const list=groups.get(r.familyKey)||[];list.push(r);groups.set(r.familyKey,list);
  if(r.card){const list=byCard.get(r.card)||[];list.push(r);byCard.set(r.card,list);}
  if(!r.name)issue(r,'بلا اسم','الاسم فارغ.','مانع مطابقة');
  if(!/^JMR2025(?:VIP)?\d+(?:[WHFMSD]\d*)?$/.test(r.card))issue(r,'بطاقة ناقصة أو غير صالحة',r.card||'رقم البطاقة فارغ.','مانع مطابقة');
  if(!REL[r.role])issue(r,'صلة غير معروفة',r.role,'مانع ترميز');
  if(!r.dob)issue(r,'مواليد ناقصة','يحفظ الترتيب الحالي بين أصحاب المواليد الناقصة.','نقص غير مانع للترتيب');
  else if(!validDob(r.dob))issue(r,'مواليد غير صالحة',r.dob,'يلزم تصحيح');
  if(r.role!=='PRINCIPAL'&&!r.principal)issue(r,'مرجع الموظف ناقص','استُخدم أصل رقم بطاقة الفرد كاقتراح ربط فقط.','مراجعة الربط');
  if(r.principal&&base(r.principal)!==base(r.card))issue(r,'تعارض مرجع العائلة',`مرجع الموظف ${r.principal} يختلف عن أصل بطاقة الفرد ${base(r.card)}.`,'مانع ترميز');
  if(r.gender&&G[r.role]&&r.gender!==G[r.role])issue(r,'تعارض الجنس والصلة',`الجنس الوارد ${r.gender} والصلة ${r.relation}؛ المقترح ${FLIP[r.relation]}.`,'يلزم مراجعة المصدر');
}
for(const [c,list]of byCard)if(list.length>1){
  const same=new Set(list.map(r=>JSON.stringify(r.raw))).size===1;
  for(const r of list){duplicateRows.push({card:c,sourceRow:r.sourceRow,name:r.name,dob:r.dob,relation:r.relation,type:same?'تكرار مطابق':'رقم بطاقة لأكثر من صف',rows:list.map(x=>x.sourceRow).join(', ')});issue(r,same?'تكرار مطابق':'تعارض رقم بطاقة',`صفوف المصدر: ${list.map(x=>x.sourceRow).join(', ')}`,same?'اقتراح دمج مطابق':'مانع مطابقة');}
}
const familyIssues=[];
for(const [key,list]of groups){
  const heads=list.filter(r=>r.role==='PRINCIPAL');
  if(heads.length!==1)familyIssues.push({family:key,heads:heads.length,people:list.length,names:list.map(r=>r.name).join('، '),rows:list.map(r=>r.sourceRow).join(', '),problem:heads.length?'أكثر من موظف':'بلا موظف'});
  for(const role of ['FATHER','MOTHER'])if(list.filter(r=>r.role===role).length>1)familyIssues.push({family:key,heads:heads.length,people:list.length,names:list.filter(r=>r.role===role).map(r=>r.name).join('، '),rows:list.filter(r=>r.role===role).map(r=>r.sourceRow).join(', '),problem:role==='FATHER'?'أكثر من أب':'أكثر من أم'});
  const parent=heads[0];
  if(parent?.dob&&validDob(parent.dob))for(const child of list.filter(r=>['SON','DAUGHTER'].includes(r.role)&&r.dob&&validDob(r.dob))){const age=Number(child.dob.slice(0,4))-Number(parent.dob.slice(0,4));if(age<12||age>80)issue(child,'فارق عمر يحتاج مراجعة',`مواليد الموظف ${parent.dob} ومواليد الابن/الابنة ${child.dob}.`,'مراجعة دون تخمين');}
}
// All local reads are explicitly read-only; this is not a current production baseline.
const db=new DatabaseSync('data/app.db',{readOnly:true});
const local=db.prepare('SELECT * FROM beneficiaries WHERE entity_id=3 AND deleted=0 ORDER BY id').all();db.close();
const localCards=new Map();for(const r of local)for(const c of new Set([card(r.card1),card(r.card2)].filter(Boolean))){const list=localCards.get(c)||[];list.push(r);localCards.set(c,list);}
let uniqueMatches=0,ambiguousMatches=0;
for(const r of rows){
  const matches=localCards.get(r.card)||[];
  if(!matches.length){sourceOnly.push({sourceRow:r.sourceRow,card:r.card,name:r.name,dob:r.dob,relation:r.relation});continue;}
  if(matches.length!==1||byCard.get(r.card)?.length!==1){ambiguousMatches++;continue;}
  uniqueMatches++;const old=matches[0];
  for(const [field,prev,next]of [['الاسم',old.name,r.name],['المواليد',dob(old.dob),r.dob],['صلة القرابة',old.relation,r.relation],['الرقم الوظيفي',text(old.job_no),r.jobNo],['الهاتف',text(old.phone),r.phone],['الرقم الوطني',text(old.national_id),r.nationalId]]){
    if(prev===next)continue;
    const normalized=field==='الاسم'&&normalizeAr(prev)===normalizeAr(next);
    differences.push({sourceRow:r.sourceRow,id:old.id,card:r.card,name:r.name,field,previous:prev||'',incoming:next||'',localStatus:old.review_status,action:!next&&prev?'حفظ القيمة المحلية؛ الجديد فارغ':!prev&&next?'اقتراح استكمال من الملف':normalized?'اختلاف كتابة فقط':'تعارض يحتاج مقارنة بالإنتاج'});
  }
}
for(const r of local)if(![r.card1,r.card2].some(c=>c&&byCard.has(card(c))))localOnly.push({id:r.id,name:r.name,card:r.card1||r.card2||'',relation:r.relation,dob:dob(r.dob),status:r.review_status,action:'حفظ السجل؛ غيابه عن الملف ليس أمر حذف'});
const collator=new Intl.Collator('ar',{sensitivity:'base',numeric:true});
const orderedGroups=[...groups].map(([key,list])=>({key,list,head:list.find(r=>r.role==='PRINCIPAL')})).sort((a,b)=>collator.compare(normalizeAr(a.head?.name||a.list[0].name),normalizeAr(b.head?.name||b.list[0].name))||a.list[0].sourceRow-b.list[0].sourceRow);
const proposed=[];
for(const family of orderedGroups){
  const count=new Map(),ordered=sortFamilyMembers(family.list);
  const trusted=family.list.filter(r=>r.role==='PRINCIPAL').length===1&&!familyIssues.some(x=>x.family===family.key)&&!family.list.some(r=>byCard.get(r.card)?.length!==1||issues.some(x=>x.sourceRow===r.sourceRow&&['مانع ترميز','مانع مطابقة','يلزم مراجعة المصدر'].includes(x.severity)));
  const originalBase=/^(JMR2025(?:VIP)?\d+)/i.exec(family.head?.rawCard||family.head?.card||'')?.[1]||'';
  for(const r of ordered){
    const suffix={WIFE:'W',HUSBAND:'H',FATHER:'F',MOTHER:'M',SON:'S',DAUGHTER:'D'}[r.role];
    const n=(count.get(r.role)||0)+1;count.set(r.role,n);
    const newCard=trusted?(r.role==='PRINCIPAL'?originalBase:originalBase+suffix+(['SON','DAUGHTER'].includes(r.role)||n>1?n:'')):'';
    proposed.push({proposedSeq:proposed.length+1,sourceRow:r.sourceRow,name:r.name,employee:family.head?.name||'',familyKey:family.key,relation:r.relation,dob:r.dob,birthYear:r.dob&&validDob(r.dob)?Number(r.dob.slice(0,4)):null,currentCard:r.rawCard||r.card,proposedCard:newCard,codeStatus:trusted?'اقتراح أولي؛ لم يطبق':'يلزم تدقيق العائلة قبل الترميز',missingDob:!r.dob,cardChanged:!!newCard&&newCard!==(r.rawCard||r.card),photoReference:'لم يتم ربط أو تغيير أي صورة'});
  }
}
const countsBy=(list,key)=>Object.fromEntries([...new Set(list.map(r=>r[key]))].map(v=>[v,list.filter(r=>r[key]===v).length]));
const summary={sourceFile:path.basename(file),sourceSheet:book.SheetNames[0],sourceSha256:sha256,sourceRows:rows.length,sourceFamilies:groups.size,sourceEmployees:rows.filter(r=>r.role==='PRINCIPAL').length,missingBirth:rows.filter(r=>!r.dob).length,invalidBirth:rows.filter(r=>r.dob&&!validDob(r.dob)).length,duplicateCardGroups:[...byCard.values()].filter(list=>list.length>1).length,duplicateCardRows:duplicateRows.length,familyIssues:familyIssues.length,genderRelationConflicts:issues.filter(r=>r.type==='تعارض الجنس والصلة').length,issueCounts:countsBy(issues,'type'),roleCounts:countsBy(rows,'relation'),localComparison:{baseline:'نسخة محلية قديمة، ليست الإنتاج الحالي',localRows:local.length,uniqueMatches,ambiguousMatches,sourceOnly:sourceOnly.length,localOnly:localOnly.length,differenceCounts:countsBy(differences,'field'),preserveLocalNonempty: differences.filter(r=>r.action==='حفظ القيمة المحلية؛ الجديد فارغ').length},proposedCardChanges:proposed.filter(r=>r.cardChanged).length,proposedSeqIsPreview:true,productionWrites:false};
const report={summary,sourceRows:rows.map(({raw,...r})=>r),issues,familyIssues,duplicateRows,differences,sourceOnly,localOnly,proposed};
fs.writeFileSync(path.join(output,'audit.json'),JSON.stringify(report,null,2));
fs.writeFileSync(path.join(output,'summary.json'),JSON.stringify(summary,null,2));
assert.equal(proposed.length,rows.length);assert.equal(new Set(proposed.map(r=>r.sourceRow)).size,rows.length);
assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),sha256);
console.log(JSON.stringify(summary,null,2));
