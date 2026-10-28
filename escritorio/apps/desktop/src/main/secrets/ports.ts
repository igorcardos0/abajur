// Integration port of the API key store (O2-BE-03c, ADR-010, SR-098 to SR-101). Written by lead-backend #6 as the seam
// between the fronts; implemented by `backend-async-integracoes` (secrets/**), consumed by the IPC layer and by the
// session host bridge (`getApiKey`). Add optional members only.
//
// The key never crosses this port towards the renderer: `status()` says only whether it exists. The native confirmation
// (REC-13) is done by the IPC layer BEFORE calling `set` / `remove`.
import type { Result } from '@escritorio/contracts';

export interface ApiKeyStore {
  status(): Promise<Result<{ readonly configured: boolean }>>;
  /** Encrypts with `safeStorage` and replaces atomically; registers the value as a known secret of the redact (SR-065). */
  set(apiKey: string): Promise<Result<{ readonly configured: true }>>;
  /** Deletes the encrypted file and the in-memory references (SR-101). */
  remove(): Promise<Result<{ readonly configured: false }>>;
  /** For the session host only (main process): decrypted at the moment of use, `null` when none. Never logged. */
  getApiKey(): Promise<string | null>;
}
