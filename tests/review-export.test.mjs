import test from 'node:test';
import assert from 'node:assert/strict';
import * as XLSX from 'xlsx';
const mod = await import('../lib/review-export.js').catch(() => ({}));
const row = { id: 1, entityId: 1, entity: 'شركة', seq: 57, name: 'مستفيد', dob: '1980-03-02', card: 'NEW57', photoUrl: '/photos/Cement/secret.img' };
const webp = Buffer.from('524946460400000057454250', 'hex');
const deps = { readPhoto: async () => webp, entityCodes: { 1: 'Cement', 2: 'Jalyana' }, canViewCards: async () => true };
function zipEntries(buf) {
  const entries = []; let pos = 0;
  while (buf.readUInt32LE(pos) === 0x04034b50) {
    const size = buf.readUInt32LE(pos + 18), len = buf.readUInt16LE(pos + 26), extra = buf.readUInt16LE(pos + 28);
    const name = buf.subarray(pos + 30, pos + 30 + len).toString(); const start = pos + 30 + len + extra;
    entries.push({ name, data: buf.subarray(start, start + size) }); pos = start + size;
  }
  return entries;
}
test('bundle shares image names with spreadsheet and omits cards by default', async () => {
  assert.equal(typeof mod.createReviewExport, 'function');
  const result = await mod.createReviewExport([row], { format: 'bundle', user: { role: 'tpa' } }, deps);
  const files = zipEntries(result.buffer);
  assert.deepEqual(files.map(f => f.name), ['photos/57.webp', 'beneficiaries.xlsx', 'missing-photos.csv', 'photo-index.csv']);
  const sheet = XLSX.read(files[1].data).Sheets['المستفيدون'];
  const data = XLSX.utils.sheet_to_json(sheet);
  assert.equal(data[0]['المواليد'], '1980');
  assert.equal(data[0]['اسم ملف الصورة'], '57.webp');
  assert.equal(data[0]['مسار الصورة'], 'photos/57.webp');
  assert.equal(data[0]['رقم البطاقة'], undefined);
  assert.equal(result.buffer.includes(Buffer.from('secret.img')), false);
});
test('Windows printer paths remain external references while ZIP paths are relative', async () => {
  const result = await mod.createReviewExport([row], { format: 'bundle', photoDir: 'D:\\Print Photos', cards: true, user: { role: 'printer' } }, deps);
  const files = zipEntries(result.buffer);
  const data = XLSX.utils.sheet_to_json(XLSX.read(files[1].data).Sheets['المستفيدون']);
  assert.equal(data[0]['مسار الصورة'], 'D:\\Print Photos\\57.webp');
  assert.equal(data[0]['رقم البطاقة'], 'NEW57');
  assert.equal(files[0].name, 'photos/57.webp');
});
test('cross-entity equal sequence uses folders and missing images get no fake paths', async () => {
  const rows = [row, { ...row, id: 2, entityId: 2, photoUrl: '/photos/Jalyana/secret.img' }, { ...row, id: 3, seq: 58, photoUrl: null }];
  const result = await mod.createReviewExport(rows, { format: 'bundle', user: {} }, deps);
  const files = zipEntries(result.buffer);
  assert.deepEqual(files.slice(0,2).map(f => f.name), ['photos/Cement/57.webp', 'photos/Jalyana/57.webp']);
  const data = XLSX.utils.sheet_to_json(XLSX.read(files[2].data).Sheets['المستفيدون']);
  assert.equal(data[2]['مسار الصورة'], '');
  assert.match(files[3].data.toString(), /58/);
});
test('rejects unauthorized cards, duplicate or absent sequence and unsafe printer paths', async () => {
  await assert.rejects(mod.createReviewExport([row], { format: 'xlsx', cards: true, user: {} }, { ...deps, canViewCards: async () => false }), e => e.status === 403);
  for (const rows of [[row, row], [{ ...row, seq: null }]]) await assert.rejects(mod.createReviewExport(rows, { format: 'photos', user: {} }, deps), /التسلسل/);
  for (const photoDir of ['C:\\bad|dir', '../photos', 'photos/../../x', 'C:relative', 'photos/CON']) await assert.rejects(mod.createReviewExport([row], { format: 'xlsx', photoDir, user: {} }, deps), /مجلد/);
});
test('missing or unrecognized image is reported without source filenames', async () => {
  const result = await mod.createReviewExport([row], { format: 'photos', user: {} }, { ...deps, readPhoto: async () => Buffer.from('bad') });
  const files = zipEntries(result.buffer);
  assert.deepEqual(files.map(f => f.name), ['missing-photos.csv', 'photo-index.csv']);
  assert.match(files[0].data.toString(), /57/);
  assert.equal(files[0].data.toString().includes('secret'), false);
});

test('real image signatures determine extensions and ZIP preserves filtered row order', async () => {
  const rows = [{ ...row, seq: 90, photoFile: 'first.img' }, { ...row, seq: 2, photoFile: 'second.img' }];
  const result = await mod.createReviewExport(rows, { format: 'photos', user: {} }, { ...deps, readPhoto: async (code, file) => file === 'first.img' ? Buffer.from('89504e470d0a1a0a', 'hex') : Buffer.from('ffd8ff', 'hex') });
  assert.deepEqual(zipEntries(result.buffer).slice(0, 2).map(f => f.name), ['photos/90.png', 'photos/2.jpg']);
});
test('absent image bytes and encoded traversal never produce a fake file', async () => {
  const result = await mod.createReviewExport([row, { ...row, seq: 58, photoUrl: '/photos/Cement/..%2Fprivate.img' }], { format: 'bundle', user: {} }, { ...deps, readPhoto: async () => null });
  const files = zipEntries(result.buffer);
  assert.equal(files[0].name, 'beneficiaries.xlsx');
  const rows = XLSX.utils.sheet_to_json(XLSX.read(files[0].data).Sheets['المستفيدون']);
  assert.deepEqual(rows.map(r => r['مسار الصورة']), ['', '']);
  assert.match(files[1].data.toString(), /57/);
  assert.match(files[1].data.toString(), /58/);
});
test('workbook-only export permits missing sequence without inventing an image reference', async () => {
  const result = await mod.createReviewExport([{ ...row, seq: null }], { format: 'xlsx', user: {} }, deps);
  const rows = XLSX.utils.sheet_to_json(XLSX.read(result.buffer).Sheets['المستفيدون']);
  assert.equal(rows[0]['اسم ملف الصورة'], '');
  assert.equal(rows[0]['مسار الصورة'], '');
});

test('photos-only card option includes numbers in the index while keeping sequence filenames',async()=>{
  const result=await mod.createReviewExport([row],{format:'photos',cards:true,user:{role:'tpa'}},deps);
  const files=zipEntries(result.buffer);
  assert.equal(files[0].name,'photos/57.webp');
  const index=files.find(f=>f.name==='photo-index.csv').data.toString();
  assert.match(index,/رقم البطاقة/);
  assert.match(index,/NEW57/);
  const without=await mod.createReviewExport([row],{format:'photos',cards:false,user:{role:'tpa'}},deps);
  assert.equal(without.buffer.includes(Buffer.from('NEW57')),false);
});
test('previous sequence checkbox controls workbook and photo index without changing image names',async()=>{
  const record={...row,previousSeq:1234};
  for(const includePreviousSequence of [true,false,undefined]){
    const result=await mod.createReviewExport([record],{format:'bundle',user:{role:'tpa'},includePreviousSequence},deps);
    const files=zipEntries(result.buffer);
    assert.equal(files[0].name,'photos/57.webp');
    const data=XLSX.utils.sheet_to_json(XLSX.read(files.find(f=>f.name==='beneficiaries.xlsx').data).Sheets['المستفيدون']);
    assert.equal(data[0]['التسلسل السابق'],includePreviousSequence?1234:undefined);
    const index=files.find(f=>f.name==='photo-index.csv').data.toString();
    assert.equal(index.includes('التسلسل السابق'),includePreviousSequence===true);
    assert.equal(index.includes('1234'),includePreviousSequence===true);
  }
});
test('large batches export in parts of 1000 rows in the same order',async()=>{
  const {sliceRows}=await import('../lib/review-export.js');
  const rows=Array.from({length:2500},(_,i)=>({id:i+1}));
  assert.equal(sliceRows(rows,0).length,2500);
  assert.deepEqual([sliceRows(rows,1).length,sliceRows(rows,2).length,sliceRows(rows,3).length],[1000,1000,500]);
  assert.equal(sliceRows(rows,3)[0].id,2001);
  assert.throws(()=>sliceRows(rows,4),/غير موجود/);
  assert.throws(()=>sliceRows(rows,-1),/غير صالح/);
});
