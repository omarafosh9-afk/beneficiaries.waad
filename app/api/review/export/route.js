import { NextResponse } from 'next/server';
import { requireUser } from '../../../../lib/auth.js';
import { exportRows, ENTITY_CODES } from '../../../../lib/beneficiaries.js';
import { filtersFrom } from '../../../../lib/review-filters.js';
import { readPhoto } from '../../../../lib/photos.js';
import { canViewCards } from '../../../../lib/cards.js';
import { createReviewExport, sliceRows } from '../../../../lib/review-export.js';
import {assertPrinterBatch} from '../../../../lib/printer-access.js';

export async function GET(request) {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const user = await requireUser(['tpa', 'entity', 'printer']);
    const { searchParams } = new URL(request.url);
    const format = searchParams.get('format') || 'xlsx';
    const filters=filtersFrom(searchParams,user);
    if(user.role==='printer'&&!filters.printBatch)throw Object.assign(new Error('اختر دفعة الطباعة المطلوب تصديرها.'),{status:400});
    if(user.role==='printer')await assertPrinterBatch(user,filters.printBatch);
    const all = await exportRows(filters);
    const part = Number(searchParams.get('part')) || 0;
    const rows = sliceRows(all, part);
    const result = await createReviewExport(rows, {
      format, user, cards: searchParams.get('cards') === '1',
      includePreviousSequence:searchParams.get('previous')==='1',
      photoDir: searchParams.has('photoDir') ? searchParams.get('photoDir') : undefined,
    }, { readPhoto, entityCodes: ENTITY_CODES, canViewCards });
    if(filters.sequenceTrial)result.filename=format==='xlsx'?'jalyana-trial-40.xlsx':format==='photos'?'jalyana-trial-40-photos.zip':'jalyana-trial-40-bundle.zip';
    else if(filters.printBatch)result.filename=`print-batch-${filters.printBatch}${part?`-part${part}`:''}${format==='photos'?'-photos':format==='bundle'?'-bundle':''}.${format==='xlsx'?'xlsx':'zip'}`;
    return new NextResponse(result.buffer, { headers: {
      ...headers, 'Content-Type': result.contentType,
      'Content-Disposition': `attachment; filename="${result.filename}"`,
      'X-Export-Scope':filters.sequenceTrial||'all',
      'X-Export-Rows':String(rows.length),
      'X-Export-Total':String(all.length),
    } });
  } catch (error) {
    return NextResponse.json({ error: error.status ? error.message : 'تعذر إنشاء التصدير. حاول تقليل عدد الصفوف أو أعد المحاولة.' }, { status: error.status || 500, headers });
  }
}
