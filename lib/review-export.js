import * as XLSX from 'xlsx';
import zip from './zip.js';
import { issuesCards } from './derive.js';

const STATUS_AR = { pending: 'بانتظار التحقق', needs_edit: 'يحتاج تعديل', correct: 'صحيح', modified: 'معدل', forwarded: 'مرحّل', printed: 'مطبوع', reprint: 'تعديل بعد الطباعة', delivered: 'مُسلَّم' };
function fail(message, status = 400) { throw Object.assign(new Error(message), { status }); }
function directory(value = 'photos') {
  const dir = String(value).trim();
  const tail = dir.replace(/^[A-Za-z]:[\\/]/, '');
  if (!dir || dir.length > 500 || /^[A-Za-z]:(?![\\/])/.test(dir) || /[<>:"|?*\x00-\x1f]/.test(tail) || tail.split(/[\\/]/).some(s => s === '..' || s === '.' || /[. ]$/.test(s) || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(s))) fail('مسار مجلد الصور غير صالح. استخدم مسارًا مثل D:\\Photos أو photos.');
  return dir.replace(/[\\/]+$/, '');
}
function sourceFile(row, code) {
  let file = row.photoFile;
  if (!file && row.photoUrl) {
    const prefix = `/photos/${code}/`;
    if (!row.photoUrl.startsWith(prefix)) return null;
    try { file = decodeURIComponent(row.photoUrl.slice(prefix.length)); } catch { return null; }
  }
  return typeof file === 'string' && file && !/[\\/\x00-\x1f]|\.\./.test(file) ? file : null;
}
export function imageType(data) {
  if (data.length >= 12 && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (data.length >= 8 && data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (data.length >= 3 && data[0] === 255 && data[1] === 216 && data[2] === 255) return 'jpg';
  return null;
}
function csv(rows) {
  return Buffer.from('\ufeff' + rows.map(row => row.map(value => {
    let text = String(value ?? '');
    if (/^[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  }).join(',')).join('\r\n'), 'utf8');
}

// تصدير الدفعات الكبيرة على أجزاء: part يبدأ من 1، وكل جزء size صفًا (بالترتيب نفسه).
export const PART_SIZE = 1000;
export function sliceRows(rows, part, size = PART_SIZE) {
  part = Number(part) || 0;
  if (!part) return rows;
  if (!Number.isInteger(part) || part < 1) fail('رقم الجزء غير صالح.');
  const out = rows.slice((part - 1) * size, part * size);
  if (!out.length) fail('هذا الجزء غير موجود.');
  return out;
}

// One ordered manifest drives both workbook references and ZIP entries.
export async function createReviewExport(rows, options, { readPhoto, entityCodes, canViewCards }) {
  const { format = 'xlsx', cards = false, user } = options;
  if (!['xlsx', 'photos', 'bundle'].includes(format)) fail('صيغة التصدير غير صالحة.');
  const photoDir = directory(options.photoDir);
  const entities = [...new Set(rows.map(r => r.entityId))];
  if (cards) {
    for (const entity of entities.length ? entities : [user?.entity_id ?? user?.entityId]) {
      if (!await canViewCards(user, entity)) fail('لا تملك صلاحية تصدير أرقام البطاقات لهذه الجهة.', 403);
    }
    if(rows.some(r=>issuesCards(r.entityId)&&!r.card))fail('بعض المستفيدين لم تصدر لهم أرقام بطاقات جديدة بعد. أكمل الترقيم أو صدّر بدون رقم البطاقة.');
  }
  if (rows.length > 20000) fail('النتيجة كبيرة جدًا. قلّل عدد الصفوف باستخدام الفلاتر.', 413);
  const seen = new Set();
  for (const row of rows) {
    const valid = /^\d+$/.test(String(row.seq ?? '')) && Number(row.seq) > 0 && Number.isSafeInteger(Number(row.seq));
    const key = `${row.entityId}/${row.seq}`;
    if (format !== 'xlsx' && (!valid || seen.has(key))) fail('تعذر تصدير الصور: التسلسل العام مفقود أو مكرر داخل الجهة. صحح التسلسل أو ضيّق الفلتر.');
    seen.add(key);
  }
  let bytes = 0;
  const manifest = [];
  const files = [];
  for (const row of rows) {
    const code = entityCodes[row.entityId];
    const safeCode = /^[A-Za-z][A-Za-z0-9]{1,19}$/.test(code || '') ? code : null;
    const file = safeCode ? sourceFile(row, code) : null;
    const validSeq = /^\d+$/.test(String(row.seq ?? '')) && Number(row.seq) > 0;
    let data = null;
    if (file && validSeq) data = await readPhoto(code, file);
    data = data ? Buffer.from(data) : null;
    const ext = data && imageType(data);
    const name = ext ? `${row.seq}.${ext}` : '';
    const relative = name ? (entities.length > 1 ? `${code}/${name}` : name) : '';
    const separator = photoDir.includes('\\') ? '\\' : '/';
    const photoPath = relative ? `${photoDir}${separator}${relative.replaceAll('/', separator)}` : '';
    manifest.push({ row, name, relative, photoPath, problem: !validSeq ? 'التسلسل غير متاح' : !file || !data ? 'الصورة غير موجودة' : !ext ? 'صيغة الصورة غير مدعومة' : '' });
    if (ext && format !== 'xlsx') {
      bytes += data.length;
      if (bytes > 100 * 1024 * 1024) fail('حجم الصور يتجاوز 100 ميغابايت. اختر جزءًا أصغر من قائمة «الجزء» أو صدّر على دفعات باستخدام الفلاتر.', 413);
      files.push({ name: `photos/${relative}`, data });
    }
  }
  const hasPrintedAt=rows.some(r=>r.printedAt);
  const hasPreviousSeq=options.includePreviousSequence===true&&rows.some(r=>r.previousSeq!==null&&r.previousSeq!==undefined);
  if (format !== 'photos') {
    const data = manifest.map(({ row: r, name, photoPath }) => ({
      ...(user?.role !== 'entity' ? { 'الجهة': r.entity || '' } : {}),
      'التسلسل العام': r.seq ?? '', ...(hasPreviousSeq?{'التسلسل السابق':r.previousSeq??''}:{}), 'الدفعة': r.listBatch || '', 'التسلسل في الدفعة': r.serial ?? '',
      'الرقم الوظيفي': r.jobNo || '', 'اسم الموظف': r.employeeName || '', 'اسم المستفيد': r.name || '',
      'صلة القرابة': r.relation || '', 'المواليد': String(r.dob || '').match(/\b\d{4}\b/)?.[0] || '',
      'رقم الهاتف': r.phone || '', ...(cards ? { 'رقم البطاقة': r.card || '' } : {}),
      'اسم ملف الصورة': name, 'مسار الصورة': photoPath,
      'الحالة': STATUS_AR[r.status] || r.status || '', ...(hasPrintedAt?{'تاريخ الطباعة':r.printedAt||''}:{}), 'حالة المستفيد': r.benStatus || '', 'سبب التعديل': r.reason || '', 'ملاحظة TPA': r.note || '',
    }));
    const sheet = XLSX.utils.json_to_sheet(data);
    const book = XLSX.utils.book_new(); book.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(book, sheet, 'المستفيدون');
    const buffer = XLSX.write(book, { type: 'buffer', bookType: 'xlsx' });
    if (format === 'xlsx') return { buffer, filename: 'beneficiaries.xlsx', contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' };
    files.push({ name: 'beneficiaries.xlsx', data: buffer });
  }
  files.push({ name: 'missing-photos.csv', data: csv([['الجهة', 'التسلسل العام', 'السبب'], ...manifest.filter(m => m.problem).map(m => [m.row.entity, m.row.seq, m.problem])]) });
  files.push({ name: 'photo-index.csv', data: csv([['الترتيب', 'الجهة', 'التسلسل العام', ...(hasPreviousSeq?['التسلسل السابق']:[]), ...(cards?['رقم البطاقة']:[]), 'ملف الصورة داخل الحزمة', 'مسار الصورة', 'الحالة'], ...manifest.map((m, i) => [i + 1, m.row.entity, m.row.seq, ...(hasPreviousSeq?[m.row.previousSeq??'']:[]), ...(cards?[m.row.card||'']:[]), m.relative ? `photos/${m.relative}` : '', m.photoPath, m.problem])]) });
  return { buffer: zip.buildZip(files), filename: format === 'photos' ? 'beneficiary-photos.zip' : 'beneficiary-bundle.zip', contentType: 'application/zip' };
}
