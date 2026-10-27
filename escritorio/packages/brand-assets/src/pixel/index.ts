// @escritorio/brand-assets/pixel — reference compositor of the pixel-art kit (pure TypeScript, deterministic,
// no DOM, no Node APIs, no runtime dependencies). The office engine calls these functions and turns the RGBA
// results into PixiJS textures (cached in an atlas). Contract: docs/design/pixel-art.md.

export * from './types.ts';
export type * from './ui-types.ts';
export {
  accessoryData,
  animationData,
  balloonData,
  bodyData,
  buildingData,
  fontData,
  hairData,
  layoutData,
  lightingData,
  objectFiles,
  outfitData,
  paletteData,
  recipeData,
  sceneUiData,
  statusIconData,
} from './data.ts';
export { hasColor, hexOf, paletteIndex, paletteSize, rgbOf } from './palette.ts';
export { crop, hashImage, mirror, opaqueBounds } from './image.ts';
export {
  depthKey,
  isoToScreen,
  screenToIso,
  screenToTile,
  snap,
  TILE_HEIGHT,
  TILE_WIDTH,
} from './iso.ts';
export {
  badgeLabelFor,
  fnv1a32,
  isTeamAgent,
  recipeFor,
  TEAM_AGENTS,
  visitorRecipe,
} from './recipes.ts';
export {
  clearCharacterCache,
  composeAllFrames,
  composeCharacterFrame,
  composePortrait,
  composePose,
  drawnDirOf,
  frameInfo,
  slotColors,
  usedPoses,
  type CharacterFrame,
  type FrameInfo,
  type FrameOptions,
} from './character.ts';
export {
  composeObject,
  objectDef,
  objectIds,
  objectParts,
  objectState,
  type ObjectOptions,
} from './objects.ts';
export {
  bandById,
  lightAt,
  lightingAt,
  windowSlots,
  type LightingMode,
  type LightingState,
} from './lighting.ts';
export {
  coveredCharacters,
  FALLBACK,
  glyphRows,
  isUnsafeCodePoint,
  measurePixelText,
  PIXEL_FONT_FAMILY,
  PIXEL_FONT_METRICS,
  pixelGlyphs,
  renderPixelText,
  type TextMetrics,
  type TextOptions,
} from './text.ts';
export {
  composeBadge,
  composeBalloon,
  composeBuilding,
  composeBuildingWindow,
  composeSelectionRing,
  composeStatusIcon,
  composeZzz,
  NEEDS_YOU_PULSE,
  type BalloonOptions,
  type BuildingOptions,
} from './ui.ts';
export {
  composeScene,
  type SceneActor,
  type SceneImage,
  type SceneOptions,
  type SceneOverlay,
} from './scene.ts';
