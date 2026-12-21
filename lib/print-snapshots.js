import {getDb} from './db.js';
import {normalizeAr} from './derive.js';

export async function printSnapshotRows(filter){
  const db=await getDb();
  const header=await db.get(`SELECT s.*,p.entity_id,o.undone_at FROM print_batch_snapshots s
    JOIN print_batches p ON p.id=s.batch_id LEFT JOIN operations o ON o.id=s.operation_id WHERE s.batch_id=?`,[Number(filter.printBatch)]);
  if(!header)return null; // Historical batches use their existing live records.
  if(header.undone_at)throw Object.assign(new Error('تم التراجع عن ترحيل هذه الدفعة؛ لا يمكن تصديرها للطباعة.'),{status:409});
  if(filter.entityId&&Number(filter.entityId)!==header.entity_id)return [];
  let rows=(await db.all('SELECT data FROM print_batch_items WHERE batch_id=? ORDER BY position',[header.batch_id])).map(r=>({...JSON.parse(r.data),batch:header.batch_id}));
  // بطاقات سُحبت من الطباعة («تعديل بعد الطباعة») لا تظهر في ملف الدفعة ولا تراها المطبعة.
  const pulled=new Set((await db.all("SELECT i.beneficiary_id id FROM print_batch_items i JOIN beneficiaries b ON b.id=i.beneficiary_id WHERE i.batch_id=? AND b.review_status='reprint'",[header.batch_id])).map(r=>r.id));
  if(pulled.size)rows=rows.filter(r=>!pulled.has(r.id));
  const q=normalizeAr(filter.q);
  if(q)rows=rows.filter(r=>normalizeAr([r.name,r.employeeName,r.jobNo,r.card].join(' ')).includes(q));
  if(filter.relation)rows=rows.filter(r=>r.relation===filter.relation);
  const compare=new Intl.Collator('en',{numeric:true,sensitivity:'base'}),dir=filter.dir==='desc'?-1:1;
  if(filter.sort==='card')rows.sort((a,b)=>Number(!a.card)-Number(!b.card)||dir*compare.compare(a.card,b.card)||a.id-b.id);
  else if(filter.sort==='serial')rows.sort((a,b)=>dir*((a.seq??Infinity)-(b.seq??Infinity))||a.id-b.id);
  return rows;
}
