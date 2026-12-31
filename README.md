# Quran Checker

A recitation checker for memorization. It listens to a recitation, compares it word by word with the Quran text, marks mistakes, and plays the correct verse in a chosen reciter's voice.

Status: computer version (web, runs on your machine). Mobile apps will reuse the same recognizer and data later.

## Run it on your computer

Needs Node.js 22 or newer.

```
npm install
npm run fetch-model      # downloads the ~110 MB model from Hugging Face, once
npm start                # then open http://localhost:3000
```

Press **Listen**, recite, then press **Stop**. The app marks each word and offers the correct verse audio. Audio is processed on your computer and is not uploaded anywhere.

## Layout

- `server/server.js`: local web server and JSON API (`/api/surahs`, `/api/verses`, `/api/check`)
- `public/`: the web page (`index.html`, `app.js`, `style.css`)
- `src/asr.js`: speech recognition and word judging, built on `@tilawi/quran-asr` (MIT)
- `src/quran.js`, `src/normalize.js`: Quran text, juz, and navigation
- `src/audio.js`: reciter audio sources (Sudais, Alafasy)
- `data/quran.json`: generated Quran dataset
- `scripts/fetch-model.mjs`: model download with SHA-256 checks


## Layout

- `data/quran.json`: generated dataset (Uthmani text with diacritics, 77,429 words)
- `scripts/build-data.mjs`: builds the dataset from the `quran-json` package
- `src/quran.js`: read-only API (`get`, `surah`, `juz`, `range`, `next`, `prev`, `matchWords`)
- `src/normalize.js`: Arabic normalization for matching (removes harakat, unifies alef forms)
- `src/audio.js`: reciter sources (Sudais, Alafasy) and per-verse audio URLs
- `test/quran.test.mjs`: checks counts, juz boundaries, navigation, and normalization
- `test/audio.test.mjs`: checks audio URL building

## Usage

```js
import { loadQuranNode } from './src/quran.js';
const quran = await loadQuranNode();
quran.get(112, 1);            // Al-Ikhlas verse 1
quran.range(112, 1, 112, 4);  // all of Al-Ikhlas
quran.matchWords(quran.get(112, 1)).map(w => w.norm); // words for matching
```

In the browser, import `createQuran` from `src/quran.js` and pass it the parsed JSON.

## Rebuilding the data

```
npm pack quran-json@3.1.2        # or download the tarball
node scripts/build-data.mjs <path>/dist/quran.json
npm test
```

## Sources and license

- Text: `quran-json` 3.1.2 (CC-BY-4.0). The Uthmani text comes from The Noble Qur'an Encyclopedia (quranenc.com). Keep the attribution when the text is published.
- Juz boundaries: the standard Hafs mushaf divisions, hardcoded in `scripts/build-data.mjs`.
- Speech model: `muhdur/tilawi-fastconformer-quran` on Hugging Face (CC-BY-4.0), fine-tuned from NVIDIA's `stt_ar_fastconformer_hybrid_large_pcd_v1.0`. Recognition code: `@tilawi/quran-asr` (MIT).
- Audio: per-verse MP3s from everyayah.com (Sudais and Alafasy verified: all 6,236 Sudais verses return 200). Audio is streamed or cached on the device, not stored here. Check each reciter's terms before publishing the app publicly.
