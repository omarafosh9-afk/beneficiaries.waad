'use client';

import { useState } from 'react';
import { listOperationsAction, operationDetailsAction, undoOperationAction } from './actions';
import { btn, Icon, Dialog } from '../review/ui';

const KINDS = {
  edit: 'تعديل', move: 'نقل عائلة', add: 'إضافة', delete: 'حذف', restore: 'استرجاع', return: 'إعادة للتعديل',
  approve: 'اعتماد', stop: 'إيقاف جماعي', forward: 'ترحيل', fix: 'إصلاح جماعي', import: 'استيراد', photos: 'رفع صور', script: 'سكريبت', undo: 'تراجع',
};
const input = 'h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white text-sm';
const when = (iso) => new Date(iso).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
const val = (v) => (v === null || v === undefined || v === '' ? '—' : String(v));

export default function OperationsClient({ initial, entities }) {
  const [list, setList] = useState(initial);
  const [filter, setFilter] = useState({ kind: '', entityId: '' });
  const [open, setOpen] = useState({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [confirm, setConfirm] = useState(null);

  async function refilter(f) {
    setFilter(f);
    const r = await listOperationsAction(f);
    if (r.ok) setList(r.list);
    else setMsg({ error: r.error });
  }

  async function toggle(o) {
    if (open[o.id]) return setOpen({ ...open, [o.id]: null });
    const r = await operationDetailsAction(o.id);
    if (!r.ok) return setMsg({ error: r.error });
    setOpen({ ...open, [o.id]: r.items });
  }

  async function undo() {
    const o = confirm;
    setConfirm(null);
    setBusy(true);
    const r = await undoOperationAction(o.id, filter);
    setBusy(false);
    if (!r.ok) return setMsg({ error: r.error });
    setList(r.list);
    setOpen({});
    const x = r.result;
    setMsg({
      ok: `تم التراجع عن «${o.title}»: أُعيد ${x.restored} سجل.`,
      warn: x.conflicts ? `لم يُلمس ${x.conflicts} سجل لأنه عُدّل بعد العملية:` : '',
      list: x.conflictList,
    });
  }

  return (
    <>
      <section className="bg-white border border-[#E3E8EF] rounded-2xl p-4 flex flex-wrap items-end gap-2.5">
        <label className="flex flex-col gap-1 text-[13px] font-semibold">النوع
          <select className={input} value={filter.kind} onChange={(e) => refilter({ ...filter, kind: e.target.value })}>
            <option value="">الكل</option>
            <option value="bulk">العمليات الجماعية فقط</option>
            {Object.entries(KINDS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-[13px] font-semibold">الجهة
          <select className={input} value={filter.entityId} onChange={(e) => refilter({ ...filter, entityId: e.target.value })}>
            <option value="">كل الجهات</option>
            {entities.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </select>
        </label>
        <p className="m-0 text-xs text-[#5B6475] basis-full">
          التراجع يعيد كل سجل إلى قيمه قبل العملية. السجل الذي عُدّل بعدها لا يُلمس حتى لا يضيع عمل المدققين، ويُذكر في النتيجة.
          التراجع نفسه يُسجَّل، فيمكن التراجع عنه.
        </p>
      </section>

      {msg && (
        <div role={msg.error ? 'alert' : 'status'} className="bg-white border border-[#E3E8EF] rounded-2xl p-4 text-sm flex flex-col gap-1">
          {msg.error && <span className="text-[#B42318]">{msg.error}</span>}
          {msg.ok && <span className="text-[#126B33] font-semibold">{msg.ok}</span>}
          {msg.warn && <span className="text-[#B54708]">{msg.warn}</span>}
          {!!msg.list?.length && <ul className="m-0 pr-5 max-h-48 overflow-y-auto text-[13px]">{msg.list.map((c, i) => <li key={i}>{c}</li>)}</ul>}
        </div>
      )}

      <section className="flex flex-col gap-2">
        {!list.length && <p className="m-0 text-sm text-[#5B6475] bg-white border border-[#E3E8EF] rounded-2xl p-4">لا توجد عمليات مسجلة بعد.</p>}
        {list.map((o) => (
          <article key={o.id} className={`bg-white border border-[#E3E8EF] rounded-2xl p-3.5 flex flex-col gap-2 ${o.undone_at ? 'opacity-70' : ''}`}>
            <div className="flex flex-wrap items-center gap-2 justify-between">
              <div className="flex flex-col gap-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-[#EEF1F5] text-[#475467]">{KINDS[o.kind] || o.kind}</span>
                  <b className="text-sm break-words">{o.title}</b>
                </div>
                <span className="text-xs text-[#5B6475]">
                  #{o.id} · {when(o.at)} · {o.actor} · {o.entity} · {o.count} سجل
                  {o.undone_at && <> · <b className="text-[#B54708]">تم التراجع عنها {when(o.undone_at)} ({o.undone_by})</b></>}
                </span>
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => toggle(o)} className={btn.edit}>{open[o.id] ? 'إخفاء' : 'التفاصيل'}</button>
                {!o.undone_at && (
                  <button type="button" disabled={busy} onClick={() => setConfirm(o)} className={btn.warn}>
                    <Icon name="x" size={14} />تراجع
                  </button>
                )}
              </div>
            </div>
            {open[o.id] && (
              <div className="overflow-x-auto border-t border-[#F0F2F5] pt-2">
                <table className="w-full text-[13px] border-collapse min-w-[520px]">
                  <thead>
                    <tr className="text-right text-[#5B6475] border-b border-[#E3E8EF]">
                      <th className="py-1.5 px-2">المستفيد</th><th className="py-1.5 px-2">الحقل</th><th className="py-1.5 px-2">قبل</th><th className="py-1.5 px-2">بعد</th>
                    </tr>
                  </thead>
                  <tbody>
                    {open[o.id].flatMap((it) => it.changes.map((c, j) => (
                      <tr key={`${it.id}-${j}`} className="border-b border-[#F0F2F5] align-top">
                        <td className="py-1.5 px-2">{j === 0 ? <>{it.name} <span className="text-[#98A2B3]">#{it.id}</span></> : ''}</td>
                        <td className="py-1.5 px-2 text-[#5B6475]">{c.field}</td>
                        <td className="py-1.5 px-2 text-[#B42318] break-all">{val(c.before)}</td>
                        <td className="py-1.5 px-2 text-[#126B33] break-all">{val(c.after)}</td>
                      </tr>
                    )))}
                  </tbody>
                </table>
                {open[o.id].length >= 1000 && <p className="m-0 text-xs text-[#5B6475]">تُعرض أول 1000 سجل.</p>}
              </div>
            )}
          </article>
        ))}
      </section>

      {confirm && (
        <Dialog title="تأكيد التراجع" onClose={() => setConfirm(null)}>
          <p className="m-0 text-sm">
            التراجع عن «<b>{confirm.title}</b>» ({confirm.count} سجل)؟ تعود السجلات إلى ما كانت عليه قبلها، ومن أُضيف فيها يُحذف.
            ما عُدّل بعدها لا يُلمس.
          </p>
          <div className="flex gap-2">
            <button type="button" onClick={undo} className={btn.primary}>تراجع</button>
            <button type="button" onClick={() => setConfirm(null)} className={btn.ghost}>إلغاء</button>
          </div>
        </Dialog>
      )}
    </>
  );
}
