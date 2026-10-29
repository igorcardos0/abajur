// Renders the review previews (PNG) of the brand into docs/design/previews/marca/ and the waveform sheet into
// docs/design/previews/sons/. Logos are rendered from the real SVG files in logos/ (resvg), so the previews
// also prove the SVGs. Captions use the system UI font (Segoe UI); they are review material, not brand assets.
// Usage: node scripts/render-previews.ts

import { readFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';
import { lockup, loadSymbols, NAMES, readPalette, trim, wordGrid } from './lib/brand.ts';
import { pkgPath, repoPath, writeBinary } from './lib/io.ts';
import { hexAt } from './lib/palette-build.ts';
import { gridsToSvg, gridToRaster } from './lib/pixel.ts';
import { STEPS } from './lib/palette-spec.ts';
import { renderPreview, type SoundsDoc } from './lib/synth.ts';

const palette = readPalette();
const C = (path: string) => hexAt(palette, path);
const BG = C('neutral.950');
const TEXT = C('neutral.100');
const MUTED = C('neutral.400');
const FONT = 'Segoe UI';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function render(svg: string, file: string): void {
  const png = new Resvg(svg, {
    font: { loadSystemFonts: true, defaultFontFamily: FONT },
    shapeRendering: 0,
    textRendering: 1,
    imageRendering: 1,
  })
    .render()
    .asPng();
  writeBinary(repoPath(...file.split('/')), png);
  process.stdout.write(`${file}\n`);
}

function doc(width: number, height: number, body: string, bg = BG): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${String(width)}" height="${String(height)}" viewBox="0 0 ${String(width)} ${String(height)}">` +
    `<rect width="100%" height="100%" fill="${bg}"/>${body}</svg>`
  );
}

function text(
  x: number,
  y: number,
  s: string,
  opts: { size?: number; fill?: string; weight?: number; anchor?: string } = {},
): string {
  return `<text x="${String(x)}" y="${String(y)}" font-family="${FONT}" font-size="${String(opts.size ?? 14)}" font-weight="${String(opts.weight ?? 400)}" fill="${opts.fill ?? TEXT}" text-anchor="${opts.anchor ?? 'start'}">${esc(s)}</text>`;
}

interface SvgFile {
  readonly w: number;
  readonly h: number;
  readonly inner: string;
  readonly color: string | undefined;
}

/** Reads one of the published logo SVGs (viewBox and inner markup) to place it in a preview. */
function logo(file: string): SvgFile {
  const src = readFileSync(pkgPath('logos', file), 'utf8');
  const vb = /viewBox="0 0 (\d+) (\d+)"/.exec(src);
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(src)?.[1] ?? '';
  const color = /<svg[^>]*\scolor="([^"]+)"/.exec(src)?.[1];
  if (!vb) throw new Error(`no viewBox in ${file}`);
  return {
    w: Number(vb[1]),
    h: Number(vb[2]),
    inner: inner.replace(/<title>[\s\S]*?<\/title>/, ''),
    color,
  };
}

function place(
  svg: SvgFile,
  x: number,
  y: number,
  scale: number,
  extra = '',
  size?: { w: number; h: number },
): string {
  return (
    `<svg x="${String(x)}" y="${String(y)}" width="${String(size?.w ?? svg.w * scale)}" height="${String(size?.h ?? svg.h * scale)}" ` +
    `viewBox="0 0 ${String(svg.w)} ${String(svg.h)}" shape-rendering="crispEdges"${svg.color ? ` color="${svg.color}"` : ''} ${extra}>${svg.inner}</svg>`
  );
}

function pngImage(file: string, x: number, y: number, size: number): string {
  const data = readFileSync(pkgPath('app-icon', file)).toString('base64');
  return `<image x="${String(x)}" y="${String(y)}" width="${String(size)}" height="${String(size)}" image-rendering="optimizeSpeed" href="data:image/png;base64,${data}"/>`;
}

/** Procedural pixel-art backdrop standing in for "logo over a photo/scene" (no third-party images). */
function sceneBackdrop(x: number, y: number, w: number, h: number, px = 4): string {
  const parts: string[] = [];
  const rect = (rx: number, ry: number, rw: number, rh: number, fill: string) =>
    parts.push(
      `<rect x="${String(x + rx * px)}" y="${String(y + ry * px)}" width="${String(rw * px)}" height="${String(rh * px)}" fill="${fill}"/>`,
    );
  const cols = Math.ceil(w / px);
  const rows = Math.ceil(h / px);
  const wallH = Math.round(rows * 0.62);
  rect(0, 0, cols, wallH, C('primary.900'));
  for (let i = 0; i < cols; i += 6) rect(i, 0, 1, wallH, C('primary.950'));
  rect(0, wallH, cols, rows - wallH, C('primary.800'));
  for (let j = wallH + 3; j < rows; j += 4) rect(0, j, cols, 1, C('primary.900'));
  // windows with the night outside and a lit lamp glow
  for (let i = 8; i < cols - 20; i += 46) {
    rect(i, 6, 18, 14, C('night.600'));
    rect(i + 1, 7, 16, 12, C('night.900'));
    rect(i + 8, 7, 1, 12, C('night.600'));
    rect(i + 12, 9, 2, 2, C('primary.100'));
    rect(i + 30, wallH - 14, 7, 2, C('primary.200'));
    rect(i + 29, wallH - 12, 9, 2, C('primary.300'));
    rect(i + 33, wallH - 10, 1, 10, C('neutral.950'));
    rect(i + 24, wallH + 1, 20, 3, C('primary.600'));
    rect(i + 27, wallH + 2, 14, 2, C('primary.500'));
  }
  return `<g shape-rendering="crispEdges">${parts.join('')}</g>`;
}

// ---------------------------------------------------------------------------------------------------------
// 1. Naming comparison: the three proposals in the lettering, next to the symbol, on dark.
{
  const symbols = loadSymbols(palette);
  const scale = 6;
  const rowH = 22 * scale + 70;
  const width = 1200;
  const height = 120 + NAMES.length * rowH;
  let body = text(48, 64, 'Propostas de nome — lettering do logo ao lado do símbolo', {
    size: 28,
    weight: 600,
  });
  body += text(48, 94, 'Fundo neutral-950. Escala 6× (pixel nítido). A recomendada está marcada.', {
    size: 16,
    fill: MUTED,
  });
  NAMES.forEach((n, i) => {
    const grid = trim(lockup(symbols.color, wordGrid(n.display, TEXT)));
    const svg = gridsToSvg(grid.width, grid.height, [{ grid, x: 0, y: 0 }], { title: n.display });
    const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(svg)?.[1] ?? '';
    const y = 130 + i * rowH;
    body += place({ w: grid.width, h: grid.height, inner, color: undefined }, 48, y, scale);
    const tag = n.id === 'abajur' ? '  ·  recomendada' : '';
    body += text(48 + grid.width * scale + 40, y + 70, `${n.display}${tag}`, {
      size: 22,
      weight: 600,
      fill: n.id === 'abajur' ? C('primary.300') : TEXT,
    });
    body += text(
      48 + grid.width * scale + 40,
      y + 98,
      `arquivos: wordmark-${n.id}.svg · pasta de dados continua "Escritorio"`,
      { size: 14, fill: MUTED },
    );
  });
  render(doc(width, height, body), 'docs/design/previews/marca/naming-comparativo.png');
}

// 2. Every published logo SVG, on the background it is made for.
{
  const files: [string, string][] = [
    ['symbol.svg', BG],
    ['symbol-on-light.svg', C('neutral.50')],
    ['symbol-mono-light.svg', BG],
    ['symbol-mono-dark.svg', C('neutral.50')],
    ['logo-horizontal.svg', BG],
    ['logo-horizontal-on-light.svg', C('neutral.50')],
    ['logo-horizontal-mono-light.svg', BG],
    ['logo-horizontal-mono-dark.svg', C('neutral.50')],
    ['wordmark-abajur.svg', BG],
    ['wordmark-serao.svg', BG],
    ['wordmark-batente.svg', BG],
  ];
  const scale = 4;
  const cellW = 400;
  const cellH = 170;
  const cols = 3;
  const width = cols * cellW;
  const height = 80 + Math.ceil(files.length / cols) * cellH;
  let body = text(24, 48, 'Versões do logo (render dos SVGs publicados, 4×)', {
    size: 24,
    weight: 600,
  });
  files.forEach(([file, bg], i) => {
    const x = (i % cols) * cellW;
    const y = 70 + Math.floor(i / cols) * cellH;
    const svg = logo(file);
    body += `<rect x="${String(x + 12)}" y="${String(y)}" width="${String(cellW - 24)}" height="${String(cellH - 16)}" rx="8" fill="${bg}" stroke="${C('neutral.700')}"/>`;
    body += place(svg, x + 12 + Math.round((cellW - 24 - svg.w * scale) / 2), y + 16, scale);
    body += text(x + cellW / 2, y + cellH - 30, file, {
      size: 13,
      anchor: 'middle',
      fill: bg === BG ? MUTED : C('neutral.700'),
    });
  });
  render(doc(width, height, body), 'docs/design/previews/marca/logo-versoes.png');
}

// 3. Backgrounds: dark, surface, raised, light, amber and the illustrated scene.
{
  const horizontal = logo('logo-horizontal.svg');
  const onLight = logo('logo-horizontal-on-light.svg');
  const monoDark = logo('logo-horizontal-mono-dark.svg');
  const scale = 4;
  const w = horizontal.w * scale + 96;
  const h = horizontal.h * scale + 80;
  const cases: [string, string, SvgFile | 'scene'][] = [
    ['neutral-950 (fundo do app)', BG, horizontal],
    ['neutral-900 (superfície)', C('neutral.900'), horizontal],
    ['neutral-800 (elevado)', C('neutral.800'), horizontal],
    ['neutral-50 (claro) · versão on-light', C('neutral.50'), onLight],
    ['primary-400 (âmbar) · versão mono-dark', C('primary.400'), monoDark],
    ['sobre a cena (ilustração) · versão padrão', BG, 'scene'],
  ];
  const width = 2 * (w + 24) + 24;
  const height = 80 + 3 * (h + 44);
  let body = text(24, 48, 'Logo sobre fundos (4×)', { size: 24, weight: 600 });
  cases.forEach(([label, bg, svg], i) => {
    const x = 24 + (i % 2) * (w + 24);
    const y = 70 + Math.floor(i / 2) * (h + 44);
    body += `<rect x="${String(x)}" y="${String(y)}" width="${String(w)}" height="${String(h)}" fill="${bg}"/>`;
    if (svg === 'scene') {
      body += sceneBackdrop(x, y, w, h);
      body += place(horizontal, x + 48, y + 40, scale);
    } else body += place(svg, x + 48, y + 40, scale);
    body += text(x, y + h + 22, label, { size: 14, fill: MUTED });
  });
  render(doc(width, height, body), 'docs/design/previews/marca/logo-fundos.png');
}

// 4. Sizes: the symbol at 1×–4× and the hinted app icon sizes, on dark, light and scene.
{
  const symbol = logo('symbol.svg');
  const onLight = logo('symbol-on-light.svg');
  const sizes = [16, 24, 32, 48, 64];
  const width = 1100;
  const rowH = 150;
  let body = text(
    24,
    44,
    'Tamanhos: ícone pixel-hinted (16–64 px, 100 %) e símbolo SVG em 1×–4× (22–88 px)',
    { size: 22, weight: 600 },
  );
  const rows: [string, string, SvgFile][] = [
    ['fundo escuro', BG, symbol],
    ['fundo claro', C('neutral.50'), onLight],
    ['sobre a cena', 'scene', symbol],
  ];
  rows.forEach(([label, bg, svg], r) => {
    const y = 70 + r * rowH;
    if (bg === 'scene') body += sceneBackdrop(24, y, width - 48, rowH - 20);
    else
      body += `<rect x="24" y="${String(y)}" width="${String(width - 48)}" height="${String(rowH - 20)}" fill="${bg}"/>`;
    let x = 48;
    for (const s of sizes) {
      body += pngImage(`app-icon-${String(s)}.png`, x, y + 100 - s, s);
      x += s + 24;
    }
    x += 24;
    for (const k of [1, 2, 3, 4]) {
      body += place(svg, x, y + 108 - svg.h * k, k);
      x += svg.w * k + 24;
    }
    body += text(width - 40, y + 24, label, {
      size: 13,
      anchor: 'end',
      fill: bg === C('neutral.50') ? C('neutral.700') : MUTED,
    });
  });
  render(doc(width, 70 + rows.length * rowH, body), 'docs/design/previews/marca/logo-tamanhos.png');
}

// 5. Construction grid and clear space.
{
  const symbols = loadSymbols(palette);
  const z = 20;
  const s = trim(symbols.color);
  const gridSvg = gridsToSvg(s.width, s.height, [{ grid: s, x: 0, y: 0 }], { title: 'grid' });
  const inner = /<svg[^>]*>([\s\S]*)<\/svg>/.exec(gridSvg)?.[1] ?? '';
  const ox = 48;
  const oy = 90;
  let body = text(
    24,
    44,
    'Construção: grid de 24 × 22 px, linhas isométricas 2:1 (2 px na horizontal para 1 px na vertical)',
    { size: 20, weight: 600 },
  );
  body += place({ w: s.width, h: s.height, inner, color: undefined }, ox, oy, z);
  const lines: string[] = [];
  for (let i = 0; i <= s.width; i++)
    lines.push(
      `<line x1="${String(ox + i * z)}" y1="${String(oy)}" x2="${String(ox + i * z)}" y2="${String(oy + s.height * z)}"/>`,
    );
  for (let j = 0; j <= s.height; j++)
    lines.push(
      `<line x1="${String(ox)}" y1="${String(oy + j * z)}" x2="${String(ox + s.width * z)}" y2="${String(oy + j * z)}"/>`,
    );
  body += `<g stroke="${C('neutral.600')}" stroke-width="1" opacity="0.55">${lines.join('')}</g>`;
  // 2:1 guides along the wall tops and the floor edges
  const g = (x1: number, y1: number, x2: number, y2: number) =>
    `<line x1="${String(ox + x1 * z)}" y1="${String(oy + y1 * z)}" x2="${String(ox + x2 * z)}" y2="${String(oy + y2 * z)}"/>`;
  body += `<g stroke="${C('primary.300')}" stroke-width="2" stroke-dasharray="6 4">${g(12, 0, 0, 6)}${g(12, 0, 24, 6)}${g(12, 10, 0, 16)}${g(12, 10, 24, 16)}${g(0, 16, 12, 22)}${g(24, 16, 12, 22)}${g(12, 0, 12, 10)}</g>`;
  // clear space panel
  const lock = logo('logo-horizontal.svg');
  const k = 6;
  const u = 8; // clear space = 8 grid px (x-height of the lettering)
  const px0 = ox + s.width * z + 80;
  const py0 = oy + 40;
  body += text(
    px0,
    oy - 20,
    'Área de proteção: 8 px de grid (= altura-x do lettering) em todos os lados',
    { size: 15, fill: MUTED },
  );
  body += `<rect x="${String(px0)}" y="${String(py0)}" width="${String((lock.w + 2 * u) * k)}" height="${String((lock.h + 2 * u) * k)}" fill="none" stroke="${C('status.needs-you.400')}" stroke-width="2" stroke-dasharray="8 6"/>`;
  body += `<rect x="${String(px0 + u * k)}" y="${String(py0 + u * k)}" width="${String(lock.w * k)}" height="${String(lock.h * k)}" fill="none" stroke="${C('neutral.600')}" stroke-width="1"/>`;
  body += place(lock, px0 + u * k, py0 + u * k, k);
  body += `<rect x="${String(px0)}" y="${String(py0)}" width="${String(u * k)}" height="${String(u * k)}" fill="${C('status.needs-you.400')}" opacity="0.25"/>`;
  body += text(px0 + 4, py0 + u * k + 16, 'x', { size: 13, fill: C('status.needs-you.300') });
  const width = px0 + (lock.w + 2 * u) * k + 48;
  render(
    doc(width, oy + s.height * z + 48, body),
    'docs/design/previews/marca/logo-construcao.png',
  );
}

// 6. Forbidden uses.
{
  const h = logo('logo-horizontal.svg');
  const sym = logo('symbol.svg');
  const k = 3;
  const cellW = 330;
  const cellH = 190;
  const cases: [string, string][] = [
    [
      'Distorcer (esticar ou achatar)',
      place(h, 20, 40, k, 'preserveAspectRatio="none"', {
        w: Math.round(h.w * k * 1.35),
        h: Math.round(h.h * k * 0.7),
      }),
    ],
    [
      'Recolorir fora da paleta',
      place(
        { ...h, inner: h.inner.replace(/fill="#[0-9a-f]{3,6}"/g, 'fill="#3fbf3f"') },
        20,
        40,
        k,
      ),
    ],
    [
      'Sombra projetada',
      `<filter id="sh"><feDropShadow dx="6" dy="6" stdDeviation="3" flood-color="#000" flood-opacity="0.9"/></filter>${place(h, 20, 40, k, 'filter="url(#sh)"')}`,
    ],
    [
      'Contorno ou traço em volta',
      place(
        h,
        20,
        40,
        k,
        `style="outline:none" stroke="${C('primary.300')}" stroke-width="1.2"`,
      ).replace(/<path /g, `<path stroke="${C('primary.300')}" stroke-width="0.6" `),
    ],
    ['Girar ou inclinar', `<g transform="rotate(-12 160 90)">${place(h, 20, 40, k)}</g>`],
    [
      'Escala não inteira com suavização',
      `<image x="20" y="40" width="${String(Math.round(h.w * 2.37))}" height="${String(Math.round(h.h * 2.37))}" image-rendering="optimizeQuality" href="data:image/png;base64,${Buffer.from(new Resvg(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${String(h.w)} ${String(h.h)}" width="${String(h.w)}" height="${String(h.h)}">${h.inner}</svg>`).render().asPng()).toString('base64')}"/>`,
    ],
    [
      'Gradiente ou efeito de brilho',
      `<linearGradient id="gr" x1="0" x2="1"><stop offset="0" stop-color="#ff4fd8"/><stop offset="1" stop-color="#3ff"/></linearGradient>${place({ ...h, inner: h.inner.replace(/fill="#[0-9a-f]{3,6}"/g, 'fill="url(#gr)"') }, 20, 40, k)}`,
    ],
    [
      'Fundo sem contraste (âmbar sob o logo colorido)',
      `<rect x="10" y="30" width="${String(cellW - 40)}" height="${String(cellH - 70)}" fill="${C('primary.600')}"/>${place(h, 20, 40, k)}`,
    ],
    [
      'Reorganizar o lockup (nome acima do símbolo)',
      `${place(logo('wordmark-abajur.svg'), 40, 34, 2)}${place(sym, 70, 66, 3)}`,
    ],
  ];
  const cols = 3;
  const width = cols * cellW + 24;
  const height = 70 + Math.ceil(cases.length / cols) * cellH;
  let body = text(24, 44, 'Usos proibidos', { size: 24, weight: 600 });
  cases.forEach(([label, content], i) => {
    const x = 12 + (i % cols) * cellW;
    const y = 64 + Math.floor(i / cols) * cellH;
    body += `<svg x="${String(x)}" y="${String(y)}" width="${String(cellW - 12)}" height="${String(cellH - 12)}"><rect width="100%" height="100%" rx="8" fill="${C('neutral.900')}"/>${content}`;
    body += `<g stroke="${C('status.error.400')}" stroke-width="4" stroke-linecap="round"><line x1="${String(cellW - 52)}" y1="14" x2="${String(cellW - 28)}" y2="38"/><line x1="${String(cellW - 28)}" y1="14" x2="${String(cellW - 52)}" y2="38"/></g>`;
    body += `${text(14, cellH - 26, label, { size: 13, fill: C('neutral.200') })}</svg>`;
  });
  render(doc(width, height, body), 'docs/design/previews/marca/usos-proibidos.png');
}

// 7. Windows 11 taskbar (dark and light), 100 % and 4× nearest neighbor.
{
  const sizes = [16, 24, 32, 48];
  const bars: [string, string, string, string][] = [
    ['Barra de tarefas escura (aprox. #202020)', '#202020', '#2d2d2d', '#ffffff'],
    ['Barra de tarefas clara (aprox. #f3f3f3)', '#f3f3f3', '#e5e5e5', '#1a1a1a'],
  ];
  const width = 1500;
  const rowH = 280;
  let body = text(
    24,
    44,
    'Ícone do app na barra de tarefas do Windows 11 — 100 % e ampliado 4× (vizinho mais próximo)',
    { size: 22, weight: 600 },
  );
  bars.forEach(([label, bar, pill, fg], r) => {
    const y = 74 + r * rowH;
    body += text(24, y + 16, label, { size: 14, fill: MUTED });
    // 100 % bar (48 px tall, like Windows 11 at 100 % scaling)
    body += `<rect x="24" y="${String(y + 20)}" width="420" height="64" fill="${bar}"/>`;
    let x = 44;
    for (const s of sizes) {
      const p = Math.min(s + 12, 60);
      body += `<rect x="${String(x + s / 2 - p / 2)}" y="${String(y + 52 - p / 2)}" width="${String(p)}" height="${String(p)}" rx="4" fill="${pill}"/>`;
      body += pngImage(`app-icon-${String(s)}.png`, x, y + 52 - s / 2, s);
      body += `<text x="${String(x + s / 2)}" y="${String(y + 92)}" font-family="${FONT}" font-size="11" fill="${MUTED}" text-anchor="middle">${String(s)}</text>`;
      x += s + 40;
    }
    // 4× zoom
    let zx = 480;
    body += `<rect x="472" y="${String(y + 28)}" width="${String(width - 496)}" height="${String(48 * 4 + 16)}" fill="${bar}"/>`;
    for (const s of sizes) {
      body += pngImage(`app-icon-${String(s)}.png`, zx, y + 36 + ((48 - s) * 4) / 2, s * 4);
      body += `<text x="${String(zx + s * 2)}" y="${String(y + 36 + 48 * 4 - 4)}" font-family="${FONT}" font-size="12" fill="${fg}" text-anchor="middle" opacity="0.6">${String(s)} px × 4</text>`;
      zx += s * 4 + 36;
    }
  });
  render(
    doc(width, 74 + bars.length * rowH, body),
    'docs/design/previews/marca/app-icon-taskbar.png',
  );
}

// 8. Palette sheet.
{
  const families: string[] = ['neutral', 'primary', 'phosphor', 'night'];
  for (const a of [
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
  ])
    families.push(`area.${a}`);
  for (const s of [
    'working',
    'thinking',
    'idle',
    'paused',
    'stopped',
    'error',
    'delivered',
    'needs-you',
  ])
    families.push(`status.${s}`);
  const sw = 78;
  const rowH = 46;
  const left = 170;
  const width = left + STEPS.length * sw + 24;
  let body = text(
    24,
    40,
    'Paleta (OKLCH → sRGB). Tom-base das áreas e estados = 400; texto = 300.',
    { size: 20, weight: 600 },
  );
  STEPS.forEach((st, i) => {
    body += text(left + i * sw + sw / 2, 70, st, { size: 12, anchor: 'middle', fill: MUTED });
  });
  families.forEach((f, r) => {
    const y = 80 + r * rowH;
    body += text(24, y + 26, f, { size: 13 });
    STEPS.forEach((st, i) => {
      const hex = C(`${f}.${st}`);
      body += `<rect x="${String(left + i * sw)}" y="${String(y)}" width="${String(sw - 4)}" height="${String(rowH - 6)}" fill="${hex}" ${st === '400' && r >= 4 ? `stroke="${TEXT}" stroke-width="2"` : ''}/>`;
      body += `<text x="${String(left + i * sw + sw / 2 - 2)}" y="${String(y + 34)}" font-family="Consolas" font-size="10" fill="${Number(st) <= 400 ? C('neutral.950') : C('neutral.100')}" text-anchor="middle">${hex}</text>`;
    });
  });
  render(
    doc(width, 80 + families.length * rowH + 20, body),
    'docs/design/previews/marca/paleta.png',
  );
}

// 9. Waveforms of the sound previews.
{
  const sounds = JSON.parse(readFileSync(pkgPath('sounds', 'sounds.json'), 'utf8')) as SoundsDoc;
  const entries = Object.entries(sounds.sounds);
  const width = 1200;
  const rowH = 110;
  let body = text(24, 40, 'Formas de onda dos WAVs de escuta (escala de pico comum: ±0 dBFS)', {
    size: 20,
    weight: 600,
  });
  entries.forEach(([id, sound], r) => {
    const samples = renderPreview(sound, sounds.sampleRate);
    const y = 64 + r * rowH;
    const w = width - 220;
    const mid = y + rowH / 2 - 6;
    body += `<rect x="200" y="${String(y)}" width="${String(w)}" height="${String(rowH - 12)}" fill="${C('neutral.900')}"/>`;
    body += `<line x1="200" y1="${String(mid)}" x2="${String(200 + w)}" y2="${String(mid)}" stroke="${C('neutral.700')}"/>`;
    const amp = (rowH - 16) / 2;
    const cols: string[] = [];
    const per = Math.max(1, Math.floor(samples.length / w));
    for (let i = 0; i < w; i++) {
      let mx = 0;
      for (let j = i * per; j < Math.min(samples.length, (i + 1) * per); j++)
        mx = Math.max(mx, Math.abs(samples[j] ?? 0));
      const hgt = Math.max(1, mx * amp);
      cols.push(
        `<rect x="${String(200 + i)}" y="${(mid - hgt).toFixed(1)}" width="1" height="${(hgt * 2).toFixed(1)}"/>`,
      );
    }
    body += `<g fill="${C(sound.bus === 'ui' ? 'primary.400' : sound.bus === 'cena' ? 'phosphor.400' : 'night.400')}">${cols.join('')}</g>`;
    body += text(24, y + 40, id, { size: 15, weight: 600 });
    body += text(24, y + 62, `${sound.bus} · ${String(sound.preview.durationMs)} ms`, {
      size: 12,
      fill: MUTED,
    });
  });
  render(
    doc(width, 64 + entries.length * rowH + 10, body),
    'docs/design/previews/sons/formas-de-onda.png',
  );
}

// Logo previews of each SVG at 1:1 for pixel inspection (used by the tests too).
{
  const symbols = loadSymbols(palette);
  const raster = gridToRaster(trim(symbols.color), 8);
  writeBinary(repoPath('docs', 'design', 'previews', 'marca', 'symbol-8x.png'), raster.toPng());
  process.stdout.write('docs/design/previews/marca/symbol-8x.png\n');
}
