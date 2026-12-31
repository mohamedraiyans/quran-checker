// Speech recognition wrapper around @tilawi/quran-asr (MIT).
// The model is an on-device ONNX CTC model (CC-BY-4.0). It transcribes the
// user's recitation; canonical Quran text is only used to compare against.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ort from 'onnxruntime-node';
import { createAsrSession, judgeAttempt } from '@tilawi/quran-asr';
import { applyStrictSubstitutions } from './judge-policy.js';

const BLANK_ID = 1024;

export async function createRecognizer(modelDir) {
  const modelPath = join(modelDir, 'fastconformer_full_mixed.onnx');
  const onnx = await ort.InferenceSession.create(modelPath, { graphOptimizationLevel: 'all' });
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

  const read = (name) => JSON.parse(readFileSync(join(modelDir, name), 'utf8').replace(/^\uFEFF/, ''));
  const session = createAsrSession(runner, {
    vocab: read('vocab.json'),
    quranCtcTokens: read('quran_ctc_tokens.json'),
    quran: read('quran.json'),
    blankId: BLANK_ID,
  });

  return {
    // pcm: Float32Array, 16 kHz mono
    transcribe: (pcm) => session.transcribe(pcm),

    // expectedWords: raw spoken words of the selected verses
    // verseBoundaries: word indices where each verse starts
    judge(expectedWords, heardText, verseBoundaries) {
      const heard = heardText.trim() ? heardText.trim().split(/\s+/) : [];
      return applyStrictSubstitutions(judgeAttempt(expectedWords, heard, { verseBoundaries }));
    },
  };
}
