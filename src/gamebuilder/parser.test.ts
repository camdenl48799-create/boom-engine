import { describe, expect, it } from "vitest";
import { EXAMPLE_REQUESTS, looksLikeGameRequest, parseGameRequest } from "./parser";

describe("Game Builder request parser", () => {
  it("reads the headline example", () => {
    const { ok, request } = parseGameRequest("make a platformer with 3 levels, coins and a boss");

    expect(ok).toBe(true);
    expect(request.type).toBe("platformer");
    expect(request.levels).toBe(3);
    expect(request.items.coin.mentioned).toBe(true);
    expect(request.enemies.boss.mentioned).toBe(true);
    expect(request.enemies.boss.count).toBe(1);
  });

  it("understands every built-in example without complaints", () => {
    for (const example of EXAMPLE_REQUESTS) {
      const result = parseGameRequest(example);
      expect(result.ok, example).toBe(true);
      expect(result.problems, example).toEqual([]);
    }
  });

  it("reads counts, plural words, custom enemy names and 'per level'", () => {
    const { request } = parseGameRequest("top down game with two levels, 5 zombies per level, 10 gold coins and keys");

    expect(request.type).toBe("top-down");
    expect(request.levels).toBe(2);
    expect(request.enemies.walker).toMatchObject({ mentioned: true, count: 5, perLevel: true, word: "Zombie" });
    expect(request.items.coin.count).toBe(10);
    expect(request.items.key.mentioned).toBe(true);
  });

  it("knows 'top-down shooter' is a game type, but 'shooters' are enemies", () => {
    const genre = parseGameRequest("a top-down shooter with 2 levels");
    expect(genre.request.type).toBe("top-down");
    expect(genre.request.enemies.shooter.mentioned).toBe(false);

    const enemies = parseGameRequest("first person game with 3 shooters");
    expect(enemies.request.type).toBe("first-person");
    expect(enemies.request.enemies.shooter.count).toBe(3);
  });

  it("reads amounts, exclusions, goals, difficulty, theme, timers and seeds", () => {
    const { request } = parseGameRequest(
      "hard platformer with lots of coins, no enemies, collect all the coins, lava theme, 90 second time limit, seed 4242",
    );

    expect(request.items.coin.amount).toBe("many");
    expect(request.enemies.any.excluded).toBe(true);
    expect(request.goals).toContain("collect-coins");
    expect(request.difficulty).toBe("hard");
    expect(request.theme).toBe("lava");
    expect(request.timeLimit).toBe(90);
    expect(request.seed).toBe(4242);
  });

  it("reads survive and defeat-the-boss goals", () => {
    const { request } = parseGameRequest("first-person game where you survive for 2 minutes and beat the final boss");

    expect(request.goals).toEqual(expect.arrayContaining(["survive", "defeat-boss"]));
    expect(request.surviveSeconds).toBe(120);
    expect(request.enemies.boss.mentioned).toBe(true);
  });

  it("guesses a game type when none is given and says so", () => {
    const result = parseGameRequest("a game with coins and walkers");

    expect(result.ok).toBe(true);
    expect(result.request.type).toBe("platformer");
    expect(result.notes.join(" ")).toContain("didn't say what kind of game");
  });

  it("explains words it doesn't know, but still builds", () => {
    const result = parseGameRequest("make a platformer with coins and laser sharks");

    expect(result.ok).toBe(true);
    expect(result.problems.join(" ")).toMatch(/laser.*sharks|sharks.*laser/);
  });

  it("refuses clearly when it understands nothing, with a suggestion", () => {
    const nonsense = parseGameRequest("blorp zib zab");
    expect(nonsense.ok).toBe(false);
    expect(nonsense.message).toContain("couldn't find anything");
    expect(nonsense.suggestion).toMatch(/platformer/);

    const racing = parseGameRequest("make a racing game with cars");
    expect(racing.ok).toBe(false);
    expect(racing.message).toContain("Racing");

    expect(parseGameRequest("   ").ok).toBe(false);
  });

  it("caps very large level counts", () => {
    const result = parseGameRequest("platformer with 50 levels");
    expect(result.request.levels).toBe(10);
    expect(result.notes.join(" ")).toContain("up to 10 levels");
  });

  it("does not count 'world' in 'candy world' as levels", () => {
    const { request } = parseGameRequest("easy platformer with 5 levels and lots of coins in a candy world");
    expect(request.levels).toBe(5);
    expect(request.theme).toBe("candy");
    expect(request.difficulty).toBe("easy");
  });

  it("does not double count 'a giant boss' or 'zombie enemies'", () => {
    expect(parseGameRequest("platformer with a big boss").request.enemies.boss.count).toBe(1);
    const zombies = parseGameRequest("top-down game with 4 zombie enemies").request.enemies;
    expect(zombies.walker.count).toBe(4);
    expect(zombies.any.mentioned).toBe(false);
  });

  it("spots whole-game requests typed into the normal AI Builder bar", () => {
    expect(looksLikeGameRequest("make a platformer with 3 levels")).toBe(true);
    expect(looksLikeGameRequest("create a game with coins")).toBe(true);
    expect(looksLikeGameRequest("add a red cube called Player at 0 1 0")).toBe(false);
    expect(looksLikeGameRequest("move Player to 1 2 3")).toBe(false);
  });
});
