// Live following: decide, from one short stretch of recitation, how far the
// child got and whether a word needs correcting now. Pure logic, no audio.

import { judgeAttempt, normalizeArabicForJudge } from '@tilawi/quran-asr';
import { applyStrictSubstitutions } from './judge-policy.js';

const BISMILLAH = ['بسم', 'الله', 'الرحمن', 'الرحيم'];
const ISTIADHA = ['اعوذ', 'بالله', 'من', 'الشيطان', 'الرجيم'];
const LOOKAHEAD = 3; // expected words beyond what was heard, so a skip is seen

// Stretched sounds are often transcribed as doubled letters: هوو for هو.
const unstretched = (word) => normalizeArabicForJudge(word).replace(/([اوي]{1,2})\1+/g, '$1').replace(/(.)\1+/g, '$1');

// Drop an opening phrase the child may say before the verses.
function stripOpening(heard, phrase, expected) {
  const norm = heard.map(normalizeArabicForJudge);
  if (normalizeArabicForJudge(expected[0] ?? '') === phrase[0]) return heard;
  return phrase.every((w, i) => norm[i] === w) ? heard.slice(phrase.length) : heard;
}

// The child may carry on from `position`, or go back and repeat from the start
// of the current or previous verse. Pick the start that fits best.
function alignFromBestStart(expected, verseStarts, position, heard) {
  const earlier = verseStarts.filter((s) => s <= position).slice(-2);
  const candidates = [...new Set([position, ...earlier.reverse()])];
  let best = null;
  for (const start of candidates) {
    // Try shorter windows first: with words to spare, a last word can be matched
    // to a look-alike further on (الناس to والناس), inventing a skipped word.
    const longest = Math.min(expected.length, position + heard.length + LOOKAHEAD);
    for (let end = Math.max(start + 1, Math.min(longest, position + heard.length - 1)); end <= longest; end++) {
      const boundaries = new Set(verseStarts.filter((s) => s >= start && s < end).map((s) => s - start));
      const result = applyStrictSubstitutions(judgeAttempt(expected.slice(start, end), heard, { verseBoundaries: boundaries }));
      const fit = result.correct - result.insertions - result.apparentErrors;
      // On a tie, prefer the reading that leaves fewer words unexplained.
      if (!best || fit > best.fit || (fit === best.fit && result.insertions < best.result.insertions)) best = { start, result, fit };
    }
  }
  return best;
}

/**
 * For a child who started without choosing a verse, possibly in the middle of
 * one: the word they began at. Found from the first two words in a row that
 * match, counting back over anything heard before them.
 */
export function findStart(expected, verseStarts, heard) {
  const words = heard.trim() ? heard.trim().split(/\s+/) : [];
  const window = expected.slice(0, words.length + 80);
  const boundaries = new Set(verseStarts.filter((s) => s < window.length));
  const aligned = judgeAttempt(window, words, { verseBoundaries: boundaries }).words;
  const matched = aligned.filter((w) => w.operation === 'match');
  const first = matched.find((w, i) => matched[i + 1]?.expectedIndex === w.expectedIndex + 1) ?? matched[0];
  return first ? Math.max(0, first.expectedIndex - first.recognizedIndex) : 0;
}

/**
 * expected: all words of the selected range; verseStarts: index of each verse's
 * first word; position: next word the child should say; heard: transcript of the
 * current stretch; final: true when the child has paused.
 *
 * Returns { position, accepted: [indices passed], unsure: [{ index, observed }],
 * mistake }. `unsure` words are near misses: marked, but not interrupted for.
 * While the child is still speaking (final = false) the last heard word may be
 * only half said, so it is never judged.
 */
export function followRecitation({ expected, verseStarts, position, heard, final, ignore = [] }) {
  const unchanged = { position, accepted: [], unsure: [], mistake: null };
  let words = heard.trim() ? heard.trim().split(/\s+/) : [];
  if (position === 0) {
    words = stripOpening(words, ISTIADHA, expected);
    words = stripOpening(words, BISMILLAH, expected);
  }
  if (words.length === 0 || position >= expected.length) return unchanged;
  const dropped = heard.trim().split(/\s+/).length - words.length; // opening words

  const { start, result } = alignFromBestStart(expected, verseStarts, position, words);
  const trusted = final ? words.length : words.length - 1;
  const inTrusted = (w) => w.recognizedIndex != null && w.recognizedIndex < trusted;

  // A tiny scrap with nothing matching is more likely noise than a mistake.
  if (result.correct === 0 && words.join('').length < 3) return unchanged;

  const accepted = [];
  const unsure = [];
  const passageWords = new Set(expected.map(unstretched));
  let next = position;
  for (let k = 0; k < result.words.length; k++) {
    const w = result.words[k];
    if (w.expectedIndex == null || w.operation === 'unattempted') continue;
    const index = start + w.expectedIndex;

    // A skipped word only counts once a later word has been clearly heard.
    const confirmed = w.operation === 'omission' ? result.words.slice(k + 1).some(inTrusted) : inTrusted(w);
    if (!confirmed) break;

    // `ignore` holds words already said correctly (a later reading of the same
    // audio may mishear them) and words corrected too often to repeat again.
    const stretched = w.operation === 'substitution' && unstretched(w.observed) === unstretched(expected[index]);
    let wrong = w.judgment !== 'correct' && !stretched && !ignore.includes(index);
    // A near miss is often the model mishearing, so it only interrupts when the
    // child said another word of the passage instead (يلد for يولد).
    if (wrong && w.judgment === 'uncertain' && !passageWords.has(unstretched(w.observed))) {
      unsure.push({ index, observed: w.observed, at: dropped + w.recognizedIndex });
      wrong = false;
    }
    if (wrong) {
      // A swapped word waits for the pause, when the transcript is more reliable.
      if (!final && w.judgment === 'uncertain') break;
      const mistake = { index, expected: expected[index], observed: w.observed ?? '', operation: w.operation, judgment: w.judgment };
      if (w.recognizedIndex != null) mistake.at = dropped + w.recognizedIndex;
      return { position: Math.max(next, index), accepted, unsure, mistake };
    }
    accepted.push(index);
    next = Math.max(next, index + 1);
  }
  return { position: next, accepted, unsure, mistake: null };
}

/**
 * A word is only corrected when both readings of the same audio find a mistake.
 * Otherwise, or if they disagree on where, the more forgiving reading wins.
 */
export function secondOpinion(first, second) {
  if (!second.mistake) return second;
  return second.mistake.index > first.mistake.index ? second : first;
}
