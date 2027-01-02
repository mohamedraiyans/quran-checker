import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RECITERS, DEFAULT_RECITER, verseAudioUrl } from '../src/audio.js';

test('reciters are configured', () => {
  assert.ok(RECITERS.sudais);
  assert.ok(RECITERS.alafasy);
  assert.equal(DEFAULT_RECITER, 'alafasy');
});

test('verse URLs use the 3-digit surah+ayah file name', () => {
  assert.equal(
    verseAudioUrl('sudais', 1, 1),
    'https://everyayah.com/data/Abdurrahmaan_As-Sudais_192kbps/001001.mp3',
  );
  assert.equal(
    verseAudioUrl('alafasy', 112, 4),
    'https://everyayah.com/data/Alafasy_128kbps/112004.mp3',
  );
  assert.equal(
    verseAudioUrl('sudais', 114, 6),
    'https://everyayah.com/data/Abdurrahmaan_As-Sudais_192kbps/114006.mp3',
  );
});

test('bad input throws', () => {
  assert.throws(() => verseAudioUrl('nobody', 1, 1));
  assert.throws(() => verseAudioUrl('sudais', 115, 1));
  assert.throws(() => verseAudioUrl('sudais', 1, 0));
});
