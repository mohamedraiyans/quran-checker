// Where in the whole Quran is this? Many openings (ان الذين...) occur in dozens
// of places, so a place is only named when the words heard fit exactly one.

import { spellings, plain } from './judge-policy.js';

const BISMILLAH = 'بسم الله الرحمن الرحيم'.split(' ');
const ISTIADHA = 'اعوذ بالله من الشيطان الرجيم'.split(' ');
const ENOUGH = 0.6; // share of the heard words that must fit

export function buildIndex(quran) {
  const verseOf = []; // word position -> verse
  const positions = new Map(); // spelling -> word positions
  const known = new Map(); // word as written -> its spellings (most words repeat)
  for (const verse of quran.verses) {
    for (const word of quran.matchWords(verse)) {
      const at = verseOf.push(verse) - 1;
      let forms = known.get(word.text);
      if (!forms) known.set(word.text, (forms = new Set(spellings(word.text))));
      for (const s of forms) {
        if (!positions.has(s)) positions.set(s, []);
        positions.get(s).push(at);
      }
    }
  }
  return { verseOf, positions };
}

// The places where most of the words fit, each word in its own position.
function bestPlaces({ verseOf, positions }, words) {
  const votes = new Map(); // position of the first word -> words that fit there
  words.forEach((word, k) => {
    for (const p of positions.get(word) ?? []) {
      const start = p - k;
      if (verseOf[start]?.s === verseOf[p].s) votes.set(start, (votes.get(start) ?? 0) + 1);
    }
  });
  let score = 0;
  let starts = [];
  for (const [start, n] of votes) {
    if (n > score) [score, starts] = [n, [start]];
    else if (n === score) starts.push(start);
  }
  return { score, starts };
}

const opensWith = (words, phrase) => phrase.every((w, i) => words[i] === w);

/**
 * transcript: what was heard so far; final: true at a pause. While the child is
 * still speaking the last word may be half said, so it is left out.
 *
 * Returns { verse, unsure }. `verse` is set when exactly one place fits. When it
 * is not, `unsure` is true if nothing fits well, which means the words were
 * misread, and false if several places fit, so more words are needed.
 */
export function locate(index, transcript, final) {
  let words = transcript.trim().split(/\s+/).filter(Boolean).map(plain);
  if (!final) words = words.slice(0, -1);
  if (opensWith(words, ISTIADHA)) words = words.slice(ISTIADHA.length);
  // The bismillah opens nearly every surah. Only Al-Fatihah goes on from it.
  if (opensWith(words, BISMILLAH)) {
    const all = bestPlaces(index, words);
    if (!(all.score === words.length && all.starts.length === 1 && words.length > 4)) words = words.slice(BISMILLAH.length);
  }
  // Two words can settle it at a pause; half-way through a phrase, three.
  const least = final ? 2 : 3;
  if (words.length < least) return { verse: null, unsure: false };
  const { score, starts } = bestPlaces(index, words);
  if (score < Math.max(least, Math.ceil(words.length * ENOUGH))) return { verse: null, unsure: true };
  return { verse: starts.length === 1 ? index.verseOf[starts[0]] : null, unsure: false };
}
