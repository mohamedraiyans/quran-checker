// Builds the in-browser version into site/: plain files that any static host,
// such as GitHub Pages, can serve.

import { cp, mkdir, rm, copyFile, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const site = join(root, 'site');
const ortDist = join(root, 'node_modules', 'onnxruntime-web', 'dist');

await rm(site, { recursive: true, force: true });
await cp(join(root, 'public'), site, { recursive: true });
for (const name of ['api.js', 'isolate.js', 'isolate-sw.js']) {
  await copyFile(join(root, 'web', name), join(site, name));
}
const page = await readFile(join(site, 'index.html'), 'utf8');
await writeFile(join(site, 'index.html'), page.replace('<script src="app.js"', '<script src="isolate.js"></script>\n  <script src="app.js"'));
await build({
  entryPoints: [join(root, 'web', 'engine-worker.js')],
  outfile: join(site, 'engine-worker.js'),
  bundle: true,
  format: 'esm',
  platform: 'browser',
  external: ['node:*'],
  minify: true,
});
await mkdir(join(site, 'data'), { recursive: true });
await copyFile(join(root, 'data', 'quran.json'), join(site, 'data', 'quran.json'));
await mkdir(join(site, 'ort'), { recursive: true });
for (const name of ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) {
  await copyFile(join(ortDist, name), join(site, 'ort', name));
}
console.log(`built ${site}`);
