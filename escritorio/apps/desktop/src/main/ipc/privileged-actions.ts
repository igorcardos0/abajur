// Which `invoke` methods of IPC_CONTRACT are privileged actions of the audit trail (SR-040, IP-07, threat model §4.5)
// and which are not, with the reason. Every invoke method is in exactly one of the two tables
// (privileged-actions.test.ts): a new method without a decision breaks the test.
import type { InvokeMethodName, UserAction } from '@escritorio/contracts';

/**
 * Who writes the trail line:
 *  - `ipc`: the handler, always (audit-trail.ts `audited`);
 *  - `ipc+control`: the handler writes what happens before the control API is called (precondition, cancelled
 *    dialog, control unavailable) and, for hosted sessions, everything; once the control API is called it records the
 *    command itself (control-api.ts `userAction`), so the handler does not.
 */
export interface PrivilegedAction {
  readonly actions: readonly [UserAction, ...UserAction[]];
  readonly recordedBy: 'ipc' | 'ipc+control';
}

export const PRIVILEGED_ACTIONS = {
  sendMessage: { actions: ['message'], recordedBy: 'ipc+control' },
  pauseAgent: { actions: ['pause'], recordedBy: 'ipc+control' },
  resumeAgent: { actions: ['resume'], recordedBy: 'ipc+control' },
  stopAgent: { actions: ['stop_agent'], recordedBy: 'ipc+control' },
  stopSession: { actions: ['stop_session'], recordedBy: 'ipc+control' },
  resumeSession: { actions: ['resume'], recordedBy: 'ipc+control' },
  createHostedSession: { actions: ['create_session'], recordedBy: 'ipc' },
  setSessionPermissionMode: { actions: ['set_permission_mode'], recordedBy: 'ipc' },
  answerPermission: { actions: ['approve_once', 'approve_session', 'deny'], recordedBy: 'ipc' },
  answerQuestion: { actions: ['answer_question'], recordedBy: 'ipc' },
  installHooks: { actions: ['install_hooks'], recordedBy: 'ipc' },
  uninstallHooks: { actions: ['uninstall_hooks'], recordedBy: 'ipc' },
  setApiKey: { actions: ['set_api_key'], recordedBy: 'ipc' },
  removeApiKey: { actions: ['remove_api_key'], recordedBy: 'ipc' },
  deleteProject: { actions: ['delete_project'], recordedBy: 'ipc' },
} as const satisfies Partial<Record<InvokeMethodName, PrivilegedAction>>;

export type PrivilegedMethod = keyof typeof PRIVILEGED_ACTIONS;

const READ_ONLY = 'leitura: não muda estado nem executa nada';

/** Methods outside the trail, with the reason. */
export const NON_PRIVILEGED_METHODS = {
  listProjects: READ_ONLY,
  listSessions: READ_ONLY,
  getSession: READ_ONLY,
  getSessionTimeline: READ_ONLY,
  getReplaySnapshots: READ_ONLY,
  getMetrics: READ_ONLY,
  getMetricsV1: READ_ONLY,
  getSessionBoard: READ_ONLY,
  getAgentReport: READ_ONLY,
  getMessageStatus: READ_ONLY,
  getControlState: READ_ONLY,
  listPendingInteractions: READ_ONLY,
  getConnectionState: READ_ONLY,
  getHostedSessionInfo: READ_ONLY,
  getHooksStatus: READ_ONLY,
  getApiKeyStatus: READ_ONLY,
  getSoundSettings: READ_ONLY,
  inspectProjectFolder: READ_ONLY,
  pickProjectFolder:
    'só abre o seletor nativo e devolve um token de pasta; a ação privilegiada é o create_session que usa o token',
  interruptSession:
    'interrompe o turno da sessão hospedada sem encerrá-la nem cancelar a fila; USER_ACTIONS não tem valor para isso (pendência O3-CORR-2.2)',
  setSoundSettings: 'preferência local de som, sem efeito de segurança nem sobre agentes',
  openExternal:
    'abre o navegador depois do diálogo nativo; não é ação RF-21 (sem valor em USER_ACTIONS) e a URL é dado do usuário que não vai para a trilha',
} as const satisfies Partial<Record<InvokeMethodName, string>>;
