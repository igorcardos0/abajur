// Validates every pixel/**/*.json against pixel/schema.json (JSON Schema 2020-12, ajv strict mode).
// Shared by scripts/validate-pixel.ts and src/pixel/schema.test.ts.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { Ajv2020 } from 'ajv/dist/2020.js';
import { pkgPath } from './io.ts';

/** File (relative to pixel/, "/" separators) → $defs entry of the schema. */
export const FILE_DEFS: readonly (readonly [RegExp, string])[] = [
  [/^palette\.json$/, 'paletteFile'],
  [/^lighting\.json$/, 'lightingFile'],
  [/^characters\/body-parts\.json$/, 'bodyPartsFile'],
  [/^characters\/body\.json$/, 'bodyFile'],
  [/^characters\/heads\.json$/, 'headFile'],
  [/^characters\/hair\.json$/, 'hairFile'],
  [/^characters\/accessories\.json$/, 'accessoryFile'],
  [/^characters\/outfits\.json$/, 'outfitFile'],
  [/^characters\/items\.json$/, 'itemFile'],
  [/^characters\/animations\.json$/, 'animationFile'],
  [/^characters\/recipes\.json$/, 'recipeFile'],
  [/^objects\/[a-z-]+\.json$/, 'objectFile'],
  [/^layout\/[a-z-]+\.json$/, 'layoutFile'],
  [/^font\/[a-z-]+\.json$/, 'fontFile'],
  [/^ui\/balloons\.json$/, 'balloonFile'],
  [/^ui\/status-icons\.json$/, 'statusIconFile'],
  [/^ui\/scene-ui\.json$/, 'sceneUiFile'],
  [/^ui\/building\.json$/, 'buildingFile'],
];

export interface FileResult {
  readonly file: string;
  readonly def: string | null;
  readonly bytes: number;
  readonly errors: string[];
}

export function listPixelFiles(): string[] {
  const root = pkgPath('pixel');
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (name.endsWith('.json') && name !== 'schema.json')
        out.push(relative(root, p).replace(/\\/g, '/'));
    }
  };
  walk(root);
  return out;
}

export function validateAll(): FileResult[] {
  const schema = JSON.parse(readFileSync(pkgPath('pixel', 'schema.json'), 'utf8')) as Record<
    string,
    unknown
  >;
  const ajv = new Ajv2020({ strict: true, allErrors: true });
  ajv.addSchema(schema);
  const id = schema.$id as string;
  return listPixelFiles().map((file) => {
    const def = FILE_DEFS.find(([re]) => re.test(file))?.[1] ?? null;
    const text = readFileSync(pkgPath('pixel', ...file.split('/')), 'utf8');
    if (def === null)
      return {
        file,
        def,
        bytes: Buffer.byteLength(text),
        errors: ['no schema $defs mapped for this file'],
      };
    const validate = ajv.getSchema(`${id}#/$defs/${def}`);
    if (!validate) throw new Error(`schema has no $defs/${def}`);
    const ok = validate(JSON.parse(text));
    const errors = ok
      ? []
      : (validate.errors ?? [])
          .slice(0, 20)
          .map((e) => `${e.instancePath || '/'} ${e.message ?? ''}`);
    return { file, def, bytes: Buffer.byteLength(text), errors };
  });
}
