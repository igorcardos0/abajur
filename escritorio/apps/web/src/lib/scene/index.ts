// SEAM: owner sub B. See ./types.ts and apps/web/SEAMS.md.
// The view-model comes from the `office-state` reducer of @escritorio/core (hierarchy order, status, balloon phase,
// presence) plus the balloon dictionary; the engine `SceneState` is mapped in ./scene-state.ts.
export type * from './types';
export { useSceneController } from './use-scene-controller';
export { createSceneStore, REPLAY_SPEEDS, type SceneStore, type SceneStoreOptions } from './store';
export {
  toScene,
  toSceneState,
  sceneFromAgents,
  rosterFromAgents,
  type SceneBuild,
} from './scene-state';
