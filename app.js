// Recording, silence hints, sending audio to the local server, and showing results.

import { computeSurahStatus, BANDS } from './progress.js';
import { startLive } from './live.js';
import { json, prepare } from './api.js';
import { createWordBox } from './word.js';
import { loadMeaning, meaningOf, meaningCredit } from './meaning.js';
import { cutWord, saveClip, loadClip, deleteClip, clearClips } from './clips.js';

const $ = (id) => document.getElementById(id);
const els = {
  surah: $('surah'), from: $('from'), to: $('to'), reciter: $('reciter'), hint: $('hint'), hintOn: $('hintOn'),
  verse: $('verse'), listen: $('listen'), listenLabel: $('listen-label'), status: $('status'),
  result: $('result'), heard: $('heard'), score: $('score'),
  words: $('words'), extra: $('extra'), corrections: $('corrections'),
  historyList: $('history-list'), historyFilter: $('history-filter'), clearHistory: $('clear-history'),
  liveOn: $('liveOn'), meaningOn: $('meaningOn'), meaningCredit: $('meaning-credit'), correction: $('correction'), liveWords: $('live-words'),
};

const HISTORY_KEY = 'quranChecker.sessions.v1';
const MEANING_KEY = 'quranChecker.meaning';

const STATUS_LABEL = {
  learned: 'Learned',
  needs_revision: 'Needs revision',
  not_memorized: 'Not memorized',
};
const BAND_LABEL = Object.fromEntries(BANDS.map((b) => [b.id, b.label]));
let surahFilter = 'all';
let surahSearch = '';
const MAX_SESSIONS = 200;

const SILENCE_LEVEL = 0.015; // RMS level below which the room counts as silent
const TICK_MS = 200;

let surahs = [];
let verses = [];
let recorder = null;
let chunks = [];
let session = null; // live-listening state while Listen is on

const ANY = 0; // the surah choice that finds the verse by listening
const anySurah = () => Number(els.surah.value) === ANY;

// ---- Tap or long-press a word to hear it ----

const clips = new Map(); // "surah:ayah:word" -> the attempt, kept for this visit only

const openWordBox = createWordBox({
  json,
  onOpen: () => live?.hold(true),
  onClose: () => live?.hold(false),
});

// Attributes that make a word open the box.
function wordAttrs({ surah, ayah, word, expected, heard }) {
  const data = { surah, ayah, word: word || '', expected, heard: heard || '' };
  return 'tabindex="0" role="button" data-tap ' + Object.entries(data).map(([k, v]) => `data-${k}="${escapeHtml(String(v))}"`).join(' ');
}

// Verse and word number (from 1) of the i-th word of the loaded verses.
function placeOfWord(i) {
  let left = i;
  for (const v of verses) {
    if (left < v.words.length) return { surah: Number(els.surah.value), ayah: v.ayah, word: left + 1 };
    left -= v.words.length;
  }
  return null;
}

async function tapped(e) {
  const el = e.target.closest('[data-tap]');
  if (!el) return;
  e.preventDefault(); // a long press must not open the browser's own menu
  const { surah, ayah, word, expected, heard } = el.dataset;
  const { clip: saved, own } = el.dataset;
  const clip = saved ? await loadClip(saved) : clips.get(`${surah}:${ayah}:${word}`);
  openWordBox({ surah: Number(surah), ayah: Number(ayah), word: Number(word), expected, heard, clip, playWrong: own === '1' });
}
document.addEventListener('click', tapped);
document.addEventListener('contextmenu', tapped);
document.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && tapped(e));

async function init() {
  surahs = await json('/api/surahs');
  els.surah.innerHTML = `<option value="${ANY}">Any surah: just start reciting</option>` + surahs.map((s) => `<option value="${s.number}">${s.number}. ${s.transliteration}</option>`).join('');
  const r = await json('/api/reciters');
  els.reciter.innerHTML = r.reciters.map((x) => `<option value="${x.id}">${x.name}</option>`).join('');
  els.reciter.value = r.default;
  els.surah.value = ANY;
  els.meaningOn.checked = localStorage.getItem(MEANING_KEY) === '1'; // off unless ticked before
  els.meaningOn.addEventListener('change', () => {
    localStorage.setItem(MEANING_KEY, els.meaningOn.checked ? '1' : '0');
    if (verses.length) renderVerses(shownCount);
    else els.meaningCredit.hidden = true;
  });
  els.surah.addEventListener('change', () => {
    const info = surahs.find((s) => s.number === Number(els.surah.value));
    els.from.value = 1;
    els.to.value = info ? info.ayahCount : 1;
    loadVerses();
  });
  for (const el of [els.from, els.to, els.reciter]) el.addEventListener('change', loadVerses);
  await loadVerses();
  renderSurahList();

  // The in-browser version downloads the speech model before it can listen.
  els.listen.disabled = true;
  await prepare((message) => (els.status.textContent = message));
  els.listen.disabled = false;
  els.status.textContent = '';
}

// ---- Surah list with status ----

function renderSurahList() {
  if (!surahs.length) return;
  const rows = computeSurahStatus(loadSessions(), surahs);
  const counts = { learned: 0, needs_revision: 0, not_memorized: 0 };
  rows.forEach((r) => counts[r.status]++);
  document.getElementById('surah-summary').textContent =
    `${counts.learned} learned · ${counts.needs_revision} need revision · ${counts.not_memorized} not memorized`;

  const q = surahSearch.trim().toLowerCase();
  const shown = rows.filter((r) => {
    if (surahFilter !== 'all' && r.status !== surahFilter) return false;
    if (!q) return true;
    return String(r.number) === q || r.name.toLowerCase().includes(q) || r.arabicName.includes(q);
  });

  const selected = Number(els.surah.value);
  const list = document.getElementById('surah-rows');
  if (shown.length === 0) {
    list.innerHTML = '<li class="surah-empty">No surahs match.</li>';
    return;
  }
  list.innerHTML = shown
    .map((r) => {
      const dot = r.status === 'learned' ? `d-${r.band}` : `d-${r.status}`;
      const statusText = r.status === 'learned' ? `Learned · ${BAND_LABEL[r.band]}` : STATUS_LABEL[r.status];
      const last = r.lastAt ? `last ${new Date(r.lastAt).toLocaleDateString()} · ${r.lastScore == null ? '' : Math.round(r.lastScore) + '%'}` : 'not checked yet';
      return `<li><button type="button" class="surah-row${r.number === selected ? ' selected' : ''}" data-surah="${r.number}">
        <span class="num">${r.number}</span>
        <span>
          <span class="title">${escapeHtml(r.name)}</span>
          <span class="arabic"> ${escapeHtml(r.arabicName)}</span>
          <span class="meta" style="display:block">${r.ayahCount} verses · ${last}</span>
        </span>
        <span class="status"><span class="d ${dot}" aria-hidden="true"></span>${statusText}</span>
      </button></li>`;
    })
    .join('');
}

function openSurah(number) {
  els.surah.value = number;
  els.from.value = 1;
  els.to.value = surahs.find((s) => s.number === number).ayahCount;
  loadVerses();
  els.surah.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function clampRange() {
  const info = surahs.find((s) => s.number === Number(els.surah.value));
  els.from.max = info.ayahCount;
  els.to.max = info.ayahCount;
  const from = Math.max(1, Math.min(Number(els.from.value) || 1, info.ayahCount));
  const to = Math.max(from, Math.min(Number(els.to.value) || from, info.ayahCount));
  els.from.value = from;
  els.to.value = to;
}

// "Any surah" has no range to show until something has been recited.
function showAnySurah() {
  verses = [];
  els.meaningCredit.hidden = true;
  els.from.disabled = els.to.disabled = true;
  els.verse.innerHTML = '<p class="more">Start reciting from anywhere in the Quran. I will find the verse.</p>';
}

async function loadVerses() {
  els.from.disabled = els.to.disabled = anySurah();
  if (anySurah()) {
    showAnySurah();
    els.result.hidden = els.correction.hidden = els.liveWords.hidden = true;
    els.status.textContent = '';
    return;
  }
  clampRange();
  const q = new URLSearchParams({ surah: els.surah.value, from: els.from.value, to: els.to.value, reciter: els.reciter.value });
  const data = await json(`/api/verses?${q}`);
  verses = data.verses;
  renderVerses(verses.length);
  els.result.hidden = true;
  els.correction.hidden = true;
  els.liveWords.hidden = true;
  els.status.textContent = '';
}

// Show verses 1..count of the loaded range (the rest stay hidden until revealed).
const MAX_SHOWN = 10;
let hideText = false;

let shownCount = 0;

// The meaning under one verse. Their text is shown unchanged, footnotes included.
function meaningHtml({ translation, footnotes }) {
  const notes = footnotes ? `<details><summary>Notes</summary><p>${escapeHtml(footnotes)}</p></details>` : '';
  return `<div class="meaning" dir="ltr" lang="en"><p>${escapeHtml(translation)}</p>${notes}</div>`;
}

// Fetch the meanings, then draw the verses again with them.
function fetchMeaning(surah) {
  els.meaningCredit.textContent = 'Loading the English meaning...';
  loadMeaning(surah).then(
    () => verses.length && Number(els.surah.value) === surah && renderVerses(shownCount),
    () => (els.meaningCredit.textContent = 'Could not load the English meaning. Check the internet, then tick it again.'),
  );
}

function renderVerses(count) {
  shownCount = count;
  const surah = Number(els.surah.value);
  const wanted = els.meaningOn.checked && verses.length > 0;
  const meaning = wanted ? meaningOf(surah) : null;
  els.meaningCredit.hidden = !wanted;
  if (meaning) els.meaningCredit.textContent = `English meaning: ${meaningCredit()}`;
  else if (wanted) fetchMeaning(surah);
  const shown = Math.min(count, MAX_SHOWN);
  const more = verses.length - Math.min(count, verses.length);
  const start = Math.max(0, Math.min(count, verses.length) - MAX_SHOWN); // keep the newest in view
  els.verse.innerHTML = verses
    .slice(start, start + shown)
    .map((v) => {
      // A hidden verse hides its meaning too, or it would give the verse away.
      if (hideText) return `<span><span class="blank"></span><span class="end">﴿${v.ayah}﴾</span></span>`;
      const text = `<span>${v.text} <span class="end">﴿${v.ayah}﴾</span></span>`;
      return meaning?.[v.ayah - 1] ? `<div class="with-meaning">${text}${meaningHtml(meaning[v.ayah - 1])}</div>` : text;
    })
    .join(' ') + (more > 0 && count === verses.length ? `<p class="more">+ ${more} more verses in this range</p>` : '');
  // While verses are being revealed one by one, keep the newest in view.
  els.verse.scrollTop = count < verses.length ? els.verse.scrollHeight : 0;
}

document.getElementById('toggle-hide').addEventListener('click', (e) => {
  hideText = !hideText;
  e.currentTarget.setAttribute('aria-pressed', String(hideText));
  e.currentTarget.textContent = hideText ? 'Show text' : 'Hide text';
  renderVerses(session ? session.shown : verses.length);
});

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

let live = null; // live-correction session while Listen is on

// The range and reciter must not change while a recitation is being followed.
function lockSettings(locked) {
  for (const el of [els.surah, els.from, els.to, els.reciter, els.liveOn]) el.disabled = locked;
  document.getElementById('surah-rows').inert = locked;
}

function setRecording(on) {
  els.listen.classList.toggle('recording', on);
  els.listenLabel.textContent = on ? 'Stop' : 'Listen';
  lockSettings(on);
}

async function toggleListen() {
  if (live) {
    await live.stop();
    return;
  }
  if (session) {
    stopListening();
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    els.status.textContent = 'Microphone access was denied.';
    return;
  }
  if (els.liveOn.checked || anySurah()) {
    await listenLive(stream);
    return;
  }
  els.correction.hidden = true;
  els.liveWords.hidden = true;
  chunks = [];
  recorder = new MediaRecorder(stream, pickMime() ? { mimeType: pickMime() } : undefined);
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  recorder.onstop = async () => {
    stream.getTracks().forEach((t) => t.stop());
    els.listen.disabled = true;
    els.status.textContent = 'Checking...';
    try {
      await checkRecording(new Blob(chunks, { type: recorder.mimeType }));
      els.status.textContent = '';
    } catch (err) {
      els.status.textContent = `Error: ${err.message}`;
    } finally {
      els.listen.disabled = false;
    }
  };
  recorder.start();

  // Silence detection: reveal one more verse each time the room stays quiet long enough.
  const ctx = new AudioContext();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  ctx.createMediaStreamSource(stream).connect(analyser);
  const buf = new Float32Array(analyser.fftSize);
  session = { ctx, stream, shown: 1, lastVoice: Date.now(), timer: null };
  renderVerses(1);

  session.timer = setInterval(() => {
    analyser.getFloatTimeDomainData(buf);
    const rms = Math.sqrt(buf.reduce((sum, x) => sum + x * x, 0) / buf.length);
    const now = Date.now();
    if (rms > SILENCE_LEVEL) session.lastVoice = now;
    if (!els.hintOn.checked) return; // hints switched off: keep listening, show nothing extra
    const silenceMs = Math.max(3, Number(els.hint.value) || 5) * 1000;
    if (now - session.lastVoice >= silenceMs && session.shown < verses.length) {
      session.shown += 1;
      session.lastVoice = now;
      renderVerses(session.shown);
      els.status.textContent = `Quiet for a while, so verse ${session.shown} is shown. Keep reciting.`;
    }
  }, TICK_MS);

  setRecording(true);
  els.status.textContent = 'Listening... press Stop when finished.';
  els.result.hidden = true;
}

function stopListening() {
  clearInterval(session.timer);
  session.ctx.close();
  session = null;
  setRecording(false);
  recorder.stop();
}

// ---- Live correction: the reciter steps in as soon as a word is wrong ----

async function listenLive(stream) {
  const listening = anySurah();
  if (listening) showAnySurah();
  let expectedWords = [];
  let range = null;
  let verseOfWord = [];
  // Set up following for the verses now loaded.
  const follow = () => {
    expectedWords = verses.flatMap((v) => v.words);
    range = { surah: Number(els.surah.value), from: Number(els.from.value), to: Number(els.to.value) };
    verseOfWord = verses.flatMap((v, i) => v.words.map(() => i));
  };
  if (!listening) follow();
  const post = (path, body) => json(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const marks = new Map(); // word index -> first judgment of that word
  const keepClip = (i, pcm) => {
    const p = placeOfWord(i);
    if (p && pcm) clips.set(`${p.surah}:${p.ayah}:${p.word}`, pcm);
  };
  // A wrong word: keep just that word, now and with the saved history.
  const markSlip = (i, mark, pcm, span) => {
    const clip = cutWord(pcm, span);
    marks.set(i, { ...mark, clip });
    keepClip(i, clip);
  };
  let shown = 1;

  const renderLiveWords = () => {
    els.liveWords.hidden = marks.size === 0;
    els.liveWords.innerHTML = [...marks.keys()]
      .sort((a, b) => a - b)
      .map((i) => `<span class="${marks.get(i).judgment === 'correct' ? 'ok' : marks.get(i).judgment === 'uncertain' ? 'unsure' : 'bad'}" ${wordAttrs({ ...placeOfWord(i), expected: expectedWords[i], heard: marks.get(i).observed })}>${expectedWords[i]}</span>`)
      .join('');
  };

  const showCorrection = (mistake) => {
    const i = verseOfWord[mistake.index];
    const first = verseOfWord.indexOf(i);
    const verse = verses[i];
    const words = verse.words
      .map((w, n) => {
        const attrs = wordAttrs({ ...placeOfWord(first + n), expected: w, heard: first + n === mistake.index ? mistake.observed : '' });
        return first + n === mistake.index ? `<mark ${attrs}>${w}</mark>` : `<span ${attrs}>${w}</span>`;
      })
      .join(' ');
    const what = mistake.operation === 'omission' ? 'You skipped the marked word.' : `I heard “${escapeHtml(mistake.observed)}”.`;
    els.correction.innerHTML = `<p>${what} Listen to verse ${verse.ayah}:</p>${words} <span class="end">﴿${verse.ayah}﴾</span>`;
    els.correction.hidden = false;
    shown = Math.max(shown, i + 1);
    renderVerses(shown);
  };

  const finish = () => {
    live = null;
    setRecording(false);
    const words = expectedWords.map((expected, i) => ({
      expectedIndex: i,
      expected,
      ...(marks.get(i) ?? { operation: 'unattempted', judgment: 'unattempted' }),
    }));
    const correct = words.filter((w) => w.judgment === 'correct').length;
    els.correction.hidden = true;
    els.liveWords.hidden = true;
    els.status.textContent = '';
    renderVerses(verses.length);
    if (marks.size === 0) {
      els.status.textContent = range ? 'I did not hear any of these verses.' : 'I could not tell which verse that was. Try reciting a few more words.';
      if (listening) chooseAnyAgain();
      return;
    }
    // A range found by listening was only recited as far as the last word heard.
    if (listening) {
      const last = Math.max(...marks.keys());
      expectedWords = expectedWords.slice(0, last + 1);
      verses = verses.slice(0, verseOfWord[last] + 1);
      els.to.value = verses[verses.length - 1].ayah;
      renderVerses(verses.length);
    }
    // Words before the place the child chose to start are not counted.
    const counted = expectedWords.length - (listening ? Math.min(...marks.keys()) : 0);
    const data = { expectedWords, judgment: { words, correct, counted, overallPercent: (100 * correct) / counted } };
    showResult(data);
    saveSession(data);
    renderHistory();
    renderSurahList();
    if (listening) chooseAnyAgain();
  };

  // Back to "any surah" for the next time, keeping the result on screen.
  const chooseAnyAgain = () => {
    els.surah.value = ANY;
    els.from.disabled = els.to.disabled = true;
  };

  setRecording(true);
  els.result.hidden = true;
  els.correction.hidden = true;
  els.liveWords.hidden = true;
  if (!listening) renderVerses(1);
  els.status.textContent = 'Listening... recite now.';

  try {
    live = await startLive({
      stream,
      verses,
      verseOfWord,
      check: (body) => post('/api/follow', { ...range, ...body }),
      find: async (body) => {
        const found = await post('/api/find', body);
        if (!found.surah) {
          els.status.textContent = 'Keep reciting, I am finding the verse...';
          return null;
        }
        els.surah.value = found.surah;
        els.from.value = found.ayah;
        els.to.value = found.ayahCount;
        const q = new URLSearchParams({ surah: found.surah, from: found.ayah, to: found.ayahCount, reciter: els.reciter.value });
        verses = (await json(`/api/verses?${q}`)).verses;
        follow();
        renderVerses(1);
        els.status.textContent = `Found ${surahs.find((s) => s.number === found.surah).transliteration}, verse ${found.ayah}. Keep reciting.`;
        return { verses, verseOfWord };
      },
      hintSeconds: () => (els.hintOn.checked ? Math.max(3, Number(els.hint.value) || 5) : null),
      onAccepted: (indices, unsure, pcm) => {
        for (const { index, observed, span } of unsure) {
          if (!marks.has(index)) markSlip(index, { operation: 'substitution', judgment: 'uncertain', observed }, pcm, span);
        }
        // Keep the audio of correct words, but not over an attempt that was wrong.
        for (const i of indices) if (!marks.get(i)?.clip) keepClip(i, pcm);
        for (const i of indices) if (!marks.has(i)) marks.set(i, { operation: 'match', judgment: 'correct' });
        if (indices.length) {
          shown = Math.max(shown, verseOfWord[Math.max(...indices)] + 1);
          renderVerses(shown);
        }
        renderLiveWords();
      },
      onMistake: (mistake, pcm) => {
        // The first slip is what gets saved, even if the repeat is correct.
        if (!marks.has(mistake.index) || marks.get(mistake.index).judgment === 'correct') {
          markSlip(mistake.index, { operation: mistake.operation, judgment: mistake.judgment, observed: mistake.observed }, pcm, mistake.span);
        }
        renderLiveWords();
        showCorrection(mistake);
        els.status.textContent = 'Listen to the reciter...';
      },
      onResume: (ayah) => {
        els.status.textContent = `Now repeat verse ${ayah}.`;
      },
      onPrompt: (verseIndex) => {
        shown = Math.max(shown, verseIndex + 1);
        renderVerses(shown);
        els.correction.hidden = true;
        els.status.textContent = `Listen to verse ${verses[verseIndex].ayah}...`;
      },
      onError: (err) => {
        els.status.textContent = `Error: ${err.message}`;
      },
      onStopping: () => {
        els.listen.disabled = true;
        els.status.textContent = 'Checking...';
      },
      onStopped: () => {
        els.listen.disabled = false;
        finish();
      },
    });
  } catch (err) {
    stream.getTracks().forEach((t) => t.stop());
    setRecording(false);
    els.status.textContent = `Error: ${err.message}`;
  }
}

// Decode to 16 kHz mono Float32 (the browser resamples), then send base64 PCM.
async function toPcm16k(blob) {
  const ctx = new AudioContext({ sampleRate: 16000 });
  try {
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    return buf.getChannelData(0);
  } finally {
    ctx.close();
  }
}

function toBase64(float32) {
  const bytes = new Uint8Array(float32.buffer, float32.byteOffset, float32.byteLength);
  let bin = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) bin += String.fromCharCode(...bytes.subarray(i, i + step));
  return btoa(bin);
}

async function checkRecording(blob) {
  const pcm = await toPcm16k(blob);
  const data = await json('/api/check', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ surah: Number(els.surah.value), from: Number(els.from.value), to: Number(els.to.value), pcm: toBase64(pcm) }),
  });
  for (const w of data.judgment.words) {
    w.clip = cutWord(pcm, w.span);
    const p = w.expectedIndex == null ? null : placeOfWord(w.expectedIndex);
    if (p && w.clip) clips.set(`${p.surah}:${p.ayah}:${p.word}`, w.clip);
  }
  renderVerses(verses.length); // after Stop, show the whole range
  showResult(data);
  saveSession(data);
  renderHistory();
  renderSurahList();
}

// ---- Mistake history (saved in this browser only) ----

// Turn one check's judgment into a list of mistakes with their verse numbers.
function mistakesFrom(judgment, verses) {
  const ayahOfWord = [];
  const numberInVerse = [];
  verses.forEach((v) => v.words.forEach((_, n) => (ayahOfWord.push(v.ayah), numberInVerse.push(n + 1))));
  const out = [];
  let lastIndex = -1;
  for (const w of judgment.words) {
    if (w.expectedIndex == null) {
      // Extra word: place it after the last expected word the child reached.
      const ayah = ayahOfWord[Math.max(lastIndex, 0)] ?? verses[0]?.ayah ?? 1;
      out.push({ ayah, kind: 'extra', expected: '', heard: w.observed || '' });
      continue;
    }
    lastIndex = w.expectedIndex;
    const ayah = ayahOfWord[w.expectedIndex] ?? verses[0]?.ayah ?? 1;
    const word = numberInVerse[w.expectedIndex];
    if (w.judgment === 'apparent-error') {
      out.push({ ayah, word, kind: w.operation === 'omission' ? 'missed' : 'wrong', expected: w.expected || '', heard: w.observed || '', clip: w.clip });
    } else if (w.judgment === 'uncertain') {
      out.push({ ayah, word, kind: 'check', expected: w.expected || '', heard: w.observed || '', clip: w.clip });
    }
  }
  return out;
}

function loadSessions() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) || [];
  } catch {
    return [];
  }
}

function saveSession(data) {
  const sessions = loadSessions();
  const info = surahs.find((s) => s.number === Number(els.surah.value));
  sessions.unshift({
    at: new Date().toISOString(),
    surah: Number(els.surah.value),
    surahName: info ? info.transliteration : '',
    from: Number(els.from.value),
    to: Number(els.to.value),
    score: data.judgment.overallPercent == null ? null : Math.round(data.judgment.overallPercent),
    mistakes: mistakesFrom(data.judgment, verses),
  });
  // The audio goes to its own store; the history only remembers where.
  sessions[0].mistakes.forEach((m, n) => {
    if (!m.clip) return delete m.clip;
    const id = `${sessions[0].at}:${n}`;
    saveClip(id, m.clip);
    m.clip = id;
  });
  for (const old of sessions.slice(MAX_SESSIONS)) for (const m of old.mistakes) if (m.clip) deleteClip(m.clip);
  localStorage.setItem(HISTORY_KEY, JSON.stringify(sessions.slice(0, MAX_SESSIONS)));
}

const KIND_LABEL = { wrong: 'Wrong', check: 'Check this', missed: 'Missed', extra: 'Extra' };

function renderHistory() {
  const filter = els.historyFilter.value;
  const rows = [];
  for (const session of loadSessions()) {
    for (const m of session.mistakes) {
      if (filter !== 'all' && m.kind !== filter) continue;
      rows.push({ session, m });
    }
  }
  if (rows.length === 0) {
    els.historyList.innerHTML = `<li><span class="empty">${loadSessions().length ? 'No mistakes match this filter.' : 'No mistakes saved yet. Recite and press Stop to see them here.'}</span></li>`;
    return;
  }
  els.historyList.innerHTML = rows
    .slice(0, 300)
    .map(({ session, m }) => {
      const when = new Date(session.at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
      const where = `${session.surah}:${m.ayah} ${session.surahName ? '· ' + session.surahName : ''}`;
      // Green is for the right word; pressing red says the wrong one.
      const attrs = wordAttrs({ surah: session.surah, ayah: m.ayah, word: m.word, expected: m.expected, heard: m.heard }) + (m.clip ? ` data-clip="${escapeHtml(m.clip)}"` : '');
      const expected = m.expected ? `<span class="ok" ${attrs}>${m.expected}</span>` : '';
      const heard = !m.heard ? '' : m.expected ? `<span class="bad" ${attrs} data-own="1">${m.heard}</span>` : `<span class="bad">${m.heard}</span>`;
      const words = m.kind === 'missed' ? `${expected}<small>not said</small>` : m.kind === 'extra' ? `${heard}` : `${expected} → ${heard}`;
      return `<li>
        <span class="when">${when}</span>
        <span class="where">${escapeHtml(where)}</span>
        <span class="words">${words}</span>
        <span class="chip ${m.kind === 'wrong' ? 'bad' : m.kind === 'missed' ? 'skip' : m.kind === 'extra' ? 'bad' : 'unsure'}">${KIND_LABEL[m.kind]}</span>
      </li>`;
    })
    .join('');
}

function escapeHtml(text) {
  return text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showResult({ heard, identified, expectedWords, judgment }) {
  els.result.hidden = false;
  els.heard.textContent = heard || '(nothing recognized)';
  els.heard.parentElement.hidden = heard === undefined; // live mode has no single transcript

  const byExpected = new Map();
  const extras = [];
  for (const w of judgment.words) {
    if (w.expectedIndex == null) extras.push(w.observed);
    else byExpected.set(w.expectedIndex, w);
  }

  const cls = (w) => {
    if (!w) return 'skip';
    if (w.judgment === 'correct') return 'ok';
    if (w.judgment === 'apparent-error') return 'bad';
    if (w.judgment === 'uncertain') return 'unsure';
    return 'skip';
  };

  els.words.innerHTML = expectedWords
    .map((word, i) => {
      const w = byExpected.get(i);
      const shown = w && w.operation === 'substitution' && w.observed ? `${word} <small>(heard ${w.observed})</small>` : word;
      const attrs = wordAttrs({ ...placeOfWord(i), expected: word, heard: w && w.operation === 'substitution' ? w.observed : '' });
      return `<span class="${cls(w)}" title="${w ? w.operation : 'not reached'}" ${attrs}>${shown}</span>`;
    })
    .join('');

  const pct = (x) => (x == null ? 'n/a' : `${Math.round(x)}%`);
  const id = identified ? ` Best match: ${identified.surah}:${identified.ayah}${identified.ayah_end ? '-' + identified.ayah_end : ''}.` : '';
  els.score.textContent = `Correct ${judgment.correct} of ${judgment.counted ?? expectedWords.length} words. Score ${pct(judgment.overallPercent)}.${id}`;
  els.extra.textContent = extras.length ? `Extra words said: ${extras.join(' ')}` : '';

  const mistakes = judgment.words.filter((w) => w.judgment === 'apparent-error' || w.judgment === 'uncertain');
  els.corrections.innerHTML = mistakes.length
    ? '<p><strong>Listen to the correct recitation:</strong></p>' +
      verses.map((v) => `<div class="correction">${v.text} <span class="end">﴿${v.ayah}﴾</span><audio controls preload="none" src="${v.audio}"></audio></div>`).join('')
    : '';
}

els.listen.addEventListener('click', toggleListen);
els.historyFilter.addEventListener('change', renderHistory);
document.querySelectorAll('.seg button').forEach((btn) =>
  btn.addEventListener('click', () => {
    surahFilter = btn.dataset.filter;
    document.querySelectorAll('.seg button').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    renderSurahList();
  }),
);
document.getElementById('surah-search').addEventListener('input', (e) => {
  surahSearch = e.target.value;
  renderSurahList();
});
document.getElementById('surah-rows').addEventListener('click', (e) => {
  const row = e.target.closest('[data-surah]');
  if (row) openSurah(Number(row.dataset.surah));
});
els.clearHistory.addEventListener('click', () => {
  if (confirm('Delete all saved mistakes and sessions in this browser?')) {
    localStorage.removeItem(HISTORY_KEY);
    clearClips();
    renderHistory();
  }
});
renderHistory();
init().catch((err) => {
  els.status.textContent = `Could not load: ${err.message}`;
});
