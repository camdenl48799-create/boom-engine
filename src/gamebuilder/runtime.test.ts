import { describe, expect, it } from "vitest";
import { combineGame, objectToCommands, type GameBlueprint, type LevelGoals, type LevelObject, type LevelPlan } from "./combiner";
import { buildGameFromText, buildLevelScene } from "./index";
import { parseGameRequest } from "./parser";
import {
  advanceLevel, createSession, drainEvents, NO_INPUT, retryLevel, stepSession,
  type GameInput, type GameSession,
} from "./runtime";
import { THEMES, type Shape } from "./templates";
import type { GameTag } from "../core/scene";

// --- Tiny hand-made levels, so each rule can be tested on its own -------------

function obj(name: string, shape: Shape, center: [number, number, number], size: [number, number, number], tag: GameTag): LevelObject {
  return { name, shape, color: "white", center: { x: center[0], y: center[1], z: center[2] }, size: { x: size[0], y: size[1], z: size[2] }, tag };
}

const GOALS: LevelGoals = { exitRequired: true, coinsRequired: false, bossRequired: false, keysNeeded: 0, surviveSeconds: 0, timeLimit: 0 };

function sessionWith(type: "platformer" | "top-down", objects: LevelObject[], goals: Partial<LevelGoals> = {}): GameSession {
  const blueprint: GameBlueprint = combineGame(parseGameRequest(`${type} with 1 level and only coins`).request, 1);
  const plan: LevelPlan = {
    index: 0, name: "Test Level", layoutId: "test", layoutName: "Test", theme: THEMES.forest, seed: 1,
    objects, commands: objects.flatMap(objectToCommands), goals: { ...GOALS, ...goals },
    counts: { walkers: 0, shooters: 0, bosses: 0, coins: 0, health: 0, keys: 0 },
    bounds: { minX: -20, maxX: 40, minY: -8, maxY: 10, minZ: -20, maxZ: 20 },
  };
  blueprint.levels = [plan];
  blueprint.playerHealth = 3;
  return createSession(blueprint, [buildLevelScene(plan, "Test")]);
}

function run(session: GameSession, input: Partial<GameInput>, seconds: number) {
  const frames = Math.round(seconds * 60);
  for (let i = 0; i < frames; i++) stepSession(session, { ...NO_INPUT, ...input, jump: i === 0 && !!input.jump }, 1 / 60);
}

const PLAYER: LevelObject = obj("Player", "cube", [0, 0.7, 0], [0.9, 1.4, 0.9], { role: "player", kind: "player" });
const FLOOR: LevelObject = obj("Ground 1", "cube", [10, -1.5, 0], [30, 3, 4], { role: "solid", kind: "ground" });

describe("Game runtime — platformer rules", () => {
  it("runs along the ground and jumps", () => {
    const session = sessionWith("platformer", [FLOOR, PLAYER]);
    run(session, { moveX: 1 }, 0.5);
    expect(session.level.player.pos.x).toBeGreaterThan(2.5);
    expect(session.level.player.pos.y).toBeCloseTo(0.7, 2);

    run(session, { jump: true, jumpHeld: true }, 0.3);
    expect(session.level.player.pos.y).toBeGreaterThan(2);
    run(session, {}, 1.2);
    expect(session.level.player.pos.y).toBeCloseTo(0.7, 2);
    expect(session.level.player.grounded).toBe(true);
  });

  it("collects coins for points", () => {
    const exit = obj("Exit", "cube", [25, 1.2, 0], [1.4, 2.4, 1], { role: "exit", kind: "exit" });
    const session = sessionWith("platformer", [FLOOR, PLAYER, exit, obj("Coin 1", "sphere", [3, 1.1, 0], [0.6, 0.6, 0.6], { role: "pickup", kind: "coin", score: 10 })]);
    run(session, { moveX: 1 }, 1);
    expect(session.level.coinsCollected).toBe(1);
    expect(session.score).toBe(10);
  });

  it("stomps an enemy by landing on it, but gets hurt walking into one", () => {
    const walker = obj("Walker 1", "cube", [0, 0.45, 0], [0.9, 0.9, 0.9], { role: "enemy", kind: "walker", health: 1, speed: 0, damage: 1, score: 50 });
    const stomp = sessionWith("platformer", [FLOOR, { ...PLAYER, center: { x: 0, y: 3, z: 0 } }, walker]);
    run(stomp, {}, 1);
    expect(stomp.level.enemies[0].alive).toBe(false);
    expect(stomp.score).toBe(50);
    expect(stomp.health).toBe(3);

    const bump = sessionWith("platformer", [FLOOR, PLAYER, { ...walker, center: { x: 2.5, y: 0.45, z: 0 } }]);
    run(bump, { moveX: 1 }, 0.6);
    expect(bump.health).toBe(2);
    expect(bump.level.enemies[0].alive).toBe(true);
  });

  it("keeps the exit locked until the key is found", () => {
    const exit = obj("Exit", "cube", [2, 1.2, 0], [1.4, 2.4, 1], { role: "exit", kind: "exit" });
    const key = obj("Key", "cube", [6, 0.8, 0], [0.5, 0.9, 0.3], { role: "pickup", kind: "key", score: 25 });
    const session = sessionWith("platformer", [FLOOR, PLAYER, exit, key]);

    run(session, { moveX: 1 }, 0.4);
    expect(session.status).toBe("playing");
    expect(drainEvents(session).some((event) => event.type === "locked")).toBe(true);

    run(session, { moveX: 1 }, 0.8);
    expect(session.level.keysCollected).toBe(1);
    run(session, { moveX: -1 }, 1);
    expect(session.status).toBe("level-complete");
    advanceLevel(session);
    expect(session.status).toBe("won");
  });

  it("costs 1 health and respawns after falling in a pit", () => {
    const session = sessionWith("platformer", [obj("Ground 1", "cube", [0, -1.5, 0], [4, 3, 4], { role: "solid", kind: "ground" }), PLAYER]);
    run(session, { moveX: 1 }, 0.5);
    run(session, {}, 1.2);
    expect(session.health).toBe(2);
    expect(session.level.player.pos.x).toBeCloseTo(0, 1);
    expect(session.level.player.grounded).toBe(true);
  });

  it("loses when the time limit runs out, and can retry", () => {
    const session = sessionWith("platformer", [FLOOR, PLAYER, obj("Exit", "cube", [25, 1.2, 0], [1.4, 2.4, 1], { role: "exit", kind: "exit" })], { timeLimit: 2 });
    run(session, {}, 2.5);
    expect(session.status).toBe("lost");
    expect(session.lostReason).toBe("Time's up!");
    retryLevel(session);
    expect(session.status).toBe("playing");
    expect(session.health).toBe(3);
  });

  it("needs the boss beaten before the exit opens", () => {
    const boss = obj("Boss", "sphere", [8, 1.3, 0], [2.6, 2.6, 2.6], { role: "enemy", kind: "boss", health: 2, speed: 0, damage: 1, score: 500 });
    const session = sessionWith("platformer", [FLOOR, PLAYER, boss, obj("Exit", "cube", [2, 1.2, 0], [1.4, 2.4, 1], { role: "exit", kind: "exit" })], { bossRequired: true });
    run(session, { moveX: 1 }, 0.4);
    expect(session.status).toBe("playing");
    expect(session.level.exitOpen).toBe(false);
    session.level.enemies[0].alive = false;
    run(session, {}, 0.1);
    expect(session.status).toBe("level-complete");
  });
});

describe("Game runtime — top-down rules", () => {
  const floor = obj("Ground 1", "cube", [0, -0.25, 0], [40, 0.5, 40], { role: "solid", kind: "ground" });
  const player = obj("Player", "cube", [0, 0.7, 0], [0.9, 1.4, 0.9], { role: "player", kind: "player" });

  it("is blocked by walls", () => {
    const wall = obj("Wall 1", "cube", [3, 1.3, 0], [1, 2.6, 10], { role: "solid", kind: "wall" });
    const session = sessionWith("top-down", [floor, player, wall]);
    run(session, { moveX: 1 }, 1);
    expect(session.level.player.pos.x).toBeCloseTo(3 - 0.5 - 0.45, 2);
  });

  it("shoots enemies down", () => {
    const walker = obj("Walker 1", "cube", [6, 0.55, 0], [1, 1.1, 1], { role: "enemy", kind: "walker", health: 2, speed: 0, damage: 1, score: 50 });
    const session = sessionWith("top-down", [floor, player, walker]);
    run(session, { aim: { x: 1, z: 0 } }, 1);
    expect(session.level.enemies[0].alive).toBe(false);
    expect(session.score).toBe(50);
  });
});

describe("Game runtime — generated games", () => {
  it("plays every type of generated game for a while without breaking", () => {
    for (const text of ["make a platformer with 3 levels, coins and a boss", "top-down game with 2 levels, zombies, health and keys", "first-person shooter with 2 levels, turrets and a boss"]) {
      const game = buildGameFromText(text, { seed: 99 });
      if (!game.ok) throw new Error(text);
      const session = createSession(game.blueprint, game.scenes);
      for (let frame = 0; frame < 60 * 20; frame++) {
        stepSession(session, { ...NO_INPUT, moveX: 1, moveY: frame % 120 < 60 ? 1 : 0, jump: frame % 45 === 0, jumpHeld: true, shoot: frame % 10 === 0, yaw: frame / 200 }, 1 / 60);
        if (session.status === "lost") retryLevel(session);
        if (session.status === "level-complete") advanceLevel(session);
      }
      const p = session.level.player.pos;
      expect(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z), text).toBe(true);
      expect(session.health).toBeGreaterThanOrEqual(0);
    }
  });

  it("never changes the editor's copy of the level while playing", () => {
    const game = buildGameFromText("platformer with 1 level and coins", { seed: 5 });
    if (!game.ok) throw new Error("build failed");
    const before = JSON.stringify(game.scenes[0]);
    const session = createSession(game.blueprint, game.scenes);
    run(session, { moveX: 1 }, 3);
    expect(JSON.stringify(game.scenes[0])).toBe(before);
  });
});
