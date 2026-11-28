'use strict';

const canvas = document.querySelector('#desk');
const ctx = canvas.getContext('2d');
const ui = Object.fromEntries([...document.querySelectorAll('[id]')].map(element => [element.id, element]));
const { board, matchTarget, halfLength, timeStep, openingPens, launch, powerForDistance, advance } = DeskPhysics;
const defaultAimPower = .68;
const fullPowerPull = 165;
const colors = [
  { light: '#83c9eb', mid: '#4088bd', dark: '#194771', grip: '#234b65', ring: '#407ac1' },
  { light: '#ffab87', mid: '#df6c48', dark: '#8d3727', grip: '#853b2f', ring: '#d7583e' },
];
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
const background = document.createElement('canvas');
background.width = 800;
background.height = 460;
const bg = background.getContext('2d');
let mode = 'solo';
let scores, round, pens, turn, phase, aim, drag, keyboardAim, shot, pending, sparks;
let audioContext;
let deadline = null;
let timedOpponent = 'computer';

function rounded(context, x, y, width, height, corner, fill, stroke) {
  context.beginPath();
  context.roundRect(x, y, width, height, corner);
  if (fill) { context.fillStyle = fill; context.fill(); }
  if (stroke) { context.strokeStyle = stroke; context.stroke(); }
}

function paintBackground() {
  let seed = 83;
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const floor = bg.createRadialGradient(400, 200, 160, 400, 200, 460);
  floor.addColorStop(0, '#476555');
  floor.addColorStop(1, '#263e35');
  bg.fillStyle = floor;
  bg.fillRect(0, 0, 800, 460);

  for (let y = 4; y < 460; y += 10) {
    for (let x = (y % 20 ? 4 : 9); x < 800; x += 10) {
      bg.fillStyle = random() > .5 ? '#e6ebbd24' : '#182e2560';
      bg.fillRect(x,y,1.3,1.3);
    }
  }

  const { left, top, right, bottom } = board;
  const width = right - left;
  const height = bottom - top;
  rounded(bg, left - 6, top + 6, width + 12, height + 8, 16, '#152e2c84');
  rounded(bg, left - 1, top + 7, width + 2, height + 7, 14, '#70452d');
  rounded(bg, left - 1, top, width + 2, height + 5, 14, '#a4643b');
  bg.save();
  bg.beginPath();
  bg.roundRect(left, top, width, height, 13);
  bg.clip();
  const wood = bg.createLinearGradient(left, top, right, bottom);
  wood.addColorStop(0, '#93603f');
  wood.addColorStop(.25, '#c88b56');
  wood.addColorStop(.57, '#dba671');
  wood.addColorStop(1, '#ab714a');
  bg.fillStyle = wood;
  bg.fillRect(left, top, width, height);
  for (let n = 0; n < 700; n++) {
    const y = top + random() * height;
    const x = random() * canvas.width;
    const len = 12 + random() * 240;
    bg.beginPath();
    bg.moveTo(x, y);
    bg.bezierCurveTo(x + len * .3, y + random() * 4 - 2, x + len * .8, y + random() * 6 - 3, x + len, y + random() * 4 - 2);
    bg.strokeStyle = random() > .53 ? '#653b2540' : '#ffe0a858';
    bg.globalAlpha = .13 + random() * .52;
    bg.lineWidth = .3 + random() * .9;
    bg.stroke();
  }
  bg.restore();
  bg.lineWidth = 1;
  rounded(bg, left + 1, top + 1, width - 2, height - 2, 12, null, '#f1c28b');
  bg.lineWidth = 1.2;
  bg.setLineDash([4, 6]);
  rounded(bg, left + 14, top + 14, width - 28, height - 28, 7, null, '#faf0cda6');
  bg.setLineDash([]);

  bg.fillStyle = '#643b2f72';
  bg.font = 'bold 9px monospace';
  bg.textAlign = 'center';
  bg.fillText('PENFIGHT', 400, bottom - 39);
  bg.strokeStyle = '#6a46315b';
  bg.lineWidth = 1;
  bg.beginPath();
  bg.arc(400, 225, 22, 0, Math.PI * 2);
  bg.moveTo(395, 225); bg.lineTo(405, 225);
  bg.moveTo(400, 220); bg.lineTo(400, 230);
  bg.stroke();
  bg.fillStyle = '#e3e9cd';
  bg.font = 'bold 10px monospace';
  bg.fillText('✦', 400, 20);
  bg.fillText('✦', 400, 449);
}
paintBackground();

function playerName(id) {
  if (mode === 'online') return onlineRoom ? id === onlineRoom.player ? 'You' : 'Opponent' : id === 0 ? 'Player 1' : 'Player 2';
  if (mode === 'local' || (mode === 'timed' && timedOpponent === 'local')) return id === 0 ? 'Player 1' : 'Player 2';
  return id === 0 ? 'You' : 'Computer';
}

function updateUI(message) {
  const yourTurn = playerName(turn) === 'You';
  const turnLabel = message ?? (yourTurn ? 'Your turn' : playerName(turn) + (phase === 'cpu' ? ' is aiming…' : '’s turn'));
  const turnText = ui.turn.querySelector('span');
  if (turnText.textContent !== turnLabel) turnText.textContent = turnLabel;
  ui.round.textContent = 'Round ' + round;
  ui['blue-name'].textContent = playerName(0);
  ui['red-name'].textContent = playerName(1);
  ui['blue-score'].textContent = scores[0];
  ui['red-score'].textContent = scores[1];
  const active = phase !== 'result' && phase !== 'waiting';
  ui['blue-row'].classList.toggle('active', turn === 0 && active);
  ui['red-row'].classList.toggle('active', turn === 1 && active);
  ui.solo.setAttribute('aria-pressed', mode === 'solo');
  ui.local.setAttribute('aria-pressed', mode === 'local');
  ui.online.setAttribute('aria-pressed', mode === 'online');
  ui.timed.setAttribute('aria-pressed', mode === 'timed');
  ui.reset.hidden = mode === 'online' || mode === 'timed';
  ui['room-panel'].hidden = mode !== 'online';
  ui['time-settings'].hidden = mode !== 'timed';
  ui['match-clock'].hidden = mode !== 'timed';
  ui['score-rule'].textContent = mode === 'timed' ? 'Most rounds wins' : 'First to ' + matchTarget;
}

function placePens() {
  clearTimeout(pending);
  pens = openingPens(round);
  sparks = [];
  drag = null;
  keyboardAim = false;
  ui.result.hidden = true;
  ui.next.hidden = false;
}

function startRound() {
  placePens();
  startTurn(round % 2 === 0 ? 1 : 0);
}

function startMatch() {
  deadline = null;
  scores = [0, 0];
  round = 1;
  startRound();
}

function showTime(seconds) {
  const clock = ui['match-clock'];
  const text = Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  if (clock.textContent !== text) clock.textContent = text;
  clock.classList.toggle('ending', seconds <= 15);
}

function updateClock(now = performance.now()) {
  if (mode !== 'timed' || deadline === null) return false;
  const remaining = Math.max(0, Math.ceil((deadline - now) / 1000));
  showTime(remaining);
  if (remaining > 0) return false;
  if (phase !== 'moving') finishTimedMatch();
  return true;
}

function startTimedMatch() {
  const minutes = ui['time-minutes'].valueAsNumber;
  if (!ui['time-settings'].reportValidity()) return;
  timedOpponent = ui['time-opponent'].value;
  startMatch();
  deadline = performance.now() + minutes * 60_000;
  showTime(minutes * 60);
  ui['start-timed'].textContent = 'Restart timed match';
  canvas.focus({ preventScroll: true });
}

function finishTimedMatch() {
  clearTimeout(pending);
  deadline = null;
  drag = null;
  keyboardAim = false;
  const [blue, red] = scores;
  const title = blue === red ? 'Match drawn' : winTitle(blue > red ? 0 : 1);
  phase = 'result';
  updateUI('Time is up');
  ui['result-label'].textContent = 'Time is up · ' + blue + '–' + red;
  ui['result-title'].textContent = title;
  ui.next.textContent = 'Play again';
  ui.next.hidden = false;
  ui.result.hidden = false;
  ui.next.focus({ preventScroll: true });
}

function startTurn(id) {
  clearTimeout(pending);
  turn = id;
  drag = null;
  keyboardAim = false;
  const active = pens[turn];
  const target = pens[1 - turn];
  aim = { angle: Math.atan2(target.y - active.y, target.x - active.x), power: defaultAimPower };
  if (playerName(turn) === 'Computer') {
    phase = 'cpu';
    const distance = Math.hypot(target.y - active.y, target.x - active.x);
    aim.angle += (Math.random() - .5) * .10;
    aim.power = Math.min(.98, Math.max(.26, powerForDistance(distance + 100)));
    pending = setTimeout(() => flick(aim.angle, aim.power, .16), 700);
  } else {
    phase = 'ready';
  }
  updateUI();
}

function flick(angle, power, spin) {
  if (updateClock()) return;
  if (mode === 'online') {
    const heading = Math.atan2(Math.sin(angle), Math.cos(angle));
    void actInRoom('shot', { angle: heading, power, spin });
    return;
  }
  animateShot(angle, power, spin);
}

function animateShot(angle, power, spin, elapsed = 0) {
  shot = launch(pens, turn, angle, power, spin);
  phase = 'moving';
  drag = null;
  while (shot.elapsed + timeStep <= elapsed) {
    if (advance(shot)) {
      finishOnlineShot();
      return;
    }
  }
  updateUI('Pens in motion');
  playSound(165, .09, 'triangle', .05);
}

function winTitle(id) {
  const name = playerName(id);
  return name === 'You' ? 'You win!' : name + ' wins!';
}

function endRound(countScore = true) {
  const survivor = pens.find(active => !active.fallen);
  if (survivor && countScore) scores[survivor.id]++;
  const timed = mode === 'timed';
  const wonMatch = !timed && scores.includes(matchTarget);
  const title = survivor ? winTitle(survivor.id) : 'Both pens fell!';
  phase = 'result';
  if (timed && updateClock()) return;
  updateUI(title);
  ui['result-label'].textContent = wonMatch ? 'Match complete' : survivor ? 'Round ' + round + ' complete' : 'Draw';
  ui['result-title'].textContent = title;
  ui.next.textContent = wonMatch ? 'Play again' : survivor ? 'Next round' : 'Replay round';
  ui.next.hidden = timed;
  ui.result.hidden = false;
  if (timed) {
    pending = setTimeout(() => {
      if (updateClock()) return;
      if (survivor) round++;
      startRound();
    }, 1150);
  } else {
    ui.next.focus({ preventScroll: true });
  }
  playSound(survivor && (mode === 'online' ? survivor.id === onlineRoom.player : survivor.id === 0) ? 660 : 245, .18, 'triangle', .055);
}

const shotEffects = {
  hit(x, y, force) {
    if (sparks.length >= 18) return;
    for (let i = 0; i < 6; i++) {
      sparks.push({ x, y, direction: Math.random() * Math.PI * 2, age: 0 });
    }
    playSound(100 + Math.min(force, 400), .06, 'triangle', .06);
  },
  fall() { playSound(90, .14, 'sine', .07); },
};

function step() {
  if (phase !== 'moving') return;
  const outcome = advance(shot, shotEffects, reducedMotion && mode !== 'online' ? .09 : .48);
  if (!outcome) return;
  if (mode === 'online') return finishOnlineShot();
  if (outcome === 'result') endRound();
  else if (mode === 'timed' && performance.now() >= deadline) finishTimedMatch();
  else startTurn(1 - turn);
}

function drawPen(active) {
  const palette = colors[active.id];
  if (active.fall >= .48) return;
  ctx.save();
  ctx.translate(active.x, active.y);
  if (active.fallen) {
    const scale = Math.max(.15, 1 - active.fall * 1.5);
    ctx.scale(scale, scale);
    ctx.globalAlpha = Math.max(0, 1 - active.fall * 1.95);
  }
  ctx.rotate(active.angle);
  if (active.id === turn && (phase === 'ready' || phase === 'cpu' || phase === 'opponent')) {
    ctx.lineWidth = 1.5;
    ctx.setLineDash([4, 4]);
    rounded(ctx, -58, -18, 121, 36, 18, '#fff5cf3b', '#fff0cf');
    ctx.setLineDash([]);
  }
  ctx.shadowColor = '#381f1aa0';
  ctx.shadowBlur = 5;
  ctx.shadowOffsetY = 5;
  const barrel = ctx.createLinearGradient(0, -8, 0, 8);
  barrel.addColorStop(0, palette.light);
  barrel.addColorStop(.48, palette.mid);
  barrel.addColorStop(1, palette.dark);
  rounded(ctx, -50, -8, 97, 16, 4, barrel, palette.dark);
  ctx.shadowColor = 'transparent';
  rounded(ctx, -49, -8, 19, 16, 4, palette.dark);
  rounded(ctx, -44, -10, 27, 3.5, 1.7, palette.light);
  rounded(ctx, 17, -7, 29, 14, 3, palette.grip);
  ctx.strokeStyle = '#f5dfca50';
  ctx.lineWidth = 1;
  for (let x = 21; x <= 40; x += 4) {
    ctx.beginPath(); ctx.moveTo(x, -5); ctx.lineTo(x, 5); ctx.stroke();
  }
  ctx.fillStyle = '#d9c7aa';
  ctx.beginPath();
  ctx.moveTo(46, -5); ctx.lineTo(56, -1.6);
  ctx.lineTo(56, 1.6); ctx.lineTo(46, 5); ctx.closePath(); ctx.fill();
  rounded(ctx, 55, -1.25, 4, 2.5, 1, '#403932');
  rounded(ctx, -25, -3, 30, 2, 1, '#fff5da8a');
  ctx.restore();
}

function drawAim(active, angle, power, faint = false) {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const reach = 51 + power * 76;
  ctx.save();
  ctx.globalAlpha = faint ? .53 : .96;
  ctx.strokeStyle = '#fff3ce';
  ctx.fillStyle = '#fff3ce';
  ctx.lineWidth = 2;
  ctx.setLineDash([3, 6]);
  ctx.beginPath();
  ctx.moveTo(active.x + dx * 22, active.y + dy * 22);
  ctx.lineTo(active.x + dx * reach, active.y + dy * reach);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.translate(active.x + dx * reach, active.y + dy * reach);
  ctx.rotate(angle);
  ctx.beginPath(); ctx.moveTo(6, 0); ctx.lineTo(-5, -4); ctx.lineTo(-5, 4); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawMarker(active) {
  const y = active.y - 33;
  ctx.fillStyle = '#153f38';
  ctx.beginPath();
  ctx.moveTo(active.x - 5, y); ctx.lineTo(active.x + 5, y);
  ctx.lineTo(active.x, y + 5); ctx.closePath(); ctx.fill();
  rounded(ctx, active.x - 25, y - 18, 50, 18, 5, '#153f38');
  ctx.fillStyle = '#fff6d8';
  ctx.font = '800 10px system-ui';
  ctx.textAlign = 'center';
  const name = playerName(active.id);
  const label = name === 'You' ? 'YOU' : name === 'Computer' ? 'CPU' :
    name === 'Opponent' ? 'RIVAL' : 'P' + (active.id + 1);
  ctx.fillText(label, active.x, y - 5);
}

function render(dt) {
  ctx.drawImage(background, 0, 0);
  const active = pens[turn];
  if (phase === 'ready' || phase === 'cpu') {
    const faint = !drag && !keyboardAim || phase === 'cpu';
    drawAim(active, aim.angle, aim.power, faint);
  }
  for (const item of pens) drawPen(item);
  if (phase === 'ready' || phase === 'cpu' || phase === 'opponent') drawMarker(active);
  if (drag || keyboardAim) {
    if (phase === 'ready') {
      rounded(ctx, 326, 432, 148, 24, 5, '#173f38', '#799081');
      if (aim.power > 0) rounded(ctx, 330, 436, 140 * aim.power, 16, 3, '#f5cf58');
      ctx.fillStyle = aim.power > .55 ? '#26372b' : '#fff9e8';
      ctx.font = 'bold 10px system-ui';
      ctx.textAlign = 'center';
      ctx.fillText('POWER ' + Math.round(aim.power * 100) + '%', 400, 447);
    }
  }
  for (const spark of sparks) {
    spark.age += dt;
    if (reducedMotion || spark.age > .24) continue;
    const x = spark.x + Math.cos(spark.direction) * spark.age * 110;
    const y = spark.y + Math.sin(spark.direction) * spark.age * 110;
    ctx.fillStyle = 'rgba(255,233,161,' + (1 - spark.age / .24) + ')';
    ctx.fillRect(x - 1, y - 1, 3, 3);
  }
  sparks = sparks.filter(spark => spark.age < .24);
}

function boardPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.width / rect.width,
    y: (event.clientY - rect.top) * canvas.height / rect.height,
  };
}

canvas.addEventListener('pointerdown', event => {
  if (phase !== 'ready' || drag || event.button !== 0) return;
  const point = boardPoint(event);
  const active = pens[turn];
  const relativeX = point.x - active.x;
  const relativeY = point.y - active.y;
  const axisX = Math.cos(active.angle);
  const axisY = Math.sin(active.angle);
  const along = Math.max(-halfLength, Math.min(halfLength, relativeX * axisX + relativeY * axisY));
  const touchMargin = event.pointerType === 'touch' ? 35 : 22;
  if (Math.hypot(relativeX - along * axisX, relativeY - along * axisY) > touchMargin) return;
  canvas.setPointerCapture(event.pointerId);
  drag = { ...point, id: event.pointerId, along };
  keyboardAim = false;
  aim.power = 0;
});

function updateDrag(event) {
  const point = boardPoint(event);
  const dx = drag.x - point.x;
  const dy = drag.y - point.y;
  const distance = Math.hypot(dx, dy);
  if (distance > 1) aim.angle = Math.atan2(dy, dx);
  aim.power = Math.min(1, distance / fullPowerPull);
}

canvas.addEventListener('pointermove', event => {
  if (drag?.id === event.pointerId) updateDrag(event);
});
canvas.addEventListener('pointerup', event => {
  if (drag?.id !== event.pointerId) return;
  updateDrag(event);
  if (aim.power < .07) {
    drag = null;
    return;
  }
  const active = pens[turn];
  const spin = Math.sin(aim.angle - active.angle) * drag.along * aim.power * .095;
  flick(aim.angle, aim.power, spin);
});
for (const eventName of ['pointercancel', 'lostpointercapture']) {
  canvas.addEventListener(eventName, event => {
    if (drag?.id === event.pointerId) drag = null;
  });
}
canvas.addEventListener('keydown', event => {
  if (phase !== 'ready' || drag || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', ' ', 'Enter'].includes(event.key)) return;
  event.preventDefault();
  if (event.key === ' ' || event.key === 'Enter') {
    if (!event.repeat) {
      if (!keyboardAim) aim.power = defaultAimPower;
      flick(aim.angle, aim.power, 0);
    }
    return;
  }
  if (!keyboardAim) aim.power = defaultAimPower;
  keyboardAim = true;
  if (event.key === 'ArrowLeft') aim.angle -= .065;
  if (event.key === 'ArrowRight') aim.angle += .065;
  if (event.key === 'ArrowUp') aim.power = Math.min(1, aim.power + .065);
  if (event.key === 'ArrowDown') aim.power = Math.max(.1, aim.power - .065);
});

ui['keyboard-button'].addEventListener('click', () => {
  ui.keyboard.hidden = !ui.keyboard.hidden;
  ui['keyboard-button'].setAttribute('aria-expanded', !ui.keyboard.hidden);
});
ui.next.addEventListener('click', () => {
  if (mode === 'online') {
    void actInRoom('next');
    return;
  }
  if (mode === 'timed') {
    startTimedMatch();
    return;
  }
  if (scores.includes(matchTarget)) startMatch();
  else {
    if (pens.some(active => !active.fallen)) round++;
    startRound();
  }
  canvas.focus({ preventScroll: true });
});
ui.reset.addEventListener('click', startMatch);
ui.timed.addEventListener('click', () => {
  if (mode === 'timed') return;
  if (mode === 'online') pauseOnline();
  mode = 'timed';
  deadline = null;
  timedOpponent = ui['time-opponent'].value;
  scores = [0, 0];
  round = 1;
  turn = 0;
  phase = 'waiting';
  placePens();
  ui.next.disabled = false;
  ui['start-timed'].textContent = 'Start timed match';
  showTime((ui['time-minutes'].valueAsNumber || 3) * 60);
  updateUI('Choose a time limit');
});
ui['time-settings'].addEventListener('submit', event => {
  event.preventDefault();
  startTimedMatch();
});
ui['time-minutes'].addEventListener('input', () => {
  if (phase === 'waiting' && ui['time-minutes'].validity.valid) showTime(ui['time-minutes'].valueAsNumber * 60);
});
for (const name of ['solo', 'local']) {
  ui[name].addEventListener('click', () => {
    if (name === mode) return;
    if (mode === 'online') pauseOnline();
    mode = name;
    ui.next.disabled = false;
    startMatch();
  });
}

let soundOn = false;
ui.sound.addEventListener('click', async () => {
  soundOn = !soundOn;
  if (soundOn) {
    const Audio = window.AudioContext || window.webkitAudioContext;
    try {
      audioContext ??= new Audio();
      await audioContext.resume();
    } catch {
      soundOn = false;
    }
  }
  ui.sound.setAttribute('aria-pressed', soundOn);
  ui['sound-label'].textContent = soundOn ? 'Sound on' : 'Sound off';
  if (soundOn) playSound(520, .075, 'sine', .06);
});

function playSound(frequency, duration, type, volume) {
  if (!soundOn || audioContext?.state !== 'running') return;
  const when = audioContext.currentTime;
  const oscillator = audioContext.createOscillator();
  const gain = audioContext.createGain();
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(frequency, when);
  oscillator.frequency.exponentialRampToValueAtTime(frequency * .62, when + duration);
  gain.gain.setValueAtTime(volume, when);
  gain.gain.exponentialRampToValueAtTime(.001, when + duration);
  oscillator.connect(gain).connect(audioContext.destination);
  oscillator.start(when);
  oscillator.stop(when + duration);
}

startMatch();
let last = 0;
let accumulator = 0;
function frame(now) {
  const dt = last ? Math.min(.06, (now - last) / 1000) : 0;
  last = now;
  updateClock(now);
  accumulator += dt;
  while (accumulator >= timeStep) {
    step();
    accumulator -= timeStep;
  }
  render(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
