// يعزل الموظفين الأجانب (ملف «اجانب.xlsx») من توسيالي صلب إلى شركة مستقلة «توسيالي صلب أجانب» برمز TOSYCO.
// بدون --apply يعرض الخطة فقط ولا يغيّر شيئًا. مع --apply: نسخة احتياطية ثم النقل في معاملة واحدة.
// الاستخدام: node scripts/split-foreign-tosyali.mjs --db /data/app.db --storage /storage [--from=ID] [--company=N]
//            [--with-families] [--accept-fuzzy] [--include-reprint] [--ids=1,2] [--restore-numbers] [--apply]
// ما يفعله: ينشئ الجهة (الرمز TOSYCO وبادئة البطاقة TOSYCO) وينقل إليها المطابقين **بتسلسلهم ودفعتهم كما كانت**،
// ويحتفظ برقم البطاقة نفسه مع تبديل البادئة فقط (TOSY2026400127 ← TOSYCO2026400127)، وينقل عائلات الترقيم وصورهم.
// المرحَّل أو المطبوع يُسحب إلى «تعديل بعد الطباعة» (لا تراه المطبعة في دفعاتها الجديدة)؛ المسلَّم لا يُنقل.
// --restore-numbers: لمن نُقلوا سابقًا بتسلسل جديد؛ يعيد تسلسلهم وأرقامهم من أقدم نسخة احتياطية (أو --restore-from=ملف).
// وتُنسخ صلاحيات المطبعة من توسيالي إلى الجهة الجديدة. دفعة الطباعة القديمة تبقى كما هي عند المطبعة (لقطة ثابتة).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const FOREIGN_NAMES = [
  'SENER KANAL', 'GIRAY YAVAN', 'BORAY BAHAR', 'IBRAHIM YAGAN', 'YUSUF QZTURK', 'BUGRA ANIL ATILGAN', 'REZAN SULEYIMAN',
  'KHAN MUZAFFAR KHAN ZAFAR KHAN', 'JUVERIA MAHIN SAUDAGAR', 'MAHNOOR KHAN', 'JAWEED FAKIR MOHAMMED QAZI', 'NAJMUNNISA JAWEED KAZI',
  'MAQSOOD HAQ', 'MOHAMMAD TAHSEEN', 'MOHAMMAD RAFAT', 'MOHAMMED SHAHZAD', 'SAAD ZAHOOR GAZALI', 'AHMED UVAISE',
  'RAYEES OLIYATH VAZHAYIL', 'ANEES PARVEEZ KHADER', 'MOHAMMED THABET', 'MUAMMER EMEK',
];
const NEW = { code: 'TOSYCO', name: 'توسيالي صلب أجانب', prefix: 'TOSYCO' };

const argv = process.argv.slice(2);
const arg = (k) => argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const val = (k) => { const i = argv.indexOf(`--${k}`); return i >= 0 ? argv[i + 1] : undefined; };
const has = (k) => argv.includes(`--${k}`);
const apply = has('apply');
const dbFile = val('db') || 'data/app.db';
const storage = val('storage') || process.env.STORAGE_DIR || 'public/storage';

// مفتاح الاسم: الأحرف اللاتينية فقط، كلمات مرتبة (يتجاهل ترتيب الكلمات والمسافات والحالة).
const tokens = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z\s]/g, ' ').split(/\s+/).filter(Boolean);
const keyOf = (s) => tokens(s).sort().join(' ');
function lev(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

const db = new DatabaseSync(dbFile);
db.exec('PRAGMA busy_timeout = 8000; PRAGMA foreign_keys = ON;');
const all = (s, p = []) => db.prepare(s).all(...p);
const get = (s, p = []) => db.prepare(s).get(...p);

const entities = all('SELECT id, code, name_ar, card_prefix FROM entities ORDER BY id');
const existing = entities.find((e) => e.code.toLowerCase() === NEW.code.toLowerCase());
const fromId = Number(arg('from')) || null;
const cands = entities.filter((e) => (fromId ? e.id === fromId : /توسيالي|tosy/i.test(`${e.name_ar} ${e.code}`) && e.id !== existing?.id));
if (cands.length !== 1) {
  console.log('الجهات:'); console.table(entities);
  throw new Error(cands.length ? 'توجد أكثر من جهة محتملة لتوسيالي؛ حدد --from=رقم الجهة.' : 'لم أجد جهة توسيالي؛ حدد --from=رقم الجهة.');
}
const src = cands[0];
console.log(`المصدر: ${src.name_ar} (id ${src.id}، رمز ${src.code}، بادئة ${src.card_prefix})`);
console.log(existing ? `الجهة الجديدة موجودة: ${existing.name_ar} (id ${existing.id})` : `ستُنشأ جهة: ${NEW.name} · الرمز ${NEW.code} · البادئة ${NEW.prefix}`);

const swap = (card) => (card && card.toUpperCase().startsWith(src.card_prefix.toUpperCase()) ? NEW.prefix + card.slice(src.card_prefix.length) : card);
const counterOf = (base) => { const m = /(\d{5})$/.exec(String(base)); return m ? 100000 + Number(m[1]) : 0; };
function fixSearchKey(key, oldCard, newCard) {
  const o = String(oldCard || '').toLowerCase(), n = String(newCard || '').toLowerCase();
  if (!n) return key;
  const k = String(key || '');
  if (o && k.includes(o)) return k.split(o).join(n);
  return k.includes(n) ? k : `${k} ${n}`.trim();
}
// يرفع عدّاد الجهة الجديدة فوق أكبر رقم عائلة منقول، فلا تُمنح أرقام متقاربة لعائلات جديدة قبل المنقولة.
function setNextNumber(entityId) {
  const max = all('SELECT card_base FROM card_families WHERE entity_id = ?', [entityId]).reduce((m, r) => Math.max(m, counterOf(r.card_base)), 100000);
  db.prepare('INSERT OR IGNORE INTO card_numbering_state(entity_id) VALUES (?)').run(entityId);
  db.prepare('UPDATE card_numbering_state SET next_number = MAX(next_number, ?) WHERE entity_id = ?').run(Math.min(max + 1, 199999), entityId);
  return Math.min(max + 1, 199999);
}
const ACTOR_R = 'عزل الأجانب';
if (has('restore-numbers')) {
  if (!existing) throw new Error('الجهة الجديدة غير موجودة بعد.');
  const dir = path.dirname(path.resolve(dbFile));
  const bk = arg('restore-from') || fs.readdirSync(dir).filter((f) => /^app\.before-foreign-split-.*\.db$/.test(f)).map((f) => path.join(dir, f)).sort((x, y) => fs.statSync(x).mtimeMs - fs.statSync(y).mtimeMs)[0];
  if (!bk || !fs.existsSync(bk)) throw new Error('لم أجد نسخة احتياطية قديمة؛ حدد --restore-from=المسار.');
  console.log(`\nأستعيد من النسخة: ${bk}`);
  const old = new DatabaseSync(bk, { readOnly: true });
  const cur = all('SELECT * FROM beneficiaries WHERE entity_id = ? AND deleted = 0', [existing.id]);
  const was = new Map(old.prepare('SELECT * FROM beneficiaries WHERE entity_id = ?').all(src.id).map((r) => [r.id, r]));
  const plan = cur.filter((r) => was.has(r.id));
  console.log(`في «${existing.name_ar}» ${cur.length} مستفيدًا؛ لهم أصل في النسخة: ${plan.length}`);
  for (const r of plan) { const w = was.get(r.id); console.log(`  #${r.id} ${r.name}: تسلسل ${r.seq} ← ${w.seq} · دفعة ${w.intake_batch}/${w.list_serial} · ${w.issued_card ? w.issued_card + ' ← ' + swap(w.issued_card) : 'بلا رقم'}`); }
  const fams = new Set(plan.map((r) => was.get(r.id).family_key));
  const oldFams = old.prepare('SELECT * FROM card_families WHERE entity_id = ?').all(src.id).filter((f) => fams.has(f.family_key));
  console.log(`عائلات ترقيم للاستعادة: ${oldFams.length}`);
  if (!apply) { console.log('\nتجربة فقط؛ أضف --apply للتنفيذ.'); process.exit(0); }
  const dir0 = dir, stamp0 = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + process.pid;
  const b0 = path.join(dir0, `app.before-restore-numbers-${stamp0}.db`);
  db.exec(`VACUUM INTO '${b0.replace(/'/g, "''")}'`);
  console.log(`نسخة احتياطية: ${b0}`);
  const at0 = new Date().toISOString();
  const ev0 = db.prepare('INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  db.exec('BEGIN IMMEDIATE');
  try {
    const clear = db.prepare('UPDATE beneficiaries SET list_serial = NULL WHERE id = ?');
    for (const r of plan) clear.run(r.id); // لتفادي تعارض الفهرس الفريد أثناء التبديل
    const up = db.prepare('UPDATE beneficiaries SET seq = ?, intake_batch = ?, list_serial = ?, issued_card = ?, search_key = ?, version = version + 1, updated_at = ? WHERE id = ?');
    for (const r of plan) {
      const w = was.get(r.id), card = swap(w.issued_card) || null;
      up.run(w.seq, w.intake_batch, w.list_serial, card, fixSearchKey(r.search_key, w.issued_card, card), at0, r.id);
      ev0.run(r.id, 'edit', 'seq', String(r.seq ?? ''), String(w.seq ?? ''), 'استعادة التسلسل الأصلي بعد العزل', ACTOR_R, at0);
      if (card) ev0.run(r.id, 'edit', 'issued_card', r.issued_card || '', card, 'استعادة الرقم نفسه بالبادئة الجديدة', ACTOR_R, at0);
    }
    const insF = db.prepare('INSERT OR IGNORE INTO card_families(entity_id, family_key, principal_id, card_base) VALUES (?, ?, ?, ?)');
    for (const f of oldFams) insF.run(existing.id, f.family_key, f.principal_id, swap(f.card_base));
    console.log(`عدّاد الترقيم التالي للجهة: ${setNextNumber(existing.id)}`);
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
  console.log(`تمت استعادة ${plan.length} مستفيدًا. أعد تشغيل التطبيق.`);
  process.exit(0);
}
const rows = all('SELECT * FROM beneficiaries WHERE entity_id = ? AND deleted = 0', [src.id]);

const byKey = new Map();
for (const r of rows) { const k = keyOf(r.name); if (!k) continue; (byKey.get(k) || byKey.set(k, []).get(k)).push(r); }

const matched = [], fuzzy = [], missing = [], ambiguous = [];
for (const n of FOREIGN_NAMES) {
  const k = keyOf(n); const hit = byKey.get(k);
  if (hit?.length === 1) { matched.push({ want: n, row: hit[0] }); continue; }
  if (hit?.length > 1) { ambiguous.push({ want: n, rows: hit }); continue; }
  let best = null;
  for (const [kk, list] of byKey) { const d = lev(k, kk); if (d <= 2 && list.length === 1 && (!best || d < best.d)) best = { d, row: list[0] }; }
  if (best) fuzzy.push({ want: n, row: best.row, d: best.d }); else missing.push(n);
}
if (has('accept-fuzzy')) matched.push(...fuzzy.splice(0));

let moving = matched.map((m) => m.row);
// --include-reprint: يلتقط من سُحبوا يدويًا إلى «تعديل بعد الطباعة» بسبب فيه «عزل» (حتى لو اختلف اسمهم عن الملف).
const manual = has('include-reprint')
  ? rows.filter((r) => r.review_status === 'reprint' && /عزل/.test(r.review_note || '') && !moving.some((m) => m.id === r.id)) : [];
// --ids=1,2,3: سجلات بأرقامها (يجب أن تكون في جهة المصدر وغير محذوفة).
const idList = (arg('ids') || '').split(',').map(Number).filter(Number.isInteger);
for (const id of idList) {
  const r = rows.find((x) => x.id === id);
  if (!r) console.log(`\n! #${id} ليس في ${src.name_ar} (أو محذوف أو سبق نقله)؛ تُجوهل.`);
  else if (!moving.some((m) => m.id === id) && !manual.some((m) => m.id === id)) manual.push(r);
}
if (manual.length) {
  console.log(`\nمحددون يدويًا (سحب بسبب «عزل» أو --ids) (${manual.length}) سيُنقلون أيضًا:`);
  for (const r of manual) console.log(`  + #${r.id} ${r.name} · ${r.relation} · ${r.review_status} · ${r.issued_card || 'بلا رقم'}${r.review_note ? ` · «${r.review_note}»` : ''}`);
  moving = [...moving, ...manual];
}
const famKeys = new Set(moving.map((r) => r.family_key));
const split = rows.filter((r) => famKeys.has(r.family_key) && !moving.some((m) => m.id === r.id));
if (has('with-families')) { moving = [...moving, ...split]; }
const stillSplit = has('with-families') ? [] : split;
const blocked = moving.filter((r) => r.review_status === 'delivered');
const pulled = moving.filter((r) => ['forwarded', 'printed'].includes(r.review_status));
const withCard = moving.filter((r) => r.issued_card);

console.log(`\nمطابق بالاسم: ${matched.length} من ${FOREIGN_NAMES.length}`);
for (const m of matched) console.log(`  ✓ ${m.want} ← #${m.row.id} ${m.row.name} (${m.row.relation}، ${m.row.review_status}${m.row.photo_file ? '، بصورة' : ''}${m.row.issued_card ? '، رقمه ' + m.row.issued_card : ''})`);
if (fuzzy.length) { console.log('\nمطابقة احتمالية (لن تُنقل إلا بـ --accept-fuzzy):'); for (const f of fuzzy) console.log(`  ? ${f.want} ≈ #${f.row.id} ${f.row.name} (فرق ${f.d})`); }
if (ambiguous.length) { console.log('\nاسم مكرر (لن يُنقل):'); for (const a of ambiguous) console.log(`  ! ${a.want}: ${a.rows.map((r) => '#' + r.id).join('، ')}`); }
if (missing.length) console.log(`\nغير موجود في ${src.name_ar}: ${missing.join(' | ')}`);
if (split.length) console.log(`\nأفراد من عائلات المنقولين لم يرد ذكرهم في الملف (${split.length}): ${split.map((r) => `#${r.id} ${r.name}`).join('، ')}${has('with-families') ? ' ← سيُنقلون معهم' : '\n  ← أضف --with-families لنقلهم أيضًا، أو عالجهم يدويًا.'}`);
if (blocked.length) console.log(`\nمسلَّمون لا يمكن نقلهم (${blocked.length}): ${blocked.map((r) => `#${r.id} ${r.name}`).join('، ')}`);
if (pulled.length) console.log(`\nمرحَّلون/مطبوعون (${pulled.length}) سيُسحبون إلى «تعديل بعد الطباعة» ويُعاد ترقيمهم:\n  ${pulled.map((r) => `#${r.id} ${r.name} (${r.review_status}${r.print_batch_id ? '، دفعة ' + r.print_batch_id : ''})`).join('\n  ')}\n  ملاحظة: دفعة الطباعة القديمة عند المطبعة تبقى بأرقام TOS القديمة؛ أبلغ المطبعة بعدم طباعتهم منها.`);
if (withCard.length) console.log(`\nسيحتفظ ${withCard.length} بنفس رقم البطاقة والتسلسل، مع تبديل البادئة ${src.card_prefix} ← ${NEW.prefix}، مثلًا ${withCard[0].issued_card} ← ${swap(withCard[0].issued_card)}.`);

if (missing.length) {
  // لكل اسم غير موجود: أقرب الأسماء المشابهة (كلمة مشتركة من 4 أحرف فأكثر) في كل الجهات، لمعرفة أين هو أو كيف كُتب.
  const pool = all('SELECT b.id, b.name, b.relation, b.review_status, b.deleted, b.entity_id, e.name_ar FROM beneficiaries b JOIN entities e ON e.id = b.entity_id');
  console.log('\nبحث عن الأسماء غير الموجودة (كلمات مشتركة في أي جهة):');
  for (const n of missing) {
    const words = tokens(n).filter((w) => w.length >= 4);
    const hits = pool.filter((r) => { const t = tokens(r.name); return words.some((w) => t.some((x) => x === w || (w.length >= 5 && lev(w, x) <= 1))); })
      .map((r) => ({ r, score: words.filter((w) => tokens(r.name).some((x) => x === w || (w.length >= 5 && lev(w, x) <= 1))).length }))
      .sort((a, b) => b.score - a.score).slice(0, 4);
    console.log(`  ${n}:${hits.length ? '' : ' لا شيء مشابه (ربما بالعربية في النظام)'}`);
    for (const { r } of hits) console.log(`     #${r.id} ${r.name} · ${r.relation} · جهة «${r.name_ar}»${r.deleted ? ' · محذوف' : ''}`);
  }
}
if (!moving.length) {
  const latin = rows.filter((r) => tokens(r.name).length >= 2).length;
  console.log(`\nتشخيص: في «${src.name_ar}» ${rows.length} مستفيدًا غير محذوف، منهم ${latin} باسم فيه حروف لاتينية.`);
  console.log('عينة من الأسماء:', rows.slice(0, 8).map((r) => r.name).join(' | '));
  const wanted = new Map(FOREIGN_NAMES.map((n) => [keyOf(n), n]));
  const found = all('SELECT b.id, b.name, b.entity_id, b.deleted, b.review_status, e.name_ar FROM beneficiaries b JOIN entities e ON e.id = b.entity_id')
    .filter((r) => wanted.has(keyOf(r.name)));
  if (found.length) { console.log('\nوجدتُ الأسماء في جهات/حالات أخرى:'); for (const f of found) console.log(`  #${f.id} ${f.name} ← جهة «${f.name_ar}» (id ${f.entity_id})${f.deleted ? '، محذوف' : ''}`); console.log('  ← استخدم --from=رقم_الجهة الصحيحة.'); }
  else console.log('لا يوجد أي من الأسماء في أي جهة بهذه الكتابة اللاتينية؛ ربما كتبت في النظام بالعربية أو بتهجئة مختلفة.');
}
const problems = [];
if (!moving.length) problems.push('لا يوجد من ينقل.');
if (blocked.length) problems.push('بعض المنقولين مسلَّمون.');
if (stillSplit.length) problems.push('عائلات ستنقسم بين الجهتين.');
if (problems.length) {
  console.log(`\nلا يمكن التنفيذ: ${problems.join(' ')}`);
  process.exit(apply ? 1 : 0);
}
if (!apply) { console.log(`\nتجربة فقط: سيُنقل ${moving.length} سجلًا. أضف --apply للتنفيذ.`); process.exit(0); }

// ---------- التنفيذ ----------
const stamp = new Date().toISOString().replace(/\D/g, '').slice(0, 14) + '-' + process.pid;
const backup = path.join(path.dirname(path.resolve(dbFile)), `app.before-foreign-split-${stamp}.db`);
db.exec(`VACUUM INTO '${backup.replace(/'/g, "''")}'`);
console.log(`\nنسخة احتياطية: ${backup}`);

const used = new Set(all('SELECT number FROM company_numbers').map((r) => r.number));
const wanted = Number(arg('company')) || null;
const at = new Date().toISOString();
const ACTOR = 'عزل الأجانب';
const photoMoves = [];
let newId;
db.exec('BEGIN IMMEDIATE');
try {
  if (existing) newId = existing.id;
  else {
    db.prepare('INSERT INTO entities (code, name_ar, card_prefix) VALUES (?, ?, ?)').run(NEW.code, NEW.name, NEW.prefix);
    newId = get('SELECT id FROM entities WHERE code = ?', [NEW.code]).id;
    const srcFlags = get('SELECT cards_visible FROM entities WHERE id = ?', [src.id]);
    if (srcFlags && 'cards_visible' in srcFlags) db.prepare('UPDATE entities SET cards_visible = ? WHERE id = ?').run(srcFlags.cards_visible, newId);
  }
  if (!get('SELECT 1 FROM company_numbers WHERE entity_id = ?', [newId])) {
    let n = wanted; if (!n) for (let i = 1; i <= 25; i++) if (!used.has(i)) { n = i; break; }
    if (!n || used.has(n)) throw new Error('لا يوجد رقم شركة متاح؛ حدده بـ --company=N (1–25 غير مستخدم).');
    db.prepare('INSERT INTO company_numbers(entity_id, number) VALUES (?, ?)').run(newId, n);
    console.log(`رقم الشركة: ${n}`);
  }
  // صلاحيات المطبعة
  db.prepare('INSERT OR IGNORE INTO printer_entity_access(user_id, entity_id) SELECT user_id, ? FROM printer_entity_access WHERE entity_id = ?').run(newId, src.id);

  // الترتيب: كما في الملف (الموظف قبل أفراد أسرته)، ثم الباقي بترتيب id.
  const order = new Map(FOREIGN_NAMES.map((n, i) => [keyOf(n), i]));
  moving.sort((a, b) => (order.get(keyOf(a.name)) ?? 999) - (order.get(keyOf(b.name)) ?? 999) || a.id - b.id);
  const ev = db.prepare('INSERT INTO beneficiary_events (beneficiary_id, action, field, old_value, new_value, reason, actor, at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)');
  const upd = db.prepare('UPDATE beneficiaries SET entity_id = ?, issued_card = ?, search_key = ?, version = version + 1, updated_at = ? WHERE id = ?');
  const pull = db.prepare(`UPDATE beneficiaries SET review_status = 'reprint', review_note = ?, print_batch_id = NULL WHERE id = ?`);
  const WHY = 'عزل الأجانب في شركة مستقلة: يُعاد ترقيمه ويُطبع محليًا';
  for (const r of moving) {
    const card = swap(r.issued_card) || null;
    ev.run(r.id, 'edit', 'entity_id', String(src.id), String(newId), 'عزل الأجانب في شركة مستقلة', ACTOR, at);
    if (r.issued_card) ev.run(r.id, 'edit', 'issued_card', r.issued_card, card, 'تبديل بادئة البطاقة بعد النقل', ACTOR, at);
    upd.run(newId, card, fixSearchKey(r.search_key, r.issued_card, card), at, r.id);
    if (['forwarded', 'printed'].includes(r.review_status)) {
      pull.run(WHY, r.id);
      ev.run(r.id, 'edit', 'review_status', r.review_status, 'reprint', WHY, ACTOR, at);
    }
    if (r.photo_file) photoMoves.push(r.photo_file);
  }
  // عائلات الترقيم: تنتقل مع أصحابها (يُبدَّل أساس الرقم بالبادئة الجديدة) إن انتقلت كل أفراد العائلة.
  const mvFam = db.prepare('UPDATE card_families SET entity_id = ?, card_base = ? WHERE entity_id = ? AND family_key = ?');
  for (const k of famKeys) {
    const f = get('SELECT card_base FROM card_families WHERE entity_id = ? AND family_key = ?', [src.id, k]);
    if (f && !get('SELECT 1 FROM beneficiaries WHERE entity_id = ? AND family_key = ? AND deleted = 0', [src.id, k])) mvFam.run(newId, swap(f.card_base), src.id, k);
  }
  console.log(`عدّاد الترقيم التالي للجهة الجديدة: ${setNextNumber(newId)}`);
  db.exec('COMMIT');
} catch (e) { db.exec('ROLLBACK'); throw e; }

// الصور بعد نجاح المعاملة (نسخ ثم حذف الأصل).
let copied = 0, absent = 0;
const toCode = existing?.code || NEW.code;
for (const f of photoMoves) {
  const from = path.join(storage, src.code, f), to = path.join(storage, toCode, f);
  if (!fs.existsSync(from)) { absent++; continue; }
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.copyFileSync(from, to); fs.rmSync(from, { force: true }); copied++;
}
console.log(`\nنُقل ${moving.length} سجلًا إلى «${NEW.name}» (id ${newId}). صور منقولة: ${copied}${absent ? `، ملفات صور غير موجودة: ${absent}` : ''}.`);
console.log('أعد تشغيل التطبيق ليتعرف على الجهة الجديدة، ثم من «ترقيم البطاقات» أصدر أرقام الجهة الجديدة.');
db.close();
