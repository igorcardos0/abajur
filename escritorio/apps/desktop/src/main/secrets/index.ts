// Public entry of the API key store (O2-BE-03c.3). See api-key-store.ts and ports.ts.
export {
  API_KEY_FILE_NAME,
  SECRETS_DIR_NAME,
  createApiKeyStore,
  isValidApiKey,
  type ApiKeyStoreImpl,
  type ApiKeyStoreOptions,
  type KnownSecretRegistry,
  type SafeStorageLike,
  type SecretsFs,
} from './api-key-store.ts';
export type * from './ports.ts';
// SR-012 guard of the data folders (O2-BE-03d.2). See data-acl.ts.
export {
  BROAD_SIDS,
  checkDataDirAcl,
  createDataAclGuard,
  defaultDataAclGuard,
  getDataAclFindings,
  inspectDataDir,
  protectDataDir,
  type DataAclFinding,
  type DataAclGuard,
  type DataAclStatus,
  type DataDirRole,
  type DataDirTarget,
  type ProtectResult,
} from './data-acl.ts';
