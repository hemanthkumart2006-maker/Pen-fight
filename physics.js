'use strict';

globalThis.DeskPhysics = (() => {
const board = { left: 38, top: 34, right: 762, bottom: 420 };
const matchTarget = 5;
const radius = 8;
const halfLength = 47;
const samples = [-43, -29, -14, 0, 14, 29, 43];
const inertia = 810;
const collisionRestitution = .32;
const contactFriction = .45;
const deskDrag = 2.25;
const minimumFlickSpeed = 65;
const flickSpeedRange = 975;
const powerExponent = 1.65;
const timeStep = 1 / 144;

function pen(id, x, y, angle) {
  return { id, x, y, angle, vx: 0, vy: 0, spin: 0, fallen: false, fall: 0 };
}


function openingPens(round) {
  const reverse = round % 2 === 0;
  return [pen(0, 235, reverse ? 177 : 263, reverse ? .19 : -.19),
    pen(1, 565, reverse ? 261 : 189, reverse ? 3.24 : 2.98)];
}

function launch(pens, turn, angle, power, spin) {
  const active = pens[turn];
  const speed = minimumFlickSpeed + flickSpeedRange * power ** powerExponent;
  active.vx = Math.cos(angle) * speed;
  active.vy = Math.sin(angle) * speed;
  active.spin = spin;
  return { pens, elapsed: 0, quiet: 0 };
}

function powerForDistance(distance) {
  const speedFraction = (distance * deskDrag - minimumFlickSpeed) / flickSpeedRange;
  return Math.max(0, Math.min(1, speedFraction)) ** (1 / powerExponent);
}

function pointAt(active, offset) {
  return { x: Math.cos(active.angle) * offset, y: Math.sin(active.angle) * offset };
}

function collide(a, b, effects) {
  if (a.fallen || b.fallen || Math.hypot(a.x - b.x, a.y - b.y) > 2 * (halfLength + radius)) return;
  let hit = null;
  for (const offsetA of samples) {
    const ra = pointAt(a, offsetA);
    for (const offsetB of samples) {
      const rb = pointAt(b, offsetB);
      const dx = b.x + rb.x - a.x - ra.x;
      const dy = b.y + rb.y - a.y - ra.y;
      const gap = Math.hypot(dx, dy);
      if (gap < 2 * radius && (!hit || gap < hit.gap)) hit = { ra, rb, dx, dy, gap };
    }
  }
  if (!hit) return;
  const { ra, rb, dx, dy, gap } = hit;
  const nx = gap > .001 ? dx / gap : 0;
  const ny = gap > .001 ? dy / gap : 1;
  const crossA = ra.x * ny - ra.y * nx;
  const crossB = rb.x * ny - rb.y * nx;
  const approach = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny + b.spin * crossB - a.spin * crossA;
  if (approach < 0) {
    const force = -(1 + collisionRestitution) * approach / (2 + (crossA ** 2 + crossB ** 2) / inertia);
    a.vx -= force * nx;
    a.vy -= force * ny;
    a.spin -= crossA * force / inertia;
    b.vx += force * nx;
    b.vy += force * ny;
    b.spin += crossB * force / inertia;

    // Friction opposes slip at the surfaces and transfers some of it into spin.
    const tx = -ny;
    const ty = nx;
    const tangentA = ra.x * nx + ra.y * ny + radius;
    const tangentB = rb.x * nx + rb.y * ny - radius;
    const slip = (b.vx - a.vx) * tx + (b.vy - a.vy) * ty + b.spin * tangentB - a.spin * tangentA;
    const grip = -slip / (2 + (tangentA ** 2 + tangentB ** 2) / inertia);
    const gripLimit = contactFriction * force;
    const tangentForce = Math.max(-gripLimit, Math.min(gripLimit, grip));
    a.vx -= tangentForce * tx;
    a.vy -= tangentForce * ty;
    a.spin -= tangentForce * tangentA / inertia;
    b.vx += tangentForce * tx;
    b.vy += tangentForce * ty;
    b.spin += tangentForce * tangentB / inertia;

    if (force > 65) effects?.hit(a.x + ra.x + nx * radius, a.y + ra.y + ny * radius, force);
  }
  const correction = Math.max(0, 2 * radius - gap - .25) * .31;
  a.x -= nx * correction;
  a.y -= ny * correction;
  b.x += nx * correction;
  b.y += ny * correction;
}

function advance(shot, effects, fallTime = .48) {
  const { pens } = shot;
  const dt = timeStep;
  shot.elapsed += dt;
  let moving = false;
  for (const active of pens) {
    active.x += active.vx * dt;
    active.y += active.vy * dt;
    active.angle += active.spin * dt;
    if (active.fallen) {
      active.fall += dt;
      continue;
    }
    active.vx *= Math.exp(-deskDrag * dt);
    active.vy *= Math.exp(-deskDrag * dt);
    active.spin *= Math.exp(-2.5 * dt);
    if (active.x < board.left || active.x > board.right || active.y < board.top || active.y > board.bottom) {
      active.fallen = true;
      effects?.fall();
    }
    moving ||= Math.hypot(active.vx, active.vy) > 11 || Math.abs(active.spin) > .14;
  }
  collide(pens[0], pens[1], effects);
  if (pens.some(active => active.fallen)) {
    return pens.every(active => active.fallen) || pens.some(active => active.fall > fallTime) ? 'result' : null;
  }
  shot.quiet = moving ? 0 : shot.quiet + dt;
  if (shot.quiet > .15 || shot.elapsed > 4.4) {
    for (const active of pens) active.vx = active.vy = active.spin = 0;
    return 'turn';
  }
  return null;
}

return { board, matchTarget, halfLength, timeStep, openingPens, launch, powerForDistance, advance };
})();
if (typeof module !== 'undefined') module.exports = globalThis.DeskPhysics;
