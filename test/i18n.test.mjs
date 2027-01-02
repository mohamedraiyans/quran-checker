import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { LANGUAGES, STRINGS } from '../public/i18n.js';
import { TRANSLATIONS } from '../public/meaning.js';

const placeholders = (text) => (text.match(/\{\w+\}/g) ?? []).sort().join();

test('every language has every text, with the same {parts}', () => {
  assert.deepEqual(Object.keys(STRINGS), LANGUAGES.map((l) => l.id));
  for (const [id, strings] of Object.entries(STRINGS)) {
    assert.deepEqual(Object.keys(strings), Object.keys(STRINGS.en), id);
    for (const [key, text] of Object.entries(strings)) {
      assert.ok(text, `${id} ${key}`);
      assert.equal(placeholders(text), placeholders(STRINGS.en[key]), `${id} ${key}`);
    }
    assert.ok(TRANSLATIONS[id], `no meaning translation for ${id}`);
  }
});

test('every text the page and the scripts ask for exists', async () => {
  const read = (f) => readFile(new URL(`../${f}`, import.meta.url), 'utf8');
  const asked = [];
  for (const m of (await read('public/index.html')).matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)) asked.push(m[1]);
  for (const f of ['public/app.js', 'public/word.js', 'public/live.js']) {
    for (const m of (await read(f)).matchAll(/\bt\('([\w.]+)'/g)) asked.push(m[1]);
  }
  for (const m of (await read('web/engine-worker.js')).matchAll(/key: '(\w+)'/g)) asked.push(m[1]);
  assert.ok(asked.length > 60);
  assert.deepEqual(asked.filter((key) => !(key in STRINGS.en)), []);
});
