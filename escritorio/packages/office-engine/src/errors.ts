import type { OfficeApiVersion, OfficeErrorCode } from './api.ts';

export const OFFICE_API_VERSION: OfficeApiVersion = '1.1.0';

/** Error thrown/rejected by the engine (API.md §1). */
export class OfficeError extends Error {
  readonly code: OfficeErrorCode;

  constructor(code: OfficeErrorCode, message?: string, options?: { cause?: unknown }) {
    super(message ?? code, options);
    this.name = 'OfficeError';
    this.code = code;
  }
}
