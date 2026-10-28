/**
 * Shared ports of `@escritorio/core` (O1-BE-02a). Written by the lead before the three fronts started, so the
 * reducer, the balloon dictionary, the redact engine and the metrics can be built in parallel against the same
 * types. Changing anything here is a contract change inside the package: tell the lead-backend.
 *
 * Pure module: no `node:*` import, no I/O, safe for the renderer.
 */
import type { NormalizedEvent } from '@escritorio/contracts';
import { trustRedacted } from './redacted.ts';

declare const REDACTED: unique symbol;

/**
 * A normalized event whose `target` and `payload` already went through `redactEvent` (SR-066 / RX-24).
 * The reducer, the balloon phrase and the metrics accept only this type: a raw `NormalizedEvent` does not compile.
 * The brand is also checked at runtime (SEC-009, src/redacted.ts): only events produced by `redactNormalizedEvent`
 * (src/redact) or passed through `trustRedacted` (`@escritorio/core/trusted`) are verified; a cast is not, and the
 * reducer and the metrics drop the free text (`target`, `payload`) of an unverified event.
 */
export type RedactedEvent = NormalizedEvent & { readonly [REDACTED]: true };

/**
 * Legacy name of `trustRedacted(event, 'store')` (`@escritorio/core/trusted`), kept in the main entry while the
 * renderer migrates (pedido O1-BE-02a). Marks an event as already masked WITHOUT running redact. Only for events read
 * back from a store that holds masked data exclusively (SQLite of packages/db, the IPC of the main process, the
 * versioned fixtures in tests/fixtures/events). Never use it on an event that came from the spool, the SDK or a
 * transcript. Returns a frozen shallow copy.
 */
export function assumeRedacted(event: NormalizedEvent): RedactedEvent {
  return trustRedacted(event, 'store');
}

/** Visual status of an agent, ids of the design (brand-assets `status-*.svg`, docs/design/ux/escritorio.md). */
export const AGENT_STATUSES = [
  'working',
  'thinking',
  'idle',
  'paused',
  'stopped',
  'error',
  'delivered',
  'needs-you',
] as const;
export type AgentStatus = (typeof AGENT_STATUSES)[number];

/** Balloon phase (docs/design/ux/baloes.md §3). Decided by the reducer, consumed by `balloonFor`. */
export const BALLOON_PHASES = [
  'tool',
  'tool-error',
  'thinking',
  'waiting-permission',
  'needs-you',
  'paused',
  'stopped',
  'idle',
  'sleeping',
  'carrying',
  'delivered',
  'celebrating-wave',
  'celebrating-project',
  'compacting',
  'reading-prompt',
  'reading-message',
  'ended',
] as const;
export type BalloonPhase = (typeof BALLOON_PHASES)[number];

/** Input of the balloon dictionary (docs/design/ux/baloes.md §3). `target` comes from a RedactedEvent. */
export interface BalloonInput {
  phase: BalloonPhase;
  /** NormalizedEvent.tool (e.g. "Bash", "mcp__github__create_issue"). */
  tool?: string;
  /** NormalizedEvent.target, already masked. */
  target?: string;
  /** NormalizedEvent.project_dir. */
  projectDir?: string | null;
  /** Catalog name of the agent that receives the report (carrying/delivered). */
  parent?: string;
}

export const BALLOON_KINDS = ['speech', 'thought', 'status', 'none'] as const;
export type BalloonKind = (typeof BALLOON_KINDS)[number];

export const BALLOON_ANIMATIONS = [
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
export type BalloonAnimation = (typeof BALLOON_ANIMATIONS)[number];

export const BALLOON_SOUNDS = [
  'agent.typing',
  'agent.footstep',
  'agent.delivered',
  'agent.error',
  'session.needs-you',
  'wave.completed',
  'project.delivered',
] as const;
export type BalloonSound = (typeof BALLOON_SOUNDS)[number];

/** Output of the balloon dictionary (docs/design/ux/baloes.md §4). */
export interface BalloonOutput {
  /** Rule id in baloes.json. */
  rule: string;
  /** Phrase within the budget (28 code points in the scene, 60 in the list/panel); null = no text. */
  text: string | null;
  balloon: BalloonKind;
  animation: BalloonAnimation;
  /** Category id in baloes.json `categories` (lucide icon or status-<id>). */
  category: string;
  sound: BalloonSound | null;
}

/** Text budget: 28 in the scene balloon, 60 in the accessible list and the agent panel. */
export type BalloonBudget = 28 | 60;
