// The child's own attempt at each wrong word, kept on this device beside the
// mistake history so the pronunciation can be compared with the reciter's.

const RATE = 16000;
const PAD = 0.2; // seconds kept each side: the word times are approximate

// Cut one word out of a stretch of audio. span: [start, end] in seconds.
export function cutWord(pcm, span) {
  if (!pcm || !span) return null;
  let from = Math.max(0, Math.floor((span[0] - PAD) * RATE));
  let to = Math.min(pcm.length, Math.ceil((span[1] + PAD) * RATE));
  // Drop silence at both ends, keeping a short lead-in.
  const quiet = (at) => pcm.subarray(at, at + RATE / 50).every((x) => Math.abs(x) < 0.02);
  while (from + RATE / 10 < to && quiet(from) && quiet(from + RATE / 50)) from += RATE / 50;
  while (to - RATE / 10 > from && quiet(to - RATE / 50) && quiet(to - RATE / 25)) to -= RATE / 50;
  return pcm.slice(from, to);
}

let opening = null;
function store(mode) {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('quranChecker', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('clips');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return opening.then((db) => db.transaction('clips', mode).objectStore('clips'));
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

// Storage can be full or blocked (private windows); the history works without it.
export const saveClip = (id, pcm) => store('readwrite').then((s) => done(s.put(pcm, id))).catch(() => {});
export const loadClip = (id) => store('readonly').then((s) => done(s.get(id))).catch(() => null);
export const deleteClip = (id) => store('readwrite').then((s) => done(s.delete(id))).catch(() => {});
export const clearClips = () => store('readwrite').then((s) => done(s.clear())).catch(() => {});
