// Runs fetch-ctf-stats.js for the desktop app (main.js) and reads back the results.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'fetch-ctf-stats.js');
const PREVIEW_ROWS = 200;

// options: {
//   source: 'bulk-file' | 'bulk-download' | 'individual',
//   bulkFiles: [file, ...],                      (bulk-file only)
//   mapsFile,                                    (both bulk sources; may be empty)
//   selection: 'all' | 'range' | 'list',         ('all' only with bulk-file)
//   rangeFirst, rangeLast, idList,
//   perMatchFile, combinedFile,                   (either may be empty, not both)
//   aliases: [{ main, alts }],
//   filters: [[{ column, op, value }, ...], ...]   (boxes of "and" conditions, "or" between boxes)
// }
// onEvent(type, data) gets 'log' { text }, 'progress' { seen, total, bytesRead, bytesTotal } and 'done' { exitCode, stopped, ... }
function startRun(options, onEvent) {
  const tempFiles = [];
  const tempFile = (name, text) => {
    const file = path.join(os.tmpdir(), `ctf-stats-${process.pid}-${Date.now()}-${name}`);
    fs.writeFileSync(file, text);
    tempFiles.push(file);
    return file;
  };

  const args = [SCRIPT];
  if (options.source === 'individual') args.push('site');
  else if (options.source === 'bulk-download') args.push('bulk', '--download');
  else {
    args.push('bulk');
    // many paths (some matches x-ed out of a folder) go in a file: a command line has a length limit
    if (options.bulkFiles.length > 20) args.push('--bulk-list', tempFile('bulk-list.txt', options.bulkFiles.join('\n')));
    else for (const file of options.bulkFiles) args.push('--bulk', file);
  }
  if (options.source !== 'individual' && options.mapsFile) args.push('--maps', options.mapsFile);
  if (options.selection === 'all') args.push('--all');
  else if (options.selection === 'range') args.push(`${options.rangeFirst}-${options.rangeLast}`);
  else args.push('--ids', tempFile('ids.txt', options.idList));
  if (options.perMatchFile) args.push('--out', options.perMatchFile);
  else args.push('--no-matches');
  if (options.combinedFile) args.push('--totals', options.combinedFile);
  if (options.aliases && options.aliases.length) args.push('--aliases', tempFile('aliases.json', JSON.stringify(options.aliases)));
  if (options.filters && options.filters.length) args.push('--filter', tempFile('filters.json', JSON.stringify(options.filters)));

  // process.execPath is Electron; ELECTRON_RUN_AS_NODE makes it run the script as plain Node
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CTF_PROGRESS: '1' },
  });

  let partialLine = '';
  // row counts from the script's summary lines, so big output files don't have to be read through
  const counted = {};
  child.stdout.on('data', (chunk) => onEvent('log', { text: chunk.toString() }));
  child.stderr.on('data', (chunk) => {
    const lines = (partialLine + chunk.toString()).split('\n');
    partialLine = lines.pop();
    for (const line of lines) {
      const progress = line.match(/^@progress (\d+) (\d+)(?: (\d+) (\d+))?$/);
      if (progress) {
        onEvent('progress', { seen: Number(progress[1]), total: Number(progress[2]), bytesRead: Number(progress[3] || 0), bytesTotal: Number(progress[4] || 0) });
      }
      else {
        const rows = line.match(/^\d+ match\(es\), (\d+) player rows/), players = line.match(/^(\d+) players -> /);
        if (rows) counted.perMatch = Number(rows[1]);
        if (players) counted.combined = Number(players[1]);
        onEvent('log', { text: line + '\n' });
      }
    }
  });
  child.on('error', (error) => onEvent('log', { text: error.message + '\n' }));
  child.on('close', (exitCode, signal) => {
    if (partialLine) onEvent('log', { text: partialLine + '\n' });
    for (const file of tempFiles) fs.rm(file, { force: true }, () => {});
    const result = { exitCode, stopped: signal === 'SIGTERM', perMatchFile: options.perMatchFile, combinedFile: options.combinedFile };
    if (exitCode === 0) {
      if (options.perMatchFile) result.perMatch = readPreview(options.perMatchFile, counted.perMatch);
      if (options.combinedFile) result.combined = readPreview(options.combinedFile, counted.combined);
    }
    onEvent('done', result);
  });

  const shownArgs = args.slice(1).map((arg) => (tempFiles.includes(arg) ? '<temp file>' : arg));
  return { child, command: 'node fetch-ctf-stats.js ' + shownArgs.join(' ') };
}

// the first rows of a results file, reading only its start (output files can be gigabytes):
// { columns, rows, totalRows }. JSON files are written one row per line, so they're read the same way.
function readPreview(file, rowCount) {
  try {
    const lines = firstLines(file, PREVIEW_ROWS + 2);
    // rows = lines less the header (CSV) or the [ and ] lines (JSON)
    const totalLines = rowCount !== undefined ? rowCount + (file.endsWith('.json') ? 2 : 1) : countLines(file);
    if (file.endsWith('.json')) {
      const records = lines.filter((line) => line.startsWith('{')).slice(0, PREVIEW_ROWS)
        .map((line) => JSON.parse(line.replace(/,$/, '')));
      const columns = records.length ? Object.keys(records[0]) : [];
      return { columns, rows: records.map((record) => columns.map((column) => record[column])), totalRows: Math.max(0, totalLines - 2) };
    }
    const columns = splitCsvLine(lines[0] || '');
    return { columns, rows: lines.slice(1, PREVIEW_ROWS + 1).map(splitCsvLine), totalRows: Math.max(0, totalLines - 1) };
  } catch (error) {
    return { error: error.message };
  }
}

function firstLines(file, howMany) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(4 << 20);
    const length = fs.readSync(fd, buffer, 0, buffer.length, 0);
    return buffer.toString('utf8', 0, length).split('\n').filter((line) => line !== '').slice(0, howMany);
  } finally {
    fs.closeSync(fd);
  }
}

function countLines(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buffer = Buffer.alloc(4 << 20);
    let count = 0, length;
    while ((length = fs.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      for (let at = buffer.indexOf(10); at >= 0 && at < length; at = buffer.indexOf(10, at + 1)) count++;
    }
    return count;
  } finally {
    fs.closeSync(fd);
  }
}

// one CSV line into cells ("quoted, values" allowed)
function splitCsvLine(line) {
  const cells = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted && c === '"' && line[i + 1] === '"') { cell += '"'; i++; }
    else if (c === '"') quoted = !quoted;
    else if (c === ',' && !quoted) { cells.push(cell); cell = ''; }
    else cell += c;
  }
  cells.push(cell);
  return cells;
}

// what an added file or folder holds, as a tree for the list in the window, by the same rules as
// fetch-ctf-stats.js: in a folder, single matches named <id>.json and bulk files named like
// bulk_4174512_4244514.json(.gz); a file chosen on its own is read whatever its name.
// Only names and the first bytes of each <id>.json are read, so a big folder is quick.
//   folder: { kind: 'folder', path, name, matches, bulkFiles, children: [...] }   (empty folders left out)
//   match:  { kind: 'match', path, name, id }
//   bulk:   { kind: 'bulk', path, name, first, last }   (first/last null when the name doesn't say)
const SINGLE_NAME = /^(\d+)\.json$/;
const BULK_NAME = /_(\d+)_(\d+)\.json(\.gz)?$/;

function isSingleMatch(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(16);
    const n = fs.readSync(fd, head, 0, 16, 0);
    fs.closeSync(fd);
    return /^\s*\{\s*"server"/.test(head.toString('utf8', 0, n));
  } catch {
    return false;
  }
}

function scanFile(file, direct) {
  const name = path.basename(file);
  const single = name.match(SINGLE_NAME);
  if (single && isSingleMatch(file)) return { kind: 'match', path: file, name, id: Number(single[1]) };
  const bulk = name.match(BULK_NAME);
  if (bulk) return { kind: 'bulk', path: file, name, first: Number(bulk[1]), last: Number(bulk[2]) };
  return direct ? { kind: 'bulk', path: file, name, first: null, last: null } : null;
}

function scanFolder(dir) {
  const node = { kind: 'folder', path: dir, name: path.basename(dir), matches: 0, bulkFiles: 0, children: [] };
  const entries = fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  for (const e of entries) {
    const p = path.join(dir, e.name);
    const child = e.isDirectory() ? scanFolder(p) : e.isFile() ? scanFile(p, false) : null;
    if (!child || (child.kind === 'folder' && !child.children.length)) continue;
    node.children.push(child);
    node.matches += child.kind === 'folder' ? child.matches : child.kind === 'match' ? 1 : 0;
    node.bulkFiles += child.kind === 'folder' ? child.bulkFiles : child.kind === 'bulk' ? 1 : 0;
  }
  return node;
}

function scanSource(where) {
  try {
    return fs.statSync(where).isDirectory() ? scanFolder(where) : scanFile(where, true);
  } catch (error) {
    return { kind: 'folder', path: where, name: path.basename(where), matches: 0, bulkFiles: 0, children: [], error: error.message };
  }
}

// downloads tagpro.eu's maps file (one request) to `file`; returns { maps } or { error }
async function downloadMaps(file) {
  try {
    const response = await fetch('https://tagpro.eu/data/?bulk=maps', {
      headers: { 'User-Agent': 'bambitp-ctf-stats/1.0 (one request at a time; see https://tagpro.eu/?science)' },
    });
    if (!response.ok) return { error: `tagpro.eu answered ${response.status}` };
    const text = await response.text();
    const maps = Object.keys(JSON.parse(text)).length;   // make sure it's really the maps file
    fs.writeFileSync(file, text);
    return { maps };
  } catch (error) {
    return { error: error.message };
  }
}

module.exports = { startRun, downloadMaps, scanSource };
