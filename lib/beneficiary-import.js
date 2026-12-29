// استيراد قائمة مستفيدين لجهة من ملف Excel بالقالب الموحّد. كل ملف = دفعة جديدة للجهة،
// والتسلسل العام يكمل بعد آخر تسلسل فيها. المعاينة لا تكتب شيئًا؛ الحفظ يعيد التحقق كاملًا.
import * as XLSX from 'xlsx';
import { getDb, nowIso } from './db.js';
import { ENTITY_NAMES, normalizeAr, buildSearchKey, parseDob, parsePhone, isPrincipal } from './derive.js';
import { RELATIONS, UserError, LOCKED } from './beneficiaries.js';
import { forgetGender } from './gender.js';

// القالب بنفس أعمدة ملف المطبعة العائد (Printed). الأعمدة تُعرف بعناوينها، والقديمة مقبولة كأسماء بديلة.
export const TEMPLATE_COLUMNS = ['الجهة', 'التسلسل العام', 'الدفعة', 'التسلسل في الدفعة', 'الرقم الوظيفي', 'اسم الموظف', 'اسم المستفيد', 'صلة القرابة', 'المواليد', 'رقم الهاتف', 'رقم البطاقة'];
const ALIASES = {
  'الاسم': ['اسم المستفيد', 'الاسم'],
  'تاريخ الميلاد': ['المواليد', 'تاريخ الميلاد'],
  'التسلسل': ['التسلسل في الدفعة', 'التسلسل', 'التسلسل العام'],
  'الرقم الوطني': ['الرقم الوطني'],
  'الرقم الوظيفي': ['الرقم الوظيفي'],
  'رقم البطاقة': ['رقم البطاقة'],
  'صلة القرابة': ['صلة القرابة'],
  'رقم الهاتف': ['رقم الهاتف'],
};
export const MAX_ROWS = 20000;

// صلة القرابة بأي كتابة: ابنة/ابنه/أبنة/إبنة/البنت/بنت... (تُطبَّع الهمزات والتاء المربوطة و«ال»).
const REL_WORDS = {
  'موظف أساسي': ['موظف', 'موظف اساسي', 'الموظف الاساسي', 'مشترك', 'منتفع'],
  'زوجة': ['زوجة', 'زوجه'],
  'زوج': ['زوج'],
  'ابن': ['ابن', 'ولد'],
  'ابنة': ['ابنة', 'ابنه', 'بنت', 'ابنت'],
  'أب': ['اب', 'والد', 'ابو'],
  'أم': ['ام', 'والدة', 'والده'],
};
const REL = new Map(Object.entries(REL_WORDS).flatMap(([v, ws]) => ws.map((w) => [normalizeAr(w), v])));
export function relationOf(text) {
  const t = normalizeAr(text).replace(/\s+/g, ' ');
  return REL.get(t) || REL.get(t.replace(/^ال/, '')) || null;
}

// رقم البطاقة (مثل JFZ202530482W1) يُستخدم وقت الاستيراد فقط ولا يُخزَّن:
// رقم العائلة بعد السنة، والحرف بعده صلة القرابة (بلا حرف = الموظف).
const CARD_REL = { '': 'موظف أساسي', W: 'زوجة', H: 'زوج', S: 'ابن', D: 'ابنة', F: 'أب', M: 'أم' };
export function cardInfo(card) {
  const m = /^[A-Z]{2,5}20\d{2}(VIP)?(\d+)(?:([WHSDFM])\d*)?$/i.exec(String(card || '').replace(/\s+/g, ''));
  if (!m) return null;
  return { family: (m[1] ? 'VIP' : '') + Number(m[2]), relation: CARD_REL[(m[3] || '').toUpperCase()] };
}

export function templateBuffer() {
  const ws = XLSX.utils.aoa_to_sheet([
    TEMPLATE_COLUMNS,
    ['', '', '', 1, '1001', 'محمد علي أحمد', 'محمد علي أحمد', 'موظف', '15/03/1980', '0912345678', ''],
    ['', '', '', 2, '', 'محمد علي أحمد', 'فاطمة سالم محمد', 'زوجة', '1985', '', ''],
    ['', '', '', 3, '', '', 'سالم محمد سالم', '', '', '', 'ABC202500077'],
    ['', '', '', 4, '', '', 'علي سالم محمد', '', '02/09/2010', '', 'ABC202500077S1'],
  ]);
  ws['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 8 }, { wch: 12 }, { wch: 14 }, { wch: 28 }, { wch: 30 }, { wch: 12 }, { wch: 14 }, { wch: 16 }, { wch: 18 }];
  const notes = XLSX.utils.aoa_to_sheet([
    ['تعليمات تعبئة القالب'],
    ['- القالب بنفس أعمدة ملف المطبعة العائد. أعمدة الجهة والتسلسل العام والدفعة واسم الموظف للعلم فقط وتُترك فارغة. احذف أمثلة الورقة الأولى قبل الرفع.'],
    ['- صف لكل مستفيد.'],
    ['- اسم المستفيد وحده إلزامي؛ باقي الأعمدة اختيارية.'],
    ['- الرقم الوظيفي (إن وُجد) يُكتب في صف الموظف؛ أفراد عائلته تحته مباشرة ويُترك لهم فارغًا.'],
    ['- رقم البطاقة (إن وُجد) تُستخلص منه العائلة وصلة القرابة: بلا حرف موظف، W زوجة، H زوج، S ابن، D ابنة، F أب، M أم. لا يُحفظ الرقم نفسه.'],
    ['- صلة القرابة: موظف، زوجة، زوج، ابن، ابنة، أب، أم. إن كُتبت تُقدَّم على رقم البطاقة، وإن غابت مع البطاقة تبقى فارغة للمراجعة.'],
    ['- بلا رقم وظيفي ولا بطاقة: أفراد العائلة يُكتبون تحت الموظف مباشرة.'],
    ['- تاريخ الميلاد: يوم/شهر/سنة مثل 15/03/1980، أو السنة وحدها، أو فارغ.'],
    ['- رقم الهاتف: أرقام فقط (7–15 رقمًا، ويُسمح بـ + في أوله)، أو فارغ. يُفضّل تنسيق العمود «نص» حتى لا يضيع الصفر الأول.'],
    ['- التسلسل في الدفعة: رقمه في القائمة (مفتاح ربط الصور). إن تُرك فارغًا يُرقّم بترتيب الصفوف.'],
    ['- كل ملف يُستورد كدفعة جديدة للجهة.'],
  ]);
  notes['!cols'] = [{ wch: 90 }];
  const wb = XLSX.utils.book_new();
  wb.Workbook = { Views: [{ RTL: true }] };
  XLSX.utils.book_append_sheet(wb, ws, 'المستفيدون');
  XLSX.utils.book_append_sheet(wb, notes, 'تعليمات');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function cellText(v) {
  if (v instanceof Date) {
    // منتصف اليوم حتى لا يرجع فرق التوقيت التاريخ يومًا.
    const d = new Date(v.getTime() + 12 * 3600e3);
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
  }
  return String(v ?? '').replace(/\s+/g, ' ').trim();
}

// المواليد قد تأتي رقمًا: سنة (1900–2100) أو تاريخ Excel مخزّن كرقم (مثل 45700 = 2025-02-12).
export function dobCell(v) {
  if (typeof v === 'number' && v > 2100 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return `${String(d.d).padStart(2, '0')}/${String(d.m).padStart(2, '0')}/${d.y}`;
  }
  return cellText(v);
}

// يقرأ الملف ويتحقق من كل صف. الأعمدة تُعرف بعناوينها (بأي ترتيب).
async function analyze(entityId, bytes) {
  const entity = Number(entityId);
  if (!ENTITY_NAMES[entity]) throw new UserError('اختر الجهة.');
  let wb;
  try {
    wb = XLSX.read(bytes, { type: 'buffer', cellDates: true });
  } catch {
    throw new UserError('تعذّرت قراءة الملف؛ ارفع ملف Excel بصيغة xlsx.');
  }
  const raw = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' });
  const head = (raw[0] || []).map((h) => normalizeAr(h));
  const col = Object.fromEntries(Object.entries(ALIASES).map(([c, names]) => [c, names.map((n) => head.indexOf(normalizeAr(n))).find((i) => i >= 0) ?? -1]));
  if (col['الاسم'] < 0) throw new UserError('الملف لا يطابق القالب؛ عمود «اسم المستفيد» غير موجود.');
  const body = raw.slice(1);
  if (body.length > MAX_ROWS) throw new UserError(`الملف أكبر من ${MAX_ROWS} صف.`);

  const db = await getDb();
  const meta = await db.get(
    'SELECT COALESCE(MAX(intake_batch), 0) + 1 batch, COALESCE(MAX(seq), 0) seq FROM beneficiaries WHERE entity_id = ?', [entity]
  );
  const existing = await db.all(
    'SELECT id, name, relation, job_no, family_key, dob, national_id, phone, review_status FROM beneficiaries WHERE entity_id = ? AND deleted = 0', [entity]
  );
  const names = new Set(existing.map((r) => normalizeAr(r.name)));
  const byName = new Map();
  for (const r of existing) {
    const k = normalizeAr(r.name);
    (byName.get(k) || byName.set(k, []).get(k)).push(r);
  }
  // شخص موجود: تُكمَل حقوله الفارغة من الملف (المواليد، الرقم الوطني، الهاتف، الصلة). لا تُستبدل قيمة موجودة، ولا يُلمس المرحَّل.
  const updates = [];
  const updated = new Set();
  function fillFrom(target, line, { relation, dob, national, phone }) {
    if (!target || updated.has(target.id)) return false;
    const fill = {};
    if (dob && !target.dob) fill.dob = dob;
    if (national && !target.national_id) fill.national_id = national;
    if (phone && !target.phone) fill.phone = phone;
    if (relation && !target.relation) fill.relation = relation;
    if (!Object.keys(fill).length) return false;
    if (LOCKED.has(target.review_status)) return 'locked';
    updated.add(target.id);
    updates.push({ id: target.id, line, name: target.name, fill, row: target });
    return true;
  }
  const byFamily = new Map();
  const jobFamily = new Map(); // الرقم الوظيفي ← مفتاح عائلته الحالي
  for (const r of existing) {
    if (!byFamily.has(r.family_key)) byFamily.set(r.family_key, []);
    byFamily.get(r.family_key).push(r);
    if (r.job_no && !jobFamily.has(r.job_no)) jobFamily.set(r.job_no, r.family_key);
  }

  const rows = [];
  const errors = [];
  const skipped = [];
  const serials = new Set();
  const heads = new Map(); // مفتاح العائلة ← اسم الموظف في الملف
  let job = '';
  let currentByJob = false; // عائلة الصف السابق جاءت من رقم وظيفي في الملف
  let current = null; // عائلة آخر صف: أفراد بلا رقم وظيفي ولا بطاقة يتبعون الموظف الذي فوقهم
  body.forEach((r, i) => {
    const line = i + 2;
    const get = (c) => (col[c] >= 0 ? cellText(r[col[c]]) : '');
    const name = get('الاسم');
    const jobCell = get('الرقم الوظيفي').replace(/\.0+$/, '');
    const card = cardInfo(get('رقم البطاقة'));
    if (!name && !jobCell) return; // صف فارغ
    if (jobCell) job = jobCell;
    else if (card) job = '';
    const err = (reason) => errors.push({ line, name, reason });
    if (!name) return err('الاسم فارغ.');
    if (name.length > 120) return err('الاسم أطول من 120 حرفًا.');
    if (job && !/^\d{1,10}$/.test(job)) return err(`الرقم الوظيفي ليس أرقامًا: «${job}».`);
    // صلة القرابة اختيارية: من العمود، وإلا من رمز رقم البطاقة، وإلا تبقى فارغة للمراجعة.
    const relIn = get('صلة القرابة');
    const relation = relIn ? relationOf(relIn) || relIn : card?.relation || '';
    if (relation && !RELATIONS.includes(relation)) return err(`صلة القرابة غير معروفة: «${relIn}».`);
    const dobIn = col['تاريخ الميلاد'] >= 0 ? dobCell(r[col['تاريخ الميلاد']]) : '';
    const dob = parseDob(dobIn);
    if (dob === null) return err(`تاريخ الميلاد غير صحيح: «${dobIn}».`);
    const phoneIn = get('رقم الهاتف').replace(/\.0+$/, '');
    const phone = parsePhone(phoneIn);
    if (phone === null) return err(`رقم الهاتف غير صحيح: «${phoneIn}».`);
    const serialIn = get('التسلسل');
    const serial = serialIn ? Number(serialIn) : null;
    if (serialIn && !(Number.isInteger(serial) && serial > 0)) return err(`التسلسل ليس رقمًا: «${serialIn}».`);
    if (serial && serials.has(serial)) return err(`التسلسل ${serial} مكرر في الملف.`);
    // العائلة بطريقتين: الرقم الوظيفي (أو رقم العائلة في البطاقة) إن وُجد، وإلا ترتيب الصفوف:
    // «موظف» بلا رقم يبدأ عائلة جديدة، وكل من تحته (مهما كانت صلته أو فرغت) من عائلته حتى الموظف التالي.
    let family;
    // خلية الرقم الوظيفي المدموجة تظهر في أول صف فقط: لو كان الزوج/الابن فوق الموظف، يلتحق الموظف بعائلته إن لم يكن لها موظف بعد.
    const headless = current && currentByJob && !heads.has(current) && !(byFamily.get(current) || []).some((x) => isPrincipal(x.relation));
    if (jobCell) family = jobFamily.get(job) || job;
    else if (card) family = card.family;
    else if (isPrincipal(relation) && headless) family = current;
    else if (isPrincipal(relation) || !current) {
      job = '';
      family = `N${meta.batch}-${line}`;
    } else family = current;
    currentByJob = !!jobCell || (!card && family === current && currentByJob);
    current = family;
    const key = normalizeAr(name);
    const known = byFamily.get(family) || [];
    // بلا رقم وظيفي ولا بطاقة لا مفتاح للعائلة: التكرار بالاسم في الجهة كلها.
    const loose = !job && !card && names.has(key);
    const inFamily = known.filter((x) => normalizeAr(x.name) === key);
    if (loose || inFamily.length || rows.some((x) => x.family === family && normalizeAr(x.name) === key)) {
      // الهدف: نسخته في العائلة نفسها، أو (بلا رقم ولا بطاقة) الشخص الوحيد بهذا الاسم في الجهة.
      const cands = inFamily.length ? inFamily : loose ? byName.get(key) : [];
      const national = get('الرقم الوطني');
      const done = cands.length === 1 ? fillFrom(cands[0], line, { relation, dob, national, phone }) : false;
      if (done === true) return;
      const reason = done === 'locked' ? 'موجود ومرحَّل؛ لم تُكمَل بياناته.'
        : !cands.length ? 'مكرر في الملف نفسه.'
        : cands.length > 1 ? 'موجود بأكثر من نسخة بالاسم نفسه؛ لم تُكمَل بياناته.'
          : 'موجود مسبقًا وبياناته مكتملة.';
      return skipped.push({ line, name, reason });
    }
    if (isPrincipal(relation)) {
      if (heads.has(family) || known.some((x) => isPrincipal(x.relation))) return err('لهذه العائلة موظف آخر.');
      heads.set(family, name);
    }
    if (serial) serials.add(serial);
    rows.push({ line, serial, job, family, name, relation, dob, national: get('الرقم الوطني'), phone });
  });
  // الصفوف بلا تسلسل تأخذ رقمًا بعد أكبر تسلسل في الملف.
  let next = Math.max(0, ...serials);
  for (const r of rows) if (!r.serial) r.serial = ++next;

  return { entity, rows, byFamily, heads, updates, errors: errors.sort((a, b) => a.line - b.line), skipped, batch: meta.batch, lastSeq: meta.seq };
}

const FILL_AR = { dob: 'المواليد', national_id: 'الرقم الوطني', phone: 'الهاتف', relation: 'الصلة' };

export async function previewImport(entityId, bytes) {
  const a = await analyze(entityId, bytes);
  return {
    entity: ENTITY_NAMES[a.entity],
    batch: a.batch,
    count: a.rows.length,
    firstSeq: a.lastSeq + Math.min(...a.rows.map((r) => r.serial), 1),
    lastSeq: a.lastSeq + Math.max(0, ...a.rows.map((r) => r.serial)),
    families: new Set(a.rows.map((r) => r.family)).size,
    errors: a.errors.slice(0, 200),
    errorCount: a.errors.length,
    skipped: a.skipped.slice(0, 200),
    skippedCount: a.skipped.length,
    updateCount: a.updates.length,
    updates: a.updates.slice(0, 200).map((u) => ({
      line: u.line, name: u.name, fields: Object.entries(u.fill).map(([k, v]) => `${FILL_AR[k]}: ${v}`).join('، '),
    })),
    sample: a.rows.slice(0, 8).map(({ serial, job, name, relation, dob }) => ({ serial, job, name, relation: relation || '—', dob })),
  };
}

export async function applyImport(entityId, bytes, actor) {
  const a = await analyze(entityId, bytes);
  if (!a.rows.length && !a.updates.length) throw new UserError('لا توجد صفوف جديدة ولا بيانات ناقصة لإكمالها.');
  const db = await getDb();
  const at = nowIso();
  const reason = `استيراد الدفعة ${a.batch}`;
  const stmts = [];
  const ev = 'INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)';
  for (const u of a.updates) {
    const keys = Object.keys(u.fill);
    const next = { ...u.row, ...u.fill };
    stmts.push([`UPDATE beneficiaries SET ${keys.map((k) => `${k} = ?`).join(', ')}, search_key = ?, version = version + 1, updated_at = ? WHERE id = ?`,
      [...keys.map((k) => u.fill[k]), buildSearchKey(next), at, u.id]]);
    for (const k of keys) stmts.push([ev, [u.id, 'edit', k, '', u.fill[k], 'استيراد: إكمال بيانات ناقصة من الملف', actor, at]]);
  }
  a.rows.forEach((r, i) => {
    const row = {
      family_key: r.family,
      job_no: r.job || null,
      employee_name: a.heads.get(r.family) || (a.byFamily.get(r.family) || []).find((x) => isPrincipal(x.relation))?.name || null,
      name: r.name,
      relation: r.relation,
      dob: r.dob || null,
      national_id: r.national || null,
      phone: r.phone || null,
    };
    stmts.push([
      `INSERT INTO beneficiaries (entity_id, family_key, job_no, employee_name, name, relation, dob, national_id, phone,
         intake_batch, list_serial, seq, legacy_status, search_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'نشط', ?, ?)`,
      [a.entity, row.family_key, row.job_no, row.employee_name, row.name, row.relation, row.dob, row.national_id, row.phone,
        a.batch, r.serial, a.lastSeq + r.serial, buildSearchKey(row), at],
    ]);
    stmts.push([
      `INSERT INTO beneficiary_events (beneficiary_id, action, reason, actor, at) VALUES (last_insert_rowid(), 'add', ?, ?, ?)`,
      [reason, actor, at],
    ]);
  });
  await db.batch(stmts);
  forgetGender();
  return { entity: ENTITY_NAMES[a.entity], batch: a.batch, added: a.rows.length, updated: a.updates.length, errorCount: a.errors.length, skippedCount: a.skipped.length };
}
