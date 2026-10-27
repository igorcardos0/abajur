// Generates the scene UI data: pixel/ui/{balloons,status-icons,scene-ui,building}.json.
// Hand-drawn rows live here; the facade brick and window panes are drawn procedurally.
// Usage: node scripts/pixel/gen-ui.ts

import { readFileSync } from 'node:fs';
import { pkgPath, writeJson } from '../lib/io.ts';

// ---------------------------------------------------------------------------------------------------------
// Balloons (9-slice, 1 px border, neutral.950 plate + neutral.100 text, brand guide §6.1)

const balloons = {
  version: 1,
  $description:
    'Balões da cena (uma linha, até 28 caracteres; texto e truncamento são do design-ux-ui). nine = caixa mínima em 9-slice (slice = bordas fixas [esq, topo, dir, base]; a linha e a coluna do meio esticam). tail = ponta abaixo da caixa (x relativo ao centro, y relativo à base da caixa). padding = do canto da caixa até o conteúdo (ícone 9 × 9 + 3 px + texto de 11 px de altura). Âncora do balão = ponta da cauda.',
  legend: { b: 'neutral.600', p: 'neutral.950', s: 'neutral.900' },
  textColor: 'neutral.100',
  maxChars: 28,
  maxContentWidth: 168,
  gapAboveHead: 2,
  kinds: {
    speech: {
      nine: { rows: ['.bbb.', 'bpppb', 'bpppb', 'bpppb', '.bbb.'], slice: [2, 2, 2, 2] },
      tail: { x: -2, y: -1, rows: ['bpppb', '.bpb.', '..b..'] },
      padding: [3, 1, 3, 1],
      minWidth: 15,
    },
    thought: {
      nine: {
        rows: ['..bbb..', '.bpppb.', 'bpppppb', 'bpppppb', 'bpppppb', '.bpppb.', '..bbb..'],
        slice: [3, 3, 3, 3],
      },
      tail: { x: -4, y: 0, rows: ['.bb..', 'bppb.', '.bb..', '....b'] },
      padding: [4, 1, 4, 1],
      minWidth: 17,
    },
    status: {
      nine: { rows: ['.bbb.', 'bpppb', 'bpppb', 'bpppb', '.bbb.'], slice: [2, 2, 2, 2] },
      tail: { x: -2, y: -1, rows: ['bpppb', '.bpb.', '..b..'] },
      padding: [2, 2, 2, 2],
      minWidth: 13,
    },
  },
  thinkingDots: {
    fps: 3,
    frames: [
      ['#....', '.....'],
      ['#.#..', '.....'],
      ['#.#.#', '.....'],
    ],
  },
};

// ---------------------------------------------------------------------------------------------------------
// Status icons 9 × 9 (same metaphors as the SVG icons in icons/status-*.svg)

const statusIcons = {
  version: 1,
  $description:
    'Ícones de estado em pixel, 9 × 9, traço de 1–2 px, distinguíveis só pela forma. f = status.<id>.400, l = .300, d = .600, k = neutral.950. needs-you: 2 quadros (halo / sem halo) a 1,25 fps; o motor aplica alfa 100 % → 60 % (ciclo de 1,6 s, guia §8); com movimento reduzido fica no quadro do halo (reducedFrame).',
  size: 9,
  legend: { f: 'fill', l: 'light', d: 'dark', k: 'neutral.950' },
  slots: { fill: '400', light: '300', dark: '600' },
  icons: {
    working: {
      label: 'trabalhando',
      metaphor: 'teclado',
      reducedFrame: 0,
      frames: [
        [
          '.........',
          '.........',
          '.fffffff.',
          'f.......f',
          'f.l.l.l.f',
          'f.......f',
          'f.lllll.f',
          '.fffffff.',
          '.........',
        ],
      ],
    },
    thinking: {
      label: 'pensando',
      metaphor: 'balão com reticências',
      reducedFrame: 0,
      frames: [
        [
          '.fffffff.',
          'f.......f',
          'f.......f',
          'f.l.l.l.f',
          'f.......f',
          '.fff.fff.',
          '...ff....',
          '...f.....',
          '.........',
        ],
      ],
    },
    idle: {
      label: 'ocioso',
      metaphor: 'xícara com vapor',
      reducedFrame: 0,
      frames: [
        [
          '..l..l...',
          '...l..l..',
          '..l..l...',
          '.........',
          'fffffff..',
          'f.....fff',
          'f.....f.f',
          '.f...ffff',
          '..fff....',
        ],
      ],
    },
    paused: {
      label: 'pausado',
      metaphor: 'duas barras',
      reducedFrame: 0,
      frames: [
        [
          '.........',
          '.ll...ll.',
          '.ff...ff.',
          '.ff...ff.',
          '.ff...ff.',
          '.ff...ff.',
          '.ff...ff.',
          '.dd...dd.',
          '.........',
        ],
      ],
    },
    stopped: {
      label: 'parado',
      metaphor: 'quadrado',
      reducedFrame: 0,
      frames: [
        [
          '.........',
          '.lllllll.',
          '.lffffff.',
          '.lffffff.',
          '.lffffff.',
          '.lffffff.',
          '.lffffff.',
          '.ffffffd.',
          '.........',
        ],
      ],
    },
    error: {
      label: 'erro',
      metaphor: 'triângulo com exclamação',
      reducedFrame: 0,
      frames: [
        [
          '....l....',
          '...lfl...',
          '...fkf...',
          '..ffkff..',
          '..ffkff..',
          '.fffffff.',
          '.fffkfff.',
          'fffffffff',
          '.........',
        ],
      ],
    },
    delivered: {
      label: 'entregue',
      metaphor: 'folha com visto',
      reducedFrame: 0,
      frames: [
        [
          '.fffff...',
          '.f...ff..',
          '.f....f..',
          '.f...lf..',
          '.fl.l.f..',
          '.f.l..f..',
          '.f....f..',
          '.ffffff..',
          '.........',
        ],
      ],
    },
    'needs-you': {
      label: 'precisa de você',
      metaphor: 'sino tocando',
      fps: 1.25,
      reducedFrame: 0,
      frames: [
        [
          'l...f...l',
          '...fff...',
          'l.fllff.l',
          '..fffff..',
          '..fffff..',
          '.fffffff.',
          'fffffffff',
          '....d....',
          '.........',
        ],
        [
          '....f....',
          '...fff...',
          '..fllff..',
          '..fffff..',
          '..fffff..',
          '.fffffff.',
          'fffffffff',
          '....d....',
          '.........',
        ],
      ],
    },
  },
};

// ---------------------------------------------------------------------------------------------------------
// Badges, selection ring, Zzz

const sceneUi = {
  version: 1,
  $description:
    'Crachá (placa na cor da área com o badgeLabel na fonte pixel; lead com borda dourada; TechLead ouro; visitante neutro), anel de seleção/foco no chão e o "Zzz" de quem dorme. Âncora do crachá = centro da base; fica gapAboveHead px acima do topo da cabeça.',
  badge: {
    height: 15,
    paddingX: 2,
    gapAboveHead: 1,
    maxChars: 10,
    styles: {
      sub: { plate: 'area', text: 'neutral.950', border: 'area', shadow: 'neutral.950' },
      lead: {
        plate: 'area',
        text: 'neutral.950',
        border: 'area.techlead.400',
        shadow: 'neutral.950',
      },
      techlead: {
        plate: 'area.techlead.400',
        text: 'neutral.950',
        border: 'primary.100',
        shadow: 'neutral.950',
      },
      visitor: {
        plate: 'neutral.300',
        text: 'neutral.950',
        border: 'neutral.300',
        shadow: 'neutral.950',
      },
    },
  },
  selection: { radius: 13, color: 'primary.300', outline: 'neutral.950', minContrast: 3 },
  zzz: {
    fps: 2,
    legend: { z: 'neutral.200', Z: 'neutral.400' },
    frames: [
      { x: 0, y: 0, rows: ['.......', '.......', '.......', '...zzz.', '....z..', '...zzz.'] },
      { x: 0, y: 0, rows: ['....zzz', '.....z.', 'zzz.zzz', '.z.....', 'zzz....', '.......'] },
    ],
  },
};

// ---------------------------------------------------------------------------------------------------------
// Building facade (screen-aligned header of the "prédio" view)

const MW = 26;
const MH = 22;
function brick(x: number, y: number): string {
  const row = Math.floor(y / 3);
  if (y % 3 === 2) return 'm';
  const off = row % 2 === 0 ? 0 : 3;
  return (x + off) % 6 === 5 ? 'm' : (x * 7 + row * 3) % 11 === 0 ? 'B' : 'b';
}
const module: string[] = [];
for (let y = 0; y < MH; y++) {
  let r = '';
  for (let x = 0; x < MW; x++) r += brick(x, y);
  module.push(r);
}
// Window: 14 × 14 at (6, 4): frame, sill, 4 panes.
const WX = 6;
const WY = 4;
const WW = 14;
const WH = 14;
function windowRows(pane: (x: number, y: number) => string): string[] {
  const rows: string[] = [];
  for (let y = 0; y < WH + 1; y++) {
    let r = '';
    for (let x = 0; x < WW; x++) {
      if (y === WH) r += x === 0 || x === WW - 1 ? 'o' : 's';
      else if (x === 0 || y === 0 || x === WW - 1 || y === WH - 1) r += 'o';
      else if (x === 1 || y === 1 || x === WW - 2 || y === WH - 2 || x === 6 || x === 7 || y === 6)
        r += 'w';
      else r += pane(x, y);
    }
    rows.push(r);
  }
  return rows;
}
const offPane = (x: number, y: number) => ((x + y) % 7 === 0 && y < 6 ? 'n' : 'N');
const activePane = (x: number, y: number) => {
  if (y >= 9 && y <= 11 && x >= 2 && x <= 11) return y === 9 ? 'd' : 'D';
  if (x === 10 && y >= 4 && y <= 8) return 'k';
  if (y === 3 && x >= 9 && x <= 11) return 'y';
  if (y === 4 && x >= 9 && x <= 11) return 'Y';
  return y < 6 ? 'A' : 'a';
};
const needsPane = (on: boolean) => (x: number, y: number) =>
  x >= 2 && x <= 4 && y >= 2 && y <= 4 ? (on ? 'r' : 'R') : activePane(x, y);
const endedPane = (x: number, y: number) => (y >= 9 && y <= 11 && x >= 2 && x <= 11 ? 'E' : 'e');

const symbol = JSON.parse(readFileSync(pkgPath('logos', 'source', 'symbol.json'), 'utf8')) as {
  legend: Record<string, string>;
  rows: string[];
};
// The symbol is copied from logos/source/symbol.json (same pixels), with its legend remapped to building chars.
const SYMBOL_MAP: Record<string, string> = {};
const symbolLegend: Record<string, string> = {};
const SYM_CHARS = '0123456789!$%&*+=?';
Object.entries(symbol.legend).forEach(([ch, id], i) => {
  const c = SYM_CHARS[i] ?? '?';
  SYMBOL_MAP[ch] = c;
  symbolLegend[c] = id;
});

const building = {
  version: 1,
  $description:
    'Fachada do prédio (tela "prédio"): módulo de andar repetível (MW × MH, repete na horizontal e na vertical), uma janela por sessão no ponto window.x/y com os 4 estados do contrato (off, active, needs-you, ended), cornija (roof), térreo com porta (ground) e letreiro com o símbolo (copiado de logos/source/symbol.json).',
  legend: {
    b: 'neutral.800',
    B: 'neutral.700',
    m: 'neutral.900',
    o: 'neutral.950',
    w: 'neutral.600',
    s: 'neutral.500',
    n: 'night.800',
    N: 'night.900',
    a: 'primary.300',
    A: 'primary.200',
    d: 'primary.600',
    D: 'primary.700',
    k: 'primary.800',
    y: 'primary.100',
    Y: 'primary.400',
    r: 'status.needs-you.400',
    R: 'status.needs-you.600',
    e: 'primary.800',
    E: 'primary.900',
    c: 'neutral.600',
    C: 'neutral.500',
    g: 'primary.400',
    ...symbolLegend,
  },
  module: { width: MW, height: MH, rows: module },
  window: {
    x: WX,
    y: WY,
    states: {
      off: { rows: windowRows(offPane) },
      active: { rows: windowRows(activePane) },
      'needs-you': {
        rows: windowRows(needsPane(true)),
        fps: 1.25,
        frames: [windowRows(needsPane(true)), windowRows(needsPane(false))],
      },
      ended: { rows: windowRows(endedPane) },
    },
  },
  roof: {
    height: 6,
    rows: [
      'o'.repeat(MW),
      'C'.repeat(MW),
      'c'.repeat(MW),
      'w'.repeat(MW),
      'o'.repeat(MW),
      'm'.repeat(MW),
    ],
  },
  ground: {
    height: 24,
    rows: Array.from({ length: 24 }, (_, y) =>
      Array.from({ length: MW }, (_, x) => (y === 0 ? 'w' : y === 1 ? 'o' : brick(x, y))).join(''),
    ),
    door: {
      x: 7,
      y: 6,
      rows: [
        'oooooooooooo',
        'owwwwwwwwwwo',
        'owaaaawaaaao',
        'owaAAawaAAao',
        'owaaaawaaaao',
        'owaaaawaaaao',
        'owdddwwddddo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'owDDDwwDDDDo',
        'osssssssssso',
      ],
    },
  },
  sign: {
    width: 30,
    height: 26,
    rows: Array.from({ length: 26 }, (_, y) =>
      Array.from({ length: 30 }, (_, x) =>
        x === 0 || y === 0 || x === 29 || y === 25
          ? 'o'
          : x === 1 || y === 1 || x === 28 || y === 24
            ? 'g'
            : 'o',
      ).join(''),
    ),
    symbol: {
      x: 3,
      y: 2,
      rows: symbol.rows.map((r) =>
        Array.from(r)
          .map((ch) => (ch === '.' ? '.' : (SYMBOL_MAP[ch] ?? '?')))
          .join(''),
      ),
    },
  },
};

await writeJson(pkgPath('pixel', 'ui', 'balloons.json'), balloons);
await writeJson(pkgPath('pixel', 'ui', 'status-icons.json'), statusIcons);
await writeJson(pkgPath('pixel', 'ui', 'scene-ui.json'), sceneUi);
await writeJson(pkgPath('pixel', 'ui', 'building.json'), building);
process.stdout.write('ui: balloons, status-icons, scene-ui, building\n');
