import { test } from 'node:test';
import assert from 'node:assert/strict';
import { followRecitation, secondOpinion, findStart } from '../src/follow.js';
import { wordTimes } from '../src/recognizer.js';
import { loadQuranNode } from '../src/quran.js';

const quran = await loadQuranNode();
const expected = [];
const verseStarts = [];
for (const v of quran.range(112, 1, 112, 4)) {
  verseStarts.push(expected.length);
  for (const w of quran.matchWords(v)) expected.push(w.text);
}
const follow = (position, heard, final = true) => followRecitation({ expected, verseStarts, position, heard, final });

test('a correct verse moves the position on', () => {
  const r = follow(0, 'قل هو الله احد');
  assert.equal(r.position, 4);
  assert.equal(r.mistake, null);
});

test('bismillah before the first verse is ignored', () => {
  const r = follow(0, 'بسم الله الرحمن الرحيم قل هو الله احد');
  assert.equal(r.position, 4);
  assert.equal(r.mistake, null);
});

test('a wrong word is reported as soon as the next word is heard', () => {
  const r = follow(0, 'قل هو الرحمن احد', false);
  assert.equal(r.mistake.index, 2);
});

test('the last word is not judged while the child is still speaking', () => {
  assert.equal(follow(0, 'قل هو الله ص', false).mistake, null);
  assert.equal(follow(0, 'قل هو الله صمد', true).mistake.index, 3);
});

test('يلد said for يولد is corrected', () => {
  assert.equal(follow(6, 'لم يلد ولم يلد').mistake.index, 9);
});

test('a skipped verse is reported at its first word', () => {
  const r = follow(4, 'لم يلد ولم يولد');
  assert.equal(r.mistake.index, 4);
});

test('going back to repeat the verse is not a mistake', () => {
  const r = follow(2, 'قل هو الله احد');
  assert.equal(r.mistake, null);
  assert.equal(r.position, 4);
});

test('silence or noise changes nothing', () => {
  assert.deepEqual(follow(4, ''), { position: 4, accepted: [], unsure: [], mistake: null });
  assert.equal(follow(4, 'لا').mistake, null);
});

test('a mistake only counts if the second reading agrees', () => {
  const bad = follow(0, 'قل هو الرحمن احد');
  const good = follow(0, 'قل هو الله احد');
  assert.equal(secondOpinion(bad, good).mistake, null);
  assert.equal(secondOpinion(bad, bad).mistake.index, 2);
});

test('a stretched vowel is not a mistake', () => {
  assert.equal(follow(10, 'ولم يكن له كفواوا احد').mistake, null);
  assert.equal(follow(10, 'ولم يكن لهه كفوا احد').mistake, null);
  const r = follow(0, 'قل هوو الله احد');
  assert.equal(r.mistake, null);
  assert.equal(r.position, 4);
});

test('a near miss waits for the pause', () => {
  assert.equal(follow(6, 'لم يلد ولم يلد ولم', false).mistake, null);
  assert.equal(follow(6, 'لم يلد ولم يلد', true).mistake.index, 9);
});

test('after verses 1 and 2, a wrong recitation is corrected at verse 3', () => {
  const ignore = [0, 1, 2, 3, 4, 5];
  for (const [position, heard] of [
    [0, 'ق هو الله احد الله الصمد قل اعوذ برب الناس'],
    [6, 'قل هو الله احد'],
    [6, 'قل اعوذ برب الناس'],
  ]) {
    const r = followRecitation({ expected, verseStarts, position, heard, final: true, ignore });
    assert.equal(r.mistake?.index, 6, heard);
  }
});

test('a near miss on verse 1 does not hide that verse 2 was skipped', () => {
  const r = follow(0, 'قل هو الله واحد لم يلد ولم يولد');
  assert.equal(r.mistake.index, 4);
  assert.deepEqual(r.unsure, [{ index: 3, observed: 'واحد', at: 3 }]);
});

test('finds where a child began when no verse was chosen', () => {
  assert.equal(findStart(expected, verseStarts, 'قل هو الله احد'), 0);
  assert.equal(findStart(expected, verseStarts, 'يلد ولم يولد'), 7);
  // a wrong first word still counts as the start, so it can be corrected
  assert.equal(findStart(expected, verseStarts, 'لن يلد ولم يولد'), 6);
});

test('a last word is not matched to a look-alike in the next verse', () => {
  const words = [];
  const starts = [];
  for (const v of quran.range(114, 5, 114, 6)) {
    starts.push(words.length);
    for (const w of quran.matchWords(v)) words.push(w.text);
  }
  const r = followRecitation({ expected: words, verseStarts: starts, position: 0, heard: 'الذي يوسوس في صدور الناس', final: true });
  assert.equal(r.mistake, null);
  assert.equal(r.position, 5);
});

test('a heard word keeps its place, so its audio can be cut out', () => {
  assert.equal(follow(0, 'بسم الله الرحمن الرحيم قل هو الرحمن احد').mistake.at, 6);
});

test('word times follow the frames the letters came from', () => {
  const vocab = { 0: '▁ab', 1: 'c', 2: '▁d' };
  const frames = [3, 0, 0, 1, 3, 2, 2, 3]; // 3 is the blank
  const logprobs = new Float32Array(frames.length * 4).fill(-9);
  frames.forEach((id, t) => (logprobs[t * 4 + id] = 0));
  const words = wordTimes({ logprobs, timeSteps: frames.length, vocabSize: 4, blankId: 3 }, vocab, 8);
  assert.deepEqual(words, [{ text: 'abc', start: 1, end: 4.8 }, { text: 'd', start: 5, end: 7.8 }]);
});
