/**
 * The Game Builder panel inside the editor.
 *
 * Type a request, press Build, and the panel shows what it understood, any
 * words it skipped (with a suggestion of what to type), the levels it made,
 * and buttons to edit a level in the editor or play the whole game.
 */
import type { BoomScene } from "../core/scene";
import type { GameBlueprint, LevelPlan } from "./combiner";
import { buildGameFromText, EXAMPLE_REQUESTS, type GameBuildResult, type GameBuildSuccess } from "./index";
import { describeWidgets } from "./player";
import { randomSeed } from "./rng";

export interface GameBuilderPanelOptions {
  /** Show one generated level in the editor so it can be looked at and changed. */
  onShowLevel(scene: BoomScene, level: LevelPlan, blueprint: GameBlueprint): void;
  /** Start playing. */
  onPlay(blueprint: GameBlueprint, scenes: BoomScene[], startLevel: number): void;
  setStatus(message: string): void;
}

export interface GameBuilderPanel {
  open(request?: string, build?: boolean): void;
  close(): void;
  /** The game that was built last, if any. */
  current(): GameBuildSuccess | null;
}

export function mountGameBuilderPanel(host: HTMLElement, options: GameBuilderPanelOptions): GameBuilderPanel {
  const panel = document.createElement("aside");
  panel.className = "game-builder";
  panel.hidden = true;
  panel.setAttribute("aria-label", "Game Builder");
  panel.innerHTML = `
    <header class="gb-header">
      <div><div class="gb-kicker">B.O.O.M. ENGINE</div><h2>🎮 Game Builder</h2></div>
      <button class="gb-close" aria-label="Close Game Builder">×</button>
    </header>
    <p class="gb-intro">Describe a game in plain words. B.O.O.M. builds it from ready-made templates — no AI model, no internet, no API key.</p>
    <textarea id="gb-input" rows="3" placeholder="e.g. ${EXAMPLE_REQUESTS[0]}"></textarea>
    <div class="gb-actions">
      <button id="gb-build" class="primary">Build game <span>↵</span></button>
      <button id="gb-surprise" title="Fill in a random example">🎲 Surprise me</button>
    </div>
    <div class="gb-examples">${EXAMPLE_REQUESTS.map((text) => `<button data-example="${escapeAttr(text)}">${escapeHtml(text)}</button>`).join("")}</div>
    <div class="gb-result"></div>
  `;
  host.appendChild(panel);

  const input = panel.querySelector<HTMLTextAreaElement>("#gb-input")!;
  const result = panel.querySelector<HTMLDivElement>(".gb-result")!;
  let last: GameBuildResult | null = null;
  let lastText = "";
  let shownLevel = 0;

  function build(text: string, seed?: number) {
    lastText = text;
    try {
      last = buildGameFromText(text, seed === undefined ? {} : { seed });
    } catch (error) {
      result.innerHTML = `<div class="gb-message error">Something went wrong while building: ${escapeHtml(error instanceof Error ? error.message : String(error))}</div>`;
      options.setStatus("Game Builder hit an error.");
      return;
    }
    shownLevel = 0;
    render();
    if (last.ok) {
      showLevel(0);
      options.setStatus(`Game Builder made "${last.blueprint.title}" — ${last.blueprint.levels.length} level${last.blueprint.levels.length === 1 ? "" : "s"}, seed ${last.blueprint.seed}.`);
    } else {
      options.setStatus(last.parse.message);
    }
  }

  function showLevel(index: number) {
    if (!last?.ok) return;
    shownLevel = index;
    options.onShowLevel(last.scenes[index], last.blueprint.levels[index], last.blueprint);
    render();
  }

  function render() {
    if (!last) {
      result.innerHTML = "";
      return;
    }
    const { parse } = last;
    const list = (items: string[], className: string, icon: string) =>
      items.length ? `<ul class="gb-list ${className}">${items.map((item) => `<li><span>${icon}</span>${escapeHtml(item)}</li>`).join("")}</ul>` : "";
    const suggestion = `<div class="gb-suggestion">Try typing: <button data-fill="${escapeAttr(parse.suggestion)}">${escapeHtml(parse.suggestion)}</button></div>`;

    if (!last.ok) {
      result.innerHTML = `
        <div class="gb-message error">${escapeHtml(parse.message)}</div>
        ${list(parse.problems, "problems", "⚠")}
        ${suggestion}`;
      bindResult();
      return;
    }

    const { blueprint } = last;
    const levelRows = blueprint.levels.map((level, i) => `
      <div class="gb-level ${i === shownLevel ? "active" : ""}">
        <div><b>${escapeHtml(level.name)}</b><small>${escapeHtml(blueprint.summary[i + 1].replace(`${level.name} `, ""))}</small></div>
        <div class="gb-level-buttons"><button data-show="${i}" title="Open this level in the editor">Edit</button><button data-play="${i}" title="Play from this level">▶</button></div>
      </div>`).join("");
    const commands = blueprint.levels[shownLevel].commands;

    result.innerHTML = `
      <div class="gb-message ${parse.problems.length ? "warn" : "ok"}">${escapeHtml(parse.message)}</div>
      ${list(parse.problems, "problems", "⚠")}
      ${parse.problems.length ? suggestion : ""}
      ${list([...parse.notes, ...blueprint.notes], "notes", "ℹ")}
      <details class="gb-understood" ${parse.understood.length ? "" : "hidden"}><summary>What I understood</summary>${list(parse.understood, "understood", "✓")}</details>
      <section class="gb-game">
        <div class="gb-title-row"><h3>${escapeHtml(blueprint.title)}</h3><code title="Type 'seed ${blueprint.seed}' in a request to get this exact game again">seed ${blueprint.seed}</code></div>
        <p class="gb-line">${escapeHtml(blueprint.summary[0])}</p>
        <div class="gb-levels">${levelRows}</div>
        <p class="gb-line"><b>${escapeHtml(blueprint.summary[blueprint.summary.length - 2])}</b></p>
        <p class="gb-line"><b>${escapeHtml(blueprint.summary[blueprint.summary.length - 1])}</b></p>
        <p class="gb-line">UI: ${escapeHtml(describeWidgets(blueprint))}, start / pause / win / game-over menus</p>
        <div class="gb-actions">
          <button id="gb-play" class="primary">▶ Play game</button>
          <button id="gb-variation" title="Same request, new seed">🔀 New variation</button>
        </div>
        <details class="gb-commands"><summary>Builder commands for level ${shownLevel + 1} (${commands.length})</summary><pre>${escapeHtml(commands.join("\n"))}</pre></details>
      </section>`;
    bindResult();
  }

  function bindResult() {
    result.querySelectorAll<HTMLButtonElement>("[data-fill]").forEach((button) => button.addEventListener("click", () => {
      input.value = button.dataset.fill ?? "";
      input.focus();
    }));
    result.querySelectorAll<HTMLButtonElement>("[data-show]").forEach((button) => button.addEventListener("click", () => showLevel(Number(button.dataset.show))));
    result.querySelectorAll<HTMLButtonElement>("[data-play]").forEach((button) => button.addEventListener("click", () => play(Number(button.dataset.play))));
    result.querySelector("#gb-play")?.addEventListener("click", () => play(0));
    result.querySelector("#gb-variation")?.addEventListener("click", () => {
      // A new seed gives a new game for the same words (a typed "seed 123" would pin it, so it's dropped here).
      const text = lastText.replace(/\bseed\s*(?:number\s*)?\d+\b/gi, "").trim();
      input.value = text;
      build(text, randomSeed());
    });
  }

  function play(startLevel: number) {
    if (!last?.ok) return;
    options.onPlay(last.blueprint, last.scenes, startLevel);
  }

  panel.querySelector(".gb-close")?.addEventListener("click", () => close());
  panel.querySelector("#gb-build")?.addEventListener("click", () => build(input.value));
  panel.querySelector("#gb-surprise")?.addEventListener("click", () => {
    input.value = EXAMPLE_REQUESTS[Math.floor(Math.random() * EXAMPLE_REQUESTS.length)];
    build(input.value);
  });
  panel.querySelectorAll<HTMLButtonElement>("[data-example]").forEach((button) => button.addEventListener("click", () => {
    input.value = button.dataset.example ?? "";
    build(input.value);
  }));
  input.addEventListener("keydown", (event) => {
    event.stopPropagation();
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      build(input.value);
    }
    if (event.key === "Escape") close();
  });

  function open(request?: string, autoBuild = false) {
    panel.hidden = false;
    host.classList.add("game-builder-open");
    if (request !== undefined) input.value = request;
    if (autoBuild && input.value.trim()) build(input.value);
    else input.focus();
  }

  function close() {
    panel.hidden = true;
    host.classList.remove("game-builder-open");
  }

  return { open, close, current: () => (last?.ok ? last : null) };
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}

const escapeAttr = escapeHtml;
