import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runInThisContext } from 'node:vm';
import { buildDossier } from './vendor/makefun-board.ts';

type Opts = { input: string; output: string; skip: boolean };
const SHOTS = ['01-board.png', '02-detail.png', '03-filtered.png'];
function args(argv: string[]): Opts {
  let input = process.env.MAKEFUN_INPUT_PATH ?? (process.env.MAKEFUN_INPUT_DIR ? join(process.env.MAKEFUN_INPUT_DIR, 'snapshot.json') : '/input/snapshot.json');
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output'; let skip = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--input') input = argv[++i]!; else if (a.startsWith('--input=')) input = a.slice(8);
    else if (a === '--output') output = argv[++i]!; else if (a.startsWith('--output=')) output = a.slice(9); else if (a === '--skip-dossier') skip = true;
  }
  return { input: resolve(input), output: resolve(output), skip };
}
function put(path: string, value: string | Uint8Array) { writeFileSync(path, value, { mode: 0o644 }); chmodSync(path, 0o644); }
function copyTree(src: string, dst: string) {
  rmSync(dst, { recursive: true, force: true }); mkdirSync(dst, { recursive: true, mode: 0o755 }); chmodSync(dst, 0o755);
  for (const e of readdirSync(src, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.')) continue; const s = join(src, e.name); const d = join(dst, e.name);
    if (e.isDirectory()) copyTree(s, d); else put(d, readFileSync(s));
  }
}
function main() {
  const o = args(process.argv.slice(2)); const root = dirname(fileURLToPath(import.meta.url));
  const modelPath = join(root, 'dashboard', 'model.js'); runInThisContext(readFileSync(modelPath, 'utf8'), { filename: modelPath });
  const api = (globalThis as any).RadarModel; if (!api) throw new Error('RadarModel missing');
  const snapshot = JSON.parse(readFileSync(o.input, 'utf8')); const radar = api.runRadar(snapshot, api.DEFAULT_SCENARIO);
  mkdirSync(o.output, { recursive: true });
  put(join(o.output, 'board.json'), JSON.stringify({ as_of: radar.as_of, source: radar.source, floor_usd: radar.floor_usd, scenario: radar.scenario, digest: radar.digest, reconciliation: radar.audit, validation: { stageA: radar.stageA, stageB: radar.stageB, conformal: radar.conformal }, rows: radar.rows }, null, 2) + '\n');
  const compact = { as_of: snapshot.as_of, source: snapshot.source, floor_usd: snapshot.floor_usd, watchlist: snapshot.watchlist, protocols: snapshot.protocols };
  put(join(o.output, 'data.js'), `window.RADAR_SNAPSHOT=${JSON.stringify(compact)};window.RADAR_NODE_CHECK=${JSON.stringify({ digest: radar.digest, rowCount: snapshot.protocols.length, rankedCount: radar.rows.length, loocvFactor: radar.stageA.loocv_factor, ageHoldoutFactor: radar.stageA.age_holdout_factor, tokenPresenceBrier: radar.stageB.cv_brier })};\n`);
  copyTree(join(root, 'dashboard'), join(o.output, 'dashboard'));
  const dstShots = join(o.output, 'screenshots'); rmSync(dstShots, { recursive: true, force: true }); mkdirSync(dstShots, { recursive: true, mode: 0o755 }); chmodSync(dstShots, 0o755);
  for (const n of SHOTS) { const p = join(root, 'screenshots', n); if (existsSync(p)) put(join(dstShots, n), readFileSync(p)); }
  if (!o.skip) put(join(o.output, 'dossier.json'), buildDossier(o.output, { text_max_bytes: 65536, screenshots: { max: 4, max_bytes: 524288 }, dashboard: { max_files: 64, max_bytes: 1048576 } }));
}
main();
