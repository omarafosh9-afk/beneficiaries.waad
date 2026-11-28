'use client';
// نقل فرد إلى عائلة موظف آخر: بحث باسم الموظف ← اختيار ← عرض أفراد العائلة ← تأكيد. لا يحتاج رقمًا وظيفيًا.
import { useEffect, useState } from 'react';
import { searchFamiliesAction, familyMembersAction, moveToFamilyAction } from './actions';
import { Icon, btn } from './ui';

const showDob = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d || '') ? d.split('-').reverse().join('/') : d || '');

export default function MoveFamily({ m, reason, onMoved, onError }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [list, setList] = useState([]);
  const [pick, setPick] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open || q.trim().length < 2) return setList([]);
    const t = setTimeout(async () => {
      const r = await searchFamiliesAction(m.id, q);
      setList(r.ok ? r.list : []);
    }, 250);
    return () => clearTimeout(t);
  }, [q, open, m.id]);

  async function choose(h) {
    const r = await familyMembersAction(m.id, h.key);
    if (!r.ok) return onError(r.error);
    setPick({ ...h, members: r.members, duplicate: r.duplicate });
  }

  async function move() {
    if (!reason.trim()) return onError('اكتب سبب التعديل أولًا (في الأسفل) ثم أكّد النقل.');
    setBusy(true);
    const r = await moveToFamilyAction({ id: m.id, version: m.version, key: pick.key, reason });
    setBusy(false);
    if (!r.ok) return onError(r.error);
    onMoved(r.view, pick.name);
  }

  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)} className={`${btn.ghost} self-start`}>
        <Icon name="users" size={16} />نقل إلى عائلة موظف آخر
      </button>
    );
  }
  return (
    <div className="flex flex-col gap-2 px-3.5 py-3 rounded-[10px] border border-[#D5DCE6] bg-[#F8FAFC]">
      <div className="flex items-center justify-between gap-2">
        <b className="text-[#344054]">نقل {m.name} إلى عائلة:</b>
        <button type="button" onClick={() => { setOpen(false); setPick(null); setQ(''); }} className="text-[13px] text-[#5B6475] underline">إلغاء</button>
      </div>
      {!pick && (
        <>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="اكتب جزءًا من اسم الموظف"
            className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white" />
          {q.trim().length >= 2 && !list.length && <span className="text-[13px] text-[#5B6475]">لا يوجد موظف بهذا الاسم في الجهة.</span>}
          <ul className="m-0 p-0 list-none flex flex-col gap-1">
            {list.map((h) => (
              <li key={h.key}>
                <button type="button" onClick={() => choose(h)}
                  className="w-full text-right px-3 py-2 rounded-lg bg-white border border-[#EEF1F5] hover:border-[#1D4ED8]">
                  <b>{h.name}</b>
                  <span className="text-[12px] text-[#5B6475]"> · {h.count} فرد{h.serial ? ` · رقم ${h.serial}` : ''}{h.jobNo ? ` · وظيفي ${h.jobNo}` : ''}{h.dob ? ` · ${showDob(h.dob)}` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {pick && (
        <div className="flex flex-col gap-2 text-[13px]">
          <span>عائلة <b>{pick.name}</b> الآن ({pick.members.length}): {pick.members.map((x) => `${x.name} (${x.relation || '—'})`).join('، ')}</span>
          {pick.duplicate && <span className="font-semibold text-[#B42318]">تنبيه: في هذه العائلة شخص بالاسم نفسه. تأكد أنه ليس نسخة مكررة.</span>}
          <span className="text-[#5B6475]">يُنقل {m.name} وحده، ويبقى باقي أفراد عائلته الحالية كما هم.</span>
          <div className="flex gap-2">
            <button type="button" disabled={busy} onClick={move} className={btn.primary}>{busy ? 'جارٍ النقل…' : 'تأكيد النقل'}</button>
            <button type="button" onClick={() => setPick(null)} className={btn.ghost}>اختيار موظف آخر</button>
          </div>
        </div>
      )}
    </div>
  );
}
