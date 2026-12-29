import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as XLSX from 'xlsx';

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
const { getDb } = await import('../lib/db.js');
await getDb();
const I = await import('../lib/beneficiary-import.js');

const file = (rows) => { const s = XLSX.utils.aoa_to_sheet(rows), b = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(b, s, 'S'); return XLSX.write(b, { type: 'buffer', bookType: 'xlsx' }); };

test('merged job-number cell: spouse above the employee still joins the same family', async () => {
  // الخلية المدموجة للرقم الوظيفي تحمل قيمتها في أول صف (الزوج) ويبقى صف الموظف فارغًا.
  const buf = file([
    ['الاسم', 'الرقم الوظيفي', 'صلة القرابة'],
    ['مرعي صالح', '3514', 'زوج'],
    ['نهاء اشعيب', '', 'موظف'],
    ['مفتاح المبروك', '3062', 'موظف'],
    ['مفتاح يونس', '2716', 'زوج'],
    ['فيروز فرج', '', 'موظف'],
  ]);
  const p = await I.previewImport(1, buf);
  assert.equal(p.errorCount, 0, JSON.stringify(p.errors));
  assert.equal(p.count, 5);
  assert.equal(p.families, 3);
});
