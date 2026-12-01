// replay-download.js - downloads replay recordings from tagpro.koalabeast.com into the cache folder.
//
// TagPro's servers are VERY strict about request rates: too many requests too fast gets a 429 ("too
// many requests") and a block that can last an hour or more. So this waits between every request,
// asks for one thing at a time, and stops at the first refusal (403, 429 or a server error) instead of
// trying again. Replays already in the cache are never asked for twice.
//
// Old replays need you to be logged in: the `tagpro2` cookie. It is only ever sent to
// tagpro.koalabeast.com, and never written to the log or the output.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const BASE = 'https://tagpro.koalabeast.com';
const UA = 'bambitp-ctf-stats/1.0 (one request at a time)';
const MIN_DELAY_MS = 2000;
const DEFAULT_DELAY_MS = 5000;
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

const RATE_WARNING = 'tagpro.koalabeast.com is very strict about request rates: asking too fast gets you blocked ' +
  '(an HTTP 429, often for an hour or more). Keep the time between requests at 5 seconds or more.';

// one pasted line -> what it names: { kind: 'replay', uuid } (a replay uuid or a link holding one),
// { kind: 'replay', gameId } (a link with ?gameId= or ?replay=), { kind: 'eu', id } (a tagpro.eu match link
// or a bare number), or null
function classifyLine(line) {
  const text = String(line).trim();
  if (!text) return null;
  const uuid = text.match(UUID);
  if (uuid) return { kind: 'replay', uuid: uuid[0].toLowerCase() };
  const gameId = text.match(/[?&](?:gameId|replay)=([A-Za-z0-9_-]+)/);
  if (gameId && /koalabeast|tagpro/i.test(text)) return { kind: 'replay', gameId: gameId[1] };
  const eu = text.match(/tagpro\.eu\/.*?(?:[?&]match=|\/)(\d+)\b/i) || text.match(/^#?(\d+)$/);
  if (eu) return { kind: 'eu', id: Number(eu[1]) };
  return null;
}

class Stop extends Error {}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// the cookie as a Cookie header: a bare `tagpro2` value, or a whole copied Cookie header
function cookieHeader(cookie) {
  const value = String(cookie || '').trim();
  if (!value) return '';
  return value.includes('=') ? value : `tagpro2=${value}`;
}

// downloads (or finds in the cache) each replay in refs, one at a time. Yields { id, file } for every
// replay that is there; stops (with a message through log) at the first refusal.
//   refs: [{ uuid } | { gameId }]
//   options: { cache, cookie, delayMs, log }
async function* downloadReplays(refs, { cache, cookie, delayMs = DEFAULT_DELAY_MS, log = console.error }) {
  const dir = path.join(cache, 'replays');
  fs.mkdirSync(dir, { recursive: true });
  const cookies = cookieHeader(cookie);
  let last = 0;
  const get = async (route) => {
    const gap = last + delayMs - Date.now();
    if (gap > 0) await wait(gap);
    last = Date.now();
    const res = await fetch(BASE + route, { headers: { 'User-Agent': UA, ...(cookies ? { Cookie: cookies } : {}) } });
    if (res.status === 429) throw new Stop('TagPro answered 429 (too many requests). Stopping so you are not blocked for longer: wait an hour or more, and use a longer time between requests.');
    if (res.status === 401 || res.status === 403) {
      throw new Stop(cookies
        ? 'TagPro refused the request (HTTP ' + res.status + '). The cookie has probably expired (they last about 7 days): log in again and paste a new one.'
        : 'TagPro refused the request (HTTP ' + res.status + '): this replay needs you to be logged in. Add your tagpro2 cookie, or download the replay yourself and choose the file.');
    }
    if (res.status >= 500) throw new Stop('TagPro had a server error (HTTP ' + res.status + '). Stopping; try again later.');
    return res;
  };

  let n = 0;
  for (const ref of refs) {
    n++;
    const name = ref.uuid || ref.gameId;
    const file = path.join(dir, `${name}.ndjson.gz`);
    if (fs.existsSync(file)) { yield { id: name, file }; continue; }
    try {
      let gameId = ref.gameId;
      if (!gameId) {
        const res = await get(`/replays/data?uuid=${encodeURIComponent(ref.uuid)}&page=0&pageSize=50`);
        const games = res.ok ? ((await res.json()).games || []) : [];
        if (games.length !== 1) { log(`  ${ref.uuid}: no such replay (HTTP ${res.status}${res.ok ? ', ' + games.length + ' found' : ''})`); continue; }
        gameId = games[0].id;
      }
      const res = await get(`/replays/gameFile?gameId=${encodeURIComponent(gameId)}`);
      const text = res.ok ? await res.text() : '';
      if (!text.startsWith('[')) { log(`  ${name}: could not download (HTTP ${res.status})`); continue; }
      fs.writeFileSync(file + '.part', zlib.gzipSync(text));
      fs.renameSync(file + '.part', file);
      if (n % 10 === 0) log(`  ${n} of ${refs.length} replays`);
      yield { id: name, file };
    } catch (error) {
      if (error instanceof Stop) { log(error.message); return; }
      log(`  ${name}: ${error.message}`);
      return;
    }
  }
}

module.exports = { classifyLine, downloadReplays, RATE_WARNING, MIN_DELAY_MS, DEFAULT_DELAY_MS };
