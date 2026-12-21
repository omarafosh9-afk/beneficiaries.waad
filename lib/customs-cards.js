import {createHash} from 'node:crypto';
import {getDb,nowIso} from './db.js';
import {buildSearchKey,isPrincipal} from './derive.js';
import {sortFamilyMembers} from './family-order.js';
const locked=r=>['forwarded','printed','delivered'].includes(r.review_status);
const error=message=>{throw Object.assign(new Error(message),{status:400});};

export function planCustomsCards(rows,existingFamilies,nextNumber,targetIds,companyNumber=2){
  const families=new Map(),existing=new Map(existingFamilies.map(f=>[f.family_key,f]));
  for(const r of rows){const list=families.get(r.family_key)||[];list.push(r);families.set(r.family_key,list);}
  const selected=[...families.values()].filter(list=>list.some(r=>targetIds.has(r.id))).sort((a,b)=>Math.min(...a.filter(r=>targetIds.has(r.id)).map(r=>r.seq??Infinity))-Math.min(...b.filter(r=>targetIds.has(r.id)).map(r=>r.seq??Infinity))||a[0].id-b[0].id);
  const assignments=[],newFamilies=[],issues=[],blocked=new Set();let alreadyIssued=0,provisional=0;
  for(const members of selected){
    const targets=members.filter(r=>targetIds.has(r.id)),heads=members.filter(r=>isPrincipal(r.relation)),start=issues.length;
    const issue=(reason,r)=>issues.push({id:r?.id,name:r?.name||heads[0]?.name||members[0].employee_name||members[0].name,familyKey:members[0].family_key,reason});
    if(heads.length!==1){for(const r of targets){issue(heads.length?'أكثر من موظف أساسي في العائلة':'لا يوجد موظف أساسي نشط؛ راجع ربط العائلة',r);blocked.add(r.id);}continue;}
    const head=heads[0],saved=existing.get(head.family_key);
    if (!saved && (!Number.isSafeInteger(nextNumber) || nextNumber < 200001 || nextNumber > 299999)) {
      error('عداد الجمارك خارج نطاق التسلسل المتاح.');
    }
    const base=saved?.card_base||`JMR2026${companyNumber}${String(nextNumber).slice(1)}`;
    if(saved&&saved.principal_id!==head.id)issue('الموظف الأساسي تغير لعائلة سبق ترقيمها');
    const desired=new Map([[head.id,base]]),roles=new Map();
    for(const r of sortFamilyMembers(members).filter(r=>r.id!==head.id)){const list=roles.get(r.relation)||[];list.push(r);roles.set(r.relation,list);}
    for(const [role,list]of roles){
      const prefix={'أب':'F','أم':'M','زوجة':'W','زوج':'H','ابن':'S','ابنة':'D'}[role];
      if(!prefix){issue('صلة قرابة غير مدعومة',list[0]);continue;}
      if(['أب','أم'].includes(role)&&list.length>1){
        if(list.some(r=>targetIds.has(r.id)||r.issued_card))issue(`العائلة تحتوي أكثر من ${role}`);
        continue;
      }
      const child=['ابن','ابنة'].includes(role);
      if(child&&list.some(r=>!r.dob))provisional++;
      for(let i=0;i<list.length;i++){
        const r=list[i];desired.set(r.id,base+prefix+(child||i>0?i+1:''));
        if(child&&/^\d{4}/.test(r.dob||'')&&/^\d{4}/.test(head.dob||'')){
          const gap=Number(r.dob.slice(0,4))-Number(head.dob.slice(0,4));
          if((gap<12||gap>80)&&targetIds.has(r.id))issue('صلة ابن/ابنة لا تتفق مع فرق العمر؛ يلزم مراجعة الجهة',r);
        }
      }
    }
    for(const r of members)if(r.issued_card&&r.issued_card!==desired.get(r.id)&&locked(r))issue('تغيير الترتيب يمس بطاقة مرحلة؛ يلزم إجراء تصحيح وإعادة طباعة معتمد',r);
    if(issues.length!==start){for(const r of targets)blocked.add(r.id);continue;}
    if(!saved){newFamilies.push({familyKey:head.family_key,principalId:head.id,base});nextNumber++;}
    for(const r of sortFamilyMembers(members)){
      if(r.issued_card===desired.get(r.id)){if(targetIds.has(r.id))alreadyIssued++;continue;}
      if(targetIds.has(r.id)||r.issued_card)assignments.push({id:r.id,name:r.name,relation:r.relation,card:desired.get(r.id),previous:r.issued_card||null,version:r.version});
    }
  }
  return {assignments,newFamilies,issues,blockedPeople:blocked.size,alreadyIssued,nextNumber,provisional};
}
async function prepare(scope){
  if(!['ready','all'].includes(scope))error('نطاق الترقيم غير صالح.');
  const db=await getDb();
  if(!await db.get('SELECT 1 FROM customs_card_setup WHERE entity_id=3'))error('يجب تجهيز دفعة البداية للجمارك من تحديث الترقيم أولًا.');
  const rows=await db.all('SELECT * FROM beneficiaries WHERE entity_id=3 AND deleted=0 ORDER BY id');
  const families=await db.all('SELECT * FROM card_families WHERE entity_id=3 ORDER BY family_key');
  const state=await db.get('SELECT s.*,c.number FROM card_numbering_state s JOIN company_numbers c USING(entity_id) WHERE entity_id=3');
  if (!state) error('حدد رقم الشركة من إدارة الجهات.');
  const targetIds=new Set(rows.filter(r=>!locked(r)&&(scope==='all'||(['correct','modified'].includes(r.review_status)&&r.photo_file&&r.dob))).map(r=>r.id));
  const plan=planCustomsCards(rows,families,state.next_number,targetIds,state.number);
  const token=createHash('sha256').update(JSON.stringify({rows,families,state,scope})).digest('hex');
  return {db,rows,state,plan,token,targetIds};
}
export async function previewCustomsCards(scope='ready'){
  const {plan,token,targetIds,state}=await prepare(scope);
  return {companyNumber:state.number,families:plan.newFamilies.length,people:plan.assignments.length,selectedPeople:targetIds.size,blockedPeople:plan.blockedPeople,alreadyIssued:plan.alreadyIssued,issues:plan.issues,sample:plan.assignments.slice(0,30),provisional:plan.provisional,partialAllowed:true,scope,token};
}
export async function customsHandoffCheck(){
  const {plan,rows,token}=await prepare('ready');
  return {token,versions:rows.map(r=>({id:r.id,version:r.version})),issues:[...plan.issues,...plan.assignments.map(r=>({id:r.id,name:r.name,reason:r.previous?'ترميز البطاقة يحتاج تحديثًا حسب المواليد؛ أعد معاينة ترقيم البطاقات.':'رقم البطاقة الجديد غير صادر.'}))]};
}
export async function issueCustomsCards(token,actor,scope='ready'){
  const {db,rows,state,plan,token:current}=await prepare(scope);
  if(!token||token!==current)error('تغيرت البيانات منذ المعاينة؛ أعد فتح معاينة الترقيم.');
  if(!plan.assignments.length)return {issued:0,families:0,blockedPeople:plan.blockedPeople};
  const versions=JSON.stringify(rows.map(r=>({id:r.id,version:r.version}))),at=nowIso();
  const stmts=[[
    `INSERT INTO card_issue_guards(entity_id,revision,valid) SELECT 3,?,CASE WHEN
      (SELECT revision FROM card_numbering_state WHERE entity_id=3)=?
      AND (SELECT number FROM company_numbers WHERE entity_id=3)=?
      AND (SELECT COUNT(*) FROM beneficiaries WHERE entity_id=3 AND deleted=0)=?
      AND NOT EXISTS(SELECT 1 FROM json_each(?) j LEFT JOIN beneficiaries b ON b.id=json_extract(j.value,'$.id')
       WHERE b.id IS NULL OR b.entity_id<>3 OR b.deleted<>0 OR b.version<>json_extract(j.value,'$.version')) THEN 1 ELSE 0 END`,[state.revision,state.revision,state.number,rows.length,versions]
  ]];
  for(const family of plan.newFamilies)stmts.push(['INSERT INTO card_families(entity_id,family_key,principal_id,card_base) VALUES(3,?,?,?)',[family.familyKey,family.principalId,family.base]]);
  for(const r of plan.assignments)if(r.previous)stmts.push(['UPDATE beneficiaries SET issued_card=NULL WHERE id=?',[r.id]]);
  const byId=new Map(rows.map(r=>[r.id,r]));
  for(const r of plan.assignments){
    stmts.push(['UPDATE beneficiaries SET issued_card=?,search_key=?,version=version+1,updated_at=? WHERE id=?',[r.card,buildSearchKey({...byId.get(r.id),card1:null,card2:null,issued_card:r.card}),at,r.id]]);
    stmts.push(["INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'card_issue','issued_card',?,?,?, ?,?)",[r.id,r.previous,r.card,'ترقيم الجمارك الجديد حسب العائلة والمواليد',actor,at]]);
  }
  stmts.push(['UPDATE card_numbering_state SET next_number=?,revision=revision+1 WHERE entity_id=3',[plan.nextNumber]]);
  try{await db.batch(stmts);}catch(e){if(/constraint|UNIQUE|CHECK/i.test(e.message))error('تغيرت بيانات الترقيم؛ أعد المعاينة.');throw e;}
  return {issued:plan.assignments.length,families:plan.newFamilies.length,blockedPeople:plan.blockedPeople};
}
