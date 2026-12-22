'use client';

import { useState } from 'react';
import { createEntityAction, renameEntityAction, deleteEntityAction, previewImportAction, applyImportAction, purgeSummaryAction, deleteEntityPhotosAction, purgeEntityAction, setCardsVisibleAction } from './actions';
import { btn, Icon, Dialog } from '../review/ui';

const input = 'h-11 px-3 border border-[#D5DCE6] rounded-[10px] bg-white font-normal';
const card = 'bg-white border border-[#E3E8EF] rounded-2xl p-4 md:p-5 flex flex-col gap-3';

function CompanyNumber({ entities, value, onChange, current, prefix }) {
  const used = new Set(entities.filter(x => x.id !== current?.id).map(x => x.companyNumber));
  return (
    <label className="flex flex-col gap-1 text-[13px] font-semibold">
      <span className={current ? 'sr-only' : ''}>رقم الشركة</span>
      <select className={input} value={value ?? ''} onChange={e=>onChange(e.target.value)}>
        {!current?.companyNumber && <option value="">غير محدد</option>}
        {Array.from({ length: 25 }, (_, i) => i+1).map(n =>
          <option key={n} value={n} disabled={used.has(n)}>{n}{used.has(n) ? ' — مستخدم' : ''}</option>
        )}
      </select>
      {value && prefix && <span dir="ltr" className="font-mono text-xs text-[#5B6475]">{prefix}2026{value}00001</span>}
    </label>
  );
}

export default function CompaniesClient({ initialEntities }) {
  const [entities, setEntities] = useState(initialEntities);
  const [form, setForm] = useState({ name: '', code: '', companyNumber: '' });
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  async function toggleCards(x, visible) {
    setBusy(true);
    try {
      const r=await setCardsVisibleAction(x.id,visible);
      if(!r.ok)return setMsg({error:r.error});
      setEntities(r.entities);
      setMsg({ok:visible?`تم تفعيل ظهور أرقام البطاقات لجهة ${x.name}.`:`تم إخفاء أرقام البطاقات عن جهة ${x.name}.`});
    } catch { setMsg({error:'تعذر حفظ إعداد ظهور البطاقات.'}); }
    finally { setBusy(false); }
  }
  const [editing, setEditing] = useState(null);

  const [entityId, setEntityId] = useState('');
  const [file, setFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const [impErr, setImpErr] = useState('');

  async function addEntity(e) {
    e.preventDefault();
    setBusy(true);
    const r = await createEntityAction(form);
    setBusy(false);
    if (!r.ok) return setMsg({ error: r.error });
    setEntities(r.entities);
    setForm({ name: '', code: '', companyNumber: '' });
    setMsg({ ok: `أُضيفت الجهة «${r.created.name}». أنشئ لها حسابًا من صفحة المستخدمين.` });
  }

  // تغيير بادئة البطاقة أو رقم الشركة يتطلب تأكيدًا صريحًا لأنهما يُقفلان بعد أول بطاقة.
  const [confirm, setConfirm] = useState(null);
  function askSave(e) {
    e.preventDefault();
    const x = entities.find((y) => y.id === editing.id);
    const prefix = String(editing.prefix || '').trim().toUpperCase();
    const prefixChanged = !x.numberLocked && prefix !== x.prefix;
    const numberChanged = !x.numberLocked && String(editing.companyNumber ?? '') !== String(x.companyNumber ?? '');
    if (prefixChanged || numberChanged) return setConfirm({ x, prefix, number: editing.companyNumber, prefixChanged, numberChanged });
    return saveName();
  }

  async function saveName() {
    setConfirm(null);
    setBusy(true);
    const r = await renameEntityAction(editing.id, editing.name, editing.companyNumber, editing.prefix);
    setBusy(false);
    if (!r.ok) return setMsg({ error: r.error });
    setEntities(r.entities);
    setEditing(null);
    setMsg({ ok: `تم حفظ بيانات «${r.renamed.name}».` });
  }

  async function remove(x) {
    if (!window.confirm(`حذف الجهة «${x.name}»؟`)) return;
    setBusy(true);
    const r = await deleteEntityAction(x.id);
    setBusy(false);
    if (!r.ok) return setMsg({ error: r.error });
    setEntities(r.entities);
    setMsg({ ok: `حُذفت الجهة «${x.name}».` });
  }

  function fd() {
    const f = new FormData();
    f.set('entityId', entityId);
    f.set('file', file);
    return f;
  }

  async function runPreview(e) {
    e.preventDefault();
    setImpErr(''); setPreview(null); setResult(null);
    if (!entityId) return setImpErr('اختر الجهة.');
    if (!file) return setImpErr('اختر ملف Excel.');
    setBusy(true);
    const r = await previewImportAction(fd());
    setBusy(false);
    if (!r.ok) return setImpErr(r.error);
    setPreview(r.preview);
  }

  async function runApply() {
    setBusy(true);
    const r = await applyImportAction(fd());
    setBusy(false);
    if (!r.ok) return setImpErr(r.error);
    setEntities(r.entities);
    setPreview(null);
    setResult(r.result);
  }

  return (
    <>
      {confirm && (
        <Dialog title="تأكيد تغيير ترقيم البطاقات" onClose={() => setConfirm(null)}>
          <p className="m-0 text-sm">الجهة: <b>{confirm.x.name}</b></p>
          {confirm.prefixChanged && <p className="m-0 text-sm">بادئة البطاقة: <b dir="ltr" className="font-mono">{confirm.x.prefix}</b> ← <b dir="ltr" className="font-mono">{confirm.prefix}</b></p>}
          {confirm.numberChanged && <p className="m-0 text-sm">رقم الشركة: <b>{confirm.x.companyNumber ?? 'غير محدد'}</b> ← <b>{confirm.number || 'غير محدد'}</b></p>}
          {confirm.number && <p className="m-0 text-sm">أول بطاقة ستصدر بهذا الشكل: <b dir="ltr" className="font-mono">{confirm.prefix}2026{confirm.number}00001</b></p>}
          <p className="m-0 p-3 rounded-lg bg-[#FFF1E5] text-[#B54708] text-sm font-semibold">تنبيه: تُقفل البادئة ورقم الشركة نهائيًا بعد إصدار أول بطاقة، ولا يمكن تغييرهما بعدها.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={busy} className={btn.primary} onClick={saveName}>تأكيد الحفظ</button>
            <button type="button" className={btn.ghost} onClick={() => setConfirm(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      <section className={card}>
        <h2 className="m-0 text-base font-bold">الجهات</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse min-w-[520px]">
            <thead>
              <tr className="text-right text-[#5B6475] border-b border-[#E3E8EF]">
                <th className="py-2 px-2 font-semibold">الجهة</th>
                <th className="py-2 px-2 font-semibold">الرمز</th>
                <th className="py-2 px-2 font-semibold">بادئة البطاقة</th>
                <th className="py-2 px-2 font-semibold">رقم الشركة</th>
                <th className="py-2 px-2 font-semibold">المستفيدون</th>
                <th className="py-2 px-2 font-semibold">بصورة</th>
                <th className="py-2 px-2 font-semibold">الدفعات</th>
                <th className="py-2 px-2 font-semibold">رقم البطاقة لدى الجهة</th>
                <th className="py-2 px-2" />
              </tr>
            </thead>
            <tbody>
              {entities.map((x) => (
                <tr key={x.id} className="border-b border-[#F0F2F5]">
                  <td className="py-2 px-2 font-semibold">
                    {editing?.id === x.id ? (
                      <form onSubmit={askSave} className="flex items-center gap-1.5">
                        <input autoFocus className={`${input} h-9`} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
                        <button type="submit" disabled={busy} className={btn.approve}>حفظ</button>
                        <button type="button" onClick={() => setEditing(null)} className={btn.edit}>إلغاء</button>
                      </form>
                    ) : x.name}
                  </td>
                  <td className="py-2 px-2 font-mono" dir="ltr">{x.code}</td>
                  <td className="py-2 px-2 font-mono" dir="ltr">
                    {editing?.id === x.id && !x.numberLocked ?
                      <input className={`${input} h-9 w-24 font-mono uppercase`} dir="ltr" maxLength={5} aria-label="بادئة البطاقة" value={editing.prefix ?? ''}
                        onChange={(e) => setEditing({ ...editing, prefix: e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase() })} /> :
                      <>{x.prefix}{x.numberLocked && <small className="block font-sans text-[#5B6475]" dir="rtl">مقفلة بعد الإصدار</small>}</>}
                  </td>
                  <td className="py-2 px-2">
                    {editing?.id === x.id && !x.numberLocked ?
                      <CompanyNumber entities={entities} current={x} value={editing.companyNumber} prefix={String(editing.prefix || x.prefix)}
                        onChange={companyNumber=>setEditing({...editing,companyNumber})} /> :
                      <>{x.companyNumber ?? 'غير محدد'}{x.numberLocked && <small className="block text-[#5B6475]">مقفل بعد الإصدار</small>}</>}
                  </td>
                  <td className="py-2 px-2">{x.count}</td>
                  <td className="py-2 px-2">{x.photos}</td>
                  <td className="py-2 px-2">{x.batches}</td>
                  <td className="py-2 px-2"><label className="inline-flex items-center gap-2"><input type="checkbox" checked={!!x.cardsVisible} disabled={busy} onChange={(e)=>toggleCards(x,e.target.checked)} />إظهار للجهة</label></td>
                  <td className="py-2 px-2">
                    <div className="flex justify-end gap-1.5">
                      <button type="button" disabled={busy} onClick={() => setEditing({ ...x })} className={btn.edit}>
                        <Icon name="pencil" size={14} />تعديل
                      </button>
                      {!x.count && (
                        <button type="button" disabled={busy} onClick={() => remove(x)} className={btn.warn}>
                          <Icon name="x" size={14} />حذف
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form onSubmit={addEntity} className="flex flex-wrap items-end gap-2.5">
          <label className="flex flex-col gap-1 text-[13px] font-semibold">اسم الجهة الجديدة
            <input className={input} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="مثال: شركة الكهرباء" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">الرمز بالإنجليزية
            <input className={`${input} font-mono`} dir="ltr" value={form.code}
              onChange={(e) => setForm({ ...form, code: e.target.value.replace(/[^A-Za-z0-9]/g, '') })} placeholder="Electric" />
          </label>
          <CompanyNumber entities={entities} value={form.companyNumber} prefix={form.code.slice(0,3).toUpperCase()}
            onChange={companyNumber=>setForm({...form,companyNumber})} />
          <button type="submit" disabled={busy} className={`${btn.primary} h-11`}><Icon name="plus" size={16} />إضافة جهة</button>
        </form>
        <p className="m-0 text-xs text-[#5B6475]">الرمز اسم مجلد صور الجهة. يظهر رقم الشركة بعد السنة في البطاقة ويُقفل بعد أول إصدار. تسلسل العائلة تلقائي.</p>
        {msg?.error && <p role="alert" className="m-0 text-sm text-[#B42318]">{msg.error}</p>}
        {msg?.ok && <p className="m-0 text-sm text-[#126B33]">{msg.ok}</p>}
      </section>

      <section className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="m-0 text-base font-bold">استيراد قائمة مستفيدين</h2>
          <a href="/api/companies/template" className={btn.ghost}><Icon name="download" size={16} />تحميل القالب</a>
        </div>
        <p className="m-0 text-[13px] text-[#5B6475]">
          عبّئ القالب ثم ارفعه؛ الاسم وحده إلزامي. صلة القرابة والعائلة تُستخلصان من رقم البطاقة إن وُجد (ولا يُحفظ الرقم). كل ملف يُضاف كدفعة جديدة للجهة،
          والتسلسل العام يكمل بعد آخر تسلسل. تظهر معاينة قبل الحفظ، والمكرر يُتخطى تلقائيًا.
        </p>
        <form onSubmit={runPreview} className="flex flex-wrap items-end gap-2.5">
          <label className="flex flex-col gap-1 text-[13px] font-semibold">الجهة
            <select className={input} value={entityId} onChange={(e) => { setEntityId(e.target.value); setPreview(null); }}>
              <option value="">اختر الجهة</option>
              {entities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">ملف Excel
            <input type="file" accept=".xlsx,.xls" className="text-sm"
              onChange={(e) => { setFile(e.target.files?.[0] || null); setPreview(null); setResult(null); }} />
          </label>
          <button type="submit" disabled={busy} className={`${btn.ghost} h-11`}><Icon name="search" size={16} />معاينة</button>
        </form>
        {impErr && <p role="alert" className="m-0 text-sm text-[#B42318]">{impErr}</p>}

        {preview && (
          <div className="flex flex-col gap-3 border-t border-[#E3E8EF] pt-3">
            <p className="m-0 text-sm">
              <b>{preview.entity}</b> · الدفعة <b>{preview.batch}</b> · سيُضاف <b>{preview.count}</b> مستفيدًا في <b>{preview.families}</b> عائلة
              {preview.count > 0 && <> · التسلسل العام من <b>{preview.firstSeq}</b> إلى <b>{preview.lastSeq}</b></>}
            </p>
            {!!preview.sample.length && (
              <div className="overflow-x-auto">
                <table className="w-full text-[13px] border-collapse min-w-[520px]">
                  <thead>
                    <tr className="text-right text-[#5B6475] border-b border-[#E3E8EF]">
                      <th className="py-1.5 px-2">التسلسل</th><th className="py-1.5 px-2">الرقم الوظيفي</th><th className="py-1.5 px-2">الاسم</th>
                      <th className="py-1.5 px-2">الصلة</th><th className="py-1.5 px-2">الميلاد</th>
                    </tr>
                  </thead>
                  <tbody>
                    {preview.sample.map((r) => (
                      <tr key={r.serial} className="border-b border-[#F0F2F5]">
                        <td className="py-1.5 px-2">{r.serial}</td>
                        <td className="py-1.5 px-2 font-mono" dir="ltr">{r.job}</td>
                        <td className="py-1.5 px-2">{r.name}</td>
                        <td className="py-1.5 px-2">{r.relation}</td>
                        <td className="py-1.5 px-2" dir="ltr">{r.dob}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <Issues title="أخطاء (لن تُستورد)" count={preview.errorCount} list={preview.errors} color="#B42318" />
            <Issues title="موجودون: ستُكمَل بياناتهم الناقصة" count={preview.updateCount}
              list={(preview.updates || []).map((u) => ({ line: u.line, name: u.name, reason: u.fields }))} color="#1D4ED8" />
            <Issues title="مكرر (سيُتخطى)" count={preview.skippedCount} list={preview.skipped} color="#B54708" />
            <div className="flex gap-2">
              <button type="button" disabled={busy || (!preview.count && !preview.updateCount)} onClick={runApply} className={btn.primary}>
                <Icon name="check" size={16} />{busy ? 'جارٍ الحفظ…'
                  : preview.count && preview.updateCount ? `استيراد ${preview.count} وإكمال ${preview.updateCount}`
                    : preview.count ? `استيراد ${preview.count} مستفيدًا` : `إكمال بيانات ${preview.updateCount}`}
              </button>
              <button type="button" onClick={() => setPreview(null)} className={btn.ghost}>إلغاء</button>
            </div>
          </div>
        )}
        {result && (
          <p className="m-0 text-sm text-[#126B33] border-t border-[#E3E8EF] pt-3">
            {result.added > 0 && <>تم استيراد {result.added} مستفيدًا إلى {result.entity} (الدفعة {result.batch}). تجدهم في شاشة المراجعة بحالة «بانتظار التحقق». </>}
            {result.updated > 0 && <>أُكملت البيانات الناقصة لـ {result.updated} مستفيدًا موجودًا.</>}
          </p>
        )}
      </section>

      <Danger entities={entities} onDone={(list) => setEntities(list)} />
    </>
  );
}

// منطقة الخطر: حذف صور جهة كلها، أو حذف الجهة بالكامل. يلزم اسم الجهة وكلمة مرور الحساب.
function Danger({ entities, onDone }) {
  const [entityId, setEntityId] = useState('');
  const [what, setWhat] = useState(null); // 'photos' | 'entity'
  const [summary, setSummary] = useState(null);
  const [typed, setTyped] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null);
  const ent = entities.find((x) => String(x.id) === String(entityId));

  async function open(kind) {
    setErr(''); setDone(null);
    if (!ent) return setErr('اختر الجهة.');
    const r = await purgeSummaryAction(ent.id);
    if (!r.ok) return setErr(r.error);
    setSummary(r.summary); setTyped(''); setPassword(''); setWhat(kind);
  }

  async function run(e) {
    e.preventDefault();
    // القيم من الحقول نفسها (لا من الحالة): تعبئة المتصفح التلقائية قد لا تحدّث الحالة.
    const f = new FormData(e.currentTarget);
    const input = { entityId: ent.id, password: String(f.get('password') || ''), typedName: String(f.get('typedName') || '') };
    setBusy(true); setErr('');
    const r = what === 'photos' ? await deleteEntityPhotosAction(input) : await purgeEntityAction(input);
    setBusy(false);
    if (!r.ok) return setErr(r.error);
    onDone(r.entities);
    setDone(what === 'photos'
      ? `حُذفت صور «${ent.name}»: فُصلت ${r.done.unlinked} صورة عن أصحابها${r.done.trash ? `، ونُقل المجلد (${r.done.files} ملف) إلى سلة المحذوفات` : ''}.`
      : `فُرّغت الجهة «${ent.name}»: حُذف ${r.done.beneficiaries} مستفيد و${r.done.printBatches} دفعة طباعة. الجهة وحساباتها باقية.`);
    setDone((d) => `${d} نسخة احتياطية قبل الحذف: ${r.done.backup}`);
    setWhat(null);
  }

  const ready = ent && typed.trim() === ent.name && password;
  return (
    <section className="bg-white border border-[#F4C7C3] rounded-2xl p-4 md:p-5 flex flex-col gap-3">
      <h2 className="m-0 text-base font-bold text-[#B42318]">منطقة الخطر</h2>
      <p className="m-0 text-[13px] text-[#5B6475]">
        حذف نهائي من الواجهة. قبل التنفيذ تُؤخذ نسخة احتياطية كاملة من القاعدة، ومجلد الصور يُنقل إلى سلة المحذوفات على السيرفر ولا يُمحى.
      </p>
      <div className="flex flex-wrap items-end gap-2.5">
        <label className="flex flex-col gap-1 text-[13px] font-semibold">الجهة
          <select className={input} value={entityId} onChange={(e) => { setEntityId(e.target.value); setDone(null); setErr(''); }}>
            <option value="">اختر الجهة</option>
            {entities.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
          </select>
        </label>
        <button type="button" onClick={() => open('photos')} className={`${btn.warn} h-11`}><Icon name="x" size={14} />حذف كل صور الجهة</button>
        <button type="button" onClick={() => open('entity')} className="inline-flex items-center gap-1 h-11 px-3 rounded-lg text-xs font-semibold bg-[#B42318] hover:bg-[#912018] text-white">
          <Icon name="x" size={14} />تفريغ الجهة (حذف كل محتواها)
        </button>
      </div>
      {err && !what && <p role="alert" className="m-0 text-sm text-[#B42318]">{err}</p>}
      {done && <p className="m-0 text-sm text-[#126B33] break-all">{done}</p>}

      {what && ent && summary && (
        <Dialog title={what === 'photos' ? `حذف كل صور «${ent.name}»` : `تفريغ الجهة «${ent.name}»`} sticky onClose={() => !busy && setWhat(null)}>
          <div className="text-sm flex flex-col gap-1.5">
            {what === 'photos' ? (
              <span>ستُفصل <b>{summary.photos}</b> صورة عن أصحابها ويُنقل مجلد الصور (<b>{summary.files}</b> ملف) إلى سلة المحذوفات. بيانات المستفيدين تبقى كما هي.</span>
            ) : (
              <>
                <span>سيُحذف نهائيًا:</span>
                <ul className="m-0 pr-5">
                  <li><b>{summary.beneficiaries}</b> مستفيد مع سجل تغييراتهم</li>
                  <li><b>{summary.printBatches}</b> دفعة طباعة</li>
                  <li>مجلد الصور (<b>{summary.files}</b> ملف) يُنقل إلى سلة المحذوفات</li>
                </ul>
                <span className="text-[#126B33]">تبقى الجهة باسمها ورمزها، وتبقى حساباتها (<b>{summary.users}</b>)، وتستطيع الاستيراد إليها من جديد.</span>
              </>
            )}
            <span className="font-semibold text-[#B42318]">لا يمكن التراجع عن هذا من سجل العمليات؛ الاسترجاع من النسخة الاحتياطية فقط.</span>
          </div>
          <form onSubmit={run} className="flex flex-col gap-3">
          <label className="flex flex-col gap-1 text-[13px] font-semibold">اكتب اسم الجهة للتأكيد: «{ent.name}»
            <input name="typedName" className={input} value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
          <label className="flex flex-col gap-1 text-[13px] font-semibold">كلمة مرور حسابك
            <input name="password" type="password" className={input} value={password} onChange={(e) => setPassword(e.target.value)}
              onInput={(e) => setPassword(e.currentTarget.value)} autoComplete="new-password" />
          </label>
          {err && <p role="alert" className="m-0 text-sm text-[#B42318]">{err}</p>}
          <div className="flex gap-2">
            <button type="submit" disabled={!ready || busy}
              className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13px] bg-[#B42318] hover:bg-[#912018] text-white font-semibold disabled:opacity-50 disabled:cursor-not-allowed">
              {busy ? 'جارٍ الحذف…' : 'حذف نهائي'}
            </button>
            <button type="button" disabled={busy} onClick={() => setWhat(null)} className={btn.ghost}>إلغاء</button>
          </div>
          </form>
        </Dialog>
      )}
    </section>
  );
}

function Issues({ title, count, list, color }) {
  if (!count) return null;
  return (
    <details className="text-[13px]">
      <summary className="cursor-pointer font-semibold" style={{ color }}>{title}: {count}</summary>
      <ul className="m-0 mt-1.5 pr-5 flex flex-col gap-0.5 max-h-60 overflow-y-auto">
        {list.map((e, i) => <li key={i}>صف {e.line}{e.name ? ` · ${e.name}` : ''}: {e.reason}</li>)}
        {count > list.length && <li>… و{count - list.length} غيرها</li>}
      </ul>
    </details>
  );
}
