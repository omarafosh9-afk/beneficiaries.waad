'use client';
// لوحة المراجعة بوضعين:
//  - mode="entity": شاشة جهة العمل (اعتماد وتعديل، مجمّعة حسب العائلة).
//  - mode="tpa": شاشة الشركة (كل الجهات، إعادة للتعديل، ترحيل الجاهز للمطبعة).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  STATUS, LOCKED, missingOf, Icon, StatusBadge, Photo, Checkbox, Prev, Dialog, btn, relLabel, dobText, isReady,
  records, membersLabel, cardsLabel,
} from './ui';
import {
  previewApprovalAction, approveAction, previewMarkPrintedAction, markPrintedAction, previewMarkReprintAction, markReprintAction, previewMarkReadyAction, markReadyAction, previewStopBulkAction, stopBulkAction, previewUnapproveAction, unapproveAction, returnAction, deleteAction, restoreAction,
  previewFixRelationsAction, fixRelationsAction,
} from './actions';
import EditDrawer from './EditDrawer';
import AddDrawer from './AddDrawer';
import ExportDialog from './ExportDialog';
import CardNumberingDialog from './CardNumberingDialog';
import {HandoffDialog} from '../printer/PrintWorkspace';

const TABS = {
  entity: ['all', 'pending', 'needs_edit', 'correct', 'modified', 'forwarded'],
  tpa: ['all', 'pending', 'needs_edit', 'modified', 'correct', 'ready', 'forwarded', 'printed', 'reprint', 'delivered', 'deleted'],
};
const READY_TAB = { label: 'جاهز للترحيل', bg: '#E7F6EC', fg: '#126B33' };
const DELETED_TAB = { label: 'محذوف', bg: '#FEE4E2', fg: '#B42318' };

export default function ReviewBoard({ mode, user, entities: ENTITIES = [] }) {
  const isTpa = mode === 'tpa';
  const fixedEntity = user.role === 'entity' ? user.entityId : null;
  const [entity, setEntity] = useState(fixedEntity || 2);
  const [tab, setTab] = useState('all');
  const [qInput, setQInput] = useState('');
  const [q, setQ] = useState('');
  const [relation, setRelation] = useState('');
  const [completeness, setCompleteness] = useState('');
  const [intake, setIntake] = useState('');
  const [sequenceTrial,setSequenceTrial]=useState('');
  const trialSelectionHandled=useRef(false);
  const [benStatus, setBenStatus] = useState('');
  const [grouped, setGrouped] = useState(!isTpa);
  const [view, setView] = useState('table');
  const narrow = useNarrow();
  const shownView = narrow ? 'cards' : view;
  const [page, setPage] = useState(1);
  const [sort, setSort] = useState({ key: 'serial', dir: 'asc' });
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [sel, setSel] = useState(() => new Set());
  const [allMatching, setAllMatching] = useState(false);
  const [dialog, setDialog] = useState(null); // {kind, ...}
  const [editing, setEditing] = useState(null);
  const [adding, setAdding] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef(null);
  const [reloadKey, setReloadKey] = useState(0);
  // زر الترحيل يُعرض في رأس الصفحة بجانب أزرار التنقل.
  const [headerSlot, setHeaderSlot] = useState(null);
  useEffect(() => setHeaderSlot(document.getElementById('header-actions')), []);

  // تذكّر الجهة المختارة (لحساب TPA في شاشة الجهة). روابط مركز المشاكل (?entity=&completeness=issue:...) تتقدّم عليها.
  useEffect(() => {
    const u = new URLSearchParams(window.location.search);
    const fromUrl = Number(u.get('entity'));
    if (u.get('completeness')) setCompleteness(u.get('completeness'));
    if(u.get('trial')==='jalyana40'){trialSelectionHandled.current=true;setSequenceTrial('jalyana40');setGrouped(true);}
    else if(u.get('scope')==='all')trialSelectionHandled.current=true;
    if (fixedEntity) return;
    if (ENTITIES.some((e) => e.id === fromUrl)) return setEntity(fromUrl);
    try {
      const v = Number(localStorage.getItem('review.entity'));
      if (ENTITIES.some((e) => e.id === v)) setEntity(v);
    } catch {}
  }, [fixedEntity, isTpa]);

  useEffect(() => {
    const t = setTimeout(() => setQ(qInput.trim()), 300);
    return () => clearTimeout(t);
  }, [qInput]);

  const filter = useMemo(
    () => ({ entityId: entity || null, tab, q, relation, completeness, intake, benStatus, grouped, sequenceTrial, sort: sort.key, dir: sort.dir }),
    [entity, tab, q, relation, completeness, intake, benStatus, grouped, sequenceTrial, sort]
  );

  // أي تغيير في الفلاتر يعيد للصفحة الأولى ويلغي التحديد.
  useEffect(() => {
    setPage(1);
    setSel(new Set());
    setAllMatching(false);
  }, [filter]);

  const query = useMemo(() => {
    const p = new URLSearchParams();
    if (filter.entityId) p.set('entity', filter.entityId);
    p.set('tab', tab);
    if (q) p.set('q', q);
    if (relation) p.set('relation', relation);
    if (completeness) p.set('completeness', completeness);
    if (intake) p.set('intake', intake);
    if(sequenceTrial)p.set('trial',sequenceTrial);
    if (benStatus) p.set('benStatus', benStatus);
    p.set('grouped', grouped ? '1' : '0');
    p.set('sort', sort.key);
    p.set('dir', sort.dir);
    return p;
  }, [filter, tab, q, relation, completeness, intake, benStatus, grouped, sort]);

  useEffect(()=>{if(Number(entity)!==2&&sequenceTrial)setSequenceTrial('');},[entity,sequenceTrial]);
  useEffect(()=>{
    if(isTpa&&Number(entity)===2&&data?.sequenceTrialAvailable&&!trialSelectionHandled.current){
      trialSelectionHandled.current=true;
      setSequenceTrial('jalyana40');setGrouped(true);setSort({key:'serial',dir:'asc'});
    }
  },[data?.sequenceTrialAvailable,entity,isTpa]);
  useEffect(()=>{
    if(!trialSelectionHandled.current)return;
    const url=new URL(window.location.href);
    if(sequenceTrial){url.searchParams.set('trial',sequenceTrial);url.searchParams.delete('scope');}
    else {url.searchParams.delete('trial');url.searchParams.set('scope','all');}
    window.history.replaceState(null,'',url);
  },[sequenceTrial]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    const p = new URLSearchParams(query);
    p.set('page', page);
    fetch(`/api/review?${p}`)
      .then(async (r) => {
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'تعذّر تحميل البيانات');
        if (alive) {
          setData(j);
          setError('');
        }
      })
      .catch((e) => alive && setError(e.message))
      .finally(() => alive && setLoading(false));
    return () => {
      alive = false;
    };
  }, [query, page, reloadKey]);

  const say = useCallback((msg) => {
    clearTimeout(toastTimer.current);
    setToast(msg);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  }, []);
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const reload = () => setReloadKey((k) => k + 1);

  const rows = useMemo(() => (data ? (data.families ? data.families.flatMap((f) => f.members) : data.rows) : []), [data]);
  // في تبويبات مرحّل/مطبوع/تعديل بعد الطباعة يُحدَّد ما يطابق التبويب (للتحويل بينها)؛ غير ذلك يُحدَّد أي سجل غير مقفل
  // (للاعتماد والتصحيح الجماعي، للجهة ولـ TPA).
  const canSelect = useCallback(
    (m) => !m.deleted && (isTpa && ['forwarded', 'printed', 'reprint'].includes(tab) ? m.status === tab : !LOCKED.has(m.status) && m.status !== 'reprint'),
    [isTpa, tab]
  );
  const selectable = rows.filter(canSelect);
  const allVisSel = selectable.length > 0 && selectable.every((m) => sel.has(m.id));

  const toggle = (ids, on) => {
    setAllMatching(false);
    setSel((prev) => {
      const next = new Set(prev);
      for (const id of ids) (on ? next.add(id) : next.delete(id));
      return next;
    });
  };
  const toggleMany = (list) => {
    const ids = list.filter(canSelect).map((m) => m.id);
    toggle(ids, !(ids.length && ids.every((id) => sel.has(id))));
  };

  const target = allMatching ? { filter: { ...filter } } : { ids: [...sel] };
  const selCount = allMatching ? null : sel.size;

  async function openApprove(t = target) {
    const r = await previewApprovalAction(t);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'approve', target: t, counts: r.counts });
  }
  async function doApprove() {
    const r = await approveAction(dialog.target);
    setDialog(null);
    if (!r.ok) return say(r.error);
    setSel(new Set());
    setAllMatching(false);
    say(`تم الاعتماد: ${records(r.result.approved)}${r.result.incompleteCount ? ` — لم يُعتمد ${records(r.result.incompleteCount)} لنقص البيانات` : ''}`);
    reload();
  }
  async function openUnapprove() {
    const r = await previewUnapproveAction(target);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'unapprove', target, counts: r.counts });
  }
  async function doUnapprove() {
    const r = await unapproveAction(dialog.target);
    setDialog(null);
    if (!r.ok) return say(r.error);
    setSel(new Set());
    setAllMatching(false);
    say(`أُعيد ${records(r.result.reverted)} إلى «بانتظار التحقق»`);
    reload();
  }
  async function openReprint() {
    const r = await previewMarkReprintAction(target);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'reprint', target, counts: r.counts, reason: '' });
  }
  async function doReprint() {
    const r = await markReprintAction(dialog.target, dialog.reason);
    if (!r.ok) return say(r.error);
    setDialog(null);
    setSel(new Set());
    setAllMatching(false);
    say(`تم تحويل ${records(r.result.reprint)} إلى «تعديل بعد الطباعة»`);
    reload();
  }
  async function openReady() {
    const r = await previewMarkReadyAction(target);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'ready', target, counts: r.counts });
  }
  async function doReady() {
    const r = await markReadyAction(dialog.target);
    setDialog(null);
    if (!r.ok) return say(r.error);
    setSel(new Set());
    setAllMatching(false);
    say(`أُعيد ${records(r.result.ready)} إلى «جاهز للترحيل»${r.result.incomplete ? ` — ${records(r.result.incomplete)} لنقص الصورة أو المواليد` : ''}`);
    reload();
  }
  async function openStop() {
    const r = await previewStopBulkAction(target);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'stop', target, counts: r.counts, stopReason: '' });
  }
  async function doStop() {
    const r = await stopBulkAction(dialog.target, dialog.stopReason);
    setDialog(null);
    if (!r.ok) return say(r.error);
    setSel(new Set());
    setAllMatching(false);
    say(`أُوقف ${records(r.result.stopped)} (${dialog.stopReason})`);
    reload();
  }
  async function openPrinted() {
    const r = await previewMarkPrintedAction(target);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'printed', target, counts: r.counts, date: new Date().toISOString().slice(0, 10) });
  }
  async function doPrinted() {
    const r = await markPrintedAction(dialog.target, dialog.date);
    setDialog(null);
    if (!r.ok) return say(r.error);
    setSel(new Set());
    setAllMatching(false);
    say(`تم تحويل ${records(r.result.printed)} إلى «مطبوع» بتاريخ ${r.result.date}`);
    reload();
  }
  async function approveOne(m) {
    const r = await approveAction({ ids: [m.id] });
    if (!r.ok) return say(r.error);
    if (!r.result.approved) return say(r.result.incomplete.length ? `لا يمكن اعتماد ${m.name}: ينقصه ${r.result.incomplete[0].missing.join(' و')}` : `لم يُعتمد ${m.name}`);
    say(`تم اعتماد بيانات ${m.name} كما هي`);
    reload();
  }
  function openForward(onlySelected=false) {setDialog({kind:'handoff',entityId:Number(entity),ids:onlySelected&&!allMatching&&sel.size?[...sel]:null});}
  // تصحيح جماعي للصلة: المحدد إن وُجد، وإلا كل المطابق للفلتر.
  const fixTarget = () => (allMatching || !sel.size ? { filter: { ...filter } } : { ids: [...sel] });
  async function openFixRel() {
    const t = fixTarget();
    const r = await previewFixRelationsAction(t);
    if (!r.ok) return say(r.error);
    setDialog({ kind: 'fixrel', target: t, ...r.preview });
  }
  async function doFixRel() {
    const r = await fixRelationsAction(dialog.target);
    if (!r.ok) return setDialog({ ...dialog, error: r.error });
    setDialog(null);
    setSel(new Set());
    setAllMatching(false);
    say(`صُحّحت صلة القرابة لـ ${r.fixed} سجلًا، وأصبحت حالتها «معدل»`);
    reload();
  }

  async function doDelete() {
    const r = await deleteAction(dialog.member.id, dialog.note);
    if (!r.ok) return setDialog({ ...dialog, error: r.error });
    setDialog(null);
    say(isTpa ? `حُذف ${dialog.member.name}؛ تجده في تبويب «محذوف» ويمكن استرجاعه` : `حُذف ${dialog.member.name}`);
    reload();
  }

  async function restoreOne(m) {
    const r = await restoreAction(m.id);
    if (!r.ok) return say(r.error);
    say(`استُرجع ${m.name}`);
    reload();
  }

  async function doReturn() {
    if (dialog.busy) return;
    setDialog({ ...dialog, busy: true, error: '' });
    let r;
    try {
      r = await returnAction(dialog.member.id, dialog.note);
    } catch (e) {
      return setDialog({ ...dialog, busy: false, error: `تعذّر تنفيذ الطلب (${e?.message || 'خطأ غير معروف'}). حدّث الصفحة (Ctrl+F5) وأعد المحاولة.` });
    }
    if (!r.ok) return setDialog({ ...dialog, busy: false, error: r.error });
    setDialog(null);
    say(`أُعيد السجل لجهة العمل: ${dialog.member.name}`);
    reload();
  }

  const tabs = TABS[mode].map((k) => {
    const meta = k === 'all' ? { label: 'الكل', bg: '#EEF1F5', fg: '#344054' } : k === 'ready' ? READY_TAB : k === 'deleted' ? DELETED_TAB : STATUS[k];
    return { key: k, label: meta.label, soft: meta, count: data?.counts?.[k] ?? 0 };
  });
  const progress = data?.progress || { done: 0, total: 0 };
  const pct = progress.total ? Math.round((progress.done * 100) / progress.total) : 0;
  const entityName = ENTITIES.find((e) => e.id === Number(entity))?.name;

  const canViewCards = !!data?.canViewCards;

  return (
    <div className="flex flex-col gap-3">
      {!isTpa && (
        <section className="bg-white border border-[#E3E8EF] rounded-xl px-3 py-2 flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            {!fixedEntity && (
              <label className="flex items-center gap-2 font-semibold">
                جهة العمل
                <select value={entity} onChange={(e) => {
                  setEntity(Number(e.target.value));
                  try { localStorage.setItem('review.entity', e.target.value); } catch {}
                }} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
                  {ENTITIES.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              </label>
            )}
            <span className="font-bold">تقدّم المراجعة</span>
            <span className="text-[#5B6475]">تمت مراجعة {progress.done.toLocaleString('en')} من {progress.total.toLocaleString('en')}</span>
            <div className="flex-[1_1_240px] max-w-[480px] h-2 rounded-full bg-[#EEF1F5] overflow-hidden">
              <div className="h-full bg-[#1D4ED8] rounded-full" style={{ width: `${pct}%` }} />
            </div>
            <span className="font-bold text-[#1D4ED8]">{pct}%</span>
          </div>
          <Tabs tabs={tabs} tab={tab} setTab={setTab} />
        </section>
      )}

      {isTpa && (
        <>
          <section className="bg-white border border-[#E3E8EF] rounded-xl px-3 py-2">
            <div className="overflow-x-auto">
              <Tabs tabs={tabs} tab={tab} setTab={setTab} nowrap />
            </div>
            {headerSlot && createPortal(
              <>
                {!allMatching && sel.size > 0 && (
                  <button type="button" className={`${btn.ghost} shrink-0 whitespace-nowrap`} disabled={!entity||!!sequenceTrial} onClick={() => openForward(true)}>
                    <Icon name="send" />ترحيل المحدد ({sel.size})
                  </button>
                )}
                <button type="button" className={`${btn.primary} shrink-0 whitespace-nowrap`} disabled={!entity||!!sequenceTrial} onClick={() => openForward(false)}>
                  <Icon name="send" />ترحيل الجاهزين للمطبعة
                </button>
              </>,
              headerSlot
            )}
          </section>
        </>
      )}

      <section className="bg-white border border-[#E3E8EF] rounded-2xl overflow-hidden">
        <div className="flex flex-wrap items-end gap-2 px-3 py-2 border-b border-[#EEF1F5]">
          <Field label="بحث" grow>
            <div className="relative">
              <Icon name="search" className="absolute top-[13px] right-3 text-[#5B6475]" />
              <input type="search" value={qInput} onChange={(e) => setQInput(e.target.value)}
                placeholder="الاسم أو الرقم الوظيفي أو رقم البطاقة"
                className="w-full h-10 pr-10 pl-3 border border-[#D5DCE6] rounded-[10px] bg-white" />
            </div>
          </Field>
          {isTpa && (
            <Field label="جهة العمل" width="w-40">
              <select value={entity} onChange={(e) => {
                setEntity(Number(e.target.value));
                try { localStorage.setItem('review.entity', e.target.value); } catch {}
              }} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
                {ENTITIES.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </select>
            </Field>
          )}
          <Field label="صلة القرابة" width="w-36">
            <select value={relation} onChange={(e) => setRelation(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
              <option value="">الكل</option>
              <option value="موظف أساسي">موظف</option>
              <option value="زوجة">زوجة</option>
              <option value="زوج">زوج</option>
              <option value="ابن">ابن</option>
              <option value="ابنة">ابنة</option>
              <option value="أب">أب</option>
              <option value="أم">أم</option>
            </select>
          </Field>
          <Field label="حالة المستفيد" width="w-32">
            <select value={benStatus} onChange={(e) => setBenStatus(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
              <option value="">الكل</option>
              <option value="نشط">نشط</option>
              <option value="موقوف">موقوف</option>
              <option value="مكتمل">مكتمل</option>
            </select>
          </Field>
          <Field label="اكتمال البيانات" width="w-48">
            <select value={completeness} onChange={(e) => setCompleteness(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
              <option value="">الكل</option>
              <option value="complete">مكتملة</option>
              <option value="missing">أي نقص (صورة أو مواليد)</option>
              <option value="no_photo">نقص صورة</option>
              <option value="no_dob">نقص مواليد</option>
              <option value="no_employee">نقص الموظف (الاسم أو الرقم الوظيفي)</option>
              <option value="gender">خلط الجنس في الصلة (ابن/ابنة ...)</option>
              {completeness.startsWith('issue:') && <option value={completeness}>من مركز المشاكل</option>}
            </select>
          </Field>
          {!!data?.intakeBatches?.length && (
            <Field label="دفعة القائمة" width="w-40">
              <select value={intake} onChange={(e) => setIntake(e.target.value)} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white">
                <option value="">الكل</option>
                {data.intakeBatches.map((b) => <option key={b} value={b}>{b === 1 ? 'الدفعة الأولى' : `الدفعة ${b}`}</option>)}
              </select>
            </Field>
          )}
          {isTpa&&Number(entity)===2&&data?.sequenceTrialAvailable&&<Field label="عينة التدقيق المحلية"><select value={sequenceTrial} onChange={(e)=>{trialSelectionHandled.current=true;setSequenceTrial(e.target.value);setGrouped(true);setSort({key:'serial',dir:'asc'});setTab('all');setIntake('');setRelation('');setCompleteness('');setQInput('');setQ('');setBenStatus('');}} className="h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white"><option value="">كل مستفيدي جليانة — التسلسل الأصلي</option><option value="jalyana40">تجربة الترتيب الأبجدي — 40 موظفًا</option></select></Field>}
          <label className="flex items-center gap-2 h-10 px-3 border border-[#D5DCE6] rounded-[10px] bg-white cursor-pointer text-[13px] font-medium whitespace-nowrap">
            <input type="checkbox" checked={grouped} onChange={() => setGrouped(!grouped)} className="w-[18px] h-[18px] m-0 accent-[#1D4ED8]" />
            تجميع حسب العائلة
          </label>
          {!narrow && (
            <div className="flex gap-0.5 p-0.5 border border-[#D5DCE6] rounded-xl bg-white">
              {[['table', 'جدول', 'table'], ['cards', 'كروت', 'grid']].map(([k, label, icon]) => (
                <button key={k} type="button" onClick={() => setView(k)} aria-pressed={view === k}
                  className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-[13px] font-semibold ${view === k ? 'bg-[#1D4ED8] text-white' : 'bg-white text-[#344054]'}`}>
                  <Icon name={icon} />{label}
                </button>
              ))}
            </div>
          )}
          <button type="button" disabled={loading||!data||(!!sequenceTrial&&!data.sequenceTrial)} onClick={() => setDialog({ kind: 'export' })} className={btn.ghost}><Icon name="download" />{sequenceTrial?'تصدير العينة':'تصدير'}</button>
          {isTpa && Number(entity) >= 1 && !sequenceTrial && <button type="button" onClick={() => setDialog({ kind: 'cards' })} className={btn.ghost}>ترقيم البطاقات</button>}
          {(completeness === 'gender' ? !!data?.total : (sel.size > 0 || allMatching) && !['forwarded', 'printed', 'reprint'].includes(tab)) && (
            <button type="button" className={btn.warn} onClick={openFixRel}><Icon name="check" size={14} />تصحيح الصلة {selCount === null || !sel.size ? '(كل المطابق)' : `(${selCount})`}</button>
          )}
          {isTpa && Number(entity) === 1 && (
            <button type="button" className={btn.warn} disabled={!allMatching && !sel.size} onClick={openStop}>
              <Icon name="x" size={14} />إيقاف جماعي {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
          <button type="button" className={btn.ghost} onClick={() => setAdding(true)}><Icon name="plus" />إضافة مستفيد</button>
          {isTpa && (tab === 'printed' || tab === 'forwarded') && (
            <button type="button" className={btn.warn} disabled={!allMatching && !sel.size} onClick={openReprint}>
              <Icon name="pencil" size={14} />تحويل إلى تعديل بعد الطباعة {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
          {isTpa && tab === 'reprint' && (
            <button type="button" className={btn.ghost} disabled={!allMatching && !sel.size} onClick={openReady}>
              <Icon name="undo" size={14} />إعادة إلى جاهز للترحيل {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
          {isTpa && (tab === 'forwarded' || tab === 'reprint') && (
            <button type="button" className={btn.primary} disabled={!allMatching && !sel.size} onClick={openPrinted}>
              <Icon name="check" strokeWidth={2.4} />تحويل إلى مطبوع {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
          {isTpa && !['forwarded', 'printed', 'reprint', 'pending'].includes(tab) && (
            <button type="button" className={btn.ghost} disabled={!allMatching && !sel.size} onClick={openUnapprove}>
              <Icon name="undo" size={14} />إعادة إلى بانتظار التحقق {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
          {!(isTpa && ['forwarded', 'printed', 'reprint'].includes(tab)) && (
            <button type="button" className={btn.primary} disabled={!allMatching && !sel.size} onClick={() => openApprove()}>
              <Icon name="check" strokeWidth={2.4} />اعتماد المحدد {selCount === null ? '(كل المطابق)' : `(${selCount})`}
            </button>
          )}
        </div>

        {allVisSel && (
          <div aria-live="polite" className="flex flex-wrap items-center gap-x-3 px-5 bg-[#F5F8FF] border-b border-[#DCE6FB] text-[#1E3A8A]">
            <span>
              {allMatching
                ? `تم تحديد كل السجلات المطابقة للفلتر في جميع الصفحات.`
                : `تم تحديد كل السجلات الظاهرة في هذه الصفحة: ${selectable.length}`}
            </span>
            {!allMatching && data?.totalPages > 1 && (
              <button type="button" onClick={() => setAllMatching(true)} className="h-11 px-2 font-bold text-[#1D4ED8] underline">
                تحديد كل السجلات المطابقة للفلتر
              </button>
            )}
            <button type="button" onClick={() => { setSel(new Set()); setAllMatching(false); }} className="h-11 px-2 font-semibold text-[#344054]">
              إلغاء التحديد
            </button>
          </div>
        )}

        {data?.sequenceTrial&&<p role="status" className="m-0 px-5 py-3 text-sm bg-[#EFF6FF] text-[#1E40AF]">تجربة محلية: {data.sequenceTrial.employees} موظفًا مع عائلاتهم، {data.sequenceTrial.people} مستفيدًا. الموظفون أبجديًا؛ داخل العائلة: الموظف، الزوجة أو الزوج، الأب، الأم، ثم الأبناء والبنات حسب الميلاد. تساوي السنة مسموح ويحفظ الترتيب السابق عند التعادل. التسلسل السابق محفوظ للمطابقة، والجديد مرجع الصور في التصدير. الصور المتاحة: {data.sequenceTrial.photos}. المصدر ملف السيرفر المرسل؛ تعديلات الإنتاج اللاحقة غير متزامنة هنا.</p>}
        {error && <p role="alert" className="m-0 px-5 py-4 text-[#B42318] font-semibold">{error}</p>}

        {data && !rows.length && !loading && (
          <p className="m-0 py-12 px-5 text-center text-[#5B6475]">لا توجد سجلات مطابقة للبحث أو الفلتر الحالي.</p>
        )}

        {!!rows.length && shownView === 'table' && (
          <Table
            sort={sort} onSort={(key) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }))}
            canViewCards={canViewCards} showPreviousSeq={!!data.sequenceTrial||!!data.hasPreviousSequence} isTpa={isTpa} grouped={!!data.families} data={data} sel={sel} canSelect={canSelect}
            allVisSel={allVisSel} noneSelectable={!selectable.length}
            onToggleAll={() => toggleMany(rows)} onToggle={(m) => toggle([m.id], !sel.has(m.id))}
            onToggleFamily={(f) => toggleMany(f.members)}
            onApproveFamily={(f) => openApprove({ ids: f.members.filter((m) => !LOCKED.has(m.status)).map((m) => m.id) })}
            onApprove={approveOne} onEdit={setEditing}
            onReturn={(m) => setDialog({ kind: 'return', member: m, note: '' })}
            onDelete={(m) => setDialog({ kind: 'delete', member: m, note: '' })} onRestore={restoreOne}
          />
        )}
        {!!rows.length && shownView === 'cards' && (
          <div className="grid gap-3 p-3 md:gap-4 md:p-5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(240px, 100%), 1fr))' }}>
            {rows.map((m) => narrow ? (
              // الجوال: بطاقة أفقية مضغوطة (الصورة بجانب البيانات).
              <article key={m.id} className={`border rounded-xl p-2.5 flex gap-3 ${sel.has(m.id) ? 'border-[#8FB0EE] bg-[#F5F8FF]' : 'border-[#E3E8EF] bg-white'}`}>
                <div className="flex flex-col items-center gap-2 shrink-0">
                  <Photo m={m} size="md" />
                  <Checkbox checked={sel.has(m.id)} disabled={!canSelect(m)} onChange={() => toggle([m.id], !sel.has(m.id))} label={`تحديد ${m.name}`} />
                </div>
                <div className="flex-1 min-w-0 flex flex-col gap-1">
                  <div className="flex items-start justify-between gap-2">
                    <span className={`font-bold leading-snug ${m.prev.name !== undefined ? 'text-[#1D4ED8]' : ''}`}>{m.name}</span>
                    {m.seq != null && <span dir="ltr" className="font-mono text-xs text-[#5B6475] shrink-0">#{m.seq}</span>}
                  </div>
                  <>{canViewCards && <span className="text-xs text-[#344054]">رقم البطاقة: <b dir="ltr" className="font-mono">{m.card || '—'}</b></span>}</>
                  <span className="text-[13px] text-[#5B6475]">{relLabel(m.relation)} · <span dir="ltr">{dobText(m.dob) || 'بلا مواليد'}</span></span>
                  <span className="text-xs text-[#5B6475]">{isTpa ? `${m.entity} · ` : ''}الرقم الوظيفي <span dir="ltr">{m.jobNo || '—'}</span></span>
                  {data?.sequenceTrial&&<span className="text-xs text-[#5B6475]">التسلسل السابق: {m.previousSeq??'—'}؛ الجديد: {m.seq}</span>}
                  <div><StatusBadge status={m.status} small /></div>
                  {m.status === 'needs_edit' && m.note && <span className="text-xs font-semibold text-[#B54708]">ملاحظة TPA: {m.note}</span>}
                  <RowActions m={m} isTpa={isTpa} onApprove={approveOne} onEdit={setEditing} onReturn={(x) => setDialog({ kind: 'return', member: x, note: '' })} onDelete={(x) => setDialog({ kind: 'delete', member: x, note: '' })} onRestore={restoreOne} />
                </div>
              </article>
            ) : (
              <article key={m.id} className={`border rounded-[14px] p-3.5 flex flex-col gap-2.5 ${sel.has(m.id) ? 'border-[#8FB0EE] bg-[#F5F8FF]' : 'border-[#E3E8EF] bg-white'}`}>
                <div className="flex items-center justify-between">
                  <Checkbox checked={sel.has(m.id)} disabled={!canSelect(m)} onChange={() => toggle([m.id], !sel.has(m.id))} label={`تحديد ${m.name}`} />
                  <StatusBadge status={m.status} small />
                </div>
                <div className="flex justify-center"><Photo m={m} size="lg" /></div>
                <div className="flex flex-col items-center gap-0.5 text-center">
                  <span className={`font-bold ${m.prev.name !== undefined ? 'text-[#1D4ED8]' : ''}`}>{m.name}</span>
                  <>{canViewCards && <span className="text-xs text-[#344054]">رقم البطاقة: <b dir="ltr" className="font-mono">{m.card || '—'}</b></span>}</>
                  <span className="text-[13px] text-[#5B6475]">{relLabel(m.relation)} · <span dir="ltr">{dobText(m.dob) || '—'}</span></span>
                  <span className="text-xs text-[#5B6475]">الرقم الوظيفي {m.jobNo || '—'}</span>
                  {data?.sequenceTrial&&<span className="text-xs text-[#5B6475]">التسلسل السابق: {m.previousSeq??'—'}؛ الجديد: {m.seq}</span>}
                </div>
                {m.status === 'needs_edit' && m.note && <span className="text-xs font-semibold text-[#B54708] text-center">ملاحظة TPA: {m.note}</span>}
                {isTpa && <span className="text-xs text-center text-[#5B6475]">{m.entity}{m.seq != null ? ` · التسلسل ${m.seq}` : ''}</span>}
                <div className="flex justify-center"><RowActions m={m} isTpa={isTpa} onApprove={approveOne} onEdit={setEditing} onReturn={(x) => setDialog({ kind: 'return', member: x, note: '' })} onDelete={(x) => setDialog({ kind: 'delete', member: x, note: '' })} onRestore={restoreOne} /></div>
              </article>
            ))}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-[#EEF1F5] text-[13px] text-[#5B6475]">
          <span>
            {loading ? 'جارٍ التحميل…' : data ? `${data.families ? 'عائلات' : 'سجلات'}: ${data.total.toLocaleString('en')}${data.totalPages > 1 ? ` — صفحة ${data.page} من ${data.totalPages}` : ''}` : ''}
            {isTpa && ' · يُرحَّل فقط ما حالته «صحيح» أو «معدل» وبياناته مكتملة'}
          </span>
          {data?.totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button type="button" aria-label="الصفحة السابقة" disabled={page <= 1} onClick={() => setPage(page - 1)} className={`${btn.ghost} w-11 justify-center px-0`}><Icon name="right" /></button>
              <span className="min-w-11 h-11 px-2 rounded-[10px] bg-[#1D4ED8] text-white flex items-center justify-center font-bold">{page}</span>
              <button type="button" aria-label="الصفحة التالية" disabled={page >= data.totalPages} onClick={() => setPage(page + 1)} className={`${btn.ghost} w-11 justify-center px-0`}><Icon name="left" /></button>
            </div>
          )}
        </div>
      </section>

      {dialog?.kind === 'export' && <ExportDialog query={query} canViewCards={canViewCards} defaultCards={canViewCards && ['ready', 'forwarded', 'printed', 'reprint', 'delivered'].includes(tab)} scopeLabel={data?.sequenceTrial?'عينة 40 موظفًا — التسلسل الجديد':data?.sequenceTrialAvailable?'القائمة العامة — التسلسل الأصلي، وليس ترتيب العينة':null} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'cards' && <CardNumberingDialog entityId={Number(entity)} entityName={(ENTITIES.find((x) => Number(x.id) === Number(entity)) || {}).name} onClose={() => setDialog(null)} onIssued={reload} />}
      {dialog?.kind === 'reprint' && (
        <Dialog title="تحويل إلى «تعديل بعد الطباعة»" onClose={() => setDialog(null)}>
          <Count bg="#FDF2E9" fg="#B54708" label="ستُسحب من المطبعة وتصبح «تعديل بعد الطباعة» (قابلة للتعديل، ولا تراها المطبعة)" n={dialog.counts.printed} />
          {!!dialog.counts.other && <Count bg="#F2F4F7" fg="#344054" label="لن تتغير (ليست «مرحّل» ولا «مطبوع»)" n={dialog.counts.other} />}
          <label className="flex flex-col gap-1.5 text-sm font-semibold">سبب التعديل
            <input value={dialog.reason} maxLength={300} onChange={(e) => setDialog({ ...dialog, reason: e.target.value })} placeholder="مثال: اسم أو صلة خاطئة اكتشفناها" className="h-11 px-3 border border-[#D5DCE6] rounded-[10px] bg-white" />
          </label>
          <p className="m-0 text-xs text-[#5B6475]">بعد التصحيح اطبعها عندكم ثم حوّلها إلى «مطبوع» بتاريخ الطباعة الجديد من تبويب «تعديل بعد الطباعة». يمكن التراجع من سجل العمليات.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={dialog.reason.trim().length < 3} onClick={doReprint}><Icon name="check" strokeWidth={2.4} />تأكيد التحويل</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'unapprove' && (
        <Dialog title="إعادة إلى «بانتظار التحقق»" onClose={() => setDialog(null)}>
          <Count bg="#EEF1F5" fg="#344054" label="ستصبح «بانتظار التحقق» (تخرج من «جاهز للترحيل»)" n={dialog.counts.revert} />
          {!!dialog.counts.other && <Count bg="#F2F4F7" fg="#344054" label="لن تتغير (ليست «صحيح» ولا «معدل» ولا «يحتاج تعديل»)" n={dialog.counts.other} />}
          <p className="m-0 text-xs text-[#5B6475]">لا تُمسّ بياناتها؛ تُمسح ملاحظة «يحتاج تعديل» فقط. يُسجَّل في سجل العمليات ويمكن التراجع عنه.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={!dialog.counts.revert} onClick={doUnapprove}><Icon name="check" strokeWidth={2.4} />تأكيد</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'stop' && (
        <Dialog title="إيقاف جماعي" onClose={() => setDialog(null)}>
          <Count bg="#FEECEB" fg="#B42318" label="سيصبحون «موقوف»" n={dialog.counts.stop} />
          {!!dialog.counts.other && <Count bg="#F2F4F7" fg="#344054" label="لن يتغيروا (موقوفون سلفًا أو ليسوا من شركة الأسمنت)" n={dialog.counts.other} />}
          <label className="flex flex-col gap-1.5 text-sm font-semibold">سبب الإيقاف
            <select value={dialog.stopReason} onChange={(e) => setDialog({ ...dialog, stopReason: e.target.value })} className="h-11 px-3 border border-[#D5DCE6] rounded-[10px] bg-white font-normal">
              <option value="">اختر السبب…</option>
              {['وفاة', 'ضمان', 'مجلس تأديبي'].map((x) => <option key={x} value={x}>{x}</option>)}
            </select>
          </label>
          <p className="m-0 text-xs text-[#5B6475]">لا تتغير حالة المراجعة. يُسجَّل في سجل العمليات ويمكن التراجع عنه.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={!dialog.stopReason || !dialog.counts.stop} onClick={doStop}><Icon name="check" strokeWidth={2.4} />تأكيد الإيقاف</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'ready' && (
        <Dialog title="إعادة إلى «جاهز للترحيل»" onClose={() => setDialog(null)}>
          <Count bg="#E7F6EC" fg="#126B33" label="ستصبح «صحيح» وتظهر في «ترحيل الجاهزين للمطبعة»" n={dialog.counts.ready} />
          {!!dialog.counts.incomplete && <Count bg="#FEECEB" fg="#B42318" label="لن تتغير: تنقصها صورة أو مواليد" n={dialog.counts.incomplete} />}
          {!!dialog.counts.other && <Count bg="#F2F4F7" fg="#344054" label="لن تتغير (ليست «تعديل بعد الطباعة»)" n={dialog.counts.other} />}
          <p className="m-0 text-xs text-[#5B6475]">بعدها اضغط «ترحيل الجاهزين للمطبعة». يُسجَّل في سجل العمليات ويمكن التراجع عنه.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={!dialog.counts.ready} onClick={doReady}><Icon name="check" strokeWidth={2.4} />تأكيد</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'printed' && (
        <Dialog title="تحويل من مرحّل إلى مطبوع" onClose={() => setDialog(null)}>
          <Count bg="#E6F6F4" fg="#0F766E" label={dialog.counts.reprinted ? 'ستصبح «مطبوع» (مرحّل أو مطبوعة عندنا بعد التعديل)' : 'ستصبح «مطبوع»'} n={dialog.counts.forwarded} />
          {!!dialog.counts.other && <Count bg="#F2F4F7" fg="#344054" label="لن تتغير (ليست «مرحّل» ولا «تعديل بعد الطباعة»)" n={dialog.counts.other} />}
          <label className="flex flex-col gap-1.5 text-sm font-semibold">تاريخ الطباعة
            <input type="date" dir="ltr" value={dialog.date} max={new Date().toISOString().slice(0, 10)} min="2020-01-01" onChange={(e) => setDialog({ ...dialog, date: e.target.value })} className="h-11 px-3 border border-[#D5DCE6] rounded-[10px] bg-white w-48" />
          </label>
          <p className="m-0 text-xs text-[#5B6475]">يُسجَّل في سجل العمليات ويمكن التراجع عنه. للتسجيل الجماعي بتواريخ مختلفة استخدم «ملف المطبوع» في صفحة المطبعة.</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={!dialog.counts.forwarded || !dialog.date} onClick={doPrinted}><Icon name="check" strokeWidth={2.4} />تأكيد التحويل</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}
      {dialog?.kind === 'approve' && (
        <Dialog title="اعتماد السجلات المحددة" onClose={() => setDialog(null)}>
          <Count bg="#E7F6EC" fg="#126B33" label="ستُعتمد وتصبح «صحيح»" n={dialog.counts.approve} />
          {!!dialog.counts.incompleteCount && (
            <div className="flex flex-col gap-2 px-3.5 py-3 rounded-[10px] bg-[#FEECEB] text-[#B42318]">
              <div className="flex items-center justify-between gap-3 font-semibold"><span>لن تُعتمد لنقص البيانات — أكملها أولًا من «تعديل»</span><span className="text-lg font-bold">{dialog.counts.incompleteCount}</span></div>
              <ul className="m-0 pr-4 text-[13px] max-h-48 overflow-y-auto flex flex-col gap-1">
                {dialog.counts.incomplete.map((x) => <li key={x.id}><b>{x.name}</b>: ينقصه {x.missing.join(' و')}</li>)}
                {dialog.counts.incompleteCount > dialog.counts.incomplete.length && <li>و{dialog.counts.incompleteCount - dialog.counts.incomplete.length} غيرها…</li>}
              </ul>
            </div>
          )}
          {!!dialog.counts.needs && <Count bg="#FFF1E5" fg="#B54708" label="لن تُعتمد لأنها «يحتاج تعديل» — تُعدَّل أولًا" n={dialog.counts.needs} />}
          {!!dialog.counts.same && <Count bg="#F2F4F7" fg="#344054" label="بلا تغيير (صحيحة أو معدلة أو مقفلة)" n={dialog.counts.same} />}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={btn.primary} disabled={!dialog.counts.approve} onClick={doApprove}><Icon name="check" strokeWidth={2.4} />تأكيد الاعتماد</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}

      {dialog?.kind==='handoff'&&<HandoffDialog entityId={dialog.entityId} ids={dialog.ids} onClose={()=>setDialog(null)} onComplete={batch=>{setSel(new Set());setAllMatching(false);say(`تم ترحيل ${batch.count} مستفيدًا للمطبعة في الدفعة ${batch.id}`);reload();}}/>}

      {dialog?.kind === 'return' && (
        <Dialog title="إعادة السجل لجهة العمل" onClose={() => setDialog(null)}>
          <p className="m-0 text-[#344054]"><b>{dialog.member.name}</b> · {dialog.member.entity}</p>
          <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
            <span>ما الذي يجب تعديله؟ <span className="text-[#B42318]">*</span></span>
            <textarea rows={3} value={dialog.note} maxLength={300} onChange={(e) => setDialog({ ...dialog, note: e.target.value, error: '' })}
              placeholder="مثال: الصورة غير واضحة، يرجى رفع صورة حديثة" className="px-3 py-1.5 border border-[#D5DCE6] rounded-[10px] font-normal" />
          </label>
          {dialog.error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{dialog.error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={doReturn} disabled={dialog.busy} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13px] bg-[#B54708] text-white font-semibold disabled:opacity-60"><Icon name="undo" />{dialog.busy ? 'جارٍ الإرسال…' : 'إعادة مع الملاحظة'}</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}

      {dialog?.kind === 'fixrel' && (
        <Dialog title="تصحيح صلة القرابة" onClose={() => setDialog(null)}>
          <p className="m-0 text-[#344054]">
            ستُقلب الصلة لـ <b>{dialog.fix}</b> سجلًا حسب جنس الاسم (ابنة↔ابن، زوجة↔زوج، أم↔أب)، ويصبح كل منها «معدل» مع سبب التعديل.
          </p>
          {!!dialog.locked && <p className="m-0 text-[13px] text-[#5B6475]">{dialog.locked} سجل مرحَّل لن يُعدَّل.</p>}
          <p className="m-0 text-[13px] text-[#B54708]">راجع القائمة أولًا: ما كان صحيحًا (اسم نادر مثلًا) لا تحدده، أو صحّحه فرديًا.</p>
          {dialog.error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{dialog.error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" disabled={!dialog.fix} onClick={doFixRel} className={btn.primary}><Icon name="check" />تصحيح {dialog.fix}</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}

      {dialog?.kind === 'delete' && (
        <Dialog title="حذف مستفيد" onClose={() => setDialog(null)}>
          <p className="m-0 text-[#344054]"><b>{dialog.member.name}</b> · {dialog.member.entity}</p>
          <p className="m-0 text-[13px] text-[#5B6475]">{isTpa ? 'حذف ناعم: يختفي من القوائم ومن جهة العمل، ويبقى في تبويب «محذوف» قابلًا للاسترجاع.' : 'يختفي من قائمتك، ويبقى لدى شركة TPA التي تستطيع استرجاعه عند الحاجة.'}</p>
          <label className="flex flex-col gap-1.5 font-semibold text-[#344054]">
            <span>سبب الحذف <span className="text-[#B42318]">*</span></span>
            <textarea rows={2} value={dialog.note} maxLength={300} onChange={(e) => setDialog({ ...dialog, note: e.target.value, error: '' })}
              placeholder="مثال: مكرر، أو ليس من منتسبي الجهة" className="px-3 py-1.5 border border-[#D5DCE6] rounded-[10px] font-normal" />
          </label>
          {dialog.error && <p role="alert" className="m-0 text-[#B42318] font-semibold">{dialog.error}</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={doDelete} className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-lg text-[13px] bg-[#B42318] text-white font-semibold"><Icon name="x" />حذف</button>
            <button type="button" className={btn.ghost} onClick={() => setDialog(null)}>إلغاء</button>
          </div>
        </Dialog>
      )}

      {adding && (
        <AddDrawer entities={fixedEntity ? null : ENTITIES} entityId={fixedEntity || entity || ''} onClose={() => setAdding(false)} onSaved={(v) => {
          setAdding(false);
          say(`أُضيف ${v.name} بالتسلسل ${v.seq} وحالته «بانتظار التحقق»`);
          reload();
        }} />
      )}

      {editing && (
        <EditDrawer m={editing} isTpa={isTpa} onClose={() => setEditing(null)} onSaved={(v, statusOnly, msg) => {
          setEditing(null);
          say(msg || (statusOnly ? 'حُفظت حالة المستفيد' : isTpa ? 'حُفظ التعديل وأصبحت الحالة «معدل»' : 'حُفظ التعديل وأصبحت الحالة «معدل»، وتراه شركة TPA مع القيمة القديمة'));
          reload();
        }} />
      )}

      <div aria-live="polite" className="fixed bottom-6 inset-x-0 z-[60] flex justify-center px-4 pointer-events-none">
        {toast && <div className="max-w-[680px] bg-[#101828] text-white rounded-xl px-[18px] py-3 shadow-lg font-medium">{toast}</div>}
      </div>

      {entityName && !isTpa && <span className="sr-only">جهة العمل: {entityName}</span>}
    </div>
  );
}

function Field({ label, children, grow, width }) {
  return (
    <label className={`flex flex-col gap-1.5 text-xs font-semibold text-[#344054] ${grow ? 'flex-[1_1_260px] min-w-0' : width || ''}`}>
      {label}
      <span className="text-sm font-normal flex flex-col">{children}</span>
    </label>
  );
}

function Tabs({ tabs, tab, setTab, nowrap }) {
  return (
    <nav aria-label="تصفية حسب الحالة" className={`flex gap-2 ${nowrap ? 'flex-nowrap' : 'flex-wrap'}`}>
      {tabs.map((t) => {
        const on = tab === t.key;
        return (
          <button key={t.key} type="button" onClick={() => setTab(t.key)} aria-pressed={on}
            className={`inline-flex shrink-0 whitespace-nowrap items-center gap-1.5 h-8 px-3 rounded-full border text-[13px] font-semibold ${on ? 'bg-[#1D4ED8] text-white border-[#1D4ED8]' : 'bg-white text-[#344054] border-[#D5DCE6]'}`}>
            {t.label}
            <span className="min-w-[22px] px-1.5 rounded-full text-[11px] font-bold leading-[18px] text-center"
              style={on ? { background: '#FFFFFF', color: '#1D4ED8' } : { background: t.soft.bg, color: t.soft.fg }}>
              {t.count.toLocaleString('en')}
            </span>
          </button>
        );
      })}
    </nav>
  );
}

function Count({ bg, fg, label, n }) {
  return (
    <div className="flex items-center justify-between gap-3 px-3.5 py-3 rounded-[10px] font-semibold" style={{ background: bg, color: fg }}>
      <span>{label}</span>
      <span className="text-lg font-bold">{n}</span>
    </div>
  );
}

function Batches({ batches }) {
  return (
    <section aria-labelledby="batches-title" className="bg-white border border-[#E3E8EF] rounded-2xl px-5 py-[18px] flex flex-col gap-3.5">
      <h2 id="batches-title" className="m-0 text-base font-bold">دفعات الطباعة</h2>
      {!batches.length ? (
        <p className="m-0 text-[#5B6475] text-sm">لا توجد دفعات بعد. اضغط «ترحيل الجاهزين للمطبعة» لمعاينة جاهزي الجهة المختارة.</p>
      ) : (
        <div className="grid gap-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))' }}>
          {batches.map((b) => {
            const state = b.delivered === b.total ? ['مُسلَّمة', '#1F2937', '#FFFFFF'] : b.printed === b.total ? ['مطبوعة', '#E6F6F4', '#0F766E'] : ['لدى المطبعة', '#F1ECFE', '#6D28D9'];
            return (
              <div key={b.id} className="border border-[#E3E8EF] rounded-xl p-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-bold">دفعة {b.id} · {b.entity}</span>
                  <span className="inline-flex items-center h-[26px] px-2.5 rounded-full text-xs font-bold" style={{ background: state[1], color: state[2] }}>{state[0]}</span>
                </div>
                <span className="text-[13px] text-[#5B6475]"><span dir="ltr">{b.created_at.slice(0, 10)}</span> · {cardsLabel(b.total)} · مطبوع {b.printed} من {b.total}</span>
                {b.printer_label&&<span className="text-sm">المطبعة: {b.printer_label}</span>}
                <a href={`/printer?batch=${b.id}`} className={btn.ghost}>عرض البيانات وتصدير الدفعة</a>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

const COLS = {
  entityGrouped: '44px 72px minmax(170px,2fr) 84px 104px minmax(130px,1fr) 160px',
  entityFlat: '44px 72px 72px 80px minmax(120px,1fr) minmax(140px,1.3fr) 72px 96px minmax(120px,1fr) 160px',
  tpaGrouped: '44px 72px minmax(170px,2fr) 84px 104px minmax(130px,1fr) 160px',
  tpaFlat: '44px 72px 76px 72px 76px minmax(110px,1fr) minmax(130px,1.2fr) 68px 96px minmax(120px,1fr) 160px',
};

const SORTABLE = { 'التسلسل': 'serial', 'الرقم الوظيفي': 'job', 'اسم الموظف': 'employee', 'اسم المستفيد': 'name', 'رقم البطاقة':'card' };

function Table({ canViewCards, showPreviousSeq, sort, onSort, isTpa, grouped, data, sel, canSelect, allVisSel, noneSelectable, onToggleAll, onToggle, onToggleFamily, onApproveFamily, onApprove, onEdit, onReturn, onDelete, onRestore }) {
  const cols = COLS[(isTpa ? 'tpa' : 'entity') + (grouped ? 'Grouped' : 'Flat')] + (canViewCards ? ' 150px' : '')+(showPreviousSeq?' 120px':'');
  const minW = (grouped ? 820 : 1120) + (canViewCards ? 150 : 0)+(showPreviousSeq?120:0);
  const head = grouped
    ? ['الصورة', 'اسم المستفيد', 'صلة القرابة', 'المواليد', 'الحالة', 'إجراءات']
    : [...['الصورة'], ...(isTpa ? ['الجهة'] : []), 'التسلسل', 'الرقم الوظيفي', 'اسم الموظف', 'اسم المستفيد', 'صلة القرابة', 'المواليد', 'الحالة', 'إجراءات'];
  if (canViewCards) head.push('رقم البطاقة');
  if(showPreviousSeq)head.push('التسلسل السابق');
  const row = (m) => (
    <Row key={m.id} m={m} cols={cols} canViewCards={canViewCards} showPreviousSeq={showPreviousSeq} flat={!grouped} isTpa={isTpa} selected={sel.has(m.id)} selectable={canSelect(m)}
      onToggle={() => onToggle(m)} onApprove={onApprove} onEdit={onEdit} onReturn={onReturn} onDelete={onDelete} onRestore={onRestore} />
  );
  return (
    <div className="overflow-x-auto">
      <div style={{ minWidth: minW }}>
        <div className="grid items-center min-h-12 bg-[#F8FAFC] border-b border-[#E3E8EF] text-[#344054] text-[13px] font-semibold" style={{ gridTemplateColumns: cols }}>
          <div className="flex justify-center">
            <Checkbox checked={allVisSel} disabled={noneSelectable} onChange={onToggleAll} label="تحديد كل السجلات الظاهرة" />
          </div>
          {head.map((h) => {
            // في العرض المجمّع يرتّب «اسم المستفيد» العائلات حسب اسم الموظف.
            const key = SORTABLE[h];
            if (!key) return <div key={h} className="px-2">{h}</div>;
            const on = sort.key === key || (grouped && key === 'name' && sort.key === 'employee');
            return (
              <div key={h} className="px-1" aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                <button type="button" onClick={() => onSort(key)} title="فرز حسب هذا العمود"
                  className={`inline-flex items-center gap-1 h-8 px-1.5 rounded-md hover:bg-[#EEF1F5] font-semibold ${on ? 'text-[#1D4ED8]' : ''}`}>
                  {h}
                  <span aria-hidden="true" className="text-[10px]">{on ? (sort.dir === 'asc' ? '▲' : '▼') : '↕'}</span>
                </button>
              </div>
            );
          })}
        </div>
        {grouped
          ? data.families.map((f) => {
              const ids = f.members.filter(canSelect).map((m) => m.id);
              const pending = f.members.filter((m) => m.status === 'pending').length;
              const needs = f.members.filter((m) => m.status === 'needs_edit').length;
              const incomplete = f.members.filter((m) => m.status === 'pending' && missingOf(m).length).length;
              const summary = [pending && `بانتظار التحقق: ${pending}`, incomplete && `ناقص بيانات: ${incomplete}`, needs && `يحتاج تعديل: ${needs}`,
                f.members.every((m) => LOCKED.has(m.status)) && 'مرحّلة للمطبعة'].filter(Boolean).join(' · ');
              return (
                <div key={f.key}>
                  <div className="grid items-center min-h-[48px] bg-[#F8FAFC] border-b border-[#E3E8EF]" style={{ gridTemplateColumns: '56px minmax(0,1fr) auto' }}>
                    <div className="flex justify-center">
                      <Checkbox checked={ids.length > 0 && ids.every((id) => sel.has(id))} disabled={!ids.length} onChange={() => onToggleFamily(f)} label={`تحديد عائلة ${f.employeeName}`} />
                    </div>
                    <div className="flex flex-wrap items-baseline gap-x-[18px] gap-y-1 px-3 py-2 min-w-0">
                      {isTpa && <span className="inline-flex h-[26px] items-center px-2.5 rounded-lg bg-[#F2F4F7] text-xs font-semibold">{f.entity}</span>}
                      {f.listBatch && <span className="inline-flex h-[26px] items-center px-2.5 rounded-lg bg-[#EEF4FF] text-[#1D4ED8] text-xs font-semibold">الدفعة {f.listBatch}</span>}
                      <span className="flex items-baseline gap-1.5"><span className="text-xs text-[#5B6475]">الرقم الوظيفي</span><span dir="ltr" className="font-mono font-medium">{f.jobNo || '—'}</span></span>
                      <span className="flex items-baseline gap-1.5"><span className="text-xs text-[#5B6475]">اسم الموظف</span><span className="font-bold">{f.employeeName || '—'}</span></span>
                      <span className="text-[#5B6475]">{membersLabel(f.members.length)}</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-4 py-2">
                      <span className="text-[13px] text-[#5B6475]">{summary}</span>
                      {!isTpa && pending > 0 && (
                        <button type="button" onClick={() => onApproveFamily(f)} className="inline-flex items-center gap-1 h-8 px-2.5 rounded-lg text-[13px] border border-[#A9C2F2] bg-white hover:bg-[#F2F4F7] text-[#1D4ED8] font-semibold">
                          <Icon name="check" size={16} strokeWidth={2.4} />اعتماد العائلة
                        </button>
                      )}
                    </div>
                  </div>
                  {f.members.map(row)}
                </div>
              );
            })
          : data.rows.map(row)}
      </div>
    </div>
  );
}

// التسلسل العام، والدفعة مع التسلسل فيها (مفتاح ربط الصور بأصحابها).
function BatchSerial({ m }) {
  if (!m.listBatch && m.seq == null) return <span className="text-[#98A2B3]">—</span>;
  return (
    <span className="inline-flex flex-col leading-tight">
      {m.seq != null && <span dir="ltr" className="font-mono text-[14px] font-bold text-[#101828] text-right">{m.seq}</span>}
      {m.listBatch && <span className="text-[11px] text-[#5B6475]">د{m.listBatch}{m.serial != null && ` · ${m.serial}`}</span>}
    </span>
  );
}

// شاشة ضيقة (جوال): أقل من 768 بكسل.
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const q = window.matchMedia('(max-width: 767px)');
    const on = () => setNarrow(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return narrow;
}

function Row({ m, cols, canViewCards, showPreviousSeq, flat, isTpa, selected, selectable, onToggle, onApprove, onEdit, onReturn, onDelete, onRestore }) {
  const changed = (k) => m.prev[k] !== undefined;
  return (
    <div className={`grid items-center min-h-[60px] border-b border-[#EEF1F5] ${selected ? 'bg-[#F5F8FF]' : 'bg-white'}`} style={{ gridTemplateColumns: cols }}>
      <div className="flex justify-center"><Checkbox checked={selected} disabled={!selectable} onChange={onToggle} label={`تحديد ${m.name}`} /></div>
      <div className="px-2 py-1.5"><Photo m={m} /></div>
      {/* اسم الجهة الطويل يلتف داخل خليته ولا يتجاوزها إلى عمود التسلسل */}
      {flat && isTpa && <div className="px-2 min-w-0"><span title={m.entity} className="inline-block max-w-full px-2 py-1 rounded-lg bg-[#F2F4F7] text-[11px] leading-tight font-semibold break-words">{m.entity}</span></div>}
      {flat && <div className="px-2"><BatchSerial m={m} /></div>}
      {flat && <div className="px-2"><span dir="ltr" className="font-mono text-[13px] text-[#344054]">{m.jobNo || '—'}</span></div>}
      {flat && <div className="px-2 text-[13px] text-[#344054]">{m.employeeName || '—'}</div>}
      <div className="px-2 py-1.5 min-w-0 flex flex-col gap-1">
        <span className="flex flex-wrap items-center gap-1.5">
          {!flat && (m.seq != null || m.serial != null) && <span dir="ltr" title={m.serial != null ? `الدفعة ${m.listBatch} · التسلسل فيها ${m.serial}` : 'التسلسل العام (مضاف يدويًا)'} className="font-mono text-[12px] text-[#5B6475]">#{m.seq ?? m.serial}</span>}
          <span className={`font-semibold ${changed('name') ? 'text-[#1D4ED8]' : ''}`}>{m.name}</span>
          {m.benStatus && m.benStatus !== 'نشط' && (
            <span className={`inline-flex h-5 items-center px-1.5 rounded text-[11px] font-bold ${m.benStatus === 'موقوف' ? 'bg-[#FEECEB] text-[#B42318]' : 'bg-[#EEF1F5] text-[#475467]'}`}>{m.benStatus}{m.benStatus === 'موقوف' && m.statusReason ? ` · ${m.statusReason}` : ''}</span>
          )}
        </span>
        {changed('name') && <Prev value={m.prev.name} />}
        {m.status === 'needs_edit' && m.note && (
          <span className="flex items-start gap-1.5 text-xs font-semibold text-[#B54708]"><Icon name="alert" size={14} className="mt-0.5" />{isTpa ? 'ملاحظة أُرسلت' : 'ملاحظة TPA'}: {m.note}</span>
        )}
        {m.status === 'modified' && m.reason && <span className="text-xs text-[#1D4ED8]">سبب التعديل: {m.reason}</span>}
      </div>
      <div className="px-2 py-1.5 flex flex-col gap-0.5 text-[13px]">
        <span className={changed('relation') ? 'text-[#1D4ED8]' : 'text-[#344054]'}>{relLabel(m.relation)}</span>
        {changed('relation') && <Prev value={relLabel(m.prev.relation)} />}
        {m.suggestRel && <span className="text-xs font-semibold text-[#B54708]">المقترح: {relLabel(m.suggestRel)}</span>}
      </div>
      <div className="px-2 py-1.5 flex flex-col items-start gap-0.5 text-[13px]">
        {m.dob ? (
          <span dir="ltr" className={`tabular-nums ${changed('dob') ? 'text-[#1D4ED8]' : 'text-[#344054]'}`}>{dobText(m.dob)}</span>
        ) : (
          <span className="inline-flex items-center gap-1 text-[#B54708] font-bold"><Icon name="alert" size={14} />ناقص</span>
        )}
        {/^\d{4}$/.test(m.dob) && <span className="text-xs text-[#5B6475]">سنة فقط</span>}
        {changed('dob') && <Prev value={dobText(m.prev.dob)} ltr />}
        {m.phone && <span dir="ltr" title="رقم الهاتف" className={`text-xs tabular-nums ${changed('phone') ? 'text-[#1D4ED8]' : 'text-[#5B6475]'}`}>☎ {m.phone}</span>}
        {changed('phone') && <Prev value={m.prev.phone || '—'} ltr />}
      </div>
      <div className="px-2 py-1.5 flex flex-col items-start gap-1">
        <StatusBadge status={m.status} />
        {m.batch && <span className="text-xs text-[#5B6475]">دفعة الطباعة {m.batch}</span>}
        {m.status === 'reprint' && m.note && <span className="text-xs text-[#B54708]">السبب: {m.note}</span>}
        {m.printedAt && <span dir="ltr" title="تاريخ الطباعة" className="text-xs tabular-nums text-[#0F766E]">{m.printedAt}</span>}
        {!isTpa && m.status === 'pending' && missingOf(m).length > 0 && (
          <span className="text-xs font-semibold text-[#B42318]">ناقص: {missingOf(m).join('، ')}</span>
        )}
        {isTpa && (m.status === 'correct' || m.status === 'modified') && !isReady(m) && (
          <span className="text-xs font-semibold text-[#B54708]">غير جاهز: {!m.photoUrl ? 'بلا صورة' : 'المواليد ناقصة'}</span>
        )}
      </div>
      <div className="px-2 py-1.5"><RowActions m={m} isTpa={isTpa} onApprove={onApprove} onEdit={onEdit} onReturn={onReturn} onDelete={onDelete} onRestore={onRestore} /></div>
      {canViewCards && <div dir="ltr" className="px-2 py-1.5 font-mono text-sm text-right">{m.card || '—'}</div>}
      {showPreviousSeq&&<div dir="ltr" className="px-2 py-1.5 font-mono text-sm text-right">{m.previousSeq??'—'}</div>}
    </div>
  );
}

function RowActions({ m, isTpa, onApprove, onEdit, onReturn, onDelete, onRestore }) {
  if (m.deleted) {
    return isTpa ? (
      <button type="button" onClick={() => onRestore(m)} className={btn.approve}><Icon name="undo" size={14} />استرجاع</button>
    ) : null;
  }
  if (LOCKED.has(m.status)) {
    return <span className="inline-flex items-center gap-1.5 text-[13px] text-[#5B6475]"><Icon name="lock" size={15} />مقفل بعد الترحيل</span>;
  }
  if (isTpa) {
    return (
      <div className="flex flex-wrap items-center gap-1.5">
        {m.status === 'pending' && (
          <button type="button" onClick={() => onApprove(m)} className={`${btn.approve} disabled:opacity-40 disabled:cursor-not-allowed`}
            disabled={missingOf(m).length > 0} title={missingOf(m).length ? `لا يمكن الاعتماد: ينقصه ${missingOf(m).join(' و')}` : undefined}><Icon name="check" size={14} strokeWidth={2.4} />صحيح</button>
        )}
        <button type="button" onClick={() => onEdit(m)} className={btn.edit}>
          <Icon name="pencil" size={14} />تعديل
        </button>
        {(m.status === 'correct' || m.status === 'modified') && (
          <button type="button" onClick={() => onReturn(m)} className={btn.warn}><Icon name="undo" size={14} />إعادة</button>
        )}
        <button type="button" onClick={() => onDelete(m)} title="حذف ناعم (قابل للاسترجاع)"
          className={`${btn.edit} !text-[#B42318] hover:!bg-[#FEF3F2]`}><Icon name="x" size={14} />حذف</button>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {m.status === 'pending' && (
        <button type="button" onClick={() => onApprove(m)} className={`${btn.approve} disabled:opacity-40 disabled:cursor-not-allowed`}
          disabled={missingOf(m).length > 0} title={missingOf(m).length ? `لا يمكن الاعتماد: ينقصه ${missingOf(m).join(' و')}` : undefined}><Icon name="check" size={14} strokeWidth={2.4} />صحيح</button>
      )}
      <button type="button" onClick={() => onEdit(m)}
        className={`${btn.edit} ${m.status === 'needs_edit' ? '!border-[#F0B27A] !text-[#B54708]' : ''}`}>
        <Icon name="pencil" size={14} />تعديل
      </button>
      <button type="button" onClick={() => onDelete(m)} title="حذف (تستطيع الإدارة استرجاعه)"
        className={`${btn.edit} !text-[#B42318] hover:!bg-[#FEF3F2]`}><Icon name="x" size={14} />حذف</button>
    </div>
  );
}
