// The box that opens when a word is tapped or long-pressed: hear the word, the
// verse from either reciter, the wrong word the app heard, and your own attempt.

const RATE = 16000;
const WORD_AUDIO = 'https://audio.qurancdn.com/wbw/';

const pad = (n) => String(n).padStart(3, '0');

// 16 kHz samples as a WAV address the browser can play.
function wavUrl(pcm) {
  const view = new DataView(new ArrayBuffer(44 + pcm.length * 2));
  const text = (at, s) => [...s].forEach((c, i) => view.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF');
  view.setUint32(4, 36 + pcm.length * 2, true);
  text(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, RATE, true);
  view.setUint32(28, RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  text(36, 'data');
  view.setUint32(40, pcm.length * 2, true);
  pcm.forEach((x, i) => view.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x)) * 32767, true));
  return URL.createObjectURL(new Blob([view], { type: 'audio/wav' }));
}

// The word-by-word recordings number a few verses differently, so a word is
// only offered when both agree on how many words the verse has.
async function wordAudio(surah, ayah, word, count) {
  const url = (n) => `${WORD_AUDIO}${pad(surah)}_${pad(ayah)}_${pad(n)}.mp3`;
  try {
    const [last, beyond] = await Promise.all([count, count + 1].map((n) => fetch(url(n), { method: 'HEAD' })));
    return last.ok && !beyond.ok ? url(word) : null;
  } catch {
    return null;
  }
}

/**
 * json: the app's API; onOpen/onClose: so that listening can be held while the
 * box plays audio. Returns open({ surah, ayah, word, expected, heard, clip }).
 */
export function createWordBox({ json, onOpen, onClose }) {
  const box = document.createElement('dialog');
  box.className = 'word-box';
  document.body.append(box);
  const player = new Audio();
  let ownUrl = null;
  let opened = 0;

  box.addEventListener('close', () => {
    player.pause();
    window.speechSynthesis?.cancel();
    if (ownUrl) URL.revokeObjectURL(ownUrl);
    ownUrl = null;
    opened += 1;
    onClose();
  });
  box.addEventListener('click', (e) => {
    if (e.target === box) box.close(); // a tap outside the box
  });

  const plainButton = (label, action) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost';
    b.textContent = label;
    b.addEventListener('click', () => action(b));
    return b;
  };

  const button = (label, src) =>
    plainButton(label, (b) => {
      window.speechSynthesis?.cancel();
      player.src = src;
      player.play().catch(() => (b.textContent = `${label} (could not play, check the internet)`));
    });

  // The device's Arabic voice, for a word no reciter ever said.
  function speak(text, b) {
    player.pause();
    const voices = speechSynthesis.getVoices();
    const voice = voices.find((v) => v.lang.toLowerCase().startsWith('ar'));
    if (voices.length && !voice) {
      b.textContent = 'This device has no Arabic voice (add one in its speech settings)';
      return;
    }
    const say = new SpeechSynthesisUtterance(text);
    say.lang = voice?.lang ?? 'ar-SA';
    if (voice) say.voice = voice;
    say.rate = 0.7;
    speechSynthesis.cancel();
    speechSynthesis.speak(say);
  }

  // A button that says the wrong word: a reciter's recording when the word is
  // in the Quran, otherwise the computer voice.
  async function wrongWord(heard) {
    try {
      const at = await json(`/api/where?${new URLSearchParams({ text: heard })}`);
      const url = at.surah ? await wordAudio(at.surah, at.ayah, at.word, at.count) : null;
      if (url) return button('Hear the wrong word (reciter)', url);
    } catch {
      // fall back to the computer voice
    }
    return window.speechSynthesis ? plainButton('Hear the wrong word (computer voice)', (b) => speak(heard, b)) : null;
  }

  const line = (className, text) => {
    const p = document.createElement('p');
    p.className = className;
    p.textContent = text;
    return p;
  };

  return async function open({ surah, ayah, word, expected, heard, clip, playWrong }) {
    if (box.open) return;
    const me = ++opened;
    onOpen();
    const actions = document.createElement('div');
    actions.className = 'word-actions';
    const done = plainButton('Close', () => box.close());
    box.replaceChildren(line('word-big', expected), line('word-where', `Surah ${surah}, verse ${ayah}`), actions, done);
    if (heard) box.children[1].after(line('word-heard', `The app heard: ${heard}`));
    box.showModal();
    // Looked up alongside the rest, so nothing waits for it.
    if (heard) {
      wrongWord(heard).then((wrong) => {
        if (me !== opened || !wrong) return;
        actions.prepend(wrong);
        if (playWrong) wrong.click(); // the red word was pressed
      });
    }
    if (clip) actions.append(button('Hear what you said', (ownUrl = wavUrl(clip))));
    try {
      const { reciters } = await json('/api/reciters');
      let words = [];
      for (const r of reciters) {
        const q = new URLSearchParams({ surah, from: ayah, to: ayah, reciter: r.id });
        const verse = (await json(`/api/verses?${q}`)).verses[0];
        if (me !== opened) return;
        words = verse.words;
        actions.append(button(`Whole verse: ${r.name}`, verse.audio));
      }
      const number = word || words.indexOf(expected) + 1;
      const single = number > 0 ? await wordAudio(surah, ayah, number, words.length) : null;
      if (me === opened && single) actions.prepend(button('This word only', single));
    } catch (err) {
      actions.append(line('word-heard', `Could not load the audio: ${err.message}`));
    }
  };
}
