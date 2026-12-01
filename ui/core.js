// Runs fetch-ctf-stats.js for the desktop app (main.js) and reads back the results.
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const replayReader = require('../replay-reader.js');
const replayDownload = require('../replay-download.js');

const ROOT = path.join(__dirname, '..');
const SCRIPT = path.join(ROOT, 'fetch-ctf-stats.js');
const PREVIEW_ROWS = 200;

// options: {
//   source: 'bulk-file' | 'bulk-download' | 'individual',
//   bulkFiles: [file, ...],                      (bulk-file only; may be empty when links are pasted)
//   euDelaySeconds,                              seconds between tagpro.eu requests (at least 2)
//   links, replayDelaySeconds, cookie,          pasted links (text), seconds between TagPro requests, the tagpro2 cookie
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
  const links = sortLinks(options.links);
  const files = options.source === 'bulk-file' ? options.bulkFiles : [];
  if (options.source === 'individual') args.push('site');
  else if (options.source === 'bulk-download') args.push('bulk', '--download');
  else if (files.length) {
    args.push('bulk');
    // many paths go in a file: a command line has a length limit
    if (files.length > 20) args.push('--bulk-list', tempFile('bulk-list.txt', files.join('\n')));
    else for (const file of files) args.push('--bulk', file);
  } else if (links.eu.length) args.push('site');          // pasted tagpro.eu links, one at a time
  else args.push('replay');                                 // only replay links
  args.push('--delay', String(Math.round(Math.max(2, Number(options.euDelaySeconds) || 2) * 1000)));
  if (links.replays.length) {
    args.push('--replays', tempFile('replays.txt', links.replays.join('\n')));
    args.push('--replay-delay', String(Math.round(Math.max(2, Number(options.replayDelaySeconds) || 5) * 1000)));
  }
  if (options.source !== 'individual' && options.mapsFile) args.push('--maps', options.mapsFile);
  if (options.source === 'bulk-file' && !files.length) {
    if (links.eu.length) args.push('--ids', tempFile('ids.txt', links.eu.join('\n')));
  } else if (options.selection === 'all') args.push('--all');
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
    // the cookie goes in the environment, never on the command line (which is shown in the log)
    env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', CTF_PROGRESS: '1', ...(options.cookie ? { TAGPRO2_COOKIE: options.cookie } : {}) },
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

// one chosen file: what it is (by what's inside, not its name), or why it can't be used: a replay, a
// tagpro.eu bulk file, a single tagpro.eu match, or something else / missing
function fileInfo(where) {
  const name = path.basename(where);
  try {
    if (!fs.statSync(where).isFile()) return { path: where, name, error: 'this is a folder, not a file' };
    const head = replayReader.peek(where, 400);
    let kind = null;
    if (replayReader.looksLikeReplay(head)) kind = 'TagPro replay';
    else if (/^\s*\{\s*"server"/.test(head)) kind = 'tagpro.eu match';
    else if (/^\s*\{\s*"\d+"\s*:/.test(head)) kind = 'tagpro.eu bulk file';
    if (!kind) return { path: where, name, error: 'not a TagPro replay or tagpro.eu match file' };
    return { path: where, name, kind };
  } catch (error) {
    return { path: where, name, error: error.code === 'ENOENT' ? 'file not found' : error.message };
  }
}

// the lines of pasted links: what each is (see replay-download.js classifyLine), counted, and the
// lines that are tagpro.eu matches and TagPro replays
function sortLinks(text) {
  const out = { eu: [], replays: [], unknown: [] };
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const what = replayDownload.classifyLine(line);
    (what ? (what.kind === 'eu' ? out.eu : out.replays) : out.unknown).push(line.trim());
  }
  return out;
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

module.exports = { startRun, downloadMaps, fileInfo, sortLinks };
