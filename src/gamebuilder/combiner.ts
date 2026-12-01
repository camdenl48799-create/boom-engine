/**
 * The combiner.
 *
 * Takes what the parser understood, picks templates, spreads enemies and pickups
 * across the levels (later levels get more), places everything into each level
 * layout, and writes it all out as the engine's normal AI Builder commands:
 *
 *   add a green cube called "Ground 1" at 0 -1.5 0
 *   scale "Ground 1" 8 2 2.67
 *
 * A seed drives every random choice, so one seed always gives the same game.
 */
import type { GameTag } from "../core/scene";
import { layoutsFor, type LayoutResult, type LayoutTemplate, type Slot, type Vec3 } from "./layouts";
import type { FeatureRequest, GameRequest } from "./parser";
import { createRng, deriveSeed, type Rng } from "./rng";
import {
  CONTROLLERS, DIFFICULTIES, ENEMIES, EXIT_TEMPLATE, LOSE_RULES, MENUS, PICKUPS, PLAYER_COLORS, SHAPE_BASE_SIZE, THEMES, WIN_RULES,
  pickContrasting, themeColors,
  type ColorName, type ControllerTemplate, type Difficulty, type EnemyKind, type GameType, type MenuTemplate, type PickupKind,
  type RuleTemplate, type Shape, type Size3, type ThemeTemplate, type UiWidgetId,
} from "./templates";
import { validateLevel } from "./validate";

export interface LevelObject {
  name: string;
  shape: Shape;
  color: ColorName;
  center: Vec3;
  size: Size3;
  tag: GameTag;
}

export interface LevelGoals {
  exitRequired: boolean;
  coinsRequired: boolean;
  bossRequired: boolean;
  keysNeeded: number;
  surviveSeconds: number;
  timeLimit: number;
}

export interface LevelCounts {
  walkers: number;
  shooters: number;
  bosses: number;
  coins: number;
  health: number;
  keys: number;
}

export interface LevelPlan {
  index: number;
  name: string;
  layoutId: string;
  layoutName: string;
  theme: ThemeTemplate;
  seed: number;
  objects: LevelObject[];
  commands: string[];
  goals: LevelGoals;
  counts: LevelCounts;
  bounds: LayoutResult["bounds"];
}

export interface GameNames {
  walker: string;
  shooter: string;
  boss: string;
  coin: string;
  health: string;
  key: string;
}

export interface GameBlueprint {
  title: string;
  seed: number;
  type: GameType;
  controller: ControllerTemplate;
  difficulty: Difficulty;
  playerHealth: number;
  names: GameNames;
  levels: LevelPlan[];
  rules: { win: RuleTemplate[]; lose: RuleTemplate[] };
  ui: { widgets: UiWidgetId[]; menus: MenuTemplate[] };
  /** Short lines describing the game, for the Game Builder panel. */
  summary: string[];
  /** Extra things the combiner decided, e.g. filler enemies it added. */
  notes: string[];
}

const LIMITS = { walkers: 14, shooters: 8, coins: 40, health: 6, keys: 3 };
const MAX_ATTEMPTS = 8;

// ---------------------------------------------------------------------------
// Counting: how many of each thing goes in each level
// ---------------------------------------------------------------------------

/** Splits a total across levels, giving later levels a little more. */
export function spread(total: number, levels: number): number[] {
  if (levels <= 0) return [];
  const weights = Array.from({ length: levels }, (_, i) => 1 + (levels > 1 ? (0.6 * i) / (levels - 1) : 0));
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (total * w) / sum);
  const result = exact.map(Math.floor);
  let left = total - result.reduce((a, b) => a + b, 0);
  const order = exact.map((value, i) => [value - Math.floor(value), i] as const).sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    result[i]++;
    left--;
  }
  return result;
}

function featureCounts(
  feature: FeatureRequest,
  levels: number,
  amounts: { few: number; some: number; many: number },
  byDefault: (level: number) => number,
  scale = 1,
): number[] {
  if (!feature.mentioned || feature.excluded) return Array(levels).fill(0);
  if (feature.count !== null) return feature.perLevel ? Array(levels).fill(feature.count) : spread(feature.count, levels);
  if (feature.amount) return Array.from({ length: levels }, (_, i) => Math.max(1, Math.round((amounts[feature.amount!] + i * 0.5) * scale)));
  return Array.from({ length: levels }, (_, i) => Math.max(1, Math.round(byDefault(i) * scale)));
}

function planCounts(request: GameRequest, levels: number, difficulty: Difficulty, notes: string[]): LevelCounts[] {
  const scale = DIFFICULTIES[difficulty].enemyCount;
  const { any, walker, shooter, boss } = request.enemies;
  const { coin, health, key } = request.items;
  const zeros = () => Array(levels).fill(0) as number[];

  const walkers = featureCounts(walker, levels, { few: 2, some: 3, many: 6 }, (i) => 2 + i * 0.6, scale);
  const shooters = featureCounts(shooter, levels, { few: 1, some: 2, many: 4 }, (i) => 1 + i * 0.5, scale);

  const generic = featureCounts(any, levels, { few: 2, some: 4, many: 8 }, (i) => 3 + i * 0.7, scale);
  generic.forEach((count, i) => {
    if (walker.mentioned && !shooter.mentioned) walkers[i] += count;
    else if (shooter.mentioned && !walker.mentioned) shooters[i] += count;
    else {
      const shooterShare = Math.round(count / 3);
      shooters[i] += shooterShare;
      walkers[i] += count - shooterShare;
    }
  });

  const noRegularEnemiesAsked = !any.mentioned && !walker.mentioned && !shooter.mentioned;
  if (noRegularEnemiesAsked && !request.noExtras) {
    for (let i = 0; i < levels; i++) walkers[i] = Math.max(1, Math.round((2 + i * 0.5) * scale));
    notes.push(`I added a few walkers to every level so it isn't empty. Type "no enemies" to leave them out.`);
  }

  let bosses = zeros();
  if (boss.mentioned && !boss.excluded) {
    if (boss.perLevel || boss.amount === "many") {
      bosses = Array(levels).fill(1);
    } else {
      const wanted = boss.count ?? 1;
      if (wanted > levels) notes.push(`Each level can hold one boss, so you get ${levels} boss${levels === 1 ? "" : "es"} instead of ${wanted}.`);
      for (let i = Math.max(0, levels - wanted); i < levels; i++) bosses[i] = 1;
    }
  }

  let coins = featureCounts(coin, levels, { few: 4, some: 8, many: 16 }, (i) => 8 + i * 2);
  if (!coin.mentioned && !coin.excluded && !request.noExtras) {
    coins = Array.from({ length: levels }, (_, i) => 6 + i);
    notes.push("I sprinkled some coins in for points.");
  }

  let healthCounts = featureCounts(health, levels, { few: 1, some: 2, many: 4 }, (i) => (i >= 2 ? 2 : 1));
  const keys = featureCounts(key, levels, { few: 1, some: 1, many: 2 }, () => 1);

  const totals = Array.from({ length: levels }, (_, i) => walkers[i] + shooters[i] + bosses[i]);
  if (!health.mentioned && !health.excluded && !request.noExtras && totals.some((total) => total > 0)) {
    healthCounts = totals.map((total) => (total > 0 ? 1 : 0));
    notes.push("Levels with enemies got a health pickup.");
  }

  const capped = new Set<string>();
  const cap = (value: number, limit: number, label: string) => {
    if (value > limit) capped.add(`${limit} ${label}`);
    return Math.min(value, limit);
  };
  const result = Array.from({ length: levels }, (_, i) => ({
    walkers: cap(walkers[i], LIMITS.walkers, "walkers"),
    shooters: cap(shooters[i], LIMITS.shooters, "shooters"),
    bosses: bosses[i],
    coins: cap(coins[i], LIMITS.coins, "coins"),
    health: cap(healthCounts[i], LIMITS.health, "health pickups"),
    keys: cap(keys[i], LIMITS.keys, "keys"),
  }));
  if (capped.size) notes.push(`To keep levels playable each one holds at most ${[...capped].join(", ")}.`);
  return result;
}

// ---------------------------------------------------------------------------
// Placing objects into a layout
// ---------------------------------------------------------------------------

/** Rounds the scale so the size we check is exactly the size the editor will build. */
function quantize(size: Size3, shape: Shape): Size3 {
  const base = SHAPE_BASE_SIZE[shape];
  const q = (value: number) => (Math.round((value / base) * 1000) / 1000) * base;
  return { x: q(size.x), y: q(size.y), z: q(size.z) };
}

function pickSpread(slots: Slot[], count: number, taken: Vec3[], minGap: number): Slot[] {
  if (count <= 0 || !slots.length) return [];
  const ordered = [...slots].sort((a, b) => a.progress - b.progress);
  const step = ordered.length / count;
  const preferred = Array.from({ length: Math.min(count, ordered.length) }, (_, k) => ordered[Math.min(ordered.length - 1, Math.floor(step * (k + 0.5)))]);
  const candidates = [...new Set([...preferred, ...ordered])];
  const chosen: Slot[] = [];
  for (const slot of candidates) {
    if (chosen.length >= count) break;
    const clash = [...taken, ...chosen.map((c) => c.pos)].some((pos) => Math.hypot(pos.x - slot.pos.x, pos.y - slot.pos.y, pos.z - slot.pos.z) < minGap);
    if (!clash) chosen.push(slot);
  }
  return chosen;
}

interface PlaceContext {
  rng: Rng;
  layout: LayoutResult;
  counts: LevelCounts;
  goals: LevelGoals;
  theme: ThemeTemplate;
  controller: ControllerTemplate;
  difficulty: Difficulty;
  names: GameNames;
  /** Player colours in this game's order of preference; each level uses the first that suits its theme. */
  playerColors: ColorName[];
  levelIndex: number;
}

function placeObjects(ctx: PlaceContext): { objects: LevelObject[]; counts: LevelCounts } {
  const { layout, theme, controller, names, levelIndex } = ctx;
  const mode = controller.mode;
  const avoid = themeColors(theme);
  const playerColor = pickContrasting(ctx.playerColors, avoid);
  const objects: LevelObject[] = [];
  const taken: Vec3[] = [];
  const difficulty = DIFFICULTIES[ctx.difficulty];
  const ramp = 1 + levelIndex * 0.06;

  const add = (name: string, shape: Shape, color: ColorName, feetOrCenter: Vec3, rawSize: Size3, tag: GameTag, isFeet: boolean) => {
    const size = quantize(rawSize, shape);
    const center = isFeet ? { ...feetOrCenter, y: feetOrCenter.y + size.y / 2 } : feetOrCenter;
    objects.push({ name, shape, color, center, size, tag });
  };

  // Ground, platforms, walls and pillars.
  const solidCounts: Record<string, number> = {};
  for (const piece of layout.solids) {
    solidCounts[piece.kind] = (solidCounts[piece.kind] ?? 0) + 1;
    const label = piece.kind.charAt(0).toUpperCase() + piece.kind.slice(1);
    const color = piece.kind === "ground" ? theme.ground : piece.kind === "platform" ? theme.platform : piece.kind === "wall" ? theme.wall : theme.pillar;
    add(`${label} ${solidCounts[piece.kind]}`, "cube", color, { x: piece.box.x, y: piece.box.y, z: piece.box.z }, { x: piece.box.w, y: piece.box.h, z: piece.box.d }, { role: "solid", kind: piece.kind }, false);
  }

  add("Player", "cube", playerColor, layout.playerStart, controller.playerSize, { role: "player", kind: "player" }, true);
  taken.push(layout.playerStart);

  if (ctx.goals.exitRequired) {
    add("Exit", "cube", pickContrasting(EXIT_TEMPLATE.colors, [...avoid, playerColor]), layout.exit, mode === "side" ? EXIT_TEMPLATE.side : EXIT_TEMPLATE.arena, { role: "exit", kind: "exit" }, true);
    taken.push(layout.exit);
  }

  const enemy = (kind: EnemyKind, name: string, slot: Slot) => {
    const template = ENEMIES[kind];
    const stats = mode === "side" ? template.side : template.arena;
    const healthScale = kind === "boss" ? difficulty.bossHealth * (1 + levelIndex * 0.15) : 1;
    const tag: GameTag = {
      role: "enemy",
      kind,
      health: Math.max(1, Math.round(stats.health * healthScale)),
      speed: Math.round(stats.speed * difficulty.enemySpeed * ramp * ctx.rng.float(0.9, 1.1) * 100) / 100,
      damage: stats.damage,
      score: template.score,
    };
    if (slot.patrol) {
      const origin = slot.patrol.axis === "x" ? slot.pos.x : slot.pos.z;
      tag.patrolAxis = slot.patrol.axis;
      tag.patrolMin = Math.round((slot.patrol.min - origin) * 100) / 100;
      tag.patrolMax = Math.round((slot.patrol.max - origin) * 100) / 100;
    }
    if (stats.fireInterval) {
      tag.fireInterval = Math.round((stats.fireInterval / difficulty.fireRate / ramp) * ctx.rng.float(0.85, 1.15) * 100) / 100;
      tag.projectileSpeed = stats.projectileSpeed;
      tag.range = stats.range;
    }
    add(name, template.shape, pickContrasting(template.colors, [...avoid, playerColor]), slot.pos, stats.size, tag, true);
    taken.push(slot.pos);
  };

  let bosses = 0;
  if (ctx.counts.bosses > 0) {
    enemy("boss", names.boss, layout.bossSlot);
    bosses = 1;
  }
  const walkerSlots = pickSpread(layout.walkerSlots, ctx.counts.walkers, taken, 2.2);
  walkerSlots.forEach((slot, i) => enemy("walker", `${names.walker} ${i + 1}`, slot));
  const shooterSlots = pickSpread(layout.shooterSlots, ctx.counts.shooters, taken, 2.2);
  shooterSlots.forEach((slot, i) => enemy("shooter", `${names.shooter} ${i + 1}`, slot));

  const pickup = (kind: PickupKind, name: string, slot: Slot) => {
    const template = PICKUPS[kind];
    const tag: GameTag = { role: "pickup", kind, score: template.score };
    if (template.heal) tag.heal = template.heal;
    add(name, template.shape, pickContrasting(template.colors, [...avoid, playerColor]), slot.pos, template.size, tag, false);
    taken.push(slot.pos);
  };

  const keySlots = pickSpread(
    [...layout.keySlots.filter((slot) => slot.progress >= 0.35), ...layout.keySlots, ...layout.itemSlots.filter((slot) => slot.progress >= 0.35)],
    ctx.counts.keys, taken, 1.5,
  );
  keySlots.forEach((slot, i) => pickup("key", ctx.counts.keys > 1 ? `${names.key} ${i + 1}` : names.key, slot));
  const healthSlots = pickSpread(layout.itemSlots, ctx.counts.health, taken, 1.5);
  healthSlots.forEach((slot, i) => pickup("health", `${names.health} ${i + 1}`, slot));
  const coinSlots = pickSpread(layout.coinSlots, ctx.counts.coins, taken, 0.9);
  coinSlots.forEach((slot, i) => pickup("coin", `${names.coin} ${i + 1}`, slot));

  return {
    objects,
    counts: { walkers: walkerSlots.length, shooters: shooterSlots.length, bosses, coins: coinSlots.length, health: healthSlots.length, keys: keySlots.length },
  };
}

// ---------------------------------------------------------------------------
// Turning objects into AI Builder commands
// ---------------------------------------------------------------------------

function formatNumber(value: number, decimals = 2): string {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

export function objectToCommands(object: LevelObject): string[] {
  const { name, color, shape, center, size } = object;
  const commands = [`add a ${color} ${shape} called "${name}" at ${formatNumber(center.x, 3)} ${formatNumber(center.y, 3)} ${formatNumber(center.z, 3)}`];
  const base = SHAPE_BASE_SIZE[shape];
  const scale = [size.x / base, size.y / base, size.z / base];
  if (scale.some((value) => Math.abs(value - 1) > 0.0005)) {
    commands.push(`scale "${name}" ${scale.map((value) => formatNumber(value, 3)).join(" ")}`);
  }
  return commands;
}

// ---------------------------------------------------------------------------
// Names and titles
// ---------------------------------------------------------------------------

const cleanName = (word: string | null, fallback: string) => (word ?? fallback).replace(/[^A-Za-z0-9 _-]/g, "").trim() || fallback;

function makeTitle(rng: Rng, type: GameType, request: GameRequest, names: GameNames): string {
  const adjectives = ["Super", "Mega", "Turbo", "Hyper", "Ultra", "Epic", "Brave", "Lucky", "Wild", "Cosmic", "Pixel", "Rocket"];
  const nouns: Record<GameType, string[]> = {
    platformer: ["Jump", "Leap", "Dash", "Run", "Hop", "Climb"],
    "top-down": ["Dungeon", "Raid", "Rush", "Quest", "Siege", "Patrol"],
    "first-person": ["Strike", "Breach", "Blast", "Hunt", "Ops", "Assault"],
  };
  const middles = [
    request.theme ? THEMES[request.theme].name : null,
    request.enemies.walker.word ?? request.enemies.boss.word ?? request.enemies.shooter.word,
    request.items.coin.mentioned ? names.coin : null,
  ].filter((word): word is string => !!word);
  const middle = middles.length ? rng.pick(middles) + " " : "";
  return `${rng.pick(adjectives)} ${middle}${rng.pick(nouns[type])}`;
}

// ---------------------------------------------------------------------------
// The combiner itself
// ---------------------------------------------------------------------------

export function combineGame(request: GameRequest, seed: number): GameBlueprint {
  const type: GameType = request.type ?? "platformer";
  const controller = CONTROLLERS[type];
  const difficulty: Difficulty = request.difficulty ?? "normal";
  const levelCount = Math.min(10, Math.max(1, request.levels ?? 3));
  const rng = createRng(seed);
  const notes: string[] = [];

  const names: GameNames = {
    walker: cleanName(request.enemies.walker.word, "Walker"),
    shooter: cleanName(request.enemies.shooter.word, "Shooter"),
    boss: cleanName(request.enemies.boss.word, "Boss"),
    coin: cleanName(request.items.coin.word, "Coin"),
    health: cleanName(request.items.health.word, "Health"),
    key: cleanName(request.items.key.word, "Key"),
  };
  if (names.boss === names.walker || names.boss === names.shooter) names.boss = `${names.boss} Boss`;

  const plannedCounts = planCounts(request, levelCount, difficulty, notes);
  const playerColors = rng.shuffle(PLAYER_COLORS);

  // Each level gets a different layout and theme where possible.
  const layoutPool = layoutsFor(controller.mode);
  const layoutOrder: LayoutTemplate[] = [];
  while (layoutOrder.length < levelCount) {
    const batch = rng.shuffle(layoutPool);
    if (layoutOrder.length && batch[0] === layoutOrder[layoutOrder.length - 1] && batch.length > 1) batch.push(batch.shift()!);
    layoutOrder.push(...batch);
  }
  const themeOrder: ThemeTemplate[] = [];
  while (themeOrder.length < levelCount) themeOrder.push(...rng.shuffle(Object.values(THEMES)));

  const goals = request.goals;
  const surviveSeconds = goals.includes("survive") ? request.surviveSeconds ?? 45 : 0;
  const timeLimit = request.timeLimit ?? 0;
  if (surviveSeconds && timeLimit && timeLimit <= surviveSeconds) {
    notes.push("The time limit was shorter than the survival timer, so I left the time limit out.");
  }
  const effectiveTimeLimit = surviveSeconds && timeLimit <= surviveSeconds ? 0 : timeLimit;

  const levels: LevelPlan[] = [];
  for (let index = 0; index < levelCount; index++) {
    const wanted = plannedCounts[index];
    const layoutTemplate = layoutOrder[index];
    const theme = request.theme ? THEMES[request.theme] : themeOrder[index];
    const coinsRequired = goals.includes("collect-coins") && wanted.coins > 0;
    const bossRequired = wanted.bosses > 0;
    const levelGoals: LevelGoals = {
      exitRequired: goals.includes("reach-exit") || (!coinsRequired && !bossRequired && !surviveSeconds) || (bossRequired && !goals.includes("defeat-boss") && !coinsRequired && !surviveSeconds),
      coinsRequired,
      bossRequired,
      keysNeeded: 0,
      surviveSeconds,
      timeLimit: effectiveTimeLimit,
    };

    let best: { plan: LevelPlan; problems: string[] } | null = null;
    for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
      const levelSeed = deriveSeed(seed, index * 31 + attempt);
      const levelRng = createRng(levelSeed);
      const layout = layoutTemplate.build({
        rng: levelRng,
        levelIndex: index,
        levelCount,
        ramp: levelCount > 1 ? index / (levelCount - 1) : 0,
        enemyBudget: wanted.walkers + wanted.shooters,
        coinBudget: wanted.coins,
        withBoss: wanted.bosses > 0,
      });
      const placed = placeObjects({ rng: levelRng, layout, counts: wanted, goals: levelGoals, theme, controller, difficulty, names, playerColors, levelIndex: index });
      const goalsForLevel = { ...levelGoals, keysNeeded: placed.counts.keys, coinsRequired: coinsRequired && placed.counts.coins > 0 };
      const plan: LevelPlan = {
        index,
        name: `Level ${index + 1}: ${layoutTemplate.name}`,
        layoutId: layoutTemplate.id,
        layoutName: layoutTemplate.name,
        theme,
        seed: levelSeed,
        objects: placed.objects,
        commands: placed.objects.flatMap(objectToCommands),
        goals: goalsForLevel,
        counts: placed.counts,
        bounds: layout.bounds,
      };
      const problems = validateLevel(plan, controller);
      const shortfall = (Object.keys(wanted) as (keyof LevelCounts)[]).reduce((sum, key) => sum + Math.max(0, wanted[key] - placed.counts[key]), 0);
      if (!best || problems.length < best.problems.length || (problems.length === best.problems.length && shortfall < countShortfall(best.plan.counts, wanted))) {
        best = { plan, problems };
      }
      if (!problems.length && shortfall === 0) break;
    }
    const chosen = best!;
    if (chosen.problems.length) notes.push(`Level ${index + 1} might be tricky: ${chosen.problems[0]}`);
    const missing = (Object.keys(wanted) as (keyof LevelCounts)[]).filter((key) => chosen.plan.counts[key] < wanted[key]);
    if (missing.length) notes.push(`Level ${index + 1} only had room for ${missing.map((key) => `${chosen.plan.counts[key]} ${key}`).join(", ")}.`);
    levels.push(chosen.plan);
  }

  const anyKeys = levels.some((level) => level.counts.keys > 0);
  const anyBoss = levels.some((level) => level.counts.bosses > 0);
  const anyCoins = levels.some((level) => level.counts.coins > 0);
  const win: RuleTemplate[] = [];
  if (levels.some((level) => level.goals.exitRequired)) win.push(WIN_RULES["reach-exit"]);
  if (levels.some((level) => level.goals.coinsRequired)) win.push(WIN_RULES["collect-coins"]);
  if (anyBoss) win.push(WIN_RULES["defeat-boss"]);
  if (surviveSeconds) win.push(WIN_RULES.survive);
  if (anyKeys) win.push(WIN_RULES["find-keys"]);
  const lose: RuleTemplate[] = [LOSE_RULES["no-health"]];
  if (effectiveTimeLimit) lose.push(LOSE_RULES["time-up"]);
  if (controller.mode === "side") lose.push(LOSE_RULES.fall);

  const widgets: UiWidgetId[] = ["health-bar", "score"];
  if (anyCoins) widgets.push("coins");
  if (anyKeys) widgets.push("keys");
  if (effectiveTimeLimit || surviveSeconds) widgets.push("timer");
  if (levelCount > 1) widgets.push("level");
  if (anyBoss) widgets.push("boss-bar");
  if (controller.camera === "first-person") widgets.push("crosshair");

  const playerHealth = request.playerHealth ?? DIFFICULTIES[difficulty].playerHealth;
  const title = makeTitle(rng, type, request, names);
  const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : word.endsWith("s") ? "es" : "s"}`;
  const summary = [
    `${controller.name} · ${plural(levelCount, "level")} · ${difficulty} · ${playerHealth} health`,
    ...levels.map((level) => {
      const parts = [
        level.counts.bosses ? names.boss : "",
        level.counts.walkers ? plural(level.counts.walkers, names.walker.toLowerCase()) : "",
        level.counts.shooters ? plural(level.counts.shooters, names.shooter.toLowerCase()) : "",
        level.counts.coins ? plural(level.counts.coins, names.coin.toLowerCase()) : "",
        level.counts.health ? `${level.counts.health} ${names.health.toLowerCase()}` : "",
        level.counts.keys ? plural(level.counts.keys, names.key.toLowerCase()) : "",
      ].filter(Boolean);
      return `${level.name} (${level.theme.name}) — ${parts.join(", ") || "just you and the exit"}`;
    }),
    `Win: ${win.map((rule) => rule.name).join(" · ")}`,
    `Lose: ${lose.map((rule) => rule.name).join(" · ")}`,
  ];

  return {
    title,
    seed,
    type,
    controller,
    difficulty,
    playerHealth,
    names,
    levels,
    rules: { win, lose },
    ui: { widgets, menus: Object.values(MENUS) },
    summary,
    notes,
  };
}

function countShortfall(counts: LevelCounts, wanted: LevelCounts): number {
  return (Object.keys(wanted) as (keyof LevelCounts)[]).reduce((sum, key) => sum + Math.max(0, wanted[key] - counts[key]), 0);
}
