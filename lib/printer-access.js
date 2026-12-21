import {getDb} from './db.js';

function denied(){throw Object.assign(new Error('لا تملك صلاحية الاطلاع على هذه الجهة أو دفعاتها.'),{status:403});}
export async function handoffPrinters(entityId){
  return (await (await getDb()).all(`SELECT u.id,u.username,u.display_name,u.active,
    EXISTS(SELECT 1 FROM printer_entity_access a WHERE a.user_id=u.id AND a.entity_id=?) granted
    FROM users u WHERE u.role='printer' ORDER BY u.display_name,u.id`,[Number(entityId)])).map(u=>({...u,allowed:!!u.active&&!!u.granted}));
}
export async function handoffPrinter(printerId,entityId){
  const id=Number(printerId);
  if(!Number.isSafeInteger(id)||id<1)throw Object.assign(new Error('اختر المطبعة التي تريد ترحيل الدفعة إليها.'),{status:400});
  const printer=(await handoffPrinters(entityId)).find(u=>u.id===id);
  if(!printer||!printer.allowed)throw Object.assign(new Error(!printer?'حساب المطبعة غير موجود.':!printer.active?`حساب المطبعة «${printer.display_name}» موقوف؛ لا يمكن الترحيل إليه.`:`المطبعة «${printer.display_name}» ليست لها صلاحية هذه الجهة؛ اختر مطبعة مخولة أو عدّل صلاحياتها من إدارة المستخدمين.`),{status:400});
  return printer;
}
export async function printerEntityIds(user){
  if(user?.role!=='printer')return [];
  const db=await getDb();
  return (await db.all(`SELECT a.entity_id FROM printer_entity_access a JOIN users u ON u.id=a.user_id
    WHERE u.id=? AND u.active=1 AND u.role='printer' ORDER BY a.entity_id`,[Number(user.id)])).map(r=>r.entity_id);
}
export async function assertPrinterEntity(user,entityId){
  if(user?.role==='tpa')return;
  if(user?.role!=='printer'||!(await printerEntityIds(user)).includes(Number(entityId)))denied();
}
export async function assertPrinterBatch(user,batchId){
  if(user?.role==='tpa')return;
  const row=await (await getDb()).get('SELECT entity_id,printer_user_id FROM print_batches WHERE id=?',[Number(batchId)||-1]);
  if(!row)denied();
  await assertPrinterEntity(user,row.entity_id);
  if(row.printer_user_id!=null&&row.printer_user_id!==Number(user.id))denied();
}
export async function assertPrinterPhoto(user,entityId,file){
  await assertPrinterEntity(user,entityId);
  if(user.role==='tpa')return;
  const db=await getDb();
  const snapshot=await db.get(`SELECT 1 FROM print_batch_items i JOIN print_batches p ON p.id=i.batch_id
    JOIN print_batch_snapshots s ON s.batch_id=p.id JOIN operations o ON o.id=s.operation_id
    WHERE p.entity_id=? AND json_extract(i.data,'$.photoFile')=? AND o.undone_at IS NULL
      AND (p.printer_user_id IS NULL OR p.printer_user_id=?) LIMIT 1`,[Number(entityId),file,Number(user.id)]);
  if(snapshot)return;
  const legacy=await db.get(`SELECT 1 FROM beneficiaries b JOIN print_batches p ON p.id=b.print_batch_id
    WHERE p.entity_id=? AND b.entity_id=? AND b.deleted=0 AND b.photo_file=?
      AND b.review_status IN ('forwarded','printed','delivered')
      AND (p.printer_user_id IS NULL OR p.printer_user_id=?)
      AND NOT EXISTS(SELECT 1 FROM print_batch_snapshots s WHERE s.batch_id=p.id) LIMIT 1`,[Number(entityId),Number(entityId),file,Number(user.id)]);
  if(!legacy)denied();
}
