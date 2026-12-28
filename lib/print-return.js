// ملف المطبوع: تنزّل المطبعة قالب الدفعة، تضيف تاريخ الطباعة، وترفعه. المعاينة تعرض ما سيحدث قبل أي تسجيل.
// التأكيد يحوّل المرحَّل إلى «مطبوع» ويحفظ التاريخ، ويُسجَّل في سجل العمليات (قابل للتراجع).
import {createHash} from 'node:crypto';
import * as XLSX from 'xlsx';
import {getDb,nowIso} from './db.js';
import {exportRows,resolveFull} from './beneficiaries.js';
import {ENTITY_NAMES} from './derive.js';
import {withOperation} from './operations.js';

const H_DATE='تاريخ الطباعة',H_CARD='رقم البطاقة',H_SEQ='التسلسل العام';
const MAX_FILE=10*1024*1024,MAX_ROWS=20000;
const fail=(message,status=400)=>{throw Object.assign(new Error(message),{status});};
const digits=s=>String(s).replace(/[٠-٩]/g,d=>'٠١٢٣٤٥٦٧٨٩'.indexOf(d)).replace(/[۰-۹]/g,d=>'۰۱۲۳۴۵۶۷۸۹'.indexOf(d));
const norm=s=>digits(String(s??'')).replace(/\s+/g,' ').trim();

async function loadBatch(id){
  id=Number(id);
  if(!Number.isSafeInteger(id)||id<1)fail('رقم دفعة غير صالح.');
  const batch=await (await getDb()).get('SELECT * FROM print_batches WHERE id=?',[id]);
  if(!batch)fail('دفعة الطباعة غير موجودة.',404);
  const rows=await exportRows({entityId:batch.entity_id,printBatch:id,sort:'card'});
  return {batch,rows};
}

// قالب الدفعة = نفس أعمدة ملف التصدير الذي تستلمه المطبعة + عمودان: Printed (1) و Pdate (تاريخ الطباعة).
const H_PRINTED='Printed',H_PDATE='Pdate';
const DATE_HEADERS=[H_PDATE,H_DATE],PRINTED_HEADERS=[H_PRINTED,'مطبوع'];
const STATUS_AR={forwarded:'مرحّل',printed:'مطبوع',delivered:'مُسلَّم'};
export async function printReturnTemplate(batchId){
  const {batch,rows}=await loadBatch(batchId);
  const data=rows.map(r=>{
    const ext=String(r.photoFile||'').match(/\.(\w+)$/)?.[1]||'',name=ext&&r.seq?`${r.seq}.${ext}`:'';
    return {'الجهة':r.entity||'',[H_SEQ]:r.seq??'','الدفعة':r.listBatch||'','التسلسل في الدفعة':r.serial??'','الرقم الوظيفي':r.jobNo||'','اسم الموظف':r.employeeName||'',
      'اسم المستفيد':r.name||'','صلة القرابة':r.relation||'','المواليد':String(r.dob||'').match(/\b\d{4}\b/)?.[0]||'','رقم الهاتف':r.phone||'',[H_CARD]:r.card||'',
      'اسم ملف الصورة':name,'مسار الصورة':name?`photos/${name}`:'','الحالة':STATUS_AR[r.status]||r.status||'','حالة المستفيد':r.benStatus||'','سبب التعديل':r.reason||'','ملاحظة TPA':r.note||'',
      [H_PRINTED]:'',[H_PDATE]:''};
  });
  const sheet=XLSX.utils.json_to_sheet(data,{header:Object.keys(data[0]||{'الجهة':'',[H_SEQ]:'','الدفعة':'','التسلسل في الدفعة':'','الرقم الوظيفي':'','اسم الموظف':'','اسم المستفيد':'','صلة القرابة':'','المواليد':'','رقم الهاتف':'',[H_CARD]:'','اسم ملف الصورة':'','مسار الصورة':'','الحالة':'','حالة المستفيد':'','سبب التعديل':'','ملاحظة TPA':'',[H_PRINTED]:'',[H_PDATE]:''})});
  const note=XLSX.utils.aoa_to_sheet([
    ['تعليمات'],['لكل بطاقة مطبوعة: اكتب 1 في عمود Printed وتاريخ الطباعة في عمود Pdate (مثال 2026-12-21 أو 21/12/2026، ويقبل التاريخ مع الوقت).'],
    ['البطاقات غير المطبوعة: اترك العمودين فارغين؛ لن تُسجَّل.'],['لا تغيّر عمودي «'+H_CARD+'» و«'+H_SEQ+'»؛ بهما يُطابَق السجل.'],
  ]);
  const book=XLSX.utils.book_new();book.Workbook={Views:[{RTL:true}]};
  XLSX.utils.book_append_sheet(book,sheet,'Sheet1');XLSX.utils.book_append_sheet(book,note,'تعليمات');
  return {buffer:XLSX.write(book,{type:'buffer',bookType:'xlsx'}),filename:`print-return-batch-${batch.id}.xlsx`,
    contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'};
}

const pad=n=>String(n).padStart(2,'0');
function validDate(y,m,d){
  const t=new Date(Date.UTC(y,m-1,d));
  if(t.getUTCFullYear()!==y||t.getUTCMonth()!==m-1||t.getUTCDate()!==d)return null;
  const iso=`${y}-${pad(m)}-${pad(d)}`;
  if(y<2020)return {error:'التاريخ قديم جدًا.'};
  if(iso>new Date(Date.now()+864e5).toISOString().slice(0,10))return {error:'تاريخ في المستقبل.'};
  return {iso};
}
// يقبل رقم Excel التسلسلي، أو yyyy-mm-dd، أو dd/mm/yyyy (اليوم أولًا).
export function parsePrintDate(value){
  if(value===null||value===undefined||value==='')return {empty:true};
  if(typeof value==='number'){
    if(value<36526||value>80000)return {error:'تاريخ غير مفهوم.'};
    const t=new Date(Date.UTC(1899,11,30)+Math.floor(value)*864e5);
    return validDate(t.getUTCFullYear(),t.getUTCMonth()+1,t.getUTCDate())||{error:'تاريخ غير صالح.'};
  }
  const s=norm(value);
  if(!s)return {empty:true};
  let m=s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
  if(m)return validDate(+m[1],+m[2],+m[3])||{error:'تاريخ غير صالح.'};
  m=s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[ T].*)?$/);
  if(m)return validDate(+m[3],+m[2],+m[1])||{error:'تاريخ غير صالح.'};
  return {error:'صيغة التاريخ غير مفهومة.'};
}

function readSheet(buffer){
  if(!buffer?.length)fail('الملف فارغ.');
  if(buffer.length>MAX_FILE)fail('الملف أكبر من 10 ميغابايت.',413);
  let book;
  try{book=XLSX.read(buffer,{type:'buffer',cellDates:false});}catch{fail('تعذّرت قراءة الملف. استخدم Excel (xlsx) أو CSV.');}
  const name=book.SheetNames.find(n=>/^(Sheet1|المطبوع|المستفيدون)$/.test(n))||book.SheetNames[0];
  const grid=XLSX.utils.sheet_to_json(book.Sheets[name],{header:1,raw:true,defval:''});
  const at=grid.slice(0,10).findIndex(r=>r.some(c=>DATE_HEADERS.includes(norm(c))));
  if(at<0)fail(`لم أجد عمود «${H_PDATE}» (تاريخ الطباعة) في الملف. نزّل القالب واستخدمه كما هو.`);
  const head=grid[at].map(norm),card=head.indexOf(H_CARD),seq=head.findIndex(h=>h===H_SEQ||h==='التسلسل'),date=head.findIndex(h=>DATE_HEADERS.includes(h)),printed=head.findIndex(h=>PRINTED_HEADERS.includes(h));
  if(card<0&&seq<0)fail(`لم أجد عمود «${H_CARD}» ولا «${H_SEQ}» لمطابقة السجلات.`);
  const lines=[];
  grid.slice(at+1).forEach((r,i)=>{if(r.some(c=>norm(c)!==''))lines.push({line:at+i+2,card:card>=0?norm(r[card]):'',seq:seq>=0?norm(r[seq]):'',date:r[date],printed:printed>=0?norm(r[printed]):null});});
  if(lines.length>MAX_ROWS)fail('عدد الصفوف كبير جدًا.',413);
  return lines;
}

const planToken=(batch,updates)=>createHash('sha256').update(JSON.stringify({batch,updates})).digest('hex');

async function analyze(batchId,buffer){
  const {batch,rows}=await loadBatch(batchId);
  const lines=readSheet(buffer);
  const db=await getDb();
  // الملف قد يضم صفوف أكثر من دفعة طباعة للجهة نفسها: غير الموجود في هذه الدفعة يُبحث عنه بين مرحَّلي الجهة (بالبطاقة أو التسلسل).
  const inBatch=new Set(rows.map(r=>r.id));
  const others=(await exportRows({entityId:batch.entity_id,sort:'card'})).filter(r=>!inBatch.has(r.id));
  const live=new Map((await db.all('SELECT id,review_status,printed_at,version,deleted,print_batch_id FROM beneficiaries WHERE id IN (SELECT value FROM json_each(?))',[JSON.stringify([...rows,...others].map(r=>r.id))])).map(r=>[r.id,r]));
  const byCard=new Map(),bySeq=new Map();
  for(const r of [...others,...rows]){if(r.card)byCard.set(String(r.card).toUpperCase(),r);if(r.seq!=null)bySeq.set(String(r.seq),r);}
  const seen=new Map(),out=[],updates=[];
  for(const l of lines){
    const item={line:l.line,card:l.card,seq:l.seq,name:'',date:'',status:'error',message:''};
    out.push(item);
    const a=l.card?byCard.get(l.card.toUpperCase()):null,b=l.seq?bySeq.get(l.seq):null;
    const row=a||b;
    if(!row){item.message=(l.card||l.seq)?'غير موجود في هذه الدفعة.':'لا يوجد رقم بطاقة ولا تسلسل.';continue;}
    item.name=row.name;item.card=row.card||l.card;item.seq=row.seq??l.seq;
    if(a&&b&&a.id!==b.id){item.message='رقم البطاقة والتسلسل يشيران إلى مستفيدين مختلفين.';continue;}
    const d=parsePrintDate(l.date);
    if(d.empty&&l.printed&&l.printed!=='0'){item.message='مُعلَّم مطبوعًا لكن بلا تاريخ في عمود Pdate.';continue;}
    if(d.empty){item.status='skip';item.message='غير مطبوع (بلا تاريخ) — لن يُسجَّل.';continue;}
    if(d.error){item.message=d.error;item.date=norm(l.date);continue;}
    item.date=d.iso;
    if(seen.has(row.id)){item.message=`مكرر (ظهر في السطر ${seen.get(row.id)}).`;continue;}
    seen.set(row.id,l.line);
    const cur=live.get(row.id);
    if(!cur||cur.deleted){item.message='السجل محذوف.';continue;}
    if(!['forwarded','printed','delivered'].includes(cur.review_status)){item.message=`حالة السجل لا تسمح بتسجيل الطباعة${cur.review_status==='reprint'?' (تعديل بعد الطباعة)':cur.review_status==='correct'||cur.review_status==='modified'?' (لم يُرحَّل بعد)':''}.`;continue;}
    if(cur.printed_at===d.iso){item.status='same';item.message='مسجَّل بنفس التاريخ.';continue;}
    item.status=cur.printed_at?'change':'ok';
    item.message=cur.printed_at?`سيتغير التاريخ من ${cur.printed_at}.`:cur.review_status==='forwarded'?'سيصبح «مطبوع».':'سيُسجَّل التاريخ.';
    if(!inBatch.has(row.id))item.message+=` (من دفعة أخرى${cur.print_batch_id?` رقم ${cur.print_batch_id}`:''}).`;
    updates.push({id:row.id,date:d.iso,version:cur.version,name:row.name,status:cur.review_status});
  }
  return {batch,rows,lines,out,updates,seen,inBatch};
}

export async function previewPrintReturn(batchId,buffer){
  const {batch,rows,lines,out,updates,seen,inBatch}=await analyze(batchId,buffer);
  const today=nowIso().slice(0,10);
  const counts={file:lines.length,ok:0,change:0,same:0,skip:0,error:0};
  for(const i of out)counts[i.status]++;
  counts.missing=rows.length-[...seen.keys()].filter(id=>inBatch.has(id)).length;
  const token=planToken(batch.id,updates);
  return {batchId:batch.id,entity:ENTITY_NAMES[batch.entity_id],total:rows.length,counts,today,
    rows:[...out.filter(r=>r.status==='error'),...out.filter(r=>r.status!=='error')].slice(0,300),
    truncated:out.length>300,token,updates:updates.length};
}

export async function commitPrintReturn(batchId,buffer,token,actor){
  const {batch,updates:plan}=await analyze(batchId,buffer);
  if(!token||token!==planToken(batch.id,plan))fail('تغيرت البيانات منذ المعاينة؛ أعد المعاينة.',409);
  if(!plan.length)fail('لا توجد سجلات صالحة للتسجيل.');
  const db=await getDb(),at=nowIso();
  await withOperation({kind:'print',title:`تسجيل طباعة دفعة ${batch.id} (${plan.length} بطاقة)`,entityId:batch.entity_id,ids:plan.map(p=>p.id),actor},async()=>{
    const stmts=[];
    for(const p of plan){
      stmts.push([`UPDATE beneficiaries SET review_status=CASE WHEN review_status='forwarded' THEN 'printed' ELSE review_status END,
        printed_at=?,version=version+1,updated_at=? WHERE id=? AND version=? AND deleted=0`,[p.date,at,p.id,p.version]]);
      stmts.push(["INSERT INTO beneficiary_events(beneficiary_id,action,field,new_value,reason,actor,at) VALUES(?,'print','printed_at',?,?,?,?)",[p.id,p.date,`ملف المطبوع · دفعة ${batch.id}`,actor,at]]);
    }
    for(let i=0;i<stmts.length;i+=500)await db.batch(stmts.slice(i,i+500));
  });
  return {batchId:batch.id,updated:plan.length};
}


// تحويلات يدوية (TPA): «مرحّل»/«تعديل بعد الطباعة» ← «مطبوع» بتاريخ يختاره المدير،
// و«مرحّل»/«مطبوع» ← «تعديل بعد الطباعة» (خطأ اكتُشف: نسحبها من المطبعة ونصححها ونطبعها نحن، ولا تراها المطبعة). غير المطابق للحالة المصدر يُتجاهل.
async function pick(target,sources){
  const db=await getDb();
  const rows=(await resolveFull(db,target,null)).filter(r=>!r.deleted);
  return {db,all:rows.length,rows:rows.filter(r=>sources.includes(r.review_status))};
}
const TO_PRINTED=['forwarded','reprint'],TO_REPRINT=['forwarded','printed'];
export async function previewMarkPrinted(target){
  const {all,rows}=await pick(target,TO_PRINTED);
  return {forwarded:rows.length,reprinted:rows.filter(r=>r.review_status==='reprint').length,other:all-rows.length};
}
export async function previewMarkReprint(target){
  const {all,rows}=await pick(target,TO_REPRINT);
  return {printed:rows.length,other:all-rows.length};
}
// «تعديل بعد الطباعة» ← «صحيح» (جاهز للترحيل من جديد): للسجلات التي صُححت ونريدها أن تذهب للمطبعة. تشترط صورة ومواليد.
export async function previewMarkReady(target){
  const {all,rows}=await pick(target,['reprint']);
  const ok=rows.filter(r=>r.photo_file&&r.dob);
  return {ready:ok.length,incomplete:rows.length-ok.length,other:all-rows.length};
}
export async function markReady(target,actor){
  const {db,rows}=await pick(target,['reprint']);
  const ok=rows.filter(r=>r.photo_file&&r.dob);
  if(!ok.length)fail('لا توجد سجلات «تعديل بعد الطباعة» مكتملة (صورة ومواليد) ضمن التحديد.');
  const at=nowIso(),stmts=[];
  for(const r of ok){
    stmts.push(["UPDATE beneficiaries SET review_status='correct',review_note=NULL,version=version+1,updated_at=? WHERE id=? AND review_status='reprint'",[at,r.id]]);
    stmts.push(["INSERT INTO beneficiary_events(beneficiary_id,action,field,old_value,new_value,reason,actor,at) VALUES(?,'edit','review_status','reprint','correct','إعادة إلى جاهز للترحيل للمطبعة',?,?)",[r.id,actor,at]]);
  }
  for(let i=0;i<stmts.length;i+=500)await db.batch(stmts.slice(i,i+500));
  return {ready:ok.length,incomplete:rows.length-ok.length};
}
export async function markPrinted(target,date,actor){
  const d=parsePrintDate(String(date||''));
  if(!d.iso)fail(d.error||'اختر تاريخ الطباعة.');
  const {db,rows}=await pick(target,TO_PRINTED);
  if(!rows.length)fail('لا توجد سجلات «مرحّل» أو «تعديل بعد الطباعة» ضمن التحديد.');
  const at=nowIso(),stmts=[];
  for(const r of rows){
    stmts.push(["UPDATE beneficiaries SET review_status='printed',printed_at=?,review_note=CASE WHEN review_status='reprint' THEN NULL ELSE review_note END,version=version+1,updated_at=? WHERE id=? AND review_status IN ('forwarded','reprint')",[d.iso,at,r.id]]);
    stmts.push(["INSERT INTO beneficiary_events(beneficiary_id,action,field,new_value,reason,actor,at) VALUES(?,'print','printed_at',?,?,?,?)",[r.id,d.iso,r.review_status==='reprint'?'طباعة بعد التعديل':'تحويل يدوي من مرحّل إلى مطبوع',actor,at]]);
  }
  for(let i=0;i<stmts.length;i+=500)await db.batch(stmts.slice(i,i+500));
  return {printed:rows.length,date:d.iso};
}
export async function markReprint(target,reason,actor){
  const why=String(reason||'').trim();
  if(why.length<3)fail('اكتب سبب التعديل بعد الطباعة.');
  if(why.length>300)fail('السبب طويل جدًا.');
  const {db,rows}=await pick(target,TO_REPRINT);
  if(!rows.length)fail('لا توجد سجلات «مرحّل» أو «مطبوع» ضمن التحديد.');
  const at=nowIso(),stmts=[];
  for(const r of rows){
    stmts.push(["UPDATE beneficiaries SET review_status='reprint',review_note=?,version=version+1,updated_at=? WHERE id=? AND review_status IN ('forwarded','printed')",[why,at,r.id]]);
    stmts.push(["INSERT INTO beneficiary_events(beneficiary_id,action,reason,actor,at) VALUES(?,'reprint',?,?,?)",[r.id,why,actor,at]]);
  }
  for(let i=0;i<stmts.length;i+=500)await db.batch(stmts.slice(i,i+500));
  return {reprint:rows.length};
}
