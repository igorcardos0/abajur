// Character composition: recipe → slot colors → layered drawing → outline → (mirror). Pure and deterministic.
// Layer order (docs/design/pixel-art.md §5): hair.under → back.under → item.under → body → neck → back.over →
// head → face → hair.over → eyewear → head accessories → item.over → hands again → outline.

import {
  accessoryData,
  animationData,
  bodyData,
  hairData,
  headData,
  itemData,
  outfitData,
  paletteData,
} from './data.ts';
import {
  createImage,
  crop,
  drawRows,
  freeze,
  mirror,
  type MutableImage,
  type Rgb,
} from './image.ts';
import { rgbOf } from './palette.ts';
import { recipeFor } from './recipes.ts';
import type {
  Accessory,
  AnimEvent,
  AnimId,
  AnimTrack,
  Dir,
  DrawnDir,
  LayeredSprite,
  PixelImage,
  PoseData,
  Posture,
  Recipe,
} from './types.ts';

export interface FrameOptions {
  /** Seated or standing variant for animations that have both (think, error, paused, wave). */
  readonly posture?: Posture;
  /** prefers-reduced-motion: walk/carry use their 2-frame version, decorative animations freeze on frame 0. */
  readonly reducedMotion?: boolean;
}

export interface FrameInfo {
  readonly anim: AnimId;
  readonly dir: Dir;
  readonly drawnDir: DrawnDir;
  readonly mirrored: boolean;
  readonly posture: Posture;
  readonly pose: string;
  readonly frame: number;
  readonly frameCount: number;
  readonly fps: number;
  readonly loop: boolean;
  readonly essential: boolean;
  readonly events: readonly AnimEvent[];
}

export interface CharacterFrame extends PixelImage {
  /** Useful anchors in image pixels (already mirrored when the direction is SW/NW). */
  readonly points: {
    /** Top of the head box (badges and balloons go above it). */
    readonly headTop: number;
    readonly headCenterX: number;
  };
}

const FRAME_W = bodyData.frame.width;
const FRAME_H = bodyData.frame.height;
const [ANCHOR_X, ANCHOR_Y] = bodyData.frame.anchor;

export function drawnDirOf(dir: Dir): { drawn: DrawnDir; mirrored: boolean } {
  if (dir === 'SE' || dir === 'NE') return { drawn: dir, mirrored: false };
  return { drawn: animationData.mirror[dir], mirrored: true };
}

function trackFor(
  anim: AnimId,
  opts: FrameOptions,
): { track: AnimTrack; posture: Posture; reduced: boolean } {
  const def = animationData.anims[anim];
  const posture = opts.posture && def.postures[opts.posture] ? opts.posture : def.defaultPosture;
  if (opts.reducedMotion && def.reduced) return { track: def.reduced, posture, reduced: true };
  const track = def.postures[posture];
  if (!track) throw new Error(`animation ${anim} has no ${posture} posture`);
  return { track, posture, reduced: false };
}

/** Resolves which pose a frame shows, the mirroring and the frame timing (no pixels). */
export function frameInfo(
  anim: AnimId,
  dir: Dir,
  frame: number,
  opts: FrameOptions = {},
): FrameInfo {
  const def = animationData.anims[anim];
  const { track, posture } = trackFor(anim, opts);
  const { drawn, mirrored } = drawnDirOf(dir);
  const frames = track.frames[drawn];
  const frozen = opts.reducedMotion === true && !def.essential;
  const count = frozen ? 1 : frames.length;
  const index = frozen ? 0 : ((frame % count) + count) % count;
  const pose = frames[index];
  if (pose === undefined) throw new Error(`animation ${anim} has no frames for ${drawn}`);
  return {
    anim,
    dir,
    drawnDir: drawn,
    mirrored,
    posture,
    pose,
    frame: index,
    frameCount: count,
    fps: track.fps,
    loop: def.loop,
    essential: def.essential,
    events: frozen ? [] : track.events,
  };
}

// ---------------------------------------------------------------------------------------------------------
// Slot colors

function rampStep(ramp: readonly string[] | undefined, step: number, what: string): string {
  const id = ramp?.[step];
  if (id === undefined) throw new Error(`missing ramp step ${String(step)} for ${what}`);
  return id;
}

/** Maps every slot name a drawing can use to a palette color id for this recipe. */
export function slotColors(recipe: Recipe): Readonly<Record<string, string>> {
  const skin = paletteData.ramps.skin[recipe.skin];
  const hair = paletteData.ramps.hair[recipe.hairColor];
  // Ramps are stored light, base, shade(, line).
  const area = recipe.area;
  const cloth =
    area === null
      ? { cloth: 'neutral.500', clothShade: 'neutral.600', clothLight: 'neutral.400' }
      : {
          cloth: `area.${area}.400`,
          clothShade: `area.${area}.600`,
          clothLight: `area.${area}.300`,
        };
  const lead =
    area === null
      ? { lead: 'neutral.600', leadShade: 'neutral.700' }
      : { lead: `area.${area}.600`, leadShade: `area.${area}.700` };
  const pants = outfitData.pants[recipe.pants];
  if (!pants) throw new Error(`unknown pants ${recipe.pants}`);
  const base: Record<string, string> = {
    ...outfitData.base,
    ...pants,
    skinLight: rampStep(skin, 0, 'skin'),
    skin: rampStep(skin, 1, 'skin'),
    skinShade: rampStep(skin, 2, 'skin'),
    skinLine: rampStep(skin, 3, 'skin'),
    hand: rampStep(skin, 1, 'skin'),
    blush: rampStep(skin, 0, 'skin'),
    hairLight: rampStep(hair, 0, 'hair'),
    hair: rampStep(hair, 1, 'hair'),
    hairShade: rampStep(hair, 2, 'hair'),
    ...cloth,
    ...lead,
  };
  const outfit = outfitData.outfits[recipe.outfit];
  if (!outfit) throw new Error(`unknown outfit ${recipe.outfit}`);
  const zones: Record<string, string> = { ...outfit.zones };
  if (recipe.leadPiece !== undefined) {
    const piece = outfitData.leadPieces[recipe.leadPiece];
    if (!piece) throw new Error(`unknown lead piece ${recipe.leadPiece}`);
    Object.assign(zones, piece.zones);
  }
  const out: Record<string, string> = { ...base };
  for (const [zone, target] of Object.entries(zones)) out[zone] = base[target] ?? target;
  return out;
}

function accessoriesOf(recipe: Recipe): { id: string; acc: Accessory }[] {
  const ids = [...recipe.accessories];
  if (recipe.leadPiece !== undefined) {
    const extra = outfitData.leadPieces[recipe.leadPiece]?.accessory;
    if (extra !== undefined) ids.push(extra);
  }
  return ids.map((id) => {
    const acc = accessoryData.accessories[id];
    if (!acc) throw new Error(`unknown accessory ${id}`);
    return { id, acc };
  });
}

// ---------------------------------------------------------------------------------------------------------
// Drawing

type Resolver = (ch: string) => Rgb | null;

function resolverFor(
  legend: Readonly<Record<string, string>>,
  slots: Readonly<Record<string, string>>,
): Resolver {
  const cache = new Map<string, Rgb | null>();
  return (ch) => {
    const hit = cache.get(ch);
    if (hit !== undefined) return hit;
    const ref = legend[ch];
    if (ref === undefined) throw new Error(`legend has no entry for "${ch}"`);
    const id = slots[ref] ?? ref;
    const rgb = rgbOf(id);
    cache.set(ch, rgb);
    return rgb;
  };
}

function drawLayer(
  img: MutableImage,
  sprite: LayeredSprite | undefined,
  which: 'under' | 'over',
  ox: number,
  oy: number,
  resolve: Resolver,
): void {
  const s = sprite?.[which];
  if (s) drawRows(img, s.rows, ox + s.x, oy + s.y, resolve);
}

/** 1 px outline around the silhouette (4-neighborhood), in the outline slot color. */
function outline(img: MutableImage, color: Rgb): void {
  const { width: w, height: h, data } = img;
  const alpha = (x: number, y: number) =>
    x < 0 || y < 0 || x >= w || y >= h ? 0 : (data[(y * w + x) * 4 + 3] ?? 0);
  const marks: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if (alpha(x, y) > 0) continue;
      if (
        alpha(x - 1, y) > 0 ||
        alpha(x + 1, y) > 0 ||
        alpha(x, y - 1) > 0 ||
        alpha(x, y + 1) > 0
      ) {
        marks.push(y * w + x);
      }
    }
  }
  for (const p of marks) {
    data[p * 4] = color[0];
    data[p * 4 + 1] = color[1];
    data[p * 4 + 2] = color[2];
    data[p * 4 + 3] = 255;
  }
}

function poseOf(drawn: DrawnDir, poseId: string): PoseData {
  const pose = bodyData.poses[drawn][poseId];
  if (!pose) throw new Error(`unknown pose ${drawn}/${poseId}`);
  return pose;
}

/** Composes one drawn pose (SE or NE) for a recipe, without mirroring. */
export function composePose(
  recipe: Recipe,
  drawn: DrawnDir,
  poseId: string,
  itemId?: string,
): PixelImage {
  const pose = poseOf(drawn, poseId);
  const slots = slotColors(recipe);
  const img = createImage(FRAME_W, FRAME_H, ANCHOR_X, ANCHOR_Y);
  const view = pose.view;
  const [hx, hy] = pose.head;
  const [nx, ny] = pose.neck;
  const [bx, by] = pose.back;
  const hairStyle = hairData.styles[recipe.hairStyle];
  if (!hairStyle) throw new Error(`unknown hair style ${recipe.hairStyle}`);
  const hairRes = resolverFor(hairData.legend, slots);
  const bodyRes = resolverFor(bodyData.legend, slots);
  const headRes = resolverFor(headData.legend, slots);
  const accs = accessoriesOf(recipe).map(({ id, acc }) => ({
    id,
    acc,
    res: resolverFor(acc.legend, slots),
    sprite: acc.views[view],
  }));
  const item = pose.item && itemId !== undefined ? itemData.items[itemId] : undefined;
  const itemRes = resolverFor(itemData.legend, slots);
  const drawItem = () => {
    if (item && pose.item)
      drawRows(
        img,
        item.sprite.rows,
        pose.item[0] + item.sprite.x,
        pose.item[1] + item.sprite.y,
        itemRes,
      );
  };

  drawLayer(img, hairStyle.views[view], 'under', hx, hy, hairRes);
  for (const a of accs)
    if (a.acc.layer === 'back') drawLayer(img, a.sprite, 'under', bx, by, a.res);
  if (pose.itemLayer === 'under') drawItem();
  drawRows(img, pose.rows, 0, 0, bodyRes);
  for (const a of accs) if (a.acc.layer === 'neck') drawLayer(img, a.sprite, 'over', nx, ny, a.res);
  if (view === 'back')
    for (const a of accs)
      if (a.acc.layer === 'back') drawLayer(img, a.sprite, 'over', bx, by, a.res);
  drawRows(img, headData.views[view][pose.eyes], hx, hy, headRes);
  for (const a of accs) if (a.acc.layer === 'face') drawLayer(img, a.sprite, 'over', hx, hy, a.res);
  drawLayer(img, hairStyle.views[view], 'over', hx, hy, hairRes);
  for (const a of accs)
    if (a.acc.layer === 'eyewear') drawLayer(img, a.sprite, 'over', hx, hy, a.res);
  for (const a of accs) if (a.acc.layer === 'head') drawLayer(img, a.sprite, 'over', hx, hy, a.res);
  if (view === 'front')
    for (const a of accs)
      if (a.acc.layer === 'back') drawLayer(img, a.sprite, 'over', bx, by, a.res);
  if (pose.itemLayer === 'over') {
    drawItem();
    // Hands hold the item: redraw the hand pixels on top of it.
    drawRows(img, pose.rows, 0, 0, bodyRes, (ch) => bodyData.legend[ch] === 'hand');
  }
  outline(img, rgbOf(slots.outline ?? 'neutral.950'));
  return freeze(img);
}

const cache = new Map<string, PixelImage>();

/** Drops every cached composition (tests and hot reload of the data). */
export function clearCharacterCache(): void {
  cache.clear();
}

function cachedPose(
  agentName: string,
  recipe: Recipe,
  drawn: DrawnDir,
  pose: string,
  item: string | undefined,
) {
  const key = `${agentName}\u0000${drawn}\u0000${pose}\u0000${item ?? ''}`;
  let img = cache.get(key);
  if (!img) {
    img = composePose(recipe, drawn, pose, item);
    cache.set(key, img);
  }
  return img;
}

/**
 * RGBA of one animation frame of an agent. `frame` wraps around the animation length. SW/NW are the mirror of
 * SE/NE around the anchor (the engine may instead flip the SE/NE texture with scale.x = -1: same pixels).
 */
export function composeCharacterFrame(
  agentName: string,
  anim: AnimId,
  dir: Dir,
  frame: number,
  opts: FrameOptions = {},
): CharacterFrame {
  const info = frameInfo(anim, dir, frame, opts);
  const recipe = recipeFor(agentName);
  const itemId = animationData.anims[anim].item;
  const base = cachedPose(agentName, recipe, info.drawnDir, info.pose, itemId);
  const pose = poseOf(info.drawnDir, info.pose);
  const img = info.mirrored ? mirror(base) : base;
  const headCenter = pose.head[0] + 6;
  return {
    ...img,
    points: {
      headTop: pose.head[1],
      headCenterX: info.mirrored ? FRAME_W - headCenter : headCenter,
    },
  };
}

/** 16 × 16 portrait: head and shoulders of the idle SE frame (shown at 2× or 3× in the UI). */
export function composePortrait(agentName: string): PixelImage {
  const frame = composeCharacterFrame(agentName, 'idle', 'SE', 0);
  const pose = poseOf('SE', 'stand');
  const x0 = pose.head[0] + 6 - 8;
  const y0 = pose.head[1] - 2;
  return crop(frame, x0, y0, 16, 16);
}

/** Every distinct (drawn direction, pose) pair used by the 13 animations, reduced versions included. */
export function usedPoses(): { drawn: DrawnDir; pose: string; item?: string }[] {
  const seen = new Set<string>();
  const out: { drawn: DrawnDir; pose: string; item?: string }[] = [];
  for (const [, def] of Object.entries(animationData.anims)) {
    const tracks = [...Object.values(def.postures), ...(def.reduced ? [def.reduced] : [])];
    for (const track of tracks) {
      for (const drawn of ['SE', 'NE'] as const) {
        for (const pose of track.frames[drawn]) {
          const key = `${drawn}/${pose}/${def.item ?? ''}`;
          if (seen.has(key)) continue;
          seen.add(key);
          out.push(def.item === undefined ? { drawn, pose } : { drawn, pose, item: def.item });
        }
      }
    }
  }
  return out;
}

/** Composes every unique frame of an agent once (what the engine caches in its atlas). */
export function composeAllFrames(agentName: string): PixelImage[] {
  const recipe = recipeFor(agentName);
  return usedPoses().map(({ drawn, pose, item }) => composePose(recipe, drawn, pose, item));
}
