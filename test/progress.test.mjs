import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeSurahStatus, bandFor } from '../public/progress.js';

const surahs = [
  { number: 1, transliteration: 'Al-Fatihah', name: 'الفاتحة', ayahCount: 7, type: 'meccan' },
  { number: 112, transliteration: 'Al-Ikhlas', name: 'الإخلاص', ayahCount: 4, type: 'meccan' },
  { number: 114, transliteration: 'An-Nas', name: 'الناس', ayahCount: 6, type: 'meccan' },
];
const DAY = 24 * 60 * 60 * 1000;
const now = Date.parse('2026-12-31T12:00:00Z');
const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
const check = (surah, from, to, score, daysAgo) => ({ surah, from, to, score, at: at(daysAgo) });
const find = (rows, n) => rows.find((r) => r.number === n);

test('never checked is not memorized', () => {
  const rows = computeSurahStatus([], surahs, now);
  assert.ok(rows.every((r) => r.status === 'not_memorized' && r.band === null));
});

test('a whole-surah check at 90% or more is learned, with an age band', () => {
  const rows = computeSurahStatus([check(112, 1, 4, 95, 2)], surahs, now);
  const r = find(rows, 112);
  assert.equal(r.status, 'learned');
  assert.equal(r.band, 'recent');
  assert.equal(r.ageDays, 2);
});

test('a partial check does not make a surah learned', () => {
  const rows = computeSurahStatus([check(112, 1, 2, 100, 0)], surahs, now);
  assert.equal(find(rows, 112).status, 'needs_revision');
});

test('a whole-surah check below 90% needs revision', () => {
  const rows = computeSurahStatus([check(112, 1, 4, 75, 0)], surahs, now);
  assert.equal(find(rows, 112).status, 'needs_revision');
  assert.equal(find(rows, 112).band, null);
});

test('the latest whole-surah check decides', () => {
  const sessions = [check(112, 1, 4, 95, 10), check(112, 1, 4, 60, 1)];
  assert.equal(find(computeSurahStatus(sessions, surahs, now), 112).status, 'needs_revision');
});

test('age bands', () => {
  assert.equal(bandFor(0).id, 'recent');
  assert.equal(bandFor(3).id, 'recent');
  assert.equal(bandFor(4).id, 'due');
  assert.equal(bandFor(7).id, 'due');
  assert.equal(bandFor(8).id, 'aging');
  assert.equal(bandFor(14).id, 'aging');
  assert.equal(bandFor(15).id, 'overdue');
});

test('other surahs are not affected by one surah\'s checks', () => {
  const rows = computeSurahStatus([check(1, 1, 7, 100, 1)], surahs, now);
  assert.equal(find(rows, 1).status, 'learned');
  assert.equal(find(rows, 112).status, 'not_memorized');
});
