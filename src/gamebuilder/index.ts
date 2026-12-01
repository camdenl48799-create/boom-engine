/**
 * Game Builder: one call that goes from the player's words to playable level scenes.
 *
 *   words → parser → combiner → AI Builder commands → scenes (one per level)
 */
import { runBuildCommand } from "../core/commands";
import { createEmptyScene, type BoomScene } from "../core/scene";
import { combineGame, type GameBlueprint, type LevelPlan } from "./combiner";
import { parseGameRequest, type ParseResult } from "./parser";
import { randomSeed } from "./rng";

export type { GameBlueprint, LevelPlan } from "./combiner";
export type { ParseResult } from "./parser";
export { EXAMPLE_REQUESTS, looksLikeGameRequest } from "./parser";

export interface GameBuildSuccess {
  ok: true;
  parse: ParseResult;
  blueprint: GameBlueprint;
  scenes: BoomScene[];
}

export interface GameBuildFailure {
  ok: false;
  parse: ParseResult;
}

export type GameBuildResult = GameBuildSuccess | GameBuildFailure;

export interface GameBuildOptions {
  /** Force a seed (used by "New variation" and tests). A "seed 123" in the text wins over this. */
  seed?: number;
  random?: () => number;
}

export function buildGameFromText(text: string, options: GameBuildOptions = {}): GameBuildResult {
  const parse = parseGameRequest(text);
  if (!parse.ok) return { ok: false, parse };
  const seed = parse.request.seed ?? options.seed ?? randomSeed(options.random);
  const blueprint = combineGame(parse.request, seed);
  const scenes = blueprint.levels.map((level) => buildLevelScene(level, blueprint.title));
  return { ok: true, parse, blueprint, scenes };
}

/**
 * Runs a level's commands through the engine's normal AI Builder, exactly as if
 * they had been typed one by one, then marks each object with its game role.
 */
export function buildLevelScene(level: LevelPlan, title: string): BoomScene {
  const scene = createEmptyScene(`${title} — ${level.name}`);
  for (const command of level.commands) {
    const result = runBuildCommand(scene, command);
    if (!result.createdNodeId && !result.affectedNodeId) {
      throw new Error(`Game Builder made a command the AI Builder didn't accept: ${command} (${result.message})`);
    }
  }
  const byName = new Map(Object.values(scene.nodes).map((node) => [node.name, node]));
  for (const object of level.objects) {
    const node = byName.get(object.name);
    if (!node) throw new Error(`Game Builder lost track of "${object.name}".`);
    node.game = { ...object.tag };
  }
  return scene;
}
