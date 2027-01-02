import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadQuranNode } from '../src/quran.js';
import { buildIndex, locate } from '../src/locate.js';

const index = buildIndex(await loadQuranNode());
const place = (text, final = true) => {
  const { verse, unsure } = locate(index, text, final);
  return verse ? `${verse.s}:${verse.a}` : unsure ? 'unsure' : 'wait';
};

test('an opening found in many places waits for more words', () => {
  assert.equal(place('ان الذين'), 'wait');
  assert.equal(place('ان الذين كفروا'), 'wait');
  assert.equal(place('ان الذين امنوا وعملوا الصالحات'), 'wait');
  assert.equal(place('الله لا اله الا هو'), 'wait');
  assert.equal(place('الله لا اله الا هو الحي القيوم لا تاخذه'), '2:255');
});

test('words found in one place are enough', () => {
  assert.equal(place('قل هو الله احد'), '112:1');
  assert.equal(place('ولم يولد'), '112:3');
  assert.equal(place('ان الذين كفروا سواء عليهم'), '2:6');
});

test('while still speaking, the last word is left out', () => {
  assert.equal(place('الذي ي', false), 'wait');
  assert.equal(place('من شر الوسواس الخ', false), '114:4');
});

test('one misread word does not hide the place', () => {
  assert.equal(place('من شر الوسواس الخس'), '114:4');
});

test('the bismillah alone could be many surahs', () => {
  assert.equal(place('بسم الله الرحمن الرحيم'), 'wait');
  assert.equal(place('بسم الله الرحمن الرحيم قل هو الله احد'), '112:1');
  assert.equal(place('بسم الله الرحمن الرحيم الحمد لله رب العالمين'), '1:1');
});
