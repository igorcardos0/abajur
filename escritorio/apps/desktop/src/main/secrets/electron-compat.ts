// Compile-time proof that Electron's real `safeStorage` satisfies `SafeStorageLike`, so the runtime passes it as is.
// Types only: nothing imports this module at runtime.
import type { safeStorage } from 'electron';

import type { SafeStorageLike } from './api-key-store.ts';

type Assert<T extends true> = T;
type Extends<A, B> = [A] extends [B] ? true : false;

export type SecretsElectronCompat = [Assert<Extends<typeof safeStorage, SafeStorageLike>>];
