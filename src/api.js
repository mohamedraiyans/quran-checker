// The app's API, shared by the local server and the in-browser version.
// Each call returns { status, body }.

import { normalizeArabicForJudge } from '@tilawi/quran-asr';
import { RECITERS, DEFAULT_RECITER, verseAudioUrl } from './audio.js';
import { buildIndex, locate } from './locate.js';
import { completeToFullRange } from './judge-policy.js';
import { followRecitation, secondOpinion, findStart } from './follow.js';

export function createApi({ quran, recognizer }) {
  const ok = (body) => ({ status: 200, body });
  const fail = (status, error) => ({ status, body: { error } });

  const validRange = (surah, from, to) => {
    if (!Number.isInteger(surah) || surah < 1 || surah > 114) return 'bad surah';
    const info = quran.surahs.find((s) => s.number === surah);
    if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > info.ayahCount) return 'bad ayah range';
    return null;
  };

  function verses(params) {
    const surah = Number(params.get('surah'));
    const from = Number(params.get('from'));
    const to = Number(params.get('to'));
    const reciter = params.get('reciter') || DEFAULT_RECITER;
    const err = validRange(surah, from, to);
    if (err) return fail(400, err);
    if (!RECITERS[reciter]) return fail(400, 'unknown reciter');
    const list = quran.range(surah, from, surah, to).map((v) => ({
      ayah: v.a,
      text: v.text,
      words: quran.matchWords(v).map((w) => w.text),
      audio: verseAudioUrl(reciter, v.s, v.a),
    }));
    return ok({ surah, from, to, verses: list });
  }

  // Where in the audio (seconds) a heard word is, so it can be played back.
  function addSpan(target, times, at, lead = 0) {
    const t = at == null ? null : times[at];
    if (t) target.span = [Math.max(0, t.start - lead), Math.max(0, t.end - lead)];
  }

  // Live following of one short stretch of audio.
  async function follow(allVerses, body, pcm) {
    const expected = [];
    const verseStarts = [];
    for (const v of allVerses) {
      verseStarts.push(expected.length);
      for (const w of quran.matchWords(v)) expected.push(w.text);
    }
    const { final, ignore } = body;
    let { position } = body;
    if (!Number.isInteger(position) || position < 0 || position > expected.length) return fail(400, 'bad position');
    // On silence the model can invent a word, so skip clips without speech.
    if (!recognizer.hasSpeech(pcm)) return ok({ heard: '', position, accepted: [], unsure: [], mistake: null });

    // `lead` is the silence added before the clip, to take off the word times.
    const read = async (audio, lead = 0) => {
      const result = await recognizer.transcribe(audio);
      const heard = result.transcript ?? '';
      let starts = verseStarts;
      // The first words after "any surah" may begin in the middle of a verse.
      if (body.anywhere === true) {
        position = findStart(expected, verseStarts, heard);
        starts = [position, ...verseStarts.filter((s) => s > position)];
      }
      const step = followRecitation({ expected, verseStarts: starts, position, heard, final: final === true, ignore: Array.isArray(ignore) ? ignore : [] });
      for (const w of [step.mistake, ...step.unsure]) if (w) addSpan(w, result.words, w.at, lead);
      return { heard, ...step };
    };
    let step = await read(pcm);
    // The model can misread a correct word, so ask it again with the clip
    // shifted by a little silence before the reciter is allowed to interrupt.
    // Only a little: after more silence it reads far worse (see live.js).
    // On a slow device (quick) that second reading is left out for skipped
    // words, which are rarely a misreading, so the reciter starts sooner.
    if (step.mistake && !(body.quick === true && step.mistake.operation === 'omission')) {
      const padded = new Float32Array(pcm.length + 3200);
      padded.set(pcm, 1600);
      step = secondOpinion(step, await read(padded, 0.1));
    }
    return ok(step);
  }

  // Each verse as one line of normalized words, built on first use.
  let verseLines = null;
  const lines = () =>
    (verseLines ??= quran.verses.map((v) => ` ${quran.matchWords(v).map((w) => normalizeArabicForJudge(w.text)).join(' ')} `));

  // Where a reciter says this word, if it is a word of the Quran at all.
  function where(params) {
    const wanted = normalizeArabicForJudge(params.get('text') || '');
    // The text writes a long hamza as two letters (ءا) where speech has one.
    const forms = [` ${wanted} `, ` ${wanted.replace(/^\u0627/, '\u0621\u0627')} `];
    const i = wanted ? lines().findIndex((line) => forms.some((f) => line.includes(f))) : -1;
    if (i < 0) return ok({ surah: 0 });
    const words = lines()[i].trim().split(' ');
    const at = words.findIndex((w) => forms.includes(` ${w} `));
    const v = quran.verses[i];
    return ok({ surah: v.s, ayah: v.a, word: at + 1, count: words.length });
  }


  // Which verse of the whole Quran is being recited? surah is 0 until the words
  // heard fit only one place.
  let wordIndex = null;
  const indexed = () => (wordIndex ??= buildIndex(quran));

  async function find(pcm, final) {
    const none = { surah: 0, ayah: 0, heard: '' };
    if (!recognizer.hasSpeech(pcm)) return ok(none);
    const { surah, ayah, transcript = '' } = await recognizer.transcribe(pcm);
    const { verse, unsure } = locate(indexed(), transcript, final);
    let at = verse && { surah: verse.s, ayah: verse.a };
    // A longer stretch the text search cannot place was misread in places, so
    // take the recognizer's own guess.
    if (!at && unsure && surah && transcript.trim().split(/\s+/).length >= 6) at = { surah, ayah };
    if (!at) return ok({ ...none, heard: transcript });
    return ok({ ...at, ayahCount: quran.surahs.find((s) => s.number === at.surah).ayahCount });
  }

  // One check of a whole recording, after Stop.
  async function check(allVerses, { surah, from, to }, pcm) {
    const asr = await recognizer.transcribe(pcm);
    const identified = asr.surah > 0 ? { surah: asr.surah, ayah: asr.ayah, ayah_end: asr.ayah_end, score: asr.score } : null;

    // Judge only up to the last verse the child recited (as identified). Later
    // verses are shown as not reached, not as mistakes. If nothing was
    // identified, or it is a different surah, judge the whole range.
    let reached = allVerses;
    if (identified && identified.surah === surah) {
      const end = Math.min(to, Math.max(identified.ayah_end ?? identified.ayah, from));
      reached = allVerses.filter((v) => v.a <= end);
    }

    const expectedWords = [];
    for (const v of allVerses) for (const w of quran.matchWords(v)) expectedWords.push(w.text);
    const judgedWords = [];
    const verseBoundaries = new Set();
    for (const v of reached) {
      verseBoundaries.add(judgedWords.length);
      for (const w of quran.matchWords(v)) judgedWords.push(w.text);
    }

    const judged = recognizer.judge(judgedWords, asr.transcript ?? '', verseBoundaries);
    const judgment = completeToFullRange(judged, expectedWords, judgedWords.length);
    for (const w of judgment.words) if (w.judgment !== 'correct') addSpan(w, asr.words, w.recognizedIndex);
    return ok({ heard: asr.transcript ?? '', identified, expectedWords, judgment });
  }

  return {
    // Build the search index ahead of the first recitation.
    warm: indexed,

    async get(path, params) {
      if (path === '/api/surahs') return ok(quran.surahs);
      if (path === '/api/reciters') {
        return ok({ default: DEFAULT_RECITER, reciters: Object.values(RECITERS).map((r) => ({ id: r.id, name: r.name })) });
      }
      if (path === '/api/verses') return verses(params);
      if (path === '/api/where') return where(params);
      return fail(404, 'not found');
    },

    // pcm: Float32Array, 16 kHz mono, already decoded by the caller.
    async post(path, body, pcm) {
      if (path === '/api/find') return pcm ? find(pcm, body.final === true) : fail(400, 'missing audio');
      if (path !== '/api/check' && path !== '/api/follow') return fail(404, 'not found');
      const { surah, from, to } = body;
      const err = validRange(surah, from, to);
      if (err) return fail(400, err);
      if (!pcm) return fail(400, 'missing audio');
      const allVerses = quran.range(surah, from, surah, to);
      return path === '/api/follow' ? follow(allVerses, body, pcm) : check(allVerses, body, pcm);
    },
  };
}
