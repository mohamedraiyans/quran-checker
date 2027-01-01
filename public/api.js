// How the page reaches the checker. This is the local-server version; the
// in-browser build replaces this file with web/api.js.

export async function json(url, opts) {
  const res = await fetch(url, opts);
  const body = await res.json();
  if (!res.ok) throw new Error(body.error || `request failed (${res.status})`);
  return body;
}

export async function prepare() {}
