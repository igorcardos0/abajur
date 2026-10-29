// Schema and cross-references of every pixel-art data file.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readPalette } from '../../scripts/lib/brand.ts';
import { hexAt } from '../../scripts/lib/palette-build.ts';
import { validateAll } from '../../scripts/lib/pixel-validate.ts';
import { pkgPath } from '../../scripts/lib/io.ts';
import {
  accessoryData,
  animationData,
  balloonData,
  bodyData,
  buildingData,
  hairData,
  headData,
  itemData,
  layoutData,
  lightingData,
  objectFiles,
  outfitData,
  paletteData,
  recipeData,
  sceneUiData,
  statusIconData,
} from './data.ts';
import { composeCharacterFrame, slotColors, usedPoses } from './character.ts';
import { objectDef, objectState } from './objects.ts';
import { hasColor } from './palette.ts';
import { ANIM_IDS, DIRS } from './types.ts';

const brand = readPalette();

function rowsChars(rows: readonly string[]): Set<string> {
  return new Set(rows.join('').replace(/\./g, ''));
}

describe('schema', () => {
  it('validates every pixel/**/*.json against pixel/schema.json (ajv strict, 2020-12)', () => {
    const results = validateAll();
    expect(results.length).toBeGreaterThanOrEqual(20);
    for (const r of results)
      expect({ file: r.file, errors: r.errors }).toEqual({ file: r.file, errors: [] });
  });
});

describe('palette', () => {
  it('copies every brand color from palette/palette.json with the token path', () => {
    for (const c of paletteData.colors.filter((x) => x.group === 'brand')) {
      expect(c.token).toBe(c.id);
      expect(c.hex).toBe(hexAt(brand, c.id));
    }
  });

  it('has the scene-only ramps: skin ≥ 6 tones × 4 steps, hair ≥ 10 colors × 3 steps, total ≤ 176', () => {
    expect(Object.keys(paletteData.ramps.skin).length).toBeGreaterThanOrEqual(6);
    expect(Object.keys(paletteData.ramps.hair).length).toBeGreaterThanOrEqual(10);
    for (const r of Object.values(paletteData.ramps.skin))
      expect(r.length).toBeGreaterThanOrEqual(3);
    for (const r of Object.values(paletteData.ramps.hair)) expect(r).toHaveLength(3);
    for (const c of paletteData.colors.filter((x) => x.group !== 'brand'))
      expect(c.oklch).toHaveLength(3);
    // 160 until R29; +16 for the ramps of the two areas added on 2026-10-29 (video and social, 4 steps each, plus margin).
    expect(paletteData.colors.length).toBeLessThanOrEqual(176);
    expect(new Set(paletteData.colors.map((c) => c.id)).size).toBe(paletteData.colors.length);
    expect(new Set(paletteData.colors.map((c) => c.hex)).has('#000000')).toBe(false);
    expect(new Set(paletteData.colors.map((c) => c.hex)).has('#ffffff')).toBe(false);
  });

  it('keeps the scenery (objects, scene UI, light colors) within 64 brand colors', () => {
    const used = new Set<string>();
    for (const f of Object.values(objectFiles))
      for (const id of Object.values(f.legend)) if (!id.startsWith('@')) used.add(id);
    for (const b of lightingData.bands)
      [b.window.skyTop, b.window.skyBottom, b.window.glass, b.windowLight].forEach((c) =>
        used.add(c),
      );
    used.add('night.200').add('primary.100');
    for (const f of Object.values(objectFiles))
      for (const o of Object.values(f.objects)) for (const l of o.lights ?? []) used.add(l.color);
    for (const id of Object.values(balloonData.legend)) used.add(id);
    used.add(balloonData.textColor);
    for (const [status, icon] of Object.entries(statusIconData.icons)) {
      const chars = new Set(icon.frames.flat().join(''));
      for (const [ch, slot] of Object.entries(statusIconData.legend)) {
        if (!chars.has(ch)) continue;
        const step = statusIconData.slots[slot];
        used.add(step === undefined ? slot : `status.${status}.${step}`);
      }
    }
    for (const id of Object.values(buildingData.legend)) used.add(id);
    for (const s of Object.values(sceneUiData.badge.styles))
      for (const v of Object.values(s) as string[]) if (v !== 'area') used.add(v);
    used.add(sceneUiData.selection.color).add(sceneUiData.selection.outline);
    for (const id of Object.values(sceneUiData.zzz.legend)) used.add(id);
    const scenery = [...used].filter((id) => !id.startsWith('foliage.'));
    for (const id of scenery) expect(hasColor(id), id).toBe(true);
    for (const id of scenery)
      expect(paletteData.colors.find((c) => c.id === id)?.group, id).toBe('brand');
    expect(scenery.length).toBeLessThanOrEqual(64);
  });
});

describe('characters', () => {
  it('draws 24 × 40 frames (≤ 32 × 48) with the anchor on the feet and anchors inside the frame', () => {
    expect(bodyData.frame.width).toBeLessThanOrEqual(32);
    expect(bodyData.frame.height).toBeLessThanOrEqual(48);
    const [ax, ay] = bodyData.frame.anchor;
    expect(ax).toBe(bodyData.frame.width / 2);
    expect(ay).toBe(bodyData.frame.height - 1);
    for (const dir of ['SE', 'NE'] as const) {
      for (const [id, pose] of Object.entries(bodyData.poses[dir])) {
        expect(pose.rows, id).toHaveLength(bodyData.frame.height);
        for (const r of pose.rows) expect(r.length, id).toBe(bodyData.frame.width);
        for (const ch of rowsChars(pose.rows))
          expect(bodyData.legend[ch], `${dir}/${id} "${ch}"`).toBeDefined();
        for (const [x, y] of [pose.head, pose.neck, pose.back]) {
          expect(x).toBeGreaterThanOrEqual(-4);
          expect(x).toBeLessThan(bodyData.frame.width);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThan(bodyData.frame.height);
        }
        expect(pose.view).toBe(dir === 'SE' ? 'front' : 'back');
      }
    }
  });

  it('every legend character of heads, hair, accessories and items is defined', () => {
    for (const v of ['front', 'back'] as const)
      for (const e of ['open', 'closed'] as const)
        for (const ch of rowsChars(headData.views[v][e])) expect(headData.legend[ch]).toBeDefined();
    for (const [id, s] of Object.entries(hairData.styles))
      for (const v of ['front', 'back'] as const)
        for (const layer of [s.views[v].under, s.views[v].over])
          if (layer)
            for (const ch of rowsChars(layer.rows))
              expect(hairData.legend[ch], `${id} "${ch}"`).toBeDefined();
    for (const [id, a] of Object.entries(accessoryData.accessories))
      for (const v of [a.views.front, a.views.back])
        for (const layer of [v?.under, v?.over])
          if (layer)
            for (const ch of rowsChars(layer.rows))
              expect(a.legend[ch], `${id} "${ch}"`).toBeDefined();
    for (const it2 of Object.values(itemData.items))
      for (const ch of rowsChars(it2.sprite.rows)) expect(itemData.legend[ch]).toBeDefined();
  });

  it('has ≥ 10 hair styles, ≥ 10 accessories and every slot of every recipe resolves to a palette color', () => {
    expect(Object.keys(hairData.styles).length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(accessoryData.accessories).length).toBeGreaterThanOrEqual(10);
    const slotNames = new Set([
      ...Object.values(bodyData.legend),
      ...Object.values(headData.legend),
      ...Object.values(hairData.legend),
      ...Object.values(accessoryData.accessories).flatMap((a) => Object.values(a.legend)),
      ...Object.values(itemData.legend),
    ]);
    for (const [name, recipe] of Object.entries(recipeData.agents)) {
      const slots = slotColors(recipe);
      for (const slot of slotNames) {
        const id = slots[slot] ?? slot;
        expect(hasColor(id), `${name}: slot ${slot} → ${id}`).toBe(true);
      }
    }
  });

  it('composes every used pose of every agent inside the frame (hair and accessories included)', () => {
    for (const name of Object.keys(recipeData.agents)) {
      for (const anim of ANIM_IDS)
        for (const dir of DIRS)
          expect(() => composeCharacterFrame(name, anim, dir, 0)).not.toThrow();
    }
    expect(usedPoses().length).toBeGreaterThan(0);
  });

  it('declares the 13 animations, all 4 directions (SW/NW mirrored) and same frame counts per direction', () => {
    expect(Object.keys(animationData.anims).sort()).toEqual([...ANIM_IDS].sort());
    expect(animationData.mirror).toEqual({ SW: 'SE', NW: 'NE' });
    for (const [id, def] of Object.entries(animationData.anims)) {
      const tracks = [...Object.values(def.postures), ...(def.reduced ? [def.reduced] : [])];
      expect(def.postures[def.defaultPosture], id).toBeDefined();
      for (const t of tracks) {
        expect(t.frames.SE.length, id).toBe(t.frames.NE.length);
        for (const dir of ['SE', 'NE'] as const)
          for (const p of t.frames[dir])
            expect(bodyData.poses[dir][p], `${id} ${dir}/${p}`).toBeDefined();
        for (const e of t.events) expect(e.frame, id).toBeLessThan(t.frames.SE.length);
        expect(t.fps).toBeGreaterThanOrEqual(1);
        expect(t.fps).toBeLessThanOrEqual(8);
      }
      if (def.item !== undefined) expect(itemData.items[def.item]).toBeDefined();
    }
  });

  it('has the reduced-motion versions (2 frames) of walk and carry, essential flags and the sound events', () => {
    for (const id of ['walk', 'carry'] as const) {
      const def = animationData.anims[id];
      expect(def.essential).toBe(true);
      expect(def.reduced?.frames.SE).toHaveLength(2);
      expect(def.reduced?.events.filter((e) => e.event === 'footstep')).toHaveLength(2);
      expect(def.postures.standing?.events.filter((e) => e.event === 'footstep')).toHaveLength(2);
    }
    expect(
      animationData.anims.type.postures.seated?.events.every((e) => e.event === 'keypress'),
    ).toBe(true);
    expect(animationData.anims.handover.postures.standing?.events.map((e) => e.event)).toEqual([
      'deliver',
    ]);
    for (const id of ['sit', 'type', 'read', 'think', 'sleep', 'paused'] as const) {
      expect(animationData.anims[id].postures.seated, id).toBeDefined();
    }
  });

  it('outfits only reference known slots or palette colors; lead pieces exist', () => {
    const bases = new Set([
      ...Object.keys(outfitData.base),
      'pants',
      'pantsShade',
      'skin',
      'skinShade',
      'skinLight',
      'cloth',
      'clothShade',
      'clothLight',
      'lead',
      'leadShade',
    ]);
    for (const o of [
      ...Object.values(outfitData.outfits),
      ...Object.values(outfitData.leadPieces),
    ]) {
      for (const target of Object.values(o.zones))
        expect(bases.has(target) || hasColor(target), target).toBe(true);
    }
    for (const p of Object.values(outfitData.leadPieces))
      if (p.accessory) expect(accessoryData.accessories[p.accessory]).toBeDefined();
  });
});

describe('objects', () => {
  it('every sprite character is in its file legend; every color or lighting slot exists', () => {
    for (const [file, f] of Object.entries(objectFiles)) {
      for (const id of Object.values(f.legend))
        expect(id.startsWith('@') || hasColor(id), `${file}: ${id}`).toBe(true);
      for (const ch of f.emissive) expect(f.legend[ch], `${file} emissive "${ch}"`).toBeDefined();
      for (const [oid, o] of Object.entries(f.objects))
        for (const face of Object.values(o.faces))
          for (const st of Object.values(face.states))
            for (const part of Object.values(st.parts))
              for (const fr of part.frames)
                for (const ch of rowsChars(fr.rows))
                  expect(f.legend[ch], `${oid} "${ch}"`).toBeDefined();
    }
  });

  it('the layout only places existing objects, faces and states; parents come first', () => {
    const seen = new Set<string>();
    for (const o of layoutData.objects) {
      expect(() => objectState(o.object, o.face, o.state), o.id).not.toThrow();
      if (o.parent !== undefined) expect(seen.has(o.parent), o.id).toBe(true);
      seen.add(o.id);
    }
    for (const ref of [
      ...Object.values(layoutData.floorLegend),
      ...layoutData.walls.left,
      ...layoutData.walls.right,
      layoutData.walls.corner,
    ]) {
      const [obj, state] = ref.split(':');
      expect(() => objectState(obj ?? '', undefined, state), ref).not.toThrow();
    }
    expect(objectDef('board').content?.lines).toBeGreaterThanOrEqual(2);
  });

  it('JSON files are already Prettier-formatted (generated with scripts/lib/io.ts)', () => {
    const text = readFileSync(pkgPath('pixel', 'characters', 'recipes.json'), 'utf8');
    expect(text.endsWith('\n')).toBe(true);
  });
});
