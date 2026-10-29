// Types of the pixel-art kit (data files in packages/brand-assets/pixel/** and the reference compositor).
// The ids below are the shared contract with design-ux-ui and the office engine (docs/design/pixel-art.md).

export const AREA_IDS = [
  'techlead',
  'frontend',
  'backend',
  'dados',
  'infra',
  'design',
  'qa',
  'seguranca',
  'mobile',
  'video',
  'social',
] as const;
export type AreaId = (typeof AREA_IDS)[number];

export const STATUS_IDS = [
  'working',
  'thinking',
  'idle',
  'paused',
  'stopped',
  'error',
  'delivered',
  'needs-you',
] as const;
export type StatusId = (typeof STATUS_IDS)[number];

export const ANIM_IDS = [
  'idle',
  'walk',
  'sit',
  'type',
  'read',
  'think',
  'carry',
  'handover',
  'celebrate',
  'error',
  'sleep',
  'paused',
  'wave',
] as const;
export type AnimId = (typeof ANIM_IDS)[number];

export const DIRS = ['NE', 'NW', 'SE', 'SW'] as const;
export type Dir = (typeof DIRS)[number];
/** Directions that are drawn; the other two are horizontal mirrors (SW = mirror of SE, NW = mirror of NE). */
export const DRAWN_DIRS = ['SE', 'NE'] as const;
export type DrawnDir = (typeof DRAWN_DIRS)[number];

export const POSTURES = ['standing', 'seated'] as const;
export type Posture = (typeof POSTURES)[number];

export const ROLES = ['techlead', 'lead', 'sub', 'visitor'] as const;
export type Role = (typeof ROLES)[number];

export const BALLOON_KINDS = ['speech', 'thought', 'status'] as const;
export type BalloonKind = (typeof BALLOON_KINDS)[number];

export const WINDOW_STATES = ['off', 'active', 'needs-you', 'ended'] as const;
export type BuildingWindowState = (typeof WINDOW_STATES)[number];

/** Limits fixed by the shared contract. */
export const LIMITS = {
  balloonMaxChars: 28,
  badgeMaxChars: 10,
  portraitSize: 16,
  minZoom: 1,
  maxZoom: 4,
  defaultZoom: 2,
} as const;

// ---------------------------------------------------------------------------------------------------------
// Raster output

/** RGBA image (non-premultiplied, row-major, 4 bytes per pixel). `anchor` is in image pixels. */
export interface PixelImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
  readonly anchor: { readonly x: number; readonly y: number };
}

// ---------------------------------------------------------------------------------------------------------
// Data files (shape of the JSON; validated by pixel/schema.json)

/** A grid sprite: one character per pixel, "." is transparent; characters resolve through a legend. */
export interface SpriteData {
  /** Position of the sprite's top-left pixel relative to its owner's origin (anchor). */
  readonly x: number;
  readonly y: number;
  readonly rows: readonly string[];
}

export interface PaletteColor {
  readonly id: string;
  readonly hex: string;
  readonly group: 'brand' | 'skin' | 'hair' | 'foliage';
  /** Token path in palette/palette.json (brand colors). */
  readonly token?: string;
  /** OKLCH components [L, C, H] (exception ramps). */
  readonly oklch?: readonly [number, number, number];
}

export interface PaletteFile {
  readonly version: number;
  readonly colors: readonly PaletteColor[];
  readonly ramps: {
    readonly skin: Readonly<Record<string, readonly string[]>>;
    readonly hair: Readonly<Record<string, readonly string[]>>;
    readonly foliage: Readonly<Record<string, readonly string[]>>;
  };
}

export interface FrameAnchors {
  /** Top-left of the head box (12 × 12). */
  readonly head: readonly [number, number];
  /** Head drawing: front (SE), back (NE). */
  readonly view: 'front' | 'back';
  readonly eyes: 'open' | 'closed';
  /** Neck point (tie, bow tie, scarf). */
  readonly neck: readonly [number, number];
  /** Held item position (top-left of the item sprite), and whether it is drawn over the body. */
  readonly item?: readonly [number, number];
  readonly itemLayer?: 'over' | 'under';
  /** Back point (backpack, coat collar). */
  readonly back: readonly [number, number];
}

export interface PoseData extends FrameAnchors {
  readonly rows: readonly string[];
}

export interface BodyFile {
  readonly version: number;
  readonly frame: {
    readonly width: number;
    readonly height: number;
    readonly anchor: readonly [number, number];
  };
  readonly legend: Readonly<Record<string, string>>;
  readonly poses: Readonly<Record<DrawnDir, Readonly<Record<string, PoseData>>>>;
}

export interface HeadFile {
  readonly version: number;
  readonly box: readonly [number, number];
  readonly legend: Readonly<Record<string, string>>;
  readonly views: {
    readonly front: { readonly open: readonly string[]; readonly closed: readonly string[] };
    readonly back: { readonly open: readonly string[]; readonly closed: readonly string[] };
  };
}

export interface LayeredSprite {
  readonly under?: SpriteData;
  readonly over?: SpriteData;
}

export interface HairStyle {
  readonly label: string;
  /** Silhouette class used by the uniqueness rules (two styles with the same class read alike). */
  readonly silhouette: string;
  readonly views: { readonly front: LayeredSprite; readonly back: LayeredSprite };
}

export interface HairFile {
  readonly version: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly styles: Readonly<Record<string, HairStyle>>;
}

export type AccessoryLayer = 'face' | 'eyewear' | 'head' | 'neck' | 'back';

export interface Accessory {
  readonly label: string;
  readonly layer: AccessoryLayer;
  /** Accessories in the same group are exclusive (one per recipe). */
  readonly group: string;
  /** True when the accessory changes the head silhouette (cap, beanie, headphones…). */
  readonly silhouette: boolean;
  /** Hair styles this accessory cannot be combined with (a cap over an afro…). */
  readonly incompatibleHair?: readonly string[];
  readonly legend: Readonly<Record<string, string>>;
  readonly views: { readonly front?: LayeredSprite; readonly back?: LayeredSprite };
}

export interface AccessoryFile {
  readonly version: number;
  readonly accessories: Readonly<Record<string, Accessory>>;
}

export interface Outfit {
  readonly label: string;
  /** Zone slot → base slot (or palette color id). */
  readonly zones: Readonly<Record<string, string>>;
}

export interface OutfitFile {
  readonly version: number;
  /** Fixed base slots (outline, eye, shoes…). */
  readonly base: Readonly<Record<string, string>>;
  readonly pants: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly outfits: Readonly<Record<string, Outfit>>;
  readonly leadPieces: Readonly<Record<string, Outfit & { readonly accessory?: string }>>;
}

export interface ItemFile {
  readonly version: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly items: Readonly<Record<string, { readonly label: string; readonly sprite: SpriteData }>>;
}

export interface AnimEvent {
  readonly frame: number;
  readonly event: 'footstep' | 'keypress' | 'deliver' | 'pageturn';
  readonly foot?: 'left' | 'right';
}

export interface AnimTrack {
  readonly fps: number;
  /** Pose ids per drawn direction (same length in both). */
  readonly frames: Readonly<Record<DrawnDir, readonly string[]>>;
  readonly events: readonly AnimEvent[];
}

export interface AnimDef {
  readonly label: string;
  readonly loop: boolean;
  readonly essential: boolean;
  readonly item?: string;
  readonly defaultPosture: Posture;
  readonly postures: Partial<Readonly<Record<Posture, AnimTrack>>>;
  /** Reduced-motion version (walk, carry): 2 frames. */
  readonly reduced?: AnimTrack;
}

export interface AnimationFile {
  readonly version: number;
  readonly mirror: Readonly<Record<'SW' | 'NW', DrawnDir>>;
  readonly anims: Readonly<Record<AnimId, AnimDef>>;
}

export interface Recipe {
  readonly area: AreaId | null;
  readonly role: Role;
  readonly badgeLabel: string;
  readonly skin: string;
  readonly hairStyle: string;
  readonly hairColor: string;
  readonly outfit: string;
  readonly leadPiece?: string;
  readonly accessories: readonly string[];
  readonly pants: string;
}

export interface RecipeFile {
  readonly version: number;
  readonly agents: Readonly<Record<string, Recipe>>;
  readonly visitor: {
    readonly algorithm: 'fnv1a32';
    readonly badgeLabel: string;
    readonly outfit: string;
    readonly skin: readonly string[];
    readonly hairStyle: readonly string[];
    readonly hairColor: readonly string[];
    readonly accessory: readonly string[];
    readonly extra: readonly string[];
  };
  readonly instanceSuffix: string;
  readonly minPixelDistance: number;
  readonly minPixelDistanceSameArea: number;
}

// ---------------------------------------------------------------------------------------------------------
// Objects

export interface LightRing {
  /** Fraction of the radius (1 = outer ring). */
  readonly r: number;
  readonly intensity: number;
}

export interface LightSource {
  readonly id: string;
  /** Floor pool (under objects) or glow (over objects, weaker). */
  readonly layer: 'pool' | 'glow';
  /** Center in world tiles, relative to the object's tile (x, y). */
  readonly offset: readonly [number, number];
  /** Horizontal radius in px at 1×; the vertical radius is half (2:1 ellipse). */
  readonly radius: number;
  readonly color: string;
  readonly rings: readonly LightRing[];
  /** Which lighting switch turns it on: lamps (abajures), crt, window. */
  readonly kind: 'lamp' | 'crt' | 'window';
}

export interface Interaction {
  readonly kind: 'seat' | 'deliver' | 'wait' | 'use';
  /** Tile relative to the object's tile. */
  readonly at: readonly [number, number];
  readonly dir: Dir;
}

export interface ObjectFrame {
  readonly sprite: SpriteData;
}

export interface ObjectPart {
  /** Depth bias in tile units added to the footprint center sum (chair back in front of the sitter…). */
  readonly depthBias: number;
  readonly frames: readonly SpriteData[];
}

export interface ObjectState {
  readonly fps?: number;
  readonly parts: Readonly<Record<string, ObjectPart>>;
}

export interface ObjectFace {
  readonly states: Readonly<Record<string, ObjectState>>;
}

export interface ObjectDef {
  readonly label: string;
  readonly category: string;
  readonly footprint: readonly [number, number];
  /** Elevation in px when it stands on another object (monitor on a desk). */
  readonly elevation: number;
  /** Blocks walking on its footprint. */
  readonly blocking: boolean;
  /** Layer: floor decals and walls are drawn before the depth-sorted objects. */
  readonly layer: 'floor' | 'wall' | 'sorted';
  readonly faces: Readonly<Record<string, ObjectFace>>;
  readonly lights?: readonly LightSource[];
  readonly interactions?: readonly Interaction[];
  /** Board content area (RF-11), relative to the object's origin. */
  readonly content?: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
    readonly lines: number;
    readonly maxChars: number;
    readonly color: string;
  };
}

export interface ObjectFile {
  readonly version: number;
  readonly legend: Readonly<Record<string, string>>;
  /** Legend characters that are emissive (not affected by the ambient tint). */
  readonly emissive: string;
  readonly objects: Readonly<Record<string, ObjectDef>>;
}

// ---------------------------------------------------------------------------------------------------------
// Layout

export interface PlacedObject {
  readonly id: string;
  readonly object: string;
  readonly x: number;
  readonly y: number;
  readonly face: string;
  readonly state?: string;
  readonly parent?: string;
}

export interface SeatAssignment {
  readonly x: number;
  readonly y: number;
  readonly dir: Dir;
  readonly chair: string;
  readonly desk: string;
  readonly crt: string;
}

export interface LayoutFile {
  readonly version: number;
  readonly grid: { readonly width: number; readonly height: number };
  readonly floorLegend: Readonly<Record<string, string>>;
  readonly floor: readonly string[];
  readonly walls: {
    readonly left: readonly string[];
    readonly right: readonly string[];
    readonly corner: string;
  };
  readonly objects: readonly PlacedObject[];
  readonly seats: Readonly<Record<string, SeatAssignment>>;
  readonly deliver: Readonly<
    Record<string, { readonly x: number; readonly y: number; readonly dir: Dir }>
  >;
  readonly door: {
    readonly x: number;
    readonly y: number;
    readonly dir: Dir;
    readonly outside: readonly [number, number];
    readonly object: string;
  };
  readonly visitors: {
    readonly seats: readonly { readonly x: number; readonly y: number; readonly dir: Dir }[];
    readonly wait: readonly { readonly x: number; readonly y: number; readonly dir: Dir }[];
  };
  readonly board: string;
  readonly islands: Readonly<
    Record<string, { readonly x: number; readonly y: number; readonly lead: string }>
  >;
  readonly walkable: readonly string[];
}

// ---------------------------------------------------------------------------------------------------------
// Lighting

export interface LightingBand {
  readonly id: string;
  readonly label: string;
  /** Start minute of day (inclusive); the band lasts until the next band's start. */
  readonly from: number;
  /** out = clamp(c × mul + add), per channel, 0–255 (hex colors). */
  readonly ambient: { readonly mul: string; readonly add: string };
  readonly window: {
    readonly skyTop: string;
    readonly skyBottom: string;
    readonly stars: boolean;
    readonly moon: boolean;
    readonly glass: string;
  };
  /** Intensity multipliers per light kind (0 = off). */
  readonly lights: { readonly lamp: number; readonly crt: number; readonly window: number };
  /** Window light color projected on the floor. */
  readonly windowLight: string;
  /** Multiplier of emissive pixels (CRT screens, lamp shades). */
  readonly emissive: number;
}

export interface LightingFile {
  readonly version: number;
  readonly modes: readonly ('auto' | 'night' | 'day')[];
  readonly fixed: { readonly night: string; readonly day: string };
  readonly bands: readonly LightingBand[];
}
