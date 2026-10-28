// When the user replaces or removes the API key, sessions that were started with it keep using the previous key until they
// end (confirmacoes.md C11/C12, SR-101). The contract does not say which sessions those are, so the console works it out with
// what it has: this window remembers when the key last changed, and a hosted session known to use the key and started before
// that moment shows "Esta sessão continua com a chave anterior até terminar." (`console.key-previous`). Memory only.
import { useSyncExternalStore } from 'react';

let changedAtMs: number | null = null;
const listeners = new Set<() => void>();

export function markApiKeyChanged(atMs: number = Date.now()): void {
  changedAtMs = atMs;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Epoch ms the key last changed in this window, or `null`. */
export function useApiKeyChangedAt(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => changedAtMs,
    () => null,
  );
}

/** Tests only. */
export function resetApiKeyChange(): void {
  changedAtMs = null;
  for (const listener of listeners) listener();
}
