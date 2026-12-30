'use server';

import { requireUser, scopeEntity, actorName } from '../../lib/auth.js';
import { ENTITY_CODES, parseBirthYear, parsePhone, isPrincipal } from '../../lib/derive.js';
import { preparePhoto, writePhoto } from '../../lib/photos.js';
import { onCloudflare } from '../../lib/db.js';
import { withOperation } from '../../lib/operations.js';
import { canViewCards,redactCards } from '../../lib/cards.js';
import { previewMarkPrinted, markPrinted, previewMarkReprint, markReprint, previewMarkReady, markReady } from '../../lib/print-return.js';
import {
  searchFamilies, familyMembers, moveToFamily,
  approve, previewApproval, addBeneficiary, jobMergeInfo, setBenStatus, previewStopBulk, stopBulk, previewUnapprove, unapprove, previewFixRelations, fixRelations, softDelete, restoreDeleted, editBeneficiary, getBeneficiary, returnForEdit, previewForward, forward,
} from '../../lib/beneficiaries.js';

// target: { ids } أو { filter } (الفلتر نفسه المعروض، لتحديد «كل المطابق»).
function scopedTarget(user, target) {
  if (target?.filter) return { filter: { ...target.filter, entityId: scopeEntity(user, target.filter.entityId) } };
  return { ids: target?.ids || [] };
}

async function guard(roles, fn) {
  try {
    const user = await requireUser(roles);
    const result={ ok: true, ...(await fn(user)) };
    return user.role==='entity' && !(await canViewCards(user,user.entityId)) ? redactCards(result) : result;
  } catch (e) {
    return { ok: false, error: e.message || 'حدث خطأ غير متوقع.' };
  }
}

const entityScope = (u) => (u.role === 'entity' ? u.entityId : null);

// نطاق تسجيل عملية على هدف: سجلات بعينها، أو جهة الفلتر، أو كل الجهات.
function opScope(u, target) {
  const t = scopedTarget(u, target);
  return t.ids ? { ids: t.ids } : { entityId: Number(t.filter.entityId) || null };
}
const op = (u, kind, title, scope, fn) => withOperation({ kind, title, actor: actorName(u), ...scope }, fn);
const nameOf = async (id) => (await getBeneficiary(Number(id)))?.name || `#${id}`;

export async function previewApprovalAction(target) {
  return guard(['tpa', 'entity'], async (u) => ({ counts: await previewApproval(scopedTarget(u, target), entityScope(u)) }));
}

export async function approveAction(target) {
  return guard(['tpa', 'entity'], async (u) => ({
    result: await op(u, 'approve', (r) => `اعتماد جماعي (${r?.approved ?? ''})`, opScope(u, target),
      () => approve(scopedTarget(u, target), actorName(u), entityScope(u))),
  }));
}

// على Cloudflare تُحفظ الصورة كما هي (بلا تصغير)، لذلك حدّها أصغر هناك.
const MAX_PHOTO = () => (onCloudflare() ? 1024 * 1024 : 10 * 1024 * 1024);

// صورة مرفوعة من نموذج ← بايتات webp جاهزة (أو null).
async function readPhoto(formData) {
  const file = formData.get('photo');
  if (!file || typeof file === 'string' || !file.size) return null;
  if (file.size > MAX_PHOTO()) throw new Error(`حجم الصورة أكبر من ${onCloudflare() ? '1' : '10'} ميغابايت.`);
  if (!/^image\/(jpeg|png|webp)$/.test(file.type)) throw new Error('الصورة يجب أن تكون JPG أو PNG أو WebP.');
  return (await preparePhoto(new Uint8Array(await file.arrayBuffer()))).bytes;
}

export async function addAction(formData) {
  return guard(['tpa', 'entity'], async (u) => {
    const entityId = scopeEntity(u, formData.get('entityId'));
    if (!entityId) throw new Error('اختر جهة العمل.');
    const dob = parseBirthYear(formData.get('dob'));
    if (dob === null) throw new Error('اكتب سنة الميلاد فقط من أربعة أرقام، مثل 1986.');
    const phone = parsePhone(formData.get('phone'));
    if (phone === null) throw new Error('رقم الهاتف غير صحيح (أرقام فقط، 7–15 رقمًا).');
    const photo = await readPhoto(formData);
    const photoFile = photo ? `new-${Date.now()}.webp` : null;
    if (photo) await writePhoto(ENTITY_CODES[entityId], photoFile, photo);
    const view = await withOperation(
      { kind: 'add', title: (v) => `إضافة: ${v?.name || ''}`, addedIds: (v) => [v?.id], actor: actorName(u) },
      () => addBeneficiary(
        { entityId, jobNo: formData.get('jobNo'), name: formData.get('name'), relation: formData.get('relation'), dob, phone, photoFile },
        actorName(u)
      )
    );
    return { view };
  });
}

export async function editAction(formData) {
  return guard(['tpa', 'entity'], async (u) => {
    const id = Number(formData.get('id'));
    const b = await getBeneficiary(id);
    if (!b || (u.role === 'entity' && b.entity_id !== u.entityId)) throw new Error('السجل غير موجود.');
    const dob = parseBirthYear(formData.get('dob'),b.dob);
    if (dob === null) throw new Error('اكتب سنة الميلاد فقط من أربعة أرقام، مثل 1986.');
    if (parsePhone(formData.get('phone')) === null) throw new Error('رقم الهاتف غير صحيح (أرقام فقط، 7–15 رقمًا).');
    // رقم وظيفي لعائلة أخرى: يُعرض الضمّ للتأكيد قبل أي حفظ (تكرار الأسماء تنبيه لا منع).
    const confirmMerge = formData.get('confirmMerge') === '1';
    if (!confirmMerge && /^\d{1,10}$/.test(String(formData.get('jobNo') || ''))) {
      const merge = await jobMergeInfo(b, formData.get('jobNo'));
      if (merge) return { merge };
    }

    if (Number(formData.get('version')) !== b.version) throw new Error('عُدّل هذا السجل للتو من مكان آخر؛ حدّث الصفحة.');
    // ضمّ لعائلة برقم وظيفي قد يغيّر أفرادًا آخرين: يُسجَّل نطاق الجهة.
    const familyChange=String(formData.get('jobNo')||'').trim()!==(b.job_no||'') || (isPrincipal(formData.get('relation'))&&(formData.get('name')!==b.name||formData.get('relation')!==b.relation));
    const scope = confirmMerge || familyChange ? { entityId: b.entity_id } : { ids: [id] };
    return op(u, 'edit', `تعديل: ${b.name}`, scope, () => saveEdit(u, formData, b, id, dob, confirmMerge));
  });
}

async function saveEdit(u, formData, b, id, dob, confirmMerge) {
  {
    // حالة المستفيد (نشط/موقوف/مكتمل) لـ TPA فقط؛ تُحفظ وحدها دون أن يصبح السجل «معدل».
    const benStatus = String(formData.get('benStatus') || '');
    let statusChanged = false;
    if (benStatus && benStatus !== (b.legacy_status || 'نشط')) {
      if (u.role !== 'tpa') throw new Error('تغيير حالة المستفيد للإدارة فقط.');
      statusChanged = await setBenStatus(id, benStatus, formData.get('reason'), actorName(u), String(formData.get('stopReason') || ''));
    }

    const photo = await readPhoto(formData);
    // الملف يُكتب أولا باسم جديد، ثم يُسجَّل في القاعدة؛ لو فشل التسجيل يبقى الملف القديم مستخدما.
    const photoFile = photo ? `${id}-${Date.now()}.webp` : null;
    if (photo) await writePhoto(ENTITY_CODES[b.entity_id], photoFile, photo);
    const args = {
      id,
      name: formData.get('name'),
      jobNo: formData.get('jobNo'),
      relation: formData.get('relation'),
      dob,
      phone: parsePhone(formData.get('phone')),
      reason: formData.get('reason'),
      photoFile,
      confirmMerge,
    };
    try {
      return { view: await editBeneficiary({ ...args, version: b.version + (statusChanged ? 1 : 0) }, actorName(u), entityScope(u)) };
    } catch (e) {
      // تغيير الحالة وحدها: لا تعديل آخر.
      if (statusChanged && e.message === 'لم يتغيّر شيء في البيانات.') return { view: null, statusOnly: true };
      throw e;
    }
  }
}

// نقل فرد إلى عائلة موظف آخر بالبحث عن اسم الموظف (بلا رقم وظيفي).
export async function searchFamiliesAction(id, q) {
  return guard(['tpa', 'entity'], async (u) => ({ list: await searchFamilies(id, q, entityScope(u)) }));
}

export async function familyMembersAction(id, key) {
  return guard(['tpa', 'entity'], async (u) => familyMembers(id, key, entityScope(u)));
}

export async function moveToFamilyAction(args) {
  return guard(['tpa', 'entity'], async (u) => ({
    view: await op(u, 'move', `نقل ${await nameOf(args?.id)} إلى عائلة أخرى`, { ids: [args?.id] },
      () => moveToFamily(args, actorName(u), entityScope(u))),
  }));
}

// تصحيح جماعي لصلة القرابة المخالفة لجنس الاسم (للجهة في جهتها، ولـ TPA في الكل).
export async function previewFixRelationsAction(target) {
  return guard(['tpa', 'entity'], async (u) => ({ preview: await previewFixRelations(scopedTarget(u, target), entityScope(u)) }));
}

export async function fixRelationsAction(target) {
  return guard(['tpa', 'entity'], async (u) => op(u, 'fix', 'تصحيح جماعي لصلة القرابة حسب جنس الاسم', opScope(u, target),
    () => fixRelations(scopedTarget(u, target), actorName(u), entityScope(u))));
}

// الحذف للإدارة وللجهة (في جهتها)؛ الاسترجاع وتبويب المحذوفات للإدارة فقط.
export async function deleteAction(id, reason) {
  return guard(['tpa', 'entity'], async (u) => ({
    done: await op(u, 'delete', `حذف: ${await nameOf(id)}`, { ids: [id] }, () => softDelete(id, reason, actorName(u), entityScope(u))),
  }));
}

// ---------- عمليات شركة TPA ----------


export async function restoreAction(id) {
  return guard(['tpa'], async (u) => ({ done: await op(u, 'restore', `استرجاع: ${await nameOf(id)}`, { ids: [id] }, () => restoreDeleted(id, actorName(u))) }));
}

export async function returnAction(id, note) {
  return guard(['tpa'], async (u) => ({ done: await op(u, 'return', `إعادة للتعديل: ${await nameOf(id)}`, { ids: [id] }, () => returnForEdit(id, note, actorName(u))) }));
}

export async function previewForwardAction(target) {
  return guard(['tpa'], async (u) => ({ preview: await previewForward(scopedTarget(u, target)) }));
}

export async function forwardAction(target) {
  return guard(['tpa'], async (u) => ({
    batches: await op(u, 'forward', 'ترحيل إلى شركة التأمين', opScope(u, target), () => forward(scopedTarget(u, target), actorName(u))),
  }));
}

// تحويل يدوي من مرحّل إلى مطبوع (TPA فقط) — يُسجَّل في سجل العمليات ويمكن التراجع عنه.
export async function previewMarkPrintedAction(target) {
  return guard(['tpa'], async (u) => ({ counts: await previewMarkPrinted(scopedTarget(u, target)) }));
}

export async function markPrintedAction(target, date) {
  return guard(['tpa'], async (u) => ({
    result: await op(u, 'print', (r) => `تحويل يدوي إلى مطبوع (${r?.printed ?? ''}) بتاريخ ${r?.date ?? ''}`, opScope(u, target),
      () => markPrinted(scopedTarget(u, target), date, actorName(u))),
  }));
}

// «مرحّل»/«مطبوع» ← «تعديل بعد الطباعة»: سحب بطاقة بها خطأ؛ تُصحَّح وتُطبع عندنا ولا تراها المطبعة.
export async function previewMarkReprintAction(target) {
  return guard(['tpa'], async (u) => ({ counts: await previewMarkReprint(scopedTarget(u, target)) }));
}

export async function markReprintAction(target, reason) {
  return guard(['tpa'], async (u) => ({
    result: await op(u, 'reprint', (r) => `تحويل إلى «تعديل بعد الطباعة» (${r?.reprint ?? ''})`, opScope(u, target),
      () => markReprint(scopedTarget(u, target), reason, actorName(u))),
  }));
}

// إعادة جماعية إلى «بانتظار التحقق» (TPA).
export async function previewUnapproveAction(target) {
  return guard(['tpa'], async (u) => ({ counts: await previewUnapprove(scopedTarget(u, target)) }));
}

export async function unapproveAction(target) {
  return guard(['tpa'], async (u) => ({
    result: await op(u, 'approve', (r) => `إعادة إلى بانتظار التحقق (${r?.reverted ?? ''})`, opScope(u, target),
      () => unapprove(scopedTarget(u, target), actorName(u))),
  }));
}

// إيقاف جماعي (TPA) بسبب من القائمة: وفاة / ضمان / مجلس تأديبي. لجهات الأسباب المحددة (الأسمنت).
export async function previewStopBulkAction(target) {
  return guard(['tpa'], async (u) => ({ counts: await previewStopBulk(scopedTarget(u, target)) }));
}

export async function stopBulkAction(target, stopReason) {
  return guard(['tpa'], async (u) => ({
    result: await op(u, 'stop', (r) => `إيقاف جماعي: ${stopReason} (${r?.stopped ?? ''})`, opScope(u, target),
      () => stopBulk(scopedTarget(u, target), stopReason, actorName(u))),
  }));
}

// «تعديل بعد الطباعة» ← «صحيح»: يعود جاهزًا للترحيل إلى المطبعة.
export async function previewMarkReadyAction(target) {
  return guard(['tpa'], async (u) => ({ counts: await previewMarkReady(scopedTarget(u, target)) }));
}

export async function markReadyAction(target) {
  return guard(['tpa'], async (u) => ({
    result: await op(u, 'reprint', (r) => `إعادة إلى جاهز للترحيل (${r?.ready ?? ''})`, opScope(u, target),
      () => markReady(scopedTarget(u, target), actorName(u))),
  }));
}
