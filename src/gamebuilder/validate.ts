/**
 * Playability check.
 *
 * Before a level is accepted, this makes sure the player can actually reach
 * the exit, keys, coins and boss. Platformer levels are checked jump by jump;
 * top-down / first-person levels are checked with a flood fill over the floor.
 * If a level fails, the combiner simply rolls that level again.
 */
import type { LevelObject, LevelPlan } from "./combiner";
import { maxJumpHeight, type ControllerTemplate } from "./templates";

interface Box {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  minZ: number;
  maxZ: number;
}

export function boxOf(object: Pick<LevelObject, "center" | "size">): Box {
  const { center, size } = object;
  return {
    minX: center.x - size.x / 2, maxX: center.x + size.x / 2,
    minY: center.y - size.y / 2, maxY: center.y + size.y / 2,
    minZ: center.z - size.z / 2, maxZ: center.z + size.z / 2,
  };
}

const overlaps = (a: Box, b: Box, eps = 0.01) =>
  a.minX < b.maxX - eps && a.maxX > b.minX + eps &&
  a.minY < b.maxY - eps && a.maxY > b.minY + eps &&
  a.minZ < b.maxZ - eps && a.maxZ > b.minZ + eps;

export function validateLevel(plan: Pick<LevelPlan, "objects" | "goals" | "bounds">, controller: ControllerTemplate): string[] {
  const problems: string[] = [];
  const solids = plan.objects.filter((object) => object.tag.role === "solid");
  const player = plan.objects.find((object) => object.tag.role === "player");
  if (!player) return ["There is no player."];

  const solidBoxes = solids.map(boxOf);
  for (const object of plan.objects) {
    if (object.tag.role === "solid") continue;
    const box = boxOf(object);
    if (solidBoxes.some((solid) => overlaps(box, solid, 0.05))) problems.push(`${object.name} is stuck inside a wall or platform.`);
  }

  const mustReach = plan.objects.filter((object) =>
    object.tag.role === "exit" ||
    (object.tag.role === "pickup") ||
    (object.tag.role === "enemy" && object.tag.kind === "boss"),
  );

  const unreachable = controller.mode === "side"
    ? unreachableInSide(player, solids, mustReach, controller)
    : unreachableInArena(player, solids, mustReach, plan.bounds);
  for (const object of unreachable) problems.push(`The player can't reach ${object.name}.`);
  return problems;
}

// ---------------------------------------------------------------------------
// Platformer: which surfaces can the player jump between?
// ---------------------------------------------------------------------------

interface Surface {
  x0: number;
  x1: number;
  y: number;
}

function surfacesOf(solids: LevelObject[]): Surface[] {
  const boxes = solids.map(boxOf);
  const surfaces: Surface[] = [];
  boxes.forEach((box, i) => {
    let pieces: Surface[] = [{ x0: box.minX, x1: box.maxX, y: box.maxY }];
    // Anything sitting on top of this surface splits it (e.g. a tower standing on the ground).
    boxes.forEach((other, j) => {
      if (i === j || Math.abs(other.minY - box.maxY) > 0.05) return;
      pieces = pieces.flatMap((piece) => {
        if (other.maxX <= piece.x0 || other.minX >= piece.x1) return [piece];
        return [
          { ...piece, x1: Math.min(piece.x1, other.minX) },
          { ...piece, x0: Math.max(piece.x0, other.maxX) },
        ].filter((part) => part.x1 - part.x0 > 0.3);
      });
    });
    surfaces.push(...pieces);
  });
  return surfaces;
}

function unreachableInSide(player: LevelObject, solids: LevelObject[], targets: LevelObject[], controller: ControllerTemplate): LevelObject[] {
  const surfaces = surfacesOf(solids);
  const jump = maxJumpHeight(controller);
  const v = controller.jumpSpeed;
  const g = controller.gravity;
  const playerHeight = player.size.y;

  /** How far sideways the player travels in a jump that lands dy higher (or lower) than it started. */
  const reach = (dy: number) => {
    if (dy > jump) return -Infinity;
    const t = (v + Math.sqrt(Math.max(0, v * v - 2 * g * dy))) / g;
    return controller.moveSpeed * t;
  };
  const canJump = (from: Surface, to: Surface) => {
    const dy = to.y - from.y;
    if (dy > jump - 0.25) return false;
    const gap = Math.max(0, to.x0 - from.x1, from.x0 - to.x1);
    return gap <= reach(dy) - 0.6;
  };

  const feet = player.center.y - player.size.y / 2;
  const start = surfaces.findIndex((s) => player.center.x >= s.x0 && player.center.x <= s.x1 && Math.abs(s.y - feet) < 0.1);
  if (start < 0) return targets;

  const reached = new Set<number>([start]);
  const queue = [start];
  while (queue.length) {
    const current = surfaces[queue.shift()!];
    surfaces.forEach((surface, index) => {
      if (!reached.has(index) && canJump(current, surface)) {
        reached.add(index);
        queue.push(index);
      }
    });
  }
  const reachable = [...reached].map((index) => surfaces[index]);

  return targets.filter((target) => {
    const bottom = target.center.y - target.size.y / 2;
    if (target.tag.role === "exit" || target.tag.role === "enemy") {
      // Things standing on the ground must stand on a surface the player can get to.
      return !reachable.some((s) => target.center.x >= s.x0 - 0.2 && target.center.x <= s.x1 + 0.2 && Math.abs(s.y - bottom) < 0.1);
    }
    // Floating pickups can be grabbed from a nearby surface, or mid-jump.
    return !reachable.some((s) => {
      const dx = Math.max(0, s.x0 - target.center.x, target.center.x - s.x1);
      const dy = bottom - s.y;
      return dx <= 2.5 && dy >= -0.2 && dy <= jump + playerHeight * 0.8;
    });
  });
}

// ---------------------------------------------------------------------------
// Top-down / first-person: flood fill the floor
// ---------------------------------------------------------------------------

function unreachableInArena(player: LevelObject, solids: LevelObject[], targets: LevelObject[], bounds: LevelPlan["bounds"]): LevelObject[] {
  const cell = 0.5;
  const radius = Math.max(player.size.x, player.size.z) / 2 + 0.05;
  const blockers = solids.filter((solid) => solid.tag.kind !== "ground").map(boxOf).filter((box) => box.minY < player.size.y && box.maxY > 0.05);
  const cols = Math.ceil((bounds.maxX - bounds.minX) / cell) + 1;
  const rows = Math.ceil((bounds.maxZ - bounds.minZ) / cell) + 1;
  const toCol = (x: number) => Math.round((x - bounds.minX) / cell);
  const toRow = (z: number) => Math.round((z - bounds.minZ) / cell);
  const blocked = (c: number, r: number) => {
    const x = bounds.minX + c * cell;
    const z = bounds.minZ + r * cell;
    return blockers.some((box) => x + radius > box.minX && x - radius < box.maxX && z + radius > box.minZ && z - radius < box.maxZ);
  };

  const seen = new Uint8Array(cols * rows);
  const startC = toCol(player.center.x);
  const startR = toRow(player.center.z);
  if (startC < 0 || startR < 0 || startC >= cols || startR >= rows || blocked(startC, startR)) return targets;
  const queue = [startC + startR * cols];
  seen[queue[0]] = 1;
  while (queue.length) {
    const index = queue.pop()!;
    const c = index % cols;
    const r = Math.floor(index / cols);
    for (const [dc, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nc = c + dc;
      const nr = r + dr;
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const next = nc + nr * cols;
      if (seen[next] || blocked(nc, nr)) continue;
      seen[next] = 1;
      queue.push(next);
    }
  }

  return targets.filter((target) => {
    const reachRadius = Math.max(target.size.x, target.size.z) / 2 + radius;
    const steps = Math.ceil(reachRadius / cell);
    const c0 = toCol(target.center.x);
    const r0 = toRow(target.center.z);
    for (let dc = -steps; dc <= steps; dc++) {
      for (let dr = -steps; dr <= steps; dr++) {
        const c = c0 + dc;
        const r = r0 + dr;
        if (c < 0 || r < 0 || c >= cols || r >= rows) continue;
        if (Math.hypot(dc * cell, dr * cell) > reachRadius) continue;
        if (seen[c + r * cols]) return false;
      }
    }
    return true;
  });
}
