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
