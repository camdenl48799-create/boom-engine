/**
 * The Game Builder template library (part 2 of 2): level layouts.
 *
 * A layout lays out the ground, platforms and walls of one level and marks
 * "slots" — good spots for the player start, the exit, enemies and pickups.
 * The combiner then decides what actually goes in each slot.
 *
 * Platformer layouts are built from short "chunks" (flat ground, a gap, steps…)
 * that are sized so the player can always make the jumps.
 * Top-down / first-person layouts are grids of rooms joined by doorways.
 */
import type { Rng } from "./rng";
import type { PlayMode } from "./templates";

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

/** A box given by its centre and full size. */
export interface BoxSpec {
  x: number;
  y: number;
  z: number;
  w: number;
  h: number;
  d: number;
}

export type SolidKind = "ground" | "platform" | "wall" | "pillar";

export interface SolidPiece {
  kind: SolidKind;
  box: BoxSpec;
}

export interface Patrol {
  axis: "x" | "z";
  min: number;
  max: number;
}

export interface Slot {
  /** For enemies, the point under their feet. For pickups, their centre. */
  pos: Vec3;
  /** How far through the level this slot is, from 0 (start) to 1 (end). */
  progress: number;
  patrol?: Patrol;
}

export interface LayoutResult {
  solids: SolidPiece[];
  /** Point under the player's feet at the start. */
  playerStart: Vec3;
  /** Point under the exit. */
  exit: Vec3;
  walkerSlots: Slot[];
  shooterSlots: Slot[];
  coinSlots: Slot[];
  itemSlots: Slot[];
  keySlots: Slot[];
  bossSlot: Slot;
  bounds: { minX: number; maxX: number; minY: number; maxY: number; minZ: number; maxZ: number };
}

export interface LayoutContext {
  rng: Rng;
  levelIndex: number;
  levelCount: number;
  /** 0 on the first level, rising to 1 on the last — later levels are bigger and harder. */
  ramp: number;
  /** Roughly how many enemies this level needs room for. */
  enemyBudget: number;
  /** Roughly how many coins this level needs room for. */
  coinBudget: number;
  /** Whether a boss will be placed (platformer adds a boss arena). */
  withBoss: boolean;
}

export interface LayoutTemplate {
  id: string;
  name: string;
  description: string;
  mode: PlayMode;
  build(ctx: LayoutContext): LayoutResult;
}

const round = (value: number) => Math.round(value * 100) / 100;

// ---------------------------------------------------------------------------
// Platformer layouts
// ---------------------------------------------------------------------------

type ChunkKind = "flat" | "gap" | "steps" | "floaters" | "tower" | "high-road";

const GROUND_BOTTOM = -3;
const GROUND_DEPTH = 4;
const PLATFORM_THICKNESS = 0.6;

interface Course {
  rng: Rng;
  ramp: number;
  x: number;
  solids: SolidPiece[];
  walkerSlots: Slot[];
  shooterSlots: Slot[];
  coinSlots: Slot[];
  itemSlots: Slot[];
  keySlots: Slot[];
}

function ground(course: Course, x0: number, x1: number, top = 0) {
  course.solids.push({
    kind: "ground",
    box: { x: round((x0 + x1) / 2), y: round((top + GROUND_BOTTOM) / 2), z: 0, w: round(x1 - x0), h: round(top - GROUND_BOTTOM), d: GROUND_DEPTH },
  });
}

function platform(course: Course, x0: number, x1: number, top: number, thickness = PLATFORM_THICKNESS) {
  course.solids.push({
    kind: "platform",
    box: { x: round((x0 + x1) / 2), y: round(top - thickness / 2), z: 0, w: round(x1 - x0), h: thickness, d: 3 },
  });
}

/** A solid block that sits on the ground (used for towers). */
function block(course: Course, x0: number, x1: number, bottom: number, top: number) {
  course.solids.push({
    kind: "platform",
    box: { x: round((x0 + x1) / 2), y: round((bottom + top) / 2), z: 0, w: round(x1 - x0), h: round(top - bottom), d: 3 },
  });
}

const at = (x: number, y: number): Vec3 => ({ x: round(x), y: round(y), z: 0 });

function coinRow(course: Course, x0: number, x1: number, y: number, spacing = 1.6) {
  const count = Math.max(1, Math.floor((x1 - x0) / spacing));
  const step = (x1 - x0) / count;
  for (let i = 0; i < count; i++) course.coinSlots.push({ pos: at(x0 + step * (i + 0.5), y), progress: 0 });
}

function walkerOn(course: Course, x0: number, x1: number, y: number) {
  if (x1 - x0 < 2.5) return;
  // Long stretches are split so several walkers can share them, each with its own patrol.
  const parts = Math.max(1, Math.floor((x1 - x0) / 4.5));
  const width = (x1 - x0) / parts;
  for (let i = 0; i < parts; i++) {
    const a = x0 + width * i;
    const b = a + width;
    const x = course.rng.float(a + Math.min(0.5, width / 3), b - Math.min(0.5, width / 3));
    course.walkerSlots.push({ pos: at(x, y), progress: 0, patrol: { axis: "x", min: round(a), max: round(b) } });
  }
}

const CHUNKS: Record<ChunkKind, (course: Course) => void> = {
  flat(course) {
    const { rng } = course;
    const x0 = course.x;
    const x1 = x0 + rng.float(8, 12);
    ground(course, x0, x1);
    walkerOn(course, x0 + 1, x1 - 1, 0);
    coinRow(course, x0 + 2, x1 - 2, rng.pick([1.1, 1.1, 2.2]));
    course.itemSlots.push({ pos: at((x0 + x1) / 2, 0.8), progress: 0 });
    course.shooterSlots.push({ pos: at(x1 - 1.2, 0), progress: 0 });
    course.x = x1;
  },
  gap(course) {
    const { rng } = course;
    const gap = rng.float(2, 2.6 + 0.9 * course.ramp);
    const start = course.x;
    [0.25, 0.5, 0.75].forEach((t, i) => course.coinSlots.push({ pos: at(start + gap * t, i === 1 ? 2.1 : 1.5), progress: 0 }));
    const x0 = start + gap;
    const x1 = x0 + rng.float(5, 8);
    ground(course, x0, x1);
    walkerOn(course, x0 + 1.2, x1 - 0.8, 0);
    course.itemSlots.push({ pos: at(x1 - 1.5, 0.8), progress: 0 });
    course.x = x1;
  },
  steps(course) {
    const { rng } = course;
    const width = rng.float(2, 2.6);
    const rise = rng.float(0.8, 1);
    let x = course.x;
    for (let i = 1; i <= 3; i++) {
      const top = round(rise * i);
      ground(course, x, x + width, top);
      course.coinSlots.push({ pos: at(x + width / 2, top + 1), progress: 0 });
      if (i === 3) course.keySlots.push({ pos: at(x + width / 2, top + 0.8), progress: 0 });
      x += width;
    }
    const x1 = x + rng.float(6, 9);
    ground(course, x, x1);
    walkerOn(course, x + 1, x1 - 1, 0);
    course.shooterSlots.push({ pos: at(x1 - 1, 0), progress: 0 });
    course.x = x1;
  },
  floaters(course) {
    const { rng } = course;
    let x = course.x;
    let top = 0;
    const count = rng.int(2, 3);
    for (let i = 0; i < count; i++) {
      x += rng.float(1.6, 2.4 + 0.3 * course.ramp);
      const width = rng.float(2.4, 3.2);
      top = round(Math.min(2, Math.max(0.8, top + rng.float(-0.5, 1))));
      platform(course, x, x + width, top);
      course.coinSlots.push({ pos: at(x + width / 2, top + 1), progress: 0 });
      if (width > 2.8) course.shooterSlots.push({ pos: at(x + width / 2, top), progress: 0 });
      course.keySlots.push({ pos: at(x + width / 2, top + 0.8), progress: 0 });
      x += width;
    }
    x += rng.float(1.6, 2.4);
    const x1 = x + rng.float(5, 7);
    ground(course, x, x1);
    course.itemSlots.push({ pos: at(x + 1.5, 0.8), progress: 0 });
    course.shooterSlots.push({ pos: at(x1 - 1, 0), progress: 0 });
    course.x = x1;
  },
  tower(course) {
    const { rng } = course;
    const x0 = course.x;
    const x1 = x0 + rng.float(9, 12);
    ground(course, x0, x1);
    const towerX0 = x0 + rng.float(4, 5);
    const towerX1 = towerX0 + 2.4;
    const top = round(rng.float(1.3, 1.6 + 0.3 * course.ramp));
    block(course, towerX0, towerX1, 0, top);
    course.shooterSlots.push({ pos: at((towerX0 + towerX1) / 2, top), progress: 0 });
    course.keySlots.push({ pos: at((towerX0 + towerX1) / 2, top + 0.8), progress: 0 });
    coinRow(course, towerX0 + 0.3, towerX1 - 0.3, top + 1, 1.1);
    walkerOn(course, x0 + 0.6, towerX0 - 0.6, 0);
    walkerOn(course, towerX1 + 0.6, x1 - 0.6, 0);
    course.x = x1;
  },
  "high-road"(course) {
    const { rng } = course;
    const x0 = course.x;
    const x1 = x0 + rng.float(10, 13);
    ground(course, x0, x1);
    const px0 = x0 + rng.float(3, 4);
    const px1 = px0 + rng.float(4, 5);
    // Thin and high enough that the player can still walk underneath it.
    const top = 1.85;
    platform(course, px0, px1, top, 0.3);
    coinRow(course, px0 + 0.4, px1 - 0.4, top + 0.9, 1.3);
    course.itemSlots.push({ pos: at((px0 + px1) / 2, top + 0.8), progress: 0 });
    course.keySlots.push({ pos: at(px1 - 0.6, top + 0.8), progress: 0 });
    walkerOn(course, x0 + 0.8, x1 - 0.8, 0);
    course.x = x1;
  },
};

function buildCourse(ctx: LayoutContext, weights: readonly (readonly [ChunkKind, number])[]): LayoutResult {
  const { rng } = ctx;
  const course: Course = { rng, ramp: ctx.ramp, x: 6, solids: [], walkerSlots: [], shooterSlots: [], coinSlots: [], itemSlots: [], keySlots: [] };

  // Safe starting ground with the player on it.
  ground(course, -7, 6);
  const playerStart = at(-4, 0);
  coinRow(course, 0, 5, 1.1);

  const minChunks = 4 + Math.min(ctx.levelIndex, 4) + Math.round(ctx.ramp * 2);
  const maxChunks = 24;
  let chunks = 0;
  let previous: ChunkKind | null = null;
  const needsMore = () =>
    course.walkerSlots.length + course.shooterSlots.length < ctx.enemyBudget * 1.6 + 2 ||
    course.coinSlots.length < ctx.coinBudget * 1.4 + 2;
  while (chunks < maxChunks && (chunks < minChunks || needsMore())) {
    let kind = rng.weighted(weights);
    if (kind === previous && weights.length > 1) kind = rng.weighted(weights);
    CHUNKS[kind](course);
    previous = kind;
    chunks++;
  }

  // Boss arena: a long flat stretch the boss patrols.
  let bossSlot: Slot;
  if (ctx.withBoss) {
    const x0 = course.x;
    const x1 = x0 + 18 + ctx.ramp * 4;
    ground(course, x0, x1);
    bossSlot = { pos: at((x0 + x1) / 2 + 2, 0), progress: 0.95, patrol: { axis: "x", min: round(x0 + 3), max: round(x1 - 2) } };
    coinRow(course, x0 + 2, x0 + 6, 1.1);
    course.x = x1;
  } else {
    bossSlot = { pos: at(course.x - 4, 0), progress: 0.95, patrol: { axis: "x", min: round(course.x - 8), max: round(course.x - 1) } };
  }

  // Final stretch with the exit.
  const x0 = course.x;
  const x1 = x0 + rng.float(7, 9);
  ground(course, x0, x1);
  const exit = at(x1 - 2.5, 0);
  coinRow(course, x0 + 1, x1 - 4, 1.1);
  course.x = x1;

  const span = Math.max(1, x1 - playerStart.x);
  const withProgress = (slots: Slot[]) => slots.map((slot) => ({ ...slot, progress: round(Math.min(1, Math.max(0, (slot.pos.x - playerStart.x) / span))) }));
  const awayFromStart = (slots: Slot[]) => slots.filter((slot) => slot.pos.x > playerStart.x + 6);

  return {
    solids: course.solids,
    playerStart,
    exit,
    walkerSlots: withProgress(awayFromStart(course.walkerSlots)),
    shooterSlots: withProgress(awayFromStart(course.shooterSlots)),
    coinSlots: withProgress(course.coinSlots),
    itemSlots: withProgress(course.itemSlots),
    keySlots: withProgress(awayFromStart(course.keySlots)),
    bossSlot,
    bounds: { minX: -8, maxX: round(x1 + 1), minY: -8, maxY: 10, minZ: -GROUND_DEPTH / 2, maxZ: GROUND_DEPTH / 2 },
  };
}

// ---------------------------------------------------------------------------
// Top-down / first-person layouts (rooms joined by doorways)
// ---------------------------------------------------------------------------

const WALL_HEIGHT = 2.6;
const WALL_THICKNESS = 1;
const DOOR_WIDTH = 3.2;

interface RoomGridOptions {
  cols: number;
  rows: number;
  roomSize: number;
  extraDoors: number;
  allDoors?: boolean;
  pillars: [number, number];
}

interface Room {
  col: number;
  row: number;
  cx: number;
  cz: number;
  distance: number;
}

function buildRoomGrid(ctx: LayoutContext, options: RoomGridOptions): LayoutResult {
  const { rng } = ctx;
  const { cols, rows, roomSize: S } = options;
  const pitch = S + WALL_THICKNESS;
  const width = cols * pitch + WALL_THICKNESS;
  const depth = rows * pitch + WALL_THICKNESS;
  const ox = -width / 2;
  const oz = -depth / 2;
  const solids: SolidPiece[] = [];

  const rooms: Room[] = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      rooms.push({ col, row, cx: round(ox + col * pitch + WALL_THICKNESS + S / 2), cz: round(oz + row * pitch + WALL_THICKNESS + S / 2), distance: Infinity });
    }
  }
  const roomAt = (col: number, row: number) => rooms[row * cols + col];

  // Doorways: a random tree joins every room, then a few extra doors make loops.
  const doorKey = (a: Room, b: Room) => [a.row * cols + a.col, b.row * cols + b.col].sort((m, n) => m - n).join("-");
  const doors = new Set<string>();
  const neighbours = (room: Room) =>
    [[1, 0], [-1, 0], [0, 1], [0, -1]]
      .map(([dc, dr]) => [room.col + dc, room.row + dr])
      .filter(([c, r]) => c >= 0 && r >= 0 && c < cols && r < rows)
      .map(([c, r]) => roomAt(c, r));

  const startRoom = rng.pick([roomAt(0, 0), roomAt(cols - 1, 0), roomAt(0, rows - 1), roomAt(cols - 1, rows - 1)]);
  if (options.allDoors) {
    for (const room of rooms) for (const other of neighbours(room)) doors.add(doorKey(room, other));
  } else {
    const visited = new Set<Room>([startRoom]);
    const stack = [startRoom];
    while (stack.length) {
      const current = stack[stack.length - 1];
      const unvisited = neighbours(current).filter((room) => !visited.has(room));
      if (!unvisited.length) {
        stack.pop();
        continue;
      }
      const next = rng.pick(unvisited);
      doors.add(doorKey(current, next));
      visited.add(next);
      stack.push(next);
    }
    const allEdges = rooms.flatMap((room) => neighbours(room).map((other) => doorKey(room, other)));
    const spare = rng.shuffle([...new Set(allEdges)].filter((key) => !doors.has(key)));
    spare.slice(0, options.extraDoors).forEach((key) => doors.add(key));
  }

  // Distances from the start room (how many doorways away each room is).
  startRoom.distance = 0;
  const queue = [startRoom];
  while (queue.length) {
    const room = queue.shift()!;
    for (const other of neighbours(room)) {
      if (doors.has(doorKey(room, other)) && other.distance === Infinity) {
        other.distance = room.distance + 1;
        queue.push(other);
      }
    }
  }
  const maxDistance = Math.max(1, ...rooms.map((room) => room.distance));

  // Floor.
  solids.push({ kind: "ground", box: { x: 0, y: -0.25, z: 0, w: round(width), h: 0.5, d: round(depth) } });

  const wallX = (x: number, z0: number, z1: number) => {
    if (z1 - z0 > 0.05) solids.push({ kind: "wall", box: { x: round(x), y: WALL_HEIGHT / 2, z: round((z0 + z1) / 2), w: WALL_THICKNESS, h: WALL_HEIGHT, d: round(z1 - z0) } });
  };
  const wallZ = (z: number, x0: number, x1: number) => {
    if (x1 - x0 > 0.05) solids.push({ kind: "wall", box: { x: round((x0 + x1) / 2), y: WALL_HEIGHT / 2, z: round(z), w: round(x1 - x0), h: WALL_HEIGHT, d: WALL_THICKNESS } });
  };

  // Walls running north–south (between columns).
  for (let line = 0; line <= cols; line++) {
    const x = ox + line * pitch + WALL_THICKNESS / 2;
    for (let row = 0; row < rows; row++) {
      const z0 = oz + row * pitch;
      const z1 = z0 + pitch + WALL_THICKNESS;
      const inner = line > 0 && line < cols;
      if (inner && doors.has(doorKey(roomAt(line - 1, row), roomAt(line, row)))) {
        const cz = roomAt(line, row).cz;
        wallX(x, z0, cz - DOOR_WIDTH / 2);
        wallX(x, cz + DOOR_WIDTH / 2, z1);
      } else {
        wallX(x, z0, z1);
      }
    }
  }
  // Walls running east–west (between rows). Skip the corners already covered above.
  for (let line = 0; line <= rows; line++) {
    const z = oz + line * pitch + WALL_THICKNESS / 2;
    for (let col = 0; col < cols; col++) {
      const x0 = ox + col * pitch + WALL_THICKNESS;
      const x1 = x0 + S;
      const inner = line > 0 && line < rows;
      if (inner && doors.has(doorKey(roomAt(col, line - 1), roomAt(col, line)))) {
        const cx = roomAt(col, line).cx;
        wallZ(z, x0, cx - DOOR_WIDTH / 2);
        wallZ(z, cx + DOOR_WIDTH / 2, x1);
      } else {
        wallZ(z, x0, x1);
      }
    }
  }

  // Pillars sit in the corners of each room, never on the room's centre lines,
  // so the paths between doorways always stay open.
  const half = S / 2;
  const lanes = (room: Room) => {
    const offsets = S >= 18 ? [0, -S / 4, S / 4] : [0];
    return { xs: offsets.map((o) => room.cx + o), zs: offsets.map((o) => room.cz + o) };
  };
  const pillarBoxes: BoxSpec[] = [];
  for (const room of rooms) {
    const count = rng.int(options.pillars[0], options.pillars[1]) * (S >= 18 ? 3 : 1);
    const { xs, zs } = lanes(room);
    for (let i = 0; i < count; i++) {
      const size = round(rng.float(1.2, 2));
      const px = room.cx + rng.float(-half + 1.3 + size / 2, half - 1.3 - size / 2);
      const pz = room.cz + rng.float(-half + 1.3 + size / 2, half - 1.3 - size / 2);
      const clearOfLanes = xs.every((x) => Math.abs(px - x) > size / 2 + 1.4) && zs.every((z) => Math.abs(pz - z) > size / 2 + 1.4);
      const clearOfOthers = pillarBoxes.every((box) => Math.abs(box.x - px) > (box.w + size) / 2 + 1.2 || Math.abs(box.z - pz) > (box.d + size) / 2 + 1.2);
      if (!clearOfLanes || !clearOfOthers) continue;
      const box = { x: round(px), y: WALL_HEIGHT / 2, z: round(pz), w: size, h: WALL_HEIGHT, d: size };
      pillarBoxes.push(box);
      solids.push({ kind: "pillar", box });
    }
  }
  const isFree = (x: number, z: number, margin = 0.9) =>
    pillarBoxes.every((box) => Math.abs(box.x - x) > box.w / 2 + margin || Math.abs(box.z - z) > box.d / 2 + margin);

  const progressOf = (room: Room) => round(room.distance / maxDistance);
  const p = (x: number, y: number, z: number): Vec3 => ({ x: round(x), y: round(y), z: round(z) });

  // Exit room: the room furthest from the start. With one room, the exit is on the far side.
  const farthest = Math.max(...rooms.map((room) => room.distance));
  const exitRoom = rooms.length === 1 ? startRoom : rng.pick(rooms.filter((room) => room.distance === farthest));
  const playerStart = rooms.length === 1 ? p(startRoom.cx - half + 2, 0, startRoom.cz) : p(startRoom.cx, 0, startRoom.cz);
  const exitSide = rooms.length === 1 ? 1 : rng.pick([-1, 1]);
  const exit = p(exitRoom.cx + exitSide * (half - 2), 0, exitRoom.cz);

  const walkerSlots: Slot[] = [];
  const shooterSlots: Slot[] = [];
  const coinSlots: Slot[] = [];
  const itemSlots: Slot[] = [];
  const keySlots: Slot[] = [];
  const otherRooms = rooms.length === 1 ? rooms : rooms.filter((room) => room !== startRoom);

  for (const room of otherRooms) {
    const progress = rooms.length === 1 ? 0.6 : progressOf(room);
    const { xs, zs } = lanes(room);
    for (const z of zs) walkerSlots.push({ pos: p(room.cx + rng.float(-2, 2), 0, z), progress, patrol: { axis: "x", min: round(room.cx - half + 1.2), max: round(room.cx + half - 1.2) } });
    for (const x of xs) walkerSlots.push({ pos: p(x, 0, room.cz + rng.float(-2, 2)), progress, patrol: { axis: "z", min: round(room.cz - half + 1.2), max: round(room.cz + half - 1.2) } });
    // A few extra patrol spots anywhere free in the room, so busy levels have room for more enemies.
    for (let extra = 0, tries = 0; extra < (S >= 18 ? 6 : 3) && tries < 20; tries++) {
      const x = room.cx + rng.float(-half + 1.5, half - 1.5);
      const z = room.cz + rng.float(-half + 1.5, half - 1.5);
      if (!isFree(x, z, 1.1)) continue;
      const axis = rng.pick(["x", "z"] as const);
      const centre = axis === "x" ? room.cx : room.cz;
      const along = axis === "x" ? x : z;
      walkerSlots.push({
        pos: p(x, 0, z), progress,
        patrol: { axis, min: round(Math.max(centre - half + 1.2, along - 2.5)), max: round(Math.min(centre + half - 1.2, along + 2.5)) },
      });
      extra++;
    }
    const spots: [number, number][] = [[1, 1], [-1, 1], [1, -1], [-1, -1]].map(([sx, sz]) => [sx * (half - 1.4), sz * (half - 1.4)]);
    // Spots along each wall, kept off the centre line so they never stand in a doorway.
    if (half > 4.5) for (const side of [-1, 1]) for (const off of [-2.6, 2.6]) spots.push([side * (half - 1.4), off], [off, side * (half - 1.4)]);
    for (const [dx, dz] of spots) {
      const x = room.cx + dx;
      const z = room.cz + dz;
      if (isFree(x, z)) shooterSlots.push({ pos: p(x, 0, z), progress });
    }
  }
  if (rooms.length === 1) {
    // Keep enemies away from the player's starting side of a single big room.
    for (const list of [walkerSlots, shooterSlots]) {
      const kept = list.filter((slot) => slot.pos.x > playerStart.x + 5);
      list.splice(0, list.length, ...kept);
    }
  }

  // Coins line the paths through each room, taken room by room in turn so they spread out.
  const perRoom = rooms.map((room) => {
    const list: Slot[] = [];
    const progress = progressOf(room);
    for (let offset = 2; offset < half - 0.8; offset += 2) {
      for (const sign of [-1, 1]) {
        list.push({ pos: p(room.cx + sign * offset, 0.7, room.cz), progress });
        list.push({ pos: p(room.cx, 0.7, room.cz + sign * offset), progress });
      }
    }
    return rng.shuffle(list).filter((slot) => Math.hypot(slot.pos.x - exit.x, slot.pos.z - exit.z) > 1.8 && Math.hypot(slot.pos.x - playerStart.x, slot.pos.z - playerStart.z) > 1.2);
  });
  for (let i = 0; perRoom.some((list) => i < list.length); i++) for (const list of perRoom) if (list[i]) coinSlots.push(list[i]);
  for (let tries = 0; coinSlots.length < ctx.coinBudget * 1.4 + 2 && tries < 400; tries++) {
    const room = rng.pick(rooms);
    const x = room.cx + rng.float(-half + 1.2, half - 1.2);
    const z = room.cz + rng.float(-half + 1.2, half - 1.2);
    if (!isFree(x, z, 0.8) || Math.hypot(x - exit.x, z - exit.z) < 1.8) continue;
    if (coinSlots.some((slot) => Math.hypot(slot.pos.x - x, slot.pos.z - z) < 1.1)) continue;
    coinSlots.push({ pos: p(x, 0.7, z), progress: progressOf(room) });
  }

  for (const room of rooms) {
    const progress = progressOf(room);
    for (let attempt = 0; attempt < 6; attempt++) {
      const x = room.cx + rng.float(-half + 1.5, half - 1.5);
      const z = room.cz + rng.float(-half + 1.5, half - 1.5);
      if (!isFree(x, z, 1)) continue;
      if (Math.hypot(x - exit.x, z - exit.z) < 2.5 || Math.hypot(x - playerStart.x, z - playerStart.z) < 2) continue;
      const slot = { pos: p(x, 0.7, z), progress };
      if (room !== startRoom || rooms.length === 1) keySlots.push(slot);
      itemSlots.push(slot);
    }
  }

  const bossSlot: Slot = {
    pos: rooms.length === 1 ? p(exitRoom.cx + 2, 0, exitRoom.cz) : p(exitRoom.cx, 0, exitRoom.cz),
    progress: 1,
    patrol: { axis: "x", min: round(exitRoom.cx - half + 2), max: round(exitRoom.cx + half - 2) },
  };

  return {
    solids,
    playerStart,
    exit,
    walkerSlots,
    shooterSlots,
    coinSlots,
    itemSlots,
    keySlots,
    bossSlot,
    bounds: { minX: round(ox), maxX: round(ox + width), minY: -2, maxY: WALL_HEIGHT + 2, minZ: round(oz), maxZ: round(oz + depth) },
  };
}

const grow = (ctx: LayoutContext, base: number, extra: number) => base + Math.round(ctx.ramp * extra);
/** Extra rooms (or room size) when a level has to hold lots of enemies. */
const busy = (ctx: LayoutContext, per: number, max: number) => Math.min(max, Math.floor(Math.max(0, ctx.enemyBudget - 4) / per));

export const LAYOUTS: LayoutTemplate[] = [
  {
    id: "green-hills", name: "Green Hills", mode: "side",
    description: "Wide open ground with gaps and raised walkways.",
    build: (ctx) => buildCourse(ctx, [["flat", 3], ["gap", 2], ["high-road", 2], ["steps", 1]]),
  },
  {
    id: "sky-steps", name: "Sky Steps", mode: "side",
    description: "Staircases and floating platforms.",
    build: (ctx) => buildCourse(ctx, [["steps", 3], ["floaters", 2], ["gap", 1], ["flat", 1]]),
  },
  {
    id: "pit-run", name: "Pit Run", mode: "side",
    description: "Lots of pits to jump and platforms floating over them.",
    build: (ctx) => buildCourse(ctx, [["gap", 3], ["floaters", 3], ["flat", 1]]),
  },
  {
    id: "castle-climb", name: "Castle Climb", mode: "side",
    description: "Towers to climb with enemies guarding the tops.",
    build: (ctx) => buildCourse(ctx, [["tower", 3], ["steps", 2], ["flat", 1], ["gap", 1]]),
  },
  {
    id: "big-arena", name: "Big Arena", mode: "arena",
    description: "One huge room full of pillars.",
    build: (ctx) => buildRoomGrid(ctx, { cols: 1, rows: 1, roomSize: grow(ctx, 22, 6) + 2 * busy(ctx, 3, 4), extraDoors: 0, pillars: [2, 3] }),
  },
  {
    id: "rooms", name: "Rooms", mode: "arena",
    description: "A block of rooms joined by doorways.",
    build: (ctx) => buildRoomGrid(ctx, { cols: grow(ctx, 2, 1) + busy(ctx, 6, 2), rows: 2, roomSize: 12, extraDoors: 1, pillars: [0, 2] }),
  },
  {
    id: "corridors", name: "Corridors", mode: "arena",
    description: "A long line of rooms, one after another.",
    build: (ctx) => buildRoomGrid(ctx, { cols: grow(ctx, 3, 2) + busy(ctx, 3, 3), rows: 1, roomSize: 10, extraDoors: 0, allDoors: true, pillars: [1, 2] }),
  },
  {
    id: "maze", name: "Maze", mode: "arena",
    description: "Small rooms with only one way through.",
    build: (ctx) => buildRoomGrid(ctx, { cols: 3 + busy(ctx, 8, 1), rows: grow(ctx, 2, 1), roomSize: 9, extraDoors: 0, pillars: [0, 1] }),
  },
  {
    id: "courtyard", name: "Courtyard", mode: "arena",
    description: "Four big rooms with every doorway open.",
    build: (ctx) => buildRoomGrid(ctx, { cols: 2 + busy(ctx, 6, 1), rows: 2, roomSize: 13, extraDoors: 0, allDoors: true, pillars: [1, 3] }),
  },
];

export function layoutsFor(mode: PlayMode): LayoutTemplate[] {
  return LAYOUTS.filter((layout) => layout.mode === mode);
}
