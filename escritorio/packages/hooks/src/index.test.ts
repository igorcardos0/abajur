import { describe, expect, it } from 'vitest';

import * as mod from './index.ts';

describe('@escritorio/hooks public API', () => {
  it('exports the installer operations and helpers', () => {
    for (const name of [
      'install',
      'uninstall',
      'dryRun',
      'verify',
      'status',
      'ensureDataDirs',
      'writeHookConfig',
      'createManifest',
      'verifyManifest',
      'resolveSettingsPath',
      'restoreBackup',
      'HooksInstallError',
      // USO-01
      'reconcileHookConfig',
      'ensureHooksDirs',
      'inspectHooksDirs',
      'hooksDirsOf',
      'resolveHooksDataDir',
      'readHookFailures',
      'archiveHookFailures',
      'hookFailureReason',
      'inspectHookConfigPaths',
    ]) {
      expect(typeof (mod as Record<string, unknown>)[name]).toBe('function');
    }
  });
});
