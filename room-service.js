'use strict';

const { randomBytes } = require('node:crypto');
const { matchTarget, openingPens, launch, advance } = require('./physics');
const presenceLifetime = 25_000;
const heartbeatInterval = 5_000;

function newPlayer(now) {
  return { token: randomBytes(24).toString('hex'), lastSeen: now };
}

function createRoom(now) {
  const code = randomBytes(4).toString('hex').toUpperCase();
  const player = newPlayer(now);
  const room = { code, players: [player], revision: 0, availableAt: 0, scores: [0, 0] };
  resetBoard(room, 1);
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
    availableAt: room.availableAt,
    serverTime: Date.now(),
  };
}

function roomJSON(status, data) {
  return Response.json(data, {
    status,
    headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}

async function readJson(request) {
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json' || !request.body) return null;
  const reader = request.body.getReader();
  const decoder = new TextDecoder();
  let body = '';
  let size = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return JSON.parse(body + decoder.decode());
      size += value.byteLength;
      if (size > 2048) {
        void reader.cancel().catch(() => {});
        return null;
      }
      body += decoder.decode(value, { stream: true });
    }
  } catch {
    return null;
  } finally {
    reader.releaseLock();
  }
}

function playShot(room, data, now) {
  const input = { angle: data.angle, power: data.power, spin: data.spin };
  const pens = structuredClone(room.pens);
  const shot = launch(pens, room.turn, input.angle, input.power, input.spin);
  let outcome;
  do { outcome = advance(shot); } while (!outcome);
  room.shot = { ...input, pens: room.pens, turn: room.turn, startedAt: now };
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

function applyRoomAction(room, action, id, data, now) {
  const unavailable = room.players.length < 2 || !present(room.players[1 - id], now);
  if (unavailable || data.revision !== room.revision || now < room.availableAt) {
    return roomJSON(409, { error: 'The room is waiting for the latest turn or for your opponent.' });
  }
  if (action === 'shot') {
    if (room.outcome !== 'turn' || room.turn !== id) return roomJSON(409, { error: 'Wait for your turn.' });
    if (![data.angle, data.power, data.spin].every(Number.isFinite) ||
      Math.abs(data.angle) > Math.PI + .001 || data.power < .07 || data.power > 1 || Math.abs(data.spin) > 4.5) {
      return roomJSON(400, { error: 'Invalid shot.' });
    }
    playShot(room, data, now);
  } else {
    if (room.outcome !== 'result') return roomJSON(409, { error: 'The round is still in progress.' });
    if (room.scores.includes(matchTarget)) {
      room.scores = [0, 0];
      resetBoard(room, 1);
    } else {
      resetBoard(room, room.round + Number(room.pens.some(pen => !pen.fallen)));
    }
  }
  room.revision++;
  return null;
}

function seat(room, id, now) {
  return { code: room.code, token: room.players[id].token, player: id, state: snapshot(room, id, now) };
}

function createRoomHandler(store) {
  return async function handleRoom(request, pathname = new URL(request.url).pathname) {
    if (request.method !== 'POST') return roomJSON(405, { error: 'Use POST for room actions.' });
    const data = await readJson(request);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return roomJSON(400, { error: 'Invalid room request.' });

    try {
      if (pathname === '/api/rooms') {
        for (let attempt = 0; attempt < 6; attempt++) {
          const now = Date.now();
          const room = createRoom(now);
          const added = await store.insert(room.code, JSON.stringify(room));
          if (added) return roomJSON(201, seat(room, 0, now));
          if (added === null) return roomJSON(503, { error: 'Too many active rooms. Try again later.' });
        }
        return roomJSON(503, { error: 'Could not allocate a room. Try again.' });
      }

      const route = /^\/api\/rooms\/([A-F0-9]{8})\/(join|state|shot|next|leave)$/.exec(pathname);
      if (!route) return roomJSON(404, { error: 'Room action not found.' });
      const [, code, action] = route;

      for (let attempt = 0; attempt < 6; attempt++) {
        const previous = await store.read(code);
        if (previous === null) return roomJSON(404, { error: 'This room has closed or expired.' });
        const now = Date.now();
        const room = JSON.parse(previous);

        if (action === 'join') {
          if (room.players.length === 2) return roomJSON(409, { error: 'This room already has two players.' });
          room.players.push(newPlayer(now));
          room.revision++;
          if (await store.compareAndSet(code, previous, JSON.stringify(room))) return roomJSON(200, seat(room, 1, now));
          continue;
        }

        const id = room.players.findIndex(player => player.token === data.token);
        if (id === -1) return roomJSON(403, { error: 'Your seat in this room has expired.' });
        if (action === 'leave') {
          if (await store.compareAndSet(code, previous, null)) return roomJSON(200, { closed: true });
          continue;
        }
        if (action === 'state' && now - room.players[id].lastSeen < heartbeatInterval) {
          return roomJSON(200, snapshot(room, id, now));
        }

        room.players[id].lastSeen = now;
        if (action !== 'state') {
          const rejected = applyRoomAction(room, action, id, data, now);
          if (rejected) return rejected;
        }
        if (await store.compareAndSet(code, previous, JSON.stringify(room))) {
          return roomJSON(200, snapshot(room, id, now));
        }
      }

      return roomJSON(409, { error: 'The room changed. Try again.' });
    } catch (error) {
      console.error('Room storage request failed:', error.message);
      return roomJSON(503, { error: 'The room server is temporarily unavailable. Try again shortly.' });
    }
  };
}

module.exports = { createRoomHandler, roomJSON };
