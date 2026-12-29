// مخطط القاعدة - مشترك بين SQLite المحلية وD1 على Cloudflare.
export const SCHEMA_V1 = `
CREATE TABLE entities (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name_ar TEXT NOT NULL,
  card_prefix TEXT NOT NULL
);
CREATE TABLE beneficiaries (
  id INTEGER PRIMARY KEY,
  entity_id INTEGER NOT NULL REFERENCES entities(id),
  family_key TEXT NOT NULL,
  job_no TEXT,
  employee_name TEXT,
  name TEXT NOT NULL,
  relation TEXT NOT NULL,
  dob TEXT,
  national_id TEXT,
  card1 TEXT,
  card2 TEXT,
  photo_file TEXT,
  review_status TEXT NOT NULL DEFAULT 'pending'
    CHECK (review_status IN ('pending','correct','modified','needs_edit','forwarded','printed','delivered')),
  review_note TEXT,
  modified_reason TEXT,
  print_batch_id INTEGER REFERENCES print_batches(id),
  intake_batch INTEGER,
  legacy_status TEXT,
  deleted INTEGER NOT NULL DEFAULT 0,
  search_key TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);
CREATE INDEX idx_benef_entity_status ON beneficiaries(entity_id, deleted, review_status);
CREATE INDEX idx_benef_entity_family ON beneficiaries(entity_id, family_key);
CREATE INDEX idx_benef_card1 ON beneficiaries(card1);
CREATE INDEX idx_benef_card2 ON beneficiaries(card2);
CREATE TABLE beneficiary_events (
  id INTEGER PRIMARY KEY,
  beneficiary_id INTEGER NOT NULL REFERENCES beneficiaries(id),
  action TEXT NOT NULL,
  field TEXT,
  old_value TEXT,
  new_value TEXT,
  reason TEXT,
  actor TEXT NOT NULL,
  at TEXT NOT NULL
);
CREATE INDEX idx_events_benef ON beneficiary_events(beneficiary_id, id);
CREATE TABLE print_batches (
  id INTEGER PRIMARY KEY,
  entity_id INTEGER NOT NULL REFERENCES entities(id),
  created_at TEXT NOT NULL,
  created_by TEXT NOT NULL
);
CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('tpa','entity','printer')),
  entity_id INTEGER REFERENCES entities(id),
  password_hash TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
INSERT INTO entities (id, code, name_ar, card_prefix) VALUES
  (1, 'Cement', 'الاسمنت', 'LCC'),
  (2, 'Jalyana', 'جليانة', 'JFZ'),
  (3, 'Jamarek', 'الجمارك', 'JMR');
`;

// الرقم التسلسلي للمستفيد في قائمة الجهة (عمود «تسلسل»). مفتاح ربط الصور مستقبلًا:
// ملف الصورة يحمل هذا الرقم (مثل 57.jpg) فيُربط بصاحبه داخل نفس الجهة ودفعة القائمة.
// v3: التسلسل العام المتصل عبر الدفعات (الدفعة الثانية تكمل بعد الأولى).
export const SCHEMA_V3 = `
ALTER TABLE beneficiaries ADD COLUMN seq INTEGER;
`;

export const SCHEMA_V4 = `
CREATE TABLE operations (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  entity_id INTEGER,
  actor TEXT NOT NULL,
  at TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  undone_at TEXT,
  undone_by TEXT,
  undo_result TEXT
);
CREATE TABLE operation_items (
  op_id INTEGER NOT NULL REFERENCES operations(id),
  beneficiary_id INTEGER NOT NULL,
  name TEXT,
  before TEXT,
  after TEXT NOT NULL
);
CREATE INDEX idx_op_items ON operation_items(op_id);
`;

// v5: رقم هاتف المستفيد (من الاستيراد أو يدويًا).
export const SCHEMA_V5 = `
ALTER TABLE beneficiaries ADD COLUMN phone TEXT;
`;

// New issued cards are separate from legacy card fields. Visibility is opt-in per entity.
export const SCHEMA_V6 = `
ALTER TABLE beneficiaries ADD COLUMN issued_card TEXT;
CREATE UNIQUE INDEX idx_issued_card ON beneficiaries(issued_card) WHERE issued_card IS NOT NULL;
ALTER TABLE entities ADD COLUMN cards_visible INTEGER NOT NULL DEFAULT 0 CHECK(cards_visible IN (0,1));
CREATE TABLE card_families (
  entity_id INTEGER NOT NULL REFERENCES entities(id),
  family_key TEXT NOT NULL,
  principal_id INTEGER NOT NULL REFERENCES beneficiaries(id),
  card_base TEXT NOT NULL UNIQUE,
  PRIMARY KEY(entity_id, family_key)
);
CREATE TABLE card_numbering_state (
  entity_id INTEGER PRIMARY KEY REFERENCES entities(id),
  next_number INTEGER NOT NULL DEFAULT 100001,
  revision INTEGER NOT NULL DEFAULT 0
);
INSERT INTO card_numbering_state(entity_id) VALUES(2);
CREATE TABLE card_issue_guards (
  entity_id INTEGER NOT NULL REFERENCES entities(id),
  revision INTEGER NOT NULL,
  valid INTEGER NOT NULL CHECK(valid=1),
  PRIMARY KEY(entity_id, revision)
);
`;

export const SCHEMA_V7 = `
ALTER TABLE beneficiaries ADD COLUMN previous_seq INTEGER;
ALTER TABLE beneficiaries ADD COLUMN previous_seq_saved INTEGER NOT NULL DEFAULT 0;
CREATE TABLE sequence_reorders (
  id INTEGER PRIMARY KEY,
  entity_id INTEGER NOT NULL REFERENCES entities(id),
  operation_id INTEGER NOT NULL REFERENCES operations(id),
  created_at TEXT NOT NULL,
  actor TEXT NOT NULL,
  backup_path TEXT NOT NULL,
  employee_count INTEGER NOT NULL,
  people_count INTEGER NOT NULL,
  plan_hash TEXT NOT NULL
);
`;

export const SCHEMA_V8 = `
CREATE TABLE print_batch_snapshots (
  batch_id INTEGER PRIMARY KEY REFERENCES print_batches(id) ON DELETE CASCADE,
  operation_id INTEGER NOT NULL,
  token TEXT NOT NULL,
  row_count INTEGER NOT NULL
);
CREATE TABLE print_batch_items (
  batch_id INTEGER NOT NULL REFERENCES print_batches(id) ON DELETE CASCADE,
  beneficiary_id INTEGER NOT NULL,
  position INTEGER NOT NULL,
  data TEXT NOT NULL,
  PRIMARY KEY(batch_id, beneficiary_id)
);
`;

export const SCHEMA_V9 = `
CREATE TABLE printer_entity_access (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  entity_id INTEGER NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
  PRIMARY KEY(user_id,entity_id)
);
CREATE INDEX idx_print_batch_photo ON print_batch_items(json_extract(data,'$.photoFile'));
`;

export const SCHEMA_V10 = `
ALTER TABLE print_batches ADD COLUMN printer_user_id INTEGER REFERENCES users(id);
ALTER TABLE print_batches ADD COLUMN printer_label TEXT;
CREATE INDEX idx_print_batch_printer ON print_batches(printer_user_id,id);
`;

export const SCHEMA_V11 = `
INSERT OR IGNORE INTO card_numbering_state(entity_id) VALUES(3);
CREATE TABLE customs_legacy_card_archive (
  beneficiary_id INTEGER PRIMARY KEY REFERENCES beneficiaries(id) ON DELETE CASCADE,
  card1 TEXT,card2 TEXT,archived_at TEXT NOT NULL
);
CREATE TABLE customs_card_setup (
  entity_id INTEGER PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,operation_id INTEGER NOT NULL,
  ready_ids TEXT NOT NULL,ready_count INTEGER NOT NULL,plan_hash TEXT NOT NULL
);
`;

export const SCHEMA_V12 = `
UPDATE card_numbering_state SET next_number=200001
WHERE entity_id=3 AND next_number=100001 AND revision=0
  AND NOT EXISTS (SELECT 1 FROM card_families WHERE entity_id=3)
  AND NOT EXISTS (SELECT 1 FROM print_batches WHERE entity_id=3)
  AND NOT EXISTS (SELECT 1 FROM beneficiaries WHERE entity_id=3
    AND (issued_card IS NOT NULL OR review_status IN ('forwarded','printed','delivered')));
`;

const companyNumberLock = `
CREATE TRIGGER IF NOT EXISTS lock_company_number BEFORE UPDATE OF number ON company_numbers
WHEN NEW.number<>OLD.number AND (
  EXISTS(SELECT 1 FROM card_families WHERE entity_id=OLD.entity_id) OR
  EXISTS(SELECT 1 FROM beneficiaries WHERE entity_id=OLD.entity_id AND issued_card IS NOT NULL) OR
  EXISTS(SELECT 1 FROM card_numbering_state WHERE entity_id=OLD.entity_id AND revision>0)
)
BEGIN SELECT RAISE(ABORT,'company_number_locked'); END;
`;

export const SCHEMA_V13 = `
CREATE TABLE IF NOT EXISTS company_numbers (
  entity_id INTEGER PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  number INTEGER NOT NULL UNIQUE CHECK(typeof(number)='integer' AND number BETWEEN 1 AND 9)
);
INSERT OR IGNORE INTO company_numbers(entity_id,number) VALUES(2,1),(3,2);
${companyNumberLock}
`;

export const SCHEMA_V14 = `
CREATE TABLE company_numbers_expanded (
  entity_id INTEGER PRIMARY KEY REFERENCES entities(id) ON DELETE CASCADE,
  number INTEGER NOT NULL UNIQUE CHECK(typeof(number)='integer' AND number BETWEEN 1 AND 25)
);
INSERT INTO company_numbers_expanded(entity_id,number) SELECT entity_id,number FROM company_numbers;
DROP TABLE company_numbers;
ALTER TABLE company_numbers_expanded RENAME TO company_numbers;
${companyNumberLock}
`;

export const SCHEMA_V15 = `
ALTER TABLE beneficiaries ADD COLUMN printed_at TEXT;
CREATE INDEX idx_benef_printed_at ON beneficiaries(entity_id, printed_at) WHERE printed_at IS NOT NULL;
`;

// يضيف القيمة 'reprint' إلى CHECK في جدول beneficiaries دون إعادة بناء الجدول (طريقة writable_schema الموصى بها في توثيق SQLite
// لتغيير قيد لا يمس تنسيق التخزين). تُنفَّذ من openDb لأنها تحتاج رفع schema_version بعد التعديل. آمنة عند التكرار.
export function SCHEMA_V16(db) {
  const row = db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='beneficiaries'").get();
  if (!row || row.sql.includes("'reprint'")) return;
  const next = row.sql.replace("'printed','delivered')", "'printed','delivered','reprint')");
  if (next === row.sql) throw new Error('تعذر تحديث قيد حالة المراجعة.');
  const version = db.prepare('PRAGMA schema_version').get().schema_version;
  // الوضع الدفاعي (الافتراضي في إصدارات Node الحديثة) يمنع تعديل sqlite_master؛ يُعطَّل لهذه الخطوة فقط.
  db.enableDefensive?.(false);
  try {
    db.exec('PRAGMA writable_schema=ON');
    db.prepare("UPDATE sqlite_master SET sql=? WHERE type='table' AND name='beneficiaries'").run(next);
    db.exec(`PRAGMA schema_version=${version + 1}`);
    db.exec('PRAGMA writable_schema=OFF');
  } finally {
    db.enableDefensive?.(true);
  }
}

// سبب إيقاف المستفيد (قائمة محددة لشركة الأسمنت: وفاة/ضمان/مجلس تأديبي).
export const SCHEMA_V17 = `
ALTER TABLE beneficiaries ADD COLUMN status_reason TEXT;
`;

export const SCHEMA_V2 = `
ALTER TABLE beneficiaries ADD COLUMN list_serial INTEGER;
CREATE UNIQUE INDEX idx_benef_list_serial ON beneficiaries(entity_id, intake_batch, list_serial) WHERE list_serial IS NOT NULL AND deleted = 0;
`;
