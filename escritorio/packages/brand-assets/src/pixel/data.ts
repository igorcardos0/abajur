// Typed access to the pixel-art data files (JSON imported as modules: no file system, works in any bundler).
// The shapes are validated by pixel/schema.json (scripts/validate-pixel.ts and src/pixel/schema.test.ts).

import accessoriesJson from '../../pixel/characters/accessories.json' with { type: 'json' };
import animationsJson from '../../pixel/characters/animations.json' with { type: 'json' };
import bodyJson from '../../pixel/characters/body.json' with { type: 'json' };
import hairJson from '../../pixel/characters/hair.json' with { type: 'json' };
import headsJson from '../../pixel/characters/heads.json' with { type: 'json' };
import itemsJson from '../../pixel/characters/items.json' with { type: 'json' };
import outfitsJson from '../../pixel/characters/outfits.json' with { type: 'json' };
import recipesJson from '../../pixel/characters/recipes.json' with { type: 'json' };
import fontJson from '../../pixel/font/escritorio-pixel.json' with { type: 'json' };
import layoutJson from '../../pixel/layout/office-default.json' with { type: 'json' };
import lightingJson from '../../pixel/lighting.json' with { type: 'json' };
import decorJson from '../../pixel/objects/decor.json' with { type: 'json' };
import furnitureJson from '../../pixel/objects/furniture.json' with { type: 'json' };
import structureJson from '../../pixel/objects/structure.json' with { type: 'json' };
import paletteJson from '../../pixel/palette.json' with { type: 'json' };
import balloonsJson from '../../pixel/ui/balloons.json' with { type: 'json' };
import buildingJson from '../../pixel/ui/building.json' with { type: 'json' };
import sceneUiJson from '../../pixel/ui/scene-ui.json' with { type: 'json' };
import statusIconsJson from '../../pixel/ui/status-icons.json' with { type: 'json' };
import type {
  AccessoryFile,
  AnimationFile,
  BodyFile,
  HairFile,
  HeadFile,
  ItemFile,
  LayoutFile,
  LightingFile,
  ObjectFile,
  OutfitFile,
  PaletteFile,
  RecipeFile,
} from './types.ts';
import type {
  BalloonFile,
  BuildingFile,
  FontFile,
  SceneUiFile,
  StatusIconFile,
} from './ui-types.ts';

export const paletteData = paletteJson as unknown as PaletteFile;
export const bodyData = bodyJson as unknown as BodyFile;
export const headData = headsJson as unknown as HeadFile;
export const hairData = hairJson as unknown as HairFile;
export const accessoryData = accessoriesJson as unknown as AccessoryFile;
export const outfitData = outfitsJson as unknown as OutfitFile;
export const itemData = itemsJson as unknown as ItemFile;
export const animationData = animationsJson as unknown as AnimationFile;
export const recipeData = recipesJson as unknown as RecipeFile;
export const objectFiles: Readonly<Record<string, ObjectFile>> = {
  structure: structureJson as unknown as ObjectFile,
  furniture: furnitureJson as unknown as ObjectFile,
  decor: decorJson as unknown as ObjectFile,
};
export const layoutData = layoutJson as unknown as LayoutFile;
export const lightingData = lightingJson as unknown as LightingFile;
export const fontData = fontJson as unknown as FontFile;
export const balloonData = balloonsJson as unknown as BalloonFile;
export const statusIconData = statusIconsJson as unknown as StatusIconFile;
export const sceneUiData = sceneUiJson as unknown as SceneUiFile;
export const buildingData = buildingJson as unknown as BuildingFile;
