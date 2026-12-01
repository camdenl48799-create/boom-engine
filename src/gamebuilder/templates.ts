/**
 * The Game Builder template library (part 1 of 2 — level layouts live in layouts.ts).
 *
 * Every game the builder makes is snapped together from these ready-made pieces:
 * player controllers, enemies, pickups, win/lose rules, UI widgets, menus and
 * colour themes. Nothing here talks to an AI model or the internet.
 */

export type GameType = "platformer" | "top-down" | "first-person";
export type EnemyKind = "walker" | "shooter" | "boss";
export type PickupKind = "coin" | "health" | "key";
export type GoalKind = "reach-exit" | "collect-coins" | "defeat-boss" | "survive";
export type Difficulty = "easy" | "normal" | "hard";
export type ThemeId = "forest" | "lava" | "ice" | "space" | "desert" | "night" | "candy";
/** "side" = platformer physics, "arena" = top-down / first-person physics. */
export type PlayMode = "side" | "arena";
export type Shape = "cube" | "sphere";

/** The colour words the existing AI Builder understands. */
export type ColorName =
  | "red" | "blue" | "green" | "yellow" | "purple"
  | "orange" | "white" | "black" | "pink" | "cyan";

export interface Size3 {
  x: number;
  y: number;
  z: number;
}

// ---------------------------------------------------------------------------
// Player controllers
// ---------------------------------------------------------------------------

export interface ControllerTemplate {
  id: GameType;
  name: string;
  description: string;
  mode: PlayMode;
  camera: "side" | "top" | "first-person";
  moveSpeed: number;
  /** Upward speed when jumping (0 = no jumping). */
  jumpSpeed: number;
  gravity: number;
  attack: "stomp" | "shoot";
  playerSize: Size3;
  controls: string[];
}

export const CONTROLLERS: Record<GameType, ControllerTemplate> = {
  platformer: {
    id: "platformer",
    name: "Platformer",
    description: "Run and jump through side-on levels. Land on enemies to stomp them.",
    mode: "side",
    camera: "side",
    moveSpeed: 7.5,
    jumpSpeed: 11.5,
    gravity: 30,
    attack: "stomp",
    playerSize: { x: 0.9, y: 1.4, z: 0.9 },
    controls: ["A / D or ← → to run", "Space, W or ↑ to jump", "Land on enemies to stomp them", "Esc or P to pause"],
  },
  "top-down": {
    id: "top-down",
    name: "Top-down",
    description: "See the map from above, explore rooms and shoot enemies.",
    mode: "arena",
    camera: "top",
    moveSpeed: 7,
    jumpSpeed: 0,
    gravity: 0,
    attack: "shoot",
    playerSize: { x: 0.9, y: 1.4, z: 0.9 },
    controls: ["W A S D to move", "Arrow keys to shoot that way", "Space to shoot where you face", "Esc or P to pause"],
  },
  "first-person": {
    id: "first-person",
    name: "First-person",
    description: "Look through the player's eyes, explore and shoot enemies.",
    mode: "arena",
    camera: "first-person",
    moveSpeed: 6.5,
    jumpSpeed: 0,
    gravity: 0,
    attack: "shoot",
    playerSize: { x: 0.9, y: 1.6, z: 0.9 },
    controls: ["Click the game, then move the mouse to look", "W A S D to move", "Click or Space to shoot", "← → to turn without a mouse", "Esc to free the mouse and pause"],
  },
};

/** Highest the platformer player can jump, in world units. Used to keep levels beatable. */
export function maxJumpHeight(controller: ControllerTemplate): number {
  if (!controller.jumpSpeed || !controller.gravity) return 0;
  return (controller.jumpSpeed * controller.jumpSpeed) / (2 * controller.gravity);
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------

export interface EnemyStats {
  size: Size3;
  health: number;
  speed: number;
  damage: number;
  fireInterval?: number;
  projectileSpeed?: number;
  range?: number;
}

export interface EnemyTemplate {
  kind: EnemyKind;
  name: string;
  description: string;
  shape: Shape;
  colors: ColorName[];
  score: number;
  side: EnemyStats;
  arena: EnemyStats;
}

export const ENEMIES: Record<EnemyKind, EnemyTemplate> = {
  walker: {
    kind: "walker",
    name: "Walker",
    description: "Patrols back and forth. In top-down and first-person it chases you when you get close.",
    shape: "cube",
    colors: ["red", "orange", "pink"],
    score: 50,
    side: { size: { x: 0.9, y: 0.9, z: 0.9 }, health: 1, speed: 2.2, damage: 1 },
    arena: { size: { x: 1, y: 1.1, z: 1 }, health: 2, speed: 2.6, damage: 1 },
  },
  shooter: {
    kind: "shooter",
    name: "Shooter",
    description: "Stays in one spot and fires at you when you are in range.",
    shape: "cube",
    colors: ["purple", "blue", "black"],
    score: 75,
    side: { size: { x: 1, y: 1.2, z: 1 }, health: 1, speed: 0, damage: 1, fireInterval: 2.4, projectileSpeed: 7, range: 11 },
    arena: { size: { x: 1.1, y: 1.4, z: 1.1 }, health: 3, speed: 0, damage: 1, fireInterval: 2, projectileSpeed: 9, range: 13 },
  },
  boss: {
    kind: "boss",
    name: "Boss",
    description: "Big, tough and guards the exit. Moves, jumps or chases, and fires more as it gets hurt.",
    shape: "sphere",
    colors: ["orange", "red", "purple"],
    score: 500,
    side: { size: { x: 2.6, y: 2.6, z: 2.6 }, health: 4, speed: 2.4, damage: 1, fireInterval: 2, projectileSpeed: 7.5, range: 16 },
    arena: { size: { x: 2.8, y: 2.8, z: 2.8 }, health: 18, speed: 1.9, damage: 1, fireInterval: 2.2, projectileSpeed: 8, range: 20 },
  },
};

// ---------------------------------------------------------------------------
// Pickups
// ---------------------------------------------------------------------------

export interface PickupTemplate {
  kind: PickupKind;
  name: string;
  description: string;
  shape: Shape;
  colors: ColorName[];
  size: Size3;
  score: number;
  heal?: number;
}

export const PICKUPS: Record<PickupKind, PickupTemplate> = {
  coin: { kind: "coin", name: "Coin", description: "Adds 10 points.", shape: "sphere", colors: ["yellow", "orange"], size: { x: 0.6, y: 0.6, z: 0.6 }, score: 10 },
  health: { kind: "health", name: "Health", description: "Gives back 1 health.", shape: "cube", colors: ["pink", "green", "red"], size: { x: 0.7, y: 0.7, z: 0.7 }, score: 5, heal: 1 },
  key: { kind: "key", name: "Key", description: "Unlocks the exit of its level.", shape: "cube", colors: ["cyan", "white", "yellow"], size: { x: 0.5, y: 0.9, z: 0.3 }, score: 25 },
};

export const EXIT_TEMPLATE = {
  name: "Exit",
  colors: ["green", "cyan", "white"] as ColorName[],
  side: { x: 1.4, y: 2.4, z: 1 } as Size3,
  arena: { x: 1.8, y: 3, z: 1.8 } as Size3,
};

/** Player colours, kept away from coin yellow and exit green so the player always stands out. */
export const PLAYER_COLORS: ColorName[] = ["blue", "cyan", "white", "pink", "purple"];

// ---------------------------------------------------------------------------
// Win / lose rules
// ---------------------------------------------------------------------------

export interface RuleTemplate {
  id: string;
  kind: "win" | "lose";
  name: string;
  description: string;
}

export const WIN_RULES: Record<GoalKind | "find-keys", RuleTemplate> = {
  "reach-exit": { id: "reach-exit", kind: "win", name: "Reach the exit", description: "Touch the glowing exit to finish each level." },
  "collect-coins": { id: "collect-coins", kind: "win", name: "Collect every coin", description: "A level is done once every coin in it is collected." },
  "defeat-boss": { id: "defeat-boss", kind: "win", name: "Defeat the boss", description: "The boss guards its level — beat it to finish." },
  survive: { id: "survive", kind: "win", name: "Survive", description: "Stay alive until the survival timer runs out." },
  "find-keys": { id: "find-keys", kind: "win", name: "Find the key", description: "The exit stays locked until you pick up the level's key." },
};

export const LOSE_RULES: Record<"no-health" | "time-up" | "fall", RuleTemplate> = {
  "no-health": { id: "no-health", kind: "lose", name: "Out of health", description: "Lose all your health and it's game over." },
  "time-up": { id: "time-up", kind: "lose", name: "Time's up", description: "Run out of time on a level and it's game over." },
  fall: { id: "fall", kind: "lose", name: "Watch your step", description: "Falling into a pit costs 1 health and sends you back to the start of the level." },
};

// ---------------------------------------------------------------------------
// UI widgets and menus
// ---------------------------------------------------------------------------

export type UiWidgetId = "health-bar" | "score" | "coins" | "keys" | "timer" | "level" | "boss-bar" | "crosshair";

export interface UiWidgetTemplate {
  id: UiWidgetId;
  name: string;
  description: string;
}

export const UI_WIDGETS: Record<UiWidgetId, UiWidgetTemplate> = {
  "health-bar": { id: "health-bar", name: "Health bar", description: "Hearts showing how much health you have left." },
  score: { id: "score", name: "Score", description: "Points from coins, enemies and finished levels." },
  coins: { id: "coins", name: "Coin counter", description: "Coins collected out of the coins in this level." },
  keys: { id: "keys", name: "Key counter", description: "Keys found out of the keys this level needs." },
  timer: { id: "timer", name: "Timer", description: "Time left, or time to survive." },
  level: { id: "level", name: "Level name", description: "Which level you are on." },
  "boss-bar": { id: "boss-bar", name: "Boss health bar", description: "Shows how hurt the boss is." },
  crosshair: { id: "crosshair", name: "Crosshair", description: "Aiming dot in the middle of the screen." },
};

export type MenuId = "start" | "pause" | "level-complete" | "win" | "game-over";

export interface MenuTemplate {
  id: MenuId;
  title: string;
  buttons: string[];
}

export const MENUS: Record<MenuId, MenuTemplate> = {
  start: { id: "start", title: "Start", buttons: ["Start game", "Back to editor"] },
  pause: { id: "pause", title: "Paused", buttons: ["Resume", "Restart level", "Back to editor"] },
  "level-complete": { id: "level-complete", title: "Level complete!", buttons: [] },
  win: { id: "win", title: "You win!", buttons: ["Play again", "Back to editor"] },
  "game-over": { id: "game-over", title: "Game over", buttons: ["Retry level", "Restart game", "Back to editor"] },
};

// ---------------------------------------------------------------------------
// Colour themes
// ---------------------------------------------------------------------------

export interface ThemeTemplate {
  id: ThemeId;
  name: string;
  ground: ColorName;
  platform: ColorName;
  wall: ColorName;
  pillar: ColorName;
  /** Sky / background colour used while playing. */
  sky: string;
}

export const THEMES: Record<ThemeId, ThemeTemplate> = {
  forest: { id: "forest", name: "Forest", ground: "green", platform: "orange", wall: "green", pillar: "orange", sky: "#7ec8ff" },
  lava: { id: "lava", name: "Lava", ground: "black", platform: "red", wall: "black", pillar: "orange", sky: "#3a0d0d" },
  ice: { id: "ice", name: "Ice", ground: "white", platform: "cyan", wall: "white", pillar: "blue", sky: "#bfe3ff" },
  space: { id: "space", name: "Space", ground: "purple", platform: "blue", wall: "black", pillar: "purple", sky: "#0b0620" },
  desert: { id: "desert", name: "Desert", ground: "yellow", platform: "orange", wall: "orange", pillar: "yellow", sky: "#ffd9a0" },
  night: { id: "night", name: "Night", ground: "blue", platform: "purple", wall: "black", pillar: "blue", sky: "#0a1026" },
  candy: { id: "candy", name: "Candy", ground: "pink", platform: "white", wall: "pink", pillar: "purple", sky: "#ffd1ea" },
};

/** Picks the first preferred colour that doesn't clash with the level's theme colours. */
export function pickContrasting(preferred: readonly ColorName[], avoid: readonly ColorName[]): ColorName {
  return preferred.find((color) => !avoid.includes(color)) ?? preferred[0];
}

export function themeColors(theme: ThemeTemplate): ColorName[] {
  return [theme.ground, theme.platform, theme.wall, theme.pillar];
}

// ---------------------------------------------------------------------------
// Difficulty
// ---------------------------------------------------------------------------

export interface DifficultyTemplate {
  id: Difficulty;
  playerHealth: number;
  enemyCount: number;
  enemySpeed: number;
  bossHealth: number;
  fireRate: number;
}

export const DIFFICULTIES: Record<Difficulty, DifficultyTemplate> = {
  easy: { id: "easy", playerHealth: 5, enemyCount: 0.7, enemySpeed: 0.8, bossHealth: 0.7, fireRate: 0.75 },
  normal: { id: "normal", playerHealth: 4, enemyCount: 1, enemySpeed: 1, bossHealth: 1, fireRate: 1 },
  hard: { id: "hard", playerHealth: 3, enemyCount: 1.4, enemySpeed: 1.2, bossHealth: 1.35, fireRate: 1.3 },
};

/** Base sizes of the editor's shapes: cubes are 1.5 wide, spheres 1.8 across, at scale 1. */
export const SHAPE_BASE_SIZE: Record<Shape, number> = { cube: 1.5, sphere: 1.8 };
