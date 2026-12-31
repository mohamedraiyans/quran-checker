// Recording, silence hints, sending audio to the local server, and showing results.

const $ = (id) => document.getElementById(id);
const els = {
  surah: $('surah'), from: $('from'), to: $('to'), reciter: $('reciter'), hint: $('hint'), hintOn: $('hintOn'),
  verse: $('verse'), listen: $('listen'), listenLabel: $('listen-label'), status: $('status'),
  result: $('result'), heard: $('heard'), score: $('score'),
  words: $('words'), extra: $('extra'), corrections: $('corrections'),
};

const SILENCE_LEVEL = 0.015; // RMS level below which the room counts as silent
const TICK_MS = 200;

let surahs = [];
let verses = [];
let recorder = null;
let chunks = [];
let session = null; // live-listening state while Listen is on

const json = async (url, opts) => {
  const res = await fetch(url, opts);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `request failed (${res.status})`);
  return body;
};

async function init() {
  surahs = await json('/api/surahs');
  els.surah.innerHTML = surahs.map((s) => `<option value="${s.number}">${s.number}. ${s.transliteration}</option>`).join('');
  const r = await json('/api/reciters');
  els.reciter.innerHTML = r.reciters.map((x) => `<option value="${x.id}">${x.name}</option>`).join('');
  els.reciter.value = r.default;
  els.surah.value = 112;
  els.from.value = 1;
  els.to.value = 4;
  els.surah.addEventListener('change', () => {
    const info = surahs.find((s) => s.number === Number(els.surah.value));
    els.from.value = 1;
    els.to.value = info.ayahCount;
    loadVerses();
  });
  for (const el of [els.from, els.to, els.reciter]) el.addEventListener('change', loadVerses);
  await loadVerses();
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

async function loadVerses() {
  clampRange();
  const q = new URLSearchParams({ surah: els.surah.value, from: els.from.value, to: els.to.value, reciter: els.reciter.value });
  const data = await json(`/api/verses?${q}`);
  verses = data.verses;
  renderVerses(verses.length);
  els.result.hidden = true;
  els.status.textContent = '';
}

// Show verses 1..count of the loaded range (the rest stay hidden until revealed).
function renderVerses(count) {
  els.verse.innerHTML = verses
    .slice(0, count)
    .map((v) => `<span>${v.text} <span class="end">﴿${v.ayah}﴾</span></span>`)
    .join(' ');
}

function pickMime() {
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  return options.find((m) => window.MediaRecorder && MediaRecorder.isTypeSupported(m)) || '';
}

async function toggleListen() {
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
    const silenceMs = Math.max(3, Number(els.hint.value) || 10) * 1000;
    if (now - session.lastVoice >= silenceMs && session.shown < verses.length) {
      session.shown += 1;
      session.lastVoice = now;
      renderVerses(session.shown);
      els.status.textContent = `Quiet for a while, so verse ${session.shown} is shown. Keep reciting.`;
    }
  }, TICK_MS);

  els.listen.classList.add('recording');
  els.listenLabel.textContent = 'Stop';
  els.status.textContent = 'Listening... press Stop when finished.';
  els.result.hidden = true;
}

function stopListening() {
  clearInterval(session.timer);
  session.ctx.close();
  session = null;
  els.listen.classList.remove('recording');
  els.listenLabel.textContent = 'Listen';
  recorder.stop();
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
  renderVerses(verses.length); // after Stop, show the whole range
  showResult(data);
}

function showResult({ heard, identified, expectedWords, judgment }) {
  els.result.hidden = false;
  els.heard.textContent = heard || '(nothing recognized)';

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
      return `<span class="${cls(w)}" title="${w ? w.operation : 'not reached'}">${shown}</span>`;
    })
    .join('');

  const pct = (x) => (x == null ? 'n/a' : `${Math.round(x)}%`);
  const id = identified ? ` Best match: ${identified.surah}:${identified.ayah}${identified.ayah_end ? '-' + identified.ayah_end : ''}.` : '';
  els.score.textContent = `Correct ${judgment.correct} of ${expectedWords.length} words. Score ${pct(judgment.overallPercent)}.${id}`;
  els.extra.textContent = extras.length ? `Extra words said: ${extras.join(' ')}` : '';

  const mistakes = judgment.words.filter((w) => w.judgment === 'apparent-error' || w.judgment === 'uncertain');
  els.corrections.innerHTML = mistakes.length
    ? '<p><strong>Listen to the correct recitation:</strong></p>' +
      verses.map((v) => `<div class="correction">${v.text} <span class="end">﴿${v.ayah}﴾</span><audio controls preload="none" src="${v.audio}"></audio></div>`).join('')
    : '';
}

els.listen.addEventListener('click', toggleListen);
init().catch((err) => {
  els.status.textContent = `Could not load: ${err.message}`;
});
