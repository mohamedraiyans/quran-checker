// Local web server for the recitation checker.
// Serves public/ and a small JSON API. Runs on your computer; audio is
// processed locally and never sent to a third party.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuranNode } from '../src/quran.js';
import { RECITERS, DEFAULT_RECITER, verseAudioUrl } from '../src/audio.js';
import { createRecognizer } from '../src/asr.js';
import { detectSpeech } from '@tilawi/quran-asr';
import { followRecitation, secondOpinion } from '../src/follow.js';
import { completeToFullRange } from '../src/judge-policy.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const MODEL_DIR = process.env.QURAN_MODEL_DIR || join(root, 'models');
const MAX_BODY = 40 * 1024 * 1024;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const quran = await loadQuranNode();
const recognizer = await createRecognizer(MODEL_DIR);

const send = (res, status, body, type = 'application/json') => {
  res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' });
  if (Buffer.isBuffer(body) || typeof body === 'string') return res.end(body);
  res.end(JSON.stringify(body));
};

const readBody = (req) =>
  new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('body too large'));
        req.destroy();
      } else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });

const validRange = (surah, from, to) => {
  if (!Number.isInteger(surah) || surah < 1 || surah > 114) return 'bad surah';
  const info = quran.surahs.find((s) => s.number === surah);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > info.ayahCount) return 'bad ayah range';
  return null;
};

async function handleApi(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/surahs') {
    return send(res, 200, quran.surahs);
  }
  if (req.method === 'GET' && url.pathname === '/api/reciters') {
    return send(res, 200, { default: DEFAULT_RECITER, reciters: Object.values(RECITERS).map((r) => ({ id: r.id, name: r.name })) });
  }
  if (req.method === 'GET' && url.pathname === '/api/verses') {
    const surah = Number(url.searchParams.get('surah'));
    const from = Number(url.searchParams.get('from'));
    const to = Number(url.searchParams.get('to'));
    const reciter = url.searchParams.get('reciter') || DEFAULT_RECITER;
    const err = validRange(surah, from, to);
    if (err) return send(res, 400, { error: err });
    if (!RECITERS[reciter]) return send(res, 400, { error: 'unknown reciter' });
    const verses = quran.range(surah, from, surah, to).map((v) => ({
      ayah: v.a,
      text: v.text,
      words: quran.matchWords(v).map((w) => w.text),
      audio: verseAudioUrl(reciter, v.s, v.a),
    }));
    return send(res, 200, { surah, from, to, verses });
  }
  const live = url.pathname === '/api/follow';
  if (req.method === 'POST' && (live || url.pathname === '/api/check')) {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { error: 'invalid request' });
    }
    const { surah, from, to } = body;
    const err = validRange(surah, from, to);
    if (err) return send(res, 400, { error: err });
    if (typeof body.pcm !== 'string') return send(res, 400, { error: 'missing audio' });

    // Base64 of little-endian float32 mono 16 kHz samples.
    const raw = Buffer.from(body.pcm, 'base64');
    if (raw.length < 4 || raw.length % 4 !== 0) return send(res, 400, { error: 'bad audio' });
    const pcm = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));

    const allVerses = quran.range(surah, from, surah, to);
    if (live) {
      const expected = [];
      const verseStarts = [];
      for (const v of allVerses) {
        verseStarts.push(expected.length);
        for (const w of quran.matchWords(v)) expected.push(w.text);
      }
      const { position, final, ignore } = body;
      if (!Number.isInteger(position) || position < 0 || position > expected.length) return send(res, 400, { error: 'bad position' });
      // On silence the model can invent a word, so skip clips without speech.
      const read = async (audio) => {
        const heard = (await recognizer.transcribe(audio)).transcript ?? '';
        const step = followRecitation({ expected, verseStarts, position, heard, final: final === true, ignore: Array.isArray(ignore) ? ignore : [] });
        return { heard, ...step };
      };
      if (!detectSpeech(pcm)) return send(res, 200, { heard: '', position, accepted: [], unsure: [], mistake: null });
      let step = await read(pcm);
      // The model can misread a correct word, so ask it again with the clip
      // shifted by some silence before the reciter is allowed to interrupt.
      if (step.mistake) {
        const padded = new Float32Array(pcm.length + 16000);
        padded.set(pcm, 8000);
        step = secondOpinion(step, await read(padded));
      }
      return send(res, 200, step);
    }
    const asr = await recognizer.transcribe(pcm);
    const identified = asr.surah > 0 ? { surah: asr.surah, ayah: asr.ayah, ayah_end: asr.ayah_end, score: asr.score } : null;

    // Judge only up to the last verse the child recited (as identified). Later
    // verses are shown as not reached, not as mistakes. If nothing was
    // identified, or it is a different surah, judge the whole range.
    let verses = allVerses;
    if (identified && identified.surah === surah) {
      const end = Math.min(to, Math.max(identified.ayah_end ?? identified.ayah, from));
      verses = allVerses.filter((v) => v.a <= end);
    }

    const expectedWords = [];
    for (const v of allVerses) for (const w of quran.matchWords(v)) expectedWords.push(w.text);
    const judgedWords = [];
    const verseBoundaries = new Set();
    for (const v of verses) {
      verseBoundaries.add(judgedWords.length);
      for (const w of quran.matchWords(v)) judgedWords.push(w.text);
    }

    const judged = recognizer.judge(judgedWords, asr.transcript ?? '', verseBoundaries);
    const judgment = completeToFullRange(judged, expectedWords, judgedWords.length);
    return send(res, 200, {
      heard: asr.transcript ?? '',
      identified,
      expectedWords,
      judgment,
    });
  }
  return send(res, 404, { error: 'not found' });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    if (req.method !== 'GET') return send(res, 405, { error: 'method not allowed' });
    const name = url.pathname === '/' ? 'index.html' : url.pathname.slice(1);
    if (name.includes('..')) return send(res, 400, 'bad path', 'text/plain');
    const data = await readFile(join(root, 'public', name));
    return send(res, 200, data, TYPES[extname(name)] || 'application/octet-stream');
  } catch (e) {
    if (e.code === 'ENOENT') return send(res, 404, 'not found', 'text/plain');
    console.error(e);
    return send(res, 500, { error: 'server error' });
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Quran checker running at http://localhost:${PORT}`);
});
