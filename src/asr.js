// The recognizer for the local server: onnxruntime-node and files on disk.
// The model is an on-device ONNX CTC model (CC-BY-4.0). It transcribes the
// user's recitation; canonical Quran text is only used to compare against.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import ort from 'onnxruntime-node';
import { buildRecognizer } from './recognizer.js';

export async function createRecognizer(modelDir) {
  const read = (name) => JSON.parse(readFileSync(join(modelDir, name), 'utf8').replace(/^\uFEFF/, ''));
  return buildRecognizer({
    ort,
    model: join(modelDir, 'fastconformer_full_mixed.onnx'),
    options: { graphOptimizationLevel: 'all' },
    vocab: read('vocab.json'),
    quranCtcTokens: read('quran_ctc_tokens.json'),
    quran: read('quran.json'),
  });
}
