// SEAM: owner sub B (registry). Sub C renders the dialog (src/components/confirm/fixture-native-confirm-host.tsx).
import type { InvokeMethodName } from '@escritorio/contracts';

export interface NativeConfirmationRequest {
  readonly method: InvokeMethodName;
  /** The validated input of the call (e.g. `{ sessionId, agentId }`), for the dialog to build its texts. */
  readonly input: unknown;
}

type Handler = (request: NativeConfirmationRequest) => Promise<boolean>;

let handler: Handler | null = null;

/** Called by FixtureNativeConfirmHost on mount; returns the unregister function. */
export function registerNativeConfirmHandler(next: Handler): () => void {
  handler = next;
  return () => {
    if (handler === next) handler = null;
  };
}

/** Called by the fixture adapter before executing a method whose contract says `nativeConfirmation !== 'never'`. */
export async function requestNativeConfirmation(
  request: NativeConfirmationRequest,
): Promise<boolean> {
  // No host mounted (tests, headless): cancel, which is also the default button of the real dialog.
  return handler ? handler(request) : false;
}
