'use client';
import { useState } from 'react';
import { Dialog, btn } from './ui';

export default function ExportDialog({ query = '', canViewCards = false, scopeLabel = null, defaultCards=false, total = 0, onClose }) {
  const PART = 1000, parts = Math.ceil(total / PART);
  const [part, setPart] = useState(1);
  const [format, setFormat] = useState('xlsx');
  const [cards, setCards] = useState(defaultCards);
  const [previousSequence,setPreviousSequence]=useState(false);
  const hasPreviousSequence=true;
  const [photoDir, setPhotoDir] = useState('photos');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  async function download(e) {
    e.preventDefault();
    setBusy(true); setError(''); setDone(false);
    try {
      const p = new URLSearchParams(query);
      p.set('format', format); p.set('cards', canViewCards && cards ? '1' : '0'); p.set('photoDir', photoDir.trim() || 'photos');
      p.set('previous',hasPreviousSequence&&previousSequence?'1':'0');
      if (format !== 'xlsx' && parts > 1) p.set('part', String(part));
      const response = await fetch(`/api/review/export?${p}`);
      if (!response.ok || response.headers.get('content-type')?.includes('application/json')) {
        const body = await response.json().catch(() => ({}));
        throw new Error(body.error || `تعذّر التصدير (${response.status}). حاول مجددًا.`);
      }
      const blob = await response.blob();
      const disposition = response.headers.get('content-disposition') || '';
      const encoded = /filename\*=UTF-8''([^;]+)/i.exec(disposition);
      const plain = /filename="?([^";]+)"?/i.exec(disposition);
      let filename = plain?.[1] || (format === 'xlsx' ? 'beneficiaries.xlsx' : 'beneficiaries.zip');
      if (encoded) { try { filename = decodeURIComponent(encoded[1]); } catch {} }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a'); link.href = url; link.download = filename;
      document.body.appendChild(link); link.click(); link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000); setDone(true);
    } catch (err) { setError(err.message || 'تعذّر الاتصال بالخادم. حاول مجددًا.'); }
    finally { setBusy(false); }
  }
  return <Dialog title="تصدير المستفيدين" onClose={onClose} sticky={busy}>
    <form onSubmit={download} className="flex flex-col gap-4">
      {scopeLabel&&<p role="status" className="m-0 p-3 rounded-lg bg-[#EFF6FF] text-sm text-[#1E40AF] font-semibold">{scopeLabel}</p>}
      <fieldset disabled={busy} className="flex flex-col gap-2">
        <legend className="font-semibold mb-2">محتويات التصدير</legend>
        {[['xlsx', 'Excel فقط'], ['photos', 'الصور فقط (ZIP)'], ['bundle', 'Excel والصور معًا (ZIP)']].map(([value, label]) => <label key={value} className="flex items-center gap-2"><input type="radio" name="export-format" value={value} checked={format === value} onChange={() => setFormat(value)} />{label}</label>)}
      </fieldset>
      {format !== 'xlsx' && parts > 1 && <label className="flex flex-col gap-1.5 text-sm">الجزء (كل جزء {PART} بطاقة لتخفيف الحجم)
        <select value={part} disabled={busy} onChange={(e) => setPart(Number(e.target.value))} className="h-10 px-3 border border-[#D5DCE6] rounded-lg bg-white">
          {Array.from({ length: parts }, (_, i) => <option key={i + 1} value={i + 1}>الجزء {i + 1} من {parts} — البطاقات {i * PART + 1} إلى {Math.min(total, (i + 1) * PART)}</option>)}
        </select>
        <span className="text-xs text-[#5B6475]">نزّل كل الأجزاء واحدًا بعد الآخر، وضع صور الأجزاء كلها في مجلد photos نفسه. ملف Excel الكامل يُنزَّل من خيار «Excel فقط».</span>
      </label>}
      {canViewCards && <label className="flex items-center gap-2"><input type="checkbox" checked={cards} disabled={busy} onChange={(e) => setCards(e.target.checked)} />تضمين رقم البطاقة</label>}
      {hasPreviousSequence&&<label className="flex items-center gap-2"><input type="checkbox" checked={previousSequence} disabled={busy} onChange={(e)=>setPreviousSequence(e.target.checked)} />تضمين التسلسل السابق</label>}
      <label className="flex flex-col gap-1.5 text-sm">مجلد الصور المحلي لدى المطبعة<input dir="ltr" value={photoDir} disabled={busy} onChange={(e) => setPhotoDir(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-lg" /><span className="text-xs text-[#5B6475]">يُستخدم في روابط الصور داخل Excel.</span></label>
      <p className="m-0 text-xs text-[#5B6475]">المسار الافتراضي photos: فك الضغط وضع Excel بجانب مجلد photos. عند تحديد مسار آخر، انسخ محتويات مجلد photos إلى المسار الذي كتبته. ملف photo-index.csv يوضح ترتيب الصور المطابق لصفوف Excel.</p>
      {error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{error}</p>}
      {done && <p role="status" className="m-0 text-[#126B33]">تم تجهيز التنزيل.</p>}
      <div className="flex gap-2"><button type="submit" disabled={busy} className={btn.primary}>{busy ? 'جارٍ تجهيز التصدير…' : 'تنزيل'}</button><button type="button" disabled={busy} onClick={onClose} className={btn.ghost}>إغلاق</button></div>
    </form>
  </Dialog>;
}
