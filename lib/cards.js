import { createHash } from 'node:crypto';
import { getDb, nowIso } from './db.js';
import { isPrincipal,buildSearchKey } from './derive.js';
import { genderMismatches } from './gender.js';
import {sortFamilyMembers} from './family-order.js';
import {printerEntityIds} from './printer-access.js';

function cardError(message) { const e=new Error(message); e.status=400; return e; }
const bySeq=(a,b)=>(a.seq??Infinity)-(b.seq??Infinity)||a.id-b.id;
const isDate=d=>/^\d{4}(?:-\d{2}-\d{2})?$/.test(d||'');

// Pure planner: general sequence orders employees but never supplies their new card number.
export function planCards(rows, existingFamilies, nextNumber, mismatches=new Map(), companyNumber=1) {
  const families=new Map();
  const existing=new Map(existingFamilies.map(r=>[r.family_key,r]));
  for(const r of rows) (families.get(r.family_key)||families.set(r.family_key,[]).get(r.family_key)).push(r);
  const groups=[...families.values()].sort((a,b)=>bySeq(a.find(r=>isPrincipal(r.relation))||a[0],b.find(r=>isPrincipal(r.relation))||b[0]));
  const issues=[],assignments=[],newFamilies=[];
  let alreadyIssued=0;
  for(const members of groups){
    const orderedMembers=sortFamilyMembers(members);
    const heads=members.filter(r=>isPrincipal(r.relation));
    const head=heads[0];
    const label=head?.name||members[0].employee_name||members[0].name;
    const startIssues=issues.length;
    const issue=(reason,r)=>issues.push({name:r?.name||label,reason,familyKey:members[0].family_key});
    if(heads.length!==1){issue(heads.length?'العائلة فيها أكثر من موظف أساسي':'العائلة بلا موظف أساسي');continue;}
    for(const r of members) if(mismatches.has(r.id)) issue(`صلة القرابة تحتاج مراجعة الجنس؛ المقترح ${mismatches.get(r.id)}`,r);
    if(head.seq==null)issue('الموظف بلا تسلسل عام لترتيبه في قائمة الموظفين');
    const saved=existing.get(head.family_key);
    if(saved&&saved.principal_id!==head.id)issue('تغير الموظف الأساسي لعائلة سبق ترقيمها');
    if (!saved && (!Number.isSafeInteger(nextNumber) || nextNumber < 100001 || nextNumber > 199999)) {
      throw cardError('عداد جليانة خارج نطاق التسلسل المتاح.');
    }
    const base=saved?.card_base||`JFZ2026${companyNumber}${String(nextNumber).slice(1)}`;
    const desired=new Map([[head.id,base]]);
    const roleGroups=new Map();
    for(const r of orderedMembers.filter(r=>r.id!==head.id)) (roleGroups.get(r.relation)||roleGroups.set(r.relation,[]).get(r.relation)).push(r);
    for(const [role,roleMembers] of roleGroups){
      const list=role==='ابن'||role==='ابنة'?roleMembers:[...roleMembers].sort(bySeq);
      if(!['أب','أم','زوجة','زوج','ابن','ابنة'].includes(role)){issue(`صلة غير مدعومة: ${role||'فارغة'}`);continue;}
      if(['أب','أم'].includes(role)&&list.length>1){issue(`العائلة تحتوي أكثر من ${role}`);continue;}
      const children=role==='ابن'||role==='ابنة';
      if(children&&list.length>1){
        for(const r of list)if(!isDate(r.dob))issue('مواليد ناقصة أو غير صالحة لترتيب الأبناء',r);
      }
      const prefix={'أب':'F','أم':'M','زوجة':'W','زوج':'H','ابن':'S','ابنة':'D'}[role];
      for(let i=0;i<list.length;i++)desired.set(list[i].id,base+prefix+(children?i+1:i?i+1:''));
    }
    for(const r of members)if(r.issued_card&&r.issued_card!==desired.get(r.id))issue('ترتيب العائلة تغيّر بعد إصدار البطاقة؛ يلزم مراجعة الرقم السابق',r);
    if(issues.length!==startIssues)continue;
    if(!saved){newFamilies.push({familyKey:head.family_key,principalId:head.id,base});nextNumber++;}
    for(const r of orderedMembers){
      if(r.issued_card){alreadyIssued++;continue;}
      assignments.push({id:r.id,name:r.name,relation:r.relation,card:desired.get(r.id),version:r.version});
    }
  }
  return {assignments,newFamilies,issues,alreadyIssued,nextNumber};
}

export async function canViewCards(user,entityId){
  if(!user)return false;
  if(user.role==='tpa')return true;
  if(user.role==='printer')return (await printerEntityIds(user)).includes(Number(entityId));
  if(user.role!=='entity'||Number(user.entityId)!==Number(entityId))return false;
  return !!(await (await getDb()).get('SELECT cards_visible FROM entities WHERE id=?',[Number(entityId)]))?.cards_visible;
}

// Protect action/JSON payloads as well as visible columns.
export function redactCards(value){
  if(Array.isArray(value))return value.map(redactCards);
  if(!value||typeof value!=='object')return value;
  return Object.fromEntries(Object.entries(value).filter(([key])=>!['card1','card2','issued_card','photoFile'].includes(key)).map(([key,v])=>[key,key==='card'?'':redactCards(v)]));
}

async function prepare(entityId){
  if(Number(entityId)!==2)throw cardError('الترقيم الجديد متاح لجليانة فقط حاليًا.');
  const db=await getDb();
  const rows=await db.all('SELECT * FROM beneficiaries WHERE entity_id=2 AND deleted=0 ORDER BY id');
  const families=await db.all('SELECT * FROM card_families WHERE entity_id=2 ORDER BY family_key');
  const state=await db.get('SELECT s.*,c.number FROM card_numbering_state s JOIN company_numbers c USING(entity_id) WHERE entity_id=2');
  if (!state) throw cardError('حدد رقم الشركة من إدارة الجهات.');
  const mismatches=await genderMismatches({fresh:true});
  const plan=planCards(rows,families,state.next_number,mismatches,state.number);
  const token=createHash('sha256').update(JSON.stringify({rows,families,state,mismatches:[...mismatches].filter(([id])=>rows.some(r=>r.id===id))})).digest('hex');
  return {db,rows,state,plan,token};
}

export async function previewCards(entityId,scope='ready'){
  if(Number(entityId)===3)return (await import('./customs-cards.js')).previewCustomsCards(scope);
  const {plan,token,state}=await prepare(entityId);
  return {companyNumber:state.number,families:plan.newFamilies.length,people:plan.assignments.length,alreadyIssued:plan.alreadyIssued,issues:plan.issues,sample:plan.assignments.slice(0,30),token};
}

export async function issueCards(entityId,token,actor,scope='ready'){
  if(Number(entityId)===3)return (await import('./customs-cards.js')).issueCustomsCards(token,actor,scope);
  const {db,rows,state,plan,token:current}=await prepare(entityId);
  if(!token||token!==current)throw cardError('تغيرت البيانات منذ المعاينة؛ أعد فتح معاينة الترقيم.');
  if(plan.issues.length)throw cardError('عالج مشاكل العائلات الظاهرة في المعاينة قبل إصدار البطاقات.');
  if(!plan.assignments.length)return {issued:0,families:0};
  const at=nowIso();
  const versions=JSON.stringify(rows.map(r=>({id:r.id,version:r.version})));
  const stmts=[[
    `INSERT INTO card_issue_guards(entity_id,revision,valid)
     SELECT 2,?,CASE WHEN (SELECT revision FROM card_numbering_state WHERE entity_id=2)=?
       AND (SELECT number FROM company_numbers WHERE entity_id=2)=?
       AND (SELECT COUNT(*) FROM beneficiaries WHERE entity_id=2 AND deleted=0)=?
       AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN beneficiaries b ON b.id=json_extract(j.value,'$.id')
         WHERE b.id IS NULL OR b.entity_id<>2 OR b.deleted<>0 OR b.version<>json_extract(j.value,'$.version'))
       THEN 1 ELSE 0 END`,[state.revision,state.revision,state.number,rows.length,versions]
  ]];
  for(const f of plan.newFamilies)stmts.push(['INSERT INTO card_families(entity_id,family_key,principal_id,card_base) VALUES(2,?,?,?)',[f.familyKey,f.principalId,f.base]]);
  for(const r of plan.assignments){
    const source=rows.find(b=>b.id===r.id);
    stmts.push(['UPDATE beneficiaries SET issued_card=?,search_key=?,version=version+1,updated_at=? WHERE id=?',[r.card,buildSearchKey({...source,issued_card:r.card,card1:null,card2:null}),at,r.id]]);
    stmts.push([`INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'card_issue','issued_card',NULL,?,'إصدار رقم بطاقة جديد',?,?)`,[r.id,r.card,actor,at]]);
  }
  stmts.push(['UPDATE card_numbering_state SET next_number=?,revision=revision+1 WHERE entity_id=2',[plan.nextNumber]]);
  try{await db.batch(stmts);}catch(e){
    if(/UNIQUE|CHECK|constraint/i.test(e.message))throw cardError('تغيرت بيانات الترقيم أو نُفذت العملية بالفعل؛ حدّث المعاينة.');
    throw e;
  }
  return {issued:plan.assignments.length,families:plan.newFamilies.length};
}
