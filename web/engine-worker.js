// Runs the checker in a background thread of the browser: the same API code as
// the local server, with onnxruntime-web doing the speech recognition.

import * as ort from 'onnxruntime-web/wasm';
import { createQuran } from '../src/quran.js';
import { createApi } from '../src/api.js';
import { buildRecognizer } from '../src/recognizer.js';

const MODEL_URL = 'https://huggingface.co/muhdur/tilawi-fastconformer-quran/resolve/main/';
const CACHE = 'quran-checker-model-v1';
const FILES = {
  model: 'fastconformer_full_mixed.onnx',
  vocab: 'vocab.json',
  quranCtcTokens: 'quran_ctc_tokens.json',
  quran: 'quran.json',
};
const TOTAL_MB = 104;

ort.env.wasm.wasmPaths = new URL('ort/', self.location.href).href;
// Several cores need an isolated page (see isolate-sw.js).
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2))) : 1;

// Download once, then reuse the copy kept by the browser.
async function fetchCached(name, count) {
  const cache = await caches.open(CACHE).catch(() => null);
  const url = MODEL_URL + name;
  const hit = await cache?.match(url);
  if (hit) {
    const data = await hit.arrayBuffer();
    count(data.byteLength, true);
    return data;
  }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`could not download the speech model (${res.status})`);
  const parts = [];
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    count(value.byteLength, false);
  }
  const blob = new Blob(parts);
  // A full or private-mode store only means downloading again next time.
  await cache?.put(url, new Response(blob)).catch(() => {});
  return blob.arrayBuffer();
}

const data = fetch('data/quran.json').then((r) => r.json()).then(createQuran);
let api = null;
let loading = null;

function load() {
  loading ??= (async () => {
    let bytes = 0;
    let shown = '';
    const count = (n, cached) => {
      bytes += n;
      // The page words these in the chosen language (public/i18n.js).
      const progress = cached ? { key: 'opening' } : { key: 'downloading', done: Math.round(bytes / 1048576), total: TOTAL_MB };
      const text = JSON.stringify(progress);
      if (text === shown) return;
      shown = text;
      self.postMessage({ progress });
    };
    // One at a time, to keep memory use low on phones.
    const files = {};
    for (const [key, name] of Object.entries(FILES)) files[key] = await fetchCached(name, count);
    self.postMessage({ progress: { key: 'starting' } });
    const parse = (buffer) => JSON.parse(new TextDecoder().decode(buffer).replace(/^\uFEFF/, ''));
    const recognizer = await buildRecognizer({
      ort,
      model: new Uint8Array(files.model),
      options: { executionProviders: ['wasm'], graphOptimizationLevel: 'all' },
      vocab: parse(files.vocab),
      quranCtcTokens: parse(files.quranCtcTokens),
      quran: parse(files.quran),
    });
    api = createApi({ quran: await data, recognizer });
    api.warm();
  })().catch((err) => {
    loading = null;
    throw err;
  });
  return loading;
}

function decodePcm(text) {
  if (typeof text !== 'string') return null;
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return bytes.length < 4 || bytes.length % 4 !== 0 ? null : new Float32Array(bytes.buffer);
}

async function handle({ url, method, body }) {
  if (method === 'PREPARE') return load();
  const { pathname, searchParams } = new URL(url, 'http://local');
  let result;
  if (method === 'GET') {
    // The lists and verse text are ready before the model is.
    const early = createApi({ quran: await data, recognizer: null });
    result = await early.get(pathname, searchParams);
  } else {
    await load();
    const parsed = JSON.parse(body);
    result = await api.post(pathname, parsed, decodePcm(parsed.pcm));
  }
  if (result.status !== 200) throw new Error(result.body.error);
  return result.body;
}

// The model runs one clip at a time, so checks wait their turn.
let turn = Promise.resolve();

self.onmessage = ({ data: message }) => {
  const run = () =>
    handle(message).then(
      (body) => self.postMessage({ id: message.id, body }),
      (err) => self.postMessage({ id: message.id, error: err.message }),
    );
  if (message.method === 'POST') turn = turn.then(run);
  else run();
};
