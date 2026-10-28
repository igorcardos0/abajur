// The design previews' scene plan (packages/brand-assets/scripts/preview-pixel.ts: PLAN, sceneActors, scenes)
// rebuilt as a hand-made SimFrame for the renderer: same agents, positions, animations, frames, CRT states,
// objectFrame 1, zoom 2, board lines and the four bands. Kept in sync by hand with the preview script.

import {
  animationData,
  layoutData,
  lightingAt,
  objectDef,
  recipeFor,
  type AnimId,
  type Dir,
  type LightingState,
  type StatusId,
} from '@escritorio/brand-assets/pixel';

import type { ActorView, SimBalloon, SimFrame } from '../../src/internal/contracts.ts';

interface ActorPlan {
  readonly anim: AnimId;
  readonly balloon?: { kind: 'speech' | 'thought' | 'status'; text?: string; status?: StatusId };
  readonly at?: { x: number; y: number; dir: Dir };
  readonly zzz?: boolean;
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

export const BOARD_LINES = ['Onda 0 · design', '• Marca ok', '• Ícones…'] as const;

/** The 4 preview bands (scene-{night,day,dusk,dawn}.png). */
export const VISUAL_BANDS: readonly { readonly name: string; readonly band: LightingState }[] = [
  { name: 'night', band: lightingAt('night') },
  { name: 'day', band: lightingAt('day') },
  { name: 'dusk', band: lightingAt(17 * 60 + 30) },
  { name: 'dawn', band: lightingAt(6 * 60) },
];

/** composeScene geometry of the previews: margin 8 at zoom 2. */
export const PREVIEW_ZOOM = 2;
export const PREVIEW_MARGIN = 8;

export function previewGeometry(): {
  width: number;
  height: number;
  originX: number;
  originY: number;
} {
  const { width: W, height: H } = layoutData.grid;
  const minX = -H * 16 - PREVIEW_MARGIN;
  const maxX = W * 16 + PREVIEW_MARGIN;
  const minY = -72 - PREVIEW_MARGIN;
  const maxY = (W + H) * 8 + PREVIEW_MARGIN;
  return {
    width: (maxX - minX) * PREVIEW_ZOOM,
    height: (maxY - minY) * PREVIEW_ZOOM,
    originX: -minX * PREVIEW_ZOOM,
    originY: -minY * PREVIEW_ZOOM,
  };
}

function actor(
  agent: string,
  x: number,
  y: number,
  dir: Dir,
  anim: AnimId,
  frame: number,
  plan: ActorPlan | undefined,
  order: number,
): ActorView {
  const recipe = recipeFor(agent);
  const b = plan?.balloon;
  const balloon: SimBalloon | null = b
    ? {
        kind: b.kind,
        text: b.text,
        status: b.status,
        priority: 100 - order,
        frame,
        pinned: false,
      }
    : null;
  return {
    id: agent,
    name: agent,
    role: recipe.role,
    area: recipe.area,
    instance: 1,
    x,
    y,
    dir,
    anim,
    frame,
    posture: animationData.anims[anim].defaultPosture,
    reducedMotion: false,
    badge: true,
    balloon,
    // The preview's floor ring (composeSelectionRing, primary.300) is the hover ring (floor-ring.hover).
    ring: agent === 'design-icones-fontes' ? 'hover' : 'none',
    halo: 0,
    zzz: plan?.zzz ? frame % 2 : null,
    alpha: 1,
  };
}

/** The SimFrame of the previews (same for the 4 bands: no band switches the lamps off). */
export function visualFrame(): SimFrame {
  const actors: ActorView[] = [];
  const states: Record<string, string> = {};
  let order = 0;
  for (const [agent, seat] of Object.entries(layoutData.seats)) {
    const plan = PLAN[agent] ?? { anim: 'type' };
    const frame = (agent.length * 7) % 8;
    if (plan.at) {
      const f = plan.anim === 'handover' ? 1 : frame;
      actors.push(actor(agent, plan.at.x, plan.at.y, plan.at.dir, plan.anim, f, plan, order++));
      states[seat.crt] = 'on';
    } else {
      actors.push(
        actor(agent, seat.x + 0.5, seat.y + 0.5, seat.dir, plan.anim, frame, plan, order++),
      );
      if (plan.anim === 'sleep') states[seat.crt] = 'off';
      if (plan.anim === 'error') states[seat.crt] = 'error';
      if (plan.anim === 'paused' || plan.anim === 'sit') states[seat.crt] = 'on';
    }
  }
  const v = layoutData.visitors.seats;
  const v0 = v[1];
  const v1 = v[4];
  if (v0)
    actors.push(
      actor('general-purpose', v0.x + 0.5, v0.y + 0.5, v0.dir, 'sit', 0, undefined, order++),
    );
  if (v1)
    actors.push(actor('Explore', v1.x + 0.5, v1.y + 0.5, v1.dir, 'think', 0, undefined, order++));
  const boardObj = layoutData.objects.find((o) => o.id === layoutData.board);
  const hasBoard = boardObj !== undefined && objectDef(boardObj.object).content !== undefined;
  return {
    time: 0,
    actors,
    objectStates: states,
    objectFrame: 1,
    board: hasBoard ? [...BOARD_LINES] : [],
    visitorsOverflow: 0,
    ended: false,
  };
}
