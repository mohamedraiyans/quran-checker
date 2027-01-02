# Quran Checker

A memorization checker for the Quran. You recite, the app listens, marks each word as correct, wrong, unsure, or not reached, and lets you hear the correct verse in a chosen reciter's voice.

It is built for a child memorizing surahs, and later for a wider audience of students (Hafiz). Today it runs as a **web app**, on your own computer or as a [public test site](https://mohamedraiyans.github.io/quran-checker/) (the in-browser version). The same recognizer and data can later power Android and iOS apps.

---

## 1. What you need

- **Node.js 22 or newer** (check with `node --version`). Download from https://nodejs.org if needed.
- **Git** (to clone this repo).
- **Internet** for the first setup (downloads about 110 MB of model files and the npm packages). After that, recognition works offline. Verse audio is streamed from everyayah.com, so it needs internet.
- A **microphone**. Browsers allow microphone access on `localhost`, so the app works without HTTPS on your own computer.

---

## 2. Setup (do this once)

```bash
git clone https://github.com/mohamedraiyans/quran-checker.git
cd quran-checker
npm install              # installs the recognizer and its runtime (a few minutes)
npm run fetch-model      # downloads the speech model from Hugging Face (about 110 MB)
npm test                 # optional: the checks should all pass
npm start                # starts the app
```

Then open **http://localhost:3000** in Chrome, Edge, or Firefox.

If it says `ASR assets not found` or `download failed`, run `npm run fetch-model` again. If port 3000 is busy, start with another port: `PORT=3100 npm start` (Windows PowerShell: `$env:PORT=3100; npm start`), then open http://localhost:3100.

To stop the app, press `Ctrl+C` in the terminal.

---

## 3. How to use the page

1. **Choose the surah** (for example, 112 Al-Ikhlas), or **Any surah: just start reciting**. With Any surah, start anywhere in the Quran: the app listens until your words fit only one place, then follows and corrects you to the end of that surah. It does not correct before that. Openings found in many places (such as إن الذين) need more words, sometimes a whole verse or two.
2. **Set From ayah and To ayah** (not needed with Any surah). Choosing a surah sets To to its last verse, so the whole surah is checked.
3. **Choose the reciter** for the correct recitation (Mishary Alafasy, the default, or Sudais). Tick **Show meaning** to see the meaning under each verse, in English, Tamil or Sinhala (off by default; needs the internet; hidden verses hide it too). The translations are shown unchanged from [QuranEnc.com](https://quranenc.com): Rowwad Translation Center (English, Sinhala) and Omar Sharif (Tamil).

**Theme:** Light green (the default) or Dark, in Settings.

**App language:** the dropdown at the top of Settings puts the whole page in English, Tamil or Sinhala. Surah names show in Arabic for Tamil and Sinhala. To add a language, add its block to `public/i18n.js` and its translation to `public/meaning.js`.
4. **Hints (optional):**
   - Tick **Say the next verse when I pause** so that, each time he goes quiet, the reciter says the next verse aloud and it appears (with **Correct me while I recite** off, it only appears). A verse is recited at most twice.
   - Set **Seconds of silence** (default 5). He can set 5, 20, or anything from 3 to 120.
   - Untick it to switch hints off. The app then only listens.
5. **Correct me while I recite** (ticked by default): soon after a word is wrong or skipped, the app stops listening, plays that verse in the chosen reciter's voice, then waits for the child to repeat it. A near miss (one the app is not sure about) is only marked amber, unless the child swapped in another word from the passage. A word is corrected at most three times, then the child can move on. The first slip is still saved in the history. Untick it to be checked only after Stop.
6. Press **Listen**. The browser asks for microphone permission the first time. Allow it.
7. Recite. Press **Stop** when finished.
8. The result shows:
   - **What the app heard**, and the **score** (correct words out of the total).
   - **Each word coloured:** green = correct, red = wrong (with what was heard), amber = check this, grey = not reached.
   - **Extra words** he said that are not in the verse.
   - **The correct recitation:** play any verse in the chosen reciter's voice.

The app stops listening while it plays the reciter, so the microphone does not hear it as your recitation.

---

## The in-browser version (experimental)

The same app can run with no server: the speech model runs inside the page, so it can be hosted on a static host such as GitHub Pages.

```bash
npm install
npm run build:site   # writes the site into site/
npm run serve:site   # try it at http://localhost:3200
```

The first visit downloads about 104 MB of model files from Hugging Face; the browser keeps them for later visits. It is slower than the local server: on a 2-core i3 laptop one check took about 3 seconds, against about 1 second, so corrections arrive later.

---

**Hear any word:** tap or long-press a coloured word (while reciting, in the result, or in the mistake history) to hear that word, the whole verse from either reciter, and your own attempt. In the mistake history, pressing the **red** word says the wrong word (a reciter's recording if that word occurs in the Quran, otherwise the device's Arabic computer voice), with your own attempt (cut from your recording) as a second button. The **green** word offers the correct audio. Your clips are stored only in that browser, and **Clear** deletes them. For words you got right, your audio is kept only until the page is closed. The single-word recordings come from audio.qurancdn.com; check their terms before publishing the app widely.

### Voice tests

`npm run test:voice` plays recordings of a reciter into Chrome as a fake microphone and checks that the app answers with the right verse, and how fast. It needs Chrome, the downloaded model and internet. Add `SITE=<address>` to test an in-browser build instead.

---

## 4. How it works

```
Browser (public/)                     Your computer (server/)
------------------                    --------------------------------
Microphone ─► record                  
Listen/Stop ─► decode to 16 kHz  ──►  /api/check
Silence detector ─► reveal verse       ├─ speech model (on-device, ONNX)
                                       ├─ find the recited verse
Result page ◄── words, score  ◄──      └─ compare word by word with the Quran text
Verse audio ◄── everyayah.com (reciter's MP3 for each verse)
```

- **Speech recognition:** `@tilawi/quran-asr` (MIT) with the FastConformer model fine-tuned on Quran recitation (CC-BY-4.0). It runs entirely on your computer. The model's authors report about 199/200 correct on clean Alafasy recordings. Phone-microphone recordings from children will score lower.
- **Word judging:** every spoken word is aligned with the expected Quran word. A word the recognizer accepts, but that differs from the expected word, is shown as **amber** ("check this"), not green. This stops mistakes like *يلد* for *يولد* from passing as correct.
- **Quran text:** the Uthmani text with diacritics for all 114 surahs and 6,236 verses (`data/quran.json`).

---

## 5. Project layout

| Path | What it is |
|---|---|
| `server/server.js` | Local web server |
| `src/api.js` | The API, shared by the server and the in-browser version |
| `web/`, `scripts/build-site.mjs` | The in-browser version |
| `public/word.js` | The box for hearing a word |
| `public/index.html`, `app.js`, `style.css` | The web page |
| `public/fonts/` | Amiri Quran font (offline) |
| `src/follow.js`, `public/live.js` | Live correction while reciting |
| `src/locate.js` | With "Any surah", finds the one place in the Quran that fits the words heard |
| `src/asr.js` | Speech recognition and word judging |
| `src/judge-policy.js` | Rule that marks accepted-but-different words as "check this" |
| `src/quran.js`, `src/normalize.js` | Quran text, surahs, juz, navigation, Arabic normalization |
| `src/audio.js` | Reciter list and verse audio addresses |
| `data/quran.json` | Quran dataset (generated) |
| `models/` | Speech model files (downloaded, not in git) |
| `scripts/fetch-model.mjs` | Downloads and checks the model |
| `scripts/build-data.mjs` | Rebuilds `data/quran.json` |
| `test/` | Automated tests (run with `npm test`) |

Settings you can change with environment variables:

- `PORT`: the port the app runs on (default 3000)
- `QURAN_MODEL_DIR`: where the model files are (default `./models`)

---

## 6. Voice test checklist (do this at home)

Work through these in order. Note anything that does not match.

1. **Clean run:** surah 112, verses 1–4, press Listen, recite Al-Ikhlas correctly, press Stop. Expect mostly green, a score close to 100%.
2. **A wrong word:** recite Al-Ikhlas 1 but say *احد* as *صمد*. Expect that word red.
3. **A slipped word:** recite *قل الله احد* (skipping *هو*). Expect *هو* red, as an omission.
4. **The *يلد / يولد* case:** surah 112, verses 3–4. Say *لم يلد ولم يلد* instead of *ولم يولد*. Expect the last word amber or red, not green.
5. **Silence help:** tick it, set 5 seconds. Recite verse 1, then stay silent. After about 5 seconds the reciter should say verse 2. Then repeat it.
6. **Help off:** untick the box. Stay silent. Nothing should happen.
7. **Other reciter:** switch to Sudais, press Stop after a recitation, and check that the correct verse plays in his voice.
8. **Your son's recitation:** the same checks, with him reciting. Note which words come out amber or red when he was actually correct. That tells us how well the app works for children, which is the important number.

Please send back what happened for each step, including any surprises. For example, "step 4 showed green" or "step 8: correct words marked amber."

---

## 7. Troubleshooting

| Problem | What to try |
|---|---|
| The page says "Could not load" | Check that `npm start` is running and you opened `http://localhost:3000` (or your port). |
| "Microphone access was denied" | Click the lock icon in the address bar and allow the microphone, then reload. |
| Nothing is recognized | Recite closer to the microphone, in a quiet room. Check that the browser is using the right microphone. |
| Verse audio does not play | You need internet for verse audio. Check the reciter's audio at https://everyayah.com. |
| `ASR assets not found` | Run `npm run fetch-model`. |
| `download failed` during fetch | Check the internet connection and run `npm run fetch-model` again. |
| Install fails on `onnxruntime-node` | Make sure you have Node 22 or newer, then run `npm install` again. |
| Works on the computer but not on the phone | Phones need a secure (HTTPS) address for the microphone: use the public test site. |

---

## 8. Limits and next steps

- **Speed on the public site.** The model runs in the browser, and answers took about 4 to 14 seconds on a 2-core laptop.
- **Recognition accuracy** has been checked with typed tests and one clean recording. It still needs your own voice and your son's voice (section 6).
- **No accounts or progress history** yet. Planned for the Hafiz version.
- **Reciters:** adding one means one more entry in `src/audio.js`, once you have its audio source and its terms.

---

## 9. Sources and licenses

- **Code:** this project's code is yours to decide on. Check before publishing.
- **Recognizer code:** `@tilawi/quran-asr`, MIT.
- **Speech model:** `muhdur/tilawi-fastconformer-quran` on Hugging Face, CC-BY-4.0, fine-tuned from NVIDIA's `stt_ar_fastconformer_hybrid_large_pcd_v1.0`.
- **Quran text:** `quran-json` 3.1.2, CC-BY-4.0. The Uthmani text comes from The Noble Qur'an Encyclopedia (quranenc.com). The model's text notice refers to Tanzil (CC-BY-3.0). Keep attribution when publishing.
- **Juz boundaries:** the standard Hafs mushaf divisions.
- **Verse audio:** per-verse MP3s from everyayah.com. Check each reciter's terms before publishing the app publicly. For family use, this is normally fine.
- **Font:** Amiri (`@fontsource/amiri`, OFL-1.1).

For publishing the app, get permission or confirm the terms for each audio source first.
