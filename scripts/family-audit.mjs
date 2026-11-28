// فحص (قراءة فقط) لربط الأفراد بعائلاتهم في جهة: يكشف من يبدو مربوطًا بعائلة خاطئة.
// - ابن/ابنة: الاسم الثاني يجب أن يكون الاسم الأول للموظف.
// - أب: اسمه الأول يجب أن يكون الاسم الثاني للموظف.
// - رقم القائمة بعيد عن أرقام العائلة، أو عائلة بلا موظف / بموظفَين.
// الاستخدام: node scripts/family-audit.mjs --entity=توسيالي
import { openDb } from '../lib/db-node.js';
import { normalizeAr } from '../lib/derive.js';

const arg = (k) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const q = arg('entity');
if (!q) throw new Error('حدد الجهة: --entity=توسيالي');
const db = openDb();
const ent = db.prepare('SELECT id, name_ar FROM entities WHERE id = ? OR name_ar LIKE ?').get(Number(q) || -1, `%${q}%`);
if (!ent) throw new Error(`الجهة «${q}» غير موجودة`);
const rows = db.prepare('SELECT id, list_serial s, seq, name, relation r, dob, family_key k FROM beneficiaries WHERE entity_id = ? AND deleted = 0').all(ent.id);

// الأسماء المركبة كلمة واحدة: عبد الكريم، أبو بكر، سيف الدين، المعتز بالله…
function words(name) {
  const w = normalizeAr(name).replace(/(^| )(عبد|ابو|ام|بن) /g, '$1$2').split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < w.length; i++) {
    if (out.length && /^(الدين|الله|بالله|الاسلام|الرحمن|الهدي)$/.test(w[i])) out[out.length - 1] += w[i];
    else out.push(w[i]);
  }
  return out;
}
const same = (a, b) => !!a && !!b && (a === b || a.replace(/ه$/, '') === b.replace(/ه$/, '') || a.replace(/^ال/, '') === b.replace(/^ال/, ''));

const fams = new Map();
for (const r of rows) (fams.get(r.k) || fams.set(r.k, []).get(r.k)).push(r);
const issues = [];
for (const m of fams.values()) {
  const heads = m.filter((r) => r.r === 'موظف أساسي' || r.r === 'موظف');
  if (heads.length !== 1) {
    issues.push({ fam: heads.map((h) => h.name).join(' + ') || 'بلا موظف', why: heads.length ? `${heads.length} موظفين في عائلة واحدة` : 'عائلة بلا موظف', who: m });
    continue;
  }
  const h = heads[0];
  const hw = words(h.name);
  const nums = m.map((r) => r.s).filter((s) => s != null);
  for (const r of m) {
    if (r === h) continue;
    const w = words(r.name);
    let why = '';
    // موظفة: أبناؤها يحملون اسم زوجها.
    const dads = [hw[0], ...m.filter((x) => x.r === 'زوج').map((x) => words(x.name)[0])];
    if ((r.r === 'ابن' || r.r === 'ابنة') && !dads.some((d) => same(w[1], d))) why = `${r.r}: اسم الأب «${w[1] || '—'}» ≠ الموظف «${hw[0]}»`;
    else if (r.r === 'أب' && !same(w[0], hw[1])) why = `أب: اسمه «${w[0]}» ≠ اسم أبي الموظف «${hw[1] || '—'}»`;
    else if (r.s != null && h.s != null && Math.abs(r.s - h.s) > Math.max(15, m.length + 3)) why = `رقمه ${r.s} بعيد عن رقم الموظف ${h.s}`;
    if (why) issues.push({ fam: `${h.name} (${h.s ?? '—'})`, why, who: [r] });
  }
  void nums;
}
console.log(`${ent.name_ar}: ${rows.length} مستفيد في ${fams.size} عائلة · حالات للمراجعة: ${issues.length}`);
for (const i of issues) {
  console.log(`⚠ ${i.fam} — ${i.why}`);
  for (const r of i.who) console.log(`     ${r.s ?? '—'} | ${r.name} | ${r.r} | ${r.dob || ''}`);
}
