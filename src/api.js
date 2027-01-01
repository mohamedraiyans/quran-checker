// The app's API, shared by the local server and the in-browser version.
// Each call returns { status, body }.

import { RECITERS, DEFAULT_RECITER, verseAudioUrl } from './audio.js';
import { completeToFullRange } from './judge-policy.js';
import { followRecitation, secondOpinion } from './follow.js';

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

  // Live following of one short stretch of audio.
  async function follow(allVerses, body, pcm) {
    const expected = [];
    const verseStarts = [];
    for (const v of allVerses) {
      verseStarts.push(expected.length);
      for (const w of quran.matchWords(v)) expected.push(w.text);
    }
    const { position, final, ignore } = body;
    if (!Number.isInteger(position) || position < 0 || position > expected.length) return fail(400, 'bad position');
    // On silence the model can invent a word, so skip clips without speech.
    if (!recognizer.hasSpeech(pcm)) return ok({ heard: '', position, accepted: [], unsure: [], mistake: null });

    const read = async (audio) => {
      const heard = (await recognizer.transcribe(audio)).transcript ?? '';
      const step = followRecitation({ expected, verseStarts, position, heard, final: final === true, ignore: Array.isArray(ignore) ? ignore : [] });
      return { heard, ...step };
    };
    let step = await read(pcm);
    // The model can misread a correct word, so ask it again with the clip
    // shifted by some silence before the reciter is allowed to interrupt.
    // On a slow device (quick) that second reading is left out for skipped
    // words, which are rarely a misreading, so the reciter starts sooner.
    if (step.mistake && !(body.quick === true && step.mistake.operation === 'omission')) {
      const padded = new Float32Array(pcm.length + 16000);
      padded.set(pcm, 8000);
      step = secondOpinion(step, await read(padded));
    }
    return ok(step);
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
    return ok({ heard: asr.transcript ?? '', identified, expectedWords, judgment });
  }

  return {
    async get(path, params) {
      if (path === '/api/surahs') return ok(quran.surahs);
      if (path === '/api/reciters') {
        return ok({ default: DEFAULT_RECITER, reciters: Object.values(RECITERS).map((r) => ({ id: r.id, name: r.name })) });
      }
      if (path === '/api/verses') return verses(params);
      return fail(404, 'not found');
    },

    // pcm: Float32Array, 16 kHz mono, already decoded by the caller.
    async post(path, body, pcm) {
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
