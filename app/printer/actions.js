'use server';

import { requireUser, actorName } from '../../lib/auth.js';
import { startImport, jobStatus, previewImport, discardUpload } from '../../lib/photo-import.js';
import { assertPrinterEntity } from '../../lib/printer-access.js';

// TPA يستورد الصور لكل الجهات. المطبعة تضيف الصور لجهاتها المخوّلة فقط، وبلا استبدال لصور موجودة.
async function guard(fn) {
  try {
    const user = await requireUser(['tpa', 'printer']);
    return { ok: true, ...(await fn(user)) };
  } catch (e) {
    return { ok: false, error: e.message || 'حدث خطأ غير متوقع.' };
  }
}

export async function previewImportAction(input) {
  return guard(async (u) => {
    await assertPrinterEntity(u, input?.entityId);
    return { preview: await previewImport(input) };
  });
}

export async function discardUploadAction(uploadId) {
  return guard(async () => {
    discardUpload(uploadId);
    return {};
  });
}

export async function startImportAction(input) {
  return guard(async (u) => {
    await assertPrinterEntity(u, input?.entityId);
    const safe = u.role === 'printer' ? { ...input, replace: false } : input;
    return { jobId: await startImport(safe, actorName(u)) };
  });
}

export async function importStatusAction(jobId) {
  return guard(async () => ({ job: jobStatus(jobId) }));
}
