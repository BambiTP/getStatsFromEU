// replay-reader.js - turns a TagPro replay recording (.ndjson or .ndjson.gz, the file tagpro.koalabeast.com
// serves at /replays/gameFile) into the same decoded match that decoder.js makes from a tagpro.eu match,
// so fetch-ctf-stats.js can work out the stats from either.
//
// A recording is one JSON array per line: [milliseconds, type, payload]. Unlike tagpro.eu it has no list of
// events: each player's running counters (s-grabs, s-pops, ...) and flag/powerup states arrive in "p"
// lines, and every event here is rebuilt from the moment a counter goes up. What a recording can't give:
//   - prevent: only counted in whole seconds, so the start and end of each stretch are about a second off
//   - button and block: not recorded at all (left at 0)
//   - tagpro.eu's match id (a replay is identified by its uuid)
const fs = require('fs');
const zlib = require('zlib');

const FPS = 60;
const POWER = { jukeJuice: 1, bomb: 2, tagpro: 4, speed: 8 };   // decoder.js Power: jj, rolling bomb, tagpro, top speed
const FAR_AWAY = -1e6;          // a pop whose position is unknown: nowhere near any flag
const POSITION_UNIT = 100;
const SHIFT = Number(process.env.SPLAT_SHIFT || 0);      // a recording's rx/ry are in hundreds of pixels

// is this text the start of a replay recording? (looks inside; the file's name doesn't matter)
function looksLikeReplay(text) {
  return /^\s*\[\s*\d+\s*,\s*"[A-Za-z-]+"\s*,/.test(text) && /"recorder-metadata"|"clientInfo"|"connect"|"map"/.test(text.slice(0, 400));
}

function readText(file) {
  const bytes = fs.readFileSync(file);
  return (bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes) : bytes).toString('utf8');
}

// the first bytes of a file as text (gunzipped when it is gzip), for telling file types apart
function peek(file, length = 600) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(8192);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    const bytes = head.subarray(0, n);
    // a cut-off gzip stream still gives what was read when flushed this way
    const text = bytes[0] === 0x1f && bytes[1] === 0x8b ? zlib.gunzipSync(bytes, { finishFlush: zlib.constants.Z_SYNC_FLUSH }) : bytes;
    return text.toString('utf8', 0, length);
  } catch {
    return '';
  } finally {
    fs.closeSync(fd);
  }
}

// a recording's map tiles (stored one column at a time) as rows, numbered as tagpro.eu does where it
// matters here: the red flag is 30, the blue flag 40
function convertTiles(columns) {
  const rows = [];
  for (let y = 0; y < (columns[0] || []).length; y++) {
    rows.push(columns.map((column) => (column[y] === 3 ? 30 : column[y] === 4 ? 40 : column[y])));
  }
  return rows;
}

const frame = (ms, start) => Math.max(0, Math.round(((ms - start) * FPS) / 1000));

// parses one recording. Returns { id, match } where match is what decoder.processMatch gives for a
// tagpro.eu match (see the fields fetch-ctf-stats.js reads), or { error }
function readReplay(file) {
  let text;
  try { text = readText(file); } catch (error) { return { error: error.message }; }
  const records = [];
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    try {
      const rec = JSON.parse(line);
      if (Array.isArray(rec) && rec.length >= 3) records.push(rec);
    } catch { /* a cut-off last line */ }
  }
  const metaRecord = records.find((r) => r[1] === 'recorder-metadata');
  if (!metaRecord) return { error: 'not a TagPro replay (no recorder-metadata line)' };
  const meta = metaRecord[2];
  const mapRecord = records.find((r) => r[1] === 'map');
  const startRecord = records.find((r) => r[1] === 'time' && r[2] && r[2].state === 1);
  const endRecord = records.find((r) => r[1] === 'end');
  if (!mapRecord) return { error: 'the replay has no map' };
  if (!startRecord) return { error: 'the game never started' };
  const start = startRecord[0];
  const endMs = endRecord ? endRecord[0] : start + (meta.duration || 0);
  const duration = frame(endMs, start);

  // ---- walk the recording, one player (by name) at a time. A slot id is not a player: someone who
  // rejoins gets a new slot that carries on their running counters.
  const slotName = new Map();
  const players = new Map();       // name -> state
  const order = [];
  const get = (name) => {
    let p = players.get(name);
    if (!p) {
      p = { name, auth: false, score: 0, team: 0, startTeam: 0, started: false, prev: {}, powers: {}, pos: [null, null],
        events: [], prevent: [], seen: false, inGame: false };
      players.set(name, p);
      order.push(p);
    }
    return p;
  };
  const RANK = { join: 0, switch: 0, return: 1, tag: 2, grab: 3, capture: 4, powerup: 5, duplicatePowerup: 5, powerdown: 5,
    startPrevent: 6, stopPrevent: 6, drop: 7, pop: 7, quit: 8, end: 9 };
  const push = (p, ms, event) => {
    if (ms < start) return;
    event.time = frame(ms, start);
    event.team = event.team ?? p.team;
    event.rank = RANK[event.type] ?? 5;
    p.events.push(event);
  };
  const COUNTERS = ['s-grabs', 's-captures', 's-drops', 's-pops', 's-tags', 's-returns', 's-powerups', 's-prevent'];
  let started = false;

  for (const [ms, kind, payload] of records) {
    if (!started && ms >= start) {
      // the game starts: whoever is on a team now starts on it
      started = true;
      for (const p of order) { if (p.team === 1 || p.team === 2) { p.startTeam = p.team; p.inGame = true; } p.started = true; }
    }
    if (kind === 'playerLeft') {
      const name = slotName.get(payload);
      const p = name && players.get(name);
      if (p && started && ms <= endMs && (p.team === 1 || p.team === 2)) {
        push(p, ms, { type: 'quit', team: p.team });
        p.team = 0;
      } else if (p && !started) p.team = 0;
      continue;
    }
    if (kind !== 'p') continue;
    for (const entry of Array.isArray(payload) ? payload : [payload]) {
      if (!entry || typeof entry !== 'object' || entry.id === undefined) continue;
      if (entry.name !== undefined) slotName.set(entry.id, entry.name);
      const name = slotName.get(entry.id);
      if (name === undefined) continue;
      const p = get(name);
      if (entry.auth !== undefined) p.auth = !!entry.auth;
      if (entry.score !== undefined) p.score = entry.score;
      if ('rx' in entry) p.pos[0] = entry.rx;
      if ('ry' in entry) p.pos[1] = entry.ry;

      // team: joining, switching
      if ('team' in entry) {
        const team = entry.team === 1 || entry.team === 2 ? entry.team : 0;
        if (started && team !== p.team) {
          if (!p.team && team) { p.team = team; p.inGame = true; push(p, ms, { type: 'join', team }); }
          else if (p.team && team) { p.team = team; push(p, ms, { type: 'switch', team }); }
          else if (p.team && !team) { push(p, ms, { type: 'quit', team: p.team }); p.team = 0; }
        } else p.team = team;
        if (!started && team) p.inGame = true;
      }

      // counters: new events each time one goes up (the first sighting continues an old total, never a fresh batch)
      const inc = {};
      for (const c of COUNTERS) {
        if (!(c in entry)) continue;
        const was = p.prev[c];
        const now = entry[c];
        inc[c] = was === undefined ? (started ? now : 0) : Math.max(0, now - was);
        if (was === undefined && !started) inc[c] = 0;
        p.prev[c] = Math.max(now, was || 0);
      }

      // powerup states going on / off
      const on = [], off = [];
      for (const [key, bit] of Object.entries(POWER)) {
        if (!(key in entry)) continue;
        const now = !!entry[key];
        if (now && !p.powers[key]) on.push(bit);
        else if (!now && p.powers[key]) off.push(bit);
        p.powers[key] = now;
      }

      if (!started) continue;
      const here = (type, extra) => push(p, ms, { type, ...extra, x: p.pos[0], y: p.pos[1] });
      for (let i = 0; i < (inc['s-returns'] || 0); i++) here('return');
      for (let i = 0; i < Math.max(0, (inc['s-tags'] || 0) - (inc['s-returns'] || 0)); i++) here('tag');
      for (let i = 0; i < (inc['s-grabs'] || 0); i++) here('grab');
      for (let i = 0; i < (inc['s-captures'] || 0); i++) here('capture');
      if (inc['s-powerups']) {
        let left = inc['s-powerups'];
        for (const bit of on) { if (left > 0) { here('powerup', { power: bit }); left--; } }
        for (; left > 0; left--) here('duplicatePowerup');
      }
      for (const bit of off) here('powerdown', { power: bit });
      for (let i = 0; i < (inc['s-drops'] || 0); i++) here('drop');
      for (let i = 0; i < Math.max(0, (inc['s-pops'] || 0) - (inc['s-drops'] || 0)); i++) here('pop');
      if (inc['s-prevent']) p.prevent.push(ms);
    }
  }

  // prevent: the counter goes up once a second, so a run of increments about a second apart is one stretch
  for (const p of order) {
    let from = null, last = null;
    const close = () => {
      if (from === null) return;
      push(p, from, { type: 'startPrevent' });
      push(p, last, { type: 'stopPrevent' });
      from = null;
    };
    for (const ms of p.prevent) {
      if (last !== null && ms - last > 1600) close();
      if (from === null) from = Math.max(start, ms - 1000);
      last = ms;
    }
    close();
  }

  // ---- the decoded match
  const gamePlayers = [];
  for (const p of order) {
    if (!p.inGame) continue;
    p.events.sort((a, b) => a.time - b.time || a.rank - b.rank);
    // a player still on a team when the recording ends leaves at the end
    const events = p.events.map(({ rank, ...e }) => e);
    events.push({ type: 'end', time: duration, team: p.team });
    gamePlayers.push({ name: p.name, auth: p.auth, score: p.score, points: 0, team: p.startTeam, events, _pos: p.pos });
  }

  // each team's splats, in the order of that team's pops (drops included), as the fetch script reads them
  const teams = [1, 2].map((side) => {
    const pops = [];
    gamePlayers.forEach((p, idx) => p.events.forEach((e) => {
      if ((e.type === 'pop' || e.type === 'drop') && e.team === side) pops.push({ time: e.time, idx, x: e.x, y: e.y });
    }));
    pops.sort((a, b) => a.time - b.time || a.idx - b.idx);
    const t = meta.teams && meta.teams[side === 1 ? 'red' : 'blue'];
    return {
      name: t && t.name !== undefined ? t.name : side === 1 ? 'Red' : 'Blue',
      score: t && t.score !== undefined ? t.score : 0,
      splats: [{ splats: pops.map((s) => ({ x: s.x == null ? FAR_AWAY : Math.round(s.x * POSITION_UNIT) + SHIFT, y: s.y == null ? FAR_AWAY : Math.round(s.y * POSITION_UNIT) + SHIFT })) }],
    };
  });
  for (const p of gamePlayers) delete p._pos;

  const info = mapRecord[2].info || {};
  const timeLimit = Math.round((startRecord[2].time || 0) / 60000);
  const host = String(meta.serverHostname || '');
  const match = {
    replay: true,
    id: meta.uuid,
    date: Math.floor((meta.started || 0) / 1000),
    duration,
    timeLimit: timeLimit || undefined,
    finished: !!meta.finished,
    group: meta.private ? 1 : 0,
    official: 0,
    server: host,
    map: { name: info.name || meta.mapName || '', author: info.author || '', type: meta.mapType || 'ctf', tiles: convertTiles(mapRecord[2].tiles) },
    players: gamePlayers,
    teams,
  };
  return { id: meta.uuid, match };
}

module.exports = { readReplay, looksLikeReplay, peek };
