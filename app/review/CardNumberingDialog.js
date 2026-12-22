'use client';
import { useEffect, useState } from 'react';
import { Dialog, btn, relLabel } from './ui';

export default function CardNumberingDialog({ entityId=2,entityName,onClose, onIssued }) {
  const customs=Number(entityId)===3;
  const [scope,setScope]=useState('ready');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [result, setResult] = useState(null);
  async function load() {
    setBusy(true); setError(''); setPreview(null);
    try {
      const r = await fetch(`/api/cards?entity=${entityId}&scope=${scope}`); const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(j.error || 'تعذّرت معاينة الترقيم');
      setPreview(j.preview);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  useEffect(() => { load(); }, [entityId,scope]);
  async function issue() {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/cards', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ entityId,scope, token: preview.token }) });
      const j = await r.json(); if (!r.ok || !j.ok) throw new Error(j.error || 'تعذّر إصدار الأرقام');
      setResult(j.result); onIssued();
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  return <Dialog title={`ترقيم البطاقات · ${customs?'الجمارك':entityName||'جليانة'}`} onClose={onClose} sticky={busy} wide>
    {customs&&!result&&<label className="flex flex-col gap-2 text-sm">نطاق الترقيم<select value={scope} disabled={busy} onChange={e=>setScope(e.target.value)} className="h-10 border rounded-lg px-3"><option value="ready">الجاهزون للطباعة فقط</option><option value="all">كل مستفيدي الجمارك غير المرحّلين</option></select></label>}
    {busy && <p role="status" className="m-0">جارٍ {preview ? 'إصدار أرقام البطاقات' : 'تجهيز المعاينة'}…</p>}
    {result ? <p role="status" className="m-0 text-[#126B33] font-semibold">تم إصدار {result.issued} بطاقة لـ {result.families} عائلة.</p> : preview && <>
      <p className="m-0 text-sm">{preview.families} عائلة · {preview.people} مستفيد · سبق إصدار {preview.alreadyIssued} بطاقة.</p>
      <p className="m-0 text-xs text-[#5B6475]">رقم الشركة بعد 2026 هو {preview.companyNumber}، ويليه تسلسل العائلة من خمس خانات. الرموز F للأب، M للأم، W للزوجة وW2 للزوجة الثانية، H للزوج، S1 للأبناء وD1 للبنات.</p>
      <p className="m-0 text-xs text-[#5B6475]">الترتيب: الموظف، الزوجة أو الزوج، الأب، الأم، ثم الأبناء والبنات حسب الميلاد من الأكبر للأصغر. تساوي سنة الميلاد مسموح؛ عند تعادل البيانات المتاحة يُحفظ الترتيب السابق.</p>
      {!!preview.issues?.length && <div role="alert" className="text-sm text-[#B42318]"><b>{customs?`سيُستثنى ${preview.blockedPeople} مستفيدًا حتى معالجة المشكلات التالية؛ الترقيم متاح للحالات السليمة:`:'يجب معالجة هذه المشاكل قبل الإصدار:'}</b><ul className="max-h-36 overflow-auto list-disc pr-5">{preview.issues.map((x, i) => <li key={i}>{x.name}: {x.reason}</li>)}</ul></div>}
      {customs&&!!preview.provisional&&<p className="text-xs">المواليد الناقصة لا تمنع الترقيم؛ يحفظ ترتيب ثابت مؤقتًا ويعاد الحساب عند إعادة المعاينة بعد تصحيحها.</p>}
      {!!preview.sample?.length && <div className="max-h-52 overflow-auto"><table className="w-full text-sm text-right"><caption className="text-right font-semibold mb-2">عينة الأرقام المقترحة</caption><thead><tr><th>الاسم</th><th>الصلة</th><th>رقم البطاقة</th></tr></thead><tbody>{preview.sample.map((x, i) => <tr key={i}><td className="py-1">{x.name}</td><td>{relLabel(x.relation)}</td><td dir="ltr" className="font-mono text-right">{x.card}</td></tr>)}</tbody></table></div>}
    </>}
    {error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{error}</p>}
    <div className="flex gap-2">{!result && preview && <button type="button" onClick={issue} disabled={busy || (!customs&&!!preview.issues?.length) || !preview.token || !preview.people} className={btn.primary}>تأكيد إصدار الأرقام</button>}{!result && <button type="button" disabled={busy} onClick={load} className={btn.ghost}>إعادة المعاينة</button>}<button type="button" disabled={busy} onClick={onClose} className={btn.ghost}>إغلاق</button></div>
  </Dialog>;
}
