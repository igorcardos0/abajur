// Performance budget (RNF-04, docs/design/pixel-art.md §11): time to compose every unique frame of the 33 agents
// and every object frame once in Node (what the engine does before caching the atlas), and the atlas size estimate.
// Usage: node scripts/pixel/bench.ts

import {
  clearCharacterCache,
  composeAllFrames,
  composeObject,
  composeScene,
  lightingAt,
  mirror,
  objectDef,
  objectIds,
  objectParts,
  TEAM_AGENTS,
  usedPoses,
  layoutData,
} from '../../src/pixel/index.ts';

const t0 = performance.now();
clearCharacterCache();
let charFrames = 0;
let charPixels = 0;
let mirrored = 0;
for (const agent of TEAM_AGENTS) {
  for (const img of composeAllFrames(agent)) {
    charFrames++;
    charPixels += img.width * img.height;
    mirror(img);
    mirrored++;
  }
}
const t1 = performance.now();
let objFrames = 0;
let objPixels = 0;
for (const id of objectIds()) {
  for (const [face, f] of Object.entries(objectDef(id).faces)) {
    for (const state of Object.keys(f.states)) {
      for (const part of objectParts(id, face, state)) {
        for (let frame = 0; frame < part.frames; frame++) {
          for (const layer of ['base', 'emissive'] as const) {
            const img = composeObject(id, { face, state, part: part.name, frame, layer });
            objFrames++;
            objPixels += img.width * img.height;
          }
        }
      }
    }
  }
}
const t2 = performance.now();
composeScene({ lighting: lightingAt('night') });
const t3 = performance.now();

const lights =
  layoutData.objects.reduce((n, o) => n + (objectDef(o.object).lights?.length ?? 0), 0) +
  layoutData.walls.right.reduce(
    (n, ref) => n + (objectDef(ref.split(':')[0] ?? '').lights?.length ?? 0),
    0,
  );
const posesPerAgent = usedPoses().length;
const atlasChars = charPixels;
const side = (px: number) => 2 ** Math.ceil(Math.log2(Math.sqrt(px)));
const fmt = (ms: number) => `${ms.toFixed(0)} ms`;
const rows = [
  ['Quadros únicos por personagem (SE + NE desenhados)', String(posesPerAgent)],
  ['Quadros de personagem compostos (33 agentes)', String(charFrames)],
  ['Espelhos SW/NW gerados (o motor usa scale.x = −1, sem custo de atlas)', String(mirrored)],
  ['Tempo: 33 agentes × todos os quadros + espelho', fmt(t1 - t0)],
  [
    'Pixels de personagem (24 × 40 cada)',
    `${String(atlasChars)} px ≈ ${((atlasChars * 4) / 1048576).toFixed(1)} MiB RGBA`,
  ],
  [
    'Atlas sugerido para os personagens (potência de 2, sem padding)',
    `${String(side(atlasChars))} × ${String(side(atlasChars))} (${String(Math.round((100 * atlasChars) / side(atlasChars) ** 2))} % ocupado)`,
  ],
  [
    'Sprites de objeto compostos (faces × estados × quadros × partes × base/emissivo)',
    String(objFrames),
  ],
  [
    'Pixels de objetos',
    `${String(objPixels)} px ≈ ${((objPixels * 4) / 1048576).toFixed(1)} MiB RGBA`,
  ],
  ['Tempo: todos os objetos', fmt(t2 - t1)],
  ['Tempo total (personagens + objetos)', fmt(t2 - t0)],
  ['Fontes de luz no layout padrão (poças + brilhos, janelas incluídas)', String(lights)],
  ['Objetos no layout padrão', String(layoutData.objects.length)],
  ['Cena de referência inteira (1×, noite, sem atores) — só preview/teste', fmt(t3 - t2)],
];
process.stdout.write(
  `| Medida | Valor |\n|---|---|\n${rows.map(([a, b]) => `| ${a ?? ''} | ${b ?? ''} |`).join('\n')}\n`,
);
process.stdout.write(t2 - t0 < 1000 ? 'OK (< 1 s)\n' : 'ACIMA DA META (≥ 1 s)\n');
