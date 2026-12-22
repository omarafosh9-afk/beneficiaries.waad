// الجهات (الشركات) من جدول entities. الخرائط ENTITY_IDS/CODES/NAMES في derive.js تُملأ من القاعدة
// عند أول فتح لها وبعد كل إضافة، فيبقى الكود الذي يقرؤها كما هو.
import { ENTITY_IDS, ENTITY_CODES, ENTITY_NAMES } from './derive.js';

export async function loadEntities(db) {
  const rows = await db.all(`SELECT e.id,e.code,e.name_ar,e.card_prefix,e.cards_visible,c.number AS company_number
    FROM entities e LEFT JOIN company_numbers c ON c.entity_id=e.id ORDER BY e.id`);
  for (const r of rows) {
    ENTITY_IDS[r.code] = r.id;
    ENTITY_CODES[r.id] = r.code;
    ENTITY_NAMES[r.id] = r.name_ar;
  }
  return rows;
}

// للقوائم المنسدلة في الواجهة.
export function entityOptions() {
  return Object.entries(ENTITY_NAMES).map(([id, name]) => ({ id: Number(id), name }));
}

// جهات أُصدرت لها بطاقات: رقم الشركة وبادئة البطاقة لا يتغيران بعدها.
async function lockedEntityIds(db) {
  return new Set((await db.all(`SELECT entity_id FROM card_families
    UNION SELECT entity_id FROM beneficiaries WHERE issued_card IS NOT NULL
    UNION SELECT entity_id FROM card_numbering_state WHERE revision>0`)).map(r=>r.entity_id));
}

function parsePrefix(value, UserError) {
  const p = String(value ?? '').trim().toUpperCase();
  if (!/^[A-Z][A-Z0-9]{1,4}$/.test(p)) throw new UserError('بادئة البطاقة بالإنجليزية: من 2 إلى 5 خانات، حروف وأرقام، تبدأ بحرف.');
  return p;
}

export async function listEntities() {
  const { getDb } = await import('./db.js');
  const db = await getDb();
  const rows = await loadEntities(db);
  const counts = await db.all(
    `SELECT entity_id, COUNT(*) n, COUNT(photo_file) photos, MAX(intake_batch) batches
     FROM beneficiaries WHERE deleted = 0 GROUP BY entity_id`
  );
  const by = Object.fromEntries(counts.map((c) => [c.entity_id, c]));
  const locked = await lockedEntityIds(db);
  return rows.map((r) => ({
    companyNumber: r.company_number, numberLocked: locked.has(r.id),
    id: r.id, code: r.code, name: r.name_ar, prefix: r.card_prefix, cardsVisible: !!r.cards_visible,
    count: by[r.id]?.n || 0, photos: by[r.id]?.photos || 0, batches: by[r.id]?.batches || 0,
  }));
}

function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim();
}

function parseCompanyNumber(value, UserError) {
  if (value == null || value === '') return null;
  const digit = String(value).trim().replace(/[٠-٩]/g, c => String(c.charCodeAt(0)-1632));
  if (!/^(?:[1-9]|1[0-9]|2[0-5])$/.test(digit)) throw new UserError('اختر رقم الشركة من 1 إلى 25.');
  return Number(digit);
}

async function saveCompany(db, statements, UserError) {
  try {
    await db.batch(statements);
  } catch (e) {
    if (/company_number_locked/.test(e.message)) throw new UserError('رقم الشركة مقفل بعد إصدار البطاقات.');
    if (/company_numbers\.number/.test(e.message)) throw new UserError('رقم الشركة مستخدم لجهة أخرى.');
    throw e;
  }
}

export async function renameEntity(id, name, companyNumber, prefix) {
  const { getDb } = await import('./db.js');
  const { UserError } = await import('./beneficiaries.js');
  const db = await getDb();
  const ar = cleanName(name);
  if (!ar || ar.length > 60) throw new UserError('اسم الجهة مطلوب وبحد أقصى 60 حرفًا.');
  const rows = await loadEntities(db);
  if (!rows.some((r) => r.id === Number(id))) throw new UserError('الجهة غير موجودة.');
  if (rows.some((r) => r.name_ar === ar && r.id !== Number(id))) throw new UserError('توجد جهة بهذا الاسم.');
  const digit = parseCompanyNumber(companyNumber, UserError);
  const statements = [['UPDATE entities SET name_ar = ? WHERE id = ?', [ar, Number(id)]]];
  const current = rows.find((r) => r.id === Number(id));
  if (prefix != null && prefix !== '' && String(prefix).trim().toUpperCase() !== current.card_prefix) {
    const p = parsePrefix(prefix, UserError);
    if ((await lockedEntityIds(db)).has(Number(id))) throw new UserError('بادئة البطاقة مقفلة بعد إصدار البطاقات.');
    statements.push(['UPDATE entities SET card_prefix = ? WHERE id = ?', [p, Number(id)]]);
  }
  if (digit !== null) statements.push([`INSERT INTO company_numbers(entity_id,number) VALUES(?,?)
    ON CONFLICT(entity_id) DO UPDATE SET number=excluded.number`, [Number(id),digit]]);
  await saveCompany(db, statements, UserError);
  await loadEntities(db);
  return { name: ar };
}

// الحذف للجهة الفارغة فقط (بلا مستفيدين ولو محذوفين، وبلا حسابات أو دفعات طباعة).
export async function deleteEntity(id) {
  const { getDb } = await import('./db.js');
  const { UserError } = await import('./beneficiaries.js');
  const db = await getDb();
  const eid = Number(id);
  const used = await db.get(
    `SELECT (SELECT COUNT(*) FROM beneficiaries WHERE entity_id = ?) b, (SELECT COUNT(*) FROM users WHERE entity_id = ?) u,
            (SELECT COUNT(*) FROM print_batches WHERE entity_id = ?) p`, [eid, eid, eid]
  );
  if (used.b) throw new UserError('لا يمكن حذف جهة فيها مستفيدون.');
  if (used.u) throw new UserError('لا يمكن حذف جهة لها حسابات؛ احذف حساباتها أولًا.');
  if (used.p) throw new UserError('لا يمكن حذف جهة لها دفعات طباعة.');
  const { changes } = await db.run('DELETE FROM entities WHERE id = ?', [eid]);
  if (!changes) throw new UserError('الجهة غير موجودة.');
  const code = ENTITY_CODES[eid];
  delete ENTITY_IDS[code];
  delete ENTITY_CODES[eid];
  delete ENTITY_NAMES[eid];
  return {};
}

export async function createEntity({ name, code, companyNumber, prefix }) {
  const { getDb } = await import('./db.js');
  const { UserError } = await import('./beneficiaries.js');
  const db = await getDb();
  const ar = String(name ?? '').replace(/\s+/g, ' ').trim();
  const c = String(code ?? '').trim();
  if (!ar || ar.length > 60) throw new UserError('اسم الجهة مطلوب وبحد أقصى 60 حرفًا.');
  // الرمز اللاتيني هو اسم مجلد الصور ورابطها؛ لا يتغير بعد الإنشاء.
  if (!/^[A-Za-z][A-Za-z0-9]{1,19}$/.test(c)) throw new UserError('الرمز بالإنجليزية: حروف وأرقام فقط، من 2 إلى 20، يبدأ بحرف.');
  const rows = await loadEntities(db);
  if (rows.some((r) => r.name_ar === ar)) throw new UserError('توجد جهة بهذا الاسم.');
  if (rows.some((r) => r.code.toLowerCase() === c.toLowerCase())) throw new UserError('هذا الرمز مستخدم لجهة أخرى.');
  const digit = parseCompanyNumber(companyNumber, UserError);
  const statements = [['INSERT INTO entities (code, name_ar, card_prefix) VALUES (?, ?, ?)', [c, ar, prefix ? parsePrefix(prefix, UserError) : c.slice(0, 3).toUpperCase()]]];
  if (digit !== null) statements.push(['INSERT INTO company_numbers(entity_id,number) SELECT id,? FROM entities WHERE code=?',[digit,c]]);
  await saveCompany(db, statements, UserError);
  await loadEntities(db);
  return { name: ar };
}
