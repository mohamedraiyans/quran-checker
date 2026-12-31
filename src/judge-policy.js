// Safety rule for memorization feedback.
// The package's judge sometimes accepts a word as correct even when the
// child said a different word (e.g. يلد for يولد). For a child's feedback a
// wrong word must not pass as correct, so any accepted substitution is shown
// as "uncertain" and the scores are recalculated.

export function applyStrictSubstitutions(result) {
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
