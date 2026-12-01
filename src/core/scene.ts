export type NodeType = "scene" | "cube" | "sphere" | "directional-light" | "camera";

export interface Vector3Like {
  x: number;
  y: number;
  z: number;
}

/** What a node does when a generated game is played. */
export type GameRole = "player" | "solid" | "enemy" | "pickup" | "exit";

export interface GameTag {
  role: GameRole;
  /** walker | shooter | boss | coin | health | key | ground | platform | wall | pillar | exit | player */
  kind: string;
  health?: number;
  speed?: number;
  damage?: number;
  score?: number;
  heal?: number;
  /** Patrol limits are measured from the node's own position, so moving it in the editor keeps them working. */
  patrolAxis?: "x" | "z";
  patrolMin?: number;
  patrolMax?: number;
  fireInterval?: number;
  projectileSpeed?: number;
  range?: number;
}

export interface SceneNode {
  id: string;
  name: string;
  type: NodeType;
  parentId: string | null;
  children: string[];
  visible: boolean;
  color: string;
  transform: {
    position: Vector3Like;
    rotation: Vector3Like;
    scale: Vector3Like;
  };
  /** Optional Game Builder role. Older scene files simply don't have it. */
  game?: GameTag;
}

export interface BoomScene {
  version: 1;
  rootId: string;
  nodes: Record<string, SceneNode>;
  metadata: {
    name: string;
    engine: "B.O.O.M. Engine";
  };
}

let idCounter = 0;

export function createNode(type: NodeType, name?: string): SceneNode {
  const id = `node-${Date.now().toString(36)}-${(++idCounter).toString(36)}`;

  return {
    id,
    name: name ?? titleForType(type),
    type,
    parentId: null,
    children: [],
    visible: true,
    color: defaultColorForType(type),
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
  };
}

export function createDefaultScene(): BoomScene {
  const root: SceneNode = {
    id: "root",
    name: "Main Scene",
    type: "scene",
    parentId: null,
    children: [],
    visible: true,
    color: "#1f2937",
    transform: {
      position: { x: 0, y: 0, z: 0 },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
    },
  };

  const camera = createNode("camera", "Editor Camera");
  camera.transform.position = { x: 8, y: 6, z: 10 };

  const light = createNode("directional-light", "Key Light");
  light.transform.position = { x: 4, y: 8, z: 4 };

  const starterCube = createNode("cube", "Starter Cube");
  starterCube.transform.position = { x: 0, y: 0.8, z: 0 };
  starterCube.parentId = root.id;

  const nodes: Record<string, SceneNode> = {
    root,
    [camera.id]: camera,
    [light.id]: light,
    [starterCube.id]: starterCube,
  };

  camera.parentId = root.id;
  light.parentId = root.id;
  root.children.push(camera.id, light.id, starterCube.id);

  return {
    version: 1,
    rootId: root.id,
    nodes,
    metadata: {
      name: "B.O.O.M. Starter Scene",
      engine: "B.O.O.M. Engine",
    },
  };
}

/** A scene with only the root node, used as the blank canvas for generated game levels. */
export function createEmptyScene(name: string): BoomScene {
  return {
    version: 1,
    rootId: "root",
    nodes: {
      root: {
        id: "root",
        name,
        type: "scene",
        parentId: null,
        children: [],
        visible: true,
        color: "#1f2937",
        transform: {
          position: { x: 0, y: 0, z: 0 },
          rotation: { x: 0, y: 0, z: 0 },
          scale: { x: 1, y: 1, z: 1 },
        },
      },
    },
    metadata: { name, engine: "B.O.O.M. Engine" },
  };
}

export function serializeScene(scene: BoomScene): string {
  return JSON.stringify(scene, null, 2);
}

export function deserializeScene(json: string): BoomScene {
  const parsed: unknown = JSON.parse(json);

  if (!isBoomScene(parsed)) {
    throw new Error("Invalid B.O.O.M. scene file.");
  }

  return parsed;
}

function isBoomScene(value: unknown): value is BoomScene {
  if (!value || typeof value !== "object") return false;

  const candidate = value as Partial<BoomScene>;
  return (
    candidate.version === 1 &&
    typeof candidate.rootId === "string" &&
    typeof candidate.nodes === "object" &&
    candidate.nodes !== null
  );
}

function titleForType(type: NodeType): string {
  switch (type) {
    case "cube":
      return "Cube";
    case "sphere":
      return "Sphere";
    case "directional-light":
      return "Directional Light";
    case "camera":
      return "Camera";
    case "scene":
      return "Scene";
  }
}

function defaultColorForType(type: NodeType): string {
  switch (type) {
    case "cube":
      return "#ef3340";
    case "sphere":
      return "#4f8cff";
    case "directional-light":
      return "#fff3bf";
    case "camera":
      return "#b8c5ff";
    case "scene":
      return "#1f2937";
  }
}
