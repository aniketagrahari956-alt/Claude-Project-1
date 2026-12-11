// MapLibre 6 loads its tile worker from a separate module file that bundlers
// don't emit; serve a copy from /public so the URL is stable.
import { copyFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkg = path.dirname(require.resolve('maplibre-gl/package.json'));
const out = path.resolve(import.meta.dirname, '../public/vendor');
mkdirSync(out, { recursive: true });
copyFileSync(path.join(pkg, 'dist/maplibre-gl-worker.mjs'), path.join(out, 'maplibre-gl-worker.mjs'));
console.log('copied maplibre worker → public/vendor/');
