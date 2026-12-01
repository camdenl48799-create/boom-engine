/**
 * The game runtime: the rules and physics that make a generated game playable.
 *
 * It reads a level scene (the same objects you see in the editor, with their
 * game roles), then moves the player and enemies, handles jumping, stomping,
 * shooting, pickups, the exit, timers, winning and losing.
 *
 * It has no graphics in it at all — player.ts draws whatever this says is
 * happening — which also means it can be tested without a screen.
 */
import type { BoomScene, SceneNode } from "../core/scene";
import type { GameBlueprint, LevelGoals } from "./combiner";
import { SHAPE_BASE_SIZE, type ControllerTemplate, type PlayMode } from "./templates";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export interface Player {
  pos: Vec3;
  vel: Vec3;
  size: Vec3;
  spawn: Vec3;
  grounded: boolean;
  coyote: number;
  jumpBuffer: number;
  facing: { x: number; z: number };
  yaw: number;
  invulnerable: number;
  attackCooldown: number;
  knock: { x: number; z: number };
}

export interface Enemy {
  id: string;
  name: string;
  kind: "walker" | "shooter" | "boss";
  pos: Vec3;
  home: Vec3;
  size: Vec3;
  vy: number;
  health: number;
  maxHealth: number;
  speed: number;
  damage: number;
  score: number;
  patrol: { axis: "x" | "z"; min: number; max: number } | null;
  dir: 1 | -1;
  fireInterval: number;
  fireTimer: number;
  projectileSpeed: number;
  range: number;
  hurtTimer: number;
  jumpTimer: number;
  alive: boolean;
}

export interface Pickup {
  id: string;
  name: string;
  kind: "coin" | "health" | "key";
  pos: Vec3;
  size: Vec3;
  score: number;
  heal: number;
  collected: boolean;
}

export interface Projectile {
  id: number;
  pos: Vec3;
  vel: Vec3;
  radius: number;
  from: "player" | "enemy";
  damage: number;
  life: number;
}

export interface Exit {
  id: string;
  pos: Vec3;
  size: Vec3;
}

export type GameEventType =
  | "coin" | "health" | "key" | "hurt" | "stomp" | "hit" | "enemy-down" | "boss-down" | "shoot"
  | "fell" | "locked" | "unlocked" | "level-complete" | "won" | "lost";

export interface GameEvent {
  type: GameEventType;
  message?: string;
  id?: string;
}

export interface LevelState {
  index: number;
  name: string;
  mode: PlayMode;
  sky: string;
  solids: Box[];
  player: Player;
  enemies: Enemy[];
  pickups: Pickup[];
  exit: Exit | null;
  projectiles: Projectile[];
  goals: LevelGoals;
  coinsTotal: number;
  coinsCollected: number;
  keysNeeded: number;
  keysCollected: number;
  time: number;
  deathY: number;
  exitOpen: boolean;
  hintCooldown: number;
  /** False when there's nothing to do (e.g. the exit was deleted) — then the level never ends by itself. */
  hasGoal: boolean;
}

export interface GameSession {
  blueprint: GameBlueprint;
  controller: ControllerTemplate;
  scenes: BoomScene[];
  levelIndex: number;
  score: number;
  health: number;
  maxHealth: number;
  status: "playing" | "level-complete" | "won" | "lost";
  lostReason: string;
  level: LevelState;
  events: GameEvent[];
  scoreAtLevelStart: number;
  nextProjectileId: number;
}

export interface GameInput {
  /** -1 = left, 1 = right (strafe in first-person). */
  moveX: number;
  /** 1 = forward / up, -1 = back / down. */
  moveY: number;
  /** True only on the frame the jump key went down. */
  jump: boolean;
  jumpHeld: boolean;
  shoot: boolean;
  /** Top-down: shoot in this direction (arrow keys). */
  aim: { x: number; z: number } | null;
  /** First-person: which way the player is looking, in radians. */
  yaw: number;
}

export const NO_INPUT: GameInput = { moveX: 0, moveY: 0, jump: false, jumpHeld: false, shoot: false, aim: null, yaw: 0 };

const STEP = 1 / 120;
const EPS = 1e-4;
const PLAYER_SHOT_SPEED = 18;
const CHASE_RANGE = 7;
const LEVEL_BONUS = 100;

// ---------------------------------------------------------------------------
// Small geometry helpers
// ---------------------------------------------------------------------------

const boxAt = (pos: Vec3, size: Vec3): Box => ({
  minX: pos.x - size.x / 2, maxX: pos.x + size.x / 2,
  minY: pos.y - size.y / 2, maxY: pos.y + size.y / 2,
  minZ: pos.z - size.z / 2, maxZ: pos.z + size.z / 2,
});

const overlap = (a: Box, b: Box) =>
  a.minX < b.maxX - EPS && a.maxX > b.minX + EPS &&
  a.minY < b.maxY - EPS && a.maxY > b.minY + EPS &&
  a.minZ < b.maxZ - EPS && a.maxZ > b.minZ + EPS;

const sphereHitsBox = (center: Vec3, radius: number, box: Box) => {
  const dx = Math.max(box.minX - center.x, 0, center.x - box.maxX);
  const dy = Math.max(box.minY - center.y, 0, center.y - box.maxY);
  const dz = Math.max(box.minZ - center.z, 0, center.z - box.maxZ);
  return dx * dx + dy * dy + dz * dz < radius * radius;
};

const approach = (value: number, target: number, amount: number) =>
  value < target ? Math.min(target, value + amount) : Math.max(target, value - amount);

/** Moves a box along one axis and pushes it back out of anything solid. Returns true if it bumped into something. */
function moveAxis(pos: Vec3, size: Vec3, axis: "x" | "y" | "z", delta: number, solids: Box[]): boolean {
  if (!delta) return false;
  pos[axis] += delta;
  let hit = false;
  const half = axis === "x" ? size.x / 2 : axis === "y" ? size.y / 2 : size.z / 2;
  for (const solid of solids) {
    if (!overlap(boxAt(pos, size), solid)) continue;
    hit = true;
    const min = axis === "x" ? solid.minX : axis === "y" ? solid.minY : solid.minZ;
    const max = axis === "x" ? solid.maxX : axis === "y" ? solid.maxY : solid.maxZ;
    pos[axis] = delta > 0 ? min - half : max + half;
  }
  return hit;
}

// ---------------------------------------------------------------------------
// Loading a level from its scene
// ---------------------------------------------------------------------------

function sizeOf(node: SceneNode): Vec3 {
  const base = node.type === "sphere" ? SHAPE_BASE_SIZE.sphere : SHAPE_BASE_SIZE.cube;
  const s = node.transform.scale;
  return { x: Math.abs(s.x) * base, y: Math.abs(s.y) * base, z: Math.abs(s.z) * base };
}

export function loadLevelState(blueprint: GameBlueprint, scene: BoomScene, index: number): LevelState {
  const controller = blueprint.controller;
  const plan = blueprint.levels[index];
  const nodes = Object.values(scene.nodes).filter((node) => node.type !== "scene" && node.visible);
  const solids: Box[] = [];
  const enemies: Enemy[] = [];
  const pickups: Pickup[] = [];
  let exit: Exit | null = null;
  let playerNode: SceneNode | null = null;

  for (const node of nodes) {
    if (node.type !== "cube" && node.type !== "sphere") continue;
    const pos = { ...node.transform.position };
    const size = sizeOf(node);
    const tag = node.game;
    // Anything you add yourself in the editor (with no game role) becomes a solid block.
    if (!tag || tag.role === "solid") {
      solids.push(boxAt(pos, size));
    } else if (tag.role === "player") {
      playerNode ??= node;
    } else if (tag.role === "exit") {
      exit ??= { id: node.id, pos, size };
    } else if (tag.role === "pickup") {
      const kind = tag.kind === "health" || tag.kind === "key" ? tag.kind : "coin";
      pickups.push({ id: node.id, name: node.name, kind, pos, size, score: tag.score ?? 10, heal: tag.heal ?? 1, collected: false });
    } else if (tag.role === "enemy") {
      const kind = tag.kind === "shooter" || tag.kind === "boss" ? tag.kind : "walker";
      const axis = tag.patrolAxis ?? "x";
      const origin = axis === "x" ? pos.x : pos.z;
      const health = Math.max(1, tag.health ?? 1);
      enemies.push({
        id: node.id, name: node.name, kind, pos, home: { ...pos }, size, vy: 0,
        health, maxHealth: health, speed: tag.speed ?? 2, damage: tag.damage ?? 1, score: tag.score ?? 50,
        patrol: tag.patrolMin !== undefined && tag.patrolMax !== undefined ? { axis, min: origin + tag.patrolMin, max: origin + tag.patrolMax } : null,
        dir: 1, fireInterval: tag.fireInterval ?? 0, fireTimer: (tag.fireInterval ?? 0) * 0.6,
        projectileSpeed: tag.projectileSpeed ?? 8, range: tag.range ?? 12, hurtTimer: 0, jumpTimer: 2.5, alive: true,
      });
    }
  }

  const playerSize = playerNode ? sizeOf(playerNode) : { ...controller.playerSize };
  const spawn = playerNode ? { ...playerNode.transform.position } : { x: 0, y: playerSize.y / 2 + 0.01, z: 0 };
  const lowest = solids.length ? Math.min(...solids.map((solid) => solid.minY)) : spawn.y - 5;

  // In top-down / first-person, anything low enough to step over is floor, not a wall.
  const playerBottom = spawn.y - playerSize.y / 2;
  const blockers = controller.mode === "arena" ? solids.filter((solid) => solid.maxY > playerBottom + 0.3) : solids;

  const coinsTotal = pickups.filter((pickup) => pickup.kind === "coin").length;
  const keysNeeded = pickups.filter((pickup) => pickup.kind === "key").length;
  const goals: LevelGoals = {
    ...plan.goals,
    coinsRequired: plan.goals.coinsRequired && coinsTotal > 0,
    keysNeeded,
  };

  // Start facing the exit (or the middle of the map) so first-person players look the right way.
  const lookAt = exit?.pos ?? (solids.length ? { x: (Math.min(...solids.map((b) => b.minX)) + Math.max(...solids.map((b) => b.maxX))) / 2, y: 0, z: 0 } : { x: spawn.x + 1, y: 0, z: spawn.z });
  let lookX = lookAt.x - spawn.x;
  let lookZ = lookAt.z - spawn.z;
  if (controller.mode === "arena") [lookX, lookZ] = openDirection(spawn, playerSize, blockers, lookX, lookZ);
  const lookLength = Math.hypot(lookX, lookZ) || 1;

  const level: LevelState = {
    index,
    name: plan.name,
    mode: controller.mode,
    sky: plan.theme.sky,
    solids: blockers,
    player: {
      pos: { ...spawn }, vel: { x: 0, y: 0, z: 0 }, size: playerSize, spawn, grounded: false, coyote: 0, jumpBuffer: 0,
      facing: controller.mode === "arena" ? { x: lookX / lookLength, z: lookZ / lookLength } : { x: 1, z: 0 },
      yaw: Math.atan2(-lookX, -lookZ), invulnerable: 0, attackCooldown: 0, knock: { x: 0, z: 0 },
    },
    enemies,
    pickups,
    exit,
    projectiles: [],
    goals,
    coinsTotal,
    coinsCollected: 0,
    keysNeeded,
    keysCollected: 0,
    time: 0,
    deathY: Math.min(lowest, playerBottom) - 4,
    exitOpen: false,
    hintCooldown: 0,
    hasGoal: false,
  };
  level.hasGoal = Boolean(
    (goals.exitRequired && exit) || goals.coinsRequired || goals.surviveSeconds || keysNeeded ||
    (goals.bossRequired && enemies.some((enemy) => enemy.kind === "boss")) || (goals.exitRequired && !exit && coinsTotal > 0),
  );
  level.exitOpen = missingConditions(level).length === 0;
  return level;
}

/** Picks the most open direction to face at the start, leaning towards the exit. */
function openDirection(spawn: Vec3, size: Vec3, blockers: Box[], towardX: number, towardZ: number): [number, number] {
  const toward = Math.atan2(towardZ, towardX);
  let best: [number, number] = [towardX, towardZ];
  let bestScore = -Infinity;
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    let free = 0;
    while (free < 14) {
      const probe = { x: spawn.x + dx * (free + 0.5), y: spawn.y, z: spawn.z + dz * (free + 0.5) };
      if (blockers.some((box) => overlap(boxAt(probe, size), box))) break;
      free += 0.5;
    }
    const score = Math.min(free, 10) + 3 * Math.cos(angle - toward);
    if (score > bestScore) {
      bestScore = score;
      best = [dx, dz];
    }
  }
  return best;
}

/** Where the player should head next: a key, the boss, the exit or a coin. Used by the HUD arrow. */
export function objectiveTarget(session: GameSession): { pos: Vec3; label: string } | null {
  const level = session.level;
  const p = level.player.pos;
  const nearest = <T extends { pos: Vec3 }>(items: T[]) =>
    items.reduce<T | null>((best, item) => (!best || Math.hypot(item.pos.x - p.x, item.pos.z - p.z, item.pos.y - p.y) < Math.hypot(best.pos.x - p.x, best.pos.z - p.z, best.pos.y - p.y) ? item : best), null);
  const key = nearest(level.pickups.filter((pickup) => pickup.kind === "key" && !pickup.collected));
  if (key) return { pos: key.pos, label: "key" };
  const boss = nearest(level.enemies.filter((enemy) => enemy.kind === "boss" && enemy.alive));
  if (boss && level.goals.bossRequired) return { pos: boss.pos, label: "boss" };
  const coinsNeeded = level.goals.coinsRequired || (level.goals.exitRequired && !level.exit);
  const coin = coinsNeeded ? nearest(level.pickups.filter((pickup) => pickup.kind === "coin" && !pickup.collected)) : null;
  if (coin) return { pos: coin.pos, label: "coin" };
  if (level.exit && level.goals.exitRequired) return { pos: level.exit.pos, label: "exit" };
  return null;
}

// ---------------------------------------------------------------------------
// Session control
// ---------------------------------------------------------------------------

export function createSession(blueprint: GameBlueprint, scenes: BoomScene[], startLevel = 0): GameSession {
  // Play on copies, so playing never changes what's in the editor.
  const copies = scenes.map((scene) => structuredClone(scene));
  const index = Math.min(Math.max(0, startLevel), copies.length - 1);
  return {
    blueprint,
    controller: blueprint.controller,
    scenes: copies,
    levelIndex: index,
    score: 0,
    health: blueprint.playerHealth,
    maxHealth: blueprint.playerHealth,
    status: "playing",
    lostReason: "",
    level: loadLevelState(blueprint, copies[index], index),
    events: [],
    scoreAtLevelStart: 0,
    nextProjectileId: 1,
  };
}

export function retryLevel(session: GameSession): void {
  session.score = session.scoreAtLevelStart;
  session.health = session.maxHealth;
  session.status = "playing";
  session.lostReason = "";
  session.level = loadLevelState(session.blueprint, session.scenes[session.levelIndex], session.levelIndex);
}

export function restartGame(session: GameSession): void {
  session.levelIndex = 0;
  session.scoreAtLevelStart = 0;
  retryLevel(session);
}

/** After a level is finished: go to the next one, or win if it was the last. */
export function advanceLevel(session: GameSession): void {
  if (session.status !== "level-complete") return;
  if (session.levelIndex >= session.scenes.length - 1) {
    session.status = "won";
    session.events.push({ type: "won", message: "You beat every level!" });
    return;
  }
  session.levelIndex++;
  session.scoreAtLevelStart = session.score;
  session.status = "playing";
  session.level = loadLevelState(session.blueprint, session.scenes[session.levelIndex], session.levelIndex);
}

/** Takes the events that happened since the last call (for sounds, messages and effects). */
export function drainEvents(session: GameSession): GameEvent[] {
  const events = session.events;
  session.events = [];
  return events;
}

export interface LevelProgress {
  coins: string;
  keys: string;
  bosses: { name: string; health: number; maxHealth: number }[];
  timeLeft: number | null;
  surviveLeft: number | null;
  exitOpen: boolean;
  objective: string;
}

export function levelProgress(session: GameSession): LevelProgress {
  const level = session.level;
  const bosses = level.enemies.filter((enemy) => enemy.kind === "boss" && enemy.alive);
  return {
    coins: `${level.coinsCollected}/${level.coinsTotal}`,
    keys: `${level.keysCollected}/${level.keysNeeded}`,
    bosses: bosses.map((boss) => ({ name: boss.name, health: boss.health, maxHealth: boss.maxHealth })),
    timeLeft: level.goals.timeLimit ? Math.max(0, level.goals.timeLimit - level.time) : null,
    surviveLeft: level.goals.surviveSeconds ? Math.max(0, level.goals.surviveSeconds - level.time) : null,
    exitOpen: level.exitOpen,
    objective: objectiveText(level),
  };
}

function missingConditions(level: LevelState): string[] {
  const missing: string[] = [];
  if (level.goals.bossRequired && level.enemies.some((enemy) => enemy.kind === "boss" && enemy.alive)) missing.push("defeat the boss");
  if (level.keysCollected < level.keysNeeded) missing.push(level.keysNeeded - level.keysCollected === 1 ? "find the key" : `find ${level.keysNeeded - level.keysCollected} more keys`);
  // If the exit was deleted in the editor, collecting the coins finishes the level instead.
  const coinsNeeded = level.goals.coinsRequired || (level.goals.exitRequired && !level.exit && level.coinsTotal > 0);
  if (coinsNeeded && level.coinsCollected < level.coinsTotal) missing.push(`collect ${level.coinsTotal - level.coinsCollected} more coin${level.coinsTotal - level.coinsCollected === 1 ? "" : "s"}`);
  if (level.goals.surviveSeconds && level.time < level.goals.surviveSeconds) missing.push(`survive ${Math.ceil(level.goals.surviveSeconds - level.time)} more seconds`);
  return missing;
}

function objectiveText(level: LevelState): string {
  const missing = missingConditions(level);
  const needsExit = level.goals.exitRequired && level.exit;
  if (!level.hasGoal) return "Free play — this level has no exit.";
  if (!missing.length) return needsExit ? "Exit is open — get to it!" : "Done!";
  const text = missing.join(", then ");
  return (needsExit ? `${text}, then reach the exit` : text).replace(/^./, (c) => c.toUpperCase());
}

// ---------------------------------------------------------------------------
// The main update
// ---------------------------------------------------------------------------

export function stepSession(session: GameSession, input: GameInput, dt: number): void {
  if (session.status !== "playing") return;
  let remaining = Math.min(dt, 0.1);
  let first = true;
  while (remaining > 1e-6 && session.status === "playing") {
    const step = Math.min(STEP, remaining);
    // One-shot inputs (a jump press) only count once.
    tick(session, first ? input : { ...input, jump: false }, step);
    remaining -= step;
    first = false;
  }
}

function tick(session: GameSession, input: GameInput, dt: number): void {
  const level = session.level;
  const player = level.player;
  level.time += dt;
  level.hintCooldown -= dt;
  player.invulnerable -= dt;
  player.attackCooldown -= dt;

  const prevBottom = player.pos.y - player.size.y / 2;
  if (level.mode === "side") movePlayerSide(session, input, dt);
  else movePlayerArena(session, input, dt);
  if (session.status !== "playing") return;

  for (const enemy of level.enemies) {
    if (!enemy.alive) continue;
    enemy.hurtTimer -= dt;
    if (level.mode === "side") updateEnemySide(session, enemy, dt, prevBottom);
    else updateEnemyArena(session, enemy, dt);
    if (session.status !== "playing") return;
  }

  updateProjectiles(session, dt);
  if (session.status !== "playing") return;
  collectPickups(session);

  const wasOpen = level.exitOpen;
  level.exitOpen = missingConditions(level).length === 0;
  if (level.exitOpen && !wasOpen && level.goals.exitRequired && level.exit) session.events.push({ type: "unlocked", message: "The exit is open!" });

  if (level.goals.timeLimit && level.time >= level.goals.timeLimit) {
    lose(session, "Time's up!");
    return;
  }

  const touchingExit = level.exit && overlap(boxAt(player.pos, player.size), boxAt(level.exit.pos, level.exit.size));
  const needsExit = level.goals.exitRequired && level.exit;
  if (level.hasGoal && level.exitOpen && (!needsExit || touchingExit)) {
    completeLevel(session);
  } else if (touchingExit && !level.exitOpen && level.hintCooldown <= 0) {
    session.events.push({ type: "locked", message: `Locked: ${missingConditions(level).join(", ")}.` });
    level.hintCooldown = 1.5;
  }
}

function completeLevel(session: GameSession) {
  session.score += LEVEL_BONUS;
  session.status = "level-complete";
  session.events.push({ type: "level-complete", message: `${session.level.name} complete!` });
}

function lose(session: GameSession, reason: string) {
  session.status = "lost";
  session.lostReason = reason;
  session.events.push({ type: "lost", message: reason });
}

function hurtPlayer(session: GameSession, damage: number, from: Vec3) {
  const player = session.level.player;
  if (player.invulnerable > 0 || session.status !== "playing") return;
  session.health = Math.max(0, session.health - damage);
  player.invulnerable = 1.2;
  const dx = player.pos.x - from.x;
  const dz = player.pos.z - from.z;
  if (session.level.mode === "side") {
    player.vel.x = (dx >= 0 ? 1 : -1) * 7;
    player.vel.y = 6;
  } else {
    const length = Math.hypot(dx, dz) || 1;
    player.knock = { x: (dx / length) * 10, z: (dz / length) * 10 };
  }
  session.events.push({ type: "hurt" });
  if (session.health <= 0) lose(session, "You ran out of health.");
}

function defeatEnemy(session: GameSession, enemy: Enemy) {
  enemy.alive = false;
  session.score += enemy.score;
  session.events.push({ type: enemy.kind === "boss" ? "boss-down" : "enemy-down", id: enemy.id, message: enemy.kind === "boss" ? `${enemy.name} defeated!` : undefined });
}

function damageEnemy(session: GameSession, enemy: Enemy, amount: number, invulnerableFor: number) {
  if (enemy.hurtTimer > 0) return false;
  enemy.health -= amount;
  enemy.hurtTimer = invulnerableFor;
  if (enemy.health <= 0) defeatEnemy(session, enemy);
  else session.events.push({ type: "hit", id: enemy.id });
  return true;
}

function fire(session: GameSession, from: Vec3, dir: Vec3, speed: number, owner: "player" | "enemy", offset: number) {
  const length = Math.hypot(dir.x, dir.y, dir.z) || 1;
  const n = { x: dir.x / length, y: dir.y / length, z: dir.z / length };
  session.level.projectiles.push({
    id: session.nextProjectileId++,
    pos: { x: from.x + n.x * offset, y: from.y + n.y * offset, z: from.z + n.z * offset },
    vel: { x: n.x * speed, y: n.y * speed, z: n.z * speed },
    radius: owner === "player" ? 0.2 : 0.25,
    from: owner,
    damage: 1,
    life: owner === "player" ? 1.1 : 4,
  });
}

// --- Platformer -------------------------------------------------------------

function movePlayerSide(session: GameSession, input: GameInput, dt: number) {
  const { level, controller } = session;
  const p = level.player;
  const target = Math.max(-1, Math.min(1, input.moveX)) * controller.moveSpeed;
  p.vel.x = approach(p.vel.x, target, (p.grounded ? 70 : 40) * dt);
  if (input.moveX) p.facing = { x: Math.sign(input.moveX), z: 0 };

  p.jumpBuffer = input.jump ? 0.12 : p.jumpBuffer - dt;
  p.coyote = p.grounded ? 0.1 : p.coyote - dt;
  if (p.jumpBuffer > 0 && p.coyote > 0) {
    p.vel.y = controller.jumpSpeed;
    p.jumpBuffer = 0;
    p.coyote = 0;
    p.grounded = false;
  }
  // Letting go of jump early gives a smaller hop.
  const gravity = controller.gravity * (!input.jumpHeld && p.vel.y > 0 ? 2.2 : 1);
  p.vel.y = Math.max(-28, p.vel.y - gravity * dt);

  if (moveAxis(p.pos, p.size, "x", p.vel.x * dt, level.solids)) p.vel.x = 0;
  const falling = p.vel.y < 0;
  p.grounded = false;
  if (moveAxis(p.pos, p.size, "y", p.vel.y * dt, level.solids)) {
    if (falling) p.grounded = true;
    p.vel.y = 0;
  }

  if (p.pos.y < level.deathY) {
    session.events.push({ type: "fell", message: "Ouch! Back to the start." });
    session.health = Math.max(0, session.health - 1);
    if (session.health <= 0) {
      lose(session, "You fell one too many times.");
      return;
    }
    p.pos = { ...p.spawn };
    p.vel = { x: 0, y: 0, z: 0 };
    p.invulnerable = 1;
  }
}

function updateEnemySide(session: GameSession, enemy: Enemy, dt: number, prevPlayerBottom: number) {
  const { level, controller } = session;
  const p = level.player;
  const hurt = 1 - enemy.health / enemy.maxHealth;

  if (enemy.kind !== "shooter" && enemy.patrol) {
    const speed = enemy.speed * (enemy.kind === "boss" ? 1 + hurt * 0.6 : 1);
    enemy.pos.x += enemy.dir * speed * dt;
    if (enemy.pos.x > enemy.patrol.max) { enemy.pos.x = enemy.patrol.max; enemy.dir = -1; }
    if (enemy.pos.x < enemy.patrol.min) { enemy.pos.x = enemy.patrol.min; enemy.dir = 1; }
  }
  if (enemy.kind === "boss") {
    enemy.jumpTimer -= dt;
    if (enemy.jumpTimer <= 0 && enemy.pos.y <= enemy.home.y + 0.01) {
      enemy.vy = 9;
      enemy.jumpTimer = 2.8 - hurt * 1.2;
    }
    enemy.vy -= controller.gravity * 0.8 * dt;
    enemy.pos.y += enemy.vy * dt;
    if (enemy.pos.y < enemy.home.y) { enemy.pos.y = enemy.home.y; enemy.vy = 0; }
  }

  if (enemy.fireInterval > 0) {
    enemy.fireTimer -= dt;
    const dx = p.pos.x - enemy.pos.x;
    const dy = p.pos.y - enemy.pos.y;
    if (enemy.fireTimer <= 0) {
      if (Math.abs(dx) < enemy.range && Math.abs(dy) < 5) {
        const offset = enemy.size.x / 2 + 0.3;
        fire(session, enemy.pos, { x: dx, y: dy * 0.5, z: 0 }, enemy.projectileSpeed, "enemy", offset);
        if (enemy.kind === "boss" && hurt >= 0.5) {
          fire(session, enemy.pos, { x: dx, y: dy * 0.5 + Math.abs(dx) * 0.3, z: 0 }, enemy.projectileSpeed, "enemy", offset);
          fire(session, enemy.pos, { x: dx, y: dy * 0.5 - Math.abs(dx) * 0.3, z: 0 }, enemy.projectileSpeed, "enemy", offset);
        }
        enemy.fireTimer = enemy.fireInterval * (enemy.kind === "boss" ? 1 - hurt * 0.4 : 1);
      } else {
        enemy.fireTimer = 0.4;
      }
    }
  }

  // Touching: landing on top is a stomp, anything else hurts.
  const playerBox = boxAt(p.pos, p.size);
  const enemyBox = boxAt(enemy.pos, enemy.size);
  if (!overlap(playerBox, enemyBox)) return;
  if (p.vel.y <= 0 && prevPlayerBottom >= enemyBox.maxY - 0.35) {
    damageEnemy(session, enemy, 1, enemy.kind === "boss" ? 0.8 : 0);
    session.events.push({ type: "stomp", id: enemy.id });
    p.pos.y = enemyBox.maxY + p.size.y / 2 + 0.01;
    p.vel.y = controller.jumpSpeed * 0.75;
    p.grounded = false;
  } else {
    hurtPlayer(session, enemy.damage, enemy.pos);
  }
}

// --- Top-down and first-person ----------------------------------------------

function movePlayerArena(session: GameSession, input: GameInput, dt: number) {
  const { level, controller } = session;
  const p = level.player;
  let mx: number;
  let mz: number;
  if (controller.camera === "first-person") {
    p.yaw = input.yaw;
    const fx = -Math.sin(p.yaw);
    const fz = -Math.cos(p.yaw);
    mx = Math.cos(p.yaw) * input.moveX + fx * input.moveY;
    mz = -Math.sin(p.yaw) * input.moveX + fz * input.moveY;
    p.facing = { x: fx, z: fz };
  } else {
    mx = input.moveX;
    mz = -input.moveY;
  }
  const length = Math.hypot(mx, mz);
  if (length > 1) { mx /= length; mz /= length; }
  if (controller.camera !== "first-person") {
    if (input.aim) p.facing = { ...input.aim };
    else if (length > 0.1) p.facing = { x: mx / Math.max(length, 1e-6), z: mz / Math.max(length, 1e-6) };
  }

  const decay = Math.exp(-8 * dt);
  p.knock = { x: p.knock.x * decay, z: p.knock.z * decay };
  p.vel.x = mx * controller.moveSpeed + p.knock.x;
  p.vel.z = mz * controller.moveSpeed + p.knock.z;
  moveAxis(p.pos, p.size, "x", p.vel.x * dt, level.solids);
  moveAxis(p.pos, p.size, "z", p.vel.z * dt, level.solids);

  const wantsShot = input.shoot || (controller.camera === "top" && input.aim !== null);
  if (wantsShot && p.attackCooldown <= 0) {
    const dir = input.aim && controller.camera === "top" ? input.aim : p.facing;
    const from = { x: p.pos.x, y: p.pos.y + p.size.y * 0.15, z: p.pos.z };
    fire(session, from, { x: dir.x, y: 0, z: dir.z }, PLAYER_SHOT_SPEED, "player", 0.6);
    p.attackCooldown = 0.22;
    session.events.push({ type: "shoot" });
  }
}

function updateEnemyArena(session: GameSession, enemy: Enemy, dt: number) {
  const { level } = session;
  const p = level.player;
  const dx = p.pos.x - enemy.pos.x;
  const dz = p.pos.z - enemy.pos.z;
  const distance = Math.hypot(dx, dz) || 1e-6;
  const hurt = 1 - enemy.health / enemy.maxHealth;

  if (enemy.kind === "walker" || enemy.kind === "boss") {
    const chase = enemy.kind === "boss" ? distance < 30 : distance < CHASE_RANGE;
    if (chase) {
      const speed = enemy.speed * (enemy.kind === "boss" ? 1 + hurt * 0.5 : 1.15);
      moveAxis(enemy.pos, enemy.size, "x", (dx / distance) * speed * dt, level.solids);
      moveAxis(enemy.pos, enemy.size, "z", (dz / distance) * speed * dt, level.solids);
    } else if (enemy.patrol) {
      const axis = enemy.patrol.axis;
      const blocked = moveAxis(enemy.pos, enemy.size, axis, enemy.dir * enemy.speed * dt, level.solids);
      const value = enemy.pos[axis];
      if (blocked || value > enemy.patrol.max) enemy.dir = -1;
      if (value < enemy.patrol.min) enemy.dir = 1;
    }
  }

  if (enemy.fireInterval > 0) {
    enemy.fireTimer -= dt;
    if (enemy.fireTimer <= 0) {
      if (distance < enemy.range) {
        const from = { x: enemy.pos.x, y: p.pos.y + p.size.y * 0.15, z: enemy.pos.z };
        const offset = Math.max(enemy.size.x, enemy.size.z) / 2 + 0.3;
        if (enemy.kind === "boss") {
          const count = hurt >= 0.5 ? 12 : 8;
          const turn = level.time * 0.7;
          for (let i = 0; i < count; i++) {
            const angle = turn + (i / count) * Math.PI * 2;
            fire(session, from, { x: Math.cos(angle), y: 0, z: Math.sin(angle) }, enemy.projectileSpeed, "enemy", offset);
          }
          enemy.fireTimer = enemy.fireInterval * (1 - hurt * 0.35);
        } else {
          fire(session, from, { x: dx, y: 0, z: dz }, enemy.projectileSpeed, "enemy", offset);
          enemy.fireTimer = enemy.fireInterval;
        }
      } else {
        enemy.fireTimer = 0.4;
      }
    }
  }

  if (overlap(boxAt(p.pos, p.size), boxAt(enemy.pos, enemy.size))) hurtPlayer(session, enemy.damage, enemy.pos);
}

// --- Shared -------------------------------------------------------------------

function updateProjectiles(session: GameSession, dt: number) {
  const level = session.level;
  const playerBox = boxAt(level.player.pos, level.player.size);
  const keep: Projectile[] = [];
  for (const shot of level.projectiles) {
    shot.pos.x += shot.vel.x * dt;
    shot.pos.y += shot.vel.y * dt;
    shot.pos.z += shot.vel.z * dt;
    shot.life -= dt;
    if (shot.life <= 0 || level.solids.some((solid) => sphereHitsBox(shot.pos, shot.radius * 0.6, solid))) continue;
    if (shot.from === "enemy") {
      if (sphereHitsBox(shot.pos, shot.radius, playerBox)) {
        hurtPlayer(session, shot.damage, shot.pos);
        if (session.status !== "playing") return;
        continue;
      }
    } else {
      const target = level.enemies.find((enemy) => enemy.alive && sphereHitsBox(shot.pos, shot.radius, boxAt(enemy.pos, enemy.size)));
      if (target) {
        damageEnemy(session, target, shot.damage, target.kind === "boss" ? 0.1 : 0);
        continue;
      }
    }
    keep.push(shot);
  }
  level.projectiles = keep;
}

function collectPickups(session: GameSession) {
  const level = session.level;
  const p = level.player;
  const reach = { x: p.size.x + 0.2, y: p.size.y + 0.2, z: p.size.z + 0.2 };
  const playerBox = boxAt(p.pos, reach);
  for (const pickup of level.pickups) {
    if (pickup.collected || !overlap(playerBox, boxAt(pickup.pos, pickup.size))) continue;
    if (pickup.kind === "health" && session.health >= session.maxHealth) continue;
    pickup.collected = true;
    session.score += pickup.score;
    if (pickup.kind === "coin") level.coinsCollected++;
    if (pickup.kind === "key") level.keysCollected++;
    if (pickup.kind === "health") session.health = Math.min(session.maxHealth, session.health + pickup.heal);
    session.events.push({ type: pickup.kind, id: pickup.id });
  }
}
