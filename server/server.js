// Local web server for the recitation checker.
// Serves public/ and a small JSON API. Runs on your computer; audio is
// processed locally and never sent to a third party.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadQuranNode } from '../src/quran.js';
import { createRecognizer } from '../src/asr.js';
import { createApi } from '../src/api.js';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT) || 3000;
const MODEL_DIR = process.env.QURAN_MODEL_DIR || join(root, 'models');
const MAX_BODY = 40 * 1024 * 1024;

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

const api = createApi({ quran: await loadQuranNode(), recognizer: await createRecognizer(MODEL_DIR) });
api.warm();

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

// Base64 of little-endian float32 mono 16 kHz samples.
function decodePcm(text) {
  if (typeof text !== 'string') return null;
  const raw = Buffer.from(text, 'base64');
  if (raw.length < 4 || raw.length % 4 !== 0) return null;
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
}

async function handleApi(req, res, url) {
  let result;
  if (req.method === 'GET') result = await api.get(url.pathname, url.searchParams);
  else if (req.method === 'POST') {
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return send(res, 400, { error: 'invalid request' });
    }
    result = await api.post(url.pathname, body, decodePcm(body.pcm));
  } else return send(res, 405, { error: 'method not allowed' });
  return send(res, result.status, result.body);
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
