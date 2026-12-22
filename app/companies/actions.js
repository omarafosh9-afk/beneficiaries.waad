'use server';

import { requireUser, actorName } from '../../lib/auth.js';
import { createEntity, renameEntity, deleteEntity, listEntities } from '../../lib/entities.js';
import { previewImport, applyImport } from '../../lib/beneficiary-import.js';
import { withOperation } from '../../lib/operations.js';
import { getDb } from '../../lib/db.js';

// إدارة الجهات والاستيراد لـ TPA فقط.
async function guard(fn) {
  try {
    const me = await requireUser(['tpa']);
    return { ok: true, ...(await fn(me)), entities: await listEntities() };
  } catch (e) {
    return { ok: false, error: e.message || 'حدث خطأ غير متوقع.' };
  }
}

async function fileBytes(formData) {
  const f = formData.get('file');
  if (!f || typeof f === 'string' || !f.size) throw new Error('اختر ملف Excel.');
  return Buffer.from(await f.arrayBuffer());
}

export async function createEntityAction(input) {
  return guard(async () => ({ created: await createEntity(input) }));
}

export async function renameEntityAction(id, name, companyNumber, prefix) {
  return guard(async () => ({ renamed: await renameEntity(id, name, companyNumber, prefix) }));
}

export async function setCardsVisibleAction(id, visible) {
  return guard(async () => {
    if (typeof visible !== 'boolean') throw new Error('إعداد ظهور البطاقة غير صحيح.');
    const db=await getDb();
    const result=await db.run('UPDATE entities SET cards_visible=? WHERE id=?',[visible?1:0,Number(id)]);
    if(!result.changes)throw new Error('الجهة غير موجودة.');
    return {};
  });
}

export async function deleteEntityAction(id) {
  return guard(async () => deleteEntity(id));
}

export async function previewImportAction(formData) {
  return guard(async () => ({ preview: await previewImport(formData.get('entityId'), await fileBytes(formData)) }));
}

export async function applyImportAction(formData) {
  return guard(async (me) => {
    const bytes = await fileBytes(formData);
    const name = formData.get('file')?.name || '';
    const result = await withOperation(
      {
        kind: 'import', entityId: Number(formData.get('entityId')), actor: actorName(me),
        title: (r) => `استيراد ملف «${name}»: ${r.added ? `أُضيف ${r.added} (الدفعة ${r.batch})` : ''}${r.added && r.updated ? '، ' : ''}${r.updated ? `أُكملت بيانات ${r.updated}` : ''}`,
      },
      () => applyImport(formData.get('entityId'), bytes, actorName(me))
    );
    return { result };
  });
}

// حذف جهة بالكامل أو صورها كلها: بكلمة مرور حساب TPA واسم الجهة.
export async function purgeSummaryAction(entityId) {
  return guard(async () => ({ summary: await (await import('../../lib/entity-purge.js')).purgeSummary(entityId) }));
}

export async function deleteEntityPhotosAction(input) {
  return guard(async (me) => ({ done: await (await import('../../lib/entity-purge.js')).deleteEntityPhotos(input, me, actorName(me)) }));
}

export async function purgeEntityAction(input) {
  return guard(async (me) => ({ done: await (await import('../../lib/entity-purge.js')).purgeEntity(input, me) }));
}
