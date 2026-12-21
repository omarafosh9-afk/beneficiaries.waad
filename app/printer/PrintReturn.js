'use client';
// رفع ملف المطبوع (القالب + تاريخ الطباعة): معاينة تبيّن ما سيدخل وما سيُرفض، ثم تأكيد التسجيل.
import {useRef,useState} from 'react';
import {btn} from '../review/ui';

const TONE={ok:'#126B33',change:'#B54708',same:'#5B6475',skip:'#5B6475',error:'#B42318'};
const LABEL={ok:'سيُسجَّل',change:'تغيير تاريخ',same:'بلا تغيير',skip:'بلا تاريخ',error:'مرفوض'};

async function call(url,options){
  const r=await fetch(url,{cache:'no-store',...options});
  const body=await r.json();
  if(!r.ok)throw new Error(body.error||'تعذر الاتصال بالخادم.');
  return body;
}

export default function PrintReturn({batchId}){
  const [file,setFile]=useState(null),[preview,setPreview]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[done,setDone]=useState(null);
  const input=useRef(null);
  const url=`/api/printer/returns?batch=${batchId}`;
  async function choose(e){
    const f=e.target.files?.[0];
    setPreview(null);setDone(null);setError('');setFile(f||null);
    if(!f)return;
    setBusy(true);
    try{setPreview((await call(url,{method:'POST',body:f})).preview);}catch(err){setError(err.message);}finally{setBusy(false);}
  }
  async function commit(){
    if(busy||!file||!preview)return;
    setBusy(true);setError('');
    try{
      setDone((await call(`${url}&commit=1&token=${preview.token}`,{method:'POST',body:file})).result);
      setPreview(null);setFile(null);if(input.current)input.current.value='';
    }catch(err){setError(err.message);}finally{setBusy(false);}
  }
  const c=preview?.counts;
  return <section className="border border-[#E3E8EF] rounded-xl p-4 flex flex-col gap-3 bg-[#F8FAFC]" aria-label="ملف المطبوع">
    <h3 className="m-0 text-base font-bold">ملف المطبوع وتاريخ الطباعة</h3>
    <p className="m-0 text-sm text-[#5B6475]">القالب هو نفس ملف «قائمة البطاقات» الذي تستلمه المطبعة مع عمودين: Printed (1) وPdate (تاريخ الطباعة). املأهما للبطاقات المطبوعة ثم ارفع الملف، وستظهر معاينة قبل أي تسجيل.</p>
    <div className="flex flex-wrap items-center gap-3">
      <a className={btn.ghost} href={url} download>تحميل القالب</a>
      <label className="text-sm font-semibold flex items-center gap-2">رفع الملف<input ref={input} type="file" accept=".xlsx,.xls,.csv" disabled={busy} onChange={choose}/></label>
    </div>
    {busy&&<p role="status" className="m-0 text-sm">جارٍ المعالجة…</p>}
    {error&&<p role="alert" className="m-0 text-[#B42318] font-semibold">{error}</p>}
    {done&&<p role="status" className="m-0 p-3 rounded-lg bg-[#E7F6EC] text-[#126B33] font-semibold">تم تسجيل طباعة {done.updated} بطاقة. يمكن التراجع من صفحة العمليات. <a className="underline" href={`/printer?batch=${batchId}`}>تحديث الدفعة</a></p>}
    {preview&&<>
      <p className="m-0 text-sm" dir="rtl">في الدفعة {preview.total} بطاقة · في الملف {c.file} صفًا:
        {' '}<b style={{color:TONE.ok}}>{c.ok} جديد</b> · <b style={{color:TONE.change}}>{c.change} تغيير تاريخ</b> · {c.same} بلا تغيير · {c.skip} بلا تاريخ · <b style={{color:TONE.error}}>{c.error} مرفوض</b> · {c.missing} من الدفعة لم يرد في الملف</p>
      <div className="overflow-auto max-h-[40vh] border border-[#E3E8EF] rounded-lg bg-white">
        <table className="w-full text-sm text-right whitespace-nowrap"><thead className="sticky top-0 bg-[#F8FAFC]"><tr>{['السطر','الحالة','رقم البطاقة','التسلسل','اسم المستفيد','تاريخ الطباعة (كما فُهم)','ملاحظة'].map(h=><th key={h} className="p-2 font-bold">{h}</th>)}</tr></thead>
          <tbody>{preview.rows.map(r=><tr key={r.line} className="border-t border-[#E3E8EF]">
            <td className="p-2 font-mono">{r.line}</td><td className="p-2 font-bold" style={{color:TONE[r.status]}}>{LABEL[r.status]}</td>
            <td dir="ltr" className="p-2 font-mono">{r.card||'—'}</td><td className="p-2 font-mono">{r.seq||'—'}</td><td className="p-2">{r.name||'—'}</td>
            <td dir="ltr" className="p-2 font-mono">{r.date||'—'}</td><td className="p-2">{r.message}</td></tr>)}</tbody></table>
      </div>
      {preview.truncated&&<p className="m-0 text-xs text-[#5B6475]">المعروض أول 300 صف (المرفوضة أولًا).</p>}
      {c.error>0&&<p className="m-0 text-sm text-[#B54708]">الصفوف المرفوضة لن تُسجَّل؛ يُسجَّل الصالح فقط.</p>}
      <div><button className={btn.primary} disabled={busy||!preview.updates} onClick={commit}>تسجيل {preview.updates} بطاقة كمطبوعة</button></div>
    </>}
  </section>;
}
