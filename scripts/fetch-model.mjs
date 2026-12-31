// Downloads the Quran ASR model and data files from Hugging Face into models/
// and checks them against the published SHA-256 sums.
// Model: muhdur/tilawi-fastconformer-quran (CC-BY-4.0).

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HF_REPO = 'muhdur/tilawi-fastconformer-quran';
const FILES = ['fastconformer_full_mixed.onnx', 'vocab.json', 'quran_ctc_tokens.json', 'quran.json', 'SHA256SUMS', 'TANZIL-NOTICE.txt'];
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'models');
const force = process.argv.includes('--force');

mkdirSync(OUT, { recursive: true });
for (const name of FILES) {
  const file = join(OUT, name);
  if (existsSync(file) && !force) continue;
  const url = `https://huggingface.co/${HF_REPO}/resolve/main/${name}`;
  process.stdout.write(`downloading ${name} ... `);
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download failed: ${res.status} ${url}`);
  writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  console.log('ok');
}

for (const line of readFileSync(join(OUT, 'SHA256SUMS'), 'utf8').trim().split('\n')) {
  const [expected, name] = line.trim().split(/\s+/);
  const actual = createHash('sha256').update(readFileSync(join(OUT, name))).digest('hex');
  if (actual !== expected) throw new Error(`checksum mismatch for ${name}; rerun with --force`);
}
console.log(`model ready in ${OUT}`);
