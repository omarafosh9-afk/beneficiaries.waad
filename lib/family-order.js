import {isPrincipal} from './derive.js';

export const isChild=relation=>relation==='ابن'||relation==='ابنة';
const yearOf=row=>/^\d{4}(?:-\d{2}-\d{2})?$/.test(row.dob||'')?Number(row.dob.slice(0,4)):Infinity;
export function previousOrder(a,b){
  const left=a.previousSeq??a.previous_seq??a.seq??Infinity;
  const right=b.previousSeq??b.previous_seq??b.seq??Infinity;
  return left-right||a.id-b.id;
}

// Compare exact dates only when the entire birth-year group has exact dates.
// Otherwise preserve that year's previous sequence, avoiding invented days/months.
export function sortChildrenByBirth(rows){
  const years=new Map();
  for(const r of rows){const year=yearOf(r);const list=years.get(year)||[];list.push(r);years.set(year,list);}
  return [...years].sort(([a],[b])=>a-b).flatMap(([,list])=>{
    const exact=list.every(r=>/^\d{4}-\d{2}-\d{2}$/.test(r.dob||''));
    return [...list].sort(exact?(a,b)=>a.dob.localeCompare(b.dob)||previousOrder(a,b):previousOrder);
  });
}

export function sortFamilyMembers(rows){
  const rank=r=>isPrincipal(r.relation)?0:['زوجة','زوج'].includes(r.relation)?1:r.relation==='أب'?2:r.relation==='أم'?3:isChild(r.relation)?4:5;
  const children=sortChildrenByBirth(rows.filter(r=>isChild(r.relation)));
  const childPositions=new Map(children.map((r,i)=>[r.id,i]));
  return [...rows].sort((a,b)=>rank(a)-rank(b)||(isChild(a.relation)&&isChild(b.relation)?childPositions.get(a.id)-childPositions.get(b.id):previousOrder(a,b)));
}
