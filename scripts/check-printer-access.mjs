// فحص للقراءة فقط: لماذا لا ترى المطبعة دفعات؟ يعرض حسابات المطبعة وصلاحياتها والدفعات ومستلميها.
import {DatabaseSync} from 'node:sqlite';
const i=process.argv.indexOf('--db'),file=i>0?process.argv[i+1]:'data/app.db';
const db=new DatabaseSync(file,{readOnly:true});
const all=(s,p=[])=>db.prepare(s).all(...p);
console.log('== الجهات ==');console.table(all('SELECT id,code,name_ar FROM entities ORDER BY id'));
console.log('== حسابات المطبعة وصلاحياتها ==');
console.table(all(`SELECT u.id,u.username,u.display_name,u.active,
  COALESCE((SELECT group_concat(a.entity_id) FROM printer_entity_access a WHERE a.user_id=u.id),'(لا شيء)') entities FROM users u WHERE u.role='printer' ORDER BY u.id`));
console.log('== الدفعات ==');
console.table(all(`SELECT p.id,p.entity_id,e.name_ar entity,p.created_at,p.printer_user_id,p.printer_label,
  CASE WHEN o.undone_at IS NOT NULL THEN 'متراجَع عنها' WHEN s.batch_id IS NULL THEN 'قديمة بلا لقطة' ELSE 'سليمة' END state,
  COALESCE(s.row_count,(SELECT COUNT(*) FROM beneficiaries b WHERE b.print_batch_id=p.id)) cards
  FROM print_batches p JOIN entities e ON e.id=p.entity_id LEFT JOIN print_batch_snapshots s ON s.batch_id=p.id
  LEFT JOIN operations o ON o.id=s.operation_id ORDER BY p.id`));
console.log('== من يرى ماذا (دفعة × مطبعة) ==');
console.table(all(`SELECT p.id batch,u.username printer,
  CASE WHEN u.active=0 THEN 'الحساب موقوف'
       WHEN NOT EXISTS(SELECT 1 FROM printer_entity_access a WHERE a.user_id=u.id AND a.entity_id=p.entity_id) THEN 'لا صلاحية للجهة'
       WHEN p.printer_user_id IS NOT NULL AND p.printer_user_id<>u.id THEN 'الدفعة لمطبعة أخرى'
       ELSE 'تراها' END verdict
  FROM print_batches p CROSS JOIN users u WHERE u.role='printer' ORDER BY p.id,u.id`));
db.close();
