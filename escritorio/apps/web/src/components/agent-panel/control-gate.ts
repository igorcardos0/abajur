// Whether the three controls of the panel (message, pause, stop) can be used, and if not, why (painel-agente.md sections 5
// and 6; global states G2/G3 of README section 5). The reasons are written under the control bar and tied to the disabled
// buttons: nothing is disabled without saying why.
import type { IpcOutput } from '@escritorio/contracts';

import { t } from '@/lib/i18n';
import type { IpcLink } from '@/lib/ipc';

import { linkReasonOf } from './link-readonly';

type ConnectionState = IpcOutput<'getConnectionState'>;

export interface GateInput {
  readonly mode: 'live' | 'replay';
  readonly origin: 'external' | 'hosted' | null;
  readonly sessionStatus: IpcOutput<'listSessions'>['items'][number]['status'] | null;
  readonly connection: Pick<ConnectionState, 'controlServer' | 'hooks'> | null;
  readonly agentEnded: boolean;
  /** Health of the link with the app; anything but `connected` leaves the controls read-only (global strip G8). */
  readonly link?: IpcLink;
}

export type Gate =
  /** Replay: the panel only shows. */
  | { readonly kind: 'readonly' }
  /** The agent or the session ended: the controls are gone. */
  | { readonly kind: 'closed' }
  /** The controls exist but cannot be used now. */
  | { readonly kind: 'blocked'; readonly reason: string }
  | { readonly kind: 'open' };

export function controlGate(input: GateInput): Gate {
  if (input.mode === 'replay') return { kind: 'readonly' };
  if (input.agentEnded || input.sessionStatus === 'ended' || input.sessionStatus === 'stopped') {
    return { kind: 'closed' };
  }
  const linkReason = linkReasonOf(input.link ?? 'connected');
  if (linkReason !== null) return { kind: 'blocked', reason: linkReason };
  if (input.sessionStatus === 'stopping') {
    return { kind: 'blocked', reason: t('painel.control.unavailable.stopping') };
  }
  if (input.origin === 'external' && input.connection !== null) {
    if (input.connection.hooks === 'broken') {
      return { kind: 'blocked', reason: t('painel.control.unavailable.hooks-broken') };
    }
    if (input.connection.controlServer === 'down') {
      return { kind: 'blocked', reason: t('painel.control.unavailable.control-down') };
    }
  }
  return { kind: 'open' };
}
