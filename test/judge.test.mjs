import { test } from 'node:test';
import assert from 'node:assert/strict';
import { judgeAttempt } from '@tilawi/quran-asr';
import { loadQuranNode } from '../src/quran.js';
import { applyStrictSubstitutions, completeToFullRange } from '../src/judge-policy.js';

const quran = await loadQuranNode();
const expected = (s, a) => quran.matchWords(quran.get(s, a)).map((w) => w.text);
const judge = (s, a, heard) =>
  applyStrictSubstitutions(judgeAttempt(expected(s, a), heard.split(/\s+/), {}));
const judgmentOf = (r, i) => r.words.find((w) => w.expectedIndex === i).judgment;

test('correct recitation stays correct', () => {
  const r = judge(112, 1, 'قل هو الله احد');
  assert.equal(r.correct, 4);
  assert.equal(r.overallPercent, 100);
});

test('wrong last word is still an error', () => {
  const r = judge(112, 1, 'قل هو الله صمد');
  assert.equal(judgmentOf(r, 3), 'apparent-error');
});

test('the walam yulad case: يلد said for يولد is not marked correct', () => {
  const r = judge(112, 3, 'لم يلد ولم يلد');
  assert.notEqual(judgmentOf(r, 3), 'correct');
  assert.equal(judgmentOf(r, 3), 'uncertain');
  assert.equal(r.correct, 3);
  assert.equal(r.overallPercent, 75);
});

test('no change when nothing was substituted', () => {
  const raw = judgeAttempt(expected(112, 1), ['قل', 'الله', 'احد'], {});
  assert.deepEqual(applyStrictSubstitutions(raw), raw);
});

test('verses the child did not reach are not_reached, not mistakes', () => {
  const full = expected(112, 1).concat(expected(112, 2), expected(112, 3), expected(112, 4));
  const judged = expected(112, 1);
  const r = completeToFullRange(
    applyStrictSubstitutions(judgeAttempt(judged, ['قل', 'هو', 'الله', 'احد'], {})),
    full,
    judged.length,
  );
  const tail = r.words.filter((w) => w.expectedIndex >= judged.length);
  assert.equal(tail.length, full.length - judged.length);
  assert.ok(tail.every((w) => w.judgment === 'unattempted'));
  assert.equal(r.correct, 4);
  assert.equal(Math.round(r.overallPercent), Math.round((100 * 4) / full.length));
});

test('the script spelling of a long a is not a mistake', () => {
  for (const [surah, ayah, heard] of [
    [67, 1, 'تبارك الذي بيده الملك وهو علي كل شيء قدير'],
    [103, 3, 'الا الذين امنوا وعملوا الصالحات وتواصوا بالحق وتواصوا بالصبر'],
    [67, 2, 'الذي خلق الموت والحياه ليبلوكم ايكم احسن عملا وهو العزيز الغفور'],
  ]) {
    const r = judge(surah, ayah, heard);
    assert.equal(r.correct, expected(surah, ayah).length, heard);
  }
});
