'use strict';

const { createServer } = require('node:http');
const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { matchTarget, openingPens, launch, advance } = require('./physics');

const files = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/index.html', ['index.html', 'text/html; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']],
  ['/physics.js', ['physics.js', 'text/javascript; charset=utf-8']],
  ['/game.js', ['game.js', 'text/javascript; charset=utf-8']],
  ['/online.js', ['online.js', 'text/javascript; charset=utf-8']],
].map(([url, [file, type]]) => [url, { type, bytes: readFileSync(join(__dirname, file)) }]));

const rooms = new Map();
const roomLifetime = 2 * 60 * 60 * 1000;
const presenceLifetime = 25 * 1000;

function newPlayer(now) {
  return { token: randomBytes(24).toString('hex'), lastSeen: now };
}

function createRoom(now) {
  let code;
  do { code = randomBytes(4).toString('hex').toUpperCase(); } while (rooms.has(code));
  const player = newPlayer(now);
  const room = { code, players: [player], savedAt: now, revision: 0, availableAt: 0, scores: [0, 0] };
  resetBoard(room, 1);
  rooms.set(code, room);
  return room;
}

function resetBoard(room, round) {
  room.round = round;
  room.pens = openingPens(round);
  room.turn = round % 2 === 0 ? 1 : 0;
  room.outcome = 'turn';
  room.shot = null;
  room.availableAt = 0;
}

function present(player, now) {
  return Boolean(player && now - player.lastSeen < presenceLifetime);
}

function snapshot(room, id, now) {
  return {
    revision: room.revision,
    joined: room.players.length === 2,
    opponentOnline: present(room.players[1 - id], now),
    round: room.round,
    turn: room.turn,
    scores: room.scores,
    pens: room.pens,
    outcome: room.outcome,
    shot: room.shot,
  };
}

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function readJson(req) {
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return null;
  let raw = '';
  req.setEncoding('utf8');
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 2048) return null;
  }
  try { return JSON.parse(raw); } catch { return null; }
}

function playShot(room, data, now) {
  const input = { angle: data.angle, power: data.power, spin: data.spin };
  const pens = structuredClone(room.pens);
  const shot = launch(pens, room.turn, input.angle, input.power, input.spin);
  let outcome;
  do { outcome = advance(shot); } while (!outcome);
  room.shot = { ...input, pens: room.pens, turn: room.turn };
  room.pens = pens;
  room.outcome = outcome;
  room.availableAt = now + shot.elapsed * 1000;
  if (outcome === 'turn') {
    room.turn = 1 - room.turn;
  } else {
    const winner = pens.find(pen => !pen.fallen);
    if (winner) room.scores[winner.id]++;
  }
}

async function roomRoute(req, res, pathname) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Use POST for room actions.' });
  const data = await readJson(req);
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return json(res, 400, { error: 'Invalid room request.' });
  }
  const now = Date.now();
  if (pathname === '/api/rooms') {
    if (rooms.size >= 500) return json(res, 503, { error: 'Too many active rooms. Try again later.' });
    const room = createRoom(now);
    return json(res, 201, { code: room.code, token: room.players[0].token, player: 0, state: snapshot(room, 0, now) });
  }

  const route = /^\/api\/rooms\/([A-F0-9]{8})\/(join|state|shot|next|leave)$/.exec(pathname);
  if (!route) return json(res, 404, { error: 'Room action not found.' });
  const [, code, action] = route;
  const room = rooms.get(code);
  if (!room || now - room.savedAt > roomLifetime) {
    rooms.delete(code);
    return json(res, 404, { error: 'This room has closed or expired.' });
  }

  if (action === 'join') {
    if (room.players.length === 2) return json(res, 409, { error: 'This room already has two players.' });
    const player = newPlayer(now);
    room.players.push(player);
    room.savedAt = now;
    room.revision++;
    return json(res, 200, { code, token: player.token, player: 1, state: snapshot(room, 1, now) });
  }

  const id = room.players.findIndex(player => player.token === data.token);
  if (id === -1) return json(res, 403, { error: 'Your seat in this room has expired.' });
  room.players[id].lastSeen = room.savedAt = now;
  if (action === 'state') return json(res, 200, snapshot(room, id, now));
  if (action === 'leave') {
    rooms.delete(code);
    return json(res, 200, { closed: true });
  }

  const unavailable = room.players.length < 2 || !present(room.players[1 - id], now);
  if (unavailable || data.revision !== room.revision || now < room.availableAt) {
    return json(res, 409, { error: 'The room is waiting for the latest turn or for your opponent.' });
  }
  if (action === 'shot') {
    if (room.outcome !== 'turn' || room.turn !== id) return json(res, 409, { error: 'Wait for your turn.' });
    if (![data.angle, data.power, data.spin].every(Number.isFinite) ||
      Math.abs(data.angle) > Math.PI + .001 || data.power < .07 || data.power > 1 || Math.abs(data.spin) > 4.5) {
      return json(res, 400, { error: 'Invalid shot.' });
    }
    playShot(room, data, now);
  } else {
    if (room.outcome !== 'result') return json(res, 409, { error: 'The round is still in progress.' });
    if (room.scores.includes(matchTarget)) {
      room.scores = [0, 0];
      resetBoard(room, 1);
    } else {
      resetBoard(room, room.round + Number(room.pens.some(pen => !pen.fallen)));
    }
  }
  room.revision++;
  return json(res, 200, snapshot(room, id, now));
}

function makeServer() {
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'no-referrer');
    const pathname = req.url.split('?')[0];
    try {
      if (pathname.startsWith('/api/')) return await roomRoute(req, res, pathname);
      const file = files.get(pathname);
      if (!file || (req.method !== 'GET' && req.method !== 'HEAD')) return json(res, 404, { error: 'Not found.' });
      res.writeHead(200, { 'Content-Type': file.type, 'Content-Length': file.bytes.length });
      res.end(req.method === 'HEAD' ? undefined : file.bytes);
    } catch (error) {
      if (!res.headersSent && !res.destroyed) json(res, 500, { error: 'The room server could not complete this request.' });
      else if (!res.writableEnded) res.end();
      console.error(error.message);
    }
  });
}

setInterval(() => {
  const cutoff = Date.now() - roomLifetime;
  for (const [code, room] of rooms) if (room.savedAt < cutoff) rooms.delete(code);
}, 60_000).unref();

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  makeServer().listen(port, '0.0.0.0', () => console.log('penfight is listening on port ' + port));
}

module.exports = makeServer;
