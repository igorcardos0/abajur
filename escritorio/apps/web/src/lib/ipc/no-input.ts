// Which methods of the contract are invokes, and which of those take no argument (`api.getApiKeyStatus()` instead of
// `api.getApiKeyStatus({})`). Kept as plain lists so the initial bundle does not need the zod schemas of the contract; the
// test of this folder checks both lists against `IPC_CONTRACT`.
import type { InvokeMethodName, IpcMethodName, SubscribeMethodName } from '@escritorio/contracts';

export const SUBSCRIBE_METHODS: readonly SubscribeMethodName[] = [
  'onEvents',
  'onConnectionState',
  'onSessionsChanged',
  'onMessageStatus',
  'onInteractionRequest',
  'onInteractionResolved',
  'onNotification',
  'onOpenSession',
  'onControlNotice',
  'onControlState',
];

export const NO_INPUT_METHODS: ReadonlySet<InvokeMethodName> = new Set<InvokeMethodName>([
  'pickProjectFolder',
  'getHooksStatus',
  'installHooks',
  'uninstallHooks',
  'getApiKeyStatus',
  'removeApiKey',
  'getSoundSettings',
  'getConnectionState',
]);

export function isInvokeMethod(name: IpcMethodName): name is InvokeMethodName {
  return !(SUBSCRIBE_METHODS as readonly string[]).includes(name);
}
