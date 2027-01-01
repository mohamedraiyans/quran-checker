// Follows a recitation while it happens: cuts the microphone audio into short
// stretches, has the server judge them, and plays the reciter on a mistake.

const RATE = 16000;
const TICK_MS = 100;
const SILENCE_LEVEL = 0.01; // RMS below this counts as silent
const MIN_VOICE_MS = 300; // less than this is a click or a breath
const PAUSE_MS = 600; // silence that ends a stretch
const INTERIM_SECONDS = 1.5; // how much new audio before an early check
const MAX_SECONDS = 20; // cut a stretch here even without a pause
const TAIL_SECONDS = 0.25; // silence kept after the last sound
const PREROLL_SECONDS = 0.5; // silence kept so the first sound is not clipped
const SLOW_CHECK_MS = 2500; // slower than this, check only at pauses
const MAX_CORRECTIONS = 3;
const MAX_PROMPTS = 2; // times a verse is recited to a silent child // then let the child move past that word

// Average down from the microphone's rate to 16 kHz.
function resample(input, from) {
  const ratio = from / RATE;
  const out = new Float32Array(Math.floor(input.length / ratio));
  for (let i = 0; i < out.length; i++) {
    const start = Math.floor(i * ratio);
    const end = Math.max(start + 1, Math.floor((i + 1) * ratio));
    let sum = 0;
    for (let j = start; j < end; j++) sum += input[j];
    out[i] = sum / (end - start);
  }
  return out;
}

function toBase64(float32) {
  const bytes = new Uint8Array(float32.buffer, float32.byteOffset, float32.byteLength);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export async function startLive(opts) {
  const { stream } = opts;
  // Empty until the verse has been found, when no surah was chosen.
  let { verses, verseOfWord } = opts;
  let total = verseOfWord.length;
  let anywhere = false; // true while the first word said is not yet known
  let earlier = null; // audio from before a pause, while the verse is still unknown
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule('capture-worklet.js');
  const node = new AudioWorkletNode(ctx, 'capture');
  ctx.createMediaStreamSource(stream).connect(node);
  await ctx.resume();

  const player = new Audio();
  const corrections = new Map(); // word index -> times corrected
  const done = new Set(); // words already said correctly; never corrected again
  const prompts = new Map(); // verse index -> times recited after a silence
  let position = 0;
  let chunks = [];
  let length = 0; // samples (at the microphone's rate) in the current stretch
  let voicedMs = 0;
  let checkedLength = 0;
  let voicedEnd = 0; // where the last sound in the stretch ends
  let lastVoice = Date.now();
  let quietSince = Date.now();
  let epoch = 0; // bumped to drop answers about audio from before a correction
  let pending = 0;
  let lastCheckMs = 0;
  let queue = Promise.resolve();
  let playing = false;
  let held = false; // true while the word box is open
  let stopped = false;
  let endPlayback = null;

  const clear = () => {
    chunks = [];
    length = 0;
    voicedMs = 0;
    checkedLength = 0;
    voicedEnd = 0;
  };

  node.port.onmessage = ({ data }) => {
    if (playing || held || stopped) return; // never listen to the reciter's own voice
    chunks.push(data);
    length += data.length;
    const rms = Math.sqrt(data.reduce((sum, x) => sum + x * x, 0) / data.length);
    if (rms > SILENCE_LEVEL) {
      voicedMs += (data.length / ctx.sampleRate) * 1000;
      lastVoice = Date.now();
      voicedEnd = length;
      // Only real speech restarts the silence count, not a knock or a click.
      if (voicedMs >= MIN_VOICE_MS) quietSince = lastVoice;
    } else if (voicedMs === 0) {
      while (chunks.length && length - chunks[0].length >= PREROLL_SECONDS * ctx.sampleRate) length -= chunks.shift().length;
    }
  };

  const takeAudio = () => {
    const joined = new Float32Array(length);
    let at = 0;
    for (const c of chunks) {
      joined.set(c, at);
      at += c.length;
    }
    // Less audio is quicker to check, so drop most of the trailing silence.
    const end = Math.min(length, voicedEnd + Math.round(TAIL_SECONDS * ctx.sampleRate));
    return resample(joined.subarray(0, end), ctx.sampleRate);
  };

  const play = (verse) =>
    new Promise((resolve) => {
      const done = () => {
        endPlayback = null;
        player.onended = player.onerror = null;
        resolve();
      };
      endPlayback = () => {
        player.pause();
        done();
      };
      player.onended = done;
      const failed = () => {
        opts.onError(new Error('could not play the verse audio (internet is needed)'));
        setTimeout(done, 2500);
      };
      player.onerror = failed;
      player.src = verse.audio;
      player.play().catch(failed);
    });

  async function correct(mistake, pcm) {
    epoch += 1;
    anywhere = false;
    playing = true;
    clear();
    const times = (corrections.get(mistake.index) ?? 0) + 1;
    corrections.set(mistake.index, times);
    const verseIndex = verseOfWord[mistake.index];
    position = verseOfWord.indexOf(verseIndex); // repeat from the start of the verse
    opts.onMistake(mistake, pcm);
    await reciteThenResume(verseIndex);
  }

  // The child has gone quiet: recite the verse they need next.
  async function prompt() {
    const next = done.size ? Math.max(...done) + 1 : 0;
    if (!total || next >= total) return;
    const verseIndex = verseOfWord[next];
    const times = (prompts.get(verseIndex) ?? 0) + 1;
    if (times > MAX_PROMPTS) return;
    prompts.set(verseIndex, times);
    epoch += 1;
    playing = true;
    clear();
    position = verseOfWord.indexOf(verseIndex);
    opts.onPrompt(verseIndex);
    await reciteThenResume(verseIndex);
  }

  async function reciteThenResume(verseIndex) {
    if (stopped) return;
    await play(verses[verseIndex]);
    clear();
    playing = false;
    lastVoice = quietSince = Date.now();
    if (!stopped) opts.onResume(verses[verseIndex].ayah);
  }

  function send(final) {
    let pcm = takeAudio();
    if (earlier) {
      const joined = new Float32Array(earlier.length + pcm.length);
      joined.set(earlier);
      joined.set(pcm, earlier.length);
      pcm = joined;
      if (final && total) earlier = null;
    }
    const sentEpoch = epoch;
    if (final) clear();
    else checkedLength = length;
    pending += 1;
    queue = queue.then(async () => {
      try {
        if (sentEpoch !== epoch) return;
        if (!total) {
          const asked = Date.now();
          const found = await opts.find({ pcm: toBase64(pcm), final });
          lastCheckMs = Date.now() - asked;
          if (!found) {
            // Keep the audio, so a longer stretch can be recognised.
            if (final) earlier = pcm.slice(-MAX_SECONDS * RATE);
            return;
          }
          ({ verses, verseOfWord } = found);
          total = verseOfWord.length;
          anywhere = true;
        }
        const stuck = [...corrections].filter(([, n]) => n >= MAX_CORRECTIONS).map(([i]) => i);
        const ignore = [...done, ...stuck];
        const started = Date.now();
        const step = await opts.check({ pcm: toBase64(pcm), position, final, ignore, quick: lastCheckMs >= SLOW_CHECK_MS, anywhere: anywhere && done.size === 0 });
        lastCheckMs = Date.now() - started;
        if (sentEpoch !== epoch) return;
        step.accepted.forEach((i) => done.add(i));
        opts.onAccepted(step.accepted, step.unsure, pcm);
        if (step.mistake) {
          // Don't hold up the queue: Stop must be able to cut the audio short.
          correct(step.mistake, pcm);
        } else if (final) {
          position = step.position;
          if (position >= total) setTimeout(() => stop(), 0);
        }
      } catch (err) {
        opts.onError(err);
      } finally {
        pending -= 1;
      }
    });
  }

  const timer = setInterval(() => {
    if (playing || held) return;
    const now = Date.now();
    const seconds = length / ctx.sampleRate;
    if (voicedMs >= MIN_VOICE_MS) {
      if (now - lastVoice >= PAUSE_MS || seconds >= MAX_SECONDS) send(true);
      else if (pending === 0 && lastCheckMs < SLOW_CHECK_MS && (length - checkedLength) / ctx.sampleRate >= INTERIM_SECONDS) send(false);
    } else if (voicedMs > 0 && now - lastVoice >= PAUSE_MS) {
      clear(); // just a click
    }
    const hint = opts.hintSeconds();
    // Not while a stretch is still being checked: the child may have said it.
    if (hint && !playing && pending === 0 && voicedMs < MIN_VOICE_MS && now - quietSince >= hint * 1000) {
      quietSince = now;
      prompt();
    }
  }, TICK_MS);

  async function stop() {
    if (stopped) return;
    opts.onStopping();
    if (!playing && voicedMs >= MIN_VOICE_MS) send(true);
    stopped = true;
    clearInterval(timer);
    stream.getTracks().forEach((t) => t.stop());
    endPlayback?.();
    await queue;
    await ctx.close();
    opts.onStopped();
  }

  // Stop taking in sound for a while; what is said meanwhile is ignored.
  function hold(on) {
    held = on;
    if (!playing) clear();
    lastVoice = quietSince = Date.now();
  }

  return { stop, hold };
}
