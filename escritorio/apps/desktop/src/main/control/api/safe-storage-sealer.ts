// KeySealer over Electron's asynchronous safeStorage (DPAPI on Windows), Electron 45 API:
// isAsyncEncryptionAvailable(): Promise<boolean>, encryptStringAsync(s): Promise<Buffer>,
// decryptStringAsync(b): Promise<{ result: string; shouldReEncrypt: boolean }>.
// The storage is injected (index.ts passes `safeStorage`), so this module does not import Electron at runtime.
import type { KeySealer } from '../key/ctl-key.ts';

export interface AsyncSafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>;
  encryptStringAsync(plainText: string): Promise<Buffer>;
  decryptStringAsync(encrypted: Buffer): Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** Errors are rethrown with a code only (the plaintext is the key). */
export class SealerError extends Error {
  readonly code: 'seal_failed' | 'unseal_failed';
  constructor(code: 'seal_failed' | 'unseal_failed') {
    super(`safeStorage: ${code}`);
    this.name = 'SealerError';
    this.code = code;
  }
}

export function createSafeStorageSealer(storage: AsyncSafeStorageLike): KeySealer {
  return {
    async isAvailable() {
      try {
        return await storage.isAsyncEncryptionAvailable();
      } catch {
        return false;
      }
    },
    async seal(plain) {
      try {
        return await storage.encryptStringAsync(plain);
      } catch {
        throw new SealerError('seal_failed');
      }
    },
    async unseal(sealed) {
      try {
        return (await storage.decryptStringAsync(sealed)).result;
      } catch {
        throw new SealerError('unseal_failed');
      }
    },
  };
}
