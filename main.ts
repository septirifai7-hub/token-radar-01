// Token Launch Radar — entrypoint for the make.fun bounty token-radar-01.
//
// Reads the sealed snapshot (/input/snapshot.json by default), ranks the
// pre-token protocols by implied value with lib/model.ts, writes the ranked
// board (board.json) and the dashboard's data (data.js), copies dashboard/
// and screenshots/ into the output directory, and writes dossier.json with
// the vendor dossier library.
//
// Node 22, standard library only. No network, no clock, no randomness: two
// runs over the same snapshot and the same repository write identical bytes.

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSnapshot, buildRadar, boardIssue, dataScript } from './lib/model.ts';
import { buildDossier, DossierError } from './vendor/makefun-board.ts';

const TEXT_MAX_BYTES = 65536;
const SCREENSHOT_CAPS = { max: 4, max_bytes: 524288 };
const IMAGE_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;
const DOSSIER_GATE_MAX_BYTES = 1572864;
const SCREENSHOT_PIXELS = { max_long_side: 1440, min_short_side: 800 };

// The repo root is the directory holding this file; dashboard/ and
// screenshots/ live beside it.
const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

function fail(message: string, code: number): never {
  process.stderr.write(`${message}\n`);
  process.exit(code);
}

/** Parse `--flag value` and `--flag=value` arguments. */
function parseArgs(argv: string[]): { input: string; output: string } {
  let input = '/input';
  let output = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '--input') {
      const value = argv[++i];
      if (value === undefined) fail('token radar: --input needs a value', 2);
      input = value;
    } else if (arg.startsWith('--input=')) {
      input = arg.slice('--input='.length);
    } else if (arg === '--output') {
      const value = argv[++i];
      if (value === undefined) fail('token radar: --output needs a value', 2);
      output = value;
    } else if (arg.startsWith('--output=')) {
      output = arg.slice('--output='.length);
    } else {
      fail(`token radar: unknown argument ${arg}`, 2);
    }
  }
  return { input, output };
}

/** The snapshot file for an --input value: the file itself when it ends in .json, else snapshot.json inside it. */
function snapshotPath(input: string): string {
  return input.endsWith('.json') ? input : join(input, 'snapshot.json');
}

/**
 * Copy the top-level regular files of one directory into another, in name
 * order. Names starting with '.' are skipped, and directories inside are
 * skipped (only top-level files are copied). Returns the written files.
 */
function copyTopLevelFiles(srcDir: string, destDir: string): { path: string; bytes: number }[] {
  let entries;
  try {
    entries = readdirSync(srcDir, { withFileTypes: true });
  } catch {
    fail(`token radar: cannot read ${srcDir}`, 1);
  }
  mkdirSync(destDir, { recursive: true });
  const written: { path: string; bytes: number }[] = [];
  const names = entries
    .filter((entry) => entry.isFile() && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort();
  for (const name of names) {
    const src = join(srcDir, name);
    const dest = join(destDir, name);
    const bytes = readFileSync(src);
    writeFileSync(dest, bytes);
    written.push({ path: dest, bytes: bytes.length });
  }
  return written;
}

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return bytes.length >= magic.length && magic.every((b, i) => bytes[i] === b);
}

/**
 * The pixel dimensions of a whole PNG or JPEG, or null when the bytes are
 * not a whole image of either kind. PNG dimensions come from the IHDR chunk
 * (bytes 16..24, big-endian); JPEG dimensions come from the first SOF0/SOF2
 * marker. A PNG must end with its IEND chunk and a JPEG with its EOI marker.
 */
function imageDimensions(bytes: Uint8Array): { width: number; height: number } | null {
  if (startsWith(bytes, PNG_MAGIC)) {
    if (bytes.length < 33) return null;
    // IHDR: length (4) + 'IHDR' (4) at 8..16, then width and height.
    if (bytes[12] !== 0x49 || bytes[13] !== 0x48 || bytes[14] !== 0x44 || bytes[15] !== 0x52) return null;
    const width = (bytes[16]! << 24) | (bytes[17]! << 16) | (bytes[18]! << 8) | bytes[19]!;
    const height = (bytes[20]! << 24) | (bytes[21]! << 16) | (bytes[22]! << 8) | bytes[23]!;
    if (width <= 0 || height <= 0) return null;
    // A whole PNG ends with the 12-byte IEND chunk: length 0, 'IEND', CRC.
    const tail = bytes.subarray(bytes.length - 12);
    if (tail[0] !== 0 || tail[1] !== 0 || tail[2] !== 0 || tail[3] !== 0) return null;
    if (tail[4] !== 0x49 || tail[5] !== 0x45 || tail[6] !== 0x4e || tail[7] !== 0x44) return null;
    return { width, height };
  }
  if (startsWith(bytes, JPEG_MAGIC)) {
    if (bytes.length < 4 || bytes[bytes.length - 2] !== 0xff || bytes[bytes.length - 1] !== 0xd9) return null;
    let offset = 2;
    while (offset + 1 < bytes.length) {
      if (bytes[offset] !== 0xff) return null;
      // Skip 0xFF fill bytes: a marker is the first non-0xFF byte after them.
      while (offset + 1 < bytes.length && bytes[offset] === 0xff && bytes[offset + 1] === 0xff) offset++;
      if (offset + 1 >= bytes.length) return null;
      const marker = bytes[offset + 1]!;
      // Markers with no payload: SOI (already consumed), RSTn, TEM, EOI.
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9)) {
        offset += 2;
        continue;
      }
      if (offset + 4 > bytes.length) return null;
      const length = (bytes[offset + 2]! << 8) | bytes[offset + 3]!;
      if (length < 2 || offset + 2 + length > bytes.length) return null;
      if (marker === 0xc0 || marker === 0xc2) {
        // SOF: length (2), precision (1), height (2), width (2).
        if (length < 7) return null;
        const height = (bytes[offset + 5]! << 8) | bytes[offset + 6]!;
        const width = (bytes[offset + 7]! << 8) | bytes[offset + 8]!;
        if (width <= 0 || height <= 0) return null;
        return { width, height };
      }
      offset += 2 + length;
    }
    return null;
  }
  return null;
}

function main(): void {
  const { input, output } = parseArgs(process.argv.slice(2));
  const inputFile = snapshotPath(input);
  if (!existsSync(inputFile) || !statSync(inputFile).isFile()) {
    fail(
      `token radar: no snapshot at ${inputFile}: pass --input <snapshot.json|directory> or mount the sealed /input`,
      2,
    );
  }

  const raw = readFileSync(inputFile, 'utf8');
  let snapshot: { protocols: unknown[]; watchlist: unknown[] };
  try {
    snapshot = parseSnapshot(raw);
  } catch (error) {
    fail(`token radar: cannot parse snapshot: ${error instanceof Error ? error.message : String(error)}`, 1);
  }
  const built = buildRadar(snapshot);
  const board = (built as { board?: unknown }).board;
  const radarData = (built as { radar?: unknown }).radar;
  if (!Array.isArray(board)) {
    fail('token radar: buildRadar returned no board rows', 1);
  }
  if (radarData === undefined || radarData === null) {
    fail('token radar: buildRadar returned no radar data', 1);
  }
  const issue = boardIssue(board, snapshot);
  if (issue !== null && issue !== undefined) {
    fail(`token radar: the model wrote a board the gate refuses: ${issue}`, 1);
  }

  mkdirSync(output, { recursive: true });
  const written: { path: string; bytes: number }[] = [];

  const boardPath = join(output, 'board.json');
  const boardBytes = Buffer.from(`${JSON.stringify({ rows: board })}\n`, 'utf8');
  writeFileSync(boardPath, boardBytes);
  written.push({ path: boardPath, bytes: boardBytes.length });

  const dataPath = join(output, 'data.js');
  const script = dataScript(radarData);
  const dataBytes = typeof script === 'string' ? Buffer.from(script, 'utf8') : Buffer.from(script as Uint8Array);
  writeFileSync(dataPath, dataBytes);
  written.push({ path: dataPath, bytes: dataBytes.length });

  const dashboardWritten = copyTopLevelFiles(join(REPO_ROOT, 'dashboard'), join(output, 'dashboard'));
  written.push(...dashboardWritten);
  const screenshotWritten = copyTopLevelFiles(join(REPO_ROOT, 'screenshots'), join(output, 'screenshots'));
  written.push(...screenshotWritten);

  if (screenshotWritten.length < 3) {
    fail(`token radar: screenshots/ holds ${screenshotWritten.length} files, need at least 3`, 1);
  }
  for (const file of screenshotWritten) {
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    if (!IMAGE_NAME.test(name)) {
      fail(`token radar: screenshots/${name}: a name is letters, digits and . _ -, 1 to 128 characters, not starting with . or -`, 1);
    }
  }

  let dossier: Uint8Array;
  try {
    dossier = buildDossier(output, {
      text_max_bytes: TEXT_MAX_BYTES,
      screenshots: SCREENSHOT_CAPS,
      dashboard: { max_files: 400, max_bytes: 4194304 },
    });
  } catch (error) {
    if (error instanceof DossierError) fail(`token radar: ${error.message}`, 1);
    throw error;
  }
  const dossierPath = join(output, 'dossier.json');
  writeFileSync(dossierPath, dossier);
  written.push({ path: dossierPath, bytes: dossier.length });

  if (dossier.length > DOSSIER_GATE_MAX_BYTES) {
    fail(`token radar: dossier.json is ${dossier.length} bytes, over the ${DOSSIER_GATE_MAX_BYTES} gate`, 1);
  }
  for (const file of screenshotWritten) {
    const bytes = readFileSync(file.path);
    const dims = imageDimensions(bytes);
    const name = file.path.slice(file.path.lastIndexOf('/') + 1);
    if (dims === null) {
      fail(`token radar: screenshots/${name} is not a whole PNG or JPEG`, 1);
    }
    const longSide = Math.max(dims.width, dims.height);
    const shortSide = Math.min(dims.width, dims.height);
    if (longSide > SCREENSHOT_PIXELS.max_long_side || shortSide < SCREENSHOT_PIXELS.min_short_side) {
      fail(
        `token radar: screenshots/${name} is ${dims.width}x${dims.height}, long side over ${SCREENSHOT_PIXELS.max_long_side} or short side under ${SCREENSHOT_PIXELS.min_short_side}`,
        1,
      );
    }
  }

  const protocolCount = Array.isArray(snapshot.protocols) ? snapshot.protocols.length : 0;
  const watchlistCount = Array.isArray(snapshot.watchlist) ? snapshot.watchlist.length : 0;
  process.stdout.write(`token radar: ${protocolCount} protocols, ${watchlistCount} on the watchlist, ${board.length} rows scored\n`);
  for (const file of written) {
    process.stdout.write(`wrote ${file.path} (${file.bytes} bytes)\n`);
  }
}

main();
