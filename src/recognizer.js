// Speech recognition around @tilawi/quran-asr, independent of where it runs:
// the server passes onnxruntime-node, the browser passes onnxruntime-web.

import { createAsrSession, judgeAttempt, detectSpeech } from '@tilawi/quran-asr';
import { applyStrictSubstitutions } from './judge-policy.js';

const BLANK_ID = 1024;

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
    // pcm: Float32Array, 16 kHz mono
    transcribe: (pcm) => session.transcribe(pcm),
    hasSpeech: (pcm) => detectSpeech(pcm),

    // expectedWords: raw spoken words of the selected verses
    // verseBoundaries: word indices where each verse starts
    judge(expectedWords, heardText, verseBoundaries) {
      const heard = heardText.trim() ? heardText.trim().split(/\s+/) : [];
      return applyStrictSubstitutions(judgeAttempt(expectedWords, heard, { verseBoundaries }));
    },
  };
}
