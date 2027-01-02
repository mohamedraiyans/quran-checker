// Voice tests: recordings of a reciter are played into Chrome as a fake
// microphone, and the app has to answer with the right verse, in voice and
// text. Needs Chrome, the speech model (npm run fetch-model) and internet.
//
//   npm run test:voice                 the local-server version
//   SITE=https://... npm run test:voice   a published in-browser version

import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const cache = join(here, '.cache');
const PORT = 3299;
const SITE = process.env.SITE || `http://localhost:${PORT}`;
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
].find(existsSync);

const RATE = 48000;
const GAP = 1.2; // seconds between recited verses

// recite: verse numbers the "child" says. answer: verse the reciter must play
// first, or null when it must stay silent. noise: a hiss and knocks.
const SCENARIOS = [
  { name: 'Al-Ikhlas 1-4 correct', surah: 112, recite: [1, 2, 3, 4], answer: null },
  { name: 'Al-Ikhlas 1, 2, then 4', surah: 112, recite: [1, 2, 4], answer: 3 },
  { name: 'Al-Ikhlas 1, then 3', surah: 112, recite: [1, 3], answer: 2 },
  { name: 'An-Nas 1, 2, then 5', surah: 114, recite: [1, 2, 5], answer: 3 },
  { name: 'Al-Ikhlas 1, then quiet in a noisy room', surah: 112, recite: [1], answer: 2, noise: true },
  { name: 'Any surah: An-Nas 5, 6 correct', surah: 114, recite: [5, 6], answer: null, any: true },
  { name: 'Any surah: An-Nas 4, then 6', surah: 114, recite: [4, 6], answer: 5, any: true },
  { name: 'Any surah: Ad-Duha 3, 4, then 6', surah: 93, recite: [3, 4, 6], answer: 5, any: true },
  { name: 'Any surah: start at Al-Ikhlas 3, then quiet', surah: 112, recite: [3], answer: 4, any: true },
  // "ان الذين امنوا" opens dozens of verses: the surah must still be the right one.
  { name: 'Any surah: "innal-ladhina", Al-Bayyinah 7, 8', surah: 98, recite: [7, 8], answer: null, any: true },
  // "from" cuts off the start of the first verse: only "walam yulad" is said.
  { name: 'Any surah: only "walam yulad", then quiet', surah: 112, recite: [3], from: 0.4, answer: 4, any: true },
];

const id = (surah, ayah) => `${String(surah).padStart(3, '0')}${String(ayah).padStart(3, '0')}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function recording(surah, ayah) {
  const file = join(cache, `${id(surah, ayah)}.mp3`);
  if (!existsSync(file)) {
    const url = `https://everyayah.com/data/Alafasy_128kbps/${id(surah, ayah)}.mp3`;
    let res;
    for (let tries = 1; !res; tries++) {
      res = await fetch(url).catch(async (err) => {
        if (tries === 4) throw err;
        await sleep(3000); // a slow connection: try again
      });
    }
    if (!res.ok) throw new Error(`could not download ${file}: ${res.status}`);
    await writeFile(file, Buffer.from(await res.arrayBuffer()));
  }
  return (await readFile(file)).toString('base64');
}

// Join the verses into one WAV file. Returns when the last verse ends.
async function makeMicrophone(page, { surah, recite, noise, from = 0 }, path) {
  const files = [];
  for (const ayah of recite) files.push(await recording(surah, ayah));
  const { pcm, end } = await page.evaluate(async (files, rate, gap, noise, from) => {
    const ctx = new OfflineAudioContext(1, 1, rate);
    const out = [];
    let n = 0;
    const room = () => (noise ? (Math.random() - 0.5) * 0.008 + (n % (2 * rate) < rate / 40 ? (Math.random() - 0.5) * 0.25 : 0) : 0);
    const quiet = (s) => { for (let i = 0; i < s * rate; i++, n++) out.push(room()); };
    let end = 0;
    quiet(1.5);
    for (const [index, f] of files.entries()) {
      const bytes = Uint8Array.from(atob(f), (c) => c.charCodeAt(0));
      const samples = (await ctx.decodeAudioData(bytes.buffer)).getChannelData(0);
      for (const x of samples.subarray(index === 0 ? Math.floor(samples.length * from) : 0)) { out.push(x + room()); n++; }
      end = n / rate;
      quiet(gap);
    }
    quiet(60);
    const pcm = new Int16Array(out.map((x) => Math.max(-1, Math.min(1, x)) * 32767));
    let bin = '';
    const b = new Uint8Array(pcm.buffer);
    for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
    return { pcm: btoa(bin), end };
  }, files, RATE, GAP, Boolean(noise), from);

  const data = Buffer.from(pcm, 'base64');
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  await writeFile(path, Buffer.concat([head, data]));
  return end;
}

const launch = (args = [], profile) =>
  puppeteer.launch({ executablePath: CHROME, headless: true, userDataDir: profile, protocolTimeout: 600000, args: ['--autoplay-policy=no-user-gesture-required', ...args] });

async function open(browser) {
  const page = await browser.newPage();
  await page.goto(SITE);
  await sleep(4000); // the in-browser version reloads itself once
  await page.waitForFunction(() => document.querySelector('#surah option') && !document.getElementById('listen').disabled, { timeout: 600000, polling: 500 });
  return page;
}

async function run(scenario) {
  const wav = join(cache, 'mic.wav');
  let browser = await launch();
  let page = await browser.newPage();
  const end = await makeMicrophone(page, scenario, wav);
  await browser.close();

  browser = await launch(['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}%noloop`], join(cache, 'profile'));
  try {
    page = await open(browser);
    await page.select('#surah', String(scenario.any ? 0 : scenario.surah));
    await sleep(500);
    await page.evaluate(() => {
      window.played = [];
      // The surah box goes back to "Any" when a surah is finished, so note the choice.
      setInterval(() => (window.chosen = Number(document.getElementById('surah').value) || window.chosen), 200);
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        window.played.push({ src: this.src, at: performance.now(), text: document.getElementById('status').textContent });
        return play.call(this);
      };
    });
    // DEBUG=1 shows what the local server heard and decided.
    if (process.env.DEBUG) {
      page.on('console', (m) => m.text().startsWith('DBG') && console.log(m.text()));
      page.on('response', async (r) => {
        if (!/\/api\/(find|follow)/.test(r.url())) return;
        const q = JSON.parse(r.request().postData());
        console.log('     ', r.url().split('/').pop(), `final=${q.final} position=${q.position} anywhere=${q.anywhere}`, await r.text());
      });
    }
    await page.click('#listen');
    const clicked = await page.evaluate(() => performance.now());
    await page.waitForFunction(() => window.played.length > 0, { timeout: (end + 25) * 1000 }).catch(() => {});
    const first = await page.evaluate(() => window.played[0] ?? null);
    const text = await page.$eval('#status', (e) => e.textContent);

    const got = first ? first.src.slice(-10, -4) : null;
    const want = scenario.answer ? id(scenario.surah, scenario.answer) : null;
    const delay = first ? ((first.at - clicked) / 1000 - end).toFixed(1) : null;
    // "Any surah" must also have found the right surah, not just stayed quiet.
    const found = !scenario.any || ((await page.$eval('#verse', (e) => e.textContent)).includes('﴿') && (await page.evaluate(() => window.chosen)) === scenario.surah);
    const voice = !first || first.src.includes('/Alafasy_'); // the default reciter
    const pass = got === want && voice && found && (!want || /Listen|repeat/.test(text));
    const verse = (x) => (x ? `verse ${Number(x.slice(3))}` : 'nothing');
    console.log(`${pass ? 'PASS' : 'FAIL'}  ${scenario.name}: played ${verse(got)} (expected ${verse(want)})${delay ? `, ${delay} s after the last verse ended` : ''}`);
    return pass;
  } finally {
    await browser.close();
  }
}

if (!CHROME) throw new Error('Chrome was not found; set CHROME_PATH');
await mkdir(cache, { recursive: true });
let server = null;
if (!process.env.SITE) {
  server = spawn(process.execPath, [join(root, 'server', 'server.js')], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
  await new Promise((resolve, reject) => {
    server.stdout.on('data', resolve);
    server.on('exit', () => reject(new Error('the server did not start')));
  });
}
let failed = 0;
let total = 0;
try {
  const only = process.env.ONLY ? new RegExp(process.env.ONLY) : /./;
  const chosen = SCENARIOS.filter((s) => only.test(s.name));
  total = chosen.length;
  for (const scenario of chosen) if (!(await run(scenario))) failed++;
} finally {
  server?.kill();
}
console.log(`${total - failed} of ${total} voice tests passed`);
process.exitCode = failed ? 1 : 0;
