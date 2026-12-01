/**
 * The game player: the screen you play a generated game on.
 *
 * It draws the level with Three.js, reads the keyboard and mouse, shows the
 * HUD (score, health bar, coins, keys, timer, boss bar) and the menus
 * (start, pause, level complete, win, game over). All the actual game rules
 * live in runtime.ts — this file only shows what the runtime says.
 */
import * as THREE from "three";
import type { BoomScene, SceneNode } from "../core/scene";
import type { GameBlueprint } from "./combiner";
import {
  advanceLevel, createSession, drainEvents, levelProgress, objectiveTarget, restartGame, retryLevel, stepSession,
  type GameEvent, type GameInput, type GameSession,
} from "./runtime";
import { SHAPE_BASE_SIZE, UI_WIDGETS } from "./templates";

export interface GamePlayerOptions {
  blueprint: GameBlueprint;
  scenes: BoomScene[];
  startLevel?: number;
  onClose: () => void;
}

export interface GamePlayerHandle {
  close(): void;
  /** For tests and debugging: the live game session. */
  session: GameSession;
}

type MenuState = "start" | "pause" | "level-complete" | "win" | "game-over" | null;

const GAME_KEYS = new Set(["arrowleft", "arrowright", "arrowup", "arrowdown", " ", "w", "a", "s", "d", "p", "escape", "m"]);

export function openGamePlayer(options: GamePlayerOptions): GamePlayerHandle {
  const { blueprint } = options;
  const controller = blueprint.controller;
  const session = createSession(blueprint, options.scenes, options.startLevel ?? 0);
  const widgets = new Set(blueprint.ui.widgets);

  // --- DOM -------------------------------------------------------------------
  const root = document.createElement("div");
  root.className = "boom-player";
  root.innerHTML = `
    <div class="bp-canvas"></div>
    <div class="bp-hud">
      <div class="bp-stats">
        <div class="bp-hearts" data-widget="health-bar"></div>
        <div class="bp-stat" data-widget="score"><span>SCORE</span><b class="bp-score">0</b></div>
        <div class="bp-stat" data-widget="coins"><span>${escapeHtml(blueprint.names.coin.toUpperCase())}S</span><b class="bp-coins">0/0</b></div>
        <div class="bp-stat" data-widget="keys"><span>${escapeHtml(blueprint.names.key.toUpperCase())}S</span><b class="bp-keys">0/0</b></div>
        <div class="bp-stat" data-widget="timer"><span class="bp-timer-label">TIME</span><b class="bp-timer">0:00</b></div>
      </div>
      <div class="bp-center">
        <div class="bp-level" data-widget="level"></div>
        <div class="bp-objective"></div>
        <div class="bp-compass" hidden><i>➤</i><span></span></div>
        <div class="bp-boss" data-widget="boss-bar"><span class="bp-boss-name"></span><div class="bp-boss-track"><i></i></div></div>
      </div>
      <div class="bp-corner"><button class="bp-pause-button" title="Pause (Esc)">❚❚</button></div>
      <div class="bp-crosshair" data-widget="crosshair"></div>
      <div class="bp-click-hint" hidden>Click the game to look around with the mouse</div>
      <div class="bp-toasts"></div>
    </div>
    <div class="bp-menu" hidden></div>
  `;
  document.body.appendChild(root);
  const $ = <T extends HTMLElement>(selector: string) => root.querySelector<T>(selector)!;
  root.querySelectorAll<HTMLElement>("[data-widget]").forEach((element) => {
    if (!widgets.has(element.dataset.widget as never)) element.hidden = true;
  });

  // --- Three.js --------------------------------------------------------------
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  $(".bp-canvas").appendChild(renderer.domElement);

  const world = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(controller.camera === "first-person" ? 75 : 55, 1, 0.05, 400);
  camera.rotation.order = "YXZ";
  const hemi = new THREE.HemisphereLight("#eef4ff", "#30384a", 1.6);
  const sun = new THREE.DirectionalLight("#ffffff", 2.6);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -30;
  sun.shadow.camera.right = 30;
  sun.shadow.camera.top = 30;
  sun.shadow.camera.bottom = -30;
  sun.shadow.camera.far = 120;
  world.add(hemi, sun, sun.target);

  const meshes = new Map<string, THREE.Mesh>();
  let playerMesh: THREE.Mesh | null = null;
  const shotMeshes: THREE.Mesh[] = [];
  const shotGeometry = new THREE.SphereGeometry(1, 12, 8);
  const playerShotMaterial = new THREE.MeshBasicMaterial({ color: "#fff27a" });
  const enemyShotMaterial = new THREE.MeshBasicMaterial({ color: "#ff5a3c" });

  function clearWorld() {
    for (const mesh of meshes.values()) {
      world.remove(mesh);
      mesh.geometry.dispose();
      (mesh.material as THREE.Material).dispose();
    }
    meshes.clear();
    playerMesh = null;
  }

  function buildWorld() {
    clearWorld();
    const level = session.level;
    const sky = new THREE.Color(level.sky);
    world.background = sky;
    world.fog = new THREE.Fog(sky, controller.camera === "first-person" ? 18 : 30, controller.camera === "first-person" ? 60 : 110);
    const scene = session.scenes[session.levelIndex];
    for (const node of Object.values(scene.nodes)) {
      if (!node.visible || (node.type !== "cube" && node.type !== "sphere")) continue;
      const mesh = meshForNode(node);
      meshes.set(node.id, mesh);
      world.add(mesh);
      if (node.game?.role === "player") playerMesh = mesh;
    }
    if (playerMesh && controller.camera === "first-person") playerMesh.visible = false;
    yaw = level.player.yaw;
    pitch = 0;
    snapCamera = true;
  }

  function meshForNode(node: SceneNode): THREE.Mesh {
    const geometry = node.type === "sphere" ? new THREE.SphereGeometry(SHAPE_BASE_SIZE.sphere / 2, 28, 18) : new THREE.BoxGeometry(SHAPE_BASE_SIZE.cube, SHAPE_BASE_SIZE.cube, SHAPE_BASE_SIZE.cube);
    const role = node.game?.role;
    const material = new THREE.MeshStandardMaterial({
      color: node.color,
      roughness: role === "solid" || !role ? 0.85 : 0.4,
      metalness: role === "pickup" ? 0.5 : 0.05,
      emissive: role === "pickup" || role === "exit" ? new THREE.Color(node.color) : new THREE.Color("#000000"),
      emissiveIntensity: role === "pickup" ? 0.35 : role === "exit" ? 0.5 : 0,
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(node.transform.position.x, node.transform.position.y, node.transform.position.z);
    mesh.scale.set(Math.abs(node.transform.scale.x), Math.abs(node.transform.scale.y), Math.abs(node.transform.scale.z));
    mesh.castShadow = role !== "solid" || node.game?.kind !== "ground";
    mesh.receiveShadow = true;
    return mesh;
  }

  // --- Input -----------------------------------------------------------------
  const keys = new Set<string>();
  let jumpPressed = false;
  let mouseShoot = false;
  let yaw = 0;
  let pitch = 0;
  let snapCamera = true;
  let menu: MenuState = "start";
  let menuTimer = 0;
  let muted = false;

  const onKeyDown = (event: KeyboardEvent) => {
    const key = event.key.toLowerCase();
    // Keep the editor's own shortcuts (Delete, W/E/R…) from firing while you play.
    event.stopPropagation();
    if (GAME_KEYS.has(key)) event.preventDefault();
    if (event.repeat) return;
    keys.add(key);
    if (key === " " || key === "w" || key === "arrowup") jumpPressed = true;
    if (key === "m") muted = !muted;
    if ((key === "escape" || key === "p") && menu === null && session.status === "playing") showMenu("pause");
    else if ((key === "escape" || key === "p") && menu === "pause") resume();
  };
  const onKeyUp = (event: KeyboardEvent) => {
    event.stopPropagation();
    keys.delete(event.key.toLowerCase());
  };
  const onMouseMove = (event: MouseEvent) => {
    if (document.pointerLockElement !== renderer.domElement) return;
    yaw -= event.movementX * 0.0025;
    pitch = Math.max(-1.2, Math.min(1.2, pitch - event.movementY * 0.0025));
  };
  const onMouseDown = (event: MouseEvent) => {
    if (menu !== null || controller.camera !== "first-person") return;
    if (document.pointerLockElement !== renderer.domElement) {
      renderer.domElement.requestPointerLock?.();
      return;
    }
    if (event.button === 0) mouseShoot = true;
  };
  const onMouseUp = () => { mouseShoot = false; };
  const onPointerLockChange = () => {
    if (controller.camera === "first-person" && document.pointerLockElement !== renderer.domElement && menu === null && session.status === "playing") showMenu("pause");
  };
  const onBlur = () => {
    keys.clear();
    if (menu === null && session.status === "playing") showMenu("pause");
  };
  window.addEventListener("keydown", onKeyDown, true);
  window.addEventListener("keyup", onKeyUp, true);
  window.addEventListener("blur", onBlur);
  document.addEventListener("mousemove", onMouseMove);
  document.addEventListener("pointerlockchange", onPointerLockChange);
  renderer.domElement.addEventListener("mousedown", onMouseDown);
  window.addEventListener("mouseup", onMouseUp);
  $(".bp-pause-button").addEventListener("click", () => menu === null ? showMenu("pause") : undefined);

  const down = (...names: string[]) => names.some((name) => keys.has(name));

  function readInput(dt: number): GameInput {
    const side = controller.camera === "side";
    const top = controller.camera === "top";
    const fps = controller.camera === "first-person";
    const moveX = (down("d") || (side && down("arrowright")) ? 1 : 0) - (down("a") || (side && down("arrowleft")) ? 1 : 0);
    const moveY = side ? 0 : (down("w") || (fps && down("arrowup")) ? 1 : 0) - (down("s") || (fps && down("arrowdown")) ? 1 : 0);
    if (fps) yaw += ((down("arrowleft") ? 1 : 0) - (down("arrowright") ? 1 : 0)) * 2.4 * dt;
    let aim: { x: number; z: number } | null = null;
    if (top) {
      const ax = (down("arrowright") ? 1 : 0) - (down("arrowleft") ? 1 : 0);
      const az = (down("arrowdown") ? 1 : 0) - (down("arrowup") ? 1 : 0);
      if (ax || az) {
        const length = Math.hypot(ax, az);
        aim = { x: ax / length, z: az / length };
      }
    }
    const input: GameInput = {
      moveX,
      moveY,
      jump: side && jumpPressed,
      jumpHeld: side && down(" ", "w", "arrowup"),
      shoot: !side && (down(" ") || mouseShoot),
      aim,
      yaw,
    };
    jumpPressed = false;
    return input;
  }

  // --- Sound (tiny beeps, no files needed) ----------------------------------
  let audio: AudioContext | null = null;
  function beep(frequency: number, duration: number, type: OscillatorType = "square", volume = 0.05, slideTo?: number) {
    if (muted) return;
    try {
      audio ??= new AudioContext();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.type = type;
      oscillator.frequency.setValueAtTime(frequency, audio.currentTime);
      if (slideTo) oscillator.frequency.exponentialRampToValueAtTime(slideTo, audio.currentTime + duration);
      gain.gain.setValueAtTime(volume, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + duration);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + duration);
    } catch {
      // Sound is a nice extra; never let it break the game.
    }
  }

  function handleEvents(events: GameEvent[]) {
    for (const event of events) {
      switch (event.type) {
        case "coin": beep(988, 0.08, "square", 0.04, 1318); break;
        case "key": beep(660, 0.25, "triangle", 0.07, 1320); toast(`Got the ${blueprint.names.key.toLowerCase()}!`); break;
        case "health": beep(523, 0.2, "sine", 0.08, 1046); toast("+1 health"); break;
        case "hurt": beep(180, 0.25, "sawtooth", 0.06, 80); flash("hurt"); break;
        case "stomp": beep(300, 0.12, "square", 0.05, 600); break;
        case "hit": beep(240, 0.06, "square", 0.03); flashEnemy(event.id); break;
        case "enemy-down": beep(140, 0.18, "square", 0.05, 60); break;
        case "boss-down": beep(110, 0.7, "sawtooth", 0.08, 40); toast(event.message ?? "Boss defeated!"); break;
        case "shoot": beep(880, 0.05, "square", 0.02, 440); break;
        case "fell": beep(400, 0.4, "triangle", 0.06, 90); toast(event.message ?? "Ouch!"); flash("hurt"); break;
        case "locked": beep(150, 0.12, "square", 0.04); toast(event.message ?? "Locked"); break;
        case "unlocked": beep(784, 0.3, "triangle", 0.06, 1568); toast(event.message ?? "The exit is open!"); break;
        case "level-complete": beep(523, 0.15, "square", 0.06, 1046); break;
        case "won": beep(659, 0.6, "triangle", 0.08, 1318); break;
        case "lost": beep(220, 0.6, "sawtooth", 0.07, 55); break;
      }
    }
  }

  const hurtFlash = new Map<string, number>();
  function flashEnemy(id: string | undefined) {
    if (id) hurtFlash.set(id, 0.12);
  }
  function flash(kind: "hurt") {
    root.classList.remove(`bp-flash-${kind}`);
    void root.offsetWidth;
    root.classList.add(`bp-flash-${kind}`);
  }
  function toast(message: string) {
    const element = document.createElement("div");
    element.className = "bp-toast";
    element.textContent = message;
    $(".bp-toasts").appendChild(element);
    setTimeout(() => element.remove(), 2200);
  }

  // --- Menus -----------------------------------------------------------------
  function showMenu(next: MenuState) {
    menu = next;
    const panel = $<HTMLDivElement>(".bp-menu");
    if (next === null) {
      panel.hidden = true;
      return;
    }
    if (document.pointerLockElement) document.exitPointerLock?.();
    keys.clear();
    panel.hidden = false;
    const button = (action: string, label: string, primary = false) => `<button data-action="${action}" class="${primary ? "primary" : ""}">${label}</button>`;
    let html = "";
    if (next === "start") {
      html = `<div class="bp-kicker">B.O.O.M. GAME BUILDER · SEED ${blueprint.seed}</div>
        <h1>${escapeHtml(blueprint.title)}</h1>
        <p class="bp-sub">${escapeHtml(blueprint.summary[0])}</p>
        <div class="bp-columns">
          <div><h3>Controls</h3><ul>${controller.controls.map((line) => `<li>${escapeHtml(line)}</li>`).join("")}<li>M to mute</li></ul></div>
          <div><h3>How to win</h3><ul>${blueprint.rules.win.map((rule) => `<li><b>${escapeHtml(rule.name)}</b> — ${escapeHtml(rule.description)}</li>`).join("")}</ul>
          <h3>Watch out</h3><ul>${blueprint.rules.lose.map((rule) => `<li><b>${escapeHtml(rule.name)}</b> — ${escapeHtml(rule.description)}</li>`).join("")}</ul></div>
        </div>
        <div class="bp-buttons">${button("start", session.levelIndex > 0 ? `▶ Start at level ${session.levelIndex + 1}` : "▶ Start game", true)}${button("quit", "Back to editor")}</div>`;
    } else if (next === "pause") {
      html = `<h1>Paused</h1><p class="bp-sub">${escapeHtml(session.level.name)}</p>
        <div class="bp-buttons">${button("resume", "▶ Resume", true)}${button("retry", "↺ Restart level")}${button("quit", "Back to editor")}</div>`;
    } else if (next === "level-complete") {
      const nextLevel = blueprint.levels[session.levelIndex + 1];
      html = `<div class="bp-kicker">+100 BONUS</div><h1>Level complete!</h1>
        <p class="bp-sub">${nextLevel ? `Next up: ${escapeHtml(nextLevel.name)}` : "That was the last level…"}</p>`;
    } else if (next === "win") {
      html = `<div class="bp-kicker">${escapeHtml(blueprint.title.toUpperCase())}</div><h1>You win! 🏆</h1>
        <p class="bp-sub">Final score: <b>${session.score}</b></p>
        <div class="bp-buttons">${button("restart", "↺ Play again", true)}${button("quit", "Back to editor")}</div>`;
    } else if (next === "game-over") {
      html = `<h1>Game over</h1><p class="bp-sub">${escapeHtml(session.lostReason)} Score: <b>${session.score}</b></p>
        <div class="bp-buttons">${button("retry", "↺ Retry level", true)}${button("restart", "Restart game")}${button("quit", "Back to editor")}</div>`;
    }
    panel.innerHTML = `<div class="bp-panel bp-panel-${next}">${html}</div>`;
    panel.querySelectorAll<HTMLButtonElement>("[data-action]").forEach((element) => element.addEventListener("click", () => {
      const action = element.dataset.action;
      if (action === "start") start();
      if (action === "resume") resume();
      if (action === "retry") { retryLevel(session); buildWorld(); resume(); }
      if (action === "restart") { restartGame(session); buildWorld(); resume(); }
      if (action === "quit") close();
    }));
    panel.querySelector<HTMLButtonElement>("button.primary")?.focus();
  }

  function start() {
    beep(523, 0.12, "triangle", 0.05, 784);
    resume();
  }

  function resume() {
    showMenu(null);
    if (controller.camera === "first-person") renderer.domElement.requestPointerLock?.();
  }

  // --- HUD -------------------------------------------------------------------
  const formatTime = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, "0")}`;
  function updateHud() {
    const progress = levelProgress(session);
    $(".bp-hearts").innerHTML = Array.from({ length: session.maxHealth }, (_, i) => `<span class="${i < session.health ? "full" : ""}">♥</span>`).join("");
    $(".bp-score").textContent = String(session.score);
    $(".bp-coins").textContent = progress.coins;
    $(".bp-keys").textContent = progress.keys;
    const timer = progress.surviveLeft ?? progress.timeLeft;
    $(".bp-timer-label").textContent = progress.surviveLeft !== null ? "SURVIVE" : "TIME LEFT";
    $(".bp-timer").textContent = timer === null ? "--" : formatTime(Math.ceil(timer));
    $(".bp-timer").classList.toggle("warning", progress.timeLeft !== null && progress.timeLeft < 10);
    $(".bp-level").textContent = `Level ${session.levelIndex + 1}/${blueprint.levels.length} · ${blueprint.levels[session.levelIndex].layoutName}`;
    $(".bp-objective").textContent = progress.objective;
    // Arrow pointing to the next thing to do (key, boss, exit…).
    const target = objectiveTarget(session);
    const compass = $(".bp-compass");
    compass.hidden = !target;
    if (target) {
      const p = session.level.player.pos;
      const dx = target.pos.x - p.x;
      const dz = target.pos.z - p.z;
      const dy = target.pos.y - p.y;
      let angle: number;
      if (controller.camera === "side") angle = Math.atan2(-dy, dx);
      else if (controller.camera === "top") angle = Math.atan2(dz, dx);
      else {
        // Relative to where the player is looking: straight ahead points up the screen.
        const forwardX = -Math.sin(yaw);
        const forwardZ = -Math.cos(yaw);
        const ahead = dx * forwardX + dz * forwardZ;
        const right = dx * Math.cos(yaw) - dz * Math.sin(yaw);
        angle = Math.atan2(-ahead, right);
      }
      $<HTMLElement>(".bp-compass i").style.transform = `rotate(${angle}rad)`;
      $(".bp-compass span").textContent = `${target.label} · ${Math.round(Math.hypot(dx, dy, dz))}m`;
    }
    const boss = progress.bosses[0];
    const bossBar = $(".bp-boss");
    bossBar.hidden = !widgets.has("boss-bar") || !boss || !bossNearby();
    if (boss) {
      $(".bp-boss-name").textContent = boss.name;
      $<HTMLElement>(".bp-boss-track i").style.width = `${(100 * boss.health) / boss.maxHealth}%`;
    }
  }
  function updateClickHint() {
    const locked = document.pointerLockElement === renderer.domElement;
    $(".bp-click-hint").hidden = !(controller.camera === "first-person" && menu === null && !locked);
  }
  function bossNearby() {
    const p = session.level.player.pos;
    return session.level.enemies.some((enemy) => enemy.kind === "boss" && enemy.alive && Math.hypot(enemy.pos.x - p.x, enemy.pos.z - p.z) < 22);
  }

  // --- Drawing ---------------------------------------------------------------
  const cameraTarget = new THREE.Vector3();
  function syncWorld(dt: number, time: number) {
    const level = session.level;
    const p = level.player;
    if (playerMesh) {
      playerMesh.position.set(p.pos.x, p.pos.y, p.pos.z);
      playerMesh.visible = controller.camera !== "first-person" && (p.invulnerable <= 0 || Math.floor(time * 12) % 2 === 0);
      if (controller.camera === "top") playerMesh.rotation.y = Math.atan2(p.facing.x, p.facing.z);
    }
    for (const enemy of level.enemies) {
      const mesh = meshes.get(enemy.id);
      if (!mesh) continue;
      if (!enemy.alive) {
        mesh.scale.multiplyScalar(Math.max(0, 1 - dt * 8));
        if (mesh.scale.x < 0.02) mesh.visible = false;
        continue;
      }
      mesh.position.set(enemy.pos.x, enemy.pos.y, enemy.pos.z);
      const flashLeft = (hurtFlash.get(enemy.id) ?? 0) - dt;
      hurtFlash.set(enemy.id, flashLeft);
      const material = mesh.material as THREE.MeshStandardMaterial;
      const hurting = flashLeft > 0 || enemy.hurtTimer > 0.05;
      material.emissive.set(hurting ? "#ffffff" : "#000000");
      material.emissiveIntensity = hurting ? 0.9 : 0;
      if (enemy.kind === "walker") mesh.rotation.y = enemy.dir > 0 ? 0 : Math.PI;
      if (enemy.kind === "boss") mesh.rotation.y += dt * (1 + (1 - enemy.health / enemy.maxHealth) * 3);
    }
    for (const pickup of level.pickups) {
      const mesh = meshes.get(pickup.id);
      if (!mesh) continue;
      mesh.visible = !pickup.collected;
      mesh.rotation.y += dt * 2.5;
      mesh.position.y = pickup.pos.y + Math.sin(time * 3 + pickup.pos.x) * 0.08;
    }
    if (level.exit) {
      const mesh = meshes.get(level.exit.id);
      if (mesh) {
        const material = mesh.material as THREE.MeshStandardMaterial;
        material.emissive.set(level.exitOpen ? "#36d399" : "#7a1020");
        material.emissiveIntensity = level.exitOpen ? 0.6 + Math.sin(time * 5) * 0.3 : 0.4;
      }
    }
    level.projectiles.forEach((shot, i) => {
      let mesh = shotMeshes[i];
      if (!mesh) {
        mesh = new THREE.Mesh(shotGeometry, playerShotMaterial);
        shotMeshes.push(mesh);
        world.add(mesh);
      }
      mesh.visible = true;
      mesh.material = shot.from === "player" ? playerShotMaterial : enemyShotMaterial;
      mesh.position.set(shot.pos.x, shot.pos.y, shot.pos.z);
      mesh.scale.setScalar(shot.radius);
    });
    for (let i = level.projectiles.length; i < shotMeshes.length; i++) shotMeshes[i].visible = false;

    // Camera.
    const follow = snapCamera ? 1 : 1 - Math.exp(-6 * dt);
    if (controller.camera === "side") {
      cameraTarget.set(p.pos.x + p.facing.x * 3, p.pos.y + 2.4, p.pos.z + 17);
      camera.position.lerp(cameraTarget, follow);
      camera.lookAt(camera.position.x, camera.position.y - 1.6, p.pos.z);
    } else if (controller.camera === "top") {
      cameraTarget.set(p.pos.x, p.pos.y + 19, p.pos.z + 9);
      camera.position.lerp(cameraTarget, follow);
      camera.lookAt(camera.position.x, p.pos.y, camera.position.z - 9);
    } else {
      camera.position.set(p.pos.x, p.pos.y + p.size.y * 0.35, p.pos.z);
      camera.rotation.set(pitch, yaw, 0);
    }
    snapCamera = false;
    sun.position.set(p.pos.x + 8, p.pos.y + 20, p.pos.z + 10);
    sun.target.position.set(p.pos.x, p.pos.y, p.pos.z);
  }

  // --- Main loop -------------------------------------------------------------
  let frame = 0;
  let last = performance.now();
  let closed = false;
  function loop(now: number) {
    if (closed) return;
    frame = requestAnimationFrame(loop);
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;

    if (menu === null && session.status === "playing") stepSession(session, readInput(dt), dt);
    handleEvents(drainEvents(session));

    if (menu === null && session.status === "level-complete") {
      showMenu("level-complete");
      menuTimer = 1.8;
    } else if (menu === "level-complete") {
      menuTimer -= dt;
      if (menuTimer <= 0) {
        advanceLevel(session);
        handleEvents(drainEvents(session));
        if (session.status === "won") showMenu("win");
        else { buildWorld(); resume(); }
      }
    } else if (menu === null && session.status === "lost") {
      showMenu("game-over");
    } else if (menu === null && session.status === "won") {
      showMenu("win");
    }

    syncWorld(dt, now / 1000);
    updateHud();
    updateClickHint();
    renderer.render(world, camera);
  }

  function resize() {
    const width = Math.max(1, root.clientWidth);
    const height = Math.max(1, root.clientHeight);
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }
  window.addEventListener("resize", resize);

  function close() {
    if (closed) return;
    closed = true;
    cancelAnimationFrame(frame);
    window.removeEventListener("keydown", onKeyDown, true);
    window.removeEventListener("keyup", onKeyUp, true);
    window.removeEventListener("blur", onBlur);
    window.removeEventListener("resize", resize);
    window.removeEventListener("mouseup", onMouseUp);
    document.removeEventListener("mousemove", onMouseMove);
    document.removeEventListener("pointerlockchange", onPointerLockChange);
    if (document.pointerLockElement) document.exitPointerLock?.();
    clearWorld();
    shotGeometry.dispose();
    playerShotMaterial.dispose();
    enemyShotMaterial.dispose();
    renderer.dispose();
    audio?.close().catch(() => undefined);
    root.remove();
    options.onClose();
  }

  buildWorld();
  resize();
  showMenu("start");
  frame = requestAnimationFrame(loop);
  return { close, session };
}

/** Lists the UI pieces a blueprint uses, for the Game Builder panel. */
export function describeWidgets(blueprint: GameBlueprint): string {
  return blueprint.ui.widgets.map((id) => UI_WIDGETS[id].name).join(", ");
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);
}
