// Types of the scene UI data (pixel/ui/**) and of the pixel font (pixel/font/escritorio-pixel.json).

import type { BalloonKind, BuildingWindowState, Role, SpriteData, StatusId } from './types.ts';

export interface FontFile {
  readonly version: number;
  readonly family: string;
  readonly license: string;
  readonly metrics: {
    readonly height: number;
    readonly baseline: number;
    readonly capHeight: number;
    readonly xHeight: number;
    readonly descent: number;
    readonly accent: number;
    readonly lineHeight: number;
    readonly tracking: number;
  };
  readonly marks: {
    readonly rows: Readonly<Record<string, readonly string[]>>;
    readonly rowsAt: Readonly<Record<'high' | 'low' | 'below', number>>;
  };
  readonly glyphs: Readonly<Record<string, { readonly rows: readonly string[] }>>;
  readonly composites: Readonly<
    Record<
      string,
      { readonly base: string; readonly mark: string; readonly position: 'high' | 'low' | 'below' }
    >
  >;
  readonly fallback: { readonly rows: readonly string[] };
  readonly kerning: Readonly<Record<string, number>>;
}

export interface NineSlice {
  /** Full drawing of a minimal box; slice = widths of the fixed borders [left, top, right, bottom]. */
  readonly rows: readonly string[];
  readonly slice: readonly [number, number, number, number];
}

export interface BalloonKindDef {
  readonly nine: NineSlice;
  /** Tail drawn under the box; tail.x is relative to the box center (negative = left). */
  readonly tail: SpriteData;
  /** Content padding [left, top, right, bottom] inside the box. */
  readonly padding: readonly [number, number, number, number];
  readonly minWidth: number;
}

export interface BalloonFile {
  readonly version: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly textColor: string;
  readonly maxChars: number;
  readonly maxContentWidth: number;
  /** Gap between the head top and the tail tip, in px at 1×. */
  readonly gapAboveHead: number;
  readonly kinds: Readonly<Record<BalloonKind, BalloonKindDef>>;
  readonly thinkingDots: { readonly fps: number; readonly frames: readonly (readonly string[])[] };
}

export interface StatusIconDef {
  readonly label: string;
  readonly metaphor: string;
  readonly frames: readonly (readonly string[])[];
  readonly fps?: number;
  /** Reduced motion: the frame to hold (needs-you keeps its halo frame). */
  readonly reducedFrame: number;
}

export interface StatusIconFile {
  readonly version: number;
  readonly size: number;
  readonly legend: Readonly<Record<string, string>>;
  /** Per-status color slots: "fill" → status.<id>.400 etc. */
  readonly slots: Readonly<Record<string, string>>;
  readonly icons: Readonly<Record<StatusId, StatusIconDef>>;
}

export interface BadgeStyle {
  readonly plate: string;
  readonly text: string;
  readonly border: string;
  readonly shadow: string;
}

export interface SceneUiFile {
  readonly version: number;
  readonly badge: {
    readonly height: number;
    readonly paddingX: number;
    readonly gapAboveHead: number;
    readonly styles: Readonly<Record<Role, BadgeStyle>>;
    readonly maxChars: number;
  };
  readonly selection: {
    readonly radius: number;
    readonly color: string;
    readonly outline: string;
    readonly minContrast: number;
  };
  readonly zzz: {
    readonly fps: number;
    readonly legend: Readonly<Record<string, string>>;
    readonly frames: readonly SpriteData[];
  };
}

export interface BuildingFile {
  readonly version: number;
  readonly legend: Readonly<Record<string, string>>;
  readonly module: {
    readonly width: number;
    readonly height: number;
    readonly rows: readonly string[];
  };
  readonly window: {
    readonly x: number;
    readonly y: number;
    readonly states: Readonly<
      Record<
        BuildingWindowState,
        {
          readonly rows: readonly string[];
          readonly fps?: number;
          readonly frames?: readonly (readonly string[])[];
        }
      >
    >;
  };
  readonly roof: { readonly height: number; readonly rows: readonly string[] };
  readonly ground: {
    readonly height: number;
    readonly rows: readonly string[];
    readonly door: SpriteData;
  };
  readonly sign: {
    readonly width: number;
    readonly height: number;
    readonly rows: readonly string[];
    readonly symbol: SpriteData;
  };
}
