// Shared lookup tables of the agent chips. Tailwind needs the full class names in the source, so every token class
// is spelled out here (no string concatenation). Labels come from the brand icon data (the PT-BR state and area
// names of the contract: docs/design/icones.md), never from the agent content.
import { ICONS, type AreaId, type StatusId } from '@escritorio/brand-assets';
import type { AgentArea } from '@escritorio/contracts';

import type { AgentUiStatus } from '@/lib/scene/types';

/** HUD count order (docs/design/ux/escritorio.md section 3). */
export const STATUS_ORDER: readonly AgentUiStatus[] = [
  'needs-you',
  'error',
  'working',
  'thinking',
  'paused',
  'stopped',
  'delivered',
  'idle',
];

export function statusLabel(status: AgentUiStatus): string {
  return ICONS[`status-${status satisfies StatusId}`].label;
}

export function areaLabel(area: AgentArea): string {
  return ICONS[`area-${area satisfies AreaId}`].label;
}

export const STATUS_SOFT: Record<AgentUiStatus, string> = {
  working:
    'border-status-working-soft-border bg-status-working-soft-bg text-status-working-soft-text',
  thinking:
    'border-status-thinking-soft-border bg-status-thinking-soft-bg text-status-thinking-soft-text',
  idle: 'border-status-idle-soft-border bg-status-idle-soft-bg text-status-idle-soft-text',
  error: 'border-status-error-soft-border bg-status-error-soft-bg text-status-error-soft-text',
  paused: 'border-status-paused-soft-border bg-status-paused-soft-bg text-status-paused-soft-text',
  stopped:
    'border-status-stopped-soft-border bg-status-stopped-soft-bg text-status-stopped-soft-text',
  'needs-you':
    'border-status-needs-you-soft-border bg-status-needs-you-soft-bg text-status-needs-you-soft-text',
  delivered:
    'border-status-delivered-soft-border bg-status-delivered-soft-bg text-status-delivered-soft-text',
};

export const STATUS_DOT: Record<AgentUiStatus, string> = {
  working: 'bg-status-working-base',
  thinking: 'bg-status-thinking-base',
  idle: 'bg-status-idle-base',
  error: 'bg-status-error-base',
  paused: 'bg-status-paused-base',
  stopped: 'bg-status-stopped-base',
  'needs-you': 'bg-status-needs-you-base',
  delivered: 'bg-status-delivered-base',
};

export const STATUS_TEXT: Record<AgentUiStatus, string> = {
  working: 'text-status-working-text',
  thinking: 'text-status-thinking-text',
  idle: 'text-status-idle-text',
  error: 'text-status-error-text',
  paused: 'text-status-paused-text',
  stopped: 'text-status-stopped-text',
  'needs-you': 'text-status-needs-you-text',
  delivered: 'text-status-delivered-text',
};

export const NEUTRAL_CHIP = 'border-chip-neutral-border bg-chip-neutral-bg text-chip-neutral-text';

export const AREA_SOFT: Record<AgentArea, string> = {
  techlead:
    'border-area-techlead-soft-border bg-area-techlead-soft-bg text-area-techlead-soft-text',
  frontend:
    'border-area-frontend-soft-border bg-area-frontend-soft-bg text-area-frontend-soft-text',
  backend: 'border-area-backend-soft-border bg-area-backend-soft-bg text-area-backend-soft-text',
  dados: 'border-area-dados-soft-border bg-area-dados-soft-bg text-area-dados-soft-text',
  infra: 'border-area-infra-soft-border bg-area-infra-soft-bg text-area-infra-soft-text',
  design: 'border-area-design-soft-border bg-area-design-soft-bg text-area-design-soft-text',
  qa: 'border-area-qa-soft-border bg-area-qa-soft-bg text-area-qa-soft-text',
  seguranca:
    'border-area-seguranca-soft-border bg-area-seguranca-soft-bg text-area-seguranca-soft-text',
  mobile: 'border-area-mobile-soft-border bg-area-mobile-soft-bg text-area-mobile-soft-text',
  video: 'border-area-video-soft-border bg-area-video-soft-bg text-area-video-soft-text',
  social: 'border-area-social-soft-border bg-area-social-soft-bg text-area-social-soft-text',
};

export const AREA_SOLID: Record<AgentArea, string> = {
  techlead: 'border-transparent bg-area-techlead-solid-bg text-area-techlead-solid-text',
  frontend: 'border-transparent bg-area-frontend-solid-bg text-area-frontend-solid-text',
  backend: 'border-transparent bg-area-backend-solid-bg text-area-backend-solid-text',
  dados: 'border-transparent bg-area-dados-solid-bg text-area-dados-solid-text',
  infra: 'border-transparent bg-area-infra-solid-bg text-area-infra-solid-text',
  design: 'border-transparent bg-area-design-solid-bg text-area-design-solid-text',
  qa: 'border-transparent bg-area-qa-solid-bg text-area-qa-solid-text',
  seguranca: 'border-transparent bg-area-seguranca-solid-bg text-area-seguranca-solid-text',
  mobile: 'border-transparent bg-area-mobile-solid-bg text-area-mobile-solid-text',
  video: 'border-transparent bg-area-video-solid-bg text-area-video-solid-text',
  social: 'border-transparent bg-area-social-solid-bg text-area-social-solid-text',
};
