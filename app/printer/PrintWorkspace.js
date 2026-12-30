'use client';
import {useEffect,useState} from 'react';
import {Dialog,btn} from '../review/ui';
import ExportDialog from '../review/ExportDialog';
import PrintReturn from './PrintReturn';

async function request(url,options){
  const response=await fetch(url,{cache:'no-store',...options});
  const body=await response.json();
  if(!response.ok)throw new Error(body.error||'تعذر الاتصال بالخادم.');
  return body;
}

export function PrintDataTable({rows}){
  const [query,setQuery]=useState(''),[page,setPage]=useState(1);
  const matching=rows.filter(r=>[r.name,r.card,r.employeeName,r.jobNo,r.seq].some(v=>String(v??'').includes(query.trim())));
  const pages=Math.max(1,Math.ceil(matching.length/50)),current=Math.min(page,pages);
  const shown=matching.slice((current-1)*50,current*50);
  return <div className="flex flex-col gap-3">
    <label className="flex items-center gap-3 text-sm">بحث في الدفعة<input value={query} onChange={e=>{setQuery(e.target.value);setPage(1);}} placeholder="الاسم أو رقم البطاقة أو التسلسل" className="h-10 px-3 border border-[#D5DCE6] rounded-lg flex-1" /></label>
    <div className="overflow-auto max-h-[48vh] border border-[#E3E8EF] rounded-lg">
      <table className="w-full text-sm text-right whitespace-nowrap"><thead className="sticky top-0 bg-[#F8FAFC]"><tr>{['الصورة','التسلسل','رقم البطاقة','اسم المستفيد','اسم الموظف','الرقم الوظيفي','صلة القرابة','سنة الميلاد','مسار الصورة'].map(h=><th key={h} className="p-3">{h}</th>)}</tr></thead>
        <tbody>{shown.map(r=><tr key={r.id} className="border-t border-[#E3E8EF]">
          <td className="p-2">{r.photoUrl?<img src={r.photoUrl} alt={`صورة ${r.name}`} loading="lazy" className="w-12 h-12 rounded object-cover"/>:'بلا صورة'}</td>
          <td className="p-2 font-mono">{r.seq??'—'}</td><td dir="ltr" className="p-2 font-mono">{r.card||'غير صادر'}</td>
          <td className="p-2">{r.name}</td><td className="p-2">{r.employeeName||'—'}</td><td className="p-2">{r.jobNo||'—'}</td><td className="p-2">{r.relation}</td>
          <td className="p-2">{String(r.dob||'').slice(0,4)}</td><td dir="ltr" className="p-2 font-mono">{r.imageFilename?`photos/${r.imageFilename}`:'الصورة غير متاحة'}</td>
        </tr>)}</tbody></table>
    </div>
    <div className="flex items-center justify-between gap-3 text-sm"><span>{matching.length} مستفيدًا · صفحة {current} من {pages}</span><div className="flex gap-2"><button className={btn.ghost} disabled={current<=1} onClick={()=>setPage(current-1)}>السابق</button><button className={btn.ghost} disabled={current>=pages} onClick={()=>setPage(current+1)}>التالي</button></div></div>
  </div>;
}

export function HandoffDialog({entityId,ids=null,onClose,onComplete}){
  const [preview,setPreview]=useState(null),[batch,setBatch]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
  const [printerId,setPrinterId]=useState('');
  const selectedPrinter=preview?.printers?.find(p=>p.id===Number(printerId));
  useEffect(()=>{
    const controller=new AbortController();
    const call=ids?request('/api/printer/batches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({preview:true,entityId,ids}),signal:controller.signal}):request(`/api/printer/batches?preview=1&entity=${entityId}`,{signal:controller.signal});
    call.then(r=>setPreview(r.preview)).catch(e=>{if(e.name!=='AbortError')setError(e.message);});
    return()=>controller.abort();
  },[entityId,ids]);
  async function submit(){
    if(busy)return;
    if(!selectedPrinter?.allowed){setError('اختر مطبعة نشطة لها صلاحية الجهة قبل تأكيد الترحيل.');return;}
    setBusy(true);setError('');
    try{
      const result=await request('/api/printer/batches',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entityId,token:preview.token,printerUserId:Number(printerId),ids})});
      setBatch(result.batch);onComplete(result.batch);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  if(exporting)return <ExportDialog total={batch.count} query={`printBatch=${batch.id}&entity=${batch.entityId}&sort=card&grouped=0`} canViewCards defaultCards scopeLabel={`دفعة الطباعة ${batch.id} · ${batch.entity} · ${batch.count} مستفيدًا`} onClose={()=>setExporting(false)} />;
  return <Dialog title={batch?`تم ترحيل دفعة ${batch.id} للمطبعة`:'معاينة ترحيل الجاهزين للمطبعة'} panelWidth={1180} onClose={onClose} sticky={busy}>
    {!preview&&!error&&<p role="status">جارٍ تجهيز البيانات والتحقق من الصور…</p>}
    {error&&<p role="alert" className="text-[#B42318]">{error}</p>}
    {preview&&<>
      <p className="m-0 text-sm">{preview.entity} · {preview.count} مستفيدًا جاهزًا · {preview.photos} صورة متاحة. {ids?<>يشمل المحدد فقط ({preview.selected} محدد: {preview.count} جاهز{preview.notReady?` و${preview.notReady} غير جاهز يُهمَل`:''}). باقي جاهزي الجهة ({Math.max(0,preview.readyTotal-preview.count)}) لا يُرحَّلون.</>:'يشمل جميع الجاهزين في الجهة، بصرف النظر عن تحديد الصفوف أو البحث. لترحيل بعضهم فقط، حدّد الصفوف ثم اضغط «ترحيل المحدد».'}</p>
      <label className="flex flex-col gap-2 text-sm font-semibold">المطبعة التي ستستلم الدفعة<select value={printerId} disabled={busy||!!batch} onChange={e=>{setPrinterId(e.target.value);setError('');}} className="h-11 px-3 border border-[#D5DCE6] rounded-lg bg-white"><option value="">اختر المطبعة — اختيار إلزامي</option>{(preview.printers||[]).map(p=><option key={p.id} value={p.id}>{p.display_name} ({p.username}) · {!p.active?'الحساب موقوف':p.allowed?'مخولة لهذه الجهة':'ليست لها صلاحية هذه الجهة'}</option>)}</select></label>
      {printerId&&!selectedPrinter?.allowed&&<p role="alert" className="m-0 p-3 rounded-lg bg-[#FFF1E5] text-[#B42318] font-semibold">{selectedPrinter&&!selectedPrinter.active?'حساب المطبعة المحدد موقوف.':`المطبعة المحددة ليست لها صلاحية جهة ${preview.entity}.`} لا يمكن الترحيل إليها؛ اختر مطبعة مخولة أو عدّل صلاحياتها من إدارة المستخدمين.</p>}
      {!preview.printers?.length&&<p role="alert" className="m-0 text-[#B42318]">لا توجد حسابات مطبعة. أضف حسابًا وحدد الجهات المسموحة له من إدارة المستخدمين.</p>}
      {batch&&<p role="status" className="m-0 p-3 rounded-lg bg-[#E7F6EC] text-[#126B33]">تم إرسال الدفعة إلى {batch.printerLabel}.</p>}
      {!!preview.issueCount&&<div role="alert" className="p-3 rounded bg-[#FFF1E5] text-sm text-[#B54708]"><b>توجد {preview.issueCount} ملاحظة تمنع الترحيل:</b><ul>{preview.issues.map((r,i)=><li key={`${r.id}-${i}`}>{r.name}: {r.reason}</li>)}</ul></div>}
      <PrintDataTable rows={preview.rows}/>
      <p className="m-0 text-xs text-[#5B6475]">الصور في التصدير تحمل التسلسل العام الحالي وتطابق صفوف Excel. بعد الترحيل تُقفل السجلات عن التعديل. فتح الدفعة أو تنزيلها لا يعني اكتمال الطباعة.</p>
      <div className="flex flex-wrap gap-2">{batch?<><button className={btn.primary} onClick={()=>setExporting(true)}>تصدير بيانات الدفعة والصور</button><a className={btn.ghost} href={`/printer?batch=${batch.id}`}>فتح الدفعة في شاشة المطبعة</a></>:<button className={btn.primary} disabled={busy||!preview.count||!!preview.issueCount||!selectedPrinter?.allowed} onClick={submit}>{busy?'جارٍ الترحيل…':'تأكيد ترحيل الجاهزين'}</button>}<button className={btn.ghost} disabled={busy} onClick={onClose}>إغلاق</button></div>
    </>}
  </Dialog>;
}

export default function PrintWorkspace({batches,initialBatch=null}){
  const [selected,setSelected]=useState(initialBatch?String(initialBatch):''),[batch,setBatch]=useState(null),[error,setError]=useState(''),[exporting,setExporting]=useState(false);
  useEffect(()=>{
    setBatch(null);setError('');if(!selected)return;
    const controller=new AbortController();
    request(`/api/printer/batches?batch=${selected}`,{signal:controller.signal}).then(r=>setBatch(r.batch)).catch(e=>{if(e.name!=='AbortError')setError(e.message);});
    return()=>controller.abort();
  },[selected]);
  return <section className="bg-white border border-[#E3E8EF] rounded-2xl p-5 flex flex-col gap-4">
    <h2 className="m-0 text-lg font-bold">دفعات الطباعة والبيانات المرسلة</h2>
    <label className="flex flex-wrap items-center gap-3 text-sm">دفعة الطباعة<select value={selected} onChange={e=>setSelected(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-lg"><option value="">اختر دفعة</option>{batches.map(b=><option key={b.id} value={b.id}>دفعة {b.id} · {b.entity} · {b.total} مستفيدًا · {b.printer_label||'دفعة سابقة'} · {b.created_at.slice(0,10)}</option>)}{initialBatch&&!batches.some(b=>b.id===Number(initialBatch))&&<option value={initialBatch}>دفعة {initialBatch}</option>}</select></label>
    {batch?.printer_label&&<p className="m-0 text-sm font-semibold">المطبعة المستلمة: {batch.printer_label}</p>}
    {!batches.length&&!selected&&<p>لم تُرحّل دفعات بعد. يرسل المدير الجاهزين من شاشة المراجعة.</p>}
    {error&&<p role="alert" className="text-[#B42318]">{error}</p>}
    {selected&&!batch&&!error&&<p role="status">جارٍ تحميل الدفعة…</p>}
    {batch&&<><div className="flex flex-wrap justify-between gap-3"><p className="m-0">دفعة {batch.id} · {batch.entity} · {batch.count} مستفيدًا</p><button className={btn.primary} disabled={!batch.count} onClick={()=>setExporting(true)}>تصدير Excel والصور</button></div><PrintReturn key={`r${batch.id}`} batchId={batch.id}/><PrintDataTable key={batch.id} rows={batch.rows}/><p className="m-0 text-sm text-[#5B6475]">فك ضغط الحزمة وضع Excel بجانب مجلد photos، ثم افتح الملف في برنامج الطباعة واستخدم رقم البطاقة ومسار الصورة. لا تُسجّل الدفعة كمطبوعة بمجرد تنزيلها.</p></>}
    {exporting&&batch&&<ExportDialog total={batch.count} query={`printBatch=${batch.id}&entity=${batch.entity_id}&sort=card&grouped=0`} canViewCards defaultCards scopeLabel={`دفعة ${batch.id} · ${batch.entity} · ${batch.count} مستفيدًا`} onClose={()=>setExporting(false)}/>}
  </section>;
}
