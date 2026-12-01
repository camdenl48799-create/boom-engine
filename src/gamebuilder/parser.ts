/**
 * The request parser.
 *
 * Reads a plain-English request like "make a platformer with 3 levels, coins and a boss"
 * and picks out the game type, number of levels, enemies, items and goals using
 * keyword lists and a few simple rules. No AI model, no internet.
 */
import type { Difficulty, GameType, GoalKind, PickupKind, ThemeId } from "./templates";

export interface FeatureRequest {
  mentioned: boolean;
  /** "no coins", "without enemies" */
  excluded: boolean;
  /** An exact number, e.g. 5 in "5 walkers". */
  count: number | null;
  /** "per level", "on every level" */
  perLevel: boolean;
  amount: "few" | "some" | "many" | null;
  /** The word the player used (e.g. "zombie"), used to name things in the game. */
  word: string | null;
}

export type EnemyGroup = "any" | "walker" | "shooter" | "boss";

export interface GameRequest {
  text: string;
  type: GameType | null;
  levels: number | null;
  enemies: Record<EnemyGroup, FeatureRequest>;
  items: Record<PickupKind, FeatureRequest>;
  goals: GoalKind[];
  surviveSeconds: number | null;
  timeLimit: number | null;
  playerHealth: number | null;
  difficulty: Difficulty | null;
  theme: ThemeId | null;
  seed: number | null;
  /** "only", "just", "no extras": build exactly what was asked for. */
  noExtras: boolean;
}

export interface ParseResult {
  ok: boolean;
  request: GameRequest;
  /** Which words were understood and what they mean. */
  understood: string[];
  /** Choices the builder made because the request didn't say. */
  notes: string[];
  /** Things that were not understood or can't be built yet. */
  problems: string[];
  /** A request the player could type next. */
  suggestion: string;
  message: string;
}

export const MAX_LEVELS = 10;

export const EXAMPLE_REQUESTS = [
  "make a platformer with 3 levels, coins and a boss",
  "top-down game with 2 levels, zombies, health and keys",
  "first-person shooter with 4 levels, turrets, walkers and a boss on the last level",
  "easy platformer with 5 levels and lots of coins in a candy world",
  "hard top-down game with 3 levels, shooters, keys and a 90 second time limit",
];

// ---------------------------------------------------------------------------
// Word lists
// ---------------------------------------------------------------------------

const TYPE_WORDS: Record<string, GameType> = {
  platformer: "platformer", platform: "platformer", platforming: "platformer", sidescroller: "platformer",
  obby: "platformer", parkour: "platformer", mario: "platformer", jumper: "platformer", runner: "platformer",
  topdown: "top-down", overhead: "top-down", birdseye: "top-down", twinstick: "top-down", dungeon: "top-down",
  crawler: "top-down", zelda: "top-down", roguelike: "top-down", isometric: "top-down",
  firstperson: "first-person", fps: "first-person", doom: "first-person",
};

/** Weaker hints, only used when no game type was named. */
const TYPE_HINTS: Record<string, GameType> = {
  jump: "platformer", jumping: "platformer", "2d": "platformer",
  shoot: "top-down", shooting: "top-down", gun: "top-down", guns: "top-down", blaster: "top-down",
  thirdperson: "first-person",
};

const ENEMY_WORDS: Record<string, EnemyGroup> = {
  enemy: "any", monster: "any", baddie: "any", baddy: "any", badguys: "any", creature: "any", foe: "any",
  mob: "any", villain: "any", opponent: "any", bot: "any",
  walker: "walker", goomba: "walker", slime: "walker", zombie: "walker", patroller: "walker", minion: "walker",
  grunt: "walker", skeleton: "walker", blob: "walker", crab: "walker", spider: "walker", robot: "walker",
  ghost: "walker", goblin: "walker", orc: "walker", rat: "walker", snail: "walker", bug: "walker", alien: "walker",
  shooter: "shooter", turret: "shooter", archer: "shooter", gunner: "shooter", sniper: "shooter",
  cannon: "shooter", wizard: "shooter", mage: "shooter",
  boss: "boss", dragon: "boss", titan: "boss", giant: "boss",
};

/** These words name the enemy kind itself, so they are not used as a custom name. */
const PLAIN_ENEMY_WORDS = new Set(["enemy", "monster", "baddie", "baddy", "badguys", "creature", "foe", "mob", "villain", "opponent", "bot", "walker", "shooter", "boss"]);

const ITEM_WORDS: Record<string, PickupKind> = {
  coin: "coin", gold: "coin", gem: "coin", star: "coin", diamond: "coin", crystal: "coin", ring: "coin",
  collectible: "coin", treasure: "coin", money: "coin", cash: "coin", orb: "coin", token: "coin",
  health: "health", heart: "health", medkits: "health", medkit: "health", potion: "health", healing: "health",
  hp: "health", food: "health", apple: "health",
  key: "key", keycards: "key", keycard: "key", lock: "key", locked: "key",
};
const PLAIN_ITEM_WORDS = new Set(["coin", "health", "key", "healing", "hp", "lock", "locked", "keycards", "medkits"]);

const LEVEL_WORDS = new Set(["level", "levels", "stage", "stages", "world", "worlds", "round", "rounds", "map", "maps", "floor", "floors"]);

const NUMBER_WORDS: Record<string, number> = {
  one: 1, single: 1, two: 2, couple: 2, pair: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12, fifteen: 15, twenty: 20, thirty: 30, fifty: 50,
};
const AMOUNT_WORDS: Record<string, "few" | "some" | "many"> = {
  few: "few", several: "some", some: "some", lots: "many", lot: "many", many: "many", tons: "many",
  ton: "many", loads: "many", bunch: "many", plenty: "many", heaps: "many",
};
/** Words that may sit between a number and the thing it counts: "3 big mean zombies". */
const FILLER = new Set(["of", "any", "big", "small", "little", "tiny", "huge", "mean", "evil", "scary", "angry", "extra",
  "more", "the", "different", "cool", "fast", "slow", "giant", "golden", "shiny", "final", "spinning", "flying",
  "tough", "strong", "killer", "red", "blue", "green", "yellow", "purple", "orange", "pink", "cyan", "white", "black"]);

const DIFFICULTY_WORDS: Record<string, Difficulty> = {
  easy: "easy", easier: "easy", simple: "easy", beginner: "easy", chill: "easy", casual: "easy", kids: "easy",
  normal: "normal", medium: "normal", regular: "normal",
  hard: "hard", harder: "hard", difficult: "hard", challenging: "hard", insane: "hard",
  brutal: "hard", expert: "hard", extreme: "hard", impossible: "hard", nightmare: "hard",
};

const THEME_WORDS: Record<string, ThemeId> = {
  forest: "forest", jungle: "forest", grass: "forest", grassy: "forest", nature: "forest", garden: "forest",
  lava: "lava", fire: "lava", volcano: "lava", hell: "lava",
  ice: "ice", icy: "ice", snow: "ice", snowy: "ice", winter: "ice", frozen: "ice", christmas: "ice",
  space: "space", galaxy: "space", planet: "space", moon: "space", scifi: "space",
  desert: "desert", sand: "desert", sandy: "desert", egypt: "desert", pyramid: "desert",
  night: "night", dark: "night", spooky: "night", haunted: "night", horror: "night", halloween: "night", scary: "night",
  candy: "candy", sweet: "candy", cake: "candy", rainbow: "candy",
};

const EXIT_WORDS = new Set(["exit", "exits", "flag", "flags", "finish", "portal", "portals", "escape", "door", "doors"]);

const UNSUPPORTED: [RegExp, string][] = [
  [/\b(racing|race|races|racer|cars?|karts?|driving|drive)\b/, "Racing and driving games"],
  [/\b(multiplayer|online|coop|co op|pvp|splitscreen|split screen|2 players|two players)\b/, "Multiplayer"],
  [/\b(puzzles?|tetris|match 3)\b/, "Puzzle games"],
  [/\b(fly|flying|planes?|airplanes?|helicopters?)\b/, "Flying"],
  [/\b(swim|swimming|underwater|fishing)\b/, "Swimming and fishing"],
  [/\b(open world|crafting|craft|mining|farm|farming)\b/, "Open-world, crafting and farming"],
  [/\b(story|dialogue|dialog|npcs?|quests?|cutscenes?)\b/, "Stories, dialogue and quests"],
  [/\b(cards?|chess|board game|trivia|quiz)\b/, "Card, board and quiz games"],
  [/\b(rhythm|dance|dancing)\b/, "Rhythm games"],
  [/\b(sports?|soccer|football|basketball|golf|tennis)\b/, "Sports games"],
  [/\b(inventory|shops?|upgrades?|weapons?|swords?|powerups)\b/, "Weapons, shops, upgrades and inventories"],
];

const KNOWN_WORDS = new Set(`
make makes making create build generate design give me i want need would like a an the with and or plus also that
which where has have having of in on at to for each every per it its is be should can could please game games
video my you your there their them they we our us lot lots many few several more extra big small little tiny huge
mean evil cool awesome fun epic super really very new different random kind type style mode called named about
from into up down all any then after before end final last first second third between around this these those so
too not dont no without but if when while as by player players hero character guy guys run running jump jumping
shoot shooting collect collecting get grab gather find pick pickup reach defeat beat kill destroy fight stop slay
battle avoid dodge win lose die dies time limit timer countdown under within seconds second secs sec s minutes
minute mins min m difficulty theme set place full filled bunch tons plenty loads heaps thing things stuff etc
where bar healthbar lives life goal goals boss bosses only just exactly nothing else extras what said typed asked
seed number some one two three four five six seven eight nine ten eleven twelve dozen fifteen twenty thirty fifty
single couple pair start starting begin beginning ending shooter shooters through survive surviving
`.split(/\s+/).filter(Boolean));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function emptyFeature(): FeatureRequest {
  return { mentioned: false, excluded: false, count: null, perLevel: false, amount: null, word: null };
}

export function normalizeRequest(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/top[\s-]*down/g, "topdown")
    .replace(/first[\s-]*person/g, "firstperson")
    .replace(/third[\s-]*person/g, "thirdperson")
    .replace(/side[\s-]*scroll(?:er|ing)?/g, "sidescroller")
    .replace(/birds?[\s-]*eye/g, "birdseye")
    .replace(/twin[\s-]*stick/g, "twinstick")
    .replace(/med[\s-]*kits?/g, "medkits")
    .replace(/key[\s-]*cards?/g, "keycards")
    .replace(/health[\s-]*bars?/g, "healthbar")
    .replace(/bad[\s-]*guys?/g, "badguys")
    .replace(/power[\s-]*ups?/g, "powerups")
    .replace(/sci[\s-]*fi/g, "scifi")
    .replace(/split[\s-]*screen/g, "splitscreen")
    .replace(/co[\s-]*op\b/g, "coop")
    .replace(/(\d+)\s*(?:-|\s)?\s*(seconds?|secs?|minutes?|mins?)\b/g, "$1 $2")
    // Commas and full stops stay as their own "word" so "3 walkers, turrets" doesn't become 3 turrets.
    .replace(/[,;.!?]+/g, " , ")
    .replace(/[^a-z0-9,\s]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^(?:, )+|(?: ,)+$/g, "")
    .trim();
}

/** Tries a word as typed, then common plural endings: "zombies" → "zombie", "enemies" → "enemy". */
function lookup<T>(table: Record<string, T>, token: string): [T, string] | null {
  const candidates = [token];
  if (token.endsWith("ies")) candidates.push(token.slice(0, -3) + "y");
  if (token.endsWith("es")) candidates.push(token.slice(0, -2));
  if (token.endsWith("s")) candidates.push(token.slice(0, -1));
  for (const candidate of candidates) {
    if (Object.prototype.hasOwnProperty.call(table, candidate)) return [table[candidate], candidate];
  }
  return null;
}

function toSeconds(value: number, unit: string | undefined): number {
  return unit && unit.startsWith("m") ? value * 60 : value;
}

interface Quantity {
  count: number | null;
  amount: "few" | "some" | "many" | null;
  excluded: boolean;
  start: number;
}

/** Looks just before a word for "3", "three", "lots of", "a", "no", skipping words like "big". */
function quantityBefore(tokens: string[], index: number): Quantity {
  const result: Quantity = { count: null, amount: null, excluded: false, start: index };
  for (let j = index - 1; j >= Math.max(0, index - 4); j--) {
    const token = tokens[j];
    if (/^\d+$/.test(token)) return { ...result, count: Number(token), start: j };
    if (token in NUMBER_WORDS) return { ...result, count: NUMBER_WORDS[token], start: j };
    if (token in AMOUNT_WORDS) return { ...result, amount: AMOUNT_WORDS[token], start: tokens[j - 1] === "a" ? j - 1 : j };
    if (token === "no" || token === "zero" || token === "without") return { ...result, excluded: true, start: j };
    if (token === "a" || token === "an") return { ...result, count: 1, start: j };
    // "3 robot turrets", "10 gold coins": a describing word right before the thing.
    const describing = j === index - 1 && (lookup(ENEMY_WORDS, token) || lookup(ITEM_WORDS, token));
    if (!FILLER.has(token) && !describing) return result;
    result.start = j;
  }
  return result;
}

/** True for "3 coins per level", "a boss on every level", "enemies in each stage". */
function perLevelAfter(tokens: string[], index: number): boolean {
  for (let j = index + 1; j <= Math.min(tokens.length - 2, index + 4); j++) {
    if ((tokens[j] === "per" || tokens[j] === "each" || tokens[j] === "every") && LEVEL_WORDS.has(tokens[j + 1])) return true;
  }
  return false;
}

const capitalize = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

// ---------------------------------------------------------------------------
// Parser
// ---------------------------------------------------------------------------

export function parseGameRequest(text: string): ParseResult {
  const request: GameRequest = {
    text,
    type: null,
    levels: null,
    enemies: { any: emptyFeature(), walker: emptyFeature(), shooter: emptyFeature(), boss: emptyFeature() },
    items: { coin: emptyFeature(), health: emptyFeature(), key: emptyFeature() },
    goals: [],
    surviveSeconds: null,
    timeLimit: null,
    playerHealth: null,
    difficulty: null,
    theme: null,
    seed: null,
    noExtras: false,
  };
  const understood: string[] = [];
  const notes: string[] = [];
  const problems: string[] = [];
  const normalized = normalizeRequest(text);
  const tokens = normalized ? normalized.split(" ") : [];
  const used = new Set<number>();
  const phrase = (from: number, to: number) => displayWords(tokens.slice(from, to + 1).filter((t) => t !== ",").join(" "));

  if (!tokens.length) {
    return {
      ok: false, request, understood, notes, problems,
      message: "Type the kind of game you want, then press Build.",
      suggestion: EXAMPLE_REQUESTS[0],
    };
  }

  // Seed: "seed 1234" rebuilds an exact game.
  const seedMatch = normalized.match(/\bseed\s*(?:number\s*)?(\d+)\b/);
  if (seedMatch) {
    request.seed = Number(seedMatch[1]);
    understood.push(`"seed ${seedMatch[1]}" → rebuild that exact game`);
    tokens.forEach((token, i) => { if (token === seedMatch[1] && tokens[i - 1]?.match(/seed|number/)) used.add(i); });
  }

  // Game type.
  let typeHint: GameType | null = null;
  tokens.forEach((token, i) => {
    const found = lookup(TYPE_WORDS, token);
    if (found && !request.type) {
      request.type = found[0];
      understood.push(`"${displayWords(token)}" → ${typeLabel(found[0])} game`);
      used.add(i);
    } else if (found) {
      used.add(i);
    }
    if (!typeHint && token in TYPE_HINTS) typeHint = TYPE_HINTS[token];
  });
  if (tokens.includes("thirdperson")) {
    notes.push("There's no third-person template yet, so third-person requests get the first-person controller.");
  }

  // "shooter" right after a game type ("top-down shooter") or before "game" names the genre, not an enemy.
  const genreShooter = (i: number) =>
    tokens[i] === "shooter" && (["topdown", "firstperson", "fps", "twinstick", "arena", "space", "thirdperson"].includes(tokens[i - 1]) || tokens[i + 1] === "game");
  tokens.forEach((token, i) => {
    if (!genreShooter(i)) return;
    used.add(i);
    if (!request.type) {
      request.type = tokens[i - 1] === "topdown" || tokens[i - 1] === "twinstick" ? "top-down" : "first-person";
      understood.push(`"${phrase(Math.max(0, i - 1), i)}" → ${typeLabel(request.type)} game`);
    }
  });

  // Number of levels.
  tokens.forEach((token, i) => {
    if (!LEVEL_WORDS.has(token)) return;
    const before = tokens[i - 1];
    if (before === "per" || before === "each" || before === "every") { used.add(i); return; }
    if (before && (lookup(ENEMY_WORDS, before) || lookup(ITEM_WORDS, before) || before === "last" || before === "final" || before === "first")) { used.add(i); return; }
    if (token.startsWith("world") && !(before && (/^\d+$/.test(before) || before in NUMBER_WORDS))) return; // "candy world" is a theme
    const quantity = quantityBefore(tokens, i);
    used.add(i);
    if (quantity.count !== null && request.levels === null) {
      let levels = quantity.count;
      if (levels > MAX_LEVELS) {
        notes.push(`I can build up to ${MAX_LEVELS} levels at a time, so you get ${MAX_LEVELS}.`);
        levels = MAX_LEVELS;
      }
      request.levels = Math.max(1, levels);
      understood.push(`"${phrase(quantity.start, i)}" → ${request.levels} level${request.levels === 1 ? "" : "s"}`);
      for (let j = quantity.start; j < i; j++) used.add(j);
    }
  });

  // Enemies and items.
  const readFeature = (feature: FeatureRequest, i: number, label: string, word: string, plainWords: Set<string>) => {
    const quantity = quantityBefore(tokens, i);
    // "a zombie game" is about zombies, it doesn't mean exactly one zombie.
    if (quantity.count === 1 && !tokens[i].endsWith("s") && ["game", "games", "theme", "themed", "world", "style"].includes(tokens[i + 1])) {
      quantity.count = null;
      quantity.start = i;
    }
    feature.mentioned = true;
    used.add(i);
    for (let j = quantity.start; j < i; j++) used.add(j);
    if (quantity.excluded) {
      feature.excluded = true;
      understood.push(`"${phrase(quantity.start, i)}" → no ${label}`);
      return;
    }
    feature.excluded = false;
    if (quantity.count !== null) feature.count = (feature.count ?? 0) + quantity.count;
    if (quantity.amount) feature.amount = quantity.amount;
    if (perLevelAfter(tokens, i)) {
      feature.perLevel = true;
      tokens.forEach((t, j) => { if (j > i && j <= i + 5 && (t === "per" || t === "each" || t === "every" || t === "on" || t === "in")) used.add(j); });
    }
    if (!plainWords.has(word) && !feature.word) feature.word = capitalize(word);
    const amountText = quantity.count !== null ? String(quantity.count) : quantity.amount ?? "some";
    const shownLabel = quantity.count === 1 ? singular(label) : label;
    understood.push(`"${phrase(quantity.start, i)}" → ${amountText} ${shownLabel}${feature.perLevel ? " per level" : ""}`);
  };

  const skipped = new Set<number>();
  const isThing = (token: string | undefined) => !!token && (lookup(ENEMY_WORDS, token) !== null || lookup(ITEM_WORDS, token) !== null);
  tokens.forEach((token, i) => {
    if (genreShooter(i)) return;
    if (skipped.has(i)) return;
    if (isThing(token) && isThing(tokens[i + 1]) && !genreShooter(i + 1)) {
      const next = lookup(ENEMY_WORDS, tokens[i + 1]);
      if (next && next[0] === "any" && lookup(ENEMY_WORDS, token)) {
        // "3 zombie enemies": the first word is the real enemy, "enemies" just repeats it.
        skipped.add(i + 1);
        used.add(i + 1);
      } else {
        // "zombie boss", "gold coins": the first word only describes the second one.
        used.add(i);
        return;
      }
    }
    const enemy = lookup(ENEMY_WORDS, token);
    if (enemy) {
      const [group, word] = enemy;
      const label = group === "any" ? "enemies" : group === "boss" ? (word === "boss" ? "boss" : `${word} boss`) : `${word}s`;
      readFeature(request.enemies[group], i, group === "walker" && word !== "walker" ? `${word}s (walkers)` : group === "shooter" && word !== "shooter" ? `${word}s (shooters)` : label, word, PLAIN_ENEMY_WORDS);
      return;
    }
    const item = lookup(ITEM_WORDS, token);
    if (item) {
      const [kind, word] = item;
      const label = kind === "coin" ? (word === "coin" ? "coins" : `${word}s (coins)`) : kind === "health" ? "health pickups" : "keys";
      readFeature(request.items[kind], i, label, word, PLAIN_ITEM_WORDS);
    }
  });

  // "3 lives" sets the player's health.
  const livesMatch = normalized.match(/\b(\d+|one|two|three|four|five|six|seven|eight|nine|ten) (?:lives|life|hearts of health)\b/);
  if (livesMatch) {
    const value = /^\d+$/.test(livesMatch[1]) ? Number(livesMatch[1]) : NUMBER_WORDS[livesMatch[1]];
    request.playerHealth = Math.min(10, Math.max(1, value));
    understood.push(`"${livesMatch[0]}" → player starts with ${request.playerHealth} health`);
  }

  // Goals.
  const coinGoal = normalized.match(/\b(all|every|each)( of)?( the)? (coins?|gems?|stars?|gold|diamonds?|crystals?|rings?|collectibles?|treasures?|orbs?|tokens?|money|cash)\b/);
  if (coinGoal) {
    request.goals.push("collect-coins");
    understood.push(`"${coinGoal[0]}" → goal: collect every coin`);
    if (!request.items.coin.excluded) request.items.coin.mentioned = true;
  }
  const bossGoal = normalized.match(/\b(defeat|beat|kill|destroy|fight|stop|slay|battle)( the| a)?( final| big)? (boss|dragon|titan|giant)\b/);
  if (bossGoal) {
    request.goals.push("defeat-boss");
    understood.push(`"${bossGoal[0]}" → goal: defeat the boss`);
  }
  const exitWordIndex = tokens.findIndex((token) => EXIT_WORDS.has(token) && !(token.startsWith("door") && tokens.some((t) => t === "locked" || t === "lock")));
  const reachEnd = normalized.match(/\b(reach|get to|make it to|go to)( the)? (end|goal|finish|exit|flag|door|portal)\b/);
  if (exitWordIndex >= 0 || reachEnd) {
    request.goals.push("reach-exit");
    understood.push(`"${reachEnd ? reachEnd[0] : tokens[exitWordIndex]}" → goal: reach the exit`);
  }
  tokens.forEach((token, i) => { if (EXIT_WORDS.has(token)) used.add(i); });

  const survive = normalized.match(/\bsurviv(?:e|al|ing)\b(?:\s+(?:for\s+)?(\d+)\s+(seconds?|secs?|minutes?|mins?))?/);
  if (survive) {
    request.goals.push("survive");
    request.surviveSeconds = survive[1] ? Math.min(600, Math.max(10, toSeconds(Number(survive[1]), survive[2]))) : 45;
    understood.push(`"${survive[0]}" → goal: survive ${request.surviveSeconds} seconds per level`);
  }
  const timeLimit =
    normalized.match(/\b(\d+)\s+(seconds?|secs?|minutes?|mins?)\s+(?:time limit|timer|countdown|limit|to finish|to beat|per level|each level)\b/) ??
    normalized.match(/\b(?:time limit|timer|countdown|within|in under|under)\s+(?:of\s+)?(\d+)\s+(seconds?|secs?|minutes?|mins?)\b/);
  if (timeLimit && !(survive && survive[1] === timeLimit[1])) {
    request.timeLimit = Math.min(900, Math.max(15, toSeconds(Number(timeLimit[1]), timeLimit[2])));
    understood.push(`"${timeLimit[0]}" → ${request.timeLimit} second time limit per level`);
  } else if (/\b(time limit|timer|countdown)\b/.test(normalized) && !survive) {
    request.timeLimit = 120;
    understood.push(`"time limit" → 120 second time limit per level`);
  }

  // Difficulty and theme.
  tokens.forEach((token, i) => {
    if (token in DIFFICULTY_WORDS && !request.difficulty) {
      request.difficulty = DIFFICULTY_WORDS[token];
      understood.push(`"${token}" → ${request.difficulty} difficulty`);
      used.add(i);
    }
    const theme = lookup(THEME_WORDS, token);
    if (theme && !request.theme) {
      request.theme = theme[0];
      understood.push(`"${token}" → ${theme[0]} theme`);
      used.add(i);
    }
  });

  if (/\b(no extras|nothing else|only|just|exactly)\b/.test(normalized)) request.noExtras = true;

  // Contradictions.
  if (request.items.coin.excluded && request.goals.includes("collect-coins")) {
    request.goals = request.goals.filter((goal) => goal !== "collect-coins");
    notes.push("You asked for no coins, so I dropped the collect-every-coin goal.");
  }
  if (request.goals.includes("defeat-boss") && !request.enemies.boss.mentioned) {
    request.enemies.boss.mentioned = true;
  }
  if (request.goals.includes("defeat-boss") && request.enemies.boss.excluded) {
    request.enemies.boss.excluded = false;
    notes.push("You asked to defeat a boss, so the game has one.");
  }

  // Things the template library can't do yet.
  const unsupported = UNSUPPORTED.filter(([pattern]) => pattern.test(normalized)).map(([, label]) => label);
  for (const label of unsupported) problems.push(`${label} ${label.endsWith("s") ? "aren't" : "isn't"} in the template library yet, so I left that part out.`);

  // Words nobody recognised.
  const unknown = [...new Set(tokens.filter((token, i) =>
    !used.has(i) && token.length > 2 && !/^\d+$/.test(token) && !KNOWN_WORDS.has(token) &&
    !lookup(ENEMY_WORDS, token) && !lookup(ITEM_WORDS, token) && !(token in TYPE_HINTS) && !LEVEL_WORDS.has(token) &&
    !(token in DIFFICULTY_WORDS) && !lookup(THEME_WORDS, token) && !(token in NUMBER_WORDS) && !(token in AMOUNT_WORDS) &&
    !FILLER.has(token) && !UNSUPPORTED.some(([pattern]) => pattern.test(token)),
  ))];
  if (unknown.length) {
    const list = unknown.slice(0, 6).map((word) => `"${word}"`).join(", ");
    problems.push(`I don't know ${unknown.length === 1 ? "the word" : "these words"} ${list} yet, so I skipped ${unknown.length === 1 ? "it" : "them"}.`);
  }

  const somethingUnderstood =
    request.type !== null || request.levels !== null || request.goals.length > 0 || request.theme !== null ||
    request.difficulty !== null || request.seed !== null ||
    Object.values(request.enemies).some((feature) => feature.mentioned) ||
    Object.values(request.items).some((feature) => feature.mentioned);

  if (!somethingUnderstood) {
    return {
      ok: false, request, understood, notes,
      problems: problems.filter((problem) => problem.startsWith("I don't know")),
      message: unsupported.length
        ? `${unsupported[0]} ${unsupported[0].endsWith("s") ? "aren't" : "isn't"} in my template library yet. I can make platformers, top-down games and first-person games.`
        : "I couldn't find anything I know how to build in that. I can make platformers, top-down games and first-person games with walkers, shooters, bosses, coins, health and keys.",
      suggestion: EXAMPLE_REQUESTS[0],
    };
  }

  if (!request.type) {
    request.type = typeHint ?? "platformer";
    notes.push(`You didn't say what kind of game, so I made a ${typeLabel(request.type).toLowerCase()}. You can say platformer, top-down or first-person.`);
  }

  return {
    ok: true,
    request,
    understood,
    notes,
    problems,
    message: problems.length ? "I built your game, but I skipped a few things I don't understand yet." : "Got it! Here's your game.",
    suggestion: suggestionFor(request.type),
  };
}

/** Turns the joined-up words used inside the parser back into what people type. */
function displayWords(text: string): string {
  return text
    .replace(/\btopdown\b/g, "top-down")
    .replace(/\bfirstperson\b/g, "first-person")
    .replace(/\bthirdperson\b/g, "third-person")
    .replace(/\bsidescroller\b/g, "side-scroller")
    .replace(/\btwinstick\b/g, "twin-stick")
    .replace(/\bbirdseye\b/g, "bird's-eye")
    .replace(/\bbadguys\b/g, "bad guys")
    .replace(/\bmedkits\b/g, "med kits")
    .replace(/\bkeycards\b/g, "key cards");
}

/** "zombies (walkers)" → "zombie (walker)", "coins" → "coin". */
function singular(label: string): string {
  return label.replace(/\b\w+\b/g, (word) => {
    if (word.endsWith("ss") || word.length < 3) return word;
    if (word.endsWith("ies")) return word.slice(0, -3) + "y";
    return word.endsWith("s") ? word.slice(0, -1) : word;
  });
}

export function typeLabel(type: GameType): string {
  return type === "platformer" ? "Platformer" : type === "top-down" ? "Top-down" : "First-person";
}

function suggestionFor(type: GameType): string {
  if (type === "platformer") return "make a platformer with 3 levels, coins, walkers and a boss";
  if (type === "top-down") return "make a top-down game with 2 levels, zombies, keys and health";
  return "make a first-person game with 3 levels, shooters and a boss";
}

/** True when text typed into the regular AI Builder bar is really a whole-game request. */
export function looksLikeGameRequest(text: string): boolean {
  const normalized = normalizeRequest(text);
  if (!normalized) return false;
  if (/^(add|move|position|rotate|scale|rename|delete|remove|hide|show)\b/.test(normalized)) return false;
  const tokens = normalized.split(" ");
  return tokens.some((token) => token === "game" || token === "games" || lookup(TYPE_WORDS, token) !== null || LEVEL_WORDS.has(token));
}
