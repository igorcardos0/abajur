// SEAM: owner sub C (panel of the agent, docs/design/ux/painel-agente.md). Sub A mounts it next to / over the scene
// in the office page and in the replay page; it never reaches into its internals.
import type { ReactNode } from 'react';

import type { SceneController } from '@/lib/scene/types';

export interface AgentPanelProps {
  readonly sessionId: string;
  readonly controller: SceneController;
  /** `replay`: read-only (agent controls are disabled everywhere, docs/design/ux/replay.md section 6). */
  readonly mode: 'live' | 'replay';
  /** `side`: column next to the scene (standard/wide). `drawer`: overlay (compact width). */
  readonly layout: 'side' | 'drawer';
  readonly onClose: () => void;
}

export function AgentPanel(_props: AgentPanelProps): ReactNode {
  throw new Error('apps/web agent panel (src/components/agent-panel) is not implemented yet');
}
