'use client';
// لوحة تعديل بيانات مستفيد (جهة العمل وTPA): سبب إلزامي وصورة اختيارية.
import { useRef, useState } from 'react';
import { editAction } from './actions';
import { Icon, Photo, btn, RELATIONS, relLabel, dobText, maskBirthYear } from './ui';
import MoveFamily from './MoveFamily';
import CameraCapture from './CameraCapture';

// أسباب الإيقاف المحددة (شركة الأسمنت). تُكرَّر هنا لأن lib/beneficiaries.js خادمية؛ الخادم هو من يتحقق.
const STOP_REASONS = ['وفاة', 'ضمان', 'مجلس تأديبي'];
const STOP_ENTITY_IDS = [1];

export default function EditDrawer({ m, isTpa, onClose, onSaved }) {
  const [form, setForm] = useState({ name: m.name, jobNo: m.jobNo || '', relation: m.relation, dob: dobText(m.dob), phone: m.phone || '', benStatus: m.benStatus || 'نشط', reason: '', stopReason: m.statusReason || '' });
  const stopPick = isTpa && STOP_ENTITY_IDS.includes(m.entityId) && form.benStatus === 'موقوف' && (m.benStatus || 'نشط') !== 'موقوف';
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [merge, setMerge] = useState(null);
  const fileRef = useRef(null);
  const set = (k) => (e) => {
    setForm({ ...form, [k]: e.target.value });
    setError('');
    setMerge(null);
  };

  async function save(e, confirmMerge = false) {
    e?.preventDefault();
    if (stopPick && !STOP_REASONS.includes(form.stopReason)) return setError('اختر سبب الإيقاف.');
    if (!stopPick && !form.reason.trim()) return setError('اكتب سبب التعديل قبل الحفظ.');
    setSaving(true);
    const fd = new FormData();
    fd.set('id', m.id);
    fd.set('version', m.version);
    for (const k of ['name', 'jobNo', 'relation', 'dob', 'phone', 'reason', ...(isTpa ? ['benStatus'] : [])]) fd.set(k, form[k]);
    if (stopPick) { fd.set('reason', form.stopReason); fd.set('stopReason', form.stopReason); }
    if (file) fd.set('photo', file);
    if (confirmMerge) fd.set('confirmMerge', '1');
    const r = await editAction(fd);
    setSaving(false);
    if (!r.ok) return setError(r.error);
    if (r.merge) return setMerge(r.merge);
    onSaved(r.view, r.statusOnly);
  }

  return (
    <div className="fixed inset-0 z-50 bg-[rgba(16,24,40,0.45)] flex justify-end" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <form onSubmit={save} role="dialog" aria-modal="true" aria-labelledby="ed-title"
        className="w-full max-w-[460px] h-full bg-white flex flex-col shadow-[0_0_48px_rgba(16,24,40,0.2)]">
        <div className="flex items-start justify-between gap-3 px-6 py-5 border-b border-[#EEF1F5]">
          <div className="flex flex-col gap-1 min-w-0">
            <h2 id="ed-title" className="m-0 text-lg font-bold">تعديل بيانات مستفيد</h2>
            <span className="text-[13px] text-[#5B6475]">الرقم الوظيفي <span dir="ltr">{m.jobNo || '—'}</span> · {m.employeeName || '—'}</span>
          </div>
          <button type="button" onClick={onClose} aria-label="إغلاق" className={`${btn.ghost} w-11 justify-center px-0 shrink-0`}><Icon name="x" size={20} /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-6 py-5 flex flex-col gap-[18px]">
          {m.status === 'needs_edit' && m.note && (
            <div className="flex items-start gap-2 px-3.5 py-3 rounded-[10px] bg-[#FFF1E5] text-[#B54708] font-semibold">
              <Icon name="alert" size={16} className="mt-0.5" />ملاحظة TPA: {m.note}
            </div>
          )}
          <div className="flex items-center gap-3.5">
            {preview ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={preview} alt="الصورة الجديدة" className="w-[72px] h-[88px] rounded-[10px] object-cover" />
            ) : (
              <Photo m={m} size="md" />
            )}
            <div className="flex flex-col items-start gap-1.5">
              <span className="text-[13px] text-[#5B6475]">{file ? 'تم اختيار صورة جديدة' : m.photoUrl ? 'الصورة الحالية' : 'لا توجد صورة لهذا المستفيد'}</span>
              <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" id="ed-photo"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (!f) return;
                  setFile(f);
                  setPreview(URL.createObjectURL(f));
                  setError('');
                }} />
              <div className="flex flex-wrap gap-2">
                <label htmlFor="ed-photo" className={`${btn.ghost} cursor-pointer`}><Icon name="upload" size={16} />{m.photoUrl || file ? 'استبدال الصورة' : 'رفع صورة'}</label>
                <CameraCapture onCapture={(f) => { setFile(f); setPreview(URL.createObjectURL(f)); setError(''); }} />
              </div>
            </div>
          </div>
          <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
            اسم المستفيد
            <input value={form.name} onChange={set('name')} maxLength={120} required className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] font-normal" />
          </label>
          <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
            <span>الرقم الوظيفي <span className="font-normal text-[#5B6475]">(اختياري)</span></span>
            <input value={form.jobNo} onChange={(e) => { setForm({ ...form, jobNo: e.target.value.replace(/\D/g, '') }); setError(''); setMerge(null); }}
              dir="ltr" inputMode="numeric" maxLength={10} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] font-normal text-left tabular-nums" />
            {form.jobNo !== (m.jobNo || '') && <span className="text-xs font-normal text-[#B54708]">يُطبَّق على كل أفراد العائلة.</span>}
          </label>
          {m.relation !== 'موظف أساسي' && m.relation !== 'موظف' && (
            <MoveFamily m={m} reason={form.reason} onError={setError}
              onMoved={(v, emp) => onSaved(v, false, `نُقل ${m.name} إلى عائلة ${emp}`)} />
          )}
          <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(150px, 100%), 1fr))' }}>
            <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
              صلة القرابة
              <select value={form.relation} onChange={set('relation')} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white font-normal">
                {RELATIONS.map((r) => <option key={r} value={r}>{relLabel(r)}</option>)}
                {!RELATIONS.includes(m.relation) && <option value={m.relation}>{m.relation || '—'}</option>}
              </select>
            </label>
            <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
              سنة الميلاد
              <input value={form.dob} onChange={(e) => { setForm({ ...form, dob: maskBirthYear(e.target.value) }); setError(''); }}
                dir="ltr" inputMode="numeric" autoComplete="off" placeholder="1986" pattern="[0-9]{4}" maxLength={4}
                className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] font-normal text-left tabular-nums tracking-wide" />
            </label>
          </div>
          <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
            رقم الهاتف
            <input value={form.phone} onChange={set('phone')} dir="ltr" type="tel" inputMode="tel" autoComplete="off" maxLength={20} placeholder="09XXXXXXXX"
              className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] font-normal text-left tabular-nums" />
          </label>
          {isTpa && (
            <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
              حالة المستفيد
              <select value={form.benStatus} onChange={set('benStatus')} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white font-normal">
                {['نشط', 'موقوف', 'مكتمل'].map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
              <span className="text-xs font-normal text-[#5B6475]">للإدارة فقط؛ تغييرها وحدها لا يجعل السجل «معدل».</span>
            </label>
          )}
          {stopPick ? (
            <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
              <span>سبب الإيقاف <span className="text-[#B42318]">*</span></span>
              <select value={form.stopReason} onChange={set('stopReason')} required className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white font-normal">
                <option value="">اختر السبب…</option>
                {STOP_REASONS.map((x) => <option key={x} value={x}>{x}</option>)}
              </select>
            </label>
          ) : (
            <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
              <span>سبب التعديل <span className="text-[#B42318]">*</span></span>
              <textarea rows={3} value={form.reason} onChange={set('reason')} maxLength={300}
                placeholder="مثال: تصحيح الاسم حسب شهادة الميلاد" className="px-3 py-2.5 border border-[#D5DCE6] rounded-[10px] font-normal resize-y" />
            </label>
          )}
          {merge && (
            <div role="alert" className="flex flex-col gap-2 px-3.5 py-3 rounded-[10px] bg-[#FFF8F0] border border-[#F0B27A] text-[13px] text-[#344054]">
              <b className="text-[#B54708]">الرقم {merge.job} لعائلة أخرى. عند الحفظ تُضمّ العائلتان:</b>
              <span>العائلة الحالية ({merge.moving.length}): {merge.moving.map((x) => `${x.name} (${x.relation || '—'})`).join('، ')}</span>
              <span>تُضم إلى ({merge.members.length}): {merge.members.map((x) => `${x.name} (${x.relation || '—'})`).join('، ')}</span>
              {!!merge.duplicates.length && <span className="font-semibold text-[#B42318]">تنبيه تكرار: {merge.duplicates.join('، ')} موجود بالاسم نفسه في العائلة الأخرى.</span>}
              {merge.twoEmployees && <span className="font-semibold text-[#B42318]">تنبيه: في العائلتين موظف؛ ستصبح العائلة بموظفَين.</span>}
              <div className="flex gap-2">
                <button type="button" disabled={saving} onClick={() => save(null, true)} className={btn.primary}>ضم وحفظ</button>
                <button type="button" onClick={() => setMerge(null)} className={btn.ghost}>إلغاء</button>
              </div>
            </div>
          )}
          {error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{error}</p>}
        </div>
        <div className="flex flex-wrap gap-2 px-6 py-4 border-t border-[#EEF1F5]">
          <button type="submit" disabled={saving} className={btn.primary}><Icon name="check" strokeWidth={2.4} />{saving ? 'جارٍ الحفظ…' : 'حفظ التعديل'}</button>
          <button type="button" onClick={onClose} className={btn.ghost}>إلغاء</button>
        </div>
      </form>
    </div>
  );
}
