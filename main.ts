// Launch Radar v3 entry (Node 22, standard library only, deterministic).
// Reads the sealed snapshot, fits the value and odds models on traded peers,
// ranks every clean pre-token protocol, writes board.json + data.js, copies
// dashboard/ and screenshots/, then writes dossier.json with the vendored
// make.fun library.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { boardIssue, buildRadar, dataScript, parseSnapshot } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const here = fileURLToPath(new URL('.', import.meta.url));
function arg(name: string, fallback: string): string {
  const at = process.argv.indexOf(`--${name}`);
  if (at >= 0 && at + 1 < process.argv.length) return process.argv[at + 1]!;
  const eq = process.argv.find((a) => a.startsWith(`--${name}=`));
  return eq === undefined ? fallback : eq.slice(name.length + 3);
}
const inputArg = arg('input', '/input');
const inputFile = inputArg.endsWith('.json') ? inputArg : join(inputArg, 'snapshot.json');
if (!existsSync(inputFile)) {
  process.stderr.write(`launch radar: no snapshot at ${inputFile}\n`);
  process.exit(2);
}
const out = arg('output', process.env.MAKEFUN_OUTPUT_DIR ?? '/output');
const snapshot = parseSnapshot(readFileSync(inputFile, 'utf8'));
const radar = buildRadar(snapshot);
const issue = boardIssue(radar.board, snapshot);
if (issue !== null) {
  process.stderr.write(`launch radar: board refused: ${issue}\n`);
  process.exit(1);
}
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'board.json'), `${JSON.stringify({ rows: radar.board })}\n`);
writeFileSync(join(out, 'data.js'), dataScript(radar));
function copyFiles(from: string, to: string): string[] {
  if (!existsSync(from)) return [];
  mkdirSync(to, { recursive: true });
  const copied: string[] = [];
  for (const name of readdirSync(from)) {
    if (name.startsWith('.')) continue;
    const path = join(from, name);
    if (!statSync(path).isFile()) continue;
    copyFileSync(path, join(to, name));
    copied.push(name);
  }
  return copied;
}
copyFiles(join(here, 'dashboard'), join(out, 'dashboard'));
const shots = copyFiles(join(here, 'screenshots'), join(out, 'screenshots'));
if (shots.length < 3 || shots.length > 4) {
  process.stderr.write(`launch radar: screenshots/ holds ${shots.length} images, need 3-4\n`);
  process.exit(1);
}
const dossier = buildDossier(out, {
  text_max_bytes: 65536,
  screenshots: { max: 4, max_bytes: 524288 },
  dashboard: { max_files: 400, max_bytes: 4194304 },
});
writeFileSync(join(out, 'dossier.json'), dossier);
if (Buffer.byteLength(dossier) > 1572864) {
  process.stderr.write('launch radar: dossier over 1.5 MiB gate cap\n');
  process.exit(1);
}
const v = radar.meta.validation, o = radar.meta.odds_validation, l = radar.meta.lanes;
process.stdout.write(
  `launch radar: ${l.total} protocols = ${l.board} ranked pre-token (watchlist ${radar.meta.watchlist_covered}/${l.watchlist}) + ${l.recorded} token recorded + ${l.never} never ranked\n` +
  `launch radar: blind median miss x${v.missA.toFixed(2)}/x${v.missB.toFixed(2)} walk x${v.walk.toFixed(2)} vs simple x${v.simpleA.toFixed(2)}/x${v.simpleB.toFixed(2)} on ${v.peers} traded peers; odds Brier ${o.brierA.toFixed(3)}/${o.brierB.toFixed(3)}\n` +
  `launch radar: wrote board.json (${radar.board.length} rows), data.js, dashboard, screenshots (${shots.length}), dossier.json (${Buffer.byteLength(dossier)} bytes)\n`);
