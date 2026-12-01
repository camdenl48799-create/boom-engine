import { describe, expect, it } from "vitest";
import { spread } from "./combiner";
import { buildGameFromText, EXAMPLE_REQUESTS, type GameBuildSuccess } from "./index";
import { validateLevel } from "./validate";

function build(text: string, seed = 1234): GameBuildSuccess {
  const result = buildGameFromText(text, { seed });
  if (!result.ok) throw new Error(result.parse.message);
  return result;
}

const nodesOf = (game: GameBuildSuccess, level: number) => Object.values(game.scenes[level].nodes);

describe("Game Builder combiner", () => {
  it("builds the headline example into 3 playable levels with a boss at the end", () => {
    const game = build("make a platformer with 3 levels, coins and a boss");

    expect(game.blueprint.levels).toHaveLength(3);
    expect(game.blueprint.levels.map((level) => level.counts.bosses)).toEqual([0, 0, 1]);
    expect(game.blueprint.levels.every((level) => level.counts.coins > 0)).toBe(true);
    for (const level of game.blueprint.levels) expect(validateLevel(level, game.blueprint.controller)).toEqual([]);
  });

  it("only uses the engine's existing AI Builder commands", () => {
    const game = build("first-person shooter with 4 levels, turrets, walkers and a boss on the last level");
    for (const level of game.blueprint.levels) {
      for (const command of level.commands) expect(command).toMatch(/^(add a (red|blue|green|yellow|purple|orange|white|black|pink|cyan) (cube|sphere) called "[A-Za-z0-9 _-]+" at -?[\d.]+ -?[\d.]+ -?[\d.]+|scale "[A-Za-z0-9 _-]+" [\d.]+ [\d.]+ [\d.]+)$/);
    }
  });

  it("turns commands into real scene objects that carry their game role", () => {
    const game = build("top-down game with 2 levels, zombies, health and keys");
    for (let level = 0; level < 2; level++) {
      const nodes = nodesOf(game, level);
      expect(nodes.filter((node) => node.game?.role === "player")).toHaveLength(1);
      expect(nodes.some((node) => node.game?.kind === "walker" && node.name.startsWith("Zombie"))).toBe(true);
      expect(nodes.some((node) => node.game?.kind === "key")).toBe(true);
      expect(nodes.some((node) => node.game?.role === "exit")).toBe(true);
    }
  });

  it("gives the same game for the same seed and a different game for a new seed", () => {
    const text = "make a platformer with 3 levels, coins and a boss";
    const a = build(text, 77);
    const b = build(text, 77);
    const c = build(text, 78);

    expect(a.blueprint.levels.map((l) => l.commands)).toEqual(b.blueprint.levels.map((l) => l.commands));
    expect(a.blueprint.levels.map((l) => l.commands)).not.toEqual(c.blueprint.levels.map((l) => l.commands));
  });

  it("uses the seed typed in the request", () => {
    expect(build("platformer with 2 levels seed 555", 1).blueprint.seed).toBe(555);
  });

  it("follows exact counts, 'per level' and 'no enemies'", () => {
    const zombies = build("top-down game with 2 levels and 5 zombies per level");
    expect(zombies.blueprint.levels.map((level) => level.counts.walkers)).toEqual([5, 5]);

    const calm = build("platformer with 2 levels, coins and no enemies");
    expect(calm.blueprint.levels.every((level) => level.counts.walkers + level.counts.shooters + level.counts.bosses === 0)).toBe(true);

    const total = build("platformer with 3 levels and 12 coins");
    expect(total.blueprint.levels.reduce((sum, level) => sum + level.counts.coins, 0)).toBe(12);
  });

  it("adds sensible extras and says so, unless asked for exactly what was typed", () => {
    const extras = build("platformer with 2 levels and coins");
    expect(extras.blueprint.levels.every((level) => level.counts.walkers > 0)).toBe(true);
    expect(extras.blueprint.notes.join(" ")).toContain("walkers");

    const exact = build("platformer with 2 levels and only coins");
    expect(exact.blueprint.levels.every((level) => level.counts.walkers === 0 && level.counts.health === 0)).toBe(true);
  });

  it("sets level goals from the request", () => {
    const coins = build("platformer with 2 levels where you collect all the coins");
    expect(coins.blueprint.levels.every((level) => level.goals.coinsRequired && !level.goals.exitRequired)).toBe(true);

    const keys = build("top-down game with 2 levels and keys");
    expect(keys.blueprint.levels.every((level) => level.goals.keysNeeded === 1 && level.goals.exitRequired)).toBe(true);

    const timed = build("platformer with a 60 second time limit");
    expect(timed.blueprint.levels[0].goals.timeLimit).toBe(60);
    expect(timed.blueprint.ui.widgets).toContain("timer");
  });

  it("makes playable levels across many random seeds and request types", () => {
    for (const text of EXAMPLE_REQUESTS) {
      for (let seed = 1; seed <= 12; seed++) {
        const game = build(text, seed * 7919);
        for (const level of game.blueprint.levels) {
          expect(validateLevel(level, game.blueprint.controller), `${text} / seed ${seed * 7919} / ${level.name}`).toEqual([]);
        }
      }
    }
  });

  it("spreads a total across levels, giving later levels a bit more", () => {
    expect(spread(10, 3).reduce((a, b) => a + b, 0)).toBe(10);
    const parts = spread(9, 3);
    expect(parts[2]).toBeGreaterThanOrEqual(parts[0]);
  });
});
