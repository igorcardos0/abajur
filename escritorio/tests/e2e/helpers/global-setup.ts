// Global setup/teardown of the suite: the real `~/.claude/settings.json` (size and mtime, never its content) is stamped
// before the first test and compared after the last one. A difference fails the run: it would mean a test (or the app
// under test) escaped the sandbox. The stamp is also exported to the workers (specs/zz-isolation-guard.spec.ts).
import {
  REAL_SETTINGS_STAMP_VARIABLE,
  describeSettingsChange,
  stampRealSettings,
} from './sandbox.ts';

export default function globalSetup(): () => void {
  const before = stampRealSettings();
  process.env[REAL_SETTINGS_STAMP_VARIABLE] = JSON.stringify(before);
  return () => {
    const change = describeSettingsChange(before, stampRealSettings());
    if (change !== '') {
      throw new Error(
        `The real ${before.path} changed during the suite (${change}). A test or the app under test left its sandbox.`,
      );
    }
  };
}
