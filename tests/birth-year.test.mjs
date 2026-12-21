import test from 'node:test';
import assert from 'node:assert/strict';
import * as D from '../lib/derive.js';
test('year-only edits preserve precise dates when year is unchanged',()=>{
  assert.equal(D.parseBirthYear('1986','1986-07-14'),'1986-07-14');
  assert.equal(D.parseBirthYear('1987','1986-07-14'),'1987');
  assert.equal(D.parseBirthYear('٢٠١٠'),'2010');
  assert.equal(D.parseBirthYear('2010-01-01'),null);
  assert.equal(D.parseBirthYear('01/01/2010'),null);
  assert.equal(D.parseBirthYear('1800'),null);
  assert.equal(D.parseBirthYear('9999'),null);
  assert.equal(D.parseBirthYear(''),'');
});
