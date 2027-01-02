// Speech recognition around @tilawi/quran-asr, independent of where it runs:
// the server passes onnxruntime-node, the browser passes onnxruntime-web.

import { createAsrSession, judgeAttempt, detectSpeech } from '@tilawi/quran-asr';
import { applyStrictSubstitutions } from './judge-policy.js';

const BLANK_ID = 1024;
const TAIL = 0.8; // most seconds a word's sound runs past its last letter

// When each word of the transcript was said, from the frames in which the model
// produced its letters. "▁" marks the start of a word.
export function wordTimes({ logprobs, timeSteps, vocabSize, blankId }, vocab, seconds) {
  const frame = seconds / timeSteps;
  const words = [];
  let word = null;
  let previous = -1;
  for (let t = 0; t < timeSteps; t++) {
    const offset = t * vocabSize;
    let id = 0;
    for (let v = 1; v < vocabSize; v++) if (logprobs[offset + v] > logprobs[offset + id]) id = v;
    const repeat = id === previous;
    previous = id;
    if (id === blankId) continue;
    const token = vocab[id] ?? '';
    if (!repeat) {
      if (token.startsWith('▁') || !word) words.push((word = { text: '', start: null, end: 0 }));
      const letters = token.replace(/▁/g, '');
      word.text += letters;
      if (letters && word.start === null) word.start = t * frame;
    }
    if (word) word.end = (t + 1) * frame;
  }
  // A letter is marked where it begins, so a word's sound runs on until the
  // next word starts (but not through a long silence).
  const spoken = words.filter((w) => w.text);
  return spoken.map((w, i) => ({ ...w, end: Math.max(w.end, Math.min(spoken[i + 1]?.start ?? seconds, w.end + TAIL)) }));
}

export async function buildRecognizer({ ort, model, options, vocab, quranCtcTokens, quran }) {
  const onnx = await ort.InferenceSession.create(model, options);
  const audioName = onnx.inputNames.find((n) => /audio|signal|input/i.test(n)) ?? onnx.inputNames[0];
  const lengthName = onnx.inputNames.find((n) => /len/i.test(n)) ?? onnx.inputNames[1];
  const outputName = onnx.outputNames[0];

  const runner = {
    async run(audio) {
      const feeds = {
        [audioName]: new ort.Tensor('float32', audio, [1, audio.length]),
        [lengthName]: new ort.Tensor('int64', BigInt64Array.from([BigInt(audio.length)]), [1]),
      };
      const out = (await onnx.run(feeds))[outputName];
      const dims = out.dims;
      return {
        logprobs: out.data,
        timeSteps: Number(dims[dims.length - 2]),
        vocabSize: Number(dims[dims.length - 1]),
      };
    },
  };

  const session = createAsrSession(runner, { vocab, quranCtcTokens, quran, blankId: BLANK_ID });

  return {
    // pcm: Float32Array, 16 kHz mono. `words` says when each word was said.
    async transcribe(pcm) {
      const { text, championMatch: m, acoustic } = await session.transcribeRaw(pcm);
      return {
        surah: m?.surah ?? 0,
        ayah: m?.ayah ?? 0,
        ayah_end: m?.ayah_end ?? null,
        score: m?.score ?? 0,
        transcript: text,
        words: wordTimes(acoustic, vocab, pcm.length / 16000),
      };
    },
    hasSpeech: (pcm) => detectSpeech(pcm),

    // expectedWords: raw spoken words of the selected verses
    // verseBoundaries: word indices where each verse starts
    judge(expectedWords, heardText, verseBoundaries) {
      const heard = heardText.trim() ? heardText.trim().split(/\s+/) : [];
      return applyStrictSubstitutions(judgeAttempt(expectedWords, heard, { verseBoundaries }));
    },
  };
}
