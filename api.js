// How the page reaches the checker in the in-browser version: a worker on this
// device takes the place of the local server. No audio leaves the device.

const worker = new Worker('engine-worker.js', { type: 'module' });
const waiting = new Map();
let nextId = 0;
let onProgress = () => {};

worker.onmessage = ({ data }) => {
  if (data.progress !== undefined) return onProgress(data.progress);
  const { resolve, reject } = waiting.get(data.id);
  waiting.delete(data.id);
  if (data.error) reject(new Error(data.error));
  else resolve(data.body);
};
worker.onerror = (e) => {
  for (const { reject } of waiting.values()) reject(new Error(e.message || 'the checker could not start'));
  waiting.clear();
};

const call = (message) =>
  new Promise((resolve, reject) => {
    const id = ++nextId;
    waiting.set(id, { resolve, reject });
    worker.postMessage({ id, ...message });
  });

export const json = (url, opts) => call({ url, method: opts?.method ?? 'GET', body: opts?.body });

export function prepare(report) {
  onProgress = report;
  return call({ method: 'PREPARE' });
}
