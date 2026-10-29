// Renders every pixel-art preview PNG in docs/design/previews/pixel/ with the reference compositor
// (src/pixel/**): the same code the office engine calls. Labels use the Escritorio Pixel font. Nothing here is
// drawn by another path: this script only arranges composed images on a sheet.
// Usage: node scripts/preview-pixel.ts [only]   (only = contact | anim | scene | objects | icons | building | font)

import { PNG } from 'pngjs';
import {
  ANIM_IDS,
  animationData,
  composeBadge,
  composeBalloon,
  composeBuilding,
  composeBuildingWindow,
  composeCharacterFrame,
  composeObject,
  composePortrait,
  composeScene,
  composeSelectionRing,
  composeStatusIcon,
  composeZzz,
  coveredCharacters,
  DIRS,
  frameInfo,
  layoutData,
  lightingAt,
  objectDef,
  objectIds,
  objectParts,
  type AnimId,
  type Dir,
  type PixelImage,
  recipeFor,
  renderPixelText,
  type SceneActor,
  type SceneOverlay,
  STATUS_IDS,
  TEAM_AGENTS,
} from '../src/pixel/index.ts';
import {
  blit,
  createImage,
  fillRect,
  freeze,
  type MutableImage,
  opaqueBounds,
  parseHex,
} from '../src/pixel/image.ts';
import { hexOf } from '../src/pixel/palette.ts';
import { repoPath, writeBinary } from './lib/io.ts';

const OUT = (name: string) => repoPath('docs', 'design', 'previews', 'pixel', name);
const only = process.argv[2];
const want = (k: string) => only === undefined || only === k;
const BG = parseHex(hexOf('neutral.900'));
const BG_DARK = parseHex(hexOf('neutral.950'));

function save(name: string, img: MutableImage | PixelImage): void {
  const png = new PNG({ width: img.width, height: img.height });
  png.data = Buffer.from(img.data);
  writeBinary(OUT(name), PNG.sync.write(png, { colorType: 6 }));
  process.stdout.write(`${name}: ${String(img.width)} × ${String(img.height)}\n`);
}

function label(
  img: MutableImage,
  text: string,
  x: number,
  y: number,
  scale: number,
  color = 'neutral.100',
): number {
  const t = renderPixelText(text, { color });
  blit(img, t, x, y, scale);
  return t.width * scale;
}

const AREA_ORDER = [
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
const AREA_LABEL: Record<string, string> = {
  techlead: 'TechLead',
  frontend: 'Frontend',
  backend: 'Backend',
  dados: 'Dados',
  infra: 'Infra',
  design: 'Design',
  qa: 'QA',
  seguranca: 'Segurança',
  mobile: 'Mobile',
  video: 'Vídeo',
  social: 'Mídia Social',
};

// ---------------------------------------------------------------------------------------------------------
// contact-sheet.png

function contactSheet(): void {
  const S = 4;
  const cellW = (24 * 2 + 16 + 6) * S + 40;
  const cellH = 40 * S + 70;
  const groups: { title: string; color: string; agents: { name: string; instance?: number }[] }[] =
    AREA_ORDER.map((a) => ({
      title: AREA_LABEL[a] ?? a,
      color: `area.${a}.300`,
      agents: TEAM_AGENTS.filter((n) => recipeFor(n).area === a).map((name) => ({ name })),
    }));
  groups.push({
    title: 'Visitantes',
    color: 'neutral.300',
    agents: [
      { name: 'general-purpose' },
      { name: 'Explore' },
      { name: 'statusline-setup' },
      { name: 'frontend-ui', instance: 2 },
    ],
  });
  const left = 260;
  const img = createImage(left + 4 * cellW + 20, 60 + groups.length * cellH, 0, 0);
  fillRect(img, 0, 0, img.width, img.height, BG);
  label(
    img,
    'Contact sheet: idle SE, idle NE, retrato 16 × 16, crachá (todos a 4×)',
    20,
    16,
    2,
    'neutral.300',
  );
  groups.forEach((g, gi) => {
    const y = 60 + gi * cellH;
    fillRect(img, 10, y - 6, img.width - 20, 1, parseHex(hexOf('neutral.800')));
    label(img, g.title, 20, y + 20, 3, g.color);
    g.agents.forEach((a, ai) => {
      const x = left + ai * cellW;
      blit(img, composeCharacterFrame(a.name, 'idle', 'SE', 0), x, y, S);
      blit(img, composeCharacterFrame(a.name, 'idle', 'NE', 0), x + 24 * S, y, S);
      const portrait = composePortrait(a.name);
      fillRect(img, x + 48 * S + 4, y + 4 * S - 4, 16 * S + 8, 16 * S + 8, BG_DARK);
      blit(img, portrait, x + 48 * S + 8, y + 4 * S, S);
      const badge = composeBadge(a.name, a.instance ?? 1);
      blit(img, badge, x + 48 * S + 8, y + 24 * S, 2);
      const tech = a.instance ? `${a.name} (instância ${String(a.instance)})` : a.name;
      label(img, tech, x, y + 40 * S + 8, 2, 'neutral.300');
      const r = recipeFor(a.name);
      const desc = `${r.role} · ${r.hairStyle} · ${r.hairColor} · pele ${r.skin}`;
      label(img, desc, x, y + 40 * S + 34, 1, 'neutral.400');
      const acc = r.accessories.join(', ') || 'sem acessório';
      label(
        img,
        `${r.outfit}${r.leadPiece ? ` + ${r.leadPiece}` : ''} · ${acc}`,
        x,
        y + 40 * S + 48,
        1,
        'neutral.400',
      );
    });
  });
  save('contact-sheet.png', img);
}

// ---------------------------------------------------------------------------------------------------------
// animations-<agent>.png

function animationSheet(agent: string): void {
  const S = 4;
  const fw = 25 * S;
  const rowH = 40 * S + 34;
  const maxFrames = 8;
  const left = 30;
  const img = createImage(left + 4 * (maxFrames * fw + 24), 70 + ANIM_IDS.length * rowH + 60, 0, 0);
  fillRect(img, 0, 0, img.width, img.height, BG);
  label(
    img,
    `Animações de ${agent}: 13 animações × 4 direções (SW e NW = espelho de SE e NE), a 4×`,
    left,
    14,
    2,
    'neutral.300',
  );
  DIRS.forEach((d, di) => {
    const x = left + di * (maxFrames * fw + 24);
    const mirrored = d === 'SW' || d === 'NW';
    label(
      img,
      mirrored ? `${d} (espelho de ${animationData.mirror[d]})` : d,
      x,
      44,
      2,
      mirrored ? 'neutral.400' : 'primary.300',
    );
  });
  ANIM_IDS.forEach((anim, ai) => {
    const y = 70 + ai * rowH;
    const def = animationData.anims[anim];
    const info = frameInfo(anim, 'SE', 0);
    const ev = info.events.map((e) => `${e.event}@${String(e.frame)}`).join(' ');
    const head = `${anim} · ${String(info.frameCount)} quadros · ${String(info.fps)} fps · ${def.loop ? 'loop' : 'uma vez'} · ${def.essential ? 'essencial' : 'decorativa'} · ${info.posture}${ev ? ` · ${ev}` : ''}${def.reduced ? ' · reduzida: 2 quadros' : ''}`;
    label(img, head, left, y, 1, 'neutral.300');
    DIRS.forEach((d, di) => {
      const x0 = left + di * (maxFrames * fw + 24);
      const n = frameInfo(anim, d, 0).frameCount;
      for (let f = 0; f < n; f++) {
        fillRect(img, x0 + f * fw, y + 12, 24 * S, 40 * S, BG_DARK);
        blit(img, composeCharacterFrame(agent, anim, d, f), x0 + f * fw, y + 12, S);
      }
    });
  });
  save(`animations-${agent}.png`, img);
}

// ---------------------------------------------------------------------------------------------------------
// scene-*.png

interface ActorPlan {
  anim: AnimId;
  balloon?: {
    kind: 'speech' | 'thought' | 'status';
    text?: string;
    status?: (typeof STATUS_IDS)[number];
  };
  at?: { x: number; y: number; dir: Dir };
  zzz?: boolean;
}

const PLAN: Record<string, ActorPlan> = {
  techlead: {
    anim: 'type',
    balloon: { kind: 'speech', text: 'Delegando ao frontend-ui', status: 'working' },
  },
  'lead-frontend': { anim: 'think', balloon: { kind: 'thought', text: 'Pensando…' } },
  'frontend-ui': { anim: 'type' },
  'frontend-performance-seo': { anim: 'read' },
  'frontend-cro-analytics': { anim: 'sleep', zzz: true },
  'lead-backend': { anim: 'type' },
  'backend-api': { anim: 'carry', at: { x: 8.5, y: 12.5, dir: 'NE' } },
  'backend-dados-cache': {
    anim: 'type',
    balloon: { kind: 'speech', text: 'Rodando testes', status: 'working' },
  },
  'backend-async-integracoes': { anim: 'error', balloon: { kind: 'status', status: 'error' } },
  'lead-dados': { anim: 'paused', balloon: { kind: 'status', status: 'paused' } },
  'dados-modelagem': { anim: 'type' },
  'dados-pipelines': { anim: 'read' },
  'dados-warehouse-qualidade': { anim: 'type' },
  'lead-infra': { anim: 'wave', balloon: { kind: 'status', status: 'needs-you' } },
  'infra-iac-cloud': { anim: 'type' },
  'infra-kubernetes-escala': { anim: 'think', balloon: { kind: 'thought' } },
  'infra-cicd-observabilidade': { anim: 'type' },
  'lead-design': { anim: 'sit' },
  'design-marca-artes': { anim: 'type' },
  'design-icones-fontes': {
    anim: 'handover',
    at: { x: 2.5, y: 17.5, dir: 'SE' },
    balloon: { kind: 'status', status: 'delivered' },
  },
  'design-ux-ui': { anim: 'read' },
  'lead-qa': { anim: 'type' },
  'qa-unit-integracao': {
    anim: 'type',
    balloon: { kind: 'speech', text: 'Lendo PLANO.md', status: 'working' },
  },
  'qa-e2e-visual-a11y': { anim: 'think' },
  'qa-performance-carga': { anim: 'sleep', zzz: true },
  'lead-seguranca': { anim: 'read' },
  'seguranca-codigo': { anim: 'type' },
  'seguranca-auth-dados': { anim: 'type' },
  'seguranca-infra-supplychain': { anim: 'paused' },
  'lead-mobile': { anim: 'type' },
  'mobile-app': {
    anim: 'type',
    balloon: { kind: 'speech', text: 'Editando page.tsx', status: 'working' },
  },
  'mobile-dados-offline': { anim: 'error' },
  'mobile-release-eas': { anim: 'read' },
};

function sceneActors(): {
  actors: SceneActor[];
  overlays: SceneOverlay[];
  states: Record<string, string>;
} {
  const actors: SceneActor[] = [];
  const overlays: SceneOverlay[] = [];
  const states: Record<string, string> = {};
  const place = (
    agent: string,
    x: number,
    y: number,
    dir: Dir,
    anim: AnimId,
    frame: number,
    plan?: ActorPlan,
    opts?: SceneActor['opts'],
  ) => {
    actors.push({ agent, x, y, anim, dir, frame, ...(opts ? { opts } : {}) });
    const fr = composeCharacterFrame(agent, anim, dir, frame, opts);
    const top = (opaqueBounds(fr)?.y ?? 0) - fr.anchor.y;
    const badge = composeBadge(agent);
    const badgeDy = top - 1;
    overlays.push({ image: badge, x, y, dy: badgeDy, layer: 'top' });
    if (plan?.balloon) {
      const b = composeBalloon(plan.balloon.kind, {
        ...(plan.balloon.text !== undefined ? { text: plan.balloon.text } : {}),
        ...(plan.balloon.status !== undefined ? { status: plan.balloon.status } : {}),
        frame,
      });
      overlays.push({ image: b, x, y, dy: badgeDy - badge.height - 1, layer: 'top' });
    }
    if (plan?.zzz)
      overlays.push({ image: composeZzz(frame), x, y, dx: 6, dy: top - 2, layer: 'top' });
  };
  for (const [agent, seat] of Object.entries(layoutData.seats)) {
    const plan = PLAN[agent] ?? { anim: 'type' };
    const frame = (agent.length * 7) % 8;
    if (plan.at) {
      place(
        agent,
        plan.at.x,
        plan.at.y,
        plan.at.dir,
        plan.anim,
        plan.anim === 'handover' ? 1 : frame,
        plan,
      );
      states[seat.crt] = 'on';
    } else {
      place(agent, seat.x + 0.5, seat.y + 0.5, seat.dir, plan.anim, frame, plan);
      if (plan.anim === 'sleep') states[seat.crt] = 'off';
      if (plan.anim === 'error') states[seat.crt] = 'error';
      if (plan.anim === 'paused' || plan.anim === 'sit') states[seat.crt] = 'on';
    }
  }
  // The lead-design receives the report (selection ring on the delivering agent).
  overlays.unshift({ image: composeSelectionRing(), x: 2.5, y: 17.5, layer: 'floor' });
  // Board content (RF-11): the engine writes the wave and the tasks with the pixel font in the content area.
  const boardObj = layoutData.objects.find((o) => o.id === layoutData.board);
  const content = boardObj ? objectDef(boardObj.object).content : undefined;
  if (boardObj && content) {
    ['Onda 0 · design', '• Marca ok', '• Ícones…'].forEach((line, i) => {
      overlays.push({
        image: renderPixelText(line, { color: content.color }),
        x: boardObj.x,
        y: boardObj.y,
        dx: content.x,
        dy: content.y + i * 11,
        layer: 'top',
      });
    });
  }
  const v = layoutData.visitors.seats;
  const v0 = v[1];
  const v1 = v[4];
  if (v0) place('general-purpose', v0.x + 0.5, v0.y + 0.5, v0.dir, 'sit', 0);
  if (v1) place('Explore', v1.x + 0.5, v1.y + 0.5, v1.dir, 'think', 0);
  return { actors, overlays, states };
}

function scenes(): void {
  const { actors, overlays, states } = sceneActors();
  const shots: [string, ReturnType<typeof lightingAt>][] = [
    ['scene-night.png', lightingAt('night')],
    ['scene-day.png', lightingAt('day')],
    ['scene-dusk.png', lightingAt(17 * 60 + 30)],
    ['scene-dawn.png', lightingAt(6 * 60)],
  ];
  for (const [name, band] of shots) {
    const bandStates = { ...states };
    if (band.lights.lamp === 0)
      for (const o of layoutData.objects)
        if (objectDef(o.object).category === 'lamp') bandStates[o.id] = 'off';
    save(
      name,
      composeScene({
        lighting: band,
        actors,
        overlays,
        states: bandStates,
        zoom: 2,
        margin: 8,
        objectFrame: 1,
      }),
    );
  }
}

// ---------------------------------------------------------------------------------------------------------
// objects.png

function objects(): void {
  const S = 3;
  const items: { title: string; img: PixelImage[] }[] = [];
  for (const id of objectIds()) {
    const def = objectDef(id);
    for (const [face, f] of Object.entries(def.faces)) {
      for (const state of Object.keys(f.states)) {
        const parts = objectParts(id, face, state);
        const frames = Math.max(...parts.map((p) => p.frames));
        const imgs: PixelImage[] = [];
        for (let fr = 0; fr < Math.min(frames, 4); fr++) {
          // Parts drawn in depth order on one canvas (seat, sitter would go here, back).
          const ps = [...parts].sort((a, b) => a.depthBias - b.depthBias);
          const layers = ps.map((p) => composeObject(id, { face, state, part: p.name, frame: fr }));
          const minX = Math.min(...layers.map((l) => -l.anchor.x));
          const minY = Math.min(...layers.map((l) => -l.anchor.y));
          const maxX = Math.max(...layers.map((l) => l.width - l.anchor.x));
          const maxY = Math.max(...layers.map((l) => l.height - l.anchor.y));
          const c = createImage(maxX - minX, maxY - minY, -minX, -minY);
          for (const l of layers) blit(c, l, c.anchor.x - l.anchor.x, c.anchor.y - l.anchor.y);
          imgs.push(freeze(c));
        }
        items.push({
          title: `${id} · ${face} · ${state}${frames > 1 ? ` · ${String(frames)} q` : ''}`,
          img: imgs,
        });
      }
    }
  }
  const colW = 300;
  const cols = 6;
  const rows: { y: number; h: number }[] = [];
  let y = 50;
  for (let i = 0; i < items.length; i += cols) {
    const slice = items.slice(i, i + cols);
    const h = Math.max(...slice.map((it) => Math.max(...it.img.map((m) => m.height)) * S)) + 40;
    rows.push({ y, h });
    y += h + 10;
  }
  const img = createImage(cols * colW + 20, y + 10, 0, 0);
  fillRect(img, 0, 0, img.width, img.height, BG);
  label(
    img,
    'Catálogo de objetos (todas as faces, estados e quadros), a 3×; luz da noite',
    20,
    14,
    2,
    'neutral.300',
  );
  items.forEach((it, i) => {
    const r = rows[Math.floor(i / cols)];
    if (!r) return;
    const x = 10 + (i % cols) * colW;
    label(img, it.title, x, r.y, 1, 'neutral.300');
    let xx = x;
    for (const m of it.img) {
      const scale = m.width * S * it.img.length > colW - 10 ? 2 : S;
      blit(img, m, xx, r.y + 14, scale);
      xx += m.width * scale + 4;
    }
  });
  save('objects.png', img);
}

// ---------------------------------------------------------------------------------------------------------
// status-icons.png

function statusIcons(): void {
  const img = createImage(1500, 560, 0, 0);
  fillRect(img, 0, 0, img.width, img.height, BG_DARK);
  label(
    img,
    'Ícones de estado em pixel (9 × 9) a 1×, 2×, 3× e 4×, e nos balões (2×)',
    20,
    14,
    2,
    'neutral.300',
  );
  STATUS_IDS.forEach((s, i) => {
    const x = 20 + i * 180;
    label(img, s, x, 50, 2, `status.${s}.300`);
    let yy = 80;
    for (const k of [1, 2, 3, 4]) {
      blit(img, composeStatusIcon(s, 0), x, yy, k);
      yy += 9 * k + 10;
    }
    if (s === 'needs-you') {
      blit(img, composeStatusIcon(s, 1), x + 50, 80 + 9 + 10 + 18 + 10, 3);
      label(img, 'q0 halo · q1 (alfa 60 %)', x, yy, 1, 'neutral.400');
    }
    blit(img, composeBalloon('status', { status: s }), x, 330, 2);
  });
  const samples: [string, 'speech' | 'thought', (typeof STATUS_IDS)[number] | undefined][] = [
    ['Editando page.tsx', 'speech', 'working'],
    ['Rodando testes', 'speech', 'working'],
    ['Delegando ao frontend-ui', 'speech', 'working'],
    ['Pensando…', 'thought', undefined],
    ['Editando apps/web/app/projetos.tsx', 'speech', 'working'],
  ];
  let x = 20;
  let y = 400;
  for (const [t, kind, st] of samples) {
    const b = composeBalloon(kind, {
      text: t.length > 28 ? `${t.slice(0, 27)}…` : t,
      ...(st ? { status: st } : {}),
    });
    if (x + b.width * 2 > img.width - 20) {
      x = 20;
      y += 70;
    }
    blit(img, b, x, y, 2);
    x += b.width * 2 + 24;
  }
  blit(img, composeBalloon('thought', { frame: 2 }), x, y, 2);
  save('status-icons.png', img);
}

// ---------------------------------------------------------------------------------------------------------
// building.png

function building(): void {
  const S = 3;
  const windows = [
    'active',
    'needs-you',
    'active',
    'ended',
    'off',
    'active',
    'off',
    'ended',
    'off',
    'off',
    'active',
    'off',
  ] as const;
  const b = composeBuilding({ windows: [...windows], columns: 4, floors: 3, frame: 0 });
  const img = createImage(b.width * S + 420, Math.max(b.height * S + 80, 520), 0, 0);
  fillRect(img, 0, 0, img.width, img.height, parseHex(hexOf('night.950')));
  label(
    img,
    'Fachada do prédio (3×): módulo de andar repetível, uma janela por sessão',
    20,
    14,
    2,
    'neutral.300',
  );
  blit(img, b, 20, 60, S);
  const x = b.width * S + 60;
  (['off', 'active', 'needs-you', 'ended'] as const).forEach((s, i) => {
    const y = 70 + i * 110;
    blit(img, composeBuildingWindow(s, 0), x, y, 4);
    if (s === 'needs-you') blit(img, composeBuildingWindow(s, 1), x + 70, y, 4);
    label(img, s, x + 150, y + 20, 2, 'neutral.100');
  });
  save('building.png', img);
}

// ---------------------------------------------------------------------------------------------------------
// font-specimen.png

function fontSpecimen(): void {
  const img = createImage(1500, 720, 0, 0);
  fillRect(img, 0, 0, img.width, img.height, BG_DARK);
  label(
    img,
    'Escritorio Pixel · versal 7 · altura-x 5 · descendente 2 · acentos 2 · entrelinha 11 (1×, 2×, 3×)',
    20,
    14,
    2,
    'neutral.300',
  );
  const chars = coveredCharacters().filter((c) => c !== ' ' && c !== ' ');
  const perLine = 48;
  let y = 50;
  for (let i = 0; i < chars.length; i += perLine) {
    label(img, chars.slice(i, i + perLine).join(' '), 20, y, 3);
    y += 36;
  }
  y += 10;
  const phrases = [
    'Ação, coração, pão, avó, você, Ângela, Ícaro, Último…',
    'Á À Â Ã É Ê Í Ó Ô Õ Ú Ü Ç · á à â ã é ê í ó ô õ ú ü ç',
    'Editando page.tsx · Rodando testes · Pensando…',
    'Delegando ao frontend-ui — “Projeto entregue!” 1º 2ª',
    '0O 1lI rn m · 12.480 tokens · 42 % · R$ 3,50 ← → ↑ ↓ ×',
  ];
  for (const s of [1, 2, 3]) {
    for (const p of phrases) {
      label(img, p, 20, y, s);
      y += 11 * s + 6;
    }
    y += 8;
  }
  label(
    img,
    'Reserva (caractere ausente, controle e bidi): a‮b\u0007c → ',
    20,
    y + 6,
    2,
    'neutral.400',
  );
  // Badge and balloon samples.
  blit(img, composeBadge('seguranca-codigo'), 900, y, 3);
  blit(img, composeBadge('lead-seguranca'), 1040, y, 3);
  save('font-specimen.png', img);
}

if (want('contact')) contactSheet();
if (want('anim')) for (const a of ['techlead', 'lead-frontend', 'frontend-ui']) animationSheet(a);
if (want('scene')) scenes();
if (want('objects')) objects();
if (want('icons')) statusIcons();
if (want('building')) building();
if (want('font')) fontSpecimen();
