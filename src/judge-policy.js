import { normalizeArabicForJudge } from '@tilawi/quran-asr';

// Safety rules for memorization feedback.
// The package's judge sometimes accepts a word as correct even when the
// child said a different word (e.g. يلد for يولد). For a child's feedback a
// wrong word must not pass as correct, so any accepted substitution is shown
// as "uncertain" and the scores are recalculated.

// The Quran's script writes many long "a" sounds as a small mark (تَبَٰرَكَ,
// ٱلۡحَيَوٰةَ) which the recognizer spells out (تبارك, الحياه). Both ways of
// writing the word are the same word.
const DAGGER = '\u0670';
export function spellings(word) {
  return [word, word.replace(new RegExp(`\u0648${DAGGER}`, 'g'), '\u0627'), word.replace(new RegExp(DAGGER, 'g'), '\u0627')].map(
    (w) => plain(w.replace(/\u0627\u0627+/g, '\u0627')),
  );
}
// The script writes a long hamza as two letters (ءَامَنُوا) where the recognizer writes one.
export const plain = (word) => normalizeArabicForJudge(word).replace(/\u0621\u0627/g, '\u0627');
export const sameWord = (expected, observed) => spellings(expected).includes(plain(observed));

// A substitution that is only a difference of spelling counts as correct.
function acceptSpellings(result) {
  let fixed = 0;
  let uncertain = 0;
  const words = result.words.map((w) => {
    if (w.operation !== 'substitution' || !sameWord(w.expected, w.observed)) return w;
    if (w.judgment === 'uncertain') uncertain++;
    if (w.judgment !== 'correct') fixed++;
    return { ...w, operation: 'match', judgment: 'correct' };
  });
  if (!words.some((w, i) => w !== result.words[i])) return result;
  const errors = result.apparentErrors - (fixed - uncertain);
  const correct = result.correct + fixed;
  const expectedCount = result.words.filter((w) => w.expectedIndex != null).length;
  return {
    ...result,
    words,
    correct,
    apparentErrors: errors,
    uncertain: result.uncertain - uncertain,
    overallPercent: (100 * correct) / (expectedCount + result.insertions),
    scorePercent: result.scorePercent == null ? null : (100 * correct) / (correct + errors + result.insertions),
  };
}

export function applyStrictSubstitutions(input) {
  const result = acceptSpellings(input);
  let demoted = 0;
  const words = result.words.map((w) => {
    if (w.operation === 'substitution' && w.judgment === 'correct') {
      demoted++;
      return { ...w, judgment: 'uncertain' };
    }
    return w;
  });
  if (demoted === 0) return result;

  const correct = result.correct - demoted;
  const uncertain = result.uncertain + demoted;
  const expectedCount = result.words.filter((w) => w.expectedIndex != null).length;
  const overallPercent = (100 * correct) / (expectedCount + result.insertions);
  const scorePercent =
    result.scorePercent == null
      ? null
      : (100 * correct) / (correct + result.apparentErrors + result.insertions);

  return { ...result, words, correct, uncertain, overallPercent, scorePercent };
}

// The judge only sees the words the child could have reached. Words after
// that are added here as "unattempted" (grey, not counted as mistakes), and
// the overall score is recalculated against the full range.
export function completeToFullRange(result, expectedWords, judgedCount) {
  if (judgedCount >= expectedWords.length) return result;
  const extra = [];
  for (let i = judgedCount; i < expectedWords.length; i++) {
    extra.push({ expectedIndex: i, recognizedIndex: null, expected: expectedWords[i], operation: 'unattempted', judgment: 'unattempted' });
  }
  const total = expectedWords.length + result.insertions;
  return {
    ...result,
    words: [...result.words, ...extra],
    overallPercent: total > 0 ? (100 * result.correct) / total : null,
  };
}
