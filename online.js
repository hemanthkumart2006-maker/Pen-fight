'use strict';

const seatStorageKey = 'desk-duel-seat';
const roomCodePattern = /^[A-F0-9]{8}$/;
const activePollDelay = 125;
let onlineRoom = null;
let pollTimer;
let roomRequest = 0;
let setupPending = false;

function saveSeat(seat) {
  try {
    if (seat) sessionStorage.setItem(seatStorageKey, JSON.stringify(seat));
    else sessionStorage.removeItem(seatStorageKey);
  } catch {
    // The room can still be played if the browser blocks storage.
  }
}

function savedSeat() {
  try {
    const seat = JSON.parse(sessionStorage.getItem(seatStorageKey));
    return roomCodePattern.test(seat?.code) && typeof seat.token === 'string' &&
      (seat.player === 0 || seat.player === 1) ? seat : null;
  } catch {
    return null;
  }
}

function inviteURL(code) {
  const url = new URL(location.href);
  if (code) url.searchParams.set('room', code);
  else url.searchParams.delete('room');
  return url;
}

function setRoomStatus(message) {
  const status = ui['room-status'];
  if (status.textContent !== message) status.textContent = message;
}

async function roomRequestJSON(path, data) {
  if (location.protocol === 'file:') {
    throw new Error('Start the game with node server.js, then open http://localhost:3000 to play online.');
  }
  const response = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(data),
    signal: AbortSignal.timeout(8000),
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) {
    const fallback = response.status === 404 || response.ok
      ? 'The room API is missing from this deployment.'
      : 'The room server returned HTTP ' + response.status + '. Try again shortly.';
    const error = new Error(typeof result?.error === 'string' ? result.error : fallback);
    if (result) error.status = response.status;
    throw error;
  }
  return result;
}

function pauseOnline() {
  clearTimeout(pollTimer);
  onlineRoom = null;
  roomRequest++;
  setupPending = false;
  if (location.protocol !== 'file:') history.replaceState(null, '', inviteURL());
}

function showRoomSetup(message, code = '') {
  clearTimeout(pending);
  deadline = null;
  scores = [0, 0];
  round = 1;
  pens = openingPens(round);
  turn = 0;
  phase = 'waiting';
  sparks = [];
  drag = null;
  keyboardAim = false;
  ui.result.hidden = true;
  ui.next.hidden = false;
  ui['room-setup'].hidden = false;
  ui['room-invite'].hidden = true;
  ui['room-code'].value = code;
  ui['create-room'].disabled = false;
  ui['join-room'].querySelector('button').disabled = false;
  setRoomStatus(message);
  updateUI('Online lobby');
}

function enterOnline(code = '') {
  mode = 'online';
  if (location.protocol === 'file:') {
    showRoomSetup('Start the game with node server.js, then open localhost:3000 to play online.');
    return;
  }
  const seat = savedSeat();
  if (seat && (!code || seat.code === code)) {
    showRoomSetup('Reconnecting to your room…');
    openRoom(seat);
    return;
  }
  showRoomSetup(code ? 'You have an invite. Join to take the second seat.' : 'Create a room or join a friend with a room code.', code);
}

function openRoom({ code, token, player, state }) {
  onlineRoom = { code, token, player, state: null, replay: false, prediction: null, pending: false, disconnected: false, readyAt: 0 };
  saveSeat({ code, token, player });
  history.replaceState(null, '', inviteURL(code));
  ui['room-setup'].hidden = true;
  ui['room-invite'].hidden = false;
  ui['invite-link'].value = inviteURL(code).href;
  ui['invite-note'].hidden = !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  ui['copy-invite'].textContent = 'Copy';
  if (state) syncRoom(state);
  void pollRoom(onlineRoom);
}

function closedRoom(message) {
  const code = onlineRoom?.code;
  pauseOnline();
  if (savedSeat()?.code === code) saveSeat(null);
  showRoomSetup(message);
}

async function createOrJoin(code) {
  if (setupPending) return;
  const request = ++roomRequest;
  setupPending = true;
  ui['create-room'].disabled = true;
  ui['join-room'].querySelector('button').disabled = true;
  setRoomStatus(code ? 'Joining room…' : 'Creating room…');
  try {
    const seat = await roomRequestJSON(code ? '/api/rooms/' + code + '/join' : '/api/rooms', {});
    if (request === roomRequest) openRoom(seat);
    else void roomRequestJSON('/api/rooms/' + seat.code + '/leave', { token: seat.token }).catch(() => {});
  } catch (error) {
    if (request === roomRequest) setRoomStatus(error.message || 'Could not connect to the room server.');
  } finally {
    if (request === roomRequest) {
      setupPending = false;
      ui['create-room'].disabled = false;
      ui['join-room'].querySelector('button').disabled = false;
    }
  }
}

async function pollRoom(room) {
  const started = performance.now();
  try {
    const state = await roomRequestJSON('/api/rooms/' + room.code + '/state', { token: room.token });
    if (room !== onlineRoom) return;
    room.disconnected = false;
    syncRoom(state, (performance.now() - started) / 2);
  } catch (error) {
    if (room !== onlineRoom) return;
    if (error.status === 403 || error.status === 404) {
      closedRoom(error.message);
      return;
    }
    room.disconnected = true;
    refreshRoomUI();
  }
  if (room !== onlineRoom) return;
  const state = room.state;
  let delay = document.hidden ? 800 : 600;
  const turnPollDelay = document.hidden ? 300 : activePollDelay;
  if (room.disconnected) delay = 1500;
  else if (!state?.opponentOnline) delay = 800;
  else if (room.replay || room.pending || performance.now() < room.readyAt) delay = turnPollDelay;
  else if (state.outcome === 'result') delay = 300;
  else if (state.turn !== room.player) delay = turnPollDelay;
  pollTimer = setTimeout(() => void pollRoom(room), delay);
}

function refreshRoomUI() {
  const { state, disconnected, player, pending: waitingForServer, replay, code } = onlineRoom;
  const status = disconnected ? 'Connection lost. Reconnecting…' :
    !state ? 'Reconnecting to your room…' :
    !state.joined ? 'Room ' + code + ' · Waiting for a friend to join' :
    !state.opponentOnline ? 'Room ' + code + ' · Waiting for your opponent to reconnect' :
    'Room ' + code + ' · Opponent connected';
  setRoomStatus(status);

  if (replay) return;
  const available = Boolean(state?.opponentOnline && !disconnected);
  const settling = performance.now() < onlineRoom.readyAt;
  ui.next.disabled = !available || waitingForServer || settling;
  if (state?.outcome === 'result' && phase === 'result') return;
  if (!available) {
    drag = null;
    keyboardAim = false;
    phase = 'waiting';
    updateUI(disconnected ? 'Reconnecting…' : 'Waiting for opponent');
    return;
  }
  if (waitingForServer) {
    phase = 'sending';
    updateUI('Sending shot…');
    return;
  }
  if (settling && state.turn === player) {
    phase = 'waiting';
    updateUI('Finishing shot…');
    return;
  }
  const nextPhase = state.turn === player ? 'ready' : 'opponent';
  if (phase !== nextPhase || turn !== state.turn) {
    startTurn(state.turn);
    phase = nextPhase;
    updateUI();
  }
}

function applyRoomBoard(state) {
  const roundChanged = round !== state.round || ui.result.hidden === false;
  round = state.round;
  scores = [...state.scores];
  pens = state.pens.map(pen => ({ ...pen }));
  turn = state.turn;
  phase = 'waiting';
  ui.result.hidden = true;
  if (state.outcome === 'result') endRound(false);
  else if (roundChanged && document.activeElement === ui.next) canvas.focus({ preventScroll: true });
  refreshRoomUI();
}

function syncRoom(state, transit = 0) {
  const room = onlineRoom;
  const previous = room.state;
  if (previous && state.revision < previous.revision) return;
  room.state = state;
  room.readyAt = performance.now() + Math.max(0, (state.availableAt ?? 0) - (state.serverTime ?? 0));
  if (previous?.revision === state.revision) {
    refreshRoomUI();
    return;
  }
  const prediction = room.prediction;
  room.prediction = null;
  const receivedShot = state.shot;
  const confirmed = prediction && state.revision === prediction.revision + 1 &&
    receivedShot?.turn === room.player && receivedShot.angle === prediction.angle &&
    receivedShot.power === prediction.power && receivedShot.spin === prediction.spin;
  if (confirmed) {
    if (prediction.finished) finishOnlineShot();
    return;
  }

  if (receivedShot && (previous || performance.now() < room.readyAt)) {
    const { pens: startingPens, turn: shotTurn, angle, power, spin, startedAt } = receivedShot;
    room.replay = true;
    round = state.round;
    turn = shotTurn;
    pens = startingPens.map(pen => ({ ...pen }));
    ui.result.hidden = true;
    const elapsed = Number.isFinite(startedAt) ? Math.max(0, state.serverTime - startedAt + transit) / 1000 : 0;
    animateShot(angle, power, spin, elapsed);
    refreshRoomUI();
  } else {
    room.replay = false;
    applyRoomBoard(state);
  }
}

function finishOnlineShot() {
  if (onlineRoom.prediction) {
    onlineRoom.prediction.finished = true;
    phase = 'sending';
    updateUI('Confirming shot…');
    return;
  }
  onlineRoom.replay = false;
  applyRoomBoard(onlineRoom.state);
}

async function actInRoom(action, input = {}) {
  const room = onlineRoom;
  if (!room?.state?.opponentOnline || room.pending || room.disconnected || room.replay ||
    performance.now() < room.readyAt) return;
  const revision = room.state.revision;
  room.pending = true;
  drag = null;
  if (action === 'shot') {
    room.prediction = { ...input, revision, finished: false };
    room.replay = true;
    pens = room.state.pens.map(pen => ({ ...pen }));
    animateShot(input.angle, input.power, input.spin);
  }
  refreshRoomUI();
  try {
    const state = await roomRequestJSON('/api/rooms/' + room.code + '/' + action, {
      ...input, token: room.token, revision,
    });
    if (onlineRoom === room) syncRoom(state);
  } catch (error) {
    if (onlineRoom !== room) return;
    if (error.status === 403 || error.status === 404) {
      closedRoom(error.message);
      return;
    }
    if (!error.status) room.disconnected = true;
    if (room.prediction) {
      room.prediction = null;
      room.replay = false;
      applyRoomBoard(room.state);
    }
    ui.turn.querySelector('span').textContent = error.message;
  } finally {
    if (onlineRoom === room) {
      room.pending = false;
      refreshRoomUI();
    }
  }
}

ui.online.addEventListener('click', () => {
  if (mode !== 'online') enterOnline();
});
ui['create-room'].addEventListener('click', () => void createOrJoin());
ui['join-room'].addEventListener('submit', event => {
  event.preventDefault();
  const code = ui['room-code'].value.trim().toUpperCase();
  if (roomCodePattern.test(code)) void createOrJoin(code);
});
ui['copy-invite'].addEventListener('click', async () => {
  const field = ui['invite-link'];
  let copied = false;
  try {
    await navigator.clipboard.writeText(field.value);
    copied = true;
  } catch {
    field.focus();
    field.select();
    copied = document.execCommand('copy');
  }
  if (copied) ui['copy-invite'].textContent = 'Copied';
});
ui['leave-room'].addEventListener('click', () => {
  const room = onlineRoom;
  if (!room) return;
  closedRoom('Room left. Create another room or join a friend.');
  void roomRequestJSON('/api/rooms/' + room.code + '/leave', { token: room.token }).catch(() => {});
});

const invitedCode = new URL(location.href).searchParams.get('room')?.toUpperCase();
if (roomCodePattern.test(invitedCode)) enterOnline(invitedCode);
