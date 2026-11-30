'use server';

import { requireUser, actorName } from '../../lib/auth.js';
import { listOperations, operationDetails, undoOperation } from '../../lib/operations.js';

// سجل العمليات والتراجع لإدارة TPA فقط.
async function guard(fn) {
  try {
    const me = await requireUser(['tpa']);
    return { ok: true, ...(await fn(me)) };
  } catch (e) {
    return { ok: false, error: e.message || 'حدث خطأ غير متوقع.' };
  }
}

export async function listOperationsAction(filter) {
  return guard(async () => ({ list: await listOperations(filter) }));
}

export async function operationDetailsAction(id) {
  return guard(async () => ({ items: await operationDetails(id) }));
}

export async function undoOperationAction(id, filter) {
  return guard(async (me) => ({ result: await undoOperation(id, actorName(me)), list: await listOperations(filter) }));
}
