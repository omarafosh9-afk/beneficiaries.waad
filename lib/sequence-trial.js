import {isPrincipal,normalizeAr} from './derive.js';
import {sortFamilyMembers} from './family-order.js';

export const TRIAL_ID='jalyana40';
export function trialEnabled(){return process.env.ENABLE_JALYANA_TRIAL==='1';}
export function assertTrial(filter){
  if(!filter.sequenceTrial)return;
  if(!trialEnabled()||filter.sequenceTrial!==TRIAL_ID||Number(filter.entityId)!==2){
    throw Object.assign(new Error('تجربة التسلسل متاحة في النسخة المحلية المخصصة لجليانة فقط.'),{status:400});
  }
}
export function trialSelect(filter){
  if(!filter.sequenceTrial)return 'b.*';
  assertTrial(filter);
  return `b.*, (SELECT new_seq FROM local_sequence_trial WHERE beneficiary_id=b.id) trial_seq,
    (SELECT old_seq FROM local_sequence_trial WHERE beneficiary_id=b.id) trial_previous_seq`;
}
export async function trialInfo(db){
  if(!trialEnabled())return null;
  const exists=await db.get("SELECT name FROM sqlite_master WHERE type='table' AND name='local_sequence_trial_meta'");
  return exists?await db.get('SELECT * FROM local_sequence_trial_meta WHERE id=?',[TRIAL_ID]):null;
}
export function planAlphabeticalTrial(rows,count=40){
  if(!Number.isInteger(count)||count<1)throw new Error('عدد الموظفين غير صحيح.');
  const families=new Map();
  for(const row of rows){
    if(row.entity_id!==2||row.deleted)continue;
    const list=families.get(row.family_key)||[];list.push(row);families.set(row.family_key,list);
  }
  const valid=[],excluded=[];
  for(const [key,members]of families){
    const heads=members.filter(r=>isPrincipal(r.relation));
    if(heads.length!==1){excluded.push({familyKey:key,reason:heads.length?'أكثر من موظف أساسي':'بلا موظف أساسي'});continue;}
    valid.push({head:heads[0],members});
  }
  const compare=new Intl.Collator('ar',{sensitivity:'base',numeric:true});
  valid.sort((a,b)=>compare.compare(normalizeAr(a.head.name),normalizeAr(b.head.name))||a.head.id-b.head.id);
  const selected=valid.slice(0,count),items=[];
  for(let i=0;i<selected.length;i++){
    const {head,members}=selected[i];
    const ordered=sortFamilyMembers(members);
    for(const r of ordered)items.push({id:r.id,oldSeq:r.seq??null,newSeq:items.length+1,principalId:head.id,employeeOrder:i+1,employeeName:head.name});
  }
  return {employees:selected.length,items,excluded};
}
