# B.O.O.M. Engine 1.0

**Build Once. Open More.**

B.O.O.M. Engine is a browser-based 3D creation prototype that now brings **Game Studio, Movie Mode, Chat Studio, and an expandable Add-on system** into one workspace.

## B.O.O.M. Hub

The engine opens with a central Hub for:
- Chat Studio
- Game Studio
- Movie Mode
- Add-on Manager
- Recent projects

## Movie Mode

Movie Mode provides an editable cinematic workflow:
- Storyboard and scenes
- Shot-based timeline
- Cinematic shot creation
- Camera and director metadata
- AI Director prompt workflow
- Movie-specific add-ons
- Movie project JSON export
- Shared project concept with Game Studio

The current prototype focuses on real editable cinematic data and preview UI. Full one-click MP4 rendering requires a dedicated video-rendering pipeline and is intentionally not faked.

## Add-ons

B.O.O.M. has an expandable add-on architecture. Built-in expansion points include:
- Cinematic Cameras+
- Director AI+
- Actor & Animation+
- Cinematic Lighting+
- Audio Studio+
- World Builder+
- Performance Pack
- VR Creator+
- Render Studio+

Add-ons expose explicit permissions and can be enabled or disabled independently.

## Game Studio

The original editor remains available with:
- Three.js 3D viewport
- Scene hierarchy
- Inspector
- Transform gizmos
- Object creation and editing
- Local AI Builder
- Play mode
- WebXR entry point
- Scene save/load

## Game Builder

Type a plain request — in the 🎮 Game Builder panel or straight into the AI Builder bar — and B.O.O.M. builds a playable game from ready-made templates. **No AI model, no internet and no API key.**

```text
make a platformer with 3 levels, coins and a boss
```

How it works:

1. **Template library** (`src/gamebuilder/templates.ts`, `layouts.ts`) — player controllers (platformer, top-down, first-person), 9 level layouts, enemies (walker, shooter, boss), pickups (coins, health, keys), win/lose rules, UI widgets, menus and colour themes.
2. **Request parser** (`parser.ts`) — finds the game type, number of levels, enemies, items, goals, difficulty, theme, timers and seed using keyword lists and simple rules. Words it doesn't know are listed, with a suggestion of what to type.
3. **Combiner** (`combiner.ts`) — picks templates, spreads enemies and pickups across levels (later levels get more), and writes everything out as normal AI Builder commands such as `add a green cube called "Ground 1" at 0 -1.5 0`.
4. **Seeds** (`rng.ts`) — every build gets a seed. The same seed rebuilds the same game (`… seed 1234`); 🔀 New variation rolls a new one.
5. **Playability check** (`validate.ts`) — makes sure the exit, keys, coins and boss can be reached; a level that fails is rebuilt.
6. **Runtime and player** (`runtime.ts`, `player.ts`) — the physics, enemies, pickups, rules, HUD and menus that make it playable.

Each level opens in the editor like any other scene. Move, delete or add objects (anything you add yourself becomes a solid block), then press ▶ Play to play from that level.

Things to try:

- `make a platformer with 3 levels, coins and a boss`
- `top-down game with 2 levels, zombies, health and keys`
- `first-person shooter with 4 levels, turrets, walkers and a boss on the last level`
- `easy platformer with 5 levels and lots of coins in a candy world`
- `hard top-down game with 3 levels, shooters, keys and a 90 second time limit`

## Development

```bash
npm install
npm test
npm run build
npm run dev
```

## Architecture

```text
src/
├── addons/
│   ├── addons.ts
│   └── addons.test.ts
├── core/
│   ├── scene.ts
│   ├── commands.ts
│   └── commands.test.ts
├── gamebuilder/
│   ├── templates.ts   # controllers, enemies, pickups, rules, UI, themes
│   ├── layouts.ts     # level layouts
│   ├── parser.ts      # plain words → game request
│   ├── combiner.ts    # request → level plans → AI Builder commands
│   ├── validate.ts    # can every level be finished?
│   ├── rng.ts         # seeds
│   ├── runtime.ts     # game rules and physics
│   ├── player.ts      # play screen, HUD and menus
│   ├── panel.ts       # Game Builder panel in the editor
│   └── index.ts       # words → playable level scenes
├── movie/
│   ├── movie.ts
│   └── movie.test.ts
├── studio.ts
├── main.ts
└── styles.css
```

The movie and add-on data layers are deliberately separated from the existing editor so future releases can expand them without replacing the working Game Studio.

## Roadmap

Future B.O.O.M. releases can expand the Movie Mode timeline, actor animation, cinematic cameras, audio, VFX, project packaging, plugin/add-on distribution, AI providers, VR filmmaking, and native/high-quality video rendering.
