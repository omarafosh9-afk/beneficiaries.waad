import { NextResponse } from 'next/server';
import { requireUser } from '../../../lib/auth.js';
import { filtersFrom } from '../../../lib/review-filters.js';
import { listBeneficiaries, intakeBatches, listBatches } from '../../../lib/beneficiaries.js';
import { canViewCards, redactCards } from '../../../lib/cards.js';
import { getDb } from '../../../lib/db.js';
import { trialInfo } from '../../../lib/sequence-trial.js';

export async function GET(request) {
  let user;
  try {
    user = await requireUser(['tpa', 'entity']);
  } catch (e) {
    return NextResponse.json({ error: e.message }, { status: e.status || 403 });
  }
  try {
  const { searchParams } = new URL(request.url);
  const f = filtersFrom(searchParams, user);
  const data = await listBeneficiaries(f);
  data.canViewCards = await canViewCards(user, f.entityId);
  const trial=user.role==='tpa'?await trialInfo(await getDb()):null;
  data.sequenceTrialAvailable=trial;
  data.sequenceTrial=f.sequenceTrial?trial:null;
  data.hasPreviousSequence=!!(await (await getDb()).get('SELECT 1 FROM beneficiaries WHERE deleted=0 AND previous_seq_saved=1'+(f.entityId?' AND entity_id=?':'')+' LIMIT 1',f.entityId?[Number(f.entityId)]:[]));
  data.intakeBatches = f.entityId ? await intakeBatches(f.entityId) : [];
  if (user.role === 'tpa') data.printBatches = await listBatches();
  return NextResponse.json(data.canViewCards ? data : redactCards(data), {headers:{'Cache-Control':'no-store'}});
  } catch(e) { return NextResponse.json({error:e.message},{status:e.status||500}); }
}
