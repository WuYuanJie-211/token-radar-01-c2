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
function verifyBoard(snapshot: any, radar: any) {
  const require = (condition: boolean, message: string) => { if (!condition) throw new Error(`Board verification: ${message}`); };
  const close = (actual: number, expected: number) => Number.isFinite(actual) && Math.abs(actual - expected) <= 0.02;
  const source = new Map<string, any>(snapshot.protocols.map((row: any) => [row.slug, row]));
  const watchlist = new Set<string>(snapshot.watchlist);
  const seen = new Set<string>();
  const rows = radar.rows;
  require(source.size === snapshot.protocols.length, 'duplicate source slugs');
  require(rows.length >= 100 && rows.length <= 4000, 'ranked universe outside gate limits');
  require(radar.audit.total === snapshot.protocols.length, 'source count does not reconcile');
  require(rows.length + radar.audit.live_total + radar.audit.excluded_total === radar.audit.total, 'cohort counts do not reconcile');
  let cleanOfflist = 0;
  let previous = Infinity;
  for (const [index, row] of rows.entries()) {
    const original = source.get(row.slug);
    require(!!original && !seen.has(row.slug), `missing or duplicate protocol ${row.slug}`);
    seen.add(row.slug);
    require(original.gecko_id === null && original.symbol === null && !(original.mcap_usd > 0), `${row.slug} already records a token`);
    require(row.rank === index + 1, `${row.slug} rank is not consecutive`);
    const value = row.conditional_implied_mcap_usd;
    require(Number.isFinite(value) && value > 0 && value <= 1e14, `${row.slug} MCap is outside gate limits`);
    require(value <= previous, `${row.slug} violates conditional MCap ordering`);
    require(row.implied_value_usd === value && row.implied_mcap_usd === value, `${row.slug} headline value changed its target`);
    previous = value;
    const quantiles = [row.p10_usd, row.p25_usd, row.p50_usd, row.p75_usd, row.p90_usd];
    require(quantiles.every((amount, i) => Number.isFinite(amount) && amount > 0 && (!i || amount >= quantiles[i - 1])), `${row.slug} quantiles are invalid`);
    require(Number.isFinite(row.token_presence_score) && row.token_presence_score >= 0 && row.token_presence_score <= 1, `${row.slug} presence score is invalid`);
    require(row.farm_plan.length >= 3 && row.farm_plan.length <= 12, `${row.slug} farm plan outside gate limits`);
    require(row.farm_steps.length === row.farm_plan.length, `${row.slug} farm text differs from costed plan`);
    require(row.farm_plan.every((step: any, i: number) => step.text === row.farm_steps[i] && step.text.length >= 20 && step.text.length <= 600), `${row.slug} farm step text is invalid`);
    require(row.farm_plan.every((step: any) => Number.isFinite(step.gas_usd) && step.gas_usd >= 0 && Number.isFinite(step.minutes) && step.minutes >= 0), `${row.slug} farm cost is invalid`);
    const gas = row.farm_plan.reduce((sum: number, step: any) => sum + step.gas_usd, 0);
    const minutes = row.farm_plan.reduce((sum: number, step: any) => sum + step.minutes, 0);
    require(close(row.total_gas_usd, gas) && row.total_minutes === minutes, `${row.slug} farm totals do not reconcile`);
    require(close(row.total_hours, minutes / 60), `${row.slug} labor duration does not reconcile`);
    const opportunity = radar.scenario.ticket * radar.scenario.tbillRate * radar.scenario.horizonDays / 365;
    require(close(row.opportunity_cost_usd, opportunity), `${row.slug} scenario horizon differs from cashflow`);
    require(close(row.net_usd, row.gross_drop_usd - gas - opportunity), `${row.slug} net cashflow does not reconcile`);
    require(close(row.net_per_hour, row.net_usd / Math.max(row.total_hours, 0.25)), `${row.slug} hourly return does not reconcile`);
    const ticket = '$' + Math.round(radar.scenario.ticket).toLocaleString('en-US');
    require([0, 2, 3].every(i => row.farm_steps[i].includes(ticket) && row.farm_steps[i].includes(`${radar.scenario.horizonDays}d`)), `${row.slug} playbook differs from scenario`);
    if (!watchlist.has(row.slug)) {
      require(!['CEX', 'Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC'].includes(row.category), `${row.slug} is an ineligible off-list product`);
      require(!/\b(wrapped|staked|staking)\b/i.test(row.name), `${row.slug} is an off-list wrapper`);
      cleanOfflist++;
    }
  }
  require([...watchlist].every(slug => seen.has(slug)), 'watchlist coverage is incomplete');
  require(cleanOfflist >= 100, 'fewer than 100 clean off-list protocols');
  require(radar.stageA.n === radar.audit.live_mcap, 'Stage A training count differs from MCap cohort');
  require(radar.stageB.n === rows.length + radar.audit.live_total, 'Stage B training count differs from token-presence cohort');
}
function main() {
  const o = args(process.argv.slice(2)); const root = dirname(fileURLToPath(import.meta.url));
  const modelPath = join(root, 'dashboard', 'model.js'); runInThisContext(readFileSync(modelPath, 'utf8'), { filename: modelPath });
  const api = (globalThis as any).RadarModel; if (!api) throw new Error('RadarModel missing');
  const snapshot = JSON.parse(readFileSync(o.input, 'utf8')); const radar = api.runRadar(snapshot, api.DEFAULT_SCENARIO);
  verifyBoard(snapshot, radar);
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
