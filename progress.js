// Surah status from saved checks. Pure functions, shared by the page and tests.
//
// A surah is "learned" when its most recent whole-surah check scored at least
// LEARNED_SCORE. It "needs revision" if it was checked but is not learned yet,
// and "not memorized" if it was never checked. Learned surahs also get an age
// band from the date of that check, so revision can be planned.

export const LEARNED_SCORE = 90;
export const BANDS = [
  { max: 3, id: 'recent', label: 'Recent' },
  { max: 7, id: 'due', label: 'Due' },
  { max: 14, id: 'aging', label: 'Aging' },
  { max: Infinity, id: 'overdue', label: 'Overdue' },
];

const DAY = 24 * 60 * 60 * 1000;

export function bandFor(ageDays) {
  return BANDS.find((b) => ageDays <= b.max);
}

export function computeSurahStatus(sessions, surahs, now = Date.now()) {
  return surahs.map((s) => {
    const mine = sessions
      .filter((x) => x.surah === s.number)
      .sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
    const fullChecks = mine.filter((x) => x.from === 1 && x.to === s.ayahCount && x.score != null);
    const lastFull = fullChecks[0] || null;
    const last = mine[0] || null;

    let status = 'not_memorized';
    if (mine.length > 0) status = lastFull && lastFull.score >= LEARNED_SCORE ? 'learned' : 'needs_revision';

    let band = null;
    let ageDays = null;
    if (status === 'learned') {
      ageDays = Math.max(0, Math.floor((now - Date.parse(lastFull.at)) / DAY));
      band = bandFor(ageDays).id;
    }

    return {
      number: s.number,
      name: s.transliteration,
      arabicName: s.name,
      ayahCount: s.ayahCount,
      type: s.type,
      status,
      band,
      ageDays,
      attempts: mine.length,
      lastAt: last ? last.at : null,
      lastScore: last ? last.score : null,
    };
  });
}
